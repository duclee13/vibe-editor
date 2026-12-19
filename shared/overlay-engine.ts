import {
  BLUR_RAMP_DELAY_OFFSET,
  DEFAULT_STAR_ROTATION_SPEED,
  EasingPreset,
  EntryDirection,
  LyricLine,
  LyricSegment,
  LyricStyleConfig,
  MUSIC_BAR_ROW_HEIGHT_NORM,
  MUSIC_BAR_ROW_TOP_NORM,
  ProjectConfig,
  TextAnimationParams,
  TextCaseMode,
  TextLoopPreset,
  createDefaultLyricStyle,
  ensureLineSpans,
  findActiveClipAtTime,
  getProgramDuration,
  getResolvedHeaderClips,
  getResolvedVideo01Clips,
  getResolvedVideo02Clips,
  hasAdjacentNextClip,
  hasAdjacentPreviousClip,
  resolveEndFadeOut,
  resolveHeaderConfig,
  resolveMusicBarFade,
  resolveMusicBarGlow,
  resolveMusicBarShadow,
  resolveVideo01Fade,
  tokenizeWords,
} from './schema';
import { clamp, solveCubicBezier } from './easing';

/**
 * Silky quadratic ease-out curve for Fade-In (`0 -> 1`): `1 - (1 - t)^2`.
 * Shared 1:1 across Browser Canvas preview and 4K Skia renderer.
 */
export function easeOutFadeIn(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 2);
}

/**
 * Silky cosine ease-in-out curve for Fade-Out (`1 -> 0`): `0.5 * (1 + cos(PI * t))`.
 * Shared 1:1 across Browser Canvas preview and 4K Skia renderer.
 */
export function easeCosineFadeOut(t: number): number {
  const x = clamp(t, 0, 1);
  return 0.5 * (1 + Math.cos(Math.PI * x));
}

/**
 * Smooth cosine ease-in-out ramp (`0 -> 1`) for the unified Master Visual Fade-to-Black curtain:
 * `0.5 * (1 - cos(PI * t))`.
 */
export function easeMasterBlackFade(t: number): number {
  const x = clamp(t, 0, 1);
  return 0.5 * (1 - Math.cos(Math.PI * x));
}

/**
 * Smooth quarter-sine audio fade-out curve (`1 -> 0`): `cos((PI / 2) * t)`.
 * Matches FFmpeg `afade=t=out:curve=qsin` exactly across Browser Preview and 4K Export.
 */
export function easeQuarterSineFadeOut(t: number): number {
  const x = clamp(t, 0, 1);
  return Math.cos((Math.PI / 2) * x);
}

/**
 * Minimal Canvas2D interface shared by both Browser CanvasRenderingContext2D
 * and @napi-rs/canvas SKRSContext2D so 100% of overlay math is identical.
 */
export interface OverlayCanvasContext {
  save(): void;
  restore(): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    counterclockwise?: boolean
  ): void;
  ellipse(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
    counterclockwise?: boolean
  ): void;
  fill(): void;
  stroke(): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  scale(x: number, y: number): void;
  fillText(text: string, x: number, y: number): void;
  strokeText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  getTransform?(): { a: number; b: number; c: number; d: number; e: number; f: number };
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient;
  createRadialGradient(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number
  ): CanvasGradient;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  globalAlpha: number;
  globalCompositeOperation?: GlobalCompositeOperation | string;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  filter?: string;
}

export interface TimelineEnvelope {
  totalDuration: number;
  /** 0..1 opacity of Video 01 over black (smooth ease-out Fade-In & cosine Fade-Out) */
  video01Alpha: number;
  /** 0..1 opacity of active Video 02 Row 2 bar (smooth ease-out Fade-In & cosine Fade-Out) */
  video02Alpha: number;
  /** 0..1 opacity of Gaussian blur, dim, Row 2 outer shadows & sheer white backlit glow */
  activeLayerAlpha: number;
  /** 0..1 visibility factor applied to overlays during unblur outro */
  overlayOutroFactor: number;
  /** 0..1 opacity of optional master black fade-out curtain at end of video */
  blackFadeAlpha: number;
  /** Exact timing constants shared with FFmpeg pipeline */
  video01FadeInDuration: number;
  video01FadeOutDuration: number;
  video02FadeStart: number;
  video02FadeDuration: number;
  video02FadeOutDuration: number;
  blurRampStart: number;
  blurRampDuration: number;
  blurFadeOutDuration: number;
  unblurStart: number;
  unblurDuration: number;
  blackFadeStart: number;
  blackFadeDuration: number;
  blackTailDuration: number;
}

export function computeTimelineEnvelope(
  timeSec: number,
  config: ProjectConfig
): TimelineEnvelope {
  const totalDuration = getProgramDuration(config);
  const activateAt = Math.max(0, config.activeBar.activateAt);
  const blurRampStart = activateAt + BLUR_RAMP_DELAY_OFFSET;
  const endFade = resolveEndFadeOut(config.fadeOut);
  const hasMasterBlackFade = endFade.enabled && endFade.fadeVideo && totalDuration > 0.1;

  // 0. Video 01 smooth Fade-In (0.00s default) & optional per-clip Fade-Out (0.00s default)
  const defaultV1Fade = resolveVideo01Fade(config.video01);
  let video01Alpha = 1;
  let video01FadeInDuration = defaultV1Fade.fadeIn;
  let video01FadeOutDuration = defaultV1Fade.fadeOut;

  if (Array.isArray(config.video01.clips)) {
    const v1Clips = getResolvedVideo01Clips(config);
    const activeV1 = findActiveClipAtTime(v1Clips, timeSec);
    if (!activeV1) {
      video01Alpha = 0;
    } else {
      const clipDur = Math.max(0.05, activeV1.timelineEnd - activeV1.timelineStart);
      const adjacentPrev = hasAdjacentPreviousClip(v1Clips, activeV1);
      const adjacentNext = hasAdjacentNextClip(v1Clips, activeV1);
      const resolved = resolveVideo01Fade(config.video01, activeV1);
      const effIn =
        adjacentPrev && activeV1.fadeIn === undefined ? 0 : clamp(resolved.fadeIn, 0, clipDur);
      const suppressEndDoubleFade =
        hasMasterBlackFade && activeV1.timelineEnd >= totalDuration - 0.05;
      const effOut =
        suppressEndDoubleFade || (adjacentNext && activeV1.fadeOut === undefined)
          ? 0
          : clamp(resolved.fadeOut, 0, Math.max(0, clipDur - effIn));
      video01FadeInDuration = effIn;
      video01FadeOutDuration = effOut;

      const clipLocal = Math.max(0, timeSec - activeV1.timelineStart);
      const clipRem = Math.max(0, activeV1.timelineEnd - timeSec);
      const inA = effIn <= 0.005 ? 1 : easeOutFadeIn(clipLocal / effIn);
      const outA =
        effOut <= 0.005 || clipRem >= effOut
          ? 1
          : easeCosineFadeOut(1 - clipRem / effOut);
      video01Alpha = clamp(inA * outA, 0, 1);
    }
  } else {
    const effIn = clamp(defaultV1Fade.fadeIn, 0, totalDuration);
    const effOut = hasMasterBlackFade
      ? 0
      : clamp(defaultV1Fade.fadeOut, 0, Math.max(0, totalDuration - effIn));
    video01FadeInDuration = effIn;
    video01FadeOutDuration = effOut;
    const rem = Math.max(0, totalDuration - timeSec);
    const inA = effIn <= 0.005 ? 1 : easeOutFadeIn(timeSec / effIn);
    const outA = effOut <= 0.005 || rem >= effOut ? 1 : easeCosineFadeOut(1 - rem / effOut);
    video01Alpha = clamp(inA * outA, 0, 1);
  }

  // 1 & 2. Music Bar (Video 02 + Row 2 White Glow) & Background Blur Fade-In (0.35s default) / optional per-clip Fade-Out (0.00s default)
  const defaultV2Fade = resolveMusicBarFade(
    config.video02,
    config.activeBar,
    config.blurRampDuration
  );
  let v2EntryFactor = 0;
  let v2ExitFactor = 1;
  let blurEntryFactor = 0;
  let blurExitFactor = 1;
  let effV2FadeIn = defaultV2Fade.fadeIn;
  let effV2FadeOut = defaultV2Fade.fadeOut;
  let effBlurRampIn = defaultV2Fade.blurRampIn;
  let effBlurFadeOut = defaultV2Fade.fadeOut;

  if (Array.isArray(config.video02.clips)) {
    const v2Clips = getResolvedVideo02Clips(config);
    const activeV2 = findActiveClipAtTime(v2Clips, timeSec);
    if (activeV2) {
      const clipDur = Math.max(0.05, activeV2.timelineEnd - activeV2.timelineStart);
      const adjacentPrev = hasAdjacentPreviousClip(v2Clips, activeV2);
      const adjacentNext = hasAdjacentNextClip(v2Clips, activeV2);
      const clipFade = resolveMusicBarFade(
        config.video02,
        config.activeBar,
        config.blurRampDuration,
        activeV2
      );
      effV2FadeIn =
        adjacentPrev && activeV2.fadeIn === undefined
          ? 0
          : clamp(clipFade.fadeIn, 0, clipDur);
      effV2FadeOut =
        adjacentNext && activeV2.fadeOut === undefined
          ? 0
          : clamp(clipFade.fadeOut, 0, Math.max(0, clipDur - effV2FadeIn));
      effBlurRampIn =
        adjacentPrev && activeV2.fadeIn === undefined
          ? 0
          : clamp(clipFade.blurRampIn, 0, clipDur);
      effBlurFadeOut = effV2FadeOut;

      const clipLocal = Math.max(0, timeSec - activeV2.timelineStart);
      const clipRem = Math.max(0, activeV2.timelineEnd - timeSec);

      v2EntryFactor =
        effV2FadeIn <= 0.005 ? 1 : easeOutFadeIn(clipLocal / effV2FadeIn);

      if (adjacentPrev && (activeV2.fadeIn === undefined || activeV2.fadeIn <= 0.005)) {
        blurEntryFactor = 1;
      } else {
        const clipBlurStart = activeV2.timelineStart + BLUR_RAMP_DELAY_OFFSET;
        if (timeSec >= clipBlurStart) {
          blurEntryFactor =
            effBlurRampIn <= 0.005
              ? 1
              : easeOutFadeIn((timeSec - clipBlurStart) / effBlurRampIn);
        }
      }

      if (effV2FadeOut > 0.005 && clipRem < effV2FadeOut) {
        const outAlpha = easeCosineFadeOut(1 - clipRem / effV2FadeOut);
        v2ExitFactor = outAlpha;
        blurExitFactor = outAlpha;
      }
    }
  } else {
    const clipDur = Math.max(0.05, totalDuration - activateAt);
    effV2FadeIn = clamp(defaultV2Fade.fadeIn, 0, clipDur);
    effV2FadeOut = clamp(defaultV2Fade.fadeOut, 0, Math.max(0, clipDur - effV2FadeIn));
    effBlurRampIn = clamp(defaultV2Fade.blurRampIn, 0, clipDur);
    effBlurFadeOut = effV2FadeOut;

    if (timeSec >= activateAt) {
      v2EntryFactor =
        effV2FadeIn <= 0.005 ? 1 : easeOutFadeIn((timeSec - activateAt) / effV2FadeIn);
    }

    if (timeSec >= blurRampStart) {
      blurEntryFactor =
        effBlurRampIn <= 0.005
          ? 1
          : easeOutFadeIn((timeSec - blurRampStart) / effBlurRampIn);
    }

    const rem = Math.max(0, totalDuration - timeSec);
    if (effV2FadeOut > 0.005 && rem < effV2FadeOut) {
      const outAlpha = easeCosineFadeOut(1 - rem / effV2FadeOut);
      v2ExitFactor = outAlpha;
      blurExitFactor = outAlpha;
    }
  }

  const unblurStart = totalDuration;
  const unblurDuration = 0.05;
  const overlayOutroFactor = 1;
  let blackFadeStart = totalDuration;
  let blackFadeDuration = 0.05;
  let blackTailDuration = 0;
  let blackFadeAlpha = 0;

  if (hasMasterBlackFade) {
    const reqTail = clamp(endFade.blackTailDuration, 0, Math.max(0, totalDuration * 0.25));
    const maxFadeAvail = Math.max(0.05, totalDuration - reqTail);
    const effFadeDur = Math.min(maxFadeAvail, clamp(endFade.duration, 0.1, 5.0));
    blackTailDuration = Number(
      Math.min(reqTail, Math.max(0, totalDuration - effFadeDur)).toFixed(4)
    );
    blackFadeDuration = Math.max(0.05, effFadeDur);
    blackFadeStart = Math.max(0, totalDuration - blackFadeDuration - blackTailDuration);
    const blackHoldStart = blackFadeStart + blackFadeDuration;

    if (timeSec >= blackHoldStart - 1e-6) {
      blackFadeAlpha = 1;
    } else if (timeSec > blackFadeStart) {
      blackFadeAlpha = easeMasterBlackFade((timeSec - blackFadeStart) / blackFadeDuration);
    }
  }

  return {
    totalDuration,
    video01Alpha,
    video02Alpha: clamp(v2EntryFactor * v2ExitFactor * overlayOutroFactor, 0, 1),
    activeLayerAlpha: clamp(blurEntryFactor * blurExitFactor * overlayOutroFactor, 0, 1),
    overlayOutroFactor,
    blackFadeAlpha,
    video01FadeInDuration,
    video01FadeOutDuration,
    video02FadeStart: activateAt,
    video02FadeDuration: effV2FadeIn,
    video02FadeOutDuration: effV2FadeOut,
    blurRampStart,
    blurRampDuration: effBlurRampIn,
    blurFadeOutDuration: effBlurFadeOut,
    unblurStart,
    unblurDuration,
    blackFadeStart,
    blackFadeDuration,
    blackTailDuration,
  };
}

