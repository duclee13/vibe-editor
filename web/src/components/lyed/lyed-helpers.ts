import {
  EntryDirection,
  LyricColorMode,
  LyricColorPreset,
  LyricLine,
  LyricSegment,
  LyricStyleConfig,
  LyricTextObject,
  LyricTimingGranularity,
  LyricWord,
  ProjectConfig,
  RevealMode,
  TextSpan,
  createDefaultLyricStyle,
  createLyEdTextObject,
  getProgramDuration,
  joinLinesToUnifiedSpans,
  parsePhraseBracketLine,
  resolveLyricColorPreset,
  splitUnifiedSpansToLines,
  syncSegmentStyleSpans,
  tokenizeWords,
} from '../../../../shared/schema';
import { clamp } from '../../../../shared/easing';

export interface LyEdColorPresetMeta {
  id: LyricColorPreset;
  label: string;
  shortDesc: string;
  swatchA: string;
  swatchB: string;
}

export const LYED_COLOR_PRESETS: LyEdColorPresetMeta[] = [
  {
    id: 'all-white',
    label: 'Trắng toàn bộ',
    shortDesc: 'Thuần trắng #FFFFFF',
    swatchA: '#FFFFFF',
    swatchB: '#E5E7EB',
  },
  {
    id: 'white-red-accent',
    label: 'Trắng + Nhấn Đỏ',
    shortDesc: 'Trắng kết hợp từ nhấn đỏ',
    swatchA: '#FFFFFF',
    swatchB: '#D93838',
  },
  {
    id: 'all-red',
    label: 'Đỏ toàn bộ',
    shortDesc: 'Toàn bộ câu màu nhấn',
    swatchA: '#D93838',
    swatchB: '#B91C1C',
  },
  {
    id: 'white-to-red',
    label: 'Chuyển Trắng → Đỏ',
    shortDesc: 'Đổi màu từng từ theo nhịp',
    swatchA: '#FFFFFF',
    swatchB: '#EF4444',
  },
];

export const LYED_SOLID_BG_SWATCHES: Array<{ hex: string; label: string }> = [
  { hex: '#FFFFFF', label: 'Trắng' },
  { hex: '#000000', label: 'Đen' },
  { hex: '#1C1C1E', label: 'Xám tối' },
];

export const LYED_DIRECTION_OPTIONS: Array<{
  value: EntryDirection;
  symbol: string;
  label: string;
}> = [
  { value: 'left', symbol: '→', label: 'Trái → Phải (mặc định)' },
  { value: 'right', symbol: '←', label: 'Phải → Trái' },
  { value: 'bottom', symbol: '↑', label: 'Dưới → Lên' },
  { value: 'top', symbol: '↓', label: 'Trên → Xuống' },
  { value: 'none', symbol: '•', label: 'Không trượt' },
];

/**
 * Deterministic subtle Apple-palette group accent color from `groupId`
 * so grouped clips share a consistent visual badge/bracket cue.
 */
const GROUP_BADGE_PALETTE = [
  { bg: 'rgba(10, 132, 255, 0.22)', border: '#0A84FF', text: '#64D2FF' },
  { bg: 'rgba(191, 90, 242, 0.22)', border: '#BF5AF2', text: '#E5B3FE' },
  { bg: 'rgba(48, 209, 88, 0.22)', border: '#30D158', text: '#7AEF99' },
  { bg: 'rgba(255, 159, 10, 0.22)', border: '#FF9F0A', text: '#FFD07A' },
  { bg: 'rgba(255, 55, 95, 0.22)', border: '#FF375F', text: '#FF8AA2' },
];

export function getGroupBadgeTone(groupId?: string | null): {
  bg: string;
  border: string;
  text: string;
  shortLabel: string;
} | null {
  if (!groupId) return null;
  let hash = 0;
  for (let i = 0; i < groupId.length; i++) {
    hash = (hash * 31 + groupId.charCodeAt(i)) >>> 0;
  }
  const tone = GROUP_BADGE_PALETTE[hash % GROUP_BADGE_PALETTE.length];
  const shortCode = ((hash % 9) + 1).toString();
  return { ...tone, shortLabel: `G${shortCode}` };
}

