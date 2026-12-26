'use client';

import React, { useRef } from 'react';
import {
  ArrowUpRight,
  Copy,
  Crop,
  FileAudio,
  FileDown,
  FileUp,
  FolderOpen,
  Layers,
  Loader2,
  Mic2,
  Plus,
  Sparkles,
  Star,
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
  createDefaultLyricStyle,
  getAspectRatioValue,
  getEffectiveBgmDuration,
  mirrorCropBetweenSources,
  normalizeCustomAspectDimensions,
  normalizeProjectConfig,
  resolveEndFadeOut,
} from '../../../shared/schema';
import {
  compactLyricLanes,
  resolveNonOverlappingLane,
  sanitizeAllLyricLaneCollisions,
} from '../../../shared/timeline-utils';
import {
  CropWorkspaceTarget,
  LeftPanelTab,
  LoadedMediaStatus,
  SelectedTimelineItem,
} from '@/lib/studio-types';
import { formatTimecode } from '@/lib/audio-utils';
import AppleSlider from './ui/AppleSlider';
import AppleSwitch from './ui/AppleSwitch';
import DisclosureSection from './ui/DisclosureSection';
import SegmentedControl from './ui/SegmentedControl';

interface LeftPanelProps {
  config: ProjectConfig;
  activeTab: LeftPanelTab;
  onTabChange: (tab: LeftPanelTab) => void;
  mediaStatus: LoadedMediaStatus;
  bgmExtractingStatus?: string | null;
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
  onOpenLyEd?: () => void;
  onDuplicateSegmentById: (segmentId: string) => void;
  onAddPersistentLane: () => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

const BGM_SPEED_PRESETS = [0.75, 0.9, 1.0, 1.1, 1.25];

export default function LeftPanel({
  config,
  activeTab,
  onTabChange,
  mediaStatus,
  bgmExtractingStatus = null,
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
  onOpenLyEd,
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

    onUpdateConfig((prev) => {
      const resolved = resolveNonOverlappingLane({
        segments: prev.lyrics,
        startTime: start,
        endTime: end,
        preferredLane: 0,
        currentLaneCount: prev.lyricLaneCount ?? 1,
      });

      const newSeg: LyricSegment = {
        id,
        startTime: start,
        endTime: end,
        laneIndex: resolved.laneIndex,
        colorMode: 'white-accent',
        accentColor: '#D93838',
        colorTransitionProgress: 0.65,
        colorTransitionDuration: 0.45,
        glowIntensity: 0.3,
        glowMode: 'auto',
        fontScale: 1,
        style: createDefaultLyricStyle(),
        lines: [
          createDefaultLyricLine(`${id}-l1`, 'Nhập dòng lời thứ nhất', start, 1.5),
          createDefaultLyricLine(`${id}-l2`, 'Nhập dòng lời thứ hai', start + 1.6, 1.5),
        ],
      };

      const sanitized = sanitizeAllLyricLaneCollisions([...prev.lyrics, newSeg], {
        priorityIds: new Set([id]),
        compactEmptyLanes: true,
      });

      return {
        ...prev,
        lyricLaneCount: sanitized.laneCount,
        lyrics: sanitized.lyrics,
      };
    });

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
        let firstId: string | null = null;
        onUpdateConfig((prev) => {
          const normalizedCfg = normalizeProjectConfig({
            ...prev,
            lyrics: parsed,
          });
          const sanitized = sanitizeAllLyricLaneCollisions(normalizedCfg.lyrics, {
            compactEmptyLanes: true,
          });
          firstId = sanitized.lyrics[0]?.id ?? null;
          return {
            ...prev,
            lyricLaneCount: sanitized.laneCount,
            lyrics: sanitized.lyrics,
          };
        });
        if (firstId) {
          onSelectItem({ kind: 'lyric', segmentId: firstId });
        }
      }
    } catch {
      alert('Tệp JSON Lyrics không hợp lệ.');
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
      const v2Crop = mirrorCropBetweenSources(
        v1Crop,
        prev.video01.sourceWidth,
        prev.video01.sourceHeight,
        prev.video02.sourceWidth,
        prev.video02.sourceHeight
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
      lyrics: prev.lyrics.map((seg) => ({
        ...seg,
        accentColor: hex,
      })),
    }));
  };

  return (
    <aside
      id="studio-left-panel"
      className="w-full shrink-0 bg-[#16161A] flex flex-col min-h-0 h-full select-none"
    >
      <input
        ref={bgmInputRef}
        type="file"
        accept="audio/*,video/mp4,video/quicktime,video/webm,.mp3,.wav,.m4a,.aac,.ogg,.flac,.mp4,.mov,.webm"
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

      {/* Sticky Compact Sliding Glass Apple Segmented Header */}
      <div className="px-3 py-2 border-b border-white/[0.08] bg-[#16161A] shrink-0">
        <SegmentedControl<LeftPanelTab>
          ariaLabel="Danh mục nguồn & giao diện"
          fullWidth
          size="xs"
          value={activeTab}
          onChange={onTabChange}
          options={[
            {
              value: 'media',
              id: 'left-tab-media',
              label: 'Media',
              icon: <FolderOpen className="w-3 h-3" strokeWidth={1.75} />,
            },
            {
              value: 'lyrics',
              id: 'left-tab-lyrics',
              label: `Lyrics (${config.lyrics.length})`,
              icon: <Type className="w-3 h-3" strokeWidth={1.75} />,
            },
            {
              value: 'effects',
              id: 'left-tab-effects',
              label: 'Giao diện',
              icon: <Wand2 className="w-3 h-3" strokeWidth={1.75} />,
            },
          ]}
        />
      </div>

      {/* Scrollable Body (8pt grid + 6px macOS translucent scrollbar) */}
      <div className="flex-1 min-h-0 overflow-y-auto apple-scroll p-3 space-y-3">
        {/* ================= TAB 1: MEDIA ================= */}
        {activeTab === 'media' && (
          <>
            {/* BGM Card */}
            <div
              onClick={() => onSelectItem({ kind: 'bgm' })}
              className={`rounded-[12px] border p-3 shadow-apple-card transition-[background-color,border-color,box-shadow] duration-150 cursor-pointer ${
                selectedItem.kind === 'bgm'
                  ? 'bg-[#202634] border-[#0A84FF]/70 border-l-[3px] border-l-[#0A84FF] ring-1 ring-[#0A84FF]/20'
                  : 'bg-[#1F1F24] border-white/[0.08] hover:bg-[#24242B] hover:border-white/[0.16]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-[8px] bg-[#0A84FF]/15 text-[#0A84FF] flex items-center justify-center shrink-0">
                    <FileAudio className="w-4 h-4" strokeWidth={1.75} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold tracking-[-0.015em] text-white truncate">
                      Nhạc nền (BGM)
                    </div>
                    <div className="text-[11px] text-[rgba(235,235,245,0.56)] truncate">
                      {mediaStatus.bgmLoaded ? config.bgm.fileName : 'Bản mẫu Synth'}
                    </div>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-[6px] bg-white/[0.07] text-[10.5px] font-mono tabular-nums text-white/85 shrink-0">
                  {getEffectiveBgmDuration(config.bgm).toFixed(1)}s
                </span>
              </div>

              {bgmExtractingStatus && (
                <div className="mt-2.5 px-2.5 py-1.5 rounded-[8px] bg-[#0A84FF]/12 border border-[#0A84FF]/30 flex items-center gap-2 text-[11px] text-[#0A84FF]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span className="truncate">{bgmExtractingStatus}</span>
                </div>
              )}

              <button
                id="upload-bgm-btn"
                type="button"
                disabled={Boolean(bgmExtractingStatus)}
                onClick={(e) => {
                  e.stopPropagation();
                  bgmInputRef.current?.click();
                }}
                className="mt-2.5 w-full h-8 rounded-[8px] bg-[#28282F] hover:bg-[#303039] active:bg-[#363640] active:scale-[0.98] disabled:opacity-50 border border-white/[0.08] shadow-apple-sm text-[12px] font-medium text-white/95 transition-[transform,background-color,border-color] duration-150"
              >
                {mediaStatus.bgmLoaded
                  ? 'Thay đổi BGM (.mp3 / .mp4)'
                  : 'Chọn BGM (.mp3 / .wav / .mp4)'}
              </button>

              {/* Collapsible Secondary Control: BGM Speed (atempo) */}
              <div onClick={(e) => e.stopPropagation()} className="mt-2.5">
                <DisclosureSection
                  title="Tốc độ nhạc (atempo)"
                  badge={`${config.bgm.speed.toFixed(2)}×`}
                  defaultOpen={Math.abs(config.bgm.speed - 1) > 0.01}
                >
                  <AppleSlider
                    label="Hệ số tốc độ"
                    min={0.5}
                    max={2}
                    step={0.05}
                    defaultValue={1}
                    value={config.bgm.speed}
                    formatValue={(v) => `${v.toFixed(2)}×`}
                    onChange={(spd) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        bgm: { ...prev.bgm, speed: spd },
                      }))
                    }
                  />
                  <div className="grid grid-cols-5 gap-1">
                    {BGM_SPEED_PRESETS.map((spd) => {
                      const active = Math.abs(config.bgm.speed - spd) < 0.01;
                      return (
                        <button
                          key={spd}
                          type="button"
                          onClick={() =>
                            onUpdateConfig((prev) => ({
                              ...prev,
                              bgm: { ...prev.bgm, speed: spd },
                            }))
                          }
                          className={`h-6 rounded-[6px] text-[10.5px] font-mono tabular-nums active:scale-[0.96] transition-[transform,background-color,color] duration-150 ${
                            active
                              ? 'bg-[#0A84FF] text-white font-semibold shadow-apple-sm'
                              : 'bg-white/[0.05] hover:bg-white/[0.10] text-[rgba(235,235,245,0.62)] hover:text-white'
                          }`}
                        >
                          {spd}×
                        </button>
                      );
                    })}
                  </div>
                </DisclosureSection>
              </div>
            </div>

            {/* Video 01 Card */}
            <div
              onClick={() => onSelectItem({ kind: 'video01' })}
              className={`rounded-[12px] border p-3 shadow-apple-card transition-[background-color,border-color,box-shadow] duration-150 cursor-pointer ${
                selectedItem.kind === 'video01'
                  ? 'bg-[#202634] border-[#0A84FF]/70 border-l-[3px] border-l-[#0A84FF] ring-1 ring-[#0A84FF]/20'
                  : 'bg-[#1F1F24] border-white/[0.08] hover:bg-[#24242B] hover:border-white/[0.16]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-[8px] bg-[#0A84FF]/15 text-[#0A84FF] flex items-center justify-center shrink-0">
                    <Video className="w-4 h-4" strokeWidth={1.75} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold tracking-[-0.015em] text-white truncate">
                      Video 01 (Nền 145:108)
                    </div>
                    <div className="text-[11px] text-[rgba(235,235,245,0.56)] tabular-nums truncate">
                      {mediaStatus.video01Loaded
                        ? `${config.video01.fileName} (${config.video01.sourceWidth}×${config.video01.sourceHeight})`
                        : 'Mô phỏng danh sách nhạc'}
                    </div>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-[6px] bg-white/[0.07] text-[10.5px] font-mono tabular-nums text-white/85 shrink-0">
                  {config.video01.duration.toFixed(1)}s
                </span>
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                <button
                  id="upload-video01-btn"
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    v1InputRef.current?.click();
                  }}
                  className="h-8 rounded-[8px] bg-[#28282F] hover:bg-[#303039] active:bg-[#363640] active:scale-[0.98] border border-white/[0.08] shadow-apple-sm text-[12px] font-medium text-white/95 transition-[transform,background-color] duration-150"
                >
                  {mediaStatus.video01Loaded ? 'Đổi tệp' : 'Chọn tệp'}
                </button>
                <button
                  id="left-v1-crop-viewport-btn"
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenCropWorkspace('video01');
                  }}
                  className="h-8 rounded-[8px] bg-[#0A84FF]/15 hover:bg-[#0A84FF]/24 active:scale-[0.98] border border-[#0A84FF]/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-[12px] font-medium text-[#0A84FF] flex items-center justify-center gap-1.5 transition-[transform,background-color] duration-150"
                >
                  <Crop className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>Căn khung</span>
                </button>
              </div>
            </div>

            {/* Video 02 Card */}
            <div
              onClick={() => onSelectItem({ kind: 'video02' })}
              className={`rounded-[12px] border p-3 shadow-apple-card transition-[background-color,border-color,box-shadow] duration-150 cursor-pointer ${
                selectedItem.kind === 'video02'
                  ? 'bg-[#202634] border-[#0A84FF]/70 border-l-[3px] border-l-[#0A84FF] ring-1 ring-[#0A84FF]/20'
                  : 'bg-[#1F1F24] border-white/[0.08] hover:bg-[#24242B] hover:border-white/[0.16]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-[8px] bg-[#30D158]/15 text-[#30D158] flex items-center justify-center shrink-0">
                    <Video className="w-4 h-4" strokeWidth={1.75} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold tracking-[-0.015em] text-white truncate">
                      Video 02 (Hàng 2/5)
                    </div>
                    <div className="text-[11px] text-[rgba(235,235,245,0.56)] truncate">
                      {mediaStatus.video02Loaded
                        ? config.video02.fileName
                        : 'Dải sóng nhạc đang phát'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-2.5">
                <button
                  id="upload-video02-btn"
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    v2InputRef.current?.click();
                  }}
                  className="w-full h-8 rounded-[8px] bg-[#28282F] hover:bg-[#303039] active:bg-[#363640] active:scale-[0.98] border border-white/[0.08] shadow-apple-sm text-[12px] font-medium text-white/95 transition-[transform,background-color] duration-150"
                >
                  {mediaStatus.video02Loaded ? 'Đổi tệp' : 'Chọn tệp'}
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={onLoadSyntheticDemo}
              className="w-full h-8 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:scale-[0.98] border border-white/[0.07] shadow-apple-sm text-[11.5px] text-[rgba(235,235,245,0.62)] hover:text-white flex items-center justify-center gap-1.5 transition-[transform,background-color,color] duration-150"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#0A84FF]" strokeWidth={1.75} />
              <span>Nạp bản mẫu Demo</span>
            </button>
          </>
        )}

        {/* ================= TAB 2: LYRICS ================= */}
        {activeTab === 'lyrics' && (
          <>
            {onOpenLyEd && (
              <button
                id="left-open-lyed-btn"
                type="button"
                onClick={onOpenLyEd}
                title="Mở không gian chuyên dụng Lyrics Editor (LyEd)"
                className="w-full h-9 rounded-[9px] bg-gradient-to-b from-[#2094FF] to-[#0A84FF] hover:from-[#36A0FF] hover:to-[#1C8FFF] active:scale-[0.98] text-white font-semibold text-[12.5px] tracking-[-0.01em] flex items-center justify-center gap-1.5 shadow-[0_3px_12px_rgba(10,132,255,0.32),inset_0_1px_0_rgba(255,255,255,0.22)] transition-[transform,background-color,box-shadow] duration-150"
              >
                <Type className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Mở LyEd →</span>
                <ArrowUpRight className="w-3.5 h-3.5 opacity-85" strokeWidth={2} />
              </button>
            )}

            <div className="flex items-center gap-1.5">
              <button
                id="left-open-tapsync-btn"
                type="button"
                onClick={onOpenTapSync}
                className="flex-1 h-8 rounded-[8px] bg-[#0A84FF] hover:bg-[#2094FF] active:scale-[0.975] text-white font-semibold text-[12px] flex items-center justify-center gap-1.5 shadow-[0_3px_10px_rgba(10,132,255,0.28),inset_0_1px_0_rgba(255,255,255,0.20)] transition-[transform,background-color] duration-150"
              >
                <Mic2 className="w-3.5 h-3.5" strokeWidth={1.85} />
                <span>Tap-Sync</span>
              </button>
              <button
                id="add-lyric-segment-btn"
                type="button"
                onClick={handleAddSegment}
                title="Thêm đoạn lời mới"
                className="h-8 px-2.5 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:scale-[0.975] border border-white/[0.08] shadow-apple-sm text-[12px] font-medium text-white flex items-center gap-1 transition-[transform,background-color] duration-150"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={1.85} />
                <span>Đoạn</span>
              </button>
              <button
                id="left-add-lane-btn"
                type="button"
                onClick={onAddPersistentLane}
                title="Thêm 1 tầng Layer mới cho Lyrics"
                className="h-8 px-2.5 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:scale-[0.975] border border-white/[0.08] shadow-apple-sm text-[12px] font-medium text-white/90 flex items-center gap-1 transition-[transform,background-color] duration-150"
              >
                <Layers className="w-3.5 h-3.5 text-[#0A84FF]" strokeWidth={1.75} />
                <span>+Layer</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => lyricsImportRef.current?.click()}
                className="h-7 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:scale-[0.975] border border-white/[0.08] shadow-apple-sm text-[11.5px] text-[rgba(235,235,245,0.78)] hover:text-white flex items-center justify-center gap-1.5 transition-[transform,background-color,color] duration-150"
              >
                <FileUp className="w-3 h-3 text-[#0A84FF]" strokeWidth={1.75} />
                <span>Nhập JSON</span>
              </button>
              <button
                type="button"
                onClick={handleExportLyricsJson}
                className="h-7 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:scale-[0.975] border border-white/[0.08] shadow-apple-sm text-[11.5px] text-[rgba(235,235,245,0.78)] hover:text-white flex items-center justify-center gap-1.5 transition-[transform,background-color,color] duration-150"
              >
                <FileDown className="w-3 h-3 text-[#0A84FF]" strokeWidth={1.75} />
                <span>Xuất JSON</span>
              </button>
            </div>

            <div className="space-y-1.5">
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
                    className={`rounded-[12px] border p-2.5 cursor-pointer shadow-apple-card transition-[background-color,border-color,box-shadow] duration-150 ${
                      isSelected
                        ? 'bg-[#232329] border-[#0A84FF]/80 ring-1 ring-[#0A84FF]/25'
                        : 'bg-[#1F1F24] border-white/[0.08] hover:bg-[#24242B] hover:border-white/[0.16]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {isPlayingNow && (
                          <span
                            title="Đang phát tại Playhead"
                            className="w-1.5 h-1.5 rounded-full bg-[#30D158] shrink-0"
                          />
                        )}
                        <span className="text-[10.5px] font-mono tabular-nums text-[rgba(235,235,245,0.48)]">
                          #{idx + 1}
                        </span>
                        <span className="text-[10px] font-mono tabular-nums px-1.5 py-[0.5px] rounded bg-white/[0.08] text-white/85">
                          L{(seg.laneIndex ?? 0) + 1}
                        </span>
                        <span className="text-[10.5px] font-mono tabular-nums text-[rgba(235,235,245,0.58)] truncate">
                          {formatTimecode(seg.startTime)}–{formatTimecode(seg.endTime)}
                        </span>
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-white/25 mr-0.5"
                          style={{ backgroundColor: seg.accentColor }}
                        />
                        <button
                          type="button"
                          title="Nhân bản xuống Layer mới (Ctrl+D)"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDuplicateSegmentById(seg.id);
                          }}
                          className="p-1 rounded hover:bg-white/[0.08] text-white/45 hover:text-white transition-colors"
                        >
                          <Copy className="w-3 h-3" strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          title="Xóa đoạn này"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteSegment(seg.id);
                          }}
                          className="p-1 rounded hover:bg-white/[0.08] text-white/45 hover:text-[#FF453A] transition-colors"
                        >
                          <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-0.5">
                      {seg.lines.map((ln, lIdx) => {
                        const hasTapped = ln.words.some((w) => w.startTime !== null);
                        return (
                          <div
                            key={ln.id}
                            className="text-xs text-white/90 truncate flex items-center justify-between gap-1.5"
                          >
                            <span className="truncate text-[11.5px]">
                              {ln.text || `(Dòng ${lIdx + 1} trống)`}
                            </span>
                            {hasTapped && (
                              <span className="text-[9.5px] px-1.5 rounded-full bg-[#30D158]/15 text-[#30D158] shrink-0">
                                Tap
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {config.lyrics.length === 0 && (
                <div className="text-center py-8 px-3 text-[12px] text-[rgba(235,235,245,0.48)] border border-dashed border-white/[0.10] rounded-[12px]">
                  Chưa có đoạn Lyrics nào. Nhấn <strong className="text-white/85">Tap-Sync</strong> hoặc{' '}
                  <strong className="text-white/85">+ Đoạn</strong>.
                </div>
              )}
            </div>
          </>
        )}

        {/* ================= TAB 3: THEME & HEADER ================= */}
        {activeTab === 'effects' && (
          <>
            <DisclosureSection
              title="Tỉ lệ khung hình"
              defaultOpen
              rightSlot={
                <button
                  type="button"
                  onClick={() => onOpenCropWorkspace('video01')}
                  className="text-[11px] text-[#0A84FF] hover:underline flex items-center gap-1"
                >
                  <Crop className="w-3 h-3" />
                  <span>Căn khung</span>
                </button>
              }
            >
              <div className="grid grid-cols-2 gap-1.5">
                {ASPECT_RATIO_OPTIONS.map((opt) => {
                  const active =
                    config.render.aspectRatioPreset === opt.preset ||
                    ((config.render.aspectRatioPreset === '780:576' ||
                      config.render.aspectRatioPreset === '65:48') &&
                      opt.preset === '145:108');
                  return (
                    <button
                      key={opt.preset}
                      type="button"
                      onClick={() => applyAspectPreset(opt.preset)}
                      className={`p-2 rounded-lg border text-left transition-all ${
                        active
                          ? 'bg-[#0A84FF]/15 border-[#0A84FF] text-white'
                          : 'bg-white/[0.035] border-white/[0.06] text-white/75 hover:border-white/[0.15]'
                      }`}
                    >
                      <div className="text-[12px] font-semibold font-mono tabular-nums text-white">
                        {opt.label}
                      </div>
                      <div className="text-[10.5px] text-white/45 truncate">{opt.hint}</div>
                    </button>
                  );
                })}
              </div>

              {config.render.aspectRatioPreset === 'custom' && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="block text-[11px] text-white/50 mb-1">Ngang (W)</label>
                    <input
                      type="number"
                      min={2}
                      value={config.render.customRatioWidth ?? 650}
                      onChange={(e) => {
                        const w = Math.max(2, Number(e.target.value) || 650);
                        onUpdateConfig((prev) => {
                          const h = Math.max(2, prev.render.customRatioHeight ?? 480);
                          const nextRender = {
                            ...prev.render,
                            ...normalizeCustomAspectDimensions(w, h),
                          };
                          const ratio = getAspectRatioValue(nextRender);
                          const v1Crop = computeCenteredCropForRatio(
                            prev.video01.sourceWidth,
                            prev.video01.sourceHeight,
                            ratio
                          );
                          const v2Crop = mirrorCropBetweenSources(
                            v1Crop,
                            prev.video01.sourceWidth,
                            prev.video01.sourceHeight,
                            prev.video02.sourceWidth,
                            prev.video02.sourceHeight
                          );
                          return {
                            ...prev,
                            render: nextRender,
                            video01: { ...prev.video01, crop: v1Crop },
                            video02: { ...prev.video02, crop: v2Crop },
                          };
                        });
                      }}
                      className="w-full h-7 px-2 text-xs font-mono tabular-nums apple-input"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-white/50 mb-1">Dọc (H)</label>
                    <input
                      type="number"
                      min={2}
                      value={config.render.customRatioHeight ?? 480}
                      onChange={(e) => {
                        const h = Math.max(2, Number(e.target.value) || 480);
                        onUpdateConfig((prev) => {
                          const w = Math.max(2, prev.render.customRatioWidth ?? 650);
                          const nextRender = {
                            ...prev.render,
                            ...normalizeCustomAspectDimensions(w, h),
                          };
                          const ratio = getAspectRatioValue(nextRender);
                          const v1Crop = computeCenteredCropForRatio(
                            prev.video01.sourceWidth,
                            prev.video01.sourceHeight,
                            ratio
                          );
                          const v2Crop = mirrorCropBetweenSources(
                            v1Crop,
                            prev.video01.sourceWidth,
                            prev.video01.sourceHeight,
                            prev.video02.sourceWidth,
                            prev.video02.sourceHeight
                          );
                          return {
                            ...prev,
                            render: nextRender,
                            video01: { ...prev.video01, crop: v1Crop },
                            video02: { ...prev.video02, crop: v2Crop },
                          };
                        });
                      }}
                      className="w-full h-7 px-2 text-xs font-mono tabular-nums apple-input"
                    />
                  </div>
                </div>
              )}
            </DisclosureSection>

            <DisclosureSection
              title="Tiêu đề & Ngôi sao ★"
              icon={<Star className="w-3.5 h-3.5" />}
              defaultOpen
              rightSlot={
                <AppleSwitch
                  checked={config.header.enabled}
                  onChange={(checked) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      header: { ...prev.header, enabled: checked },
                    }))
                  }
                />
              }
            >
              <div className={!config.header.enabled ? 'opacity-40 pointer-events-none space-y-2.5' : 'space-y-2.5'}>
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Tiêu đề</label>
                  <input
                    type="text"
                    value={config.header.songTitle}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        header: { ...prev.header, songTitle: e.target.value },
                      }))
                    }
                    placeholder="VD: THÀNH ĐÔ"
                    className="w-full h-8 px-2.5 text-xs apple-input"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">
                    Phụ đề Remix/Mashup (để trống = 2 dòng)
                  </label>
                  <input
                    type="text"
                    value={config.header.subtitle ?? ''}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        header: { ...prev.header, subtitle: e.target.value },
                      }))
                    }
                    placeholder="VD: duyviet x hanhan remix"
                    className="w-full h-8 px-2.5 text-xs apple-input"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="block text-[11px] text-white/50">Credit / Kênh</label>
                    <AppleSwitch
                      label="Gạch —  —"
                      color="blue"
                      checked={config.header.flankingDashes !== false}
                      onChange={(next) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          header: { ...prev.header, flankingDashes: next },
                        }))
                      }
                    />
                  </div>
                  <input
                    type="text"
                    value={config.header.artistName}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        header: { ...prev.header, artistName: e.target.value },
                      }))
                    }
                    placeholder="VD: GURBANE"
                    className="w-full h-8 px-2.5 text-xs apple-input"
                  />
                </div>
                <AppleSlider
                  label="Vị trí dọc Y"
                  min={0.38}
                  max={0.68}
                  step={0.005}
                  defaultValue={0.445}
                  value={config.header.yNormalized ?? 0.445}
                  formatValue={(v) =>
                    config.header.yNormalized === null
                      ? `Tự động (${Math.round(v * 100)}%)`
                      : `${Math.round(v * 100)}%`
                  }
                  onChange={(yVal) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      header: { ...prev.header, yNormalized: Number(yVal.toFixed(3)) },
                    }))
                  }
                />
                <div className="flex items-center justify-between pt-0.5">
                  <span className="text-[11px] text-white/55">Ngôi sao 5 cánh ★</span>
                  <AppleSwitch
                    label="Hiện ★"
                    color="blue"
                    checked={config.header.showStar}
                    onChange={(next) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        header: { ...prev.header, showStar: next },
                      }))
                    }
                  />
                </div>
                <AppleSlider
                  label="Tốc độ xoay ★"
                  disabled={!config.header.showStar}
                  min={-120}
                  max={120}
                  step={2}
                  defaultValue={-36}
                  value={config.header.starRotationSpeed}
                  formatValue={(v) =>
                    v < 0
                      ? `↺ ${Math.abs(Math.round(v))}°/s`
                      : v > 0
                        ? `↻ ${Math.round(v)}°/s`
                        : '0°/s'
                  }
                  onChange={(spd) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      header: {
                        ...prev.header,
                        starRotationSpeed: Math.round(spd),
                      },
                    }))
                  }
                />
              </div>
            </DisclosureSection>

            <DisclosureSection title="Bảng màu nhấn toàn bài" defaultOpen>
              <div className="grid grid-cols-2 gap-1.5">
                {ACCENT_COLOR_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyGlobalAccentColor(preset.hex)}
                    className="p-2 rounded-lg bg-white/[0.035] hover:bg-white/[0.08] border border-white/[0.06] text-left flex items-center gap-2 transition-colors"
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/25"
                      style={{ backgroundColor: preset.hex }}
                    />
                    <div className="min-w-0">
                      <div className="text-[11.5px] font-medium text-white truncate">
                        {preset.label}
                      </div>
                      <div className="text-[10px] text-white/45 truncate">{preset.mood}</div>
                    </div>
                  </button>
                ))}
              </div>
            </DisclosureSection>

            <DisclosureSection
              title="Kết thúc (Fade Out)"
              icon={<Sparkles className="w-3.5 h-3.5" />}
              defaultOpen={false}
            >
              <div className="space-y-2.5">
                {(() => {
                  const fo = resolveEndFadeOut(config.fadeOut);
                  return (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] text-white/80">Kết thúc (Fade Out)</span>
                        <AppleSwitch
                          checked={fo.enabled}
                          onChange={(checked) =>
                            onUpdateConfig((prev) => ({
                              ...prev,
                              fadeOut: { ...resolveEndFadeOut(prev.fadeOut), enabled: checked },
                            }))
                          }
                        />
                      </div>

                      <div className={!fo.enabled ? 'opacity-40 pointer-events-none space-y-2' : 'space-y-2'}>
                        <AppleSlider
                          label="Fade hình (Về đen +0.1s)"
                          min={0.1}
                          max={5}
                          step={0.1}
                          defaultValue={0.8}
                          value={fo.duration}
                          formatValue={(v) => `${v.toFixed(1)}s`}
                          onChange={(dur) =>
                            onUpdateConfig((prev) => ({
                              ...prev,
                              fadeOut: {
                                ...resolveEndFadeOut(prev.fadeOut),
                                duration: Number(dur.toFixed(2)),
                              },
                            }))
                          }
                        />
                        <AppleSlider
                          label="Fade nhạc (BGM)"
                          min={0.1}
                          max={5}
                          step={0.1}
                          defaultValue={1.4}
                          value={fo.audioDuration}
                          formatValue={(v) => `${v.toFixed(1)}s`}
                          onChange={(dur) =>
                            onUpdateConfig((prev) => ({
                              ...prev,
                              fadeOut: {
                                ...resolveEndFadeOut(prev.fadeOut),
                                audioDuration: Number(dur.toFixed(2)),
                              },
                            }))
                          }
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <AppleSwitch
                            label="Hình"
                            color="blue"
                            checked={fo.fadeVideo}
                            onChange={(next) =>
                              onUpdateConfig((prev) => ({
                                ...prev,
                                fadeOut: { ...resolveEndFadeOut(prev.fadeOut), fadeVideo: next },
                              }))
                            }
                          />
                          <AppleSwitch
                            label="Nhạc"
                            color="blue"
                            checked={fo.fadeAudio}
                            onChange={(next) =>
                              onUpdateConfig((prev) => ({
                                ...prev,
                                fadeOut: { ...resolveEndFadeOut(prev.fadeOut), fadeAudio: next },
                              }))
                            }
                          />
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>
            </DisclosureSection>
          </>
        )}
      </div>
    </aside>
  );
}
