'use client';

import React from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Crop,
  Crosshair,
  Layers,
  Mic2,
  Music,
  Palette,
  RotateCcw,
  Sliders,
  Sparkles,
  Star,
  Sun,
  Video,
} from 'lucide-react';
import {
  ACCENT_COLOR_PRESETS,
  EntryDirection,
  LyricColorMode,
  LyricGlowMode,
  LyricLine,
  LyricSegment,
  ProjectConfig,
  RevealMode,
  computeCenteredCropForRatio,
  getAspectRatioValue,
  getEffectiveBgmDuration,
  getEffectiveVideoDuration,
  normalizeCustomAspectDimensions,
  tokenizeWords,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import {
  compactLyricLanes,
  resolveNonOverlappingLane,
  trimLyricSegmentLeft,
} from '../../../shared/timeline-utils';
import {
  CropWorkspaceTarget,
  SelectedTimelineItem,
  WorkflowStep,
} from '@/lib/studio-types';

interface RightInspectorProps {
  config: ProjectConfig;
  activeStep: WorkflowStep;
  allControlsMode: boolean;
  selectedItem: SelectedTimelineItem;
  selectedSegmentIds: string[];
  currentTime: number;
  onOpenCropWorkspace: (target: CropWorkspaceTarget) => void;
  onDeleteSelected: () => void;
  onStepChange: (step: WorkflowStep) => void;
  onSelectItem: (item: SelectedTimelineItem) => void;
  onOpenTapSync: () => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

export default function RightInspector({
  config,
  activeStep,
  allControlsMode,
  selectedItem,
  selectedSegmentIds,
  currentTime,
  onOpenCropWorkspace,
  onDeleteSelected,
  onStepChange,
  onSelectItem,
  onOpenTapSync,
  onUpdateConfig,
}: RightInspectorProps) {
  const effectiveBgmDur = getEffectiveBgmDuration(config.bgm);
  const effectiveV1Dur = getEffectiveVideoDuration(config.video01);

  const syncVideo2CropFromVideo1 = (prev: ProjectConfig): ProjectConfig['video02']['crop'] => {
    const sw1 = prev.video01.sourceWidth || 1080;
    const sh1 = prev.video01.sourceHeight || 1920;
    const sw2 = prev.video02.sourceWidth || sw1;
    const sh2 = prev.video02.sourceHeight || sh1;
    const rx = sw2 / sw1;
    const ry = sh2 / sh1;
    return {
      x: Math.round(prev.video01.crop.x * rx),
      y: Math.round(prev.video01.crop.y * ry),
      width: Math.round(prev.video01.crop.width * rx),
      height: Math.round(prev.video01.crop.height * ry),
    };
  };

  const activeSegment: LyricSegment | null = (() => {
    if (selectedItem.kind === 'lyric') {
      const found = config.lyrics.find((s) => s.id === selectedItem.segmentId);
      if (found) return found;
    }
    const atPlayhead = config.lyrics.find(
      (s) => currentTime >= s.startTime && currentTime <= s.endTime
    );
    return atPlayhead ?? config.lyrics[0] ?? null;
  })();

  const updateSegment = (segId: string, patcher: (seg: LyricSegment) => LyricSegment) => {
    onUpdateConfig((prev) => ({
      ...prev,
      lyrics: prev.lyrics.map((s) => (s.id === segId ? patcher(s) : s)),
    }));
  };

  const updateLine = (
    segId: string,
    lineId: string,
    patcher: (line: LyricLine) => LyricLine
  ) => {
    updateSegment(segId, (seg) => ({
      ...seg,
      lines: seg.lines.map((ln) => (ln.id === lineId ? patcher(ln) : ln)),
    }));
  };

  // In All Controls Mode, follow selected timeline item dynamically
  const effectiveMode: WorkflowStep = allControlsMode
    ? selectedItem.kind === 'bgm' || selectedItem.kind === 'video01'
      ? 1
      : selectedItem.kind === 'video02'
        ? 3
        : 4
    : activeStep;

  const laneCount = Math.max(
    config.lyricLaneCount ?? 1,
    config.lyrics.reduce((m, s) => Math.max(m, (s.laneIndex ?? 0) + 1), 1)
  );

  return (
    <aside
      id="studio-right-inspector"
      className="w-full xl:w-80 2xl:w-96 shrink-0 bg-studio-panel border-l border-studio-border flex flex-col min-h-0 h-full"
    >
      {/* Inspector Header */}
      <div className="h-10 px-3 border-b border-studio-border flex items-center justify-between bg-studio-bg/60 shrink-0">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-white truncate">
          <Sliders className="w-3.5 h-3.5 text-studio-cyan shrink-0" />
          <span className="truncate">
            {effectiveMode === 1 && 'Inspector · B1: Âm Lượng BGM & Video 01'}
            {effectiveMode === 2 && 'Inspector · B2: Khung 6.58:1 & Header ★'}
            {effectiveMode === 3 && 'Inspector · B3: Vi Chỉnh ±X/±Y Video 02'}
            {effectiveMode === 4 && 'Inspector · B4: Lyrics & Luminous Auto-Glow'}
          </span>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* ================= B1: BGM VOLUME/TRIM & VIDEO 01 SCALE/BLUR/TRIM ================= */}
        {effectiveMode === 1 && (
          <>
            {/* BGM Volume & Trim */}
            <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-studio-cyan">
                  <Music className="w-3.5 h-3.5" />
                  <span>Âm Lượng & Trim BGM</span>
                </div>
                <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-studio-bg text-studio-cyan">
                  {effectiveBgmDur.toFixed(2)}s
                </span>
              </div>

              <div>
                <div className="flex justify-between text-[11px] text-slate-300 mb-1">
                  <span>Âm lượng nhạc nền</span>
                  <span className="font-mono text-studio-cyan">
                    {Math.round(config.bgm.volume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={config.bgm.volume}
                  onChange={(e) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      bgm: { ...prev.bgm, volume: Number(e.target.value) },
                    }))
                  }
                  className="w-full studio-slider"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">
                    Cắt đầu BGM (s)
                  </label>
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    max={Math.max(0, config.bgm.trimEnd - 0.2)}
                    value={config.bgm.trimStart}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        bgm: {
                          ...prev.bgm,
                          trimStart: clamp(
                            Number(e.target.value),
                            0,
                            Math.max(0, prev.bgm.trimEnd - 0.2)
                          ),
                        },
                      }))
                    }
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">
                    Cắt cuối BGM (s)
                  </label>
                  <input
                    type="number"
                    step={0.1}
                    min={config.bgm.trimStart + 0.2}
                    max={config.bgm.duration}
                    value={config.bgm.trimEnd}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        bgm: {
                          ...prev.bgm,
                          trimEnd: clamp(
                            Number(e.target.value),
                            prev.bgm.trimStart + 0.2,
                            prev.bgm.duration
                          ),
                        },
                      }))
                    }
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Fade-in (s)</label>
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    max={5}
                    value={config.bgm.fadeIn}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        bgm: { ...prev.bgm, fadeIn: Math.max(0, Number(e.target.value)) },
                      }))
                    }
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Fade-out (s)</label>
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    max={5}
                    value={config.bgm.fadeOut}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        bgm: { ...prev.bgm, fadeOut: Math.max(0, Number(e.target.value)) },
                      }))
                    }
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
              </div>
            </div>

            {/* Video 01 Scale, Blur & Trim */}
            <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-400">
                  <Video className="w-3.5 h-3.5" />
                  <span>Video 01 · Trim, Blur & Khung Scale</span>
                </div>
                <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-studio-bg text-blue-300">
                  {effectiveV1Dur.toFixed(2)}s
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Trim đầu</label>
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    max={Math.max(0, config.video01.trimEnd - 0.2)}
                    value={config.video01.trimStart}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        video01: {
                          ...prev.video01,
                          trimStart: clamp(
                            Number(e.target.value),
                            0,
                            Math.max(0, prev.video01.trimEnd - 0.2)
                          ),
                        },
                      }))
                    }
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Trim cuối</label>
                  <input
                    type="number"
                    step={0.1}
                    min={config.video01.trimStart + 0.2}
                    max={config.video01.duration}
                    value={config.video01.trimEnd}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        video01: {
                          ...prev.video01,
                          trimEnd: clamp(
                            Number(e.target.value),
                            prev.video01.trimStart + 0.2,
                            prev.video01.duration
                          ),
                        },
                      }))
                    }
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Tốc độ</label>
                  <input
                    type="number"
                    step={0.05}
                    min={0.25}
                    max={4}
                    value={config.video01.speed}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        video01: {
                          ...prev.video01,
                          speed: clamp(Number(e.target.value), 0.25, 4),
                        },
                      }))
                    }
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
              </div>

              {/* Blur Strength & Dimming */}
              <div>
                <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                  <span>Độ mờ nền Blur (Sigma @1080p)</span>
                  <span className="font-mono text-studio-cyan">
                    {config.activeBar.blurStrength}px
                  </span>
                </div>
                <input
                  type="range"
                  min={6}
                  max={60}
                  step={1}
                  value={config.activeBar.blurStrength}
                  onChange={(e) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      activeBar: {
                        ...prev.activeBar,
                        blurStrength: Number(e.target.value),
                      },
                    }))
                  }
                  className="w-full studio-slider"
                />
              </div>

              {/* Scale / Crop Sliders */}
              <div className="space-y-1.5 pt-1 border-t border-studio-border">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-300">
                    Vùng Crop ({config.video01.crop.width}×{config.video01.crop.height}px)
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenCropWorkspace('video01')}
                    className="text-[11px] flex items-center gap-1 px-2 py-0.5 rounded bg-studio-elevated hover:bg-studio-border text-studio-cyan border border-studio-cyan/30"
                  >
                    <Crop className="w-3 h-3" />
                    Viewport
                  </button>
                </div>

                {(
                  [
                    ['y', 'Vị trí Y', 0, Math.max(0, config.video01.sourceHeight - config.video01.crop.height)],
                    ['width', 'Phóng / Rộng', 120, config.video01.sourceWidth],
                  ] as const
                ).map(([field, label, minV, maxV]) => (
                  <div key={field} className="flex items-center gap-2">
                    <span className="text-[10px] text-slate-400 w-20 shrink-0">{label}</span>
                    <input
                      type="range"
                      min={minV}
                      max={Math.max(minV + 1, maxV)}
                      value={config.video01.crop[field]}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        onUpdateConfig((prev) => {
                          const sw = prev.video01.sourceWidth || 1080;
                          const sh = prev.video01.sourceHeight || 1920;
                          const nextCrop = { ...prev.video01.crop };
                          const lockedRatio =
                            prev.render.aspectRatioPreset === 'custom'
                              ? null
                              : getAspectRatioValue(prev.render);

                          if (field === 'y') {
                            nextCrop.y = clamp(val, 0, Math.max(0, sh - nextCrop.height));
                          } else {
                            nextCrop.width = clamp(val, 120, sw);
                            if (lockedRatio) {
                              nextCrop.height = Math.round(clamp(nextCrop.width / lockedRatio, 120, sh));
                            }
                            nextCrop.x = clamp(
                              Math.round((sw - nextCrop.width) / 2),
                              0,
                              Math.max(0, sw - nextCrop.width)
                            );
                            nextCrop.y = clamp(nextCrop.y, 0, Math.max(0, sh - nextCrop.height));
                          }

                          const nextState = {
                            ...prev,
                            render:
                              prev.render.aspectRatioPreset === 'custom'
                                ? {
                                    ...prev.render,
                                    ...normalizeCustomAspectDimensions(
                                      nextCrop.width,
                                      nextCrop.height
                                    ),
                                  }
                                : prev.render,
                            video01: { ...prev.video01, crop: nextCrop },
                            activeBar: { ...prev.activeBar, alignmentConfirmed: false },
                          };
                          return {
                            ...nextState,
                            video02: {
                              ...nextState.video02,
                              crop: syncVideo2CropFromVideo1(nextState),
                            },
                          };
                        });
                      }}
                      className="flex-1 studio-slider"
                    />
                    <span className="text-[10px] font-mono text-slate-300 w-11 text-right">
                      {config.video01.crop[field]}px
                    </span>
                  </div>
                ))}

                {config.render.aspectRatioPreset === 'custom' && (
                  <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-studio-border/60">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">
                        Tỉ lệ Custom W
                      </label>
                      <input
                        type="number"
                        min={2}
                        value={config.render.customRatioWidth ?? config.video01.crop.width}
                        onChange={(e) => {
                          const w = Math.max(2, Number(e.target.value) || 780);
                          onUpdateConfig((prev) => {
                            const h = Math.max(2, prev.render.customRatioHeight ?? 576);
                            const nextRender = {
                              ...prev.render,
                              ...normalizeCustomAspectDimensions(w, h),
                            };
                            const ratio = getAspectRatioValue(nextRender);
                            return {
                              ...prev,
                              render: nextRender,
                              video01: {
                                ...prev.video01,
                                crop: computeCenteredCropForRatio(
                                  prev.video01.sourceWidth,
                                  prev.video01.sourceHeight,
                                  ratio
                                ),
                              },
                              video02: {
                                ...prev.video02,
                                crop: computeCenteredCropForRatio(
                                  prev.video02.sourceWidth,
                                  prev.video02.sourceHeight,
                                  ratio
                                ),
                              },
                            };
                          });
                        }}
                        className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">
                        Tỉ lệ Custom H
                      </label>
                      <input
                        type="number"
                        min={2}
                        value={config.render.customRatioHeight ?? config.video01.crop.height}
                        onChange={(e) => {
                          const h = Math.max(2, Number(e.target.value) || 576);
                          onUpdateConfig((prev) => {
                            const w = Math.max(2, prev.render.customRatioWidth ?? 780);
                            const nextRender = {
                              ...prev.render,
                              ...normalizeCustomAspectDimensions(w, h),
                            };
                            const ratio = getAspectRatioValue(nextRender);
                            return {
                              ...prev,
                              render: nextRender,
                              video01: {
                                ...prev.video01,
                                crop: computeCenteredCropForRatio(
                                  prev.video01.sourceWidth,
                                  prev.video01.sourceHeight,
                                  ratio
                                ),
                              },
                              video02: {
                                ...prev.video02,
                                crop: computeCenteredCropForRatio(
                                  prev.video02.sourceWidth,
                                  prev.video02.sourceHeight,
                                  ratio
                                ),
                              },
                            };
                          });
                        }}
                        className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {!allControlsMode && (
              <button
                id="step1-next-btn"
                type="button"
                onClick={() => onStepChange(2)}
                className="w-full h-9 rounded-md bg-studio-cyan hover:bg-[#2be4e5] text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
              >
                <span>Sang Bước 2: Khung 6.58 & Theme</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </>
        )}

        {/* ================= B2: 6.58:1 STRIP GEOMETRY, HEADER & STAR ================= */}
        {effectiveMode === 2 && (
          <>
            <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-studio-cyan">
                  Hình Học Dải Cửa Sổ 6.58:1
                </div>
                <button
                  type="button"
                  onClick={() => onOpenCropWorkspace('strip')}
                  className="text-[11px] flex items-center gap-1 px-2 py-0.5 rounded bg-studio-elevated hover:bg-studio-border text-studio-cyan border border-studio-cyan/30"
                >
                  <Crop className="w-3 h-3" />
                  Viewport
                </button>
              </div>

              <div>
                <div className="flex justify-between text-[11px] text-slate-300 mb-1">
                  <span>Vị trí dọc Y% (Dải 6.58:1)</span>
                  <span className="font-mono text-studio-cyan">
                    {(config.activeBar.yNormalized * 100).toFixed(2)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.82}
                  step={0.001}
                  value={config.activeBar.yNormalized}
                  onChange={(e) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      activeBar: {
                        ...prev.activeBar,
                        yNormalized: Number(e.target.value),
                        alignmentConfirmed: false,
                      },
                    }))
                  }
                  className="w-full studio-slider"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] text-slate-300">
                  Mốc bung Blur & Thanh 6.58:1 (activateAt)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    value={config.activeBar.activateAt}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        activeBar: {
                          ...prev.activeBar,
                          activateAt: Math.max(0, Number(e.target.value)),
                        },
                      }))
                    }
                    className="w-20 h-8 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                  <button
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
                    className="flex-1 h-8 rounded bg-studio-elevated hover:bg-studio-border border border-studio-cyan/40 text-xs font-medium text-studio-cyan flex items-center justify-center gap-1"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    <span>Lấy Playhead ({currentTime.toFixed(2)}s)</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1 border-t border-studio-border">
                <div>
                  <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                    <span>Tối nền (Dim)</span>
                    <span className="font-mono text-studio-cyan">
                      {Math.round(config.activeBar.dimOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.75}
                    step={0.02}
                    value={config.activeBar.dimOpacity}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        activeBar: {
                          ...prev.activeBar,
                          dimOpacity: Number(e.target.value),
                        },
                      }))
                    }
                    className="w-full studio-slider"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                    <span>Độ mượt Blur</span>
                    <span className="font-mono text-studio-cyan">
                      {config.activeBar.blurTransitionDuration.toFixed(2)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={2.0}
                    step={0.05}
                    value={config.activeBar.blurTransitionDuration}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        activeBar: {
                          ...prev.activeBar,
                          blurTransitionDuration: Number(e.target.value),
                        },
                      }))
                    }
                    className="w-full studio-slider"
                  />
                </div>
              </div>
            </div>

            {/* Header Title & Star Emblem */}
            <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                  <Star className="w-3.5 h-3.5 text-amber-300" />
                  <span>Cụm Tiêu Đề & Ngôi Sao Xoay ★</span>
                </div>
                <input
                  type="checkbox"
                  checked={config.header.enabled}
                  onChange={(e) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      header: { ...prev.header, enabled: e.target.checked },
                    }))
                  }
                  className="accent-studio-cyan w-3.5 h-3.5 cursor-pointer"
                />
              </div>

              {config.header.enabled && (
                <div className="space-y-2 pt-1">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">
                      Tên bài hát (ALL CAPS · Montserrat ExtraBold)
                    </label>
                    <input
                      type="text"
                      value={config.header.songTitle}
                      onChange={(e) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          header: { ...prev.header, songTitle: e.target.value },
                        }))
                      }
                      className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs text-white focus:outline-none focus:border-studio-cyan"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">
                      Tên nghệ sĩ (– TÊN NGHỆ SĨ –)
                    </label>
                    <input
                      type="text"
                      value={config.header.artistName}
                      onChange={(e) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          header: { ...prev.header, artistName: e.target.value },
                        }))
                      }
                      className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs text-white focus:outline-none focus:border-studio-cyan"
                    />
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] text-slate-300">Biểu tượng ngôi sao (★)</span>
                    <input
                      type="checkbox"
                      checked={config.header.showStar}
                      onChange={(e) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          header: { ...prev.header, showStar: e.target.checked },
                        }))
                      }
                      className="accent-studio-cyan w-3.5 h-3.5 cursor-pointer"
                    />
                  </div>
                  {config.header.showStar && (
                    <div>
                      <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                        <span>Tốc độ xoay sao</span>
                        <span className="font-mono text-studio-cyan">
                          {config.header.starRotationSpeed}°/s
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={180}
                        step={5}
                        value={config.header.starRotationSpeed}
                        onChange={(e) =>
                          onUpdateConfig((prev) => ({
                            ...prev,
                            header: {
                              ...prev.header,
                              starRotationSpeed: Number(e.target.value),
                            },
                          }))
                        }
                        className="w-full studio-slider"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {!allControlsMode && (
              <button
                id="step2-save-next-btn"
                type="button"
                onClick={() => {
                  onUpdateConfig((prev) => ({
                    ...prev,
                    video02: {
                      ...prev.video02,
                      crop: syncVideo2CropFromVideo1(prev),
                    },
                  }));
                  onStepChange(3);
                }}
                className="w-full h-9 rounded-md bg-studio-cyan hover:bg-[#2be4e5] text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
              >
                <span>Sang Bước 3: Cắt & Căn Video 02</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </>
        )}

        {/* ================= B3: ±X / ±Y OFFSET & ALIGNMENT ================= */}
        {effectiveMode === 3 && (
          <>
            <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-studio-spotify">
                  Vi Chỉnh Độ Lệch ±X / ±Y (Dải 6.58:1)
                </div>
                <button
                  type="button"
                  onClick={() => onOpenCropWorkspace('video02')}
                  className="text-[11px] flex items-center gap-1 px-2 py-0.5 rounded bg-studio-elevated hover:bg-studio-border text-studio-spotify border border-studio-spotify/30 shrink-0"
                >
                  <Crop className="w-3 h-3" />
                  Viewport
                </button>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Kéo chuột trực tiếp trên dải 6.58:1 ở khung Preview, mở <strong>Viewport</strong> để chỉnh vùng cắt gốc, hoặc tinh chỉnh từng pixel bên dưới.
              </p>

              {/* Offset Sliders + Numeric Inputs */}
              <div className="space-y-2">
                <div>
                  <div className="flex justify-between text-[11px] text-slate-300 mb-1">
                    <span>Dịch ngang ΔX (px @1080p)</span>
                    <span className="font-mono text-studio-cyan">
                      {config.activeBar.video2OffsetX}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-80}
                    max={80}
                    step={0.5}
                    value={config.activeBar.video2OffsetX}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        activeBar: {
                          ...prev.activeBar,
                          video2OffsetX: Number(e.target.value),
                          alignmentConfirmed: false,
                        },
                      }))
                    }
                    className="w-full studio-slider"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-300 mb-1">
                    <span>Dịch dọc ΔY (px @1080p)</span>
                    <span className="font-mono text-studio-cyan">
                      {config.activeBar.video2OffsetY}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-80}
                    max={80}
                    step={0.5}
                    value={config.activeBar.video2OffsetY}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        activeBar: {
                          ...prev.activeBar,
                          video2OffsetY: Number(e.target.value),
                          alignmentConfirmed: false,
                        },
                      }))
                    }
                    className="w-full studio-slider"
                  />
                </div>
              </div>

              {/* ±1px Precision Pad */}
              <div className="grid grid-cols-5 gap-1">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig((p) => ({
                      ...p,
                      activeBar: {
                        ...p.activeBar,
                        video2OffsetX: Number((p.activeBar.video2OffsetX - 1).toFixed(1)),
                        alignmentConfirmed: false,
                      },
                    }))
                  }
                  className="h-7 rounded bg-studio-bg hover:bg-studio-elevated border border-studio-border text-xs font-mono text-white flex items-center justify-center gap-0.5"
                >
                  <ArrowLeft className="w-3 h-3" /> -X
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig((p) => ({
                      ...p,
                      activeBar: {
                        ...p.activeBar,
                        video2OffsetX: Number((p.activeBar.video2OffsetX + 1).toFixed(1)),
                        alignmentConfirmed: false,
                      },
                    }))
                  }
                  className="h-7 rounded bg-studio-bg hover:bg-studio-elevated border border-studio-border text-xs font-mono text-white flex items-center justify-center gap-0.5"
                >
                  +X <ArrowRight className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig((p) => ({
                      ...p,
                      activeBar: {
                        ...p.activeBar,
                        video2OffsetY: Number((p.activeBar.video2OffsetY - 1).toFixed(1)),
                        alignmentConfirmed: false,
                      },
                    }))
                  }
                  className="h-7 rounded bg-studio-bg hover:bg-studio-elevated border border-studio-border text-xs font-mono text-white flex items-center justify-center gap-0.5"
                >
                  <ArrowUp className="w-3 h-3" /> -Y
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig((p) => ({
                      ...p,
                      activeBar: {
                        ...p.activeBar,
                        video2OffsetY: Number((p.activeBar.video2OffsetY + 1).toFixed(1)),
                        alignmentConfirmed: false,
                      },
                    }))
                  }
                  className="h-7 rounded bg-studio-bg hover:bg-studio-elevated border border-studio-border text-xs font-mono text-white flex items-center justify-center gap-0.5"
                >
                  +Y <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig((p) => ({
                      ...p,
                      activeBar: {
                        ...p.activeBar,
                        video2OffsetX: 0,
                        video2OffsetY: 0,
                      },
                    }))
                  }
                  className="h-7 rounded bg-studio-bg hover:bg-studio-elevated border border-studio-border text-xs text-slate-300 flex items-center justify-center"
                  title="Đặt lại 0, 0"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </div>

              {/* Video 02 Start Frame Scrubber */}
              <div className="pt-2 border-t border-studio-border">
                <div className="flex justify-between text-[11px] text-slate-300 mb-1">
                  <span>Khung hình bắt đầu Video 02</span>
                  <span className="font-mono text-studio-spotify">
                    {clamp(
                      config.activeBar.video2StartTime,
                      config.video02.trimStart,
                      Math.max(config.video02.trimStart, config.video02.trimEnd)
                    ).toFixed(2)}s
                  </span>
                </div>
                <input
                  type="range"
                  min={config.video02.trimStart}
                  max={Math.max(config.video02.trimStart + 0.1, config.video02.trimEnd)}
                  step={0.05}
                  value={clamp(
                    config.activeBar.video2StartTime,
                    config.video02.trimStart,
                    Math.max(config.video02.trimStart, config.video02.trimEnd)
                  )}
                  onChange={(e) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      activeBar: {
                        ...prev.activeBar,
                        video2StartTime: clamp(
                          Number(e.target.value),
                          prev.video02.trimStart,
                          Math.max(prev.video02.trimStart, prev.video02.trimEnd)
                        ),
                      },
                    }))
                  }
                  className="w-full studio-slider"
                />
              </div>

              <div
                className={`rounded p-2 text-xs flex items-center gap-2 border ${
                  config.activeBar.alignmentConfirmed
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {config.activeBar.alignmentConfirmed
                    ? 'Đã xác nhận 2 thanh nhạc khớp chuẩn.'
                    : 'Chưa khóa xác nhận khớp 2 thanh nhạc.'}
                </span>
              </div>
            </div>

            {!allControlsMode && (
              <button
                type="button"
                onClick={() => {
                  onUpdateConfig((prev) => ({
                    ...prev,
                    activeBar: { ...prev.activeBar, alignmentConfirmed: true },
                  }));
                  onStepChange(4);
                }}
                className="w-full h-9 rounded-md bg-studio-spotify hover:bg-[#22d462] text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Xác nhận khớp → Sang Bước 4: Lyrics</span>
              </button>
            )}
          </>
        )}

        {/* ================= B4: LYRICS, DEPTH LANE & LUMINOUS AUTO-GLOW ================= */}
        {effectiveMode === 4 && (
          <>
            {/* Quick Segment Selector + Tap-Sync Trigger */}
            <div className="flex items-center gap-1.5 min-w-0">
              <select
                aria-label="Chọn đoạn lời đang chỉnh"
                value={activeSegment?.id ?? ''}
                onChange={(e) =>
                  onSelectItem({ kind: 'lyric', segmentId: e.target.value })
                }
                className="flex-1 min-w-0 h-8 rounded bg-studio-surface border border-studio-border px-2 text-xs text-white focus:outline-none focus:border-studio-cyan truncate"
              >
                {config.lyrics.map((seg, i) => (
                  <option key={seg.id} value={seg.id}>
                    #{i + 1} [L{(seg.laneIndex ?? 0) + 1}] ({seg.startTime.toFixed(1)}s–{seg.endTime.toFixed(1)}s):{' '}
                    {seg.lines[0]?.text?.slice(0, 20) || ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={onOpenTapSync}
                className="h-8 px-2.5 rounded bg-studio-cyan text-slate-950 font-semibold text-xs flex items-center gap-1 shrink-0"
              >
                <Mic2 className="w-3.5 h-3.5" />
                <span>Tap-Sync</span>
              </button>
            </div>

            {selectedSegmentIds.length > 1 && (
              <div className="rounded-lg bg-studio-cyan/10 border border-studio-cyan/40 px-2.5 py-2 flex items-center justify-between gap-2 text-xs">
                <span className="text-studio-cyan font-semibold">
                  Đang chọn {selectedSegmentIds.length} đoạn lời
                </span>
                <button
                  type="button"
                  onClick={onDeleteSelected}
                  className="px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 text-[11px] font-medium"
                >
                  Xóa hết (Del)
                </button>
              </div>
            )}

            {activeSegment ? (
              <>
                {/* Depth Lane, Timing & Luminous Auto-Glow */}
                <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Palette className="w-3.5 h-3.5 text-studio-crimson" />
                      Tầng Hiển Thị (Layer), Màu & Auto-Glow
                    </span>
                  </div>

                  {/* Timing + Depth Lane */}
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">
                        Bắt đầu (s)
                      </label>
                      <input
                        type="number"
                        step={0.05}
                        min={0}
                        value={activeSegment.startTime}
                        onChange={(e) =>
                          updateSegment(activeSegment.id, (s) =>
                            trimLyricSegmentLeft(s, Math.max(0, Number(e.target.value)))
                          )
                        }
                        className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">
                        Kết thúc (s)
                      </label>
                      <input
                        type="number"
                        step={0.05}
                        min={activeSegment.startTime + 0.2}
                        value={activeSegment.endTime}
                        onChange={(e) =>
                          updateSegment(activeSegment.id, (s) => ({
                            ...s,
                            endTime: Math.max(s.startTime + 0.2, Number(e.target.value)),
                          }))
                        }
                        className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1 flex items-center gap-1">
                        <Layers className="w-2.5 h-2.5 text-studio-cyan" />
                        Layer
                      </label>
                      <select
                        value={activeSegment.laneIndex ?? 0}
                        onChange={(e) => {
                          const desiredLane = Number(e.target.value);
                          onUpdateConfig((prev) => {
                            const resolved = resolveNonOverlappingLane({
                              segments: prev.lyrics,
                              startTime: activeSegment.startTime,
                              endTime: activeSegment.endTime,
                              preferredLane: desiredLane,
                              currentLaneCount: prev.lyricLaneCount ?? laneCount,
                              excludeSegmentId: activeSegment.id,
                            });
                            const moved = prev.lyrics.map((s) =>
                              s.id === activeSegment.id
                                ? { ...s, laneIndex: resolved.laneIndex }
                                : s
                            );
                            const compacted = compactLyricLanes(moved);
                            return {
                              ...prev,
                              lyricLaneCount: compacted.laneCount,
                              lyrics: compacted.lyrics,
                            };
                          });
                        }}
                        className="w-full h-7 rounded bg-studio-bg border border-studio-border px-1.5 text-xs text-studio-cyan font-mono"
                      >
                        {Array.from({ length: laneCount + 1 }).map((_, idx) => (
                          <option key={idx} value={idx}>
                            {idx === 0
                              ? 'L1 (Trên cùng)'
                              : idx === laneCount
                                ? `+ L${idx + 1} (Mới)`
                                : `L${idx + 1}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* 4 Color Modes */}
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">
                      Chế độ phối màu 2 dòng
                    </label>
                    <select
                      value={activeSegment.colorMode}
                      onChange={(e) =>
                        updateSegment(activeSegment.id, (s) => ({
                          ...s,
                          colorMode: e.target.value as LyricColorMode,
                        }))
                      }
                      className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs text-white"
                    >
                      <option value="white-all">1. white-all — Trắng toàn bộ 2 dòng</option>
                      <option value="white-accent">
                        2. white-accent — Dòng trên Trắng · Dòng dưới Màu nhấn
                      </option>
                      <option value="accent-all">3. accent-all — Màu nhấn cả 2 dòng</option>
                      <option value="white-to-accent">
                        4. white-to-accent — Trắng chuyển mượt sang Màu nhấn
                      </option>
                    </select>
                  </div>

                  {/* Accent Color Mood Presets + Custom Hex */}
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1.5">
                      Màu nhấn cảm xúc
                    </label>
                    <div className="grid grid-cols-3 gap-1.5 mb-2">
                      {ACCENT_COLOR_PRESETS.map((preset) => {
                        const isMatch =
                          activeSegment.accentColor.toUpperCase() === preset.hex.toUpperCase();
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() =>
                              updateSegment(activeSegment.id, (s) => ({
                                ...s,
                                accentColor: preset.hex,
                              }))
                            }
                            title={preset.mood}
                            className={`h-7 px-2 rounded border text-[11px] flex items-center gap-1.5 transition-all ${
                              isMatch
                                ? 'bg-studio-bg border-studio-cyan text-white font-semibold'
                                : 'bg-studio-bg/60 border-studio-border text-slate-300 hover:border-slate-500'
                            }`}
                          >
                            <span
                              className="w-3 h-3 rounded-full shrink-0 border border-white/20"
                              style={{ backgroundColor: preset.hex }}
                            />
                            <span className="truncate">{preset.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={activeSegment.accentColor}
                        onChange={(e) =>
                          updateSegment(activeSegment.id, (s) => ({
                            ...s,
                            accentColor: e.target.value.toUpperCase(),
                          }))
                        }
                        className="w-8 h-7 rounded bg-studio-bg border border-studio-border cursor-pointer p-0.5"
                      />
                      <input
                        type="text"
                        value={activeSegment.accentColor}
                        onChange={(e) =>
                          updateSegment(activeSegment.id, (s) => ({
                            ...s,
                            accentColor: e.target.value,
                          }))
                        }
                        placeholder="#D93838"
                        className="flex-1 h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                      />
                    </div>
                  </div>

                  {activeSegment.colorMode === 'white-to-accent' && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div>
                        <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                          <span>Mốc chuyển màu</span>
                          <span className="font-mono text-studio-cyan">
                            {Math.round(activeSegment.colorTransitionProgress * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.1}
                          max={0.95}
                          step={0.05}
                          value={activeSegment.colorTransitionProgress}
                          onChange={(e) =>
                            updateSegment(activeSegment.id, (s) => ({
                              ...s,
                              colorTransitionProgress: Number(e.target.value),
                            }))
                          }
                          className="w-full studio-slider"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                          <span>Độ mượt chuyển</span>
                          <span className="font-mono text-studio-cyan">
                            {activeSegment.colorTransitionDuration.toFixed(2)}s
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.1}
                          max={1.5}
                          step={0.05}
                          value={activeSegment.colorTransitionDuration}
                          onChange={(e) =>
                            updateSegment(activeSegment.id, (s) => ({
                              ...s,
                              colorTransitionDuration: Number(e.target.value),
                            }))
                          }
                          className="w-full studio-slider"
                        />
                      </div>
                    </div>
                  )}

                  {/* Luminous Auto-Glow Controls (Auto / Custom + Intensity 0-100%) */}
                  <div className="rounded-md bg-studio-bg/80 border border-studio-border p-2.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-amber-200 flex items-center gap-1">
                        <Sun className="w-3.5 h-3.5 text-amber-300" />
                        Luminous Auto-Glow
                      </span>
                      <div className="flex bg-studio-panel p-0.5 rounded border border-studio-border text-[10px]">
                        {(['auto', 'custom'] as LyricGlowMode[]).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() =>
                              updateSegment(activeSegment.id, (s) => ({
                                ...s,
                                glowMode: mode,
                              }))
                            }
                            className={`px-2 py-0.5 rounded transition-colors ${
                              (activeSegment.glowMode ?? 'auto') === mode
                                ? 'bg-studio-cyan text-slate-950 font-bold'
                                : 'text-slate-300'
                            }`}
                          >
                            {mode === 'auto' ? 'Auto' : 'Tùy chọn'}
                          </button>
                        ))}
                      </div>
                    </div>

                    {(activeSegment.glowMode ?? 'auto') === 'custom' && (
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] text-slate-400">Màu Glow:</span>
                        <input
                          type="color"
                          value={activeSegment.customGlowColor || activeSegment.accentColor}
                          onChange={(e) =>
                            updateSegment(activeSegment.id, (s) => ({
                              ...s,
                              customGlowColor: e.target.value.toUpperCase(),
                            }))
                          }
                          className="w-7 h-6 rounded bg-studio-panel border border-studio-border cursor-pointer p-0.5"
                        />
                        <input
                          type="text"
                          value={activeSegment.customGlowColor || activeSegment.accentColor}
                          onChange={(e) =>
                            updateSegment(activeSegment.id, (s) => ({
                              ...s,
                              customGlowColor: e.target.value,
                            }))
                          }
                          className="flex-1 h-6 rounded bg-studio-panel border border-studio-border px-2 text-[11px] font-mono text-white"
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                          <span>Cường độ Glow</span>
                          <span className="font-mono text-studio-cyan">
                            {Math.round(activeSegment.glowIntensity * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={activeSegment.glowIntensity}
                          onChange={(e) =>
                            updateSegment(activeSegment.id, (s) => ({
                              ...s,
                              glowIntensity: Number(e.target.value),
                            }))
                          }
                          className="w-full studio-slider"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                          <span>Cỡ chữ / Vị trí Y</span>
                          <span className="font-mono text-studio-cyan">
                            {Math.round(activeSegment.fontScale * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.65}
                          max={1.45}
                          step={0.05}
                          value={activeSegment.fontScale}
                          onChange={(e) =>
                            updateSegment(activeSegment.id, (s) => ({
                              ...s,
                              fontScale: Number(e.target.value),
                            }))
                          }
                          className="w-full studio-slider"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                        <span>Tọa độ dọc Lyrics Y%</span>
                        <span className="font-mono text-studio-cyan">
                          {Math.round((activeSegment.yNormalized ?? 0.78) * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.45}
                        max={0.92}
                        step={0.01}
                        value={activeSegment.yNormalized ?? 0.78}
                        onChange={(e) =>
                          updateSegment(activeSegment.id, (s) => ({
                            ...s,
                            yNormalized: Number(e.target.value),
                          }))
                        }
                        className="w-full studio-slider"
                      />
                    </div>
                  </div>
                </div>

                {/* Per-Line Independent Kinetic & Timing Controls */}
                {activeSegment.lines.map((line, lineIdx) => {
                  const hasTappedTimestamps = line.words.some((w) => w.startTime !== null);

                  return (
                    <div
                      key={line.id}
                      className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-studio-cyan flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5" />
                          Dòng {lineIdx + 1} (Fixed-Slot)
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
                            hasTappedTimestamps
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-amber-500/15 text-amber-200'
                          }`}
                        >
                          {hasTappedTimestamps ? 'Tap-Sync' : 'Tự chia đều'}
                        </span>
                      </div>

                      <div>
                        <input
                          type="text"
                          value={line.text}
                          onChange={(e) => {
                            const newText = e.target.value;
                            const tokens = tokenizeWords(newText);
                            updateLine(activeSegment.id, line.id, (prevLine) => ({
                              ...prevLine,
                              text: newText,
                              words: tokens.map((tok, wIdx) => ({
                                text: tok,
                                startTime:
                                  prevLine.words[wIdx]?.text === tok
                                    ? prevLine.words[wIdx].startTime
                                    : prevLine.words[wIdx]?.startTime ?? null,
                              })),
                            }));
                          }}
                          placeholder={`Nhập lời dòng ${lineIdx + 1}...`}
                          className="w-full h-8 rounded bg-studio-bg border border-studio-border px-2.5 text-xs font-medium text-white focus:outline-none focus:border-studio-cyan"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-1">
                            Kiểu hiện chữ
                          </label>
                          <select
                            value={line.revealMode}
                            onChange={(e) =>
                              updateLine(activeSegment.id, line.id, (ln) => ({
                                ...ln,
                                revealMode: e.target.value as RevealMode,
                              }))
                            }
                            className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs text-white"
                          >
                            <option value="word-by-word">Từng từ (Fixed-Slot)</option>
                            <option value="line-by-line">Từng câu (Cả dòng)</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[10px] text-slate-400 mb-1">
                            Hướng trượt Vào
                          </label>
                          <select
                            value={line.entryDirection}
                            onChange={(e) =>
                              updateLine(activeSegment.id, line.id, (ln) => ({
                                ...ln,
                                entryDirection: e.target.value as EntryDirection,
                              }))
                            }
                            className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs text-white"
                          >
                            <option value="left">Từ trái sang</option>
                            <option value="right">Từ phải sang</option>
                            <option value="top">Từ trên xuống</option>
                            <option value="bottom">Từ dưới lên</option>
                            <option value="none">Chỉ Fade</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-1">
                            Trượt (px)
                          </label>
                          <input
                            type="number"
                            step={2}
                            min={0}
                            max={120}
                            value={line.entryDistance}
                            onChange={(e) =>
                              updateLine(activeSegment.id, line.id, (ln) => ({
                                ...ln,
                                entryDistance: Math.max(0, Number(e.target.value)),
                              }))
                            }
                            className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-1">
                            TG Vào (s)
                          </label>
                          <input
                            type="number"
                            step={0.05}
                            min={0.05}
                            max={2}
                            value={line.entryDuration}
                            onChange={(e) =>
                              updateLine(activeSegment.id, line.id, (ln) => ({
                                ...ln,
                                entryDuration: Math.max(0.05, Number(e.target.value)),
                              }))
                            }
                            className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-1">
                            Fade Ra (s)
                          </label>
                          <input
                            type="number"
                            step={0.05}
                            min={0.05}
                            max={2}
                            value={line.exitDuration}
                            onChange={(e) =>
                              updateLine(activeSegment.id, line.id, (ln) => ({
                                ...ln,
                                exitDuration: Math.max(0.05, Number(e.target.value)),
                              }))
                            }
                            className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                          />
                        </div>
                      </div>

                      {hasTappedTimestamps ? (
                        <div className="space-y-1.5 pt-1 border-t border-studio-border">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] text-slate-400">
                              Mốc thời gian từng từ (giây):
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updateLine(activeSegment.id, line.id, (ln) => ({
                                  ...ln,
                                  words: ln.words.map((w) => ({ ...w, startTime: null })),
                                }))
                              }
                              className="text-[10px] text-amber-300 hover:underline flex items-center gap-0.5"
                            >
                              <RotateCcw className="w-2.5 h-2.5" />
                              Chia đều
                            </button>
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            {line.words.map((w, wIdx) => (
                              <div
                                key={`${line.id}-w-${wIdx}`}
                                className="rounded bg-studio-bg border border-studio-border px-1.5 py-1"
                              >
                                <div className="text-[10px] text-slate-300 truncate font-semibold uppercase">
                                  {w.text}
                                </div>
                                <input
                                  type="number"
                                  step={0.05}
                                  min={0}
                                  value={w.startTime ?? line.manualStartTime}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    updateLine(activeSegment.id, line.id, (ln) => ({
                                      ...ln,
                                      words: ln.words.map((item, idx) =>
                                        idx === wIdx ? { ...item, startTime: val } : item
                                      ),
                                    }));
                                  }}
                                  className="w-full bg-transparent text-[11px] font-mono text-studio-cyan focus:outline-none"
                                />
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2 pt-1 border-t border-studio-border">
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-1">
                              Bắt đầu dòng (s)
                            </label>
                            <input
                              type="number"
                              step={0.05}
                              min={0}
                              value={line.manualStartTime}
                              onChange={(e) =>
                                updateLine(activeSegment.id, line.id, (ln) => ({
                                  ...ln,
                                  manualStartTime: Math.max(0, Number(e.target.value)),
                                }))
                              }
                              className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-1">
                              Tổng TG chia đều (s)
                            </label>
                            <input
                              type="number"
                              step={0.05}
                              min={0.15}
                              value={line.manualDuration}
                              onChange={(e) =>
                                updateLine(activeSegment.id, line.id, (ln) => ({
                                  ...ln,
                                  manualDuration: Math.max(0.15, Number(e.target.value)),
                                }))
                              }
                              className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            ) : (
              <div className="rounded-lg border border-dashed border-studio-border p-6 text-center text-xs text-slate-400">
                Chọn 1 đoạn Lyrics hoặc mở <strong>Tap-Sync</strong> để bắt đầu.
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
