import { NextRequest, NextResponse } from 'next/server';
import { ProjectConfig } from '../../../../../../shared/schema';

export const dynamic = 'force-dynamic';

interface TriggerRequestBody {
  action?: 'create-release' | 'dispatch' | 'one-click';
  jobTag?: string;
  project?: ProjectConfig;
  projectUrl?: string;
  video01Url?: string;
  video02Url?: string;
  bgmUrl?: string;
  fontUrlsJson?: string;
  video02Separate?: boolean;
  resolution?: 'project' | '4k' | '1440p' | '1080p';
  fps?: 'project' | '60' | '120' | '30';
}

function isHttpUrl(u?: string): u is string {
  return Boolean(u && /^https?:\/\/\S+/i.test(u.trim()));
}

function getGitHubEnv() {
  const token = process.env.GITHUB_TOKEN || '';
  const owner = process.env.GITHUB_OWNER || 'duclee13';
  const repo = process.env.GITHUB_REPO || 'vibe-editor';
  const workflowId = process.env.GITHUB_WORKFLOW_ID || 'render-4k.yml';
  const ref = process.env.GITHUB_REF || 'main';
  return { token, owner, repo, workflowId, ref };
}

function ghHeaders(token: string, contentType = 'application/json') {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': contentType,
  };
}