/**
 * Strictly locks the Music Bar (Video 02 strip) to Row 2 of 5 (top: 20%, height: 20%, left: 0%, width: 100%)
 * across Crop View, Browser Canvas Preview, and 4K FFmpeg Renderer.
 */
export function computeActiveBarRect(
  canvasWidth: number,
  canvasHeight: number,
  _activeBar?: ProjectConfig['activeBar']
): { x: number; y: number; width: number; height: number } {
  void _activeBar;
  const width = canvasWidth;
  const y = Math.round(canvasHeight * MUSIC_BAR_ROW_TOP_NORM);
  const height = Math.max(2, Math.round(canvasHeight * MUSIC_BAR_ROW_HEIGHT_NORM));
  return { x: 0, y, width, height };
}

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export function hexToRgb(hex: string): RgbColor {
  const clean = (hex || '#D93838').replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return {
      r: Number.isFinite(r) ? r : 217,
      g: Number.isFinite(g) ? g : 56,
      b: Number.isFinite(b) ? b : 56,
    };
  }
  const num = parseInt(clean.slice(0, 6), 16);
  if (!Number.isFinite(num)) {
    return { r: 217, g: 56, b: 56 };
  }
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function lerpRgb(a: RgbColor, b: RgbColor, t: number): RgbColor {
  const k = clamp(t, 0, 1);
  return {
    r: Math.round(a.r + (b.r - a.r) * k),
    g: Math.round(a.g + (b.g - a.g) * k),
    b: Math.round(a.b + (b.b - a.b) * k),
  };
}

function rgbString(c: RgbColor, alpha = 1): string {
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${clamp(alpha, 0, 1).toFixed(4)})`;
}

/**
 * Automatically derives harmonious, high-luminance inner & outer glow colors
 * from each character's own glyph color (or manual glow color when autoGlow is OFF).
 */
export function deriveAutoGlowPalette(
  glyphColor: RgbColor,
  accentColorHex: string,
  glowMode: LyricSegment['glowMode'] = 'auto',
  customGlowHex?: string
): { outerHalo: RgbColor; innerCorona: RgbColor } {
  if (glowMode === 'custom' && customGlowHex) {
    const base = hexToRgb(customGlowHex);
    const lifted = lerpRgb(base, { r: 255, g: 248, b: 242 }, 0.32);
    return { outerHalo: base, innerCorona: lifted };
  }

  const accent = hexToRgb(accentColorHex || '#D93838');
  const isNearWhite =
    glyphColor.r > 235 && glyphColor.g > 235 && glyphColor.b > 235;

  if (isNearWhite) {
    const warmPearl: RgbColor = { r: 255, g: 249, b: 240 };
    const harmonicOuter = lerpRgb(warmPearl, accent, 0.14);
    return {
      outerHalo: harmonicOuter,
      innerCorona: { r: 255, g: 253, b: 248 },
    };
  }

  const liftedOuter = lerpRgb(glyphColor, { r: 255, g: 225, b: 220 }, 0.24);
  const brightCorona = lerpRgb(glyphColor, { r: 255, g: 245, b: 240 }, 0.44);
  return {
    outerHalo: liftedOuter,
    innerCorona: brightCorona,
  };
}

function measureTrackedText(
  ctx: OverlayCanvasContext,
  text: string,
  trackingPx: number
): { totalWidth: number; charWidths: number[]; chars: string[] } {
  const chars = Array.from(text);
  if (chars.length === 0) {
    return { totalWidth: 0, charWidths: [], chars: [] };
  }
  const charWidths = chars.map((ch) => ctx.measureText(ch).width);
  const sumChars = charWidths.reduce((acc, w) => acc + w, 0);
  const totalWidth = sumChars + Math.max(0, chars.length - 1) * trackingPx;
  return { totalWidth, charWidths, chars };
}

function drawTrackedTextCentered(
  ctx: OverlayCanvasContext,
  text: string,
  centerX: number,
  y: number,
  trackingPx: number
): void {
  const { totalWidth, charWidths, chars } = measureTrackedText(ctx, text, trackingPx);
  if (chars.length === 0) return;

  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  let cursorX = centerX - totalWidth / 2;
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cursorX, y);
    cursorX += charWidths[i] + trackingPx;
  }
  ctx.textAlign = prevAlign;
}

function drawFivePointStar(
  ctx: OverlayCanvasContext,
  cx: number,
  cy: number,
  outerRadius: number,
  innerRadius: number,
  rotationRad: number
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotationRad);
  ctx.beginPath();
  const spikes = 5;
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outerRadius : innerRadius;
    const angle = (i * Math.PI) / spikes - Math.PI / 2;
    const px = Math.cos(angle) * r;
    const py = Math.sin(angle) * r;
    if (i === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function resolveLineWordTimestamps(
  line: LyricLine,
  wordStaggerMs = 0
): Array<{ text: string; startTime: number }> {
  const rawWords =
    line.words && line.words.length > 0
      ? line.words
      : tokenizeWords(line.text).map((w) => ({ text: w, startTime: null }));

  const count = rawWords.length;
  if (count === 0) return [];

  const baseStart = Number.isFinite(line.manualStartTime) ? line.manualStartTime : 0;
  const duration = Math.max(0.1, Number.isFinite(line.manualDuration) ? line.manualDuration : 1.5);
  const step = wordStaggerMs > 0 ? wordStaggerMs / 1000 : duration / Math.max(1, count);

  return rawWords.map((w, idx) => ({
    text: w.text,
    startTime:
      w.startTime !== null && w.startTime !== undefined && Number.isFinite(w.startTime)
        ? w.startTime
        : baseStart + idx * step,
  }));
}

export function resolveLineStartTime(line: LyricLine): number {
  const words = resolveLineWordTimestamps(line);
  if (words.length > 0 && line.words?.some((w) => w.startTime !== null)) {
    return words[0].startTime;
  }
  return Number.isFinite(line.manualStartTime) ? line.manualStartTime : 0;
}

/**
 * Draws elevated soft outer shadows radiating strictly upward from `barTop` (`barTop -> barTop - spreadPx`)
 * and strictly downward from `barBottom` (`barBottom -> barBottom + spreadPx`) so the Row 2 Music Bar
 * visibly floats above the blurred Video 01 background without ever darkening the bar's interior.
 */
export function drawMusicBarOuterShadow(
  ctx: OverlayCanvasContext,
  width: number,
  height: number,
  scale1080: number,
  activeLayerAlpha: number,
  config: ProjectConfig
): void {
  const shadow = resolveMusicBarShadow(config.musicBarShadow);
  if (!shadow.enabled) return;

  const effAlpha = clamp(shadow.opacity, 0, 1) * clamp(activeLayerAlpha, 0, 1);
  if (effAlpha <= 0.002) return;

  const spreadPx = clamp(shadow.spread, 0, 120) * scale1080;
  if (spreadPx <= 0.5) return;

  const barRect = computeActiveBarRect(width, height, config.activeBar);
  const barTop = barRect.y;
  const barBottom = barRect.y + barRect.height;

  const addEasedShadowStops = (grad: CanvasGradient): void => {
    grad.addColorStop(0, `rgba(0, 0, 0, ${effAlpha.toFixed(4)})`);
    grad.addColorStop(0.18, `rgba(0, 0, 0, ${(effAlpha * 0.68).toFixed(4)})`);
    grad.addColorStop(0.4, `rgba(0, 0, 0, ${(effAlpha * 0.42).toFixed(4)})`);
    grad.addColorStop(0.7, `rgba(0, 0, 0, ${(effAlpha * 0.13).toFixed(4)})`);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  };

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.shadowColor = 'rgba(0, 0, 0, 0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;

  // 1. Top outer shadow: strictly y in [barTop - spreadPx, barTop)
  const topStart = Math.max(0, barTop - spreadPx);
  const topH = barTop - topStart;
  if (topH > 0.5) {
    const topGrad = ctx.createLinearGradient(0, barTop, 0, barTop - spreadPx);
    addEasedShadowStops(topGrad);
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, topStart, width, topH);
  }

  // 2. Bottom outer shadow: strictly y in [barBottom, barBottom + spreadPx]
  const bottomEnd = Math.min(height, barBottom + spreadPx);
  const bottomH = bottomEnd - barBottom;
  if (bottomH > 0.5) {
    const bottomGrad = ctx.createLinearGradient(0, barBottom, 0, barBottom + spreadPx);
    addEasedShadowStops(bottomGrad);
    ctx.fillStyle = bottomGrad;
    ctx.fillRect(0, barBottom, width, bottomH);
  }

  ctx.restore();
}

/**
 * Draws 2 resolution-independent sheer white backlit halos radiating STRICTLY OUTWARD from Row 2
 * boundaries:
 * - Top halo anchor `yTop` is tucked downward by `Math.round(2 * (H / 1080))` (+2px @ 1080p, +5px @ 4K 2860px)
 *   behind Video 02's top edge (`barRect.y`), while its visible fill clips strictly above `barRect.y`.
 * - Bottom halo anchor `yBot = barRect.y + barRect.height` (H * 0.40) radiates downward to `yBot + 0.15*H`.
 * Row 2 interior `y ∈ [barRect.y, yBot)` stays 100% untouched (alpha = 0) so album art and Spotify text
 * stay crisp with zero white haze in both Browser Preview (drawn underneath Video 02) and 4K Skia.
 */
export function drawMusicBarBacklitGlow(
  ctx: OverlayCanvasContext,
  width: number,
  height: number,
  _scale1080: number,
  activeLayerAlpha: number,
  config: ProjectConfig
): void {
  const glow = resolveMusicBarGlow(config.musicBarGlow);
  if (!glow.enabled) return;

  const barOpacity = clamp(glow.intensity / 100, 0, 1) * clamp(activeLayerAlpha, 0, 1);
  if (barOpacity <= 0.002) return;

  const barRect = computeActiveBarRect(width, height, config.activeBar);
  const topAnchorOffsetPx = Math.round(2 * (height / 1080));
  const yTop = barRect.y + topAnchorOffsetPx; // Tucked +2px@1080p (+5px@4K) below Row 2 top edge
  const yBot = barRect.y + barRect.height; // Exact Row 2 bottom pixel boundary (H * 0.40)
  const halfSpan = height * 0.15;
  const rgb = hexToRgb(glow.color || '#FFFFFF');

  const addOutwardSheerStops = (grad: CanvasGradient): void => {
    const stopIntervals = 40; // 41 evenly spaced stops: t = 0.0 (edge) .. 1.0 (0.15 * H)
    for (let i = 0; i <= stopIntervals; i++) {
      const t = i / stopIntervals;
      const d = t * 0.15;
      const rim = 0.42 * Math.exp(-Math.pow(d / 0.008, 1.6));
      const mid = 0.26 * Math.exp(-Math.pow(d / 0.032, 1.5));
      const far = 0.14 * Math.exp(-Math.pow(d / 0.085, 1.4));
      const edgeFade = Math.max(0, 1 - Math.pow(d / 0.15, 3));
      const alpha = Math.min(0.85, (rim + mid + far) * edgeFade) * barOpacity;
      grad.addColorStop(t, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha.toFixed(4)})`);
    }
  };

  ctx.save();
  ctx.globalAlpha = 1;
  if ('globalCompositeOperation' in ctx) {
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.shadowColor = 'rgba(0, 0, 0, 0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;

  // 1. Top backlit halo: anchored at yTop (tucked behind Video 02 top edge), filled strictly above barRect.y
  const topStart = Math.max(0, yTop - halfSpan);
  const topVisibleH = barRect.y - topStart;
  if (topVisibleH > 0.5) {
    const topGrad = ctx.createLinearGradient(0, yTop, 0, yTop - halfSpan);
    addOutwardSheerStops(topGrad);
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, topStart, width, topVisibleH);
  }

  // 2. Bottom backlit halo: strictly downward y in [yBot, yBot + halfSpan] — ZERO pixels above yBot
  const bottomEnd = Math.min(height, yBot + halfSpan);
  const bottomH = bottomEnd - yBot;
  if (bottomH > 0.5) {
    const bottomGrad = ctx.createLinearGradient(0, yBot, 0, yBot + halfSpan);
    addOutwardSheerStops(bottomGrad);
    ctx.fillStyle = bottomGrad;
    ctx.fillRect(0, yBot, width, bottomH);
  }

  ctx.restore();
}

