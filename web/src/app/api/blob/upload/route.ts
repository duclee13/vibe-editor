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

export async function GET() {
  return NextResponse.json({
    ok: true,
    configured: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
  });
}

export async function POST(req: NextRequest) {
  const rwToken = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (!rwToken) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        error: 'BLOB_READ_WRITE_TOKEN chưa được cấu hình trên máy chủ Vercel.',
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

    // Standard @vercel/blob/client token generation (intentionally omitting onUploadCompleted so no webhook callback can block or fail!)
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
