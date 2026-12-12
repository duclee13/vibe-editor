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
  Italic,
  Layers,
  Lock,
  Mic2,
  Music,
  Palette,
  Plus,
  RotateCcw,
  Sliders,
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
  SelectedTimelineItem,
} from '@/lib/studio-types';
import RichTextEditor, { ActiveTextSelection } from './RichTextEditor';

interface RightInspectorProps {
  config: ProjectConfig;
  selectedItem: SelectedTimelineItem;
  selectedSegmentIds: string[];
  currentTime: number;
  onOpenCropWorkspace: (target: CropWorkspaceTarget) => void;
  onDeleteSelected: () => void;
  onSelectItem: (item: SelectedTimelineItem) => void;
  onOpenTapSync: () => void;
  onUploadCustomFont: (file: File) => Promise<string | null>;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

const QUICK_SWATCHES = [
  '#FFFFFF',
  '#D93838',
  '#F2B705',
  '#3B82F6',
  '#1DB954',
  '#A855F7',
  '#EA7C24',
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
  selectedItem,
  selectedSegmentIds,
  currentTime,
  onOpenCropWorkspace,
  onDeleteSelected,
  onSelectItem,
  onOpenTapSync,
  onUploadCustomFont,
  onUpdateConfig,
}: RightInspectorProps) {
  const [activeSelection, setActiveSelection] = useState<ActiveTextSelection | null>(null);
  const [animTab, setAnimTab] = useState<'in' | 'out'>('in');
  const [isUploadingFont, setIsUploadingFont] = useState(false);

  // Video 02 Red Safety Lock — ALWAYS defaults to LOCKED and auto-relocks whenever selection changes
  const [isV2Unlocked, setIsV2Unlocked] = useState<boolean>(false);
  const fontInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setIsV2Unlocked(false);
  }, [selectedItem]);

  const effectiveBgmDur = getEffectiveBgmDuration(config.bgm);
  const effectiveV1Dur = getEffectiveVideoDuration(config.video01);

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

  // Clear stale selection if switching segments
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

  // Determine active inspector target
  const inspectKind: 'bgm' | 'video01' | 'video02' | 'lyric' =
    selectedItem.kind === 'bgm'
      ? 'bgm'
      : selectedItem.kind === 'video01'
        ? 'video01'
        : selectedItem.kind === 'video02'
          ? 'video02'
          : 'lyric';

  // Helper for selection-aware formatting on activeSegment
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

    // Apply across the ENTIRE text object (update object base style AND clear conflicting span overrides / apply to spans)
    updateSegment(activeSegment.id, (seg) => {
      const currStyle = createDefaultLyricStyle(seg.style, seg);
      const nextStyle: LyricStyleConfig = {
        ...currStyle,
        ...(wholeObjectStylePatch ?? {}),
      };
      const clearOrApplyPatch: Partial<Omit<TextSpan, 'text'>> = { ...spanPatch };
      // When setting base font/size/bold/italic/underline on whole object, clear span overrides so whole object reflects it cleanly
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
      className="w-full xl:w-84 2xl:w-96 shrink-0 bg-studio-panel border-l border-studio-border flex flex-col min-h-0 h-full"
    >
      <input
        ref={fontInputRef}
        type="file"
        accept=".ttf,.otf,font/ttf,font/otf,application/x-font-ttf,application/x-font-opentype"
        onChange={(e) => void handleFontFileChange(e)}
        className="hidden"
      />

      {/* Inspector Header + Quick Object Target Switcher */}
      <div className="h-10 px-3 border-b border-studio-border flex items-center justify-between gap-2 bg-studio-bg/60 shrink-0">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-white truncate">
          <Sliders className="w-3.5 h-3.5 text-studio-cyan shrink-0" />
          <span className="truncate">
            {inspectKind === 'lyric' && 'Trình Chỉnh Đối Tượng Chữ (Rich Text)'}
            {inspectKind === 'video01' && 'Thuộc Tính · Video 01 (Nền)'}
            {inspectKind === 'video02' && 'Thuộc Tính · Video 02 (Hàng 2/5)'}
            {inspectKind === 'bgm' && 'Thuộc Tính · Nhạc Nền BGM'}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0 text-[10px]">
          {(
            [
              ['lyric', 'Text'],
              ['video01', 'V1'],
              ['video02', 'V2'],
              ['bgm', 'BGM'],
            ] as const
          ).map(([kindKey, lbl]) => {
            const isCurr = inspectKind === kindKey;
            return (
              <button
                key={kindKey}
                type="button"
                onClick={() => {
                  if (kindKey === 'lyric') {
                    const segId = activeSegment?.id ?? config.lyrics[0]?.id;
                    if (segId) onSelectItem({ kind: 'lyric', segmentId: segId });
                    else onSelectItem({ kind: 'none' });
                  } else {
                    onSelectItem({ kind: kindKey });
                  }
                }}
                className={`px-1.5 py-0.5 rounded font-mono transition-colors ${
                  isCurr
                    ? 'bg-studio-cyan text-slate-950 font-bold'
                    : 'bg-studio-surface text-slate-400 hover:text-white'
                }`}
              >
                {lbl}
              </button>
            );
          })}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* ================= BGM OBJECT INSPECTOR ================= */}
        {inspectKind === 'bgm' && (
          <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-studio-cyan">
                <Music className="w-3.5 h-3.5" />
                <span>Âm Lượng, Tốc Độ & Trim BGM</span>
              </div>
              <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-studio-bg text-studio-cyan">
                {effectiveBgmDur.toFixed(2)}s
              </span>
            </div>

            <div>
              <div className="flex justify-between text-[11px] text-slate-300 mb-1">
                <span>Âm lượng nhạc nền (GainNode 0–200%)</span>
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

            <div>
              <div className="flex justify-between text-[11px] text-slate-300 mb-1">
                <span>Tốc độ nhạc (atempo)</span>
                <span className="font-mono text-studio-cyan">
                  {config.bgm.speed.toFixed(2)}x
                </span>
              </div>
              <input
                type="range"
                min={0.5}
                max={2}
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

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Cắt đầu BGM (s)</label>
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
                <label className="block text-[10px] text-slate-400 mb-1">Cắt cuối BGM (s)</label>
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
        )}

        {/* ================= VIDEO 01 OBJECT INSPECTOR ================= */}
        {inspectKind === 'video01' && (
          <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-400">
                <Video className="w-3.5 h-3.5" />
                <span>Video 01 · Trim, Blur & Khung 65:48</span>
              </div>
              <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-studio-bg text-blue-300">
                {effectiveV1Dur.toFixed(2)}s
              </span>
            </div>

            <button
              type="button"
              onClick={() => onOpenCropWorkspace('video01')}
              className="w-full h-8 rounded-md bg-studio-cyan hover:bg-[#2ae3e4] text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5"
            >
              <Crop className="w-3.5 h-3.5" />
              <span>Mở Cài Đặt Khung Cắt 65:48 ({config.video01.crop.width}×{config.video01.crop.height})</span>
            </button>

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

            <div className="space-y-1.5 pt-1 border-t border-studio-border">
              <label className="block text-[11px] text-slate-300">
                Mốc kích hoạt làm mờ nền & dải nhạc (activateAt)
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
                  className="w-20 h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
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
                  className="flex-1 h-7 rounded bg-studio-elevated hover:bg-studio-border border border-studio-cyan/40 text-xs font-medium text-studio-cyan flex items-center justify-center gap-1"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  <span>Lấy Playhead ({currentTime.toFixed(2)}s)</span>
                </button>
              </div>
            </div>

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

            <div className="grid grid-cols-2 gap-2">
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

            {config.render.aspectRatioPreset === 'custom' && (
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-studio-border">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Tỉ lệ Custom W</label>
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
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Tỉ lệ Custom H</label>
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
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= VIDEO 02 OBJECT INSPECTOR (WITH RED SAFETY LOCK) ================= */}
        {inspectKind === 'video02' && (
          <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-studio-spotify flex items-center gap-1.5">
                <Video className="w-3.5 h-3.5" />
                <span>Video 02 (Dải Nhạc Hàng 2/5)</span>
              </div>
              <button
                type="button"
                onClick={() => onOpenCropWorkspace('video02')}
                className="text-[11px] flex items-center gap-1 px-2 py-0.5 rounded bg-studio-elevated hover:bg-studio-border text-studio-spotify border border-studio-spotify/30 shrink-0"
              >
                <Crop className="w-3 h-3" />
                Cài đặt Crop
              </button>
            </div>

            {/* PROMINENT RED SAFETY LOCK BUTTON */}
            <div className="rounded-lg bg-rose-950/35 border border-rose-500/50 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-rose-200">
                  Khóa an toàn khung Video 02
                </span>
                <button
                  id="inspector-v2-red-safety-lock-btn"
                  type="button"
                  onClick={() => setIsV2Unlocked((v) => !v)}
                  className={`h-7 px-2.5 rounded-md font-bold text-[11px] flex items-center gap-1.5 transition-all shadow ${
                    isV2Unlocked
                      ? 'bg-rose-600 hover:bg-rose-500 text-white ring-2 ring-rose-400/70'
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
                      <span>Đang KHÓA theo V1</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-[10px] text-rose-200/80 leading-relaxed">
                {isV2Unlocked
                  ? 'Đã mở khóa tạm thời để vi chỉnh riêng ΔX / ΔY cho Video 02. Sẽ tự khóa lại khi đóng/chuyển mục.'
                  : 'Mặc định Video 02 tự khớp 100% khung 65:48 của Video 01 (tự gọt 1.58% lề phải). Bấm nút đỏ để mở khóa nếu cần vi chỉnh lệch pixel.'}
              </p>
            </div>

            {/* Offset Controls (Disabled while Red Safety Lock is LOCKED) */}
            <div className={`space-y-2 transition-opacity ${isV2Unlocked ? 'opacity-100' : 'opacity-45 pointer-events-none'}`}>
              <div>
                <div className="flex justify-between text-[11px] text-slate-300 mb-1">
                  <span>Dịch ngang ΔX (px @1080p)</span>
                  <span className="font-mono text-studio-cyan">
                    {config.activeBar.video2OffsetX}px
                  </span>
                </div>
                <input
                  type="range"
                  disabled={!isV2Unlocked}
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
                  disabled={!isV2Unlocked}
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
                      },
                    }))
                  }
                  className="w-full studio-slider"
                />
              </div>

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
                  className="h-7 rounded bg-studio-bg hover:bg-studio-elevated border border-studio-border text-xs font-mono text-white flex items-center justify-center gap-0.5"
                >
                  <ArrowLeft className="w-3 h-3" /> -X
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
                  className="h-7 rounded bg-studio-bg hover:bg-studio-elevated border border-studio-border text-xs font-mono text-white flex items-center justify-center gap-0.5"
                >
                  +X <ArrowRight className="w-3 h-3" />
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
                  className="h-7 rounded bg-studio-bg hover:bg-studio-elevated border border-studio-border text-xs font-mono text-white flex items-center justify-center gap-0.5"
                >
                  <ArrowUp className="w-3 h-3" /> -Y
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
                  className="h-7 rounded bg-studio-bg hover:bg-studio-elevated border border-studio-border text-xs font-mono text-white flex items-center justify-center gap-0.5"
                >
                  +Y <ArrowDown className="w-3 h-3" />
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
                  className="h-7 rounded bg-studio-bg hover:bg-studio-elevated border border-studio-border text-xs text-slate-300 flex items-center justify-center"
                  title="Đồng bộ lại 100% theo Video 01"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </div>
            </div>

            {/* Video 02 Trim & Start Frame (Always Accessible) */}
            <div className="pt-2 border-t border-studio-border space-y-2.5">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Trim đầu (s)</label>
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
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Trim cuối (s)</label>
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
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                  />
                </div>
              </div>

              <div>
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
            </div>
          </div>
        )}

        {/* ================= DEDICATED RICH TEXT & LYRIC OBJECT EDITOR ================= */}
        {inspectKind === 'lyric' && (
          <>
            {/* Quick Segment Selector + Tap-Sync Trigger */}
            <div className="flex items-center gap-1.5 min-w-0">
              <select
                aria-label="Chọn đối tượng chữ đang chỉnh"
                value={activeSegment?.id ?? ''}
                onChange={(e) =>
                  onSelectItem({ kind: 'lyric', segmentId: e.target.value })
                }
                className="flex-1 min-w-0 h-8 rounded bg-studio-surface border border-studio-border px-2 text-xs text-white focus:outline-none focus:border-studio-cyan truncate"
              >
                {config.lyrics.map((seg, i) => (
                  <option key={seg.id} value={seg.id}>
                    #{i + 1} [L{(seg.laneIndex ?? 0) + 1}] ({seg.startTime.toFixed(1)}s–{seg.endTime.toFixed(1)}s):{' '}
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

            {selectedSegmentIds.length > 1 && (
              <div className="rounded-lg bg-studio-cyan/10 border border-studio-cyan/40 px-2.5 py-2 flex items-center justify-between gap-2 text-xs">
                <span className="text-studio-cyan font-semibold">
                  Đang chọn {selectedSegmentIds.length} đối tượng chữ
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

            {activeSegment && activeStyle && selectionFormatting ? (
              <>
                {/* 1. WYSIWYG RICH CONTENT & CHARACTER-LEVEL FORMATTING */}
                <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Type className="w-3.5 h-3.5 text-studio-cyan" />
                      <span>Nội Dung & Định Dạng Ký Tự</span>
                    </span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                        hasSubstringHighlight
                          ? 'bg-studio-cyan text-slate-950 font-bold'
                          : 'bg-studio-bg text-slate-400 border border-studio-border'
                      }`}
                    >
                      {hasSubstringHighlight ? 'Chỉnh vùng bôi đen' : 'Chỉnh toàn bộ chữ'}
                    </span>
                  </div>

                  {/* Selection-Aware Font Family + Custom Font Upload + Font Size */}
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="Chọn phông chữ"
                        value={selectionFormatting.fontFamily}
                        onChange={(e) => {
                          const fam = e.target.value;
                          applySelectionAwareFormat({ fontFamily: fam }, { fontFamily: fam });
                        }}
                        className="flex-1 min-w-0 h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs text-white focus:outline-none focus:border-studio-cyan truncate"
                      >
                        {allFontOptions.map((f) => (
                          <option key={f.family} value={f.family}>
                            {f.label}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        disabled={isUploadingFont}
                        onClick={() => fontInputRef.current?.click()}
                        title="Tải lên font tùy chỉnh (.ttf / .otf)"
                        className="h-7 px-2 rounded bg-studio-elevated hover:bg-studio-border border border-studio-cyan/40 text-[11px] font-medium text-studio-cyan flex items-center gap-1 shrink-0"
                      >
                        <Upload className="w-3 h-3" />
                        <span>{isUploadingFont ? '...' : '+ Font'}</span>
                      </button>
                    </div>

                    {/* B / I / U + Font Size + Color Picker Row */}
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          title="In đậm (Bold)"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            const nextBold = !selectionFormatting.bold;
                            applySelectionAwareFormat({ bold: nextBold }, { bold: nextBold });
                          }}
                          className={`w-7 h-7 rounded border flex items-center justify-center transition-colors ${
                            selectionFormatting.bold
                              ? 'bg-studio-cyan text-slate-950 border-studio-cyan font-bold'
                              : 'bg-studio-bg border-studio-border text-slate-300 hover:text-white'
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
                          className={`w-7 h-7 rounded border flex items-center justify-center transition-colors ${
                            selectionFormatting.italic
                              ? 'bg-studio-cyan text-slate-950 border-studio-cyan font-bold'
                              : 'bg-studio-bg border-studio-border text-slate-300 hover:text-white'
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
                          className={`w-7 h-7 rounded border flex items-center justify-center transition-colors ${
                            selectionFormatting.underline
                              ? 'bg-studio-cyan text-slate-950 border-studio-cyan font-bold'
                              : 'bg-studio-bg border-studio-border text-slate-300 hover:text-white'
                          }`}
                        >
                          <Underline className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Font Size px @1080p */}
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] text-slate-400">Cỡ:</span>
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
                          className="w-14 h-7 rounded bg-studio-bg border border-studio-border px-1.5 text-xs font-mono text-white"
                        />
                      </div>

                      {/* Character / Text Color Picker */}
                      <div className="flex items-center gap-1">
                        <input
                          type="color"
                          title="Màu chữ (áp cho vùng bôi đen hoặc toàn bộ chữ)"
                          value={selectionFormatting.color}
                          onChange={(e) => {
                            const hex = e.target.value.toUpperCase();
                            if (hasSubstringHighlight) {
                              applySelectionAwareFormat({ color: hex });
                            } else {
                              // Update whole object color cleanly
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
                          className="w-7 h-7 rounded bg-studio-bg border border-studio-border cursor-pointer p-0.5"
                        />
                      </div>
                    </div>

                    {/* Quick Color Swatches */}
                    <div className="flex items-center justify-between gap-1 pt-0.5">
                      <div className="flex items-center gap-1">
                        {QUICK_SWATCHES.map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            title={`Đổi màu ${hex}`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              if (hasSubstringHighlight) {
                                applySelectionAwareFormat({ color: hex });
                              } else {
                                applySelectionAwareFormat({ color: hex });
                              }
                            }}
                            style={{ backgroundColor: hex }}
                            className="w-4 h-4 rounded-full border border-white/30 hover:scale-110 transition-transform"
                          />
                        ))}
                      </div>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => applySelectionAwareFormat({ color: undefined })}
                        className="text-[10px] text-slate-400 hover:text-studio-cyan"
                      >
                        Reset màu
                      </button>
                    </div>
                  </div>

                  {/* WYSIWYG Line Editors */}
                  <div className="space-y-2 pt-1 border-t border-studio-border/70">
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
                            className="absolute top-0 right-0 p-0.5 text-slate-500 hover:text-rose-400 opacity-0 group-hover:opacity-100 transition-opacity"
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
                      className="w-full h-7 rounded bg-studio-bg hover:bg-studio-elevated border border-dashed border-studio-border text-[11px] text-slate-300 hover:text-studio-cyan flex items-center justify-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Thêm dòng chữ</span>
                    </button>
                  </div>

                  {/* Base 2-Line Theme Color Mode */}
                  <div className="grid grid-cols-2 gap-2 pt-1 border-t border-studio-border/60">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">
                        Phối màu dòng mặc định
                      </label>
                      <select
                        value={activeSegment.colorMode}
                        onChange={(e) =>
                          updateSegment(activeSegment.id, (s) => ({
                            ...s,
                            colorMode: e.target.value as LyricColorMode,
                          }))
                        }
                        className="w-full h-7 rounded bg-studio-bg border border-studio-border px-1.5 text-[11px] text-white"
                      >
                        <option value="white-all">Trắng toàn bộ</option>
                        <option value="white-accent">Trắng · Nhấn dòng 2</option>
                        <option value="accent-all">Màu nhấn toàn bộ</option>
                        <option value="white-to-accent">Trắng → Màu nhấn</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">
                        Màu nhấn đoạn
                      </label>
                      <div className="flex items-center gap-1">
                        <input
                          type="color"
                          value={activeSegment.accentColor}
                          onChange={(e) =>
                            updateSegment(activeSegment.id, (s) => ({
                              ...s,
                              accentColor: e.target.value.toUpperCase(),
                            }))
                          }
                          className="w-7 h-7 rounded bg-studio-bg border border-studio-border cursor-pointer p-0.5 shrink-0"
                        />
                        <select
                          value={activeSegment.accentColor.toUpperCase()}
                          onChange={(e) =>
                            updateSegment(activeSegment.id, (s) => ({
                              ...s,
                              accentColor: e.target.value,
                            }))
                          }
                          className="flex-1 min-w-0 h-7 rounded bg-studio-bg border border-studio-border px-1 text-[11px] text-white"
                        >
                          {ACCENT_COLOR_PRESETS.map((p) => (
                            <option key={p.id} value={p.hex.toUpperCase()}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 2. PER-CHARACTER AUTO-GLOW & MANUAL GLOW (Intensity default 30, Spread default 80) */}
                <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-amber-200 flex items-center gap-1.5">
                      <Sun className="w-3.5 h-3.5 text-amber-300" />
                      <span>Hào Quang (Auto Glow)</span>
                    </span>

                    <label className="flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={selectionFormatting.glowAuto}
                        onChange={(e) => {
                          const nextAuto = e.target.checked;
                          applySelectionAwareFormat(
                            { glowAuto: nextAuto },
                            { autoGlow: nextAuto }
                          );
                        }}
                        className="accent-studio-cyan w-3.5 h-3.5 cursor-pointer"
                      />
                      <span className="font-semibold text-studio-cyan">Auto Glow</span>
                    </label>
                  </div>

                  {!selectionFormatting.glowAuto && (
                    <div className="rounded bg-studio-bg/80 border border-studio-border p-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-300">
                        {hasSubstringHighlight
                          ? 'Màu Glow vùng đang bôi đen:'
                          : 'Màu Glow thủ công:'}
                      </span>
                      <div className="flex items-center gap-1.5">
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
                          className="w-7 h-6 rounded bg-studio-panel border border-studio-border cursor-pointer p-0.5"
                        />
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
                          className="w-20 h-6 rounded bg-studio-panel border border-studio-border px-1.5 text-[11px] font-mono text-white"
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <div className="flex justify-between text-[10px] text-slate-300 mb-1">
                        <span>Cường độ (0–100)</span>
                        <span className="font-mono text-studio-cyan">
                          {Math.round(activeStyle.glowIntensity)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={activeStyle.glowIntensity}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          updateSegmentStyle(activeSegment.id, (st) => ({
                            ...st,
                            glowIntensity: val,
                          }));
                        }}
                        className="w-full studio-slider"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px] text-slate-300 mb-1">
                        <span>Khoảng lan (0–100)</span>
                        <span className="font-mono text-studio-cyan">
                          {Math.round(activeStyle.glowSpread)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={activeStyle.glowSpread}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          updateSegmentStyle(activeSegment.id, (st) => ({
                            ...st,
                            glowSpread: val,
                          }));
                        }}
                        className="w-full studio-slider"
                      />
                    </div>
                  </div>
                </div>

                {/* 3. PRO LAYOUT, ALIGNMENT (CENTER DEFAULT) & TYPOGRAPHY */}
                <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Palette className="w-3.5 h-3.5 text-studio-cyan" />
                      <span>Bố Cục, Căn Lề & Typography</span>
                    </span>
                  </div>

                  {/* Alignment (Center Default) + Text Case */}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">
                        Căn lề (Mặc định Giữa)
                      </label>
                      <div className="grid grid-cols-3 gap-1 bg-studio-bg p-0.5 rounded border border-studio-border">
                        {(
                          [
                            ['left', AlignLeft, 'Trái'],
                            ['center', AlignCenter, 'Giữa'],
                            ['right', AlignRight, 'Phải'],
                          ] as Array<[TextAlignMode, typeof AlignCenter, string]>
                        ).map(([al, IconComp, titleLbl]) => (
                          <button
                            key={al}
                            type="button"
                            title={`Căn ${titleLbl}`}
                            onClick={() =>
                              updateSegmentStyle(activeSegment.id, (st) => ({
                                ...st,
                                align: al,
                              }))
                            }
                            className={`h-6 rounded flex items-center justify-center transition-colors ${
                              activeStyle.align === al
                                ? 'bg-studio-cyan text-slate-950 font-bold'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            <IconComp className="w-3.5 h-3.5" />
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">
                        Kiểu chữ Hoa/Thường
                      </label>
                      <div className="grid grid-cols-3 gap-1 bg-studio-bg p-0.5 rounded border border-studio-border text-[10px] font-mono">
                        {(
                          [
                            ['normal', 'Aa'],
                            ['uppercase', 'AA'],
                            ['lowercase', 'aa'],
                          ] as Array<[TextCaseMode, string]>
                        ).map(([cm, lbl]) => (
                          <button
                            key={cm}
                            type="button"
                            onClick={() =>
                              updateSegmentStyle(activeSegment.id, (st) => ({
                                ...st,
                                textCase: cm,
                              }))
                            }
                            className={`h-6 rounded transition-colors ${
                              activeStyle.textCase === cm
                                ? 'bg-studio-cyan text-slate-950 font-bold'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Timing + Layer (Zero-Overlap Enforced!) */}
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">Bắt đầu (s)</label>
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
                        className="w-full h-7 rounded bg-studio-bg border border-studio-border px-1.5 text-xs font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">Kết thúc (s)</label>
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
                        className="w-full h-7 rounded bg-studio-bg border border-studio-border px-1.5 text-xs font-mono text-white"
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
                        className="w-full h-7 rounded bg-studio-bg border border-studio-border px-1 text-xs text-studio-cyan font-mono"
                      >
                        {Array.from({ length: laneCount + 1 }).map((_, idx) => (
                          <option key={idx} value={idx}>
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

                  {/* X / Y Position, Rotation, Opacity */}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                        <span>Vị trí ngang X</span>
                        <span className="font-mono text-studio-cyan">
                          {Math.round(activeStyle.xNormalized * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.08}
                        max={0.92}
                        step={0.01}
                        value={activeStyle.xNormalized}
                        onChange={(e) =>
                          updateSegmentStyle(activeSegment.id, (st) => ({
                            ...st,
                            xNormalized: Number(e.target.value),
                          }))
                        }
                        className="w-full studio-slider"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                        <span>Vị trí dọc Y</span>
                        <span className="font-mono text-studio-cyan">
                          {Math.round(activeStyle.yNormalized * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.12}
                        max={0.94}
                        step={0.01}
                        value={activeStyle.yNormalized}
                        onChange={(e) =>
                          updateSegmentStyle(activeSegment.id, (st) => ({
                            ...st,
                            yNormalized: Number(e.target.value),
                          }))
                        }
                        className="w-full studio-slider"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                        <span>Góc xoay (°)</span>
                        <span className="font-mono text-studio-cyan">
                          {activeStyle.rotationDeg}°
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-45}
                        max={45}
                        step={1}
                        value={activeStyle.rotationDeg}
                        onChange={(e) =>
                          updateSegmentStyle(activeSegment.id, (st) => ({
                            ...st,
                            rotationDeg: Number(e.target.value),
                          }))
                        }
                        className="w-full studio-slider"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                        <span>Độ rõ Opacity</span>
                        <span className="font-mono text-studio-cyan">
                          {Math.round(activeStyle.opacity)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={activeStyle.opacity}
                        onChange={(e) =>
                          updateSegmentStyle(activeSegment.id, (st) => ({
                            ...st,
                            opacity: Number(e.target.value),
                          }))
                        }
                        className="w-full studio-slider"
                      />
                    </div>
                  </div>

                  {/* Letter Spacing & Line Height */}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">
                        Giãn chữ (px)
                      </label>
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
                        className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">
                        Giãn dòng (×)
                      </label>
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
                        className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                      />
                    </div>
                  </div>

                  {/* Stroke / Outline & Drop Shadow */}
                  <div className="pt-1.5 border-t border-studio-border/60 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={activeStyle.strokeEnabled}
                          onChange={(e) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              strokeEnabled: e.target.checked,
                            }))
                          }
                          className="accent-studio-cyan w-3.5 h-3.5"
                        />
                        <span>Viền chữ (Stroke)</span>
                      </label>
                      {activeStyle.strokeEnabled && (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="color"
                            value={activeStyle.strokeColor}
                            onChange={(e) =>
                              updateSegmentStyle(activeSegment.id, (st) => ({
                                ...st,
                                strokeColor: e.target.value.toUpperCase(),
                              }))
                            }
                            className="w-6 h-6 rounded bg-studio-bg border border-studio-border p-0.5 cursor-pointer"
                          />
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
                            className="w-14 h-6 rounded bg-studio-bg border border-studio-border px-1.5 text-[11px] font-mono text-white"
                          />
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={activeStyle.shadowEnabled}
                            onChange={(e) =>
                              updateSegmentStyle(activeSegment.id, (st) => ({
                                ...st,
                                shadowEnabled: e.target.checked,
                              }))
                            }
                            className="accent-studio-cyan w-3.5 h-3.5"
                          />
                          <span>Đổ bóng tách nền (Drop Shadow)</span>
                        </label>
                      </div>
                      {activeStyle.shadowEnabled && (
                        <div className="grid grid-cols-3 gap-1.5">
                          <div>
                            <label className="block text-[9px] text-slate-400">Đậm (%)</label>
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
                              className="w-full h-6 rounded bg-studio-bg border border-studio-border px-1.5 text-[11px] font-mono text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[9px] text-slate-400">Nhòe (px)</label>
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
                              className="w-full h-6 rounded bg-studio-bg border border-studio-border px-1.5 text-[11px] font-mono text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[9px] text-slate-400">Lệch Y (px)</label>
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
                              className="w-full h-6 rounded bg-studio-bg border border-studio-border px-1.5 text-[11px] font-mono text-white"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 4. PARAMETERIZABLE ANIMATIONS (IN & OUT) */}
                <div className="rounded-lg bg-studio-surface/75 border border-studio-border p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-studio-cyan" />
                      <span>Chuyển Động (Animation)</span>
                    </span>
                    <div className="flex bg-studio-bg p-0.5 rounded border border-studio-border text-[10px]">
                      <button
                        type="button"
                        onClick={() => setAnimTab('in')}
                        className={`px-2 py-0.5 rounded transition-colors ${
                          animTab === 'in'
                            ? 'bg-studio-cyan text-slate-950 font-bold'
                            : 'text-slate-300'
                        }`}
                      >
                        Vào (In)
                      </button>
                      <button
                        type="button"
                        onClick={() => setAnimTab('out')}
                        className={`px-2 py-0.5 rounded transition-colors ${
                          animTab === 'out'
                            ? 'bg-studio-cyan text-slate-950 font-bold'
                            : 'text-slate-300'
                        }`}
                      >
                        Ra (Out)
                      </button>
                    </div>
                  </div>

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
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-1">
                              Kiểu chuyển động
                            </label>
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
                              className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs text-white"
                            >
                              {animTab === 'in' && (
                                <option value="kinetic-word">Kinetic Word (Từng từ)</option>
                              )}
                              <option value="slide">Slide (Trượt mượt)</option>
                              <option value="fade">Fade (Mờ dần)</option>
                              <option value="pop">Pop (Phóng nảy)</option>
                              <option value="none">None (Tắt)</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-[10px] text-slate-400 mb-1">
                              Hướng trượt
                            </label>
                            <select
                              value={currentAnim.direction}
                              onChange={(e) =>
                                patchAnim({ direction: e.target.value as EntryDirection })
                              }
                              className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs text-white"
                            >
                              <option value="left">Trái sang</option>
                              <option value="right">Phải sang</option>
                              <option value="top">Trên xuống</option>
                              <option value="bottom">Dưới lên</option>
                              <option value="none">Đứng yên</option>
                            </select>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-1">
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
                              className="w-full h-7 rounded bg-studio-bg border border-studio-border px-1.5 text-xs font-mono text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-1">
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
                              className="w-full h-7 rounded bg-studio-bg border border-studio-border px-1.5 text-xs font-mono text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-1">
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
                              className="w-full h-7 rounded bg-studio-bg border border-studio-border px-1.5 text-xs font-mono text-white"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-1">
                              Scale đầu
                            </label>
                            <input
                              type="number"
                              step={0.05}
                              min={0.2}
                              max={2.5}
                              value={currentAnim.startScale}
                              onChange={(e) =>
                                patchAnim({ startScale: clamp(Number(e.target.value), 0.2, 2.5) })
                              }
                              className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-1">
                              Scale cuối
                            </label>
                            <input
                              type="number"
                              step={0.05}
                              min={0.2}
                              max={2.5}
                              value={currentAnim.endScale}
                              onChange={(e) =>
                                patchAnim({ endScale: clamp(Number(e.target.value), 0.2, 2.5) })
                              }
                              className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs font-mono text-white"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 items-end">
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-1">
                              Đường cong Easing
                            </label>
                            <select
                              value={currentAnim.easing}
                              onChange={(e) =>
                                patchAnim({ easing: e.target.value as EasingPreset })
                              }
                              className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-xs text-white"
                            >
                              <option value="expo-out">Expo Out (Mượt)</option>
                              <option value="cubic-out">Cubic Out</option>
                              <option value="back-out">Back Out (Nảy)</option>
                              <option value="smooth">Smooth S-Curve</option>
                              <option value="linear">Linear (Đều)</option>
                            </select>
                          </div>
                          <div>
                            <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                              <span>Độ cong</span>
                              <span className="font-mono text-studio-cyan">
                                {Math.round(currentAnim.easingIntensity)}%
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              step={5}
                              value={currentAnim.easingIntensity}
                              onChange={(e) =>
                                patchAnim({ easingIntensity: Number(e.target.value) })
                              }
                              className="w-full studio-slider"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* 5. PER-LINE TIMING & TAPPED WORD TIMESTAMPS */}
                {activeSegment.lines.map((line, lineIdx) => {
                  const hasTappedTimestamps = line.words.some((w) => w.startTime !== null);

                  return (
                    <div
                      key={`${line.id}-timing`}
                      className="rounded-lg bg-studio-surface/60 border border-studio-border p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-slate-200">
                          Nhịp Dòng {lineIdx + 1}
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
                            hasTappedTimestamps
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-studio-bg text-slate-400'
                          }`}
                        >
                          {hasTappedTimestamps ? 'Tap-Sync từng từ' : 'Chia đều'}
                        </span>
                      </div>

                      {hasTappedTimestamps ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] text-slate-400">
                              Mốc từng từ (giây):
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
                          <div className="grid grid-cols-3 gap-1">
                            {line.words.map((w, wIdx) => (
                              <div
                                key={`${line.id}-w-${wIdx}`}
                                className="rounded bg-studio-bg border border-studio-border px-1.5 py-1"
                              >
                                <div className="text-[9px] text-slate-300 truncate font-semibold">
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
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-0.5">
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
                              className="w-full h-6 rounded bg-studio-bg border border-studio-border px-1.5 text-xs font-mono text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-0.5">
                              Tổng TG dòng (s)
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
                              className="w-full h-6 rounded bg-studio-bg border border-studio-border px-1.5 text-xs font-mono text-white"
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
                Chọn 1 đối tượng chữ trên Timeline hoặc mở <strong>Tap-Sync</strong> để tạo lời.
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
