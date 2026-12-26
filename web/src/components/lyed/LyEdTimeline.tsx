'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUp,
  ClipboardPaste,
  Copy,
  Files,
  Group,
  Link2,
  Lock,
  Maximize2,
  Music,
  Plus,
  Scissors,
  Trash2,
  Type,
  Ungroup,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  LyricSegment,
  ProjectConfig,
  TimelineMediaClip,
  computeTimelineLimit,
  createLyEdTextObject,
  getEffectiveBgmDuration,
  getLongestTimelineObjectEnd,
  getResolvedBgmClips,
} from '../../../../shared/schema';
import { clamp } from '../../../../shared/easing';
import { resolveLineWordTimestamps } from '../../../../shared/overlay-engine';
import {
  UnifiedGroupMoveItem,
  collectTimelineSnapTargets,
  expandSelectionKeysWithGroups,
  moveUnifiedClipGroup,
  sanitizeAllLyricLaneCollisions,
  snapIntervalEdges,
  snapSingleTimestamp,
  trimLyricSegmentLeft,
} from '../../../../shared/timeline-utils';
import { formatTimecode } from '@/lib/audio-utils';
import { toSelectionKey } from '@/lib/studio-types';
import AppleSlider from '../ui/AppleSlider';
import PanelSplitter from '../ui/PanelSplitter';
import { getGroupBadgeTone } from './lyed-helpers';

const LANE_ROW_HEIGHT = 42;
const HOLD_ARM_MS = 140;
const EASED_TRANSITION =
  'left 180ms cubic-bezier(0.22, 1, 0.36, 1), top 180ms cubic-bezier(0.22, 1, 0.36, 1), width 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease';

