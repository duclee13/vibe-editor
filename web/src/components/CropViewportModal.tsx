'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Lock,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Unlock,
  X,
} from 'lucide-react';
import {
  ASPECT_RATIO_OPTIONS,
  AspectRatioPreset,
  CropRect,
  MUSIC_BAR_ROW_TOP_NORM,
  PRIMARY_ASPECT_RATIO,
  ProjectConfig,
  computeCenteredCropForRatio,
  getAspectRatioValue,
  getUsableSourceWidth,
  mirrorCropBetweenSources,
  normalizeCustomAspectDimensions,
  roundEven,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import {
  CropPanZoomViewportRect,
  PreviewMediaSources,
  drawCropPanZoomStage,
} from '@/lib/canvas-preview';
import { formatTimecode } from '@/lib/audio-utils';
import { CropWorkspaceTarget } from '@/lib/studio-types';
import AppleSlider from './ui/AppleSlider';
import SegmentedControl from './ui/SegmentedControl';
import VideoPolishControls from './VideoPolishControls';

const MIN_ZOOM = 1.0;
const MAX_ZOOM = 3.0;
const VIEWPORT_STAGE_FILL = 0.82;

interface CropViewportModalProps {
  isOpen: boolean;
  initialTarget: CropWorkspaceTarget;
  config: ProjectConfig;
  currentTime: number;
  programDuration: number;
  isPlaying: boolean;
  mediaFrameTick?: number;
  mediaSources: PreviewMediaSources;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onClose: () => void;
  onUpdateConfig?: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
  onApply: (patch: {
    aspectRatioPreset: AspectRatioPreset;
    customRatioWidth?: number;
    customRatioHeight?: number;
    video01Crop: CropRect;
    video02Crop: CropRect;
    yNormalized: number;
    video2OffsetX: number;
    video2OffsetY: number;
  }) => void;
}

interface GestureAnchor {
  mode: 'pan' | 'pinch';
  startMidX: number;
  startMidY: number;
  startDist: number;
  origCrop: CropRect;
  origZoom: number;
}

interface PixelCoordInputProps {
  id: string;
  axisLabel: string;
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  lockedAccent?: boolean;
  onChange: (nextVal: number) => void;
}

/**
 * Tactile Apple-style numeric pixel coordinate input supporting:
 * - Direct typing (live-updating when valid, cleanly clamped on Enter / Blur)
 * - ArrowUp / ArrowDown keys for exact ±1px nudges (Shift+Arrow for ±10px)
 * - Micro -/+ (±1px) stepper buttons
 */
function PixelCoordInput({
  id,
  axisLabel,
  value,
  min,
  max,
  disabled = false,
  lockedAccent = false,
  onChange,
}: PixelCoordInputProps) {
  const [draft, setDraft] = useState<string>(String(Math.round(value)));
  const [focused, setFocused] = useState<boolean>(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(Math.round(value)));
    }
  }, [focused, value]);

  const safeMax = Math.max(min, max);

  const commitNumber = (rawNum: number) => {
    const clamped = Math.round(clamp(rawNum, min, safeMax));
    setDraft(String(clamped));
    if (clamped !== Math.round(value)) {
      onChange(clamped);
    }
  };

  const stepBy = (delta: number) => {
    if (disabled) return;
    commitNumber(Math.round(value) + delta);
  };

  return (
    <div
      className={`rounded-lg border px-1.5 py-1 flex flex-col gap-0.5 transition-colors ${
        disabled
          ? lockedAccent
            ? 'bg-[#FF453A]/[0.05] border-[#FF453A]/25 opacity-70'
            : 'bg-white/[0.025] border-white/[0.05] opacity-45'
          : focused
            ? 'bg-[#0B0B0E] border-[#0A84FF] ring-1 ring-[#0A84FF]/30'
            : 'bg-[#0E0E12] border-white/[0.08] hover:border-white/[0.16]'
      }`}
    >
      <div className="flex items-center justify-between px-0.5">
        <label
          htmlFor={id}
          className="text-[10px] font-semibold tracking-wide text-white/45 select-none flex items-center gap-1"
        >
          <span>{axisLabel}</span>
          {disabled && lockedAccent && (
            <Lock className="w-2.5 h-2.5 text-[#FF6961] inline" />
          )}
        </label>
        <span className="text-[9.5px] font-mono text-white/30 select-none">px</span>
      </div>

      <div className="flex items-center gap-0.5">
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled || Math.round(value) <= min}
          onClick={() => stepBy(-1)}
          title={`Giảm ${axisLabel} 1px (↓)`}
          aria-label={`Giảm ${axisLabel} 1px`}
          className="w-5 h-6 rounded hover:bg-white/[0.08] disabled:opacity-25 disabled:pointer-events-none flex items-center justify-center text-white/60 hover:text-white shrink-0 transition-colors"
        >
          <Minus className="w-2.5 h-2.5" />
        </button>

        <input
          id={id}
          type="text"
          inputMode="numeric"
          disabled={disabled}
          value={draft}
          onFocus={(e) => {
            setFocused(true);
            e.currentTarget.select();
          }}
          onBlur={() => {
            setFocused(false);
            const parsed = Number(draft.trim());
            if (draft.trim() !== '' && Number.isFinite(parsed)) {
              commitNumber(parsed);
            } else {
              setDraft(String(Math.round(value)));
            }
          }}
          onChange={(e) => {
            const raw = e.target.value.replace(/[^\d-]/g, '');
            setDraft(raw);
            if (raw !== '' && raw !== '-') {
              const parsed = Number(raw);
              if (Number.isFinite(parsed) && parsed >= min && parsed <= safeMax) {
                const rounded = Math.round(parsed);
                if (rounded !== Math.round(value)) {
                  onChange(rounded);
                }
              }
            }
          }}
          onKeyDown={(e) => {
            if (disabled) return;
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              e.stopPropagation();
              const step = e.shiftKey ? 10 : 1;
              const delta = e.key === 'ArrowUp' ? step : -step;
              const base =
                draft.trim() !== '' && Number.isFinite(Number(draft))
                  ? Number(draft)
                  : value;
              commitNumber(base + delta);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          className="w-full min-w-0 h-6 bg-transparent text-center font-mono tabular-nums text-[12px] font-medium text-white focus:outline-none disabled:cursor-not-allowed"
        />

        <button
          type="button"
          tabIndex={-1}
          disabled={disabled || Math.round(value) >= safeMax}
          onClick={() => stepBy(1)}
          title={`Tăng ${axisLabel} 1px (↑)`}
          aria-label={`Tăng ${axisLabel} 1px`}
          className="w-5 h-6 rounded hover:bg-white/[0.08] disabled:opacity-25 disabled:pointer-events-none flex items-center justify-center text-white/60 hover:text-white shrink-0 transition-colors"
        >
          <Plus className="w-2.5 h-2.5" />
        </button>
      </div>
    </div>
  );
}

