'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftToLine,
  ArrowRightToLine,
  Copy,
  Eye,
  EyeOff,
  GripHorizontal,
  Layers,
  Maximize2,
  Music,
  Plus,
  Scissors,
  Trash2,
  Type,
  Video,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ProjectConfig,
  computeTimelineLimit,
  getEffectiveBgmDuration,
  getEffectiveVideoDuration,
  getLongestTimelineObjectEnd,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import {
  collectTimelineSnapTargets,
  resolveNonOverlappingLane,
  snapIntervalEdges,
  snapSingleTimestamp,
} from '../../../shared/timeline-utils';
import { SelectedTimelineItem, TrackVisibilityState } from '@/lib/studio-types';
import { formatTimecode } from '@/lib/audio-utils';

const HOLD_ARM_MS = 300;
const JITTER_TOLERANCE_PX = 14;
const LANE_ROW_HEIGHT = 36;
const EASED_TRANSITION =
  'left 210ms cubic-bezier(0.22, 1, 0.36, 1), top 210ms cubic-bezier(0.22, 1, 0.36, 1), width 210ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease';

export interface SpawnAnimationOrigin {
  segmentId: string;
  fromStartTime: number;
  fromEndTime: number;
  fromLaneIndex: number;
}

interface TimelinePanelProps {
  config: ProjectConfig;
  currentTime: number;
  isPlaying: boolean;
  pxPerSec: number;
  onPxPerSecChange: (px: number) => void;
  timelineHeight: number;
  onTimelineHeightChange: (h: number) => void;
  trackVisibility: TrackVisibilityState;
  onTrackVisibilityChange: (next: TrackVisibilityState) => void;
  waveformPeaks: number[];
  selectedItem: SelectedTimelineItem;
  spawnOrigin: SpawnAnimationOrigin | null;
  onClearSpawnOrigin: () => void;
  onSelectItem: (item: SelectedTimelineItem) => void;
  onSeek: (time: number) => void;
  onSplitAtPlayhead: () => void;
  onTrimLeftAtPlayhead: () => void;
  onTrimRightAtPlayhead: () => void;
  onCopySelected: () => void;
  onPasteAtPlayhead: () => void;
  onDuplicateSelected: () => void;
  onAddPersistentLane: () => void;
  onRemoveEmptyLane: (laneIndex: number) => void;
  onRegisterFitZoomHandler?: (fn: () => void) => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

type ArmedClipKind =
  | {
      kind: 'lyric-move' | 'lyric-start' | 'lyric-end';
      segmentId: string;
      origStart: number;
      origEnd: number;
      origLane: number;
    }
  | { kind: 'v2-activate'; origActivateAt: number }
  | { kind: 'v1-end'; origTrimEnd: number }
  | { kind: 'bgm-end'; origTrimEnd: number };

interface ActiveClipDrag {
  target: ArmedClipKind;
  armedClientX: number;
  armedClientY: number;
  rightClickFree: boolean;
  // Live preview state during drag before drop commit
  previewStart?: number;
  previewEnd?: number;
  previewLane?: number;
}

interface PlayheadScrubState {
  rightClickFree: boolean;
}

export default function TimelinePanel({
  config,
  currentTime,
  isPlaying,
  pxPerSec,
  onPxPerSecChange,
  timelineHeight,
  onTimelineHeightChange,
  trackVisibility,
  onTrackVisibilityChange,
  waveformPeaks,
  selectedItem,
  spawnOrigin,
  onClearSpawnOrigin,
  onSelectItem,
  onSeek,
  onSplitAtPlayhead,
  onTrimLeftAtPlayhead,
  onTrimRightAtPlayhead,
  onCopySelected,
  onPasteAtPlayhead,
  onDuplicateSelected,
  onAddPersistentLane,
  onRemoveEmptyLane,
  onRegisterFitZoomHandler,
  onUpdateConfig,
}: TimelinePanelProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const tracksAreaRef = useRef<HTMLDivElement | null>(null);
  const lyricsLanesRef = useRef<HTMLDivElement | null>(null);

  const [playheadScrub, setPlayheadScrub] = useState<PlayheadScrubState | null>(null);
  const [activeClipDrag, setActiveClipDrag] = useState<ActiveClipDrag | null>(null);
  const [holdingSegmentId, setHoldingSegmentId] = useState<string | null>(null);
  const [snapGuideTime, setSnapGuideTime] = useState<number | null>(null);
  const [isResizingHeight, setIsResizingHeight] = useState(false);

  // Smooth spawn animation staging for Ctrl+D / Ctrl+V
  const [stagedSpawn, setStagedSpawn] = useState<SpawnAnimationOrigin | null>(null);
  const clearSpawnRef = useRef(onClearSpawnOrigin);
  clearSpawnRef.current = onClearSpawnOrigin;

  useEffect(() => {
    if (!spawnOrigin) return;
    setStagedSpawn(spawnOrigin);
    const timer = setTimeout(() => {
      setStagedSpawn(null);
      clearSpawnRef.current();
    }, 35);
    return () => clearTimeout(timer);
  }, [spawnOrigin]);

  // Hold-to-arm timer ref for accidental-drag protection (300ms)
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingHoldRef = useRef<{
    target: ArmedClipKind;
    downX: number;
    downY: number;
    latestX: number;
    latestY: number;
  } | null>(null);

  // Touch pinch-to-zoom state
  const pinchRef = useRef<{ initialDist: number; initialPxPerSec: number } | null>(null);

  const timelineLimit = useMemo(() => computeTimelineLimit(config), [config]);
  const lastObjectEnd = useMemo(() => getLongestTimelineObjectEnd(config), [config]);

  const laneCount = useMemo(() => {
    const maxSegLane = config.lyrics.reduce((m, s) => Math.max(m, s.laneIndex ?? 0), 0);
    return Math.max(1, config.lyricLaneCount ?? 1, maxSegLane + 1);
  }, [config.lyricLaneCount, config.lyrics]);

  const isLyricsOnly =
    !trackVisibility.video02 && !trackVisibility.video01 && !trackVisibility.bgm;

  const fitTimelineToViewport = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const usableW = Math.max(240, el.clientWidth - 48);
    const fitSpan = Math.max(6, lastObjectEnd + 2);
    const ideal = clamp(Math.floor(usableW / fitSpan), 14, 220);
    onPxPerSecChange(ideal);
  }, [lastObjectEnd, onPxPerSecChange]);

  useEffect(() => {
    if (onRegisterFitZoomHandler) {
      onRegisterFitZoomHandler(fitTimelineToViewport);
    }
  }, [fitTimelineToViewport, onRegisterFitZoomHandler]);

  const trackPixelWidth = Math.max(520, Math.round(timelineLimit * pxPerSec));

  const clientXToRawTime = useCallback(
    (clientX: number): number => {
      const area = tracksAreaRef.current;
      if (!area) return 0;
      const rect = area.getBoundingClientRect();
      const x = clientX - rect.left;
      return clamp(x / pxPerSec, 0, timelineLimit);
    },
    [pxPerSec, timelineLimit]
  );

  // Smart Auto-Scroll Following Playhead (Section 5)
  useEffect(() => {
    if (playheadScrub || activeClipDrag) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    const viewLeft = container.scrollLeft;
    const viewWidth = container.clientWidth;
    if (viewWidth <= 0) return;

    const playheadPx = currentTime * pxPerSec;
    const rightVisibleEdge = viewLeft + viewWidth - 18;

    if (playheadPx < viewLeft || playheadPx > rightVisibleEdge) {
      // Target puts playhead near the left/start edge (+24px padding)
      const desiredLeft = Math.max(0, playheadPx - 24);
      // Clamp right edge cleanly at the end of the last object (+2.5s breathing room)
      // unless playhead itself was moved beyond that region.
      const contentEndPx = (lastObjectEnd + 2.5) * pxPerSec;
      const maxNoEmptyScroll = Math.max(0, contentEndPx - viewWidth);

      let nextScroll = Math.min(desiredLeft, maxNoEmptyScroll);
      if (playheadPx > nextScroll + viewWidth - 20) {
        nextScroll = Math.max(0, playheadPx - viewWidth + 48);
      }

      container.scrollTo({
        left: nextScroll,
        behavior: isPlaying ? 'auto' : 'smooth',
      });
    }
  }, [activeClipDrag, currentTime, isPlaying, lastObjectEnd, playheadScrub, pxPerSec]);

  // Cancel any pending 300ms hold timer cleanly
  const clearPendingHold = useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    pendingHoldRef.current = null;
    setHoldingSegmentId(null);
  }, []);

  // Initiate clip pointer down with Accidental-Drag Protection (Section 1):
  // - Right-click (button === 2): arms drag immediately + rightClickFree snap override!
  // - Left-click (button === 0): selects immediately; only arms drag after 300ms hold!
  const handleClipPointerDown = useCallback(
    (e: React.PointerEvent, target: ArmedClipKind) => {
      e.stopPropagation();

      if (
        target.kind === 'lyric-move' ||
        target.kind === 'lyric-start' ||
        target.kind === 'lyric-end'
      ) {
        onSelectItem({ kind: 'lyric', segmentId: target.segmentId });
      } else if (target.kind === 'v2-activate') {
        onSelectItem({ kind: 'video02' });
      } else if (target.kind === 'v1-end') {
        onSelectItem({ kind: 'video01' });
      } else if (target.kind === 'bgm-end') {
        onSelectItem({ kind: 'bgm' });
      }

      clearPendingHold();

      // Right-click (button === 2): immediate drag + free sub-frame snap override
      if (e.button === 2) {
        e.preventDefault();
        setActiveClipDrag({
          target,
          armedClientX: e.clientX,
          armedClientY: e.clientY,
          rightClickFree: true,
          previewStart: 'origStart' in target ? target.origStart : undefined,
          previewEnd: 'origEnd' in target ? target.origEnd : undefined,
          previewLane: 'origLane' in target ? target.origLane : undefined,
        });
        return;
      }

      if (e.button !== 0) return;

      // Left-click / Touch: require 300ms press-and-hold before drag arms!
      if ('segmentId' in target) {
        setHoldingSegmentId(target.segmentId);
      }
      pendingHoldRef.current = {
        target,
        downX: e.clientX,
        downY: e.clientY,
        latestX: e.clientX,
        latestY: e.clientY,
      };

      holdTimerRef.current = setTimeout(() => {
        const pending = pendingHoldRef.current;
        if (!pending) return;
        setHoldingSegmentId(null);
        setActiveClipDrag({
          target: pending.target,
          armedClientX: pending.latestX,
          armedClientY: pending.latestY,
          rightClickFree: false,
          previewStart: 'origStart' in pending.target ? pending.target.origStart : undefined,
          previewEnd: 'origEnd' in pending.target ? pending.target.origEnd : undefined,
          previewLane: 'origLane' in pending.target ? pending.target.origLane : undefined,
        });
        pendingHoldRef.current = null;
        holdTimerRef.current = null;
      }, HOLD_ARM_MS);
    },
    [clearPendingHold, onSelectItem]
  );

  // Track pointer movement/cancel BEFORE 300ms hold completes
  useEffect(() => {
    const onPreMove = (e: PointerEvent) => {
      const pending = pendingHoldRef.current;
      if (!pending) return;
      pending.latestX = e.clientX;
      pending.latestY = e.clientY;
      const dist = Math.hypot(e.clientX - pending.downX, e.clientY - pending.downY);
      if (dist > JITTER_TOLERANCE_PX) {
        // User swiped/scrolled quickly without holding 300ms -> cancel drag arm!
        clearPendingHold();
      }
    };
    const onPreUp = () => {
      if (pendingHoldRef.current) {
        // Quick click (<300ms) -> ONLY selection happened, ZERO movement!
        clearPendingHold();
      }
    };

    window.addEventListener('pointermove', onPreMove);
    window.addEventListener('pointerup', onPreUp);
    window.addEventListener('pointercancel', onPreUp);
    return () => {
      window.removeEventListener('pointermove', onPreMove);
      window.removeEventListener('pointerup', onPreUp);
      window.removeEventListener('pointercancel', onPreUp);
    };
  }, [clearPendingHold]);

  // Playhead Magnetic Scrubbing + Right-Click Free Override (Section 2)
  useEffect(() => {
    if (!playheadScrub) return;

    const onMove = (e: PointerEvent) => {
      const rawTime = clientXToRawTime(e.clientX);
      const rightHeld = playheadScrub.rightClickFree || (e.buttons & 2) !== 0;
      const targets = collectTimelineSnapTargets(config);
      const snapped = snapSingleTimestamp({
        rawTime,
        targets,
        pxPerSec,
        thresholdPx: 10,
        disableSnap: rightHeld,
        minTime: 0,
        maxTime: timelineLimit,
      });
      setSnapGuideTime(snapped.snapGuideTime);
      onSeek(snapped.time);
    };

    const onUp = () => {
      setPlayheadScrub(null);
      setSnapGuideTime(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [clientXToRawTime, config, onSeek, playheadScrub, pxPerSec, timelineLimit]);

  // Active Clip Drag Move & Drop (with Overlap Auto-Lane + Magnetic Snap + Smooth Eased Drop)
  useEffect(() => {
    if (!activeClipDrag) return;

    const handleMove = (e: PointerEvent) => {
      const deltaSec = (e.clientX - activeClipDrag.armedClientX) / pxPerSec;
      const rightFree = activeClipDrag.rightClickFree || (e.buttons & 2) !== 0;
      const t = activeClipDrag.target;

      if (t.kind === 'lyric-move' || t.kind === 'lyric-start' || t.kind === 'lyric-end') {
        const snapTargets = collectTimelineSnapTargets(config, {
          excludeSegmentId: t.segmentId,
          includePlayheadTime: currentTime,
        });

        if (t.kind === 'lyric-move') {
          const dur = Math.max(0.3, t.origEnd - t.origStart);
          const rawStart = t.origStart + deltaSec;
          const snapped = snapIntervalEdges({
            rawStart,
            duration: dur,
            targets: snapTargets,
            pxPerSec,
            thresholdPx: 10,
            disableSnap: rightFree,
            maxLimit: timelineLimit,
          });
          setSnapGuideTime(snapped.snapGuideTime);

          // Vertical lane calculation from pointer Y
          let targetLane = t.origLane;
          const lanesEl = lyricsLanesRef.current;
          if (lanesEl) {
            const rect = lanesEl.getBoundingClientRect();
            const relY = e.clientY - rect.top;
            targetLane = clamp(Math.floor(relY / LANE_ROW_HEIGHT), 0, laneCount);
          }

          setActiveClipDrag((prev) =>
            prev
              ? {
                  ...prev,
                  previewStart: snapped.startTime,
                  previewEnd: snapped.endTime,
                  previewLane: targetLane,
                }
              : null
          );
          return;
        }

        if (t.kind === 'lyric-start') {
          const snapped = snapSingleTimestamp({
            rawTime: t.origStart + deltaSec,
            targets: snapTargets,
            pxPerSec,
            thresholdPx: 10,
            disableSnap: rightFree,
            minTime: 0,
            maxTime: t.origEnd - 0.3,
          });
          setSnapGuideTime(snapped.snapGuideTime);
          setActiveClipDrag((prev) =>
            prev
              ? {
                  ...prev,
                  previewStart: Number(snapped.time.toFixed(3)),
                  previewEnd: t.origEnd,
                  previewLane: t.origLane,
                }
              : null
          );
          return;
        }

        // lyric-end
        const snapped = snapSingleTimestamp({
          rawTime: t.origEnd + deltaSec,
          targets: snapTargets,
          pxPerSec,
          thresholdPx: 10,
          disableSnap: rightFree,
          minTime: t.origStart + 0.3,
          maxTime: timelineLimit,
        });
        setSnapGuideTime(snapped.snapGuideTime);
        setActiveClipDrag((prev) =>
          prev
            ? {
                ...prev,
                previewStart: t.origStart,
                previewEnd: Number(snapped.time.toFixed(3)),
                previewLane: t.origLane,
              }
            : null
        );
        return;
      }

      const snapTargets = collectTimelineSnapTargets(config, {
        includePlayheadTime: currentTime,
      });

      if (t.kind === 'v2-activate') {
        const snapped = snapSingleTimestamp({
          rawTime: t.origActivateAt + deltaSec,
          targets: snapTargets,
          pxPerSec,
          thresholdPx: 10,
          disableSnap: rightFree,
          minTime: 0,
          maxTime: Math.max(0.2, timelineLimit - 0.5),
        });
        setSnapGuideTime(snapped.snapGuideTime);
        onUpdateConfig((prev) => ({
          ...prev,
          activeBar: {
            ...prev.activeBar,
            activateAt: Number(snapped.time.toFixed(2)),
          },
        }));
        return;
      }

      if (t.kind === 'v1-end') {
        onUpdateConfig((prev) => {
          const nextTrimEnd = clamp(
            Number((t.origTrimEnd + deltaSec * prev.video01.speed).toFixed(2)),
            prev.video01.trimStart + 0.3,
            prev.video01.duration
          );
          return {
            ...prev,
            video01: { ...prev.video01, trimEnd: nextTrimEnd },
          };
        });
        return;
      }

      if (t.kind === 'bgm-end') {
        onUpdateConfig((prev) => {
          const nextTrimEnd = clamp(
            Number((t.origTrimEnd + deltaSec * prev.bgm.speed).toFixed(2)),
            prev.bgm.trimStart + 0.5,
            prev.bgm.duration
          );
          return {
            ...prev,
            bgm: { ...prev.bgm, trimEnd: nextTrimEnd },
          };
        });
      }
    };

    const handleUp = () => {
      const dragSnapshot = activeClipDrag;
      setSnapGuideTime(null);

      if (
        dragSnapshot &&
        (dragSnapshot.target.kind === 'lyric-move' ||
          dragSnapshot.target.kind === 'lyric-start' ||
          dragSnapshot.target.kind === 'lyric-end')
      ) {
        const segId = dragSnapshot.target.segmentId;
        const desiredStart = dragSnapshot.previewStart ?? dragSnapshot.target.origStart;
        const desiredEnd = dragSnapshot.previewEnd ?? dragSnapshot.target.origEnd;
        const desiredLane = dragSnapshot.previewLane ?? dragSnapshot.target.origLane;
        const isMove = dragSnapshot.target.kind === 'lyric-move';

        // Step 1: Commit raw drop coordinates first, then resolve non-overlapping lane
        // so CSS cubic-bezier(0.22, 1, 0.36, 1) glides smoothly if bumped to a new lane!
        onUpdateConfig((prev) => {
          const resolved = resolveNonOverlappingLane({
            segments: prev.lyrics,
            startTime: desiredStart,
            endTime: desiredEnd,
            preferredLane: desiredLane,
            currentLaneCount: prev.lyricLaneCount ?? laneCount,
            excludeSegmentId: segId,
          });

          return {
            ...prev,
            lyricLaneCount: resolved.nextLaneCount,
            lyrics: prev.lyrics.map((seg) => {
              if (seg.id !== segId) return seg;
              const shift = isMove ? desiredStart - seg.startTime : 0;
              return {
                ...seg,
                startTime: Number(desiredStart.toFixed(3)),
                endTime: Number(desiredEnd.toFixed(3)),
                laneIndex: resolved.laneIndex,
                lines: isMove
                  ? seg.lines.map((ln) => ({
                      ...ln,
                      manualStartTime: Number(
                        Math.max(0, ln.manualStartTime + shift).toFixed(3)
                      ),
                      words: ln.words.map((w) => ({
                        ...w,
                        startTime:
                          w.startTime !== null
                            ? Number(Math.max(0, w.startTime + shift).toFixed(3))
                            : null,
                      })),
                    }))
                  : seg.lines,
              };
            }),
          };
        });
      }

      setActiveClipDrag(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [activeClipDrag, config, currentTime, laneCount, onUpdateConfig, pxPerSec, timelineLimit]);

  // Desktop Timeline Height Splitter Drag
  useEffect(() => {
    if (!isResizingHeight) return;
    const onMove = (e: PointerEvent) => {
      const nextH = clamp(window.innerHeight - e.clientY, 175, 470);
      onTimelineHeightChange(Math.round(nextH));
    };
    const onUp = () => setIsResizingHeight(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [isResizingHeight, onTimelineHeightChange]);

  const rulerTicks = useMemo(() => {
    const step =
      pxPerSec >= 110 ? 0.5 : pxPerSec >= 48 ? 1 : pxPerSec >= 24 ? 2 : pxPerSec >= 14 ? 5 : 10;
    const list: Array<{ sec: number; major: boolean }> = [];
    const maxSec = Math.ceil(timelineLimit);
    for (let t = 0; t <= maxSec; t += step) {
      const rounded = Number(t.toFixed(2));
      const major = step < 1 ? Math.abs(rounded % 1) < 1e-3 : true;
      list.push({ sec: rounded, major });
    }
    return list;
  }, [pxPerSec, timelineLimit]);

  const v1EffDur = getEffectiveVideoDuration(config.video01);
  const bgmEffDur = getEffectiveBgmDuration(config.bgm);
  const playheadLeft = currentTime * pxPerSec;
  const lyricsSectionHeight = Math.max(LANE_ROW_HEIGHT, laneCount * LANE_ROW_HEIGHT);

  const toggleLyricsOnly = () => {
    if (isLyricsOnly) {
      onTrackVisibilityChange({ video02: true, video01: true, bgm: true });
    } else {
      onTrackVisibilityChange({ video02: false, video01: false, bgm: false });
    }
  };

  return (
    <section
      id="studio-timeline-panel"
      style={{ height: `${timelineHeight}px` }}
      onContextMenu={(e) => e.preventDefault()}
      className="shrink-0 bg-studio-panel border-t border-studio-border flex flex-col select-none relative"
    >
      {/* Resizable Top Drag Handle (Desktop/Tablet) */}
      <div
        onPointerDown={() => setIsResizingHeight(true)}
        title="Kéo để thay đổi chiều cao vùng Timeline"
        className="hidden md:flex h-1.5 w-full bg-studio-bg hover:bg-studio-cyan/40 cursor-row-resize items-center justify-center transition-colors shrink-0"
      >
        <GripHorizontal className="w-3.5 h-2.5 text-slate-600" />
      </div>

      {/* Timeline Toolbar */}
      <div className="h-9 px-2.5 sm:px-3 border-b border-studio-border bg-studio-bg/80 flex items-center justify-between gap-1.5 text-xs overflow-x-auto shrink-0">
        {/* Left: Edit & Clipboard Actions */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            id="timeline-split-btn"
            type="button"
            onClick={onSplitAtPlayhead}
            title="Tách đoạn tại Playhead (Ctrl+B)"
            className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-200 flex items-center gap-1"
          >
            <Scissors className="w-3 h-3 text-studio-cyan" />
            <span className="hidden sm:inline">Tách</span>
          </button>

          <button
            id="timeline-trim-left-btn"
            type="button"
            onClick={onTrimLeftAtPlayhead}
            title="Trim đầu tới Playhead (Q)"
            className="h-6 px-1.5 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-200 flex items-center gap-1"
          >
            <ArrowLeftToLine className="w-3 h-3" />
            <span className="hidden lg:inline">Q</span>
          </button>

          <button
            id="timeline-trim-right-btn"
            type="button"
            onClick={onTrimRightAtPlayhead}
            title="Trim cuối tới Playhead (W)"
            className="h-6 px-1.5 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-200 flex items-center gap-1"
          >
            <ArrowRightToLine className="w-3 h-3" />
            <span className="hidden lg:inline">W</span>
          </button>

          <div className="w-px h-4 bg-studio-border mx-0.5" />

          <button
            id="timeline-copy-btn"
            type="button"
            onClick={onCopySelected}
            title="Sao chép đối tượng đang chọn (Ctrl+C)"
            className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-300 hover:text-white"
          >
            Ctrl+C
          </button>
          <button
            id="timeline-paste-btn"
            type="button"
            onClick={onPasteAtPlayhead}
            title="Dán tại Playhead (Ctrl+V)"
            className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-300 hover:text-white"
          >
            Ctrl+V
          </button>
          <button
            id="timeline-duplicate-btn"
            type="button"
            onClick={onDuplicateSelected}
            title="Nhân bản thẳng hàng xuống Lane mới (Ctrl+D)"
            className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-studio-cyan flex items-center gap-1"
          >
            <Copy className="w-3 h-3" />
            <span>Ctrl+D</span>
          </button>

          <span className="hidden 2xl:inline text-[10px] text-slate-500 ml-1.5">
            Giữ trái 0.3s hoặc Chuột phải để kéo · Giữ chuột phải để tắt hút nam châm
          </span>
        </div>

        {/* Center/Right: Collapsible Media Track Toggles + Zoom */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            id="toggle-lyrics-only-btn"
            type="button"
            onClick={toggleLyricsOnly}
            title="Ẩn toàn bộ track Video/BGM để tập trung 100% cho Multi-Lane Lyrics"
            className={`h-6 px-2 rounded border text-[11px] font-medium flex items-center gap-1 transition-colors ${
              isLyricsOnly
                ? 'bg-studio-cyan text-slate-950 border-studio-cyan font-bold'
                : 'bg-studio-surface border-studio-border text-slate-300 hover:text-white'
            }`}
          >
            {isLyricsOnly ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
            <span>Chỉ hiện Lyrics</span>
          </button>

          {(
            [
              ['video02', 'V2'],
              ['video01', 'V1'],
              ['bgm', 'BGM'],
            ] as const
          ).map(([key, shortLbl]) => (
            <button
              key={key}
              id={`toggle-track-${key}-btn`}
              type="button"
              onClick={() =>
                onTrackVisibilityChange({
                  ...trackVisibility,
                  [key]: !trackVisibility[key],
                })
              }
              className={`hidden sm:inline-flex h-6 px-1.5 rounded border text-[10px] font-mono items-center transition-colors ${
                trackVisibility[key]
                  ? 'bg-studio-surface border-studio-cyan/50 text-studio-cyan'
                  : 'bg-studio-bg border-studio-border text-slate-500'
              }`}
            >
              {shortLbl}
            </button>
          ))}

          <div className="w-px h-4 bg-studio-border mx-0.5 hidden sm:block" />

          <button
            type="button"
            onClick={() => onPxPerSecChange(clamp(Math.round(pxPerSec * 0.8), 14, 240))}
            title="Thu nhỏ Timeline"
            className="w-6 h-6 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border flex items-center justify-center text-slate-300"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>

          <input
            aria-label="Thanh phóng đại Timeline"
            type="range"
            min={14}
            max={240}
            value={pxPerSec}
            onChange={(e) => onPxPerSecChange(Number(e.target.value))}
            className="w-16 sm:w-20 studio-slider hidden sm:block"
          />

          <button
            type="button"
            onClick={() => onPxPerSecChange(clamp(Math.round(pxPerSec * 1.25), 14, 240))}
            title="Phóng to Timeline"
            className="w-6 h-6 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border flex items-center justify-center text-slate-300"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          <button
            id="timeline-fit-zoom-btn"
            type="button"
            onClick={fitTimelineToViewport}
            title="Thu vừa toàn bộ nội dung (Shift + Z)"
            className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-200 flex items-center gap-1"
          >
            <Maximize2 className="w-3 h-3 text-studio-cyan" />
            <span className="hidden md:inline">Fit</span>
          </button>
        </div>
      </div>

      {/* Multi-Track Body (vertically & horizontally scrollable) */}
      <div
        ref={scrollContainerRef}
        onTouchStart={(e) => {
          if (e.touches.length === 2) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            pinchRef.current = {
              initialDist: Math.max(10, Math.hypot(dx, dy)),
              initialPxPerSec: pxPerSec,
            };
          }
        }}
        onTouchMove={(e) => {
          if (e.touches.length === 2 && pinchRef.current) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const dist = Math.max(10, Math.hypot(dx, dy));
            const factor = dist / pinchRef.current.initialDist;
            onPxPerSecChange(
              clamp(Math.round(pinchRef.current.initialPxPerSec * factor), 14, 240)
            );
          }
        }}
        onTouchEnd={() => {
          pinchRef.current = null;
        }}
        className="flex-1 min-h-0 overflow-auto bg-[#12131a] relative"
      >
        <div
          style={{ minWidth: `${trackPixelWidth + 136}px` }}
          className="min-h-full flex"
        >
          {/* Sticky Left Track Headers */}
          <div className="w-32 sm:w-36 shrink-0 sticky left-0 z-20 bg-studio-panel border-r border-studio-border flex flex-col text-[11px]">
            <div className="h-6 border-b border-studio-border px-2 flex items-center justify-between text-[10px] font-mono text-slate-400 shrink-0">
              <span>TRACKS</span>
              <button
                id="timeline-add-lane-btn"
                type="button"
                onClick={onAddPersistentLane}
                title="Thêm 1 tầng Depth Lane cho Lyrics"
                className="px-1 py-0.2 rounded bg-studio-surface hover:bg-studio-elevated text-studio-cyan flex items-center gap-0.5 text-[9px]"
              >
                <Plus className="w-2.5 h-2.5" />
                Lane
              </button>
            </div>

            {/* Persistent Multi-Lane Lyrics Headers (Lane 0 = Top Z-Order) */}
            <div
              style={{ height: `${lyricsSectionHeight}px` }}
              className="border-b border-studio-border/70 flex flex-col shrink-0"
            >
              {Array.from({ length: laneCount }).map((_, laneIdx) => {
                const hasClipsInLane = config.lyrics.some(
                  (s) => (s.laneIndex ?? 0) === laneIdx
                );
                return (
                  <div
                    key={`lane-hdr-${laneIdx}`}
                    style={{ height: `${LANE_ROW_HEIGHT}px` }}
                    className="px-2 border-b last:border-b-0 border-studio-border/40 flex items-center justify-between gap-1 text-rose-200 hover:bg-studio-surface/40"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      {laneIdx === 0 ? (
                        <Type className="w-3 h-3 text-studio-crimson shrink-0" />
                      ) : (
                        <Layers className="w-3 h-3 text-rose-400/75 shrink-0" />
                      )}
                      <span className="truncate font-medium text-[10px]">
                        {laneIdx === 0 ? 'Lyrics L1 (Top)' : `Lyrics L${laneIdx + 1}`}
                      </span>
                    </div>
                    {!hasClipsInLane && laneCount > 1 && (
                      <button
                        type="button"
                        onClick={() => onRemoveEmptyLane(laneIdx)}
                        title="Xóa thủ công Lane trống này"
                        className="p-0.5 rounded text-slate-500 hover:text-rose-400 shrink-0"
                      >
                        <Trash2 className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {trackVisibility.video02 && (
              <div
                onClick={() => onSelectItem({ kind: 'video02' })}
                className="h-9 border-b border-studio-border/60 px-2 flex items-center gap-1.5 text-emerald-300 cursor-pointer hover:bg-studio-surface/50 shrink-0"
              >
                <Video className="w-3.5 h-3.5 text-studio-spotify shrink-0" />
                <span className="truncate font-medium text-[10px]">Video 02 (6.58)</span>
              </div>
            )}

            {trackVisibility.video01 && (
              <div
                onClick={() => onSelectItem({ kind: 'video01' })}
                className="h-9 border-b border-studio-border/60 px-2 flex items-center gap-1.5 text-blue-300 cursor-pointer hover:bg-studio-surface/50 shrink-0"
              >
                <Video className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                <span className="truncate font-medium text-[10px]">Video 01 (Nền)</span>
              </div>
            )}

            {trackVisibility.bgm && (
              <div
                onClick={() => onSelectItem({ kind: 'bgm' })}
                className="h-12 px-2 flex items-center gap-1.5 text-studio-cyan cursor-pointer hover:bg-studio-surface/50 shrink-0"
              >
                <Music className="w-3.5 h-3.5 text-studio-cyan shrink-0" />
                <span className="truncate font-medium text-[10px]">BGM Audio</span>
              </div>
            )}
          </div>

          {/* Tracks Time Canvas */}
          <div
            ref={tracksAreaRef}
            style={{ width: `${trackPixelWidth}px` }}
            className="relative flex flex-col shrink-0"
          >
            {/* 1. Time Ruler (Left-click = Magnetic Snap, Right-click = Free Scrub Override) */}
            <div
              id="timeline-ruler"
              onPointerDown={(e) => {
                const rightFree = e.button === 2;
                if (rightFree) e.preventDefault();
                const raw = clientXToRawTime(e.clientX);
                const targets = collectTimelineSnapTargets(config);
                const snapped = snapSingleTimestamp({
                  rawTime: raw,
                  targets,
                  pxPerSec,
                  thresholdPx: 10,
                  disableSnap: rightFree,
                  minTime: 0,
                  maxTime: timelineLimit,
                });
                setSnapGuideTime(snapped.snapGuideTime);
                onSeek(snapped.time);
                setPlayheadScrub({ rightClickFree: rightFree });
              }}
              className="h-6 sticky top-0 z-10 border-b border-studio-border bg-studio-bg/95 relative cursor-ew-resize shrink-0"
            >
              {rulerTicks.map((tick) => (
                <div
                  key={tick.sec}
                  style={{ left: `${tick.sec * pxPerSec}px` }}
                  className="absolute top-0 bottom-0 flex flex-col justify-end pointer-events-none"
                >
                  {tick.major && (
                    <span className="text-[9px] font-mono text-slate-400 pl-1 leading-none mb-0.5">
                      {formatTimecode(tick.sec).slice(0, 5)}
                    </span>
                  )}
                  <div
                    className={`w-px ${
                      tick.major ? 'h-2.5 bg-slate-500' : 'h-1.5 bg-slate-700'
                    }`}
                  />
                </div>
              ))}

              {/* Subtle +30s Headroom zone marker */}
              <div
                style={{ left: `${lastObjectEnd * pxPerSec}px` }}
                className="absolute top-0.5 px-1.5 py-0.2 rounded bg-studio-surface/80 text-[8px] font-mono text-slate-500 pointer-events-none"
              >
                +30s vùng mở rộng ({timelineLimit.toFixed(0)}s)
              </div>
            </div>

            {/* 2. Multi-Lane Lyrics Section */}
            <div
              ref={lyricsLanesRef}
              style={{ height: `${lyricsSectionHeight}px` }}
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  onSeek(clientXToRawTime(e.clientX));
                }
              }}
              className="border-b border-studio-border/60 relative shrink-0"
            >
              {/* Background Lane Grid Dividers */}
              {Array.from({ length: laneCount }).map((_, idx) => (
                <div
                  key={`lane-row-bg-${idx}`}
                  style={{
                    top: `${idx * LANE_ROW_HEIGHT}px`,
                    height: `${LANE_ROW_HEIGHT}px`,
                  }}
                  className="absolute inset-x-0 border-b last:border-b-0 border-studio-border/30 pointer-events-none"
                />
              ))}

              {/* Lyric Segment Clips */}
              {config.lyrics.map((seg) => {
                const isDraggingThis =
                  activeClipDrag !== null &&
                  'segmentId' in activeClipDrag.target &&
                  activeClipDrag.target.segmentId === seg.id;

                const isHoldingThis = holdingSegmentId === seg.id;
                const isStagingThis = stagedSpawn?.segmentId === seg.id;

                const effStart = isDraggingThis
                  ? activeClipDrag.previewStart ?? seg.startTime
                  : isStagingThis
                    ? stagedSpawn.fromStartTime
                    : seg.startTime;

                const effEnd = isDraggingThis
                  ? activeClipDrag.previewEnd ?? seg.endTime
                  : isStagingThis
                    ? stagedSpawn.fromEndTime
                    : seg.endTime;

                const effLane = isDraggingThis
                  ? activeClipDrag.previewLane ?? seg.laneIndex ?? 0
                  : isStagingThis
                    ? stagedSpawn.fromLaneIndex
                    : seg.laneIndex ?? 0;

                const left = effStart * pxPerSec;
                const width = Math.max(18, (effEnd - effStart) * pxPerSec);
                const top = effLane * LANE_ROW_HEIGHT + 3;
                const height = LANE_ROW_HEIGHT - 6;

                const isSel =
                  selectedItem.kind === 'lyric' && selectedItem.segmentId === seg.id;

                return (
                  <div
                    key={seg.id}
                    data-segment-id={seg.id}
                    data-lane-index={seg.laneIndex ?? 0}
                    style={{
                      left: `${left}px`,
                      top: `${top}px`,
                      width: `${width}px`,
                      height: `${height}px`,
                      opacity: isDraggingThis ? 0.55 : 1,
                      transition: isDraggingThis ? 'none' : EASED_TRANSITION,
                      zIndex: isDraggingThis ? 25 : isSel ? 15 : 10,
                    }}
                    onPointerDown={(e) =>
                      handleClipPointerDown(e, {
                        kind: 'lyric-move',
                        segmentId: seg.id,
                        origStart: seg.startTime,
                        origEnd: seg.endTime,
                        origLane: seg.laneIndex ?? 0,
                      })
                    }
                    className={`absolute rounded-md border px-2 flex items-center overflow-hidden touch-none ${
                      isDraggingThis
                        ? 'cursor-grabbing bg-rose-600/60 border-studio-cyan ring-2 ring-studio-cyan shadow-xl'
                        : isHoldingThis
                          ? 'cursor-grab bg-rose-600/45 border-studio-cyan ring-1 ring-studio-cyan/70'
                          : isSel
                            ? 'cursor-pointer bg-rose-600/35 border-studio-cyan ring-1 ring-studio-cyan/50'
                            : 'cursor-pointer bg-rose-900/40 border-rose-500/50 hover:border-rose-400'
                    }`}
                  >
                    {/* Left Trim Handle */}
                    <div
                      onPointerDown={(e) =>
                        handleClipPointerDown(e, {
                          kind: 'lyric-start',
                          segmentId: seg.id,
                          origStart: seg.startTime,
                          origEnd: seg.endTime,
                          origLane: seg.laneIndex ?? 0,
                        })
                      }
                      className="absolute left-0 top-0 bottom-0 w-2 bg-rose-400/50 hover:bg-studio-cyan cursor-ew-resize"
                    />
                    <span className="text-[10px] font-medium text-rose-100 truncate pointer-events-none">
                      {seg.lines.map((l) => l.text).join(' / ')}
                    </span>
                    {/* Right Trim Handle */}
                    <div
                      onPointerDown={(e) =>
                        handleClipPointerDown(e, {
                          kind: 'lyric-end',
                          segmentId: seg.id,
                          origStart: seg.startTime,
                          origEnd: seg.endTime,
                          origLane: seg.laneIndex ?? 0,
                        })
                      }
                      className="absolute right-0 top-0 bottom-0 w-2 bg-rose-400/50 hover:bg-studio-cyan cursor-ew-resize"
                    />
                  </div>
                );
              })}
            </div>

            {/* 3. Track 2: Video 02 Active Bar */}
            {trackVisibility.video02 && (
              <div
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) {
                    onSeek(clientXToRawTime(e.clientX));
                  }
                }}
                className="h-9 border-b border-studio-border/50 relative shrink-0"
              >
                <div
                  style={{
                    left: `${config.activeBar.activateAt * pxPerSec}px`,
                    width: `${Math.max(
                      24,
                      (Math.max(lastObjectEnd, config.activeBar.activateAt + 1) -
                        config.activeBar.activateAt) *
                        pxPerSec
                    )}px`,
                    opacity:
                      activeClipDrag?.target.kind === 'v2-activate' ? 0.55 : 1,
                    transition:
                      activeClipDrag?.target.kind === 'v2-activate'
                        ? 'none'
                        : EASED_TRANSITION,
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectItem({ kind: 'video02' });
                  }}
                  className={`absolute top-1 bottom-1 rounded-md border px-2.5 flex items-center justify-between overflow-hidden ${
                    selectedItem.kind === 'video02'
                      ? 'bg-emerald-600/35 border-studio-cyan ring-1 ring-studio-cyan/50'
                      : 'bg-emerald-900/35 border-studio-spotify/60 hover:border-studio-spotify'
                  }`}
                >
                  <div
                    onPointerDown={(e) =>
                      handleClipPointerDown(e, {
                        kind: 'v2-activate',
                        origActivateAt: config.activeBar.activateAt,
                      })
                    }
                    title="Giữ 0.3s hoặc Chuột phải để kéo đổi mốc Blur & Video 02"
                    className="absolute left-0 top-0 bottom-0 w-2.5 bg-studio-spotify/70 hover:bg-studio-cyan cursor-ew-resize"
                  />
                  <span className="text-[10px] font-medium text-emerald-100 truncate pointer-events-none pl-1">
                    Dải 6.58:1 ({config.video02.fileName}) + Blur σ={config.activeBar.blurStrength}
                  </span>
                  <span className="text-[9px] font-mono text-emerald-300 pointer-events-none">
                    {config.activeBar.activateAt.toFixed(2)}s
                  </span>
                </div>
              </div>
            )}

            {/* 4. Track 3: Video 01 Base */}
            {trackVisibility.video01 && (
              <div
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) {
                    onSeek(clientXToRawTime(e.clientX));
                  }
                }}
                className="h-9 border-b border-studio-border/50 relative shrink-0"
              >
                <div
                  style={{
                    left: '0px',
                    width: `${v1EffDur * pxPerSec}px`,
                    opacity: activeClipDrag?.target.kind === 'v1-end' ? 0.55 : 1,
                    transition:
                      activeClipDrag?.target.kind === 'v1-end' ? 'none' : EASED_TRANSITION,
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectItem({ kind: 'video01' });
                  }}
                  className={`absolute top-1 bottom-1 rounded-md border px-2 flex items-center justify-between overflow-hidden ${
                    selectedItem.kind === 'video01'
                      ? 'bg-blue-600/35 border-studio-cyan ring-1 ring-studio-cyan/50'
                      : 'bg-blue-900/35 border-blue-500/50 hover:border-blue-400'
                  }`}
                >
                  <span className="text-[10px] font-medium text-blue-100 truncate pointer-events-none">
                    {config.video01.fileName} ({config.video01.speed.toFixed(2)}x ·{' '}
                    {config.render.aspectRatioPreset})
                  </span>
                  <div
                    onPointerDown={(e) =>
                      handleClipPointerDown(e, {
                        kind: 'v1-end',
                        origTrimEnd: config.video01.trimEnd,
                      })
                    }
                    className="absolute right-0 top-0 bottom-0 w-2 bg-blue-400/60 hover:bg-studio-cyan cursor-ew-resize"
                  />
                </div>

                {v1EffDur < lastObjectEnd - 0.05 && (
                  <div
                    style={{
                      left: `${v1EffDur * pxPerSec}px`,
                      width: `${(lastObjectEnd - v1EffDur) * pxPerSec}px`,
                    }}
                    className="absolute top-1.5 bottom-1.5 rounded-r border border-dashed border-blue-400/40 bg-blue-950/20 px-2 flex items-center overflow-hidden pointer-events-none"
                  >
                    <span className="text-[9px] font-mono text-blue-300/75 truncate">
                      Giữ khung cuối (tpad=clone)
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* 5. Track 4: BGM Audio Waveform */}
            {trackVisibility.bgm && (
              <div
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) {
                    onSeek(clientXToRawTime(e.clientX));
                  }
                }}
                className="h-12 relative shrink-0"
              >
                <div
                  style={{
                    left: '0px',
                    width: `${Math.max(20, bgmEffDur * pxPerSec)}px`,
                    opacity: activeClipDrag?.target.kind === 'bgm-end' ? 0.55 : 1,
                    transition:
                      activeClipDrag?.target.kind === 'bgm-end' ? 'none' : EASED_TRANSITION,
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectItem({ kind: 'bgm' });
                  }}
                  className={`absolute top-1 bottom-1 rounded-md border px-2 flex flex-col justify-between overflow-hidden ${
                    selectedItem.kind === 'bgm'
                      ? 'bg-cyan-900/35 border-studio-cyan ring-1 ring-studio-cyan/50'
                      : 'bg-cyan-950/40 border-studio-cyan/40 hover:border-studio-cyan/80'
                  }`}
                >
                  <div className="flex items-center justify-between text-[9px] text-cyan-200/90 z-10 pointer-events-none pt-0.5">
                    <span className="truncate font-medium">
                      {config.bgm.fileName} ({config.bgm.speed.toFixed(2)}x ·{' '}
                      {Math.round(config.bgm.volume * 100)}%)
                    </span>
                    <span className="font-mono">{bgmEffDur.toFixed(2)}s</span>
                  </div>

                  <div className="h-5 w-full flex items-end gap-[1.5px] pb-0.5 pointer-events-none">
                    {waveformPeaks.map((peak, idx) => (
                      <div
                        key={idx}
                        style={{ height: `${Math.round(peak * 100)}%` }}
                        className="flex-1 min-w-[1px] bg-studio-cyan/70 rounded-t-[1px]"
                      />
                    ))}
                  </div>

                  <div
                    onPointerDown={(e) =>
                      handleClipPointerDown(e, {
                        kind: 'bgm-end',
                        origTrimEnd: config.bgm.trimEnd,
                      })
                    }
                    className="absolute right-0 top-0 bottom-0 w-2 bg-studio-cyan/70 hover:bg-white cursor-ew-resize z-20"
                  />
                </div>
              </div>
            )}

            {/* Magnetic Snap Vertical Guide Line */}
            {snapGuideTime !== null && (
              <div
                id="timeline-magnetic-snap-guide"
                style={{ left: `${snapGuideTime * pxPerSec}px` }}
                className="absolute top-0 bottom-0 w-[1.5px] bg-studio-cyan shadow-[0_0_10px_#00d2d3] z-30 pointer-events-none"
              >
                <div className="absolute top-6 left-1 px-1.5 py-0.5 rounded bg-studio-cyan text-slate-950 font-mono text-[9px] font-bold whitespace-nowrap shadow">
                  SNAP {snapGuideTime.toFixed(2)}s
                </div>
              </div>
            )}

            {/* Playhead Cursor */}
            <div
              id="timeline-playhead"
              style={{ left: `${playheadLeft}px` }}
              onPointerDown={(e) => {
                e.stopPropagation();
                const rightFree = e.button === 2;
                if (rightFree) e.preventDefault();
                setPlayheadScrub({ rightClickFree: rightFree });
              }}
              className="absolute top-0 bottom-0 w-4 -ml-2 cursor-ew-resize z-30 flex flex-col items-center group touch-none"
            >
              <div className="w-3 h-3 bg-white rotate-45 -mt-1.5 rounded-[2px] border border-slate-900 shadow group-hover:bg-studio-cyan transition-colors" />
              <div className="w-[1.5px] flex-1 bg-white group-hover:bg-studio-cyan shadow-[0_0_6px_rgba(255,255,255,0.8)]" />
              {playheadScrub?.rightClickFree && (
                <div className="absolute top-7 px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 font-mono text-[9px] font-bold whitespace-nowrap shadow">
                  TỰ DO (Tắt Snap)
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
