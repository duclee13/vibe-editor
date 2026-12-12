import {
  LyricLine,
  LyricSegment,
  ProjectConfig,
  getProgramDuration,
  tokenizeWords,
} from './schema';
import { clamp, solveCubicBezier } from './easing';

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
  measureText(text: string): { width: number };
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
  globalAlpha: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
}

export interface TimelineEnvelope {
  totalDuration: number;
  /** 0..1 opacity of Gaussian blur, active Video 02 bar, and header */
  activeLayerAlpha: number;
  /** 0..1 visibility factor applied to overlays during unblur outro */
  overlayOutroFactor: number;
  /** 0..1 opacity of final black fade-out at end of video */
  blackFadeAlpha: number;
  /** Exact FFmpeg timing constants so FFmpeg filtergraph matches Canvas preview 100% */
  unblurStart: number;
  unblurDuration: number;
  blackFadeStart: number;
  blackFadeDuration: number;
}

export function computeTimelineEnvelope(
  timeSec: number,
  config: ProjectConfig
): TimelineEnvelope {
  const totalDuration = getProgramDuration(config);
  const activateAt = Math.max(0, config.activeBar.activateAt);
  const blurTrans = Math.max(0.05, config.activeBar.blurTransitionDuration || 0.5);
  const outroDur = clamp(config.atmosphere.outroDuration || 0, 0, totalDuration);
  const outroStart = Math.max(0, totalDuration - outroDur);

  const entryFactor =
    timeSec < activateAt ? 0 : clamp((timeSec - activateAt) / blurTrans, 0, 1);

  let unblurStart = totalDuration;
  let unblurDuration = 0.05;
  let blackFadeStart = outroStart;
  let blackFadeDuration = Math.max(0.05, outroDur);
  let overlayOutroFactor = 1;
  let blackFadeAlpha = 0;

  if (outroDur > 0.05) {
    if (config.atmosphere.outroMode === 'unblur-then-fade') {
      unblurStart = outroStart;
      unblurDuration = Math.max(0.08, outroDur * 0.42);
      blackFadeStart = outroStart + outroDur * 0.45;
      blackFadeDuration = Math.max(0.08, outroDur * 0.55);

      if (timeSec >= unblurStart) {
        overlayOutroFactor = 1 - clamp((timeSec - unblurStart) / unblurDuration, 0, 1);
      }
      if (timeSec >= blackFadeStart) {
        blackFadeAlpha = clamp((timeSec - blackFadeStart) / blackFadeDuration, 0, 1);
      }
    } else {
      // Direct fade-to-black
      blackFadeStart = outroStart;
      blackFadeDuration = outroDur;
      if (timeSec >= blackFadeStart) {
        blackFadeAlpha = clamp((timeSec - blackFadeStart) / blackFadeDuration, 0, 1);
      }
    }
  }

  return {
    totalDuration,
    activeLayerAlpha: entryFactor * overlayOutroFactor,
    overlayOutroFactor,
    blackFadeAlpha,
    unblurStart,
    unblurDuration,
    blackFadeStart,
    blackFadeDuration,
  };
}

export function computeActiveBarRect(
  canvasWidth: number,
  canvasHeight: number,
  activeBar: ProjectConfig['activeBar']
): { x: number; y: number; width: number; height: number } {
  const ratio = activeBar.aspectRatio && activeBar.aspectRatio > 0.5 ? activeBar.aspectRatio : 6.58;
  const width = canvasWidth;
  const height = Math.max(2, Math.round(canvasWidth / ratio));
  const maxY = Math.max(0, canvasHeight - height);
  const y = clamp(Math.round(activeBar.yNormalized * canvasHeight), 0, maxY);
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
 * from the active glyph color and segment accent color so text radiates a soft
 * cinematic halo on dark backgrounds without washing out core legibility.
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
    // Warm pearl-ivory corona + subtle harmonic accent tint in outer halo
    const warmPearl: RgbColor = { r: 255, g: 249, b: 240 };
    const harmonicOuter = lerpRgb(warmPearl, accent, 0.14);
    return {
      outerHalo: harmonicOuter,
      innerCorona: { r: 255, g: 253, b: 248 },
    };
  }

  // Colored/accent text: lift luminance toward warm white so dark reds/violets/blues glow vividly
  const liftedOuter = lerpRgb(glyphColor, { r: 255, g: 225, b: 220 }, 0.24);
  const brightCorona = lerpRgb(glyphColor, { r: 255, g: 245, b: 240 }, 0.44);
  return {
    outerHalo: liftedOuter,
    innerCorona: brightCorona,
  };
}

