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
  Move,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  StepBack,
  StepForward,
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
import { WorkflowStep } from '@/lib/studio-types';

interface CenterPlayerProps {
  config: ProjectConfig;
  activeStep: WorkflowStep;
  allControlsMode: boolean;
  currentTime: number;
  programDuration: number;
  isPlaying: boolean;
  directCropMode: boolean;
  onToggleDirectCropMode: () => void;
  mediaSources: PreviewMediaSources;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onStepFrame: (deltaFrames: number) => void;
  onStepChange: (step: WorkflowStep) => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

export default function CenterPlayer({
  config,
  activeStep,
  allControlsMode,
  currentTime,
  programDuration,
  isPlaying,
  directCropMode,
  onToggleDirectCropMode,
  mediaSources,
  onTogglePlay,
  onSeek,
  onStepFrame,
  onStepChange,
  onUpdateConfig,
}: CenterPlayerProps) {
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const compareLeftRef = useRef<HTMLCanvasElement | null>(null);
  const compareRightRef = useRef<HTMLCanvasElement | null>(null);

  const [showSeamGuide, setShowSeamGuide] = useState(true);
  const [isDraggingBar, setIsDraggingBar] = useState(false);

  // Step 3: Direct drag-to-pan on the 6.58:1 strip in Image 2
  const [stripPanState, setStripPanState] = useState<{
    startClientX: number;
    startClientY: number;
    origOffsetX: number;
    origOffsetY: number;
  } | null>(null);

  const [cropDragState, setCropDragState] = useState<{
    mode: 'move' | 'resize';
    startClientX: number;
    startClientY: number;
    initialCrop: ProjectConfig['video01']['crop'];
  } | null>(null);
  const cropStageRef = useRef<HTMLDivElement | null>(null);

  const previewSize = computePreviewCanvasSize(config, 880);
  const outputDims = getOutputDimensions(config.render);
  const effectiveStep = allControlsMode ? 4 : activeStep;

  useEffect(() => {
    if (effectiveStep === 3) {
      const leftCanvas = compareLeftRef.current;
      const rightCanvas = compareRightRef.current;
      const compareSize = computePreviewCanvasSize(config, 640);

      if (leftCanvas) {
        if (
          leftCanvas.width !== compareSize.width ||
          leftCanvas.height !== compareSize.height
        ) {
          leftCanvas.width = compareSize.width;
          leftCanvas.height = compareSize.height;
        }
        const lCtx = leftCanvas.getContext('2d');
        if (lCtx) {
          renderStep3ComparisonFrame(
            lCtx,
            compareSize.width,
            compareSize.height,
            config.activeBar.video2StartTime,
            config,
            mediaSources,
            'original',
            showSeamGuide
          );
        }
      }

      if (rightCanvas) {
        if (
          rightCanvas.width !== compareSize.width ||
          rightCanvas.height !== compareSize.height
        ) {
          rightCanvas.width = compareSize.width;
          rightCanvas.height = compareSize.height;
        }
        const rCtx = rightCanvas.getContext('2d');
        if (rCtx) {
          renderStep3ComparisonFrame(
            rCtx,
            compareSize.width,
            compareSize.height,
            isPlaying ? currentTime : config.activeBar.video2StartTime,
            config,
            mediaSources,
            'spliced',
            showSeamGuide
          );
        }
      }
      return;
    }

    const canvas = mainCanvasRef.current;
    if (!canvas) return;

    if (effectiveStep === 1 && directCropMode) {
      const sw = config.video01.sourceWidth || 1080;
      const sh = config.video01.sourceHeight || 1920;
      const ratio = sw / sh;
      const cw = ratio >= 1 ? 720 : Math.round(720 * ratio);
      const ch = ratio >= 1 ? Math.round(720 / ratio) : 720;
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, cw, ch);
      if (mediaSources.hasVideo01 && mediaSources.video01El && mediaSources.video01El.readyState >= 2) {
        ctx.drawImage(mediaSources.video01El, 0, 0, cw, ch);
      } else {
        renderStep1CleanMediaPreview(
          ctx,
          cw,
          ch,
          currentTime,
          {
            ...config,
            video01: {
              ...config.video01,
              crop: { x: 0, y: 0, width: sw, height: sh },
            },
          },
          mediaSources
        );
      }
      return;
    }

    if (
      canvas.width !== previewSize.width ||
      canvas.height !== previewSize.height
    ) {
      canvas.width = previewSize.width;
      canvas.height = previewSize.height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (effectiveStep === 1) {
      renderStep1CleanMediaPreview(
        ctx,
        previewSize.width,
        previewSize.height,
        currentTime,
        config,
        mediaSources
      );
    } else if (effectiveStep === 2) {
      renderStep2LocatorPreview(
        ctx,
        previewSize.width,
        previewSize.height,
        currentTime,
        config,
        mediaSources
      );
    } else {
      renderLiveCompositePreview(
        ctx,
        previewSize.width,
        previewSize.height,
        currentTime,
        config,
        mediaSources
      );
    }
  }, [
    config,
    currentTime,
    directCropMode,
    effectiveStep,
    isPlaying,
    mediaSources,
    previewSize.height,
    previewSize.width,
    showSeamGuide,
  ]);

  // Step 2: Vertical drag handler for the 6.58:1 window
  const updateBarYFromPointer = useCallback(
    (clientY: number) => {
      const canvas = mainCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.height <= 0) return;

      const barRect = computeActiveBarRect(
        previewSize.width,
        previewSize.height,
        config.activeBar
      );
      const barNormH = barRect.height / previewSize.height;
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
    [config.activeBar, onUpdateConfig, previewSize.height, previewSize.width]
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

  // Step 3: Direct drag-to-pan on the 6.58:1 spliced canvas
  useEffect(() => {
    if (!stripPanState) return;
    const onMove = (e: PointerEvent) => {
      const canvas = compareRightRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0) return;

      // Convert screen pixels to 1080p reference coordinates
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

  // Step 1: Optional Direct Crop box drag/resize pointer tracking
  useEffect(() => {
    if (!cropDragState) return;
    const onMove = (e: PointerEvent) => {
      const stage = cropStageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const sw = config.video01.sourceWidth || 1080;
      const sh = config.video01.sourceHeight || 1920;
      const dxSrc = ((e.clientX - cropDragState.startClientX) / rect.width) * sw;
      const dySrc = ((e.clientY - cropDragState.startClientY) / rect.height) * sh;

      onUpdateConfig((prev) => {
        const init = cropDragState.initialCrop;
        const nextCrop = { ...init };

        if (cropDragState.mode === 'move') {
          nextCrop.x = Math.round(clamp(init.x + dxSrc, 0, Math.max(0, sw - init.width)));
          nextCrop.y = Math.round(clamp(init.y + dySrc, 0, Math.max(0, sh - init.height)));
        } else {
          const lockedRatio =
            prev.render.aspectRatioPreset === 'custom'
              ? null
              : getAspectRatioValue(prev.render);
          let newW = clamp(init.width + dxSrc, 64, sw - init.x);
          let newH = lockedRatio
            ? newW / lockedRatio
            : clamp(init.height + dySrc, 64, sh - init.y);
          if (init.y + newH > sh) {
            newH = sh - init.y;
            if (lockedRatio) newW = newH * lockedRatio;
          }
          nextCrop.width = Math.round(clamp(newW, 64, sw));
          nextCrop.height = Math.round(clamp(newH, 64, sh));
        }

        const v2Sw = prev.video02.sourceWidth || sw;
        const v2Sh = prev.video02.sourceHeight || sh;
        const rx = v2Sw / sw;
        const ry = v2Sh / sh;

        return {
          ...prev,
          video01: { ...prev.video01, crop: nextCrop },
          video02: {
            ...prev.video02,
            crop: {
              x: Math.round(nextCrop.x * rx),
              y: Math.round(nextCrop.y * ry),
              width: Math.round(nextCrop.width * rx),
              height: Math.round(nextCrop.height * ry),
            },
          },
          activeBar: { ...prev.activeBar, alignmentConfirmed: false },
        };
      });
    };

    const onUp = () => setCropDragState(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [
    config.video01.sourceHeight,
    config.video01.sourceWidth,
    cropDragState,
    onUpdateConfig,
  ]);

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

  const sw = config.video01.sourceWidth || 1080;
  const sh = config.video01.sourceHeight || 1920;
  const cropPctLeft = (config.video01.crop.x / sw) * 100;
  const cropPctTop = (config.video01.crop.y / sh) * 100;
  const cropPctWidth = (config.video01.crop.width / sw) * 100;
  const cropPctHeight = (config.video01.crop.height / sh) * 100;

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
                Xem sạch khung nền Video 01 & nhạc BGM (đã ẩn lớp Lyrics để dễ căn tốc độ & độ mờ)
              </span>
            </>
          )}
          {effectiveStep === 2 && (
            <>
              <span className="px-1.5 py-0.5 rounded bg-studio-cyan/15 text-studio-cyan font-semibold text-[10px]">
                B2 · Khung 6.58
              </span>
              <span className="text-slate-200 truncate text-[11px] sm:text-xs">
                Kéo dọc dải sáng <strong>6.58:1</strong> vào thanh bài hát & xem trực tiếp cụm Header ★
              </span>
            </>
          )}
          {effectiveStep === 3 && (
            <>
              <span className="px-1.5 py-0.5 rounded bg-studio-spotify/20 text-studio-spotify font-semibold text-[10px]">
                B3 · Cắt & Căn
              </span>
              <span className="text-slate-200 truncate text-[11px] sm:text-xs">
                Kéo trực tiếp trên Ảnh 2 hoặc bấm ±1px để căn khít dải 6.58:1 của Video 02
              </span>
            </>
          )}
          {effectiveStep === 4 && (
            <>
              <span className="px-1.5 py-0.5 rounded bg-studio-crimson/20 text-rose-300 font-semibold text-[10px]">
                {allControlsMode ? 'Tất cả' : 'B4 · Lyrics'}
              </span>
              <span className="text-slate-200 truncate text-[11px] sm:text-xs">
                Preview chuẩn 4K Skia: Blur + Thanh 6.58:1 + Header ★ + Multi-Lane Luminous Auto-Glow
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {effectiveStep === 1 && (
            <button
              id="toggle-direct-crop-btn"
              type="button"
              onClick={onToggleDirectCropMode}
              className={`h-6 px-2 rounded text-[11px] font-medium flex items-center gap-1 border transition-colors ${
                directCropMode
                  ? 'bg-studio-cyan text-slate-950 border-studio-cyan font-semibold'
                  : 'bg-studio-surface text-slate-300 border-studio-border hover:border-slate-500'
              }`}
            >
              <Crop className="w-3 h-3" />
              <span className="hidden sm:inline">
                {directCropMode ? 'Xong khung Crop' : 'Sửa khung Crop'}
              </span>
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
              <span>Gán mốc Blur ({currentTime.toFixed(2)}s)</span>
            </button>
          )}

          {effectiveStep === 3 && (
            <button
              type="button"
              onClick={() => setShowSeamGuide((v) => !v)}
              className="h-6 px-2 rounded bg-studio-surface border border-studio-border text-[11px] text-slate-200 flex items-center gap-1 hover:bg-studio-elevated"
            >
              {showSeamGuide ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
              <span className="hidden sm:inline">{showSeamGuide ? 'Ẩn viền' : 'Hiện viền'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Canvas Stage */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-2 sm:p-3 overflow-hidden relative">
        {effectiveStep === 3 ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-2 max-w-5xl">
            <div className="flex-1 min-h-0 w-full grid grid-cols-1 md:grid-cols-2 gap-2.5 items-center justify-items-center">
              {/* Image 1: Original Video 01 */}
              <div className="w-full h-full min-h-0 flex flex-col items-center justify-center bg-studio-panel/70 border border-studio-border rounded-lg p-2">
                <div className="w-full flex items-center justify-between gap-2 text-[11px] text-slate-300 mb-1 px-1">
                  <span className="font-semibold text-white truncate">
                    Ảnh 1 · Video 01 gốc (Trước ghép)
                  </span>
                  <span className="font-mono text-studio-cyan whitespace-nowrap shrink-0">
                    t = {config.activeBar.activateAt.toFixed(2)}s
                  </span>
                </div>
                <div className="flex-1 min-h-0 flex items-center justify-center w-full">
                  <canvas
                    ref={compareLeftRef}
                    className="max-w-full max-h-full rounded border border-studio-border shadow-lg object-contain bg-black"
                  />
                </div>
              </div>

              {/* Image 2: Interactive Drag-to-Pan Spliced Video 02 */}
              <div className="w-full h-full min-h-0 flex flex-col items-center justify-center bg-studio-panel/70 border border-studio-spotify/40 rounded-lg p-2">
                <div className="w-full flex items-center justify-between gap-2 text-[11px] text-slate-300 mb-1 px-1">
                  <span className="font-semibold text-studio-spotify truncate flex items-center gap-1">
                    <Move className="w-3 h-3 shrink-0" />
                    Ảnh 2 · Kéo chuột để căn dải 6.58:1
                  </span>
                  <span className="font-mono text-emerald-300 whitespace-nowrap shrink-0">
                    ΔX={config.activeBar.video2OffsetX}px · ΔY={config.activeBar.video2OffsetY}px
                  </span>
                </div>
                <div className="flex-1 min-h-0 flex items-center justify-center w-full">
                  <canvas
                    id="step3-spliced-canvas"
                    ref={compareRightRef}
                    onPointerDown={(e) => {
                      setStripPanState({
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        origOffsetX: config.activeBar.video2OffsetX,
                        origOffsetY: config.activeBar.video2OffsetY,
                      });
                    }}
                    className="max-w-full max-h-full rounded border border-studio-border shadow-lg object-contain bg-black cursor-move touch-none"
                  />
                </div>
              </div>
            </div>

            {/* Micro-offset ±1px Controls & Confirm CTA */}
            <div className="w-full bg-studio-panel border border-studio-border rounded-lg px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 flex-wrap">
                <button
                  id="nudge-left-btn"
                  type="button"
                  onClick={() => nudgeVideo2Offset(-1, 0)}
                  className="h-7 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs font-mono text-white flex items-center gap-1"
                >
                  <ArrowLeft className="w-3 h-3" /> -X
                </button>
                <button
                  id="nudge-right-btn"
                  type="button"
                  onClick={() => nudgeVideo2Offset(1, 0)}
                  className="h-7 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs font-mono text-white flex items-center gap-1"
                >
                  +X <ArrowRight className="w-3 h-3" />
                </button>
                <button
                  id="nudge-up-btn"
                  type="button"
                  onClick={() => nudgeVideo2Offset(0, -1)}
                  className="h-7 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs font-mono text-white flex items-center gap-1"
                >
                  <ArrowUp className="w-3 h-3" /> -Y
                </button>
                <button
                  id="nudge-down-btn"
                  type="button"
                  onClick={() => nudgeVideo2Offset(0, 1)}
                  className="h-7 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs font-mono text-white flex items-center gap-1"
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
                  className="h-7 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-300 flex items-center gap-1"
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
                className="h-7 px-3 rounded-md bg-studio-spotify hover:bg-[#22d462] text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-sm transition-colors"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Xác nhận khớp → Sang Lyrics</span>
              </button>
            </div>
          </div>
        ) : (
          <div
            ref={cropStageRef}
            className="relative inline-flex items-center justify-center max-w-full max-h-full"
          >
            <canvas
              id="studio-preview-canvas"
              ref={mainCanvasRef}
              onPointerDown={(e) => {
                if (effectiveStep === 2) {
                  setIsDraggingBar(true);
                  updateBarYFromPointer(e.clientY);
                }
              }}
              className={`max-w-full max-h-[28vh] md:max-h-[calc(100vh-380px)] rounded-lg border border-studio-border shadow-2xl bg-black object-contain ${
                effectiveStep === 2 ? 'cursor-ns-resize touch-none' : ''
              }`}
            />

            {effectiveStep === 2 && (
              <div className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded bg-slate-950/85 border border-studio-cyan/50 text-[10px] sm:text-[11px] font-mono text-studio-cyan shadow">
                Khung 6.58:1 · Y = {(config.activeBar.yNormalized * 100).toFixed(1)}%
              </div>
            )}

            {effectiveStep === 1 && directCropMode && (
              <div
                style={{
                  left: `${cropPctLeft}%`,
                  top: `${cropPctTop}%`,
                  width: `${cropPctWidth}%`,
                  height: `${cropPctHeight}%`,
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setCropDragState({
                    mode: 'move',
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    initialCrop: { ...config.video01.crop },
                  });
                }}
                className="absolute border-2 border-studio-cyan shadow-[0_0_0_9999px_rgba(0,0,0,0.58)] cursor-move touch-none"
              >
                <div className="absolute -top-6 left-0 px-1.5 py-0.5 rounded bg-studio-cyan text-slate-950 font-mono text-[10px] font-bold whitespace-nowrap">
                  {config.video01.crop.width}×{config.video01.crop.height}px
                </div>
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setCropDragState({
                      mode: 'resize',
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      initialCrop: { ...config.video01.crop },
                    });
                  }}
                  className="absolute -right-2 -bottom-2 w-4 h-4 rounded-sm bg-studio-cyan border-2 border-slate-950 cursor-nwse-resize"
                />
              </div>
            )}
          </div>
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

          <span className="hidden 2xl:inline-flex items-center px-2 py-0.5 rounded bg-studio-bg border border-studio-border text-[11px] font-mono text-slate-300 whitespace-nowrap">
            {outputDims.width}×{outputDims.height} · {config.render.fps}fps
          </span>
        </div>
      </div>
    </section>
  );
}
