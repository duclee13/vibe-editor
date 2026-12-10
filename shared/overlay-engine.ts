import {
  LyricLine,
  LyricSegment,
  ProjectConfig,
  getEffectiveBgmDuration,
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
  const totalDuration = getEffectiveBgmDuration(config.bgm);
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

interface RgbColor {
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
 * Deterministic Mulberry32 PRNG so browser Canvas preview and 4K Linux VM renderer
 * generate the exact same raindrop coordinates, sizes, and trajectories.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface RainParticle {
  kind: 'static' | 'slider' | 'streak';
  x: number;
  y0: number;
  radiusX: number;
  radiusY: number;
  speed: number;
  wobbleAmp: number;
  wobbleFreq: number;
  phase: number;
  alpha: number;
  streakLen: number;
  threshold: number;
}

const RAIN_PARTICLE_CACHE: RainParticle[] = (() => {
  const rand = mulberry32(0x56494245); // 'VIBE'
  const particles: RainParticle[] = [];

  // 110 micro & medium stationary glass droplets
  for (let i = 0; i < 110; i++) {
    const r = 1.3 + Math.pow(rand(), 1.8) * 4.4;
    particles.push({
      kind: 'static',
      x: rand(),
      y0: rand(),
      radiusX: r * (0.88 + rand() * 0.24),
      radiusY: r * (1.02 + rand() * 0.3),
      speed: 0.0015 + rand() * 0.004,
      wobbleAmp: 0.0008 + rand() * 0.0015,
      wobbleFreq: 0.5 + rand() * 1.2,
      phase: rand() * Math.PI * 2,
      alpha: 0.22 + rand() * 0.34,
      streakLen: 0,
      threshold: rand(),
    });
  }

  // 42 slow-gliding window droplets
  for (let i = 0; i < 42; i++) {
    const r = 2.4 + rand() * 4.2;
    particles.push({
      kind: 'slider',
      x: rand(),
      y0: rand(),
      radiusX: r * 0.86,
      radiusY: r * 1.28,
      speed: 0.022 + rand() * 0.055,
      wobbleAmp: 0.003 + rand() * 0.006,
      wobbleFreq: 1.1 + rand() * 2.0,
      phase: rand() * Math.PI * 2,
      alpha: 0.28 + rand() * 0.36,
      streakLen: 14 + rand() * 34,
      threshold: rand(),
    });
  }

  // 22 vertical rain streaks on glass
  for (let i = 0; i < 22; i++) {
    particles.push({
      kind: 'streak',
      x: rand(),
      y0: rand(),
      radiusX: 0.9 + rand() * 1.3,
      radiusY: 2.2,
      speed: 0.09 + rand() * 0.16,
      wobbleAmp: 0.0015 + rand() * 0.003,
      wobbleFreq: 0.8 + rand() * 1.4,
      phase: rand() * Math.PI * 2,
      alpha: 0.14 + rand() * 0.22,
      streakLen: 55 + rand() * 125,
      threshold: rand(),
    });
  }

  return particles;
})();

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

  // Soft outer cyan-emerald halo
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

  // Bright core streak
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

function drawHeaderAndStar(
  ctx: OverlayCanvasContext,
  width: number,
  height: number,
  scale1080: number,
  timeSec: number,
  headerAlpha: number,
  config: ProjectConfig,
  fontFamily: string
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

  // Song Title: ALL CAPS, Montserrat ExtraBold (800), ~5.5px tracking @ 1080p
  const rawTitle = (config.header.songTitle || '').trim();
  let currentY = headerTopY;

  if (rawTitle.length > 0) {
    const upperTitle = rawTitle.toLocaleUpperCase('vi-VN');
    ctx.font = `800 ${titleSize}px ${fontFamily}`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.97)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.86)';
    ctx.shadowBlur = 12 * scale1080;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 3.5 * scale1080;

    drawTrackedTextCentered(ctx, upperTitle, centerX, currentY, 5.5 * scale1080);
    currentY += titleSize * 1.42;
  }

  // Artist Name: –  TÊN NGHỆ SĨ  –, ~45% title size, SemiBold (600), ~4.2px tracking @ 1080p
  const rawArtist = (config.header.artistName || '').trim();
  if (rawArtist.length > 0) {
    const formattedArtist = `–  ${rawArtist.toLocaleUpperCase('vi-VN')}  –`;
    ctx.font = `600 ${artistSize}px ${fontFamily}`;
    ctx.fillStyle = 'rgba(235, 239, 245, 0.86)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.82)';
    ctx.shadowBlur = 9 * scale1080;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 2.5 * scale1080;

    drawTrackedTextCentered(ctx, formattedArtist, centerX, currentY, 4.2 * scale1080);
    currentY += artistSize * 1.7;
  }

  // Rotating 5-point white star anchor between Header and Lyrics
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

    // Soft dark drop shadow pass
    ctx.fillStyle = '#FFFFFF';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 10 * scale1080;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 2.5 * scale1080;
    drawFivePointStar(ctx, centerX, starY, outerR, innerR, angleRad);

    // Crisp subtle glow pass
    ctx.shadowColor = 'rgba(255, 255, 255, 0.55)';
    ctx.shadowBlur = 12 * scale1080;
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
      return { color: white, glowBoost: 0.65 };
    case 'white-accent':
      return lineIndex === 0
        ? { color: white, glowBoost: 0.55 }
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
        glowBoost: 0.45 + 0.55 * mix,
      };
    }
    default:
      return { color: white, glowBoost: 0.65 };
  }
}

