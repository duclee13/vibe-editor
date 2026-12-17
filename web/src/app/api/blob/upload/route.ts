import { NextRequest, NextResponse } from 'next/server';
import { issueSignedToken, presignUrl } from '@vercel/blob';
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';

export const dynamic = 'force-dynamic';

const ALLOWED_EXPORT_CONTENT_TYPES = [
  'video/*',
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
  'video/x-m4v',
  'video/3gpp',
  'video/mp2t',
  'video/x-msvideo',
  'audio/*',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/flac',
  'audio/webm',
  'application/json',
  'font/*',
  'font/ttf',
  'font/otf',
  'font/sfnt',
  'application/x-font-ttf',
  'application/x-font-opentype',
  'application/font-sfnt',
  'application/octet-stream',
];

interface ResolvedBlobToken {
  token: string | null;
  envKey: string | null;
  detectedKeys: string[];
}

/**
 * Resolves the Vercel Blob Read-Write token across standard (`BLOB_READ_WRITE_TOKEN`)
 * and custom store-prefixed environment variables (e.g. `VIBE_EDITOR_MEDIA_READ_WRITE_TOKEN`).
 * Never exposes token values — only key names for diagnostics.
 */
function resolveBlobReadWriteToken(): ResolvedBlobToken {
  const rank = (k: string) =>
    k === 'BLOB_READ_WRITE_TOKEN'
      ? 0
      : k.includes('BLOB')
        ? 1
        : k.includes('VIBE')
          ? 2
          : 3;

  const detectedKeys = Object.keys(process.env)
    .filter((key) => key.endsWith('_READ_WRITE_TOKEN'))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));

  const nonEmptyKeys = detectedKeys.filter((key) => {
    const val = process.env[key];
    return typeof val === 'string' && val.trim().length > 0;
  });

  const direct = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (direct) {
    return {
      token: direct,
      envKey: 'BLOB_READ_WRITE_TOKEN',
      detectedKeys,
    };
  }

  const fallbackKey = nonEmptyKeys[0] ?? null;
  const fallbackToken = fallbackKey ? process.env[fallbackKey]?.trim() || null : null;
  return {
    token: fallbackToken,
    envKey: fallbackToken ? fallbackKey : null,
    detectedKeys,
  };
}

function buildMissingTokenMessage(detectedKeys: string[]): string {
  const detectedSummary =
    detectedKeys.length > 0
      ? `Đã phát hiện khóa: ${detectedKeys.join(', ')} nhưng giá trị rỗng.`
      : 'Không phát hiện biến môi trường nào kết thúc bằng _READ_WRITE_TOKEN trên máy chủ Vercel.';
  return `Chưa kết nối BLOB_READ_WRITE_TOKEN trên máy chủ Vercel (${detectedSummary} Hãy kiểm tra Storage → Blob và Redeploy).`;
}

export async function GET() {
  const resolved = resolveBlobReadWriteToken();
  return NextResponse.json({
    ok: true,
    configured: Boolean(resolved.token),
    envKey: resolved.envKey,
    detectedKeys: resolved.detectedKeys,
    ...(resolved.token ? {} : { error: buildMissingTokenMessage(resolved.detectedKeys) }),
  });
}

export async function POST(req: NextRequest) {
  const resolved = resolveBlobReadWriteToken();
  const rwToken = resolved.token;
  if (!rwToken) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        detectedKeys: resolved.detectedKeys,
        error: buildMissingTokenMessage(resolved.detectedKeys),
      },
      { status: 503 }
    );
  }

  try {
    const rawBody = (await req.json()) as
      | HandleUploadBody
      | { action: 'presign-get'; pathname: string; url?: string };

    // Automatic Private-Store Fallback: issues a 2-hour pre-signed GET URL so GitHub Actions curl can download private blobs directly
    if ('action' in rawBody && rawBody.action === 'presign-get' && rawBody.pathname) {
      const validUntil = Date.now() + 2 * 60 * 60 * 1000;
      const signed = await issueSignedToken({
        token: rwToken,
        pathname: rawBody.pathname,
        operations: ['get', 'head'],
        validUntil,
      });
      const { presignedUrl } = await presignUrl(signed, {
        operation: 'get',
        pathname: rawBody.pathname,
        access: 'private',
      });
      return NextResponse.json({
        ok: true,
        downloadUrl: presignedUrl,
      });
    }

    // Standard @vercel/blob/client token generation (explicitly passing auto-resolved rwToken)
    const jsonResponse = await handleUpload({
      token: rwToken,
      body: rawBody as HandleUploadBody,
      request: req,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: ALLOWED_EXPORT_CONTENT_TYPES,
        addRandomSuffix: true,
        allowOverwrite: true,
        maximumSizeInBytes: 1024 * 1024 * 1024, // Up to 1 GB per raw screen recording
      }),
    });

    return NextResponse.json(jsonResponse);
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Lỗi khởi tạo phiên tải tệp trực tiếp lên Vercel Blob.',
      },
      { status: 400 }
    );
  }
}
