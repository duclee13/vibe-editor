'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crop,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCw,
  SkipBack,
  StepBack,
  StepForward,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  LyricSegment,
  LyricStyleConfig,
  ProjectConfig,
  createDefaultLyricStyle,
  ensureLineSpans,
  getOutputDimensions,
  syncLineTextAndWordsFromSpans,
} from '../../../shared/schema';
import {
  OverlayCanvasContext,
  computeHeaderBlockBounds,
  layoutLyricSegment,
  normalizeOverlayFonts,
} from '../../../shared/overlay-engine';
import { clamp } from '../../../shared/easing';
import {
  PreviewMediaSources,
  buildBrowserCanvasFontMap,
  computePreviewCanvasSize,
  getCanvasMontserratFamily,
  renderLiveCompositePreview,
} from '@/lib/canvas-preview';
import { formatTimecode } from '@/lib/audio-utils';
import { CropWorkspaceTarget, SelectedTimelineItem } from '@/lib/studio-types';
import AppleSlider from './ui/AppleSlider';

export interface FullscreenController {
  toggle: () => void;
  enter: () => void;
  exit: () => void;
}

interface CenterPlayerProps {
  config: ProjectConfig;
  currentTime: number;
  programDuration: number;
  isPlaying: boolean;
  isMuted: boolean;
  isFullscreen: boolean;
  selectedItem: SelectedTimelineItem;
  mediaFrameTick?: number;
  mediaSources: PreviewMediaSources;
  onFullscreenChange: (active: boolean) => void;
  onRegisterFullscreenController?: (controller: FullscreenController | null) => void;
  onSelectItem: (item: SelectedTimelineItem) => void;
  onTogglePlay: () => void;
  onToggleMute: () => void;
  onSeek: (time: number) => void;
  onStepFrame: (deltaFrames: number) => void;
  onOpenCropWorkspace: (target: CropWorkspaceTarget) => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type CanvasManipState =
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
    }
  | {
      mode: 'header-move-y';
      startClientY: number;
      origYNorm: number;
      defaultTopNorm: number;
    };

interface LiveManipPatch {
  segmentId: string;
  xNormalized?: number;
  yNormalized?: number;
  fontSize?: number;
  spanScaleRatio?: number;
  rotationDeg?: number;
}

interface ComputedGizmoBox {
  segmentId: string;
  isActiveAtTime: boolean;
  cssLeft: number;
  cssTop: number;
  cssWidth: number;
  cssHeight: number;
  originX: number;
  originY: number;
  pivotCssX: number;
  pivotCssY: number;
  rotationDeg: number;
  boxCenterOffsetNormX: number;
}

const HUD_AUTO_HIDE_MS = 2500;
const CENTER_SNAP_PX = 7;

function applyLiveManipToSegment(
  seg: LyricSegment,
  patch: LiveManipPatch
): LyricSegment {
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

  return {
    ...seg,
    yNormalized: nextStyle.yNormalized,
    style: nextStyle,
    lines: nextLines,
  };
}