export interface OverlayFontFamilies {
  semiBold?: string;
  bold?: string;
  extraBold?: string;
  /** Optional map from logical font name (e.g. 'Inter' or custom uploaded family) to CSS/Skia font-family string */
  familyMap?: Record<string, string>;
}

function resolveCanvasFontStack(
  requestedFamily: string,
  bold: boolean,
  fonts: Required<Omit<OverlayFontFamilies, 'familyMap'>>,
  familyMap?: Record<string, string>
): string {
  const clean = (requestedFamily || 'Montserrat').trim().replace(/^['"]|['"]$/g, '');
  if (familyMap && familyMap[clean]) {
    return familyMap[clean];
  }
  const lower = clean.toLowerCase();
  if (lower === 'montserrat') {
    return bold ? fonts.extraBold : fonts.semiBold;
  }
  if (lower === 'arno pro') {
    return `"Arno Pro", Georgia, serif`;
  }
  return `"${clean}", ${bold ? fonts.extraBold : fonts.semiBold}`;
}

function buildHeaderLineFontCss(
  requestedFamily: string,
  fontPx: number,
  defaultWeight: '800' | '600',
  fonts: Required<Omit<OverlayFontFamilies, 'familyMap'>>,
  familyMap?: Record<string, string>
): string {
  const cleanLower = (requestedFamily || '').trim().replace(/^['"]|['"]$/g, '').toLowerCase();
  const isSingleWeightEditorial =
    cleanLower === 'utm neutra' || cleanLower === 'arno pro';
  const weight = isSingleWeightEditorial ? '400' : defaultWeight;
  const stack = resolveCanvasFontStack(
    requestedFamily,
    defaultWeight === '800',
    fonts,
    familyMap
  );
  return `${weight} ${Math.max(8, Math.round(fontPx))}px ${stack}`;
}

export interface HeaderBlockBounds {
  enabled: boolean;
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
  headerTopY: number;
  titleY: number;
  subtitleY: number;
  creditY: number;
  starY: number;
  defaultTopY: number;
  defaultTopNorm: number;
}

/**
 * Computes deterministic pixel bounds and anchor coordinates for the 2-Line / 3-Line Editorial Header & Star block.
 * Shared between `drawHeaderAndStar` and `CenterPlayer.tsx` direct vertical canvas drag hit-testing.
 */
export function computeHeaderBlockBounds(
  width: number,
  height: number,
  config: ProjectConfig
): HeaderBlockBounds {
  const scale1080 = width / 1080;
  const headerCfg = resolveHeaderConfig(config.header);

  const rawTitle = (headerCfg.songTitle || '').trim();
  const rawSubtitle = (headerCfg.subtitle || '')
    .replace(/^[\[\]『』「」\s]+|[\[\]『』「」\s]+$/g, '')
    .trim();
  const hasSubtitle = rawSubtitle.length > 0;
  const rawCredit = (headerCfg.artistName || '')
    .replace(/^[-–—\s]+|[-–—\s]+$/g, '')
    .trim();

  const barRect = computeActiveBarRect(width, height, config.activeBar);
  const titleSize = Math.max(10, Math.round(headerCfg.titleSize * scale1080));
  const subtitleSize = Math.max(8, Math.round(headerCfg.subtitleSize * scale1080));
  const creditSize = Math.max(8, Math.round(headerCfg.creditSize * scale1080));
  const outerR = Math.max(3, headerCfg.starSize * scale1080);

  const defaultTopOffset = (hasSubtitle ? 34 : 42) * scale1080;
  const defaultTopY = barRect.y + barRect.height + defaultTopOffset;
  const defaultTopNorm = clamp(defaultTopY / Math.max(1, height), 0.32, 0.76);
  const headerTopY =
    headerCfg.yNormalized !== null
      ? clamp(headerCfg.yNormalized, 0.05, 0.85) * height
      : defaultTopY;

  let yCursor = headerTopY;
  const titleY = yCursor;
  if (rawTitle.length > 0) {
    yCursor += titleSize * (hasSubtitle ? 1.38 : 1.48);
  }
  const subtitleY = yCursor;
  if (hasSubtitle) {
    yCursor += subtitleSize * 1.66;
  }
  const creditY = yCursor;
  if (rawCredit.length > 0) {
    yCursor += creditSize * 1.82;
  }
  const starGap = (hasSubtitle ? 18 : 20) * scale1080;
  const starY = yCursor + starGap;

  const titleChars = Array.from(rawTitle).length;
  const estTitleW =
    titleChars > 0
      ? titleChars * (titleSize * 0.68 + headerCfg.letterSpacing * scale1080)
      : 0;
  const subChars = hasSubtitle ? Array.from(rawSubtitle).length + 4 : 0;
  const estSubW =
    subChars > 0
      ? subChars *
        (subtitleSize * 0.58 + Math.max(0.5, headerCfg.letterSpacing * 0.297) * scale1080)
      : 0;
  const creditChars =
    rawCredit.length > 0
      ? Array.from(rawCredit).length + (headerCfg.flankingDashes ? 6 : 0)
      : 0;
  const estCreditW =
    creditChars > 0
      ? creditChars *
        (creditSize * 0.64 + Math.max(1, headerCfg.letterSpacing * 0.676) * scale1080)
      : 0;

  const boxW = Math.min(
    width * 0.92,
    Math.max(160 * scale1080, estTitleW, estSubW, estCreditW, outerR * 5) + 34 * scale1080
  );
  const top = headerTopY - 10 * scale1080;
  const bottomRaw = headerCfg.showStar
    ? starY + outerR + 10 * scale1080
    : yCursor + 8 * scale1080;
  const bottom = Math.max(top + 34 * scale1080, bottomRaw);
  const left = width / 2 - boxW / 2;
  const right = width / 2 + boxW / 2;

  return {
    enabled: headerCfg.enabled,
    left,
    right,
    top,
    bottom,
    width: right - left,
    height: bottom - top,
    headerTopY,
    titleY,
    subtitleY,
    creditY,
    starY,
    defaultTopY,
    defaultTopNorm,
  };
}

/**
 * Draws crisp procedural vector corner brackets `『` (U+300E top-left hollow double-L)
 * and `』` (U+300F bottom-right hollow double-L) so Browser Canvas and 4K Skia Linux
 * render 100% identical razor-sharp brackets with zero CJK missing-glyph tofu boxes (`□□`).
 */
function strokeEditorialCornerBrackets(
  ctx: OverlayCanvasContext,
  centerX: number,
  subtitleY: number,
  subtitleSize: number,
  textTotalWidth: number
): void {
  const armW = Math.max(4.4, subtitleSize * 0.52);
  const armH = Math.max(4.8, subtitleSize * 0.58);
  const thick = Math.max(2.1, subtitleSize * 0.2);
  const strokeW = Math.max(0.85, Math.min(thick * 0.4, subtitleSize * 0.068));
  const gapX = Math.max(3.5, subtitleSize * 0.46);
  const halfTextW = textTotalWidth * 0.5;

  const x0 = centerX - halfTextW - gapX - armW;
  const y0 = subtitleY + subtitleSize * 0.02;

  const x1 = centerX + halfTextW + gapX + armW;
  const y1 = subtitleY + subtitleSize * 1.06;

  ctx.lineWidth = strokeW;
  ctx.lineJoin = 'miter';
  ctx.lineCap = 'square';

  ctx.beginPath();
  // Left top-corner hollow bracket 『 (6-vertex closed L polygon)
  ctx.moveTo(x0, y0);
  ctx.lineTo(x0 + armW, y0);
  ctx.lineTo(x0 + armW, y0 + thick);
  ctx.lineTo(x0 + thick, y0 + thick);
  ctx.lineTo(x0 + thick, y0 + armH);
  ctx.lineTo(x0, y0 + armH);
  ctx.closePath();

  // Right bottom-corner hollow bracket 』 (6-vertex closed L polygon)
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - armW, y1);
  ctx.lineTo(x1 - armW, y1 - thick);
  ctx.lineTo(x1 - thick, y1 - thick);
  ctx.lineTo(x1 - thick, y1 - armH);
  ctx.lineTo(x1, y1 - armH);
  ctx.closePath();

  ctx.stroke();
}

/**
 * Computes pure-opacity smooth Fade-In (`1 - (1 - t)^2`) and cosine Fade-Out (`0.5 * (1 + cos(PI * t))`)
 * for an individual editorial header object within its active clip window.
 */
function computeHeaderElementAlpha(
  elapsedSinceEntry: number,
  remainingToClipEnd: number,
  fadeInDur: number,
  fadeOutDur: number,
  maxAvailDur: number,
  suppressExitFade: boolean
): number {
  if (elapsedSinceEntry < 0) return 0;
  const safeMax = Math.max(0.05, maxAvailDur);
  const fi = clamp(fadeInDur, 0, safeMax);
  const fo = suppressExitFade ? 0 : clamp(fadeOutDur, 0, Math.max(0, safeMax - fi));
  const inA = fi <= 0.005 ? 1 : easeOutFadeIn(elapsedSinceEntry / fi);
  const outA =
    fo <= 0.005 || remainingToClipEnd >= fo
      ? 1
      : easeCosineFadeOut(1 - remainingToClipEnd / fo);
  return clamp(inA * outA, 0, 1);
}

export const HEADER_CASCADE_BASE_DELAY = 0.17;
export const HEADER_STAGGER_STEP = 0.1;

export interface HeaderStaggerOffsets {
  titleOffset: number;
  subtitleOffset: number;
  creditOffset: number;
  starOffset: number;
}

/**
 * Computes deterministic 0.10s sequential cascade delays for visible Editorial Header elements
 * in visual top-to-bottom order: Title -> Subtitle -> Credit -> Rotating Star.
 * Empty/hidden slots collapse cleanly so consecutive visible elements always stay 0.10s apart.
 */
export function computeHeaderStaggerOffsets(params: {
  hasTitle: boolean;
  hasSubtitle: boolean;
  hasCredit: boolean;
  showStar: boolean;
}): HeaderStaggerOffsets {
  let cursor = HEADER_CASCADE_BASE_DELAY;
  const titleOffset = Number(cursor.toFixed(3));
  if (params.hasTitle) cursor += HEADER_STAGGER_STEP;

  const subtitleOffset = Number(cursor.toFixed(3));
  if (params.hasSubtitle) cursor += HEADER_STAGGER_STEP;

  const creditOffset = Number(cursor.toFixed(3));
  if (params.hasCredit) cursor += HEADER_STAGGER_STEP;

  const starOffset = Number(cursor.toFixed(3));
  return { titleOffset, subtitleOffset, creditOffset, starOffset };
}

/**
 * Exact 4-Object Brisk Staggered Pure Fade-In / Cosine Fade-Out Editorial Header Choreography
 * (`Title -> 『subtitle』 -> — CREDIT — -> ★`, `0.10s` step between consecutive visible elements):
 * Let `T0 = activeHeaderClip.timelineStart`:
 * - 3-Line Mode: Title `+0.17s` -> Subtitle `+0.27s` -> Credit `+0.37s` -> Star `+0.47s`
 * - 2-Line Mode (no Subtitle — slot collapses cleanly): Title `+0.17s` -> Credit `+0.27s` -> Star `+0.37s`
 * Each element preserves its own smooth pure opacity Fade-In / Cosine Fade-Out durations.
 */
function drawHeaderAndStar(
  ctx: OverlayCanvasContext,
  width: number,
  height: number,
  scale1080: number,
  timeSec: number,
  overlayOutroFactor: number,
  config: ProjectConfig,
  fonts: Required<Omit<OverlayFontFamilies, 'familyMap'>>,
  familyMap?: Record<string, string>
): void {
  const headerCfg = resolveHeaderConfig(config.header);
  if (!headerCfg.enabled || overlayOutroFactor <= 0.002) return;

  const headerClips = getResolvedHeaderClips(config);
  const activeHeaderClip = findActiveClipAtTime(headerClips, timeSec);
  if (!activeHeaderClip) return;

  const clipElapsed =
    Math.max(0, activeHeaderClip.sourceStart || 0) +
    Math.max(0, timeSec - activeHeaderClip.timelineStart);
  if (clipElapsed < HEADER_CASCADE_BASE_DELAY) return;

  const clipDur = Math.max(0.05, activeHeaderClip.timelineEnd - activeHeaderClip.timelineStart);
  const clipRemaining = Math.max(0, activeHeaderClip.timelineEnd - timeSec);
  const suppressExitFade =
    hasAdjacentNextClip(headerClips, activeHeaderClip) &&
    (activeHeaderClip.fadeOut === undefined || activeHeaderClip.fadeOut <= 0.005);

  const rawTitle = (headerCfg.songTitle || '').trim();
  const hasTitle = rawTitle.length > 0;
  const rawSubtitle = (headerCfg.subtitle || '')
    .replace(/^[\[\]『』「」\s]+|[\[\]『』「」\s]+$/g, '')
    .trim();
  const hasSubtitle = rawSubtitle.length > 0;
  const rawCredit = (headerCfg.artistName || '')
    .replace(/^[-–—\s]+|[-–—\s]+$/g, '')
    .trim();
  const hasCredit = rawCredit.length > 0;
  const useFlankingDashes = headerCfg.flankingDashes !== false;

  const { titleOffset, subtitleOffset, creditOffset, starOffset } =
    computeHeaderStaggerOffsets({
      hasTitle,
      hasSubtitle,
      hasCredit,
      showStar: headerCfg.showStar,
    });

  const titleSize = Math.max(10, Math.round(headerCfg.titleSize * scale1080));
  const subtitleSize = Math.max(8, Math.round(headerCfg.subtitleSize * scale1080));
  const creditSize = Math.max(8, Math.round(headerCfg.creditSize * scale1080));

  const titleFontCss = buildHeaderLineFontCss(
    headerCfg.titleFontFamily,
    titleSize,
    '800',
    fonts,
    familyMap
  );
  const subtitleFontCss = buildHeaderLineFontCss(
    headerCfg.subtitleFontFamily,
    subtitleSize,
    '600',
    fonts,
    familyMap
  );
  const creditFontCss = buildHeaderLineFontCss(
    headerCfg.creditFontFamily,
    creditSize,
    '600',
    fonts,
    familyMap
  );

  const bounds = computeHeaderBlockBounds(width, height, config);
  const centerX = width / 2;
  const { titleY, subtitleY, creditY, starY } = bounds;

  const glowAlphaPeak = clamp(headerCfg.glowIntensity / 100, 0, 1);
  const starGlowPeak = clamp((headerCfg.glowIntensity / 46) * 0.66, 0, 1);

  // ================= OBJECT 1: TITLE (Pure Ease-Out Fade-In & Cosine Fade-Out, Verbatim Casing) =================
  if (hasTitle && clipElapsed >= titleOffset) {
    const eTitle = computeHeaderElementAlpha(
      clipElapsed - titleOffset,
      clipRemaining,
      headerCfg.titleFadeIn,
      headerCfg.titleFadeOut,
      Math.max(0.05, clipDur - titleOffset),
      suppressExitFade
    );
    const titleAlpha = clamp(eTitle * overlayOutroFactor, 0, 1);

    if (titleAlpha > 0.002) {
      const titleTracking = headerCfg.letterSpacing * scale1080;

      ctx.save();
      ctx.globalAlpha = titleAlpha;
      ctx.textBaseline = 'top';
      ctx.font = titleFontCss;

      // Pass A: Crisp drop shadow so Vietnamese diacritics stay razor-sharp
      ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.80)';
      ctx.shadowBlur = 11 * scale1080;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 3 * scale1080;
      drawTrackedTextCentered(ctx, rawTitle, centerX, titleY, titleTracking);

      // Pass B: Soft white Auto-Glow + pure white glyph core
      ctx.fillStyle = '#FFFFFF';
      ctx.shadowColor = `rgba(255, 250, 244, ${glowAlphaPeak.toFixed(3)})`;
      ctx.shadowBlur = 17 * scale1080;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
      drawTrackedTextCentered(ctx, rawTitle, centerX, titleY, titleTracking);
      ctx.restore();
    }
  }

  // ================= OBJECT 2: SUBTITLE `『 ... 』` (Pure Ease-Out Fade-In & Cosine Fade-Out, Alpha 0.75) =================
  if (hasSubtitle && clipElapsed >= subtitleOffset) {
    const eSub = computeHeaderElementAlpha(
      clipElapsed - subtitleOffset,
      clipRemaining,
      headerCfg.subtitleFadeIn,
      headerCfg.subtitleFadeOut,
      Math.max(0.05, clipDur - subtitleOffset),
      suppressExitFade
    );
    const subtitleOpacity = clamp(headerCfg.subtitleAlpha, 0.1, 1.0);
    const subAlpha = clamp(eSub * overlayOutroFactor * subtitleOpacity, 0, 1);

    if (subAlpha > 0.002) {
      const subTracking = Math.max(0.5, headerCfg.letterSpacing * 0.297) * scale1080;

      ctx.save();
      ctx.globalAlpha = subAlpha;
      ctx.textBaseline = 'top';
      ctx.font = subtitleFontCss;

      const measuredSub = measureTrackedText(ctx, rawSubtitle, subTracking);

      // Single crisp pass so both Arno Pro glyphs & vector 『 』 brackets render at exact 0.75 alpha
      // harmonizing with Credit (`#CFCFCF`, alpha 0.75) without double-draw opacity inflation
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#FFFFFF';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.76)';
      ctx.shadowBlur = 8 * scale1080;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 2 * scale1080;
      drawTrackedTextCentered(ctx, rawSubtitle, centerX, subtitleY, subTracking);
      strokeEditorialCornerBrackets(
        ctx,
        centerX,
        subtitleY,
        subtitleSize,
        measuredSub.totalWidth
      );
      ctx.restore();
    }
  }

  // ================= OBJECT 3: CREDIT LINE `—  ...  —` (Pure Ease-Out Fade-In & Cosine Fade-Out, #CFCFCF @ 0.75) =================
  if (hasCredit && clipElapsed >= creditOffset) {
    const eCredit = computeHeaderElementAlpha(
      clipElapsed - creditOffset,
      clipRemaining,
      headerCfg.creditFadeIn,
      headerCfg.creditFadeOut,
      Math.max(0.05, clipDur - creditOffset),
      suppressExitFade
    );
    const creditAlpha = clamp(eCredit * overlayOutroFactor, 0, 1);

    if (creditAlpha > 0.002) {
      const formattedCredit = useFlankingDashes ? `\u2014  ${rawCredit}  \u2014` : rawCredit;
      const creditTracking = Math.max(1, headerCfg.letterSpacing * 0.676) * scale1080;

      ctx.save();
      ctx.globalAlpha = creditAlpha;
      ctx.textBaseline = 'top';
      ctx.font = creditFontCss;
      ctx.fillStyle = 'rgba(207, 207, 207, 0.75)';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.80)';
      ctx.shadowBlur = 8.5 * scale1080;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 2.2 * scale1080;
      drawTrackedTextCentered(ctx, formattedCredit, centerX, creditY, creditTracking);
      ctx.restore();
    }
  }

  // ================= OBJECT 4: 5-POINT STAR `★` (Pure Ease-Out Fade-In & Cosine Fade-Out + Continuous -36°/s) =================
  if (headerCfg.showStar && clipElapsed >= starOffset) {
    const eStar = computeHeaderElementAlpha(
      clipElapsed - starOffset,
      clipRemaining,
      headerCfg.starFadeIn,
      headerCfg.starFadeOut,
      Math.max(0.05, clipDur - starOffset),
      suppressExitFade
    );
    const starAlpha = clamp(eStar * overlayOutroFactor, 0, 1);

    if (starAlpha > 0.002) {
      const speedDeg = Number.isFinite(headerCfg.starRotationSpeed)
        ? headerCfg.starRotationSpeed
        : DEFAULT_STAR_ROTATION_SPEED;
      const angleRad = (clipElapsed * speedDeg * Math.PI) / 180;

      const outerR = Math.max(3, headerCfg.starSize * scale1080);
      const innerR = outerR * (4.3 / 10.2);

      ctx.save();
      ctx.globalAlpha = starAlpha;
      ctx.fillStyle = '#FFFFFF';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.84)';
      ctx.shadowBlur = 9.5 * scale1080;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 2.2 * scale1080;
      drawFivePointStar(ctx, centerX, starY, outerR, innerR, angleRad);

      ctx.shadowColor = `rgba(255, 250, 242, ${starGlowPeak.toFixed(3)})`;
      ctx.shadowBlur = 15 * scale1080;
      ctx.shadowOffsetY = 0;
      drawFivePointStar(ctx, centerX, starY, outerR, innerR, angleRad);
      ctx.restore();
    }
  }
}

