import {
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
  createDefaultLyricStyle,
  ensureLineSpans,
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
  strokeText(text: string, x: number, y: number): void;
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
  lineJoin: CanvasLineJoin;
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
  /** Optional map from logical font name (e.g. 'Inter' or custom uploaded family) to CSS/Skia font-family string */
  familyMap?: Record<string, string>;
}

function drawHeaderAndStar(
  ctx: OverlayCanvasContext,
  width: number,
  height: number,
  scale1080: number,
  timeSec: number,
  headerAlpha: number,
  config: ProjectConfig,
  fonts: Required<Omit<OverlayFontFamilies, 'familyMap'>>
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
  const eased = evaluateParameterizedEasing(p, anim.easing, anim.easingIntensity, defaultBezier);
  const alpha = isExit ? clamp(1 - eased, 0, 1) : clamp(eased, 0, 1);

  const s0 = Number.isFinite(anim.startScale) ? anim.startScale : anim.preset === 'pop' ? 0.72 : 1;
  const s1 = Number.isFinite(anim.endScale) ? anim.endScale : 1;
  const scale = s0 + (s1 - s0) * eased;

  if (anim.preset === 'fade') {
    return { alpha, dx: 0, dy: 0, scale };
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
  if (clean.toLowerCase() === 'montserrat') {
    return bold ? fonts.extraBold : fonts.semiBold;
  }
  return `"${clean}", ${fonts.extraBold}`;
}

function buildGlyphFontCss(
  italic: boolean,
  bold: boolean,
  fontPx: number,
  fontStack: string
): string {
  const stylePart = italic ? 'italic ' : '';
  const weightPart = bold ? '800' : '500';
  return `${stylePart}${weightPart} ${Math.max(8, Math.round(fontPx))}px ${fontStack}`;
}

/**
 * Character-level 4-Pass Luminous Glow + Optional Stroke + Drop Shadow + Underline renderer.
 */
function drawRichStyledGlyph(
  ctx: OverlayCanvasContext,
  glyph: ResolvedGlyph,
  x: number,
  y: number,
  alpha: number,
  defaultLineColor: RgbColor,
  glowBoost: number,
  segmentAccentHex: string,
  style: LyricStyleConfig,
  trackingPx: number,
  scale1080: number
): void {
  if (alpha <= 0.002 || !glyph.ch || glyph.isSpace) return;

  const clampedAlpha = clamp(alpha, 0, 1);
  const coreColor = glyph.colorHex ? hexToRgb(glyph.colorHex) : defaultLineColor;
  const intensity01 = clamp((glyph.glowIntensity / 100) * glowBoost, 0, 1);
  const spread01 = clamp(glyph.glowSpread / 100, 0, 1);

  const { outerHalo, innerCorona } = deriveAutoGlowPalette(
    coreColor,
    segmentAccentHex,
    glyph.glowAuto ? 'auto' : 'custom',
    glyph.glowAuto ? undefined : glyph.glowColor || style.glowColor || '#FFFFFF'
  );

  ctx.font = glyph.fontCss;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  // Pass 1: Configurable Drop Shadow
  if (style.shadowEnabled && style.shadowOpacity > 0.5) {
    const shAlpha = clamp(style.shadowOpacity / 100, 0, 1);
    ctx.save();
    ctx.globalAlpha = clampedAlpha * shAlpha;
    ctx.fillStyle = `rgba(0, 0, 0, ${shAlpha.toFixed(3)})`;
    ctx.shadowColor = `rgba(0, 0, 0, ${shAlpha.toFixed(3)})`;
    ctx.shadowBlur = Math.max(0.5, style.shadowBlur * scale1080);
    ctx.shadowOffsetX = style.shadowOffsetX * scale1080;
    ctx.shadowOffsetY = style.shadowOffsetY * scale1080;
    ctx.fillText(glyph.ch, x, y);
    ctx.restore();
  }

  // Pass 2 & 3: Per-character Luminous Outer Halo & Inner Corona
  if (intensity01 > 0.005) {
    ctx.save();
    ctx.globalAlpha = clamp(clampedAlpha * (0.2 + 0.78 * intensity01), 0, 1);
    ctx.fillStyle = rgbString(outerHalo, 0.85);
    ctx.shadowColor = rgbString(outerHalo, 0.96);
    ctx.shadowBlur = Math.max(1, (8 + 62 * spread01) * scale1080);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillText(glyph.ch, x, y);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = clamp(clampedAlpha * (0.26 + 0.74 * intensity01), 0, 1);
    ctx.fillStyle = rgbString(innerCorona, 0.95);
    ctx.shadowColor = rgbString(innerCorona, 1);
    ctx.shadowBlur = Math.max(1, (3 + 25 * spread01) * scale1080);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillText(glyph.ch, x, y);
    ctx.restore();
  }

  // Optional Stroke / Outline Pass
  if (style.strokeEnabled && style.strokeWidth > 0.05) {
    ctx.save();
    ctx.globalAlpha = clampedAlpha;
    ctx.strokeStyle = style.strokeColor || '#000000';
    ctx.lineWidth = Math.max(0.5, style.strokeWidth * scale1080 * 2);
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0, 0, 0, 0)';
    ctx.shadowBlur = 0;
    ctx.strokeText(glyph.ch, x, y);
    ctx.restore();
  }

  // Pass 4: Razor-sharp unblurred core glyph fill
  ctx.save();
  ctx.globalAlpha = clampedAlpha;
  ctx.fillStyle = rgbString(coreColor, 1);
  ctx.shadowColor = 'rgba(0, 0, 0, 0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillText(glyph.ch, x, y);

  if (glyph.underline) {
    const underlineY = y + glyph.fontPx * 0.44;
    const underlineH = Math.max(1.2, glyph.fontPx * 0.075);
    ctx.fillRect(x, underlineY, glyph.width + Math.max(0, trackingPx), underlineH);
  }
  ctx.restore();
}

