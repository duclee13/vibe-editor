import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  BLUR_RAMP_DELAY_OFFSET,
  CropRect,
  ProjectConfig,
  VIDEO02_CROSSFADE_DURATION,
  getEffectiveBgmDuration,
  getEffectiveVideoDuration,
  getOutputDimensions,
  getProgramDuration,
  getUsableSourceWidth,
  normalizeProjectConfig,
  resolveBlurRampDuration,
  resolveColorGrade,
  resolveEndFadeOut,
  resolveVideo02LoopWindow,
  roundEven,
} from '../../shared/schema';
import {
  computeActiveBarRect,
  computeTimelineEnvelope,
} from '../../shared/overlay-engine';
import { clamp } from './easing';
import { streamOverlayFramesToPipe } from './overlay-renderer';

export interface MediaProbeInfo {
  width: number;
  height: number;
  duration: number;
}

export function probeVideoFile(filePath: string): MediaProbeInfo {
  try {
    const raw = execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height:format=duration',
        '-of',
        'json',
        filePath,
      ],
      { encoding: 'utf8' }
    );
    const parsed = JSON.parse(raw) as {
      streams?: Array<{ width?: number; height?: number }>;
      format?: { duration?: string };
    };
    const stream = parsed.streams?.[0] ?? {};
    const duration = Number(parsed.format?.duration ?? 0);
    return {
      width: stream.width && stream.width > 0 ? stream.width : 1080,
      height: stream.height && stream.height > 0 ? stream.height : 1920,
      duration: Number.isFinite(duration) && duration > 0 ? duration : 10,
    };
  } catch {
    return { width: 1080, height: 1920, duration: 10 };
  }
}

export function probeAudioDuration(filePath: string): number {
  try {
    const raw = execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', filePath],
      { encoding: 'utf8' }
    );
    const parsed = JSON.parse(raw) as { format?: { duration?: string } };
    const dur = Number(parsed.format?.duration ?? 0);
    return Number.isFinite(dur) && dur > 0 ? dur : 10;
  } catch {
    return 10;
  }
}

/**
 * Builds an FFmpeg-compatible chained atempo filter supporting speeds 0.25x to 4.0x.
 */
export function buildAtempoChain(speed: number): string {
  let remaining = clamp(Number.isFinite(speed) && speed > 0 ? speed : 1, 0.25, 4.0);
  const stages: string[] = [];

  while (remaining < 0.5 - 1e-4) {
    stages.push('atempo=0.5');
    remaining /= 0.5;
  }
  while (remaining > 2.0 + 1e-4) {
    stages.push('atempo=2.0');
    remaining /= 2.0;
  }
  if (Math.abs(remaining - 1.0) > 1e-3 || stages.length === 0) {
    stages.push(`atempo=${remaining.toFixed(5)}`);
  }

  return stages.join(',');
}

/**
 * Builds FFmpeg `eq` color-grade clause (`eq=contrast=...:brightness=...:saturation=...,`)
 * when high-contrast deep-black grading is enabled, without altering source files on disk.
 */
export function buildFfmpegColorGradeClause(config: ProjectConfig): string {
  const cg = resolveColorGrade(config.colorGrade);
  if (!cg.enabled) return '';
  if (
    Math.abs(cg.contrast - 1) < 1e-4 &&
    Math.abs(cg.brightness) < 1e-4 &&
    Math.abs(cg.saturation - 1) < 1e-4
  ) {
    return '';
  }
  return `eq=contrast=${cg.contrast.toFixed(4)}:brightness=${cg.brightness.toFixed(4)}:saturation=${cg.saturation.toFixed(4)},`;
}

/**
 * Safely maps crop rectangle from project config's usable source dimensions
 * onto the actual probed pixel dimensions of the input video file, strictly enforcing
 * the mandatory 1.58% right-edge scrollbar pre-crop (`x + w <= usableActualW`).
 */
