'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  CornerDownLeft,
  FileText,
  Link2,
  ListMusic,
  Mic2,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  Undo2,
  Unlink2,
} from 'lucide-react';
import {
  LyricTextObject,
  LyricTimingGranularity,
  ProjectConfig,
  createLyEdTextObject,
  joinLinesToUnifiedSpans,
  parsePhraseBracketLine,
  syncSegmentStyleSpans,
} from '../../../../shared/schema';
import { formatTimecode } from '@/lib/audio-utils';
import SegmentedControl from '../ui/SegmentedControl';
import {
  TapBeatUnit,
  buildLineFirstObjectsFromText,
  getGroupBadgeTone,
  serializeLyricsToBatchText,
  togglePhraseMergeAdjacentWords,
} from './lyed-helpers';

interface LyEdLyricsTapPanelProps {
  config: ProjectConfig;
  playingSegmentId: string | null;
  getCurrentTime: () => number;
  programDuration: number;
  selectedSegmentIds: string[];
  granularity: LyricTimingGranularity;
  isTapSyncActive: boolean;
  tapUnits: TapBeatUnit[];
  tapCursor: number;
  onGranularityChange: (g: LyricTimingGranularity) => void;
  onToggleTapSync: () => void;
  onTapNow: () => void;
  onEndLineEarly: () => void;
  onUndoTap: () => void;
  onResetAllTaps: () => void;
  onJumpCursorToUnit: (unitIdx: number) => void;
  onSelectSegment: (segmentId: string, multi: boolean) => void;
  onDuplicateSegment: (segmentId: string) => void;
  onDeleteSegment: (segmentId: string) => void;
  onSeek: (time: number) => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

type LeftSubTab = 'cards' | 'batch';

function LyEdLyricsTapPanel({
  config,
  playingSegmentId,
  getCurrentTime,
  programDuration,
  selectedSegmentIds,
  granularity,
  isTapSyncActive,
  tapUnits,
  tapCursor,
  onGranularityChange,
  onToggleTapSync,
  onTapNow,
  onEndLineEarly,
  onUndoTap,
  onResetAllTaps,
  onJumpCursorToUnit,
  onSelectSegment,
  onDuplicateSegment,
  onDeleteSegment,
  onSeek,
  onUpdateConfig,
}: LyEdLyricsTapPanelProps) {
  const [subTab, setSubTab] = useState<LeftSubTab>(() =>
    config.lyrics.length === 0 ? 'batch' : 'cards'
  );
  const [batchDraft, setBatchDraft] = useState<string>(() =>
    serializeLyricsToBatchText(config.lyrics)
  );
  const [appliedFlash, setAppliedFlash] = useState(false);

  const orderedLyrics = useMemo(
    () =>
      [...config.lyrics].sort(
        (a, b) => a.startTime - b.startTime || (a.laneIndex ?? 0) - (b.laneIndex ?? 0)
      ),
    [config.lyrics]
  );

  // Sync batch textarea when switching into batch tab
  useEffect(() => {
    if (subTab === 'batch') {
      setBatchDraft(serializeLyricsToBatchText(config.lyrics));
    }
  }, [subTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedSet = useMemo(() => new Set(selectedSegmentIds), [selectedSegmentIds]);
  const activeUnit = tapUnits[tapCursor] ?? null;

  const handleApplyBatchLyrics = () => {
    const built = buildLineFirstObjectsFromText(batchDraft, config.lyrics, {
      defaultStartSec: Math.max(0, config.activeBar.activateAt + 0.35),
      granularity,
      programDuration,
    });
    onUpdateConfig((prev) => ({
      ...prev,
      lyricLaneCount: built.length > 0 ? Math.max(1, prev.lyricLaneCount ?? 1) : 0,
      lyrics: built,
    }));
    if (built[0]) {
      onSelectSegment(built[0].id, false);
    }
    setAppliedFlash(true);
    setTimeout(() => setAppliedFlash(false), 1200);
    setSubTab('cards');
  };

  const handleAddSentence = () => {
    const lastEnd =
      orderedLyrics.length > 0
        ? Math.max(...orderedLyrics.map((s) => s.endTime)) + 0.1
        : Math.max(getCurrentTime(), config.activeBar.activateAt + 0.35);
    const created = createLyEdTextObject({
      rawText: 'Nhập câu lời mới tại đây',
      startTime: lastEnd,
      endTime: lastEnd + 3.0,
      laneIndex: 0,
      granularity,
      styleTemplate: orderedLyrics[0]?.style,
    });
    onUpdateConfig((prev) => ({
      ...prev,
      lyricLaneCount: Math.max(1, prev.lyricLaneCount ?? 1),
      lyrics: [...prev.lyrics, created],
    }));
    onSelectSegment(created.id, false);
    onSeek(created.startTime + 0.1);
  };

  const handleInlineLineTextChange = (seg: LyricTextObject, nextRaw: string) => {
    const subLines = nextRaw.replace(/\r\n/g, '\n').split('\n');
    onUpdateConfig((prev) => ({
      ...prev,
      lyrics: prev.lyrics.map((item) => {
        if (item.id !== seg.id) return item;
        const nextLines = subLines.map((rawSub, idx) => {
          const parsed = parsePhraseBracketLine(rawSub);
          const prevLn = item.lines[idx];
          const clean = parsed.cleanText || rawSub;
          const words = parsed.words.map((w, wIdx) => ({
            text: w.text,
            startTime:
              prevLn?.words[wIdx]?.text === w.text ? prevLn.words[wIdx]?.startTime ?? null : null,
            ...(w.phraseId
              ? { phraseId: w.phraseId }
              : prevLn?.words[wIdx]?.text === w.text && prevLn.words[wIdx]?.phraseId
                ? { phraseId: prevLn.words[wIdx]?.phraseId }
                : {}),
          }));
          return {
            id: prevLn?.id ?? `${item.id}-l${idx + 1}`,
            text: clean,
            spans:
              prevLn && prevLn.text === clean && prevLn.spans && prevLn.spans.length > 0
                ? prevLn.spans
                : clean
                  ? [{ text: clean }]
                  : [],
            words,
            revealMode: prevLn?.revealMode ?? (granularity === 'line' ? 'line-by-line' : 'word-by-word'),
            manualStartTime: prevLn?.manualStartTime ?? item.startTime,
            manualDuration: prevLn?.manualDuration ?? Math.max(0.5, item.endTime - item.startTime),
            entryDuration: prevLn?.entryDuration ?? 0.35,
            entryDirection: prevLn?.entryDirection ?? 'left',
            entryDistance: prevLn?.entryDistance ?? 22,
            exitDuration: prevLn?.exitDuration ?? 0.3,
          };
        });
        return syncSegmentStyleSpans({ ...item, lines: nextLines });
      }),
    }));
  };

  const handleTogglePhraseLink = (segId: string, lineIdx: number, leftWordIdx: number) => {
    onUpdateConfig((prev) => ({
      ...prev,
      lyrics: prev.lyrics.map((seg) =>
        seg.id === segId ? togglePhraseMergeAdjacentWords(seg, lineIdx, leftWordIdx) : seg
      ),
    }));
  };

  // Map segmentId -> its units in tapUnits for clean rendering
  const unitsBySegment = useMemo(() => {
    const map = new Map<string, TapBeatUnit[]>();
    for (const u of tapUnits) {
      const list = map.get(u.segmentId);
      if (list) list.push(u);
      else map.set(u.segmentId, [u]);
    }
    return map;
  }, [tapUnits]);

  return (
    <aside
      id="lyed-left-panel"
      className="w-full shrink-0 bg-[#16161A] flex flex-col min-h-0 h-full select-none"
    >
      {/* Top Tap-Sync Mode Controller */}
      <div className="p-3 border-b border-white/[0.08] bg-[#16161A] space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Mic2
              className={`w-3.5 h-3.5 shrink-0 ${isTapSyncActive ? 'text-[#FF453A]' : 'text-[#0A84FF]'}`}
              strokeWidth={1.85}
            />
            <span className="text-[12px] font-semibold tracking-[-0.015em] text-white truncate">
              Tap-Sync lời nhạc
            </span>
          </div>
          <span className="text-[10.5px] font-mono tabular-nums text-[rgba(235,235,245,0.55)] shrink-0">
            {tapUnits.filter((u) => u.startTime !== null).length}/{tapUnits.length} nhịp
          </span>
        </div>

        {/* Timing Granularity Selector (Word DEFAULT | Phrase | Line) */}
        <SegmentedControl<LyricTimingGranularity>
          ariaLabel="Độ chia nhịp Tap-Sync"
          fullWidth
          size="xs"
          value={granularity}
          onChange={onGranularityChange}
          options={[
            { value: 'word', label: 'Theo từ' },
            { value: 'phrase', label: 'Cụm từ' },
            { value: 'line', label: 'Theo câu' },
          ]}
        />

        {/* Explicit Tap-Sync Mode Toggle Button (36px Primary CTA) */}
        <button
          id="lyed-toggle-tapsync-btn"
          type="button"
          onClick={onToggleTapSync}
          disabled={tapUnits.length === 0}
          className={`w-full h-9 rounded-[8px] font-semibold text-[12px] tracking-[-0.01em] flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-40 transition-all duration-150 ${
            isTapSyncActive
              ? 'bg-[#FF453A] hover:bg-[#FF5A52] text-white shadow-[0_4px_14px_rgba(255,69,58,0.34),inset_0_1px_0_rgba(255,255,255,0.22)]'
              : 'bg-[#0A84FF] hover:bg-[#2094FF] text-white shadow-[0_3px_12px_rgba(10,132,255,0.30),inset_0_1px_0_rgba(255,255,255,0.20)]'
          }`}
        >
          {isTapSyncActive ? (
            <>
              <Square className="w-3.5 h-3.5 fill-current" strokeWidth={1.85} />
              <span>Dừng Tap-Sync (Esc)</span>
            </>
          ) : (
            <>
              <Mic2 className="w-3.5 h-3.5" strokeWidth={1.85} />
              <span>Bắt đầu Tap-Sync</span>
            </>
          )}
        </button>

        {/* Active Tap-Sync Live Guide Card */}
        {isTapSyncActive && (
          <div className="rounded-[12px] bg-[#1F1F24] border border-[#FF453A]/40 p-2.5 space-y-2 shadow-apple-card animate-apple-pop">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] uppercase tracking-[0.04em] font-semibold text-[#FF6961]">
                Nhịp tiếp theo [Space]
              </span>
              <span className="text-[10px] font-mono tabular-nums text-white/60">
                #{Math.min(tapCursor + 1, Math.max(1, tapUnits.length))} / {tapUnits.length}
              </span>
            </div>

            <button
              type="button"
              onClick={onTapNow}
              className="w-full py-2 px-2.5 rounded-[8px] bg-[#0A84FF]/18 hover:bg-[#0A84FF]/28 border border-[#0A84FF]/60 text-left transition-colors"
            >
              <div className="text-[13px] font-semibold text-white truncate">
                {activeUnit ? `"${activeUnit.label}"` : 'Đã chấm hết toàn bộ nhịp ✓'}
              </div>
              <div className="text-[10px] text-[rgba(235,235,245,0.62)] mt-0.5">
                Space lần 1 phát nhạc · Space chấm mốc · Enter chốt cuối câu
              </div>
            </button>

            <div className="grid grid-cols-3 gap-1">
              <button
                type="button"
                onClick={onEndLineEarly}
                title="Chốt sớm thời điểm kết thúc câu hiện tại (Enter)"
                className="h-7 rounded-[7px] bg-[#28282F] hover:bg-[#303039] border border-white/[0.08] text-[10.5px] text-white/90 flex items-center justify-center gap-1 active:scale-[0.96] transition-all"
              >
                <CornerDownLeft className="w-3 h-3 text-[#FF9F0A]" strokeWidth={1.75} />
                <span>Hết câu</span>
              </button>
              <button
                type="button"
                onClick={onUndoTap}
                title="Lùi lại 1 nhịp vừa chấm (Backspace)"
                className="h-7 rounded-[7px] bg-[#28282F] hover:bg-[#303039] border border-white/[0.08] text-[10.5px] text-white/90 flex items-center justify-center gap-1 active:scale-[0.96] transition-all"
              >
                <Undo2 className="w-3 h-3 text-[#0A84FF]" strokeWidth={1.75} />
                <span>Lùi 1</span>
              </button>
              <button
                type="button"
                onClick={onResetAllTaps}
                title="Xóa toàn bộ mốc thời gian đã chấm để gõ lại"
                className="h-7 rounded-[7px] bg-[#28282F] hover:bg-[#303039] border border-white/[0.08] text-[10.5px] text-[#FF453A] flex items-center justify-center gap-1 active:scale-[0.96] transition-all"
              >
                <RotateCcw className="w-3 h-3" strokeWidth={1.75} />
                <span>Đặt lại</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Mode Switcher: Line Cards vs Batch Line-First Input */}
      <div className="px-3 py-2 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <div className="flex-1 min-w-0">
          <SegmentedControl<LeftSubTab>
            ariaLabel="Chế độ nhập lời"
            fullWidth
            size="xs"
            value={subTab}
            onChange={setSubTab}
            options={[
              {
                value: 'cards',
                label: `Các câu (${orderedLyrics.length})`,
                icon: <ListMusic className="w-3 h-3" strokeWidth={1.75} />,
              },
              {
                value: 'batch',
                label: 'Nhập nhanh',
                icon: <FileText className="w-3 h-3" strokeWidth={1.75} />,
              },
            ]}
          />
        </div>
        {subTab === 'cards' && (
          <button
            id="lyed-add-sentence-btn"
            type="button"
            onClick={handleAddSentence}
            title="Thêm câu lời mới"
            className="h-[30px] px-2.5 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:scale-[0.96] border border-white/[0.08] text-[11px] font-medium text-white flex items-center gap-1 shrink-0 transition-all"
          >
            <Plus className="w-3 h-3 text-[#0A84FF]" strokeWidth={2} />
            <span>Câu</span>
          </button>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto apple-scroll p-3 space-y-2.5">
        {subTab === 'batch' ? (
          <div className="flex flex-col h-full gap-2.5">
            <div className="text-[11px] text-[rgba(235,235,245,0.62)] leading-relaxed">
              Mỗi dòng là <strong className="text-white/90">1 câu (1 clip Text)</strong>. Dùng{' '}
              <code className="px-1 py-0.5 rounded bg-white/[0.08] text-[#64D2FF] text-[10px]">
                [hai từ]
              </code>{' '}
              để gom cụm từ thành 1 nhịp Tap-Sync, hoặc{' '}
              <code className="px-1 py-0.5 rounded bg-white/[0.08] text-white/80 text-[10px]">
                \n
              </code>{' '}
              để tạo câu đa dòng.
            </div>

            <textarea
              id="lyed-batch-lyrics-textarea"
              value={batchDraft}
              onChange={(e) => setBatchDraft(e.target.value)}
              rows={13}
              placeholder={`Mùa thu mang giấc mơ quay về\n[Lá bay] theo gió xôn xao\nĐiều anh luôn giữ kín trong tim`}
              className="flex-1 min-h-[180px] w-full p-2.5 text-[12.5px] leading-relaxed apple-input resize-none"
            />

            <button
              id="lyed-apply-batch-btn"
              type="button"
              onClick={handleApplyBatchLyrics}
              className="w-full h-9 rounded-[8px] bg-[#0A84FF] hover:bg-[#2094FF] active:scale-[0.98] text-white font-semibold text-[12px] flex items-center justify-center gap-1.5 shadow-[0_3px_12px_rgba(10,132,255,0.28)] transition-all shrink-0"
            >
              <Check className="w-3.5 h-3.5" strokeWidth={2} />
              <span>
                {appliedFlash
                  ? 'Đã cập nhật các câu ✓'
                  : 'Áp dụng chia câu lên Timeline'}
              </span>
            </button>
          </div>
        ) : (
          <>
            {orderedLyrics.length === 0 ? (
              <div className="rounded-[12px] border border-dashed border-white/[0.12] bg-[#1F1F24]/50 p-5 text-center space-y-3">
                <div className="text-[12px] text-[rgba(235,235,245,0.65)]">
                  Chưa có câu lời nào. Nhập toàn bộ lời bài hát để chia câu tự động hoặc thêm từng câu.
                </div>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSubTab('batch')}
                    className="h-8 px-3 rounded-[8px] bg-[#0A84FF] hover:bg-[#2094FF] text-white text-[11.5px] font-medium transition-colors"
                  >
                    Nhập lời nhanh
                  </button>
                  <button
                    type="button"
                    onClick={handleAddSentence}
                    className="h-8 px-3 rounded-[8px] bg-[#28282F] hover:bg-[#32323B] border border-white/[0.08] text-white/90 text-[11.5px] font-medium transition-colors"
                  >
                    + Thêm 1 câu
                  </button>
                </div>
              </div>
            ) : (
              orderedLyrics.map((seg, idx) => {
                const isSelected = selectedSet.has(seg.id);
                const isPlayingNow = playingSegmentId === seg.id;
                const segUnits = unitsBySegment.get(seg.id) ?? [];
                const groupTone = getGroupBadgeTone(seg.groupId);
                const plainMultiLine = joinLinesToUnifiedSpans(seg.lines)
                  .map((s) => s.text)
                  .join('');

                return (
                  <div
                    key={seg.id}
                    onClick={(e) => {
                      onSelectSegment(seg.id, e.ctrlKey || e.metaKey);
                      if (!e.ctrlKey && !e.metaKey && !isTapSyncActive) {
                        onSeek(seg.startTime + 0.05);
                      }
                    }}
                    className={`rounded-[12px] border p-3 space-y-2 cursor-pointer transition-[background-color,border-color,box-shadow] duration-150 ${
                      isSelected
                        ? 'bg-[#202634] border-[#0A84FF]/75 border-l-[3px] border-l-[#0A84FF] ring-1 ring-[#0A84FF]/22 shadow-apple-card'
                        : isPlayingNow
                          ? 'bg-[#1D2520] border-[#30D158]/40 border-l-[3px] border-l-[#30D158]'
                          : 'bg-[#1F1F24] border-white/[0.08] hover:bg-[#25252C] hover:border-white/[0.15]'
                    }`}
                  >
                    {/* Card Header */}
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {isPlayingNow && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#30D158] shrink-0" />
                        )}
                        <span className="text-[10.5px] font-mono tabular-nums text-[rgba(235,235,245,0.50)]">
                          #{idx + 1}
                        </span>
                        <span className="text-[10px] font-mono tabular-nums px-1.5 py-[0.5px] rounded bg-white/[0.07] text-white/80">
                          L{(seg.laneIndex ?? 0) + 1}
                        </span>
                        {groupTone && (
                          <span
                            style={{
                              backgroundColor: groupTone.bg,
                              borderColor: groupTone.border,
                              color: groupTone.text,
                            }}
                            className="px-1.5 py-[0.5px] rounded-full border text-[9.5px] font-mono font-semibold flex items-center gap-0.5 shrink-0"
                          >
                            <Link2 className="w-2.5 h-2.5" strokeWidth={2} />
                            <span>{groupTone.shortLabel}</span>
                          </span>
                        )}
                        <span className="text-[10px] font-mono tabular-nums text-[rgba(235,235,245,0.55)] truncate">
                          {formatTimecode(seg.startTime)}–{formatTimecode(seg.endTime)}
                        </span>
                      </div>

                      <div
                        className="flex items-center gap-0.5 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => onDuplicateSegment(seg.id)}
                          title="Nhân bản câu (Ctrl+D)"
                          className="p-1 rounded hover:bg-white/[0.08] text-white/45 hover:text-white transition-colors"
                        >
                          <Copy className="w-3 h-3" strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSegment(seg.id)}
                          title="Xóa câu"
                          className="p-1 rounded hover:bg-white/[0.08] text-white/45 hover:text-[#FF453A] transition-colors"
                        >
                          <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>

                    {/* Inline editable sentence text (Shift+Enter adds sub-line inside this Text object) */}
                    <textarea
                      value={plainMultiLine}
                      rows={Math.min(3, Math.max(1, seg.lines.length))}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => handleInlineLineTextChange(seg, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          e.currentTarget.blur();
                        }
                      }}
                      placeholder="Nhập câu lời (Shift+Enter xuống dòng trong cùng câu)..."
                      className="w-full px-2 py-1.5 rounded-[7px] bg-[#141418] border border-white/[0.07] focus:border-[#0A84FF] text-[12px] text-white/95 leading-snug resize-none outline-none transition-colors"
                    />

                    {/* Interactive Word / Phrase / Line Beat Chips */}
                    {granularity === 'phrase' ? (
                      <div
                        className="space-y-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {seg.lines.map((ln, lIdx) => (
                          <div key={ln.id} className="flex flex-wrap items-center gap-1">
                            {ln.words.map((w, wIdx) => {
                              const nextW = ln.words[wIdx + 1];
                              const mergedRight = Boolean(w.phraseId && nextW?.phraseId === w.phraseId);
                              const matchUnit = segUnits.find(
                                (u) => u.lineIndex === lIdx && u.wordIndices.includes(wIdx)
                              );
                              const isTarget = matchUnit?.unitIndex === tapCursor;
                              return (
                                <React.Fragment key={`${ln.id}-w-${wIdx}`}>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (matchUnit) onJumpCursorToUnit(matchUnit.unitIndex);
                                      if (w.startTime !== null) onSeek(w.startTime);
                                    }}
                                    className={`px-1.5 py-0.5 rounded-[6px] border text-[10.5px] flex items-center gap-1 transition-all ${
                                      isTarget
                                        ? 'bg-[#0A84FF]/25 border-[#0A84FF] text-white ring-1 ring-[#0A84FF]/60'
                                        : w.startTime !== null
                                          ? 'bg-[#30D158]/14 border-[#30D158]/40 text-white'
                                          : w.phraseId
                                            ? 'bg-[#BF5AF2]/16 border-[#BF5AF2]/45 text-white/90'
                                            : 'bg-white/[0.04] border-white/[0.08] text-white/80 hover:bg-white/[0.08]'
                                    }`}
                                  >
                                    <span>{w.text}</span>
                                    {w.startTime !== null && (
                                      <span className="text-[9px] font-mono tabular-nums text-[#30D158]">
                                        {w.startTime.toFixed(2)}s
                                      </span>
                                    )}
                                  </button>
                                  {wIdx < ln.words.length - 1 && (
                                    <button
                                      type="button"
                                      onClick={() => handleTogglePhraseLink(seg.id, lIdx, wIdx)}
                                      title={
                                        mergedRight
                                          ? 'Tách cụm từ thành 2 nhịp riêng'
                                          : 'Gộp 2 từ kề nhau thành 1 cụm nhịp'
                                      }
                                      className={`w-4 h-4 rounded flex items-center justify-center transition-colors ${
                                        mergedRight
                                          ? 'bg-[#BF5AF2]/30 text-[#E5B3FE] hover:bg-[#FF453A]/30 hover:text-[#FF6961]'
                                          : 'text-white/30 hover:text-white hover:bg-white/[0.10]'
                                      }`}
                                    >
                                      {mergedRight ? (
                                        <Unlink2 className="w-2.5 h-2.5" strokeWidth={2} />
                                      ) : (
                                        <Link2 className="w-2.5 h-2.5" strokeWidth={2} />
                                      )}
                                    </button>
                                  )}
                                </React.Fragment>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div
                        className="flex flex-wrap gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {segUnits.map((u) => {
                          const isTarget = u.unitIndex === tapCursor;
                          return (
                            <button
                              key={`u-${u.unitIndex}`}
                              type="button"
                              onClick={() => {
                                onJumpCursorToUnit(u.unitIndex);
                                if (u.startTime !== null) onSeek(u.startTime);
                              }}
                              className={`px-1.5 py-0.5 rounded-[6px] border text-[10.5px] flex items-center gap-1 transition-all ${
                                isTarget
                                  ? 'bg-[#0A84FF]/25 border-[#0A84FF] text-white ring-1 ring-[#0A84FF]/60'
                                  : u.startTime !== null
                                    ? 'bg-[#30D158]/14 border-[#30D158]/40 text-white'
                                    : 'bg-white/[0.04] border-white/[0.08] text-white/80 hover:bg-white/[0.08]'
                              }`}
                            >
                              <span className="max-w-[140px] truncate">{u.label}</span>
                              {u.startTime !== null && (
                                <span className="text-[9px] font-mono tabular-nums text-[#30D158]">
                                  {u.startTime.toFixed(2)}s
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </>
        )}
      </div>
    </aside>
  );
}

export default React.memo(LyEdLyricsTapPanel);