/**
 * Measure and draw uppercase text with explicit character tracking (letter-spacing),
 * ensuring 100% parity between Browser Canvas and @napi-rs/canvas.
 */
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

/**
 * Resolve start timestamp for every word in a line:
 * - If word.startTime !== null, uses the tapped timestamp.
 * - Otherwise distributes manualDuration evenly across words starting from manualStartTime.
 */
export function resolveLineWordTimestamps(line: LyricLine): Array<{ text: string; startTime: number }> {
  const rawWords =
    line.words && line.words.length > 0
      ? line.words
      : tokenizeWords(line.text).map((w) => ({ text: w, startTime: null }));

  const count = rawWords.length;
  if (count === 0) return [];

  const baseStart = Number.isFinite(line.manualStartTime) ? line.manualStartTime : 0;
  const duration = Math.max(0.1, Number.isFinite(line.manualDuration) ? line.manualDuration : 1.5);
  const step = duration / Math.max(1, count);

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

function drawLightSlash(
  ctx: OverlayCanvasContext,
  width: number,
  height: number,
  scale1080: number,
  timeSec: number,
  config: ProjectConfig
): void {
  const { lightSlashEnabled, lightSlashTime, lightSlashDuration } = config.atmosphere;
  if (!lightSlashEnabled) return;
  const dur = Math.max(0.1, lightSlashDuration || 0.55);
  const local = (timeSec - lightSlashTime) / dur;
  if (local <= 0 || local >= 1) return;

  const eased = solveCubicBezier(local, config.render.entryBezier);
  const envelope = Math.sin(Math.PI * clamp(local, 0, 1));

  // Diagonal sweep from top-right to bottom-left
  const cx = width * (1.12 - 1.24 * eased);
  const cy = height * (-0.08 + 1.16 * eased);
  const length = Math.hypot(width, height) * 0.72;
  const thickness = 18 * scale1080;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-Math.PI * 0.23);
  ctx.globalAlpha = clamp(envelope * 0.85, 0, 1);

  const outerGrad = ctx.createLinearGradient(-length / 2, 0, length / 2, 0);
  outerGrad.addColorStop(0, 'rgba(29, 185, 84, 0)');
  outerGrad.addColorStop(0.35, 'rgba(56, 189, 248, 0.24)');
  outerGrad.addColorStop(0.5, 'rgba(209, 250, 229, 0.62)');
  outerGrad.addColorStop(0.65, 'rgba(56, 189, 248, 0.24)');
  outerGrad.addColorStop(1, 'rgba(29, 185, 84, 0)');

  ctx.fillStyle = outerGrad;
  ctx.beginPath();
  ctx.ellipse(0, 0, length / 2, thickness * 1.4, 0, 0, Math.PI * 2);
  ctx.fill();

  const coreGrad = ctx.createLinearGradient(-length * 0.36, 0, length * 0.36, 0);
  coreGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
  coreGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.94)');
  coreGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');

  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.ellipse(0, 0, length * 0.36, Math.max(1.5, 3.2 * scale1080), 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

export interface OverlayFontFamilies {
  semiBold?: string;
  bold?: string;
  extraBold?: string;
}

function drawHeaderAndStar(
  ctx: OverlayCanvasContext,
  width: number,
  height: number,
  scale1080: number,
  timeSec: number,
  headerAlpha: number,
  config: ProjectConfig,
  fonts: Required<OverlayFontFamilies>
): void {
  if (!config.header.enabled || headerAlpha <= 0.002) return;

  const barRect = computeActiveBarRect(width, height, config.activeBar);
  const titleSize = Math.max(12, Math.round(28 * scale1080));
  const artistSize = Math.max(9, Math.round(titleSize * 0.45));

  const headerTopY =
    config.header.yNormalized !== null && config.header.yNormalized !== undefined
      ? config.header.yNormalized * height
      : barRect.y + barRect.height + 36 * scale1080;

  const centerX = width / 2;

  ctx.save();
  ctx.globalAlpha = clamp(headerAlpha, 0, 1);
  ctx.textBaseline = 'top';

  const rawTitle = (config.header.songTitle || '').trim();
  let currentY = headerTopY;

  if (rawTitle.length > 0) {
    const upperTitle = rawTitle.toLocaleUpperCase('vi-VN');
    ctx.font = `800 ${titleSize}px ${fonts.extraBold}`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.97)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.86)';
    ctx.shadowBlur = 12 * scale1080;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 3.5 * scale1080;

    drawTrackedTextCentered(ctx, upperTitle, centerX, currentY, 5.5 * scale1080);
    currentY += titleSize * 1.42;
  }

  const rawArtist = (config.header.artistName || '').trim();
  if (rawArtist.length > 0) {
    const formattedArtist = `–  ${rawArtist.toLocaleUpperCase('vi-VN')}  –`;
    ctx.font = `600 ${artistSize}px ${fonts.semiBold}`;
    ctx.fillStyle = 'rgba(235, 239, 245, 0.86)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.82)';
    ctx.shadowBlur = 9 * scale1080;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 2.5 * scale1080;

    drawTrackedTextCentered(ctx, formattedArtist, centerX, currentY, 4.2 * scale1080);
    currentY += artistSize * 1.7;
  }

  if (config.header.showStar) {
    const lyricsAnchorTop = height * 0.72;
    const starY =
      currentY + 22 * scale1080 < lyricsAnchorTop
        ? currentY + Math.min(44 * scale1080, (lyricsAnchorTop - currentY) * 0.46)
        : currentY + 26 * scale1080;

    const speedDeg = Number.isFinite(config.header.starRotationSpeed)
      ? config.header.starRotationSpeed
      : 50;
    const elapsedSinceActivate = Math.max(0, timeSec - config.activeBar.activateAt);
    const angleRad = (elapsedSinceActivate * speedDeg * Math.PI) / 180;

    const outerR = 10.5 * scale1080;
    const innerR = 4.4 * scale1080;

    ctx.fillStyle = '#FFFFFF';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 10 * scale1080;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 2.5 * scale1080;
    drawFivePointStar(ctx, centerX, starY, outerR, innerR, angleRad);

    ctx.shadowColor = 'rgba(255, 250, 240, 0.72)';
    ctx.shadowBlur = 16 * scale1080;
    ctx.shadowOffsetY = 0;
    drawFivePointStar(ctx, centerX, starY, outerR, innerR, angleRad);
  }

  ctx.restore();
}

