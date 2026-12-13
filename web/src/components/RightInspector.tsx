'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bold,
  Crop,
  Crosshair,
  FileAudio,
  Film,
  Italic,
  Layers,
  Lock,
  Mic2,
  Music,
  Palette,
  Plus,
  RotateCcw,
  Sparkles,
  Sun,
  Trash2,
  Type,
  Underline,
  Unlock,
  Upload,
  Video,
} from 'lucide-react';
import {
  ACCENT_COLOR_PRESETS,
  BUILT_IN_FONTS,
  EasingPreset,
  EntryDirection,
  LyricColorMode,
  LyricLine,
  LyricSegment,
  LyricStyleConfig,
  ProjectConfig,
  TextAlignMode,
  TextAnimationParams,
  TextAnimationPreset,
  TextCaseMode,
  TextSpan,
  applySpanPatchToRange,
  computeCenteredCropForRatio,
  createDefaultLyricLine,
  createDefaultLyricStyle,
  ensureLineSpans,
  getAspectRatioValue,
  getEffectiveBgmDuration,
  getEffectiveVideoDuration,
  getOutputDimensions,
  mirrorCropBetweenSources,
  normalizeCustomAspectDimensions,
  syncLineTextAndWordsFromSpans,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import {
  compactLyricLanes,
  resolveNonOverlappingLane,
  sanitizeAllLyricLaneCollisions,
  trimLyricSegmentLeft,
} from '../../../shared/timeline-utils';
import {
  CropWorkspaceTarget,
  LoadedMediaStatus,
  SelectedTimelineItem,
} from '@/lib/studio-types';
import RichTextEditor, { ActiveTextSelection } from './RichTextEditor';
import AppleSlider from './ui/AppleSlider';
import AppleSwitch from './ui/AppleSwitch';
import DisclosureSection from './ui/DisclosureSection';
import SegmentedControl from './ui/SegmentedControl';

interface RightInspectorProps {
  config: ProjectConfig;
  mediaStatus: LoadedMediaStatus;
  selectedItem: SelectedTimelineItem;
  selectedSegmentIds: string[];
  currentTime: number;
  programDuration: number;
  onOpenCropWorkspace: (target: CropWorkspaceTarget) => void;
  onDeleteSelected: () => void;
  onSelectItem: (item: SelectedTimelineItem) => void;
  onOpenTapSync: () => void;
  onUploadBgm: (file: File) => void;
  onUploadVideo01: (file: File) => void;
  onUploadVideo02: (file: File) => void;
  onUploadCustomFont: (file: File) => Promise<string | null>;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

const QUICK_SWATCHES = [
  '#FFFFFF',
  '#D93838',
  '#FFD60A',
  '#0A84FF',
  '#30D158',
  '#BF5AF2',
  '#FF9F0A',
];

function inspectSelectionStyle(
  spans: TextSpan[],
  sel: { start: number; end: number } | null,
  baseStyle: LyricStyleConfig,
  fallbackColor: string
): {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: string;
  fontFamily: string;
  fontSize: number;
  glowAuto: boolean;
  glowColor: string;
} {
  if (!sel || sel.end <= sel.start || spans.length === 0) {
    return {
      bold: baseStyle.bold,
      italic: baseStyle.italic,
      underline: baseStyle.underline,
      color: fallbackColor,
      fontFamily: baseStyle.fontFamily,
      fontSize: baseStyle.fontSize,
      glowAuto: baseStyle.autoGlow,
      glowColor: baseStyle.glowColor,
    };
  }

  let cursor = 0;
  for (const sp of spans) {
    const len = Array.from(sp.text).length;
    if (cursor + len > sel.start) {
      return {
        bold: sp.bold ?? baseStyle.bold,
        italic: sp.italic ?? baseStyle.italic,
        underline: sp.underline ?? baseStyle.underline,
        color: sp.color || fallbackColor,
        fontFamily: sp.fontFamily || baseStyle.fontFamily,
        fontSize: sp.fontSize || baseStyle.fontSize,
        glowAuto: sp.glowAuto ?? baseStyle.autoGlow,
        glowColor: sp.glowColor || baseStyle.glowColor,
      };
    }
    cursor += len;
  }

  return {
    bold: baseStyle.bold,
    italic: baseStyle.italic,
    underline: baseStyle.underline,
    color: fallbackColor,
    fontFamily: baseStyle.fontFamily,
    fontSize: baseStyle.fontSize,
    glowAuto: baseStyle.autoGlow,
    glowColor: baseStyle.glowColor,
  };
}

export default function RightInspector({
  config,
  mediaStatus,
  selectedItem,
  selectedSegmentIds,
  currentTime,
  programDuration,
  onOpenCropWorkspace,
  onDeleteSelected,
  onSelectItem,
  onOpenTapSync,
  onUploadBgm,
  onUploadVideo01,
  onUploadVideo02,
  onUploadCustomFont,
  onUpdateConfig,
}: RightInspectorProps) {
  const [activeSelection, setActiveSelection] = useState<ActiveTextSelection | null>(null);
  const [animTab, setAnimTab] = useState<'in' | 'out'>('in');
  const [isUploadingFont, setIsUploadingFont] = useState(false);

  // Video 02 Red Safety Lock — ALWAYS defaults to LOCKED and auto-relocks whenever selection changes
  const [isV2Unlocked, setIsV2Unlocked] = useState<boolean>(false);

  const fontInputRef = useRef<HTMLInputElement | null>(null);
  const bgmQuickInputRef = useRef<HTMLInputElement | null>(null);
  const v1QuickInputRef = useRef<HTMLInputElement | null>(null);
  const v2QuickInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setIsV2Unlocked(false);
  }, [selectedItem]);

  const effectiveBgmDur = getEffectiveBgmDuration(config.bgm);
  const effectiveV1Dur = getEffectiveVideoDuration(config.video01);
  const outputDims = getOutputDimensions(config.render);

  const activeSegment: LyricSegment | null = (() => {
    if (selectedItem.kind === 'lyric') {
      return config.lyrics.find((s) => s.id === selectedItem.segmentId) ?? null;
    }
    return null;
  })();

  useEffect(() => {
    setActiveSelection(null);
  }, [activeSegment?.id]);

  const updateSegment = (
    segId: string,
    patcher: (seg: LyricSegment) => LyricSegment,
    enforceCollisionCheck = false
  ) => {
    onUpdateConfig((prev) => {
      const mapped = prev.lyrics.map((s) => (s.id === segId ? patcher(s) : s));
      if (!enforceCollisionCheck) {
        return { ...prev, lyrics: mapped };
      }
      const clean = sanitizeAllLyricLaneCollisions(mapped, {
        priorityIds: new Set([segId]),
        compactEmptyLanes: true,
        minLaneCount: prev.lyricLaneCount ?? 1,
      });
      return {
        ...prev,
        lyricLaneCount: clean.laneCount,
        lyrics: clean.lyrics,
      };
    });
  };

  const updateSegmentStyle = (
    segId: string,
    patcher: (style: LyricStyleConfig, seg: LyricSegment) => LyricStyleConfig
  ) => {
    updateSegment(segId, (seg) => {
      const currentStyle = createDefaultLyricStyle(seg.style, seg);
      const nextStyle = patcher(currentStyle, seg);
      return {
        ...seg,
        yNormalized: nextStyle.yNormalized,
        glowMode: nextStyle.autoGlow ? 'auto' : 'custom',
        customGlowColor: nextStyle.glowColor,
        glowIntensity: nextStyle.glowIntensity / 100,
        style: nextStyle,
        lines: seg.lines.map((ln) => ({
          ...ln,
          revealMode:
            nextStyle.animIn.preset === 'kinetic-word' ? 'word-by-word' : 'line-by-line',
          entryDuration: nextStyle.animIn.duration,
          entryDirection: nextStyle.animIn.direction,
          entryDistance: nextStyle.animIn.distance,
          exitDuration: nextStyle.animOut.duration,
        })),
      };
    });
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

  const laneCount = Math.max(
    config.lyricLaneCount ?? 1,
    config.lyrics.reduce((m, s) => Math.max(m, (s.laneIndex ?? 0) + 1), 1)
  );

  // Context-aware inspector target: respects 'none' when user deselects!
  const inspectKind: 'none' | 'bgm' | 'video01' | 'video02' | 'lyric' =
    selectedItem.kind === 'lyric'
      ? activeSegment
        ? 'lyric'
        : 'none'
      : selectedItem.kind;

  const hasSubstringHighlight = Boolean(
    activeSegment &&
      activeSelection &&
      activeSelection.end > activeSelection.start &&
      activeSegment.lines.some((l) => l.id === activeSelection.lineId)
  );

  const activeStyle = activeSegment
    ? createDefaultLyricStyle(activeSegment.style, activeSegment)
    : null;

  const highlightedLine =
    activeSegment && activeSelection
      ? activeSegment.lines.find((l) => l.id === activeSelection.lineId) ?? null
      : null;
  const highlightedLineIdx =
    activeSegment && highlightedLine
      ? activeSegment.lines.findIndex((l) => l.id === highlightedLine.id)
      : 0;

  const lineDefaultHex = (seg: LyricSegment, idx: number): string => {
    if (seg.colorMode === 'accent-all') return seg.accentColor || '#D93838';
    if (seg.colorMode === 'white-accent' && idx > 0) return seg.accentColor || '#D93838';
    return '#FFFFFF';
  };

  const selectionFormatting =
    activeSegment && activeStyle
      ? inspectSelectionStyle(
          highlightedLine ? ensureLineSpans(highlightedLine) : [],
          hasSubstringHighlight && activeSelection
            ? { start: activeSelection.start, end: activeSelection.end }
            : null,
          activeStyle,
          lineDefaultHex(activeSegment, Math.max(0, highlightedLineIdx))
        )
      : null;

  const applySelectionAwareFormat = (
    spanPatch: Partial<Omit<TextSpan, 'text'>>,
    wholeObjectStylePatch?: Partial<LyricStyleConfig>
  ) => {
    if (!activeSegment) return;

    if (hasSubstringHighlight && activeSelection && highlightedLine) {
      const nextSpans = applySpanPatchToRange(
        ensureLineSpans(highlightedLine),
        activeSelection.start,
        activeSelection.end,
        spanPatch
      );
      updateLine(activeSegment.id, highlightedLine.id, (ln) =>
        syncLineTextAndWordsFromSpans(ln, nextSpans)
      );
      return;
    }

    updateSegment(activeSegment.id, (seg) => {
      const currStyle = createDefaultLyricStyle(seg.style, seg);
      const nextStyle: LyricStyleConfig = {
        ...currStyle,
        ...(wholeObjectStylePatch ?? {}),
      };
      const clearOrApplyPatch: Partial<Omit<TextSpan, 'text'>> = { ...spanPatch };
      if (wholeObjectStylePatch?.bold !== undefined) clearOrApplyPatch.bold = undefined;
      if (wholeObjectStylePatch?.italic !== undefined) clearOrApplyPatch.italic = undefined;
      if (wholeObjectStylePatch?.underline !== undefined) clearOrApplyPatch.underline = undefined;
      if (wholeObjectStylePatch?.fontFamily !== undefined) clearOrApplyPatch.fontFamily = undefined;
      if (wholeObjectStylePatch?.fontSize !== undefined) clearOrApplyPatch.fontSize = undefined;
      if (wholeObjectStylePatch?.autoGlow !== undefined) clearOrApplyPatch.glowAuto = undefined;
      if (wholeObjectStylePatch?.glowColor !== undefined) clearOrApplyPatch.glowColor = undefined;

      return {
        ...seg,
        yNormalized: nextStyle.yNormalized,
        glowMode: nextStyle.autoGlow ? 'auto' : 'custom',
        customGlowColor: nextStyle.glowColor,
        glowIntensity: nextStyle.glowIntensity / 100,
        style: nextStyle,
        lines: seg.lines.map((ln) => {
          const updatedSpans = applySpanPatchToRange(
            ensureLineSpans(ln),
            0,
            0,
            clearOrApplyPatch
          );
          return syncLineTextAndWordsFromSpans(ln, updatedSpans);
        }),
      };
    });
  };

  const allFontOptions = [
    ...BUILT_IN_FONTS,
    ...(config.customFonts || []).map((cf) => ({
      family: cf.family,
      label: `★ ${cf.displayName}`,
    })),
  ];

  const handleFontFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsUploadingFont(true);
    try {
      const uploadedFamily = await onUploadCustomFont(file);
      if (uploadedFamily && activeSegment) {
        applySelectionAwareFormat(
          { fontFamily: uploadedFamily },
          { fontFamily: uploadedFamily }
        );
      }
    } finally {
      setIsUploadingFont(false);
    }
  };

  return (
    <aside
      id="studio-right-inspector"
      className="w-full xl:w-[328px] 2xl:w-[344px] shrink-0 bg-[#111114] border-l border-white/[0.08] flex flex-col min-h-0 h-full select-none"
    >
      {/* Hidden Uploaders */}
      <input
        ref={fontInputRef}
        type="file"
        accept=".ttf,.otf,font/ttf,font/otf,application/x-font-ttf,application/x-font-opentype"
        onChange={(e) => void handleFontFileChange(e)}
        className="hidden"
      />
      <input
        ref={bgmQuickInputRef}
        type="file"
        accept="audio/*,video/mp4,video/quicktime,video/webm,.mp3,.wav,.m4a,.aac,.ogg,.flac,.mp4,.mov,.webm"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadBgm(f);
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={v1QuickInputRef}
        type="file"
        accept="video/*,.mp4,.mov,.webm"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadVideo01(f);
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={v2QuickInputRef}
        type="file"
        accept="video/*,.mp4,.mov,.webm"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadVideo02(f);
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Clean Context Header */}
      <div className="h-11 px-3.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {inspectKind === 'lyric' && <Type className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" />}
          {inspectKind === 'video01' && <Video className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" />}
          {inspectKind === 'video02' && <Video className="w-3.5 h-3.5 text-[#30D158] shrink-0" />}
          {inspectKind === 'bgm' && <Music className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" />}
          {inspectKind === 'none' && <Film className="w-3.5 h-3.5 text-white/55 shrink-0" />}
          <span className="text-[13px] font-semibold text-white truncate tracking-[-0.01em]">
            {inspectKind === 'lyric' && 'Văn bản & Hiệu ứng'}
            {inspectKind === 'video01' && 'Video 01 (Nền 145:108)'}
            {inspectKind === 'video02' && 'Video 02 (Hàng 2/5)'}
            {inspectKind === 'bgm' && 'Nhạc nền (BGM)'}
            {inspectKind === 'none' && 'Tổng quan Dự án'}
          </span>
        </div>

        {inspectKind !== 'none' && (
          <button
            type="button"
            onClick={() => onSelectItem({ kind: 'none' })}
            title="Về tổng quan (Esc)"
            className="text-[11px] text-white/45 hover:text-white transition-colors shrink-0"
          >
            Tổng quan
          </button>
        )}
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {/* ================= CONTEXT 0: NOTHING SELECTED -> MINIMAL COMPOSITION SUMMARY ================= */}
        {inspectKind === 'none' && (
          <>
            <div className="rounded-xl bg-[#16161A] border border-white/[0.07] p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-semibold text-white">Khung hình & Xuất</span>
                <span className="px-2 py-[1px] rounded-full bg-[#0A84FF]/15 text-[#0A84FF] text-[10.5px] font-mono tabular-nums">
                  {config.render.aspectRatioPreset === '780:576' ||
                  config.render.aspectRatioPreset === '65:48'
                    ? '145:108'
                    : config.render.aspectRatioPreset}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono tabular-nums">
                <div className="rounded-lg bg-white/[0.035] border border-white/[0.06] px-2 py-2 text-center">
                  <div className="text-[10px] text-white/40 font-sans">Kích thước</div>
                  <div className="text-white/90 font-medium mt-0.5">
                    {outputDims.width}×{outputDims.height}
                  </div>
                </div>
                <div className="rounded-lg bg-white/[0.035] border border-white/[0.06] px-2 py-2 text-center">
                  <div className="text-[10px] text-white/40 font-sans">Tốc độ</div>
                  <div className="text-white/90 font-medium mt-0.5">{config.render.fps} FPS</div>
                </div>
                <div className="rounded-lg bg-white/[0.035] border border-white/[0.06] px-2 py-2 text-center">
                  <div className="text-[10px] text-white/40 font-sans">Thời lượng</div>
                  <div className="text-white/90 font-medium mt-0.5">
                    {programDuration.toFixed(1)}s
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onOpenCropWorkspace('video01')}
                className="w-full h-8 rounded-lg bg-white/[0.055] hover:bg-white/[0.1] border border-white/[0.07] text-[12px] font-medium text-white/90 flex items-center justify-center gap-1.5 transition-colors"
              >
                <Crop className="w-3.5 h-3.5 text-[#0A84FF]" />
                <span>Cài đặt khung 145:108 & Hàng 2/5</span>
              </button>
            </div>

            {/* Quick Media Summary */}
            <div className="rounded-xl bg-[#16161A] border border-white/[0.07] p-3.5 space-y-2">
              <div className="text-[12.5px] font-semibold text-white mb-1">Nguồn Media</div>

              <div
                onClick={() => onSelectItem({ kind: 'bgm' })}
                className="rounded-lg bg-white/[0.035] hover:bg-white/[0.065] border border-white/[0.06] p-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <FileAudio className="w-4 h-4 text-[#0A84FF] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-white truncate">Nhạc nền</div>
                    <div className="text-[10.5px] text-white/45 truncate">
                      {mediaStatus.bgmLoaded ? config.bgm.fileName : 'Bản mẫu Synth'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    bgmQuickInputRef.current?.click();
                  }}
                  className="h-6 px-2 rounded-md bg-white/[0.07] hover:bg-white/[0.13] text-[11px] text-white/85 shrink-0 transition-colors"
                >
                  Thay
                </button>
              </div>

              <div
                onClick={() => onSelectItem({ kind: 'video01' })}
                className="rounded-lg bg-white/[0.035] hover:bg-white/[0.065] border border-white/[0.06] p-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Video className="w-4 h-4 text-[#0A84FF] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-white truncate">Video 01</div>
                    <div className="text-[10.5px] text-white/45 truncate">
                      {mediaStatus.video01Loaded ? config.video01.fileName : 'Mô phỏng danh sách'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    v1QuickInputRef.current?.click();
                  }}
                  className="h-6 px-2 rounded-md bg-white/[0.07] hover:bg-white/[0.13] text-[11px] text-white/85 shrink-0 transition-colors"
                >
                  Thay
                </button>
              </div>

              <div
                onClick={() => onSelectItem({ kind: 'video02' })}
                className="rounded-lg bg-white/[0.035] hover:bg-white/[0.065] border border-white/[0.06] p-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Video className="w-4 h-4 text-[#30D158] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-white truncate">Video 02</div>
                    <div className="text-[10.5px] text-white/45 truncate">
                      {mediaStatus.video02Loaded ? config.video02.fileName : 'Dải nhạc Hàng 2/5'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    v2QuickInputRef.current?.click();
                  }}
                  className="h-6 px-2 rounded-md bg-white/[0.07] hover:bg-white/[0.13] text-[11px] text-white/85 shrink-0 transition-colors"
                >
                  Thay
                </button>
              </div>
            </div>

            {/* Quick Lyrics Trigger */}
            <div className="rounded-xl bg-[#16161A] border border-white/[0.07] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-semibold text-white">Lời bài hát</span>
                <span className="text-[11px] font-mono tabular-nums text-white/50">
                  {config.lyrics.length} đoạn
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onOpenTapSync}
                  className="h-8 rounded-lg bg-[#0A84FF] hover:bg-[#2994FF] text-white text-[12px] font-semibold flex items-center justify-center gap-1.5 shadow-apple-sm transition-colors"
                >
                  <Mic2 className="w-3.5 h-3.5" />
                  <span>Tap-Sync</span>
                </button>
                <button
                  type="button"
                  disabled={config.lyrics.length === 0}
                  onClick={() => {
                    const seg =
                      config.lyrics.find(
                        (s) => currentTime >= s.startTime && currentTime <= s.endTime
                      ) ?? config.lyrics[0];
                    if (seg) onSelectItem({ kind: 'lyric', segmentId: seg.id });
                  }}
                  className="h-8 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] disabled:opacity-35 border border-white/[0.08] text-white/90 text-[12px] font-medium flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Type className="w-3.5 h-3.5 text-[#0A84FF]" />
                  <span>Chỉnh chữ</span>
                </button>
              </div>
            </div>
          </>
        )}

        {/* ================= CONTEXT 1: BGM INSPECTOR ================= */}
        {inspectKind === 'bgm' && (
          <div className="rounded-xl bg-[#16161A] border border-white/[0.07] p-3.5 space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-semibold text-white">Âm lượng & Tốc độ</span>
              <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-white/[0.06] text-white/80">
                {effectiveBgmDur.toFixed(2)}s
              </span>
            </div>

            <AppleSlider
              label="Âm lượng (0–200%)"
              min={0}
              max={2}
              step={0.05}
              defaultValue={1}
              value={config.bgm.volume}
              formatValue={(v) => `${Math.round(v * 100)}%`}
              onChange={(vol) =>
                onUpdateConfig((prev) => ({
                  ...prev,
                  bgm: { ...prev.bgm, volume: vol },
                }))
              }
            />

            <AppleSlider
              label="Tốc độ phát (atempo)"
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

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/[0.06]">
              <div>
                <label className="block text-[11px] text-white/50 mb-1">Cắt đầu (s)</label>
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
                  className="w-full h-8 px-2.5 text-xs font-mono tabular-nums apple-input"
                />
              </div>
              <div>
                <label className="block text-[11px] text-white/50 mb-1">Cắt cuối (s)</label>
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
                  className="w-full h-8 px-2.5 text-xs font-mono tabular-nums apple-input"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-white/50 mb-1">Fade-in (s)</label>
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
                  className="w-full h-8 px-2.5 text-xs font-mono tabular-nums apple-input"
                />
              </div>
              <div>
                <label className="block text-[11px] text-white/50 mb-1">Fade-out (s)</label>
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
                  className="w-full h-8 px-2.5 text-xs font-mono tabular-nums apple-input"
                />
              </div>
            </div>
          </div>
        )}

        {/* ================= CONTEXT 2: VIDEO 01 INSPECTOR ================= */}
        {inspectKind === 'video01' && (
          <div className="rounded-xl bg-[#16161A] border border-white/[0.07] p-3.5 space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-semibold text-white">Khung nền & Làm mờ</span>
              <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-white/[0.06] text-white/80">
                {effectiveV1Dur.toFixed(2)}s
              </span>
            </div>

            <button
              type="button"
              onClick={() => onOpenCropWorkspace('video01')}
              className="w-full h-9 rounded-lg bg-[#0A84FF] hover:bg-[#2994FF] text-white font-semibold text-[12px] flex items-center justify-center gap-1.5 shadow-apple-sm transition-colors"
            >
              <Crop className="w-3.5 h-3.5" />
              <span>
                Căn khung 145:108 ({config.video01.crop.width}×{config.video01.crop.height})
              </span>
            </button>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] text-white/50 mb-1">Trim đầu</label>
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
                  className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                />
              </div>
              <div>
                <label className="block text-[11px] text-white/50 mb-1">Trim cuối</label>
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
                  className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                />
              </div>
              <div>
                <label className="block text-[11px] text-white/50 mb-1">Tốc độ</label>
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
                  className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                />
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-white/[0.06]">
              <label className="block text-[11.5px] text-white/75">
                Mốc kích hoạt làm mờ nền (activateAt)
              </label>
              <div className="flex items-center gap-2">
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
                  className="w-20 h-8 px-2 text-xs font-mono tabular-nums apple-input"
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
                  className="flex-1 h-8 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-[12px] text-white/90 flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Crosshair className="w-3.5 h-3.5 text-[#0A84FF]" />
                  <span className="tabular-nums">Lấy Playhead ({currentTime.toFixed(2)}s)</span>
                </button>
              </div>
            </div>

            <AppleSlider
              label="Độ mờ Gaussian (Sigma)"
              min={6}
              max={60}
              step={1}
              defaultValue={26}
              value={config.activeBar.blurStrength}
              formatValue={(v) => `${Math.round(v)}px`}
              onChange={(val) =>
                onUpdateConfig((prev) => ({
                  ...prev,
                  activeBar: { ...prev.activeBar, blurStrength: val },
                }))
              }
            />

            <AppleSlider
              label="Độ tối nền (Dim)"
              min={0}
              max={0.75}
              step={0.02}
              defaultValue={0.28}
              value={config.activeBar.dimOpacity}
              formatValue={(v) => `${Math.round(v * 100)}%`}
              onChange={(val) =>
                onUpdateConfig((prev) => ({
                  ...prev,
                  activeBar: { ...prev.activeBar, dimOpacity: val },
                }))
              }
            />

            <AppleSlider
              label="Thời gian chuyển mờ"
              min={0.1}
              max={2}
              step={0.05}
              defaultValue={0.5}
              value={config.activeBar.blurTransitionDuration}
              formatValue={(v) => `${v.toFixed(2)}s`}
              onChange={(val) =>
                onUpdateConfig((prev) => ({
                  ...prev,
                  activeBar: { ...prev.activeBar, blurTransitionDuration: val },
                }))
              }
            />

            {config.render.aspectRatioPreset === 'custom' && (
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/[0.06]">
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Tỉ lệ W</label>
                  <input
                    type="number"
                    min={2}
                    value={config.render.customRatioWidth ?? config.video01.crop.width}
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
                        return {
                          ...prev,
                          render: nextRender,
                          video01: { ...prev.video01, crop: v1Crop },
                          video02: {
                            ...prev.video02,
                            crop: mirrorCropBetweenSources(
                              v1Crop,
                              prev.video01.sourceWidth,
                              prev.video01.sourceHeight,
                              prev.video02.sourceWidth,
                              prev.video02.sourceHeight
                            ),
                          },
                        };
                      });
                    }}
                    className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Tỉ lệ H</label>
                  <input
                    type="number"
                    min={2}
                    value={config.render.customRatioHeight ?? config.video01.crop.height}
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
                        return {
                          ...prev,
                          render: nextRender,
                          video01: { ...prev.video01, crop: v1Crop },
                          video02: {
                            ...prev.video02,
                            crop: mirrorCropBetweenSources(
                              v1Crop,
                              prev.video01.sourceWidth,
                              prev.video01.sourceHeight,
                              prev.video02.sourceWidth,
                              prev.video02.sourceHeight
                            ),
                          },
                        };
                      });
                    }}
                    className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= CONTEXT 3: VIDEO 02 INSPECTOR (RED SAFETY LOCK) ================= */}
        {inspectKind === 'video02' && (
          <div className="rounded-xl bg-[#16161A] border border-white/[0.07] p-3.5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-semibold text-white">Dải nhạc Hàng 2/5</span>
              <button
                type="button"
                onClick={() => onOpenCropWorkspace('video02')}
                className="h-7 px-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] text-white/85 flex items-center gap-1 transition-colors"
              >
                <Crop className="w-3 h-3 text-[#30D158]" />
                <span>Mở Cài đặt</span>
              </button>
            </div>

            {/* PROMINENT RED SAFETY LOCK */}
            <div className="rounded-xl bg-[#FF453A]/[0.08] border border-[#FF453A]/40 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-white">
                  Khóa an toàn khung V2
                </span>
                <button
                  id="inspector-v2-red-safety-lock-btn"
                  type="button"
                  onClick={() => setIsV2Unlocked((v) => !v)}
                  className={`h-7 px-3 rounded-full font-semibold text-[11px] flex items-center gap-1.5 transition-all ${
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
                      <span>Khóa theo V1</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-[11px] text-white/60 leading-relaxed">
                {isV2Unlocked
                  ? 'Đã mở khóa tạm thời để vi chỉnh ΔX / ΔY. Sẽ tự khóa lại khi chuyển mục.'
                  : 'Video 02 tự động khớp 100% khung 145:108 của Video 01. Bấm nút đỏ nếu cần vi chỉnh lệch pixel.'}
              </p>
            </div>

            <div className={`space-y-3 ${isV2Unlocked ? '' : 'opacity-40 pointer-events-none'}`}>
              <AppleSlider
                label="Dịch ngang ΔX"
                disabled={!isV2Unlocked}
                min={-80}
                max={80}
                step={0.5}
                defaultValue={0}
                value={config.activeBar.video2OffsetX}
                formatValue={(v) => `${v.toFixed(1)}px`}
                onChange={(val) =>
                  onUpdateConfig((prev) => ({
                    ...prev,
                    activeBar: { ...prev.activeBar, video2OffsetX: val },
                  }))
                }
              />

              <AppleSlider
                label="Dịch dọc ΔY"
                disabled={!isV2Unlocked}
                min={-80}
                max={80}
                step={0.5}
                defaultValue={0}
                value={config.activeBar.video2OffsetY}
                formatValue={(v) => `${v.toFixed(1)}px`}
                onChange={(val) =>
                  onUpdateConfig((prev) => ({
                    ...prev,
                    activeBar: { ...prev.activeBar, video2OffsetY: val },
                  }))
                }
              />

              <div className="grid grid-cols-5 gap-1">
                <button
                  type="button"
                  disabled={!isV2Unlocked}
                  onClick={() =>
                    onUpdateConfig((p) => ({
                      ...p,
                      activeBar: {
                        ...p.activeBar,
                        video2OffsetX: Number((p.activeBar.video2OffsetX - 1).toFixed(1)),
                      },
                    }))
                  }
                  className="h-7 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-mono text-white flex items-center justify-center gap-0.5"
                >
                  <ArrowLeft className="w-3 h-3" /> X
                </button>
                <button
                  type="button"
                  disabled={!isV2Unlocked}
                  onClick={() =>
                    onUpdateConfig((p) => ({
                      ...p,
                      activeBar: {
                        ...p.activeBar,
                        video2OffsetX: Number((p.activeBar.video2OffsetX + 1).toFixed(1)),
                      },
                    }))
                  }
                  className="h-7 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-mono text-white flex items-center justify-center gap-0.5"
                >
                  X <ArrowRight className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  disabled={!isV2Unlocked}
                  onClick={() =>
                    onUpdateConfig((p) => ({
                      ...p,
                      activeBar: {
                        ...p.activeBar,
                        video2OffsetY: Number((p.activeBar.video2OffsetY - 1).toFixed(1)),
                      },
                    }))
                  }
                  className="h-7 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-mono text-white flex items-center justify-center gap-0.5"
                >
                  <ArrowUp className="w-3 h-3" /> Y
                </button>
                <button
                  type="button"
                  disabled={!isV2Unlocked}
                  onClick={() =>
                    onUpdateConfig((p) => ({
                      ...p,
                      activeBar: {
                        ...p.activeBar,
                        video2OffsetY: Number((p.activeBar.video2OffsetY + 1).toFixed(1)),
                      },
                    }))
                  }
                  className="h-7 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-mono text-white flex items-center justify-center gap-0.5"
                >
                  Y <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  disabled={!isV2Unlocked}
                  onClick={() =>
                    onUpdateConfig((p) => ({
                      ...p,
                      video02: {
                        ...p.video02,
                        crop: mirrorCropBetweenSources(
                          p.video01.crop,
                          p.video01.sourceWidth,
                          p.video01.sourceHeight,
                          p.video02.sourceWidth,
                          p.video02.sourceHeight
                        ),
                      },
                      activeBar: {
                        ...p.activeBar,
                        video2OffsetX: 0,
                        video2OffsetY: 0,
                      },
                    }))
                  }
                  title="Đặt lại đồng bộ theo Video 01"
                  className="h-7 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs text-white/75 flex items-center justify-center"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </div>
            </div>

            <div className="pt-2.5 border-t border-white/[0.06] space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Trim đầu</label>
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    max={Math.max(0, config.video02.trimEnd - 0.2)}
                    value={config.video02.trimStart}
                    onChange={(e) =>
                      onUpdateConfig((prev) => {
                        const ts = clamp(
                          Number(e.target.value),
                          0,
                          Math.max(0, prev.video02.trimEnd - 0.2)
                        );
                        return {
                          ...prev,
                          video02: { ...prev.video02, trimStart: ts },
                          activeBar: {
                            ...prev.activeBar,
                            video2StartTime: clamp(
                              prev.activeBar.video2StartTime,
                              ts,
                              prev.video02.trimEnd
                            ),
                          },
                        };
                      })
                    }
                    className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Trim cuối</label>
                  <input
                    type="number"
                    step={0.1}
                    min={config.video02.trimStart + 0.2}
                    max={config.video02.duration}
                    value={config.video02.trimEnd}
                    onChange={(e) =>
                      onUpdateConfig((prev) => {
                        const te = clamp(
                          Number(e.target.value),
                          prev.video02.trimStart + 0.2,
                          prev.video02.duration
                        );
                        return {
                          ...prev,
                          video02: { ...prev.video02, trimEnd: te },
                          activeBar: {
                            ...prev.activeBar,
                            video2StartTime: clamp(
                              prev.activeBar.video2StartTime,
                              prev.video02.trimStart,
                              te
                            ),
                          },
                        };
                      })
                    }
                    className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Tốc độ</label>
                  <input
                    type="number"
                    step={0.05}
                    min={0.25}
                    max={4}
                    value={config.video02.speed}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        video02: {
                          ...prev.video02,
                          speed: clamp(Number(e.target.value), 0.25, 4),
                        },
                      }))
                    }
                    className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                  />
                </div>
              </div>

              <AppleSlider
                label="Khung hình bắt đầu V2"
                accentColor="green"
                min={config.video02.trimStart}
                max={Math.max(config.video02.trimStart + 0.1, config.video02.trimEnd)}
                step={0.05}
                defaultValue={config.video02.trimStart}
                value={clamp(
                  config.activeBar.video2StartTime,
                  config.video02.trimStart,
                  Math.max(config.video02.trimStart, config.video02.trimEnd)
                )}
                formatValue={(v) => `${v.toFixed(2)}s`}
                onChange={(val) =>
                  onUpdateConfig((prev) => ({
                    ...prev,
                    activeBar: {
                      ...prev.activeBar,
                      video2StartTime: clamp(
                        val,
                        prev.video02.trimStart,
                        Math.max(prev.video02.trimStart, prev.video02.trimEnd)
                      ),
                    },
                  }))
                }
              />
            </div>
          </div>
        )}

        {/* ================= CONTEXT 4: RICH TEXT / LYRIC INSPECTOR ================= */}
        {inspectKind === 'lyric' && activeSegment && activeStyle && selectionFormatting && (
          <>
            {/* Multi-Select Banner */}
            {selectedSegmentIds.length > 1 && (
              <div className="rounded-xl bg-[#0A84FF]/12 border border-[#0A84FF]/30 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                <span className="text-white font-medium tabular-nums">
                  Đang chọn {selectedSegmentIds.length} đoạn lời
                </span>
                <button
                  type="button"
                  onClick={onDeleteSelected}
                  className="px-2.5 py-1 rounded-full bg-[#FF453A]/20 hover:bg-[#FF453A]/35 text-[#FF6961] text-[11px] font-semibold transition-colors"
                >
                  Xóa hết
                </button>
              </div>
            )}

            {/* 1. WYSIWYG RICH TEXT BOX RIGHT AT THE TOP -> COMPACT TACTILE FORMATTING BAR */}
            <div className="rounded-xl bg-[#16161A] border border-white/[0.07] p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <select
                  aria-label="Đoạn lời đang chỉnh"
                  value={activeSegment.id}
                  onChange={(e) =>
                    onSelectItem({ kind: 'lyric', segmentId: e.target.value })
                  }
                  className="flex-1 min-w-0 h-7 px-2 text-[11.5px] apple-input truncate"
                >
                  {config.lyrics.map((seg, i) => (
                    <option key={seg.id} value={seg.id} className="bg-[#18181C]">
                      #{i + 1} · L{(seg.laneIndex ?? 0) + 1} ({seg.startTime.toFixed(1)}s–
                      {seg.endTime.toFixed(1)}s)
                    </option>
                  ))}
                </select>

                <span
                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0 ${
                    hasSubstringHighlight
                      ? 'bg-[#0A84FF] text-white'
                      : 'bg-white/[0.06] text-white/60'
                  }`}
                >
                  {hasSubstringHighlight ? 'Vùng bôi đen' : 'Toàn bộ chữ'}
                </span>
              </div>

              {/* WYSIWYG Line Editors right at the top */}
              <div className="space-y-2">
                {activeSegment.lines.map((ln, idx) => (
                  <div key={ln.id} className="relative group">
                    <RichTextEditor
                      lineId={ln.id}
                      lineIndex={idx}
                      spans={ensureLineSpans(ln)}
                      baseStyle={activeStyle}
                      defaultLineColorHex={lineDefaultHex(activeSegment, idx)}
                      activeSelection={activeSelection}
                      onSelectionChange={setActiveSelection}
                      onChangeSpans={(nextSpans) =>
                        updateLine(activeSegment.id, ln.id, (prevLn) =>
                          syncLineTextAndWordsFromSpans(prevLn, nextSpans)
                        )
                      }
                    />
                    {activeSegment.lines.length > 1 && (
                      <button
                        type="button"
                        title="Xóa dòng này"
                        onClick={() =>
                          updateSegment(activeSegment.id, (s) => ({
                            ...s,
                            lines: s.lines.filter((item) => item.id !== ln.id),
                          }))
                        }
                        className="absolute top-0 right-0 p-0.5 text-white/35 hover:text-[#FF453A] opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}

                <button
                  type="button"
                  onClick={() =>
                    updateSegment(activeSegment.id, (s) => {
                      const nextIdx = s.lines.length + 1;
                      const lastStart =
                        s.lines[s.lines.length - 1]?.manualStartTime ?? s.startTime;
                      const newStart = Number(
                        Math.min(s.endTime - 0.3, lastStart + 1.2).toFixed(2)
                      );
                      return {
                        ...s,
                        lines: [
                          ...s.lines,
                          createDefaultLyricLine(
                            `${s.id}-line-${Date.now().toString(36)}`,
                            `Dòng lời ${nextIdx}`,
                            Math.max(s.startTime, newStart),
                            1.4
                          ),
                        ],
                      };
                    })
                  }
                  className="w-full h-7 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] border border-dashed border-white/[0.1] text-[11.5px] text-white/60 hover:text-white flex items-center justify-center gap-1 transition-colors"
                >
                  <Plus className="w-3 h-3" />
                  <span>Thêm dòng chữ</span>
                </button>
              </div>

              {/* Compact Tactile Formatting Bar (B/I/U, Color, Font + .ttf/.otf, Size) */}
              <div className="pt-2.5 border-t border-white/[0.06] space-y-2">
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Chọn phông chữ"
                    value={selectionFormatting.fontFamily}
                    onChange={(e) => {
                      const fam = e.target.value;
                      applySelectionAwareFormat({ fontFamily: fam }, { fontFamily: fam });
                    }}
                    className="flex-1 min-w-0 h-8 px-2 text-[12px] apple-input truncate"
                  >
                    {allFontOptions.map((f) => (
                      <option key={f.family} value={f.family} className="bg-[#18181C]">
                        {f.label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    disabled={isUploadingFont}
                    onClick={() => fontInputRef.current?.click()}
                    title="Tải lên phông chữ tùy chỉnh (.ttf / .otf)"
                    className="h-8 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[11.5px] font-medium text-white/90 flex items-center gap-1 shrink-0 transition-colors"
                  >
                    <Upload className="w-3 h-3 text-[#0A84FF]" />
                    <span>{isUploadingFont ? '...' : '+ .ttf/.otf'}</span>
                  </button>
                </div>

                <div className="flex items-center justify-between gap-1.5">
                  {/* B / I / U Pill Group */}
                  <div className="flex items-center rounded-lg bg-white/[0.05] border border-white/[0.07] p-[2px] gap-[2px]">
                    <button
                      type="button"
                      title="In đậm (Bold)"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        const nextBold = !selectionFormatting.bold;
                        applySelectionAwareFormat({ bold: nextBold }, { bold: nextBold });
                      }}
                      className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors ${
                        selectionFormatting.bold
                          ? 'bg-[#0A84FF] text-white'
                          : 'text-white/65 hover:text-white hover:bg-white/[0.06]'
                      }`}
                    >
                      <Bold className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      title="In nghiêng (Italic)"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        const nextItalic = !selectionFormatting.italic;
                        applySelectionAwareFormat(
                          { italic: nextItalic },
                          { italic: nextItalic }
                        );
                      }}
                      className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors ${
                        selectionFormatting.italic
                          ? 'bg-[#0A84FF] text-white'
                          : 'text-white/65 hover:text-white hover:bg-white/[0.06]'
                      }`}
                    >
                      <Italic className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      title="Gạch chân (Underline)"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        const nextUnderline = !selectionFormatting.underline;
                        applySelectionAwareFormat(
                          { underline: nextUnderline },
                          { underline: nextUnderline }
                        );
                      }}
                      className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors ${
                        selectionFormatting.underline
                          ? 'bg-[#0A84FF] text-white'
                          : 'text-white/65 hover:text-white hover:bg-white/[0.06]'
                      }`}
                    >
                      <Underline className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Size Input */}
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] text-white/45">Cỡ</span>
                    <input
                      type="number"
                      min={12}
                      max={140}
                      step={1}
                      value={selectionFormatting.fontSize}
                      onChange={(e) => {
                        const sz = clamp(Number(e.target.value) || 37, 12, 140);
                        applySelectionAwareFormat({ fontSize: sz }, { fontSize: sz });
                      }}
                      className="w-14 h-8 px-2 text-xs font-mono tabular-nums apple-input text-center"
                    />
                  </div>

                  {/* Color Picker */}
                  <label
                    title="Màu chữ (áp cho vùng bôi đen hoặc toàn bộ chữ)"
                    className="relative w-8 h-8 rounded-lg border border-white/[0.14] overflow-hidden cursor-pointer shrink-0 shadow-apple-sm"
                    style={{ backgroundColor: selectionFormatting.color }}
                  >
                    <input
                      type="color"
                      value={selectionFormatting.color}
                      onChange={(e) => {
                        const hex = e.target.value.toUpperCase();
                        if (hasSubstringHighlight) {
                          applySelectionAwareFormat({ color: hex });
                        } else {
                          updateSegment(activeSegment.id, (seg) => ({
                            ...seg,
                            colorMode: 'accent-all',
                            accentColor: hex,
                            lines: seg.lines.map((ln) =>
                              syncLineTextAndWordsFromSpans(
                                ln,
                                applySpanPatchToRange(ensureLineSpans(ln), 0, 0, {
                                  color: undefined,
                                })
                              )
                            ),
                          }));
                        }
                      }}
                      className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                    />
                  </label>
                </div>

                {/* Quick Swatches */}
                <div className="flex items-center justify-between gap-1 pt-0.5">
                  <div className="flex items-center gap-1.5">
                    {QUICK_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        title={`Màu ${hex}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => applySelectionAwareFormat({ color: hex })}
                        style={{ backgroundColor: hex }}
                        className="w-4 h-4 rounded-full border border-white/25 hover:scale-115 transition-transform"
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applySelectionAwareFormat({ color: undefined })}
                    className="text-[11px] text-white/45 hover:text-white transition-colors"
                  >
                    Đặt lại màu
                  </button>
                </div>
              </div>
            </div>

            {/* 2. COLLAPSIBLE SECTION: PHÁT SÁNG (GLOW: AUTO/MANUAL, CƯỜNG ĐỘ 30, KHOẢNG 80) */}
            <DisclosureSection
              title="Phát sáng (Glow)"
              icon={<Sun className="w-3.5 h-3.5" />}
              defaultOpen
              rightSlot={
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-white/50">Auto</span>
                  <AppleSwitch
                    checked={selectionFormatting.glowAuto}
                    onChange={(nextAuto) =>
                      applySelectionAwareFormat(
                        { glowAuto: nextAuto },
                        { autoGlow: nextAuto }
                      )
                    }
                    title="Auto Glow tự lấy màu phát sáng theo từng ký tự"
                  />
                </div>
              }
            >
              {!selectionFormatting.glowAuto && (
                <div className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.035] border border-white/[0.06] px-2.5 py-2">
                  <span className="text-[12px] text-white/75">
                    {hasSubstringHighlight ? 'Màu Glow vùng chọn' : 'Màu Glow thủ công'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <label
                      className="relative w-6 h-6 rounded-md border border-white/20 overflow-hidden cursor-pointer"
                      style={{ backgroundColor: selectionFormatting.glowColor }}
                    >
                      <input
                        type="color"
                        value={selectionFormatting.glowColor}
                        onChange={(e) => {
                          const hex = e.target.value.toUpperCase();
                          applySelectionAwareFormat(
                            { glowAuto: false, glowColor: hex },
                            { autoGlow: false, glowColor: hex }
                          );
                        }}
                        className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                      />
                    </label>
                    <input
                      type="text"
                      value={selectionFormatting.glowColor}
                      onChange={(e) => {
                        const hex = e.target.value;
                        applySelectionAwareFormat(
                          { glowAuto: false, glowColor: hex },
                          { autoGlow: false, glowColor: hex }
                        );
                      }}
                      className="w-20 h-6 px-1.5 text-[11px] font-mono apple-input"
                    />
                  </div>
                </div>
              )}

              <AppleSlider
                label="Cường độ"
                min={0}
                max={100}
                step={1}
                defaultValue={30}
                value={activeStyle.glowIntensity}
                onChange={(val) =>
                  updateSegmentStyle(activeSegment.id, (st) => ({
                    ...st,
                    glowIntensity: val,
                  }))
                }
              />

              <AppleSlider
                label="Khoảng lan"
                min={0}
                max={100}
                step={1}
                defaultValue={80}
                value={activeStyle.glowSpread}
                onChange={(val) =>
                  updateSegmentStyle(activeSegment.id, (st) => ({
                    ...st,
                    glowSpread: val,
                  }))
                }
              />
            </DisclosureSection>

            {/* 3. COLLAPSIBLE SECTION: BỐ CỤC & KIỂU CHỮ */}
            <DisclosureSection
              title="Bố cục & Kiểu chữ"
              icon={<Palette className="w-3.5 h-3.5" />}
              defaultOpen
            >
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Căn lề</label>
                  <SegmentedControl<TextAlignMode>
                    ariaLabel="Căn lề văn bản"
                    fullWidth
                    size="xs"
                    value={activeStyle.align}
                    onChange={(al) =>
                      updateSegmentStyle(activeSegment.id, (st) => ({ ...st, align: al }))
                    }
                    options={[
                      {
                        value: 'left',
                        label: null,
                        icon: <AlignLeft className="w-3.5 h-3.5" />,
                        title: 'Căn trái',
                      },
                      {
                        value: 'center',
                        label: null,
                        icon: <AlignCenter className="w-3.5 h-3.5" />,
                        title: 'Căn giữa (Mặc định)',
                      },
                      {
                        value: 'right',
                        label: null,
                        icon: <AlignRight className="w-3.5 h-3.5" />,
                        title: 'Căn phải',
                      },
                    ]}
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Hoa / Thường</label>
                  <SegmentedControl<TextCaseMode>
                    ariaLabel="Kiểu chữ hoa thường"
                    fullWidth
                    size="xs"
                    value={activeStyle.textCase}
                    onChange={(cm) =>
                      updateSegmentStyle(activeSegment.id, (st) => ({ ...st, textCase: cm }))
                    }
                    options={[
                      { value: 'normal', label: 'Aa' },
                      { value: 'uppercase', label: 'AA' },
                      { value: 'lowercase', label: 'aa' },
                    ]}
                  />
                </div>
              </div>

              {/* Start / End / Layer (Zero Same-Lane Overlap Enforced) */}
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Bắt đầu (s)</label>
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    value={activeSegment.startTime}
                    onChange={(e) =>
                      updateSegment(
                        activeSegment.id,
                        (s) => trimLyricSegmentLeft(s, Math.max(0, Number(e.target.value))),
                        true
                      )
                    }
                    className="w-full h-7 px-2 text-xs font-mono tabular-nums apple-input"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Kết thúc (s)</label>
                  <input
                    type="number"
                    step={0.05}
                    min={activeSegment.startTime + 0.2}
                    value={activeSegment.endTime}
                    onChange={(e) =>
                      updateSegment(
                        activeSegment.id,
                        (s) => ({
                          ...s,
                          endTime: Math.max(s.startTime + 0.2, Number(e.target.value)),
                        }),
                        true
                      )
                    }
                    className="w-full h-7 px-2 text-xs font-mono tabular-nums apple-input"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-white/50 mb-1 flex items-center gap-1">
                    <Layers className="w-2.5 h-2.5 text-[#0A84FF]" />
                    <span>Layer</span>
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
                    className="w-full h-7 px-1.5 text-xs font-mono tabular-nums apple-input"
                  >
                    {Array.from({ length: laneCount + 1 }).map((_, idx) => (
                      <option key={idx} value={idx} className="bg-[#18181C]">
                        {idx === 0
                          ? 'L1 (Trên)'
                          : idx === laneCount
                            ? `+ L${idx + 1}`
                            : `L${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <AppleSlider
                  label="Vị trí X"
                  min={0.08}
                  max={0.92}
                  step={0.01}
                  defaultValue={0.5}
                  value={activeStyle.xNormalized}
                  formatValue={(v) => `${Math.round(v * 100)}%`}
                  onChange={(val) =>
                    updateSegmentStyle(activeSegment.id, (st) => ({ ...st, xNormalized: val }))
                  }
                />
                <AppleSlider
                  label="Vị trí Y"
                  min={0.12}
                  max={0.94}
                  step={0.01}
                  defaultValue={0.78}
                  value={activeStyle.yNormalized}
                  formatValue={(v) => `${Math.round(v * 100)}%`}
                  onChange={(val) =>
                    updateSegmentStyle(activeSegment.id, (st) => ({ ...st, yNormalized: val }))
                  }
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <AppleSlider
                  label="Góc xoay"
                  min={-45}
                  max={45}
                  step={1}
                  defaultValue={0}
                  value={activeStyle.rotationDeg}
                  formatValue={(v) => `${Math.round(v)}°`}
                  onChange={(val) =>
                    updateSegmentStyle(activeSegment.id, (st) => ({ ...st, rotationDeg: val }))
                  }
                />
                <AppleSlider
                  label="Độ mờ"
                  min={0}
                  max={100}
                  step={1}
                  defaultValue={100}
                  value={activeStyle.opacity}
                  formatValue={(v) => `${Math.round(v)}%`}
                  onChange={(val) =>
                    updateSegmentStyle(activeSegment.id, (st) => ({ ...st, opacity: val }))
                  }
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Giãn chữ (px)</label>
                  <input
                    type="number"
                    step={0.5}
                    min={-4}
                    max={24}
                    value={activeStyle.letterSpacing}
                    onChange={(e) =>
                      updateSegmentStyle(activeSegment.id, (st) => ({
                        ...st,
                        letterSpacing: clamp(Number(e.target.value), -4, 24),
                      }))
                    }
                    className="w-full h-7 px-2 text-xs font-mono tabular-nums apple-input"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Giãn dòng (×)</label>
                  <input
                    type="number"
                    step={0.05}
                    min={0.9}
                    max={2.6}
                    value={activeStyle.lineHeight}
                    onChange={(e) =>
                      updateSegmentStyle(activeSegment.id, (st) => ({
                        ...st,
                        lineHeight: clamp(Number(e.target.value) || 1.48, 0.9, 2.6),
                      }))
                    }
                    className="w-full h-7 px-2 text-xs font-mono tabular-nums apple-input"
                  />
                </div>
              </div>

              {/* Base 2-Line Theme Color Mode */}
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/[0.06]">
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Phối màu dòng</label>
                  <select
                    value={activeSegment.colorMode}
                    onChange={(e) =>
                      updateSegment(activeSegment.id, (s) => ({
                        ...s,
                        colorMode: e.target.value as LyricColorMode,
                      }))
                    }
                    className="w-full h-7 px-1.5 text-[11.5px] apple-input"
                  >
                    <option value="white-all" className="bg-[#18181C]">
                      Trắng toàn bộ
                    </option>
                    <option value="white-accent" className="bg-[#18181C]">
                      Trắng · Nhấn dòng 2
                    </option>
                    <option value="accent-all" className="bg-[#18181C]">
                      Màu nhấn toàn bộ
                    </option>
                    <option value="white-to-accent" className="bg-[#18181C]">
                      Trắng → Màu nhấn
                    </option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Màu nhấn đoạn</label>
                  <div className="flex items-center gap-1.5">
                    <label
                      className="relative w-7 h-7 rounded-md border border-white/20 overflow-hidden cursor-pointer shrink-0"
                      style={{ backgroundColor: activeSegment.accentColor }}
                    >
                      <input
                        type="color"
                        value={activeSegment.accentColor}
                        onChange={(e) =>
                          updateSegment(activeSegment.id, (s) => ({
                            ...s,
                            accentColor: e.target.value.toUpperCase(),
                          }))
                        }
                        className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                      />
                    </label>
                    <select
                      value={activeSegment.accentColor.toUpperCase()}
                      onChange={(e) =>
                        updateSegment(activeSegment.id, (s) => ({
                          ...s,
                          accentColor: e.target.value,
                        }))
                      }
                      className="flex-1 min-w-0 h-7 px-1 text-[11.5px] apple-input"
                    >
                      {ACCENT_COLOR_PRESETS.map((p) => (
                        <option key={p.id} value={p.hex.toUpperCase()} className="bg-[#18181C]">
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Stroke & Drop Shadow Switches */}
              <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] text-white/80">Viền chữ (Stroke)</span>
                  <div className="flex items-center gap-2">
                    {activeStyle.strokeEnabled && (
                      <>
                        <label
                          className="relative w-5 h-5 rounded border border-white/20 overflow-hidden cursor-pointer"
                          style={{ backgroundColor: activeStyle.strokeColor }}
                        >
                          <input
                            type="color"
                            value={activeStyle.strokeColor}
                            onChange={(e) =>
                              updateSegmentStyle(activeSegment.id, (st) => ({
                                ...st,
                                strokeColor: e.target.value.toUpperCase(),
                              }))
                            }
                            className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                          />
                        </label>
                        <input
                          type="number"
                          min={0.5}
                          max={12}
                          step={0.5}
                          value={activeStyle.strokeWidth}
                          onChange={(e) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              strokeWidth: clamp(Number(e.target.value), 0.5, 12),
                            }))
                          }
                          className="w-12 h-6 px-1.5 text-[11px] font-mono tabular-nums apple-input"
                        />
                      </>
                    )}
                    <AppleSwitch
                      checked={activeStyle.strokeEnabled}
                      onChange={(checked) =>
                        updateSegmentStyle(activeSegment.id, (st) => ({
                          ...st,
                          strokeEnabled: checked,
                        }))
                      }
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] text-white/80">Đổ bóng (Drop Shadow)</span>
                    <AppleSwitch
                      checked={activeStyle.shadowEnabled}
                      onChange={(checked) =>
                        updateSegmentStyle(activeSegment.id, (st) => ({
                          ...st,
                          shadowEnabled: checked,
                        }))
                      }
                    />
                  </div>
                  {activeStyle.shadowEnabled && (
                    <div className="grid grid-cols-3 gap-1.5">
                      <div>
                        <label className="block text-[10px] text-white/45 mb-0.5">Đậm (%)</label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={activeStyle.shadowOpacity}
                          onChange={(e) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              shadowOpacity: clamp(Number(e.target.value), 0, 100),
                            }))
                          }
                          className="w-full h-7 px-1.5 text-[11px] font-mono tabular-nums apple-input"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-white/45 mb-0.5">Nhòe (px)</label>
                        <input
                          type="number"
                          min={0}
                          max={60}
                          value={activeStyle.shadowBlur}
                          onChange={(e) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              shadowBlur: clamp(Number(e.target.value), 0, 60),
                            }))
                          }
                          className="w-full h-7 px-1.5 text-[11px] font-mono tabular-nums apple-input"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-white/45 mb-0.5">Lệch Y</label>
                        <input
                          type="number"
                          min={-30}
                          max={30}
                          step={0.5}
                          value={activeStyle.shadowOffsetY}
                          onChange={(e) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              shadowOffsetY: clamp(Number(e.target.value), -30, 30),
                            }))
                          }
                          className="w-full h-7 px-1.5 text-[11px] font-mono tabular-nums apple-input"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </DisclosureSection>

            {/* 4. COLLAPSIBLE SECTION: HIỆU ỨNG (ANIMATION IN & OUT) */}
            <DisclosureSection
              title="Hiệu ứng (In / Out)"
              icon={<Sparkles className="w-3.5 h-3.5" />}
              defaultOpen={false}
            >
              <SegmentedControl<'in' | 'out'>
                fullWidth
                size="xs"
                value={animTab}
                onChange={setAnimTab}
                options={[
                  { value: 'in', label: 'Vào (In)' },
                  { value: 'out', label: 'Ra (Out)' },
                ]}
              />

              {(() => {
                const currentAnim: TextAnimationParams =
                  animTab === 'in' ? activeStyle.animIn : activeStyle.animOut;
                const patchAnim = (patch: Partial<TextAnimationParams>) => {
                  updateSegmentStyle(activeSegment.id, (st) =>
                    animTab === 'in'
                      ? { ...st, animIn: { ...st.animIn, ...patch } }
                      : { ...st, animOut: { ...st.animOut, ...patch } }
                  );
                };

                return (
                  <div className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-white/50 mb-1">Kiểu</label>
                        <select
                          value={currentAnim.preset}
                          onChange={(e) => {
                            const preset = e.target.value as TextAnimationPreset;
                            patchAnim({
                              preset,
                              ...(preset === 'pop' && currentAnim.startScale === 1
                                ? {
                                    startScale: animTab === 'in' ? 0.72 : 1,
                                    endScale: animTab === 'in' ? 1 : 0.8,
                                    easing: 'back-out',
                                  }
                                : {}),
                            });
                          }}
                          className="w-full h-7 px-2 text-xs apple-input"
                        >
                          {animTab === 'in' && (
                            <option value="kinetic-word" className="bg-[#18181C]">
                              Kinetic Word (Từng từ)
                            </option>
                          )}
                          <option value="slide" className="bg-[#18181C]">
                            Slide (Trượt mượt)
                          </option>
                          <option value="fade" className="bg-[#18181C]">
                            Fade (Mờ dần)
                          </option>
                          <option value="pop" className="bg-[#18181C]">
                            Pop (Phóng nảy)
                          </option>
                          <option value="none" className="bg-[#18181C]">
                            None (Tắt)
                          </option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] text-white/50 mb-1">Hướng</label>
                        <select
                          value={currentAnim.direction}
                          onChange={(e) =>
                            patchAnim({ direction: e.target.value as EntryDirection })
                          }
                          className="w-full h-7 px-2 text-xs apple-input"
                        >
                          <option value="left" className="bg-[#18181C]">
                            Trái sang
                          </option>
                          <option value="right" className="bg-[#18181C]">
                            Phải sang
                          </option>
                          <option value="top" className="bg-[#18181C]">
                            Trên xuống
                          </option>
                          <option value="bottom" className="bg-[#18181C]">
                            Dưới lên
                          </option>
                          <option value="none" className="bg-[#18181C]">
                            Đứng yên
                          </option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10.5px] text-white/50 mb-1">
                          Thời lượng (s)
                        </label>
                        <input
                          type="number"
                          step={0.05}
                          min={0.05}
                          max={3}
                          value={currentAnim.duration}
                          onChange={(e) =>
                            patchAnim({ duration: clamp(Number(e.target.value), 0.05, 3) })
                          }
                          className="w-full h-7 px-1.5 text-xs font-mono tabular-nums apple-input"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-white/50 mb-1">
                          Khoảng (px)
                        </label>
                        <input
                          type="number"
                          step={2}
                          min={0}
                          max={200}
                          value={currentAnim.distance}
                          onChange={(e) =>
                            patchAnim({ distance: clamp(Number(e.target.value), 0, 200) })
                          }
                          className="w-full h-7 px-1.5 text-xs font-mono tabular-nums apple-input"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-white/50 mb-1">
                          Trễ từ (ms)
                        </label>
                        <input
                          type="number"
                          step={10}
                          min={0}
                          max={1000}
                          value={currentAnim.wordStaggerMs}
                          onChange={(e) =>
                            patchAnim({
                              wordStaggerMs: clamp(Number(e.target.value), 0, 1000),
                            })
                          }
                          title="0 = tự động chia đều theo thời lượng dòng hoặc Tap-Sync"
                          className="w-full h-7 px-1.5 text-xs font-mono tabular-nums apple-input"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10.5px] text-white/50 mb-1">Scale đầu</label>
                        <input
                          type="number"
                          step={0.05}
                          min={0.2}
                          max={2.5}
                          value={currentAnim.startScale}
                          onChange={(e) =>
                            patchAnim({ startScale: clamp(Number(e.target.value), 0.2, 2.5) })
                          }
                          className="w-full h-7 px-2 text-xs font-mono tabular-nums apple-input"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-white/50 mb-1">Scale cuối</label>
                        <input
                          type="number"
                          step={0.05}
                          min={0.2}
                          max={2.5}
                          value={currentAnim.endScale}
                          onChange={(e) =>
                            patchAnim({ endScale: clamp(Number(e.target.value), 0.2, 2.5) })
                          }
                          className="w-full h-7 px-2 text-xs font-mono tabular-nums apple-input"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10.5px] text-white/50 mb-1">
                        Đường cong Easing
                      </label>
                      <select
                        value={currentAnim.easing}
                        onChange={(e) =>
                          patchAnim({ easing: e.target.value as EasingPreset })
                        }
                        className="w-full h-7 px-2 text-xs apple-input"
                      >
                        <option value="expo-out" className="bg-[#18181C]">
                          Expo Out (Mượt)
                        </option>
                        <option value="cubic-out" className="bg-[#18181C]">
                          Cubic Out
                        </option>
                        <option value="back-out" className="bg-[#18181C]">
                          Back Out (Nảy)
                        </option>
                        <option value="smooth" className="bg-[#18181C]">
                          Smooth S-Curve
                        </option>
                        <option value="linear" className="bg-[#18181C]">
                          Linear (Đều)
                        </option>
                      </select>
                    </div>

                    <AppleSlider
                      label="Độ cong Easing"
                      min={0}
                      max={100}
                      step={5}
                      defaultValue={70}
                      value={currentAnim.easingIntensity}
                      formatValue={(v) => `${Math.round(v)}%`}
                      onChange={(val) => patchAnim({ easingIntensity: val })}
                    />
                  </div>
                );
              })()}
            </DisclosureSection>

            {/* 5. COLLAPSIBLE SECTION: NHỊP TỪNG TỪ / TAP-SYNC */}
            <DisclosureSection
              title="Nhịp từng từ & Tap-Sync"
              icon={<Mic2 className="w-3.5 h-3.5" />}
              defaultOpen={false}
              rightSlot={
                <button
                  type="button"
                  onClick={onOpenTapSync}
                  className="h-6 px-2 rounded-full bg-[#0A84FF] hover:bg-[#2994FF] text-white text-[10.5px] font-semibold transition-colors"
                >
                  Tap-Sync
                </button>
              }
            >
              <div className="space-y-2.5">
                {activeSegment.lines.map((line, lineIdx) => {
                  const hasTappedTimestamps = line.words.some((w) => w.startTime !== null);

                  return (
                    <div
                      key={`${line.id}-timing`}
                      className="rounded-lg bg-white/[0.035] border border-white/[0.06] p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11.5px] font-medium text-white/90">
                          Dòng {lineIdx + 1}
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-[0.5px] rounded-full ${
                            hasTappedTimestamps
                              ? 'bg-[#30D158]/15 text-[#30D158]'
                              : 'bg-white/[0.06] text-white/50'
                          }`}
                        >
                          {hasTappedTimestamps ? 'Tap-Sync' : 'Chia đều'}
                        </span>
                      </div>

                      {hasTappedTimestamps ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[10.5px] text-white/45">Mốc từng từ (s):</span>
                            <button
                              type="button"
                              onClick={() =>
                                updateLine(activeSegment.id, line.id, (ln) => ({
                                  ...ln,
                                  words: ln.words.map((w) => ({ ...w, startTime: null })),
                                }))
                              }
                              className="text-[10.5px] text-[#0A84FF] hover:underline flex items-center gap-0.5"
                            >
                              <RotateCcw className="w-2.5 h-2.5" />
                              <span>Chia đều</span>
                            </button>
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            {line.words.map((w, wIdx) => (
                              <div
                                key={`${line.id}-w-${wIdx}`}
                                className="rounded-md bg-black/35 border border-white/[0.07] px-1.5 py-1"
                              >
                                <div className="text-[9.5px] text-white/70 truncate font-medium">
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
                                  className="w-full bg-transparent text-[11px] font-mono tabular-nums text-[#0A84FF] focus:outline-none"
                                />
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] text-white/45 mb-0.5">
                              Bắt đầu (s)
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
                              className="w-full h-7 px-2 text-xs font-mono tabular-nums apple-input"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-white/45 mb-0.5">
                              Trải từ (s)
                            </label>
                            <input
                              type="number"
                              step={0.05}
                              min={0.1}
                              max={12}
                              value={line.manualDuration}
                              onChange={(e) =>
                                updateLine(activeSegment.id, line.id, (ln) => ({
                                  ...ln,
                                  manualDuration: Math.max(0.1, Number(e.target.value)),
                                }))
                              }
                              className="w-full h-7 px-2 text-xs font-mono tabular-nums apple-input"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </DisclosureSection>
          </>
        )}
      </div>
    </aside>
  );
}
