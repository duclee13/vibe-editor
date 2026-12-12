'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  GripHorizontal,
  GripVertical,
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
  LyricSegment,
  ProjectConfig,
  computeTimelineLimit,
  getEffectiveBgmDuration,
  getEffectiveVideoDuration,
  getLongestTimelineObjectEnd,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import {
  collectTimelineSnapTargets,
  compactLyricLanes,
  resolveNonOverlappingLane,
  snapIntervalEdges,
  snapSingleTimestamp,
  trimLyricSegmentLeft,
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
  selectedSegmentIds: string[];
  selectedLayerIndex: number | null;
  spawnOrigins: SpawnAnimationOrigin[];
  onClearSpawnOrigins: () => void;
  onSelectItem: (item: SelectedTimelineItem) => void;
  onToggleSelectSegment: (segmentId: string, multi: boolean) => void;
  onSelectLayer: (laneIndex: number) => void;
  onClearSelection: () => void;
  onDeleteSelected: () => void;
  onReorderLayer: (fromLane: number, toLane: number) => void;
  onDeleteLayer: (laneIndex: number) => void;
  onSeek: (time: number) => void;
  onSplitAtPlayhead: () => void;
  onTrimLeftAtPlayhead: () => void;
  onTrimRightAtPlayhead: () => void;
  onCopySelected: () => void;
  onPasteAtPlayhead: () => void;
  onDuplicateSelected: () => void;
  onAddLane: () => void;
  onRegisterFitZoomHandler?: (fn: () => void) => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

interface BatchItemOrigin {
  id: string;
  origStart: number;
  origEnd: number;
  origLane: number;
}

type ArmedClipKind =
  | {
      kind: 'lyric-batch-move';
      primaryId: string;
      primaryStart: number;
      primaryEnd: number;
      primaryLane: number;
      items: BatchItemOrigin[];
    }
  | {
      kind: 'lyric-start' | 'lyric-end';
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
  deltaSec: number;
  deltaLane: number;
  previewStart?: number;
  previewEnd?: number;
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
  selectedSegmentIds,
  selectedLayerIndex,
  spawnOrigins,
  onClearSpawnOrigins,
  onSelectItem,
  onToggleSelectSegment,
  onSelectLayer,
  onClearSelection,
  onDeleteSelected,
  onReorderLayer,
  onDeleteLayer,
  onSeek,
  onSplitAtPlayhead,
  onTrimLeftAtPlayhead,
  onTrimRightAtPlayhead,
  onCopySelected,
  onPasteAtPlayhead,
  onDuplicateSelected,
  onAddLane,
  onRegisterFitZoomHandler,
  onUpdateConfig,
}: TimelinePanelProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const rulerScrollRef = useRef<HTMLDivElement | null>(null);
  const rulerInnerRef = useRef<HTMLDivElement | null>(null);
  const tracksAreaRef = useRef<HTMLDivElement | null>(null);
  const lyricsLanesRef = useRef<HTMLDivElement | null>(null);

  const [playheadScrub, setPlayheadScrub] = useState<PlayheadScrubState | null>(null);
  const [activeClipDrag, setActiveClipDrag] = useState<ActiveClipDrag | null>(null);
  const [holdingSegmentIds, setHoldingSegmentIds] = useState<Set<string>>(new Set());
  const [snapGuideTime, setSnapGuideTime] = useState<number | null>(null);
  const [isResizingHeight, setIsResizingHeight] = useState(false);

  // Layer header vertical drag-reorder state
  const [layerDrag, setLayerDrag] = useState<{
    fromLane: number;
    overLane: number;
  } | null>(null);

  // Smooth spawn animation staging for batch Ctrl+D / Ctrl+V
  const [stagedSpawnMap, setStagedSpawnMap] = useState<Map<string, SpawnAnimationOrigin>>(
    new Map()
  );
  const clearSpawnRef = useRef(onClearSpawnOrigins);
  clearSpawnRef.current = onClearSpawnOrigins;

  useEffect(() => {
    if (!spawnOrigins || spawnOrigins.length === 0) return;
    const m = new Map<string, SpawnAnimationOrigin>();
    for (const o of spawnOrigins) m.set(o.segmentId, o);
    setStagedSpawnMap(m);
    const timer = setTimeout(() => {
      setStagedSpawnMap(new Map());
      clearSpawnRef.current();
    }, 35);
    return () => clearTimeout(timer);
  }, [spawnOrigins]);

  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingHoldRef = useRef<{
    target: ArmedClipKind;
    downX: number;
    downY: number;
    latestX: number;
    latestY: number;
    narrowToSegmentIdOnQuickClick?: string;
  } | null>(null);

  const pinchRef = useRef<{ initialDist: number; initialPxPerSec: number } | null>(null);

  const selectedSet = useMemo(() => new Set(selectedSegmentIds), [selectedSegmentIds]);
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
    const usableW = Math.max(240, el.clientWidth - 180);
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

  // Sync ruler scrollLeft strictly with tracks horizontal scroll (1:1 zero lag)
  const handleTracksScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    if (rulerScrollRef.current) {
      rulerScrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
    }
  }, []);

  const clientXToRawTime = useCallback(
    (clientX: number): number => {
      const refEl = tracksAreaRef.current ?? rulerInnerRef.current;
      if (!refEl) return 0;
      const rect = refEl.getBoundingClientRect();
      const x = clientX - rect.left;
      return clamp(x / pxPerSec, 0, timelineLimit);
    },
    [pxPerSec, timelineLimit]
  );

  // Smart Auto-Scroll Following Playhead
  useEffect(() => {
    if (playheadScrub || activeClipDrag) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    const headerOffset = 152;
    const viewLeft = container.scrollLeft;
    const viewWidth = Math.max(120, container.clientWidth - headerOffset);

    const playheadPx = currentTime * pxPerSec;
    const rightVisibleEdge = viewLeft + viewWidth - 18;

    if (playheadPx < viewLeft || playheadPx > rightVisibleEdge) {
      const desiredLeft = Math.max(0, playheadPx - 24);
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
      if (rulerScrollRef.current) {
        rulerScrollRef.current.scrollLeft = nextScroll;
      }
    }
  }, [activeClipDrag, currentTime, isPlaying, lastObjectEnd, playheadScrub, pxPerSec]);

  const clearPendingHold = useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    pendingHoldRef.current = null;
    setHoldingSegmentIds(new Set());
  }, []);

  // Build batch drag target for lyric clip
  const buildLyricBatchTarget = useCallback(
    (clickedSeg: LyricSegment, activeIds: string[]): ArmedClipKind => {
      const idSet = new Set(activeIds.includes(clickedSeg.id) ? activeIds : [clickedSeg.id]);
      const items: BatchItemOrigin[] = config.lyrics
        .filter((s) => idSet.has(s.id))
        .map((s) => ({
          id: s.id,
          origStart: s.startTime,
          origEnd: s.endTime,
          origLane: s.laneIndex ?? 0,
        }));

      return {
        kind: 'lyric-batch-move',
        primaryId: clickedSeg.id,
        primaryStart: clickedSeg.startTime,
        primaryEnd: clickedSeg.endTime,
        primaryLane: clickedSeg.laneIndex ?? 0,
        items,
      };
    },
    [config.lyrics]
  );

  // Clip pointer down with:
  // - Ctrl/Cmd + Left-click => multi-select toggle (no drag)
  // - Quick Left-click (<300ms) => select ONLY, never moves!
  // - Left-click press-and-hold 300ms => arm single or batch drag
  // - Right-click (button === 2) => arm immediate single or batch drag + free snap override
  const handleLyricClipPointerDown = useCallback(
    (e: React.PointerEvent, seg: LyricSegment) => {
      e.stopPropagation();
      clearPendingHold();

      const isMultiMod = e.ctrlKey || e.metaKey;

      // Ctrl/Cmd + Click -> Toggle selection cleanly without arming drag
      if (e.button === 0 && isMultiMod) {
        onToggleSelectSegment(seg.id, true);
        return;
      }

      const alreadyInMulti = selectedSet.has(seg.id) && selectedSegmentIds.length > 1;
      const effectiveIds = alreadyInMulti ? selectedSegmentIds : [seg.id];

      if (!alreadyInMulti) {
        onToggleSelectSegment(seg.id, false);
      }

      const target = buildLyricBatchTarget(seg, effectiveIds);

      if (e.button === 2) {
        e.preventDefault();
        setActiveClipDrag({
          target,
          armedClientX: e.clientX,
          armedClientY: e.clientY,
          rightClickFree: true,
          deltaSec: 0,
          deltaLane: 0,
        });
        return;
      }

      if (e.button !== 0) return;

      setHoldingSegmentIds(new Set(effectiveIds));
      pendingHoldRef.current = {
        target,
        downX: e.clientX,
        downY: e.clientY,
        latestX: e.clientX,
        latestY: e.clientY,
        narrowToSegmentIdOnQuickClick: alreadyInMulti ? seg.id : undefined,
      };

      holdTimerRef.current = setTimeout(() => {
        const pending = pendingHoldRef.current;
        if (!pending) return;
        setHoldingSegmentIds(new Set());
        setActiveClipDrag({
          target: pending.target,
          armedClientX: pending.latestX,
          armedClientY: pending.latestY,
          rightClickFree: false,
          deltaSec: 0,
          deltaLane: 0,
        });
        pendingHoldRef.current = null;
        holdTimerRef.current = null;
      }, HOLD_ARM_MS);
    },
    [
      buildLyricBatchTarget,
      clearPendingHold,
      onToggleSelectSegment,
      selectedSegmentIds,
      selectedSet,
    ]
  );

  // Generic handle pointer down (trim handles & media tracks) with same 300ms / right-click protection
  const handleEdgePointerDown = useCallback(
    (e: React.PointerEvent, target: ArmedClipKind) => {
      e.stopPropagation();
      clearPendingHold();

      if (target.kind === 'lyric-start' || target.kind === 'lyric-end') {
        onToggleSelectSegment(target.segmentId, false);
      } else if (target.kind === 'v2-activate') {
        onSelectItem({ kind: 'video02' });
      } else if (target.kind === 'v1-end') {
        onSelectItem({ kind: 'video01' });
      } else if (target.kind === 'bgm-end') {
        onSelectItem({ kind: 'bgm' });
      }

      if (e.button === 2) {
        e.preventDefault();
        setActiveClipDrag({
          target,
          armedClientX: e.clientX,
          armedClientY: e.clientY,
          rightClickFree: true,
          deltaSec: 0,
          deltaLane: 0,
          previewStart: 'origStart' in target ? target.origStart : undefined,
          previewEnd: 'origEnd' in target ? target.origEnd : undefined,
        });
        return;
      }

      if (e.button !== 0) return;

      if ('segmentId' in target) {
        setHoldingSegmentIds(new Set([target.segmentId]));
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
        setHoldingSegmentIds(new Set());
        setActiveClipDrag({
          target: pending.target,
          armedClientX: pending.latestX,
          armedClientY: pending.latestY,
          rightClickFree: false,
          deltaSec: 0,
          deltaLane: 0,
          previewStart: 'origStart' in pending.target ? pending.target.origStart : undefined,
          previewEnd: 'origEnd' in pending.target ? pending.target.origEnd : undefined,
        });
        pendingHoldRef.current = null;
        holdTimerRef.current = null;
      }, HOLD_ARM_MS);
    },
    [clearPendingHold, onSelectItem, onToggleSelectSegment]
  );

  // Pre-arm jitter/quick-release guard (<300ms -> select only, zero movement)
  useEffect(() => {
    const onPreMove = (e: PointerEvent) => {
      const pending = pendingHoldRef.current;
      if (!pending) return;
      pending.latestX = e.clientX;
      pending.latestY = e.clientY;
      const dist = Math.hypot(e.clientX - pending.downX, e.clientY - pending.downY);
      if (dist > JITTER_TOLERANCE_PX) {
        clearPendingHold();
      }
    };
    const onPreUp = () => {
      const pending = pendingHoldRef.current;
      if (!pending) return;
      const narrowId = pending.narrowToSegmentIdOnQuickClick;
      clearPendingHold();
      if (narrowId) {
        onToggleSelectSegment(narrowId, false);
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
  }, [clearPendingHold, onToggleSelectSegment]);

  // Playhead Magnetic Scrubbing + Right-Click Free Override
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

  // Active Single / Batch Clip Drag Move & Drop + Auto-Cleanup Empty Layers
  useEffect(() => {
    if (!activeClipDrag) return;

    const handleMove = (e: PointerEvent) => {
      const rawDeltaSec = (e.clientX - activeClipDrag.armedClientX) / pxPerSec;
      const rightFree = activeClipDrag.rightClickFree || (e.buttons & 2) !== 0;
      const t = activeClipDrag.target;

      if (t.kind === 'lyric-batch-move') {
        const draggedIds = new Set(t.items.map((it) => it.id));
        const snapTargets = collectTimelineSnapTargets(config, {
          excludeSegmentIds: draggedIds,
          includePlayheadTime: currentTime,
        });

        const minOrigStart = Math.min(...t.items.map((it) => it.origStart));
        const maxOrigEnd = Math.max(...t.items.map((it) => it.origEnd));
        const minDelta = -minOrigStart;
        const maxDelta = Math.max(minDelta, timelineLimit - maxOrigEnd);

        const primaryDur = Math.max(0.3, t.primaryEnd - t.primaryStart);
        const clampedPrimaryStart = clamp(
          t.primaryStart + clamp(rawDeltaSec, minDelta, maxDelta),
          0,
          Math.max(0, timelineLimit - primaryDur)
        );

        const snapped = snapIntervalEdges({
          rawStart: clampedPrimaryStart,
          duration: primaryDur,
          targets: snapTargets,
          pxPerSec,
          thresholdPx: 10,
          disableSnap: rightFree,
          maxLimit: timelineLimit,
        });

        const finalDeltaSec = clamp(
          snapped.startTime - t.primaryStart,
          minDelta,
          maxDelta
        );
        setSnapGuideTime(snapped.snapGuideTime);

        const minOrigLane = Math.min(...t.items.map((it) => it.origLane));
        const rawDeltaLane = Math.round(
          (e.clientY - activeClipDrag.armedClientY) / LANE_ROW_HEIGHT
        );
        const finalDeltaLane = Math.max(-minOrigLane, Math.min(laneCount, rawDeltaLane));

        setActiveClipDrag((prev) =>
          prev
            ? { ...prev, deltaSec: finalDeltaSec, deltaLane: finalDeltaLane }
            : null
        );
        return;
      }

      if (t.kind === 'lyric-start' || t.kind === 'lyric-end') {
        const snapTargets = collectTimelineSnapTargets(config, {
          excludeSegmentIds: t.segmentId,
          includePlayheadTime: currentTime,
        });

        if (t.kind === 'lyric-start') {
          const snapped = snapSingleTimestamp({
            rawTime: t.origStart + rawDeltaSec,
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
                }
              : null
          );
          return;
        }

        const snapped = snapSingleTimestamp({
          rawTime: t.origEnd + rawDeltaSec,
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
          rawTime: t.origActivateAt + rawDeltaSec,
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
            Number((t.origTrimEnd + rawDeltaSec * prev.video01.speed).toFixed(2)),
            prev.video01.trimStart + 0.3,
            prev.video01.duration
          );
          return { ...prev, video01: { ...prev.video01, trimEnd: nextTrimEnd } };
        });
        return;
      }

      if (t.kind === 'bgm-end') {
        onUpdateConfig((prev) => {
          const nextTrimEnd = clamp(
            Number((t.origTrimEnd + rawDeltaSec * prev.bgm.speed).toFixed(2)),
            prev.bgm.trimStart + 0.5,
            prev.bgm.duration
          );
          return { ...prev, bgm: { ...prev.bgm, trimEnd: nextTrimEnd } };
        });
      }
    };

    const handleUp = () => {
      const snap = activeClipDrag;
      setSnapGuideTime(null);

      if (snap && snap.target.kind === 'lyric-batch-move') {
        const movedIds = new Set(snap.target.items.map((i) => i.id));
        const originById = new Map(snap.target.items.map((i) => [i.id, i]));
        const dSec = snap.deltaSec;
        const dLane = snap.deltaLane;

        if (Math.abs(dSec) > 0.001 || dLane !== 0) {
          onUpdateConfig((prev) => {
            const stationary = prev.lyrics.filter((s) => !movedIds.has(s.id));
            const placed: LyricSegment[] = [...stationary];
            let runningLaneCount = Math.max(1, prev.lyricLaneCount ?? laneCount);

            // Process moved items sorted by original lane & startTime so relative stacking is preserved
            const toPlace = prev.lyrics
              .filter((s) => movedIds.has(s.id))
              .sort((a, b) => (a.laneIndex ?? 0) - (b.laneIndex ?? 0) || a.startTime - b.startTime);

            for (const seg of toPlace) {
              const orig = originById.get(seg.id);
              const nextStart = Number(
                Math.max(0, (orig?.origStart ?? seg.startTime) + dSec).toFixed(3)
              );
              const dur = Math.max(
                0.3,
                (orig ? orig.origEnd - orig.origStart : seg.endTime - seg.startTime)
              );
              const nextEnd = Number((nextStart + dur).toFixed(3));
              const prefLane = Math.max(0, (orig?.origLane ?? seg.laneIndex ?? 0) + dLane);

              const resolved = resolveNonOverlappingLane({
                segments: placed,
                startTime: nextStart,
                endTime: nextEnd,
                preferredLane: prefLane,
                currentLaneCount: runningLaneCount,
              });
              runningLaneCount = resolved.nextLaneCount;

              const shift = nextStart - seg.startTime;
              placed.push({
                ...seg,
                startTime: nextStart,
                endTime: nextEnd,
                laneIndex: resolved.laneIndex,
                lines: seg.lines.map((ln) => ({
                  ...ln,
                  manualStartTime: Number(Math.max(0, ln.manualStartTime + shift).toFixed(3)),
                  words: ln.words.map((w) => ({
                    ...w,
                    startTime:
                      w.startTime !== null
                        ? Number(Math.max(0, w.startTime + shift).toFixed(3))
                        : null,
                  })),
                })),
              });
            }

            // Auto-Delete Empty Layers cleanly after moving clips!
            const compacted = compactLyricLanes(placed);
            return {
              ...prev,
              lyricLaneCount: compacted.laneCount,
              lyrics: compacted.lyrics,
            };
          });
        }
      } else if (
        snap &&
        (snap.target.kind === 'lyric-start' || snap.target.kind === 'lyric-end')
      ) {
        const segId = snap.target.segmentId;
        const nextStart = snap.previewStart ?? snap.target.origStart;
        const nextEnd = snap.previewEnd ?? snap.target.origEnd;
        const prefLane = snap.target.origLane;

        onUpdateConfig((prev) => {
          const resolved = resolveNonOverlappingLane({
            segments: prev.lyrics,
            startTime: nextStart,
            endTime: nextEnd,
            preferredLane: prefLane,
            currentLaneCount: prev.lyricLaneCount ?? laneCount,
            excludeSegmentId: segId,
          });
          const updated = prev.lyrics.map((seg) => {
            if (seg.id !== segId) return seg;
            if (snap.target.kind === 'lyric-start') {
              return {
                ...trimLyricSegmentLeft(seg, nextStart),
                laneIndex: resolved.laneIndex,
              };
            }
            return {
              ...seg,
              endTime: Number(nextEnd.toFixed(3)),
              laneIndex: resolved.laneIndex,
            };
          });
          const compacted = compactLyricLanes(updated);
          return {
            ...prev,
            lyricLaneCount: compacted.laneCount,
            lyrics: compacted.lyrics,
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

  // Layer Header Pointer Drag-to-Reorder Depth
  useEffect(() => {
    if (!layerDrag) return;
    const onMove = (e: PointerEvent) => {
      const lanesEl = lyricsLanesRef.current;
      if (!lanesEl) return;
      const rect = lanesEl.getBoundingClientRect();
      const idx = clamp(Math.floor((e.clientY - rect.top) / LANE_ROW_HEIGHT), 0, laneCount - 1);
      setLayerDrag((prev) => (prev ? { ...prev, overLane: idx } : null));
    };
    const onUp = () => {
      if (layerDrag.fromLane !== layerDrag.overLane) {
        onReorderLayer(layerDrag.fromLane, layerDrag.overLane);
      }
      setLayerDrag(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [laneCount, layerDrag, onReorderLayer]);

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
      <div className="h-9 px-2.5 sm:px-3 border-b border-studio-border bg-studio-bg/85 flex items-center justify-between gap-1.5 text-xs overflow-x-auto shrink-0">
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
            title="Sao chép (Ctrl+C)"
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
            title="Nhân bản thẳng hàng xuống tầng mới (Ctrl+D)"
            className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-studio-cyan flex items-center gap-1"
          >
            <Copy className="w-3 h-3" />
            <span>Ctrl+D</span>
          </button>

          {selectedSegmentIds.length > 0 && (
            <button
              id="timeline-delete-selected-btn"
              type="button"
              onClick={onDeleteSelected}
              title="Xóa đối tượng đang chọn (Delete / Backspace)"
              className="h-6 px-2 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-[11px] text-rose-300 flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" />
              <span>Xóa ({selectedSegmentIds.length})</span>
            </button>
          )}

          <span className="hidden 2xl:inline text-[10px] text-slate-500 ml-1">
            Ctrl+Click chọn nhiều · Ctrl+A chọn hết · Del xóa · Esc bỏ chọn
          </span>
        </div>

        {/* Right: Track Visibility + Zoom */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            id="toggle-lyrics-only-btn"
            type="button"
            onClick={toggleLyricsOnly}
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
            title="Thu nhỏ"
            className="w-6 h-6 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border flex items-center justify-center text-slate-300"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>

          <input
            aria-label="Phóng đại Timeline"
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
            title="Phóng to"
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

      {/* ======================================================================== */}
      {/* DEDICATED OPAQUE STICKY HEADER ROW (PHYSICALLY ABOVE ALL TRACK CLIPS!)    */}
      {/* ======================================================================== */}
      <div className="h-7 shrink-0 flex bg-[#0f1014] border-b border-studio-border relative z-40">
        {/* Left Corner Cell */}
        <div className="w-36 sm:w-44 shrink-0 bg-studio-panel border-r border-studio-border px-2 flex items-center justify-between text-[10px] font-mono text-slate-400">
          <span>LAYERS</span>
          <button
            id="timeline-add-lane-btn"
            type="button"
            onClick={onAddLane}
            title="Thêm tầng Lyrics mới"
            className="px-1.5 py-0.5 rounded bg-studio-surface hover:bg-studio-elevated text-studio-cyan flex items-center gap-0.5 text-[9px] font-semibold"
          >
            <Plus className="w-2.5 h-2.5" />
            Layer
          </button>
        </div>

        {/* Synchronized Horizontal Time Ruler Viewport (Zero Clip Overlap Guaranteed) */}
        <div
          ref={rulerScrollRef}
          className="flex-1 overflow-x-hidden overflow-y-hidden bg-[#0f1014] relative"
        >
          <div
            id="timeline-ruler"
            ref={rulerInnerRef}
            style={{ width: `${trackPixelWidth}px` }}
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
            className="h-full relative cursor-ew-resize"
          >
            {rulerTicks.map((tick) => (
              <div
                key={tick.sec}
                style={{ left: `${tick.sec * pxPerSec}px` }}
                className="absolute top-0 bottom-0 flex flex-col justify-end pointer-events-none"
              >
                {tick.major && (
                  <span className="text-[10px] font-mono text-slate-300 pl-1 leading-none mb-0.5">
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

            {/* +30s headroom zone badge */}
            <div
              style={{ left: `${lastObjectEnd * pxPerSec + 6}px` }}
              className="absolute top-1 px-1.5 py-0.2 rounded bg-studio-surface/90 text-[8px] font-mono text-slate-400 pointer-events-none"
            >
              +30s ({timelineLimit.toFixed(0)}s)
            </div>

            {/* Snap Badge in Ruler */}
            {snapGuideTime !== null && (
              <div
                style={{ left: `${snapGuideTime * pxPerSec}px` }}
                className="absolute top-0.5 -translate-x-1/2 px-1.5 py-0.5 rounded bg-studio-cyan text-slate-950 font-mono text-[9px] font-bold whitespace-nowrap shadow z-30 pointer-events-none"
              >
                {snapGuideTime.toFixed(2)}s
              </div>
            )}

            {/* Playhead Top Diamond Handle (Strictly inside Ruler) */}
            <div
              id="timeline-playhead-handle"
              style={{ left: `${playheadLeft}px` }}
              onPointerDown={(e) => {
                e.stopPropagation();
                const rightFree = e.button === 2;
                if (rightFree) e.preventDefault();
                setPlayheadScrub({ rightClickFree: rightFree });
              }}
              className="absolute top-0 bottom-0 w-4 -ml-2 cursor-ew-resize z-40 flex flex-col items-center justify-end group touch-none"
            >
              <div className="w-3 h-3 bg-white rotate-45 rounded-[2px] border border-slate-900 shadow group-hover:bg-studio-cyan transition-colors mb-0.5" />
            </div>
          </div>
        </div>
      </div>

      {/* ======================================================================== */}
      {/* SCROLLABLE TRACKS CONTAINER — STARTS STRICTLY BELOW THE TIME RULER!      */}
      {/* ======================================================================== */}
      <div
        ref={scrollContainerRef}
        onScroll={handleTracksScroll}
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
          style={{ minWidth: `${trackPixelWidth + 176}px` }}
          className="min-h-full flex"
        >
          {/* Sticky Left Track / Layer Headers */}
          <div className="w-36 sm:w-44 shrink-0 sticky left-0 z-20 bg-studio-panel border-r border-studio-border flex flex-col text-[11px]">
            {/* Unified Lyrics Layers (Identical Type Icon, Click-to-Select All, Reorder & Delete) */}
            <div
              style={{ height: `${lyricsSectionHeight}px` }}
              className="border-b border-studio-border/70 flex flex-col shrink-0"
            >
              {Array.from({ length: laneCount }).map((_, laneIdx) => {
                const layerClips = config.lyrics.filter(
                  (s) => (s.laneIndex ?? 0) === laneIdx
                );
                const isLayerHighlighted =
                  selectedLayerIndex === laneIdx ||
                  (layerClips.length > 0 &&
                    layerClips.every((s) => selectedSet.has(s.id)));
                const isDragOver =
                  layerDrag !== null &&
                  layerDrag.overLane === laneIdx &&
                  layerDrag.fromLane !== laneIdx;

                return (
                  <div
                    key={`lane-hdr-${laneIdx}`}
                    data-layer-header-index={laneIdx}
                    style={{ height: `${LANE_ROW_HEIGHT}px` }}
                    onClick={() => onSelectLayer(laneIdx)}
                    className={`group px-1.5 border-b last:border-b-0 border-studio-border/40 flex items-center justify-between gap-1 cursor-pointer transition-colors ${
                      isLayerHighlighted
                        ? 'bg-studio-cyan/15 border-l-2 border-l-studio-cyan text-white'
                        : 'text-rose-200 hover:bg-studio-surface/60'
                    } ${isDragOver ? 'ring-1 ring-inset ring-studio-cyan bg-studio-cyan/10' : ''}`}
                  >
                    <div className="flex items-center gap-1 min-w-0">
                      {/* Vertical Drag Handle for Layer Reordering */}
                      <button
                        type="button"
                        title="Kéo lên/xuống để đổi thứ tự chiều sâu lớp"
                        onClick={(e) => e.stopPropagation()}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setLayerDrag({ fromLane: laneIdx, overLane: laneIdx });
                        }}
                        className="p-0.5 text-slate-500 hover:text-studio-cyan cursor-grab active:cursor-grabbing shrink-0"
                      >
                        <GripVertical className="w-3 h-3" />
                      </button>

                      {/* IDENTICAL Type Icon across ALL Lyrics Layers */}
                      <Type className="w-3 h-3 text-studio-crimson shrink-0" />
                      <span className="truncate font-medium text-[10px]">
                        Lyrics L{laneIdx + 1}
                      </span>
                    </div>

                    {/* Hover Controls: ↑ / ↓ Reorder Depth + Delete Layer */}
                    <div
                      className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={laneIdx === 0}
                        onClick={() => onReorderLayer(laneIdx, laneIdx - 1)}
                        title="Đưa lên trên (hiển thị đè lên lớp dưới)"
                        className="p-0.5 rounded hover:bg-studio-elevated text-slate-400 hover:text-studio-cyan disabled:opacity-25"
                      >
                        <ArrowUp className="w-2.5 h-2.5" />
                      </button>
                      <button
                        type="button"
                        disabled={laneIdx === laneCount - 1}
                        onClick={() => onReorderLayer(laneIdx, laneIdx + 1)}
                        title="Đưa xuống dưới"
                        className="p-0.5 rounded hover:bg-studio-elevated text-slate-400 hover:text-studio-cyan disabled:opacity-25"
                      >
                        <ArrowDown className="w-2.5 h-2.5" />
                      </button>
                      {(laneCount > 1 || layerClips.length > 0) && (
                        <button
                          type="button"
                          onClick={() => onDeleteLayer(laneIdx)}
                          title="Xóa lớp này và toàn bộ chữ trong lớp"
                          className="p-0.5 rounded hover:bg-studio-elevated text-slate-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {trackVisibility.video02 && (
              <div
                onClick={() => onSelectItem({ kind: 'video02' })}
                className={`h-9 border-b border-studio-border/60 px-2 flex items-center gap-1.5 text-emerald-300 cursor-pointer hover:bg-studio-surface/50 shrink-0 ${
                  selectedItem.kind === 'video02' ? 'bg-studio-cyan/10 border-l-2 border-l-studio-cyan' : ''
                }`}
              >
                <Video className="w-3.5 h-3.5 text-studio-spotify shrink-0" />
                <span className="truncate font-medium text-[10px]">Video 02 (6.58)</span>
              </div>
            )}

            {trackVisibility.video01 && (
              <div
                onClick={() => onSelectItem({ kind: 'video01' })}
                className={`h-9 border-b border-studio-border/60 px-2 flex items-center gap-1.5 text-blue-300 cursor-pointer hover:bg-studio-surface/50 shrink-0 ${
                  selectedItem.kind === 'video01' ? 'bg-studio-cyan/10 border-l-2 border-l-studio-cyan' : ''
                }`}
              >
                <Video className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                <span className="truncate font-medium text-[10px]">Video 01 (Nền)</span>
              </div>
            )}

            {trackVisibility.bgm && (
              <div
                onClick={() => onSelectItem({ kind: 'bgm' })}
                className={`h-12 px-2 flex items-center gap-1.5 text-studio-cyan cursor-pointer hover:bg-studio-surface/50 shrink-0 ${
                  selectedItem.kind === 'bgm' ? 'bg-studio-cyan/10 border-l-2 border-l-studio-cyan' : ''
                }`}
              >
                <Music className="w-3.5 h-3.5 text-studio-cyan shrink-0" />
                <span className="truncate font-medium text-[10px]">BGM Audio</span>
              </div>
            )}
          </div>

          {/* Right Tracks Time Canvas */}
          <div
            ref={tracksAreaRef}
            style={{ width: `${trackPixelWidth}px` }}
            className="relative flex flex-col shrink-0"
          >
            {/* Multi-Lane Lyrics Track Area */}
            <div
              ref={lyricsLanesRef}
              style={{ height: `${lyricsSectionHeight}px` }}
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  onClearSelection();
                  onSeek(clientXToRawTime(e.clientX));
                }
              }}
              className="border-b border-studio-border/60 relative shrink-0"
            >
              {Array.from({ length: laneCount }).map((_, idx) => (
                <div
                  key={`lane-row-bg-${idx}`}
                  style={{
                    top: `${idx * LANE_ROW_HEIGHT}px`,
                    height: `${LANE_ROW_HEIGHT}px`,
                  }}
                  className={`absolute inset-x-0 border-b last:border-b-0 border-studio-border/30 pointer-events-none ${
                    selectedLayerIndex === idx ? 'bg-studio-cyan/[0.04]' : ''
                  }`}
                />
              ))}

              {/* Lyric Segment Clips */}
              {config.lyrics.map((seg) => {
                const isBatchDraggingThis =
                  activeClipDrag?.target.kind === 'lyric-batch-move' &&
                  activeClipDrag.target.items.some((it) => it.id === seg.id);

                const isEdgeDraggingThis =
                  activeClipDrag !== null &&
                  (activeClipDrag.target.kind === 'lyric-start' ||
                    activeClipDrag.target.kind === 'lyric-end') &&
                  activeClipDrag.target.segmentId === seg.id;

                const isDraggingThis = isBatchDraggingThis || isEdgeDraggingThis;
                const isHoldingThis = holdingSegmentIds.has(seg.id);
                const stagedOrigin = stagedSpawnMap.get(seg.id);

                let effStart = seg.startTime;
                let effEnd = seg.endTime;
                let effLane = seg.laneIndex ?? 0;

                if (isBatchDraggingThis && activeClipDrag?.target.kind === 'lyric-batch-move') {
                  const orig = activeClipDrag.target.items.find((it) => it.id === seg.id);
                  if (orig) {
                    effStart = Math.max(0, orig.origStart + activeClipDrag.deltaSec);
                    effEnd = effStart + Math.max(0.3, orig.origEnd - orig.origStart);
                    effLane = Math.max(0, orig.origLane + activeClipDrag.deltaLane);
                  }
                } else if (isEdgeDraggingThis && activeClipDrag) {
                  effStart = activeClipDrag.previewStart ?? seg.startTime;
                  effEnd = activeClipDrag.previewEnd ?? seg.endTime;
                } else if (stagedOrigin) {
                  effStart = stagedOrigin.fromStartTime;
                  effEnd = stagedOrigin.fromEndTime;
                  effLane = stagedOrigin.fromLaneIndex;
                }

                const left = effStart * pxPerSec;
                const width = Math.max(18, (effEnd - effStart) * pxPerSec);
                const top = effLane * LANE_ROW_HEIGHT + 3;
                const height = LANE_ROW_HEIGHT - 6;

                const isSel = selectedSet.has(seg.id);

                return (
                  <div
                    key={seg.id}
                    data-segment-id={seg.id}
                    data-lane-index={seg.laneIndex ?? 0}
                    data-selected={isSel ? 'true' : 'false'}
                    style={{
                      left: `${left}px`,
                      top: `${top}px`,
                      width: `${width}px`,
                      height: `${height}px`,
                      opacity: isDraggingThis ? 0.55 : 1,
                      transition: isDraggingThis ? 'none' : EASED_TRANSITION,
                      zIndex: isDraggingThis ? 15 : isSel ? 10 : 5,
                    }}
                    onPointerDown={(e) => handleLyricClipPointerDown(e, seg)}
                    className={`absolute rounded-md border px-2 flex items-center overflow-hidden touch-none ${
                      isDraggingThis
                        ? 'cursor-grabbing bg-rose-600/60 border-studio-cyan ring-2 ring-studio-cyan shadow-xl'
                        : isHoldingThis
                          ? 'cursor-grab bg-rose-600/45 border-studio-cyan ring-1 ring-studio-cyan/70'
                          : isSel
                            ? 'cursor-pointer bg-rose-600/40 border-studio-cyan ring-1 ring-studio-cyan/70'
                            : 'cursor-pointer bg-rose-900/40 border-rose-500/50 hover:border-rose-400'
                    }`}
                  >
                    <div
                      onPointerDown={(e) =>
                        handleEdgePointerDown(e, {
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
                    <div
                      onPointerDown={(e) =>
                        handleEdgePointerDown(e, {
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

            {/* Video 02 Track */}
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
                    opacity: activeClipDrag?.target.kind === 'v2-activate' ? 0.55 : 1,
                    transition:
                      activeClipDrag?.target.kind === 'v2-activate' ? 'none' : EASED_TRANSITION,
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
                      handleEdgePointerDown(e, {
                        kind: 'v2-activate',
                        origActivateAt: config.activeBar.activateAt,
                      })
                    }
                    title="Giữ 0.3s hoặc Chuột phải để kéo mốc Blur"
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

            {/* Video 01 Track */}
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
                      handleEdgePointerDown(e, {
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
                      Giữ khung cuối
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* BGM Audio Track */}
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
                      handleEdgePointerDown(e, {
                        kind: 'bgm-end',
                        origTrimEnd: config.bgm.trimEnd,
                      })
                    }
                    className="absolute right-0 top-0 bottom-0 w-2 bg-studio-cyan/70 hover:bg-white cursor-ew-resize z-20"
                  />
                </div>
              </div>
            )}

            {/* Magnetic Snap Vertical Line inside Tracks Area */}
            {snapGuideTime !== null && (
              <div
                id="timeline-magnetic-snap-guide"
                style={{ left: `${snapGuideTime * pxPerSec}px` }}
                className="absolute top-0 bottom-0 w-[1.5px] bg-studio-cyan shadow-[0_0_10px_#00d2d3] z-20 pointer-events-none"
              />
            )}

            {/* Playhead Vertical Line strictly inside Tracks Area */}
            <div
              id="timeline-playhead"
              style={{ left: `${playheadLeft}px` }}
              onPointerDown={(e) => {
                e.stopPropagation();
                const rightFree = e.button === 2;
                if (rightFree) e.preventDefault();
                setPlayheadScrub({ rightClickFree: rightFree });
              }}
              className="absolute top-0 bottom-0 w-3 -ml-1.5 cursor-ew-resize z-[25] flex justify-center touch-none"
            >
              <div className="w-[1.5px] h-full bg-white shadow-[0_0_6px_rgba(255,255,255,0.8)]" />
              {playheadScrub?.rightClickFree && (
                <div className="absolute top-1 left-2 px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 font-mono text-[9px] font-bold whitespace-nowrap shadow">
                  TỰ DO
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
