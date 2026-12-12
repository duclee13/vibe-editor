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
import { CropWorkspaceTarget, WorkflowStep } from '@/lib/studio-types';

interface CenterPlayerProps {
  config: ProjectConfig;
  activeStep: WorkflowStep;
  allControlsMode: boolean;
  currentTime: number;
  programDuration: number;
  isPlaying: boolean;
  mediaSources: PreviewMediaSources;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onStepFrame: (deltaFrames: number) => void;
  onStepChange: (step: WorkflowStep) => void;
  onOpenCropWorkspace: (target: CropWorkspaceTarget) => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

export default function CenterPlayer({
  config,
  activeStep,
  allControlsMode,
  currentTime,
  programDuration,
  isPlaying,
  mediaSources,
  onTogglePlay,
  onSeek,
  onStepFrame,
  onStepChange,
  onOpenCropWorkspace,
  onUpdateConfig,
}: CenterPlayerProps) {
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [showSeamGuide, setShowSeamGuide] = useState(true);
  const [peekOriginal, setPeekOriginal] = useState(false);
  const [isDraggingBar, setIsDraggingBar] = useState(false);
  const [stripPanState, setStripPanState] = useState<{
    startClientX: number;
    startClientY: number;
    origOffsetX: number;
    origOffsetY: number;
  } | null>(null);

  const previewSize = computePreviewCanvasSize(config, 880);
  const outputDims = getOutputDimensions(config.render);
  const effectiveStep = allControlsMode ? 4 : activeStep;

  // ALWAYS render ONE single clean Preview Canvas across all 4 steps!
  useEffect(() => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;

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
    } else if (effectiveStep === 3) {
      renderStep3ComparisonFrame(
        ctx,
        previewSize.width,
        previewSize.height,
        isPlaying ? currentTime : config.activeBar.video2StartTime,
        config,
        mediaSources,
        peekOriginal ? 'original' : 'spliced',
        showSeamGuide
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
    effectiveStep,
    isPlaying,
    mediaSources,
    peekOriginal,
    previewSize.height,
    previewSize.width,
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
        </div>
      </div>

      {/* Single Clean Preview Canvas Stage (NEVER split into dual boxes!) */}
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-2 sm:p-3 gap-2 overflow-hidden relative">
        <div className="relative inline-flex items-center justify-center max-w-full max-h-full min-h-0">
          <canvas
            id="studio-preview-canvas"
            ref={mainCanvasRef}
            onPointerDown={(e) => {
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
            className={`max-w-full max-h-[28vh] md:max-h-[calc(100vh-395px)] rounded-lg border border-studio-border shadow-2xl bg-black object-contain ${
              effectiveStep === 2
                ? 'cursor-ns-resize touch-none'
                : effectiveStep === 3
                  ? 'cursor-move touch-none'
                  : ''
            }`}
          />

          {effectiveStep === 2 && (
            <div className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded bg-slate-950/85 border border-studio-cyan/50 text-[10px] sm:text-[11px] font-mono text-studio-cyan shadow">
              Khung 6.58:1 · Y = {(config.activeBar.yNormalized * 100).toFixed(1)}%
            </div>
          )}

          {effectiveStep === 3 && (
            <div className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded bg-slate-950/85 border border-studio-spotify/50 text-[10px] sm:text-[11px] font-mono text-studio-spotify shadow">
              {peekOriginal
                ? 'Video 01 gốc'
                : `Đang ghép Video 02 · ΔX=${config.activeBar.video2OffsetX}px · ΔY=${config.activeBar.video2OffsetY}px`}
            </div>
          )}
        </div>

        {/* Step 3 Compact Precision Bar Underneath Single Preview */}
        {effectiveStep === 3 && (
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