export function resolveSafeCrop(
  crop: CropRect,
  configSourceW: number,
  configSourceH: number,
  actualW: number,
  actualH: number
): { x: number; y: number; w: number; h: number } {
  const usableActualW = Math.max(4, roundEven(getUsableSourceWidth(actualW)));
  const usableRefW = getUsableSourceWidth(configSourceW > 0 ? configSourceW : actualW);
  const refH = configSourceH > 0 ? configSourceH : actualH;
  const sx = usableActualW / usableRefW;
  const sy = actualH / refH;

  // Support both normalized (<=1) and pixel (>1) crop values seamlessly
  const isNormalized =
    crop.width > 0 && crop.width <= 1 && crop.height > 0 && crop.height <= 1;

  let rawW = isNormalized ? crop.width * usableActualW : crop.width * sx;
  let rawH = isNormalized ? crop.height * actualH : crop.height * sy;
  let rawX = isNormalized ? crop.x * usableActualW : crop.x * sx;
  let rawY = isNormalized ? crop.y * actualH : crop.y * sy;

  if (!Number.isFinite(rawW) || rawW < 4) rawW = usableActualW;
  if (!Number.isFinite(rawH) || rawH < 4) rawH = actualH;
  if (!Number.isFinite(rawX)) rawX = 0;
  if (!Number.isFinite(rawY)) rawY = 0;

  const w = Math.min(usableActualW, roundEven(clamp(rawW, 4, usableActualW)));
  const h = Math.min(actualH, roundEven(clamp(rawH, 4, actualH)));
  const x = Math.round(clamp(rawX, 0, Math.max(0, usableActualW - w)));
  const y = Math.round(clamp(rawY, 0, Math.max(0, actualH - h)));

  return { x, y, w, h };
}

export interface RenderPipelineOptions {
  config: ProjectConfig;
  video01Path: string;
  video02Path: string;
  bgmPath: string;
  outputPath: string;
  fontsDir: string;
  x264Preset?: 'ultrafast' | 'veryfast' | 'fast' | 'medium' | 'slow';
  maxDurationOverride?: number;
}

export interface RenderPipelineResult {
  outputPath: string;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  elapsedSec: number;
}

/**
 * Executes the single-pass hybrid FFmpeg + Skia 4K 60fps-120fps render pipeline.
 */