interface LyEdTimelineProps {
  config: ProjectConfig;
  initialTime: number;
  subscribeLiveTime: (listener: (timeSec: number) => void) => () => void;
  getCurrentTime: () => number;
  isPlaying: boolean;
  pxPerSec: number;
  onPxPerSecChange: (px: number) => void;
  timelineHeight: number;
  onTimelineHeightChange: (h: number) => void;
  waveformPeaks: number[];
  selectedSegmentIds: string[];
  onSelectSegment: (id: string, multi: boolean) => void;
  onClearSelection: () => void;
  onAddSentence: () => void;
  onGroupSelected: () => void;
  onUngroupSelected: () => void;
  onDeleteSelected: () => void;
  onSplitAtPlayhead: () => void;
  onTrimLeftAtPlayhead: () => void;
  onTrimRightAtPlayhead: () => void;
  onCopySelected: () => void;
  onPasteAtPlayhead: () => void;
  onDuplicateSelected: () => void;
  onAddLane: () => void;
  onReorderLayer: (fromLane: number, toLane: number) => void;
  onDeleteLayer: (laneIndex: number) => void;
  onSeek: (time: number, opts?: { scrubbing?: boolean }) => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

interface WordBeatTick {
  key: string;
  lineIndex: number;
  wordIndices: number[];
  label: string;
  timeSec: number;
  isExplicit: boolean;
  minTime: number;
  maxTime: number;
}

type DragTarget =
  | {
      kind: 'group-move';
      items: UnifiedGroupMoveItem[];
    }
  | {
      kind: 'edge-start' | 'edge-end';
      segmentId: string;
      origStart: number;
      origEnd: number;
      currentLane: number;
    }
  | {
      kind: 'word-tick';
      segmentId: string;
      lineIndex: number;
      wordIndices: number[];
      origTime: number;
      minTime: number;
      maxTime: number;
      hasMoved: boolean;
    };

interface ActiveDragState {
  target: DragTarget;
  armedClientX: number;
  armedClientY: number;
  deltaSec: number;
  deltaLane: number;
  previewStart?: number;
  previewEnd?: number;
  previewWordTime?: number;
}

function buildSegmentWordTicks(seg: LyricSegment): WordBeatTick[] {
  const ticks: WordBeatTick[] = [];
  const isPhrase = seg.timingGranularity === 'phrase';
  const clipDur = Math.max(0.3, seg.endTime - seg.startTime);

  seg.lines.forEach((ln, lineIndex) => {
    const rawWords = ln.words || [];
    if (rawWords.length === 0) return;

    const resolved = resolveLineWordTimestamps(ln);
    const localTicks: Array<{
      wordIndices: number[];
      label: string;
      timeSec: number;
      isExplicit: boolean;
    }> = [];

    let wIdx = 0;
    while (wIdx < rawWords.length) {
      const cur = rawWords[wIdx];
      if (isPhrase && cur.phraseId) {
        const pid = cur.phraseId;
        const indices = [wIdx];
        let next = wIdx + 1;
        while (next < rawWords.length && rawWords[next].phraseId === pid) {
          indices.push(next);
          next += 1;
        }
        const explicit = indices
          .map((idx) => rawWords[idx].startTime)
          .find((t) => t !== null && Number.isFinite(t));
        const fallbackT =
          seg.startTime + (wIdx / Math.max(1, rawWords.length)) * clipDur * 0.85;
        localTicks.push({
          wordIndices: indices,
          label: indices.map((idx) => rawWords[idx].text).join(' '),
          timeSec:
            explicit !== undefined && explicit !== null
              ? explicit
              : resolved[wIdx]?.startTime ?? fallbackT,
          isExplicit: explicit !== undefined && explicit !== null,
        });
        wIdx = next;
      } else {
        const explicit = cur.startTime;
        const isExp = explicit !== null && Number.isFinite(explicit);
        const fallbackT =
          seg.startTime + (wIdx / Math.max(1, rawWords.length)) * clipDur * 0.85;
        localTicks.push({
          wordIndices: [wIdx],
          label: cur.text,
          timeSec: isExp ? (explicit as number) : resolved[wIdx]?.startTime ?? fallbackT,
          isExplicit: isExp,
        });
        wIdx += 1;
      }
    }

    localTicks.forEach((tk, idx) => {
      const prevT = idx > 0 ? localTicks[idx - 1].timeSec : seg.startTime;
      const nextT = idx < localTicks.length - 1 ? localTicks[idx + 1].timeSec : seg.endTime - 0.04;
      ticks.push({
        key: `${seg.id}-${lineIndex}-${tk.wordIndices.join('_')}`,
        lineIndex,
        wordIndices: tk.wordIndices,
        label: tk.label,
        timeSec: clamp(tk.timeSec, seg.startTime, Math.max(seg.startTime, seg.endTime - 0.04)),
        isExplicit: tk.isExplicit,
        minTime: Math.max(seg.startTime, idx > 0 ? prevT + 0.02 : seg.startTime),
        maxTime: Math.min(
          Math.max(seg.startTime, seg.endTime - 0.04),
          idx < localTicks.length - 1 ? Math.max(seg.startTime, nextT - 0.02) : seg.endTime - 0.04
        ),
      });
    });
  });

  return ticks;
}

/**
 * Memoized static ruler ticks so playhead scrub/playback triggers ZERO ruler re-renders.
 */
const LyEdRulerTicks = React.memo(function LyEdRulerTicks({
  maxRulerSec,
  pxPerSec,
}: {
  maxRulerSec: number;
  pxPerSec: number;
}) {
  const rulerTicks = useMemo(() => {
    const step =
      pxPerSec >= 110 ? 0.5 : pxPerSec >= 48 ? 1 : pxPerSec >= 24 ? 2 : pxPerSec >= 14 ? 5 : 10;
    const list: Array<{ sec: number; major: boolean }> = [];
    for (let t = 0; t <= maxRulerSec; t += step) {
      const rounded = Number(t.toFixed(2));
      const major = step < 1 ? Math.abs(rounded % 1) < 1e-3 : true;
      list.push({ sec: rounded, major });
    }
    return list;
  }, [maxRulerSec, pxPerSec]);

  return (
    <>
      {rulerTicks.map((tick) => (
        <div
          key={tick.sec}
          style={{ left: `${tick.sec * pxPerSec}px` }}
          className="absolute top-0 bottom-0 flex flex-col justify-end pointer-events-none"
        >
          {tick.major && (
            <span className="text-[10px] font-mono tabular-nums text-[rgba(235,235,245,0.62)] pl-1 leading-none mb-0.5">
              {formatTimecode(tick.sec).slice(0, 5)}
            </span>
          )}
          <div className={`w-px ${tick.major ? 'h-2.5 bg-white/35' : 'h-1.5 bg-white/14'}`} />
        </div>
      ))}
    </>
  );
});

/**
 * Memoized static lane row dividers.
 */
const LyEdLaneBackgrounds = React.memo(function LyEdLaneBackgrounds({
  laneCount,
}: {
  laneCount: number;
}) {
  return (
    <>
      {Array.from({ length: laneCount }).map((_, idx) => (
        <div
          key={`lyed-row-bg-${idx}`}
          style={{ top: `${idx * LANE_ROW_HEIGHT}px`, height: `${LANE_ROW_HEIGHT}px` }}
          className="absolute inset-x-0 border-b border-white/[0.04] pointer-events-none"
        />
      ))}
    </>
  );
});

/**
 * Lightweight <canvas> BGM Reference Waveform:
 * - Scales 1:1 with `bgmDuration * pxPerSec` across the entire song duration (zero cutoff!)
 * - Replaces hundreds of DOM <div> bars with 1 single memoized canvas
 * - Crisp HiDPI rendering capped cleanly below browser canvas texture limits at all zoom levels
 */
const LyEdBgmWaveformCanvas = React.memo(function LyEdBgmWaveformCanvas({
  bgmClips,
  bgmSourceDuration,
  waveformPeaks,
  pxPerSec,
  trackPixelWidth,
}: {
  bgmClips: TimelineMediaClip[];
  bgmSourceDuration: number;
  waveformPeaks: number[];
  pxPerSec: number;
  trackPixelWidth: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const cssW = Math.max(1, Math.round(trackPixelWidth));
    const cssH = 32;
    const rawDpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    // Safely cap backing pixel width below 12288px so extreme zoom never blanks canvas
    const dpr = cssW * rawDpr > 12288 ? Math.max(0.5, 12288 / cssW) : rawDpr;
    const backingW = Math.max(1, Math.round(cssW * dpr));
    const backingH = Math.max(1, Math.round(cssH * dpr));

    if (canvas.width !== backingW || canvas.height !== backingH) {
      canvas.width = backingW;
      canvas.height = backingH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const peaks = waveformPeaks.length > 0 ? waveformPeaks : [0.25, 0.5, 0.35, 0.6];
    const peaksLen = peaks.length;

    const effectiveClips: TimelineMediaClip[] =
      bgmClips.length > 0
        ? bgmClips
        : bgmSourceDuration > 0.05
          ? [
              {
                id: 'bgm-fallback',
                timelineStart: 0,
                timelineEnd: bgmSourceDuration,
                sourceStart: 0,
                sourceEnd: bgmSourceDuration,
              },
            ]
          : [];

    const drawRoundedRect = (x: number, y: number, w: number, h: number, r: number) => {
      const rad = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rad, y);
      ctx.lineTo(x + w - rad, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
      ctx.lineTo(x + w, y + h - rad);
      ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
      ctx.lineTo(x + rad, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
      ctx.lineTo(x, y + rad);
      ctx.quadraticCurveTo(x, y, x + rad, y);
      ctx.closePath();
    };

    for (const clip of effectiveClips) {
      const x0 = clip.timelineStart * pxPerSec;
      const x1 = clip.timelineEnd * pxPerSec;
      const clipW = Math.max(6, x1 - x0);
      const boxTop = 3;
      const boxH = cssH - 6;

      // Subtle translucent blue capsule aligned 1:1 with clip timeline bounds
      drawRoundedRect(x0, boxTop, clipW, boxH, 5);
      ctx.fillStyle = 'rgba(10, 132, 255, 0.11)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(10, 132, 255, 0.28)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Resample waveform peaks evenly across the ENTIRE [x0..x1] pixel width
      const padX = 3;
      const innerX = x0 + padX;
      const innerW = Math.max(2, clipW - padX * 2);
      const baseY = boxTop + boxH - 2;
      const maxBarH = Math.max(4, boxH - 5);
      const barPitch = 3; // 2px crisp bar + 1px gap
      const barW = 2;
      const numBars = Math.max(1, Math.floor(innerW / barPitch));

      const totalBgmSrc = Math.max(0.1, bgmSourceDuration || clip.sourceEnd || 1);
      const srcSpan = Math.max(0.05, clip.sourceEnd - clip.sourceStart);

      ctx.save();
      drawRoundedRect(x0 + 1, boxTop + 1, Math.max(2, clipW - 2), Math.max(2, boxH - 2), 4);
      ctx.clip();

      for (let b = 0; b < numBars; b++) {
        const u0 = b / numBars;
        const u1 = (b + 1) / numBars;
        const srcFrac0 = clamp((clip.sourceStart + u0 * srcSpan) / totalBgmSrc, 0, 1);
        const srcFrac1 = clamp((clip.sourceStart + u1 * srcSpan) / totalBgmSrc, 0, 1);
        const idx0 = srcFrac0 * (peaksLen - 1);
        const idx1 = srcFrac1 * (peaksLen - 1);

        let peak = 0.15;
        if (Math.floor(idx1) > Math.floor(idx0)) {
          const lo = Math.max(0, Math.floor(idx0));
          const hi = Math.min(peaksLen - 1, Math.ceil(idx1));
          let localMax = 0;
          for (let k = lo; k <= hi; k++) {
            if (peaks[k] > localMax) localMax = peaks[k];
          }
          peak = localMax;
        } else {
          const lo = Math.max(0, Math.floor(idx0));
          const hi = Math.min(peaksLen - 1, lo + 1);
          const frac = idx0 - lo;
          peak = peaks[lo] * (1 - frac) + peaks[hi] * frac;
        }

        const barH = Math.max(2, Math.round(clamp(peak, 0.08, 1) * maxBarH));
        ctx.fillStyle =
          peak >= 0.72 ? 'rgba(90, 200, 250, 0.86)' : 'rgba(10, 132, 255, 0.52)';
        ctx.fillRect(innerX + b * barPitch, baseY - barH, barW, barH);
      }

      // Crisp end-of-clip duration watermark on the right edge if wide enough
      if (clipW >= 78) {
        const label = formatTimecode(clip.timelineEnd);
        ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillStyle = 'rgba(235, 235, 245, 0.58)';
        ctx.fillText(label, x1 - 5, boxTop + 2);
      }

      ctx.restore();
    }
  }, [bgmClips, bgmSourceDuration, pxPerSec, trackPixelWidth, waveformPeaks]);

  return (
    <canvas
      id="lyed-bgm-waveform-canvas"
      ref={canvasRef}
      style={{ width: `${trackPixelWidth}px`, height: '32px' }}
      className="block pointer-events-none"
    />
  );
});

function LyEdTimeline({
  config,
  initialTime,
  subscribeLiveTime,
  getCurrentTime,
  isPlaying,
  pxPerSec,
  onPxPerSecChange,
  timelineHeight,
  onTimelineHeightChange,
  waveformPeaks,
  selectedSegmentIds,
  onSelectSegment,
  onClearSelection,
  onAddSentence,
  onGroupSelected,
  onUngroupSelected,
  onDeleteSelected,
  onSplitAtPlayhead,
  onTrimLeftAtPlayhead,
  onTrimRightAtPlayhead,
  onCopySelected,
  onPasteAtPlayhead,
  onDuplicateSelected,
  onAddLane,
  onReorderLayer,
  onDeleteLayer,
  onSeek,
  onUpdateConfig,
}: LyEdTimelineProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const rulerScrollRef = useRef<HTMLDivElement | null>(null);
  const rulerInnerRef = useRef<HTMLDivElement | null>(null);
  const tracksAreaRef = useRef<HTMLDivElement | null>(null);
  const hScrollbarBarRef = useRef<HTMLDivElement | null>(null);
  const hScrollbarTrackRef = useRef<HTMLDivElement | null>(null);

  // Direct GPU-composited playhead & snap guide DOM refs (60fps, ZERO React re-renders!)
  const rulerPlayheadRef = useRef<HTMLDivElement | null>(null);
  const tracksPlayheadRef = useRef<HTMLDivElement | null>(null);
  const waveformPlayheadRef = useRef<HTMLDivElement | null>(null);
  const scrollbarPlayheadRef = useRef<HTMLDivElement | null>(null);
  const scrubSnapBadgeRef = useRef<HTMLDivElement | null>(null);
  const scrubSnapLineRef = useRef<HTMLDivElement | null>(null);

  const [isDraggingHScroll, setIsDraggingHScroll] = useState(false);
  const [snapGuideTime, setSnapGuideTime] = useState<number | null>(null);
  const [activeDrag, setActiveDrag] = useState<ActiveDragState | null>(null);
  const [scrollMetrics, setScrollMetrics] = useState({
    scrollLeft: 0,
    maxScroll: 0,
    viewportW: 600,
    contentW: 600,
    railWidth: 0,
  });

  const activeDragRef = useRef<ActiveDragState | null>(null);
  activeDragRef.current = activeDrag;

  const isScrubbingRef = useRef(false);
  const isDraggingHScrollRef = useRef(false);
  isDraggingHScrollRef.current = isDraggingHScroll;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const wasPlayingRef = useRef(false);
  const manualPanWhilePlayingRef = useRef(false);

  const scrubSessionRef = useRef<{
    pointerId: number;
    snapTargets: number[];
    latestClientX: number;
    altKey: boolean;
    lastTime: number;
    rafId: number | null;
  } | null>(null);

  const clipDragSessionRef = useRef<{
    pointerId: number;
    snapTargets: number[];
    latestClientX: number;
    latestClientY: number;
    altKey: boolean;
    rafId: number | null;
    pendingItems?: UnifiedGroupMoveItem[];
    downX: number;
    downY: number;
    holdTimer: ReturnType<typeof setTimeout> | null;
  } | null>(null);

  const hScrollDragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startScrollLeft: number;
    trackTravelPx: number;
    maxScroll: number;
    latestClientX: number;
    rafId: number | null;
  } | null>(null);

  const selectedSet = useMemo(() => new Set(selectedSegmentIds), [selectedSegmentIds]);
  const timelineLimit = useMemo(() => computeTimelineLimit(config), [config]);
  const lastObjectEnd = useMemo(() => getLongestTimelineObjectEnd(config), [config]);
  const bgmClips = useMemo(() => getResolvedBgmClips(config), [config]);
  const bgmTotalDuration = useMemo(() => {
    const maxClipEnd = bgmClips.reduce((m, c) => Math.max(m, c.timelineEnd), 0);
    return Math.max(maxClipEnd, getEffectiveBgmDuration(config.bgm), config.bgm.duration || 0);
  }, [bgmClips, config.bgm]);

  const laneCount = useMemo(() => {
    const maxSegLane = config.lyrics.reduce((m, s) => Math.max(m, s.laneIndex ?? 0), 0);
    return Math.max(1, config.lyricLaneCount ?? 1, maxSegLane + 1);
  }, [config.lyricLaneCount, config.lyrics]);

  const maxRulerSec = useMemo(
    () => Math.ceil(Math.max(timelineLimit, bgmTotalDuration)),
    [bgmTotalDuration, timelineLimit]
  );
  const trackPixelWidth = Math.max(560, Math.round(maxRulerSec * pxPerSec) + 96);

  // Precompute word ticks per segment ONLY when config.lyrics changes (never during playhead scrub!)
  const wordTicksBySegmentId = useMemo(() => {
    const map = new Map<string, WordBeatTick[]>();
    for (const seg of config.lyrics) {
      map.set(seg.id, buildSegmentWordTicks(seg));
    }
    return map;
  }, [config.lyrics]);

  const pxPerSecRef = useRef(pxPerSec);
  pxPerSecRef.current = pxPerSec;
  const trackPixelWidthRef = useRef(trackPixelWidth);
  trackPixelWidthRef.current = trackPixelWidth;
  const timelineLimitRef = useRef(timelineLimit);
  timelineLimitRef.current = timelineLimit;

  const canGroup = selectedSegmentIds.length >= 2;
  const canUngroup = useMemo(
    () => config.lyrics.some((s) => selectedSet.has(s.id) && Boolean(s.groupId)),
    [config.lyrics, selectedSet]
  );

  // Direct GPU-composited playhead positioning (zero layout thrash, zero CSS transition lag)
  const applyPlayheadDomPosition = useCallback((timeSec: number) => {
    const xPx = Math.max(0, timeSec) * pxPerSecRef.current;
    const transform = `translate3d(${xPx.toFixed(2)}px, 0, 0)`;
    if (rulerPlayheadRef.current) rulerPlayheadRef.current.style.transform = transform;
    if (tracksPlayheadRef.current) tracksPlayheadRef.current.style.transform = transform;
    if (waveformPlayheadRef.current) waveformPlayheadRef.current.style.transform = transform;
    if (scrollbarPlayheadRef.current) {
      const pct = clamp(xPx / Math.max(1, trackPixelWidthRef.current), 0, 1) * 100;
      scrollbarPlayheadRef.current.style.left = `${pct.toFixed(2)}%`;
    }
  }, []);

  const applyScrubSnapDom = useCallback((guideTime: number | null) => {
    const show = guideTime !== null;
    if (scrubSnapLineRef.current) {
      scrubSnapLineRef.current.style.display = show ? 'block' : 'none';
      if (show) {
        scrubSnapLineRef.current.style.transform = `translate3d(${(
          guideTime * pxPerSecRef.current
        ).toFixed(2)}px, 0, 0)`;
      }
    }
    if (scrubSnapBadgeRef.current) {
      scrubSnapBadgeRef.current.style.display = show ? 'block' : 'none';
      if (show) {
        scrubSnapBadgeRef.current.style.transform = `translate3d(${(
          guideTime * pxPerSecRef.current
        ).toFixed(2)}px, 0, 0) translateX(-50%)`;
        scrubSnapBadgeRef.current.textContent = `${guideTime.toFixed(2)}s`;
      }
    }
  }, []);

  const syncScrollMetrics = useCallback(() => {
    const sc = scrollContainerRef.current;
    if (!sc) return;
    const scrollLeft = sc.scrollLeft;
    if (rulerScrollRef.current && rulerScrollRef.current.scrollLeft !== scrollLeft) {
      rulerScrollRef.current.scrollLeft = scrollLeft;
    }
    const maxScroll = Math.max(0, sc.scrollWidth - sc.clientWidth);
    const viewportW = Math.max(
      120,
      rulerScrollRef.current?.clientWidth || Math.max(120, sc.clientWidth - 176)
    );
    const contentW = Math.max(viewportW, Math.max(trackPixelWidth, viewportW + maxScroll));
    const railWidth = hScrollbarTrackRef.current?.clientWidth ?? 0;

    setScrollMetrics((prev) => {
      if (
        Math.abs(prev.scrollLeft - scrollLeft) < 0.5 &&
        Math.abs(prev.maxScroll - maxScroll) < 0.5 &&
        Math.abs(prev.viewportW - viewportW) < 0.5 &&
        Math.abs(prev.contentW - contentW) < 0.5 &&
        Math.abs(prev.railWidth - railWidth) < 0.5
      ) {
        return prev;
      }
      return { scrollLeft, maxScroll, viewportW, contentW, railWidth };
    });
  }, [trackPixelWidth]);

  const applyHorizontalScroll = useCallback(
    (nextLeft: number) => {
      const sc = scrollContainerRef.current;
      if (!sc) return;
      const maxScroll = Math.max(0, sc.scrollWidth - sc.clientWidth);
      const clamped = clamp(nextLeft, 0, maxScroll);
      sc.scrollLeft = clamped;
      if (rulerScrollRef.current) {
        rulerScrollRef.current.scrollLeft = clamped;
      }
      syncScrollMetrics();
    },
    [syncScrollMetrics]
  );

  // Follow playhead smoothly ONLY while playing (direct inside 60fps time subscriber!)
  const followPlayheadIfPlaying = useCallback(
    (timeSec: number, isJustStarted: boolean) => {
      if (
        !isPlayingRef.current ||
        isScrubbingRef.current ||
        activeDragRef.current ||
        isDraggingHScrollRef.current ||
        manualPanWhilePlayingRef.current
      ) {
        return;
      }
      const container = scrollContainerRef.current;
      if (!container) return;
      const viewLeft = container.scrollLeft;
      const viewWidth = Math.max(
        120,
        rulerScrollRef.current?.clientWidth || container.clientWidth - 176
      );
      const maxScroll = Math.max(0, container.scrollWidth - container.clientWidth);
      if (maxScroll <= 0.5) return;
      const playheadPx = timeSec * pxPerSecRef.current;

      if (isJustStarted) {
        if (playheadPx < viewLeft + 4 || playheadPx > viewLeft + viewWidth - 24) {
          const leadIn = Math.min(72, Math.round(viewWidth * 0.18));
          applyHorizontalScroll(clamp(playheadPx - leadIn, 0, maxScroll));
        }
        return;
      }

      const rightMargin = Math.min(96, Math.max(40, Math.round(viewWidth * 0.18)));
      if (playheadPx >= viewLeft + viewWidth - rightMargin && viewLeft < maxScroll - 0.5) {
        applyHorizontalScroll(clamp(playheadPx - (viewWidth - rightMargin), 0, maxScroll));
      } else if (playheadPx < viewLeft) {
        applyHorizontalScroll(clamp(playheadPx - 24, 0, maxScroll));
      }
    },
    [applyHorizontalScroll]
  );

  // Reset playback-only follow flag whenever playback starts/stops
  useEffect(() => {
    if (!isPlaying) {
      wasPlayingRef.current = false;
      manualPanWhilePlayingRef.current = false;
      return;
    }
    const justStarted = !wasPlayingRef.current;
    wasPlayingRef.current = true;
    if (justStarted) {
      manualPanWhilePlayingRef.current = false;
      followPlayheadIfPlaying(getCurrentTime(), true);
    }
  }, [followPlayheadIfPlaying, getCurrentTime, isPlaying]);

  // Subscribe to 60fps imperative time ticks -> GPU translate3d playhead movement (ZERO React re-renders!)
  useEffect(() => {
    applyPlayheadDomPosition(getCurrentTime());
    return subscribeLiveTime((nextT) => {
      applyPlayheadDomPosition(nextT);
      if (isPlayingRef.current) {
        followPlayheadIfPlaying(nextT, false);
      }
    });
  }, [applyPlayheadDomPosition, followPlayheadIfPlaying, getCurrentTime, subscribeLiveTime]);

  // Re-sync playhead DOM position when zoom or track width changes
  useEffect(() => {
    applyPlayheadDomPosition(getCurrentTime());
  }, [applyPlayheadDomPosition, getCurrentTime, pxPerSec, trackPixelWidth]);

  useEffect(() => {
    const rafId = requestAnimationFrame(() => syncScrollMetrics());
    const ro =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => syncScrollMetrics()) : null;
    if (ro) {
      if (scrollContainerRef.current) ro.observe(scrollContainerRef.current);
      if (rulerScrollRef.current) ro.observe(rulerScrollRef.current);
      if (hScrollbarTrackRef.current) ro.observe(hScrollbarTrackRef.current);
    }
    window.addEventListener('resize', syncScrollMetrics);
    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', syncScrollMetrics);
    };
  }, [pxPerSec, trackPixelWidth, timelineLimit, timelineHeight, syncScrollMetrics]);

  // Smooth horizontal wheel pan (Shift+Wheel / trackpad deltaX)
  useEffect(() => {
    const sc = scrollContainerRef.current;
    const bar = hScrollbarBarRef.current;

    const onTracksWheel = (e: WheelEvent) => {
      if (!sc) return;
      if (Math.abs(e.deltaX) > 1.5 && isPlayingRef.current) {
        manualPanWhilePlayingRef.current = true;
      }
      if (e.shiftKey && Math.abs(e.deltaY) > 0 && Math.abs(e.deltaX) === 0) {
        e.preventDefault();
        if (isPlayingRef.current) manualPanWhilePlayingRef.current = true;
        applyHorizontalScroll(sc.scrollLeft + e.deltaY);
      }
    };

    const onBarWheel = (e: WheelEvent) => {
      if (!sc) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) > 0) {
        e.preventDefault();
        if (isPlayingRef.current) manualPanWhilePlayingRef.current = true;
        applyHorizontalScroll(sc.scrollLeft + delta);
      }
    };

    sc?.addEventListener('wheel', onTracksWheel, { passive: false });
    bar?.addEventListener('wheel', onBarWheel, { passive: false });
    return () => {
      sc?.removeEventListener('wheel', onTracksWheel);
      bar?.removeEventListener('wheel', onBarWheel);
    };
  }, [applyHorizontalScroll]);

  // Cleanup any pending RAFs / timers on unmount
  useEffect(() => {
    return () => {
      if (scrubSessionRef.current?.rafId != null) {
        cancelAnimationFrame(scrubSessionRef.current.rafId);
      }
      if (clipDragSessionRef.current?.rafId != null) {
        cancelAnimationFrame(clipDragSessionRef.current.rafId);
      }
      if (clipDragSessionRef.current?.holdTimer) {
        clearTimeout(clipDragSessionRef.current.holdTimer);
      }
      if (hScrollDragRef.current?.rafId != null) {
        cancelAnimationFrame(hScrollDragRef.current.rafId);
      }
    };
  }, []);

  const clientXToRawTime = useCallback((clientX: number): number => {
    const refEl = tracksAreaRef.current ?? rulerInnerRef.current;
    if (!refEl) return 0;
    const rect = refEl.getBoundingClientRect();
    return clamp((clientX - rect.left) / pxPerSecRef.current, 0, timelineLimitRef.current);
  }, []);

  // ================= POINTER-CAPTURED 60FPS PLAYHEAD SCRUB =================
  const beginPlayheadScrub = (e: React.PointerEvent<HTMLElement>, seekOnDown = true) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if unsupported
    }
    const snapTargets = collectTimelineSnapTargets(config);
    const raw = clientXToRawTime(e.clientX);
    const initialSnapped = seekOnDown
      ? snapSingleTimestamp({
          rawTime: raw,
          targets: snapTargets,
          pxPerSec: pxPerSecRef.current,
          thresholdPx: 8,
          disableSnap: e.altKey,
          minTime: 0,
          maxTime: timelineLimitRef.current,
        })
      : { time: getCurrentTime(), snapGuideTime: null };

    isScrubbingRef.current = true;
    scrubSessionRef.current = {
      pointerId: e.pointerId,
      snapTargets,
      latestClientX: e.clientX,
      altKey: e.altKey,
      lastTime: initialSnapped.time,
      rafId: null,
    };

    if (seekOnDown) {
      applyPlayheadDomPosition(initialSnapped.time);
      applyScrubSnapDom(initialSnapped.snapGuideTime);
      onSeek(initialSnapped.time, { scrubbing: true });
    }
  };

  const movePlayheadScrub = (e: React.PointerEvent<HTMLElement>) => {
    const sess = scrubSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    sess.latestClientX = e.clientX;
    sess.altKey = e.altKey;
    if (sess.rafId !== null) return;
    sess.rafId = requestAnimationFrame(() => {
      const cur = scrubSessionRef.current;
      if (!cur) return;
      cur.rafId = null;
      const raw = clientXToRawTime(cur.latestClientX);
      const snapped = snapSingleTimestamp({
        rawTime: raw,
        targets: cur.snapTargets,
        pxPerSec: pxPerSecRef.current,
        thresholdPx: 8,
        disableSnap: cur.altKey,
        minTime: 0,
        maxTime: timelineLimitRef.current,
      });
      cur.lastTime = snapped.time;
      applyPlayheadDomPosition(snapped.time);
      applyScrubSnapDom(snapped.snapGuideTime);
      onSeek(snapped.time, { scrubbing: true });
    });
  };

  const endPlayheadScrub = (e: React.PointerEvent<HTMLElement>) => {
    const sess = scrubSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    if (sess.rafId !== null) {
      cancelAnimationFrame(sess.rafId);
    }
    const finalTime = sess.lastTime;
    scrubSessionRef.current = null;
    isScrubbingRef.current = false;
    applyScrubSnapDom(null);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    onSeek(finalTime, { scrubbing: false });
  };

  // ================= POINTER-CAPTURED 60FPS CLIP / TRIM / WORD-TICK DRAG =================
  const flushClipDragMove = useCallback(() => {
    const sess = clipDragSessionRef.current;
    if (!sess) return;
    sess.rafId = null;
    const drag = activeDragRef.current;
    if (!drag) return;

    const rawDeltaSec = (sess.latestClientX - drag.armedClientX) / pxPerSecRef.current;
    const t = drag.target;

    if (t.kind === 'word-tick') {
      const nextWordTime = Number(
        clamp(t.origTime + rawDeltaSec, t.minTime, t.maxTime).toFixed(3)
      );
      const moved = Math.abs(sess.latestClientX - drag.armedClientX) > 3;
      setActiveDrag((prev) =>
        prev && prev.target.kind === 'word-tick'
          ? {
              ...prev,
              target: moved ? { ...prev.target, hasMoved: true } : prev.target,
              previewWordTime: nextWordTime,
            }
          : prev
      );
      return;
    }

    if (t.kind === 'group-move') {
      const minOrig = Math.min(...t.items.map((it) => it.origStart));
      const maxOrig = Math.max(...t.items.map((it) => it.origEnd));
      const span = Math.max(0.25, maxOrig - minOrig);
      const snapped = snapIntervalEdges({
        rawStart: minOrig + rawDeltaSec,
        duration: span,
        targets: sess.snapTargets,
        pxPerSec: pxPerSecRef.current,
        thresholdPx: 9,
        disableSnap: sess.altKey,
        maxLimit: timelineLimitRef.current,
      });
      const deltaSec = Number((snapped.startTime - minOrig).toFixed(3));
      const deltaLane = Math.round((sess.latestClientY - drag.armedClientY) / LANE_ROW_HEIGHT);
      setSnapGuideTime(snapped.snapGuideTime);
      setActiveDrag((prev) => (prev ? { ...prev, deltaSec, deltaLane } : null));
      return;
    }

    if (t.kind === 'edge-start' || t.kind === 'edge-end') {
      if (t.kind === 'edge-start') {
        const snapped = snapSingleTimestamp({
          rawTime: t.origStart + rawDeltaSec,
          targets: sess.snapTargets,
          pxPerSec: pxPerSecRef.current,
          thresholdPx: 9,
          disableSnap: sess.altKey,
          minTime: 0,
          maxTime: Math.max(0, t.origEnd - 0.25),
        });
        setSnapGuideTime(snapped.snapGuideTime);
        setActiveDrag((prev) =>
          prev
            ? { ...prev, previewStart: Number(snapped.time.toFixed(3)), previewEnd: t.origEnd }
            : null
        );
      } else {
        const snapped = snapSingleTimestamp({
          rawTime: t.origEnd + rawDeltaSec,
          targets: sess.snapTargets,
          pxPerSec: pxPerSecRef.current,
          thresholdPx: 9,
          disableSnap: sess.altKey,
          minTime: Math.min(timelineLimitRef.current, t.origStart + 0.25),
          maxTime: timelineLimitRef.current,
        });
        setSnapGuideTime(snapped.snapGuideTime);
        setActiveDrag((prev) =>
          prev
            ? { ...prev, previewStart: t.origStart, previewEnd: Number(snapped.time.toFixed(3)) }
            : null
        );
      }
    }
  }, []);

  const commitActiveClipDrag = useCallback(() => {
    const snap = activeDragRef.current;
    setSnapGuideTime(null);
    setActiveDrag(null);
    if (!snap) return;

    if (snap.target.kind === 'word-tick') {
      const wt = snap.target;
      const finalTime = snap.previewWordTime ?? wt.origTime;
      if (!wt.hasMoved) {
        onSeek(wt.origTime);
        return;
      }
      const wordIdxSet = new Set(wt.wordIndices);
      onUpdateConfig((prev) => ({
        ...prev,
        lyrics: prev.lyrics.map((seg) => {
          if (seg.id !== wt.segmentId) return seg;
          return {
            ...seg,
            lines: seg.lines.map((ln, lIdx) =>
              lIdx !== wt.lineIndex
                ? ln
                : {
                    ...ln,
                    words: ln.words.map((w, wIdx) =>
                      wordIdxSet.has(wIdx) ? { ...w, startTime: finalTime } : w
                    ),
                  }
            ),
          };
        }),
      }));
      return;
    }

    if (snap.target.kind === 'group-move') {
      if (Math.abs(snap.deltaSec) > 1e-4 || snap.deltaLane !== 0) {
        onUpdateConfig((prev) =>
          moveUnifiedClipGroup(
            prev,
            snap.target.kind === 'group-move' ? snap.target.items : [],
            snap.deltaSec,
            snap.deltaLane,
            timelineLimitRef.current
          )
        );
      }
      return;
    }

    if (snap.target.kind === 'edge-start' || snap.target.kind === 'edge-end') {
      const et = snap.target;
      const limit = timelineLimitRef.current;
      onUpdateConfig((prev) => {
        const updated = prev.lyrics.map((seg) => {
          if (seg.id !== et.segmentId) return seg;
          if (et.kind === 'edge-start') {
            const nextStart = clamp(
              snap.previewStart ?? et.origStart,
              0,
              Math.max(0, et.origEnd - 0.25)
            );
            return {
              ...trimLyricSegmentLeft(seg, Number(nextStart.toFixed(3))),
              laneIndex: et.currentLane,
            };
          }
          const nextEnd = Number(
            clamp(
              snap.previewEnd ?? et.origEnd,
              Math.min(limit, et.origStart + 0.25),
              limit
            ).toFixed(3)
          );
          return {
            ...seg,
            endTime: nextEnd,
            lineEndTime: nextEnd,
            laneIndex: et.currentLane,
          };
        });
        const sanitized = sanitizeAllLyricLaneCollisions(updated, {
          priorityIds: new Set([et.segmentId]),
          compactEmptyLanes: true,
          minLaneCount: prev.lyricLaneCount ?? 1,
        });
        return {
          ...prev,
          lyricLaneCount: sanitized.laneCount,
          lyrics: sanitized.lyrics,
        };
      });
    }
  }, [onSeek, onUpdateConfig]);

  const clearClipDragSession = useCallback(() => {
    const sess = clipDragSessionRef.current;
    if (sess) {
      if (sess.holdTimer) clearTimeout(sess.holdTimer);
      if (sess.rafId !== null) cancelAnimationFrame(sess.rafId);
      clipDragSessionRef.current = null;
    }
  }, []);

  const handleCapturedDragMove = (e: React.PointerEvent<HTMLElement>) => {
    const sess = clipDragSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    sess.latestClientX = e.clientX;
    sess.latestClientY = e.clientY;
    sess.altKey = e.altKey;

    // Upgrade armed press-and-hold body drag immediately once pointer moves > 4px
    if (!activeDragRef.current && sess.pendingItems) {
      if (Math.hypot(e.clientX - sess.downX, e.clientY - sess.downY) > 4) {
        if (sess.holdTimer) {
          clearTimeout(sess.holdTimer);
          sess.holdTimer = null;
        }
        const nextDrag: ActiveDragState = {
          target: { kind: 'group-move', items: sess.pendingItems },
          armedClientX: sess.downX,
          armedClientY: sess.downY,
          deltaSec: 0,
          deltaLane: 0,
        };
        activeDragRef.current = nextDrag;
        setActiveDrag(nextDrag);
        sess.pendingItems = undefined;
      } else {
        return;
      }
    }

    if (!activeDragRef.current) return;
    if (sess.rafId === null) {
      sess.rafId = requestAnimationFrame(flushClipDragMove);
    }
  };

  const handleCapturedDragEnd = (e: React.PointerEvent<HTMLElement>) => {
    const sess = clipDragSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    clearClipDragSession();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    if (activeDragRef.current) {
      commitActiveClipDrag();
    }
  };

  const handleClipBodyPointerDown = (e: React.PointerEvent<HTMLDivElement>, seg: LyricSegment) => {
    e.stopPropagation();
    clearClipDragSession();
    const isMulti = e.ctrlKey || e.metaKey;
    if (e.button === 0 && isMulti) {
      onSelectSegment(seg.id, true);
      return;
    }
    if (e.button !== 0 && e.button !== 2) return;
    if (e.button === 2) e.preventDefault();

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    const segKey = toSelectionKey('lyric', seg.id);
    const alreadyMulti = selectedSet.has(seg.id) && selectedSegmentIds.length > 1;
    const rawKeys = alreadyMulti
      ? selectedSegmentIds.map((id) => toSelectionKey('lyric', id))
      : [segKey];
    const expandedKeys = expandSelectionKeysWithGroups(config, rawKeys);

    if (!alreadyMulti) {
      onSelectSegment(seg.id, false);
    }

    const byId = new Map(config.lyrics.map((s) => [s.id, s]));
    const items: UnifiedGroupMoveItem[] = [];
    for (const k of expandedKeys) {
      if (!k.startsWith('lyric:')) continue;
      const found = byId.get(k.slice(6));
      if (!found) continue;
      items.push({
        kind: 'lyric',
        id: found.id,
        origStart: found.startTime,
        origEnd: found.endTime,
        origLane: found.laneIndex ?? 0,
      });
    }
    if (items.length === 0) {
      items.push({
        kind: 'lyric',
        id: seg.id,
        origStart: seg.startTime,
        origEnd: seg.endTime,
        origLane: seg.laneIndex ?? 0,
      });
    }

    const exclIds = new Set(items.map((it) => it.id));
    const snapTargets = collectTimelineSnapTargets(config, {
      excludeSegmentIds: exclIds,
      includePlayheadTime: getCurrentTime(),
    });

    if (e.button === 2) {
      const nextDrag: ActiveDragState = {
        target: { kind: 'group-move', items },
        armedClientX: e.clientX,
        armedClientY: e.clientY,
        deltaSec: 0,
        deltaLane: 0,
      };
      activeDragRef.current = nextDrag;
      setActiveDrag(nextDrag);
      clipDragSessionRef.current = {
        pointerId: e.pointerId,
        snapTargets,
        latestClientX: e.clientX,
        latestClientY: e.clientY,
        altKey: e.altKey,
        rafId: null,
        downX: e.clientX,
        downY: e.clientY,
        holdTimer: null,
      };
      return;
    }

    const holdTimer = setTimeout(() => {
      const cur = clipDragSessionRef.current;
      if (!cur || !cur.pendingItems) return;
      const nextDrag: ActiveDragState = {
        target: { kind: 'group-move', items: cur.pendingItems },
        armedClientX: cur.downX,
        armedClientY: cur.downY,
        deltaSec: 0,
        deltaLane: 0,
      };
      activeDragRef.current = nextDrag;
      setActiveDrag(nextDrag);
      cur.pendingItems = undefined;
      cur.holdTimer = null;
    }, HOLD_ARM_MS);

    clipDragSessionRef.current = {
      pointerId: e.pointerId,
      snapTargets,
      latestClientX: e.clientX,
      latestClientY: e.clientY,
      altKey: e.altKey,
      rafId: null,
      pendingItems: items,
      downX: e.clientX,
      downY: e.clientY,
      holdTimer,
    };
  };

  const handleEdgePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    kind: 'edge-start' | 'edge-end',
    seg: LyricSegment
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    clearClipDragSession();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    onSelectSegment(seg.id, false);
    const snapTargets = collectTimelineSnapTargets(config, {
      excludeSegmentIds: seg.id,
      includePlayheadTime: getCurrentTime(),
    });
    const nextDrag: ActiveDragState = {
      target: {
        kind,
        segmentId: seg.id,
        origStart: seg.startTime,
        origEnd: seg.endTime,
        currentLane: seg.laneIndex ?? 0,
      },
      armedClientX: e.clientX,
      armedClientY: e.clientY,
      deltaSec: 0,
      deltaLane: 0,
      previewStart: seg.startTime,
      previewEnd: seg.endTime,
    };
    activeDragRef.current = nextDrag;
    setActiveDrag(nextDrag);
    clipDragSessionRef.current = {
      pointerId: e.pointerId,
      snapTargets,
      latestClientX: e.clientX,
      latestClientY: e.clientY,
      altKey: e.altKey,
      rafId: null,
      downX: e.clientX,
      downY: e.clientY,
      holdTimer: null,
    };
  };

  const handleWordTickPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    seg: LyricSegment,
    tick: WordBeatTick
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    clearClipDragSession();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    onSelectSegment(seg.id, false);
    const nextDrag: ActiveDragState = {
      target: {
        kind: 'word-tick',
        segmentId: seg.id,
        lineIndex: tick.lineIndex,
        wordIndices: tick.wordIndices,
        origTime: tick.timeSec,
        minTime: tick.minTime,
        maxTime: tick.maxTime,
        hasMoved: false,
      },
      armedClientX: e.clientX,
      armedClientY: e.clientY,
      deltaSec: 0,
      deltaLane: 0,
      previewWordTime: tick.timeSec,
    };
    activeDragRef.current = nextDrag;
    setActiveDrag(nextDrag);
    clipDragSessionRef.current = {
      pointerId: e.pointerId,
      snapTargets: [],
      latestClientX: e.clientX,
      latestClientY: e.clientY,
      altKey: e.altKey,
      rafId: null,
      downX: e.clientX,
      downY: e.clientY,
      holdTimer: null,
    };
  };

  // ================= POINTER-CAPTURED HORIZONTAL SCROLLBAR & RESIZER =================
  const handleHThumbDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (isPlayingRef.current) manualPanWhilePlayingRef.current = true;
    const sc = scrollContainerRef.current;
    const rail = hScrollbarTrackRef.current;
    if (!sc || !rail) return;
    const maxScroll = Math.max(0, sc.scrollWidth - sc.clientWidth);
    if (maxScroll <= 1) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const railW = rail.clientWidth;
    const viewportW = Math.max(
      120,
      rulerScrollRef.current?.clientWidth || Math.max(120, sc.clientWidth - 176)
    );
    const contentW = Math.max(viewportW, Math.max(trackPixelWidth, viewportW + maxScroll));
    const ratio = clamp(viewportW / Math.max(1, contentW), 0.05, 1);
    const thumbW = clamp(Math.round(railW * ratio), 36, Math.max(36, railW - 4));
    hScrollDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startScrollLeft: sc.scrollLeft,
      trackTravelPx: Math.max(1, railW - thumbW),
      maxScroll,
      latestClientX: e.clientX,
      rafId: null,
    };
    setIsDraggingHScroll(true);
  };

  const handleHTrackDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (isPlayingRef.current) manualPanWhilePlayingRef.current = true;
    const sc = scrollContainerRef.current;
    const rail = hScrollbarTrackRef.current;
    if (!sc || !rail) return;
    const maxScroll = Math.max(0, sc.scrollWidth - sc.clientWidth);
    if (maxScroll <= 1) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const rect = rail.getBoundingClientRect();
    const viewportW = Math.max(
      120,
      rulerScrollRef.current?.clientWidth || Math.max(120, sc.clientWidth - 176)
    );
    const contentW = Math.max(viewportW, Math.max(trackPixelWidth, viewportW + maxScroll));
    const ratio = clamp(viewportW / Math.max(1, contentW), 0.05, 1);
    const thumbW = clamp(Math.round(rect.width * ratio), 36, Math.max(36, rect.width - 4));
    const travelPx = Math.max(1, rect.width - thumbW);
    const desiredLeft = clamp(e.clientX - rect.left - thumbW / 2, 0, travelPx);
    const nextScrollLeft = (desiredLeft / travelPx) * maxScroll;
    applyHorizontalScroll(nextScrollLeft);
    hScrollDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startScrollLeft: nextScrollLeft,
      trackTravelPx: travelPx,
      maxScroll,
      latestClientX: e.clientX,
      rafId: null,
    };
    setIsDraggingHScroll(true);
  };

  const handleHScrollMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = hScrollDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    drag.latestClientX = e.clientX;
    if (drag.rafId !== null) return;
    drag.rafId = requestAnimationFrame(() => {
      const cur = hScrollDragRef.current;
      if (!cur) return;
      cur.rafId = null;
      if (cur.trackTravelPx <= 0 || cur.maxScroll <= 0) return;
      const dx = cur.latestClientX - cur.startClientX;
      applyHorizontalScroll(cur.startScrollLeft + (dx / cur.trackTravelPx) * cur.maxScroll);
    });
  };

  const handleHScrollEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = hScrollDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (drag.rafId !== null) cancelAnimationFrame(drag.rafId);
    hScrollDragRef.current = null;
    setIsDraggingHScroll(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  };

  const fitZoom = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const usableW = Math.max(240, el.clientWidth - 180);
    const fitSpan = Math.max(6, Math.max(lastObjectEnd, bgmTotalDuration) + 1.5);
    onPxPerSecChange(clamp(Math.floor(usableW / fitSpan), 14, 220));
  };

  // Horizontal scrollbar geometry
  const canHScroll = scrollMetrics.maxScroll > 1;
  const hVisibleRatio = canHScroll
    ? clamp(scrollMetrics.viewportW / Math.max(1, scrollMetrics.contentW), 0.05, 1)
    : 1;
  const hRailWidth = scrollMetrics.railWidth;
  const hThumbWidthPx =
    hRailWidth > 0
      ? canHScroll
        ? clamp(Math.round(hRailWidth * hVisibleRatio), 36, Math.max(36, hRailWidth - 4))
        : hRailWidth
      : 0;
  const hThumbTravelPx = Math.max(0, hRailWidth - hThumbWidthPx);
  const hScrollProgress = canHScroll
    ? clamp(scrollMetrics.scrollLeft / scrollMetrics.maxScroll, 0, 1)
    : 0;
  const hThumbLeftPx = Math.round(hScrollProgress * hThumbTravelPx);
  const visibleStartSec = clamp(scrollMetrics.scrollLeft / pxPerSec, 0, timelineLimit);
  const visibleEndSec = clamp(
    (scrollMetrics.scrollLeft + scrollMetrics.viewportW) / pxPerSec,
    0,
    timelineLimit
  );

  const initialPlayheadPx = Math.max(0, initialTime) * pxPerSec;
  const initialPlayheadTransform = `translate3d(${initialPlayheadPx.toFixed(2)}px, 0, 0)`;
  const initialRailPct = clamp(initialPlayheadPx / Math.max(1, trackPixelWidth), 0, 1) * 100;

  const hasSelection = selectedSegmentIds.length > 0;
  const hasAnyLyrics = config.lyrics.length > 0;

  const handleQuickAddOnLane = (laneIdx: number) => {
    const start = Number(Math.max(0, getCurrentTime()).toFixed(2));
    const created = createLyEdTextObject({
      rawText: 'Câu lời mới',
      startTime: start,
      endTime: start + 2.8,
      laneIndex: laneIdx,
    });
    onUpdateConfig((prev) => {
      const sanitized = sanitizeAllLyricLaneCollisions([...prev.lyrics, created], {
        priorityIds: new Set([created.id]),
        compactEmptyLanes: true,
        minLaneCount: Math.max(1, prev.lyricLaneCount ?? 1),
      });
      return {
        ...prev,
        lyricLaneCount: sanitized.laneCount,
        lyrics: sanitized.lyrics,
      };
    });
    onSelectSegment(created.id, false);
  };

  return (
    <section
      id="lyed-timeline-panel"
      style={{ height: `${timelineHeight}px` }}
      onContextMenu={(e) => e.preventDefault()}
      className="shrink-0 bg-[#111114] flex flex-col select-none relative"
    >
      {/* Sleek Apple Vertical Splitter (min 200px, default 275px, max 52% vh, double-click resets) */}
      <PanelSplitter
        id="lyed-timeline-splitter"
        orientation="horizontal"
        direction={-1}
        value={timelineHeight}
        min={200}
        max={() => Math.round(window.innerHeight * 0.52)}
        defaultValue={275}
        ariaLabel="Đổi chiều cao Timeline LyEd"
        onChange={onTimelineHeightChange}
        className="hidden md:flex"
      />

      {/* Grouped 38px 3-Zone Control Strip: Left (Creation & Trim) | Center (Selection & Group) | Right (View) */}
      <div className="h-[38px] px-2.5 sm:px-3 border-b border-white/[0.08] bg-[#16161A] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] flex items-center justify-between gap-2 text-xs overflow-x-auto no-scrollbar shrink-0">
        {/* Zone 1 (Left): Creation & Trim */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            id="lyed-tl-add-btn"
            type="button"
            onClick={onAddSentence}
            title="Thêm câu lời mới"
            className="h-[30px] px-2.5 rounded-[8px] bg-[#0A84FF]/16 hover:bg-[#0A84FF]/26 active:scale-[0.975] border border-[#0A84FF]/38 text-[11.5px] font-medium text-[#64D2FF] flex items-center gap-1 transition-all whitespace-nowrap"
          >
            <Plus className="w-3 h-3" strokeWidth={2} />
            <span>Thêm</span>
          </button>

          <button
            type="button"
            disabled={!hasAnyLyrics}
            onClick={onSplitAtPlayhead}
            title="Tách câu Text tại Playhead (Ctrl+B)"
            className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] border border-white/[0.08] text-[11.5px] text-white/90 flex items-center gap-1 active:scale-[0.975] disabled:opacity-35 disabled:pointer-events-none transition-all whitespace-nowrap"
          >
            <Scissors className="w-3 h-3 text-[#0A84FF]" strokeWidth={1.75} />
            <span className="hidden sm:inline">Tách</span>
          </button>

          <button
            type="button"
            disabled={!hasSelection}
            onClick={onTrimLeftAtPlayhead}
            title="Cắt đầu clip tới Playhead (Q)"
            className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] border border-white/[0.08] text-[11.5px] font-mono text-white/85 flex items-center gap-1 active:scale-[0.975] disabled:opacity-35 disabled:pointer-events-none transition-all whitespace-nowrap"
          >
            <ArrowLeftToLine className="w-3 h-3 text-[#0A84FF]" strokeWidth={1.75} />
            <span>Q</span>
          </button>

          <button
            type="button"
            disabled={!hasSelection}
            onClick={onTrimRightAtPlayhead}
            title="Cắt cuối clip tới Playhead (W)"
            className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] border border-white/[0.08] text-[11.5px] font-mono text-white/85 flex items-center gap-1 active:scale-[0.975] disabled:opacity-35 disabled:pointer-events-none transition-all whitespace-nowrap"
          >
            <ArrowRightToLine className="w-3 h-3 text-[#0A84FF]" strokeWidth={1.75} />
            <span>W</span>
          </button>
        </div>

        <div className="w-px h-4 bg-white/[0.10] shrink-0" />

        {/* Zone 2 (Center): Selection & Group (Stable slots -> ZERO layout shift!) */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            id="lyed-tl-group-btn"
            type="button"
            disabled={!canGroup}
            onClick={onGroupSelected}
            title="Nhóm các object Text đang chọn (Ctrl+G)"
            className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] disabled:opacity-35 disabled:pointer-events-none border border-white/[0.08] text-[11.5px] text-white/85 flex items-center gap-1 active:scale-[0.975] transition-all whitespace-nowrap"
          >
            <Group className="w-3 h-3 text-[#BF5AF2]" strokeWidth={1.75} />
            <span className="hidden lg:inline">Nhóm</span>
          </button>

          <button
            id="lyed-tl-ungroup-btn"
            type="button"
            disabled={!canUngroup}
            onClick={onUngroupSelected}
            title="Bỏ nhóm đang chọn (Ctrl+Shift+G)"
            className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] disabled:opacity-35 disabled:pointer-events-none border border-white/[0.08] text-[11.5px] text-white/85 flex items-center gap-1 active:scale-[0.975] transition-all whitespace-nowrap"
          >
            <Ungroup className="w-3 h-3 text-[#BF5AF2]" strokeWidth={1.75} />
            <span className="hidden lg:inline">Bỏ nhóm</span>
          </button>

          <div className="w-px h-3.5 bg-white/[0.08] mx-0.5 shrink-0" />

          <button
            type="button"
            disabled={!hasSelection}
            onClick={onCopySelected}
            title="Sao chép (Ctrl+C)"
            className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] disabled:opacity-35 disabled:pointer-events-none border border-white/[0.08] text-[11.5px] text-white/80 flex items-center gap-1 active:scale-[0.975] transition-all"
          >
            <Copy className="w-3 h-3" strokeWidth={1.75} />
            <span className="hidden 2xl:inline">Sao chép</span>
          </button>

          <button
            type="button"
            onClick={onPasteAtPlayhead}
            title="Dán tại Playhead (Ctrl+V)"
            className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] border border-white/[0.08] text-[11.5px] text-white/80 flex items-center gap-1 active:scale-[0.975] transition-all"
          >
            <ClipboardPaste className="w-3 h-3" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            disabled={!hasSelection}
            onClick={onDuplicateSelected}
            title="Nhân bản (Ctrl+D)"
            className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] disabled:opacity-35 disabled:pointer-events-none border border-white/[0.08] text-[11.5px] text-white/85 flex items-center gap-1 active:scale-[0.975] transition-all whitespace-nowrap"
          >
            <Files className="w-3 h-3 text-[#0A84FF]" strokeWidth={1.75} />
            <span className="hidden xl:inline">Nhân bản</span>
          </button>

          <button
            type="button"
            disabled={!hasSelection}
            onClick={onDeleteSelected}
            title="Xóa các câu đang chọn (Del)"
            className="h-[30px] px-2.5 rounded-[8px] bg-[#FF453A]/15 hover:bg-[#FF453A]/25 disabled:bg-[#1F1F24] disabled:border-white/[0.08] disabled:text-white/50 disabled:opacity-35 disabled:pointer-events-none border border-[#FF453A]/35 text-[11.5px] text-[#FF453A] font-medium flex items-center gap-1 active:scale-[0.975] transition-all whitespace-nowrap"
          >
            <Trash2 className="w-3 h-3" strokeWidth={1.75} />
            <span className="tabular-nums">
              Xóa{selectedSegmentIds.length > 1 ? ` (${selectedSegmentIds.length})` : ''}
            </span>
          </button>
        </div>

        <div className="w-px h-4 bg-white/[0.10] shrink-0" />

        {/* Zone 3 (Right): View (Zoom Slider + Vừa khung) */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onPxPerSecChange(clamp(Math.round(pxPerSec * 0.8), 14, 240))}
            className="w-6 h-6 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-white/65 hover:text-white transition-colors"
            title="Thu nhỏ Timeline (-)"
          >
            <ZoomOut className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
          <div className="w-20 hidden sm:block">
            <AppleSlider
              ariaLabel="Phóng đại Timeline LyEd"
              min={14}
              max={240}
              step={1}
              defaultValue={48}
              value={pxPerSec}
              onChange={onPxPerSecChange}
            />
          </div>
          <button
            type="button"
            onClick={() => onPxPerSecChange(clamp(Math.round(pxPerSec * 1.25), 14, 240))}
            className="w-6 h-6 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-white/65 hover:text-white transition-colors"
            title="Phóng to Timeline (+)"
          >
            <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={fitZoom}
            title="Thu vừa toàn bộ nội dung (Shift+Z)"
            className="h-7 px-2.5 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] border border-white/[0.08] text-[11px] font-medium text-white/85 hover:text-white flex items-center gap-1 whitespace-nowrap transition-colors"
          >
            <Maximize2 className="w-3 h-3 text-[#0A84FF]" strokeWidth={1.75} />
            <span className="hidden md:inline">Vừa khung</span>
          </button>
        </div>
      </div>

      {/* Sticky Opaque Time Ruler (Pointer-Captured Scrubbing) */}
      <div className="h-7 shrink-0 flex bg-[#0D0D10] border-b border-white/[0.08] relative z-40">
        <div className="w-36 sm:w-44 shrink-0 bg-[#16161A] border-r border-white/[0.08] px-2.5 flex items-center justify-between text-[10px] text-[rgba(235,235,245,0.52)]">
          <span className="uppercase tracking-[0.04em] font-semibold">Text Layers</span>
          <button
            id="lyed-add-lane-btn"
            type="button"
            onClick={onAddLane}
            title="Thêm tầng Text mới"
            className="px-2 py-0.5 rounded-full bg-[#1F1F24] hover:bg-[#28282F] border border-white/[0.08] text-white/85 hover:text-white flex items-center gap-0.5 text-[10px] font-medium"
          >
            <Plus className="w-2.5 h-2.5 text-[#0A84FF]" strokeWidth={2} />
            <span>Layer</span>
          </button>
        </div>

        <div ref={rulerScrollRef} className="flex-1 overflow-hidden bg-[#0D0D10] relative">
          <div
            ref={rulerInnerRef}
            style={{ width: `${trackPixelWidth}px` }}
            onPointerDown={(e) => beginPlayheadScrub(e, true)}
            onPointerMove={movePlayheadScrub}
            onPointerUp={endPlayheadScrub}
            onPointerCancel={endPlayheadScrub}
            className="h-full relative cursor-ew-resize touch-none"
          >
            <LyEdRulerTicks maxRulerSec={maxRulerSec} pxPerSec={pxPerSec} />

            {/* Clip-Drag Snap Time Badge */}
            {snapGuideTime !== null && (
              <div
                style={{ left: `${snapGuideTime * pxPerSec}px` }}
                className="absolute top-0.5 -translate-x-1/2 px-1.5 py-0.5 rounded-[5px] bg-[#FF9F0A] text-black font-mono tabular-nums text-[9.5px] font-bold whitespace-nowrap shadow-md z-30 pointer-events-none"
              >
                {snapGuideTime.toFixed(2)}s
              </div>
            )}

            {/* Direct-DOM Scrub Snap Time Badge (ZERO React re-renders) */}
            <div
              ref={scrubSnapBadgeRef}
              style={{ display: 'none', left: 0 }}
              className="absolute top-0.5 px-1.5 py-0.5 rounded-[5px] bg-[#FF9F0A] text-black font-mono tabular-nums text-[9.5px] font-bold whitespace-nowrap shadow-md z-30 pointer-events-none will-change-transform"
            />

            {/* Direct-DOM GPU Playhead Handle (Pointer-Captured, ZERO CSS transition lag!) */}
            <div
              ref={rulerPlayheadRef}
              style={{ left: 0, transform: initialPlayheadTransform }}
              onPointerDown={(e) => beginPlayheadScrub(e, false)}
              onPointerMove={movePlayheadScrub}
              onPointerUp={endPlayheadScrub}
              onPointerCancel={endPlayheadScrub}
              className="absolute top-0 bottom-0 w-4 -ml-2 cursor-ew-resize z-40 flex flex-col items-center justify-end group touch-none will-change-transform"
            >
              <div className="w-3 h-4 rounded-t-[3.5px] rounded-b-[7px] bg-white group-hover:bg-[#0A84FF] border border-black/25 shadow-[0_2px_6px_rgba(0,0,0,0.65)] transition-colors" />
            </div>
          </div>
        </div>
      </div>

      {/* Scrollable Stacked Text Layers + 1:1 Canvas BGM Waveform Strip */}
      <div
        id="lyed-timeline-scroll-container"
        ref={scrollContainerRef}
        onScroll={(e) => {
          if (rulerScrollRef.current) {
            rulerScrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
          }
          syncScrollMetrics();
        }}
        className="flex-1 min-h-0 overflow-auto bg-[#0B0B0E] relative"
      >
        <div className="min-h-full min-w-full w-max flex flex-col">
          {/* Editable Text Layers Section */}
          <div className="flex flex-1">
            {/* Sticky Left Headers */}
            <div className="w-36 sm:w-44 shrink-0 sticky left-0 z-20 bg-[#16161A] border-r border-white/[0.08] flex flex-col">
              {Array.from({ length: laneCount }).map((_, laneIdx) => (
                <div
                  key={`lyed-lh-${laneIdx}`}
                  style={{ height: `${LANE_ROW_HEIGHT}px` }}
                  className="group px-2 border-b border-white/[0.05] flex items-center justify-between gap-1 text-[11px] text-[rgba(235,235,245,0.82)] hover:bg-white/[0.03]"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Type className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" strokeWidth={1.75} />
                    <span className="font-medium tabular-nums truncate">Text L{laneIdx + 1}</span>
                  </div>
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                    <button
                      type="button"
                      onClick={() => handleQuickAddOnLane(laneIdx)}
                      title={`Thêm câu trên L${laneIdx + 1}`}
                      className="p-0.5 rounded hover:bg-white/[0.10] text-white/55 hover:text-[#0A84FF]"
                    >
                      <Plus className="w-2.5 h-2.5" strokeWidth={2} />
                    </button>
                    <button
                      type="button"
                      disabled={laneIdx === 0}
                      onClick={() => onReorderLayer(laneIdx, laneIdx - 1)}
                      className="p-0.5 rounded hover:bg-white/[0.10] text-white/50 hover:text-white disabled:opacity-20"
                    >
                      <ArrowUp className="w-2.5 h-2.5" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      disabled={laneIdx === laneCount - 1}
                      onClick={() => onReorderLayer(laneIdx, laneIdx + 1)}
                      className="p-0.5 rounded hover:bg-white/[0.10] text-white/50 hover:text-white disabled:opacity-20"
                    >
                      <ArrowDown className="w-2.5 h-2.5" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteLayer(laneIdx)}
                      title="Xóa Layer này"
                      className="p-0.5 rounded hover:bg-white/[0.10] text-white/50 hover:text-[#FF453A]"
                    >
                      <Trash2 className="w-2.5 h-2.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Right Text Lanes Canvas */}
            <div
              ref={tracksAreaRef}
              style={{
                width: `${trackPixelWidth}px`,
                minHeight: `${laneCount * LANE_ROW_HEIGHT}px`,
              }}
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  onClearSelection();
                  beginPlayheadScrub(e, true);
                }
              }}
              onPointerMove={movePlayheadScrub}
              onPointerUp={endPlayheadScrub}
              onPointerCancel={endPlayheadScrub}
              className="relative shrink-0 touch-none"
            >
              <LyEdLaneBackgrounds laneCount={laneCount} />

              {/* Text Clip Capsules with Draggable Word-Beat Ticks */}
              {config.lyrics.map((seg) => {
                const groupMoveItem =
                  activeDrag?.target.kind === 'group-move'
                    ? activeDrag.target.items.find((it) => it.id === seg.id)
                    : undefined;
                const isEdgeDrag =
                  activeDrag !== null &&
                  (activeDrag.target.kind === 'edge-start' ||
                    activeDrag.target.kind === 'edge-end') &&
                  activeDrag.target.segmentId === seg.id;
                const isDragging = Boolean(groupMoveItem) || isEdgeDrag;

                let effStart = seg.startTime;
                let effEnd = seg.endTime;
                let effLane = seg.laneIndex ?? 0;

                if (groupMoveItem && activeDrag?.target.kind === 'group-move') {
                  effStart = Math.max(0, groupMoveItem.origStart + activeDrag.deltaSec);
                  effEnd =
                    effStart + Math.max(0.25, groupMoveItem.origEnd - groupMoveItem.origStart);
                  effLane = Math.max(0, (groupMoveItem.origLane ?? 0) + activeDrag.deltaLane);
                } else if (isEdgeDrag && activeDrag) {
                  effStart = activeDrag.previewStart ?? seg.startTime;
                  effEnd = activeDrag.previewEnd ?? seg.endTime;
                }

                const left = effStart * pxPerSec;
                const width = Math.max(28, (effEnd - effStart) * pxPerSec);
                const top = effLane * LANE_ROW_HEIGHT + 3;
                const height = LANE_ROW_HEIGHT - 6;
                const isSel = selectedSet.has(seg.id);
                const groupTone = getGroupBadgeTone(seg.groupId);
                const wordTicks = wordTicksBySegmentId.get(seg.id) ?? [];
                const displayText =
                  seg.lines.map((l) => l.text).join(' / ').trim() || '(Trống)';

                return (
                  <div
                    key={seg.id}
                    data-lyed-segment-id={seg.id}
                    style={{
                      left: `${left}px`,
                      top: `${top}px`,
                      width: `${width}px`,
                      height: `${height}px`,
                      opacity: isDragging ? 0.72 : 1,
                      transition: isDragging ? 'none' : EASED_TRANSITION,
                      zIndex: isDragging ? 20 : isSel ? 12 : 6,
                    }}
                    onPointerDown={(e) => handleClipBodyPointerDown(e, seg)}
                    onPointerMove={handleCapturedDragMove}
                    onPointerUp={handleCapturedDragEnd}
                    onPointerCancel={handleCapturedDragEnd}
                    title="Nhấn chọn · Ctrl+Click chọn nhiều · Kéo để di chuyển · Kéo chấm nhịp bên dưới để căn từng từ"
                    className={`group/clip absolute rounded-[8px] border px-2.5 flex flex-col justify-between overflow-hidden touch-none shadow-[inset_0_1px_0_rgba(255,255,255,0.10)] ${
                      isSel
                        ? 'bg-[#1B3354]/95 border-[#64D2FF]/90 ring-2 ring-[#0A84FF] shadow-[0_6px_18px_rgba(0,0,0,0.42)]'
                        : 'bg-[#212530]/94 border-white/[0.12] hover:bg-[#282D3B]/95 hover:border-white/[0.24]'
                    }`}
                  >
                    {/* Top persistent group accent bar */}
                    {groupTone && (
                      <div
                        style={{ backgroundColor: groupTone.border }}
                        className="absolute top-0 inset-x-0 h-[2px] pointer-events-none"
                      />
                    )}

                    {/* Left 0ms trim handle (Pointer-Captured) */}
                    <div
                      onPointerDown={(e) => handleEdgePointerDown(e, 'edge-start', seg)}
                      onPointerMove={handleCapturedDragMove}
                      onPointerUp={handleCapturedDragEnd}
                      onPointerCancel={handleCapturedDragEnd}
                      className="group/trim absolute left-0 top-0 bottom-0 w-2.5 z-20 flex items-center justify-center hover:bg-[#0A84FF]/35 cursor-ew-resize touch-none"
                    >
                      <span className="w-[2px] h-4 rounded-full bg-white/35 group-hover/clip:bg-white/75 group-hover/trim:bg-white" />
                    </div>

                    {/* Text Label Row */}
                    <div className="flex items-center gap-1.5 pt-1 pl-0.5 pr-1 min-w-0 pointer-events-none">
                      {groupTone && (
                        <span
                          style={{
                            backgroundColor: groupTone.bg,
                            borderColor: groupTone.border,
                            color: groupTone.text,
                          }}
                          className="px-1 py-0 rounded border text-[8.5px] font-mono font-bold flex items-center gap-0.5 shrink-0"
                        >
                          <Link2 className="w-2 h-2" strokeWidth={2} />
                          {groupTone.shortLabel}
                        </span>
                      )}
                      <span className="text-[11px] font-medium text-white/95 truncate">
                        {displayText}
                      </span>
                    </div>

                    {/* Draggable Word-Beat Tick Track Inside Clip */}
                    <div className="relative h-3 w-full pointer-events-none">
                      {wordTicks.map((tick) => {
                        const isDraggingTick =
                          activeDrag?.target.kind === 'word-tick' &&
                          activeDrag.target.segmentId === seg.id &&
                          activeDrag.target.lineIndex === tick.lineIndex &&
                          activeDrag.target.wordIndices[0] === tick.wordIndices[0];
                        const effTickTime = isDraggingTick
                          ? activeDrag.previewWordTime ?? tick.timeSec
                          : tick.timeSec;
                        const relX = clamp(
                          (effTickTime - effStart) * pxPerSec,
                          6,
                          Math.max(6, width - 6)
                        );

                        return (
                          <div
                            key={tick.key}
                            style={{ left: `${relX}px` }}
                            onPointerDown={(e) => handleWordTickPointerDown(e, seg, tick)}
                            onPointerMove={handleCapturedDragMove}
                            onPointerUp={handleCapturedDragEnd}
                            onPointerCancel={handleCapturedDragEnd}
                            title={`"${tick.label}" (${effTickTime.toFixed(2)}s) — kéo ngang để tinh chỉnh nhịp`}
                            className="pointer-events-auto absolute bottom-0 -translate-x-1/2 w-2.5 h-3 flex flex-col items-center justify-end cursor-ew-resize group/tick z-10 touch-none"
                          >
                            <span
                              className={`w-[1px] h-2 transition-colors ${
                                isDraggingTick
                                  ? 'bg-[#FFD60A]'
                                  : tick.isExplicit
                                    ? 'bg-[#30D158]/80 group-hover/tick:bg-[#FFD60A]'
                                    : 'bg-white/30 group-hover/tick:bg-[#0A84FF]'
                              }`}
                            />
                            <span
                              className={`w-1.5 h-1.5 rotate-45 -mt-0.5 transition-transform group-hover/tick:scale-125 ${
                                isDraggingTick
                                  ? 'bg-[#FFD60A]'
                                  : tick.isExplicit
                                    ? 'bg-[#30D158]'
                                    : 'bg-white/45'
                              }`}
                            />
                          </div>
                        );
                      })}
                    </div>

                    {/* Right 0ms trim handle (Pointer-Captured) */}
                    <div
                      onPointerDown={(e) => handleEdgePointerDown(e, 'edge-end', seg)}
                      onPointerMove={handleCapturedDragMove}
                      onPointerUp={handleCapturedDragEnd}
                      onPointerCancel={handleCapturedDragEnd}
                      className="group/trim absolute right-0 top-0 bottom-0 w-2.5 z-20 flex items-center justify-center hover:bg-[#0A84FF]/35 cursor-ew-resize touch-none"
                    >
                      <span className="w-[2px] h-4 rounded-full bg-white/35 group-hover/clip:bg-white/75 group-hover/trim:bg-white" />
                    </div>
                  </div>
                );
              })}

              {/* Clip-Drag Vertical Magnetic Snap Guideline */}
              {snapGuideTime !== null && (
                <div
                  style={{ left: `${snapGuideTime * pxPerSec}px` }}
                  className="absolute top-0 bottom-0 w-[1.5px] bg-[#FF9F0A] shadow-[0_0_8px_rgba(255,159,10,0.65)] z-20 pointer-events-none"
                />
              )}

              {/* Direct-DOM Scrub Snap Vertical Line (ZERO React re-renders) */}
              <div
                ref={scrubSnapLineRef}
                style={{ display: 'none', left: 0 }}
                className="absolute top-0 bottom-0 w-[1.5px] bg-[#FF9F0A] shadow-[0_0_8px_rgba(255,159,10,0.65)] z-20 pointer-events-none will-change-transform"
              />

              {/* Direct-DOM GPU Playhead Line (ZERO CSS transition lag) */}
              <div
                ref={tracksPlayheadRef}
                style={{ left: 0, transform: initialPlayheadTransform }}
                className="absolute top-0 bottom-0 w-[1.5px] -ml-[0.75px] bg-white shadow-[0_0_8px_rgba(10,132,255,0.45)] z-[25] pointer-events-none will-change-transform"
              />
            </div>
          </div>

          {/* Slim Read-Only BGM Audio Waveform Strip (1:1 Canvas Scaled to bgmDuration * pxPerSec) */}
          <div className="h-8 shrink-0 flex border-t border-white/[0.08] bg-[#09090C]">
            <div className="w-36 sm:w-44 shrink-0 sticky left-0 z-20 bg-[#141418] border-r border-white/[0.08] px-2.5 flex items-center justify-between gap-1 text-[10px] text-[rgba(235,235,245,0.48)]">
              <span className="flex items-center gap-1.5 min-w-0">
                <Music className="w-3 h-3 text-[#0A84FF]/80 shrink-0" strokeWidth={1.75} />
                <span className="truncate font-medium">BGM</span>
              </span>
              <span className="flex items-center gap-1 shrink-0 font-mono tabular-nums text-[9px] text-white/45">
                <span>{formatTimecode(bgmTotalDuration).slice(0, 5)}</span>
                <Lock className="w-2.5 h-2.5 text-white/30" strokeWidth={1.75} />
              </span>
            </div>

            <div
              style={{ width: `${trackPixelWidth}px`, minWidth: `${trackPixelWidth}px` }}
              onPointerDown={(e) => beginPlayheadScrub(e, true)}
              onPointerMove={movePlayheadScrub}
              onPointerUp={endPlayheadScrub}
              onPointerCancel={endPlayheadScrub}
              className="relative h-full shrink-0 cursor-ew-resize touch-none"
            >
              <LyEdBgmWaveformCanvas
                bgmClips={bgmClips}
                bgmSourceDuration={config.bgm.duration || bgmTotalDuration}
                waveformPeaks={waveformPeaks}
                pxPerSec={pxPerSec}
                trackPixelWidth={trackPixelWidth}
              />

              {/* Direct-DOM GPU Playhead Line continues across BGM waveform strip */}
              <div
                ref={waveformPlayheadRef}
                style={{ left: 0, transform: initialPlayheadTransform }}
                className="absolute top-0 bottom-0 w-[1.5px] -ml-[0.75px] bg-white/85 pointer-events-none z-10 will-change-transform"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Docked macOS Slim Horizontal Scrollbar (Pointer-Captured) */}
      <div
        id="lyed-timeline-hscrollbar"
        ref={hScrollbarBarRef}
        className="group/hbar h-5 shrink-0 flex bg-[#0D0D10] border-t border-white/[0.08] select-none"
      >
        <div className="w-36 sm:w-44 shrink-0 bg-[#16161A] border-r border-white/[0.08] px-2.5 flex items-center justify-between text-[9.5px] font-mono tabular-nums text-[rgba(235,235,245,0.48)]">
          <span className="truncate">
            {formatTimecode(visibleStartSec).slice(0, 5)}–{formatTimecode(visibleEndSec).slice(0, 5)}
          </span>
          <span className="text-[8.5px] text-white/25 hidden sm:inline">Shift+Cuộn</span>
        </div>

        <div className="flex-1 px-2 flex items-center bg-[#0D0D10]">
          <div
            ref={hScrollbarTrackRef}
            role="scrollbar"
            aria-controls="lyed-timeline-scroll-container"
            aria-label="Thanh kéo ngang Timeline LyEd"
            aria-orientation="horizontal"
            aria-valuenow={Math.round(scrollMetrics.scrollLeft)}
            aria-valuemin={0}
            aria-valuemax={Math.round(scrollMetrics.maxScroll)}
            onPointerDown={handleHTrackDown}
            onPointerMove={handleHScrollMove}
            onPointerUp={handleHScrollEnd}
            onPointerCancel={handleHScrollEnd}
            className={`relative w-full rounded-full bg-white/[0.05] border border-white/[0.06] transition-[height,background-color] duration-150 touch-none ${
              isDraggingHScroll
                ? 'h-2.5 bg-white/[0.09]'
                : canHScroll
                  ? 'h-2 group-hover/hbar:h-2.5 cursor-pointer'
                  : 'h-2 opacity-60'
            }`}
          >
            <div
              ref={scrollbarPlayheadRef}
              style={{ left: `${initialRailPct.toFixed(2)}%` }}
              className="absolute top-0 bottom-0 w-[1.5px] -ml-[0.75px] bg-white/45 rounded-full pointer-events-none z-10"
            />
            <div
              onPointerDown={handleHThumbDown}
              onPointerMove={handleHScrollMove}
              onPointerUp={handleHScrollEnd}
              onPointerCancel={handleHScrollEnd}
              style={{
                width:
                  hRailWidth > 0 ? `${hThumbWidthPx}px` : `${(hVisibleRatio * 100).toFixed(2)}%`,
                left: hRailWidth > 0 ? `${hThumbLeftPx}px` : '0%',
              }}
              className={`absolute top-[1px] bottom-[1px] rounded-full flex items-center justify-center z-20 transition-colors touch-none ${
                !canHScroll
                  ? 'bg-white/[0.16]'
                  : isDraggingHScroll
                    ? 'bg-[#0A84FF] cursor-grabbing'
                    : 'bg-white/[0.28] group-hover/hbar:bg-white/[0.45] cursor-grab'
              }`}
            >
              {canHScroll && <span className="w-5 h-[1.5px] rounded-full bg-white/50" />}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default React.memo(LyEdTimeline);
