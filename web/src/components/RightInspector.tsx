'use client';

import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Crop,
  Crosshair,
  Mic2,
  Music,
  Palette,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Video,
} from 'lucide-react';
import {
  ACCENT_COLOR_PRESETS,
  ASPECT_RATIO_OPTIONS,
  AspectRatioPreset,
  EntryDirection,
  LyricColorMode,
  LyricLine,
  LyricSegment,
  ProjectConfig,
  RevealMode,
  computeCenteredCropForRatio,
  getAspectRatioValue,
  getEffectiveBgmDuration,
  getEffectiveVideoDuration,
  tokenizeWords,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import { SelectedTimelineItem, WorkflowStep } from '@/lib/studio-types';

interface RightInspectorProps {
  config: ProjectConfig;
  activeStep: WorkflowStep;
  selectedItem: SelectedTimelineItem;
  currentTime: number;
  directCropMode: boolean;
  onToggleDirectCropMode: () => void;
  onStepChange: (step: WorkflowStep) => void;
  onSelectItem: (item: SelectedTimelineItem) => void;
  onOpenTapSync: () => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

export default function RightInspector({
  config,
  activeStep,
  selectedItem,
  currentTime,
  directCropMode,
  onToggleDirectCropMode,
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

  return (
    <aside
      id="studio-right-inspector"
      className="w-80 lg:w-96 shrink-0 bg-studio-panel border-l border-studio-border flex flex-col min-h-0"
    >
      {/* Inspector Header */}
      <div className="h-10 px-3 border-b border-studio-border flex items-center justify-between bg-studio-bg/50">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
          <Sliders className="w-3.5 h-3.5 text-studio-cyan" />
          <span>
            {activeStep === 1 && 'Inspector · Bước 1: BGM & Video 01'}
            {activeStep === 2 && 'Inspector · Bước 2: Khung 6.58:1 & Blur'}
            {activeStep === 3 && 'Inspector · Bước 3: Đối chiếu Video 02'}
            {activeStep === 4 && 'Inspector · Bước 4: Lyrics & Animation'}
          </span>
        </div>
      </div>

      {/* Inspector Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3.5">
        {/* ================= STEP 1: BGM FIRST -> VIDEO 01 ================= */}
        {activeStep === 1 && (
          <>
            {/* Part 1: BGM Audio */}
            <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-studio-cyan">
                  <Music className="w-3.5 h-3.5" />
                  <span>1. Chỉnh BGM Trước (Chốt Thời Lượng)</span>
                </div>
                <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-studio-bg text-studio-cyan">
                  Tổng: {effectiveBgmDur.toFixed(2)}s
                </span>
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
                  <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                    <span>Tốc độ BGM</span>
                    <span className="font-mono text-studio-cyan">{config.bgm.speed.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={config.bgm.speed}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        bgm: { ...prev.bgm, speed: Number(e.target.value) },
                      }))
                    }
                    className="w-full studio-slider"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                    <span>Âm lượng</span>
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
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">
                    Fade-in nhạc (s)
                  </label>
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
                  <label className="block text-[10px] text-slate-400 mb-1">
                    Fade-out nhạc (s)
                  </label>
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

            {/* Part 2: Video 01 Trim, Speed & Crop */}
            <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-400">
                  <Video className="w-3.5 h-3.5" />
                  <span>2. Chỉnh Video 01 & Khung Crop</span>
                </div>
                <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-studio-bg text-blue-300">
                  {effectiveV1Dur.toFixed(2)}s
                  {effectiveV1Dur < effectiveBgmDur ? ' (+Giữ cuối)' : ''}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Cắt đầu (s)</label>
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
                  <label className="block text-[10px] text-slate-400 mb-1">Cắt cuối (s)</label>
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

              {/* Aspect Ratio Preset */}
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Tỉ lệ khung hình đầu ra (Mặc định 780:576 ≈ 5 bài Spotify)
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {ASPECT_RATIO_OPTIONS.map((opt) => (
                    <button
                      key={opt.preset}
                      type="button"
                      onClick={() =>
                        onUpdateConfig((prev) => {
                          const nextRender = {
                            ...prev.render,
                            aspectRatioPreset: opt.preset as AspectRatioPreset,
                          };
                          const ratio = getAspectRatioValue(nextRender);
                          const c1 = computeCenteredCropForRatio(
                            prev.video01.sourceWidth,
                            prev.video01.sourceHeight,
                            ratio
                          );
                          const nextState = {
                            ...prev,
                            render: nextRender,
                            video01: { ...prev.video01, crop: c1 },
                          };
                          return {
                            ...nextState,
                            video02: {
                              ...nextState.video02,
                              crop: syncVideo2CropFromVideo1(nextState),
                            },
                          };
                        })
                      }
                      className={`h-7 rounded text-xs font-medium border transition-colors ${
                        config.render.aspectRatioPreset === opt.preset
                          ? 'bg-studio-cyan/15 border-studio-cyan text-studio-cyan'
                          : 'bg-studio-bg border-studio-border text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {config.render.aspectRatioPreset === 'custom' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Tỉ lệ Ngang (W)</label>
                    <input
                      type="number"
                      min={1}
                      value={config.render.customRatioWidth ?? 780}
                      onChange={(e) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          render: {
                            ...prev.render,
                            customRatioWidth: Math.max(1, Number(e.target.value)),
                          },
                        }))
                      }
                      className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Tỉ lệ Dọc (H)</label>
                    <input
                      type="number"
                      min={1}
                      value={config.render.customRatioHeight ?? 576}
                      onChange={(e) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          render: {
                            ...prev.render,
                            customRatioHeight: Math.max(1, Number(e.target.value)),
                          },
                        }))
                      }
                      className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                    />
                  </div>
                </div>
              )}

              {/* Crop X / Y / W / H Sliders */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-300">
                     Tọa độ Crop ({config.video01.sourceWidth}×{config.video01.sourceHeight}px)
                  </span>
                  <button
                    type="button"
                    onClick={onToggleDirectCropMode}
                    className={`text-[11px] flex items-center gap-1 px-2 py-0.5 rounded ${
                      directCropMode
                        ? 'bg-studio-cyan text-slate-950 font-semibold'
                        : 'bg-studio-elevated text-studio-cyan'
                    }`}
                  >
                    <Crop className="w-3 h-3" />
                    {directCropMode ? 'Xong Crop' : 'Kéo trên Player'}
                  </button>
                </div>

                {(
                  [
                    ['x', 'Crop X', 0, Math.max(0, config.video01.sourceWidth - config.video01.crop.width)],
                    ['y', 'Crop Y', 0, Math.max(0, config.video01.sourceHeight - config.video01.crop.height)],
                    ['width', 'Rộng (W)', 64, config.video01.sourceWidth],
                    ['height', 'Cao (H)', 64, config.video01.sourceHeight],
                  ] as const
                ).map(([field, label, minV, maxV]) => (
                  <div key={field} className="flex items-center gap-2">
                    <span className="text-[10px] text-slate-400 w-14 shrink-0">{label}</span>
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

                          if (field === 'x') {
                            nextCrop.x = clamp(val, 0, Math.max(0, sw - nextCrop.width));
                          } else if (field === 'y') {
                            nextCrop.y = clamp(val, 0, Math.max(0, sh - nextCrop.height));
                          } else if (field === 'width') {
                            nextCrop.width = clamp(val, 64, sw);
                            if (lockedRatio) {
                              nextCrop.height = Math.round(clamp(nextCrop.width / lockedRatio, 64, sh));
                            }
                            nextCrop.x = clamp(nextCrop.x, 0, Math.max(0, sw - nextCrop.width));
                            nextCrop.y = clamp(nextCrop.y, 0, Math.max(0, sh - nextCrop.height));
                          } else if (field === 'height') {
                            nextCrop.height = clamp(val, 64, sh);
                            if (lockedRatio) {
                              nextCrop.width = Math.round(clamp(nextCrop.height * lockedRatio, 64, sw));
                            }
                            nextCrop.x = clamp(nextCrop.x, 0, Math.max(0, sw - nextCrop.width));
                            nextCrop.y = clamp(nextCrop.y, 0, Math.max(0, sh - nextCrop.height));
                          }

                          const nextState = {
                            ...prev,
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
              </div>
            </div>

            <button
              id="step1-next-btn"
              type="button"
              onClick={() => onStepChange(2)}
              className="w-full h-9 rounded-md bg-studio-cyan hover:bg-[#2be4e5] text-slate-950 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors"
            >
              <span>Tiếp tục sang Bước 2: Định vị khung 6.58:1</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        {/* ================= STEP 2: 6.58:1 WINDOW & BLUR ================= */}
        {activeStep === 2 && (
          <>
            <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-3">
              <div className="text-xs font-semibold text-studio-cyan">
                Định Vị Ô Cửa Sổ Thanh Nhạc 6.58:1
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Tua Playhead đến thời điểm danh sách Spotify vừa dừng cuộn, kéo khung sáng{' '}
                <strong>6.58:1</strong> trên màn hình khớp với dòng bài hát mục tiêu rồi bấm{' '}
                <strong>Lấy mốc hiện tại</strong>.
              </p>

              {/* Y% Slider */}
              <div>
                <div className="flex justify-between text-[11px] text-slate-300 mb-1">
                  <span>Tọa độ dọc Y% (Khung 6.58:1)</span>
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

              {/* activateAt */}
              <div className="space-y-1.5">
                <label className="block text-[11px] text-slate-300">
                  Thời điểm kích hoạt Blur & Video 02 (activateAt)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    max={effectiveBgmDur}
                    value={config.activeBar.activateAt}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        activeBar: {
                          ...prev.activeBar,
                          activateAt: clamp(Number(e.target.value), 0, effectiveBgmDur),
                        },
                      }))
                    }
                    className="w-24 h-8 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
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
                    <span>Lấy mốc hiện tại ({currentTime.toFixed(2)}s)</span>
                  </button>
                </div>
              </div>

              {/* Blur Strength, Dim Opacity, Blur Transition Duration */}
              <div className="space-y-2 pt-1 border-t border-studio-border">
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Độ mờ Gaussian Blur (Sigma @1080p)</span>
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

                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Làm tối nền (Dim Opacity)</span>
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
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Thời lượng bung mờ (Transition)</span>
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
              className="w-full h-9 rounded-md bg-studio-cyan hover:bg-[#2be4e5] text-slate-950 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors"
            >
              <span>Lưu thông số & Áp tự động sang Bước 3</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        {/* ================= STEP 3: VIDEO 02 ALIGNMENT ================= */}
        {activeStep === 3 && (
          <>
            <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-studio-spotify">
                  Đồng Bộ Khung Crop Video 01 → Video 02
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      video02: {
                        ...prev.video02,
                        crop: syncVideo2CropFromVideo1(prev),
                      },
                    }))
                  }
                  className="text-[11px] text-studio-cyan hover:underline flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  Đồng bộ lại
                </button>
              </div>

              <div className="rounded bg-studio-bg p-2 text-[11px] font-mono text-slate-300 space-y-1">
                <div>
                  Crop V2: x={config.video02.crop.x}, y={config.video02.crop.y},{' '}
                  {config.video02.crop.width}×{config.video02.crop.height}px
                </div>
                <div>
                  Khung 6.58:1: Y={(config.activeBar.yNormalized * 100).toFixed(2)}% · Mốc{' '}
                  {config.activeBar.activateAt.toFixed(2)}s
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">
                    Bù ngang ΔX (px @1080p)
                  </label>
                  <input
                    type="number"
                    step={1}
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
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">
                    Bù dọc ΔY (px @1080p)
                  </label>
                  <input
                    type="number"
                    step={1}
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
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">
                    Mốc Video 02 (video2StartTime)
                  </label>
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    max={config.video02.duration}
                    value={config.activeBar.video2StartTime}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        activeBar: {
                          ...prev.activeBar,
                          video2StartTime: clamp(
                            Number(e.target.value),
                            0,
                            prev.video02.duration
                          ),
                        },
                      }))
                    }
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">
                    Tốc độ sóng nhạc V2
                  </label>
                  <input
                    type="number"
                    step={0.05}
                    min={0.5}
                    max={2}
                    value={config.video02.speed}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        video02: {
                          ...prev.video02,
                          speed: clamp(Number(e.target.value), 0.5, 2),
                        },
                      }))
                    }
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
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
                    ? 'Đã khóa xác nhận 2 thanh nhạc khớp 100%.'
                    : 'Hãy kiểm tra 2 ảnh bên trái và bấm nút Xác nhận khớp.'}
                </span>
              </div>
            </div>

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
              <span>Xác nhận 2 thanh nhạc đã khớp → Sang Bước 4</span>
            </button>
          </>
        )}

        {/* ================= STEP 4: KINETIC LYRICS & PER-LINE CONTROLS ================= */}
        {activeStep === 4 && (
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
                    Đoạn #{i + 1} ({seg.startTime.toFixed(1)}s–{seg.endTime.toFixed(1)}s):{' '}
                    {seg.lines[0]?.text?.slice(0, 22) || ''}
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

            {activeSegment ? (
              <>
                {/* Segment Timing, Color Mode, Mood Presets & Glow */}
                <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Palette className="w-3.5 h-3.5 text-studio-crimson" />
                      Màu Sắc & Glow Cho Đoạn
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      {activeSegment.id}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">
                        Bắt đầu đoạn (s)
                      </label>
                      <input
                        type="number"
                        step={0.05}
                        min={0}
                        value={activeSegment.startTime}
                        onChange={(e) =>
                          updateSegment(activeSegment.id, (s) => ({
                            ...s,
                            startTime: Math.max(0, Number(e.target.value)),
                          }))
                        }
                        className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">
                        Kết thúc đoạn (s)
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
                        4. white-to-accent — Trắng chuyển mượt sang Màu nhấn + Glow
                      </option>
                    </select>
                  </div>

                  {/* Accent Color Mood Presets + Custom Hex */}
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1.5">
                      Bảng màu nhấn theo cảm xúc + Mã Hex tự do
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

                  {/* Glow & Font Scale */}
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div>
                      <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                        <span>Outer Glow (3-Pass)</span>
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
                        <span>Tỉ lệ cỡ chữ</span>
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
                          Dòng {lineIdx + 1} (Fixed-Slot Kinetic)
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
                            hasTappedTimestamps
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-amber-500/15 text-amber-200'
                          }`}
                        >
                          {hasTappedTimestamps ? 'Đã căn Tap-Sync' : 'Chia đều tự động'}
                        </span>
                      </div>

                      {/* Lyric Line Text Input */}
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

                      {/* Reveal Mode & Entry Direction */}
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
                            <option value="left">Từ trái sang (Mặc định)</option>
                            <option value="right">Từ phải sang</option>
                            <option value="top">Từ trên xuống</option>
                            <option value="bottom">Từ dưới lên</option>
                            <option value="none">Không trượt (Chỉ Fade)</option>
                          </select>
                        </div>
                      </div>

                      {/* Slide Distance, Entry Duration, Exit Fade-out */}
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

                      {/* Timing Section: Either Tapped Word Timestamps OR Manual Start + Duration Auto-Divide */}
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
                              Chuyển sang chia đều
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
                Chọn 1 đoạn Lyrics bên trái hoặc mở <strong>Tap-Sync</strong> để bắt đầu.
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
