'use client';

import React, { useRef } from 'react';
import {
  Copy,
  Crop,
  FileAudio,
  FileDown,
  FileUp,
  FolderOpen,
  Gauge,
  Layers,
  Mic2,
  Palette,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Type,
  Video,
  Wand2,
} from 'lucide-react';
import {
  ACCENT_COLOR_PRESETS,
  ASPECT_RATIO_OPTIONS,
  AspectRatioPreset,
  LyricSegment,
  ProjectConfig,
  computeCenteredCropForRatio,
  createDefaultLyricLine,
  getAspectRatioValue,
  getEffectiveBgmDuration,
  normalizeCustomAspectDimensions,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import { compactLyricLanes } from '../../../shared/timeline-utils';
import {
  CropWorkspaceTarget,
  LeftPanelTab,
  LoadedMediaStatus,
  SelectedTimelineItem,
  WorkflowStep,
} from '@/lib/studio-types';
import { formatTimecode } from '@/lib/audio-utils';

interface LeftPanelProps {
  config: ProjectConfig;
  activeStep: WorkflowStep;
  allControlsMode: boolean;
  activeTab: LeftPanelTab;
  onTabChange: (tab: LeftPanelTab) => void;
  mediaStatus: LoadedMediaStatus;
  selectedItem: SelectedTimelineItem;
  selectedSegmentIds: string[];
  currentTime: number;
  onSelectItem: (item: SelectedTimelineItem) => void;
  onToggleSelectSegment: (segmentId: string, multi: boolean) => void;
  onOpenCropWorkspace: (target: CropWorkspaceTarget) => void;
  onSeek: (time: number) => void;
  onUploadBgm: (file: File) => void;
  onUploadVideo01: (file: File) => void;
  onUploadVideo02: (file: File) => void;
  onLoadSyntheticDemo: () => void;
  onOpenTapSync: () => void;
  onDuplicateSegmentById: (segmentId: string) => void;
  onAddPersistentLane: () => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

const BGM_SPEED_PRESETS = [0.75, 0.9, 1.0, 1.1, 1.25];

export default function LeftPanel({
  config,
  activeStep,
  allControlsMode,
  activeTab,
  onTabChange,
  mediaStatus,
  selectedItem,
  selectedSegmentIds,
  currentTime,
  onSelectItem,
  onToggleSelectSegment,
  onOpenCropWorkspace,
  onSeek,
  onUploadBgm,
  onUploadVideo01,
  onUploadVideo02,
  onLoadSyntheticDemo,
  onOpenTapSync,
  onDuplicateSegmentById,
  onAddPersistentLane,
  onUpdateConfig,
}: LeftPanelProps) {
  const bgmInputRef = useRef<HTMLInputElement | null>(null);
  const v1InputRef = useRef<HTMLInputElement | null>(null);
  const v2InputRef = useRef<HTMLInputElement | null>(null);
  const lyricsImportRef = useRef<HTMLInputElement | null>(null);

  const handleAddSegment = () => {
    const lastEnd =
      config.lyrics.length > 0
        ? Math.max(...config.lyrics.map((s) => s.endTime)) + 0.2
        : Math.max(currentTime, config.activeBar.activateAt + 0.3);
    const start = Number(Math.max(0, lastEnd).toFixed(2));
    const end = Number((start + 3.6).toFixed(2));
    const id = `seg-${Date.now().toString(36)}`;
    const newSeg: LyricSegment = {
      id,
      startTime: start,
      endTime: end,
      laneIndex: 0,
      colorMode: 'white-accent',
      accentColor: '#D93838',
      colorTransitionProgress: 0.65,
      colorTransitionDuration: 0.45,
      glowIntensity: 0.8,
      glowMode: 'auto',
      fontScale: 1,
      lines: [
        createDefaultLyricLine(`${id}-l1`, 'Nhập dòng lời thứ nhất', start, 1.5),
        createDefaultLyricLine(`${id}-l2`, 'Nhập dòng lời thứ hai', start + 1.6, 1.5),
      ],
    };
    onUpdateConfig((prev) => ({
      ...prev,
      lyrics: [...prev.lyrics, newSeg],
    }));
    onToggleSelectSegment(id, false);
    onSeek(start + 0.2);
  };

  const handleDeleteSegment = (segId: string) => {
    onUpdateConfig((prev) => {
      const remaining = prev.lyrics.filter((s) => s.id !== segId);
      const compacted = compactLyricLanes(remaining);
      return {
        ...prev,
        lyricLaneCount: compacted.laneCount,
        lyrics: compacted.lyrics,
      };
    });
  };

  const handleExportLyricsJson = () => {
    const blob = new Blob([JSON.stringify(config.lyrics, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(config.projectName || 'vibe').toLowerCase().replace(/\s+/g, '-')}-lyrics.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportLyricsJson = async (file: File) => {
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt) as LyricSegment[];
      if (Array.isArray(parsed)) {
        const normalized = parsed.map((seg) => ({
          ...seg,
          laneIndex: typeof seg.laneIndex === 'number' ? seg.laneIndex : 0,
          glowMode: seg.glowMode ?? 'auto',
          glowIntensity: typeof seg.glowIntensity === 'number' ? seg.glowIntensity : 0.8,
        }));
        const maxLane = normalized.reduce((m, s) => Math.max(m, s.laneIndex), 0);
        onUpdateConfig((prev) => ({
          ...prev,
          lyricLaneCount: Math.max(prev.lyricLaneCount ?? 1, maxLane + 1),
          lyrics: normalized,
        }));
        if (normalized[0]) {
          onSelectItem({ kind: 'lyric', segmentId: normalized[0].id });
        }
      }
    } catch {
      alert('File JSON Lyrics không hợp lệ.');
    }
  };

  const applyAspectPreset = (preset: AspectRatioPreset) => {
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

  const applyGlobalAccentColor = (hex: string) => {
    onUpdateConfig((prev) => ({
      ...prev,
      lyrics: prev.lyrics.map((seg) => ({ ...seg, accentColor: hex })),
    }));
  };

  // Hidden file inputs always mounted so any mode can trigger uploads
  const fileInputs = (
    <>
      <input
        ref={bgmInputRef}
        type="file"
        accept="audio/*,video/mp4,.mp3,.wav,.m4a,.mp4"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadBgm(f);
          e.target.value = '';
        }}
      />
      <input
        ref={v1InputRef}
        type="file"
        accept="video/*,.mp4,.mov,.webm"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadVideo01(f);
          e.target.value = '';
        }}
      />
      <input
        ref={v2InputRef}
        type="file"
        accept="video/*,.mp4,.mov,.webm"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadVideo02(f);
          e.target.value = '';
        }}
      />
      <input
        ref={lyricsImportRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportLyricsJson(f);
          e.target.value = '';
        }}
      />
    </>
  );

  // Determine which content view to show:
  // - If allControlsMode is ON: show 3-tab switcher (Media | Lyrics | Giao diện)
  // - If allControlsMode is OFF: transform cleanly per B1 -> B4!
  const showStep1View = (!allControlsMode && activeStep === 1) || (allControlsMode && activeTab === 'media');
  const showStep2View = (!allControlsMode && activeStep === 2) || (allControlsMode && activeTab === 'effects');
  const showStep3View = !allControlsMode && activeStep === 3;
  const showStep4View = (!allControlsMode && activeStep === 4) || (allControlsMode && activeTab === 'lyrics');

  return (
    <aside
      id="studio-left-panel"
      className="w-full xl:w-72 2xl:w-80 shrink-0 bg-studio-panel border-r border-studio-border flex flex-col min-h-0 h-full"
    >
      {fileInputs}

      {/* Header: Either Focused Step Header OR 3-Tab All-Controls Bar */}
      {allControlsMode ? (
        <div className="h-10 border-b border-studio-border grid grid-cols-3 p-1 gap-1 bg-studio-bg/60 shrink-0">
          <button
            id="left-tab-media"
            type="button"
            onClick={() => onTabChange('media')}
            className={`rounded text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
              activeTab === 'media'
                ? 'bg-studio-surface text-studio-cyan border border-studio-border'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Media</span>
          </button>
          <button
            id="left-tab-lyrics"
            type="button"
            onClick={() => onTabChange('lyrics')}
            className={`rounded text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
              activeTab === 'lyrics'
                ? 'bg-studio-surface text-studio-cyan border border-studio-border'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Type className="w-3.5 h-3.5" />
            <span>Lyrics ({config.lyrics.length})</span>
          </button>
          <button
            id="left-tab-effects"
            type="button"
            onClick={() => onTabChange('effects')}
            className={`rounded text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
              activeTab === 'effects'
                ? 'bg-studio-surface text-studio-cyan border border-studio-border'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span>Theme</span>
          </button>
        </div>
      ) : (
        <div className="h-10 px-3 border-b border-studio-border bg-studio-bg/60 flex items-center justify-between shrink-0">
          <span className="text-xs font-semibold text-white flex items-center gap-1.5">
            {activeStep === 1 && (
              <>
                <FileAudio className="w-3.5 h-3.5 text-studio-cyan" />
                <span>B1 · Nguồn BGM & Video 01</span>
              </>
            )}
            {activeStep === 2 && (
              <>
                <Palette className="w-3.5 h-3.5 text-studio-cyan" />
                <span>B2 · Tỉ Lệ Khung & Bảng Màu</span>
              </>
            )}
            {activeStep === 3 && (
              <>
                <Video className="w-3.5 h-3.5 text-studio-spotify" />
                <span>B3 · Nguồn Video 02 (6.58:1)</span>
              </>
            )}
            {activeStep === 4 && (
              <>
                <Type className="w-3.5 h-3.5 text-studio-cyan" />
                <span>B4 · Danh Sách Lyrics Đa Lane</span>
              </>
            )}
          </span>
          {activeStep === 1 && (
            <button
              type="button"
              onClick={onLoadSyntheticDemo}
              className="text-[11px] text-studio-cyan hover:underline flex items-center gap-1"
            >
              <Sparkles className="w-3 h-3" />
              Demo
            </button>
          )}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* ================= MODE B1: BGM + VIDEO 01 + ATEMPO ================= */}
        {showStep1View && (
          <>
            {/* BGM Import Card */}
            <div
              onClick={() => onSelectItem({ kind: 'bgm' })}
              className={`rounded-lg border p-3 transition-all cursor-pointer ${
                selectedItem.kind === 'bgm'
                  ? 'bg-studio-surface border-studio-cyan'
                  : 'bg-studio-surface/60 border-studio-border hover:border-slate-600'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-md bg-studio-cyan/15 text-studio-cyan flex items-center justify-center shrink-0">
                    <FileAudio className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">
                      1. Nhạc nền (BGM)
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {mediaStatus.bgmLoaded ? config.bgm.fileName : 'Lofi Synth Demo (Sẵn sàng)'}
                    </div>
                  </div>
                </div>
                <span className="px-1.5 py-0.5 rounded bg-studio-bg text-[10px] font-mono text-studio-cyan shrink-0">
                  {getEffectiveBgmDuration(config.bgm).toFixed(1)}s
                </span>
              </div>
              <button
                id="upload-bgm-btn"
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  bgmInputRef.current?.click();
                }}
                className="mt-2.5 w-full h-7 rounded bg-studio-elevated hover:bg-studio-border text-xs font-medium text-slate-100 transition-colors"
              >
                {mediaStatus.bgmLoaded ? 'Đổi file BGM (.mp3 / .wav)' : 'Tải lên BGM (.mp3 / .wav / .mp4)'}
              </button>
            </div>

            {/* BGM Audio Speed (atempo) Dedicated Control */}
            <div className="rounded-lg bg-studio-surface/70 border border-studio-border p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Gauge className="w-3.5 h-3.5 text-studio-cyan" />
                  Tốc độ BGM (atempo)
                </span>
                <span className="text-xs font-mono text-studio-cyan font-semibold">
                  {config.bgm.speed.toFixed(2)}x
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1">
                {BGM_SPEED_PRESETS.map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        bgm: { ...prev.bgm, speed: spd },
                      }))
                    }
                    className={`h-6 rounded text-[11px] font-mono border transition-colors ${
                      Math.abs(config.bgm.speed - spd) < 0.01
                        ? 'bg-studio-cyan text-slate-950 border-studio-cyan font-bold'
                        : 'bg-studio-bg border-studio-border text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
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

            {/* Video 01 Import Card */}
            <div
              onClick={() => onSelectItem({ kind: 'video01' })}
              className={`rounded-lg border p-3 transition-all cursor-pointer ${
                selectedItem.kind === 'video01'
                  ? 'bg-studio-surface border-studio-cyan'
                  : 'bg-studio-surface/60 border-studio-border hover:border-slate-600'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-md bg-blue-500/15 text-blue-400 flex items-center justify-center shrink-0">
                    <Video className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">
                      2. Video 01 (Cuộn Spotify)
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {mediaStatus.video01Loaded
                        ? `${config.video01.fileName} (${config.video01.sourceWidth}×${config.video01.sourceHeight})`
                        : 'Mô phỏng cuộn Spotify tối'}
                    </div>
                  </div>
                </div>
                <span className="px-1.5 py-0.5 rounded bg-studio-bg text-[10px] font-mono text-blue-400 shrink-0">
                  {config.video01.duration.toFixed(1)}s
                </span>
              </div>
              <div className="mt-2.5 flex flex-col gap-1.5">
                <button
                  id="upload-video01-btn"
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    v1InputRef.current?.click();
                  }}
                  className="w-full h-7 rounded bg-studio-elevated hover:bg-studio-border text-xs font-medium text-slate-100 transition-colors"
                >
                  {mediaStatus.video01Loaded ? 'Đổi Video 01' : 'Tải lên Video 01 (.mp4 / .mov)'}
                </button>
                <button
                  id="left-v1-crop-viewport-btn"
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenCropWorkspace('video01');
                  }}
                  className="w-full h-7 rounded bg-studio-bg hover:bg-studio-elevated border border-studio-cyan/40 text-xs font-medium text-studio-cyan flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Crop className="w-3 h-3" />
                  <span>Chỉnh vùng cắt / Viewport</span>
                </button>
              </div>
            </div>

            {/* In All-Controls mode, also show Video 02 card right here */}
            {allControlsMode && (
              <div
                onClick={() => onSelectItem({ kind: 'video02' })}
                className={`rounded-lg border p-3 transition-all cursor-pointer ${
                  selectedItem.kind === 'video02'
                    ? 'bg-studio-surface border-studio-cyan'
                    : 'bg-studio-surface/60 border-studio-border hover:border-slate-600'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-8 h-8 rounded-md bg-studio-spotify/15 text-studio-spotify flex items-center justify-center shrink-0">
                      <Video className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">
                        3. Video 02 (Thanh đang phát)
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {mediaStatus.video02Loaded
                          ? config.video02.fileName
                          : 'Mô phỏng sóng nhạc #1DB954'}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="mt-2.5 flex flex-col gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      v2InputRef.current?.click();
                    }}
                    className="w-full h-7 rounded bg-studio-elevated hover:bg-studio-border text-xs font-medium text-slate-100 transition-colors"
                  >
                    {mediaStatus.video02Loaded ? 'Đổi Video 02' : 'Tải lên Video 02 (.mp4 / .mov)'}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenCropWorkspace('video02');
                    }}
                    className="w-full h-7 rounded bg-studio-bg hover:bg-studio-elevated border border-studio-spotify/40 text-xs font-medium text-studio-spotify flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Crop className="w-3 h-3" />
                    <span>Chỉnh vùng cắt / Viewport</span>
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* ================= MODE B2: ASPECT RATIO, PRESETS & ACCENT PALETTES ================= */}
        {showStep2View && (
          <>
            {/* Aspect Ratio Visual Cards */}
            <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2.5">
              <div className="text-xs font-semibold text-white">
                Tỉ Lệ Khung Hình Đầu Ra
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {ASPECT_RATIO_OPTIONS.map((opt) => {
                  const active = config.render.aspectRatioPreset === opt.preset;
                  return (
                    <button
                      key={opt.preset}
                      type="button"
                      onClick={() => applyAspectPreset(opt.preset)}
                      className={`p-2 rounded-md border text-left transition-all ${
                        active
                          ? 'bg-studio-cyan/15 border-studio-cyan text-white'
                          : 'bg-studio-bg border-studio-border text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      <div className="text-xs font-bold font-mono text-studio-cyan">
                        {opt.label}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">{opt.hint}</div>
                    </button>
                  );
                })}
              </div>

              {config.render.aspectRatioPreset === 'custom' && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Ngang (W)</label>
                    <input
                      type="number"
                      min={2}
                      value={config.render.customRatioWidth ?? 780}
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
                    <label className="block text-[10px] text-slate-400 mb-1">Dọc (H)</label>
                    <input
                      type="number"
                      min={2}
                      value={config.render.customRatioHeight ?? 576}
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

            {/* Global Accent Mood Palettes */}
            <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2">
              <div className="text-xs font-semibold text-white">
                Bảng Màu Nhấn Chủ Đạo (Áp Toàn Bài)
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {ACCENT_COLOR_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyGlobalAccentColor(preset.hex)}
                    className="p-2 rounded-md bg-studio-bg hover:bg-studio-elevated border border-studio-border text-left flex items-center gap-2 transition-colors"
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/25"
                      style={{ backgroundColor: preset.hex }}
                    />
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-white truncate">
                        {preset.label}
                      </div>
                      <div className="text-[9px] text-slate-400 truncate">{preset.mood}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Atmosphere Presets: Light Slash & Outro (NO rain controls!) */}
            <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-300" />
                  <span>Tia Sáng Chéo Intro (Light Slash)</span>
                </div>
                <input
                  type="checkbox"
                  checked={config.atmosphere.lightSlashEnabled}
                  onChange={(e) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      atmosphere: {
                        ...prev.atmosphere,
                        lightSlashEnabled: e.target.checked,
                      },
                    }))
                  }
                  className="accent-studio-cyan w-3.5 h-3.5 cursor-pointer"
                />
              </div>

              {config.atmosphere.lightSlashEnabled && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Mốc quét (s)</label>
                    <input
                      type="number"
                      step={0.05}
                      min={0}
                      value={config.atmosphere.lightSlashTime}
                      onChange={(e) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          atmosphere: {
                            ...prev.atmosphere,
                            lightSlashTime: Math.max(0, Number(e.target.value)),
                          },
                        }))
                      }
                      className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Thời lượng (s)</label>
                    <input
                      type="number"
                      step={0.05}
                      min={0.15}
                      max={2.5}
                      value={config.atmosphere.lightSlashDuration}
                      onChange={(e) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          atmosphere: {
                            ...prev.atmosphere,
                            lightSlashDuration: Math.max(0.15, Number(e.target.value)),
                          },
                        }))
                      }
                      className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                    />
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-studio-border space-y-2">
                <div className="text-xs font-semibold text-white">Kết Bài (Outro)</div>
                <select
                  value={config.atmosphere.outroMode}
                  onChange={(e) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      atmosphere: {
                        ...prev.atmosphere,
                        outroMode: e.target.value as ProjectConfig['atmosphere']['outroMode'],
                      },
                    }))
                  }
                  className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs text-white"
                >
                  <option value="unblur-then-fade">
                    Unblur lộ danh sách Spotify → Fade đen
                  </option>
                  <option value="fade-to-black">Fade to Black trực tiếp</option>
                </select>
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Thời lượng Outro</span>
                    <span className="font-mono text-studio-cyan">
                      {config.atmosphere.outroDuration.toFixed(1)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.3}
                    max={4}
                    step={0.1}
                    value={config.atmosphere.outroDuration}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        atmosphere: {
                          ...prev.atmosphere,
                          outroDuration: Number(e.target.value),
                        },
                      }))
                    }
                    className="w-full studio-slider"
                  />
                </div>
              </div>
            </div>
          </>
        )}

        {/* ================= MODE B3: VIDEO 02 UPLOAD & TRIM ================= */}
        {showStep3View && (
          <>
            <div className="rounded-lg bg-studio-surface/75 border border-studio-spotify/40 p-3 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-md bg-studio-spotify/15 text-studio-spotify flex items-center justify-center shrink-0">
                    <Video className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">
                      Video 02 (Thanh đang phát)
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {mediaStatus.video02Loaded
                        ? `${config.video02.fileName} (${config.video02.sourceWidth}×${config.video02.sourceHeight})`
                        : 'Đang dùng sóng nhạc #1DB954 mẫu'}
                    </div>
                  </div>
                </div>
              </div>

              <button
                id="upload-video02-btn"
                type="button"
                onClick={() => v2InputRef.current?.click()}
                className="w-full h-8 rounded-md bg-studio-spotify hover:bg-[#22d462] text-slate-950 font-bold text-xs transition-colors"
              >
                {mediaStatus.video02Loaded ? 'Đổi file Video 02' : 'Tải lên Video 02 (.mp4 / .mov)'}
              </button>

              <button
                id="left-v2-crop-viewport-btn"
                type="button"
                onClick={() => onOpenCropWorkspace('video02')}
                className="w-full h-7 rounded bg-studio-bg hover:bg-studio-elevated border border-studio-spotify/40 text-xs font-medium text-studio-spotify flex items-center justify-center gap-1.5 transition-colors"
              >
                <Crop className="w-3 h-3" />
                <span>Chỉnh vùng cắt / Viewport</span>
              </button>
            </div>

            {/* Video 02 Trim & Loop Speed */}
            <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2.5">
              <div className="text-xs font-semibold text-white">
                Cắt Khoảng Lặp & Tốc Độ Video 02
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Trim đầu V2 (s)</label>
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    max={Math.max(0, config.video02.trimEnd - 0.2)}
                    value={config.video02.trimStart}
                    onChange={(e) =>
                      onUpdateConfig((prev) => {
                        const nextTrimStart = clamp(
                          Number(e.target.value),
                          0,
                          Math.max(0, prev.video02.trimEnd - 0.2)
                        );
                        return {
                          ...prev,
                          video02: {
                            ...prev.video02,
                            trimStart: nextTrimStart,
                          },
                          activeBar: {
                            ...prev.activeBar,
                            video2StartTime: clamp(
                              prev.activeBar.video2StartTime,
                              nextTrimStart,
                              prev.video02.trimEnd
                            ),
                          },
                        };
                      })
                    }
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Trim cuối V2 (s)</label>
                  <input
                    type="number"
                    step={0.1}
                    min={config.video02.trimStart + 0.2}
                    max={config.video02.duration}
                    value={config.video02.trimEnd}
                    onChange={(e) =>
                      onUpdateConfig((prev) => {
                        const nextTrimEnd = clamp(
                          Number(e.target.value),
                          prev.video02.trimStart + 0.2,
                          prev.video02.duration
                        );
                        return {
                          ...prev,
                          video02: {
                            ...prev.video02,
                            trimEnd: nextTrimEnd,
                          },
                          activeBar: {
                            ...prev.activeBar,
                            video2StartTime: clamp(
                              prev.activeBar.video2StartTime,
                              prev.video02.trimStart,
                              nextTrimEnd
                            ),
                          },
                        };
                      })
                    }
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                  <span>Tốc độ nhấp nhô Equalizer</span>
                  <span className="font-mono text-studio-spotify">{config.video02.speed.toFixed(2)}x</span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  value={config.video02.speed}
                  onChange={(e) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      video02: { ...prev.video02, speed: Number(e.target.value) },
                    }))
                  }
                  className="w-full studio-slider"
                />
              </div>

              <button
                type="button"
                onClick={() =>
                  onUpdateConfig((prev) => {
                    const sw1 = prev.video01.sourceWidth || 1080;
                    const sh1 = prev.video01.sourceHeight || 1920;
                    const sw2 = prev.video02.sourceWidth || sw1;
                    const sh2 = prev.video02.sourceHeight || sh1;
                    return {
                      ...prev,
                      video02: {
                        ...prev.video02,
                        crop: {
                          x: Math.round((prev.video01.crop.x * sw2) / sw1),
                          y: Math.round((prev.video01.crop.y * sh2) / sh1),
                          width: Math.round((prev.video01.crop.width * sw2) / sw1),
                          height: Math.round((prev.video01.crop.height * sh2) / sh1),
                        },
                      },
                    };
                  })
                }
                className="w-full h-7 rounded bg-studio-elevated hover:bg-studio-border text-xs text-studio-cyan flex items-center justify-center gap-1.5"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Đồng bộ lại khung Crop từ Video 01</span>
              </button>
            </div>
          </>
        )}

        {/* ================= MODE B4: MULTI-LANE LYRICS & TAP-SYNC ================= */}
        {showStep4View && (
          <>
            <div className="flex items-center gap-1.5">
              <button
                id="left-open-tapsync-btn"
                type="button"
                onClick={onOpenTapSync}
                className="flex-1 h-8 rounded-md bg-studio-cyan text-slate-950 font-semibold text-xs flex items-center justify-center gap-1.5 hover:bg-[#2ae3e4] transition-colors"
              >
                <Mic2 className="w-3.5 h-3.5" />
                <span>Tap-Sync Nhịp</span>
              </button>
              <button
                id="add-lyric-segment-btn"
                type="button"
                onClick={handleAddSegment}
                title="Thêm đoạn lời mới"
                className="h-8 px-2.5 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs font-medium text-white flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Đoạn</span>
              </button>
              <button
                id="left-add-lane-btn"
                type="button"
                onClick={onAddPersistentLane}
                title="Thêm 1 tầng Depth Lane mới cho Lyrics"
                className="h-8 px-2 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs font-medium text-studio-cyan flex items-center gap-1"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>+Lane</span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => lyricsImportRef.current?.click()}
                className="flex-1 h-7 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-300 flex items-center justify-center gap-1"
              >
                <FileUp className="w-3 h-3" />
                <span>Import JSON</span>
              </button>
              <button
                type="button"
                onClick={handleExportLyricsJson}
                className="flex-1 h-7 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-300 flex items-center justify-center gap-1"
              >
                <FileDown className="w-3 h-3" />
                <span>Export JSON</span>
              </button>
            </div>

            <div className="space-y-2">
              {config.lyrics.map((seg, idx) => {
                const isSelected = selectedSegmentIds.includes(seg.id);
                const isPlayingNow =
                  currentTime >= seg.startTime && currentTime <= seg.endTime;

                return (
                  <div
                    key={seg.id}
                    onClick={(e) => {
                      onToggleSelectSegment(seg.id, e.ctrlKey || e.metaKey);
                      if (!e.ctrlKey && !e.metaKey) {
                        onSeek(seg.startTime + 0.15);
                      }
                    }}
                    className={`rounded-lg border p-2.5 cursor-pointer transition-all ${
                      isSelected
                        ? 'bg-studio-surface border-studio-cyan'
                        : isPlayingNow
                          ? 'bg-studio-surface/90 border-studio-crimson/70'
                          : 'bg-studio-surface/50 border-studio-border hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-studio-bg text-slate-300">
                          #{idx + 1}
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-studio-cyan/15 text-studio-cyan">
                          L{(seg.laneIndex ?? 0) + 1}
                        </span>
                        <span className="text-[10px] font-mono text-slate-300 truncate">
                          {formatTimecode(seg.startTime)}→{formatTimecode(seg.endTime)}
                        </span>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-white/25 mr-0.5"
                          style={{ backgroundColor: seg.accentColor }}
                        />
                        <button
                          type="button"
                          title="Nhân bản xuống Lane mới (Ctrl+D)"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDuplicateSegmentById(seg.id);
                          }}
                          className="p-1 text-slate-400 hover:text-white"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          title="Xóa đoạn này (Giữ nguyên các Lane hiện có)"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteSegment(seg.id);
                          }}
                          className="p-1 text-slate-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-0.5">
                      {seg.lines.map((ln, lIdx) => {
                        const hasTapped = ln.words.some((w) => w.startTime !== null);
                        return (
                          <div
                            key={ln.id}
                            className="text-xs font-medium text-slate-100 truncate flex items-center justify-between gap-1"
                          >
                            <span className="truncate uppercase font-montserrat text-[11px]">
                              {ln.text || `(Dòng ${lIdx + 1} trống)`}
                            </span>
                            <span
                              className={`text-[9px] px-1 rounded shrink-0 ${
                                hasTapped
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-slate-700/60 text-slate-300'
                              }`}
                            >
                              {hasTapped ? 'Tap' : 'Auto'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {config.lyrics.length === 0 && (
                <div className="text-center py-8 text-xs text-slate-400 border border-dashed border-studio-border rounded-lg">
                  Chưa có đoạn Lyrics nào. Bấm <strong>Tap-Sync Nhịp</strong> hoặc <strong>+ Đoạn</strong>.
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
