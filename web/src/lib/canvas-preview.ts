import {
  CropRect,
  ProjectConfig,
  VideoColorGradeConfig,
  computeClipSourceTime,
  computeVideo02SourceTime,
  findActiveClipAtTime,
  getOutputDimensions,
  getResolvedVideo01Clips,
  getResolvedVideo02Clips,
  getUsableSourceWidth,
  resolveColorGrade,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import {
  OverlayCanvasContext,
  computeActiveBarRect,
  computeTimelineEnvelope,
  drawMusicBarBacklitGlow,
  drawMusicBarOuterShadow,
  renderOverlayFrame,
} from '../../../shared/overlay-engine';

export interface PreviewMediaSources {
  video01El: HTMLVideoElement | null;
  video02El: HTMLVideoElement | null;
  hasVideo01: boolean;
  hasVideo02: boolean;
  /** True ONLY when explicitly previewing the synthetic demo (zero real videos uploaded) */
  isSyntheticDemo?: boolean;
}

let resolvedMontserrat: string | null = null;
let resolvedInter: string | null = null;
let resolvedJetBrains: string | null = null;

export function getCanvasMontserratFamily(): string {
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

export function getCanvasInterFamily(): string {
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

function getCanvasJetBrainsFamily(): string {
  if (resolvedJetBrains) return resolvedJetBrains;
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const val = getComputedStyle(document.documentElement)
      .getPropertyValue('--font-jetbrains')
      .trim();
    if (val) {
      resolvedJetBrains = `${val}, monospace`;
      return resolvedJetBrains;
    }
  }
  return 'monospace';
}

export function buildBrowserCanvasFontMap(config: ProjectConfig): Record<string, string> {
  const mont = getCanvasMontserratFamily();
  const map: Record<string, string> = {
    'UTM Neutra': `"UTM Neutra", ${mont}`,
    'Arno Pro': '"Arno Pro", Georgia, serif',
    Montserrat: mont,
    Inter: getCanvasInterFamily(),
    'JetBrains Mono': getCanvasJetBrainsFamily(),
    Georgia: 'Georgia, serif',
    Arial: 'Arial, sans-serif',
  };
  for (const cf of config.customFonts || []) {
    if (cf && cf.family) {
      map[cf.family] = `"${cf.family}", ${mont}`;
      if (cf.displayName) {
        map[cf.displayName] = `"${cf.family}", ${mont}`;
      }
    }
  }
  return map;
}

/**
 * Preloads bundled CapCut/Studio fonts (`UTM Neutra` & `Arno Pro`) via the CSS Font Loading API
 * so the first Browser Canvas2D paint renders with the exact bundled glyphs instead of falling back.
 */
export async function preloadBundledStudioFonts(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  try {
    await Promise.allSettled([
      document.fonts.load('400 32px "UTM Neutra"', 'THÀNH ĐÔ ƯỚC MƠ ĐÊM'),
      document.fonts.load('400 20px "Arno Pro"', 'duyviet remix ước hẹn'),
    ]);
    if (document.fonts.ready) {
      await document.fonts.ready;
    }
  } catch {
    // non-fatal if browser blocks font readiness promise
  }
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

  let scrollShift = 0;
  if (!isActiveVariant) {
    const act = Math.max(0.3, config.activeBar.activateAt);
    if (timeSec < act) {
      const p = 1 - clamp(timeSec / act, 0, 1);
      scrollShift = p * p * rowHeight * 1.85;
    }
  }

  // Row 2 of 5 (index 1 in 0..4) is the locked active music bar (top: 20%, height: 20%)
  const targetRowIndex = 1;
  const row2Top = barRect.y + offsetYPx;
  const listOriginY = row2Top - targetRowIndex * rowHeight + scrollShift;
  const interFamily = getCanvasInterFamily();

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

    const thumbSize = rowHeight * 0.68;
    const thumbY = ry + (rowHeight - thumbSize) / 2;
    ctx.fillStyle = track.color;
    ctx.beginPath();
    ctx.roundRect(padX, thumbY, thumbSize, thumbSize, 7 * scale);
    ctx.fill();

    ctx.fillStyle = isPlayingRow ? 'rgba(29, 185, 84, 0.25)' : 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.arc(padX + thumbSize * 0.5, thumbY + thumbSize * 0.5, thumbSize * 0.24, 0, Math.PI * 2);
    ctx.fill();

    const textX = padX + thumbSize + 24 * scale;
    const titlePx = Math.max(10, Math.round(rowHeight * 0.24));
    const subPx = Math.max(8, Math.round(rowHeight * 0.18));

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
          0.68 * Math.abs(Math.sin(timeSec * (6.2 + b * 1.85) + b * 1.35));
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

/**
 * Maps crop coordinates strictly inside the usable pre-cropped source width
 * (`usableActualW = floor(actualW * (1 - 0.0158))`), matching 4K FFmpeg 100%.
 */
function resolveBrowserCrop(
  crop: CropRect,
  cfgW: number,
  cfgH: number,
  actualW: number,
  actualH: number
): { sx: number; sy: number; sw: number; sh: number } {
  const usableActualW = getUsableSourceWidth(actualW);
  const usableRefW = getUsableSourceWidth(cfgW > 0 ? cfgW : actualW);
  const refH = cfgH > 0 ? cfgH : actualH;
  const rx = usableActualW / usableRefW;
  const ry = actualH / refH;

  const normalized = crop.width > 0 && crop.width <= 1 && crop.height > 0 && crop.height <= 1;
  const sw = clamp(normalized ? crop.width * usableActualW : crop.width * rx, 4, usableActualW);
  const sh = clamp(normalized ? crop.height * actualH : crop.height * ry, 4, actualH);
  const sx = clamp(normalized ? crop.x * usableActualW : crop.x * rx, 0, Math.max(0, usableActualW - sw));
  const sy = clamp(normalized ? crop.y * actualH : crop.y * ry, 0, Math.max(0, actualH - sh));
  return { sx, sy, sw, sh };
}

let cachedSupportsColorFilter: boolean | null = null;

function supportsCanvasColorFilter(): boolean {
  if (cachedSupportsColorFilter !== null) return cachedSupportsColorFilter;
  if (typeof document === 'undefined') {
    cachedSupportsColorFilter = false;
    return false;
  }
  try {
    const probe = document.createElement('canvas');
    probe.width = 2;
    probe.height = 2;
    const pctx = probe.getContext('2d');
    if (!pctx || !('filter' in pctx)) {
      cachedSupportsColorFilter = false;
      return false;
    }
    pctx.fillStyle = 'rgb(128, 128, 128)';
    pctx.filter = 'brightness(0.5)';
    pctx.fillRect(0, 0, 2, 2);
    const px = pctx.getImageData(0, 0, 1, 1).data;
    cachedSupportsColorFilter = px[0] < 96;
  } catch {
    cachedSupportsColorFilter = false;
  }
  return cachedSupportsColorFilter;
}

/**
 * Builds the CSS/Canvas2D filter string matching FFmpeg's
 * `eq=contrast=<c>:brightness=<b>:saturation=<s>` tone curve.
 */
export function buildCanvasColorGradeFilter(config: ProjectConfig): string | null {
  const cg = resolveColorGrade(config.colorGrade);
  if (!cg.enabled) return null;
  if (
    Math.abs(cg.contrast - 1) < 1e-4 &&
    Math.abs(cg.brightness) < 1e-4 &&
    Math.abs(cg.saturation - 1) < 1e-4
  ) {
    return null;
  }
  const c = clamp(cg.contrast, 0.8, 1.8);
  const b = clamp(cg.brightness, -0.3, 0.2);
  const s = clamp(cg.saturation, 0.5, 1.8);
  const bFactor = clamp(1 + b, 0.5, 1.5);
  return b <= 0
    ? `brightness(${bFactor.toFixed(4)}) contrast(${c.toFixed(4)}) saturate(${s.toFixed(4)})`
    : `contrast(${c.toFixed(4)}) brightness(${bFactor.toFixed(4)}) saturate(${s.toFixed(4)})`;
}

/**
 * GPU blend-mode fallback for older Safari/iOS browsers where `CanvasRenderingContext2D.filter`
 * is unsupported: composes `color-burn` + `color-dodge` / `screen` to reproduce FFmpeg's
 * linear `eq` contrast + brightness black-crush curve `clamp(c * (x - 0.5) + 0.5 + b, 0, 1)`.
 */
function applySafariFallbackColorGrade(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  cg: VideoColorGradeConfig
): void {
  const c = clamp(cg.contrast, 0.8, 1.8);
  const b = clamp(cg.brightness, -0.3, 0.2);
  const x0 = 0.5 - (0.5 + b) / c;
  const x1 = 0.5 + (0.5 - b) / c;

  ctx.save();
  if (x0 > 0.002) {
    const cs1 = clamp(1 - x0, 0.25, 0.998);
    const lvl1 = Math.round(cs1 * 255);
    ctx.globalCompositeOperation = 'color-burn';
    ctx.fillStyle = `rgb(${lvl1}, ${lvl1}, ${lvl1})`;
    ctx.fillRect(x, y, width, height);
  } else if (x0 < -0.002) {
    const lift = Math.round(clamp(-x0 * c, 0, 0.45) * 255);
    if (lift > 0) {
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = `rgb(${lift}, ${lift}, ${lift})`;
      ctx.fillRect(x, y, width, height);
    }
  }

  const effX0 = Math.max(0, x0);
  const y1 = effX0 > 0.002 ? (Math.min(1, x1) - effX0) / (1 - effX0) : Math.min(1, x1);
  if (y1 < 0.998) {
    const cs2 = clamp(1 - y1, 0.002, 0.75);
    const lvl2 = Math.round(cs2 * 255);
    ctx.globalCompositeOperation = 'color-dodge';
    ctx.fillStyle = `rgb(${lvl2}, ${lvl2}, ${lvl2})`;
    ctx.fillRect(x, y, width, height);
  }
  ctx.restore();
}

function withCanvasColorGrade(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  config: ProjectConfig,
  drawFn: () => void
): void {
  const filterStr = buildCanvasColorGradeFilter(config);
  if (!filterStr) {
    drawFn();
    return;
  }
  if (supportsCanvasColorFilter()) {
    ctx.save();
    ctx.filter = filterStr;
    drawFn();
    ctx.restore();
    return;
  }
  drawFn();
  applySafariFallbackColorGrade(ctx, x, y, width, height, resolveColorGrade(config.colorGrade));
}

interface VideoFrameCacheSlot {
  canvas: HTMLCanvasElement;
  src: string;
  width: number;
  height: number;
  lastCaptureMs: number;
}

let cachedVideo01Slot: VideoFrameCacheSlot | null = null;
let cachedVideo02Slot: VideoFrameCacheSlot | null = null;

/**
 * Clears cached last-valid-frame canvases when switching projects or explicitly clearing media.
 * NEVER call during scrubbing, seeking, clip moves, or unrelated state edits.
 */
export function clearCachedPreviewVideoFrames(slot?: 'video01' | 'video02'): void {
  if (!slot || slot === 'video01') cachedVideo01Slot = null;
  if (!slot || slot === 'video02') cachedVideo02Slot = null;
}

function getCacheSlot(slot: 'video01' | 'video02'): VideoFrameCacheSlot | null {
  return slot === 'video01' ? cachedVideo01Slot : cachedVideo02Slot;
}

function setCacheSlot(slot: 'video01' | 'video02', value: VideoFrameCacheSlot | null): void {
  if (slot === 'video01') cachedVideo01Slot = value;
  else cachedVideo02Slot = value;
}

interface DrawableVideoFrame {
  source: CanvasImageSource;
  width: number;
  height: number;
}

/**
 * Resolves a live `<video>` element or its offscreen cached last-valid decoded frame.
 * Guarantees that temporary `seeking === true` or `readyState < 2` states hold the last valid
 * real frame seamlessly instead of ever flashing the synthetic green Spotify mock card.
 */
function resolveDrawableVideoFrame(
  slot: 'video01' | 'video02',
  el: HTMLVideoElement | null
): DrawableVideoFrame | null {
  const existing = getCacheSlot(slot);
  if (!el) {
    return existing && existing.width > 0 && existing.height > 0
      ? { source: existing.canvas, width: existing.width, height: existing.height }
      : null;
  }

  const activeSrc = el.currentSrc || el.src || '';
  const hasDimensions = el.videoWidth > 0 && el.videoHeight > 0;
  const isCleanLiveFrame = el.readyState >= 2 && hasDimensions && !el.seeking;

  if (isCleanLiveFrame) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const shouldRefreshCache =
      !existing ||
      existing.src !== activeSrc ||
      now - existing.lastCaptureMs >= 90;

    if (shouldRefreshCache && typeof document !== 'undefined') {
      const maxEdge = 960;
      const scale = Math.min(1, maxEdge / Math.max(el.videoWidth, el.videoHeight));
      const cw = Math.max(2, Math.round(el.videoWidth * scale));
      const ch = Math.max(2, Math.round(el.videoHeight * scale));
      const canvas = existing?.canvas ?? document.createElement('canvas');
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
      const cctx = canvas.getContext('2d');
      if (cctx) {
        try {
          cctx.drawImage(el, 0, 0, cw, ch);
          setCacheSlot(slot, {
            canvas,
            src: activeSrc,
            width: cw,
            height: ch,
            lastCaptureMs: now,
          });
        } catch {
          // ignore transient decode draw exceptions
        }
      }
    }

    return { source: el, width: el.videoWidth, height: el.videoHeight };
  }

  // Video is temporarily seeking or buffering: hold the last valid frame for this source!
  if (
    existing &&
    existing.width > 0 &&
    existing.height > 0 &&
    (!activeSrc || existing.src === activeSrc)
  ) {
    return { source: existing.canvas, width: existing.width, height: existing.height };
  }

  // Fallback while seeking before first cache capture: browser still retains last painted video frame
  if (el.readyState >= 2 && hasDimensions) {
    return { source: el, width: el.videoWidth, height: el.videoHeight };
  }

  return null;
}

export function drawVideo01Cropped(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeSec: number,
  config: ProjectConfig,
  media: PreviewMediaSources
): void {
  const hasExplicitV1Clips = Array.isArray(config.video01.clips);
  const activeV1Clip = hasExplicitV1Clips
    ? findActiveClipAtTime(getResolvedVideo01Clips(config), timeSec)
    : null;
  if (hasExplicitV1Clips && !activeV1Clip) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    return;
  }

  const effectiveV1Time = activeV1Clip
    ? computeClipSourceTime(activeV1Clip, timeSec, config.video01.speed, false)
    : timeSec;

  withCanvasColorGrade(ctx, 0, 0, width, height, config, () => {
    const v1Frame = media.hasVideo01
      ? resolveDrawableVideoFrame('video01', media.video01El)
      : null;

    if (v1Frame) {
      const { sx, sy, sw, sh } = resolveBrowserCrop(
        config.video01.crop,
        config.video01.sourceWidth,
        config.video01.sourceHeight,
        v1Frame.width,
        v1Frame.height
      );
      ctx.drawImage(v1Frame.source, sx, sy, sw, sh, 0, 0, width, height);
    } else if (media.hasVideo01 || media.isSyntheticDemo === false) {
      // Real video exists (still decoding initial keyframe) or non-demo project: NEVER flash mock green card
      ctx.fillStyle = '#0B0B0E';
      ctx.fillRect(0, 0, width, height);
    } else {
      drawSyntheticSpotifyFrame(ctx, width, height, effectiveV1Time, config, false);
    }
  });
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
  withCanvasColorGrade(ctx, 0, 0, width, height, config, () => {
    const v2Frame = media.hasVideo02
      ? resolveDrawableVideoFrame('video02', media.video02El)
      : null;
    // Seamless Video 02 fallback to real Video 01 whenever Video 02 reuses V1 or is temporarily seeking
    const fallbackV1Frame =
      !v2Frame && media.hasVideo01
        ? resolveDrawableVideoFrame('video01', media.video01El)
        : null;
    const activeFrame = v2Frame ?? fallbackV1Frame;

    if (activeFrame) {
      // Silently and permanently lock Video 02 crop & 1.58% right pre-crop identically to Video 01
      const { sx, sy, sw, sh } = resolveBrowserCrop(
        config.video01.crop,
        config.video01.sourceWidth,
        config.video01.sourceHeight,
        activeFrame.width,
        activeFrame.height
      );
      ctx.fillStyle = '#121212';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(activeFrame.source, sx, sy, sw, sh, 0, 0, width, height);
    } else if (media.hasVideo01 || media.hasVideo02 || media.isSyntheticDemo === false) {
      // Real video exists (still decoding initial frame) or non-demo project: NEVER flash fake green Spotify card
      ctx.fillStyle = '#121212';
      ctx.fillRect(0, 0, width, height);
    } else {
      let v2EffectiveTime: number;
      if (Array.isArray(config.video02.clips)) {
        const activeV2 = findActiveClipAtTime(getResolvedVideo02Clips(config), timeSec);
        v2EffectiveTime = activeV2
          ? computeClipSourceTime(activeV2, timeSec, config.video02.speed, true)
          : timeSec;
      } else {
        v2EffectiveTime = computeVideo02SourceTime(timeSec, config.video02, config.activeBar);
      }
      drawSyntheticSpotifyFrame(ctx, width, height, v2EffectiveTime, config, true, offsetXPx, offsetYPx);
    }
  });
}

/**
 * Draws the pre-cropped vertical source video frame (rightmost 1.58% scrollbar already stripped!)
 * for the Dedicated Crop / Viewport Workspace.
 */
export function drawFullVerticalSourceFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeSec: number,
  config: ProjectConfig,
  media: PreviewMediaSources,
  which: 'video01' | 'video02'
): void {
  ctx.clearRect(0, 0, width, height);
  const frame =
    which === 'video01'
      ? media.hasVideo01
        ? resolveDrawableVideoFrame('video01', media.video01El)
        : null
      : (media.hasVideo02 ? resolveDrawableVideoFrame('video02', media.video02El) : null) ??
        (media.hasVideo01 ? resolveDrawableVideoFrame('video01', media.video01El) : null);

  if (frame) {
    const usableW = getUsableSourceWidth(frame.width);
    ctx.drawImage(frame.source, 0, 0, usableW, frame.height, 0, 0, width, height);
    return;
  }

  if (media.hasVideo01 || media.hasVideo02 || media.isSyntheticDemo === false) {
    ctx.fillStyle = '#121212';
    ctx.fillRect(0, 0, width, height);
    return;
  }

  // Draw full vertical Spotify phone-screen simulation (explicit synthetic demo mode only)
  ctx.save();
  ctx.fillStyle = '#121212';
  ctx.fillRect(0, 0, width, height);

  const scale = width / 1080;
  const isV2 = which === 'video02';

  // Top status & playlist header band
  ctx.fillStyle = '#181a20';
  ctx.fillRect(0, 0, width, height * 0.24);
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.roundRect(width * 0.34, height * 0.055, width * 0.32, width * 0.32, 14 * scale);
  ctx.fill();

  // Middle playlist rows centered where default 145:108 crop sits (565..1356 on 1920px height)
  const cropYStart = height * (565 / 1920);
  const cropH = height * (791 / 1920);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, cropYStart, width, cropH);
  ctx.clip();
  ctx.translate(0, cropYStart);
  drawSyntheticSpotifyFrame(ctx, width, cropH, timeSec, config, isV2);
  ctx.restore();

  // Bottom mini-player bar
  ctx.fillStyle = '#1c1f26';
  ctx.beginPath();
  ctx.roundRect(24 * scale, height * 0.84, width - 48 * scale, 110 * scale, 16 * scale);
  ctx.fill();
  ctx.fillStyle = '#1DB954';
  ctx.fillRect(48 * scale, height * 0.84 + 92 * scale, (width - 96 * scale) * 0.45, 5 * scale);
  ctx.restore();
}