function evaluateParameterizedEasing(
  t: number,
  easing: EasingPreset,
  intensityPct: number,
  defaultBezier: [number, number, number, number]
): number {
  const x = clamp(t, 0, 1);
  let curved = x;
  switch (easing) {
    case 'expo-out':
      curved = solveCubicBezier(x, defaultBezier);
      break;
    case 'cubic-out':
      curved = 1 - Math.pow(1 - x, 3);
      break;
    case 'back-out': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      curved = 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
      break;
    }
    case 'smooth':
      curved = x * x * (3 - 2 * x);
      break;
    case 'linear':
    default:
      curved = x;
      break;
  }
  const mix = clamp((Number.isFinite(intensityPct) ? intensityPct : 80) / 100, 0, 1);
  return x + (curved - x) * mix;
}

function computeDirectionOffset(
  direction: EntryDirection,
  distance1080: number,
  scale1080: number,
  amountRemaining: number
): { dx: number; dy: number } {
  const dist = amountRemaining * distance1080 * scale1080;
  switch (direction) {
    case 'left':
      return { dx: -dist, dy: 0 };
    case 'right':
      return { dx: dist, dy: 0 };
    case 'top':
      return { dx: 0, dy: -dist };
    case 'bottom':
      return { dx: 0, dy: dist };
    case 'none':
    default:
      return { dx: 0, dy: 0 };
  }
}