/**
 * Represents one ordered beat slot for `Tap-Sync` across all `LyricTextObject`s in LyEd:
 * - In `word` mode: 1 beat per word.
 * - In `phrase` mode: consecutive words sharing a `phraseId` collapse into 1 beat!
 * - In `line` mode: 1 beat per `LyricTextObject` (sentence).
 */
export interface TapBeatUnit {
  unitIndex: number;
  segmentId: string;
  segmentIndex: number;
  lineIndex: number;
  wordIndices: number[];
  label: string;
  startTime: number | null;
  isFirstInSegment: boolean;
  isLastInSegment: boolean;
}

export function buildTapBeatUnits(
  lyrics: LyricTextObject[],
  granularity: LyricTimingGranularity
): TapBeatUnit[] {
  const ordered = [...lyrics].sort(
    (a, b) => a.startTime - b.startTime || (a.laneIndex ?? 0) - (b.laneIndex ?? 0)
  );
  const units: TapBeatUnit[] = [];

  ordered.forEach((seg, segIdx) => {
    const segUnitsStart = units.length;

    if (granularity === 'line') {
      const firstLine = seg.lines[0];
      const allWordIndices = firstLine ? firstLine.words.map((_, i) => i) : [];
      const firstStamp =
        firstLine?.words.find((w) => w.startTime !== null && Number.isFinite(w.startTime))
          ?.startTime ?? null;
      const fullLabel = seg.lines.map((l) => l.text).join(' / ').trim() || `Câu #${segIdx + 1}`;
      units.push({
        unitIndex: units.length,
        segmentId: seg.id,
        segmentIndex: segIdx,
        lineIndex: 0,
        wordIndices: allWordIndices,
        label: fullLabel,
        startTime: firstStamp,
        isFirstInSegment: true,
        isLastInSegment: true,
      });
      return;
    }

    seg.lines.forEach((ln, lineIdx) => {
      const words = ln.words || [];
      let wIdx = 0;
      while (wIdx < words.length) {
        const cur = words[wIdx];
        if (granularity === 'phrase' && cur.phraseId) {
          const pid = cur.phraseId;
          const groupIndices = [wIdx];
          let nextIdx = wIdx + 1;
          while (nextIdx < words.length && words[nextIdx].phraseId === pid) {
            groupIndices.push(nextIdx);
            nextIdx += 1;
          }
          const label = groupIndices.map((idx) => words[idx].text).join(' ');
          const stamp =
            groupIndices
              .map((idx) => words[idx].startTime)
              .find((t) => t !== null && Number.isFinite(t)) ?? null;
          units.push({
            unitIndex: units.length,
            segmentId: seg.id,
            segmentIndex: segIdx,
            lineIndex: lineIdx,
            wordIndices: groupIndices,
            label,
            startTime: stamp,
            isFirstInSegment: false,
            isLastInSegment: false,
          });
          wIdx = nextIdx;
        } else {
          units.push({
            unitIndex: units.length,
            segmentId: seg.id,
            segmentIndex: segIdx,
            lineIndex: lineIdx,
            wordIndices: [wIdx],
            label: cur.text,
            startTime: cur.startTime ?? null,
            isFirstInSegment: false,
            isLastInSegment: false,
          });
          wIdx += 1;
        }
      }
    });

    if (units.length > segUnitsStart) {
      units[segUnitsStart].isFirstInSegment = true;
      units[units.length - 1].isLastInSegment = true;
    }
  });

  return units;
}

/**
 * Serializes existing `LyricTextObject[]` into editable line-first plain text,
 * rendering grouped phrase words with `[word1 word2]` syntax and multi-line objects with ` | ` or newline.
 */
export function serializeLyricsToBatchText(lyrics: LyricTextObject[]): string {
  const ordered = [...lyrics].sort(
    (a, b) => a.startTime - b.startTime || (a.laneIndex ?? 0) - (b.laneIndex ?? 0)
  );
  return ordered
    .map((seg) =>
      seg.lines
        .map((ln) => {
          const words = ln.words || [];
          if (words.length === 0) return ln.text;
          const parts: string[] = [];
          let i = 0;
          while (i < words.length) {
            const w = words[i];
            if (w.phraseId) {
              const pid = w.phraseId;
              const group = [w.text];
              let j = i + 1;
              while (j < words.length && words[j].phraseId === pid) {
                group.push(words[j].text);
                j += 1;
              }
              parts.push(group.length > 1 ? `[${group.join(' ')}]` : group[0]);
              i = j;
            } else {
              parts.push(w.text);
              i += 1;
            }
          }
          return parts.join(' ');
        })
        .join(' \\n ')
    )
    .join('\n');
}