async function createJobReleaseWithProjectJson(
  env: ReturnType<typeof getGitHubEnv>,
  jobTag: string,
  project: ProjectConfig
) {
  const createRes = await fetch(
    `https://api.github.com/repos/${env.owner}/${env.repo}/releases`,
    {
      method: 'POST',
      headers: ghHeaders(env.token),
      body: JSON.stringify({
        tag_name: jobTag,
        target_commitish: env.ref,
        name: `Vibe 4K Render Job (${jobTag}) — ${project.projectName || 'Untitled'}`,
        body: [
          `### Vibe Editor Automatic 4K Render Job \`${jobTag}\``,
          `- **Dự án:** ${project.projectName}`,
          `- **Độ phân giải:** ${project.render.resolution.toUpperCase()} @ ${project.render.fps}fps (${project.render.aspectRatioPreset})`,
        ].join('\n'),
        draft: false,
        prerelease: true,
      }),
    }
  );

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Không tạo được GitHub Prerelease (${createRes.status}): ${errText}`);
  }

  const releaseData = (await createRes.json()) as {
    id: number;
    html_url: string;
    upload_url: string;
    tag_name: string;
  };

  // Upload project.json directly as release asset
  const cleanUploadBase = releaseData.upload_url.replace(/\{\?name,label\}$/, '');
  const projectJsonBytes = Buffer.from(JSON.stringify(project, null, 2), 'utf8');

  const uploadRes = await fetch(
    `${cleanUploadBase}?name=${encodeURIComponent('project.json')}`,
    {
      method: 'POST',
      headers: {
        ...ghHeaders(env.token, 'application/json'),
        'Content-Length': String(projectJsonBytes.byteLength),
      },
      body: projectJsonBytes,
    }
  );

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`Không upload được project.json lên Release (${uploadRes.status}): ${errText}`);
  }

  // Construct direct edit URL so user lands right on the drag-and-drop binary box if desired
  const editReleaseUrl = `https://github.com/${env.owner}/${env.repo}/releases/edit/${encodeURIComponent(
    jobTag
  )}`;

  return {
    releaseId: releaseData.id,
    releaseHtmlUrl: releaseData.html_url,
    editReleaseUrl,
    jobTag: releaseData.tag_name,
  };
}

async function verifyReleaseAssetsBeforeDispatch(
  env: ReturnType<typeof getGitHubEnv>,
  params: {
    jobTag: string;
    projectUrl?: string;
    video01Url?: string;
    video02Url?: string;
    bgmUrl?: string;
    video02Separate?: boolean;
  }
): Promise<{
  ready: boolean;
  hasProjectJson: boolean;
  missingFiles: Array<{
    slot: 'video01' | 'video02' | 'bgm';
    label: string;
    requiredFileName: string;
  }>;
}> {
  const relRes = await fetch(
    `https://api.github.com/repos/${env.owner}/${env.repo}/releases/tags/${encodeURIComponent(
      params.jobTag
    )}`,
    {
      headers: ghHeaders(env.token),
      cache: 'no-store',
    }
  );

  if (!relRes.ok) {
    throw new Error(
      `Không tìm thấy GitHub Release "${params.jobTag}" (${relRes.status}) để kiểm tra tệp nguồn.`
    );
  }

  const relData = (await relRes.json()) as {
    assets?: Array<{ name: string; size: number }>;
  };
  const assets = (relData.assets ?? []).filter((a) => a && a.name && a.size > 0);
  const renderedOutLower = `vibe-${params.jobTag.toLowerCase()}.mp4`;

  const hasProjectJson =
    isHttpUrl(params.projectUrl) ||
    assets.some((a) => a.name.toLowerCase() === 'project.json' && a.size > 10);

  const videoAssets = assets.filter(
    (a) =>
      a.name.toLowerCase() !== renderedOutLower &&
      /\.(mp4|mov|webm|mkv|m4v)$/i.test(a.name)
  );
  const audioAssets = assets.filter((a) =>
    /(^bgm\.|\.(mp3|wav|m4a|aac|ogg|flac)$)/i.test(a.name)
  );

  const hasV1OnRelease =
    videoAssets.some((a) => /^(video[._-]?0?1|v1)\./i.test(a.name)) ||
    videoAssets.length >= 1;
  const hasV2OnRelease =
    videoAssets.some((a) => /^(video[._-]?0?2|v2)\./i.test(a.name)) ||
    videoAssets.length >= 2;
  const hasBgmOnRelease = audioAssets.length >= 1;

  const v1Ready = isHttpUrl(params.video01Url) || hasV1OnRelease;
  const v2Ready =
    !params.video02Separate || isHttpUrl(params.video02Url) || hasV2OnRelease;
  const bgmReady = isHttpUrl(params.bgmUrl) || hasBgmOnRelease;

  const missingFiles: Array<{
    slot: 'video01' | 'video02' | 'bgm';
    label: string;
    requiredFileName: string;
  }> = [];

  if (!v1Ready) {
    missingFiles.push({
      slot: 'video01',
      label: 'Video 01',
      requiredFileName: 'video01.mp4',
    });
  }
  if (!v2Ready) {
    missingFiles.push({
      slot: 'video02',
      label: 'Video 02',
      requiredFileName: 'video02.mp4',
    });
  }
  if (!bgmReady) {
    missingFiles.push({
      slot: 'bgm',
      label: 'BGM',
      requiredFileName: 'bgm.mp3',
    });
  }

  return {
    ready: hasProjectJson && missingFiles.length === 0,
    hasProjectJson,
    missingFiles,
  };
}

async function dispatchRenderWorkflow(
  env: ReturnType<typeof getGitHubEnv>,
  params: {
    jobTag: string;
    projectUrl?: string;
    video01Url?: string;
    video02Url?: string;
    bgmUrl?: string;
    fontUrlsJson?: string;
    resolution?: string;
    fps?: string;
  }
) {
  const dispatchRes = await fetch(
    `https://api.github.com/repos/${env.owner}/${env.repo}/actions/workflows/${env.workflowId}/dispatches`,
    {
      method: 'POST',
      headers: ghHeaders(env.token),
      body: JSON.stringify({
        ref: env.ref,
        inputs: {
          job_tag: params.jobTag,
          project_url: params.projectUrl?.trim() || '',
          video01_url: params.video01Url?.trim() || '',
          video02_url: params.video02Url?.trim() || '',
          bgm_url: params.bgmUrl?.trim() || '',
          font_urls_json: params.fontUrlsJson?.trim() || '',
          resolution: params.resolution || 'project',
          fps: params.fps || 'project',
        },
      }),
    }
  );

  if (!dispatchRes.ok) {
    const errText = await dispatchRes.text();
    throw new Error(
      `Không kích hoạt được workflow_dispatch (${dispatchRes.status}): ${errText}`
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const env = getGitHubEnv();
    if (!env.token) {
      return NextResponse.json(
        {
          ok: false,
          missingToken: true,
          error:
            'Chưa cấu hình biến môi trường GITHUB_TOKEN trên server/Vercel. Vui lòng thêm GITHUB_TOKEN (quyền repo + workflow), GITHUB_OWNER và GITHUB_REPO trong phần Settings → Environment Variables.',
        },
        { status: 503 }
      );
    }

    const body = (await req.json()) as TriggerRequestBody;
    const action = body.action ?? 'create-release';

    if (action === 'create-release') {
      if (!body.project) {
        return NextResponse.json(
          { ok: false, error: 'Thiếu dữ liệu project.json trong request.' },
          { status: 400 }
        );
      }
      const shortId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const jobTag = body.jobTag || `job-${shortId}`;
      const releaseInfo = await createJobReleaseWithProjectJson(env, jobTag, body.project);

      return NextResponse.json({
        ok: true,
        mode: 'release-created',
        owner: env.owner,
        repo: env.repo,
        ...releaseInfo,
      });
    }

    if (action === 'dispatch') {
      if (!body.jobTag) {
        return NextResponse.json(
          { ok: false, error: 'Thiếu jobTag để kích hoạt workflow render-4k.yml.' },
          { status: 400 }
        );
      }

      const check = await verifyReleaseAssetsBeforeDispatch(env, {
        jobTag: body.jobTag,
        projectUrl: body.projectUrl,
        video01Url: body.video01Url,
        video02Url: body.video02Url,
        bgmUrl: body.bgmUrl,
        video02Separate: Boolean(body.video02Separate),
      });

      if (!check.hasProjectJson) {
        return NextResponse.json(
          {
            ok: false,
            error: `Thiếu project.json trên GitHub Release ${body.jobTag}.`,
          },
          { status: 409 }
        );
      }

      if (!check.ready) {
        const names = check.missingFiles.map((f) => f.requiredFileName).join(', ');
        return NextResponse.json(
          {
            ok: false,
            awaitingAssets: true,
            missingFiles: check.missingFiles,
            error: `Chưa tìm thấy ${names} trên GitHub Release. Hãy kéo tệp vào ô Attach binaries và bấm Update release trước khi chạy Render.`,
          },
          { status: 409 }
        );
      }

      const distinctV2Url =
        body.video02Url &&
        body.video02Url.trim() !== (body.video01Url?.trim() || '')
          ? body.video02Url
          : undefined;

      await dispatchRenderWorkflow(env, {
        jobTag: body.jobTag,
        projectUrl: body.projectUrl,
        video01Url: body.video01Url,
        video02Url: distinctV2Url,
        bgmUrl: body.bgmUrl,
        fontUrlsJson: body.fontUrlsJson,
        resolution: body.resolution,
        fps: body.fps,
      });

      return NextResponse.json({
        ok: true,
        mode: 'dispatched',
        jobTag: body.jobTag,
        actionsUrl: `https://github.com/${env.owner}/${env.repo}/actions/workflows/${env.workflowId}`,
      });
    }

    if (action === 'one-click') {
      if (!body.project) {
        return NextResponse.json(
          { ok: false, error: 'Thiếu dữ liệu project.json trong request.' },
          { status: 400 }
        );
      }
      if (
        !isHttpUrl(body.video01Url) ||
        !isHttpUrl(body.bgmUrl) ||
        (body.video02Separate && !isHttpUrl(body.video02Url))
      ) {
        return NextResponse.json(
          {
            ok: false,
            error: 'Chế độ 1-Chạm yêu cầu đủ Direct URL hợp lệ cho Video 01 và BGM.',
          },
          { status: 400 }
        );
      }

      const shortId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const jobTag = body.jobTag || `job-${shortId}`;
      const releaseInfo = await createJobReleaseWithProjectJson(env, jobTag, body.project);

      const distinctOneClickV2Url =
        body.video02Url &&
        body.video02Url.trim() !== (body.video01Url?.trim() || '')
          ? body.video02Url
          : undefined;

      await dispatchRenderWorkflow(env, {
        jobTag,
        projectUrl: body.projectUrl,
        video01Url: body.video01Url,
        video02Url: distinctOneClickV2Url,
        bgmUrl: body.bgmUrl,
        fontUrlsJson: body.fontUrlsJson,
        resolution: body.resolution,
        fps: body.fps,
      });

      return NextResponse.json({
        ok: true,
        mode: 'one-click-dispatched',
        owner: env.owner,
        repo: env.repo,
        ...releaseInfo,
        actionsUrl: `https://github.com/${env.owner}/${env.repo}/actions/workflows/${env.workflowId}`,
      });
    }

    return NextResponse.json(
      { ok: false, error: `Action không hợp lệ: ${String(action)}` },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi không xác định khi gọi GitHub API.',
      },
      { status: 500 }
    );
  }
}