export interface CropPanZoomViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

let offscreenCropDemo: HTMLCanvasElement | null = null;

/**
 * Renders the Fixed-Frame Pan & Zoom Crop Stage:
 * - Strips the rightmost 1.58% scrollbar from source media
 * - Draws a subtle dimmed spatial ghost (alpha 0.14) of overflow areas outside the fixed frame
 * - Clips strictly to the large fixed viewport and renders the exact activeCrop at 100% clarity,
 *   using resolveBrowserCrop for 100% mathematical parity with CenterPlayer and 4K FFmpeg.
 */
export function drawCropPanZoomStage(
  ctx: CanvasRenderingContext2D,
  stageWidth: number,
  stageHeight: number,
  viewport: CropPanZoomViewportRect,
  activeCrop: CropRect,
  rawSourceW: number,
  sourceH: number,
  timeSec: number,
  config: ProjectConfig,
  media: PreviewMediaSources,
  which: 'video01' | 'video02',
  offsetXPx = 0,
  offsetYPx = 0
): void {
  ctx.fillStyle = '#060608';
  ctx.fillRect(0, 0, stageWidth, stageHeight);

  if (viewport.width <= 4 || viewport.height <= 4) return;

  const usableSourceW = getUsableSourceWidth(rawSourceW || 1080);
  const safeSourceH = Math.max(16, sourceH || 1920);
  const safeCropW = Math.max(16, activeCrop.width);
  const safeCropH = Math.max(16, activeCrop.height);

  const scaleX = viewport.width / safeCropW;
  const scaleY = viewport.height / safeCropH;
  const imgX = viewport.x - activeCrop.x * scaleX + offsetXPx;
  const imgY = viewport.y - activeCrop.y * scaleY + offsetYPx;
  const imgW = usableSourceW * scaleX;
  const imgH = safeSourceH * scaleY;

  const realFrame =
    which === 'video01'
      ? media.hasVideo01
        ? resolveDrawableVideoFrame('video01', media.video01El)
        : null
      : (media.hasVideo02 ? resolveDrawableVideoFrame('video02', media.video02El) : null) ??
        (media.hasVideo01 ? resolveDrawableVideoFrame('video01', media.video01El) : null);

  if (realFrame) {
    const vw = realFrame.width || rawSourceW || 1080;
    const vh = realFrame.height || safeSourceH;
    const usableActualW = getUsableSourceWidth(vw);

    // 1. Faint dimmed ghost of overflow context outside the fixed viewport frame
    ctx.save();
    ctx.globalAlpha = 0.14;
    ctx.drawImage(realFrame.source, 0, 0, usableActualW, vh, imgX, imgY, imgW, imgH);
    ctx.restore();

    // 2. Unobstructed 100% clarity inside the fixed viewport using exact resolveBrowserCrop
    const { sx, sy, sw, sh } = resolveBrowserCrop(
      activeCrop,
      rawSourceW,
      safeSourceH,
      vw,
      vh
    );
    ctx.save();
    ctx.beginPath();
    ctx.rect(viewport.x, viewport.y, viewport.width, viewport.height);
    ctx.clip();
    ctx.fillStyle = '#09090B';
    ctx.fillRect(viewport.x, viewport.y, viewport.width, viewport.height);
    withCanvasColorGrade(
      ctx,
      viewport.x,
      viewport.y,
      viewport.width,
      viewport.height,
      config,
      () => {
        ctx.drawImage(
          realFrame.source,
          sx,
          sy,
          sw,
          sh,
          viewport.x + offsetXPx,
          viewport.y + offsetYPx,
          viewport.width,
          viewport.height
        );
      }
    );
    ctx.restore();
    return;
  }

  if (media.hasVideo01 || media.hasVideo02 || media.isSyntheticDemo === false) {
    ctx.fillStyle = '#09090B';
    ctx.fillRect(viewport.x, viewport.y, viewport.width, viewport.height);
    return;
  }

  // Synthetic Demo fallback (supports identical Pan & Zoom + subtle overflow ghost)
  if (typeof document === 'undefined') return;
  const demoW = 531;
  const demoH = 960;
  if (!offscreenCropDemo) {
    offscreenCropDemo = document.createElement('canvas');
  }
  if (offscreenCropDemo.width !== demoW || offscreenCropDemo.height !== demoH) {
    offscreenCropDemo.width = demoW;
    offscreenCropDemo.height = demoH;
  }
  const demoCtx = offscreenCropDemo.getContext('2d');
  if (!demoCtx) return;

  const effectiveTime =
    which === 'video02'
      ? computeVideo02SourceTime(timeSec, config.video02, config.activeBar)
      : timeSec;
  drawFullVerticalSourceFrame(
    demoCtx,
    demoW,
    demoH,
    effectiveTime,
    config,
    media,
    which
  );

  ctx.save();
  ctx.globalAlpha = 0.14;
  ctx.drawImage(offscreenCropDemo, 0, 0, demoW, demoH, imgX, imgY, imgW, imgH);
  ctx.restore();

  const rx = demoW / usableSourceW;
  const ry = demoH / safeSourceH;
  const sx = clamp(activeCrop.x * rx, 0, Math.max(0, demoW - 4));
  const sy = clamp(activeCrop.y * ry, 0, Math.max(0, demoH - 4));
  const sw = clamp(activeCrop.width * rx, 4, demoW - sx);
  const sh = clamp(activeCrop.height * ry, 4, demoH - sy);

  ctx.save();
  ctx.beginPath();
  ctx.rect(viewport.x, viewport.y, viewport.width, viewport.height);
  ctx.clip();
  ctx.fillStyle = '#09090B';
  ctx.fillRect(viewport.x, viewport.y, viewport.width, viewport.height);
  withCanvasColorGrade(
    ctx,
    viewport.x,
    viewport.y,
    viewport.width,
    viewport.height,
    config,
    () => {
      ctx.drawImage(
        offscreenCropDemo!,
        sx,
        sy,
        sw,
        sh,
        viewport.x + offsetXPx,
        viewport.y + offsetYPx,
        viewport.width,
        viewport.height
      );
    }
  );
  ctx.restore();
}