/**
 * Parses line-first batch text (1 non-empty line = 1 `LyricTextObject` sentence clip;
 * `\n` literal or `Shift+Enter` inside a card creates multi-line objects; `[hai từ]` creates phrase beats)
 * while preserving existing timestamps & styles of unchanged lines!
 */
export function buildLineFirstObjectsFromText(
  rawText: string,
  prevLyrics: LyricTextObject[],
  options: {
    defaultStartSec: number;
    granularity: LyricTimingGranularity;
    programDuration: number;
  }
): LyricTextObject[] {
  const rawEntries = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (rawEntries.length === 0) return [];

  const sortedPrev = [...prevLyrics].sort(
    (a, b) => a.startTime - b.startTime || (a.laneIndex ?? 0) - (b.laneIndex ?? 0)
  );
  const templateStyle = sortedPrev[0]?.style;
  const templatePreset = sortedPrev[0] ? resolveLyricColorPreset(sortedPrev[0]) : 'all-white';
  const templateAccent = sortedPrev[0]?.accentColor || '#D93838';

  const baseStart = Math.max(0, options.defaultStartSec);
  const defaultSpan = clamp(
    (Math.max(4, options.programDuration - baseStart)) / Math.max(1, rawEntries.length),
    1.8,
    3.6
  );

  const stamp = Date.now().toString(36);

  return rawEntries.map((entry, idx) => {
    const subLinesRaw = entry.split(/\s*\\n\s*/);
    const prev = sortedPrev[idx];

    const fallbackStart = Number((baseStart + idx * defaultSpan).toFixed(3));
    const fallbackEnd = Number((fallbackStart + Math.max(1.2, defaultSpan - 0.12)).toFixed(3));

    if (prev) {
      const nextLines: LyricLine[] = subLinesRaw.map((rawSub, subIdx) => {
        const parsed = parsePhraseBracketLine(rawSub);
        const prevLn = prev.lines[subIdx];
        const clean = parsed.cleanText || rawSub.trim();
        const words: LyricWord[] = parsed.words.map((w, wIdx) => ({
          text: w.text,
          startTime:
            prevLn?.words[wIdx]?.text === w.text ? prevLn.words[wIdx]?.startTime ?? null : null,
          ...(w.phraseId
            ? { phraseId: w.phraseId }
            : prevLn?.words[wIdx]?.text === w.text && prevLn.words[wIdx]?.phraseId
              ? { phraseId: prevLn.words[wIdx]?.phraseId }
              : {}),
        }));
        const nextSpans: TextSpan[] =
          prevLn && prevLn.text === clean && prevLn.spans && prevLn.spans.length > 0
            ? prevLn.spans.map((sp) => ({ ...sp }))
            : clean
              ? [{ text: clean }]
              : [];

        return {
          id: prevLn?.id ?? `${prev.id}-l${subIdx + 1}`,
          text: clean,
          spans: nextSpans,
          words,
          revealMode:
            options.granularity === 'line'
              ? 'line-by-line'
              : prevLn?.revealMode ?? 'word-by-word',
          manualStartTime: prevLn?.manualStartTime ?? prev.startTime,
          manualDuration: prevLn?.manualDuration ?? Math.max(0.5, prev.endTime - prev.startTime),
          entryDuration: prevLn?.entryDuration ?? 0.35,
          entryDirection: prevLn?.entryDirection ?? 'left',
          entryDistance: prevLn?.entryDistance ?? 22,
          exitDuration: prevLn?.exitDuration ?? 0.3,
        };
      });

      return syncSegmentStyleSpans({
        ...prev,
        timingGranularity: options.granularity,
        lines: nextLines,
      });
    }

    return createLyEdTextObject({
      id: `lyr-${stamp}-${idx + 1}`,
      rawText: subLinesRaw.join('\n'),
      startTime: fallbackStart,
      endTime: fallbackEnd,
      laneIndex: 0,
      granularity: options.granularity,
      colorPreset: templatePreset,
      accentColor: templateAccent,
      styleTemplate: templateStyle,
    });
  });
}