/**
 * 3-Pass Ambient Outer Glow text drawer:
 * Pass 1: Soft dark Drop Shadow rgba(0,0,0,0.88)
 * Pass 2: Ambient Outer Glow matching text/accent color
 * Pass 3: Razor-sharp unblurred core glyphs
 */
function drawThreePassText(
  ctx: OverlayCanvasContext,
  text: string,
  x: number,
  y: number,
  alpha: number,
  color: RgbColor,
  glowIntensity: number,
  scale1080: number
): void {
  if (alpha <= 0.002 || !text) return;

  // Pass 1: Dark soft drop shadow
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.92)';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.88)';
  ctx.shadowBlur = 15 * scale1080;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 4 * scale1080;
  ctx.fillText(text, x, y);
  ctx.restore();

  // Pass 2: Ambient outer glow
  if (glowIntensity > 0.01) {
    ctx.save();
    ctx.globalAlpha = clamp(alpha * clamp(glowIntensity, 0, 1) * 0.92, 0, 1);
    ctx.fillStyle = rgbString(color, 1);
    ctx.shadowColor = rgbString(color, 0.95);
    ctx.shadowBlur = (16 + 28 * glowIntensity) * scale1080;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  // Pass 3: Sharp core glyph
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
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
  fontFamily: string
): void {
  if (outroFactor <= 0.002 || !config.lyrics || config.lyrics.length === 0) return;

  for (const segment of config.lyrics) {
    if (timeSec < segment.startTime - 0.02 || timeSec > segment.endTime + 0.02) {
      continue;
    }

    const lines = segment.lines || [];
    if (lines.length === 0) continue;

    const baseFontPx = Math.max(
      14,
      Math.round(37 * scale1080 * (segment.fontScale && segment.fontScale > 0 ? segment.fontScale : 1))
    );

    // Measure all lines first so font size clamps cleanly within 90% width
    ctx.save();
    ctx.font = `800 ${baseFontPx}px ${fontFamily}`;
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
    ctx.font = `800 ${finalFontPx}px ${fontFamily}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const lineGap = finalFontPx * 1.48;
    const blockCenterY = height * 0.78;
    const totalBlockSpan = (lines.length - 1) * lineGap;
    const firstLineY = blockCenterY - totalBlockSpan / 2;

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const line = lines[lineIdx];
      const baseLineY = firstLineY + lineIdx * lineGap;

      // Exit fade-out calculation
      const exitDur = Math.max(0.02, line.exitDuration ?? 0.3);
      const exitAlpha =
        timeSec >= segment.endTime
          ? 0
          : timeSec > segment.endTime - exitDur
            ? clamp((segment.endTime - timeSec) / exitDur, 0, 1)
            : 1;

      if (exitAlpha <= 0.002) continue;

      const { color, glowBoost } = computeSegmentLineColor(segment, lineIdx, timeSec);
      const effectiveGlow = clamp((segment.glowIntensity ?? 0.65) * glowBoost, 0, 1);

      const resolvedWords = resolveLineWordTimestamps(line).map((w) => ({
        text: w.text.toLocaleUpperCase('vi-VN'),
        startTime: w.startTime,
      }));

      if (resolvedWords.length === 0) continue;

      // MANDATORY Fixed-Slot Word Layout:
      // Pre-measure the complete line so every word gets an immutable X slot!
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
          drawThreePassText(
            ctx,
            resolvedWords[i].text,
            slotX[i] + dx,
            baseLineY + dy,
            alpha,
            color,
            effectiveGlow,
            scale1080
          );
        }
      } else {
        // word-by-word Fixed-Slot reveal
        for (let i = 0; i < resolvedWords.length; i++) {
          const word = resolvedWords[i];
          if (timeSec < word.startTime) continue;

          const rawProgress = clamp((timeSec - word.startTime) / entryDur, 0, 1);
          const eased = solveCubicBezier(rawProgress, config.render.entryBezier);
          const alpha = eased * exitAlpha * outroFactor;
          const { dx, dy } = computeEntryOffset(line.entryDirection, entryDist, scale1080, eased);

          drawThreePassText(
            ctx,
            word.text,
            slotX[i] + dx,
            baseLineY + dy,
            alpha,
            color,
            effectiveGlow,
            scale1080
          );
        }
      }
    }

    ctx.restore();
  }
}

function drawRaindropsOnGlass(
  ctx: OverlayCanvasContext,
  width: number,
  height: number,
  scale1080: number,
  timeSec: number,
  config: ProjectConfig
): void {
  if (!config.atmosphere.rainEnabled) return;
  const intensity = clamp(config.atmosphere.rainIntensity ?? 0.65, 0, 1);
  if (intensity <= 0.01) return;

  ctx.save();
  for (const p of RAIN_PARTICLE_CACHE) {
    if (p.threshold > intensity) continue;

    const rawY = (p.y0 + timeSec * p.speed) % 1;
    const y = (rawY < 0 ? rawY + 1 : rawY) * height;
    const wobbleX = Math.sin(timeSec * p.wobbleFreq + p.phase) * p.wobbleAmp;
    const x = clamp(p.x + wobbleX, 0.005, 0.995) * width;

    const rx = p.radiusX * scale1080;
    const ry = p.radiusY * scale1080;
    const baseAlpha = p.alpha * (0.55 + 0.45 * intensity);

    if (p.kind === 'streak') {
      const len = p.streakLen * scale1080;
      const grad = ctx.createLinearGradient(x, y - len, x, y);
      grad.addColorStop(0, 'rgba(220, 238, 255, 0)');
      grad.addColorStop(0.65, `rgba(210, 232, 255, ${(baseAlpha * 0.45).toFixed(3)})`);
      grad.addColorStop(1, `rgba(255, 255, 255, ${(baseAlpha * 0.85).toFixed(3)})`);

      ctx.strokeStyle = grad;
      ctx.lineWidth = Math.max(1, rx);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y - len);
      ctx.lineTo(x, y);
      ctx.stroke();

      // Tiny bright bead at tip of streak
      ctx.fillStyle = `rgba(255, 255, 255, ${(baseAlpha * 0.95).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(x, y, rx * 1.15, rx * 1.5, 0, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }

    if (p.kind === 'slider' && p.streakLen > 0) {
      const trailLen = p.streakLen * scale1080;
      const trailGrad = ctx.createLinearGradient(x, y - trailLen, x, y);
      trailGrad.addColorStop(0, 'rgba(220, 235, 255, 0)');
      trailGrad.addColorStop(1, `rgba(225, 240, 255, ${(baseAlpha * 0.32).toFixed(3)})`);
      ctx.strokeStyle = trailGrad;
      ctx.lineWidth = Math.max(1, rx * 0.72);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y - trailLen);
      ctx.lineTo(x, y - ry * 0.4);
      ctx.stroke();
    }

    // Dark lower refraction rim of water droplet on glass
    ctx.fillStyle = `rgba(8, 12, 20, ${(baseAlpha * 0.52).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(x, y + ry * 0.16, rx * 1.04, ry * 1.04, 0, 0, Math.PI * 2);
    ctx.fill();

    // Translucent glass body
    const bodyGrad = ctx.createRadialGradient(
      x - rx * 0.25,
      y - ry * 0.28,
      rx * 0.1,
      x,
      y,
      Math.max(rx, ry)
    );
    bodyGrad.addColorStop(0, `rgba(255, 255, 255, ${(baseAlpha * 0.78).toFixed(3)})`);
    bodyGrad.addColorStop(0.55, `rgba(205, 226, 248, ${(baseAlpha * 0.28).toFixed(3)})`);
    bodyGrad.addColorStop(1, `rgba(160, 195, 235, ${(baseAlpha * 0.1).toFixed(3)})`);

    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    // Specular highlight dot (top-left light reflection)
    ctx.fillStyle = `rgba(255, 255, 255, ${clamp(baseAlpha * 1.35, 0, 0.95).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(
      x - rx * 0.28,
      y - ry * 0.32,
      Math.max(0.6, rx * 0.28),
      Math.max(0.6, ry * 0.24),
      -0.35,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Renders Layers 3, 4, and 5 (Intro Light Slash, Header + Rotating Star,
 * Fixed-Slot 2-Line Kinetic Lyrics with 3-Pass Glow, and Deterministic Raindrops on Glass)
 * onto a transparent RGBA canvas of size `width x height`.
 */
export function renderOverlayFrame(
  ctx: OverlayCanvasContext,
  width: number,
  height: number,
  timeSec: number,
  config: ProjectConfig,
  options?: {
    fontFamily?: string;
    clearCanvas?: boolean;
    applyBlackFadeInCanvas?: boolean;
  }
): TimelineEnvelope {
  const fontFamily = options?.fontFamily ?? '"Montserrat", sans-serif';
  const scale1080 = width / 1080;

  if (options?.clearCanvas !== false) {
    ctx.clearRect(0, 0, width, height);
  }

  const envelope = computeTimelineEnvelope(timeSec, config);

  // Layer 3a: Intro Light Slash (just before blur activates)
  drawLightSlash(ctx, width, height, scale1080, timeSec, config);

  // Layer 3b: Static Header + Artist + Rotating 5-point Star
  drawHeaderAndStar(
    ctx,
    width,
    height,
    scale1080,
    timeSec,
    envelope.activeLayerAlpha,
    config,
    fontFamily
  );

  // Layer 4: Fixed-Slot 2-Line Kinetic Lyrics with 3-Pass Glow
  drawKineticLyrics(
    ctx,
    width,
    height,
    scale1080,
    timeSec,
    envelope.overlayOutroFactor,
    config,
    fontFamily
  );

  // Layer 5: Raindrops on Glass Overlay (sits above BOTH background and lyrics!)
  const rainAlpha =
    config.atmosphere.outroMode === 'unblur-then-fade' ? envelope.overlayOutroFactor : 1;
  if (rainAlpha > 0.01) {
    ctx.save();
    ctx.globalAlpha = rainAlpha;
    drawRaindropsOnGlass(ctx, width, height, scale1080, timeSec, config);
    ctx.restore();
  }

  // Optional black fade overlay (enabled in Browser Canvas Preview; in 4K FFmpeg pipeline,
  // FFmpeg applies fade=t=out at the end of the composite filtergraph)
  if (options?.applyBlackFadeInCanvas && envelope.blackFadeAlpha > 0.001) {
    ctx.save();
    ctx.fillStyle = `rgba(0, 0, 0, ${envelope.blackFadeAlpha.toFixed(4)})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  return envelope;
}