/**
 * Computes the 1.0x maximum-cover CropRect dimensions for a given target ratio
 * inside the 1.58% pre-cropped usable source domain [0..usableW] x [0..srcH].
 */
function getBaseCoverDimensions(
  usableW: number,
  srcH: number,
  targetRatio: number
): { baseW: number; baseH: number; safeRatio: number } {
  const safeUsableW = Math.max(16, usableW);
  const safeSrcH = Math.max(16, srcH);
  const safeRatio =
    Number.isFinite(targetRatio) && targetRatio > 0
      ? targetRatio
      : PRIMARY_ASPECT_RATIO;

  if (safeUsableW / safeSrcH > safeRatio) {
    const baseH = safeSrcH;
    const baseW = Math.min(safeUsableW, Math.max(16, Math.round(baseH * safeRatio)));
    return { baseW, baseH, safeRatio };
  }

  const baseW = safeUsableW;
  const baseH = Math.min(safeSrcH, Math.max(16, Math.round(baseW / safeRatio)));
  return { baseW, baseH, safeRatio };
}

/**
 * Infers the zoom factor (1.0x - 3.0x) represented by an existing CropRect.
 */
function inferZoomFromCrop(
  crop: CropRect,
  rawSourceW: number,
  sourceH: number,
  targetRatio: number
): number {
  const usableW = getUsableSourceWidth(rawSourceW || 1080);
  const { baseW, baseH } = getBaseCoverDimensions(
    usableW,
    sourceH || 1920,
    targetRatio
  );
  const rawZ =
    baseW >= baseH
      ? baseW / Math.max(16, crop.width || baseW)
      : baseH / Math.max(16, crop.height || baseH);
  return clamp(Number(rawZ.toFixed(3)), MIN_ZOOM, MAX_ZOOM);
}

/**
 * Zooms smoothly around the current viewport center while strictly clamping
 * the resulting CropRect inside [0..usableW] x [0..srcH] so 100% of the frame is covered.
 */
function applyZoomAroundCenter(
  currentCrop: CropRect,
  nextZoomRaw: number,
  usableW: number,
  srcH: number,
  targetRatio: number
): CropRect {
  const zoom = clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM);
  const { baseW, baseH, safeRatio } = getBaseCoverDimensions(
    usableW,
    srcH,
    targetRatio
  );

  let nextW = Math.max(16, Math.min(usableW, Math.round(baseW / zoom)));
  let nextH = Math.max(16, Math.min(srcH, Math.round(nextW / safeRatio)));
  if (nextH > srcH) {
    nextH = srcH;
    nextW = Math.max(16, Math.min(usableW, Math.round(nextH * safeRatio)));
  }
  if (zoom <= 1.001) {
    nextW = baseW;
    nextH = baseH;
  }

  const centerX = currentCrop.x + currentCrop.width / 2;
  const centerY = currentCrop.y + currentCrop.height / 2;

  const nextX = Math.round(clamp(centerX - nextW / 2, 0, Math.max(0, usableW - nextW)));
  const nextY = Math.round(clamp(centerY - nextH / 2, 0, Math.max(0, srcH - nextH)));

  return {
    x: nextX,
    y: nextY,
    width: nextW,
    height: nextH,
  };
}

function normalizeDisplayPreset(preset: AspectRatioPreset): AspectRatioPreset {
  return preset === '780:576' || preset === '65:48' ? '145:108' : preset;
}

