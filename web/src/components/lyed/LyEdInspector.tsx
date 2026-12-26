'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  CopyCheck,
  Eraser,
  FileText,
  Group,
  Italic,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Type,
  Underline,
  Ungroup,
  Upload,
} from 'lucide-react';
import {
  BUILT_IN_FONTS,
  EntryDirection,
  LyricSegment,
  LyricStyleConfig,
  ProjectConfig,
  RevealMode,
  TextAlignMode,
  TextSpan,
  applySpanPatchToRange,
  createDefaultLyricStyle,
  joinLinesToUnifiedSpans,
  resolveLyricColorPreset,
  syncSegmentStyleSpans,
} from '../../../../shared/schema';
import { clamp } from '../../../../shared/easing';
import RichTextEditor, { ActiveTextSelection } from '../RichTextEditor';
import AnimationDurationBar from '../ui/AnimationDurationBar';
import AppleSlider from '../ui/AppleSlider';
import AppleSwitch from '../ui/AppleSwitch';
import DisclosureSection from '../ui/DisclosureSection';
import SegmentedControl from '../ui/SegmentedControl';
import {
  LYED_COLOR_PRESETS,
  LYED_DIRECTION_OPTIONS,
  applyColorPresetToLyricObject,
  computeWordCodePointRanges,
  getGroupBadgeTone,
  updateSegmentWithUnifiedSpans,
} from './lyed-helpers';

