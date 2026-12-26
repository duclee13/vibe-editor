'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  Gauge,
  Pause,
  Play,
  RotateCw,
  SkipBack,
  StepBack,
  StepForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  LyricSegment,
  LyricStyleConfig,
  ProjectConfig,
  createDefaultLyricStyle,
  ensureLineSpans,
  syncLineTextAndWordsFromSpans,
  syncSegmentStyleSpans,
} from '../../../../shared/schema';
import {
  OverlayCanvasContext,
  isLightBackgroundColor,
  layoutLyricSegment,
  normalizeOverlayFonts,
} from '../../../../shared/overlay-engine';
import { clamp } from '../../../../shared/easing';
import {
  PreviewMediaSources,
  buildBrowserCanvasFontMap,
  computePreviewCanvasSize,
  getCanvasMontserratFamily,
  renderLiveCompositePreview,
} from '@/lib/canvas-preview';
import { formatTimecode } from '@/lib/audio-utils';
import {
  LYED_PLAYBACK_SPEEDS,
  LyEdPlaybackSpeed,
  SelectedTimelineItem,
} from '@/lib/studio-types';
import { LYED_SOLID_BG_SWATCHES } from './lyed-helpers';

interface LyEdPreviewStageProps {
  config: ProjectConfig;
  initialTime: number;
  subscribeLiveTime: (listener: (timeSec: number) => void) => () => void;
  getCurrentTime: () => number;
  programDuration: number;
  isPlaying: boolean;
  isMuted: boolean;
  playbackSpeed: LyEdPlaybackSpeed;
  hideVideoBackground: boolean;
  solidBgColor: string;
  selectedSegmentId: string | null;
  mediaFrameTick?: number;
  mediaSources: PreviewMediaSources;
  isTapSyncActive: boolean;
  onHideVideoBackgroundChange: (hide: boolean) => void;
  onSolidBgColorChange: (hex: string) => void;
  onPlaybackSpeedChange: (speed: LyEdPlaybackSpeed) => void;
  onSelectSegment: (segmentId: string) => void;
  onSelectItem?: (item: SelectedTimelineItem) => void;
  onTogglePlay: () => void;
  onToggleMute: () => void;
  onSeek: (time: number, opts?: { scrubbing?: boolean }) => void;
  onStepFrame: (deltaFrames: number) => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

type DragManip =
  | {
      mode: 'move';
      segmentId: string;
      startClientX: number;
      startClientY: number;
      origXNorm: number;
      origYNorm: number;
      boxCenterOffsetNormX: number;
    }
  | {
      mode: 'scale';
      segmentId: string;
      centerClientX: number;
      centerClientY: number;
      startDist: number;
      origFontSize: number;
    }
  | {
      mode: 'rotate';
      segmentId: string;
      pivotClientX: number;
      pivotClientY: number;
      startAngleDeg: number;
      origRotationDeg: number;
    };

interface LivePatch {
  segmentId: string;
  xNormalized?: number;
  yNormalized?: number;
  fontSize?: number;
  spanScaleRatio?: number;
  rotationDeg?: number;
}

const CENTER_SNAP_PX = 7;

function applyPatchToSeg(seg: LyricSegment, patch: LivePatch): LyricSegment {
  const base = createDefaultLyricStyle(seg.style, seg);
  const nextStyle: LyricStyleConfig = {
    ...base,
    ...(patch.xNormalized !== undefined ? { xNormalized: patch.xNormalized } : {}),
    ...(patch.yNormalized !== undefined ? { yNormalized: patch.yNormalized } : {}),
    ...(patch.fontSize !== undefined ? { fontSize: patch.fontSize } : {}),
    ...(patch.rotationDeg !== undefined ? { rotationDeg: patch.rotationDeg } : {}),
  };

  const nextLines =
    patch.spanScaleRatio !== undefined && Math.abs(patch.spanScaleRatio - 1) > 1e-3
      ? seg.lines.map((ln) => {
          const spans = ensureLineSpans(ln).map((sp) =>
            sp.fontSize && sp.fontSize > 0
              ? {
                  ...sp,
                  fontSize: Math.round(clamp(sp.fontSize * patch.spanScaleRatio!, 12, 160)),
                }
              : sp
          );
          return syncLineTextAndWordsFromSpans(ln, spans);
        })
      : seg.lines;

  return syncSegmentStyleSpans({
    ...seg,
    yNormalized: nextStyle.yNormalized,
    style: nextStyle,
    lines: nextLines,
  });
}

function LyEdPreviewStage({
  config,
  initialTime,
  subscribeLiveTime,
  getCurrentTime,
  programDuration,
  isPlaying,
  isMuted,
  playbackSpeed,
  hideVideoBackground,
  solidBgColor,
  selectedSegmentId,
  mediaFrameTick = 0,
  mediaSources,
  isTapSyncActive,
  onHideVideoBackgroundChange,
  onSolidBgColorChange,
  onPlaybackSpeedChange,
  onSelectSegment,
  onTogglePlay,
  onToggleMute,
  onSeek,
  onStepFrame,
  onUpdateConfig,
}: LyEdPreviewStageProps) {
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const measureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const timecodeSpanRef = useRef<HTMLSpanElement | null>(null);
  const gizmoBoxRef = useRef<HTMLDivElement | null>(null);

  const [fittedCssSize, setFittedCssSize] = useState({ width: 0, height: 0 });
  const [manip, setManip] = useState<DragManip | null>(null);
  const [livePatch, setLivePatch] = useState<LivePatch | null>(null);
  const [snapGuides, setSnapGuides] = useState({ vertical: false, horizontal: false });

  const livePatchRef = useRef<LivePatch | null>(null);
  livePatchRef.current = livePatch;

  const liveTimeRef = useRef<number>(initialTime);
  const drawRafRef = useRef<number | null>(null);
  const manipRafRef = useRef<number | null>(null);
  const pendingManipEventRef = useRef<{
    clientX: number;
    clientY: number;
    altKey: boolean;
  } | null>(null);

  const effectiveConfig = useMemo<ProjectConfig>(() => {
    if (!livePatch) return config;
    return {
      ...config,
      lyrics: config.lyrics.map((s) =>
        s.id === livePatch.segmentId ? applyPatchToSeg(s, livePatch) : s
      ),
    };
  }, [config, livePatch]);

  const renderSize = useMemo(
    () => computePreviewCanvasSize(effectiveConfig, 920),
    [effectiveConfig]
  );

  const isLightSolidBg = useMemo(
    () => hideVideoBackground && isLightBackgroundColor(solidBgColor),
    [hideVideoBackground, solidBgColor]
  );

  // Measure available stage container box and fit 145:108 canvas strictly inside (ZERO bottom/side clipping!)
  useEffect(() => {
    const stage = stageContainerRef.current;
    if (!stage) return;
    const aspect = renderSize.width / Math.max(1, renderSize.height);

    const recomputeFit = () => {
      const style = window.getComputedStyle(stage);
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
      const availW = Math.max(120, stage.clientWidth - padX);
      const availH = Math.max(100, stage.clientHeight - padY);

      let w = availW;
      let h = w / aspect;
      if (h > availH) {
        h = availH;
        w = h * aspect;
      }
      const nextW = Math.max(1, Math.floor(w));
      const nextH = Math.max(1, Math.floor(h));
      setFittedCssSize((prev) =>
        Math.abs(prev.width - nextW) < 1 && Math.abs(prev.height - nextH) < 1
          ? prev
          : { width: nextW, height: nextH }
      );
    };

    recomputeFit();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', recomputeFit);
      return () => window.removeEventListener('resize', recomputeFit);
    }
    const ro = new ResizeObserver(recomputeFit);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [renderSize.height, renderSize.width]);

  const getMeasureContext = useCallback((): OverlayCanvasContext | null => {
    if (typeof document === 'undefined') return null;
    if (!measureCanvasRef.current) {
      measureCanvasRef.current = document.createElement('canvas');
      measureCanvasRef.current.width = 16;
      measureCanvasRef.current.height = 16;
    }
    return measureCanvasRef.current.getContext('2d') as unknown as OverlayCanvasContext | null;
  }, []);

  // Selection gizmo box (NEVER depends on currentTime — zero layoutLyricSegment cost during playback/scrub!)
  const selectedGizmo = useMemo(() => {
    if (
      !selectedSegmentId ||
      fittedCssSize.width <= 4 ||
      fittedCssSize.height <= 4
    ) {
      return null;
    }
    const seg = effectiveConfig.lyrics.find((s) => s.id === selectedSegmentId);
    if (!seg) return null;
    const mCtx = getMeasureContext();
    if (!mCtx) return null;

    const mont = getCanvasMontserratFamily();
    const fonts = normalizeOverlayFonts(undefined, mont);
    const familyMap = buildBrowserCanvasFontMap(effectiveConfig);
    const layout = layoutLyricSegment(
      mCtx,
      renderSize.width,
      renderSize.height,
      seg,
      fonts,
      familyMap
    );

    const scale1080 = renderSize.width / 1080;
    const padCanvas =
      (layout.style.bgEnabled ? Math.max(8, layout.style.bgPadding + 4) : 10) * scale1080;
    const left = layout.bounds.left - padCanvas;
    const right = layout.bounds.right + padCanvas;
    const top = layout.bounds.top - padCanvas;
    const bottom = layout.bounds.bottom + padCanvas;

    const sx = fittedCssSize.width / Math.max(1, renderSize.width);
    const sy = fittedCssSize.height / Math.max(1, renderSize.height);

    const cssLeft = left * sx;
    const cssTop = top * sy;
    const cssWidth = Math.max(28, (right - left) * sx);
    const cssHeight = Math.max(22, (bottom - top) * sy);
    const pivotCssX = layout.anchorX * sx;
    const pivotCssY = layout.blockCenterY * sy;

    return {
      segmentId: seg.id,
      startTime: seg.startTime,
      endTime: seg.endTime,
      cssLeft,
      cssTop,
      cssWidth,
      cssHeight,
      originX: pivotCssX - cssLeft,
      originY: pivotCssY - cssTop,
      pivotCssX,
      pivotCssY,
      rotationDeg: layout.style.rotationDeg,
      boxCenterOffsetNormX: ((left + right) / 2 - layout.anchorX) / Math.max(1, renderSize.width),
    };
  }, [
    effectiveConfig,
    fittedCssSize.height,
    fittedCssSize.width,
    getMeasureContext,
    renderSize.height,
    renderSize.width,
    selectedSegmentId,
  ]);

  // Keep latest render parameters in a ref for 60fps zero-re-render canvas painting
  const renderParamsRef = useRef({
    effectiveConfig,
    hideVideoBackground,
    solidBgColor,
    mediaSources,
    renderSize,
    selectedGizmo,
  });
  renderParamsRef.current = {
    effectiveConfig,
    hideVideoBackground,
    solidBgColor,
    mediaSources,
    renderSize,
    selectedGizmo,
  };

  const paintAtTime = useCallback((timeSec: number) => {
    const canvas = canvasRef.current;
    const params = renderParamsRef.current;
    if (canvas) {
      if (
        canvas.width !== params.renderSize.width ||
        canvas.height !== params.renderSize.height
      ) {
        canvas.width = params.renderSize.width;
        canvas.height = params.renderSize.height;
      }
      const ctx = canvas.getContext('2d');
      if (ctx) {
        renderLiveCompositePreview(
          ctx,
          params.renderSize.width,
          params.renderSize.height,
          timeSec,
          params.effectiveConfig,
          params.mediaSources,
          {
            hideVideoBackground: params.hideVideoBackground,
            solidBackgroundColor: params.solidBgColor,
            enableLightBgContrastHelper: true,
          }
        );
      }
    }

    if (timecodeSpanRef.current) {
      timecodeSpanRef.current.textContent = formatTimecode(timeSec);
    }

    if (gizmoBoxRef.current && params.selectedGizmo) {
      const visible =
        timeSec >= params.selectedGizmo.startTime - 0.02 &&
        timeSec <= params.selectedGizmo.endTime + 0.02;
      gizmoBoxRef.current.style.display = visible ? 'block' : 'none';
    }
  }, []);

  // Subscribe to 60fps imperative time ticks (coalesced to 1 RAF per frame — ZERO React re-renders!)
  useEffect(() => {
    liveTimeRef.current = getCurrentTime();
    paintAtTime(liveTimeRef.current);

    const unsubscribe = subscribeLiveTime((nextT) => {
      liveTimeRef.current = nextT;
      if (timecodeSpanRef.current) {
        timecodeSpanRef.current.textContent = formatTimecode(nextT);
      }
      if (drawRafRef.current === null) {
        drawRafRef.current = requestAnimationFrame(() => {
          drawRafRef.current = null;
          paintAtTime(liveTimeRef.current);
        });
      }
    });

    return () => {
      unsubscribe();
      if (drawRafRef.current !== null) {
        cancelAnimationFrame(drawRafRef.current);
        drawRafRef.current = null;
      }
    };
  }, [getCurrentTime, paintAtTime, subscribeLiveTime]);

  // Repaint immediately whenever config, background toggle, solid color, media frame, or size changes
  useEffect(() => {
    const t = getCurrentTime();
    liveTimeRef.current = t;
    paintAtTime(t);
  }, [
    effectiveConfig,
    getCurrentTime,
    hideVideoBackground,
    mediaFrameTick,
    mediaSources,
    paintAtTime,
    renderSize.height,
    renderSize.width,
    selectedGizmo,
    solidBgColor,
  ]);

  // Pointer drag lifecycle for direct canvas move / scale / rotate with RAF coalescing & safe bounds [0.06..0.92]
  useEffect(() => {
    if (!manip) return;

    const flushManip = () => {
      manipRafRef.current = null;
      const ev = pendingManipEventRef.current;
      if (!ev) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 4 || rect.height <= 4) return;

      if (manip.mode === 'move') {
        const dxNorm = (ev.clientX - manip.startClientX) / rect.width;
        const dyNorm = (ev.clientY - manip.startClientY) / rect.height;

        let nextX = clamp(manip.origXNorm + dxNorm, 0.04, 0.96);
        let nextY = clamp(manip.origYNorm + dyNorm, 0.06, 0.92);
        let snapV = false;
        let snapH = false;

        if (!ev.altKey) {
          const threshX = CENTER_SNAP_PX / rect.width;
          const threshY = CENTER_SNAP_PX / rect.height;
          const visualCenterX = nextX + manip.boxCenterOffsetNormX;
          if (Math.abs(visualCenterX - 0.5) <= threshX) {
            nextX = clamp(0.5 - manip.boxCenterOffsetNormX, 0.04, 0.96);
            snapV = true;
          }
          if (Math.abs(nextY - 0.5) <= threshY) {
            nextY = 0.5;
            snapH = true;
          }
        }

        setSnapGuides((prev) =>
          prev.vertical === snapV && prev.horizontal === snapH
            ? prev
            : { vertical: snapV, horizontal: snapH }
        );
        setLivePatch({
          segmentId: manip.segmentId,
          xNormalized: Number(nextX.toFixed(4)),
          yNormalized: Number(nextY.toFixed(4)),
        });
        return;
      }

      if (manip.mode === 'scale') {
        const currDist = Math.max(
          8,
          Math.hypot(ev.clientX - manip.centerClientX, ev.clientY - manip.centerClientY)
        );
        const rawScale = clamp(currDist / Math.max(12, manip.startDist), 0.25, 4.5);
        const nextFontSize = Math.round(clamp(manip.origFontSize * rawScale, 12, 160));
        const appliedRatio = nextFontSize / Math.max(12, manip.origFontSize);
        setLivePatch({
          segmentId: manip.segmentId,
          fontSize: nextFontSize,
          spanScaleRatio: appliedRatio,
        });
        return;
      }

      if (manip.mode === 'rotate') {
        const currAngleDeg =
          (Math.atan2(ev.clientY - manip.pivotClientY, ev.clientX - manip.pivotClientX) * 180) /
          Math.PI;
        let delta = currAngleDeg - manip.startAngleDeg;
        while (delta > 180) delta -= 360;
        while (delta < -180) delta += 360;
        let nextRot = manip.origRotationDeg + delta;
        while (nextRot > 180) nextRot -= 360;
        while (nextRot < -180) nextRot += 360;
        if (!ev.altKey && Math.abs(nextRot) <= 4) nextRot = 0;
        else nextRot = Math.round(nextRot * 2) / 2;
        setLivePatch({ segmentId: manip.segmentId, rotationDeg: nextRot });
      }
    };

    const onMove = (e: PointerEvent) => {
      pendingManipEventRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        altKey: e.altKey,
      };
      if (manipRafRef.current === null) {
        manipRafRef.current = requestAnimationFrame(flushManip);
      }
    };

    const onEnd = () => {
      if (manipRafRef.current !== null) {
        cancelAnimationFrame(manipRafRef.current);
        manipRafRef.current = null;
      }
      pendingManipEventRef.current = null;
      const committed = livePatchRef.current;
      setManip(null);
      setSnapGuides({ vertical: false, horizontal: false });
      setLivePatch(null);
      if (committed) {
        onUpdateConfig((prev) => ({
          ...prev,
          lyrics: prev.lyrics.map((seg) =>
            seg.id === committed.segmentId ? applyPatchToSeg(seg, committed) : seg
          ),
        }));
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    return () => {
      if (manipRafRef.current !== null) {
        cancelAnimationFrame(manipRafRef.current);
        manipRafRef.current = null;
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
  }, [manip, onUpdateConfig]);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const canvas = canvasRef.current;
    const mCtx = getMeasureContext();
    if (!canvas || !mCtx) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 4 || rect.height <= 4) return;

    const clickX = ((e.clientX - rect.left) / rect.width) * renderSize.width;
    const clickY = ((e.clientY - rect.top) / rect.height) * renderSize.height;
    const nowT = getCurrentTime();

    const mont = getCanvasMontserratFamily();
    const fonts = normalizeOverlayFonts(undefined, mont);
    const familyMap = buildBrowserCanvasFontMap(config);
    const scale1080 = renderSize.width / 1080;

    const visibleTopFirst = [...config.lyrics]
      .filter((s) => nowT >= s.startTime - 0.02 && nowT <= s.endTime + 0.02)
      .sort((a, b) => (a.laneIndex ?? 0) - (b.laneIndex ?? 0));

    for (const seg of visibleTopFirst) {
      const layout = layoutLyricSegment(
        mCtx,
        renderSize.width,
        renderSize.height,
        seg,
        fonts,
        familyMap
      );
      const dx = clickX - layout.anchorX;
      const dy = clickY - layout.blockCenterY;
      const cos = Math.cos(-layout.rotationRad);
      const sin = Math.sin(-layout.rotationRad);
      const localX = layout.anchorX + dx * cos - dy * sin;
      const localY = layout.blockCenterY + dx * sin + dy * cos;
      const pad =
        (layout.style.bgEnabled ? Math.max(8, layout.style.bgPadding + 4) : 14) * scale1080;

      if (
        localX >= layout.bounds.left - pad &&
        localX <= layout.bounds.right + pad &&
        localY >= layout.bounds.top - pad &&
        localY <= layout.bounds.bottom + pad
      ) {
        e.preventDefault();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore if synthetic
        }
        onSelectSegment(seg.id);
        const boxCenterOffsetNormX =
          ((layout.bounds.left + layout.bounds.right) / 2 - layout.anchorX) /
          Math.max(1, renderSize.width);
        setManip({
          mode: 'move',
          segmentId: seg.id,
          startClientX: e.clientX,
          startClientY: e.clientY,
          origXNorm: layout.style.xNormalized,
          origYNorm: layout.style.yNormalized,
          boxCenterOffsetNormX,
        });
        return;
      }
    }
  };