function computeEntryOffset(
  direction: LyricLine['entryDirection'],
  distance1080: number,
  scale1080: number,
  easedProgress: number
): { dx: number; dy: number } {
  const remaining = (1 - easedProgress) * distance1080 * scale1080;
  switch (direction) {
    case 'left':
      return { dx: -remaining, dy: 0 };
    case 'right':
      return { dx: remaining, dy: 0 };
    case 'top':
      return { dx: 0, dy: -remaining };
    case 'bottom':
      return { dx: 0, dy: remaining };
    case 'none':
    default:
      return { dx: 0, dy: 0 };
  }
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
      return { color: white, glowBoost: 0.92 };
    case 'white-accent':
      return lineIndex === 0
        ? { color: white, glowBoost: 0.88 }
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
        glowBoost: 0.78 + 0.22 * mix,
      };
    }
    default:
      return { color: white, glowBoost: 0.9 };
  }
}

/**
 * Multi-Pass Cinematic Luminous Auto-Glow Text Renderer (Browser Canvas & 4K Skia Parity):
 * - Pass 1: Deep contrast dark anchor shadow to separate text cleanly off any blurred background
 * - Pass 2: Wide atmospheric outer halo (scaled by width / 1080)
 * - Pass 3: Bright tight optical corona bloom around bold uppercase glyphs
 * - Pass 4: Razor-sharp unblurred core glyph fill so Vietnamese & English text stays 100% legible
 */