let offscreenBase: HTMLCanvasElement | null = null;
let offscreenBlur: HTMLCanvasElement | null = null;
let offscreenBlurPad: HTMLCanvasElement | null = null;
let offscreenBlurOut: HTMLCanvasElement | null = null;
let offscreenV2Bar: HTMLCanvasElement | null = null;
let offscreenDown1: HTMLCanvasElement | null = null;
let offscreenDown2: HTMLCanvasElement | null = null;
let cachedSupportsCanvasFilter: boolean | null = null;

function supportsCanvasBlurFilter(): boolean {
  if (cachedSupportsCanvasFilter !== null) return cachedSupportsCanvasFilter;
  if (typeof document === 'undefined') {
    cachedSupportsCanvasFilter = false;
    return false;
  }
  try {
    const probe = document.createElement('canvas');
    probe.width = 8;
    probe.height = 8;
    const pctx = probe.getContext('2d');
    if (!pctx || !('filter' in pctx)) {
      cachedSupportsCanvasFilter = false;
      return false;
    }
    pctx.fillStyle = '#ffffff';
    pctx.filter = 'blur(2px)';
    pctx.fillRect(3, 3, 2, 2);
    const data = pctx.getImageData(0, 3, 8, 1).data;
    // If blur filter actually works, pixels adjacent to the 2x2 white block (x=1 or x=6) gain alpha > 0
    const spreadAlpha = data[1 * 4 + 3] + data[6 * 4 + 3];
    cachedSupportsCanvasFilter = spreadAlpha > 0;
  } catch {
    cachedSupportsCanvasFilter = false;
  }
  return cachedSupportsCanvasFilter;
}

