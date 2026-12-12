'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Crop,
  Crosshair,
  Eye,
  EyeOff,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  StepBack,
  StepForward,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  ASPECT_RATIO_OPTIONS,
  AspectRatioPreset,
  ProjectConfig,
  computeCenteredCropForRatio,
  getAspectRatioValue,
  getOutputDimensions,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import { computeActiveBarRect } from '../../../shared/overlay-engine';
import {
  PreviewMediaSources,
  computePreviewCanvasSize,
  renderLiveCompositePreview,
  renderStep1CleanMediaPreview,
  renderStep2LocatorPreview,
  renderStep3ComparisonFrame,
} from '@/lib/canvas-preview';
import { formatTimecode } from '@/lib/audio-utils';
import { CropWorkspaceTarget, WorkflowStep } from '@/lib/studio-types';

export interface FullscreenController {
  toggle: () => void;
  enter: () => void;
  exit: () => void;
}

interface CenterPlayerProps {
  config: ProjectConfig;
  activeStep: WorkflowStep;
  allControlsMode: boolean;
  currentTime: number;
  programDuration: number;
  isPlaying: boolean;
  isMuted: boolean;
  isFullscreen: boolean;
  mediaFrameTick?: number;
  mediaSources: PreviewMediaSources;
  onFullscreenChange: (active: boolean) => void;
  onRegisterFullscreenController?: (controller: FullscreenController | null) => void;
  onTogglePlay: () => void;
  onToggleMute: () => void;
  onSeek: (time: number) => void;
  onStepFrame: (deltaFrames: number) => void;
  onStepChange: (step: WorkflowStep) => void;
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

const HUD_AUTO_HIDE_MS = 2500;

export default function CenterPlayer({
  config,
  activeStep,
  allControlsMode,
  currentTime,
  programDuration,
  isPlaying,
  isMuted,
  isFullscreen,
  mediaFrameTick = 0,
  mediaSources,
  onFullscreenChange,
  onRegisterFullscreenController,
  onTogglePlay,
  onToggleMute,
  onSeek,
  onStepFrame,
  onStepChange,
  onOpenCropWorkspace,
  onUpdateConfig,
}: CenterPlayerProps) {
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrubTrackRef = useRef<HTMLDivElement | null>(null);

  const enteredNativeFullscreenRef = useRef<boolean>(false);
  const hudHideTimerRef = useRef<number | null>(null);
  const isScrubbingRef = useRef<boolean>(false);

  const [showSeamGuide, setShowSeamGuide] = useState(true);
  const [peekOriginal, setPeekOriginal] = useState(false);
  const [isDraggingBar, setIsDraggingBar] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [isScrubbingFs, setIsScrubbingFs] = useState(false);
  const [fsViewport, setFsViewport] = useState<{ w: number; h: number; dpr: number }>({
    w: 1280,
    h: 720,
    dpr: 1,
  });

  const [stripPanState, setStripPanState] = useState<{
    startClientX: number;
    startClientY: number;
    origOffsetX: number;
    origOffsetY: number;
  } | null>(null);

  const outputDims = getOutputDimensions(config.render);
  const outputRatio = outputDims.width / Math.max(1, outputDims.height);
  const effectiveStep = allControlsMode ? 4 : activeStep;

  // Compute crisp canvas pixel dimensions (HiDPI viewport-fitted in Fullscreen, 880px max-edge in Studio)
  const normalPreviewSize = computePreviewCanvasSize(config, 880);

  const fullscreenDimensions = (() => {
    const vpW = Math.max(320, fsViewport.w);
    const vpH = Math.max(240, fsViewport.h);

    // Exact aspect-preserving CSS display size filling the fullscreen viewport
    let cssW = vpW;
    let cssH = cssW / outputRatio;
    if (cssH > vpH) {
      cssH = vpH;
      cssW = cssH * outputRatio;
    }

    // Crisp HiDPI backing resolution (up to 2160px max edge for razor-sharp Auto-Glow & Lyrics)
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

  // ================= FULLSCREEN API + FIXED-VIEWPORT FALLBACK =================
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

    // Attempt native Fullscreen API synchronously in user gesture; seamlessly keeps fixed inset-0 fallback on iOS/mobile
    const el = stageContainerRef.current as FullscreenElement | null;
    if (!el) return;
    try {
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (typeof req === 'function') {
        const maybePromise = req.call(el);
        if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
          (maybePromise as Promise<void>).catch(() => {
            // Fallback fixed-viewport overlay is already active — zero interruption
          });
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

  // Register imperative controller so VibeEditorStudio's F / Esc shortcuts invoke requestFullscreen inside user gesture
  useEffect(() => {
    if (!onRegisterFullscreenController) return;
    onRegisterFullscreenController({
      toggle: toggleFullscreen,
      enter: enterFullscreen,
      exit: exitFullscreen,
    });
    return () => onRegisterFullscreenController(null);
  }, [enterFullscreen, exitFullscreen, onRegisterFullscreenController, toggleFullscreen]);

  // Sync native OS fullscreen exit (e.g. pressing Esc in Chrome/Firefox/Safari)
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

  // Keep viewport size updated on window resize / mobile orientation flip during fullscreen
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

  // Manage auto-hide timer whenever playback state or fullscreen state changes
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

  // ================= LIVE CANVAS RENDER (SINGLE STUDIO CANVAS & CRISP FULLSCREEN) =================
  useEffect(() => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;

    if (canvas.width !== renderSize.width || canvas.height !== renderSize.height) {
      canvas.width = renderSize.width;
      canvas.height = renderSize.height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // In Fullscreen Mode, ALWAYS render the full live composite with Luminous Auto-Glow & all lyric layers
    if (isFullscreen) {
      renderLiveCompositePreview(
        ctx,
        renderSize.width,
        renderSize.height,
        currentTime,
        config,
        mediaSources
      );
      return;
    }

    if (effectiveStep === 1) {
      renderStep1CleanMediaPreview(
        ctx,
        renderSize.width,
        renderSize.height,
        currentTime,
        config,
        mediaSources
      );
    } else if (effectiveStep === 2) {
      renderStep2LocatorPreview(
        ctx,
        renderSize.width,
        renderSize.height,
        currentTime,
        config,
        mediaSources
      );
    } else if (effectiveStep === 3) {
      renderStep3ComparisonFrame(
        ctx,
        renderSize.width,
        renderSize.height,
        isPlaying ? currentTime : config.activeBar.video2StartTime,
        config,
        mediaSources,
        peekOriginal ? 'original' : 'spliced',
        showSeamGuide
      );
    } else {
      renderLiveCompositePreview(
        ctx,
        renderSize.width,
        renderSize.height,
        currentTime,
        config,
        mediaSources
      );
    }
  }, [
    config,
    currentTime,
    effectiveStep,
    isFullscreen,
    isPlaying,
    mediaFrameTick,
    mediaSources,
    peekOriginal,
    renderSize.height,
    renderSize.width,
    showSeamGuide,
  ]);

  // Step 2: Vertical drag handler for the 6.58:1 strip on the single preview canvas
  const updateBarYFromPointer = useCallback(
    (clientY: number) => {
      const canvas = mainCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.height <= 0) return;

      const barRect = computeActiveBarRect(
        normalPreviewSize.width,
        normalPreviewSize.height,
        config.activeBar
      );
      const barNormH = barRect.height / normalPreviewSize.height;
      const pointerNorm = (clientY - rect.top) / rect.height;
      const newTopNorm = clamp(pointerNorm - barNormH / 2, 0, Math.max(0, 1 - barNormH));

      onUpdateConfig((prev) => ({
        ...prev,
        activeBar: {
          ...prev.activeBar,
          yNormalized: Number(newTopNorm.toFixed(4)),
          alignmentConfirmed: false,
        },
      }));
    },
    [config.activeBar, normalPreviewSize.height, normalPreviewSize.width, onUpdateConfig]
  );

  useEffect(() => {
    if (!isDraggingBar) return;
    const onMove = (e: PointerEvent) => updateBarYFromPointer(e.clientY);
    const onUp = () => setIsDraggingBar(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [isDraggingBar, updateBarYFromPointer]);

  // Step 3: Direct drag-to-pan on the single preview canvas for Video 02 ±X / ±Y alignment
  useEffect(() => {
    if (!stripPanState) return;
    const onMove = (e: PointerEvent) => {
      const canvas = mainCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0) return;

      const pxTo1080 = 1080 / rect.width;
      const dx = (e.clientX - stripPanState.startClientX) * pxTo1080;
      const dy = (e.clientY - stripPanState.startClientY) * pxTo1080;

      onUpdateConfig((prev) => ({
        ...prev,
        activeBar: {
          ...prev.activeBar,
          video2OffsetX: Number((stripPanState.origOffsetX + dx).toFixed(1)),
          video2OffsetY: Number((stripPanState.origOffsetY + dy).toFixed(1)),
          alignmentConfirmed: false,
        },
      }));
    };
    const onUp = () => setStripPanState(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [onUpdateConfig, stripPanState]);

  // Fullscreen live scrub bar drag handler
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

  const handleAspectPresetChange = (preset: AspectRatioPreset) => {
    onUpdateConfig((prev) => {
      const nextRender = { ...prev.render, aspectRatioPreset: preset };
      const ratio = getAspectRatioValue(nextRender);
      const v1Crop = computeCenteredCropForRatio(
        prev.video01.sourceWidth,
        prev.video01.sourceHeight,
        ratio
      );
      const v2Crop = computeCenteredCropForRatio(
        prev.video02.sourceWidth,
        prev.video02.sourceHeight,
        ratio
      );
      return {
        ...prev,
        render: nextRender,
        video01: { ...prev.video01, crop: v1Crop },
        video02: { ...prev.video02, crop: v2Crop },
      };
    });
  };

  const nudgeVideo2Offset = (dx: number, dy: number) => {
    onUpdateConfig((prev) => ({
      ...prev,
      activeBar: {
        ...prev.activeBar,
        video2OffsetX: Number((prev.activeBar.video2OffsetX + dx).toFixed(1)),
        video2OffsetY: Number((prev.activeBar.video2OffsetY + dy).toFixed(1)),
        alignmentConfirmed: false,
      },
    }));
  };

  const progressPct = clamp(
    (currentTime / Math.max(0.1, programDuration)) * 100,
    0,
    100
  );

  return (
    <section
      id="studio-center-player"
      className="flex-1 min-w-0 bg-studio-bg flex flex-col justify-between overflow-hidden"
    >
      {/* Context Banner */}
      <div className="h-8 sm:h-9 px-2.5 sm:px-3 border-b border-studio-border bg-studio-panel/60 flex items-center justify-between gap-2 text-xs shrink-0">
        <div className="flex items-center gap-2 truncate">
          {effectiveStep === 1 && (
            <>
              <span className="px-1.5 py-0.5 rounded bg-studio-cyan/15 text-studio-cyan font-semibold text-[10px]">
                B1 · Media
              </span>
              <span className="text-slate-300 truncate text-[11px] sm:text-xs">
                Khung xem chính Video 01 & nhạc nền BGM
              </span>
            </>
          )}
          {effectiveStep === 2 && (
            <>
              <span className="px-1.5 py-0.5 rounded bg-studio-cyan/15 text-studio-cyan font-semibold text-[10px]">
                B2 · Khung 6.58
              </span>
              <span className="text-slate-200 truncate text-[11px] sm:text-xs">
                Kéo dọc dải sáng <strong>6.58:1</strong> vào vị trí thanh bài hát
              </span>
            </>
          )}
          {effectiveStep === 3 && (
            <>
              <span className="px-1.5 py-0.5 rounded bg-studio-spotify/20 text-studio-spotify font-semibold text-[10px]">
                B3 · Căn Video 02
              </span>
              <span className="text-slate-200 truncate text-[11px] sm:text-xs">
                Kéo trực tiếp trên khung xem để căn khớp dải 6.58:1 (ΔX={config.activeBar.video2OffsetX}, ΔY={config.activeBar.video2OffsetY})
              </span>
            </>
          )}
          {effectiveStep === 4 && (
            <>
              <span className="px-1.5 py-0.5 rounded bg-studio-crimson/20 text-rose-300 font-semibold text-[10px]">
                {allControlsMode ? 'Tất cả' : 'B4 · Lyrics'}
              </span>
              <span className="text-slate-200 truncate text-[11px] sm:text-xs">
                Xem trước trực tiếp Multi-Lane Lyrics & Auto-Glow
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {(effectiveStep === 1 || effectiveStep === 2 || effectiveStep === 3) && (
            <button
              id="open-crop-viewport-btn"
              type="button"
              onClick={() =>
                onOpenCropWorkspace(
                  effectiveStep === 3
                    ? 'video02'
                    : effectiveStep === 2
                      ? 'strip'
                      : 'video01'
                )
              }
              className="h-6 px-2.5 rounded text-[11px] font-medium flex items-center gap-1 bg-studio-surface hover:bg-studio-elevated text-studio-cyan border border-studio-cyan/40 transition-colors"
            >
              <Crop className="w-3 h-3" />
              <span className="hidden sm:inline">Chỉnh vùng cắt / Viewport</span>
              <span className="sm:hidden">Viewport</span>
            </button>
          )}

          {effectiveStep === 2 && (
            <button
              id="snap-activate-at-btn"
              type="button"
              onClick={() =>
                onUpdateConfig((prev) => ({
                  ...prev,
                  activeBar: {
                    ...prev.activeBar,
                    activateAt: Number(currentTime.toFixed(2)),
                  },
                }))
              }
              className="h-6 px-2 rounded bg-studio-cyan text-slate-950 font-semibold text-[11px] flex items-center gap-1 hover:bg-[#2be4e5]"
            >
              <Crosshair className="w-3 h-3" />
              <span>Mốc Blur ({currentTime.toFixed(2)}s)</span>
            </button>
          )}

          {effectiveStep === 3 && (
            <>
              <button
                type="button"
                onPointerDown={() => setPeekOriginal(true)}
                onPointerUp={() => setPeekOriginal(false)}
                onPointerLeave={() => setPeekOriginal(false)}
                className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-200 select-none"
              >
                {peekOriginal ? 'Đang xem gốc' : 'Giữ xem gốc'}
              </button>
              <button
                type="button"
                onClick={() => setShowSeamGuide((v) => !v)}
                className="h-6 px-2 rounded bg-studio-surface border border-studio-border text-[11px] text-slate-200 flex items-center gap-1 hover:bg-studio-elevated"
              >
                {showSeamGuide ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
              </button>
            </>
          )}

          {/* Fullscreen Toggle Button in Preview Toolbar */}
          <button
            id="preview-fullscreen-btn"
            type="button"
            onClick={toggleFullscreen}
            title="Toàn màn hình (F)"
            className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border hover:border-studio-cyan/60 text-[11px] text-slate-200 hover:text-studio-cyan flex items-center gap-1 transition-colors"
          >
            <Maximize2 className="w-3 h-3" />
            <span className="hidden lg:inline">Toàn màn hình</span>
          </button>
        </div>
      </div>

      {/* Single Clean Preview Canvas Stage (Seamlessly promotes to Fullscreen without remounting or resetting playhead) */}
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
            : 'flex-1 min-h-0 flex flex-col items-center justify-center p-2 sm:p-3 gap-2 overflow-hidden relative'
        }
      >
        <div
          className={
            isFullscreen
              ? 'relative flex items-center justify-center w-full h-full'
              : 'relative inline-flex items-center justify-center max-w-full max-h-full min-h-0'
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
                : undefined
            }
            onClick={() => {
              if (isFullscreen) {
                onTogglePlay();
                revealHud();
              }
            }}
            onPointerDown={(e) => {
              if (isFullscreen) return;
              if (effectiveStep === 2) {
                setIsDraggingBar(true);
                updateBarYFromPointer(e.clientY);
              } else if (effectiveStep === 3) {
                setStripPanState({
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origOffsetX: config.activeBar.video2OffsetX,
                  origOffsetY: config.activeBar.video2OffsetY,
                });
              }
            }}
            className={
              isFullscreen
                ? 'bg-black block shrink-0'
                : `max-w-full max-h-[28vh] md:max-h-[calc(100vh-395px)] rounded-lg border border-studio-border shadow-2xl bg-black object-contain ${
                    effectiveStep === 2
                      ? 'cursor-ns-resize touch-none'
                      : effectiveStep === 3
                        ? 'cursor-move touch-none'
                        : ''
                  }`
            }
          />

          {!isFullscreen && effectiveStep === 2 && (
            <div className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded bg-slate-950/85 border border-studio-cyan/50 text-[10px] sm:text-[11px] font-mono text-studio-cyan shadow">
              Khung 6.58:1 · Y = {(config.activeBar.yNormalized * 100).toFixed(1)}%
            </div>
          )}

          {!isFullscreen && effectiveStep === 3 && (
            <div className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded bg-slate-950/85 border border-studio-spotify/50 text-[10px] sm:text-[11px] font-mono text-studio-spotify shadow">
              {peekOriginal
                ? 'Video 01 gốc'
                : `Đang ghép Video 02 · ΔX=${config.activeBar.video2OffsetX}px · ΔY=${config.activeBar.video2OffsetY}px`}
            </div>
          )}
        </div>

        {/* Step 3 Compact Precision Bar Underneath Single Preview (hidden in Fullscreen) */}
        {!isFullscreen && effectiveStep === 3 && (
          <div className="w-full max-w-2xl bg-studio-panel border border-studio-border rounded-lg px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-1.5 shrink-0">
            <div className="flex items-center gap-1 flex-wrap">
              <button
                id="nudge-left-btn"
                type="button"
                onClick={() => nudgeVideo2Offset(-1, 0)}
                className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] font-mono text-white flex items-center gap-0.5"
              >
                <ArrowLeft className="w-3 h-3" /> -X
              </button>
              <button
                id="nudge-right-btn"
                type="button"
                onClick={() => nudgeVideo2Offset(1, 0)}
                className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] font-mono text-white flex items-center gap-0.5"
              >
                +X <ArrowRight className="w-3 h-3" />
              </button>
              <button
                id="nudge-up-btn"
                type="button"
                onClick={() => nudgeVideo2Offset(0, -1)}
                className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] font-mono text-white flex items-center gap-0.5"
              >
                <ArrowUp className="w-3 h-3" /> -Y
              </button>
              <button
                id="nudge-down-btn"
                type="button"
                onClick={() => nudgeVideo2Offset(0, 1)}
                className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] font-mono text-white flex items-center gap-0.5"
              >
                +Y <ArrowDown className="w-3 h-3" />
              </button>
              <button
                id="nudge-reset-btn"
                type="button"
                onClick={() =>
                  onUpdateConfig((prev) => ({
                    ...prev,
                    activeBar: {
                      ...prev.activeBar,
                      video2OffsetX: 0,
                      video2OffsetY: 0,
                    },
                  }))
                }
                className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-300 flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            </div>

            <button
              id="confirm-step3-alignment-btn"
              type="button"
              onClick={() => {
                onUpdateConfig((prev) => ({
                  ...prev,
                  activeBar: {
                    ...prev.activeBar,
                    alignmentConfirmed: true,
                  },
                }));
                onStepChange(4);
              }}
              className="h-6 px-3 rounded-md bg-studio-spotify hover:bg-[#22d462] text-slate-950 font-bold text-[11px] flex items-center gap-1 shadow-sm transition-colors"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Xác nhận khớp → Lyrics</span>
            </button>
          </div>
        )}

        {/* ================= FULLSCREEN AUTO-HIDING FLOATING HUD ================= */}
        {isFullscreen && (
          <>
            {/* Top Subtle Header Bar */}
            <div
              onClick={(e) => e.stopPropagation()}
              className={`absolute inset-x-0 top-0 z-20 px-4 sm:px-7 pt-4 pb-10 bg-gradient-to-b from-black/80 via-black/35 to-transparent flex items-center justify-between gap-3 transition-all duration-300 ${
                hudVisible
                  ? 'opacity-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 -translate-y-2 pointer-events-none'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-xs sm:text-sm font-semibold text-white truncate drop-shadow">
                  {config.projectName || 'Vibe Editor'}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] font-mono text-slate-200 shrink-0 backdrop-blur-sm">
                  {config.render.resolution.toUpperCase()} · {config.render.fps}fps
                </span>
              </div>

              <button
                id="fullscreen-top-exit-btn"
                type="button"
                onClick={exitFullscreen}
                title="Thoát toàn màn hình (Esc)"
                className="h-8 px-3 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 backdrop-blur-sm transition-colors shrink-0"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Thoát (Esc)</span>
              </button>
            </div>

            {/* Floating Bottom Playback HUD */}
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
              className={`absolute inset-x-0 bottom-0 z-20 px-4 sm:px-8 pb-5 sm:pb-7 pt-14 bg-gradient-to-t from-black/92 via-black/60 to-transparent transition-all duration-300 ${
                hudVisible
                  ? 'opacity-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 translate-y-3 pointer-events-none'
              }`}
            >
              <div className="max-w-4xl mx-auto space-y-3">
                {/* Interactive Live Timeline Scrub Bar */}
                <div
                  ref={scrubTrackRef}
                  id="fullscreen-scrub-bar"
                  role="slider"
                  aria-label="Thanh thời gian phát"
                  aria-valuemin={0}
                  aria-valuemax={Number(programDuration.toFixed(2))}
                  aria-valuenow={Number(currentTime.toFixed(2))}
                  tabIndex={0}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    isScrubbingRef.current = true;
                    setIsScrubbingFs(true);
                    clearHudTimer();
                    setHudVisible(true);
                    seekFromScrubClientX(e.clientX);
                  }}
                  className="group relative h-5 flex items-center cursor-pointer touch-none"
                >
                  <div className="w-full h-1.5 group-hover:h-2 rounded-full bg-white/25 overflow-hidden transition-all">
                    <div
                      style={{ width: `${progressPct}%` }}
                      className="h-full bg-studio-cyan rounded-full shadow-[0_0_10px_rgba(0,210,211,0.75)]"
                    />
                  </div>
                  <div
                    style={{ left: `${progressPct}%` }}
                    className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white border-2 border-studio-cyan shadow-md transition-transform ${
                      isScrubbingFs ? 'scale-125' : 'scale-95 group-hover:scale-115'
                    }`}
                  />
                </div>

                {/* Controls Row */}
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                    {/* Play / Pause */}
                    <button
                      id="fullscreen-play-pause-btn"
                      type="button"
                      onClick={() => {
                        onTogglePlay();
                        revealHud();
                      }}
                      title="Phát / Tạm dừng (Space)"
                      className="w-10 h-10 rounded-full bg-white hover:bg-studio-cyan text-slate-950 flex items-center justify-center shadow-lg transition-colors shrink-0"
                    >
                      {isPlaying ? (
                        <Pause className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      )}
                    </button>

                    {/* Jump to Start */}
                    <button
                      type="button"
                      onClick={() => {
                        onSeek(0);
                        revealHud();
                      }}
                      title="Về đầu video"
                      className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors shrink-0"
                    >
                      <SkipBack className="w-3.5 h-3.5" />
                    </button>

                    {/* Mute / Volume */}
                    <div className="flex items-center gap-1.5">
                      <button
                        id="fullscreen-mute-btn"
                        type="button"
                        onClick={() => {
                          onToggleMute();
                          revealHud();
                        }}
                        title={isMuted ? 'Bật âm thanh' : 'Tắt tiếng'}
                        className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors shrink-0"
                      >
                        {isMuted || config.bgm.volume <= 0.01 ? (
                          <VolumeX className="w-4 h-4 text-rose-300" />
                        ) : config.bgm.volume < 0.5 ? (
                          <Volume1 className="w-4 h-4" />
                        ) : (
                          <Volume2 className="w-4 h-4" />
                        )}
                      </button>

                      <input
                        aria-label="Âm lượng"
                        type="range"
                        min={0}
                        max={1.5}
                        step={0.05}
                        value={isMuted ? 0 : config.bgm.volume}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (isMuted && v > 0) onToggleMute();
                          onUpdateConfig((prev) => ({
                            ...prev,
                            bgm: { ...prev.bgm, volume: v },
                          }));
                          revealHud();
                        }}
                        className="hidden sm:block w-20 studio-slider"
                      />
                    </div>

                    {/* Live Timestamp */}
                    <div className="font-mono text-xs sm:text-sm text-white/95 whitespace-nowrap pl-1">
                      <span>{formatTimecode(currentTime)}</span>
                      <span className="text-white/40 mx-1">/</span>
                      <span className="text-white/65">{formatTimecode(programDuration)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="hidden md:inline text-[11px] text-white/50 font-mono">
                      Space: Phát/Dừng · F / Esc: Thoát
                    </span>
                    <button
                      id="fullscreen-exit-btn"
                      type="button"
                      onClick={exitFullscreen}
                      title="Thoát toàn màn hình (Esc)"
                      className="h-9 px-3.5 rounded-full bg-white/15 hover:bg-white/25 border border-white/15 text-xs font-semibold text-white flex items-center gap-1.5 backdrop-blur-sm transition-colors"
                    >
                      <Minimize2 className="w-3.5 h-3.5" />
                      <span>Thu nhỏ</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Bottom Transport Controls Bar */}
      <div className="h-10 px-2 sm:px-3 bg-studio-panel border-t border-studio-border flex items-center justify-between gap-1 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <div className="font-mono text-[11px] sm:text-xs bg-studio-bg border border-studio-border rounded px-1.5 sm:px-2 py-0.5 flex items-center gap-1 whitespace-nowrap">
            <span className="text-studio-cyan font-semibold">
              {formatTimecode(currentTime)}
            </span>
            <span className="hidden sm:inline text-slate-500">/</span>
            <span className="hidden sm:inline text-slate-400">
              {formatTimecode(programDuration)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onSeek(config.activeBar.activateAt)}
            title="Nhảy tới mốc bung Blur & Video 02"
            className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-300 hidden md:flex items-center gap-1"
          >
            <span>Blur:</span>
            <span className="font-mono text-studio-spotify">
              {config.activeBar.activateAt.toFixed(2)}s
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            id="transport-jump-start"
            type="button"
            onClick={() => onSeek(0)}
            title="Về đầu video"
            className="w-7 h-7 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border flex items-center justify-center text-slate-200"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>

          <button
            id="transport-prev-frame"
            type="button"
            onClick={() => onStepFrame(-1)}
            title="Lùi 1 frame (←)"
            className="w-7 h-7 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border flex items-center justify-center text-slate-200"
          >
            <StepBack className="w-3.5 h-3.5" />
          </button>

          <button
            id="transport-play-pause"
            type="button"
            onClick={onTogglePlay}
            title="Phát / Tạm dừng (Space)"
            className="w-8 h-7 rounded-md bg-studio-cyan hover:bg-[#2be4e5] text-slate-950 flex items-center justify-center shadow-sm transition-colors"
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
            className="w-7 h-7 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border flex items-center justify-center text-slate-200"
          >
            <StepForward className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <select
            id="aspect-ratio-select"
            aria-label="Tỉ lệ khung hình"
            value={config.render.aspectRatioPreset}
            onChange={(e) => handleAspectPresetChange(e.target.value as AspectRatioPreset)}
            className="h-7 max-w-[92px] sm:max-w-[138px] rounded bg-studio-surface border border-studio-border px-1 sm:px-1.5 text-[11px] sm:text-xs text-slate-200 focus:outline-none focus:border-studio-cyan"
          >
            {ASPECT_RATIO_OPTIONS.map((opt) => (
              <option key={opt.preset} value={opt.preset}>
                Tỉ lệ {opt.label}
              </option>
            ))}
          </select>

          <button
            id="transport-fullscreen-btn"
            type="button"
            onClick={toggleFullscreen}
            title="Toàn màn hình (F)"
            className="w-7 h-7 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border hover:border-studio-cyan/60 flex items-center justify-center text-slate-200 hover:text-studio-cyan transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>

          <span className="hidden 2xl:inline-flex items-center px-2 py-0.5 rounded bg-studio-bg border border-studio-border text-[11px] font-mono text-slate-300 whitespace-nowrap">
            {outputDims.width}×{outputDims.height} · {config.render.fps}fps
          </span>
        </div>
      </div>
    </section>
  );
}
