import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  BLUR_RAMP_DELAY_OFFSET,
  CropRect,
  ProjectConfig,
  getEffectiveBgmDuration,
  getEffectiveVideoDuration,
  getOutputDimensions,
  getProgramDuration,
  getResolvedBgmClips,
  getResolvedVideo01Clips,
  getResolvedVideo02Clips,
  getUsableSourceWidth,
  hasAdjacentNextClip,
  hasAdjacentPreviousClip,
  normalizeProjectConfig,
  resolveBgmFade,
  resolveColorGrade,
  resolveEndFadeOut,
  resolveMusicBarFade,
  resolveVideo01Fade,
  resolveVideo02LoopWindow,
  roundEven,
} from '../../shared/schema';
import { computeActiveBarRect } from '../../shared/overlay-engine';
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

  // Clamp BGM & Video 01 legacy trim to actual probed durations BEFORE computing getProgramDuration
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
      duration: bgmProbeDur,
      trimStart: bgmTrimStart,
      trimEnd: clampedBgmEnd,
      speed: bgmSpeed,
    },
    video01: {
      ...config.video01,
      duration: v1Probe.duration,
      trimStart: v1Start,
      trimEnd: v1End,
      speed: v1Speed,
    },
    video02: {
      ...config.video02,
      duration: v2Probe.duration,
    },
  };

  const computedTotalDur = getProgramDuration(baseConfig);

  const totalDur =
    options.maxDurationOverride && options.maxDurationOverride > 0
      ? Math.min(computedTotalDur, options.maxDurationOverride)
      : computedTotalDur;

  const effectiveConfig: ProjectConfig = baseConfig;

  const activateAt = clamp(config.activeBar.activateAt || 0, 0, totalDur);
  const blurStartAt = clamp(activateAt + BLUR_RAMP_DELAY_OFFSET, 0, totalDur);
  const defaultV2Fade = resolveMusicBarFade(
    config.video02,
    config.activeBar,
    config.blurRampDuration
  );
  const blurSigma = clamp((config.activeBar.blurStrength || 26) * scale1080, 0.5, 250);
  const dimOpacity = clamp(config.activeBar.dimOpacity ?? 0.28, 0, 0.85);

  const crop1 = resolveSafeCrop(
    config.video01.crop,
    config.video01.sourceWidth,
    config.video01.sourceHeight,
    v1Probe.width,
    v1Probe.height
  );

  // Silently and permanently lock Video 02 crop & 1.58% right pre-crop identically to Video 01
  const crop2 = resolveSafeCrop(
    config.video01.crop,
    config.video01.sourceWidth,
    config.video01.sourceHeight,
    v2Probe.width,
    v2Probe.height
  );

  const barRect = computeActiveBarRect(outW, outH, config.activeBar);
  const safetyPad = 64;
  const barCropX = safetyPad;
  const barCropY = safetyPad + barRect.y;

  const endFade = resolveEndFadeOut(config.fadeOut);
  const hasVideoEndFade = endFade.enabled && endFade.fadeVideo && totalDur > 0.1;

  let finalBlackFadeClause = '';
  if (hasVideoEndFade) {
    const reqBlackTail = clamp(endFade.blackTailDuration, 0, Math.max(0, totalDur * 0.25));
    const maxFadeAvail = Math.max(0.05, totalDur - reqBlackTail);
    const effBlackFadeDur = Math.max(
      0.05,
      Math.min(maxFadeAvail, clamp(endFade.duration, 0.1, 5.0))
    );
    const effBlackTail = Number(
      Math.min(reqBlackTail, Math.max(0, totalDur - effBlackFadeDur)).toFixed(4)
    );
    const effBlackFadeStart = Math.max(0, totalDur - effBlackFadeDur - effBlackTail);
    finalBlackFadeClause = `,fade=t=out:st=${effBlackFadeStart.toFixed(4)}:d=${effBlackFadeDur.toFixed(4)}:color=black`;
  }

  const colorGradeClause = buildFfmpegColorGradeClause(effectiveConfig);
  const filterClauses: string[] = [];

  // ================= 1. VIDEO 01 STREAM ([v1_sharp_src]) =================
  const hasExplicitV1 = Array.isArray(config.video01.clips);
  if (!hasExplicitV1) {
    const v1PadDur = Math.max(0.5, totalDur - v1EffDur + 1.0);
    const v1Fade = resolveVideo01Fade(config.video01);
    const effV1In = clamp(v1Fade.fadeIn, 0, totalDur);
    const effV1Out = hasVideoEndFade
      ? 0
      : clamp(v1Fade.fadeOut, 0, Math.max(0, totalDur - effV1In));
    const v1FadeClauses: string[] = [];
    if (effV1In > 0.005) {
      v1FadeClauses.push(`fade=t=in:st=0:d=${Math.max(1 / fps, effV1In).toFixed(4)}:color=black`);
    }
    if (effV1Out > 0.005) {
      const outStart = Math.max(0, totalDur - effV1Out);
      v1FadeClauses.push(
        `fade=t=out:st=${outStart.toFixed(4)}:d=${Math.max(1 / fps, effV1Out).toFixed(4)}:color=black`
      );
    }
    filterClauses.push(
      `[0:v]trim=start=${v1Start.toFixed(4)}:end=${Math.max(v1Start + 0.05, v1End).toFixed(4)},` +
        `setpts=(PTS-STARTPTS)/${v1Speed.toFixed(5)},` +
        `crop=w=${crop1.w}:h=${crop1.h}:x=${crop1.x}:y=${crop1.y},` +
        `scale=${outW}:${outH}:flags=lanczos,fps=${fps},format=yuv420p,` +
        `${colorGradeClause}` +
        `tpad=stop_mode=clone:stop_duration=${v1PadDur.toFixed(3)},` +
        `trim=duration=${totalDur.toFixed(4)},setpts=PTS-STARTPTS` +
        (v1FadeClauses.length > 0 ? `,${v1FadeClauses.join(',')}` : '') +
        `[v1_sharp_src]`
    );
  } else {
    const allV1Clips = getResolvedVideo01Clips(effectiveConfig);
    const activeV1Clips = allV1Clips.filter(
      (c) => c.timelineStart < totalDur - 0.01 && c.timelineEnd > 0.01
    );

    filterClauses.push(
      `color=c=black:s=${outW}x${outH}:r=${fps}:d=${totalDur.toFixed(4)},format=yuv420p[v1_acc_0]`
    );

    if (activeV1Clips.length === 0) {
      filterClauses.push(`[v1_acc_0]null[v1_sharp_src]`);
    } else {
      if (activeV1Clips.length > 1) {
        filterClauses.push(
          `[0:v]split=${activeV1Clips.length}${activeV1Clips.map((_, i) => `[v1_in_${i}]`).join('')}`
        );
      }
      activeV1Clips.forEach((clip, i) => {
        const srcPad = activeV1Clips.length > 1 ? `[v1_in_${i}]` : `[0:v]`;
        const tlS = clamp(clip.timelineStart, 0, Math.max(0, totalDur - 0.02));
        const tlE = clamp(clip.timelineEnd, tlS + 0.02, totalDur);
        const clipDur = Math.max(1 / fps, tlE - tlS);
        const cSpd = clamp(clip.speed ?? v1Speed, 0.25, 4.0);
        const srcS = clamp(clip.sourceStart, 0, Math.max(0, v1Probe.duration - 0.05));
        const srcE = clamp(clip.sourceEnd, srcS + 0.05, v1Probe.duration);
        const effSrc = Math.max(0.05, (srcE - srcS) / cSpd);
        const extraPad = clipDur > effSrc + 0.02 ? clipDur - effSrc + 0.25 : 0;

        const adjacentPrev = hasAdjacentPreviousClip(allV1Clips, clip);
        const adjacentNext = hasAdjacentNextClip(allV1Clips, clip);
        const cFade = resolveVideo01Fade(config.video01, clip);
        const effIn =
          adjacentPrev && clip.fadeIn === undefined ? 0 : clamp(cFade.fadeIn, 0, clipDur);
        const suppressEndDoubleFade = hasVideoEndFade && tlE >= totalDur - 0.05;
        const effOut =
          suppressEndDoubleFade || (adjacentNext && clip.fadeOut === undefined)
            ? 0
            : clamp(cFade.fadeOut, 0, Math.max(0, clipDur - effIn));
        const cFadeParts: string[] = [];
        if (effIn > 0.005) {
          cFadeParts.push(`fade=t=in:st=0:d=${Math.max(1 / fps, effIn).toFixed(4)}:color=black`);
        }
        if (effOut > 0.005) {
          const outSt = Math.max(0, clipDur - effOut);
          cFadeParts.push(
            `fade=t=out:st=${outSt.toFixed(4)}:d=${Math.max(1 / fps, effOut).toFixed(4)}:color=black`
          );
        }

        filterClauses.push(
          `${srcPad}trim=start=${srcS.toFixed(4)}:end=${srcE.toFixed(4)},` +
            `setpts=(PTS-STARTPTS)/${cSpd.toFixed(5)},` +
            `crop=w=${crop1.w}:h=${crop1.h}:x=${crop1.x}:y=${crop1.y},` +
            `scale=${outW}:${outH}:flags=lanczos,fps=${fps},format=yuv420p,` +
            `${colorGradeClause}` +
            (extraPad > 0 ? `tpad=stop_mode=clone:stop_duration=${extraPad.toFixed(3)},` : '') +
            `trim=duration=${clipDur.toFixed(4)},` +
            (cFadeParts.length > 0 ? `${cFadeParts.join(',')},` : '') +
            `setpts=PTS-STARTPTS+${tlS.toFixed(4)}/TB[v1_clip_${i}]`
        );
        filterClauses.push(
          `[v1_acc_${i}][v1_clip_${i}]overlay=0:0:enable='between(t,${tlS.toFixed(4)},${tlE.toFixed(4)})':eof_action=pass[v1_acc_${i + 1}]`
        );
      });
      filterClauses.push(`[v1_acc_${activeV1Clips.length}]null[v1_sharp_src]`);
    }
  }

  // ================= 2 & 3. BLUR+DIM & VIDEO 02 ROW 2 BAR ([bg_with_bar]) =================
  const hasExplicitV2 = Array.isArray(config.video02.clips);
  if (!hasExplicitV2) {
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

    const effV2In = clamp(defaultV2Fade.fadeIn, 0, activeNeededSec);
    const effV2Out = clamp(defaultV2Fade.fadeOut, 0, Math.max(0, activeNeededSec - effV2In));
    const effBlurIn = clamp(defaultV2Fade.blurRampIn, 0, activeNeededSec);
    const effBlurOut = effV2Out;

    const ffmpegBlurIn = Math.max(1 / fps, effBlurIn);
    const ffmpegV2In = Math.max(1 / fps, effV2In);
    const blurOutClause =
      effBlurOut > 0.005
        ? `,fade=t=out:st=${Math.max(blurStartAt, totalDur - effBlurOut).toFixed(4)}:d=${Math.max(1 / fps, effBlurOut).toFixed(4)}:alpha=1`
        : '';
    const v2OutClause =
      effV2Out > 0.005
        ? `,fade=t=out:st=${Math.max(activateAt, totalDur - effV2Out).toFixed(4)}:d=${Math.max(1 / fps, effV2Out).toFixed(4)}:alpha=1`
        : '';

    filterClauses.push(
      `[v1_sharp_src]split=2[v1_sharp][v1_blur_in]`,
      `[v1_blur_in]gblur=sigma=${blurSigma.toFixed(2)},` +
        `drawbox=x=0:y=0:w=iw:h=ih:color=black@${dimOpacity.toFixed(4)}:t=fill,` +
        `format=yuva420p,` +
        `fade=t=in:st=${blurStartAt.toFixed(4)}:d=${ffmpegBlurIn.toFixed(4)}:alpha=1${blurOutClause}[v1_blurred]`,
      `[v1_sharp][v1_blurred]overlay=0:0:format=auto:shortest=1[v1_bg]`,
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
        `fade=t=in:st=${activateAt.toFixed(4)}:d=${ffmpegV2In.toFixed(4)}:alpha=1${v2OutClause}[v2_bar]`,
      `[v1_bg][v2_bar]overlay=x=0:y=${barRect.y}:format=auto:shortest=1[bg_with_bar]`
    );
  } else {
    const allV2Clips = getResolvedVideo02Clips(effectiveConfig);
    const activeV2Clips = allV2Clips.filter(
      (c) => c.timelineStart < totalDur - 0.01 && c.timelineEnd > 0.01
    );

    if (activeV2Clips.length === 0) {
      filterClauses.push(`[v1_sharp_src]null[bg_with_bar]`);
    } else {
      filterClauses.push(
        `[v1_sharp_src]split=2[v1_bg_0][v1_blur_master_in]`,
        `[v1_blur_master_in]gblur=sigma=${blurSigma.toFixed(2)},` +
          `drawbox=x=0:y=0:w=iw:h=ih:color=black@${dimOpacity.toFixed(4)}:t=fill,` +
          `format=yuva420p[v1_blur_master]`
      );

      if (activeV2Clips.length > 1) {
        filterClauses.push(
          `[v1_blur_master]split=${activeV2Clips.length}${activeV2Clips.map((_, j) => `[v1_blur_in_${j}]`).join('')}`,
          `[1:v]split=${activeV2Clips.length}${activeV2Clips.map((_, j) => `[v2_in_${j}]`).join('')}`
        );
      }

      // Blur+Dim overlay per V2 clip
      activeV2Clips.forEach((clip, j) => {
        const blurInPad = activeV2Clips.length > 1 ? `[v1_blur_in_${j}]` : `[v1_blur_master]`;
        const tlS = clamp(clip.timelineStart, 0, Math.max(0, totalDur - 0.02));
        const tlE = clamp(clip.timelineEnd, tlS + 0.02, totalDur);
        const clipDur = Math.max(1 / fps, tlE - tlS);
        const adjacentPrev = hasAdjacentPreviousClip(allV2Clips, clip);
        const adjacentNext = hasAdjacentNextClip(allV2Clips, clip);
        const cFade = resolveMusicBarFade(
          config.video02,
          config.activeBar,
          config.blurRampDuration,
          clip
        );
        const seamlessPrev =
          adjacentPrev && (clip.fadeIn === undefined || clip.fadeIn <= 0.005);
        const effIn = seamlessPrev ? 0 : clamp(cFade.blurRampIn, 0, clipDur);
        const effOut =
          adjacentNext && (clip.fadeOut === undefined || clip.fadeOut <= 0.005)
            ? 0
            : clamp(cFade.fadeOut, 0, Math.max(0, clipDur - effIn));

        const blurFades: string[] = [];
        if (!seamlessPrev) {
          const cBlurStart = clamp(tlS + BLUR_RAMP_DELAY_OFFSET, 0, totalDur);
          blurFades.push(
            `fade=t=in:st=${cBlurStart.toFixed(4)}:d=${Math.max(1 / fps, effIn).toFixed(4)}:alpha=1`
          );
        }
        if (effOut > 0.005) {
          const outSt = Math.max(tlS, tlE - effOut);
          blurFades.push(
            `fade=t=out:st=${outSt.toFixed(4)}:d=${Math.max(1 / fps, effOut).toFixed(4)}:alpha=1`
          );
        }

        if (blurFades.length === 0) {
          filterClauses.push(`${blurInPad}null[v1_blur_c${j}]`);
        } else {
          filterClauses.push(`${blurInPad}${blurFades.join(',')}[v1_blur_c${j}]`);
        }
        filterClauses.push(
          `[v1_bg_${j}][v1_blur_c${j}]overlay=0:0:enable='between(t,${tlS.toFixed(4)},${tlE.toFixed(4)})':format=auto:eof_action=pass[v1_bg_${j + 1}]`
        );
      });

      filterClauses.push(`[v1_bg_${activeV2Clips.length}]null[v2_acc_0]`);

      // Row 2 Music Bar overlay per V2 clip
      activeV2Clips.forEach((clip, j) => {
        const v2SrcPad = activeV2Clips.length > 1 ? `[v2_in_${j}]` : `[1:v]`;
        const tlS = clamp(clip.timelineStart, 0, Math.max(0, totalDur - 0.02));
        const tlE = clamp(clip.timelineEnd, tlS + 0.02, totalDur);
        const clipDur = Math.max(1 / fps, tlE - tlS);
        const adjacentPrev = hasAdjacentPreviousClip(allV2Clips, clip);
        const adjacentNext = hasAdjacentNextClip(allV2Clips, clip);
        const cFade = resolveMusicBarFade(
          config.video02,
          config.activeBar,
          config.blurRampDuration,
          clip
        );
        const effIn =
          adjacentPrev && clip.fadeIn === undefined ? 0 : clamp(cFade.fadeIn, 0, clipDur);
        const effOut =
          adjacentNext && clip.fadeOut === undefined
            ? 0
            : clamp(cFade.fadeOut, 0, Math.max(0, clipDur - effIn));

        const cSpd = clamp(clip.speed ?? config.video02.speed ?? 1, 0.25, 4.0);
        const srcS = clamp(clip.sourceStart, 0, Math.max(0, v2Probe.duration - 0.05));
        const srcE = clamp(clip.sourceEnd, srcS + 0.05, v2Probe.duration);
        const effSrcLoopDur = Math.max(0.05, (srcE - srcS) / cSpd);
        const cExtraLoops =
          clipDur > effSrcLoopDur + 1e-3 ? Math.ceil(clipDur / effSrcLoopDur) - 1 : 0;
        const cLoopBuf = Math.min(
          32767,
          Math.max(2, Math.ceil(effSrcLoopDur * fps) + Math.ceil(fps))
        );

        const v2ClipFades: string[] = [];
        if (effIn > 0.005) {
          v2ClipFades.push(
            `fade=t=in:st=0:d=${Math.max(1 / fps, effIn).toFixed(4)}:alpha=1`
          );
        }
        if (effOut > 0.005) {
          const outSt = Math.max(0, clipDur - effOut);
          v2ClipFades.push(
            `fade=t=out:st=${outSt.toFixed(4)}:d=${Math.max(1 / fps, effOut).toFixed(4)}:alpha=1`
          );
        }

        filterClauses.push(
          `${v2SrcPad}trim=start=${srcS.toFixed(4)}:end=${srcE.toFixed(4)},` +
            `setpts=(PTS-STARTPTS)/${cSpd.toFixed(5)},fps=${fps},` +
            `crop=w=${crop2.w}:h=${crop2.h}:x=${crop2.x}:y=${crop2.y},` +
            (cExtraLoops > 0
              ? `loop=loop=${cExtraLoops}:size=${cLoopBuf}:start=0,setpts=N/(${fps}*TB),`
              : '') +
            `trim=duration=${clipDur.toFixed(4)},setpts=PTS-STARTPTS,` +
            `scale=${outW}:${outH}:flags=lanczos,format=yuv420p,` +
            `pad=w=${outW + safetyPad * 2}:h=${outH + safetyPad * 2}:x=${safetyPad}:y=${safetyPad}:color=#121212,` +
            `crop=w=${barRect.width}:h=${barRect.height}:x=${barCropX}:y=${barCropY},` +
            `${colorGradeClause}` +
            `format=yuva420p,` +
            (v2ClipFades.length > 0 ? `${v2ClipFades.join(',')},` : '') +
            `setpts=PTS-STARTPTS+${tlS.toFixed(4)}/TB[v2_bar_c${j}]`
        );
        filterClauses.push(
          `[v2_acc_${j}][v2_bar_c${j}]overlay=x=0:y=${barRect.y}:enable='between(t,${tlS.toFixed(4)},${tlE.toFixed(4)})':format=auto:eof_action=pass[v2_acc_${j + 1}]`
        );
      });

      filterClauses.push(`[v2_acc_${activeV2Clips.length}]null[bg_with_bar]`);
    }
  }

  // ================= 4. TRANSPARENT 4K SKIA OVERLAY STREAM ([v_out]) =================
  filterClauses.push(
    `[3:v]format=rgba[ovr]`,
    `[bg_with_bar][ovr]overlay=0:0:format=auto:shortest=1${finalBlackFadeClause},format=yuv420p[v_out]`
  );

  // ================= 5. BGM AUDIO CHAIN ([a_out]) =================
  const hasExplicitBgm = Array.isArray(config.bgm.clips);
  if (!hasExplicitBgm) {
    const bgmActiveDur = Math.min(totalDur, bgmEffDur);
    const bgmVolume = clamp(config.bgm.volume ?? 1, 0, 3);
    const bgmFade = resolveBgmFade(config.bgm);
    const effBgmIn = clamp(bgmFade.fadeIn, 0, bgmActiveDur);
    const effBgmOut = clamp(bgmFade.fadeOut, 0, Math.max(0, bgmActiveDur - effBgmIn));
    const audioFilters: string[] = [
      `atrim=start=${bgmTrimStart.toFixed(4)}:end=${clampedBgmEnd.toFixed(4)}`,
      'asetpts=PTS-STARTPTS',
      buildAtempoChain(bgmSpeed),
      `volume=${bgmVolume.toFixed(4)}`,
    ];
    if (effBgmIn > 0.01) {
      audioFilters.push(`afade=t=in:st=0:d=${effBgmIn.toFixed(4)}:curve=qsin`);
    }
    if (effBgmOut > 0.01) {
      const foStart = Math.max(0, bgmActiveDur - effBgmOut);
      audioFilters.push(`afade=t=out:st=${foStart.toFixed(4)}:d=${effBgmOut.toFixed(4)}:curve=qsin`);
    }
    if (totalDur > bgmEffDur + 0.02) {
      audioFilters.push(`apad=whole_dur=${totalDur.toFixed(4)}`);
    }
    audioFilters.push(`atrim=0:${totalDur.toFixed(4)}`, 'asetpts=PTS-STARTPTS');
    // Unified Master Audio Fade-Out (default 1.40s ending cleanly at T with curve=qsin; skipped if BGM clip already has custom fadeOut)
    if (effBgmOut <= 0.01 && endFade.enabled && endFade.fadeAudio && totalDur > 0.1) {
      const endAudioDur = Math.min(totalDur, clamp(endFade.audioDuration, 0.1, 5.0));
      const endAudioStart = Math.max(0, totalDur - endAudioDur);
      if (endAudioDur > 0.02) {
        audioFilters.push(
          `afade=t=out:st=${endAudioStart.toFixed(4)}:d=${endAudioDur.toFixed(4)}:curve=qsin`
        );
      }
    }
    filterClauses.push(`[2:a]${audioFilters.join(',')}[a_out]`);
  } else {
    const allBgmClips = getResolvedBgmClips(effectiveConfig);
    const activeBgmClips = allBgmClips.filter(
      (c) => c.timelineStart < totalDur - 0.01 && c.timelineEnd > 0.01
    );

    if (activeBgmClips.length === 0) {
      filterClauses.push(
        `anullsrc=r=44100:cl=stereo,atrim=0:${totalDur.toFixed(4)},asetpts=PTS-STARTPTS[a_out]`
      );
    } else {
      if (activeBgmClips.length > 1) {
        filterClauses.push(
          `[2:a]asplit=${activeBgmClips.length}${activeBgmClips.map((_, k) => `[bgm_in_${k}]`).join('')}`
        );
      }

      let endingClipHasOwnFadeOut = false;

      activeBgmClips.forEach((clip, k) => {
        const srcPad = activeBgmClips.length > 1 ? `[bgm_in_${k}]` : `[2:a]`;
        const tlS = clamp(clip.timelineStart, 0, Math.max(0, totalDur - 0.02));
        const tlE = clamp(clip.timelineEnd, tlS + 0.02, totalDur);
        const clipDur = Math.max(0.05, tlE - tlS);
        const cSpd = clamp(clip.speed ?? bgmSpeed, 0.25, 4.0);
        const cVol = clamp(clip.volume ?? config.bgm.volume ?? 1, 0, 3);
        const srcS = clamp(clip.sourceStart, 0, Math.max(0, bgmProbeDur - 0.05));
        const srcE = clamp(clip.sourceEnd, srcS + 0.05, bgmProbeDur);
        const delayMs = Math.max(0, Math.round(tlS * 1000));

        const adjacentPrev = hasAdjacentPreviousClip(allBgmClips, clip);
        const adjacentNext = hasAdjacentNextClip(allBgmClips, clip);
        const cFade = resolveBgmFade(config.bgm, clip);
        const effIn =
          adjacentPrev && clip.fadeIn === undefined ? 0 : clamp(cFade.fadeIn, 0, clipDur);
        const effOut =
          adjacentNext && clip.fadeOut === undefined
            ? 0
            : clamp(cFade.fadeOut, 0, Math.max(0, clipDur - effIn));
        if (k === activeBgmClips.length - 1 && effOut > 0.01) {
          endingClipHasOwnFadeOut = true;
        }

        const parts: string[] = [
          `atrim=start=${srcS.toFixed(4)}:end=${srcE.toFixed(4)}`,
          'asetpts=PTS-STARTPTS',
          buildAtempoChain(cSpd),
          `atrim=0:${clipDur.toFixed(4)}`,
          'asetpts=PTS-STARTPTS',
          `volume=${cVol.toFixed(4)}`,
        ];
        if (effIn > 0.01) {
          parts.push(`afade=t=in:st=0:d=${effIn.toFixed(4)}:curve=qsin`);
        }
        if (effOut > 0.01) {
          const foStart = Math.max(0, clipDur - effOut);
          parts.push(`afade=t=out:st=${foStart.toFixed(4)}:d=${effOut.toFixed(4)}:curve=qsin`);
        }
        if (delayMs > 0) {
          parts.push(`adelay=${delayMs}|${delayMs}`);
        }
        filterClauses.push(`${srcPad}${parts.join(',')}[bgm_c${k}]`);
      });

      if (activeBgmClips.length > 1) {
        filterClauses.push(
          `${activeBgmClips.map((_, k) => `[bgm_c${k}]`).join('')}amix=inputs=${activeBgmClips.length}:duration=longest:normalize=0[bgm_mixed]`
        );
      } else {
        filterClauses.push(`[bgm_c0]anull[bgm_mixed]`);
      }

      const masterTail: string[] = [
        `apad=whole_dur=${totalDur.toFixed(4)}`,
        `atrim=0:${totalDur.toFixed(4)}`,
        'asetpts=PTS-STARTPTS',
      ];
      if (!endingClipHasOwnFadeOut && endFade.enabled && endFade.fadeAudio && totalDur > 0.1) {
        const endAudioDur = Math.min(totalDur, clamp(endFade.audioDuration, 0.1, 5.0));
        const endAudioStart = Math.max(0, totalDur - endAudioDur);
        if (endAudioDur > 0.02) {
          masterTail.push(
            `afade=t=out:st=${endAudioStart.toFixed(4)}:d=${endAudioDur.toFixed(4)}:curve=qsin`
          );
        }
      }
      filterClauses.push(`[bgm_mixed]${masterTail.join(',')}[a_out]`);
    }
  }

  const filterComplex = filterClauses.join(';');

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