function computeAnimTransform(
  progress01: number,
  anim: TextAnimationParams,
  isExit: boolean,
  scale1080: number,
  defaultBezier: [number, number, number, number]
): { alpha: number; dx: number; dy: number; scale: number } {
  if (anim.preset === 'none') {
    return { alpha: 1, dx: 0, dy: 0, scale: 1 };
  }

  const p = clamp(progress01, 0, 1);

  if (anim.preset === 'fade') {
    // Pure silky opacity Fade-In (ease-out 1-(1-t)^2) & Fade-Out (cosine curve), zero shrink!
    const alpha = isExit ? easeCosineFadeOut(p) : easeOutFadeIn(p);
    return { alpha, dx: 0, dy: 0, scale: 1 };
  }

  const eased = evaluateParameterizedEasing(p, anim.easing, anim.easingIntensity, defaultBezier);
  const alpha = isExit ? easeCosineFadeOut(p) : clamp(eased, 0, 1);

  const s0 = Number.isFinite(anim.startScale) ? anim.startScale : anim.preset === 'pop' ? 0.72 : 1;
  const s1 = Number.isFinite(anim.endScale) ? anim.endScale : 1;
  const scale = s0 + (s1 - s0) * eased;
  if (anim.preset === 'shrink') {
    const shrinkStart =
      Number.isFinite(anim.startScale) && anim.startScale !== 1
        ? anim.startScale
        : isExit
          ? 1
          : 1.24;
    const shrinkEnd =
      Number.isFinite(anim.endScale) && anim.endScale !== 1
        ? anim.endScale
        : isExit
          ? 0.68
          : 1;
    return {
      alpha,
      dx: 0,
      dy: 0,
      scale: Math.max(0.05, shrinkStart + (shrinkEnd - shrinkStart) * eased),
    };
  }
  if (anim.preset === 'pop') {
    const popStart = Number.isFinite(anim.startScale) && anim.startScale !== 1 ? anim.startScale : isExit ? 1 : 0.72;
    const popEnd = Number.isFinite(anim.endScale) && anim.endScale !== 1 ? anim.endScale : isExit ? 0.82 : 1;
    const popEased = evaluateParameterizedEasing(
      p,
      anim.easing === 'linear' ? 'back-out' : anim.easing,
      anim.easingIntensity,
      defaultBezier
    );
    return {
      alpha,
      dx: 0,
      dy: 0,
      scale: Math.max(0.05, popStart + (popEnd - popStart) * popEased),
    };
  }

  // 'kinetic-word' or 'slide'
  const remaining = isExit ? eased : 1 - eased;
  const { dx, dy } = computeDirectionOffset(anim.direction, anim.distance, scale1080, remaining);
  return { alpha, dx, dy, scale: Math.max(0.05, scale) };
}

function computeSegmentLineColor(
  segment: LyricSegment,
  lineIndex: number,
  timeSec: number
): { color: RgbColor; glowBoost: number } {
  const white: RgbColor = { r: 255, g: 255, b: 255 };
  const accent = hexToRgb(segment.accentColor || '#D93838');

  switch (segment.colorMode) {
    case 'white-all':
      return { color: white, glowBoost: 0.95 };
    case 'white-accent':
      return lineIndex === 0
        ? { color: white, glowBoost: 0.92 }
        : { color: accent, glowBoost: 1.0 };
    case 'accent-all':
      return { color: accent, glowBoost: 1.0 };
    case 'white-to-accent': {
      const segDur = Math.max(0.1, segment.endTime - segment.startTime);
      const triggerRatio = clamp(segment.colorTransitionProgress ?? 0.65, 0, 0.98);
      const triggerTime = segment.startTime + segDur * triggerRatio;
      const transDur = Math.max(0.05, segment.colorTransitionDuration || 0.45);
      const mix = clamp((timeSec - triggerTime) / transDur, 0, 1);
      return {
        color: lerpRgb(white, accent, mix),
        glowBoost: 0.85 + 0.15 * mix,
      };
    }
    default:
      return { color: white, glowBoost: 0.95 };
  }
}

function applyTextCase(ch: string, mode: TextCaseMode): string {
  if (mode === 'uppercase') return ch.toLocaleUpperCase('vi-VN');
  if (mode === 'lowercase') return ch.toLocaleLowerCase('vi-VN');
  return ch;
}

interface ResolvedGlyph {
  ch: string;
  isSpace: boolean;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  colorHex?: string;
  fontFamily: string;
  fontPx: number;
  fontCss: string;
  width: number;
  glowAuto: boolean;
  glowColor?: string;
  glowIntensity: number; // 0..100
  glowSpread: number;    // 0..100
}

interface ResolvedStyledWord {
  wordIndex: number;
  startTime: number;
  glyphs: Array<{ glyph: ResolvedGlyph; relX: number }>;
  startX: number;
  width: number;
}

function buildGlyphFontCss(
  italic: boolean,
  bold: boolean,
  fontPx: number,
  fontStack: string
): string {
  const stylePart = italic ? 'italic ' : '';
  const lowerStack = fontStack.toLowerCase();
  const isSingleWeightBundled =
    lowerStack.startsWith('"utm neutra"') || lowerStack.startsWith('"arno pro"');
  const weightPart = isSingleWeightBundled ? '400' : bold ? '800' : '400';
  return `${stylePart}${weightPart} ${Math.max(8, Math.round(fontPx))}px ${fontStack}`;
}

/**
 * Ordered render passes per glyph. Drop Shadow is rendered as its own dedicated pass
 * BEFORE Glow and the crisp text core so it is always clearly visible in Preview & 4K Skia.
 */
type GlyphPass = 'shadow' | 'glow' | 'stroke' | 'core';

interface GlyphPaint {
  coreColor: RgbColor;
  outerHalo: RgbColor;
  innerCorona: RgbColor;
  intensity01: number;
  spread01: number;
}

interface GlyphMotionBlur {
  lengthPx: number;
  /** +1 = ghosts trail to the left, -1 = to the right, 0 = symmetric */
  dirSign: number;
}

