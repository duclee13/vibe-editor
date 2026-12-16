import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

function getGitHubEnv() {
  const token = process.env.GITHUB_TOKEN || '';
  const owner = process.env.GITHUB_OWNER || 'duclee13';
  const repo = process.env.GITHUB_REPO || 'vibe-editor';
  const workflowId = process.env.GITHUB_WORKFLOW_ID || 'render-4k.yml';
  return { token, owner, repo, workflowId };
}

function ghHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

interface GitHubWorkflowRun {
  id: number;
  name?: string;
  display_title?: string;
  status: 'queued' | 'in_progress' | 'completed' | 'waiting' | 'requested' | 'pending';
  conclusion: string | null;
  html_url: string;
  created_at: string;
  updated_at: string;
}

interface GitHubReleaseAsset {
  id: number;
  name: string;
  size: number;
  browser_download_url: string;
  updated_at: string;
}

export async function GET(req: NextRequest) {
  try {
    const env = getGitHubEnv();
    if (!env.token) {
      return NextResponse.json(
        {
          ok: false,
          missingToken: true,
          error: 'Chưa cấu hình biến môi trường GITHUB_TOKEN trên server/Vercel.',
        },
        { status: 503 }
      );
    }

    const { searchParams } = new URL(req.url);
    const jobTag = searchParams.get('jobTag')?.trim() || '';

    // 1. Fetch recent workflow runs of render-4k.yml
    const runsRes = await fetch(
      `https://api.github.com/repos/${env.owner}/${env.repo}/actions/workflows/${env.workflowId}/runs?per_page=20`,
      {
        headers: ghHeaders(env.token),
        cache: 'no-store',
      }
    );

    let runs: GitHubWorkflowRun[] = [];
    if (runsRes.ok) {
      const runsJson = (await runsRes.json()) as { workflow_runs?: GitHubWorkflowRun[] };
      runs = runsJson.workflow_runs ?? [];
    }

    const matchedRun = jobTag
      ? runs.find(
          (r) =>
            r.display_title?.includes(jobTag) ||
            r.name?.includes(jobTag)
        ) ?? null
      : runs[0] ?? null;

    // 2. Fetch artifacts & exact failed step diagnostics if a matched run exists
    let artifacts: Array<{ id: number; name: string; sizeInBytes: number; expired: boolean }> = [];
    let failedStep: string | null = null;
    if (matchedRun) {
      const artRes = await fetch(
        `https://api.github.com/repos/${env.owner}/${env.repo}/actions/runs/${matchedRun.id}/artifacts`,
        {
          headers: ghHeaders(env.token),
          cache: 'no-store',
        }
      );
      if (artRes.ok) {
        const artJson = (await artRes.json()) as {
          artifacts?: Array<{
            id: number;
            name: string;
            size_in_bytes: number;
            expired: boolean;
          }>;
        };
        artifacts = (artJson.artifacts ?? []).map((a) => ({
          id: a.id,
          name: a.name,
          sizeInBytes: a.size_in_bytes,
          expired: a.expired,
        }));
      }

      if (
        matchedRun.status === 'completed' &&
        matchedRun.conclusion &&
        matchedRun.conclusion !== 'success'
      ) {
        try {
          const jobsRes = await fetch(
            `https://api.github.com/repos/${env.owner}/${env.repo}/actions/runs/${matchedRun.id}/jobs`,
            {
              headers: ghHeaders(env.token),
              cache: 'no-store',
            }
          );
          if (jobsRes.ok) {
            const jobsJson = (await jobsRes.json()) as {
              jobs?: Array<{
                name?: string;
                conclusion?: string | null;
                steps?: Array<{ name?: string; conclusion?: string | null }>;
              }>;
            };
            for (const job of jobsJson.jobs ?? []) {
              const badStep = (job.steps ?? []).find(
                (s) =>
                  s.conclusion === 'failure' ||
                  s.conclusion === 'timed_out' ||
                  s.conclusion === 'cancelled'
              );
              if (badStep?.name) {
                failedStep = badStep.name;
                break;
              }
              if (job.conclusion && job.conclusion !== 'success' && job.name) {
                failedStep = job.name;
              }
            }
          }
        } catch {
          // non-fatal diagnostic fetch
        }
      }
    }

    // 3. Check GitHub Release assets if jobTag is provided (both uploaded inputs & rendered 4K MP4)
    let releaseAssets: Array<{
      name: string;
      sizeMb: number;
      downloadUrl: string;
    }> = [];
    let releaseHtmlUrl: string | null = null;
    let renderedMp4Url: string | null = null;

    if (jobTag) {
      const relRes = await fetch(
        `https://api.github.com/repos/${env.owner}/${env.repo}/releases/tags/${encodeURIComponent(
          jobTag
        )}`,
        {
          headers: ghHeaders(env.token),
          cache: 'no-store',
        }
      );
      if (relRes.ok) {
        const relJson = (await relRes.json()) as {
          html_url: string;
          assets?: GitHubReleaseAsset[];
        };
        releaseHtmlUrl = relJson.html_url;
        releaseAssets = (relJson.assets ?? []).map((a) => ({
          name: a.name,
          sizeMb: Number((a.size / (1024 * 1024)).toFixed(2)),
          downloadUrl: a.browser_download_url,
        }));
        const expectedOutLower = `vibe-${jobTag.toLowerCase()}.mp4`;
        const mp4Asset = releaseAssets.find((a) => {
          const lower = a.name.toLowerCase();
          return (
            lower === expectedOutLower ||
            lower.startsWith(`vibe-${jobTag.toLowerCase()}`) ||
            lower.startsWith('vibe-output')
          );
        });
        if (mp4Asset) {
          renderedMp4Url = mp4Asset.downloadUrl;
        }
      }
    }

    return NextResponse.json({
      ok: true,
      owner: env.owner,
      repo: env.repo,
      jobTag: jobTag || null,
      actionsPageUrl: `https://github.com/${env.owner}/${env.repo}/actions/workflows/${env.workflowId}`,
      run: matchedRun
        ? {
            id: matchedRun.id,
            title: matchedRun.display_title || matchedRun.name || `Run #${matchedRun.id}`,
            status: matchedRun.status,
            conclusion: matchedRun.conclusion,
            failedStep,
            htmlUrl: matchedRun.html_url,
            createdAt: matchedRun.created_at,
            updatedAt: matchedRun.updated_at,
          }
        : null,
      recentRuns: runs.slice(0, 5).map((r) => ({
        id: r.id,
        title: r.display_title || r.name || `Run #${r.id}`,
        status: r.status,
        conclusion: r.conclusion,
        htmlUrl: r.html_url,
        createdAt: r.created_at,
      })),
      artifacts,
      releaseHtmlUrl,
      releaseAssets,
      renderedMp4Url,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi khi kiểm tra trạng thái GitHub Actions.',
      },
      { status: 500 }
    );
  }
}
