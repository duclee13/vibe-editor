import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

function getGitHubEnv() {
  const token = process.env.GITHUB_TOKEN || '';
  const owner = process.env.GITHUB_OWNER || 'duclee13';
  const repo = process.env.GITHUB_REPO || 'vibe-editor';
  return { token, owner, repo };
}

interface GitHubReleaseAsset {
  id: number;
  name: string;
  size: number;
  browser_download_url: string;
  url: string;
}

/**
 * Direct MP4 file download proxy endpoint:
 * GET /api/github/download?jobTag=job-xxx
 * Resolves the rendered 4K MP4 asset on the job's GitHub Release using server-side GITHUB_TOKEN
 * and redirects (302) to GitHub's pre-signed Content-Disposition: attachment blob URL
 * (supporting up to 2GB files across private & public repos without hitting Vercel 4.5MB body limits).
 */
export async function GET(req: NextRequest) {
  try {
    const env = getGitHubEnv();
    const { searchParams } = new URL(req.url);
    const jobTag = searchParams.get('jobTag')?.trim() || '';
    const fallbackUrl = searchParams.get('directUrl')?.trim() || '';

    if (!jobTag && fallbackUrl) {
      return NextResponse.redirect(fallbackUrl, 302);
    }

    if (!jobTag) {
      return NextResponse.json(
        { ok: false, error: 'Thiếu tham số jobTag để tải file MP4.' },
        { status: 400 }
      );
    }

    if (!env.token) {
      if (fallbackUrl) {
        return NextResponse.redirect(fallbackUrl, 302);
      }
      return NextResponse.json(
        {
          ok: false,
          error: 'Chưa cấu hình GITHUB_TOKEN trên server để tải file MP4.',
        },
        { status: 503 }
      );
    }

    const relRes = await fetch(
      `https://api.github.com/repos/${env.owner}/${env.repo}/releases/tags/${encodeURIComponent(
        jobTag
      )}`,
      {
        headers: {
          Authorization: `Bearer ${env.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        cache: 'no-store',
      }
    );

    if (!relRes.ok) {
      if (fallbackUrl) {
        return NextResponse.redirect(fallbackUrl, 302);
      }
      return NextResponse.json(
        { ok: false, error: `Không tìm thấy Release cho job ${jobTag} (${relRes.status}).` },
        { status: 404 }
      );
    }

    const relData = (await relRes.json()) as { assets?: GitHubReleaseAsset[] };
    const assets = relData.assets ?? [];

    const mp4Asset =
      assets.find(
        (a) =>
          a.name.toLowerCase().endsWith('.mp4') &&
          (a.name.toLowerCase().includes(`vibe-${jobTag.toLowerCase()}`) ||
            a.name.toLowerCase().includes('output') ||
            a.name.toLowerCase().includes('4k'))
      ) ??
      assets.find(
        (a) =>
          a.name.toLowerCase().endsWith('.mp4') &&
          !a.name.toLowerCase().startsWith('video01') &&
          !a.name.toLowerCase().startsWith('video02')
      );

    if (!mp4Asset) {
      return NextResponse.json(
        {
          ok: false,
          error: `Chưa tìm thấy file thành phẩm .mp4 trên Release ${jobTag}.`,
        },
        { status: 404 }
      );
    }

    // Request binary stream with manual redirect to extract GitHub's pre-signed attachment URL
    const assetRes = await fetch(
      `https://api.github.com/repos/${env.owner}/${env.repo}/releases/assets/${mp4Asset.id}`,
      {
        headers: {
          Authorization: `Bearer ${env.token}`,
          Accept: 'application/octet-stream',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        redirect: 'manual',
        cache: 'no-store',
      }
    );

    const signedLocation = assetRes.headers.get('location');
    if (signedLocation) {
      return NextResponse.redirect(signedLocation, 302);
    }

    if (assetRes.ok && assetRes.body) {
      const safeFileName = mp4Asset.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      return new NextResponse(assetRes.body, {
        status: 200,
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Disposition': `attachment; filename="${safeFileName}"`,
        },
      });
    }

    return NextResponse.redirect(mp4Asset.browser_download_url, 302);
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi khi tải file MP4 từ GitHub.',
      },
      { status: 500 }
    );
  }
}