function resolveGlyphPaint(
  glyph: ResolvedGlyph,
  defaultLineColor: RgbColor,
  glowBoost: number,
  segmentAccentHex: string,
  style: LyricStyleConfig
): GlyphPaint {
  const coreColor = glyph.colorHex
    ? hexToRgb(glyph.colorHex)
    : style.color
      ? hexToRgb(style.color)
      : defaultLineColor;
  const { outerHalo, innerCorona } = deriveAutoGlowPalette(
    coreColor,
    segmentAccentHex,
    glyph.glowAuto ? 'auto' : 'custom',
    glyph.glowAuto ? undefined : glyph.glowColor || style.glowColor || '#FFFFFF'
  );
  return {
    coreColor,
    outerHalo,
    innerCorona,
    intensity01: clamp((glyph.glowIntensity / 100) * glowBoost, 0, 1),
    spread01: clamp(glyph.glowSpread / 100, 0, 1),
  };
}

/**
 * Dedicated Drop Shadow pass: renders ONLY the shadow (never the glyph body) using the
 * off-canvas shift trick (bounded safely inside Skia's blur rasterizer tile limits)
 * so semi-transparent / animating text never darkens.
 * Offsets & blur are scaled by width / 1080 for exact Preview ↔ 4K parity.
 */
function drawGlyphShadowOnly(
  ctx: OverlayCanvasContext,
  glyph: ResolvedGlyph,
  x: number,
  y: number,
  alpha: number,
  style: LyricStyleConfig,
  trackingPx: number,
  scale1080: number,
  offscreenShiftPx: number
): void {
  const opacity = clamp((style.shadowOpacity ?? 75) / 100, 0, 1);
  if (opacity <= 0.003 || alpha <= 0.002) return;

  const rgb = hexToRgb(style.shadowColor || '#000000');
  const blurPx = Math.max(0, (style.shadowBlur ?? 14) * scale1080);
  const offX = (style.shadowOffsetX ?? 0) * scale1080;
  const offY = (style.shadowOffsetY ?? 5) * scale1080;
  const underlineY = y + glyph.fontPx * 0.44;
  const underlineH = Math.max(1.2, glyph.fontPx * 0.075);
  const underlineW = glyph.width + Math.max(0, trackingPx);

  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  const m = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null;

  if (m && Number.isFinite(m.a) && Number.isFinite(m.b)) {
    const lin = Math.max(1e-4, Math.hypot(m.a, m.b));
    const shiftUser = offscreenShiftPx / lin;
    ctx.fillStyle = rgbString(rgb, 1);
    ctx.shadowColor = rgbString(rgb, opacity);
    ctx.shadowBlur = blurPx;
    ctx.shadowOffsetX = -m.a * shiftUser + offX;
    ctx.shadowOffsetY = -m.b * shiftUser + offY;
    ctx.fillText(glyph.ch, x + shiftUser, y);
    if (glyph.underline) {
      ctx.fillRect(x + shiftUser, underlineY, underlineW, underlineH);
    }
  } else {
    ctx.fillStyle = rgbString(rgb, opacity);
    ctx.shadowColor = rgbString(rgb, opacity);
    ctx.shadowBlur = blurPx;
    ctx.shadowOffsetX = offX;
    ctx.shadowOffsetY = offY;
    ctx.fillText(glyph.ch, x, y);
  }
  ctx.restore();
}

/**
 * Character-level multi-pass renderer (Shadow → Luminous Glow → Stroke → Motion-Blur ghosts → Core).
 */
function drawGlyphPass(
  ctx: OverlayCanvasContext,
  pass: GlyphPass,
  glyph: ResolvedGlyph,
  x: number,
  y: number,
  alpha: number,
  paint: GlyphPaint,
  style: LyricStyleConfig,
  trackingPx: number,
  scale1080: number,
  motionBlur: GlyphMotionBlur | null,
  offscreenShiftPx: number
): void {
  if (alpha <= 0.002 || !glyph.ch || glyph.isSpace) return;
  const clampedAlpha = clamp(alpha, 0, 1);

  ctx.font = glyph.fontCss;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  if (pass === 'shadow') {
    drawGlyphShadowOnly(
      ctx,
      glyph,
      x,
      y,
      clampedAlpha,
      style,
      trackingPx,
      scale1080,
      offscreenShiftPx
    );
    return;
  }

  if (pass === 'glow') {
    if (paint.intensity01 <= 0.005) return;
    ctx.save();
    ctx.globalAlpha = clamp(clampedAlpha * (0.2 + 0.78 * paint.intensity01), 0, 1);
    ctx.fillStyle = rgbString(paint.outerHalo, 0.85);
    ctx.shadowColor = rgbString(paint.outerHalo, 0.96);
    ctx.shadowBlur = Math.max(1, (8 + 62 * paint.spread01) * scale1080);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillText(glyph.ch, x, y);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = clamp(clampedAlpha * (0.26 + 0.74 * paint.intensity01), 0, 1);
    ctx.fillStyle = rgbString(paint.innerCorona, 0.95);
    ctx.shadowColor = rgbString(paint.innerCorona, 1);
    ctx.shadowBlur = Math.max(1, (3 + 25 * paint.spread01) * scale1080);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillText(glyph.ch, x, y);
    ctx.restore();
    return;
  }

  if (pass === 'stroke') {
    ctx.save();
    ctx.globalAlpha = clampedAlpha;
    ctx.strokeStyle = style.strokeColor || '#000000';
    ctx.lineWidth = Math.max(0.5, style.strokeWidth * scale1080 * 2);
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0, 0, 0, 0)';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeText(glyph.ch, x, y);
    ctx.restore();
    return;
  }

  // CORE pass (+ optional horizontal motion-blur ghost trail)
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = rgbString(paint.coreColor, 1);

  if (motionBlur && motionBlur.lengthPx > 0.5) {
    const ghosts = 6;
    for (let k = 1; k <= ghosts; k++) {
      const frac = k / ghosts;
      const ghostAlpha = clampedAlpha * 0.42 * (1 - frac * 0.85);
      if (ghostAlpha <= 0.002) continue;
      ctx.globalAlpha = clamp(ghostAlpha, 0, 1);
      const off = motionBlur.lengthPx * frac;
      if (motionBlur.dirSign === 0) {
        ctx.fillText(glyph.ch, x - off * 0.5, y);
        ctx.fillText(glyph.ch, x + off * 0.5, y);
      } else {
        ctx.fillText(glyph.ch, x - off * motionBlur.dirSign, y);
      }
    }
  }

  ctx.globalAlpha = clampedAlpha;
  ctx.fillText(glyph.ch, x, y);

  if (glyph.underline) {
    const underlineY = y + glyph.fontPx * 0.44;
    const underlineH = Math.max(1.2, glyph.fontPx * 0.075);
    ctx.fillRect(x, underlineY, glyph.width + Math.max(0, trackingPx), underlineH);
  }
  ctx.restore();
}

export interface BuiltLineGlyphs {
  glyphs: ResolvedGlyph[];
  totalWidth: number;
  trackingPx: number;
  maxFontPx: number;
}

function buildLineGlyphsAndWidth(
  ctx: OverlayCanvasContext,
  line: LyricLine,
  style: LyricStyleConfig,
  fitScale: number,
  scale1080: number,
  fonts: Required<Omit<OverlayFontFamilies, 'familyMap'>>,
  familyMap?: Record<string, string>
): BuiltLineGlyphs {
  const spans = ensureLineSpans(line);
  const trackingPx = style.letterSpacing * scale1080 * fitScale;
  const glyphs: ResolvedGlyph[] = [];
  let maxFontPx = Math.max(12, Math.round(style.fontSize * scale1080 * fitScale));

  for (const span of spans) {
    if (!span.text) continue;
    const bold = span.bold ?? style.bold;
    const italic = span.italic ?? style.italic;
    const underline = span.underline ?? style.underline;
    const family = span.fontFamily || style.fontFamily || 'Montserrat';
    const rawSize = span.fontSize && span.fontSize > 0 ? span.fontSize : style.fontSize;
    const fontPx = Math.max(10, Math.round(rawSize * scale1080 * fitScale));
    if (fontPx > maxFontPx) maxFontPx = fontPx;

    const stack = resolveCanvasFontStack(family, bold, fonts, familyMap);
    const fontCss = buildGlyphFontCss(italic, bold, fontPx, stack);
    ctx.font = fontCss;

    const glowAuto = span.glowAuto ?? style.autoGlow;
    const glowColor = span.glowColor || style.glowColor;
    const glowIntensity = span.glowIntensity ?? style.glowIntensity;
    const glowSpread = span.glowSpread ?? style.glowSpread;

    for (const rawCh of Array.from(span.text)) {
      const ch = applyTextCase(rawCh, style.textCase);
      const isSpace = /\s/.test(ch);
      const measured = isSpace ? ctx.measureText(' ').width * 1.06 : ctx.measureText(ch).width;
      glyphs.push({
        ch,
        isSpace,
        bold,
        italic,
        underline,
        colorHex: span.color,
        fontFamily: family,
        fontPx,
        fontCss,
        width: measured,
        glowAuto,
        glowColor,
        glowIntensity,
        glowSpread,
      });
    }
  }

  const totalWidth =
    glyphs.reduce((acc, g) => acc + g.width, 0) +
    Math.max(0, glyphs.length - 1) * trackingPx;

  return { glyphs, totalWidth, trackingPx, maxFontPx };
}

export interface LyricLayoutWord {
  globalIndex: number;
  lineIndex: number;
  wordIndexInLine: number;
  startX: number;
  width: number;
  explicitStart: number | null;
  glyphs: Array<{ glyph: ResolvedGlyph; relX: number }>;
}

export interface LyricLayoutLine {
  line: LyricLine;
  built: BuiltLineGlyphs;
  startX: number;
  baseY: number;
}

export interface LyricSegmentLayout {
  style: LyricStyleConfig;
  anchorX: number;
  blockCenterY: number;
  rotationRad: number;
  refFontPx: number;
  lineGap: number;
  lines: LyricLayoutLine[];
  words: LyricLayoutWord[];
  /** Unrotated block bounds in canvas pixels (text block only, excluding background padding). */
  bounds: { left: number; top: number; right: number; bottom: number };
}

export function normalizeOverlayFonts(
  fontFamilies?: OverlayFontFamilies,
  fontFamily = '"Montserrat", sans-serif'
): Required<Omit<OverlayFontFamilies, 'familyMap'>> {
  return {
    semiBold: fontFamilies?.semiBold ?? fontFamily,
    bold: fontFamilies?.bold ?? fontFamily,
    extraBold: fontFamilies?.extraBold ?? fontFamily,
  };
}

/**
 * Shared geometric layout of one lyric object (identical in Browser Preview, 4K Skia,
 * and the on-canvas selection box used for direct drag / scale / rotate manipulation).
 */