  const startCornerScale = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    if (!selectedGizmo) return;
    const canvas = canvasRef.current;
    const seg = effectiveConfig.lyrics.find((s) => s.id === selectedGizmo.segmentId);
    if (!canvas || !seg) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const rect = canvas.getBoundingClientRect();
    const style = createDefaultLyricStyle(seg.style, seg);
    const unrotCx = selectedGizmo.cssLeft + selectedGizmo.cssWidth / 2;
    const unrotCy = selectedGizmo.cssTop + selectedGizmo.cssHeight / 2;
    const relX = unrotCx - selectedGizmo.pivotCssX;
    const relY = unrotCy - selectedGizmo.pivotCssY;
    const rad = (selectedGizmo.rotationDeg * Math.PI) / 180;
    const centerClientX =
      rect.left + selectedGizmo.pivotCssX + relX * Math.cos(rad) - relY * Math.sin(rad);
    const centerClientY =
      rect.top + selectedGizmo.pivotCssY + relX * Math.sin(rad) + relY * Math.cos(rad);
    const startDist = Math.max(14, Math.hypot(e.clientX - centerClientX, e.clientY - centerClientY));

    setManip({
      mode: 'scale',
      segmentId: seg.id,
      centerClientX,
      centerClientY,
      startDist,
      origFontSize: style.fontSize,
    });
  };

  const startRotation = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    if (!selectedGizmo) return;
    const canvas = canvasRef.current;
    const seg = effectiveConfig.lyrics.find((s) => s.id === selectedGizmo.segmentId);
    if (!canvas || !seg) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const rect = canvas.getBoundingClientRect();
    const style = createDefaultLyricStyle(seg.style, seg);
    const pivotClientX = rect.left + selectedGizmo.pivotCssX;
    const pivotClientY = rect.top + selectedGizmo.pivotCssY;
    const startAngleDeg =
      (Math.atan2(e.clientY - pivotClientY, e.clientX - pivotClientX) * 180) / Math.PI;
    setManip({
      mode: 'rotate',
      segmentId: seg.id,
      pivotClientX,
      pivotClientY,
      startAngleDeg,
      origRotationDeg: style.rotationDeg,
    });
  };

  const initialGizmoVisible =
    selectedGizmo !== null &&
    liveTimeRef.current >= selectedGizmo.startTime - 0.02 &&
    liveTimeRef.current <= selectedGizmo.endTime + 0.02;

  return (
    <section
      id="lyed-preview-stage"
      className="flex-1 min-w-0 min-h-0 bg-[#070709] flex flex-col overflow-hidden select-none relative"
    >
      {/* Band 1: Compact 36px Single-Row Top Utility Bar (NEVER wraps) */}
      <div className="h-9 w-full px-3 border-b border-white/[0.07] bg-[#111114]/88 backdrop-blur-xl flex items-center justify-between gap-2 whitespace-nowrap overflow-x-auto no-scrollbar shrink-0 z-20">
        <div className="flex items-center gap-2 shrink-0">
          <label
            id="lyed-hide-video-bg-toggle"
            className="flex items-center gap-1.5 cursor-pointer text-[11.5px] font-medium text-white/90 hover:text-white transition-colors shrink-0"
          >
            <input
              type="checkbox"
              checked={hideVideoBackground}
              onChange={(e) => onHideVideoBackgroundChange(e.target.checked)}
              className="w-3.5 h-3.5 rounded accent-[#0A84FF] cursor-pointer"
            />
            <span className="flex items-center gap-1">
              {hideVideoBackground ? (
                <EyeOff className="w-3.5 h-3.5 text-[#0A84FF]" strokeWidth={1.75} />
              ) : (
                <Eye className="w-3.5 h-3.5 text-[#30D158]" strokeWidth={1.75} />
              )}
              <span>Ẩn nền video</span>
            </span>
          </label>

          {hideVideoBackground && (
            <div className="flex items-center gap-1 pl-2 border-l border-white/[0.08] shrink-0">
              {LYED_SOLID_BG_SWATCHES.map((sw) => {
                const active = solidBgColor.toUpperCase() === sw.hex.toUpperCase();
                return (
                  <button
                    key={sw.hex}
                    type="button"
                    onClick={() => onSolidBgColorChange(sw.hex)}
                    title={`Nền màu ${sw.label} (${sw.hex})`}
                    className={`h-6 px-2 rounded-full border text-[10.5px] font-medium flex items-center gap-1.5 active:scale-[0.96] transition-all duration-150 shrink-0 ${
                      active
                        ? 'bg-[#0A84FF]/18 border-[#0A84FF] text-white shadow-apple-sm'
                        : 'bg-[#1F1F24] border-white/[0.10] text-white/70 hover:text-white hover:border-white/[0.22]'
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-white/30 shrink-0"
                      style={{ backgroundColor: sw.hex }}
                    />
                    <span className="hidden sm:inline">{sw.label}</span>
                  </button>
                );
              })}

              <label
                title="Chọn màu nền Hex tùy chỉnh (chỉ Preview LyEd)"
                className="h-6 px-1.5 rounded-full bg-[#1F1F24] hover:bg-[#28282F] border border-white/[0.10] flex items-center gap-1 cursor-pointer transition-colors shrink-0"
              >
                <input
                  type="color"
                  value={solidBgColor}
                  onChange={(e) => onSolidBgColorChange(e.target.value.toUpperCase())}
                  className="w-3 h-3 bg-transparent border-0 p-0 cursor-pointer"
                />
                <span className="text-[10px] font-mono tabular-nums text-white/75 uppercase">
                  {solidBgColor}
                </span>
              </label>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isLightSolidBg && (
            <span
              id="lyed-light-bg-invert-note"
              title="Chữ màu sáng tự hiển thị bằng màu than đậm #111114 khi nền sáng để dễ chỉnh sửa — màu chữ gốc & bản xuất 4K giữ nguyên 100%"
              className="inline-flex items-center gap-1.5 h-6 px-2 rounded-full bg-white/[0.06] border border-white/[0.10] text-[10px] text-[rgba(235,235,245,0.72)] whitespace-nowrap"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[#FFD60A] shrink-0" />
              <span>Tự đảo tối để dễ nhìn trên nền sáng</span>
            </span>
          )}
          {isTapSyncActive && (
            <span className="inline-flex items-center h-6 px-2 rounded-full bg-[#FF453A]/18 border border-[#FF453A]/50 text-[#FF6961] text-[10px] font-semibold animate-pulse whitespace-nowrap">
              TAP-SYNC · SPACE
            </span>
          )}
          <span className="hidden xl:inline-flex items-center h-6 px-2 rounded-full bg-white/[0.05] border border-white/[0.08] text-[10px] font-mono tabular-nums text-white/55 whitespace-nowrap">
            145:108
          </span>
        </div>
      </div>

      {/* Band 2: Flexible Matte 145:108 Preview Stage — ResizeObserver exact aspect fit (12-16px breathing margin, ZERO clipping) */}
      <div
        ref={stageContainerRef}
        className="flex-1 min-h-0 w-full flex items-center justify-center p-3 sm:p-4 overflow-hidden"
      >
        <div
          style={
            fittedCssSize.width > 0
              ? { width: `${fittedCssSize.width}px`, height: `${fittedCssSize.height}px` }
              : undefined
          }
          className="relative flex items-center justify-center shrink-0"
        >
          <canvas
            id="lyed-preview-canvas"
            ref={canvasRef}
            onPointerDown={handleCanvasPointerDown}
            style={
              fittedCssSize.width > 0
                ? {
                    width: `${fittedCssSize.width}px`,
                    height: `${fittedCssSize.height}px`,
                  }
                : {
                    aspectRatio: `${renderSize.width} / ${renderSize.height}`,
                  }
            }
            className="rounded-[10px] border border-white/[0.10] shadow-apple-stage bg-black block cursor-default touch-none"
          />

          {/* Magnetic Center Snap Guides */}
          {snapGuides.vertical && (
            <div className="pointer-events-none absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-[1px] bg-[#0A84FF] shadow-[0_0_8px_#0A84FF] z-20" />
          )}
          {snapGuides.horizontal && (
            <div className="pointer-events-none absolute left-0 right-0 top-1/2 -translate-y-1/2 h-[1px] bg-[#0A84FF] shadow-[0_0_8px_#0A84FF] z-20" />
          )}

          {/* Direct Manipulation Selection Gizmo for Active Text Object */}
          {selectedGizmo && (
            <div
              ref={gizmoBoxRef}
              style={{
                display: initialGizmoVisible ? 'block' : 'none',
                left: `${selectedGizmo.cssLeft}px`,
                top: `${selectedGizmo.cssTop}px`,
                width: `${selectedGizmo.cssWidth}px`,
                height: `${selectedGizmo.cssHeight}px`,
                transformOrigin: `${selectedGizmo.originX}px ${selectedGizmo.originY}px`,
                transform: `rotate(${selectedGizmo.rotationDeg}deg)`,
              }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                e.preventDefault();
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
                const seg = effectiveConfig.lyrics.find(
                  (s) => s.id === selectedGizmo.segmentId
                );
                if (!seg) return;
                const st = createDefaultLyricStyle(seg.style, seg);
                setManip({
                  mode: 'move',
                  segmentId: seg.id,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origXNorm: st.xNormalized,
                  origYNorm: st.yNormalized,
                  boxCenterOffsetNormX: selectedGizmo.boxCenterOffsetNormX,
                });
              }}
              title="Kéo để di chuyển vị trí chữ · Giữ Alt bỏ bắt dính giữa khung"
              className="absolute border border-[#0A84FF]/90 rounded-[6px] cursor-move z-10 shadow-[0_0_0_1px_rgba(0,0,0,0.35)] touch-none"
            >
              {/* 4 Corner Scale Handles */}
              {(
                [
                  '-top-1.5 -left-1.5 cursor-nwse-resize',
                  '-top-1.5 -right-1.5 cursor-nesw-resize',
                  '-bottom-1.5 -left-1.5 cursor-nesw-resize',
                  '-bottom-1.5 -right-1.5 cursor-nwse-resize',
                ] as const
              ).map((pos, idx) => (
                <div
                  key={idx}
                  onPointerDown={startCornerScale}
                  title="Kéo góc để phóng to / thu nhỏ cỡ chữ"
                  className={`absolute ${pos} w-3 h-3 rounded-full bg-white border-[1.5px] border-[#0A84FF] shadow-md hover:scale-110 transition-transform`}
                />
              ))}

              {/* Top Rotate Handle */}
              <div
                onPointerDown={startRotation}
                title="Kéo để xoay góc chữ"
                className="absolute -top-7 left-1/2 -translate-x-1/2 w-5 h-5 rounded-full bg-[#1F1F24] border border-[#0A84FF] text-white flex items-center justify-center shadow-md cursor-grab hover:scale-110 transition-transform"
              >
                <RotateCw className="w-2.5 h-2.5 text-[#0A84FF]" strokeWidth={2} />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Band 3: Compact 42px Centered Frosted Transport Pill (Single Clean Row) */}
      <div className="h-[42px] w-full px-3 border-t border-white/[0.07] bg-[#111114]/92 flex items-center justify-center shrink-0 z-20 overflow-x-auto no-scrollbar">
        <div className="h-8 apple-glass shadow-apple-pill rounded-full px-2 flex items-center justify-center flex-nowrap gap-1.5 whitespace-nowrap">
          <button
            type="button"
            onClick={() => onSeek(0)}
            title="Về đầu (00:00)"
            className="w-6 h-6 rounded-full hover:bg-white/[0.10] active:scale-[0.94] flex items-center justify-center text-white/75 hover:text-white transition-all duration-150 shrink-0"
          >
            <SkipBack className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={() => onStepFrame(-1)}
            title="Lùi 1 frame (←)"
            className="w-6 h-6 rounded-full hover:bg-white/[0.10] active:scale-[0.94] flex items-center justify-center text-white/75 hover:text-white transition-all duration-150 shrink-0"
          >
            <StepBack className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>

          <button
            id="lyed-play-toggle-btn"
            type="button"
            onClick={onTogglePlay}
            title={
              isTapSyncActive
                ? 'Đang ở chế độ Tap-Sync (phím Space dùng để chấm nhịp)'
                : isPlaying
                  ? 'Tạm dừng (Space)'
                  : 'Phát nhạc (Space)'
            }
            className="w-7 h-7 rounded-full bg-[#0A84FF] hover:bg-[#2094FF] active:scale-[0.94] text-white flex items-center justify-center shadow-[0_2px_10px_rgba(10,132,255,0.36)] transition-all duration-150 shrink-0"
          >
            {isPlaying ? (
              <Pause className="w-3.5 h-3.5 fill-current" strokeWidth={1.85} />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current ml-0.5" strokeWidth={1.85} />
            )}
          </button>

          <button
            type="button"
            onClick={() => onStepFrame(1)}
            title="Tiến 1 frame (→)"
            className="w-6 h-6 rounded-full hover:bg-white/[0.10] active:scale-[0.94] flex items-center justify-center text-white/75 hover:text-white transition-all duration-150 shrink-0"
          >
            <StepForward className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>

          <div className="px-1.5 font-mono tabular-nums text-[11px] text-white/95 flex items-center gap-1 shrink-0">
            <span ref={timecodeSpanRef}>{formatTimecode(initialTime)}</span>
            <span className="text-white/30">/</span>
            <span className="text-white/55">{formatTimecode(programDuration)}</span>
          </div>

          <div className="w-px h-3.5 bg-white/[0.12] shrink-0" />

          {/* Variable Playback Speed Pills (normalized to true 1.0x BGM timeline!) */}
          <div
            className="flex items-center gap-0.5 rounded-full bg-black/30 border border-white/[0.07] p-[2px] shrink-0"
            title="Tốc độ nghe khi Tap-Sync & Preview (mốc thời gian luôn tự quy đổi chuẩn 1.0× BGM)"
          >
            <Gauge className="w-3 h-3 text-white/45 ml-1 mr-0.5 hidden sm:block shrink-0" strokeWidth={1.75} />
            {LYED_PLAYBACK_SPEEDS.map((spd) => {
              const active = Math.abs(playbackSpeed - spd) < 0.005;
              return (
                <button
                  key={spd}
                  id={`lyed-speed-${String(spd).replace('.', '_')}-btn`}
                  type="button"
                  onClick={() => onPlaybackSpeedChange(spd)}
                  className={`h-5 px-1.5 rounded-full text-[10px] font-mono tabular-nums active:scale-[0.95] transition-all duration-150 ${
                    active
                      ? 'bg-[#0A84FF] text-white font-semibold shadow-sm'
                      : 'text-white/60 hover:text-white hover:bg-white/[0.08]'
                  }`}
                >
                  {spd}×
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onToggleMute}
            title={isMuted ? 'Bật âm thanh' : 'Tắt âm thanh'}
            className="w-6 h-6 rounded-full hover:bg-white/[0.10] active:scale-[0.94] flex items-center justify-center text-white/75 hover:text-white transition-all duration-150 shrink-0"
          >
            {isMuted ? (
              <VolumeX className="w-3.5 h-3.5 text-[#FF453A]" strokeWidth={1.75} />
            ) : (
              <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            )}
          </button>
        </div>
      </div>
    </section>
  );
}

export default React.memo(LyEdPreviewStage);