/**
 * Merges word `wordIdx` and `wordIdx + 1` in a line into a single Phrase beat (shared `phraseId`),
 * or unmerges them if they already share the same `phraseId`.
 */
export function togglePhraseMergeAdjacentWords(
  segment: LyricTextObject,
  lineIdx: number,
  leftWordIdx: number
): LyricTextObject {
  const line = segment.lines[lineIdx];
  if (!line || leftWordIdx < 0 || leftWordIdx >= line.words.length - 1) return segment;

  const wA = line.words[leftWordIdx];
  const wB = line.words[leftWordIdx + 1];
  const nextWords = line.words.map((w) => ({ ...w }));

  if (wA.phraseId && wA.phraseId === wB.phraseId) {
    // Split phrase between leftWordIdx and leftWordIdx + 1
    const oldPid = wA.phraseId;
    const rightGroup: number[] = [];
    for (let i = leftWordIdx + 1; i < nextWords.length && nextWords[i].phraseId === oldPid; i++) {
      rightGroup.push(i);
    }
    const leftGroup: number[] = [];
    for (let i = leftWordIdx; i >= 0 && nextWords[i].phraseId === oldPid; i--) {
      leftGroup.push(i);
    }
    if (leftGroup.length <= 1) {
      for (const idx of leftGroup) delete nextWords[idx].phraseId;
    }
    if (rightGroup.length <= 1) {
      for (const idx of rightGroup) delete nextWords[idx].phraseId;
    } else {
      const splitPid = `ph-${Date.now().toString(36)}-${leftWordIdx}`;
      for (const idx of rightGroup) nextWords[idx].phraseId = splitPid;
    }
  } else {
    // Merge left & right (and any existing phrases attached to either side) into one shared phraseId
    const pid = wA.phraseId || wB.phraseId || `ph-${Date.now().toString(36)}-${leftWordIdx}`;
    const oldRightPid = wB.phraseId;
    nextWords[leftWordIdx].phraseId = pid;
    nextWords[leftWordIdx + 1].phraseId = pid;
    if (oldRightPid && oldRightPid !== pid) {
      for (let i = leftWordIdx + 2; i < nextWords.length; i++) {
        if (nextWords[i].phraseId === oldRightPid) {
          nextWords[i].phraseId = pid;
        }
      }
    }
    // Sync timestamp within merged phrase to the earliest non-null stamp
    const sharedStamp =
      nextWords[leftWordIdx].startTime ?? nextWords[leftWordIdx + 1].startTime ?? null;
    for (const w of nextWords) {
      if (w.phraseId === pid) {
        w.startTime = sharedStamp;
      }
    }
  }

  const nextLines = segment.lines.map((ln, idx) =>
    idx === lineIdx ? { ...ln, words: nextWords } : ln
  );
  return {
    ...segment,
    timingGranularity: 'phrase',
    lines: nextLines,
  };
}

/**
 * Stamps a Tap-Sync beat onto the target `TapBeatUnit` and updates line clip boundaries:
 * - First beat of a sentence sets `startTime = stampedTime` and auto-finalizes the PREVIOUS sentence's
 *   `endTime` cleanly (`Math.max(prev.startTime + 0.3, stampedTime - 0.04)`).
 * - Subsequent beats inside a sentence expand `endTime` if needed so words stay visible until line end.
 */