export default function CenterPlayer({
  config,
  currentTime,
  programDuration,
  isPlaying,
  isMuted,
  isFullscreen,
  selectedItem,
  mediaFrameTick = 0,
  mediaSources,
  onFullscreenChange,
  onRegisterFullscreenController,
  onSelectItem,
  onTogglePlay,
  onToggleMute,
  onSeek,
  onStepFrame,
  onOpenCropWorkspace,
  onUpdateConfig,
}: CenterPlayerProps) {
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrubTrackRef = useRef<HTMLDivElement | null>(null);
  const measureCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const enteredNativeFullscreenRef = useRef<boolean>(false);
  const hudHideTimerRef = useRef<number | null>(null);
  const isScrubbingRef = useRef<boolean>(false);

  const [hudVisible, setHudVisible] = useState(true);
  const [isScrubbingFs, setIsScrubbingFs] = useState(false);
  const [canvasCssSize, setCanvasCssSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [manipState, setManipState] = useState<CanvasManipState | null>(null);
  const [livePatch, setLivePatch] = useState<LiveManipPatch | null>(null);
  const [liveHeaderYNorm, setLiveHeaderYNorm] = useState<number | null>(null);
  const [snapGuides, setSnapGuides] = useState<{ vertical: boolean; horizontal: boolean }>({
    vertical: false,
    horizontal: false,
  });

  const [fsViewport, setFsViewport] = useState<{ w: number; h: number; dpr: number }>({
    w: 1280,
    h: 720,
    dpr: 1,
  });

  const livePatchRef = useRef<LiveManipPatch | null>(null);
  livePatchRef.current = livePatch;
  const liveHeaderYNormRef = useRef<number | null>(null);
  liveHeaderYNormRef.current = liveHeaderYNorm;

  const effectiveConfig = useMemo<ProjectConfig>(() => {
    if (!livePatch && liveHeaderYNorm === null) return config;
    return {
      ...config,
      header:
        liveHeaderYNorm !== null
          ? { ...config.header, yNormalized: liveHeaderYNorm }
          : config.header,
      lyrics: livePatch
        ? config.lyrics.map((seg) =>
            seg.id === livePatch.segmentId ? applyLiveManipToSegment(seg, livePatch) : seg
          )
        : config.lyrics,
    };
  }, [config, liveHeaderYNorm, livePatch]);

  const outputDims = getOutputDimensions(effectiveConfig.render);
  const outputRatio = outputDims.width / Math.max(1, outputDims.height);
  const normalPreviewSize = computePreviewCanvasSize(effectiveConfig, 920);

  const fullscreenDimensions = (() => {
    const vpW = Math.max(320, fsViewport.w);
    const vpH = Math.max(240, fsViewport.h);

    let cssW = vpW;
    let cssH = cssW / outputRatio;
    if (cssH > vpH) {
      cssH = vpH;
      cssW = cssH * outputRatio;
    }

    const dpr = Math.min(2, Math.max(1, fsViewport.dpr));
    const rawPxW = cssW * dpr;
    const rawPxH = cssH * dpr;
    const capScale = Math.min(1, 2160 / Math.max(rawPxW, rawPxH, 1));
    const pxW = Math.max(2, Math.round((rawPxW * capScale) / 2) * 2);
    const pxH = Math.max(2, Math.round((rawPxH * capScale) / 2) * 2);

    return {
      cssW: Math.round(cssW),
      cssH: Math.round(cssH),
      pxW,
      pxH,
    };
  })();

  const renderSize = isFullscreen
    ? { width: fullscreenDimensions.pxW, height: fullscreenDimensions.pxH }
    : normalPreviewSize;

  const [fittedNormalSize, setFittedNormalSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  // Dynamically fit 145:108 preview canvas strictly inside stageContainerRef (responds live to panel/timeline splitters!)
  useEffect(() => {
    if (isFullscreen) return;
    const stage = stageContainerRef.current;
    if (!stage) return;
    const aspect = renderSize.width / Math.max(1, renderSize.height);

    const recomputeFit = () => {
      const style = window.getComputedStyle(stage);
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
      const isCompactMobile = window.innerWidth < 768;
      const availW = Math.max(120, stage.clientWidth - padX);
      const availH = isCompactMobile
        ? Math.max(110, Math.min(stage.clientHeight - padY || 240, window.innerHeight * 0.28))
        : Math.max(100, stage.clientHeight - padY);

      let w = availW;
      let h = w / aspect;
      if (h > availH) {
        h = availH;
        w = h * aspect;
      }
      const nextW = Math.max(1, Math.floor(w));
      const nextH = Math.max(1, Math.floor(h));
      setFittedNormalSize((prev) =>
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
  }, [isFullscreen, renderSize.height, renderSize.width]);

  // Measure mainCanvasRef CSS box so on-canvas selection gizmo aligns 1:1 at every viewport size
  useEffect(() => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;

    const updateRect = () => {
      const rect = canvas.getBoundingClientRect();
      setCanvasCssSize((prev) =>
        Math.abs(prev.width - rect.width) < 0.5 && Math.abs(prev.height - rect.height) < 0.5
          ? prev
          : { width: rect.width, height: rect.height }
      );
    };

    updateRect();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateRect);
      return () => window.removeEventListener('resize', updateRect);
    }
    const obs = new ResizeObserver(updateRect);
    obs.observe(canvas);
    return () => obs.disconnect();
  }, [fittedNormalSize.height, fittedNormalSize.width, isFullscreen, renderSize.height, renderSize.width]);

  const getMeasureContext = useCallback((): OverlayCanvasContext | null => {
    if (typeof document === 'undefined') return null;
    if (!measureCanvasRef.current) {
      measureCanvasRef.current = document.createElement('canvas');
      measureCanvasRef.current.width = 16;
      measureCanvasRef.current.height = 16;
    }
    return measureCanvasRef.current.getContext('2d') as unknown as OverlayCanvasContext | null;
  }, []);

  // Compute exact Apple-style thin selection bounding box for the selected text object
  const selectedGizmo = useMemo<ComputedGizmoBox | null>(() => {
    if (
      isFullscreen ||
      selectedItem.kind !== 'lyric' ||
      canvasCssSize.width <= 4 ||
      canvasCssSize.height <= 4
    ) {
      return null;
    }
    const seg = effectiveConfig.lyrics.find((s) => s.id === selectedItem.segmentId);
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

    const sx = canvasCssSize.width / Math.max(1, renderSize.width);
    const sy = canvasCssSize.height / Math.max(1, renderSize.height);

    const cssLeft = left * sx;
    const cssTop = top * sy;
    const cssWidth = Math.max(28, (right - left) * sx);
    const cssHeight = Math.max(22, (bottom - top) * sy);
    const pivotCssX = layout.anchorX * sx;
    const pivotCssY = layout.blockCenterY * sy;

    return {
      segmentId: seg.id,
      isActiveAtTime: currentTime >= seg.startTime - 0.02 && currentTime <= seg.endTime + 0.02,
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
    canvasCssSize.height,
    canvasCssSize.width,
    currentTime,
    effectiveConfig,
    getMeasureContext,
    isFullscreen,
    renderSize.height,
    renderSize.width,
    selectedItem,
  ]);

  // Compute subtle Apple vertical drag frame for Editorial Header & Star block
  const headerGizmo = useMemo(() => {
    if (
      isFullscreen ||
      !effectiveConfig.header.enabled ||
      canvasCssSize.width <= 4 ||
      canvasCssSize.height <= 4 ||
      (selectedItem.kind !== 'header' && manipState?.mode !== 'header-move-y')
    ) {
      return null;
    }

    const bounds = computeHeaderBlockBounds(
      renderSize.width,
      renderSize.height,
      effectiveConfig
    );
    const sx = canvasCssSize.width / Math.max(1, renderSize.width);
    const sy = canvasCssSize.height / Math.max(1, renderSize.height);
    const effectiveYNorm = effectiveConfig.header.yNormalized ?? bounds.defaultTopNorm;

    return {
      isActiveAtTime: currentTime >= Math.max(0, effectiveConfig.activeBar.activateAt) + 0.17,
      cssLeft: bounds.left * sx,
      cssTop: bounds.top * sy,
      cssWidth: Math.max(60, bounds.width * sx),
      cssHeight: Math.max(30, bounds.height * sy),
      origYNorm: effectiveYNorm,
      defaultTopNorm: bounds.defaultTopNorm,
    };
  }, [
    canvasCssSize.height,
    canvasCssSize.width,
    currentTime,
    effectiveConfig,
    isFullscreen,
    manipState?.mode,
    renderSize.height,
    renderSize.width,
    selectedItem.kind,
  ]);

  // Direct On-Canvas Move / Scale / Rotate Pointer Lifecycle (Single Undo/Redo Commit on Pointer-Up)
  useEffect(() => {
    if (!manipState) return;

    const onPointerMove = (e: PointerEvent) => {
      const canvas = mainCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 4 || rect.height <= 4) return;

      if (manipState.mode === 'header-move-y') {
        const dyNorm = (e.clientY - manipState.startClientY) / rect.height;
        let nextY = clamp(manipState.origYNorm + dyNorm, 0.34, 0.74);
        let snapDefault = false;
        if (!e.altKey && (e.buttons & 2) === 0) {
          const threshY = CENTER_SNAP_PX / rect.height;
          if (Math.abs(nextY - manipState.defaultTopNorm) <= threshY) {
            nextY = manipState.defaultTopNorm;
            snapDefault = true;
          }
        }
        setSnapGuides({ vertical: false, horizontal: snapDefault });
        setLiveHeaderYNorm(Number(nextY.toFixed(4)));
        return;
      }

      if (manipState.mode === 'move') {
        const dxNorm = (e.clientX - manipState.startClientX) / rect.width;
        const dyNorm = (e.clientY - manipState.startClientY) / rect.height;

        let nextX = clamp(manipState.origXNorm + dxNorm, 0.04, 0.96);
        let nextY = clamp(manipState.origYNorm + dyNorm, 0.06, 0.95);

        let snapV = false;
        let snapH = false;
        if (!e.altKey && (e.buttons & 2) === 0) {
          const threshX = CENTER_SNAP_PX / rect.width;
          const threshY = CENTER_SNAP_PX / rect.height;
          const visualCenterX = nextX + manipState.boxCenterOffsetNormX;
          if (Math.abs(visualCenterX - 0.5) <= threshX) {
            nextX = clamp(0.5 - manipState.boxCenterOffsetNormX, 0.04, 0.96);
            snapV = true;
          }
          if (Math.abs(nextY - 0.5) <= threshY) {
            nextY = 0.5;
            snapH = true;
          }
        }

        setSnapGuides({ vertical: snapV, horizontal: snapH });
        setLivePatch({
          segmentId: manipState.segmentId,
          xNormalized: Number(nextX.toFixed(4)),
          yNormalized: Number(nextY.toFixed(4)),
        });
        return;
      }

      if (manipState.mode === 'scale') {
        const currDist = Math.max(
          8,
          Math.hypot(
            e.clientX - manipState.centerClientX,
            e.clientY - manipState.centerClientY
          )
        );
        const rawScale = clamp(currDist / Math.max(12, manipState.startDist), 0.25, 4.5);
        const nextFontSize = Math.round(
          clamp(manipState.origFontSize * rawScale, 12, 160)
        );
        const appliedRatio = nextFontSize / Math.max(12, manipState.origFontSize);
        setLivePatch({
          segmentId: manipState.segmentId,
          fontSize: nextFontSize,
          spanScaleRatio: appliedRatio,
        });
        return;
      }

      if (manipState.mode === 'rotate') {
        const currAngleDeg =
          (Math.atan2(
            e.clientY - manipState.pivotClientY,
            e.clientX - manipState.pivotClientX
          ) *
            180) /
          Math.PI;
        let delta = currAngleDeg - manipState.startAngleDeg;
        while (delta > 180) delta -= 360;
        while (delta < -180) delta += 360;

        let nextRot = manipState.origRotationDeg + delta;
        while (nextRot > 180) nextRot -= 360;
        while (nextRot < -180) nextRot += 360;

        if (!e.altKey && Math.abs(nextRot) <= 4) {
          nextRot = 0;
        } else {
          nextRot = Math.round(nextRot * 2) / 2;
        }

        setLivePatch({
          segmentId: manipState.segmentId,
          rotationDeg: nextRot,
        });
      }
    };

    const onPointerEnd = () => {
      const committed = livePatchRef.current;
      const committedHeaderY = liveHeaderYNormRef.current;
      const finishedMode = manipState.mode;
      const defaultHeaderTopNorm =
        manipState.mode === 'header-move-y' ? manipState.defaultTopNorm : null;

      setManipState(null);
      setSnapGuides({ vertical: false, horizontal: false });
      setLivePatch(null);
      setLiveHeaderYNorm(null);

      if (finishedMode === 'header-move-y' && committedHeaderY !== null) {
        const isSnappedToAuto =
          defaultHeaderTopNorm !== null &&
          Math.abs(committedHeaderY - defaultHeaderTopNorm) < 0.0015;
        onUpdateConfig((prev) => ({
          ...prev,
          header: {
            ...prev.header,
            yNormalized: isSnappedToAuto ? null : Number(committedHeaderY.toFixed(3)),
          },
        }));
        return;
      }

      if (committed) {
        onUpdateConfig((prev) => ({
          ...prev,
          lyrics: prev.lyrics.map((seg) =>
            seg.id === committed.segmentId
              ? applyLiveManipToSegment(seg, committed)
              : seg
          ),
        }));
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
    };
  }, [manipState, onUpdateConfig]);

  // Click directly on Preview Canvas to select any visible text object at currentTime
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isFullscreen || e.button !== 0) return;
    const canvas = mainCanvasRef.current;
    const mCtx = getMeasureContext();
    if (!canvas || !mCtx) return;

    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 4 || rect.height <= 4) return;

    const clickCanvasX = ((e.clientX - rect.left) / rect.width) * renderSize.width;
    const clickCanvasY = ((e.clientY - rect.top) / rect.height) * renderSize.height;

    const mont = getCanvasMontserratFamily();
    const fonts = normalizeOverlayFonts(undefined, mont);
    const familyMap = buildBrowserCanvasFontMap(config);
    const scale1080 = renderSize.width / 1080;

    // Hit-test topmost lane (0 = L1) first among visible lyric segments
    const visibleTopFirst = [...config.lyrics]
      .filter((s) => currentTime >= s.startTime - 0.02 && currentTime <= s.endTime + 0.02)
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
      // Transform click into segment's unrotated local coordinates around (anchorX, blockCenterY)
      const dx = clickCanvasX - layout.anchorX;
      const dy = clickCanvasY - layout.blockCenterY;
      const cos = Math.cos(-layout.rotationRad);
      const sin = Math.sin(-layout.rotationRad);
      const localX = layout.anchorX + dx * cos - dy * sin;
      const localY = layout.blockCenterY + dx * sin + dy * cos;
      const pad = (layout.style.bgEnabled ? Math.max(8, layout.style.bgPadding + 4) : 12) * scale1080;

      if (
        localX >= layout.bounds.left - pad &&
        localX <= layout.bounds.right + pad &&
        localY >= layout.bounds.top - pad &&
        localY <= layout.bounds.bottom + pad
      ) {
        e.preventDefault();
        onSelectItem({ kind: 'lyric', segmentId: seg.id });
        const boxOffsetNormX =
          ((layout.bounds.left + layout.bounds.right) / 2 - layout.anchorX) /
          Math.max(1, renderSize.width);
        setManipState({
          mode: 'move',
          segmentId: seg.id,
          startClientX: e.clientX,
          startClientY: e.clientY,
          origXNorm: layout.style.xNormalized,
          origYNorm: layout.style.yNormalized,
          boxCenterOffsetNormX: boxOffsetNormX,
        });
        return;
      }
    }

    // Hit-test Editorial Header & Star block for direct vertical positioning on canvas
    if (
      config.header.enabled &&
      (currentTime >= Math.max(0, config.activeBar.activateAt) + 0.17 ||
        selectedItem.kind === 'header')
    ) {
      const hBounds = computeHeaderBlockBounds(
        renderSize.width,
        renderSize.height,
        effectiveConfig
      );
      const pad = 10 * scale1080;
      if (
        clickCanvasX >= hBounds.left - pad &&
        clickCanvasX <= hBounds.right + pad &&
        clickCanvasY >= hBounds.top - pad &&
        clickCanvasY <= hBounds.bottom + pad
      ) {
        e.preventDefault();
        onSelectItem({ kind: 'header' });
        setManipState({
          mode: 'header-move-y',
          startClientY: e.clientY,
          origYNorm: config.header.yNormalized ?? hBounds.defaultTopNorm,
          defaultTopNorm: hBounds.defaultTopNorm,
        });
        return;
      }
    }
  };

  const startCornerScale = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (!selectedGizmo) return;
    const canvas = mainCanvasRef.current;
    const seg = effectiveConfig.lyrics.find((s) => s.id === selectedGizmo.segmentId);
    if (!canvas || !seg) return;

    const rect = canvas.getBoundingClientRect();
    const style = createDefaultLyricStyle(seg.style, seg);

    // Rotate unrotated box center around pivot to get exact screen center
    const unrotCx = selectedGizmo.cssLeft + selectedGizmo.cssWidth / 2;
    const unrotCy = selectedGizmo.cssTop + selectedGizmo.cssHeight / 2;
    const relX = unrotCx - selectedGizmo.pivotCssX;
    const relY = unrotCy - selectedGizmo.pivotCssY;
    const rad = (selectedGizmo.rotationDeg * Math.PI) / 180;
    const rotCx = selectedGizmo.pivotCssX + relX * Math.cos(rad) - relY * Math.sin(rad);
    const rotCy = selectedGizmo.pivotCssY + relX * Math.sin(rad) + relY * Math.cos(rad);

    const centerClientX = rect.left + rotCx;
    const centerClientY = rect.top + rotCy;
    const startDist = Math.max(
      14,
      Math.hypot(e.clientX - centerClientX, e.clientY - centerClientY)
    );

    setManipState({
      mode: 'scale',
      segmentId: seg.id,
      centerClientX,
      centerClientY,
      startDist,
      origFontSize: style.fontSize,
    });
  };

  const startRotation = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (!selectedGizmo) return;
    const canvas = mainCanvasRef.current;
    const seg = effectiveConfig.lyrics.find((s) => s.id === selectedGizmo.segmentId);
    if (!canvas || !seg) return;

    const rect = canvas.getBoundingClientRect();
    const style = createDefaultLyricStyle(seg.style, seg);
    const pivotClientX = rect.left + selectedGizmo.pivotCssX;
    const pivotClientY = rect.top + selectedGizmo.pivotCssY;
    const startAngleDeg =
      (Math.atan2(e.clientY - pivotClientY, e.clientX - pivotClientX) * 180) / Math.PI;

    setManipState({
      mode: 'rotate',
      segmentId: seg.id,
      pivotClientX,
      pivotClientY,
      startAngleDeg,
      origRotationDeg: style.rotationDeg,
    });
  };

  const clearHudTimer = useCallback(() => {
    if (hudHideTimerRef.current !== null) {
      window.clearTimeout(hudHideTimerRef.current);
      hudHideTimerRef.current = null;
    }
  }, []);

  const scheduleHudAutoHide = useCallback(() => {
    clearHudTimer();
    if (!isFullscreen || !isPlaying || isScrubbingRef.current) {
      setHudVisible(true);
      return;
    }
    hudHideTimerRef.current = window.setTimeout(() => {
      if (!isScrubbingRef.current) {
        setHudVisible(false);
      }
    }, HUD_AUTO_HIDE_MS);
  }, [clearHudTimer, isFullscreen, isPlaying]);

  const revealHud = useCallback(() => {
    setHudVisible(true);
    scheduleHudAutoHide();
  }, [scheduleHudAutoHide]);

  const enterFullscreen = useCallback(() => {
    if (typeof window !== 'undefined') {
      setFsViewport({
        w: window.innerWidth,
        h: window.innerHeight,
        dpr: window.devicePixelRatio || 1,
      });
    }
    setHudVisible(true);
    onFullscreenChange(true);

    const el = stageContainerRef.current as FullscreenElement | null;
    if (!el) return;
    try {
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (typeof req === 'function') {
        const maybePromise = req.call(el);
        if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
          (maybePromise as Promise<void>).catch(() => {});
        }
      }
    } catch {
      // Fallback fixed-viewport overlay handles fullscreen cleanly
    }
  }, [onFullscreenChange]);

  const exitFullscreen = useCallback(() => {
    clearHudTimer();
    setHudVisible(true);
    onFullscreenChange(false);

    const doc = document as FullscreenDocument;
    const activeNative = doc.fullscreenElement || doc.webkitFullscreenElement;
    if (activeNative) {
      try {
        const exitFn = doc.exitFullscreen || doc.webkitExitFullscreen;
        if (typeof exitFn === 'function') {
          const res = exitFn.call(doc);
          if (res && typeof (res as Promise<void>).catch === 'function') {
            (res as Promise<void>).catch(() => {});
          }
        }
      } catch {
        // ignore
      }
    }
    enteredNativeFullscreenRef.current = false;
  }, [clearHudTimer, onFullscreenChange]);

  const toggleFullscreen = useCallback(() => {
    if (isFullscreen) {
      exitFullscreen();
    } else {
      enterFullscreen();
    }
  }, [enterFullscreen, exitFullscreen, isFullscreen]);

  useEffect(() => {
    if (!onRegisterFullscreenController) return;
    onRegisterFullscreenController({
      toggle: toggleFullscreen,
      enter: enterFullscreen,
      exit: exitFullscreen,
    });
    return () => onRegisterFullscreenController(null);
  }, [enterFullscreen, exitFullscreen, onRegisterFullscreenController, toggleFullscreen]);

  useEffect(() => {
    const handleNativeFullscreenChange = () => {
      const doc = document as FullscreenDocument;
      const activeNative = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
      if (activeNative) {
        enteredNativeFullscreenRef.current = true;
        setFsViewport({
          w: window.innerWidth,
          h: window.innerHeight,
          dpr: window.devicePixelRatio || 1,
        });
      } else if (enteredNativeFullscreenRef.current) {
        enteredNativeFullscreenRef.current = false;
        onFullscreenChange(false);
      }
    };

    document.addEventListener('fullscreenchange', handleNativeFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleNativeFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleNativeFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleNativeFullscreenChange);
    };
  }, [onFullscreenChange]);

  useEffect(() => {
    if (!isFullscreen) return;
    const updateVp = () => {
      setFsViewport({
        w: window.innerWidth,
        h: window.innerHeight,
        dpr: window.devicePixelRatio || 1,
      });
    };
    updateVp();
    window.addEventListener('resize', updateVp);
    return () => window.removeEventListener('resize', updateVp);
  }, [isFullscreen]);

  useEffect(() => {
    if (!isFullscreen) {
      clearHudTimer();
      setHudVisible(true);
      return;
    }
    if (!isPlaying) {
      clearHudTimer();
      setHudVisible(true);
      return;
    }
    scheduleHudAutoHide();
    return () => clearHudTimer();
  }, [clearHudTimer, isFullscreen, isPlaying, scheduleHudAutoHide]);

  // Unified Live Composite Canvas Render (100% Mathematical Parity with 4K Skia Renderer)
  useEffect(() => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;

    if (canvas.width !== renderSize.width || canvas.height !== renderSize.height) {
      canvas.width = renderSize.width;
      canvas.height = renderSize.height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    renderLiveCompositePreview(
      ctx,
      renderSize.width,
      renderSize.height,
      currentTime,
      effectiveConfig,
      mediaSources
    );
  }, [
    currentTime,
    effectiveConfig,
    isFullscreen,
    isPlaying,
    mediaFrameTick,
    mediaSources,
    renderSize.height,
    renderSize.width,
  ]);

  const seekFromScrubClientX = useCallback(
    (clientX: number) => {
      const track = scrubTrackRef.current;
      if (!track) return;
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      onSeek(ratio * Math.max(0.1, programDuration));
    },
    [onSeek, programDuration]
  );

  useEffect(() => {
    if (!isScrubbingFs) return;
    const onMove = (e: PointerEvent) => {
      seekFromScrubClientX(e.clientX);
    };
    const onUp = () => {
      isScrubbingRef.current = false;
      setIsScrubbingFs(false);
      scheduleHudAutoHide();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [isScrubbingFs, scheduleHudAutoHide, seekFromScrubClientX]);

  const progressPct = clamp(
    (currentTime / Math.max(0.1, programDuration)) * 100,
    0,
    100
  );

  const ratioBadgeLabel =
    effectiveConfig.render.aspectRatioPreset === '780:576' ||
    effectiveConfig.render.aspectRatioPreset === '65:48'
      ? '145:108'
      : effectiveConfig.render.aspectRatioPreset === 'custom'
        ? `${effectiveConfig.render.customRatioWidth ?? 870}:${effectiveConfig.render.customRatioHeight ?? 648}`
        : effectiveConfig.render.aspectRatioPreset;

  return (
    <section
      id="studio-center-player"
      className="flex-1 min-w-0 min-h-0 h-full bg-[#070709] flex flex-col overflow-hidden"
    >
      {/* Band 1: Compact 36px Single-Row Top Utility Bar (NEVER wraps) */}
      {!isFullscreen && (
        <div className="h-9 w-full px-3 border-b border-white/[0.07] bg-[#111114]/88 backdrop-blur-xl flex items-center justify-between gap-2 whitespace-nowrap overflow-x-auto no-scrollbar shrink-0 z-20">
          <div className="flex items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 h-6 px-2 rounded-full bg-white/[0.05] border border-white/[0.08] text-[10.5px] font-mono tabular-nums text-white/80">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  isPlaying ? 'bg-[#30D158] animate-pulse' : 'bg-[#0A84FF]'
                }`}
              />
              <span>{ratioBadgeLabel}</span>
            </span>

            <button
              id="open-crop-viewport-btn"
              type="button"
              onClick={() => onOpenCropWorkspace('video01')}
              title="Căn khung cắt 145:108 & Dải nhạc Hàng 2/5"
              className="inline-flex h-6 px-2.5 rounded-full bg-[#1F1F24] hover:bg-[#28282F] active:bg-[#2F2F38] active:scale-[0.975] border border-white/[0.09] shadow-apple-sm text-[11px] font-medium text-white/85 hover:text-white items-center gap-1.5 transition-[transform,background-color,border-color,color] duration-150 shrink-0"
            >
              <Crop className="w-3 h-3 text-[#0A84FF]" strokeWidth={1.75} />
              <span>Căn khung</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="inline-flex items-center h-6 px-2 rounded-full bg-white/[0.05] border border-white/[0.08] text-[10px] font-mono tabular-nums text-[rgba(235,235,245,0.62)]">
              {config.render.resolution.toUpperCase()} · {config.render.fps}fps
            </span>
            <button
              id="transport-fullscreen-btn"
              type="button"
              onClick={toggleFullscreen}
              title="Xem toàn màn hình (F)"
              className="h-6 px-2 rounded-full bg-[#1F1F24] hover:bg-[#28282F] active:scale-[0.96] border border-white/[0.08] text-[10.5px] text-white/80 hover:text-white inline-flex items-center gap-1 transition-[transform,background-color,color] duration-150 shrink-0"
            >
              <Maximize2 className="w-3 h-3" strokeWidth={1.75} />
              <span className="hidden xl:inline font-mono text-[10px] text-white/55">F</span>
            </button>
          </div>
        </div>
      )}

      {/* Band 2: Flexible Matte #070709 Preview Stage (12-16px breathing margin, ResizeObserver exact fit) */}
      <div
        ref={stageContainerRef}
        id={isFullscreen ? 'studio-fullscreen-stage' : 'studio-preview-stage'}
        onPointerMove={() => {
          if (isFullscreen) revealHud();
        }}
        onPointerDown={() => {
          if (isFullscreen) revealHud();
        }}
        className={
          isFullscreen
            ? `fixed inset-0 z-[100] bg-black flex items-center justify-center overflow-hidden select-none ${
                isPlaying && !hudVisible ? 'cursor-none' : 'cursor-default'
              }`
            : 'flex-1 min-h-0 w-full flex items-center justify-center p-3 sm:p-4 overflow-hidden relative select-none'
        }
      >
        <div
          style={
            !isFullscreen && fittedNormalSize.width > 0
              ? {
                  width: `${fittedNormalSize.width}px`,
                  height: `${fittedNormalSize.height}px`,
                }
              : undefined
          }
          className={
            isFullscreen
              ? 'relative flex items-center justify-center w-full h-full'
              : 'relative flex items-center justify-center shrink-0'
          }
        >
          <canvas
            id="studio-preview-canvas"
            ref={mainCanvasRef}
            style={
              isFullscreen
                ? {
                    width: `${fullscreenDimensions.cssW}px`,
                    height: `${fullscreenDimensions.cssH}px`,
                  }
                : fittedNormalSize.width > 0
                  ? {
                      width: `${fittedNormalSize.width}px`,
                      height: `${fittedNormalSize.height}px`,
                    }
                  : {
                      aspectRatio: `${renderSize.width} / ${renderSize.height}`,
                    }
            }
            onPointerDown={handleCanvasPointerDown}
            onClick={() => {
              if (isFullscreen) {
                onTogglePlay();
                revealHud();
              }
            }}
            className={
              isFullscreen
                ? 'bg-black block shrink-0'
                : 'rounded-[10px] border border-white/[0.10] shadow-apple-stage bg-black block object-contain'
            }
          />

          {/* Direct On-Canvas Text Manipulation Overlay (Move + Magnetic Center Snap + Corner Scale + Top Rotate) */}
          {!isFullscreen && selectedGizmo && (
            <div className="pointer-events-none absolute inset-0 overflow-visible z-10">
              {/* Magnetic Vertical Center-Axis Snap Line */}
              {snapGuides.vertical && (
                <div
                  aria-hidden="true"
                  className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-[1px] bg-[#FF9F0A]/90 shadow-[0_0_6px_rgba(255,159,10,0.65)]"
                />
              )}

              {/* Magnetic Horizontal Center-Axis Snap Line */}
              {snapGuides.horizontal && (
                <div
                  aria-hidden="true"
                  className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[1px] bg-[#FF9F0A]/90 shadow-[0_0_6px_rgba(255,159,10,0.65)]"
                />
              )}

              {/* Sleek Thin Apple Selection Bounding Box */}
              <div
                id="canvas-text-selection-gizmo"
                style={{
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
                  const seg = effectiveConfig.lyrics.find(
                    (s) => s.id === selectedGizmo.segmentId
                  );
                  if (!seg) return;
                  const st = createDefaultLyricStyle(seg.style, seg);
                  setManipState({
                    mode: 'move',
                    segmentId: seg.id,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    origXNorm: st.xNormalized,
                    origYNorm: st.yNormalized,
                    boxCenterOffsetNormX: selectedGizmo.boxCenterOffsetNormX,
                  });
                }}
                title="Kéo để di chuyển vị trí chữ · Giữ Alt để tắt bắt dính tâm"
                className={`pointer-events-auto absolute rounded-[4px] touch-none cursor-move transition-opacity ${
                  selectedGizmo.isActiveAtTime || manipState !== null
                    ? 'border border-[#0A84FF]/95 shadow-[0_0_0_1px_rgba(0,0,0,0.35)]'
                    : 'border border-dashed border-[#0A84FF]/50 opacity-75'
                }`}
              >
                {/* Top Rotation Stem + Lollipop Handle */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/2 -translate-x-1/2 -top-5 w-[1px] h-5 bg-[#0A84FF]/90"
                />
                <div
                  role="button"
                  aria-label="Xoay góc chữ"
                  title="Kéo để xoay góc chữ (tự bắt dính 0°)"
                  onPointerDown={startRotation}
                  className="absolute left-1/2 -translate-x-1/2 -top-7 w-4 h-4 rounded-full bg-white border-[1.5px] border-[#0A84FF] shadow-md flex items-center justify-center cursor-grab active:cursor-grabbing hover:scale-110 transition-transform"
                >
                  <RotateCw className="w-2.5 h-2.5 text-[#0A84FF]" strokeWidth={2} />
                </div>

                {/* Live Rotation Readout Badge While Rotating */}
                {manipState?.mode === 'rotate' && (
                  <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 -top-13 -mt-6 px-2 py-0.5 rounded-full apple-glass shadow-apple-pill text-[10px] font-mono tabular-nums text-white whitespace-nowrap">
                    {selectedGizmo.rotationDeg > 0 ? '+' : ''}
                    {selectedGizmo.rotationDeg.toFixed(1)}°
                  </div>
                )}

                {/* 4 Proportional Scale Corner Handles */}
                {(
                  [
                    ['nw', '-left-1.5 -top-1.5 cursor-nwse-resize'],
                    ['ne', '-right-1.5 -top-1.5 cursor-nesw-resize'],
                    ['sw', '-left-1.5 -bottom-1.5 cursor-nesw-resize'],
                    ['se', '-right-1.5 -bottom-1.5 cursor-nwse-resize'],
                  ] as const
                ).map(([corner, posCls]) => (
                  <div
                    key={corner}
                    role="button"
                    aria-label={`Đổi cỡ chữ góc ${corner}`}
                    title="Kéo góc để thu phóng cỡ chữ tỉ lệ"
                    onPointerDown={startCornerScale}
                    className={`absolute w-2.5 h-2.5 rounded-full bg-white border-[1.5px] border-[#0A84FF] shadow hover:scale-125 transition-transform ${posCls}`}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Direct Vertical Drag Gizmo for Editorial Header & Rotating Star Block */}
          {!isFullscreen && headerGizmo && (
            <div className="pointer-events-none absolute inset-0 overflow-visible z-10">
              {snapGuides.horizontal && (
                <div
                  aria-hidden="true"
                  style={{ top: `${headerGizmo.defaultTopNorm * 100}%` }}
                  className="absolute inset-x-4 h-[1px] bg-[#FF9F0A]/85 shadow-[0_0_6px_rgba(255,159,10,0.65)]"
                />
              )}

              <div
                id="canvas-header-selection-gizmo"
                style={{
                  left: `${headerGizmo.cssLeft}px`,
                  top: `${headerGizmo.cssTop}px`,
                  width: `${headerGizmo.cssWidth}px`,
                  height: `${headerGizmo.cssHeight}px`,
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  e.preventDefault();
                  setManipState({
                    mode: 'header-move-y',
                    startClientY: e.clientY,
                    origYNorm: headerGizmo.origYNorm,
                    defaultTopNorm: headerGizmo.defaultTopNorm,
                  });
                }}
                title="Kéo lên / xuống để chỉnh Vị trí Y của cụm Tiêu đề & Ngôi sao"
                className={`pointer-events-auto absolute rounded-[6px] touch-none cursor-ns-resize transition-opacity ${
                  headerGizmo.isActiveAtTime || manipState?.mode === 'header-move-y'
                    ? 'border border-[#FF9F0A]/90 shadow-[0_0_0_1px_rgba(0,0,0,0.35)]'
                    : 'border border-dashed border-[#FF9F0A]/45 opacity-75'
                }`}
              >
                <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 -top-1 w-7 h-1.5 rounded-full bg-[#FF9F0A] shadow" />
                <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 -bottom-1 w-7 h-1.5 rounded-full bg-[#FF9F0A] shadow" />

                {manipState?.mode === 'header-move-y' && (
                  <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 -top-7 px-2 py-0.5 rounded-full apple-glass shadow-apple-pill text-[10px] font-mono tabular-nums text-[#FF9F0A] whitespace-nowrap">
                    {snapGuides.horizontal
                      ? `Tự động (${Math.round(headerGizmo.origYNorm * 100)}%)`
                      : `Y: ${Math.round(headerGizmo.origYNorm * 100)}%`}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Fullscreen Auto-Hiding Frosted HUD */}
        {isFullscreen && (
          <>
            <div
              onClick={(e) => e.stopPropagation()}
              className={`absolute inset-x-0 top-0 z-20 px-4 sm:px-7 pt-4 pb-10 bg-gradient-to-b from-black/80 via-black/35 to-transparent flex items-center justify-between gap-3 transition-[opacity,transform] duration-300 ${
                hudVisible
                  ? 'opacity-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 -translate-y-2 pointer-events-none'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-xs sm:text-sm font-semibold tracking-[-0.015em] text-white truncate drop-shadow">
                  {config.projectName || 'Vibe Studio'}
                </span>
                <span className="px-2.5 py-0.5 rounded-full apple-glass text-[10.5px] font-mono tabular-nums text-white/90 shrink-0">
                  {config.render.resolution.toUpperCase()} · {config.render.fps}fps
                </span>
              </div>

              <button
                id="fullscreen-top-exit-btn"
                type="button"
                onClick={exitFullscreen}
                title="Thoát toàn màn hình (Esc)"
                className="h-8 px-3.5 rounded-full apple-glass hover:bg-white/[0.16] active:scale-[0.97] text-xs font-medium text-white flex items-center gap-1.5 transition-[transform,background-color] duration-150 shrink-0"
              >
                <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span className="hidden sm:inline">Thoát (Esc)</span>
              </button>
            </div>

            <div
              id="fullscreen-playback-hud"
              onClick={(e) => e.stopPropagation()}
              onPointerEnter={() => {
                clearHudTimer();
                setHudVisible(true);
              }}
              onPointerLeave={() => {
                scheduleHudAutoHide();
              }}
              className={`absolute inset-x-0 bottom-4 sm:bottom-6 z-20 px-3 sm:px-8 flex justify-center transition-[opacity,transform] duration-300 ${
                hudVisible
                  ? 'opacity-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 translate-y-3 pointer-events-none'
              }`}
            >
              <div className="w-full max-w-3xl rounded-2xl apple-glass shadow-apple-sheet px-4 sm:px-5 py-3 space-y-2.5">
                {/* Scrubbable Progress Bar */}
                <div
                  id="fullscreen-scrub-bar"
                  ref={scrubTrackRef}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    isScrubbingRef.current = true;
                    setIsScrubbingFs(true);
                    clearHudTimer();
                    setHudVisible(true);
                    seekFromScrubClientX(e.clientX);
                  }}
                  className="group relative h-4 flex items-center cursor-pointer touch-none"
                >
                  <div className="w-full h-1 group-hover:h-1.5 rounded-full bg-white/[0.16] overflow-hidden transition-[height] duration-150">
                    <div
                      style={{ width: `${progressPct}%` }}
                      className="h-full bg-[#0A84FF] rounded-full"
                    />
                  </div>
                  <div
                    style={{ left: `${progressPct}%` }}
                    className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white border border-black/15 shadow-[0_1px_4px_rgba(0,0,0,0.45)] transition-transform duration-150 ${
                      isScrubbingFs ? 'scale-115' : 'scale-100 group-hover:scale-112'
                    }`}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                    <button
                      id="fullscreen-play-pause-btn"
                      type="button"
                      onClick={() => {
                        onTogglePlay();
                        revealHud();
                      }}
                      title="Phát / Tạm dừng (Space)"
                      className="w-10 h-10 rounded-full bg-white hover:bg-white/92 active:scale-[0.95] text-black flex items-center justify-center shadow-lg transition-[transform,background-color] duration-150 shrink-0"
                    >
                      {isPlaying ? (
                        <Pause className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onSeek(0);
                        revealHud();
                      }}
                      title="Về đầu video"
                      className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 active:scale-[0.95] text-white flex items-center justify-center transition-[transform,background-color] duration-150 shrink-0"
                    >
                      <SkipBack className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        id="fullscreen-mute-btn"
                        type="button"
                        onClick={() => {
                          onToggleMute();
                          revealHud();
                        }}
                        title={isMuted ? 'Bật âm thanh (M)' : 'Tắt tiếng (M)'}
                        className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 active:scale-[0.95] text-white flex items-center justify-center transition-[transform,background-color] duration-150 shrink-0"
                      >
                        {isMuted || config.bgm.volume <= 0.01 ? (
                          <VolumeX className="w-4 h-4 text-[#FF453A]" strokeWidth={1.75} />
                        ) : config.bgm.volume < 0.5 ? (
                          <Volume1 className="w-4 h-4" strokeWidth={1.75} />
                        ) : (
                          <Volume2 className="w-4 h-4" strokeWidth={1.75} />
                        )}
                      </button>

                      <div className="hidden sm:block w-24">
                        <AppleSlider
                          ariaLabel="Âm lượng"
                          min={0}
                          max={2}
                          step={0.05}
                          defaultValue={1}
                          value={isMuted ? 0 : config.bgm.volume}
                          onChange={(v) => {
                            if (isMuted && v > 0) onToggleMute();
                            onUpdateConfig((prev) => ({
                              ...prev,
                              bgm: { ...prev.bgm, volume: v },
                            }));
                            revealHud();
                          }}
                        />
                      </div>
                    </div>

                    <div className="font-mono tabular-nums text-xs sm:text-sm text-white/95 whitespace-nowrap pl-1">
                      <span>{formatTimecode(currentTime)}</span>
                      <span className="text-white/40 mx-1">/</span>
                      <span className="text-white/60">{formatTimecode(programDuration)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="hidden md:inline text-[11px] text-white/45 font-mono">
                      Space: Phát/Dừng · F / Esc: Thoát
                    </span>
                    <button
                      id="fullscreen-exit-btn"
                      type="button"
                      onClick={exitFullscreen}
                      title="Thu nhỏ về trình dựng (F / Esc)"
                      className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 active:scale-[0.95] text-white flex items-center justify-center transition-[transform,background-color] duration-150"
                    >
                      <Minimize2 className="w-4 h-4" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Band 3: Compact 42px Centered Frosted Transport Bar (Single Clean Pill Row) */}
      <div className="h-[42px] px-3 bg-[#111114]/92 border-t border-white/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] flex items-center justify-center select-none shrink-0 overflow-x-auto no-scrollbar">
        <div className="h-8 px-2 rounded-full apple-glass shadow-apple-pill flex items-center flex-nowrap gap-1.5 whitespace-nowrap">
          <button
            id="transport-jump-start"
            type="button"
            onClick={() => onSeek(0)}
            title="Về đầu video"
            className="w-6 h-6 rounded-full hover:bg-white/[0.09] active:scale-[0.94] flex items-center justify-center text-white/75 hover:text-white transition-[transform,background-color,color] duration-150 shrink-0"
          >
            <SkipBack className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>

          <button
            id="transport-prev-frame"
            type="button"
            onClick={() => onStepFrame(-1)}
            title="Lùi 1 frame (←)"
            className="w-6 h-6 rounded-full hover:bg-white/[0.09] active:scale-[0.94] flex items-center justify-center text-white/75 hover:text-white transition-[transform,background-color,color] duration-150 shrink-0"
          >
            <StepBack className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>

          <button
            id="transport-play-pause"
            type="button"
            onClick={onTogglePlay}
            title="Phát / Tạm dừng (Space)"
            className={`w-7 h-7 rounded-full active:scale-[0.94] flex items-center justify-center shadow-apple-sm transition-[transform,background-color,color] duration-150 shrink-0 ${
              isPlaying
                ? 'bg-[#0A84FF] hover:bg-[#2094FF] text-white'
                : 'bg-white hover:bg-white/92 text-black'
            }`}
          >
            {isPlaying ? (
              <Pause className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
            )}
          </button>

          <button
            id="transport-next-frame"
            type="button"
            onClick={() => onStepFrame(1)}
            title="Tiến 1 frame (→)"
            className="w-6 h-6 rounded-full hover:bg-white/[0.09] active:scale-[0.94] flex items-center justify-center text-white/75 hover:text-white transition-[transform,background-color,color] duration-150 shrink-0"
          >
            <StepForward className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>

          <div className="w-px h-3.5 bg-white/[0.12] shrink-0" />

          <div className="px-1 font-mono tabular-nums text-[11px] text-white/95 flex items-center gap-1 shrink-0">
            <span className="font-semibold text-white">{formatTimecode(currentTime)}</span>
            <span className="text-white/30">/</span>
            <span className="text-[rgba(235,235,245,0.55)]">{formatTimecode(programDuration)}</span>
          </div>

          <div className="hidden sm:block w-px h-3.5 bg-white/[0.12] shrink-0" />

          <div className="hidden sm:flex items-center gap-1.5 shrink-0">
            <button
              id="transport-mute-btn"
              type="button"
              onClick={onToggleMute}
              title={isMuted ? 'Bật âm thanh (M)' : 'Tắt tiếng (M)'}
              className="w-6 h-6 rounded-full hover:bg-white/[0.08] active:scale-[0.94] flex items-center justify-center text-white/75 hover:text-white transition-[transform,background-color,color] duration-150 shrink-0"
            >
              {isMuted || config.bgm.volume <= 0.01 ? (
                <VolumeX className="w-3.5 h-3.5 text-[#FF453A]" strokeWidth={1.75} />
              ) : config.bgm.volume < 0.5 ? (
                <Volume1 className="w-3.5 h-3.5" strokeWidth={1.75} />
              ) : (
                <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
            </button>

            <div className="w-16 md:w-20">
              <AppleSlider
                ariaLabel="Âm lượng BGM (0%–200%)"
                min={0}
                max={2}
                step={0.05}
                defaultValue={1}
                value={isMuted ? 0 : config.bgm.volume}
                onChange={(v) => {
                  if (isMuted && v > 0) onToggleMute();
                  onUpdateConfig((prev) => ({
                    ...prev,
                    bgm: { ...prev.bgm, volume: v },
                  }));
                }}
              />
            </div>

            <span className="text-[10.5px] font-mono tabular-nums text-[rgba(235,235,245,0.56)] w-8 text-right">
              {isMuted ? '0%' : `${Math.round(config.bgm.volume * 100)}%`}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