export async function runHybridRenderPipeline(
  options: RenderPipelineOptions
): Promise<RenderPipelineResult> {
  const { video01Path, video02Path, bgmPath, outputPath, fontsDir } = options;
  const config = normalizeProjectConfig(options.config);

  for (const [label, p] of [
    ['video01', video01Path],
    ['video02', video02Path],
    ['bgm', bgmPath],
  ] as const) {
    if (!fs.existsSync(p)) {
      throw new Error(`Missing required input ${label} at: ${p}`);
    }
  }

  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });

  const v1Probe = probeVideoFile(video01Path);
  const v2Probe = probeVideoFile(video02Path);
  const bgmProbeDur = probeAudioDuration(bgmPath);

  const { width: outW, height: outH, scale1080 } = getOutputDimensions(config.render);
  const fps = config.render.fps || 60;

  // Clamp BGM & Video 01 trim to actual probed durations BEFORE computing getProgramDuration
  const bgmTrimStart = clamp(config.bgm.trimStart || 0, 0, Math.max(0, bgmProbeDur - 0.05));
  const bgmTrimEndRaw =
    config.bgm.trimEnd && config.bgm.trimEnd > bgmTrimStart
      ? Math.min(config.bgm.trimEnd, bgmProbeDur)
      : bgmProbeDur;
  const bgmSpeed = clamp(config.bgm.speed || 1, 0.25, 4.0);
  const clampedBgmEnd = Math.max(bgmTrimStart + 0.1, bgmTrimEndRaw);
  const bgmEffDur = getEffectiveBgmDuration({
    ...config.bgm,
    trimStart: bgmTrimStart,
    trimEnd: clampedBgmEnd,
    speed: bgmSpeed,
  });

  const v1Start = clamp(config.video01.trimStart || 0, 0, Math.max(0, v1Probe.duration - 0.05));
  const v1EndRaw =
    config.video01.trimEnd && config.video01.trimEnd > v1Start
      ? Math.min(config.video01.trimEnd, v1Probe.duration)
      : v1Probe.duration;
  const v1End = Math.max(v1Start + 0.05, v1EndRaw);
  const v1Speed = clamp(config.video01.speed || 1, 0.25, 4.0);
  const v1EffDur = getEffectiveVideoDuration({
    ...config.video01,
    trimStart: v1Start,
    trimEnd: v1End,
    speed: v1Speed,
  });

  const baseConfig: ProjectConfig = {
    ...config,
    bgm: {
      ...config.bgm,
      trimStart: bgmTrimStart,
      trimEnd: clampedBgmEnd,
      speed: bgmSpeed,
    },
    video01: {
      ...config.video01,
      trimStart: v1Start,
      trimEnd: v1End,
      speed: v1Speed,
    },
  };

  const computedTotalDur = getProgramDuration(baseConfig);

  const totalDur =
    options.maxDurationOverride && options.maxDurationOverride > 0
      ? Math.min(computedTotalDur, options.maxDurationOverride)
      : computedTotalDur;

  const effectiveConfig: ProjectConfig = baseConfig;

  const envelope = computeTimelineEnvelope(totalDur * 0.5, effectiveConfig);
  const activateAt = clamp(config.activeBar.activateAt || 0, 0, totalDur);
  const blurStartAt = clamp(activateAt + BLUR_RAMP_DELAY_OFFSET, 0, totalDur);
  const blurRampSec = resolveBlurRampDuration(config.activeBar, config.blurRampDuration);
  const ffmpegRampDur = Math.max(1 / fps, blurRampSec);
  const ffmpegV2FadeDur = Math.max(1 / fps, VIDEO02_CROSSFADE_DURATION);
  const blurSigma = clamp((config.activeBar.blurStrength || 26) * scale1080, 0.5, 250);
  const dimOpacity = clamp(config.activeBar.dimOpacity ?? 0.28, 0, 0.85);

  // Video 01 clone-last-frame pad & crop calculation
  const v1PadDur = Math.max(0.5, totalDur - v1EffDur + 1.0);
  const crop1 = resolveSafeCrop(
    config.video01.crop,
    config.video01.sourceWidth,
    config.video01.sourceHeight,
    v1Probe.width,
    v1Probe.height
  );

  // Video 02 uses the exact same 145:108 crop logic + Row 2 of 5 active bar window + ±X/±Y offset
  const crop2Source =
    config.video02.crop && config.video02.crop.width > 0
      ? config.video02.crop
      : config.video01.crop;
  const crop2 = resolveSafeCrop(
    crop2Source,
    config.video02.sourceWidth || config.video01.sourceWidth,
    config.video02.sourceHeight || config.video01.sourceHeight,
    v2Probe.width,
    v2Probe.height
  );

  const barRect = computeActiveBarRect(outW, outH, config.activeBar);
  const offsetXPx = Math.round((config.activeBar.video2OffsetX || 0) * scale1080);
  const offsetYPx = Math.round((config.activeBar.video2OffsetY || 0) * scale1080);
  const safetyPad = Math.max(64, Math.abs(offsetXPx) + Math.abs(offsetYPx) + 32);
  const barCropX = safetyPad - offsetXPx;
  const barCropY = safetyPad + barRect.y - offsetYPx;

  const v2Win = resolveVideo02LoopWindow(config.video02, config.activeBar, v2Probe.duration);
  const activeNeededSec = Math.max(1 / fps, totalDur - activateAt);
  const phaseEff = v2Win.initialPhaseOffset / v2Win.speed;
  const totalNeededFromLoop = activeNeededSec + phaseEff;
  const extraLoops =
    totalNeededFromLoop > v2Win.effectiveLoopDuration + 1e-3
      ? Math.ceil(totalNeededFromLoop / v2Win.effectiveLoopDuration) - 1
      : 0;
  const loopBufferFrames = Math.min(
    32767,
    Math.max(2, Math.ceil(v2Win.effectiveLoopDuration * fps) + Math.ceil(fps))
  );

  const endFade = resolveEndFadeOut(config.fadeOut);
  const hasVideoEndFade = endFade.enabled && endFade.fadeVideo && totalDur > 0.1;

  const finalBlackFadeClause = hasVideoEndFade
    ? `,fade=t=out:st=${envelope.blackFadeStart.toFixed(4)}:d=${envelope.blackFadeDuration.toFixed(4)}:color=black`
    : '';

  const colorGradeClause = buildFfmpegColorGradeClause(effectiveConfig);

  // Audio chain filters (supports dynamic timeline extending past BGM via apad)
  const bgmActiveDur = Math.min(totalDur, bgmEffDur);
  const bgmVolume = clamp(config.bgm.volume ?? 1, 0, 3);
  const audioFilters: string[] = [
    `atrim=start=${bgmTrimStart.toFixed(4)}:end=${clampedBgmEnd.toFixed(4)}`,
    'asetpts=PTS-STARTPTS',
    buildAtempoChain(bgmSpeed),
    `volume=${bgmVolume.toFixed(4)}`,
  ];
  if ((config.bgm.fadeIn || 0) > 0.01) {
    const fi = Math.min(bgmActiveDur, config.bgm.fadeIn);
    audioFilters.push(`afade=t=in:st=0:d=${fi.toFixed(4)}`);
  }
  if ((config.bgm.fadeOut || 0) > 0.01) {
    const fo = Math.min(bgmActiveDur, config.bgm.fadeOut);
    const foStart = Math.max(0, bgmActiveDur - fo);
    audioFilters.push(`afade=t=out:st=${foStart.toFixed(4)}:d=${fo.toFixed(4)}`);
  }
  if (totalDur > bgmEffDur + 0.02) {
    audioFilters.push(`apad=whole_dur=${totalDur.toFixed(4)}`);
  }
  audioFilters.push(`atrim=0:${totalDur.toFixed(4)}`, 'asetpts=PTS-STARTPTS');
  if (endFade.enabled && endFade.fadeAudio && totalDur > 0.1) {
    const endAudioDur = Math.min(totalDur, clamp(endFade.duration, 0.5, 5.0));
    const endAudioStart = Math.max(0, totalDur - endAudioDur);
    if (endAudioDur > 0.02) {
      audioFilters.push(
        `afade=t=out:st=${endAudioStart.toFixed(4)}:d=${endAudioDur.toFixed(4)}:curve=tri`
      );
    }
  }

  // Single-pass complex filtergraph
  const filterComplex = [
    // 1. Video 01: trim -> speed -> crop -> 4K Lanczos scale -> fps -> eq color grade -> clone-last-frame pad -> split into sharp & blur streams
    `[0:v]trim=start=${v1Start.toFixed(4)}:end=${Math.max(v1Start + 0.05, v1End).toFixed(4)},` +
      `setpts=(PTS-STARTPTS)/${v1Speed.toFixed(5)},` +
      `crop=w=${crop1.w}:h=${crop1.h}:x=${crop1.x}:y=${crop1.y},` +
      `scale=${outW}:${outH}:flags=lanczos,fps=${fps},format=yuv420p,` +
      `${colorGradeClause}` +
      `tpad=stop_mode=clone:stop_duration=${v1PadDur.toFixed(3)},` +
      `trim=duration=${totalDur.toFixed(4)},setpts=PTS-STARTPTS,` +
      `split=2[v1_sharp][v1_blur_in]`,

    // 2. Static Gaussian blur + dim on Video 01, crossfaded smoothly over [T0 + 0.12s, T0 + 0.12s + blurRampDuration]
    `[v1_blur_in]gblur=sigma=${blurSigma.toFixed(2)},` +
      `drawbox=x=0:y=0:w=iw:h=ih:color=black@${dimOpacity.toFixed(4)}:t=fill,` +
      `format=yuva420p,` +
      `fade=t=in:st=${blurStartAt.toFixed(4)}:d=${ffmpegRampDur.toFixed(4)}:alpha=1[v1_blurred]`,

    `[v1_sharp][v1_blurred]overlay=0:0:format=auto:shortest=1[v1_bg]`,

    // 3. Video 02 Row 2/5 active bar with smooth 0.25s dissolve over [T0, T0 + 0.25s]
    `[1:v]trim=start=${v2Win.trimStart.toFixed(4)}:end=${v2Win.trimEnd.toFixed(4)},` +
      `setpts=(PTS-STARTPTS)/${v2Win.speed.toFixed(5)},fps=${fps},` +
      `crop=w=${crop2.w}:h=${crop2.h}:x=${crop2.x}:y=${crop2.y},` +
      (extraLoops > 0
        ? `loop=loop=${extraLoops}:size=${loopBufferFrames}:start=0,setpts=N/(${fps}*TB),`
        : '') +
      `trim=start=${phaseEff.toFixed(4)}:duration=${activeNeededSec.toFixed(4)},setpts=PTS-STARTPTS,` +
      `scale=${outW}:${outH}:flags=lanczos,format=yuv420p,` +
      `pad=w=${outW + safetyPad * 2}:h=${outH + safetyPad * 2}:x=${safetyPad}:y=${safetyPad}:color=#121212,` +
      `crop=w=${barRect.width}:h=${barRect.height}:x=${barCropX}:y=${barCropY},` +
      `${colorGradeClause}` +
      (activateAt > 0.001
        ? `tpad=start_mode=clone:start_duration=${activateAt.toFixed(4)},`
        : '') +
      `trim=duration=${totalDur.toFixed(4)},setpts=PTS-STARTPTS,` +
      `format=yuva420p,` +
      `fade=t=in:st=${activateAt.toFixed(4)}:d=${ffmpegV2FadeDur.toFixed(4)}:alpha=1[v2_bar]`,

    `[v1_bg][v2_bar]overlay=x=0:y=${barRect.y}:format=auto:shortest=1[bg_with_bar]`,

    // 4. Transparent 4K RGBA stream from @napi-rs/canvas via pipe:0 + final fade-out
    `[3:v]format=rgba[ovr]`,
    `[bg_with_bar][ovr]overlay=0:0:format=auto:shortest=1${finalBlackFadeClause},format=yuv420p[v_out]`,

    // 5. BGM audio chain
    `[2:a]${audioFilters.join(',')}[a_out]`,
  ].join(';');

  const preset = options.x264Preset ?? 'medium';

  const ffmpegArgs = [
    '-hide_banner',
    '-loglevel',
    'warning',
    '-y',
    '-i',
    video01Path,
    '-i',
    video02Path,
    '-i',
    bgmPath,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-s',
    `${outW}x${outH}`,
    '-r',
    String(fps),
    '-i',
    'pipe:0',
    '-filter_complex',
    filterComplex,
    '-map',
    '[v_out]',
    '-map',
    '[a_out]',
    '-c:v',
    'libx264',
    '-preset',
    preset,
    '-crf',
    '16',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(fps),
    '-c:a',
    'aac',
    '-b:a',
    '320k',
    '-movflags',
    '+faststart',
    '-t',
    totalDur.toFixed(4),
    outputPath,
  ];

  console.log(
    `[ffmpeg-pipeline] Starting render: ${outW}x${outH} @ ${fps}fps | duration=${totalDur.toFixed(2)}s | preset=${preset}`
  );

  const startedAt = Date.now();
  const ffmpegProc = spawn('ffmpeg', ffmpegArgs, {
    stdio: ['pipe', 'inherit', 'pipe'],
  });

  let stderrLog = '';
  ffmpegProc.stderr.on('data', (chunk: Buffer) => {
    const text = chunk.toString();
    stderrLog += text;
    if (stderrLog.length > 16_000) {
      stderrLog = stderrLog.slice(-16_000);
    }
  });

  const ffmpegExitPromise = new Promise<void>((resolve, reject) => {
    ffmpegProc.on('error', (err) => reject(err));
    ffmpegProc.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with code ${code}:\n${stderrLog}`));
      }
    });
  });

  if (!ffmpegProc.stdin) {
    throw new Error('Failed to open stdin pipe to FFmpeg process.');
  }

  await streamOverlayFramesToPipe({
    width: outW,
    height: outH,
    fps,
    totalDuration: totalDur,
    config: effectiveConfig,
    fontsDir,
    extraFontSearchDirs: [path.dirname(path.resolve(video01Path))],
    targetStream: ffmpegProc.stdin,
    onProgress: (frame, totalFrames, elapsedMs) => {
      const pct = ((frame / totalFrames) * 100).toFixed(1);
      const effFps = (frame / Math.max(0.001, elapsedMs / 1000)).toFixed(1);
      console.log(
        `[render] Frame ${frame}/${totalFrames} (${pct}%) — ${effFps} fps`
      );
    },
  });

  await ffmpegExitPromise;

  const elapsedSec = (Date.now() - startedAt) / 1000;
  console.log(
    `[ffmpeg-pipeline] Completed ${outputPath} in ${elapsedSec.toFixed(2)}s`
  );

  return {
    outputPath,
    width: outW,
    height: outH,
    fps,
    durationSec: totalDur,
    elapsedSec,
  };
}
