import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

function getGitHubEnv() {
  const token = process.env.GITHUB_TOKEN || '';
  const owner = process.env.GITHUB_OWNER || 'duclee13';
  const repo = process.env.GITHUB_REPO || 'vibe-editor';
  return { token, owner, repo };
}

/**
 * Background Release Asset Upload Proxy:
 * POST /api/github/upload-asset?releaseId=12345&fileName=video01.mp4
 * Streams raw binary body directly to GitHub Releases Uploads API using server-side GITHUB_TOKEN.
 */
export async function POST(req: NextRequest) {
  try {
    const env = getGitHubEnv();
    if (!env.token) {
      return NextResponse.json(
        {
          ok: false,
          missingToken: true,
          error: 'Chưa cấu hình GITHUB_TOKEN trên server để tự động tải media lên.',
        },
        { status: 503 }
      );
    }

    const { searchParams } = new URL(req.url);
    const releaseId = searchParams.get('releaseId')?.trim() || '';
    const rawName = searchParams.get('fileName')?.trim() || '';

    if (!releaseId || !rawName) {
      return NextResponse.json(
        { ok: false, error: 'Thiếu releaseId hoặc fileName.' },
        { status: 400 }
      );
    }

    const safeFileName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const arrayBuf = await req.arrayBuffer();
    if (arrayBuf.byteLength === 0) {
      return NextResponse.json(
        { ok: false, error: 'Tệp tải lên trống.' },
        { status: 400 }
      );
    }

    const contentType =
      req.headers.get('content-type') || 'application/octet-stream';

    const uploadUrl = `https://uploads.github.com/repos/${env.owner}/${env.repo}/releases/${encodeURIComponent(
      releaseId
    )}/assets?name=${encodeURIComponent(safeFileName)}`;

    const uploadBuffer = Buffer.from(arrayBuf);
    const doUpload = () =>
      fetch(uploadUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': contentType,
          'Content-Length': String(uploadBuffer.byteLength),
        },
        body: uploadBuffer,
      });

    let ghRes = await doUpload();

    // If an asset with the same normalized name already exists (422), replace it cleanly
    if (ghRes.status === 422) {
      const listRes = await fetch(
        `https://api.github.com/repos/${env.owner}/${env.repo}/releases/${encodeURIComponent(
          releaseId
        )}/assets`,
        {
          headers: {
            Authorization: `Bearer ${env.token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
          },
          cache: 'no-store',
        }
      );
      if (listRes.ok) {
        const existing = (await listRes.json()) as Array<{ id: number; name: string }>;
        const conflict = existing.find(
          (a) => a.name.toLowerCase() === safeFileName.toLowerCase()
        );
        if (conflict) {
          await fetch(
            `https://api.github.com/repos/${env.owner}/${env.repo}/releases/assets/${conflict.id}`,
            {
              method: 'DELETE',
              headers: {
                Authorization: `Bearer ${env.token}`,
                Accept: 'application/vnd.github+json',
                'X-GitHub-Api-Version': '2022-11-28',
              },
            }
          );
          ghRes = await doUpload();
        }
      }
    }

    if (!ghRes.ok) {
      const errText = await ghRes.text();
      return NextResponse.json(
        {
          ok: false,
          error: `GitHub từ chối tải ${safeFileName} (${ghRes.status}): ${errText.slice(0, 160)}`,
        },
        { status: ghRes.status }
      );
    }

    const data = (await ghRes.json()) as {
      id: number;
      name: string;
      size: number;
      browser_download_url: string;
    };

    return NextResponse.json({
      ok: true,
      assetId: data.id,
      name: data.name,
      size: data.size,
      downloadUrl: data.browser_download_url,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi tải media lên Release.',
      },
      { status: 500 }
    );
  }
}
