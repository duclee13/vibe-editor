'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Lock,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Unlock,
  X,
} from 'lucide-react';
import {
  ASPECT_RATIO_OPTIONS,
  AspectRatioPreset,
  CropRect,
  MUSIC_BAR_ROW_HEIGHT_NORM,
  MUSIC_BAR_ROW_TOP_NORM,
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
  PreviewMediaSources,
  drawFullVerticalSourceFrame,
} from '@/lib/canvas-preview';
import { formatTimecode } from '@/lib/audio-utils';
import { CropWorkspaceTarget } from '@/lib/studio-types';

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
  | 'resize-se';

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
  onApply,
}: CropViewportModalProps) {
  const [targetTab, setTargetTab] = useState<'video01' | 'video02'>(
    initialTarget === 'video02' ? 'video02' : 'video01'
  );
  const [aspectPreset, setAspectPreset] = useState<AspectRatioPreset>(
    config.render.aspectRatioPreset
  );
  const [draftCustomW, setDraftCustomW] = useState<number>(
    config.render.customRatioWidth ?? roundEven(config.video01.crop.width || 650)
  );
  const [draftCustomH, setDraftCustomH] = useState<number>(
    config.render.customRatioHeight ?? roundEven(config.video01.crop.height || 480)
  );
  const [draftV1Crop, setDraftV1Crop] = useState<CropRect>(config.video01.crop);
  const [draftV2Crop, setDraftV2Crop] = useState<CropRect>(config.video02.crop);
  const [draftOffX, setDraftOffX] = useState<number>(config.activeBar.video2OffsetX);
  const [draftOffY, setDraftOffY] = useState<number>(config.activeBar.video2OffsetY);

  // RED SAFETY LOCK: MUST default to LOCKED and automatically re-lock every time modal/settings opens!
  const [isV2Unlocked, setIsV2Unlocked] = useState<boolean>(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [dragState, setDragState] = useState<{
    mode: DragHandleMode;
    startClientX: number;
    startClientY: number;
    origCrop: CropRect;
  } | null>(null);

  // Sync draft state & FORCE AUTO RE-LOCK of Video 02 red safety lock whenever Crop/Settings opens
  useEffect(() => {
    if (!isOpen) {
      setIsV2Unlocked(false);
      return;
    }
    setIsV2Unlocked(false);
    setTargetTab(initialTarget === 'video02' ? 'video02' : 'video01');
    setAspectPreset(
      config.render.aspectRatioPreset === '780:576'
        ? '65:48'
        : config.render.aspectRatioPreset
    );
    setDraftCustomW(
      config.render.customRatioWidth ?? roundEven(config.video01.crop.width || 650)
    );
    setDraftCustomH(
      config.render.customRatioHeight ?? roundEven(config.video01.crop.height || 480)
    );
    setDraftV1Crop({ ...config.video01.crop });
    setDraftV2Crop({ ...config.video02.crop });
    setDraftOffX(config.activeBar.video2OffsetX);
    setDraftOffY(config.activeBar.video2OffsetY);
  }, [
    config.activeBar.video2OffsetX,
    config.activeBar.video2OffsetY,
    config.render.aspectRatioPreset,
    config.render.customRatioHeight,
    config.render.customRatioWidth,
    config.video01.crop,
    config.video02.crop,
    initialTarget,
    isOpen,
  ]);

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
  const activeCrop = targetTab === 'video02' ? draftV2Crop : draftV1Crop;

  const setActiveCrop = (next: CropRect) => {
    if (targetTab === 'video02') {
      if (!isV2Unlocked) return; // Blocked by red safety lock!
      setDraftV2Crop(next);
    } else {
      setDraftV1Crop(next);
      // While V2 red safety lock is LOCKED, Video 02 automatically mirrors Video 01's exact 65:48 viewport!
      if (!isV2Unlocked) {
        setDraftV2Crop(
          mirrorCropBetweenSources(
            next,
            config.video01.sourceWidth || 1080,
            config.video01.sourceHeight || 1920,
            config.video02.sourceWidth || config.video01.sourceWidth || 1080,
            config.video02.sourceHeight || config.video01.sourceHeight || 1920
          )
        );
      }
    }
  };

  // Render pre-cropped vertical source video onto canvas (live-updating on scrub & playback)
  useEffect(() => {
    if (!isOpen) return;
    let rafId: number | null = null;

    const paint = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ratio = usableSourceW / sourceH;
      const maxDim = 650;
      const cw = ratio >= 1 ? maxDim : Math.max(2, Math.round(maxDim * ratio));
      const ch = ratio >= 1 ? Math.max(2, Math.round(maxDim / ratio)) : maxDim;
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
        targetTab
      );
      if (isPlaying) {
        rafId = requestAnimationFrame(paint);
      }
    };

    paint();
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [config, currentTime, isOpen, isPlaying, mediaFrameTick, mediaSources, sourceH, targetTab, usableSourceW]);

  // Interactive drag & 4-corner resize handler strictly within usableSourceW (1.58% pre-cropped)
  useEffect(() => {
    if (!dragState) return;

    const onMove = (e: PointerEvent) => {
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dxSrc = ((e.clientX - dragState.startClientX) / rect.width) * usableSourceW;
      const dySrc = ((e.clientY - dragState.startClientY) / rect.height) * sourceH;

      const lockedRatio =
        aspectPreset === 'custom'
          ? null
          : getAspectRatioValue({
              ...config.render,
              aspectRatioPreset: aspectPreset,
              customRatioWidth: draftCustomW,
              customRatioHeight: draftCustomH,
            });

      if (dragState.mode === 'move-crop') {
        const init = dragState.origCrop;
        setActiveCrop({
          ...init,
          x: Math.round(clamp(init.x + dxSrc, 0, Math.max(0, usableSourceW - init.width))),
          y: Math.round(clamp(init.y + dySrc, 0, Math.max(0, sourceH - init.height))),
        });
        return;
      }

      const init = dragState.origCrop;
      let newX = init.x;
      let newY = init.y;
      let newW = init.width;
      let newH = init.height;

      if (dragState.mode === 'resize-se') {
        newW = clamp(init.width + dxSrc, 96, usableSourceW - init.x);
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
        newW = clamp(init.width + dxSrc, 96, usableSourceW - init.x);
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

      const nextW = Math.round(clamp(newW, 96, usableSourceW));
      const nextH = Math.round(clamp(newH, 96, sourceH));
      setActiveCrop({
        x: Math.round(clamp(newX, 0, Math.max(0, usableSourceW - nextW))),
        y: Math.round(clamp(newY, 0, Math.max(0, sourceH - nextH))),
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
  }, [aspectPreset, config.render, draftCustomH, draftCustomW, dragState, sourceH, usableSourceW]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isOpen) return null;

  const pctLeft = clamp((activeCrop.x / usableSourceW) * 100, 0, 100);
  const pctTop = clamp((activeCrop.y / sourceH) * 100, 0, 100);
  const pctWidth = clamp((activeCrop.width / usableSourceW) * 100, 2, 100 - pctLeft);
  const pctHeight = clamp((activeCrop.height / sourceH) * 100, 2, 100 - pctTop);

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
    setDraftV1Crop(c1);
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
  };

  const applyDraftCustomRatio = (nextW: number, nextH: number) => {
    const safeW = Math.max(2, Math.round(Number.isFinite(nextW) ? nextW : 650));
    const safeH = Math.max(2, Math.round(Number.isFinite(nextH) ? nextH : 480));
    setDraftCustomW(safeW);
    setDraftCustomH(safeH);
    const ratio = safeW / safeH;
    const c1 = computeCenteredCropForRatio(
      config.video01.sourceWidth,
      config.video01.sourceHeight,
      ratio
    );
    setDraftV1Crop(c1);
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
  };

  return (
    <div
      id="crop-viewport-workspace"
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-2.5 sm:p-5"
    >
      <div className="w-full max-w-5xl h-[93vh] bg-studio-panel border border-studio-border rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Top Bar */}
        <div className="h-12 px-4 border-b border-studio-border bg-studio-bg/90 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Crop className="w-4 h-4 text-studio-cyan shrink-0" />
            <h2 className="text-sm font-bold text-white truncate">
              Cài Đặt Khung Cắt 65:48 & Dải Nhạc Hàng 2/5
            </h2>
            <span className="hidden md:inline-flex px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono text-emerald-300">
              Đã gọt 1.58% thanh cuộn phải
            </span>
          </div>

          <div className="flex items-center bg-studio-panel p-0.5 rounded-lg border border-studio-border text-xs shrink-0">
            <button
              type="button"
              onClick={() => setTargetTab('video01')}
              className={`h-7 px-3 rounded-md font-medium transition-colors ${
                targetTab === 'video01'
                  ? 'bg-studio-cyan text-slate-950 font-bold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Khung Video 01 (Nền)
            </button>
            <button
              type="button"
              onClick={() => setTargetTab('video02')}
              className={`h-7 px-3 rounded-md font-medium flex items-center gap-1.5 transition-colors ${
                targetTab === 'video02'
                  ? 'bg-studio-cyan text-slate-950 font-bold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {isV2Unlocked ? (
                <Unlock className="w-3 h-3 text-rose-500" />
              ) : (
                <Lock className="w-3 h-3 text-rose-400" />
              )}
              <span>Khung Video 02</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-7 h-7 rounded-md hover:bg-studio-surface flex items-center justify-center text-slate-400 hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Main Workspace Split */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Left/Center: Pre-Cropped Vertical Source Canvas + Round-Knob Timeline Scrubber */}
          <div className="flex-1 min-h-0 bg-[#0b0c10] flex flex-col items-center justify-between p-3 sm:p-4 gap-3 overflow-hidden">
            <div className="flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden relative">
              <div
                ref={stageRef}
                className="relative inline-flex items-center justify-center max-h-full max-w-full select-none"
              >
                <canvas
                  ref={canvasRef}
                  className="max-h-[calc(93vh-215px)] max-w-full rounded-lg border border-studio-border/80 shadow-2xl object-contain bg-black"
                />

                {/* Interactive Draggable & 4-Corner Resizable 65:48 Viewport Box with 5 Equal Horizontal Rows */}
                <div
                  style={{
                    left: `${pctLeft}%`,
                    top: `${pctTop}%`,
                    width: `${pctWidth}%`,
                    height: `${pctHeight}%`,
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    if (isEditingLockedV2) return;
                    setDragState({
                      mode: 'move-crop',
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origCrop: { ...activeCrop },
                    });
                  }}
                  className={`absolute border-2 shadow-[0_0_0_9999px_rgba(0,0,0,0.64)] touch-none ${
                    isEditingLockedV2
                      ? 'border-rose-500/80 cursor-not-allowed'
                      : 'border-studio-cyan cursor-move'
                  }`}
                >
                  {/* Live Resolution Readout Tag */}
                  <div
                    className={`absolute -top-6 left-0 px-2 py-0.5 rounded font-mono text-[10px] font-bold whitespace-nowrap shadow ${
                      isEditingLockedV2
                        ? 'bg-rose-600 text-white'
                        : 'bg-studio-cyan text-slate-950'
                    }`}
                  >
                    {activeCrop.width} × {activeCrop.height}px ({aspectPreset})
                    {isEditingLockedV2 ? ' · ĐANG KHÓA THEO VIDEO 01' : ''}
                  </div>

                  {/* 5 Equal Horizontal Rows (20% height each) + Locked Row 2 Music Bar */}
                  {Array.from({ length: 5 }).map((_, rowIdx) => {
                    const isRow2MusicBar = rowIdx === 1;
                    return (
                      <div
                        key={`crop-row-${rowIdx}`}
                        style={{
                          top: `${rowIdx * 20}%`,
                          height: `${MUSIC_BAR_ROW_HEIGHT_NORM * 100}%`,
                        }}
                        className={`pointer-events-none absolute inset-x-0 flex items-center justify-between px-2 ${
                          isRow2MusicBar
                            ? 'border-y-2 border-studio-spotify bg-studio-spotify/18'
                            : 'border-b border-white/20 last:border-b-0'
                        }`}
                      >
                        <span
                          className={`px-1.5 py-0.2 rounded text-[9px] font-mono ${
                            isRow2MusicBar
                              ? 'bg-slate-950/90 text-studio-spotify font-bold border border-studio-spotify/50'
                              : 'bg-black/45 text-white/60'
                          }`}
                        >
                          {isRow2MusicBar
                            ? 'HÀNG 2/5 · THANH NHẠC ĐANG PHÁT (VIDEO 02)'
                            : `Hàng ${rowIdx + 1}/5`}
                        </span>
                        {isRow2MusicBar && (
                          <span className="hidden sm:inline px-1.5 py-0.2 rounded bg-slate-950/85 text-[9px] font-mono text-emerald-300">
                            Top 20% · Cao 20%
                          </span>
                        )}
                      </div>
                    );
                  })}

                  {/* 4 Corner Resize Handles (Hidden while V2 is locked) */}
                  {!isEditingLockedV2 &&
                    (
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
                          });
                        }}
                        className={`absolute w-3.5 h-3.5 rounded-sm bg-studio-cyan border-2 border-slate-950 shadow ${posClass}`}
                      />
                    ))}
                </div>
              </div>
            </div>

            {/* Smooth Round-Knob Timeline Scrubber Slider Inside Crop View */}
            <div className="w-full max-w-2xl rounded-xl bg-studio-panel/95 border border-studio-border px-3.5 py-2.5 flex items-center gap-3 shrink-0 shadow-lg">
              <button
                id="crop-scrubber-play-btn"
                type="button"
                onClick={onTogglePlay}
                title={isPlaying ? 'Tạm dừng' : 'Phát thử để chọn khung dừng cuộn'}
                className="w-8 h-8 rounded-full bg-studio-cyan hover:bg-[#2ee5e6] text-slate-950 flex items-center justify-center shrink-0 transition-colors shadow"
              >
                {isPlaying ? (
                  <Pause className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                )}
              </button>

              <div className="flex-1 flex flex-col gap-1">
                <input
                  id="crop-timeline-scrubber"
                  aria-label="Kéo tua thời gian trong khung cắt"
                  type="range"
                  min={0}
                  max={Math.max(0.5, Number(programDuration.toFixed(2)))}
                  step={0.02}
                  value={clamp(currentTime, 0, Math.max(0.5, programDuration))}
                  onChange={(e) => onSeek(Number(e.target.value))}
                  className="w-full studio-round-scrubber"
                />
                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span>Kéo nút tròn qua đoạn cuộn đầu video để căn khớp 5 hàng bài hát</span>
                  <span className="font-mono text-studio-cyan font-semibold">
                    {formatTimecode(currentTime)} / {formatTimecode(programDuration)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Aspect Presets, Red Safety Lock & Precision Controls */}
          <div className="w-full lg:w-80 border-t lg:border-t-0 lg:border-l border-studio-border bg-studio-panel p-4 flex flex-col gap-3.5 overflow-y-auto shrink-0">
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

            {/* PROMINENT VIDEO 02 RED SAFETY LOCK CARD */}
            <div className="rounded-lg bg-rose-950/35 border border-rose-500/60 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-rose-200">
                  Khóa An Toàn Video 02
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
                        // Re-locking mirrors V1 onto V2 cleanly
                        setDraftV2Crop(
                          mirrorCropBetweenSources(
                            draftV1Crop,
                            config.video01.sourceWidth,
                            config.video01.sourceHeight,
                            config.video02.sourceWidth,
                            config.video02.sourceHeight
                          )
                        );
                      }
                      return nextUnlocked;
                    });
                  }}
                  className={`h-7 px-2.5 rounded-md font-bold text-[11px] flex items-center gap-1.5 transition-all shadow ${
                    isV2Unlocked
                      ? 'bg-rose-600 hover:bg-rose-500 text-white ring-2 ring-rose-400'
                      : 'bg-rose-600/25 hover:bg-rose-600/40 text-rose-100 border border-rose-500'
                  }`}
                >
                  {isV2Unlocked ? (
                    <>
                      <Unlock className="w-3.5 h-3.5" />
                      <span>Đang MỞ KHÓA</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      <span>Đang KHÓA</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-[10px] text-rose-200/80 leading-relaxed">
                {isV2Unlocked
                  ? 'Đang mở khóa chỉnh riêng Video 02. Khóa đỏ sẽ TỰ ĐỘNG KHÓA LẠI ngay khi bạn đóng cửa sổ Cài đặt.'
                  : 'Video 02 tự động sao chép 100% khung 65:48 của Video 01 (Hàng 2/5 cố định ở 20%–40%). Bấm nút đỏ nếu cần chỉnh riêng Video 02.'}
              </p>
            </div>

            {/* Real-time Coordinate Readout */}
            <div className="rounded-lg bg-studio-bg border border-studio-border p-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-slate-400">
                <span>Khổ khả dụng ({targetTab === 'video02' ? 'V2' : 'V1'} -1.58%)</span>
                <span className="font-mono text-white">
                  {usableSourceW} × {sourceH}px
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
            <div
              className={`space-y-3 transition-opacity ${
                isEditingLockedV2 ? 'opacity-45 pointer-events-none' : 'opacity-100'
              }`}
            >
              <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-studio-cyan" />
                <span>Tinh Chỉnh Tọa Độ</span>
              </div>

              <div>
                <div className="flex justify-between text-[11px] text-slate-300 mb-1">
                  <span>Vị trí dọc khung cắt Y</span>
                  <span className="font-mono text-studio-cyan">{activeCrop.y}px</span>
                </div>
                <input
                  type="range"
                  disabled={isEditingLockedV2}
                  min={0}
                  max={Math.max(1, sourceH - activeCrop.height)}
                  value={activeCrop.y}
                  onChange={(e) =>
                    setActiveCrop({
                      ...activeCrop,
                      y: clamp(
                        Number(e.target.value),
                        0,
                        Math.max(0, sourceH - activeCrop.height)
                      ),
                    })
                  }
                  className="w-full studio-slider"
                />
              </div>

              {targetTab === 'video02' && (
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-studio-border">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Bù lệch ΔX (px)</label>
                    <input
                      type="number"
                      disabled={!isV2Unlocked}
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
                      disabled={!isV2Unlocked}
                      step={0.5}
                      value={draftOffY}
                      onChange={(e) => setDraftOffY(Number(e.target.value))}
                      className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                    />
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={isEditingLockedV2}
                onClick={() => {
                  const ratio = getAspectRatioValue({
                    ...config.render,
                    aspectRatioPreset: aspectPreset,
                    customRatioWidth: draftCustomW,
                    customRatioHeight: draftCustomH,
                  });
                  const c1 = computeCenteredCropForRatio(
                    config.video01.sourceWidth,
                    config.video01.sourceHeight,
                    ratio
                  );
                  setDraftV1Crop(c1);
                  setDraftV2Crop(
                    mirrorCropBetweenSources(
                      c1,
                      config.video01.sourceWidth,
                      config.video01.sourceHeight,
                      config.video02.sourceWidth,
                      config.video02.sourceHeight
                    )
                  );
                  setDraftOffX(0);
                  setDraftOffY(0);
                }}
                className="w-full h-8 rounded-lg bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-300 flex items-center justify-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Căn giữa mặc định 65:48</span>
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="h-14 px-4 border-t border-studio-border bg-studio-bg/90 flex items-center justify-between shrink-0">
          <span className="text-xs text-slate-400 hidden sm:inline">
            Kéo khung 65:48 sao cho 5 bài hát nằm gọn trong 5 hàng và bài đang phát nằm đúng <strong>Hàng 2/5</strong>.
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-lg bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs font-medium text-slate-200"
            >
              Đóng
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
                  yNormalized: MUSIC_BAR_ROW_TOP_NORM,
                  video2OffsetX: draftOffX,
                  video2OffsetY: draftOffY,
                });
                onClose();
              }}
              className="h-9 px-5 rounded-lg bg-studio-cyan hover:bg-[#2ae3e4] text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-sm transition-colors"
            >
              <Check className="w-4 h-4" />
              <span>Áp dụng → Vào Workspace</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