export function layoutLyricSegment(
  ctx: OverlayCanvasContext,
  width: number,
  height: number,
  segment: LyricSegment,
  fonts: Required<Omit<OverlayFontFamilies, 'familyMap'>>,
  familyMap?: Record<string, string>
): LyricSegmentLayout {
  const scale1080 = width / 1080;
  const lines = segment.lines || [];
  const style = createDefaultLyricStyle(segment.style, segment);

  // Auto-fit so wide lines stay cleanly inside 90% safe width
  let maxRawWidth = 0;
  for (const ln of lines) {
    const probe = buildLineGlyphsAndWidth(ctx, ln, style, 1, scale1080, fonts, familyMap);
    if (probe.totalWidth > maxRawWidth) maxRawWidth = probe.totalWidth;
  }
  const maxAllowedWidth = width * 0.9;
  const fitScale = maxRawWidth > maxAllowedWidth ? maxAllowedWidth / maxRawWidth : 1;

  const builtLines = lines.map((ln) =>
    buildLineGlyphsAndWidth(ctx, ln, style, fitScale, scale1080, fonts, familyMap)
  );

  const refFontPx = Math.max(
    12,
    builtLines.reduce(
      (m, b) => Math.max(m, b.maxFontPx),
      Math.round(style.fontSize * scale1080 * fitScale)
    )
  );
  const lineGap = refFontPx * clamp(style.lineHeight || 1.48, 0.8, 3);
  const xNorm = clamp(style.xNormalized ?? 0.5, 0.04, 0.96);
  const yNorm = clamp(style.yNormalized ?? segment.yNormalized ?? 0.78, 0.06, 0.95);
  const anchorX = width * xNorm;
  const blockCenterY = height * yNorm;
  const totalBlockSpan = Math.max(0, lines.length - 1) * lineGap;
  const firstLineY = blockCenterY - totalBlockSpan / 2;

  const layoutLines: LyricLayoutLine[] = [];
  const words: LyricLayoutWord[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;

  builtLines.forEach((built, lineIdx) => {
    const line = lines[lineIdx];
    const baseY = firstLineY + lineIdx * lineGap;
    let startX: number;
    if (style.align === 'left') {
      startX = width * 0.08 + (xNorm - 0.5) * width;
    } else if (style.align === 'right') {
      startX = width * 0.92 + (xNorm - 0.5) * width - built.totalWidth;
    } else {
      startX = anchorX - built.totalWidth / 2;
    }
    layoutLines.push({ line, built, startX, baseY });

    if (built.glyphs.length > 0) {
      minX = Math.min(minX, startX);
      maxX = Math.max(maxX, startX + built.totalWidth);
    }

    // Partition glyphs into fixed-slot words with exact character X coordinates
    let cursorX = startX;
    let current: Array<{ glyph: ResolvedGlyph; anchorX: number }> = [];
    let wordIndexInLine = 0;

    const flushWord = () => {
      if (current.length === 0) return;
      const wStartX = current[0].anchorX;
      const lastG = current[current.length - 1];
      const wWidth = Math.max(1, lastG.anchorX + lastG.glyph.width - wStartX);
      const rawStamp = line.words?.[wordIndexInLine]?.startTime;
      words.push({
        globalIndex: words.length,
        lineIndex: lineIdx,
        wordIndexInLine,
        startX: wStartX,
        width: wWidth,
        explicitStart:
          rawStamp !== null && rawStamp !== undefined && Number.isFinite(rawStamp)
            ? rawStamp
            : null,
        glyphs: current.map((item) => ({ glyph: item.glyph, relX: item.anchorX - wStartX })),
      });
      wordIndexInLine += 1;
      current = [];
    };

    for (let gIdx = 0; gIdx < built.glyphs.length; gIdx++) {
      const g = built.glyphs[gIdx];
      if (g.isSpace) {
        flushWord();
      } else {
        current.push({ glyph: g, anchorX: cursorX });
      }
      cursorX += g.width + (gIdx < built.glyphs.length - 1 ? built.trackingPx : 0);
    }
    flushWord();
  });

  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
    minX = anchorX - refFontPx;
    maxX = anchorX + refFontPx;
  }

  const lastLineY = firstLineY + totalBlockSpan;
  return {
    style,
    anchorX,
    blockCenterY,
    rotationRad: (style.rotationDeg * Math.PI) / 180,
    refFontPx,
    lineGap,
    lines: layoutLines,
    words,
    bounds: {
      left: minX,
      right: maxX,
      top: firstLineY - refFontPx * 0.62,
      bottom: lastLineY + refFontPx * 0.62,
    },
  };
}

export interface ResolvedSegmentAnimTiming {
  clipDur: number;
  totalIn: number;
  holdDur: number;
  totalOut: number;
  perWord: number;
}

/**
 * Resolves clamped [totalInDuration, holdDuration, totalOutDuration] and perWordInDuration
 * strictly within the clip's [startTime..endTime] duration.
 */
export function resolveSegmentAnimTiming(
  segment: Pick<LyricSegment, 'startTime' | 'endTime'>,
  style: LyricStyleConfig
): ResolvedSegmentAnimTiming {
  const clipDur = Math.max(0.2, (segment.endTime || 0) - (segment.startTime || 0));
  const rawIn =
    style.animIn.preset === 'none'
      ? 0
      : Math.max(
          0,
          Number.isFinite(style.totalInDuration)
            ? style.totalInDuration
            : style.animIn.duration || 1.2
        );
  const rawOut =
    style.animOut.preset === 'none'
      ? 0
      : Math.max(
          0,
          Number.isFinite(style.totalOutDuration)
            ? style.totalOutDuration
            : style.animOut.duration || 0.35
        );

  const totalIn = Math.min(rawIn, clipDur);
  const totalOut = Math.min(rawOut, Math.max(0, clipDur - totalIn));
  const holdDur = Math.max(0, clipDur - totalIn - totalOut);
  const rawPerWord = Math.max(
    0.05,
    Number.isFinite(style.perWordInDuration)
      ? style.perWordInDuration
      : style.animIn.duration || 0.3
  );
  const perWord =
    totalIn > 0 ? clamp(rawPerWord, 0.05, Math.max(0.05, totalIn)) : rawPerWord;

  return {
    clipDur,
    totalIn,
    holdDur,
    totalOut,
    perWord,
  };
}

/**
 * Exact shared dual-duration word stagger formula (Web Preview + 4K Skia):
 * Let `effWordDur = Math.min(perWordInDuration, totalInDuration)`:
 * - If `N <= 1`: word animates over `[0, effWordDur]`.
 * - If `N > 1`: word `i` (`0 <= i < N`) starts at
 *   `wordStart_i = (i / (N - 1)) * Math.max(0, totalInDuration - effWordDur)`
 *   and finishes at `wordStart_i + effWordDur`, so word 1 starts at `0s` and the
 *   final word finishes cleanly at `totalInDuration`.
 */
export function computeStaggeredWordStarts(
  wordCount: number,
  totalInDuration: number,
  perWordInDuration: number
): { starts: number[]; effWordDur: number } {
  const safeTotal = Math.max(0.02, totalInDuration);
  const effWordDur = Math.max(0.02, Math.min(Math.max(0.02, perWordInDuration), safeTotal));
  if (wordCount <= 0) {
    return { starts: [], effWordDur };
  }
  if (wordCount === 1) {
    return { starts: [0], effWordDur };
  }
  const span = Math.max(0, safeTotal - effWordDur);
  const starts = Array.from({ length: wordCount }, (_, i) => (i / (wordCount - 1)) * span);
  return { starts, effWordDur };
}

/**
 * Resolves absolute entrance start times for every word of a lyric object:
 * explicit Tap-Sync stamps override; otherwise follows the exact staggered
 * totalInDuration / perWordInDuration formula.
 */
export function resolveSegmentWordStartTimes(
  segment: LyricSegment,
  style: LyricStyleConfig,
  words: Array<Pick<LyricLayoutWord, 'lineIndex' | 'explicitStart'>>
): { starts: number[]; effWordDur: number; timing: ResolvedSegmentAnimTiming } {
  const timing = resolveSegmentAnimTiming(segment, style);
  const { starts: rel, effWordDur } = computeStaggeredWordStarts(
    words.length,
    timing.totalIn,
    timing.perWord
  );
  const hasAnyExplicit = words.some(
    (w) => w.explicitStart !== null && Number.isFinite(w.explicitStart)
  );
  if (!hasAnyExplicit) {
    if (style.animIn.preset === 'fade') {
      return {
        starts: words.map(() => segment.startTime),
        effWordDur: Math.max(0.001, timing.totalIn),
        timing,
      };
    }
    return {
      starts: words.map((_, i) => segment.startTime + (rel[i] ?? 0)),
      effWordDur,
      timing,
    };
  }

  const step =
    words.length > 1 ? Math.max(0, timing.totalIn - effWordDur) / (words.length - 1) : 0;
  let prevStart: number | null = null;
  const starts = words.map((w, i) => {
    const formula = segment.startTime + (rel[i] ?? 0);
    let t: number;
    if (w.explicitStart !== null && Number.isFinite(w.explicitStart)) {
      t = w.explicitStart;
    } else if (prevStart !== null) {
      t = Math.max(formula, prevStart + step);
    } else {
      t = formula;
    }
    prevStart = t;
    return t;
  });
  return { starts, effWordDur, timing };
}

function computeLoopTransform(
  preset: TextLoopPreset | undefined,
  intensity: number | undefined,
  tRel: number,
  wordIdx: number,
  scale1080: number
): { dy: number; rot: number; scale: number } {
  const k = clamp((Number.isFinite(intensity) ? Number(intensity) : 40) / 100, 0, 1);
  if (k <= 0.001 || !preset || preset === 'none') return { dy: 0, rot: 0, scale: 1 };
  const TAU = Math.PI * 2;
  if (preset === 'float') {
    return { dy: Math.sin((TAU * tRel) / 2.6 + wordIdx * 0.55) * 8 * scale1080 * k, rot: 0, scale: 1 };
  }
  if (preset === 'wobble') {
    return {
      dy: 0,
      rot: Math.sin((TAU * tRel) / 1.15 + wordIdx * 0.9) * ((3.5 * Math.PI) / 180) * k,
      scale: 1,
    };
  }
  // pulse
  return { dy: 0, rot: 0, scale: 1 + (0.5 - 0.5 * Math.cos((TAU * tRel) / 1.4)) * 0.07 * k };
}

function traceRoundedRect(
  ctx: OverlayCanvasContext,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  if (rr > 0) ctx.arc(x + w - rr, y + rr, rr, -Math.PI / 2, 0);
  ctx.lineTo(x + w, y + h - rr);
  if (rr > 0) ctx.arc(x + w - rr, y + h - rr, rr, 0, Math.PI / 2);
  ctx.lineTo(x + rr, y + h);
  if (rr > 0) ctx.arc(x + rr, y + h - rr, rr, Math.PI / 2, Math.PI);
  ctx.lineTo(x, y + rr);
  if (rr > 0) ctx.arc(x + rr, y + rr, rr, Math.PI, Math.PI * 1.5);
  ctx.closePath();
}