export default function CropViewportModal({
  isOpen,
  initialTarget,
  config,
  currentTime,
  programDuration,
  isPlaying,
  mediaFrameTick = 0,
  mediaSources,
  onTogglePlay,
  onSeek,
  onClose,
  onUpdateConfig,
  onApply,
}: CropViewportModalProps) {
  const [targetTab, setTargetTab] = useState<'video01' | 'video02'>(
    initialTarget === 'video02' ? 'video02' : 'video01'
  );
  const [aspectPreset, setAspectPreset] = useState<AspectRatioPreset>(
    normalizeDisplayPreset(config.render.aspectRatioPreset)
  );
  const [draftCustomW, setDraftCustomW] = useState<number>(
    config.render.customRatioWidth ?? roundEven(config.video01.crop.width || 870)
  );
  const [draftCustomH, setDraftCustomH] = useState<number>(
    config.render.customRatioHeight ?? roundEven(config.video01.crop.height || 648)
  );
  const [draftV1Crop, setDraftV1Crop] = useState<CropRect>(config.video01.crop);
  const [draftV2Crop, setDraftV2Crop] = useState<CropRect>(config.video02.crop);
  const [draftV1Zoom, setDraftV1Zoom] = useState<number>(MIN_ZOOM);
  const [draftV2Zoom, setDraftV2Zoom] = useState<number>(MIN_ZOOM);
  const [draftOffX, setDraftOffX] = useState<number>(config.activeBar.video2OffsetX);
  const [draftOffY, setDraftOffY] = useState<number>(config.activeBar.video2OffsetY);

  // RED SAFETY LOCKS: Both default to LOCKED and automatically reset to LOCKED on every open/close transition!
  const [isV2Unlocked, setIsV2Unlocked] = useState<boolean>(false);
  const [isWHUnlocked, setIsWHUnlocked] = useState<boolean>(false);

  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [arenaSize, setArenaSize] = useState<{ width: number; height: number }>({
    width: 680,
    height: 500,
  });

  const arenaRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevOpenRef = useRef<boolean>(false);

  // Unified pointer map supporting mouse drag, 1-finger touch pan, and 2-finger pinch-to-zoom
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureAnchorRef = useRef<GestureAnchor | null>(null);

  const activeRatio = useMemo(() => {
    if (aspectPreset === 'custom') {
      return Math.max(2, draftCustomW) / Math.max(2, draftCustomH);
    }
    return getAspectRatioValue({
      ...config.render,
      aspectRatioPreset: aspectPreset,
      customRatioWidth: draftCustomW,
      customRatioHeight: draftCustomH,
    });
  }, [aspectPreset, config.render, draftCustomH, draftCustomW]);

  // Hydrate draft & FORCE AUTO RE-LOCK (both W/H lock and Video 02 lock) when transitioning closed -> open
  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = isOpen;

    if (!isOpen) {
      setIsV2Unlocked(false);
      setIsWHUnlocked(false);
      setIsPanning(false);
      pointersRef.current.clear();
      gestureAnchorRef.current = null;
      return;
    }

    if (!wasOpen) {
      const preset = normalizeDisplayPreset(config.render.aspectRatioPreset);
      const customW =
        config.render.customRatioWidth ?? roundEven(config.video01.crop.width || 870);
      const customH =
        config.render.customRatioHeight ?? roundEven(config.video01.crop.height || 648);
      const ratio =
        preset === 'custom'
          ? Math.max(2, customW) / Math.max(2, customH)
          : getAspectRatioValue({
              ...config.render,
              aspectRatioPreset: preset,
            });

      setIsV2Unlocked(false);
      setIsWHUnlocked(false);
      setIsPanning(false);
      pointersRef.current.clear();
      gestureAnchorRef.current = null;

      setTargetTab(initialTarget === 'video02' ? 'video02' : 'video01');
      setAspectPreset(preset);
      setDraftCustomW(customW);
      setDraftCustomH(customH);
      setDraftV1Crop({ ...config.video01.crop });
      setDraftV2Crop({ ...config.video02.crop });
      setDraftV1Zoom(
        inferZoomFromCrop(
          config.video01.crop,
          config.video01.sourceWidth || 1080,
          config.video01.sourceHeight || 1920,
          ratio
        )
      );
      setDraftV2Zoom(
        inferZoomFromCrop(
          config.video02.crop,
          config.video02.sourceWidth || config.video01.sourceWidth || 1080,
          config.video02.sourceHeight || config.video01.sourceHeight || 1920,
          ratio
        )
      );
      setDraftOffX(config.activeBar.video2OffsetX);
      setDraftOffY(config.activeBar.video2OffsetY);
    }
  }, [
    config.activeBar.video2OffsetX,
    config.activeBar.video2OffsetY,
    config.render,
    config.video01.crop,
    config.video01.sourceHeight,
    config.video01.sourceWidth,
    config.video02.crop,
    config.video02.sourceHeight,
    config.video02.sourceWidth,
    initialTarget,
    isOpen,
  ]);

  // Measure the Left Stage arena dynamically so the fixed viewport fills ~82% cleanly
  useEffect(() => {
    if (!isOpen) return;
    const el = arenaRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 20 && rect.height > 20) {
        setArenaSize({ width: rect.width, height: rect.height });
      }
    };

    updateSize();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateSize);
      return () => window.removeEventListener('resize', updateSize);
    }
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isOpen]);

  const rawSourceW =
    targetTab === 'video02'
      ? config.video02.sourceWidth || config.video01.sourceWidth || 1080
      : config.video01.sourceWidth || 1080;
  const usableSourceW = getUsableSourceWidth(rawSourceW);
  const sourceH =
    targetTab === 'video02'
      ? config.video02.sourceHeight || config.video01.sourceHeight || 1920
      : config.video01.sourceHeight || 1920;

  const isEditingLockedV2 = targetTab === 'video02' && !isV2Unlocked;
  const isWHEditable = isWHUnlocked && !isEditingLockedV2;
  const activeCrop = targetTab === 'video02' ? draftV2Crop : draftV1Crop;
  const activeZoom = targetTab === 'video02' ? draftV2Zoom : draftV1Zoom;

  // Fixed large centerpiece viewport (fills ~82% of stage at exact activeRatio)
  const vpRect = useMemo<CropPanZoomViewportRect>(() => {
    const availW = Math.max(120, arenaSize.width * VIEWPORT_STAGE_FILL);
    const availH = Math.max(96, arenaSize.height * VIEWPORT_STAGE_FILL);
    let vpW = availW;
    let vpH = vpW / activeRatio;
    if (vpH > availH) {
      vpH = availH;
      vpW = vpH * activeRatio;
    }
    return {
      x: Math.round((arenaSize.width - vpW) / 2),
      y: Math.round((arenaSize.height - vpH) / 2),
      width: Math.max(60, Math.round(vpW)),
      height: Math.max(60, Math.round(vpH)),
    };
  }, [activeRatio, arenaSize.height, arenaSize.width]);

  const applyCropAndZoom = useCallback(
    (nextCrop: CropRect, nextZoomRaw: number) => {
      const nextZoom = clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM);
      if (targetTab === 'video02') {
        if (!isV2Unlocked) return;
        setDraftV2Crop(nextCrop);
        setDraftV2Zoom(nextZoom);
      } else {
        setDraftV1Crop(nextCrop);
        setDraftV1Zoom(nextZoom);
        if (!isV2Unlocked) {
          setDraftV2Crop(
            mirrorCropBetweenSources(
              nextCrop,
              config.video01.sourceWidth || 1080,
              config.video01.sourceHeight || 1920,
              config.video02.sourceWidth || config.video01.sourceWidth || 1080,
              config.video02.sourceHeight || config.video01.sourceHeight || 1920
            )
          );
          setDraftV2Zoom(nextZoom);
        }
      }
    },
    [
      config.video01.sourceHeight,
      config.video01.sourceWidth,
      config.video02.sourceHeight,
      config.video02.sourceWidth,
      isV2Unlocked,
      targetTab,
    ]
  );

  // Manual W / H edit handler when W·H Red Safety Lock is explicitly unlocked
  const handleManualWHChange = useCallback(
    (nextWRaw: number, nextHRaw: number) => {
      if (!isWHEditable) return;
      const nextW = Math.round(clamp(nextWRaw, 16, usableSourceW));
      const nextH = Math.round(clamp(nextHRaw, 16, sourceH));
      const nextX = Math.round(clamp(activeCrop.x, 0, Math.max(0, usableSourceW - nextW)));
      const nextY = Math.round(clamp(activeCrop.y, 0, Math.max(0, sourceH - nextH)));
      const nextCrop: CropRect = {
        x: nextX,
        y: nextY,
        width: nextW,
        height: nextH,
      };

      if (targetTab === 'video01') {
        // Check if new W:H matches 145:108 or current preset within ±1px integer rounding;
        // if user adjusted W or H independently away from preset ratio, promote to 'custom' W:H so H is preserved 100%!
        const matches145x108 = Math.abs(Math.round(nextW / PRIMARY_ASPECT_RATIO) - nextH) <= 1;
        const matchesActivePreset =
          aspectPreset !== 'custom' &&
          Math.abs(Math.round(nextW / activeRatio) - nextH) <= 1;

        let effectiveRatio = nextW / nextH;
        if (matchesActivePreset) {
          effectiveRatio = activeRatio;
        } else if (matches145x108) {
          setAspectPreset('145:108');
          effectiveRatio = PRIMARY_ASPECT_RATIO;
        } else {
          setAspectPreset('custom');
          setDraftCustomW(nextW);
          setDraftCustomH(nextH);
        }

        const inferredZ = inferZoomFromCrop(nextCrop, rawSourceW, sourceH, effectiveRatio);
        applyCropAndZoom(nextCrop, inferredZ);
      } else {
        const inferredZ = inferZoomFromCrop(nextCrop, rawSourceW, sourceH, activeRatio);
        applyCropAndZoom(nextCrop, inferredZ);
      }
    },
    [
      activeCrop.x,
      activeCrop.y,
      activeRatio,
      applyCropAndZoom,
      aspectPreset,
      isWHEditable,
      rawSourceW,
      sourceH,
      targetTab,
      usableSourceW,
    ]
  );

  // Latest gesture context ref to avoid stale closures in wheel & multi-pointer listeners
  const gestureContextRef = useRef({
    isEditingLockedV2,
    activeCrop,
    activeZoom,
    usableSourceW,
    sourceH,
    activeRatio,
    vpRect,
    applyCropAndZoom,
  });
  gestureContextRef.current = {
    isEditingLockedV2,
    activeCrop,
    activeZoom,
    usableSourceW,
    sourceH,
    activeRatio,
    vpRect,
    applyCropAndZoom,
  };

  const reanchorGesture = useCallback(() => {
    const pts = Array.from(pointersRef.current.values());
    if (pts.length === 0) {
      gestureAnchorRef.current = null;
      setIsPanning(false);
      return;
    }
    const ctx = gestureContextRef.current;
    if (pts.length === 1) {
      gestureAnchorRef.current = {
        mode: 'pan',
        startMidX: pts[0].x,
        startMidY: pts[0].y,
        startDist: 1,
        origCrop: { ...ctx.activeCrop },
        origZoom: ctx.activeZoom,
      };
      setIsPanning(true);
      return;
    }
    const [p1, p2] = pts;
    gestureAnchorRef.current = {
      mode: 'pinch',
      startMidX: (p1.x + p2.x) / 2,
      startMidY: (p1.y + p2.y) / 2,
      startDist: Math.max(12, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
      origCrop: { ...ctx.activeCrop },
      origZoom: ctx.activeZoom,
    };
    setIsPanning(true);
  }, []);

  // Global pointermove / pointerup / pointercancel listeners for seamless pan & pinch-to-zoom
  useEffect(() => {
    if (!isOpen) return;

    const onPointerMove = (e: PointerEvent) => {
      if (!pointersRef.current.has(e.pointerId)) return;
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      const anchor = gestureAnchorRef.current;
      const ctx = gestureContextRef.current;
      if (
        !anchor ||
        ctx.isEditingLockedV2 ||
        ctx.vpRect.width <= 4 ||
        ctx.vpRect.height <= 4
      ) {
        return;
      }

      const pts = Array.from(pointersRef.current.values());
      if (anchor.mode === 'pan' && pts.length === 1) {
        const dxScreen = pts[0].x - anchor.startMidX;
        const dyScreen = pts[0].y - anchor.startMidY;
        const dxSrc = -(dxScreen / ctx.vpRect.width) * anchor.origCrop.width;
        const dySrc = -(dyScreen / ctx.vpRect.height) * anchor.origCrop.height;

        const nextCrop: CropRect = {
          ...anchor.origCrop,
          x: Math.round(
            clamp(
              anchor.origCrop.x + dxSrc,
              0,
              Math.max(0, ctx.usableSourceW - anchor.origCrop.width)
            )
          ),
          y: Math.round(
            clamp(
              anchor.origCrop.y + dySrc,
              0,
              Math.max(0, ctx.sourceH - anchor.origCrop.height)
            )
          ),
        };
        ctx.applyCropAndZoom(nextCrop, anchor.origZoom);
      } else if (pts.length >= 2) {
        const [p1, p2] = pts;
        const midX = (p1.x + p2.x) / 2;
        const midY = (p1.y + p2.y) / 2;
        const dist = Math.max(12, Math.hypot(p2.x - p1.x, p2.y - p1.y));
        const nextZoom = clamp(
          anchor.origZoom * (dist / Math.max(12, anchor.startDist)),
          MIN_ZOOM,
          MAX_ZOOM
        );

        const zoomed = applyZoomAroundCenter(
          anchor.origCrop,
          nextZoom,
          ctx.usableSourceW,
          ctx.sourceH,
          ctx.activeRatio
        );
        const dxScreen = midX - anchor.startMidX;
        const dyScreen = midY - anchor.startMidY;
        const dxSrc = -(dxScreen / ctx.vpRect.width) * zoomed.width;
        const dySrc = -(dyScreen / ctx.vpRect.height) * zoomed.height;

        const nextCrop: CropRect = {
          width: zoomed.width,
          height: zoomed.height,
          x: Math.round(
            clamp(zoomed.x + dxSrc, 0, Math.max(0, ctx.usableSourceW - zoomed.width))
          ),
          y: Math.round(
            clamp(zoomed.y + dySrc, 0, Math.max(0, ctx.sourceH - zoomed.height))
          ),
        };
        ctx.applyCropAndZoom(nextCrop, nextZoom);
      }
    };

    const onPointerEnd = (e: PointerEvent) => {
      if (!pointersRef.current.has(e.pointerId)) return;
      pointersRef.current.delete(e.pointerId);
      reanchorGesture();
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
    };
  }, [isOpen, reanchorGesture]);

  // Smooth mouse-wheel / trackpad-pinch zoom centered on the fixed viewport
  useEffect(() => {
    if (!isOpen) return;
    const el = arenaRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const ctx = gestureContextRef.current;
      if (ctx.isEditingLockedV2) return;

      const sensitivity = e.ctrlKey ? 0.008 : 0.0016;
      const nextZoom = clamp(
        ctx.activeZoom * Math.exp(-e.deltaY * sensitivity),
        MIN_ZOOM,
        MAX_ZOOM
      );
      if (Math.abs(nextZoom - ctx.activeZoom) < 1e-4) return;

      const nextCrop = applyZoomAroundCenter(
        ctx.activeCrop,
        nextZoom,
        ctx.usableSourceW,
        ctx.sourceH,
        ctx.activeRatio
      );
      ctx.applyCropAndZoom(nextCrop, nextZoom);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [isOpen]);

  // Paint the Retina Fixed-Frame Pan & Zoom Stage canvas (live-updating on pan, zoom, scrub & playback)
  useEffect(() => {
    if (!isOpen) return;
    let rafId: number | null = null;

    const paint = () => {
      const canvas = canvasRef.current;
      if (!canvas || arenaSize.width <= 4 || arenaSize.height <= 4) return;

      const dpr =
        typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
      const pixelW = Math.max(2, Math.round(arenaSize.width * dpr));
      const pixelH = Math.max(2, Math.round(arenaSize.height * dpr));
      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const scale1080 = vpRect.width / 1080;
      const offXPx = targetTab === 'video02' ? draftOffX * scale1080 : 0;
      const offYPx = targetTab === 'video02' ? draftOffY * scale1080 : 0;

      drawCropPanZoomStage(
        ctx,
        arenaSize.width,
        arenaSize.height,
        vpRect,
        activeCrop,
        rawSourceW,
        sourceH,
        currentTime,
        config,
        mediaSources,
        targetTab,
        offXPx,
        offYPx
      );

      if (isPlaying) {
        rafId = requestAnimationFrame(paint);
      }
    };

    paint();
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [
    activeCrop,
    arenaSize.height,
    arenaSize.width,
    config,
    currentTime,
    draftOffX,
    draftOffY,
    isOpen,
    isPlaying,
    mediaFrameTick,
    mediaSources,
    rawSourceW,
    sourceH,
    targetTab,
    vpRect,
  ]);

  if (!isOpen) return null;

  const resetToCentered = (ratioOverride?: number) => {
    const ratio = ratioOverride ?? activeRatio;
    if (targetTab === 'video02') {
      if (!isV2Unlocked) return;
      const c2 = computeCenteredCropForRatio(
        config.video02.sourceWidth || config.video01.sourceWidth || 1080,
        config.video02.sourceHeight || config.video01.sourceHeight || 1920,
        ratio
      );
      setDraftV2Crop(c2);
      setDraftV2Zoom(MIN_ZOOM);
      setDraftOffX(0);
      setDraftOffY(0);
      return;
    }

    const c1 = computeCenteredCropForRatio(
      config.video01.sourceWidth || 1080,
      config.video01.sourceHeight || 1920,
      ratio
    );
    setDraftV1Crop(c1);
    setDraftV1Zoom(MIN_ZOOM);
    if (!isV2Unlocked) {
      setDraftV2Crop(
        mirrorCropBetweenSources(
          c1,
          config.video01.sourceWidth || 1080,
          config.video01.sourceHeight || 1920,
          config.video02.sourceWidth || config.video01.sourceWidth || 1080,
          config.video02.sourceHeight || config.video01.sourceHeight || 1920
        )
      );
      setDraftV2Zoom(MIN_ZOOM);
      setDraftOffX(0);
      setDraftOffY(0);
    }
  };

  const handlePresetClick = (preset: AspectRatioPreset) => {
    setAspectPreset(preset);
    if (preset === 'custom') {
      const normalized = normalizeCustomAspectDimensions(
        draftV1Crop.width || draftCustomW,
        draftV1Crop.height || draftCustomH
      );
      setDraftCustomW(normalized.customRatioWidth);
      setDraftCustomH(normalized.customRatioHeight);
      const customRatio = normalized.customRatioWidth / normalized.customRatioHeight;
      const c1 = computeCenteredCropForRatio(
        config.video01.sourceWidth,
        config.video01.sourceHeight,
        customRatio
      );
      setDraftV1Crop(c1);
      setDraftV1Zoom(MIN_ZOOM);
      setDraftV2Crop(
        isV2Unlocked
          ? computeCenteredCropForRatio(
              config.video02.sourceWidth,
              config.video02.sourceHeight,
              customRatio
            )
          : mirrorCropBetweenSources(
              c1,
              config.video01.sourceWidth,
              config.video01.sourceHeight,
              config.video02.sourceWidth,
              config.video02.sourceHeight
            )
      );
      setDraftV2Zoom(MIN_ZOOM);
      return;
    }

    const ratio = getAspectRatioValue({ ...config.render, aspectRatioPreset: preset });
    const c1 = computeCenteredCropForRatio(
      config.video01.sourceWidth,
      config.video01.sourceHeight,
      ratio
    );
    setDraftV1Crop(c1);
    setDraftV1Zoom(MIN_ZOOM);
    if (!isV2Unlocked) {
      setDraftV2Crop(
        mirrorCropBetweenSources(
          c1,
          config.video01.sourceWidth,
          config.video01.sourceHeight,
          config.video02.sourceWidth,
          config.video02.sourceHeight
        )
      );
    } else {
      setDraftV2Crop(
        computeCenteredCropForRatio(
          config.video02.sourceWidth,
          config.video02.sourceHeight,
          ratio
        )
      );
    }
    setDraftV2Zoom(MIN_ZOOM);
  };

  const applyDraftCustomRatio = (nextW: number, nextH: number) => {
    const safeW = Math.max(2, Math.round(Number.isFinite(nextW) ? nextW : 870));
    const safeH = Math.max(2, Math.round(Number.isFinite(nextH) ? nextH : 648));
    setDraftCustomW(safeW);
    setDraftCustomH(safeH);
    const ratio = safeW / safeH;
    const c1 = computeCenteredCropForRatio(
      config.video01.sourceWidth,
      config.video01.sourceHeight,
      ratio
    );
    setDraftV1Crop(c1);
    setDraftV1Zoom(MIN_ZOOM);
    setDraftV2Crop(
      isV2Unlocked
        ? computeCenteredCropForRatio(
            config.video02.sourceWidth,
            config.video02.sourceHeight,
            ratio
          )
        : mirrorCropBetweenSources(
            c1,
            config.video01.sourceWidth,
            config.video01.sourceHeight,
            config.video02.sourceWidth,
            config.video02.sourceHeight
          )
    );
    setDraftV2Zoom(MIN_ZOOM);
  };

  const maxPanX = Math.max(0, usableSourceW - activeCrop.width);
  const maxPanY = Math.max(0, sourceH - activeCrop.height);
  const centeredDefaultX = Math.round(maxPanX / 2);
  const centeredDefaultY = Math.round(maxPanY / 2);

  return (
    <div
      id="crop-viewport-workspace"
      className="fixed inset-0 z-50 bg-[#09090B]/90 backdrop-blur-2xl flex items-center justify-center p-2.5 sm:p-5"
    >
      <div className="w-full max-w-[1160px] h-[92vh] bg-[#111114] border border-white/[0.08] rounded-[22px] shadow-apple-sheet flex flex-col overflow-hidden">
        {/* Top Bar */}
        <div className="h-12 px-4 sm:px-5 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Crop className="w-4 h-4 text-[#0A84FF] shrink-0" />
            <h2 className="text-[14px] font-semibold text-white truncate tracking-[-0.01em]">
              Cài đặt Khung cắt 145:108
            </h2>
            <span className="hidden md:inline-flex px-2 py-[1px] rounded-full bg-[#30D158]/15 text-[10.5px] font-medium text-[#30D158]">
              Tự gọt 1.58% lề phải
            </span>
          </div>

          <SegmentedControl<'video01' | 'video02'>
            ariaLabel="Chọn nguồn video để xem khung cắt"
            size="xs"
            value={targetTab}
            onChange={setTargetTab}
            options={[
              { value: 'video01', label: 'Video 01 (Nền)' },
              {
                value: 'video02',
                label: 'Video 02',
                icon: isV2Unlocked ? (
                  <Unlock className="w-3 h-3 text-[#FF453A]" />
                ) : (
                  <Lock className="w-3 h-3 text-[#FF453A]" />
                ),
              },
            ]}
          />

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-7 h-7 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-white/55 hover:text-white shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Main Split Stage */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Left Stage: Large Fixed-Frame Pan & Zoom Viewport + Round-Knob Scrubber */}
          <div className="flex-1 min-h-0 bg-[#070709] flex flex-col items-center justify-between p-3 sm:p-4 gap-3 overflow-hidden">
            {/* Fixed-Frame Pan & Zoom Arena (Zero Text Overlays Inside Video) */}
            <div
              ref={arenaRef}
              className="flex-1 min-h-[220px] sm:min-h-[300px] lg:min-h-0 w-full relative overflow-hidden rounded-2xl bg-[#060608] border border-white/[0.05] select-none"
            >
              <canvas
                ref={canvasRef}
                className="absolute inset-0 w-full h-full pointer-events-none"
              />

              {/* Large Fixed 145:108 Centerpiece Frame (~82% of stage) */}
              <div
                id="crop-fixed-pan-zoom-viewport"
                ref={viewportRef}
                style={{
                  left: `${vpRect.x}px`,
                  top: `${vpRect.y}px`,
                  width: `${vpRect.width}px`,
                  height: `${vpRect.height}px`,
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0 && e.pointerType === 'mouse') return;
                  if (isEditingLockedV2) return;
                  e.preventDefault();
                  pointersRef.current.set(e.pointerId, {
                    x: e.clientX,
                    y: e.clientY,
                  });
                  reanchorGesture();
                }}
                onDoubleClick={() => {
                  if (!isEditingLockedV2) {
                    resetToCentered();
                  }
                }}
                className={`absolute touch-none select-none border shadow-[0_14px_44px_rgba(0,0,0,0.62)] transition-colors ${
                  isEditingLockedV2
                    ? 'border-[#FF453A]/80 cursor-not-allowed'
                    : isPanning
                      ? 'border-white cursor-grabbing'
                      : 'border-white/80 hover:border-white/95 cursor-grab'
                }`}
              >
                {/* ONLY Ultra-Subtle 5-Row Horizontal Hairlines — Zero Text, Zero Fill */}
                {/* Row 2 Top Border (20%) */}
                <div
                  aria-hidden="true"
                  style={{
                    top: '20%',
                    borderTop: '1px solid rgba(48, 209, 88, 0.65)',
                  }}
                  className="pointer-events-none absolute inset-x-0 h-0"
                />
                {/* Row 2 Bottom Border (40%) */}
                <div
                  aria-hidden="true"
                  style={{
                    top: '40%',
                    borderTop: '1px solid rgba(48, 209, 88, 0.65)',
                  }}
                  className="pointer-events-none absolute inset-x-0 h-0"
                />
                {/* Row 3 / Row 4 Divider (60%) */}
                <div
                  aria-hidden="true"
                  style={{
                    top: '60%',
                    borderTop: '1px dashed rgba(255, 255, 255, 0.18)',
                  }}
                  className="pointer-events-none absolute inset-x-0 h-0"
                />
                {/* Row 4 / Row 5 Divider (80%) */}
                <div
                  aria-hidden="true"
                  style={{
                    top: '80%',
                    borderTop: '1px dashed rgba(255, 255, 255, 0.18)',
                  }}
                  className="pointer-events-none absolute inset-x-0 h-0"
                />
              </div>
            </div>

            {/* Sleek Round-Knob Timeline Scrubber Bar */}
            <div className="w-full max-w-3xl rounded-2xl bg-[#16161A]/95 border border-white/[0.08] px-3.5 py-2.5 flex items-center gap-3 shrink-0 shadow-apple-sm">
              <button
                id="crop-scrubber-play-btn"
                type="button"
                onClick={onTogglePlay}
                title={
                  isPlaying
                    ? 'Tạm dừng (Space)'
                    : 'Phát thử để chọn khung dừng cuộn (Space)'
                }
                className="w-8 h-8 rounded-full bg-[#0A84FF] hover:bg-[#2994FF] text-white flex items-center justify-center shrink-0 transition-colors"
              >
                {isPlaying ? (
                  <Pause className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                )}
              </button>

              <div className="flex-1 flex flex-col gap-1 min-w-0">
                <input
                  id="crop-timeline-scrubber"
                  aria-label="Tua thời gian để kiểm tra khung cắt"
                  type="range"
                  min={0}
                  max={Math.max(0.5, Number(programDuration.toFixed(2)))}
                  step={0.02}
                  value={clamp(currentTime, 0, Math.max(0.5, programDuration))}
                  onChange={(e) => onSeek(Number(e.target.value))}
                  className="w-full studio-round-scrubber"
                />
                <div className="flex items-center justify-between gap-2 text-[11px] text-white/50">
                  <span className="truncate">
                    Kéo trực tiếp trong khung để di chuyển · Lăn chuột hoặc chụm 2 ngón để thu phóng
                  </span>
                  <span className="font-mono tabular-nums text-white/90 shrink-0">
                    {formatTimecode(currentTime)} / {formatTimecode(programDuration)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right Inspector: Pan & Zoom + X/Y/W/H (±1px + W/H Red Safety Lock) + V2 Red Safety Lock + Aspect Ratio */}
          <div className="w-full lg:w-[344px] border-t lg:border-t-0 lg:border-l border-white/[0.08] bg-[#111114] p-4 flex flex-col gap-3.5 overflow-y-auto shrink-0">
            {/* Pan, Zoom & Editable X/Y/W/H Card */}
            <div className="rounded-xl bg-[#16161A] border border-white/[0.07] p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold text-white">
                    Thu phóng & Tọa độ Khung
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-white/50">
                    {activeCrop.width} × {activeCrop.height}px · {aspectPreset}
                  </div>
                </div>

                <button
                  id="crop-reset-btn"
                  type="button"
                  disabled={isEditingLockedV2}
                  onClick={() => resetToCentered()}
                  title="Đặt lại thu phóng 1.00× và căn giữa khung"
                  className="h-7 px-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.11] disabled:opacity-35 disabled:pointer-events-none border border-white/[0.08] text-[11.5px] font-medium text-white/85 hover:text-white flex items-center gap-1 shrink-0 transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Đặt lại</span>
                </button>
              </div>

              <AppleSlider
                label="Thu phóng (Zoom)"
                disabled={isEditingLockedV2}
                min={MIN_ZOOM}
                max={MAX_ZOOM}
                step={0.01}
                defaultValue={MIN_ZOOM}
                value={activeZoom}
                formatValue={(v) => `${v.toFixed(2)}×`}
                onChange={(nextZ) => {
                  const nextCrop = applyZoomAroundCenter(
                    activeCrop,
                    nextZ,
                    usableSourceW,
                    sourceH,
                    activeRatio
                  );
                  applyCropAndZoom(nextCrop, nextZ);
                }}
              />

              {maxPanX > 0 && (
                <AppleSlider
                  label="Vị trí ngang X"
                  disabled={isEditingLockedV2}
                  min={0}
                  max={maxPanX}
                  step={1}
                  defaultValue={centeredDefaultX}
                  value={activeCrop.x}
                  formatValue={(v) => `${Math.round(v)}px`}
                  onChange={(xVal) =>
                    applyCropAndZoom(
                      {
                        ...activeCrop,
                        x: Math.round(clamp(xVal, 0, maxPanX)),
                      },
                      activeZoom
                    )
                  }
                />
              )}

              {maxPanY > 0 && (
                <AppleSlider
                  label="Vị trí dọc Y"
                  disabled={isEditingLockedV2}
                  min={0}
                  max={maxPanY}
                  step={1}
                  defaultValue={centeredDefaultY}
                  value={activeCrop.y}
                  formatValue={(v) => `${Math.round(v)}px`}
                  onChange={(yVal) =>
                    applyCropAndZoom(
                      {
                        ...activeCrop,
                        y: Math.round(clamp(yVal, 0, maxPanY)),
                      },
                      activeZoom
                    )
                  }
                />
              )}

              {/* Editable X, Y Inputs (±1px ArrowUp/ArrowDown) */}
              <div className="pt-1 border-t border-white/[0.06] space-y-2.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-white/60 font-medium">
                    Vị trí X · Y <span className="text-white/35">(↑/↓ ±1px)</span>
                  </span>
                  <span className="font-mono tabular-nums text-[10.5px] text-white/40">
                    Khổ: {usableSourceW}×{sourceH}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <PixelCoordInput
                    id="crop-coord-x-input"
                    axisLabel="X"
                    value={activeCrop.x}
                    min={0}
                    max={maxPanX}
                    disabled={isEditingLockedV2}
                    onChange={(nextX) =>
                      applyCropAndZoom(
                        {
                          ...activeCrop,
                          x: Math.round(clamp(nextX, 0, maxPanX)),
                        },
                        activeZoom
                      )
                    }
                  />
                  <PixelCoordInput
                    id="crop-coord-y-input"
                    axisLabel="Y"
                    value={activeCrop.y}
                    min={0}
                    max={maxPanY}
                    disabled={isEditingLockedV2}
                    onChange={(nextY) =>
                      applyCropAndZoom(
                        {
                          ...activeCrop,
                          y: Math.round(clamp(nextY, 0, maxPanY)),
                        },
                        activeZoom
                      )
                    }
                  />
                </div>

                {/* W, H Inputs Protected by Red Safety Lock (#FF453A, Auto Re-Locks) */}
                <div className="rounded-lg bg-[#FF453A]/[0.06] border border-[#FF453A]/35 p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-semibold text-white">
                      Kích thước W · H{' '}
                      <span className="text-[10.5px] font-normal text-white/45">(↑/↓ ±1px)</span>
                    </span>

                    <button
                      id="crop-wh-red-safety-lock-btn"
                      type="button"
                      disabled={isEditingLockedV2}
                      onClick={() => setIsWHUnlocked((prev) => !prev)}
                      title={
                        isWHUnlocked
                          ? 'Khóa lại W và H để tránh lệch tỉ lệ ngoài ý muốn'
                          : 'Mở khóa an toàn để nhập tay hoặc chỉnh ±1px cho W và H (tự khóa lại khi đóng)'
                      }
                      className={`h-6 px-2.5 rounded-full font-semibold text-[11px] flex items-center gap-1 shrink-0 transition-all disabled:opacity-40 disabled:pointer-events-none ${
                        isWHUnlocked
                          ? 'bg-[#FF453A] hover:bg-[#FF5B52] text-white shadow-apple-sm'
                          : 'bg-[#FF453A]/20 hover:bg-[#FF453A]/30 text-[#FF6961] border border-[#FF453A]/60'
                      }`}
                    >
                      {isWHUnlocked ? (
                        <>
                          <Unlock className="w-3 h-3" />
                          <span>Đang mở khóa</span>
                        </>
                      ) : (
                        <>
                          <Lock className="w-3 h-3" />
                          <span>Đang khóa</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <PixelCoordInput
                      id="crop-coord-w-input"
                      axisLabel="W"
                      value={activeCrop.width}
                      min={16}
                      max={usableSourceW}
                      disabled={!isWHEditable}
                      lockedAccent
                      onChange={(nextW) => handleManualWHChange(nextW, activeCrop.height)}
                    />
                    <PixelCoordInput
                      id="crop-coord-h-input"
                      axisLabel="H"
                      value={activeCrop.height}
                      min={16}
                      max={sourceH}
                      disabled={!isWHEditable}
                      lockedAccent
                      onChange={(nextH) => handleManualWHChange(activeCrop.width, nextH)}
                    />
                  </div>
                </div>
              </div>

              {/* Clean External Legend for Row 2/5 Hairlines (Zero Text Over Video) */}
              <div className="pt-2 border-t border-white/[0.06] flex items-center gap-2 text-[11px] text-white/55">
                <span
                  aria-hidden="true"
                  className="w-4 h-0 border-t border-[#30D158]/80 shrink-0"
                />
                <span>Viền mảnh xanh lá (20%–40%): Hàng 2/5 · Dải nhạc</span>
              </div>
            </div>

            {/* PROMINENT RED SAFETY LOCK FOR VIDEO 02 */}
            <div className="rounded-xl bg-[#FF453A]/[0.08] border border-[#FF453A]/40 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-semibold text-white">
                  Khóa an toàn Video 02
                </span>
                <button
                  id="crop-v2-red-safety-lock-btn"
                  type="button"
                  onClick={() => {
                    setIsV2Unlocked((prev) => {
                      const nextUnlocked = !prev;
                      if (nextUnlocked) {
                        setTargetTab('video02');
                      } else {
                        setDraftV2Crop(
                          mirrorCropBetweenSources(
                            draftV1Crop,
                            config.video01.sourceWidth,
                            config.video01.sourceHeight,
                            config.video02.sourceWidth,
                            config.video02.sourceHeight
                          )
                        );
                        setDraftV2Zoom(draftV1Zoom);
                      }
                      return nextUnlocked;
                    });
                  }}
                  className={`h-7 px-3 rounded-full font-semibold text-[11.5px] flex items-center gap-1.5 transition-all ${
                    isV2Unlocked
                      ? 'bg-[#FF453A] hover:bg-[#FF5B52] text-white shadow-apple-sm'
                      : 'bg-[#FF453A]/20 hover:bg-[#FF453A]/30 text-[#FF6961] border border-[#FF453A]/60'
                  }`}
                >
                  {isV2Unlocked ? (
                    <>
                      <Unlock className="w-3.5 h-3.5" />
                      <span>Đang mở khóa</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      <span>Đang khóa</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-[11px] text-white/65 leading-relaxed">
                {isV2Unlocked
                  ? 'Đang mở khóa để chỉnh riêng Video 02. Sẽ tự động khóa lại khi đóng Cài đặt.'
                  : 'Mặc định Video 02 tự khớp 100% khung 145:108 & mức thu phóng của Video 01. Bấm nút đỏ nếu cần chỉnh riêng.'}
              </p>

              {targetTab === 'video02' && (
                <div
                  className={`grid grid-cols-2 gap-2 pt-2 border-t border-[#FF453A]/20 ${
                    !isV2Unlocked ? 'opacity-40 pointer-events-none' : ''
                  }`}
                >
                  <div>
                    <label className="block text-[11px] text-white/55 mb-1">
                      Bù lệch ΔX (px)
                    </label>
                    <input
                      type="number"
                      disabled={!isV2Unlocked}
                      step={0.5}
                      value={draftOffX}
                      onChange={(e) => setDraftOffX(Number(e.target.value))}
                      className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-white/55 mb-1">
                      Bù lệch ΔY (px)
                    </label>
                    <input
                      type="number"
                      disabled={!isV2Unlocked}
                      step={0.5}
                      value={draftOffY}
                      onChange={(e) => setDraftOffY(Number(e.target.value))}
                      className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Aspect Ratio Card */}
            <div className="rounded-xl bg-[#16161A] border border-white/[0.07] p-3 space-y-2.5">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-semibold text-white">Tỉ lệ khung hình</span>
                <span className="font-mono tabular-nums text-[11px] text-white/45">
                  Nguồn: {usableSourceW}×{sourceH}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {ASPECT_RATIO_OPTIONS.map((opt) => {
                  const active = aspectPreset === opt.preset;
                  return (
                    <button
                      key={opt.preset}
                      type="button"
                      onClick={() => handlePresetClick(opt.preset)}
                      className={`h-8 rounded-lg text-[12px] font-medium transition-all ${
                        active
                          ? 'bg-[#0A84FF] text-white shadow-apple-sm'
                          : 'bg-white/[0.045] hover:bg-white/[0.08] border border-white/[0.06] text-white/75 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {aspectPreset === 'custom' && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="block text-[11px] text-white/50 mb-1">
                      Ngang (W)
                    </label>
                    <input
                      type="number"
                      min={2}
                      value={draftCustomW}
                      onChange={(e) =>
                        applyDraftCustomRatio(Number(e.target.value), draftCustomH)
                      }
                      className="w-full h-8 px-2.5 text-xs font-mono tabular-nums apple-input"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-white/50 mb-1">
                      Dọc (H)
                    </label>
                    <input
                      type="number"
                      min={2}
                      value={draftCustomH}
                      onChange={(e) =>
                        applyDraftCustomRatio(draftCustomW, Number(e.target.value))
                      }
                      className="w-full h-8 px-2.5 text-xs font-mono tabular-nums apple-input"
                    />
                  </div>
                </div>
              )}
            </div>

            {onUpdateConfig && (
              <VideoPolishControls config={config} onUpdateConfig={onUpdateConfig} />
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="h-14 px-5 border-t border-white/[0.08] bg-[#111114] flex items-center justify-between shrink-0">
          <span className="text-[12px] text-white/50 hidden sm:inline">
            Kéo video sao cho 5 bài hát khớp 5 hàng và bài đang phát nằm gọn giữa{' '}
            <strong className="text-[#30D158]/90 font-medium">
              2 đường kẻ xanh lá (Hàng 2/5)
            </strong>
            .
          </span>
          <div className="flex items-center gap-2.5 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-full bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-[12.5px] font-medium text-white/85 hover:text-white transition-colors"
            >
              Đóng
            </button>
            <button
              id="crop-viewport-apply-btn"
              type="button"
              onClick={() => {
                const customDims =
                  aspectPreset === 'custom'
                    ? normalizeCustomAspectDimensions(draftCustomW, draftCustomH)
                    : {};
                onApply({
                  aspectRatioPreset: aspectPreset,
                  ...customDims,
                  video01Crop: draftV1Crop,
                  video02Crop: draftV2Crop,
                  yNormalized: MUSIC_BAR_ROW_TOP_NORM,
                  video2OffsetX: draftOffX,
                  video2OffsetY: draftOffY,
                });
                onClose();
              }}
              className="h-9 px-5 rounded-full bg-[#0A84FF] hover:bg-[#2994FF] active:bg-[#0070E0] text-white font-semibold text-[12.5px] flex items-center gap-1.5 shadow-apple-sm transition-all"
            >
              <Check className="w-4 h-4" />
              <span>Áp dụng & Vào Workspace</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
