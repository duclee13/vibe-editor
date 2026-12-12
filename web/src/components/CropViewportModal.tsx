'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Maximize2,
  Move,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  ASPECT_RATIO_OPTIONS,
  AspectRatioPreset,
  CropRect,
  ProjectConfig,
  computeCenteredCropForRatio,
  getAspectRatioValue,
  normalizeCustomAspectDimensions,
  roundEven,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import {
  PreviewMediaSources,
  drawFullVerticalSourceFrame,
} from '@/lib/canvas-preview';
import { CropWorkspaceTarget } from '@/lib/studio-types';

interface CropViewportModalProps {
  isOpen: boolean;
  initialTarget: CropWorkspaceTarget;
  config: ProjectConfig;
  currentTime: number;
  mediaSources: PreviewMediaSources;
  onClose: () => void;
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

type DragHandleMode =
  | 'move-crop'
  | 'resize-nw'
  | 'resize-ne'
  | 'resize-sw'
  | 'resize-se'
  | 'move-strip-y'
  | 'pan-v2-offset';

export default function CropViewportModal({
  isOpen,
  initialTarget,
  config,
  currentTime,
  mediaSources,
  onClose,
  onApply,
}: CropViewportModalProps) {
  const [targetTab, setTargetTab] = useState<CropWorkspaceTarget>(initialTarget);
  const [aspectPreset, setAspectPreset] = useState<AspectRatioPreset>(
    config.render.aspectRatioPreset
  );
  const [draftCustomW, setDraftCustomW] = useState<number>(
    config.render.customRatioWidth ?? roundEven(config.video01.crop.width || 780)
  );
  const [draftCustomH, setDraftCustomH] = useState<number>(
    config.render.customRatioHeight ?? roundEven(config.video01.crop.height || 576)
  );
  const [draftV1Crop, setDraftV1Crop] = useState<CropRect>(config.video01.crop);
  const [draftV2Crop, setDraftV2Crop] = useState<CropRect>(config.video02.crop);
  const [draftYNorm, setDraftYNorm] = useState<number>(config.activeBar.yNormalized);
  const [draftOffX, setDraftOffX] = useState<number>(config.activeBar.video2OffsetX);
  const [draftOffY, setDraftOffY] = useState<number>(config.activeBar.video2OffsetY);
  const [syncV1V2, setSyncV1V2] = useState<boolean>(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [dragState, setDragState] = useState<{
    mode: DragHandleMode;
    startClientX: number;
    startClientY: number;
    origCrop: CropRect;
    origYNorm: number;
    origOffX: number;
    origOffY: number;
  } | null>(null);

  // Sync draft state whenever workspace opens
  useEffect(() => {
    if (!isOpen) return;
    setTargetTab(initialTarget);
    setAspectPreset(config.render.aspectRatioPreset);
    setDraftCustomW(
      config.render.customRatioWidth ?? roundEven(config.video01.crop.width || 780)
    );
    setDraftCustomH(
      config.render.customRatioHeight ?? roundEven(config.video01.crop.height || 576)
    );
    setDraftV1Crop({ ...config.video01.crop });
    setDraftV2Crop({ ...config.video02.crop });
    setDraftYNorm(config.activeBar.yNormalized);
    setDraftOffX(config.activeBar.video2OffsetX);
    setDraftOffY(config.activeBar.video2OffsetY);
  }, [
    config.activeBar.video2OffsetX,
    config.activeBar.video2OffsetY,
    config.activeBar.yNormalized,
    config.render.aspectRatioPreset,
    config.render.customRatioHeight,
    config.render.customRatioWidth,
    config.video01.crop,
    config.video02.crop,
    initialTarget,
    isOpen,
  ]);

  const activeSourceWhich: 'video01' | 'video02' =
    targetTab === 'video02' ? 'video02' : 'video01';
  const sourceW =
    activeSourceWhich === 'video02'
      ? config.video02.sourceWidth || config.video01.sourceWidth || 1080
      : config.video01.sourceWidth || 1080;
  const sourceH =
    activeSourceWhich === 'video02'
      ? config.video02.sourceHeight || config.video01.sourceHeight || 1920
      : config.video01.sourceHeight || 1920;

  const activeCrop = activeSourceWhich === 'video02' ? draftV2Crop : draftV1Crop;

  const setActiveCrop = (next: CropRect) => {
    if (activeSourceWhich === 'video02') {
      setDraftV2Crop(next);
      if (syncV1V2) {
        const rx = (config.video01.sourceWidth || sourceW) / sourceW;
        const ry = (config.video01.sourceHeight || sourceH) / sourceH;
        setDraftV1Crop({
          x: Math.round(next.x * rx),
          y: Math.round(next.y * ry),
          width: Math.round(next.width * rx),
          height: Math.round(next.height * ry),
        });
      }
    } else {
      setDraftV1Crop(next);
      if (syncV1V2) {
        const rx = (config.video02.sourceWidth || sourceW) / sourceW;
        const ry = (config.video02.sourceHeight || sourceH) / sourceH;
        setDraftV2Crop({
          x: Math.round(next.x * rx),
          y: Math.round(next.y * ry),
          width: Math.round(next.width * rx),
          height: Math.round(next.height * ry),
        });
      }
    }
  };

  // Render full vertical source video onto canvas
  useEffect(() => {
    if (!isOpen) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = sourceW / sourceH;
    const maxDim = 680;
    const cw = ratio >= 1 ? maxDim : Math.round(maxDim * ratio);
    const ch = ratio >= 1 ? Math.round(maxDim / ratio) : maxDim;
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawFullVerticalSourceFrame(
      ctx,
      cw,
      ch,
      currentTime,
      config,
      mediaSources,
      activeSourceWhich
    );
  }, [activeSourceWhich, config, currentTime, isOpen, mediaSources, sourceH, sourceW]);

  // Interactive drag & 4-corner resize handler
  useEffect(() => {
    if (!dragState) return;

    const onMove = (e: PointerEvent) => {
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dxSrc = ((e.clientX - dragState.startClientX) / rect.width) * sourceW;
      const dySrc = ((e.clientY - dragState.startClientY) / rect.height) * sourceH;

      const lockedRatio =
        aspectPreset === 'custom'
          ? null
          : getAspectRatioValue({ ...config.render, aspectRatioPreset: aspectPreset });

      if (dragState.mode === 'move-crop') {
        const init = dragState.origCrop;
        setActiveCrop({
          ...init,
          x: Math.round(clamp(init.x + dxSrc, 0, Math.max(0, sourceW - init.width))),
          y: Math.round(clamp(init.y + dySrc, 0, Math.max(0, sourceH - init.height))),
        });
        return;
      }

      if (dragState.mode === 'move-strip-y') {
        const cropHeightOnScreen = (dragState.origCrop.height / sourceH) * rect.height;
        if (cropHeightOnScreen <= 0) return;
        const deltaNorm = (e.clientY - dragState.startClientY) / cropHeightOnScreen;
        const barRatio = config.activeBar.aspectRatio || 6.58;
        const cropAspect = dragState.origCrop.width / Math.max(1, dragState.origCrop.height);
        const stripNormH = clamp(cropAspect / barRatio, 0.05, 0.5);
        setDraftYNorm(
          Number(clamp(dragState.origYNorm + deltaNorm, 0, 1 - stripNormH).toFixed(4))
        );
        return;
      }

      if (dragState.mode === 'pan-v2-offset') {
        const cropWidthOnScreen = (dragState.origCrop.width / sourceW) * rect.width;
        const pxTo1080 = cropWidthOnScreen > 0 ? 1080 / cropWidthOnScreen : 1;
        setDraftOffX(
          Number(
            clamp(
              dragState.origOffX + (e.clientX - dragState.startClientX) * pxTo1080,
              -120,
              120
            ).toFixed(1)
          )
        );
        setDraftOffY(
          Number(
            clamp(
              dragState.origOffY + (e.clientY - dragState.startClientY) * pxTo1080,
              -120,
              120
            ).toFixed(1)
          )
        );
        return;
      }

      // 4-Corner Resize
      const init = dragState.origCrop;
      let newX = init.x;
      let newY = init.y;
      let newW = init.width;
      let newH = init.height;

      if (dragState.mode === 'resize-se') {
        newW = clamp(init.width + dxSrc, 96, sourceW - init.x);
        newH = lockedRatio ? newW / lockedRatio : clamp(init.height + dySrc, 96, sourceH - init.y);
        if (init.y + newH > sourceH) {
          newH = sourceH - init.y;
          if (lockedRatio) newW = newH * lockedRatio;
        }
      } else if (dragState.mode === 'resize-sw') {
        const rightEdge = init.x + init.width;
        newW = clamp(init.width - dxSrc, 96, rightEdge);
        newH = lockedRatio ? newW / lockedRatio : clamp(init.height + dySrc, 96, sourceH - init.y);
        if (init.y + newH > sourceH) {
          newH = sourceH - init.y;
          if (lockedRatio) newW = newH * lockedRatio;
        }
        newX = rightEdge - newW;
      } else if (dragState.mode === 'resize-ne') {
        const bottomEdge = init.y + init.height;
        newW = clamp(init.width + dxSrc, 96, sourceW - init.x);
        newH = lockedRatio ? newW / lockedRatio : clamp(init.height - dySrc, 96, bottomEdge);
        if (bottomEdge - newH < 0) {
          newH = bottomEdge;
          if (lockedRatio) newW = newH * lockedRatio;
        }
        newY = bottomEdge - newH;
      } else if (dragState.mode === 'resize-nw') {
        const rightEdge = init.x + init.width;
        const bottomEdge = init.y + init.height;
        newW = clamp(init.width - dxSrc, 96, rightEdge);
        newH = lockedRatio ? newW / lockedRatio : clamp(init.height - dySrc, 96, bottomEdge);
        if (bottomEdge - newH < 0) {
          newH = bottomEdge;
          if (lockedRatio) newW = newH * lockedRatio;
        }
        newX = rightEdge - newW;
        newY = bottomEdge - newH;
      }

      const nextW = Math.round(clamp(newW, 96, sourceW));
      const nextH = Math.round(clamp(newH, 96, sourceH));
      setActiveCrop({
        x: Math.round(clamp(newX, 0, Math.max(0, sourceW - 96))),
        y: Math.round(clamp(newY, 0, Math.max(0, sourceH - 96))),
        width: nextW,
        height: nextH,
      });
      if (aspectPreset === 'custom') {
        const normalized = normalizeCustomAspectDimensions(nextW, nextH);
        setDraftCustomW(normalized.customRatioWidth);
        setDraftCustomH(normalized.customRatioHeight);
      }
    };

    const onUp = () => setDragState(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [aspectPreset, config.activeBar.aspectRatio, config.render, dragState, sourceH, sourceW]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isOpen) return null;

  const pctLeft = (activeCrop.x / sourceW) * 100;
  const pctTop = (activeCrop.y / sourceH) * 100;
  const pctWidth = (activeCrop.width / sourceW) * 100;
  const pctHeight = (activeCrop.height / sourceH) * 100;

  // Compute exact 6.58:1 strip height inside the active crop box
  const barAspect = config.activeBar.aspectRatio || 6.58;
  const cropAspect = activeCrop.width / Math.max(1, activeCrop.height);
  const stripPctHeight = clamp((cropAspect / barAspect) * 100, 6, 48);
  const stripPctTop = clamp(draftYNorm * 100, 0, 100 - stripPctHeight);

  const handlePresetClick = (preset: AspectRatioPreset) => {
    setAspectPreset(preset);
    if (preset === 'custom') {
      const normalized = normalizeCustomAspectDimensions(
        draftV1Crop.width || draftCustomW,
        draftV1Crop.height || draftCustomH
      );
      setDraftCustomW(normalized.customRatioWidth);
      setDraftCustomH(normalized.customRatioHeight);
      return;
    }
    const ratio = getAspectRatioValue({ ...config.render, aspectRatioPreset: preset });
    const c1 = computeCenteredCropForRatio(
      config.video01.sourceWidth,
      config.video01.sourceHeight,
      ratio
    );
    const c2 = computeCenteredCropForRatio(
      config.video02.sourceWidth,
      config.video02.sourceHeight,
      ratio
    );
    setDraftV1Crop(c1);
    setDraftV2Crop(c2);
  };

  const applyDraftCustomRatio = (nextW: number, nextH: number) => {
    const safeW = Math.max(2, Math.round(Number.isFinite(nextW) ? nextW : 780));
    const safeH = Math.max(2, Math.round(Number.isFinite(nextH) ? nextH : 576));
    setDraftCustomW(safeW);
    setDraftCustomH(safeH);
    const ratio = safeW / safeH;
    setDraftV1Crop(
      computeCenteredCropForRatio(config.video01.sourceWidth, config.video01.sourceHeight, ratio)
    );
    setDraftV2Crop(
      computeCenteredCropForRatio(config.video02.sourceWidth, config.video02.sourceHeight, ratio)
    );
  };

  return (
    <div
      id="crop-viewport-workspace"
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-5"
    >
      <div className="w-full max-w-5xl h-[92vh] bg-studio-panel border border-studio-border rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Top Bar */}
        <div className="h-12 px-4 border-b border-studio-border bg-studio-bg/90 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <Crop className="w-4 h-4 text-studio-cyan" />
            <h2 className="text-sm font-bold text-white">
              Chỉnh Vùng Cắt / Viewport
            </h2>
          </div>

          <div className="flex items-center bg-studio-panel p-0.5 rounded-lg border border-studio-border text-xs">
            {(
              [
                ['video01', 'Khung Video 01'],
                ['strip', 'Dải 6.58:1'],
                ['video02', 'Khung Video 02'],
              ] as const
            ).map(([tabKey, label]) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => setTargetTab(tabKey)}
                className={`h-7 px-3 rounded-md font-medium transition-colors ${
                  targetTab === tabKey
                    ? 'bg-studio-cyan text-slate-950 font-bold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-7 h-7 rounded-md hover:bg-studio-surface flex items-center justify-center text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Main Workspace Split */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Left/Center: Full Original Vertical Source Canvas with Interactive Frame */}
          <div className="flex-1 min-h-0 bg-[#0b0c10] flex items-center justify-center p-4 overflow-hidden relative">
            <div
              ref={stageRef}
              className="relative inline-flex items-center justify-center max-h-full max-w-full select-none"
            >
              <canvas
                ref={canvasRef}
                className="max-h-[calc(92vh-145px)] max-w-full rounded-lg border border-studio-border/80 shadow-2xl object-contain bg-black"
              />

              {/* Interactive Draggable & 4-Corner Resizable Viewport Box */}
              <div
                style={{
                  left: `${pctLeft}%`,
                  top: `${pctTop}%`,
                  width: `${pctWidth}%`,
                  height: `${pctHeight}%`,
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setDragState({
                    mode: targetTab === 'video02' ? 'pan-v2-offset' : 'move-crop',
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    origCrop: { ...activeCrop },
                    origYNorm: draftYNorm,
                    origOffX: draftOffX,
                    origOffY: draftOffY,
                  });
                }}
                className="absolute border-2 border-studio-cyan shadow-[0_0_0_9999px_rgba(0,0,0,0.62)] cursor-move touch-none"
              >
                {/* Live Resolution Readout Tag */}
                <div className="absolute -top-6 left-0 px-2 py-0.5 rounded bg-studio-cyan text-slate-950 font-mono text-[10px] font-bold whitespace-nowrap shadow">
                  {activeCrop.width} × {activeCrop.height}px ({aspectPreset})
                </div>

                {/* Rule-of-thirds subtle grid */}
                <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3 opacity-20">
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <div key={idx} className="border border-white/30" />
                  ))}
                </div>

                {/* Exact 6.58:1 Strip Frame Guide Inside Viewport */}
                <div
                  style={{
                    top: `${stripPctTop}%`,
                    height: `${stripPctHeight}%`,
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setDragState({
                      mode: targetTab === 'video02' ? 'pan-v2-offset' : 'move-strip-y',
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origCrop: { ...activeCrop },
                      origYNorm: draftYNorm,
                      origOffX: draftOffX,
                      origOffY: draftOffY,
                    });
                  }}
                  className={`absolute inset-x-0 border-y-2 flex items-center justify-between px-2 transition-colors ${
                    targetTab === 'strip'
                      ? 'border-studio-spotify bg-studio-spotify/15 cursor-ns-resize'
                      : targetTab === 'video02'
                        ? 'border-studio-spotify bg-studio-spotify/15 cursor-move'
                        : 'border-emerald-400/70 bg-emerald-400/10 cursor-ns-resize'
                  }`}
                >
                  <span className="px-1.5 py-0.5 rounded bg-slate-950/85 text-[9px] font-mono text-studio-spotify font-bold">
                    Dải 6.58:1 · Y = {(draftYNorm * 100).toFixed(1)}%
                  </span>
                  <Move className="w-3 h-3 text-studio-spotify" />
                </div>

                {/* 4 Corner Resize Handles */}
                {(
                  [
                    ['resize-nw', '-left-2 -top-2 cursor-nwse-resize'],
                    ['resize-ne', '-right-2 -top-2 cursor-nesw-resize'],
                    ['resize-sw', '-left-2 -bottom-2 cursor-nesw-resize'],
                    ['resize-se', '-right-2 -bottom-2 cursor-nwse-resize'],
                  ] as const
                ).map(([handleMode, posClass]) => (
                  <div
                    key={handleMode}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setDragState({
                        mode: handleMode,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        origCrop: { ...activeCrop },
                        origYNorm: draftYNorm,
                        origOffX: draftOffX,
                        origOffY: draftOffY,
                      });
                    }}
                    className={`absolute w-3.5 h-3.5 rounded-sm bg-studio-cyan border-2 border-slate-950 shadow ${posClass}`}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Right: Real-Time Readouts & Sliders */}
          <div className="w-full lg:w-80 border-t lg:border-t-0 lg:border-l border-studio-border bg-studio-panel p-4 flex flex-col gap-4 overflow-y-auto shrink-0">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                <Maximize2 className="w-3.5 h-3.5 text-studio-cyan" />
                <span>Tỉ Lệ Khung Đầu Ra</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {ASPECT_RATIO_OPTIONS.map((opt) => (
                  <button
                    key={opt.preset}
                    type="button"
                    onClick={() => handlePresetClick(opt.preset)}
                    className={`h-7 rounded border text-xs font-medium transition-colors ${
                      aspectPreset === opt.preset
                        ? 'bg-studio-cyan/15 border-studio-cyan text-studio-cyan font-semibold'
                        : 'bg-studio-bg border-studio-border text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {aspectPreset === 'custom' && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Tỉ lệ W</label>
                    <input
                      type="number"
                      min={2}
                      value={draftCustomW}
                      onChange={(e) => applyDraftCustomRatio(Number(e.target.value), draftCustomH)}
                      className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Tỉ lệ H</label>
                    <input
                      type="number"
                      min={2}
                      value={draftCustomH}
                      onChange={(e) => applyDraftCustomRatio(draftCustomW, Number(e.target.value))}
                      className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Real-time Coordinate Readout */}
            <div className="rounded-lg bg-studio-bg border border-studio-border p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between text-slate-400">
                <span>Nguồn gốc ({activeSourceWhich === 'video02' ? 'V2' : 'V1'})</span>
                <span className="font-mono text-white">
                  {sourceW} × {sourceH}px
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] pt-1 border-t border-studio-border/60">
                <div className="flex justify-between">
                  <span className="text-slate-400">X:</span>
                  <span className="text-studio-cyan">{activeCrop.x}px</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Y:</span>
                  <span className="text-studio-cyan">{activeCrop.y}px</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">W:</span>
                  <span className="text-studio-cyan">{activeCrop.width}px</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">H:</span>
                  <span className="text-studio-cyan">{activeCrop.height}px</span>
                </div>
              </div>
            </div>

            {/* Precision Sliders */}
            <div className="space-y-3">
              <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-studio-cyan" />
                <span>Tinh Chỉnh Tọa Độ</span>
              </div>

              <div>
                <div className="flex justify-between text-[11px] text-slate-300 mb-1">
                  <span>Vị trí khung cắt Y</span>
                  <span className="font-mono text-studio-cyan">{activeCrop.y}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, sourceH - activeCrop.height)}
                  value={activeCrop.y}
                  onChange={(e) =>
                    setActiveCrop({
                      ...activeCrop,
                      y: clamp(Number(e.target.value), 0, Math.max(0, sourceH - activeCrop.height)),
                    })
                  }
                  className="w-full studio-slider"
                />
              </div>

              <div>
                <div className="flex justify-between text-[11px] text-slate-300 mb-1">
                  <span>Vị trí dải 6.58:1 (Y%)</span>
                  <span className="font-mono text-studio-spotify">
                    {(draftYNorm * 100).toFixed(2)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.82}
                  step={0.001}
                  value={draftYNorm}
                  onChange={(e) => setDraftYNorm(Number(e.target.value))}
                  className="w-full studio-slider"
                />
              </div>

              {targetTab === 'video02' && (
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-studio-border">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Bù lệch ΔX (px)</label>
                    <input
                      type="number"
                      step={0.5}
                      value={draftOffX}
                      onChange={(e) => setDraftOffX(Number(e.target.value))}
                      className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Bù lệch ΔY (px)</label>
                    <input
                      type="number"
                      step={0.5}
                      value={draftOffY}
                      onChange={(e) => setDraftOffY(Number(e.target.value))}
                      className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                    />
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={syncV1V2}
                  onChange={(e) => setSyncV1V2(e.target.checked)}
                  className="accent-studio-cyan"
                />
                <span>Đồng bộ khung cắt giữa Video 01 & Video 02</span>
              </label>

              <button
                type="button"
                onClick={() => {
                  const ratio = getAspectRatioValue({
                    ...config.render,
                    aspectRatioPreset: aspectPreset,
                    customRatioWidth: draftCustomW,
                    customRatioHeight: draftCustomH,
                  });
                  setDraftV1Crop(
                    computeCenteredCropForRatio(
                      config.video01.sourceWidth,
                      config.video01.sourceHeight,
                      ratio
                    )
                  );
                  setDraftV2Crop(
                    computeCenteredCropForRatio(
                      config.video02.sourceWidth,
                      config.video02.sourceHeight,
                      ratio
                    )
                  );
                  setDraftOffX(0);
                  setDraftOffY(0);
                }}
                className="w-full h-8 rounded-lg bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-300 flex items-center justify-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Căn giữa mặc định</span>
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="h-14 px-4 border-t border-studio-border bg-studio-bg/90 flex items-center justify-between shrink-0">
          <span className="text-xs text-slate-400 hidden sm:inline">
            Kéo khung xanh để định vị vùng xuất, kéo 4 góc để phóng thu, kéo dải xanh lá để chỉnh vị trí thanh 6.58:1.
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-lg bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs font-medium text-slate-200"
            >
              Hủy
            </button>
            <button
              id="crop-viewport-apply-btn"
              type="button"
              onClick={() => {
                const customDims =
                  aspectPreset === 'custom'
                    ? normalizeCustomAspectDimensions(draftV1Crop.width, draftV1Crop.height)
                    : {};
                onApply({
                  aspectRatioPreset: aspectPreset,
                  ...customDims,
                  video01Crop: draftV1Crop,
                  video02Crop: draftV2Crop,
                  yNormalized: draftYNorm,
                  video2OffsetX: draftOffX,
                  video2OffsetY: draftOffY,
                });
                onClose();
              }}
              className="h-9 px-5 rounded-lg bg-studio-cyan hover:bg-[#2ae3e4] text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-sm transition-colors"
            >
              <Check className="w-4 h-4" />
              <span>Áp dụng</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