function getDownscaleBuffer(
  slot: 1 | 2,
  width: number,
  height: number
): HTMLCanvasElement {
  let c = slot === 1 ? offscreenDown1 : offscreenDown2;
  if (!c) {
    c = document.createElement('canvas');
    if (slot === 1) offscreenDown1 = c;
    else offscreenDown2 = c;
  }
  if (c.width !== width || c.height !== height) {
    c.width = width;
    c.height = height;
  }
  return c;
}

function renderDownscaleUpscaleFallbackBlur(
  sourceCanvas: HTMLCanvasElement,
  blurCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  blurPx: number
): void {
  const factor = clamp(Math.round(blurPx * 0.45), 3, 28);
  const dw = Math.max(8, Math.round(width / factor));
  const dh = Math.max(8, Math.round(height / factor));

  const d1 = getDownscaleBuffer(1, dw, dh);
  const d2 = getDownscaleBuffer(2, Math.max(4, Math.round(dw * 0.65)), Math.max(4, Math.round(dh * 0.65)));
  const d1Ctx = d1.getContext('2d');
  const d2Ctx = d2.getContext('2d');
  if (!d1Ctx || !d2Ctx) {
    blurCtx.drawImage(sourceCanvas, 0, 0, width, height);
    return;
  }

  d1Ctx.imageSmoothingEnabled = true;
  d1Ctx.imageSmoothingQuality = 'high';
  d1Ctx.clearRect(0, 0, dw, dh);
  d1Ctx.drawImage(sourceCanvas, 0, 0, dw, dh);

  d2Ctx.imageSmoothingEnabled = true;
  d2Ctx.imageSmoothingQuality = 'high';
  d2Ctx.clearRect(0, 0, d2.width, d2.height);
  d2Ctx.drawImage(d1, 0, 0, d2.width, d2.height);

  // Smooth ping-pong back to d1 and then upscale with subtle 4-tap jitter for large radii
  d1Ctx.clearRect(0, 0, dw, dh);
  d1Ctx.drawImage(d2, 0, 0, dw, dh);

  blurCtx.save();
  blurCtx.imageSmoothingEnabled = true;
  blurCtx.imageSmoothingQuality = 'high';
  blurCtx.clearRect(0, 0, width, height);
  blurCtx.drawImage(d1, 0, 0, width, height);
  if (blurPx >= 6) {
    const jitter = clamp(blurPx * 0.18, 1.5, 10);
    blurCtx.globalAlpha = 0.28;
    blurCtx.drawImage(d1, -jitter, 0, width, height);
    blurCtx.drawImage(d1, jitter, 0, width, height);
    blurCtx.drawImage(d1, 0, -jitter, width, height);
    blurCtx.drawImage(d1, 0, jitter, width, height);
  }
  blurCtx.restore();
}