export function applyTapStampToLyrics(
  lyrics: LyricTextObject[],
  units: TapBeatUnit[],
  unitIdx: number,
  rawTimestampSec: number,
  granularity: LyricTimingGranularity,
  maxTimelineLimit: number
): LyricTextObject[] {
  const unit = units[unitIdx];
  if (!unit) return lyrics;
  const stamped = Number(clamp(rawTimestampSec, 0, Math.max(1, maxTimelineLimit)).toFixed(3));
  const prevUnit = unitIdx > 0 ? units[unitIdx - 1] : null;
  const prevSegmentIdToClose =
    unit.isFirstInSegment && prevUnit && prevUnit.segmentId !== unit.segmentId
      ? prevUnit.segmentId
      : null;

  return lyrics.map((seg) => {
    // Auto-finalize previous line's endTime when crossing a sentence boundary
    if (prevSegmentIdToClose && seg.id === prevSegmentIdToClose) {
      const lastStampedWord = seg.lines
        .flatMap((l) => l.words)
        .reduce(
          (mx, w) =>
            w.startTime !== null && Number.isFinite(w.startTime) ? Math.max(mx, w.startTime) : mx,
          seg.startTime
        );
      const nextEnd = Number(
        Math.max(seg.startTime + 0.35, lastStampedWord + 0.15, stamped - 0.04).toFixed(3)
      );
      return {
        ...seg,
        endTime: nextEnd,
        lineEndTime: nextEnd,
      };
    }

    if (seg.id !== unit.segmentId) return seg;

    const nextLines = seg.lines.map((ln, lIdx) => {
      if (lIdx !== unit.lineIndex) return ln;
      const wordIdxSet = new Set(unit.wordIndices);
      const nextWords = ln.words.map((w, wIdx) =>
        granularity === 'line'
          ? { ...w, startTime: wIdx === 0 ? stamped : null }
          : wordIdxSet.has(wIdx)
            ? { ...w, startTime: stamped }
            : w
      );
      return {
        ...ln,
        revealMode: (granularity === 'line' ? 'line-by-line' : 'word-by-word') as RevealMode,
        manualStartTime: unit.isFirstInSegment ? stamped : ln.manualStartTime,
        words: nextWords,
      };
    });

    const stampedValues = nextLines
      .flatMap((l) => l.words)
      .map((w) => w.startTime)
      .filter((t): t is number => t !== null && Number.isFinite(t));
    const minWordTime = stampedValues.length > 0 ? Math.min(...stampedValues) : stamped;
    const maxWordTime = stampedValues.length > 0 ? Math.max(...stampedValues) : stamped;

    const nextStart = unit.isFirstInSegment
      ? stamped
      : Number(Math.min(seg.startTime, minWordTime).toFixed(3));
    const minRequiredEnd = Number((maxWordTime + 0.85).toFixed(3));
    const nextEnd = Number(
      Math.max(nextStart + 0.45, seg.endTime < minRequiredEnd ? minRequiredEnd : seg.endTime).toFixed(3)
    );

    const style = createDefaultLyricStyle(seg.style, seg);
    const revealMode: RevealMode = granularity === 'line' ? 'line-by-line' : 'word-by-word';

    return {
      ...seg,
      startTime: nextStart,
      endTime: nextEnd,
      lineEndTime: nextEnd,
      timingGranularity: granularity,
      animation: {
        revealMode,
        direction: seg.animation?.direction ?? style.animIn.direction,
        fadeIn: seg.animation?.fadeIn ?? style.perWordInDuration,
        fadeOut: seg.animation?.fadeOut ?? style.totalOutDuration,
        easing: seg.animation?.easing ?? [0.16, 1, 0.3, 1],
      },
      lines: nextLines,
    };
  });
}

/**
 * Clears the stamped timestamp on `units[unitIdx]` (used when pressing `Backspace` in Tap-Sync).
 */
export function clearTapStampFromLyrics(
  lyrics: LyricTextObject[],
  units: TapBeatUnit[],
  unitIdx: number
): LyricTextObject[] {
  const unit = units[unitIdx];
  if (!unit) return lyrics;
  const wordIdxSet = new Set(unit.wordIndices);

  return lyrics.map((seg) => {
    if (seg.id !== unit.segmentId) return seg;
    return {
      ...seg,
      lines: seg.lines.map((ln, lIdx) =>
        lIdx !== unit.lineIndex
          ? ln
          : {
              ...ln,
              words: ln.words.map((w, wIdx) =>
                wordIdxSet.has(wIdx) ? { ...w, startTime: null } : w
              ),
            }
      ),
    };
  });
}

/**
 * Applies one of the 4 built-in Line Color Presets (or custom) cleanly to a `LyricTextObject`,
 * synchronizing `colorPreset`, `colorMode`, `accentColor`, and `style.color`.
 */
