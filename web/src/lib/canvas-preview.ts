import {
  CropRect,
  ProjectConfig,
  getOutputDimensions,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import {
  OverlayCanvasContext,
  computeActiveBarRect,
  computeTimelineEnvelope,
  renderOverlayFrame,
} from '../../../shared/overlay-engine';

export interface PreviewMediaSources {
  video01El: HTMLVideoElement | null;
  video02El: HTMLVideoElement | null;
  hasVideo01: boolean;
  hasVideo02: boolean;
}

let resolvedMontserrat: string | null = null;
let resolvedInter: string | null = null;

function getCanvasMontserratFamily(): string {
  if (resolvedMontserrat) return resolvedMontserrat;
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const val = getComputedStyle(document.documentElement)
      .getPropertyValue('--font-montserrat')
      .trim();
    if (val) {
      resolvedMontserrat = `${val}, "Montserrat", sans-serif`;
      return resolvedMontserrat;
    }
  }
  return '"Montserrat", sans-serif';
}

function getCanvasInterFamily(): string {
  if (resolvedInter) return resolvedInter;
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const val = getComputedStyle(document.documentElement)
      .getPropertyValue('--font-inter')
      .trim();
    if (val) {
      resolvedInter = `${val}, system-ui, sans-serif`;
      return resolvedInter;
    }
  }
  return 'system-ui, sans-serif';
}

const DEMO_SPOTIFY_TRACKS = [
  { title: 'Cơn Mưa Ngang Qua', artist: 'Sơn Tùng M-TP', dur: '3:52', color: '#3b4252' },
  { title: 'Nơi Này Có Anh', artist: 'Sơn Tùng M-TP', dur: '4:20', color: '#2e3440' },
  { title: 'Chúng Ta Của Hiện Tại', artist: 'Sơn Tùng M-TP', dur: '5:01', color: '#1e3a2f' },
  { title: 'Muộn Rồi Mà Sao Còn', artist: 'Sơn Tùng M-TP', dur: '4:35', color: '#3b2e3a' },
  { title: 'Đừng Làm Trái Tim Anh Đau', artist: 'Sơn Tùng M-TP', dur: '4:39', color: '#2d3748' },
  { title: 'Âm Thầm Bên Em', artist: 'Sơn Tùng M-TP', dur: '4:51', color: '#2b303c' },
  { title: 'Chắc Ai Đó Sẽ Về', artist: 'Sơn Tùng M-TP', dur: '4:22', color: '#323643' },
];

/**
 * Draws a realistic dark-mode Spotify playlist simulation whenever the user hasn't uploaded
 * their own Video 01 / Video 02 yet, so all 4 CapCut steps work visually out-of-the-box.
 */
function drawSyntheticSpotifyFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeSec: number,
  config: ProjectConfig,
  isActiveVariant: boolean,
  offsetXPx = 0,
  offsetYPx = 0
): void {
  ctx.save();
  ctx.fillStyle = '#121212';
  ctx.fillRect(0, 0, width, height);

  const scale = width / 1080;
  const barRect = computeActiveBarRect(width, height, config.activeBar);
  const rowHeight = barRect.height;

  // Before activateAt, scroll smoothly and decelerate to rest right at barRect.y for row #2
  let scrollShift = 0;
  if (!isActiveVariant) {
    const act = Math.max(0.3, config.activeBar.activateAt);
    if (timeSec < act) {
      const p = 1 - clamp(timeSec / act, 0, 1);
      scrollShift = p * p * rowHeight * 1.85;
    }
  }

  const targetRowIndex = 2;
  const row2Top = barRect.y + offsetYPx;
  const listOriginY = row2Top - targetRowIndex * rowHeight + scrollShift;

  for (let i = -1; i < DEMO_SPOTIFY_TRACKS.length; i++) {
    const track = DEMO_SPOTIFY_TRACKS[(i + DEMO_SPOTIFY_TRACKS.length) % DEMO_SPOTIFY_TRACKS.length];
    const ry = listOriginY + i * rowHeight;
    if (ry + rowHeight < -10 || ry > height + 10) continue;

    const isPlayingRow = isActiveVariant && i === targetRowIndex;
    const padX = 44 * scale + offsetXPx;

    if (isPlayingRow) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
      ctx.fillRect(offsetXPx, ry, width, rowHeight);
    }

    // Album cover square
    const thumbSize = rowHeight * 0.68;
    const thumbY = ry + (rowHeight - thumbSize) / 2;
    ctx.fillStyle = track.color;
    ctx.beginPath();
    ctx.roundRect(padX, thumbY, thumbSize, thumbSize, 7 * scale);
    ctx.fill();

    // Subtle inner album highlight
    ctx.fillStyle = isPlayingRow ? 'rgba(29, 185, 84, 0.25)' : 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.arc(padX + thumbSize * 0.5, thumbY + thumbSize * 0.5, thumbSize * 0.24, 0, Math.PI * 2);
    ctx.fill();

    // Song title & artist
    const textX = padX + thumbSize + 24 * scale;
    const titlePx = Math.max(10, Math.round(rowHeight * 0.24));
    const subPx = Math.max(8, Math.round(rowHeight * 0.18));

    const interFamily = getCanvasInterFamily();
    ctx.font = `700 ${titlePx}px ${interFamily}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isPlayingRow ? '#1DB954' : '#F3F4F6';
    const displayTitle =
      i === targetRowIndex && config.header.songTitle
        ? config.header.songTitle
        : track.title;
    ctx.fillText(displayTitle, textX, ry + rowHeight * 0.39);

    ctx.font = `500 ${subPx}px ${interFamily}`;
    ctx.fillStyle = '#9CA3AF';
    const displayArtist =
      i === targetRowIndex && config.header.artistName
        ? config.header.artistName
        : track.artist;
    ctx.fillText(displayArtist, textX, ry + rowHeight * 0.68);

    // Right side: animated 3-bar Spotify Equalizer if active row, otherwise ··· menu
    const rightX = width - 64 * scale + offsetXPx;
    if (isPlayingRow) {
      const barW = Math.max(2, 4.5 * scale);
      const gap = Math.max(2, 3.8 * scale);
      const maxBarH = rowHeight * 0.34;
      const baseBottom = ry + rowHeight * 0.66;
      ctx.fillStyle = '#1DB954';
      for (let b = 0; b < 3; b++) {
        const wave =
          0.32 +
          0.68 *
            Math.abs(
              Math.sin(timeSec * (6.2 + b * 1.85) + b * 1.35)
            );
        const bh = Math.max(3 * scale, maxBarH * wave);
        const bx = rightX - (3 - b) * (barW + gap);
        ctx.fillRect(bx, baseBottom - bh, barW, bh);
      }
    } else {
      ctx.fillStyle = '#6B7280';
      for (let d = 0; d < 3; d++) {
        ctx.beginPath();
        ctx.arc(rightX - d * 9 * scale, ry + rowHeight * 0.5, 2.1 * scale, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  ctx.restore();
}

function resolveBrowserCrop(
  crop: CropRect,
  cfgW: number,
  cfgH: number,
  actualW: number,
  actualH: number
): { sx: number; sy: number; sw: number; sh: number } {
  const refW = cfgW > 0 ? cfgW : actualW;
  const refH = cfgH > 0 ? cfgH : actualH;
  const rx = actualW / refW;
  const ry = actualH / refH;

  const normalized = crop.width > 0 && crop.width <= 1 && crop.height > 0 && crop.height <= 1;
  const sw = clamp(normalized ? crop.width * actualW : crop.width * rx, 4, actualW);
  const sh = clamp(normalized ? crop.height * actualH : crop.height * ry, 4, actualH);
  const sx = clamp(normalized ? crop.x * actualW : crop.x * rx, 0, Math.max(0, actualW - sw));
  const sy = clamp(normalized ? crop.y * actualH : crop.y * ry, 0, Math.max(0, actualH - sh));
  return { sx, sy, sw, sh };
}

export function drawVideo01Cropped(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeSec: number,
  config: ProjectConfig,
  media: PreviewMediaSources
): void {
  if (media.hasVideo01 && media.video01El && media.video01El.readyState >= 2) {
    const v1 = media.video01El;
    const vw = v1.videoWidth || config.video01.sourceWidth || 1080;
    const vh = v1.videoHeight || config.video01.sourceHeight || 1920;
    const { sx, sy, sw, sh } = resolveBrowserCrop(
      config.video01.crop,
      config.video01.sourceWidth,
      config.video01.sourceHeight,
      vw,
      vh
    );
    ctx.drawImage(v1, sx, sy, sw, sh, 0, 0, width, height);
  } else {
    drawSyntheticSpotifyFrame(ctx, width, height, timeSec, config, false);
  }
}

export function drawVideo02Cropped(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeSec: number,
  config: ProjectConfig,
  media: PreviewMediaSources,
  offsetXPx = 0,
  offsetYPx = 0
): void {
  if (media.hasVideo02 && media.video02El && media.video02El.readyState >= 2) {
    const v2 = media.video02El;
    const vw = v2.videoWidth || config.video02.sourceWidth || 1080;
    const vh = v2.videoHeight || config.video02.sourceHeight || 1920;
    const cropSource =
      config.video02.crop && config.video02.crop.width > 0
        ? config.video02.crop
        : config.video01.crop;
    const { sx, sy, sw, sh } = resolveBrowserCrop(
      cropSource,
      config.video02.sourceWidth || config.video01.sourceWidth,
      config.video02.sourceHeight || config.video01.sourceHeight,
      vw,
      vh
    );
    ctx.fillStyle = '#121212';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(v2, sx, sy, sw, sh, offsetXPx, offsetYPx, width, height);
  } else {
    drawSyntheticSpotifyFrame(ctx, width, height, timeSec, config, true, offsetXPx, offsetYPx);
  }
}

// Reusable offscreen buffer for sharp/blurred compositing without per-frame allocation churn
let offscreenBase: HTMLCanvasElement | null = null;
let offscreenBlur: HTMLCanvasElement | null = null;

function getOffscreenPair(width: number, height: number): {
  baseCanvas: HTMLCanvasElement;
  blurCanvas: HTMLCanvasElement;
} {
  if (!offscreenBase) offscreenBase = document.createElement('canvas');
  if (!offscreenBlur) offscreenBlur = document.createElement('canvas');
  if (offscreenBase.width !== width || offscreenBase.height !== height) {
    offscreenBase.width = width;
    offscreenBase.height = height;
  }
  if (offscreenBlur.width !== width || offscreenBlur.height !== height) {
    offscreenBlur.width = width;
    offscreenBlur.height = height;
  }
  return { baseCanvas: offscreenBase, blurCanvas: offscreenBlur };
}

/**
 * Renders the complete 5-Layer live preview frame onto the browser canvas.
 */
export function renderLiveCompositePreview(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeSec: number,
  config: ProjectConfig,
  media: PreviewMediaSources
): void {
  const scale1080 = width / 1080;
  const envelope = computeTimelineEnvelope(timeSec, config);

  // Layer 1: Base Video 01 (cropped to output aspect ratio)
  const { baseCanvas, blurCanvas } = getOffscreenPair(width, height);
  const baseCtx = baseCanvas.getContext('2d');
  const blurCtx = blurCanvas.getContext('2d');
  if (!baseCtx || !blurCtx) return;

  baseCtx.clearRect(0, 0, width, height);
  drawVideo01Cropped(baseCtx, width, height, timeSec, config, media);

  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(baseCanvas, 0, 0);

  // Layer 2: Selective Gaussian Blur + Dimming + Video 02 6.58:1 Active Bar
  if (envelope.activeLayerAlpha > 0.002) {
    const blurPx = Math.max(1, (config.activeBar.blurStrength || 26) * scale1080 * 0.72);
    blurCtx.clearRect(0, 0, width, height);
    blurCtx.save();
    blurCtx.filter = `blur(${blurPx.toFixed(1)}px)`;
    // Slight overscan prevents dark/transparent halo at canvas borders during blur
    const pad = Math.ceil(blurPx * 1.6);
    blurCtx.drawImage(baseCanvas, -pad, -pad, width + pad * 2, height + pad * 2);
    blurCtx.restore();

    const dim = clamp(config.activeBar.dimOpacity ?? 0.28, 0, 0.85);
    if (dim > 0.005) {
      blurCtx.fillStyle = `rgba(0, 0, 0, ${dim.toFixed(3)})`;
      blurCtx.fillRect(0, 0, width, height);
    }

    ctx.save();
    ctx.globalAlpha = envelope.activeLayerAlpha;
    ctx.drawImage(blurCanvas, 0, 0);

    // Cut crisp 6.58:1 active bar window and splice Video 02 inside it
    const barRect = computeActiveBarRect(width, height, config.activeBar);
    const offsetXPx = (config.activeBar.video2OffsetX || 0) * scale1080;
    const offsetYPx = (config.activeBar.video2OffsetY || 0) * scale1080;

    ctx.beginPath();
    ctx.rect(barRect.x, barRect.y, barRect.width, barRect.height);
    ctx.clip();
    drawVideo02Cropped(ctx, width, height, timeSec, config, media, offsetXPx, offsetYPx);
    ctx.restore();
  }

  // Layers 3, 4, 5 + Outro fade-to-black via shared mathematical engine
  renderOverlayFrame(ctx as unknown as OverlayCanvasContext, width, height, timeSec, config, {
    fontFamily: getCanvasMontserratFamily(),
    clearCanvas: false,
    applyBlackFadeInCanvas: true,
  });
}

/**
 * Step 2 Special Mode: Renders sharp Video 01 covered with rgba(0,0,0,0.62) dark mask
 * EXCEPT for the bright 6.58:1 full-width window at activeBar.yNormalized.
 */
export function renderStep2LocatorPreview(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeSec: number,
  config: ProjectConfig,
  media: PreviewMediaSources
): void {
  ctx.clearRect(0, 0, width, height);
  drawVideo01Cropped(ctx, width, height, timeSec, config, media);

  const barRect = computeActiveBarRect(width, height, config.activeBar);

  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.62)';
  if (barRect.y > 0) {
    ctx.fillRect(0, 0, width, barRect.y);
  }
  const bottomY = barRect.y + barRect.height;
  if (bottomY < height) {
    ctx.fillRect(0, bottomY, width, height - bottomY);
  }

  // Crisp cyan alignment border & center horizontal guide
  ctx.strokeStyle = '#00d2d3';
  ctx.lineWidth = Math.max(1.5, (width / 1080) * 2.2);
  ctx.strokeRect(1, barRect.y, width - 2, barRect.height);

  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = 'rgba(0, 210, 211, 0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, barRect.y + barRect.height / 2);
  ctx.lineTo(width, barRect.y + barRect.height / 2);
  ctx.stroke();
  ctx.restore();
}

/**
 * Step 3 Dual Image Verification Renderer:
 * - mode === 'original': Sharp Video 01 at scroll-stop frame.
 * - mode === 'spliced': Identical Video 01 frame with the 6.58:1 window replaced by Video 02 (+ ±X/±Y px).
 */
export function renderStep3ComparisonFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeSec: number,
  config: ProjectConfig,
  media: PreviewMediaSources,
  mode: 'original' | 'spliced',
  showSeamGuide = true
): void {
  const scale1080 = width / 1080;
  const barRect = computeActiveBarRect(width, height, config.activeBar);

  ctx.clearRect(0, 0, width, height);
  drawVideo01Cropped(ctx, width, height, config.activeBar.activateAt, config, media);

  if (mode === 'spliced') {
    const offsetXPx = (config.activeBar.video2OffsetX || 0) * scale1080;
    const offsetYPx = (config.activeBar.video2OffsetY || 0) * scale1080;
    ctx.save();
    ctx.beginPath();
    ctx.rect(barRect.x, barRect.y, barRect.width, barRect.height);
    ctx.clip();
    drawVideo02Cropped(ctx, width, height, timeSec, config, media, offsetXPx, offsetYPx);
    ctx.restore();
  }

  if (showSeamGuide) {
    ctx.save();
    ctx.strokeStyle = mode === 'spliced' ? 'rgba(29, 185, 84, 0.8)' : 'rgba(0, 210, 211, 0.55)';
    ctx.lineWidth = Math.max(1, 1.5 * scale1080);
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(0.5, barRect.y + 0.5, width - 1, barRect.height - 1);
    ctx.restore();
  }
}

export function computePreviewCanvasSize(
  config: ProjectConfig,
  maxEdge = 960
): { width: number; height: number } {
  const full = getOutputDimensions(config.render);
  const ratio = full.width / full.height;
  if (ratio >= 1) {
    const w = maxEdge;
    const h = Math.max(2, Math.round(maxEdge / ratio));
    return { width: w, height: h };
  }
  const h = maxEdge;
  const w = Math.max(2, Math.round(maxEdge * ratio));
  return { width: w, height: h };
}