function drawBlurredDimmedBackground(
  ctx: CanvasRenderingContext2D,
  baseCanvas: HTMLCanvasElement,
  blurCanvas: HTMLCanvasElement,
  blurCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  scale1080: number,
  config: ProjectConfig,
  activeLayerAlpha: number
): void {
  // 1:1 sigma parity with FFmpeg gblur=sigma=(blurStrength * scale1080)
  const blurPx = clamp((config.activeBar.blurStrength || 26) * scale1080, 0.5, 250);
  blurCtx.clearRect(0, 0, width, height);

  if (supportsCanvasBlurFilter()) {
    // Exact 1:1 zero-zoom edge-clamped blur:
    // Pad borders by extending edge pixels (Neumann clamp matching FFmpeg gblur),
    // blur the padded canvas in full, then crop back strictly 1:1 to [pad, pad, width, height].
    const pad = Math.min(Math.max(4, Math.ceil(blurPx * 2)), Math.max(width, height));
    const padW = width + pad * 2;
    const padH = height + pad * 2;

    if (!offscreenBlurPad) offscreenBlurPad = document.createElement('canvas');
    if (!offscreenBlurOut) offscreenBlurOut = document.createElement('canvas');
    if (offscreenBlurPad.width !== padW || offscreenBlurPad.height !== padH) {
      offscreenBlurPad.width = padW;
      offscreenBlurPad.height = padH;
    }
    if (offscreenBlurOut.width !== padW || offscreenBlurOut.height !== padH) {
      offscreenBlurOut.width = padW;
      offscreenBlurOut.height = padH;
    }

    const padCtx = offscreenBlurPad.getContext('2d');
    const outCtx = offscreenBlurOut.getContext('2d');

    if (padCtx && outCtx) {
      padCtx.clearRect(0, 0, padW, padH);
      // 1:1 unscaled center copy
      padCtx.drawImage(baseCanvas, pad, pad);
      // Clamp 1px border strips outward into pad ring (zero zoom, zero dark border bleed)
      padCtx.drawImage(baseCanvas, 0, 0, width, 1, pad, 0, width, pad);
      padCtx.drawImage(baseCanvas, 0, height - 1, width, 1, pad, pad + height, width, pad);
      padCtx.drawImage(baseCanvas, 0, 0, 1, height, 0, pad, pad, height);
      padCtx.drawImage(baseCanvas, width - 1, 0, 1, height, pad + width, pad, pad, height);
      padCtx.drawImage(baseCanvas, 0, 0, 1, 1, 0, 0, pad, pad);
      padCtx.drawImage(baseCanvas, width - 1, 0, 1, 1, pad + width, 0, pad, pad);
      padCtx.drawImage(baseCanvas, 0, height - 1, 1, 1, 0, pad + height, pad, pad);
      padCtx.drawImage(baseCanvas, width - 1, height - 1, 1, 1, pad + width, pad + height, pad, pad);

      outCtx.save();
      outCtx.clearRect(0, 0, padW, padH);
      outCtx.filter = `blur(${blurPx.toFixed(2)}px)`;
      outCtx.drawImage(offscreenBlurPad, 0, 0);
      outCtx.restore();

      blurCtx.drawImage(offscreenBlurOut, pad, pad, width, height, 0, 0, width, height);
    } else {
      blurCtx.save();
      blurCtx.filter = `blur(${blurPx.toFixed(2)}px)`;
      blurCtx.drawImage(baseCanvas, 0, 0);
      blurCtx.restore();
    }
  } else {
    renderDownscaleUpscaleFallbackBlur(baseCanvas, blurCtx, width, height, blurPx);
  }

  const dim = clamp(config.activeBar.dimOpacity ?? 0.28, 0, 0.85);
  if (dim > 0.005) {
    blurCtx.fillStyle = `rgba(0, 0, 0, ${dim.toFixed(3)})`;
    blurCtx.fillRect(0, 0, width, height);
  }

  ctx.save();
  ctx.globalAlpha = clamp(activeLayerAlpha, 0, 1);
  ctx.drawImage(blurCanvas, 0, 0);
  ctx.restore();
}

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

