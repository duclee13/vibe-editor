'use client';

import React, { useRef } from 'react';
import {
  CloudRain,
  Copy,
  FileAudio,
  FileDown,
  FileUp,
  FolderOpen,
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
  LyricSegment,
  ProjectConfig,
  createDefaultLyricLine,
} from '../../../shared/schema';
import {
  LeftPanelTab,
  LoadedMediaStatus,
  SelectedTimelineItem,
} from '@/lib/studio-types';
import { formatTimecode } from '@/lib/audio-utils';

interface LeftPanelProps {
  config: ProjectConfig;
  activeTab: LeftPanelTab;
  onTabChange: (tab: LeftPanelTab) => void;
  mediaStatus: LoadedMediaStatus;
  selectedItem: SelectedTimelineItem;
  currentTime: number;
  onSelectItem: (item: SelectedTimelineItem) => void;
  onSeek: (time: number) => void;
  onUploadBgm: (file: File) => void;
  onUploadVideo01: (file: File) => void;
  onUploadVideo02: (file: File) => void;
  onLoadSyntheticDemo: () => void;
  onOpenTapSync: () => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

export default function LeftPanel({
  config,
  activeTab,
  onTabChange,
  mediaStatus,
  selectedItem,
  currentTime,
  onSelectItem,
  onSeek,
  onUploadBgm,
  onUploadVideo01,
  onUploadVideo02,
  onLoadSyntheticDemo,
  onOpenTapSync,
  onUpdateConfig,
}: LeftPanelProps) {
  const bgmInputRef = useRef<HTMLInputElement | null>(null);
  const v1InputRef = useRef<HTMLInputElement | null>(null);
  const v2InputRef = useRef<HTMLInputElement | null>(null);
  const lyricsImportRef = useRef<HTMLInputElement | null>(null);

  const handleAddSegment = () => {
    const lastEnd =
      config.lyrics.length > 0
        ? config.lyrics[config.lyrics.length - 1].endTime + 0.2
        : Math.max(currentTime, config.activeBar.activateAt + 0.3);
    const start = Number(Math.max(0, lastEnd).toFixed(2));
    const end = Number((start + 3.6).toFixed(2));
    const id = `seg-${Date.now().toString(36)}`;
    const newSeg: LyricSegment = {
      id,
      startTime: start,
      endTime: end,
      colorMode: 'white-accent',
      accentColor: '#D93838',
      colorTransitionProgress: 0.65,
      colorTransitionDuration: 0.45,
      glowIntensity: 0.68,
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
    onSelectItem({ kind: 'lyric', segmentId: id });
    onSeek(start + 0.2);
  };

  const handleDuplicateSegment = (seg: LyricSegment) => {
    const dur = Math.max(0.6, seg.endTime - seg.startTime);
    const start = Number((seg.endTime + 0.15).toFixed(2));
    const end = Number((start + dur).toFixed(2));
    const shift = start - seg.startTime;
    const id = `seg-${Date.now().toString(36)}`;
    const copy: LyricSegment = {
      ...seg,
      id,
      startTime: start,
      endTime: end,
      lines: seg.lines.map((ln, idx) => ({
        ...ln,
        id: `${id}-l${idx + 1}`,
        manualStartTime: Number((ln.manualStartTime + shift).toFixed(2)),
        words: ln.words.map((w) => ({
          ...w,
          startTime: w.startTime !== null ? Number((w.startTime + shift).toFixed(2)) : null,
        })),
      })),
    };
    onUpdateConfig((prev) => ({
      ...prev,
      lyrics: [...prev.lyrics, copy].sort((a, b) => a.startTime - b.startTime),
    }));
    onSelectItem({ kind: 'lyric', segmentId: id });
  };

  const handleDeleteSegment = (segId: string) => {
    onUpdateConfig((prev) => ({
      ...prev,
      lyrics: prev.lyrics.filter((s) => s.id !== segId),
    }));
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
        onUpdateConfig((prev) => ({ ...prev, lyrics: parsed }));
        if (parsed[0]) {
          onSelectItem({ kind: 'lyric', segmentId: parsed[0].id });
        }
      }
    } catch {
      alert('File JSON Lyrics không hợp lệ.');
    }
  };