function drawLyricBackgroundBox(
  ctx: OverlayCanvasContext,
  layout: LyricSegmentLayout,
  style: LyricStyleConfig,
  scale1080: number,
  alpha: number,
  exitTf: { dx: number; dy: number; scale: number }
): void {
  const boxAlpha = clamp(alpha * clamp((style.bgOpacity ?? 45) / 100, 0, 1), 0, 1);
  if (boxAlpha <= 0.002) return;
  const pad = Math.max(0, style.bgPadding ?? 16) * scale1080;
  const b = layout.bounds;
  const x = b.left - pad;
  const y = b.top - pad;
  const w = Math.max(2, b.right - b.left + pad * 2);
  const h = Math.max(2, b.bottom - b.top + pad * 2);
  const cx = x + w / 2;
  const cy = y + h / 2;

  ctx.save();
  ctx.translate(cx + exitTf.dx, cy + exitTf.dy);
  if (Math.abs(exitTf.scale - 1) > 0.002) ctx.scale(exitTf.scale, exitTf.scale);
  ctx.translate(-cx, -cy);
  ctx.globalAlpha = boxAlpha;
  ctx.shadowColor = 'rgba(0, 0, 0, 0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = rgbString(hexToRgb(style.bgColor || '#000000'), 1);
  traceRoundedRect(ctx, x, y, w, h, Math.max(0, style.bgRadius ?? 12) * scale1080);
  ctx.fill();
  ctx.restore();
}

interface WordRenderState {
  word: LyricLayoutWord;
  baseY: number;
  trackingPx: number;
  alpha: number;
  dx: number;
  dy: number;
  scale: number;
  rot: number;
  paints: GlyphPaint[];
  motionBlur: GlyphMotionBlur | null;
}

function drawKineticLyrics(
  ctx: OverlayCanvasContext,
  width: number,
  height: number,
  scale1080: number,
  timeSec: number,
  outroFactor: number,
  config: ProjectConfig,
  fonts: Required<Omit<OverlayFontFamilies, 'familyMap'>>,
  familyMap?: Record<string, string>
): void {
  if (outroFactor <= 0.002 || !config.lyrics || config.lyrics.length === 0) return;
  const bezier = config.render.entryBezier;

  // Smaller laneIndex (0 = L1) renders LAST / ON TOP
  const orderedSegments = [...config.lyrics].sort((a, b) => {
    const laneDiff = (b.laneIndex ?? 0) - (a.laneIndex ?? 0);
    if (laneDiff !== 0) return laneDiff;
    return a.startTime - b.startTime;
  });

  for (const segment of orderedSegments) {
    if (timeSec < segment.startTime - 0.02 || timeSec >= segment.endTime) continue;
    if (!segment.lines || segment.lines.length === 0) continue;

    const layout = layoutLyricSegment(ctx, width, height, segment, fonts, familyMap);
    const { style } = layout;
    const objectOpacity = clamp(style.opacity / 100, 0, 1);
    if (objectOpacity <= 0.002) continue;
    if (layout.words.length === 0 && !style.bgEnabled) continue;

    const { starts, effWordDur, timing } = resolveSegmentWordStartTimes(
      segment,
      style,
      layout.words
    );

    // Exit (Ra) animation over the final totalOutDuration seconds of the clip
    const exitDur = timing.totalOut;
    const inExitWindow = exitDur > 0.001 && timeSec > segment.endTime - exitDur;
    const exitTf = inExitWindow
      ? computeAnimTransform(
          clamp((timeSec - (segment.endTime - exitDur)) / exitDur, 0, 1),
          style.animOut,
          true,
          scale1080,
          bezier
        )
      : { alpha: 1, dx: 0, dy: 0, scale: 1 };
    if (exitTf.alpha <= 0.002) continue;

    const baseAlpha = exitTf.alpha * outroFactor * objectOpacity;
    const tRel = Math.max(0, timeSec - segment.startTime);
    const inPreset = style.animIn.preset;

    ctx.save();
    if (Math.abs(style.rotationDeg) > 0.05) {
      ctx.translate(layout.anchorX, layout.blockCenterY);
      ctx.rotate(layout.rotationRad);
      ctx.translate(-layout.anchorX, -layout.blockCenterY);
    }

    // Background Box (Nền chữ) drawn behind everything
    if (style.bgEnabled && (style.bgOpacity ?? 0) > 0.5) {
      const boxIn = inPreset === 'none' ? 1 : clamp(tRel / Math.max(0.08, effWordDur), 0, 1);
      drawLyricBackgroundBox(ctx, layout, style, scale1080, baseAlpha * boxIn, exitTf);
    }

    const motionBlurAmt = clamp((style.animIn.motionBlur ?? 0) / 100, 0, 1);
    const states: WordRenderState[] = [];

    layout.words.forEach((word, i) => {
      const start = starts[i] ?? segment.startTime;
      const instantIn = inPreset === 'none' || timing.totalIn <= 0.005;
      if (!instantIn && timeSec < start) return;

      const p = instantIn ? 1 : clamp((timeSec - start) / effWordDur, 0, 1);
      const inTf = computeAnimTransform(p, style.animIn, false, scale1080, bezier);
      const eased = evaluateParameterizedEasing(
        p,
        style.animIn.easing,
        style.animIn.easingIntensity,
        bezier
      );

      let inScale = inTf.scale;
      if (inPreset === 'kinetic-word' && Math.abs((style.animIn.startScale ?? 1) - 1) < 1e-3) {
        inScale *= 0.9 + 0.1 * clamp(eased, 0, 1.2);
      }

      const loop = computeLoopTransform(style.loopPreset, style.loopIntensity, tRel, i, scale1080);
      const settle = clamp(p, 0, 1);
      const alpha = inTf.alpha * baseAlpha;
      if (alpha <= 0.002) return;

      const lineInfo = layout.lines[word.lineIndex];
      const { color, glowBoost } = computeSegmentLineColor(segment, word.lineIndex, timeSec);
      const paints = word.glyphs.map((item) =>
        resolveGlyphPaint(item.glyph, color, glowBoost, segment.accentColor || '#D93838', style)
      );

      let motionBlur: GlyphMotionBlur | null = null;
      if (motionBlurAmt > 0.001 && p < 1 && inPreset !== 'none') {
        const remaining = clamp(1 - eased, 0, 1);
        const lengthPx =
          motionBlurAmt * (Math.max(12, style.animIn.distance || 24) * 1.4 + 18) * scale1080 * remaining;
        const dir = style.animIn.direction;
        motionBlur = {
          lengthPx,
          dirSign: dir === 'left' ? 1 : dir === 'right' ? -1 : 0,
        };
      }

      states.push({
        word,
        baseY: lineInfo.baseY,
        trackingPx: lineInfo.built.trackingPx,
        alpha,
        dx: inTf.dx + exitTf.dx,
        dy: inTf.dy + exitTf.dy + loop.dy * settle,
        scale: inScale * exitTf.scale * (1 + (loop.scale - 1) * settle),
        rot: loop.rot * settle,
        paints,
        motionBlur,
      });
    });

    const offscreenShiftPx = Math.max(width, height) + 512;
    const passes: GlyphPass[] = [];
    if (style.shadowEnabled) passes.push('shadow');
    if (style.glowEnabled !== false) passes.push('glow');
    if (style.strokeEnabled && style.strokeWidth > 0.05) passes.push('stroke');
    passes.push('core');

    for (const pass of passes) {
      for (const st of states) {
        const wordCenterX = st.word.startX + st.word.width / 2;
        ctx.save();
        ctx.translate(wordCenterX + st.dx, st.baseY + st.dy);
        if (Math.abs(st.rot) > 1e-4) ctx.rotate(st.rot);
        if (Math.abs(st.scale - 1) > 0.002) ctx.scale(st.scale, st.scale);
        ctx.translate(-wordCenterX, -st.baseY);

        st.word.glyphs.forEach((item, gIdx) => {
          drawGlyphPass(
            ctx,
            pass,
            item.glyph,
            st.word.startX + item.relX,
            st.baseY,
            st.alpha,
            st.paints[gIdx],
            style,
            st.trackingPx,
            scale1080,
            pass === 'core' ? st.motionBlur : null,
            offscreenShiftPx
          );
        });
        ctx.restore();
      }
    }

    ctx.restore();
  }
}

export function renderOverlayFrame(
  ctx: OverlayCanvasContext,
  width: number,
  height: number,
  timeSec: number,
  config: ProjectConfig,
  options?: {
    fontFamily?: string;
    fontFamilies?: OverlayFontFamilies;
    clearCanvas?: boolean;
    applyBlackFadeInCanvas?: boolean;
    /** Set true when caller already rendered Row 2 shadow & backlit glow underneath Video 02 */
    skipMusicBarBackdrop?: boolean;
  }
): TimelineEnvelope {
  const fontFamily = options?.fontFamily ?? '"Montserrat", sans-serif';
  const fonts: Required<Omit<OverlayFontFamilies, 'familyMap'>> = {
    semiBold: options?.fontFamilies?.semiBold ?? fontFamily,
    bold: options?.fontFamilies?.bold ?? fontFamily,
    extraBold: options?.fontFamilies?.extraBold ?? fontFamily,
  };
  const scale1080 = width / 1080;

  if (options?.clearCanvas !== false) {
    ctx.clearRect(0, 0, width, height);
  }

  const envelope = computeTimelineEnvelope(timeSec, config);

  if (!options?.skipMusicBarBackdrop) {
    // Elevated Top & Bottom Soft Outer Shadow strictly outside Row 2 Music Bar (synced to activeLayerAlpha)
    drawMusicBarOuterShadow(
      ctx,
      width,
      height,
      scale1080,
      envelope.activeLayerAlpha,
      config
    );

    // Sheer Outward-Only White Backlit Halos strictly outside Row 2 boundaries (source-over 4K parity)
    drawMusicBarBacklitGlow(
      ctx,
      width,
      height,
      scale1080,
      envelope.activeLayerAlpha,
      config
    );
  }

  // Editorial 2-Line / 3-Line Header + Pure Fade-In Intro + Slow Rotating 5-point Star
  drawHeaderAndStar(
    ctx,
    width,
    height,
    scale1080,
    timeSec,
    envelope.overlayOutroFactor,
    config,
    fonts,
    options?.fontFamilies?.familyMap
  );

  // Multi-Lane Rich Character Kinetic Lyrics (Lane 0 drawn ON TOP of lower lanes) + Luminous Auto-Glow
  drawKineticLyrics(
    ctx,
    width,
    height,
    scale1080,
    timeSec,
    envelope.overlayOutroFactor,
    config,
    fonts,
    options?.fontFamilies?.familyMap
  );

  if (options?.applyBlackFadeInCanvas && envelope.blackFadeAlpha > 0.001) {
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle =
      envelope.blackFadeAlpha >= 0.999
        ? '#000000'
        : `rgba(0, 0, 0, ${envelope.blackFadeAlpha.toFixed(4)})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  return envelope;
}