interface LyEdInspectorProps {
  config: ProjectConfig;
  selectedSegmentIds: string[];
  activeSegment: LyricSegment | null;
  onAddSentence: () => void;
  onGroupSelected: () => void;
  onUngroupSelected: () => void;
  onDeleteSelected: () => void;
  onUploadCustomFont: (file: File) => Promise<string | null>;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

type InspectorTab = 'content' | 'style' | 'effects';

const SPAN_SWATCHES = ['#FFFFFF', '#D93838', '#FF453A', '#FFD60A', '#0A84FF', '#30D158'];

function inspectActiveSpanValues(
  spans: TextSpan[],
  sel: { start: number; end: number } | null,
  base: LyricStyleConfig
) {
  if (!sel || sel.end <= sel.start || spans.length === 0) {
    return {
      bold: base.bold,
      italic: base.italic,
      underline: base.underline,
      fontFamily: base.fontFamily,
      fontSize: base.fontSize,
      color: (base.color || '#FFFFFF').toUpperCase(),
      alphaPct: Math.round(clamp(base.opacity, 0, 100)),
      letterSpacing: base.letterSpacing,
      baselineShift: 0,
      glowEnabled: base.glowEnabled !== false,
      glowAuto: base.autoGlow,
      glowColor: (base.glowColor || '#FFFFFF').toUpperCase(),
      glowSpread: base.glowSpread,
      glowIntensity: base.glowIntensity,
    };
  }
  let cursor = 0;
  for (const sp of spans) {
    const len = Array.from(sp.text).length;
    if (cursor + len > sel.start && sp.text !== '\n') {
      return {
        bold: sp.bold ?? base.bold,
        italic: sp.italic ?? base.italic,
        underline: sp.underline ?? base.underline,
        fontFamily: sp.fontFamily || base.fontFamily,
        fontSize: sp.fontSize && sp.fontSize > 0 ? sp.fontSize : base.fontSize,
        color: (sp.color || base.color || '#FFFFFF').toUpperCase(),
        alphaPct: Math.round(clamp((sp.alpha ?? 1) * 100, 0, 100)),
        letterSpacing: sp.letterSpacing ?? base.letterSpacing,
        baselineShift: sp.baselineShift ?? 0,
        glowEnabled: sp.glowEnabled ?? base.glowEnabled !== false,
        glowAuto: sp.glowColor ? false : (sp.glowAuto ?? base.autoGlow),
        glowColor: (sp.glowColor || base.glowColor || '#FFFFFF').toUpperCase(),
        glowSpread: sp.glowSpread ?? base.glowSpread,
        glowIntensity: sp.glowIntensity ?? base.glowIntensity,
      };
    }
    cursor += len;
  }
  return {
    bold: base.bold,
    italic: base.italic,
    underline: base.underline,
    fontFamily: base.fontFamily,
    fontSize: base.fontSize,
    color: (base.color || '#FFFFFF').toUpperCase(),
    alphaPct: 100,
    letterSpacing: base.letterSpacing,
    baselineShift: 0,
    glowEnabled: base.glowEnabled !== false,
    glowAuto: base.autoGlow,
    glowColor: (base.glowColor || '#FFFFFF').toUpperCase(),
    glowSpread: base.glowSpread,
    glowIntensity: base.glowIntensity,
  };
}

function LyEdInspector({
  config,
  selectedSegmentIds,
  activeSegment,
  onAddSentence,
  onGroupSelected,
  onUngroupSelected,
  onDeleteSelected,
  onUploadCustomFont,
  onUpdateConfig,
}: LyEdInspectorProps) {
  const [tab, setTab] = useState<InspectorTab>('style');
  const [activeSelection, setActiveSelection] = useState<ActiveTextSelection | null>(null);
  const [isUploadingFont, setIsUploadingFont] = useState(false);
  const [appliedAllFlash, setAppliedAllFlash] = useState(false);
  const fontInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setActiveSelection(null);
    setAppliedAllFlash(false);
  }, [activeSegment?.id]);

  const activeStyle = useMemo(
    () =>
      activeSegment
        ? createDefaultLyricStyle(activeSegment.style, activeSegment)
        : null,
    [activeSegment]
  );

  const unifiedSpans = useMemo(
    () => (activeSegment ? joinLinesToUnifiedSpans(activeSegment.lines) : []),
    [activeSegment]
  );

  const wordRanges = useMemo(
    () => (activeSegment ? computeWordCodePointRanges(activeSegment) : []),
    [activeSegment]
  );

  const hasRange = Boolean(
    activeSegment &&
      activeSelection &&
      activeSelection.segmentId === activeSegment.id &&
      activeSelection.end > activeSelection.start
  );

  const inspected = useMemo(
    () =>
      activeStyle
        ? inspectActiveSpanValues(
            unifiedSpans,
            hasRange ? activeSelection : null,
            activeStyle
          )
        : null,
    [activeSelection, activeStyle, hasRange, unifiedSpans]
  );

  const canUngroup = useMemo(
    () => config.lyrics.some((s) => selectedSegmentIds.includes(s.id) && Boolean(s.groupId)),
    [config.lyrics, selectedSegmentIds]
  );

  const updateActiveSeg = (patcher: (seg: LyricSegment) => LyricSegment) => {
    if (!activeSegment) return;
    const id = activeSegment.id;
    onUpdateConfig((prev) => ({
      ...prev,
      lyrics: prev.lyrics.map((s) => (s.id === id ? patcher(s) : s)),
    }));
  };

  const updateBaseStyle = (patcher: (style: LyricStyleConfig, seg: LyricSegment) => LyricStyleConfig) => {
    updateActiveSeg((seg) => {
      const curr = createDefaultLyricStyle(seg.style, seg);
      const nextStyle = patcher(curr, seg);
      return syncSegmentStyleSpans({
        ...seg,
        yNormalized: nextStyle.yNormalized,
        glowMode: nextStyle.autoGlow ? 'auto' : 'custom',
        customGlowColor: nextStyle.glowColor,
        glowIntensity: nextStyle.glowIntensity / 100,
        style: nextStyle,
        animation: {
          revealMode: seg.animation?.revealMode ?? seg.lines[0]?.revealMode ?? 'word-by-word',
          direction: nextStyle.animIn.direction,
          fadeIn: nextStyle.perWordInDuration,
          fadeOut: nextStyle.totalOutDuration,
          easing: seg.animation?.easing ?? [0.16, 1, 0.3, 1],
        },
        lines: seg.lines.map((ln) => ({
          ...ln,
          entryDuration: nextStyle.perWordInDuration,
          entryDirection: nextStyle.animIn.direction,
          entryDistance: nextStyle.animIn.distance,
          exitDuration: nextStyle.totalOutDuration,
        })),
      });
    });
  };

  const applySpanPatch = (patch: Partial<Omit<TextSpan, 'text'>>, forceAll = false) => {
    if (!activeSegment) return;
    const sel =
      !forceAll && hasRange && activeSelection
        ? { start: activeSelection.start, end: activeSelection.end }
        : { start: -1, end: -1 };
    updateActiveSeg((seg) => {
      const currUnified = joinLinesToUnifiedSpans(seg.lines);
      const patched = applySpanPatchToRange(currUnified, sel.start, sel.end, patch);
      return updateSegmentWithUnifiedSpans(seg, patched);
    });
  };

  const clearRangeOverrides = () => {
    applySpanPatch({
      color: undefined,
      fontSize: undefined,
      fontFamily: undefined,
      bold: undefined,
      italic: undefined,
      underline: undefined,
      glowEnabled: undefined,
      glowAuto: undefined,
      glowColor: undefined,
      glowIntensity: undefined,
      glowSpread: undefined,
      alpha: undefined,
      letterSpacing: undefined,
      baselineShift: undefined,
    });
  };

  const handleFontUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeSegment) return;
    setIsUploadingFont(true);
    try {
      const family = await onUploadCustomFont(file);
      if (family) {
        if (hasRange) applySpanPatch({ fontFamily: family });
        else updateBaseStyle((st) => ({ ...st, fontFamily: family }));
      }
    } finally {
      setIsUploadingFont(false);
    }
  };

  const handleApplyStyleToAll = () => {
    if (!activeSegment || !activeStyle) return;
    const templateStyle: LyricStyleConfig = JSON.parse(JSON.stringify(activeStyle));
    const templateColorMode = activeSegment.colorMode;
    const templatePreset = resolveLyricColorPreset(activeSegment);
    const templateAccent = activeSegment.accentColor;
    const templateAnim = activeSegment.animation
      ? {
          ...activeSegment.animation,
          easing: [...activeSegment.animation.easing] as [number, number, number, number],
        }
      : undefined;

    onUpdateConfig((prev) => ({
      ...prev,
      lyrics: prev.lyrics.map((seg) => {
        if (seg.id === activeSegment.id) return seg;
        const clonedStyle: LyricStyleConfig = JSON.parse(JSON.stringify(templateStyle));
        return syncSegmentStyleSpans({
          ...seg,
          yNormalized: clonedStyle.yNormalized,
          colorMode: templateColorMode,
          colorPreset: templatePreset,
          accentColor: templateAccent,
          glowMode: clonedStyle.autoGlow ? 'auto' : 'custom',
          customGlowColor: clonedStyle.glowColor,
          glowIntensity: clonedStyle.glowIntensity / 100,
          style: clonedStyle,
          animation: templateAnim ? { ...templateAnim } : seg.animation,
          lines: seg.lines.map((ln) => ({
            ...ln,
            revealMode: templateAnim?.revealMode ?? ln.revealMode,
            entryDuration: clonedStyle.perWordInDuration,
            entryDirection: clonedStyle.animIn.direction,
            entryDistance: clonedStyle.animIn.distance,
            exitDuration: clonedStyle.totalOutDuration,
          })),
        });
      }),
    }));
    setAppliedAllFlash(true);
    setTimeout(() => setAppliedAllFlash(false), 1400);
  };

  if (!activeSegment || !activeStyle || !inspected) {
    return (
      <aside
        id="lyed-right-inspector"
        className="w-full shrink-0 bg-[#16161A] flex flex-col items-center justify-center p-6 text-center h-full min-h-0 select-none"
      >
        <div className="w-11 h-11 rounded-[12px] bg-[#0A84FF]/14 border border-[#0A84FF]/30 flex items-center justify-center text-[#0A84FF] mb-3">
          <Type className="w-5 h-5" strokeWidth={1.75} />
        </div>
        <div className="text-[13px] font-semibold text-white tracking-[-0.015em]">
          Chọn 1 câu Text
        </div>
        <div className="text-[11.5px] text-[rgba(235,235,245,0.55)] mt-1 leading-relaxed max-w-[230px]">
          Nhấn vào bất kỳ câu nào trên Timeline hoặc danh sách bên trái để chỉnh nội dung, kiểu chữ
          và hiệu ứng.
        </div>
        <button
          type="button"
          onClick={onAddSentence}
          className="mt-4 h-9 px-4 rounded-[8px] bg-[#0A84FF] hover:bg-[#2094FF] active:scale-[0.97] text-white text-[12px] font-semibold flex items-center gap-1.5 shadow-[0_3px_12px_rgba(10,132,255,0.3)] transition-all"
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={2} />
          <span>Thêm câu đầu tiên</span>
        </button>
      </aside>
    );
  }

  const groupTone = getGroupBadgeTone(activeSegment.groupId);
  const currentPreset = resolveLyricColorPreset(activeSegment);
  const revealMode: RevealMode =
    activeSegment.animation?.revealMode ?? activeSegment.lines[0]?.revealMode ?? 'word-by-word';
  const entryDir: EntryDirection =
    activeSegment.animation?.direction ?? activeStyle.animIn.direction ?? 'left';
  const clipDuration = Math.max(0.25, activeSegment.endTime - activeSegment.startTime);
  const scalePct = Math.round((activeStyle.fontSize / 38) * 100);

  const headerTitle =
    selectedSegmentIds.length > 1
      ? groupTone
        ? `Nhóm (${selectedSegmentIds.length})`
        : `Đang chọn ${selectedSegmentIds.length} object`
      : 'Thuộc tính Text';

  const handleNumericNudge = (
    e: React.KeyboardEvent<HTMLInputElement>,
    curr: number,
    step: number,
    min: number,
    max: number,
    commit: (val: number) => void
  ) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const mult = e.shiftKey ? 5 : 1;
      const dir = e.key === 'ArrowUp' ? 1 : -1;
      commit(clamp(Number((curr + dir * step * mult).toFixed(2)), min, max));
    }
  };

  const wordPillStrip = wordRanges.length > 0 && (
    <div className="flex flex-wrap gap-1">
      <button
        type="button"
        onClick={() => setActiveSelection(null)}
        className={`h-6 px-2 rounded-[6px] text-[10px] font-medium border transition-colors ${
          !hasRange
            ? 'bg-[#0A84FF] border-[#0A84FF] text-white'
            : 'bg-[#16161A] border-white/[0.08] text-white/65 hover:text-white'
        }`}
      >
        Toàn bộ
      </button>
      {wordRanges.map((wr, idx) => {
        const active =
          hasRange &&
          activeSelection?.start === wr.start &&
          activeSelection?.end === wr.end;
        return (
          <button
            key={`${wr.start}-${idx}`}
            type="button"
            onClick={() =>
              setActiveSelection({
                segmentId: activeSegment.id,
                start: wr.start,
                end: wr.end,
              })
            }
            className={`h-6 px-1.5 rounded-[6px] text-[10px] border transition-colors ${
              active
                ? 'bg-[#0A84FF]/24 border-[#0A84FF] text-[#64D2FF] font-semibold'
                : 'bg-white/[0.04] border-white/[0.08] text-white/75 hover:bg-white/[0.10] hover:text-white'
            }`}
          >
            {wr.word}
          </button>
        );
      })}
    </div>
  );

  return (
    <aside
      id="lyed-right-inspector"
      className="w-full shrink-0 bg-[#16161A] flex flex-col min-h-0 h-full select-none"
    >
      <input
        ref={fontInputRef}
        type="file"
        accept=".ttf,.otf,font/ttf,font/otf"
        onChange={(e) => void handleFontUpload(e)}
        className="hidden"
      />

      {/* Sticky Context Header */}
      <div className="h-10 px-3 border-b border-white/[0.08] bg-[#16161A] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Type className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" strokeWidth={1.75} />
          <span className="text-[12.5px] font-semibold text-white truncate tracking-[-0.015em] tabular-nums">
            {headerTitle}
          </span>
          {groupTone && (
            <span
              style={{
                backgroundColor: groupTone.bg,
                borderColor: groupTone.border,
                color: groupTone.text,
              }}
              className="px-1.5 py-[0.5px] rounded-[6px] border text-[9.5px] font-mono font-semibold shrink-0"
            >
              {groupTone.shortLabel}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onDeleteSelected}
          title="Xóa câu đang chọn (Delete)"
          className="w-7 h-7 rounded-[7px] hover:bg-[#FF453A]/15 text-white/45 hover:text-[#FF453A] flex items-center justify-center transition-colors shrink-0"
        >
          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
      </div>

      {/* Multi-Select Group Action Strip */}
      {selectedSegmentIds.length > 1 && (
        <div className="px-3 py-1.5 border-b border-white/[0.08] bg-[#1D202A] flex items-center justify-between gap-2 shrink-0">
          <span className="text-[10.5px] text-[rgba(235,235,245,0.75)] tabular-nums">
            {selectedSegmentIds.length} object cùng loại
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onGroupSelected}
              title="Nhóm các object cùng loại (Ctrl+G)"
              className="h-6 px-2 rounded-[6px] bg-[#BF5AF2]/20 hover:bg-[#BF5AF2]/32 border border-[#BF5AF2]/45 text-[10.5px] text-[#E5B3FE] font-medium flex items-center gap-1"
            >
              <Group className="w-3 h-3" strokeWidth={1.75} />
              <span>Ctrl+G</span>
            </button>
            {canUngroup && (
              <button
                type="button"
                onClick={onUngroupSelected}
                title="Rã nhóm đang chọn (Ctrl+Shift+G)"
                className="h-6 px-2 rounded-[6px] bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.10] text-[10.5px] text-white/85 flex items-center gap-1"
              >
                <Ungroup className="w-3 h-3" strokeWidth={1.75} />
                <span>Bỏ</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Sliding-Pill 3-Tab Segmented Control: Nội dung | Kiểu chữ | Hiệu ứng */}
      <div className="px-3 py-2 border-b border-white/[0.08] bg-[#16161A] shrink-0">
        <SegmentedControl<InspectorTab>
          ariaLabel="Tab thuộc tính LyEd"
          fullWidth
          size="xs"
          value={tab}
          onChange={setTab}
          options={[
            {
              value: 'content',
              id: 'lyed-inspector-tab-content',
              label: 'Nội dung',
              icon: <FileText className="w-3 h-3" strokeWidth={1.75} />,
            },
            {
              value: 'style',
              id: 'lyed-inspector-tab-style',
              label: 'Kiểu chữ',
              icon: <Type className="w-3 h-3" strokeWidth={1.75} />,
            },
            {
              value: 'effects',
              id: 'lyed-inspector-tab-effects',
              label: 'Hiệu ứng',
              icon: <Sparkles className="w-3 h-3" strokeWidth={1.75} />,
            },
          ]}
        />
      </div>

      {/* Scrollable Inspector Body (8pt grid, 14px section spacing, 12px card padding, 6px macOS scrollbar) */}
      <div className="flex-1 min-h-0 overflow-y-auto apple-scroll p-3 space-y-3.5">
        {/* ================= TAB 1: NỘI DUNG (Rich Text + Word Scope + Position & Timing 2-Col Grids) ================= */}
        {tab === 'content' && (
          <>
            <div className="rounded-[12px] bg-[#1F1F24]/90 border border-white/[0.08] p-3 space-y-2.5 shadow-apple-card">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`text-[10.5px] font-semibold tracking-[-0.01em] px-2 py-0.5 rounded-[6px] border ${
                    hasRange
                      ? 'bg-[#0A84FF]/18 border-[#0A84FF]/60 text-[#64D2FF]'
                      : 'bg-white/[0.06] border-white/[0.08] text-[rgba(235,235,245,0.68)]'
                  }`}
                >
                  {hasRange && activeSelection
                    ? `Vùng chọn: ${activeSelection.end - activeSelection.start} ký tự`
                    : 'Toàn bộ Object'}
                </span>

                {hasRange && (
                  <button
                    type="button"
                    onClick={clearRangeOverrides}
                    title="Xóa toàn bộ styleSpans riêng của vùng chọn để kế thừa style gốc"
                    className="text-[10.5px] text-[#FF9F0A] hover:underline flex items-center gap-1"
                  >
                    <Eraser className="w-3 h-3" strokeWidth={1.75} />
                    <span>Xóa riêng</span>
                  </button>
                )}
              </div>

              <RichTextEditor
                segmentId={activeSegment.id}
                spans={unifiedSpans}
                baseStyle={activeStyle}
                defaultColorHex={
                  currentPreset === 'all-red'
                    ? activeSegment.accentColor || '#D93838'
                    : activeStyle.color || '#FFFFFF'
                }
                activeSelection={activeSelection}
                onSelectionChange={setActiveSelection}
                onChangeSpans={(nextSpans) =>
                  updateActiveSeg((seg) => updateSegmentWithUnifiedSpans(seg, nextSpans))
                }
              />

              {wordPillStrip}
            </div>

            {/* Position 2-Column Numeric Grid (Pos X / Pos Y) */}
            <div className="rounded-[12px] bg-[#1F1F24]/90 border border-white/[0.08] p-3 space-y-2.5 shadow-apple-card">
              <div className="flex items-center justify-between">
                <span className="apple-section-label">Vị trí khung hình</span>
                <button
                  type="button"
                  onClick={() =>
                    updateBaseStyle((st) => ({ ...st, xNormalized: 0.5, yNormalized: 0.74 }))
                  }
                  className="text-[10.5px] text-[#0A84FF] hover:underline flex items-center gap-1"
                >
                  <RotateCcw className="w-2.5 h-2.5" strokeWidth={2} />
                  <span>Căn giữa</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="block text-[10.5px] text-[rgba(235,235,245,0.60)]">
                    Vị trí X (%)
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min={4}
                      max={96}
                      step={0.5}
                      value={Number((activeStyle.xNormalized * 100).toFixed(1))}
                      onChange={(e) => {
                        const pct = clamp(Number(e.target.value) || 50, 4, 96);
                        updateBaseStyle((st) => ({
                          ...st,
                          xNormalized: Number((pct / 100).toFixed(4)),
                        }));
                      }}
                      onKeyDown={(e) =>
                        handleNumericNudge(
                          e,
                          Number((activeStyle.xNormalized * 100).toFixed(1)),
                          0.5,
                          4,
                          96,
                          (pct) =>
                            updateBaseStyle((st) => ({
                              ...st,
                              xNormalized: Number((pct / 100).toFixed(4)),
                            }))
                        )
                      }
                      className="w-full h-8 pl-2.5 pr-6 text-[12px] font-mono tabular-nums apple-input"
                    />
                    <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-mono text-white/40">
                      %
                    </span>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[10.5px] text-[rgba(235,235,245,0.60)]">
                    Vị trí Y (%)
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min={6}
                      max={92}
                      step={0.5}
                      value={Number((activeStyle.yNormalized * 100).toFixed(1))}
                      onChange={(e) => {
                        const pct = clamp(Number(e.target.value) || 74, 6, 92);
                        updateBaseStyle((st) => ({
                          ...st,
                          yNormalized: Number((pct / 100).toFixed(4)),
                        }));
                      }}
                      onKeyDown={(e) =>
                        handleNumericNudge(
                          e,
                          Number((activeStyle.yNormalized * 100).toFixed(1)),
                          0.5,
                          6,
                          92,
                          (pct) =>
                            updateBaseStyle((st) => ({
                              ...st,
                              yNormalized: Number((pct / 100).toFixed(4)),
                            }))
                        )
                      }
                      className="w-full h-8 pl-2.5 pr-6 text-[12px] font-mono tabular-nums apple-input"
                    />
                    <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-mono text-white/40">
                      %
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-0.5">
                <AppleSlider
                  label="Pos X"
                  min={4}
                  max={96}
                  step={0.5}
                  defaultValue={50}
                  value={Number((activeStyle.xNormalized * 100).toFixed(1))}
                  formatValue={(v) => `${v.toFixed(1)}%`}
                  onChange={(pct) =>
                    updateBaseStyle((st) => ({
                      ...st,
                      xNormalized: Number((pct / 100).toFixed(4)),
                    }))
                  }
                />
                <AppleSlider
                  label="Pos Y"
                  min={6}
                  max={92}
                  step={0.5}
                  defaultValue={74}
                  value={Number((activeStyle.yNormalized * 100).toFixed(1))}
                  formatValue={(v) => `${v.toFixed(1)}%`}
                  onChange={(pct) =>
                    updateBaseStyle((st) => ({
                      ...st,
                      yNormalized: Number((pct / 100).toFixed(4)),
                    }))
                  }
                />
              </div>
            </div>

            {/* Timing 2-Column Numeric Grid (Start / End) */}
            <div className="rounded-[12px] bg-[#1F1F24]/90 border border-white/[0.08] p-3 space-y-2 shadow-apple-card">
              <div className="flex items-center justify-between">
                <span className="apple-section-label">Thời gian hiển thị</span>
                <span className="text-[10.5px] font-mono tabular-nums text-[rgba(235,235,245,0.52)]">
                  {clipDuration.toFixed(2)}s
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="block text-[10.5px] text-[rgba(235,235,245,0.60)]">
                    Bắt đầu (s)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={Math.max(0, Number((activeSegment.endTime - 0.25).toFixed(2)))}
                    step={0.05}
                    value={Number(activeSegment.startTime.toFixed(2))}
                    onChange={(e) => {
                      const nextStart = clamp(
                        Number(e.target.value) || 0,
                        0,
                        Math.max(0, activeSegment.endTime - 0.25)
                      );
                      updateActiveSeg((seg) => ({
                        ...seg,
                        startTime: Number(nextStart.toFixed(3)),
                      }));
                    }}
                    className="w-full h-8 px-2.5 text-[12px] font-mono tabular-nums apple-input"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[10.5px] text-[rgba(235,235,245,0.60)]">
                    Kết thúc (s)
                  </label>
                  <input
                    type="number"
                    min={Number((activeSegment.startTime + 0.25).toFixed(2))}
                    step={0.05}
                    value={Number(activeSegment.endTime.toFixed(2))}
                    onChange={(e) => {
                      const nextEnd = Math.max(
                        activeSegment.startTime + 0.25,
                        Number(e.target.value) || activeSegment.startTime + 0.25
                      );
                      updateActiveSeg((seg) => ({
                        ...seg,
                        endTime: Number(nextEnd.toFixed(3)),
                        lineEndTime: Number(nextEnd.toFixed(3)),
                      }));
                    }}
                    className="w-full h-8 px-2.5 text-[12px] font-mono tabular-nums apple-input"
                  />
                </div>
              </div>
            </div>
          </>
        )}

        {/* ================= TAB 2: KIỂU CHỮ (Scope Pills + Color Presets + Typography 2-Col Grids) ================= */}
        {tab === 'style' && (
          <>
            {/* Compact Scope Strip: 1-click Word Selection for per-word styleSpans right inside Kiểu chữ */}
            <div className="rounded-[12px] bg-[#1F1F24]/90 border border-white/[0.08] p-3 space-y-2 shadow-apple-card">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`text-[10.5px] font-semibold tracking-[-0.01em] px-2 py-0.5 rounded-[6px] border ${
                    hasRange
                      ? 'bg-[#0A84FF]/18 border-[#0A84FF]/60 text-[#64D2FF]'
                      : 'bg-white/[0.06] border-white/[0.08] text-[rgba(235,235,245,0.68)]'
                  }`}
                >
                  {hasRange && activeSelection
                    ? `Vùng chọn: ${activeSelection.end - activeSelection.start} ký tự (styleSpans)`
                    : 'Đang chỉnh: Toàn bộ Object'}
                </span>
                {hasRange && (
                  <button
                    type="button"
                    onClick={clearRangeOverrides}
                    title="Xóa styleSpans riêng của vùng chọn"
                    className="text-[10.5px] text-[#FF9F0A] hover:underline flex items-center gap-1"
                  >
                    <Eraser className="w-3 h-3" strokeWidth={1.75} />
                    <span>Xóa riêng</span>
                  </button>
                )}
              </div>
              {wordPillStrip}
            </div>

            {/* Color System Card */}
            <div className="rounded-[12px] bg-[#1F1F24]/90 border border-white/[0.08] p-3 space-y-2.5 shadow-apple-card">
              <div className="apple-section-label">
                {hasRange ? 'Màu vùng chọn (styleSpans)' : '4 preset màu dòng'}
              </div>

              {!hasRange ? (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    {LYED_COLOR_PRESETS.map((preset) => {
                      const active = currentPreset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() =>
                            updateActiveSeg((seg) =>
                              applyColorPresetToLyricObject(
                                seg,
                                preset.id,
                                seg.accentColor || '#D93838'
                              )
                            )
                          }
                          className={`px-2 py-1.5 rounded-[8px] border text-left transition-all active:scale-[0.975] ${
                            active
                              ? 'bg-[#0A84FF]/16 border-[#0A84FF] shadow-apple-sm'
                              : 'bg-[#16161A] border-white/[0.08] hover:border-white/[0.18]'
                          }`}
                        >
                          <div className="flex items-center gap-1 mb-0.5 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full border border-white/25 shrink-0"
                              style={{ backgroundColor: preset.swatchA }}
                            />
                            <span
                              className="w-2.5 h-2.5 rounded-full border border-white/25 -ml-1.5 shrink-0"
                              style={{ backgroundColor: preset.swatchB }}
                            />
                            <span className="text-[10.5px] font-medium tracking-[-0.015em] text-white truncate">
                              {preset.label}
                            </span>
                          </div>
                          <div className="text-[9.5px] text-[rgba(235,235,245,0.5)] truncate">
                            {preset.shortDesc}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Custom Hex Accent / Free Color Picker */}
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-[rgba(235,235,245,0.68)]">
                      Màu nhấn / Tùy chỉnh
                    </span>
                    <div className="flex items-center gap-1.5">
                      {['#FFFFFF', '#D93838', '#FF453A', '#FFD60A', '#0A84FF'].map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() =>
                            updateActiveSeg((seg) =>
                              applyColorPresetToLyricObject(
                                seg,
                                currentPreset === 'all-white' ? 'custom' : currentPreset,
                                hex
                              )
                            )
                          }
                          className="w-[18px] h-[18px] rounded-full border border-white/25 hover:scale-110 transition-transform"
                          style={{ backgroundColor: hex }}
                          title={hex}
                        />
                      ))}
                      <input
                        type="color"
                        value={
                          currentPreset === 'custom'
                            ? activeStyle.color || '#FFFFFF'
                            : activeSegment.accentColor || '#D93838'
                        }
                        onChange={(e) => {
                          const hex = e.target.value.toUpperCase();
                          updateActiveSeg((seg) =>
                            applyColorPresetToLyricObject(
                              seg,
                              currentPreset === 'all-white' ? 'custom' : currentPreset,
                              hex
                            )
                          );
                        }}
                        className="w-6 h-6 rounded bg-transparent border-0 p-0 cursor-pointer"
                        title="Chọn màu Hex tự do"
                      />
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {SPAN_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => applySpanPatch({ color: hex })}
                        className={`w-6 h-6 rounded-full border transition-transform hover:scale-110 ${
                          inspected.color === hex
                            ? 'border-[#0A84FF] ring-2 ring-[#0A84FF]/40'
                            : 'border-white/25'
                        }`}
                        style={{ backgroundColor: hex }}
                        title={hex}
                      />
                    ))}
                  </div>
                  <input
                    type="color"
                    value={inspected.color}
                    onChange={(e) => applySpanPatch({ color: e.target.value.toUpperCase() })}
                    className="w-7 h-7 rounded bg-transparent border-0 p-0 cursor-pointer"
                  />
                </div>
              )}
            </div>

            {/* Typography Card with Tight 2-Column Numeric Grids */}
            <div className="rounded-[12px] bg-[#1F1F24]/90 border border-white/[0.08] p-3 space-y-2.5 shadow-apple-card">
              <div className="flex items-center justify-between">
                <span className="apple-section-label">
                  {hasRange ? 'Kiểu chữ vùng chọn' : 'Kiểu chữ Object'}
                </span>
                <button
                  type="button"
                  disabled={isUploadingFont}
                  onClick={() => fontInputRef.current?.click()}
                  className="text-[10.5px] text-[#0A84FF] hover:underline flex items-center gap-1 disabled:opacity-50"
                >
                  <Upload className="w-3 h-3" strokeWidth={1.75} />
                  <span>{isUploadingFont ? 'Đang tải...' : 'Font riêng'}</span>
                </button>
              </div>

              <select
                value={inspected.fontFamily}
                onChange={(e) => {
                  const fam = e.target.value;
                  if (hasRange) applySpanPatch({ fontFamily: fam });
                  else updateBaseStyle((st) => ({ ...st, fontFamily: fam }));
                }}
                className="w-full h-8 px-2.5 text-[12px] apple-input"
              >
                {BUILT_IN_FONTS.map((f) => (
                  <option key={f.family} value={f.family} className="bg-[#1C1C1E]">
                    {f.label}
                  </option>
                ))}
                {(config.customFonts || []).map((cf) => (
                  <option key={cf.id} value={cf.family} className="bg-[#1C1C1E]">
                    {cf.displayName} (Tùy chỉnh)
                  </option>
                ))}
              </select>

              {/* B / I / U + Alignment */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title="In đậm"
                    onClick={() => {
                      if (hasRange) applySpanPatch({ bold: !inspected.bold });
                      else updateBaseStyle((st) => ({ ...st, bold: !st.bold }));
                    }}
                    className={`w-[30px] h-[30px] rounded-[8px] border flex items-center justify-center transition-colors ${
                      inspected.bold
                        ? 'bg-[#0A84FF] border-[#0A84FF] text-white'
                        : 'bg-[#16161A] border-white/[0.08] text-white/70 hover:text-white'
                    }`}
                  >
                    <Bold className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    title="In nghiêng"
                    onClick={() => {
                      if (hasRange) applySpanPatch({ italic: !inspected.italic });
                      else updateBaseStyle((st) => ({ ...st, italic: !st.italic }));
                    }}
                    className={`w-[30px] h-[30px] rounded-[8px] border flex items-center justify-center transition-colors ${
                      inspected.italic
                        ? 'bg-[#0A84FF] border-[#0A84FF] text-white'
                        : 'bg-[#16161A] border-white/[0.08] text-white/70 hover:text-white'
                    }`}
                  >
                    <Italic className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    title="Gạch chân"
                    onClick={() => {
                      if (hasRange) applySpanPatch({ underline: !inspected.underline });
                      else updateBaseStyle((st) => ({ ...st, underline: !st.underline }));
                    }}
                    className={`w-[30px] h-[30px] rounded-[8px] border flex items-center justify-center transition-colors ${
                      inspected.underline
                        ? 'bg-[#0A84FF] border-[#0A84FF] text-white'
                        : 'bg-[#16161A] border-white/[0.08] text-white/70 hover:text-white'
                    }`}
                  >
                    <Underline className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                </div>

                <div className="flex items-center gap-0.5 rounded-[8px] bg-[#16161A] border border-white/[0.08] p-0.5">
                  {(
                    [
                      ['left', AlignLeft, 'Căn trái'],
                      ['center', AlignCenter, 'Căn giữa'],
                      ['right', AlignRight, 'Căn phải'],
                    ] as Array<[TextAlignMode, React.ComponentType<{ className?: string }>, string]>
                  ).map(([alignVal, Icon, lbl]) => (
                    <button
                      key={alignVal}
                      type="button"
                      title={lbl}
                      onClick={() => updateBaseStyle((st) => ({ ...st, align: alignVal }))}
                      className={`w-6 h-6 rounded-[6px] flex items-center justify-center transition-colors ${
                        activeStyle.align === alignVal
                          ? 'bg-[#28282F] text-white'
                          : 'text-white/45 hover:text-white'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Paired 2-Column Grid: Cỡ chữ (px) / Tỉ lệ (%) */}
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="block text-[10.5px] text-[rgba(235,235,245,0.60)]">
                    {hasRange ? 'Cỡ chọn (px)' : 'Cỡ chữ (px)'}
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min={12}
                      max={140}
                      step={1}
                      value={Math.round(inspected.fontSize)}
                      onChange={(e) => {
                        const sz = clamp(Math.round(Number(e.target.value) || 38), 12, 140);
                        if (hasRange) applySpanPatch({ fontSize: sz });
                        else updateBaseStyle((st) => ({ ...st, fontSize: sz }));
                      }}
                      onKeyDown={(e) =>
                        handleNumericNudge(e, Math.round(inspected.fontSize), 1, 12, 140, (sz) => {
                          if (hasRange) applySpanPatch({ fontSize: Math.round(sz) });
                          else updateBaseStyle((st) => ({ ...st, fontSize: Math.round(sz) }));
                        })
                      }
                      className="w-full h-8 pl-2.5 pr-7 text-[12px] font-mono tabular-nums apple-input"
                    />
                    <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-mono text-white/40">
                      px
                    </span>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[10.5px] text-[rgba(235,235,245,0.60)]">
                    Tỉ lệ (%)
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min={50}
                      max={250}
                      step={5}
                      disabled={hasRange}
                      value={scalePct}
                      onChange={(e) => {
                        const pct = clamp(Number(e.target.value) || 100, 50, 250);
                        updateBaseStyle((st) => ({
                          ...st,
                          fontSize: Math.round(clamp((pct / 100) * 38, 12, 140)),
                        }));
                      }}
                      className="w-full h-8 pl-2.5 pr-6 text-[12px] font-mono tabular-nums apple-input disabled:opacity-40"
                    />
                    <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-mono text-white/40">
                      %
                    </span>
                  </div>
                </div>
              </div>

              <AppleSlider
                label={hasRange ? 'Size (vùng chọn)' : 'Cỡ chữ nhanh'}
                min={12}
                max={140}
                step={1}
                defaultValue={38}
                value={Math.round(inspected.fontSize)}
                formatValue={(v) => `${Math.round(v)}px`}
                onChange={(v) => {
                  if (hasRange) applySpanPatch({ fontSize: Math.round(v) });
                  else updateBaseStyle((st) => ({ ...st, fontSize: Math.round(v) }));
                }}
              />

              {/* Paired 2-Column Grid: Giãn chữ (px) / Giãn dòng (×) */}
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <div className="space-y-1">
                  <label className="block text-[10.5px] text-[rgba(235,235,245,0.60)]">
                    Giãn chữ (px)
                  </label>
                  <input
                    type="number"
                    min={-2}
                    max={24}
                    step={0.5}
                    value={Number(inspected.letterSpacing.toFixed(1))}
                    onChange={(e) => {
                      const val = clamp(Number(e.target.value) || 0, -2, 24);
                      if (hasRange) applySpanPatch({ letterSpacing: Number(val.toFixed(1)) });
                      else updateBaseStyle((st) => ({ ...st, letterSpacing: Number(val.toFixed(1)) }));
                    }}
                    className="w-full h-8 px-2.5 text-[12px] font-mono tabular-nums apple-input"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[10.5px] text-[rgba(235,235,245,0.60)]">
                    Giãn dòng (×)
                  </label>
                  <input
                    type="number"
                    min={0.9}
                    max={2.4}
                    step={0.05}
                    disabled={hasRange}
                    value={Number(activeStyle.lineHeight.toFixed(2))}
                    onChange={(e) => {
                      const val = clamp(Number(e.target.value) || 1.44, 0.9, 2.4);
                      updateBaseStyle((st) => ({ ...st, lineHeight: Number(val.toFixed(2)) }));
                    }}
                    className="w-full h-8 px-2.5 text-[12px] font-mono tabular-nums apple-input disabled:opacity-40"
                  />
                </div>
              </div>

              {/* Collapsible Secondary Typography (Alpha & Baseline Shift) */}
              <DisclosureSection
                title="Độ mờ & Đường cơ sở"
                badge={`${inspected.alphaPct}%`}
                defaultOpen={inspected.alphaPct < 100 || inspected.baselineShift !== 0}
              >
                <AppleSlider
                  label={hasRange ? 'Alpha (vùng chọn)' : 'Alpha'}
                  min={0}
                  max={100}
                  step={1}
                  defaultValue={100}
                  value={inspected.alphaPct}
                  formatValue={(v) => `${Math.round(v)}%`}
                  onChange={(v) => {
                    if (hasRange) applySpanPatch({ alpha: Number((v / 100).toFixed(2)) });
                    else updateBaseStyle((st) => ({ ...st, opacity: Math.round(v) }));
                  }}
                />
                <AppleSlider
                  label={hasRange ? 'Baseline Shift (vùng chọn)' : 'Baseline Shift'}
                  min={-28}
                  max={28}
                  step={1}
                  defaultValue={0}
                  value={inspected.baselineShift}
                  formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}px`}
                  onChange={(v) => applySpanPatch({ baselineShift: Math.round(v) }, !hasRange)}
                />
              </DisclosureSection>
            </div>
          </>
        )}

        {/* ================= TAB 3: HIỆU ỨNG (Glow + Reveal Mode + Direction + CapCut In/Out Bar) ================= */}
        {tab === 'effects' && (
          <>
            {/* Glow Card */}
            <div className="rounded-[12px] bg-[#1F1F24]/90 border border-white/[0.08] p-3 space-y-2.5 shadow-apple-card">
              <div className="flex items-center justify-between">
                <span className="apple-section-label">
                  {hasRange ? 'Glow vùng chọn' : 'Glow (Phát sáng)'}
                </span>
                <AppleSwitch
                  checked={inspected.glowEnabled}
                  onChange={(next) => {
                    if (hasRange) applySpanPatch({ glowEnabled: next });
                    else updateBaseStyle((st) => ({ ...st, glowEnabled: next }));
                  }}
                />
              </div>

              {inspected.glowEnabled && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[rgba(235,235,245,0.68)]">
                      Màu Glow
                    </span>
                    <div className="flex items-center gap-2">
                      {!hasRange && (
                        <button
                          type="button"
                          onClick={() =>
                            updateBaseStyle((st) => ({ ...st, autoGlow: !st.autoGlow }))
                          }
                          className={`h-6 px-2 rounded-[6px] border text-[10px] font-medium transition-colors ${
                            inspected.glowAuto
                              ? 'bg-[#0A84FF]/18 border-[#0A84FF] text-[#64D2FF]'
                              : 'bg-[#16161A] border-white/[0.10] text-white/65'
                          }`}
                        >
                          Auto
                        </button>
                      )}
                      <input
                        type="color"
                        value={inspected.glowColor}
                        onChange={(e) => {
                          const hex = e.target.value.toUpperCase();
                          if (hasRange) {
                            applySpanPatch({ glowEnabled: true, glowAuto: false, glowColor: hex });
                          } else {
                            updateBaseStyle((st) => ({
                              ...st,
                              glowEnabled: true,
                              autoGlow: false,
                              glowColor: hex,
                            }));
                          }
                        }}
                        className="w-6 h-6 rounded bg-transparent border-0 p-0 cursor-pointer"
                      />
                    </div>
                  </div>
                  <AppleSlider
                    label="Độ tỏa (Blur)"
                    min={0}
                    max={100}
                    step={1}
                    defaultValue={80}
                    value={inspected.glowSpread}
                    formatValue={(v) => `${Math.round(v)}`}
                    onChange={(v) => {
                      if (hasRange) applySpanPatch({ glowEnabled: true, glowSpread: Math.round(v) });
                      else updateBaseStyle((st) => ({ ...st, glowSpread: Math.round(v) }));
                    }}
                  />
                  <AppleSlider
                    label="Cường độ"
                    min={0}
                    max={100}
                    step={1}
                    defaultValue={30}
                    value={inspected.glowIntensity}
                    formatValue={(v) => `${Math.round(v)}%`}
                    onChange={(v) => {
                      if (hasRange) {
                        applySpanPatch({ glowEnabled: true, glowIntensity: Math.round(v) });
                      } else {
                        updateBaseStyle((st) => ({ ...st, glowIntensity: Math.round(v) }));
                      }
                    }}
                  />
                </>
              )}
            </div>

            {/* Reveal Mode & Entry Direction Card */}
            <div className="rounded-[12px] bg-[#1F1F24]/90 border border-white/[0.08] p-3 space-y-2.5 shadow-apple-card">
              <span className="apple-section-label block">Chế độ xuất hiện</span>
              <SegmentedControl<RevealMode>
                ariaLabel="Chế độ xuất hiện lời nhạc"
                fullWidth
                size="xs"
                value={revealMode}
                onChange={(mode) =>
                  updateActiveSeg((seg) => ({
                    ...seg,
                    animation: {
                      revealMode: mode,
                      direction: seg.animation?.direction ?? activeStyle.animIn.direction,
                      fadeIn: seg.animation?.fadeIn ?? activeStyle.perWordInDuration,
                      fadeOut: seg.animation?.fadeOut ?? activeStyle.totalOutDuration,
                      easing: seg.animation?.easing ?? [0.16, 1, 0.3, 1],
                    },
                    lines: seg.lines.map((ln) => ({ ...ln, revealMode: mode })),
                  }))
                }
                options={[
                  { value: 'word-by-word', label: 'Từng từ' },
                  { value: 'line-by-line', label: 'Từng câu' },
                ]}
              />

              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] text-[rgba(235,235,245,0.68)]">Hướng trượt vào</span>
                <span className="text-[10px] font-mono text-[rgba(235,235,245,0.45)]">
                  ease-out
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {LYED_DIRECTION_OPTIONS.map((opt) => {
                  const active = entryDir === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      title={opt.label}
                      onClick={() =>
                        updateActiveSeg((seg) => {
                          const curr = createDefaultLyricStyle(seg.style, seg);
                          const nextStyle: LyricStyleConfig = {
                            ...curr,
                            animIn: {
                              ...curr.animIn,
                              direction: opt.value,
                              preset: opt.value === 'none' ? 'fade' : 'slide',
                              easing: 'expo-out',
                              easingIntensity: 100,
                              distance: opt.value === 'none' ? 0 : Math.max(16, curr.animIn.distance || 22),
                            },
                          };
                          return {
                            ...seg,
                            style: nextStyle,
                            animation: {
                              revealMode: seg.animation?.revealMode ?? seg.lines[0]?.revealMode ?? 'word-by-word',
                              direction: opt.value,
                              fadeIn: nextStyle.perWordInDuration,
                              fadeOut: nextStyle.totalOutDuration,
                              easing: [0.16, 1, 0.3, 1],
                            },
                            lines: seg.lines.map((ln) => ({
                              ...ln,
                              entryDirection: opt.value,
                            })),
                          };
                        })
                      }
                      className={`h-8 rounded-[8px] border text-sm font-semibold active:scale-[0.95] transition-all ${
                        active
                          ? 'bg-[#0A84FF] border-[#0A84FF] text-white shadow-apple-sm'
                          : 'bg-[#16161A] border-white/[0.08] text-white/75 hover:text-white hover:border-white/[0.20]'
                      }`}
                    >
                      {opt.symbol}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* CapCut-Style Full-Width Dual-Thumb In/Out Animation Duration Bar */}
            <AnimationDurationBar
              label="Thời lượng Vào / Ra"
              badge="ease-out"
              clipDuration={clipDuration}
              fadeIn={activeStyle.perWordInDuration}
              fadeOut={activeStyle.totalOutDuration}
              defaultFadeIn={0.35}
              defaultFadeOut={0.3}
              onChange={({ fadeIn, fadeOut }) =>
                updateActiveSeg((seg) => {
                  const curr = createDefaultLyricStyle(seg.style, seg);
                  const nextStyle: LyricStyleConfig = {
                    ...curr,
                    perWordInDuration: fadeIn,
                    totalInDuration: fadeIn,
                    totalOutDuration: fadeOut,
                    animIn: {
                      ...curr.animIn,
                      duration: fadeIn,
                    },
                    animOut: {
                      ...curr.animOut,
                      duration: fadeOut,
                      preset: fadeOut > 0.005 ? 'fade' : 'none',
                    },
                  };
                  return {
                    ...seg,
                    style: nextStyle,
                    animation: {
                      revealMode: seg.animation?.revealMode ?? seg.lines[0]?.revealMode ?? 'word-by-word',
                      direction: nextStyle.animIn.direction,
                      fadeIn,
                      fadeOut,
                      easing: seg.animation?.easing ?? [0.16, 1, 0.3, 1],
                    },
                    lines: seg.lines.map((ln) => ({
                      ...ln,
                      entryDuration: fadeIn,
                      exitDuration: fadeOut,
                    })),
                  };
                })
              }
            />

            <button
              type="button"
              disabled={config.lyrics.length <= 1}
              onClick={handleApplyStyleToAll}
              className="w-full h-9 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] disabled:opacity-35 border border-white/[0.10] text-[12px] font-medium text-white flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all"
            >
              {appliedAllFlash ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#30D158]" strokeWidth={2} />
                  <span>Đã áp dụng cho {config.lyrics.length} câu</span>
                </>
              ) : (
                <>
                  <CopyCheck className="w-3.5 h-3.5 text-[#0A84FF]" strokeWidth={1.75} />
                  <span>Áp dụng kiểu & chuyển động cho tất cả câu</span>
                </>
              )}
            </button>
          </>
        )}
      </div>
    </aside>
  );
}

export default React.memo(LyEdInspector);
