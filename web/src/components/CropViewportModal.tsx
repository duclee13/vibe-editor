'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Lock,
  Pause,
  Play,
  RotateCcw,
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
import AppleSlider from './ui/AppleSlider';
import SegmentedControl from './ui/SegmentedControl';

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

  // RED SAFETY LOCK: Defaults to LOCKED and automatically resets to LOCKED on every open/close transition!
  const [isV2Unlocked, setIsV2Unlocked] = useState<boolean>(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const prevOpenRef = useRef<boolean>(false);

  const [dragState, setDragState] = useState<{
    mode: DragHandleMode;
    startClientX: number;
    startClientY: number;
    origCrop: CropRect;
  } | null>(null);

  // Hydrate draft & FORCE AUTO RE-LOCK only when transitioning closed -> open
  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = isOpen;

    if (!isOpen) {
      setIsV2Unlocked(false);
      setDragState(null);
      return;
    }

    if (!wasOpen) {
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
    }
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
      if (!isV2Unlocked) return;
      setDraftV2Crop(next);
    } else {
      setDraftV1Crop(next);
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
      const maxDim = 660;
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
  }, [
    config,
    currentTime,
    isOpen,
    isPlaying,
    mediaFrameTick,
    mediaSources,
    sourceH,
    targetTab,
    usableSourceW,
  ]);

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
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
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

  const centeredDefaultY = Math.round(Math.max(0, (sourceH - activeCrop.height) / 2));

  return (
    <div
      id="crop-viewport-workspace"
      className="fixed inset-0 z-50 bg-[#09090B]/90 backdrop-blur-2xl flex items-center justify-center p-2.5 sm:p-5"
    >
      <div className="w-full max-w-[1080px] h-[92vh] bg-[#111114] border border-white/[0.08] rounded-[22px] shadow-apple-sheet flex flex-col overflow-hidden">
        {/* Top Bar */}
        <div className="h-12 px-4 sm:px-5 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Crop className="w-4 h-4 text-[#0A84FF] shrink-0" />
            <h2 className="text-[14px] font-semibold text-white truncate tracking-[-0.01em]">
              Cài đặt Khung cắt 65:48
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
          {/* Left Stage: Source Video + Razor-Sharp 65:48 Frame + Round-Knob Scrubber */}
          <div className="flex-1 min-h-0 bg-[#070709] flex flex-col items-center justify-between p-3 sm:p-5 gap-3.5 overflow-hidden">
            <div className="flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden relative">
              <div
                ref={stageRef}
                className="relative inline-flex items-center justify-center max-h-full max-w-full select-none"
              >
                <canvas
                  ref={canvasRef}
                  className="max-h-[calc(92vh-215px)] max-w-full rounded-xl border border-white/[0.08] shadow-2xl object-contain bg-black"
                />

                {/* Razor-Sharp 65:48 Crop Frame with 5-Row Dashed Grid */}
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
                  className={`absolute border-[1.5px] shadow-[0_0_0_9999px_rgba(0,0,0,0.68)] touch-none ${
                    isEditingLockedV2
                      ? 'border-[#FF453A]/85 cursor-not-allowed'
                      : 'border-white/95 cursor-move'
                  }`}
                >
                  {/* Resolution Pill */}
                  <div
                    className={`absolute -top-6 left-0 px-2 py-0.5 rounded-md font-mono tabular-nums text-[10.5px] font-medium whitespace-nowrap shadow-md ${
                      isEditingLockedV2
                        ? 'bg-[#FF453A] text-white'
                        : 'bg-[#18181C]/95 border border-white/[0.14] text-white'
                    }`}
                  >
                    {activeCrop.width} × {activeCrop.height} ({aspectPreset})
                    {isEditingLockedV2 ? ' · Đang khóa theo Video 01' : ''}
                  </div>

                  {/* 5 Equal Horizontal Rows (20% each) Highlighting Row 2 Music Bar */}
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
                            ? 'border-y border-[#30D158]/90 bg-[#30D158]/14'
                            : 'border-b border-dashed border-white/20 last:border-b-0'
                        }`}
                      >
                        <span
                          className={`px-1.5 py-[1px] rounded text-[9.5px] font-mono tabular-nums ${
                            isRow2MusicBar
                              ? 'bg-black/80 text-[#30D158] font-semibold border border-[#30D158]/40'
                              : 'bg-black/45 text-white/55'
                          }`}
                        >
                          {isRow2MusicBar
                            ? 'Hàng 2/5 · Dải nhạc đang phát'
                            : `Hàng ${rowIdx + 1}/5`}
                        </span>
                      </div>
                    );
                  })}

                  {/* 4 Clean White Corner Handles */}
                  {!isEditingLockedV2 &&
                    (
                      [
                        ['resize-nw', '-left-1.5 -top-1.5 cursor-nwse-resize'],
                        ['resize-ne', '-right-1.5 -top-1.5 cursor-nesw-resize'],
                        ['resize-sw', '-left-1.5 -bottom-1.5 cursor-nesw-resize'],
                        ['resize-se', '-right-1.5 -bottom-1.5 cursor-nwse-resize'],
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
                        className={`absolute w-3 h-3 rounded-full bg-white border border-black/40 shadow-md ${posClass}`}
                      />
                    ))}
                </div>
              </div>
            </div>

            {/* Sleek Round-Knob Timeline Scrubber Bar */}
            <div className="w-full max-w-2xl rounded-2xl bg-[#16161A]/95 border border-white/[0.08] px-3.5 py-2.5 flex items-center gap-3 shrink-0 shadow-apple-sm">
              <button
                id="crop-scrubber-play-btn"
                type="button"
                onClick={onTogglePlay}
                title={isPlaying ? 'Tạm dừng (Space)' : 'Phát thử để chọn khung dừng cuộn (Space)'}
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
                    Kéo qua đoạn cuộn đầu video để căn 5 bài hát khớp vào 5 hàng
                  </span>
                  <span className="font-mono tabular-nums text-white/90 shrink-0">
                    {formatTimecode(currentTime)} / {formatTimecode(programDuration)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right Inspector: Grouped Cards + Prominent Red Safety Lock */}
          <div className="w-full lg:w-[332px] border-t lg:border-t-0 lg:border-l border-white/[0.08] bg-[#111114] p-4 flex flex-col gap-3.5 overflow-y-auto shrink-0">
            {/* Aspect Ratio Card */}
            <div className="rounded-xl bg-[#16161A] border border-white/[0.07] p-3 space-y-2.5">
              <div className="text-[12.5px] font-semibold text-white">Tỉ lệ khung hình</div>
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
                    <label className="block text-[11px] text-white/50 mb-1">Ngang (W)</label>
                    <input
                      type="number"
                      min={2}
                      value={draftCustomW}
                      onChange={(e) => applyDraftCustomRatio(Number(e.target.value), draftCustomH)}
                      className="w-full h-8 px-2.5 text-xs font-mono tabular-nums apple-input"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-white/50 mb-1">Dọc (H)</label>
                    <input
                      type="number"
                      min={2}
                      value={draftCustomH}
                      onChange={(e) => applyDraftCustomRatio(draftCustomW, Number(e.target.value))}
                      className="w-full h-8 px-2.5 text-xs font-mono tabular-nums apple-input"
                    />
                  </div>
                </div>
              )}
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
                  : 'Mặc định Video 02 tự khớp 100% khung 65:48 của Video 01. Bấm nút đỏ nếu cần chỉnh riêng.'}
              </p>
            </div>

            {/* Crop Coordinates & Y Precision Slider */}
            <div className="rounded-xl bg-[#16161A] border border-white/[0.07] p-3.5 space-y-3">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="text-white/55">
                  Khổ khả dụng ({targetTab === 'video02' ? 'V2' : 'V1'})
                </span>
                <span className="font-mono tabular-nums text-white/90">
                  {usableSourceW} × {sourceH}px
                </span>
              </div>

              <div className="grid grid-cols-4 gap-1.5 text-[11px] font-mono tabular-nums">
                {(
                  [
                    ['X', activeCrop.x],
                    ['Y', activeCrop.y],
                    ['W', activeCrop.width],
                    ['H', activeCrop.height],
                  ] as const
                ).map(([axis, val]) => (
                  <div
                    key={axis}
                    className="rounded-lg bg-white/[0.04] border border-white/[0.06] px-2 py-1.5 flex flex-col items-center"
                  >
                    <span className="text-[10px] text-white/40">{axis}</span>
                    <span className="text-white/95 font-medium">{val}</span>
                  </div>
                ))}
              </div>

              <AppleSlider
                label="Vị trí dọc Y"
                disabled={isEditingLockedV2}
                min={0}
                max={Math.max(1, sourceH - activeCrop.height)}
                step={1}
                defaultValue={centeredDefaultY}
                value={activeCrop.y}
                formatValue={(v) => `${Math.round(v)}px`}
                onChange={(yVal) =>
                  setActiveCrop({
                    ...activeCrop,
                    y: clamp(yVal, 0, Math.max(0, sourceH - activeCrop.height)),
                  })
                }
              />

              {targetTab === 'video02' && (
                <div
                  className={`grid grid-cols-2 gap-2 pt-2 border-t border-white/[0.06] ${
                    !isV2Unlocked ? 'opacity-40 pointer-events-none' : ''
                  }`}
                >
                  <div>
                    <label className="block text-[11px] text-white/50 mb-1">Bù lệch ΔX (px)</label>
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
                    <label className="block text-[11px] text-white/50 mb-1">Bù lệch ΔY (px)</label>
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

              <button
                type="button"
                disabled={isEditingLockedV2}
                onClick={() => {
                  const ratio =
                    aspectPreset === 'custom'
                      ? Math.max(2, draftCustomW) / Math.max(2, draftCustomH)
                      : getAspectRatioValue({
                          ...config.render,
                          aspectRatioPreset: aspectPreset,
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
                className="w-full h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] disabled:opacity-40 border border-white/[0.07] text-[12px] text-white/80 hover:text-white flex items-center justify-center gap-1.5 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Đặt lại căn giữa 65:48</span>
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="h-14 px-5 border-t border-white/[0.08] bg-[#111114] flex items-center justify-between shrink-0">
          <span className="text-[12px] text-white/50 hidden sm:inline">
            Căn khung sao cho 5 bài hát nằm gọn trong 5 hàng và bài đang phát khớp vào{' '}
            <strong className="text-white/85 font-medium">Hàng 2/5</strong>.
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