function drawLuminousAutoGlowText(
  ctx: OverlayCanvasContext,
  text: string,
  x: number,
  y: number,
  alpha: number,
  color: RgbColor,
  glowIntensity: number,
  outerHalo: RgbColor,
  innerCorona: RgbColor,
  scale1080: number
): void {
  if (alpha <= 0.002 || !text) return;

  const clampedAlpha = clamp(alpha, 0, 1);
  const g = clamp(glowIntensity, 0, 1);

  // Pass 1: Soft dark separation shadow
  ctx.save();
  ctx.globalAlpha = clampedAlpha * 0.92;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.92)';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.88)';
  ctx.shadowBlur = Math.max(1, 18 * scale1080);
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 3.8 * scale1080;
  ctx.fillText(text, x, y);
  ctx.restore();

  if (g > 0.01) {
    // Pass 2: Wide atmospheric outer halo
    ctx.save();
    ctx.globalAlpha = clamp(clampedAlpha * (0.42 + 0.52 * g), 0, 1);
    ctx.fillStyle = rgbString(outerHalo, 0.85);
    ctx.shadowColor = rgbString(outerHalo, 0.95);
    ctx.shadowBlur = Math.max(1, (26 + 38 * g) * scale1080);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillText(text, x, y);
    ctx.restore();

    // Pass 3: Warm luminous inner corona bloom
    ctx.save();
    ctx.globalAlpha = clamp(clampedAlpha * (0.5 + 0.5 * g), 0, 1);
    ctx.fillStyle = rgbString(innerCorona, 0.95);
    ctx.shadowColor = rgbString(innerCorona, 1);
    ctx.shadowBlur = Math.max(1, (10 + 18 * g) * scale1080);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  // Pass 4: Razor-sharp unblurred core glyph
  ctx.save();
  ctx.globalAlpha = clampedAlpha;
  ctx.fillStyle = rgbString(color, 1);
  ctx.shadowColor = 'rgba(0, 0, 0, 0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawKineticLyrics(
  ctx: OverlayCanvasContext,
  width: number,
  height: number,
  scale1080: number,
  timeSec: number,
  outroFactor: number,
  config: ProjectConfig,
  fonts: Required<OverlayFontFamilies>
): void {
  if (outroFactor <= 0.002 || !config.lyrics || config.lyrics.length === 0) return;

  // MANDATORY Visual Depth Rule:
  // Smaller laneIndex = higher lane on timeline = higher z-order (drawn LAST / ON TOP).
  // Sort active segments by descending laneIndex so lower lanes render behind higher lanes.
  const orderedSegments = [...config.lyrics].sort((a, b) => {
    const laneDiff = (b.laneIndex ?? 0) - (a.laneIndex ?? 0);
    if (laneDiff !== 0) return laneDiff;
    return a.startTime - b.startTime;
  });

  for (const segment of orderedSegments) {
    if (timeSec < segment.startTime - 0.02 || timeSec > segment.endTime + 0.02) {
      continue;
    }

    const lines = segment.lines || [];
    if (lines.length === 0) continue;

    const baseFontPx = Math.max(
      14,
      Math.round(37 * scale1080 * (segment.fontScale && segment.fontScale > 0 ? segment.fontScale : 1))
    );

    ctx.save();
    ctx.font = `800 ${baseFontPx}px ${fonts.extraBold}`;
    let maxMeasuredWidth = 0;
    for (const line of lines) {
      const upper = (line.text || '').toLocaleUpperCase('vi-VN').trim();
      if (upper) {
        const w = ctx.measureText(upper).width;
        if (w > maxMeasuredWidth) maxMeasuredWidth = w;
      }
    }
    const maxAllowedWidth = width * 0.9;
    const fitRatio = maxMeasuredWidth > maxAllowedWidth ? maxAllowedWidth / maxMeasuredWidth : 1;
    const finalFontPx = Math.max(12, Math.round(baseFontPx * fitRatio));
    ctx.font = `800 ${finalFontPx}px ${fonts.extraBold}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const lineGap = finalFontPx * 1.48;
    const yNorm =
      segment.yNormalized !== null &&
      segment.yNormalized !== undefined &&
      Number.isFinite(segment.yNormalized)
        ? clamp(segment.yNormalized, 0.1, 0.94)
        : 0.78;
    const blockCenterY = height * yNorm;
    const totalBlockSpan = (lines.length - 1) * lineGap;
    const firstLineY = blockCenterY - totalBlockSpan / 2;

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const line = lines[lineIdx];
      const baseLineY = firstLineY + lineIdx * lineGap;

      const exitDur = Math.max(0.02, line.exitDuration ?? 0.3);
      const exitAlpha =
        timeSec >= segment.endTime
          ? 0
          : timeSec > segment.endTime - exitDur
            ? clamp((segment.endTime - timeSec) / exitDur, 0, 1)
            : 1;

      if (exitAlpha <= 0.002) continue;

      const { color, glowBoost } = computeSegmentLineColor(segment, lineIdx, timeSec);
      const rawGlowIntensity =
        typeof segment.glowIntensity === 'number' && Number.isFinite(segment.glowIntensity)
          ? segment.glowIntensity
          : 0.78;
      const effectiveGlow = clamp(rawGlowIntensity * glowBoost, 0, 1);

      const { outerHalo, innerCorona } = deriveAutoGlowPalette(
        color,
        segment.accentColor || '#D93838',
        segment.glowMode ?? 'auto',
        segment.customGlowColor
      );

      const resolvedWords = resolveLineWordTimestamps(line).map((w) => ({
        text: w.text.toLocaleUpperCase('vi-VN'),
        startTime: w.startTime,
      }));

      if (resolvedWords.length === 0) continue;

      // MANDATORY Fixed-Slot Word Layout:
      const spaceWidth = ctx.measureText(' ').width * 1.06;
      const wordWidths = resolvedWords.map((w) => ctx.measureText(w.text).width);
      const fullLineWidth =
        wordWidths.reduce((acc, w) => acc + w, 0) +
        Math.max(0, resolvedWords.length - 1) * spaceWidth;

      const lineStartX = (width - fullLineWidth) / 2;
      const slotX: number[] = [];
      let cursor = lineStartX;
      for (let i = 0; i < resolvedWords.length; i++) {
        slotX.push(cursor);
        cursor += wordWidths[i] + spaceWidth;
      }

      const entryDur = Math.max(0.02, line.entryDuration ?? 0.35);
      const entryDist = Number.isFinite(line.entryDistance) ? line.entryDistance : 24;

      if (line.revealMode === 'line-by-line') {
        const lineStart = resolveLineStartTime(line);
        if (timeSec < lineStart) continue;

        const rawProgress = clamp((timeSec - lineStart) / entryDur, 0, 1);
        const eased = solveCubicBezier(rawProgress, config.render.entryBezier);
        const alpha = eased * exitAlpha * outroFactor;
        const { dx, dy } = computeEntryOffset(line.entryDirection, entryDist, scale1080, eased);

        for (let i = 0; i < resolvedWords.length; i++) {
          drawLuminousAutoGlowText(
            ctx,
            resolvedWords[i].text,
            slotX[i] + dx,
            baseLineY + dy,
            alpha,
            color,
            effectiveGlow,
            outerHalo,
            innerCorona,
            scale1080
          );
        }
      } else {
        for (let i = 0; i < resolvedWords.length; i++) {
          const word = resolvedWords[i];
          if (timeSec < word.startTime) continue;

          const rawProgress = clamp((timeSec - word.startTime) / entryDur, 0, 1);
          const eased = solveCubicBezier(rawProgress, config.render.entryBezier);
          const alpha = eased * exitAlpha * outroFactor;
          const { dx, dy } = computeEntryOffset(line.entryDirection, entryDist, scale1080, eased);

          drawLuminousAutoGlowText(
            ctx,
            word.text,
            slotX[i] + dx,
            baseLineY + dy,
            alpha,
            color,
            effectiveGlow,
            outerHalo,
            innerCorona,
            scale1080
          );
        }
      }
    }

    ctx.restore();
  }
}

/**
 * Renders Intro Light Slash, Static Header + Rotating Star, and Multi-Lane Fixed-Slot
 * 2-Line Kinetic Lyrics with Luminous Auto-Glow onto a transparent RGBA canvas.
 * (Raindrop effect completely removed.)
 */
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
  }
): TimelineEnvelope {
  const fontFamily = options?.fontFamily ?? '"Montserrat", sans-serif';
  const fonts: Required<OverlayFontFamilies> = {
    semiBold: options?.fontFamilies?.semiBold ?? fontFamily,
    bold: options?.fontFamilies?.bold ?? fontFamily,
    extraBold: options?.fontFamilies?.extraBold ?? fontFamily,
  };
  const scale1080 = width / 1080;

  if (options?.clearCanvas !== false) {
    ctx.clearRect(0, 0, width, height);
  }

  const envelope = computeTimelineEnvelope(timeSec, config);

  // Intro Light Slash (just before blur activates)
  drawLightSlash(ctx, width, height, scale1080, timeSec, config);

  // Static Header + Artist + Rotating 5-point Star
  drawHeaderAndStar(
    ctx,
    width,
    height,
    scale1080,
    timeSec,
    envelope.activeLayerAlpha,
    config,
    fonts
  );

  // Multi-Lane Fixed-Slot Kinetic Lyrics (Lane 0 drawn ON TOP of lower lanes) + Luminous Auto-Glow
  drawKineticLyrics(
    ctx,
    width,
    height,
    scale1080,
    timeSec,
    envelope.overlayOutroFactor,
    config,
    fonts
  );

  if (options?.applyBlackFadeInCanvas && envelope.blackFadeAlpha > 0.001) {
    ctx.save();
    ctx.fillStyle = `rgba(0, 0, 0, ${envelope.blackFadeAlpha.toFixed(4)})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  return envelope;
}