export function applyColorPresetToLyricObject(
  seg: LyricTextObject,
  preset: LyricColorPreset,
  customHex?: string
): LyricTextObject {
  const baseStyle = createDefaultLyricStyle(seg.style, seg);
  const accent =
    preset === 'custom'
      ? seg.accentColor || '#D93838'
      : customHex || seg.accentColor || '#D93838';

  let colorMode: LyricColorMode = 'white-all';
  let nextBaseColor: string | undefined = undefined;

  if (preset === 'all-white') {
    colorMode = 'white-all';
    nextBaseColor = undefined;
  } else if (preset === 'white-red-accent') {
    colorMode = 'white-accent';
    nextBaseColor = undefined;
  } else if (preset === 'all-red') {
    colorMode = 'accent-all';
    nextBaseColor = undefined;
  } else if (preset === 'white-to-red') {
    colorMode = 'white-to-accent';
    nextBaseColor = undefined;
  } else {
    colorMode = 'white-all';
    nextBaseColor = customHex || baseStyle.color || '#FFFFFF';
  }

  return {
    ...seg,
    colorPreset: preset,
    colorMode,
    accentColor: accent,
    style: {
      ...baseStyle,
      color: nextBaseColor,
    },
  };
}

/**
 * Computes the spanning [start, end] range of all Lyrics for the Main Workspace's single `"Text"` bar.
 */
export function computeLyricsBundleSpan(
  config: ProjectConfig
): { start: number; end: number; count: number; totalWords: number } {
  const list = config.lyrics || [];
  if (list.length === 0) {
    const t0 = Math.max(0, config.activeBar.activateAt || 0);
    const progDur = Math.max(t0 + 4, getProgramDuration(config));
    return { start: t0, end: progDur, count: 0, totalWords: 0 };
  }
  let minStart = Number.POSITIVE_INFINITY;
  let maxEnd = 0;
  let totalWords = 0;
  for (const seg of list) {
    if (Number.isFinite(seg.startTime)) minStart = Math.min(minStart, seg.startTime);
    if (Number.isFinite(seg.endTime)) maxEnd = Math.max(maxEnd, seg.endTime);
    for (const ln of seg.lines || []) {
      totalWords += ln.words?.length || tokenizeWords(ln.text).length;
    }
  }
  if (!Number.isFinite(minStart)) minStart = 0;
  return {
    start: Number(Math.max(0, minStart).toFixed(3)),
    end: Number(Math.max(minStart + 0.4, maxEnd).toFixed(3)),
    count: list.length,
    totalWords,
  };
}

/**
 * Updates a segment's unified spans & keeps `lines` and `styleSpans` 100% synchronized.
 */
export function updateSegmentWithUnifiedSpans(
  seg: LyricTextObject,
  nextUnifiedSpans: TextSpan[]
): LyricTextObject {
  const style = createDefaultLyricStyle(seg.style, seg);
  const nextLines = splitUnifiedSpansToLines(nextUnifiedSpans, seg.lines, seg.startTime, style);
  return syncSegmentStyleSpans({
    ...seg,
    lines: nextLines,
  });
}

/**
 * Finds code-point `[start, end)` ranges of every word inside a segment's unified text
 * so users can 1-click select a single word to apply per-word `styleSpans` overrides.
 */
export function computeWordCodePointRanges(
  seg: LyricTextObject
): Array<{ word: string; start: number; end: number; lineIndex: number }> {
  const fullText = joinLinesToUnifiedSpans(seg.lines).map((s) => s.text).join('');
  const chars = Array.from(fullText);
  const out: Array<{ word: string; start: number; end: number; lineIndex: number }> = [];
  let i = 0;
  let lineIndex = 0;
  while (i < chars.length) {
    if (chars[i] === '\n') {
      lineIndex += 1;
      i += 1;
      continue;
    }
    if (/\s/.test(chars[i])) {
      i += 1;
      continue;
    }
    const start = i;
    let word = '';
    while (i < chars.length && !/\s/.test(chars[i])) {
      word += chars[i];
      i += 1;
    }
    out.push({ word, start, end: i, lineIndex });
  }
  return out;
}