function buildLineGlyphsAndWidth(
  ctx: OverlayCanvasContext,
  line: LyricLine,
  style: LyricStyleConfig,
  fitScale: number,
  scale1080: number,
  fonts: Required<Omit<OverlayFontFamilies, 'familyMap'>>,
  familyMap?: Record<string, string>
): { glyphs: ResolvedGlyph[]; totalWidth: number; trackingPx: number; maxFontPx: number } {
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

  // Smaller laneIndex (0 = L1) renders LAST / ON TOP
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

    const style = createDefaultLyricStyle(segment.style, segment);
    const objectOpacity = clamp(style.opacity / 100, 0, 1);
    if (objectOpacity <= 0.002) continue;

    // Auto-fit check so wide lines stay cleanly inside 90% safe width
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
      builtLines.reduce((m, b) => Math.max(m, b.maxFontPx), Math.round(style.fontSize * scale1080 * fitScale))
    );
    const lineGap = refFontPx * clamp(style.lineHeight || 1.48, 0.8, 3);
    const xNorm = clamp(style.xNormalized ?? 0.5, 0.04, 0.96);
    const yNorm = clamp(style.yNormalized ?? segment.yNormalized ?? 0.78, 0.06, 0.95);
    const anchorX = width * xNorm;
    const blockCenterY = height * yNorm;
    const totalBlockSpan = (lines.length - 1) * lineGap;
    const firstLineY = blockCenterY - totalBlockSpan / 2;

    ctx.save();
    if (Math.abs(style.rotationDeg) > 0.05) {
      ctx.translate(anchorX, blockCenterY);
      ctx.rotate((style.rotationDeg * Math.PI) / 180);
      ctx.translate(-anchorX, -blockCenterY);
    }

    // Exit animation transform for the segment/lines
    const exitDur = Math.max(0.02, style.animOut.duration || 0.3);
    if (timeSec >= segment.endTime) {
      ctx.restore();
      continue;
    }
    const inExitWindow = timeSec > segment.endTime - exitDur;
    const exitProgress = inExitWindow
      ? clamp((timeSec - (segment.endTime - exitDur)) / exitDur, 0, 1)
      : 0;
    const exitTf = inExitWindow
      ? computeAnimTransform(exitProgress, style.animOut, true, scale1080, config.render.entryBezier)
      : { alpha: 1, dx: 0, dy: 0, scale: 1 };

    if (exitTf.alpha <= 0.002) {
      ctx.restore();
      continue;
    }

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const line = lines[lineIdx];
      const built = builtLines[lineIdx];
      if (built.glyphs.length === 0) continue;

      const baseLineY = firstLineY + lineIdx * lineGap;
      const { color: defaultLineColor, glowBoost } = computeSegmentLineColor(
        segment,
        lineIdx,
        timeSec
      );

      // Compute aligned horizontal start position (Center default!)
      let lineStartX: number;
      if (style.align === 'left') {
        lineStartX = width * 0.08 + (xNorm - 0.5) * width;
      } else if (style.align === 'right') {
        lineStartX = width * 0.92 + (xNorm - 0.5) * width - built.totalWidth;
      } else {
        lineStartX = anchorX - built.totalWidth / 2;
      }

      const wordStamps = resolveLineWordTimestamps(line, style.animIn.wordStaggerMs);

      // Partition line glyphs into fixed-slot words with exact character X coordinates
      const styledWords: ResolvedStyledWord[] = [];
      let cursorX = lineStartX;
      let currentWordGlyphs: Array<{ glyph: ResolvedGlyph; anchorX: number }> = [];

      const flushWord = () => {
        if (currentWordGlyphs.length === 0) return;
        const wIdx = styledWords.length;
        const wStartX = currentWordGlyphs[0].anchorX;
        const lastG = currentWordGlyphs[currentWordGlyphs.length - 1];
        const wWidth = Math.max(1, lastG.anchorX + lastG.glyph.width - wStartX);
        const startTime =
          wordStamps[wIdx]?.startTime ??
          (wordStamps.length > 0
            ? wordStamps[wordStamps.length - 1].startTime
            : resolveLineStartTime(line));

        styledWords.push({
          wordIndex: wIdx,
          startTime,
          startX: wStartX,
          width: wWidth,
          glyphs: currentWordGlyphs.map((item) => ({
            glyph: item.glyph,
            relX: item.anchorX - wStartX,
          })),
        });
        currentWordGlyphs = [];
      };

      for (let gIdx = 0; gIdx < built.glyphs.length; gIdx++) {
        const g = built.glyphs[gIdx];
        if (g.isSpace) {
          flushWord();
        } else {
          currentWordGlyphs.push({ glyph: g, anchorX: cursorX });
        }
        cursorX += g.width + (gIdx < built.glyphs.length - 1 ? built.trackingPx : 0);
      }
      flushWord();

      if (styledWords.length === 0) continue;

      const entryDur = Math.max(0.02, style.animIn.duration || line.entryDuration || 0.35);
      const useWordByWord =
        style.animIn.preset === 'kinetic-word' && line.revealMode !== 'line-by-line';

      if (!useWordByWord) {
        const lineStart = resolveLineStartTime(line);
        if (timeSec < lineStart && style.animIn.preset !== 'none') continue;

        const inProgress =
          style.animIn.preset === 'none'
            ? 1
            : clamp((timeSec - lineStart) / entryDur, 0, 1);
        const inTf = computeAnimTransform(
          inProgress,
          style.animIn,
          false,
          scale1080,
          config.render.entryBezier
        );

        const combinedAlpha = inTf.alpha * exitTf.alpha * outroFactor * objectOpacity;
        if (combinedAlpha <= 0.002) continue;

        const combinedScale = inTf.scale * exitTf.scale;
        const lineCenterX = lineStartX + built.totalWidth / 2;

        ctx.save();
        ctx.translate(lineCenterX + inTf.dx + exitTf.dx, baseLineY + inTf.dy + exitTf.dy);
        if (Math.abs(combinedScale - 1) > 0.002) {
          ctx.scale(combinedScale, combinedScale);
        }
        ctx.translate(-lineCenterX, -baseLineY);

        for (const sw of styledWords) {
          for (const item of sw.glyphs) {
            drawRichStyledGlyph(
              ctx,
              item.glyph,
              sw.startX + item.relX,
              baseLineY,
              combinedAlpha,
              defaultLineColor,
              glowBoost,
              segment.accentColor || '#D93838',
              style,
              built.trackingPx,
              scale1080
            );
          }
        }
        ctx.restore();
      } else {
        for (const sw of styledWords) {
          if (timeSec < sw.startTime) continue;

          const inProgress = clamp((timeSec - sw.startTime) / entryDur, 0, 1);
          const inTf = computeAnimTransform(
            inProgress,
            style.animIn,
            false,
            scale1080,
            config.render.entryBezier
          );

          const combinedAlpha = inTf.alpha * exitTf.alpha * outroFactor * objectOpacity;
          if (combinedAlpha <= 0.002) continue;

          const combinedScale = inTf.scale * exitTf.scale;
          const wordCenterX = sw.startX + sw.width / 2;

          ctx.save();
          ctx.translate(wordCenterX + inTf.dx + exitTf.dx, baseLineY + inTf.dy + exitTf.dy);
          if (Math.abs(combinedScale - 1) > 0.002) {
            ctx.scale(combinedScale, combinedScale);
          }
          ctx.translate(-wordCenterX, -baseLineY);

          for (const item of sw.glyphs) {
            drawRichStyledGlyph(
              ctx,
              item.glyph,
              sw.startX + item.relX,
              baseLineY,
              combinedAlpha,
              defaultLineColor,
              glowBoost,
              segment.accentColor || '#D93838',
              style,
              built.trackingPx,
              scale1080
            );
          }
          ctx.restore();
        }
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
    ctx.fillStyle = `rgba(0, 0, 0, ${envelope.blackFadeAlpha.toFixed(4)})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  return envelope;
}