  return (
    <aside
      id="studio-left-panel"
      className="w-72 lg:w-80 shrink-0 bg-studio-panel border-r border-studio-border flex flex-col min-h-0"
    >
      {/* 3 Tab Switcher */}
      <div className="h-10 border-b border-studio-border grid grid-cols-3 p-1 gap-1 bg-studio-bg/60">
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
          <span>Hiệu ứng</span>
        </button>
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {activeTab === 'media' && (
          <>
            <div className="rounded-lg bg-studio-surface/70 border border-studio-border p-2.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                  3 Đầu Vào Chuẩn Spotify
                </span>
                <button
                  type="button"
                  onClick={onLoadSyntheticDemo}
                  className="text-[11px] text-studio-cyan hover:underline flex items-center gap-1"
                >
                  <Sparkles className="w-3 h-3" />
                  Dùng Demo
                </button>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Thứ tự chuẩn: nạp <strong>BGM</strong> trước để chốt tổng thời lượng, tiếp theo nạp{' '}
                <strong>Video 01</strong> (cuộn danh sách) và <strong>Video 02</strong> (thanh đang phát{' '}
                <span className="text-studio-spotify">#1DB954</span>).
              </p>
            </div>

            {/* 1. BGM Audio */}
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
            <div
              onClick={() => {
                onSelectItem({ kind: 'bgm' });
              }}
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
                      {mediaStatus.bgmLoaded
                        ? config.bgm.fileName
                        : 'Đang dùng Lofi Synth Demo'}
                    </div>
                  </div>
                </div>
                <span className="px-1.5 py-0.5 rounded bg-studio-bg text-[10px] font-mono text-studio-cyan shrink-0">
                  {config.bgm.duration.toFixed(1)}s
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
                {mediaStatus.bgmLoaded ? 'Đổi file BGM (.mp3 / .wav / .mp4)' : 'Tải lên BGM (.mp3 / .wav / .mp4)'}
              </button>
            </div>

            {/* 2. Video 01 */}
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
              <button
                id="upload-video01-btn"
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  v1InputRef.current?.click();
                }}
                className="mt-2.5 w-full h-7 rounded bg-studio-elevated hover:bg-studio-border text-xs font-medium text-slate-100 transition-colors"
              >
                {mediaStatus.video01Loaded ? 'Đổi Video 01' : 'Tải lên Video 01 (.mp4 / .mov)'}
              </button>
            </div>

            {/* 3. Video 02 */}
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
                        ? `${config.video02.fileName} (${config.video02.sourceWidth}×${config.video02.sourceHeight})`
                        : 'Mô phỏng sóng nhạc #1DB954'}
                    </div>
                  </div>
                </div>
                <span className="px-1.5 py-0.5 rounded bg-studio-bg text-[10px] font-mono text-studio-spotify shrink-0">
                  Loop
                </span>
              </div>
              <button
                id="upload-video02-btn"
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  v2InputRef.current?.click();
                }}
                className="mt-2.5 w-full h-7 rounded bg-studio-elevated hover:bg-studio-border text-xs font-medium text-slate-100 transition-colors"
              >
                {mediaStatus.video02Loaded ? 'Đổi Video 02' : 'Tải lên Video 02 (.mp4 / .mov)'}
              </button>
            </div>
          </>
        )}

        {activeTab === 'lyrics' && (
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
            </div>

            <div className="flex items-center justify-between gap-1.5">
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
              <button
                type="button"
                onClick={() => lyricsImportRef.current?.click()}
                className="flex-1 h-7 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-300 flex items-center justify-center gap-1"
              >
                <FileUp className="w-3 h-3" />
                <span>Import Lyrics JSON</span>
              </button>
              <button
                type="button"
                onClick={handleExportLyricsJson}
                className="flex-1 h-7 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-300 flex items-center justify-center gap-1"
              >
                <FileDown className="w-3 h-3" />
                <span>Export Lyrics JSON</span>
              </button>
            </div>

            <div className="space-y-2">
              {config.lyrics.map((seg, idx) => {
                const isSelected =
                  selectedItem.kind === 'lyric' && selectedItem.segmentId === seg.id;
                const isPlayingNow =
                  currentTime >= seg.startTime && currentTime <= seg.endTime;

                return (
                  <div
                    key={seg.id}
                    onClick={() => {
                      onSelectItem({ kind: 'lyric', segmentId: seg.id });
                      onSeek(seg.startTime + 0.15);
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
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-studio-bg text-slate-300">
                          #{idx + 1}
                        </span>
                        <span className="text-[10px] font-mono text-studio-cyan">
                          {formatTimecode(seg.startTime)} → {formatTimecode(seg.endTime)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-white/25"
                          style={{ backgroundColor: seg.accentColor }}
                          title={`Màu nhấn: ${seg.accentColor}`}
                        />
                        <button
                          type="button"
                          title="Nhân bản đoạn này"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDuplicateSegment(seg);
                          }}
                          className="p-1 text-slate-400 hover:text-white"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          title="Xóa đoạn này"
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

        {activeTab === 'effects' && (
          <div className="space-y-3">
            {/* Layer 3: Header & Rotating Star */}
            <div className="rounded-lg bg-studio-surface/70 border border-studio-border p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                  <Star className="w-3.5 h-3.5 text-amber-300" />
                  <span>Cụm Header & Ngôi Sao Xoay</span>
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
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Tên bài hát (Tự IN HOA · Montserrat ExtraBold)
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
                    <label className="block text-[11px] text-slate-400 mb-1">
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
                    <span className="text-[11px] text-slate-300">Ngôi sao 5 cánh (★)</span>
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
                      <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                        <span>Tốc độ xoay ngôi sao</span>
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

            {/* Layer 5: Raindrops on Glass */}
            <div className="rounded-lg bg-studio-surface/70 border border-studio-border p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                  <CloudRain className="w-3.5 h-3.5 text-sky-400" />
                  <span>Giọt Mưa Trên Kính (Lớp 5)</span>
                </div>
                <input
                  type="checkbox"
                  checked={config.atmosphere.rainEnabled}
                  onChange={(e) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      atmosphere: { ...prev.atmosphere, rainEnabled: e.target.checked },
                    }))
                  }
                  className="accent-studio-cyan w-3.5 h-3.5 cursor-pointer"
                />
              </div>

              {config.atmosphere.rainEnabled && (
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Cường độ giọt mưa & vệt chảy</span>
                    <span className="font-mono text-studio-cyan">
                      {Math.round(config.atmosphere.rainIntensity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={1}
                    step={0.05}
                    value={config.atmosphere.rainIntensity}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        atmosphere: {
                          ...prev.atmosphere,
                          rainIntensity: Number(e.target.value),
                        },
                      }))
                    }
                    className="w-full studio-slider"
                  />
                </div>
              )}
            </div>

            {/* Light Slash Intro */}
            <div className="rounded-lg bg-studio-surface/70 border border-studio-border p-3 space-y-2.5">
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
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">
                        Mốc quét (giây)
                      </label>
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
                      <label className="block text-[10px] text-slate-400 mb-1">
                        Thời lượng (giây)
                      </label>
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
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        atmosphere: {
                          ...prev.atmosphere,
                          lightSlashTime: Number(
                            Math.max(0, prev.activeBar.activateAt - 0.25).toFixed(2)
                          ),
                        },
                      }))
                    }
                    className="w-full h-6 rounded bg-studio-elevated hover:bg-studio-border text-[11px] text-slate-300"
                  >
                    Đồng bộ ngay trước mốc Blur ({Math.max(0, config.activeBar.activateAt - 0.25).toFixed(2)}s)
                  </button>
                </div>
              )}
            </div>

            {/* Outro */}
            <div className="rounded-lg bg-studio-surface/70 border border-studio-border p-3 space-y-2">
              <div className="text-xs font-semibold text-white">Hiệu ứng Kết Bài (Outro)</div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Kiểu Outro</label>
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
              </div>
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
        )}
      </div>
    </aside>
  );
}