function getOffscreenV2Bar(width: number, height: number): HTMLCanvasElement {
  if (!offscreenV2Bar) offscreenV2Bar = document.createElement('canvas');
  if (offscreenV2Bar.width !== width || offscreenV2Bar.height !== height) {
    offscreenV2Bar.width = width;
    offscreenV2Bar.height = height;
  }
  return offscreenV2Bar;
}

export interface LivePreviewRenderOptions {
  /** When true (LyEd solid-background mode), hides Video 01, Video 02, Row 2 Glow, and Header */
  hideVideoBackground?: boolean;
  /** Solid backdrop color hex used when hideVideoBackground is true (default '#FFFFFF') */
  solidBackgroundColor?: string;
  /** Preview-only contrast safeguard for light text on light solid backgrounds (NEVER baked into 4K export) */
  enableLightBgContrastHelper?: boolean;
}

/**
 * Renders the complete live preview frame (100% mathematically identical to 4K Skia renderer).
 */
export function renderLiveCompositePreview(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeSec: number,
  config: ProjectConfig,
  media: PreviewMediaSources,
  options?: LivePreviewRenderOptions
): void {
  if (options?.hideVideoBackground) {
    const solidBg = options.solidBackgroundColor || '#FFFFFF';
    ctx.save();
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = solidBg;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();

    const mont = getCanvasMontserratFamily();
    renderOverlayFrame(ctx as unknown as OverlayCanvasContext, width, height, timeSec, config, {
      fontFamily: mont,
      fontFamilies: {
        semiBold: mont,
        bold: mont,
        extraBold: mont,
        familyMap: buildBrowserCanvasFontMap(config),
      },
      clearCanvas: false,
      applyBlackFadeInCanvas: false,
      skipMusicBarBackdrop: true,
      lyricsOnly: true,
      previewContrastHelperBgHex:
        options.enableLightBgContrastHelper !== false ? solidBg : undefined,
    });
    return;
  }

  const scale1080 = width / 1080;
  const envelope = computeTimelineEnvelope(timeSec, config);

  const { baseCanvas, blurCanvas } = getOffscreenPair(width, height);
  const baseCtx = baseCanvas.getContext('2d');
  const blurCtx = blurCanvas.getContext('2d');
  if (!baseCtx || !blurCtx) return;

  baseCtx.clearRect(0, 0, width, height);
  drawVideo01Cropped(baseCtx, width, height, timeSec, config, media);
  if (envelope.video01Alpha < 0.999) {
    baseCtx.save();
    baseCtx.fillStyle = `rgba(0, 0, 0, ${clamp(1 - envelope.video01Alpha, 0, 1).toFixed(4)})`;
    baseCtx.fillRect(0, 0, width, height);
    baseCtx.restore();
  }

  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(baseCanvas, 0, 0);

  // 1. Background Blur + Dim ramp (fadeIn default 0.35s; stays cleanly active through end until unified master fade-to-black)
  if (envelope.activeLayerAlpha > 0.002) {
    drawBlurredDimmedBackground(
      ctx,
      baseCanvas,
      blurCanvas,
      blurCtx,
      width,
      height,
      scale1080,
      config,
      envelope.activeLayerAlpha
    );

    // 1b. Row 2 Outer Shadow & Sheer Outward White Backlit Glow sit strictly UNDERNEATH Video 02
    const overlayCtx = ctx as unknown as OverlayCanvasContext;
    drawMusicBarOuterShadow(
      overlayCtx,
      width,
      height,
      scale1080,
      envelope.activeLayerAlpha,
      config
    );
    drawMusicBarBacklitGlow(
      overlayCtx,
      width,
      height,
      scale1080,
      envelope.activeLayerAlpha,
      config
    );
  }

  // 2. Smooth Video 02 Row 2 fadeIn/fadeOut cleanly ON TOP of the backlit glow (zero pixel offset, locked 1:1 to V1 crop)
  if (envelope.video02Alpha > 0.002) {
    const barRect = computeActiveBarRect(width, height, config.activeBar);

    const v2BarCanvas = getOffscreenV2Bar(barRect.width, barRect.height);
    const v2BarCtx = v2BarCanvas.getContext('2d');
    if (v2BarCtx) {
      v2BarCtx.save();
      v2BarCtx.clearRect(0, 0, barRect.width, barRect.height);
      v2BarCtx.translate(-barRect.x, -barRect.y);
      drawVideo02Cropped(v2BarCtx, width, height, timeSec, config, media, 0, 0);
      v2BarCtx.restore();

      ctx.save();
      ctx.globalAlpha = clamp(envelope.video02Alpha, 0, 1);
      ctx.drawImage(v2BarCanvas, barRect.x, barRect.y);
      ctx.restore();
    } else {
      ctx.save();
      ctx.globalAlpha = clamp(envelope.video02Alpha, 0, 1);
      ctx.beginPath();
      ctx.rect(barRect.x, barRect.y, barRect.width, barRect.height);
      ctx.clip();
      drawVideo02Cropped(ctx, width, height, timeSec, config, media, 0, 0);
      ctx.restore();
    }
  }

  const mont = getCanvasMontserratFamily();
  renderOverlayFrame(ctx as unknown as OverlayCanvasContext, width, height, timeSec, config, {
    fontFamily: mont,
    fontFamilies: {
      semiBold: mont,
      bold: mont,
      extraBold: mont,
      familyMap: buildBrowserCanvasFontMap(config),
    },
    clearCanvas: false,
    applyBlackFadeInCanvas: true,
    skipMusicBarBackdrop: true,
  });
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
