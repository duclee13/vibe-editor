'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUp,
  ArrowUpRight,
  ClipboardPaste,
  Copy,
  Eye,
  EyeOff,
  Files,
  GripVertical,
  Group,
  Maximize2,
  Music,
  Plus,
  Scissors,
  Sparkles,
  Star,
  Trash2,
  Type,
  Ungroup,
  Video,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  LyricSegment,
  MediaTrackKind,
  ProjectConfig,
  TimelineMediaClip,
  VIDEO02_CROSSFADE_DURATION,
  computeTimelineLimit,
  getLongestTimelineObjectEnd,
  getResolvedBgmClips,
  getResolvedHeaderClips,
  getResolvedTrackClips,
  getResolvedVideo01Clips,
  getResolvedVideo02Clips,
  hasAdjacentPreviousClip,
  resolveHeaderConfig,
  syncLegacyTrackFieldsFromClips,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import {
  UnifiedGroupMoveItem,
  collectTimelineSnapTargets,
  expandSelectionKeysWithGroups,
  getMediaClipSameTrackBounds,
  hasLaneCollision,
  insertEmptyLyricLaneAbove,
  moveUnifiedClipGroup,
  sanitizeAllLyricLaneCollisions,
  snapIntervalEdges,
  snapSingleTimestamp,
  trimLyricSegmentLeft,
  trimMediaTrackClipLeft,
  trimMediaTrackClipRight,
} from '../../../shared/timeline-utils';
import {
  SelectedTimelineItem,
  TrackVisibilityState,
  UnifiedClipKind,
  parseSelectionKey,
  toSelectionKey,
} from '@/lib/studio-types';
import { formatTimecode } from '@/lib/audio-utils';
import AppleSlider from './ui/AppleSlider';
import PanelSplitter from './ui/PanelSplitter';
import { computeLyricsBundleSpan, getGroupBadgeTone } from './lyed/lyed-helpers';

const HOLD_ARM_MS = 200; // 0.2s press-and-hold protection for object move & layer reorder
const OCCUPIED_INSERT_HOVER_MS = 750; // 0.75s hover on occupied slot -> auto-insert layer ABOVE (ON TOP)
const JITTER_TOLERANCE_PX = 14;
const LANE_ROW_HEIGHT = 36;
const EASED_TRANSITION =
  'left 210ms cubic-bezier(0.22, 1, 0.36, 1), top 210ms cubic-bezier(0.22, 1, 0.36, 1), width 210ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease';
const DRAG_VERTICAL_TRANSITION =
  'top 170ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease';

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
  selectedClipKeys: string[];
  selectedLayerIndex: number | null;
  spawnOrigins: SpawnAnimationOrigin[];
  onClearSpawnOrigins: () => void;
  onSelectItem: (item: SelectedTimelineItem) => void;
  onToggleSelectClip: (
    kind: UnifiedClipKind,
    id: string,
    multi: boolean,
    options?: { deferMobileSwitch?: boolean }
  ) => void;
  onToggleSelectSegment: (
    segmentId: string,
    multi: boolean,
    options?: { deferMobileSwitch?: boolean }
  ) => void;
  onSelectTrack?: (track: MediaTrackKind, multi?: boolean) => void;
  onRevealTextInspector?: () => void;
  onSelectLayer: (laneIndex: number, multi?: boolean) => void;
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
  onAddFirstLyric?: () => void;
  onOpenLyEd?: () => void;
  onSelectTextBundle?: (multi: boolean) => void;
  onGroupSelected?: () => void;
  onUngroupSelected?: () => void;
  onRegisterFitZoomHandler?: (fn: () => void) => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

type ArmedClipKind =
  | {
      kind: 'unified-group-move';
      primaryKind: UnifiedClipKind;
      primaryId: string;
      primaryStart: number;
      primaryEnd: number;
      primaryLane?: number;
      hasMedia: boolean;
      items: UnifiedGroupMoveItem[];
    }
  | {
      kind: 'lyric-start' | 'lyric-end';
      segmentId: string;
      origStart: number;
      origEnd: number;
      origLane: number;
      currentLane: number;
    }
  | {
      kind: 'media-start' | 'media-end';
      track: MediaTrackKind;
      clipId: string;
      origStart: number;
      origEnd: number;
      minBound: number;
      maxBound: number;
    };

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

interface OccupiedHoverIndicator {
  laneIndex: number;
  startTime: number;
  endTime: number;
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
  selectedClipKeys,
  selectedLayerIndex,
  spawnOrigins,
  onClearSpawnOrigins,
  onSelectItem,
  onToggleSelectClip,
  onToggleSelectSegment,
  onSelectTrack,
  onRevealTextInspector,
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
  onAddFirstLyric,
  onOpenLyEd,
  onSelectTextBundle,
  onGroupSelected,
  onUngroupSelected,
  onRegisterFitZoomHandler,
  onUpdateConfig,
}: TimelinePanelProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const rulerScrollRef = useRef<HTMLDivElement | null>(null);
  const rulerInnerRef = useRef<HTMLDivElement | null>(null);
  const tracksAreaRef = useRef<HTMLDivElement | null>(null);
  const lyricsLanesRef = useRef<HTMLDivElement | null>(null);
  const hScrollbarBarRef = useRef<HTMLDivElement | null>(null);
  const hScrollbarTrackRef = useRef<HTMLDivElement | null>(null);

  const [playheadScrub, setPlayheadScrub] = useState<PlayheadScrubState | null>(null);
  const [activeClipDrag, setActiveClipDrag] = useState<ActiveClipDrag | null>(null);
  const [holdingClipKeys, setHoldingClipKeys] = useState<Set<string>>(new Set());
  const [holdingLayerIndex, setHoldingLayerIndex] = useState<number | null>(null);
  const [snapGuideTime, setSnapGuideTime] = useState<number | null>(null);
  const [isDraggingHScroll, setIsDraggingHScroll] = useState(false);
  const [scrollMetrics, setScrollMetrics] = useState<{
    scrollLeft: number;
    maxScroll: number;
    viewportW: number;
    contentW: number;
    railWidth: number;
  }>({
    scrollLeft: 0,
    maxScroll: 0,
    viewportW: 600,
    contentW: 600,
    railWidth: 0,
  });
  const hScrollDragRef = useRef<{
    startClientX: number;
    startScrollLeft: number;
    trackTravelPx: number;
    maxScroll: number;
  } | null>(null);
  const [occupiedHoverIndicator, setOccupiedHoverIndicator] =
    useState<OccupiedHoverIndicator | null>(null);

  const [layerDrag, setLayerDrag] = useState<{
    fromLane: number;
    overLane: number;
  } | null>(null);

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
    narrowToClipOnQuickClick?: { kind: UnifiedClipKind; id: string };
  } | null>(null);

  const layerHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingLayerHoldRef = useRef<{
    laneIdx: number;
    downX: number;
    downY: number;
    multi: boolean;
  } | null>(null);

  const occupiedHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const occupiedHoverAnchorRef = useRef<{
    laneIndex: number;
    anchorClientX: number;
  } | null>(null);

  const latestConfigRef = useRef(config);
  latestConfigRef.current = config;
  const latestActiveDragRef = useRef(activeClipDrag);
  latestActiveDragRef.current = activeClipDrag;
  const onUpdateConfigRef = useRef(onUpdateConfig);
  onUpdateConfigRef.current = onUpdateConfig;

  const pinchRef = useRef<{ initialDist: number; initialPxPerSec: number } | null>(null);

  const selectedSet = useMemo(() => new Set(selectedSegmentIds), [selectedSegmentIds]);
  const selectedKeySet = useMemo(() => new Set(selectedClipKeys), [selectedClipKeys]);
  const timelineLimit = useMemo(() => computeTimelineLimit(config), [config]);
  const lastObjectEnd = useMemo(() => getLongestTimelineObjectEnd(config), [config]);

  const bundleSpan = useMemo(() => computeLyricsBundleSpan(config), [config]);
  const hasLyricsWorkspace = config.lyrics.length > 0;
  const showTextBundleRow = Boolean(onOpenLyEd) || hasLyricsWorkspace;

  const laneCount = useMemo(() => {
    if (!hasLyricsWorkspace) return 0;
    return 1;
  }, [hasLyricsWorkspace]);

  const headerTrackVisible = trackVisibility.header !== false;
  const isLyricsOnly =
    hasLyricsWorkspace &&
    !headerTrackVisible &&
    !trackVisibility.video02 &&
    !trackVisibility.video01 &&
    !trackVisibility.bgm;

  const clearOccupiedHover = useCallback(() => {
    if (occupiedHoverTimerRef.current) {
      clearTimeout(occupiedHoverTimerRef.current);
      occupiedHoverTimerRef.current = null;
    }
    occupiedHoverAnchorRef.current = null;
    setOccupiedHoverIndicator(null);
  }, []);

  useEffect(() => {
    return () => {
      if (occupiedHoverTimerRef.current) clearTimeout(occupiedHoverTimerRef.current);
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      if (layerHoldTimerRef.current) clearTimeout(layerHoldTimerRef.current);
    };
  }, []);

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

  const maxRulerSec = useMemo(() => Math.ceil(timelineLimit), [timelineLimit]);
  const trackPixelWidth = Math.max(560, Math.round(maxRulerSec * pxPerSec) + 96);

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

  const handleTracksScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (rulerScrollRef.current) {
        rulerScrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
      }
      syncScrollMetrics();
    },
    [syncScrollMetrics]
  );

  // Keep custom horizontal scrollbar & ruler synced on zoom, duration, or container resize
  useEffect(() => {
    const rafId = requestAnimationFrame(() => syncScrollMetrics());
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => syncScrollMetrics())
        : null;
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

  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const wasPlayingRef = useRef(false);
  const manualPanWhilePlayingRef = useRef(false);

  // Smooth horizontal wheel pan: Shift+Wheel / trackpad deltaX over timeline tracks, or any Wheel over the horizontal scrollbar
  useEffect(() => {
    const sc = scrollContainerRef.current;
    const bar = hScrollbarBarRef.current;

    const handleTracksWheel = (e: WheelEvent) => {
      if (!sc) return;
      if (Math.abs(e.deltaX) > 1.5 && isPlayingRef.current) {
        manualPanWhilePlayingRef.current = true;
      }
      if (e.shiftKey && Math.abs(e.deltaY) > 0 && Math.abs(e.deltaX) === 0) {
        e.preventDefault();
        if (isPlayingRef.current) {
          manualPanWhilePlayingRef.current = true;
        }
        applyHorizontalScroll(sc.scrollLeft + e.deltaY);
      }
    };

    const handleBarWheel = (e: WheelEvent) => {
      if (!sc) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) > 0) {
        e.preventDefault();
        if (isPlayingRef.current) {
          manualPanWhilePlayingRef.current = true;
        }
        applyHorizontalScroll(sc.scrollLeft + delta);
      }
    };

    sc?.addEventListener('wheel', handleTracksWheel, { passive: false });
    bar?.addEventListener('wheel', handleBarWheel, { passive: false });
    return () => {
      sc?.removeEventListener('wheel', handleTracksWheel);
      bar?.removeEventListener('wheel', handleBarWheel);
    };
  }, [applyHorizontalScroll]);

  // Dragging horizontal scrollbar thumb pans timeline ruler & tracks smoothly
  useEffect(() => {
    if (!isDraggingHScroll) return;

    const handlePointerMove = (e: PointerEvent) => {
      const drag = hScrollDragRef.current;
      if (!drag || drag.trackTravelPx <= 0 || drag.maxScroll <= 0) return;
      const dx = e.clientX - drag.startClientX;
      const nextScrollLeft =
        drag.startScrollLeft + (dx / drag.trackTravelPx) * drag.maxScroll;
      applyHorizontalScroll(nextScrollLeft);
    };

    const handlePointerEnd = () => {
      hScrollDragRef.current = null;
      setIsDraggingHScroll(false);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
    };
  }, [applyHorizontalScroll, isDraggingHScroll]);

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

  // Playback-Only Timeline Viewport Auto-Scroll (Free Pan When Paused)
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
    }

    if (
      playheadScrub ||
      activeClipDrag ||
      isDraggingHScroll ||
      manualPanWhilePlayingRef.current
    ) {
      return;
    }

    const container = scrollContainerRef.current;
    if (!container) return;

    const headerOffset = 176;
    const viewLeft = container.scrollLeft;
    const viewWidth = Math.max(
      120,
      rulerScrollRef.current?.clientWidth || container.clientWidth - headerOffset
    );
    const maxScroll = Math.max(0, container.scrollWidth - container.clientWidth);
    if (maxScroll <= 0.5) return;

    const playheadPx = currentTime * pxPerSec;

    if (justStarted) {
      if (playheadPx < viewLeft + 4 || playheadPx > viewLeft + viewWidth - 24) {
        const leadIn = Math.min(72, Math.round(viewWidth * 0.18));
        applyHorizontalScroll(clamp(playheadPx - leadIn, 0, maxScroll));
      }
      return;
    }

    const rightFollowMargin = Math.min(96, Math.max(40, Math.round(viewWidth * 0.18)));
    const rightFollowTrigger = viewLeft + viewWidth - rightFollowMargin;

    if (playheadPx >= rightFollowTrigger && viewLeft < maxScroll - 0.5) {
      applyHorizontalScroll(
        clamp(playheadPx - (viewWidth - rightFollowMargin), 0, maxScroll)
      );
    } else if (playheadPx < viewLeft) {
      applyHorizontalScroll(clamp(playheadPx - 24, 0, maxScroll));
    }
  }, [
    activeClipDrag,
    applyHorizontalScroll,
    currentTime,
    isDraggingHScroll,
    isPlaying,
    playheadScrub,
    pxPerSec,
  ]);

  const clearPendingHold = useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    pendingHoldRef.current = null;
    setHoldingClipKeys(new Set());
  }, []);

  const clearPendingLayerHold = useCallback(() => {
    if (layerHoldTimerRef.current) {
      clearTimeout(layerHoldTimerRef.current);
      layerHoldTimerRef.current = null;
    }
    pendingLayerHoldRef.current = null;
    setHoldingLayerIndex(null);
  }, []);

  const buildUnifiedGroupTarget = useCallback(
    (
      primaryKind: UnifiedClipKind,
      primaryId: string,
      primaryStart: number,
      primaryEnd: number,
      activeKeys: string[],
      primaryLane?: number
    ): ArmedClipKind => {
      const primaryKey = toSelectionKey(primaryKind, primaryId);
      const baseKeys = activeKeys.includes(primaryKey) ? activeKeys : [primaryKey];
      const expandedKeys = expandSelectionKeysWithGroups(config, baseKeys);
      const keySet = new Set(expandedKeys);
      const lyricById = new Map(config.lyrics.map((s) => [s.id, s]));
      const mediaMaps: Record<MediaTrackKind, Map<string, TimelineMediaClip>> = {
        header: new Map(getResolvedHeaderClips(config).map((c) => [c.id, c])),
        video02: new Map(getResolvedVideo02Clips(config).map((c) => [c.id, c])),
        video01: new Map(getResolvedVideo01Clips(config).map((c) => [c.id, c])),
        bgm: new Map(getResolvedBgmClips(config).map((c) => [c.id, c])),
      };

      const items: UnifiedGroupMoveItem[] = [];
      let hasMedia = false;

      for (const key of Array.from(keySet)) {
        const parsed = parseSelectionKey(key);
        if (!parsed) continue;
        if (parsed.kind === 'lyric') {
          const seg = lyricById.get(parsed.id);
          if (!seg) continue;
          items.push({
            kind: 'lyric',
            id: seg.id,
            origStart: seg.startTime,
            origEnd: seg.endTime,
            origLane: seg.laneIndex ?? 0,
          });
        } else {
          const clip = mediaMaps[parsed.kind].get(parsed.id);
          if (!clip) continue;
          hasMedia = true;
          items.push({
            kind: parsed.kind,
            id: clip.id,
            origStart: clip.timelineStart,
            origEnd: clip.timelineEnd,
          });
        }
      }

      if (items.length === 0) {
        hasMedia = primaryKind !== 'lyric';
        items.push({
          kind: primaryKind,
          id: primaryId,
          origStart: primaryStart,
          origEnd: primaryEnd,
          ...(primaryKind === 'lyric' ? { origLane: primaryLane ?? 0 } : {}),
        });
      }

      return {
        kind: 'unified-group-move',
        primaryKind,
        primaryId,
        primaryStart,
        primaryEnd,
        primaryLane,
        hasMedia,
        items,
      };
    },
    [config]
  );

  const armUnifiedClipPointerDown = useCallback(
    (
      e: React.PointerEvent,
      kind: UnifiedClipKind,
      id: string,
      origStart: number,
      origEnd: number,
      origLane?: number
    ) => {
      e.stopPropagation();
      clearPendingHold();
      clearOccupiedHover();

      const isMultiMod = e.ctrlKey || e.metaKey;
      const clipKey = toSelectionKey(kind, id);

      // Ctrl/Cmd + Left Click toggles ANY clip across ANY track/layer into unified multi-selection
      if (e.button === 0 && isMultiMod) {
        onToggleSelectClip(kind, id, true, { deferMobileSwitch: true });
        return;
      }

      if (e.button !== 0 && e.button !== 2) return;
      if (e.button === 2) e.preventDefault();

      const alreadyInMulti = selectedKeySet.has(clipKey) && selectedClipKeys.length > 1;
      const effectiveKeys = alreadyInMulti ? selectedClipKeys : [clipKey];

      if (!alreadyInMulti) {
        onToggleSelectClip(kind, id, false, { deferMobileSwitch: true });
      }

      const target = buildUnifiedGroupTarget(
        kind,
        id,
        origStart,
        origEnd,
        effectiveKeys,
        origLane
      );

      if (e.button === 2) {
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

      setHoldingClipKeys(new Set(effectiveKeys));
      pendingHoldRef.current = {
        target,
        downX: e.clientX,
        downY: e.clientY,
        latestX: e.clientX,
        latestY: e.clientY,
        narrowToClipOnQuickClick: alreadyInMulti ? { kind, id } : undefined,
      };

      holdTimerRef.current = setTimeout(() => {
        const pending = pendingHoldRef.current;
        if (!pending) return;
        setHoldingClipKeys(new Set());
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
      buildUnifiedGroupTarget,
      clearOccupiedHover,
      clearPendingHold,
      onToggleSelectClip,
      selectedClipKeys,
      selectedKeySet,
    ]
  );

  // 0.2s press-and-hold protection for clip body move (instant right-click free drag)
  const handleLyricClipPointerDown = useCallback(
    (e: React.PointerEvent, seg: LyricSegment) => {
      armUnifiedClipPointerDown(
        e,
        'lyric',
        seg.id,
        seg.startTime,
        seg.endTime,
        seg.laneIndex ?? 0
      );
    },
    [armUnifiedClipPointerDown]
  );

  // 0.2s press-and-hold protection (or instant right-click drag) for BGM, Video 01, Video 02, and Header clips
  const handleMediaClipPointerDown = useCallback(
    (e: React.PointerEvent, track: MediaTrackKind, clip: TimelineMediaClip) => {
      armUnifiedClipPointerDown(e, track, clip.id, clip.timelineStart, clip.timelineEnd);
    },
    [armUnifiedClipPointerDown]
  );

  // Single "Text" bundle bar pointer handler: selects all lyrics together & supports Ctrl+Click + synchronous group drag
  const handleTextBundlePointerDown = useCallback(
    (e: React.PointerEvent) => {
      e.stopPropagation();
      if (config.lyrics.length === 0) {
        if (e.button === 0) {
          onSelectTextBundle?.(false);
        }
        return;
      }
      clearPendingHold();
      clearOccupiedHover();

      const isMultiMod = e.ctrlKey || e.metaKey;
      const allLyricKeys = config.lyrics.map((s) => toSelectionKey('lyric', s.id));
      const allLyricsSelected = allLyricKeys.every((k) => selectedKeySet.has(k));

      if (e.button === 0 && isMultiMod) {
        onSelectTextBundle?.(true);
        return;
      }

      if (e.button !== 0 && e.button !== 2) return;
      if (e.button === 2) e.preventDefault();

      const keepMixedSelection = allLyricsSelected && selectedClipKeys.length > allLyricKeys.length;
      const effectiveKeys = keepMixedSelection ? selectedClipKeys : allLyricKeys;

      if (!keepMixedSelection) {
        onSelectTextBundle?.(false);
      }

      const firstSeg = config.lyrics[0];
      const target = buildUnifiedGroupTarget(
        'lyric',
        firstSeg.id,
        bundleSpan.start,
        bundleSpan.end,
        effectiveKeys,
        firstSeg.laneIndex ?? 0
      );
      // Lock lyrics vertical lanes while moving the bundle bar on the main timeline
      if (target.kind === 'unified-group-move') {
        target.hasMedia = true;
      }

      if (e.button === 2) {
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

      setHoldingClipKeys(new Set(allLyricKeys));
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
        setHoldingClipKeys(new Set());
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
      buildUnifiedGroupTarget,
      bundleSpan.end,
      bundleSpan.start,
      clearOccupiedHover,
      clearPendingHold,
      config.lyrics,
      onSelectTextBundle,
      selectedClipKeys,
      selectedKeySet,
    ]
  );

  // Instant 0ms response for left & right trim/resize handles across ALL 5 track types!
  const handleEdgePointerDown = useCallback(
    (e: React.PointerEvent, target: ArmedClipKind) => {
      e.stopPropagation();
      clearPendingHold();
      clearOccupiedHover();

      if (e.button !== 0 && e.button !== 2) return;
      if (e.button === 2) e.preventDefault();

      if (target.kind === 'lyric-start' || target.kind === 'lyric-end') {
        onToggleSelectSegment(target.segmentId, false, { deferMobileSwitch: true });
      } else if (target.kind === 'media-start' || target.kind === 'media-end') {
        onSelectItem({ kind: target.track, clipId: target.clipId });
      }

      setActiveClipDrag({
        target,
        armedClientX: e.clientX,
        armedClientY: e.clientY,
        rightClickFree: e.button === 2,
        deltaSec: 0,
        deltaLane: 0,
        previewStart: 'origStart' in target ? target.origStart : undefined,
        previewEnd: 'origEnd' in target ? target.origEnd : undefined,
      });
    },
    [clearOccupiedHover, clearPendingHold, onSelectItem, onToggleSelectSegment]
  );

  // 0.2s press-and-hold drag on layer header to reorder layer depth
  const handleLayerHeaderPointerDown = useCallback(
    (e: React.PointerEvent, laneIdx: number) => {
      e.stopPropagation();
      clearPendingLayerHold();

      if (e.button === 2) {
        e.preventDefault();
        setLayerDrag({ fromLane: laneIdx, overLane: laneIdx });
        return;
      }

      if (e.button !== 0) return;

      const isMulti = e.ctrlKey || e.metaKey;
      setHoldingLayerIndex(laneIdx);
      pendingLayerHoldRef.current = {
        laneIdx,
        downX: e.clientX,
        downY: e.clientY,
        multi: isMulti,
      };

      layerHoldTimerRef.current = setTimeout(() => {
        const pending = pendingLayerHoldRef.current;
        if (!pending) return;
        setHoldingLayerIndex(null);
        setLayerDrag({ fromLane: pending.laneIdx, overLane: pending.laneIdx });
        pendingLayerHoldRef.current = null;
        layerHoldTimerRef.current = null;
      }, HOLD_ARM_MS);
    },
    [clearPendingLayerHold]
  );

  // Pre-arm jitter/quick-release guard (<200ms -> select only, zero movement)
  useEffect(() => {
    const onPreMove = (e: PointerEvent) => {
      const pending = pendingHoldRef.current;
      if (pending) {
        pending.latestX = e.clientX;
        pending.latestY = e.clientY;
        const dist = Math.hypot(e.clientX - pending.downX, e.clientY - pending.downY);
        if (dist > JITTER_TOLERANCE_PX) {
          clearPendingHold();
        }
      }

      const pendingLayer = pendingLayerHoldRef.current;
      if (pendingLayer) {
        const dist = Math.hypot(
          e.clientX - pendingLayer.downX,
          e.clientY - pendingLayer.downY
        );
        if (dist > JITTER_TOLERANCE_PX) {
          clearPendingLayerHold();
        }
      }
    };

    const onPreUp = () => {
      const pending = pendingHoldRef.current;
      if (pending) {
        const narrowClip = pending.narrowToClipOnQuickClick;
        const wasLyric = pending.target.kind === 'unified-group-move' && pending.target.primaryKind === 'lyric';
        clearPendingHold();
        if (narrowClip) {
          onToggleSelectClip(narrowClip.kind, narrowClip.id, false);
        } else if (wasLyric) {
          onRevealTextInspector?.();
        }
      }

      const pendingLayer = pendingLayerHoldRef.current;
      if (pendingLayer) {
        const clickedLane = pendingLayer.laneIdx;
        const isMulti = pendingLayer.multi;
        clearPendingLayerHold();
        onSelectLayer(clickedLane, isMulti);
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
  }, [
    clearPendingHold,
    clearPendingLayerHold,
    onRevealTextInspector,
    onSelectLayer,
    onToggleSelectClip,
  ]);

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
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [clientXToRawTime, config, onSeek, playheadScrub, pxPerSec, timelineLimit]);

  // 0.75s hover on occupied slot (during body drag OR edge-extend) -> auto-insert new layer directly ABOVE (ON TOP)
  const updateOccupiedSlotHover = useCallback(
    (collision: OccupiedHoverIndicator | null, clientX: number) => {
      if (!collision) {
        if (occupiedHoverAnchorRef.current || occupiedHoverTimerRef.current) {
          clearOccupiedHover();
        }
        return;
      }

      setOccupiedHoverIndicator(collision);

      const currentAnchor = occupiedHoverAnchorRef.current;
      const sameLane = currentAnchor && currentAnchor.laneIndex === collision.laneIndex;
      const withinHorizontalAnchor =
        currentAnchor && Math.abs(clientX - currentAnchor.anchorClientX) <= 36;

      if (sameLane && withinHorizontalAnchor && occupiedHoverTimerRef.current) {
        return;
      }

      if (occupiedHoverTimerRef.current) {
        clearTimeout(occupiedHoverTimerRef.current);
      }

      occupiedHoverAnchorRef.current = {
        laneIndex: collision.laneIndex,
        anchorClientX: clientX,
      };

      occupiedHoverTimerRef.current = setTimeout(() => {
        occupiedHoverTimerRef.current = null;
        occupiedHoverAnchorRef.current = null;
        setOccupiedHoverIndicator(null);

        const liveDrag = latestActiveDragRef.current;
        const liveCfg = latestConfigRef.current;
        if (!liveDrag) return;

        const hoveredLane = collision.laneIndex;

        if (
          liveDrag.target.kind === 'unified-group-move' &&
          !liveDrag.target.hasMedia
        ) {
          const lyricItems = liveDrag.target.items.filter((it) => it.kind === 'lyric');
          const draggedIds = new Set(lyricItems.map((it) => it.id));
          const stillColliding = lyricItems.some((it) => {
            const itemLane = Math.max(0, (it.origLane ?? 0) + liveDrag.deltaLane);
            const itemStart = Math.max(0, it.origStart + liveDrag.deltaSec);
            const itemEnd = itemStart + Math.max(0.25, it.origEnd - it.origStart);
            return (
              itemLane === hoveredLane &&
              hasLaneCollision(liveCfg.lyrics, itemLane, itemStart, itemEnd, draggedIds)
            );
          });

          if (!stillColliding) return;

          onUpdateConfigRef.current((prev) => {
            const curCount = Math.max(
              1,
              prev.lyricLaneCount ?? 1,
              prev.lyrics.reduce((m, s) => Math.max(m, (s.laneIndex ?? 0) + 1), 1)
            );
            const inserted = insertEmptyLyricLaneAbove(
              prev.lyrics,
              curCount,
              hoveredLane,
              draggedIds
            );
            return {
              ...prev,
              lyricLaneCount: inserted.laneCount,
              lyrics: inserted.lyrics,
            };
          });
          return;
        }

        if (
          liveDrag.target.kind === 'lyric-start' ||
          liveDrag.target.kind === 'lyric-end'
        ) {
          const edgeTarget = liveDrag.target;
          const segId = edgeTarget.segmentId;
          const pStart = liveDrag.previewStart ?? edgeTarget.origStart;
          const pEnd = liveDrag.previewEnd ?? edgeTarget.origEnd;

          if (
            edgeTarget.currentLane !== hoveredLane ||
            !hasLaneCollision(liveCfg.lyrics, hoveredLane, pStart, pEnd, segId)
          ) {
            return;
          }

          onUpdateConfigRef.current((prev) => {
            const curCount = Math.max(
              1,
              prev.lyricLaneCount ?? 1,
              prev.lyrics.reduce((m, s) => Math.max(m, (s.laneIndex ?? 0) + 1), 1)
            );
            const inserted = insertEmptyLyricLaneAbove(
              prev.lyrics,
              curCount,
              hoveredLane,
              new Set([segId])
            );
            const updatedLyrics = inserted.lyrics.map((s) =>
              s.id === segId ? { ...s, laneIndex: inserted.insertedLaneIndex } : s
            );
            return {
              ...prev,
              lyricLaneCount: inserted.laneCount,
              lyrics: updatedLyrics,
            };
          });
        }
      }, OCCUPIED_INSERT_HOVER_MS);
    },
    [clearOccupiedHover]
  );

  // Active Single / Cross-Track Unified Group Drag Move, Non-Overlapping Resize & Atomic Drop
  useEffect(() => {
    if (!activeClipDrag) return;

    const handleMove = (e: PointerEvent) => {
      const rawDeltaSec = (e.clientX - activeClipDrag.armedClientX) / pxPerSec;
      const rightFree = activeClipDrag.rightClickFree || (e.buttons & 2) !== 0;
      const t = activeClipDrag.target;

      if (t.kind === 'unified-group-move') {
        const draggedLyricIds = new Set(
          t.items.filter((it) => it.kind === 'lyric').map((it) => it.id)
        );
        const draggedMediaKeys = new Set(
          t.items
            .filter((it) => it.kind !== 'lyric')
            .map((it) => `${it.kind}:${it.id}`)
        );

        const snapTargets = collectTimelineSnapTargets(config, {
          excludeSegmentIds: draggedLyricIds,
          excludeMediaClipKeys: draggedMediaKeys,
          includePlayheadTime: currentTime,
        });

        // Clamp horizontal delta across the ENTIRE selected group so NO clip goes < 0 or > timelineLimit
        const minOrigStart = Math.min(...t.items.map((it) => it.origStart));
        const maxOrigEnd = Math.max(...t.items.map((it) => it.origEnd));
        const minDelta = -minOrigStart;
        const maxDelta = Math.max(minDelta, timelineLimit - maxOrigEnd);

        const primaryDur = Math.max(0.2, t.primaryEnd - t.primaryStart);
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

        // Vertical lane drag applies ONLY when every selected clip is a lyric segment
        let finalDeltaLane = 0;
        if (!t.hasMedia && t.items.length > 0) {
          const minOrigLane = Math.min(...t.items.map((it) => it.origLane ?? 0));
          const maxOrigLane = Math.max(...t.items.map((it) => it.origLane ?? 0));
          const rawDeltaLane = Math.round(
            (e.clientY - activeClipDrag.armedClientY) / LANE_ROW_HEIGHT
          );
          finalDeltaLane = clamp(
            rawDeltaLane,
            -minOrigLane,
            Math.max(-minOrigLane, laneCount - maxOrigLane)
          );

          let foundCollision: OccupiedHoverIndicator | null = null;
          for (const it of t.items) {
            const candLane = Math.max(0, (it.origLane ?? 0) + finalDeltaLane);
            const candStart = Math.max(0, it.origStart + finalDeltaSec);
            const candEnd = candStart + Math.max(0.25, it.origEnd - it.origStart);
            if (
              candLane < laneCount &&
              hasLaneCollision(config.lyrics, candLane, candStart, candEnd, draggedLyricIds)
            ) {
              foundCollision = {
                laneIndex: candLane,
                startTime: candStart,
                endTime: candEnd,
              };
              break;
            }
          }
          updateOccupiedSlotHover(foundCollision, e.clientX);
        } else {
          updateOccupiedSlotHover(null, e.clientX);
        }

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
          const maxAllowedStart = Math.max(0, t.origEnd - 0.25);
          const snapped = snapSingleTimestamp({
            rawTime: t.origStart + rawDeltaSec,
            targets: snapTargets,
            pxPerSec,
            thresholdPx: 10,
            disableSnap: rightFree,
            minTime: 0,
            maxTime: maxAllowedStart,
          });
          const nextPreviewStart = Number(snapped.time.toFixed(3));
          setSnapGuideTime(snapped.snapGuideTime);

          const collides = hasLaneCollision(
            config.lyrics,
            t.currentLane,
            nextPreviewStart,
            t.origEnd,
            t.segmentId
          );
          updateOccupiedSlotHover(
            collides
              ? {
                  laneIndex: t.currentLane,
                  startTime: nextPreviewStart,
                  endTime: t.origEnd,
                }
              : null,
            e.clientX
          );

          setActiveClipDrag((prev) =>
            prev
              ? {
                  ...prev,
                  previewStart: nextPreviewStart,
                  previewEnd: t.origEnd,
                }
              : null
          );
          return;
        }

        const minAllowedEnd = Math.min(timelineLimit, t.origStart + 0.25);
        const snapped = snapSingleTimestamp({
          rawTime: t.origEnd + rawDeltaSec,
          targets: snapTargets,
          pxPerSec,
          thresholdPx: 10,
          disableSnap: rightFree,
          minTime: minAllowedEnd,
          maxTime: timelineLimit,
        });
        const nextPreviewEnd = Number(snapped.time.toFixed(3));
        setSnapGuideTime(snapped.snapGuideTime);

        const collides = hasLaneCollision(
          config.lyrics,
          t.currentLane,
          t.origStart,
          nextPreviewEnd,
          t.segmentId
        );
        updateOccupiedSlotHover(
          collides
            ? {
                laneIndex: t.currentLane,
                startTime: t.origStart,
                endTime: nextPreviewEnd,
              }
            : null,
          e.clientX
        );

        setActiveClipDrag((prev) =>
          prev
            ? {
                ...prev,
                previewStart: t.origStart,
                previewEnd: nextPreviewEnd,
              }
            : null
        );
        return;
      }

      if (t.kind === 'media-start' || t.kind === 'media-end') {
        const snapTargets = collectTimelineSnapTargets(config, {
          excludeMediaClip: { track: t.track, clipId: t.clipId },
          includePlayheadTime: currentTime,
        });

        if (t.kind === 'media-start') {
          const maxStart = Math.max(t.minBound, t.origEnd - 0.2);
          const snapped = snapSingleTimestamp({
            rawTime: t.origStart + rawDeltaSec,
            targets: snapTargets,
            pxPerSec,
            thresholdPx: 10,
            disableSnap: rightFree,
            minTime: t.minBound,
            maxTime: maxStart,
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

        const minEnd = Math.min(t.maxBound, t.origStart + 0.2);
        const snapped = snapSingleTimestamp({
          rawTime: t.origEnd + rawDeltaSec,
          targets: snapTargets,
          pxPerSec,
          thresholdPx: 10,
          disableSnap: rightFree,
          minTime: minEnd,
          maxTime: t.maxBound,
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
    };

    const handleUp = () => {
      const snap = activeClipDrag;
      setSnapGuideTime(null);
      clearOccupiedHover();

      if (snap && snap.target.kind === 'unified-group-move') {
        const groupItems = snap.target.items;
        const dSec = snap.deltaSec;
        const dLane = snap.target.hasMedia ? 0 : snap.deltaLane;
        if (Math.abs(dSec) > 1e-4 || dLane !== 0) {
          onUpdateConfig((prev) =>
            moveUnifiedClipGroup(prev, groupItems, dSec, dLane, timelineLimit)
          );
        }
      } else if (
        snap &&
        (snap.target.kind === 'lyric-start' || snap.target.kind === 'lyric-end')
      ) {
        const edgeTarget = snap.target;
        const segId = edgeTarget.segmentId;
        const targetLane = edgeTarget.currentLane;

        onUpdateConfig((prev) => {
          const clampedStart = clamp(
            snap.previewStart ?? edgeTarget.origStart,
            0,
            Math.max(0, edgeTarget.origEnd - 0.25)
          );
          const clampedEnd = clamp(
            snap.previewEnd ?? edgeTarget.origEnd,
            Math.min(timelineLimit, edgeTarget.origStart + 0.25),
            timelineLimit
          );

          const updated = prev.lyrics.map((seg) => {
            if (seg.id !== segId) return seg;
            if (edgeTarget.kind === 'lyric-start') {
              return {
                ...trimLyricSegmentLeft(seg, Number(clampedStart.toFixed(3))),
                laneIndex: targetLane,
              };
            }
            return {
              ...seg,
              endTime: Number(clampedEnd.toFixed(3)),
              laneIndex: targetLane,
            };
          });

          const sanitized = sanitizeAllLyricLaneCollisions(updated, {
            priorityIds: new Set([segId]),
            compactEmptyLanes: true,
          });
          return {
            ...prev,
            lyricLaneCount: sanitized.laneCount,
            lyrics: sanitized.lyrics,
          };
        });
      } else if (snap && snap.target.kind === 'media-start') {
        const { track, clipId, origStart } = snap.target;
        const nextStart = snap.previewStart ?? origStart;
        if (Math.abs(nextStart - origStart) > 1e-4) {
          onUpdateConfig((prev) =>
            trimMediaTrackClipLeft(prev, track, clipId, nextStart, timelineLimit)
          );
        }
      } else if (snap && snap.target.kind === 'media-end') {
        const { track, clipId, origEnd } = snap.target;
        const nextEnd = snap.previewEnd ?? origEnd;
        if (Math.abs(nextEnd - origEnd) > 1e-4) {
          onUpdateConfig((prev) =>
            trimMediaTrackClipRight(prev, track, clipId, nextEnd, timelineLimit)
          );
        }
      }

      setActiveClipDrag(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [
    activeClipDrag,
    clearOccupiedHover,
    config,
    currentTime,
    laneCount,
    onUpdateConfig,
    pxPerSec,
    timelineLimit,
    updateOccupiedSlotHover,
  ]);

  // Layer Header Pointer Drag-to-Reorder Depth (0.2s press-and-hold)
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
    const onCancel = () => {
      setLayerDrag(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [laneCount, layerDrag, onReorderLayer]);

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

  const headerClips = useMemo(() => getResolvedHeaderClips(config), [config]);
  const v2Clips = useMemo(() => getResolvedVideo02Clips(config), [config]);
  const v1Clips = useMemo(() => getResolvedVideo01Clips(config), [config]);
  const bgmClips = useMemo(() => getResolvedBgmClips(config), [config]);

  const computeMediaEdgeBounds = useCallback(
    (track: MediaTrackKind, clip: TimelineMediaClip): { minBound: number; maxBound: number } => {
      const clips = getResolvedTrackClips(config, track);
      const sameTrack = getMediaClipSameTrackBounds(clips, clip.id, timelineLimit);
      let minBound = sameTrack.minStart;
      let maxBound = sameTrack.maxEnd;
      if (track === 'bgm' || track === 'video01') {
        const mediaDur = track === 'bgm' ? config.bgm.duration : config.video01.duration;
        const trackSpeed = track === 'bgm' ? config.bgm.speed : config.video01.speed;
        const spd = Math.max(0.25, Math.min(4, clip.speed ?? trackSpeed ?? 1));
        minBound = Math.max(minBound, clip.timelineStart - clip.sourceStart / spd);
        const maxEff = Math.max(
          0.2,
          (Math.max(clip.sourceEnd, mediaDur || clip.sourceEnd) - clip.sourceStart) / spd
        );
        maxBound = Math.min(maxBound, clip.timelineStart + maxEff);
      }
      return {
        minBound: Number(Math.max(0, minBound).toFixed(3)),
        maxBound: Number(Math.max(minBound + 0.2, maxBound).toFixed(3)),
      };
    },
    [config, timelineLimit]
  );

  const isMediaClipSelected = (
    track: MediaTrackKind,
    clip: TimelineMediaClip,
    idx: number
  ): boolean => {
    if (selectedClipKeys.length > 0) {
      return selectedKeySet.has(toSelectionKey(track, clip.id));
    }
    if (selectedItem.kind !== track) return false;
    if (selectedItem.clipId) return selectedItem.clipId === clip.id;
    return idx === 0;
  };

  const isTrackAnySelected = (track: MediaTrackKind, clips: TimelineMediaClip[]): boolean => {
    if (selectedClipKeys.length > 0) {
      return clips.some((c) => selectedKeySet.has(toSelectionKey(track, c.id)));
    }
    return selectedItem.kind === track;
  };

  const getMediaClipDisplayState = (track: MediaTrackKind, clip: TimelineMediaClip) => {
    const key = toSelectionKey(track, clip.id);
    const isHolding = holdingClipKeys.has(key);

    if (activeClipDrag?.target.kind === 'unified-group-move') {
      const groupItem = activeClipDrag.target.items.find(
        (it) => it.kind === track && it.id === clip.id
      );
      if (groupItem) {
        const dur = Math.max(0.2, groupItem.origEnd - groupItem.origStart);
        const effStart = Math.max(0, groupItem.origStart + activeClipDrag.deltaSec);
        return {
          isDragging: true,
          isHolding,
          effStart,
          effEnd: effStart + dur,
        };
      }
    }

    const isEdgeDragging =
      activeClipDrag !== null &&
      (activeClipDrag.target.kind === 'media-start' ||
        activeClipDrag.target.kind === 'media-end') &&
      activeClipDrag.target.track === track &&
      activeClipDrag.target.clipId === clip.id;

    const effStart = isEdgeDragging
      ? (activeClipDrag.previewStart ?? clip.timelineStart)
      : clip.timelineStart;
    const effEnd = isEdgeDragging
      ? (activeClipDrag.previewEnd ?? clip.timelineEnd)
      : clip.timelineEnd;
    return { isDragging: isEdgeDragging, isHolding, effStart, effEnd };
  };

  const hasDeletableSelection =
    selectedClipKeys.length > 0 || selectedItem.kind !== 'none';
  const deletableSelectionCount =
    selectedClipKeys.length > 0
      ? selectedClipKeys.length
      : selectedItem.kind !== 'none'
        ? 1
        : 0;
  const canGroupSelected = selectedClipKeys.length >= 2;
  const canUngroupSelected = useMemo(() => {
    if (selectedClipKeys.length === 0) return false;
    for (const key of selectedClipKeys) {
      const parsed = parseSelectionKey(key);
      if (!parsed) continue;
      if (parsed.kind === 'lyric') {
        if (config.lyrics.some((s) => s.id === parsed.id && Boolean(s.groupId))) return true;
      } else {
        const list = getResolvedTrackClips(config, parsed.kind);
        if (list.some((c) => c.id === parsed.id && Boolean(c.groupId))) return true;
      }
    }
    return false;
  }, [config, selectedClipKeys]);

  const playheadLeft = currentTime * pxPerSec;
  const t0Left = config.activeBar.activateAt * pxPerSec;
  const lyricsSectionHeight = showTextBundleRow ? LANE_ROW_HEIGHT : 0;

  const allLyricKeys = useMemo(
    () => config.lyrics.map((s) => toSelectionKey('lyric', s.id)),
    [config.lyrics]
  );
  const isTextBundleSelected =
    selectedItem.kind === 'lyric-bundle' ||
    (allLyricKeys.length > 0 && allLyricKeys.every((k) => selectedKeySet.has(k)));
  const lyricDragActive =
    activeClipDrag?.target.kind === 'unified-group-move' &&
    activeClipDrag.target.items.some((it) => it.kind === 'lyric');
  const bundleDelta = lyricDragActive && activeClipDrag ? activeClipDrag.deltaSec : 0;
  const bundleEffStart = Math.max(0, bundleSpan.start + bundleDelta);
  const bundleEffEnd = Math.max(bundleEffStart + 0.4, bundleSpan.end + bundleDelta);
  const isHoldingBundle =
    config.lyrics.length > 0 &&
    config.lyrics.some((s) => holdingClipKeys.has(toSelectionKey('lyric', s.id)));

  const resolvedHeader = useMemo(() => resolveHeaderConfig(config.header), [config.header]);
  const cleanHeaderSubtitle = useMemo(
    () =>
      resolvedHeader.subtitle
        .replace(/^[\[\]『』「」\s]+|[\[\]『』「」\s]+$/g, '')
        .trim(),
    [resolvedHeader.subtitle]
  );
  const headerClipSummary = useMemo(() => {
    if (!resolvedHeader.enabled) return 'Tiêu đề & Ngôi sao (Đang tắt)';
    const titlePart = (resolvedHeader.songTitle || 'Tiêu đề').trim();
    const subPart = cleanHeaderSubtitle ? ` · 『 ${cleanHeaderSubtitle} 』` : '';
    const rawCred = (resolvedHeader.artistName || '').replace(/^[-–—\s]+|[-–—\s]+$/g, '').trim();
    const credPart = rawCred
      ? ` · ${resolvedHeader.flankingDashes ? `— ${rawCred} —` : rawCred}`
      : '';
    const starPart = resolvedHeader.showStar ? ' ★' : '';
    return `${titlePart}${subPart}${credPart}${starPart}`;
  }, [cleanHeaderSubtitle, resolvedHeader]);

  const handleLockT0AtPlayhead = useCallback(() => {
    const nextT0 = Number(clamp(currentTime, 0, Math.max(0.2, timelineLimit - 0.4)).toFixed(2));
    onUpdateConfig((prev) => {
      let next: ProjectConfig = {
        ...prev,
        activeBar: {
          ...prev.activeBar,
          activateAt: nextT0,
        },
      };
      if (Array.isArray(prev.header.clips) && prev.header.clips.length === 1) {
        const h0 = prev.header.clips[0];
        const nextEnd = Math.max(nextT0 + 0.5, h0.timelineEnd);
        next = syncLegacyTrackFieldsFromClips(next, 'header', [
          { ...h0, timelineStart: nextT0, timelineEnd: nextEnd },
        ]);
      }
      if (Array.isArray(prev.video02.clips) && prev.video02.clips.length === 1) {
        const v0 = prev.video02.clips[0];
        const nextEnd = Math.max(nextT0 + 0.5, v0.timelineEnd);
        next = syncLegacyTrackFieldsFromClips(next, 'video02', [
          { ...v0, timelineStart: nextT0, timelineEnd: nextEnd },
        ]);
      }
      return next;
    });
  }, [currentTime, onUpdateConfig, timelineLimit]);

  const toggleLyricsOnly = () => {
    if (isLyricsOnly) {
      onTrackVisibilityChange({ header: true, video02: true, video01: true, bgm: true });
    } else {
      onTrackVisibilityChange({ header: false, video02: false, video01: false, bgm: false });
    }
  };

  // Horizontal Timeline Scrollbar geometry (scales accurately with zoom & total duration)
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
  const playheadRailPct = clamp(
    (currentTime * pxPerSec) / Math.max(1, trackPixelWidth),
    0,
    1
  ) * 100;

  const handleHScrollbarThumbPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    if (isPlayingRef.current) {
      manualPanWhilePlayingRef.current = true;
    }
    const sc = scrollContainerRef.current;
    const rail = hScrollbarTrackRef.current;
    if (!sc || !rail) return;
    const maxScroll = Math.max(0, sc.scrollWidth - sc.clientWidth);
    if (maxScroll <= 1) return;
    const railW = rail.clientWidth;
    const viewportW = Math.max(
      120,
      rulerScrollRef.current?.clientWidth || Math.max(120, sc.clientWidth - 176)
    );
    const contentW = Math.max(viewportW, Math.max(trackPixelWidth, viewportW + maxScroll));
    const ratio = clamp(viewportW / Math.max(1, contentW), 0.05, 1);
    const thumbW = clamp(Math.round(railW * ratio), 36, Math.max(36, railW - 4));
    const travelPx = Math.max(1, railW - thumbW);

    hScrollDragRef.current = {
      startClientX: e.clientX,
      startScrollLeft: sc.scrollLeft,
      trackTravelPx: travelPx,
      maxScroll,
    };
    setIsDraggingHScroll(true);
  };

  const handleHScrollbarTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (isPlayingRef.current) {
      manualPanWhilePlayingRef.current = true;
    }
    const sc = scrollContainerRef.current;
    const rail = hScrollbarTrackRef.current;
    if (!sc || !rail) return;
    const maxScroll = Math.max(0, sc.scrollWidth - sc.clientWidth);
    if (maxScroll <= 1) return;
    const rect = rail.getBoundingClientRect();
    const railW = rect.width;
    const viewportW = Math.max(
      120,
      rulerScrollRef.current?.clientWidth || Math.max(120, sc.clientWidth - 176)
    );
    const contentW = Math.max(viewportW, Math.max(trackPixelWidth, viewportW + maxScroll));
    const ratio = clamp(viewportW / Math.max(1, contentW), 0.05, 1);
    const thumbW = clamp(Math.round(railW * ratio), 36, Math.max(36, railW - 4));
    const travelPx = Math.max(1, railW - thumbW);

    const clickX = e.clientX - rect.left;
    const desiredThumbLeft = clamp(clickX - thumbW / 2, 0, travelPx);
    const nextScrollLeft = (desiredThumbLeft / travelPx) * maxScroll;
    applyHorizontalScroll(nextScrollLeft);

    hScrollDragRef.current = {
      startClientX: e.clientX,
      startScrollLeft: nextScrollLeft,
      trackTravelPx: travelPx,
      maxScroll,
    };
    setIsDraggingHScroll(true);
  };

  return (
    <section
      id="studio-timeline-panel"
      style={{ height: `${timelineHeight}px` }}
      onContextMenu={(e) => e.preventDefault()}
      className="shrink-0 bg-[#111114] flex flex-col select-none relative"
    >
      {/* Sleek Apple Vertical Splitter (min 200px, default 275px, max 52% vh, double-click resets) */}
      <PanelSplitter
        id="studio-timeline-splitter"
        orientation="horizontal"
        direction={-1}
        value={timelineHeight}
        min={200}
        max={() => Math.round(window.innerHeight * 0.52)}
        defaultValue={275}
        ariaLabel="Đổi chiều cao Timeline"
        onChange={onTimelineHeightChange}
        className="hidden md:flex"
      />

      {/* Grouped 38px 3-Zone Control Strip: Left (Creation & Trim) | Center (Selection & Group) | Right (View) */}
      <div className="h-[38px] px-2.5 sm:px-3 border-b border-white/[0.08] bg-[#16161A] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] flex items-center justify-between gap-2 text-xs overflow-x-auto no-scrollbar shrink-0">
        {/* Zone 1 (Left): Creation & Trim */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            id="timeline-lock-t0-btn"
            type="button"
            onClick={handleLockT0AtPlayhead}
            title="Đặt mốc lên nhạc T0 (Tiêu đề + Video 02 + Mờ nền) ngay tại Playhead"
            className="h-[30px] px-2.5 rounded-[8px] bg-[#FF9F0A]/14 hover:bg-[#FF9F0A]/22 active:scale-[0.975] border border-[#FF9F0A]/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-[11.5px] font-medium text-[#FF9F0A] flex items-center gap-1 transition-[transform,background-color,border-color] duration-150 whitespace-nowrap"
          >
            <Sparkles className="w-3 h-3 shrink-0" strokeWidth={1.75} />
            <span>T0</span>
            <span className="font-mono tabular-nums text-[10.5px] text-white/80">
              {config.activeBar.activateAt.toFixed(2)}s
            </span>
          </button>

          {(onOpenLyEd || onAddFirstLyric) && (
            <button
              id="timeline-add-lyrics-btn"
              type="button"
              onClick={() => (onOpenLyEd ? onOpenLyEd() : onAddFirstLyric?.())}
              title="Mở Lyrics Editor (LyEd) để thêm & đồng bộ lời bài hát"
              className="h-[30px] px-2.5 rounded-[8px] bg-[#0A84FF]/15 hover:bg-[#0A84FF]/24 active:scale-[0.975] border border-[#0A84FF]/38 shadow-apple-sm text-[11.5px] font-medium text-[#64D2FF] hover:text-white flex items-center gap-1 transition-[transform,background-color,border-color,color] duration-150 whitespace-nowrap"
            >
              <Type className="w-3 h-3 text-[#0A84FF]" strokeWidth={1.85} />
              <span>LyEd</span>
            </button>
          )}

          <button
            id="timeline-split-btn"
            type="button"
            onClick={onSplitAtPlayhead}
            title="Tách đối tượng đang chọn tại Playhead (Ctrl+B)"
            className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:bg-[#2F2F38] active:scale-[0.975] border border-white/[0.08] shadow-apple-sm text-[11.5px] font-medium text-white/90 hover:text-white flex items-center gap-1 transition-[transform,background-color,border-color,color] duration-150 whitespace-nowrap"
          >
            <Scissors className="w-3 h-3 text-[#0A84FF]" strokeWidth={1.75} />
            <span className="hidden sm:inline">Tách</span>
          </button>

          <button
            id="timeline-trim-left-btn"
            type="button"
            disabled={!hasDeletableSelection}
            onClick={onTrimLeftAtPlayhead}
            title="Cắt đầu clip đang chọn tới Playhead (Q)"
            className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:bg-[#2F2F38] active:scale-[0.975] disabled:opacity-35 disabled:pointer-events-none border border-white/[0.08] shadow-apple-sm text-[11.5px] font-mono text-white/85 hover:text-white flex items-center gap-1 transition-[transform,background-color,border-color,color] duration-150 whitespace-nowrap"
          >
            <ArrowLeftToLine className="w-3 h-3 text-[#0A84FF]" strokeWidth={1.75} />
            <span>Q</span>
          </button>

          <button
            id="timeline-trim-right-btn"
            type="button"
            disabled={!hasDeletableSelection}
            onClick={onTrimRightAtPlayhead}
            title="Cắt cuối clip đang chọn tới Playhead (W)"
            className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:bg-[#2F2F38] active:scale-[0.975] disabled:opacity-35 disabled:pointer-events-none border border-white/[0.08] shadow-apple-sm text-[11.5px] font-mono text-white/85 hover:text-white flex items-center gap-1 transition-[transform,background-color,border-color,color] duration-150 whitespace-nowrap"
          >
            <ArrowRightToLine className="w-3 h-3 text-[#0A84FF]" strokeWidth={1.75} />
            <span>W</span>
          </button>
        </div>

        <div className="w-px h-4 bg-white/[0.10] shrink-0" />

        {/* Zone 2 (Center): Selection & Group (Fixed slots -> ZERO layout shift!) */}
        <div className="flex items-center gap-1 shrink-0">
          {onGroupSelected && (
            <button
              id="timeline-group-selected-btn"
              type="button"
              disabled={!canGroupSelected}
              onClick={onGroupSelected}
              title="Nhóm các object cùng loại (Ctrl+G)"
              className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:scale-[0.975] disabled:opacity-35 disabled:pointer-events-none border border-white/[0.08] shadow-apple-sm text-[11.5px] font-medium text-white/85 hover:text-white flex items-center gap-1 transition-[transform,background-color,color] duration-150 whitespace-nowrap"
            >
              <Group className="w-3 h-3 text-[#BF5AF2]" strokeWidth={1.75} />
              <span className="hidden 2xl:inline">Nhóm</span>
            </button>
          )}

          {onUngroupSelected && (
            <button
              id="timeline-ungroup-selected-btn"
              type="button"
              disabled={!canUngroupSelected}
              onClick={onUngroupSelected}
              title="Bỏ nhóm đang chọn (Ctrl+Shift+G)"
              className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:scale-[0.975] disabled:opacity-35 disabled:pointer-events-none border border-white/[0.08] shadow-apple-sm text-[11.5px] font-medium text-white/85 hover:text-white flex items-center gap-1 transition-[transform,background-color,color] duration-150 whitespace-nowrap"
            >
              <Ungroup className="w-3 h-3 text-[#BF5AF2]" strokeWidth={1.75} />
              <span className="hidden 2xl:inline">Bỏ nhóm</span>
            </button>
          )}

          <div className="w-px h-3.5 bg-white/[0.08] mx-0.5 shrink-0" />

          <button
            id="timeline-copy-btn"
            type="button"
            disabled={!hasDeletableSelection}
            onClick={onCopySelected}
            title="Sao chép đối tượng đang chọn (Ctrl+C)"
            className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:bg-[#2F2F38] active:scale-[0.975] disabled:opacity-35 disabled:pointer-events-none border border-white/[0.08] shadow-apple-sm text-[11.5px] text-white/80 hover:text-white flex items-center gap-1 transition-[transform,background-color,border-color,color] duration-150"
          >
            <Copy className="w-3 h-3" strokeWidth={1.75} />
          </button>

          <button
            id="timeline-paste-btn"
            type="button"
            onClick={onPasteAtPlayhead}
            title="Dán tại Playhead (Ctrl+V)"
            className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:bg-[#2F2F38] active:scale-[0.975] border border-white/[0.08] shadow-apple-sm text-[11.5px] text-white/80 hover:text-white flex items-center gap-1 transition-[transform,background-color,border-color,color] duration-150"
          >
            <ClipboardPaste className="w-3 h-3" strokeWidth={1.75} />
          </button>

          <button
            id="timeline-duplicate-btn"
            type="button"
            disabled={!hasDeletableSelection}
            onClick={onDuplicateSelected}
            title="Nhân bản đối tượng đang chọn (Ctrl+D)"
            className="h-[30px] px-2 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:bg-[#2F2F38] active:scale-[0.975] disabled:opacity-35 disabled:pointer-events-none border border-white/[0.08] shadow-apple-sm text-[11.5px] text-white/85 hover:text-white flex items-center gap-1 transition-[transform,background-color,border-color,color] duration-150 whitespace-nowrap"
          >
            <Files className="w-3 h-3 text-[#0A84FF]" strokeWidth={1.75} />
            <span className="hidden 2xl:inline">Nhân bản</span>
          </button>

          <button
            id="timeline-delete-selected-btn"
            type="button"
            disabled={!hasDeletableSelection}
            onClick={onDeleteSelected}
            title="Xóa đối tượng đang chọn (Del)"
            className="h-[30px] px-2.5 rounded-[8px] bg-[#FF453A]/15 hover:bg-[#FF453A]/25 disabled:bg-[#1F1F24] disabled:border-white/[0.08] disabled:text-white/50 disabled:opacity-35 disabled:pointer-events-none active:scale-[0.975] border border-[#FF453A]/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-[11.5px] text-[#FF453A] font-medium flex items-center gap-1 transition-[transform,background-color,border-color] duration-150 whitespace-nowrap"
          >
            <Trash2 className="w-3 h-3" strokeWidth={1.75} />
            <span className="tabular-nums">
              Xóa{deletableSelectionCount > 1 ? ` (${deletableSelectionCount})` : ''}
            </span>
          </button>
        </div>

        <div className="w-px h-4 bg-white/[0.10] shrink-0" />

        {/* Zone 3 (Right): View (Track Filters + Zoom Slider + Vừa khung) */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center rounded-[8px] bg-[#111114] border border-white/[0.08] shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)] p-[2px] gap-[2px]">
            {hasLyricsWorkspace && (
              <button
                id="toggle-lyrics-only-btn"
                type="button"
                onClick={toggleLyricsOnly}
                title="Ẩn các rãnh Video & BGM để tập trung dựng Lyrics"
                className={`h-6 px-2 rounded-[6px] text-[10.5px] font-medium flex items-center gap-1 active:scale-[0.975] transition-[transform,background-color,color] duration-150 whitespace-nowrap ${
                  isLyricsOnly
                    ? 'bg-[#0A84FF] hover:bg-[#2094FF] text-white shadow-apple-sm'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                {isLyricsOnly ? (
                  <Eye className="w-3 h-3" strokeWidth={1.75} />
                ) : (
                  <EyeOff className="w-3 h-3" strokeWidth={1.75} />
                )}
                <span className="hidden xl:inline">Lyrics</span>
              </button>
            )}

            <button
              id="toggle-track-header-btn"
              type="button"
              onClick={() =>
                onTrackVisibilityChange({
                  ...trackVisibility,
                  header: !headerTrackVisible,
                })
              }
              title="Bật / tắt hiển thị rãnh Tiêu đề & Ngôi sao"
              className={`hidden sm:inline-flex h-6 px-1.5 rounded-[6px] text-[10.5px] font-mono items-center active:scale-[0.975] transition-[transform,background-color,color] duration-150 whitespace-nowrap ${
                headerTrackVisible
                  ? 'bg-[#28282F] text-white font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'text-white/35 hover:text-white/70'
              }`}
            >
              Tiêu đề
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
                title={`Bật / tắt hiển thị rãnh ${shortLbl}`}
                className={`hidden sm:inline-flex h-6 px-1.5 rounded-[6px] text-[10.5px] font-mono items-center active:scale-[0.975] transition-[transform,background-color,color] duration-150 whitespace-nowrap ${
                  trackVisibility[key]
                    ? 'bg-[#28282F] text-white font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'text-white/35 hover:text-white/70'
                }`}
              >
                {shortLbl}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => onPxPerSecChange(clamp(Math.round(pxPerSec * 0.8), 14, 240))}
            title="Thu nhỏ Timeline (-)"
            className="w-6 h-6 rounded-full hover:bg-white/[0.08] active:scale-[0.94] flex items-center justify-center text-white/65 hover:text-white transition-[transform,background-color,color] duration-150"
          >
            <ZoomOut className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>

          <div className="w-16 xl:w-20 hidden sm:block">
            <AppleSlider
              ariaLabel="Phóng đại Timeline"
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
            title="Phóng to Timeline (+)"
            className="w-6 h-6 rounded-full hover:bg-white/[0.08] active:scale-[0.94] flex items-center justify-center text-white/65 hover:text-white transition-[transform,background-color,color] duration-150"
          >
            <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>

          <button
            id="timeline-fit-zoom-btn"
            type="button"
            onClick={fitTimelineToViewport}
            title="Thu vừa toàn bộ nội dung (Shift+Z)"
            className="h-7 px-2.5 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:bg-[#2F2F38] active:scale-[0.975] border border-white/[0.08] shadow-apple-sm text-[11px] font-medium text-white/85 hover:text-white flex items-center gap-1 transition-[transform,background-color,border-color,color] duration-150 whitespace-nowrap"
          >
            <Maximize2 className="w-3 h-3 text-[#0A84FF]" strokeWidth={1.75} />
            <span className="hidden lg:inline">Vừa khung</span>
          </button>
        </div>
      </div>

      {/* ======================================================================== */}
      {/* OPAQUE STICKY TIME RULER (PHYSICALLY ABOVE ALL TRACK CLIPS!)             */}
      {/* ======================================================================== */}
      <div className="h-7 shrink-0 flex bg-[#0D0D10] border-b border-white/[0.08] relative z-40">
        {/* Left Corner Cell */}
        <div className="w-36 sm:w-44 shrink-0 bg-[#16161A] border-r border-white/[0.08] px-2.5 flex items-center justify-between text-[10.5px] font-medium text-[rgba(235,235,245,0.48)]">
          <span className="uppercase tracking-[0.04em] text-[10px] font-semibold">4 rãnh chính</span>
          {hasLyricsWorkspace ? (
            <button
              id="timeline-add-lane-btn"
              type="button"
              onClick={onAddLane}
              title="Thêm tầng Lyrics mới"
              className="px-2 py-0.5 rounded-full bg-[#1F1F24] hover:bg-[#28282F] active:scale-[0.97] border border-white/[0.08] shadow-apple-sm text-white/85 hover:text-white flex items-center gap-0.5 text-[10px] font-medium transition-[transform,background-color,color] duration-150"
            >
              <Plus className="w-2.5 h-2.5 text-[#0A84FF]" strokeWidth={2} />
              <span>Layer</span>
            </button>
          ) : (
            <span className="font-mono tabular-nums text-[9.5px] text-white/35">Master</span>
          )}
        </div>

        {/* Synchronized Horizontal Time Ruler */}
        <div
          ref={rulerScrollRef}
          className="flex-1 overflow-x-hidden overflow-y-hidden bg-[#0D0D10] relative"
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
                  <span className="text-[10px] font-mono tabular-nums text-[rgba(235,235,245,0.62)] pl-1 leading-none mb-0.5">
                    {formatTimecode(tick.sec).slice(0, 5)}
                  </span>
                )}
                <div
                  className={`w-px ${
                    tick.major ? 'h-2.5 bg-white/35' : 'h-1.5 bg-white/14'
                  }`}
                />
              </div>
            ))}

            <div
              style={{ left: `${maxRulerSec * pxPerSec + 42}px` }}
              className="absolute top-1.5 px-1.5 py-[0.5px] rounded bg-white/[0.05] text-[9px] font-mono tabular-nums text-white/35 whitespace-nowrap pointer-events-none"
            >
              +30s ({timelineLimit.toFixed(0)}s)
            </div>

            {snapGuideTime !== null && (
              <div
                style={{ left: `${snapGuideTime * pxPerSec}px` }}
                className="absolute top-0.5 -translate-x-1/2 px-1.5 py-0.5 rounded-[5px] bg-[#FF9F0A] text-black font-mono tabular-nums text-[9.5px] font-bold whitespace-nowrap shadow-md z-30 pointer-events-none"
              >
                {snapGuideTime.toFixed(2)}s
              </div>
            )}

            {/* Precision Playhead Capsule Handle */}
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
              <div className="w-3 h-4 rounded-t-[3.5px] rounded-b-[7px] bg-white group-hover:bg-[#0A84FF] border border-black/25 shadow-[0_2px_6px_rgba(0,0,0,0.65)] transition-colors duration-150" />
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
        className="flex-1 min-h-0 overflow-auto bg-[#0B0B0E] relative"
      >
        <div className="min-h-full min-w-full w-max flex">
          {/* Sticky Left Track / Layer Headers */}
          <div className="w-36 sm:w-44 shrink-0 sticky left-0 z-20 bg-[#16161A] border-r border-white/[0.08] flex flex-col text-[11.5px]">
            {/* Single "Text" Bridge Row (All LyEd lyrics condensed into 1 clean bar on Main Timeline) */}
            {showTextBundleRow && (
              <div
                style={{ height: `${LANE_ROW_HEIGHT}px` }}
                onClick={(e) => onSelectTextBundle?.(e.ctrlKey || e.metaKey)}
                onDoubleClick={() => onOpenLyEd?.()}
                title="Nhấn để chọn toàn bộ Text · Ctrl/Cmd+Click chọn kết hợp nhiều rãnh · Nhấp đúp để mở Lyrics Editor (LyEd)"
                className={`group border-b border-white/[0.08] px-2.5 flex items-center justify-between gap-1.5 cursor-pointer shrink-0 transition-colors duration-150 ${
                  isTextBundleSelected
                    ? 'bg-[#0A84FF]/14 border-l-2 border-l-[#0A84FF] text-white'
                    : 'text-[rgba(235,235,245,0.85)] hover:bg-white/[0.04] hover:text-white'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Type className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" strokeWidth={1.85} />
                  <span className="truncate font-semibold text-[11px] tracking-[-0.01em]">
                    Text
                  </span>
                  <span className="px-1.5 py-[0.5px] rounded-full bg-[#0A84FF]/16 text-[#64D2FF] text-[9.5px] font-mono tabular-nums shrink-0">
                    {bundleSpan.count}
                  </span>
                </div>

                {onOpenLyEd && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenLyEd();
                    }}
                    title="Mở Lyrics Editor (LyEd)"
                    className="w-5 h-5 rounded-[5px] bg-white/[0.05] hover:bg-[#0A84FF]/25 text-[#64D2FF] opacity-70 group-hover:opacity-100 flex items-center justify-center shrink-0 transition-[opacity,background-color] duration-150"
                  >
                    <ArrowUpRight className="w-3 h-3" strokeWidth={2} />
                  </button>
                )}
              </div>
            )}

            {/* Track 1: Tiêu đề & Ngôi sao (Header) */}
            {headerTrackVisible && (
              <div
                onClick={(e) =>
                  onSelectTrack
                    ? onSelectTrack('header', e.ctrlKey || e.metaKey)
                    : onSelectItem({ kind: 'header' })
                }
                title="Nhấn để chọn rãnh Tiêu đề · Ctrl/Cmd+Click để chọn kết hợp nhiều rãnh"
                className={`h-9 border-b border-white/[0.07] px-2.5 flex items-center gap-2 text-[rgba(235,235,245,0.82)] cursor-pointer hover:bg-white/[0.04] hover:text-white shrink-0 transition-colors duration-150 ${
                  isTrackAnySelected('header', headerClips)
                    ? 'bg-[#0A84FF]/14 border-l-2 border-l-[#0A84FF] text-white'
                    : ''
                }`}
              >
                <Star className="w-3.5 h-3.5 text-[#FF9F0A] shrink-0" strokeWidth={1.75} />
                <span className="truncate font-medium text-[11px] tracking-[-0.01em]">
                  Tiêu đề & Ngôi sao
                </span>
              </div>
            )}

            {/* Track 2: Video 02 (Hàng 2/5) */}
            {trackVisibility.video02 && (
              <div
                onClick={(e) =>
                  onSelectTrack
                    ? onSelectTrack('video02', e.ctrlKey || e.metaKey)
                    : onSelectItem({ kind: 'video02' })
                }
                title="Nhấn để chọn rãnh Video 02 · Ctrl/Cmd+Click để chọn kết hợp nhiều rãnh"
                className={`h-9 border-b border-white/[0.07] px-2.5 flex items-center gap-2 text-[rgba(235,235,245,0.82)] cursor-pointer hover:bg-white/[0.04] hover:text-white shrink-0 transition-colors duration-150 ${
                  isTrackAnySelected('video02', v2Clips)
                    ? 'bg-[#0A84FF]/14 border-l-2 border-l-[#0A84FF] text-white'
                    : ''
                }`}
              >
                <Video className="w-3.5 h-3.5 text-[#30D158] shrink-0" strokeWidth={1.75} />
                <span className="truncate font-medium text-[11px] tracking-[-0.01em]">
                  Video 02 (Hàng 2/5)
                </span>
              </div>
            )}

            {/* Track 3: Video 01 (145:108) */}
            {trackVisibility.video01 && (
              <div
                onClick={(e) =>
                  onSelectTrack
                    ? onSelectTrack('video01', e.ctrlKey || e.metaKey)
                    : onSelectItem({ kind: 'video01' })
                }
                title="Nhấn để chọn rãnh Video 01 · Ctrl/Cmd+Click để chọn kết hợp nhiều rãnh"
                className={`h-9 border-b border-white/[0.07] px-2.5 flex items-center gap-2 text-[rgba(235,235,245,0.82)] cursor-pointer hover:bg-white/[0.04] hover:text-white shrink-0 transition-colors duration-150 ${
                  isTrackAnySelected('video01', v1Clips)
                    ? 'bg-[#0A84FF]/14 border-l-2 border-l-[#0A84FF] text-white'
                    : ''
                }`}
              >
                <Video className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" strokeWidth={1.75} />
                <span className="truncate font-medium text-[11px] tracking-[-0.01em]">
                  Video 01 (145:108)
                </span>
              </div>
            )}

            {/* Track 4: Nhạc nền BGM */}
            {trackVisibility.bgm && (
              <div
                onClick={(e) =>
                  onSelectTrack
                    ? onSelectTrack('bgm', e.ctrlKey || e.metaKey)
                    : onSelectItem({ kind: 'bgm' })
                }
                title="Nhấn để chọn rãnh BGM · Ctrl/Cmd+Click để chọn kết hợp nhiều rãnh"
                className={`${
                  showTextBundleRow ? 'h-12' : 'h-14'
                } px-2.5 flex items-center gap-2 text-[rgba(235,235,245,0.82)] cursor-pointer hover:bg-white/[0.04] hover:text-white shrink-0 transition-colors duration-150 ${
                  isTrackAnySelected('bgm', bgmClips)
                    ? 'bg-[#0A84FF]/14 border-l-2 border-l-[#0A84FF] text-white'
                    : ''
                }`}
              >
                <Music className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" strokeWidth={1.75} />
                <span className="truncate font-medium text-[11px] tracking-[-0.01em]">
                  Nhạc nền BGM
                </span>
              </div>
            )}
          </div>

          {/* Right Tracks Canvas */}
          <div
            ref={tracksAreaRef}
            style={{ width: `${trackPixelWidth}px` }}
            className="relative flex flex-col shrink-0"
          >
            {/* Single Spanning "Text" Bar (Opens dedicated Lyrics Editor LyEd on double-click or button) */}
            {showTextBundleRow && (
              <div
                ref={lyricsLanesRef}
                style={{ height: `${lyricsSectionHeight}px` }}
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) {
                    onClearSelection();
                    onSeek(clientXToRawTime(e.clientX));
                  }
                }}
                className="border-b border-white/[0.08] relative shrink-0"
              >
                <div
                  id="timeline-text-bundle-bar"
                  data-selected={isTextBundleSelected ? 'true' : 'false'}
                  title={
                    hasLyricsWorkspace
                      ? 'Nhấn để chọn toàn bộ Text · Ctrl/Cmd+Click chọn nhiều rãnh · Nhấp đúp để mở Lyrics Editor (LyEd) · Giữ 0.2s hoặc Chuột phải kéo để di chuyển nhóm'
                      : 'Nhấp đúp vào thanh Text hoặc bấm "Mở LyEd →" để thêm & đồng bộ lời bài hát'
                  }
                  style={{
                    left: `${bundleEffStart * pxPerSec}px`,
                    top: '3px',
                    width: `${Math.max(180, (bundleEffEnd - bundleEffStart) * pxPerSec)}px`,
                    height: `${LANE_ROW_HEIGHT - 6}px`,
                    opacity: lyricDragActive ? 0.65 : 1,
                    transition: lyricDragActive ? 'none' : EASED_TRANSITION,
                    zIndex: lyricDragActive ? 15 : isTextBundleSelected ? 10 : 5,
                  }}
                  onPointerDown={handleTextBundlePointerDown}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onOpenLyEd?.();
                  }}
                  className={`group/clip absolute rounded-[7px] border pl-2.5 pr-1.5 flex items-center justify-between gap-2 overflow-hidden touch-none shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] ${
                    lyricDragActive
                      ? 'cursor-grabbing bg-[#1F3A5E]/95 border-white/95 ring-2 ring-[#0A84FF] shadow-[0_12px_28px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.18)]'
                      : isHoldingBundle
                        ? 'cursor-grab bg-[#1E3656]/95 border-white/90 ring-2 ring-[#0A84FF]/90 shadow-lg'
                        : isTextBundleSelected
                          ? 'cursor-pointer bg-[#1C3250]/95 border-white/90 ring-2 ring-[#0A84FF] shadow-[0_4px_14px_rgba(0,0,0,0.38),inset_0_1px_0_rgba(255,255,255,0.14)]'
                          : hasLyricsWorkspace
                            ? 'cursor-pointer bg-[#16273D]/92 border-[#0A84FF]/42 hover:bg-[#1C314D]/95 hover:border-[#0A84FF]/70'
                            : 'cursor-pointer border-dashed bg-[#122033]/78 border-[#0A84FF]/45 hover:bg-[#182B44]/92 hover:border-[#0A84FF]/75'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0 pointer-events-none">
                    <Type className="w-3.5 h-3.5 text-[#64D2FF] shrink-0" strokeWidth={2} />
                    <span className="text-[11px] font-semibold text-white shrink-0 tracking-[-0.01em]">
                      Text
                    </span>
                    {hasLyricsWorkspace ? (
                      <>
                        <span className="px-1.5 py-[0.5px] rounded-full bg-[#0A84FF]/22 text-[#64D2FF] text-[9.5px] font-mono tabular-nums shrink-0">
                          {bundleSpan.count} câu · {bundleSpan.totalWords} từ
                        </span>
                        {config.lyrics[0] && (
                          <span className="text-[10.5px] text-white/60 truncate hidden sm:inline">
                            {config.lyrics[0].lines.map((l) => l.text).join(' / ')}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-[10.5px] text-[#64D2FF]/80 truncate">
                        0 câu · Nhấp đúp để mở LyEd
                      </span>
                    )}
                  </div>

                  {onOpenLyEd && (
                    <button
                      id="timeline-open-lyed-btn"
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenLyEd();
                      }}
                      title="Mở Lyrics Editor (LyEd)"
                      className="pointer-events-auto h-[20px] px-2 rounded-[5px] bg-[#0A84FF] hover:bg-[#2094FF] active:scale-[0.96] text-white text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 shadow-[0_1px_4px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.2)] transition-[transform,background-color] duration-150"
                    >
                      <span>Mở LyEd →</span>
                      <ArrowUpRight className="w-2.5 h-2.5" strokeWidth={2.2} />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Track 1: Tiêu đề & Ngôi sao (Header) — Multi-Clip Freely Movable, Trimmable & Splittable */}
            {headerTrackVisible && (
              <div
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) {
                    onSeek(clientXToRawTime(e.clientX));
                  }
                }}
                className="h-9 border-b border-white/[0.06] relative shrink-0"
              >
                {headerClips.map((clip, idx) => {
                  const { isDragging, isHolding, effStart, effEnd } = getMediaClipDisplayState(
                    'header',
                    clip
                  );
                  const isSel = isMediaClipSelected('header', clip, idx);
                  const clipDur = Math.max(0.2, effEnd - effStart);
                  const groupTone = getGroupBadgeTone(clip.groupId);

                  return (
                    <div
                      key={clip.id}
                      data-track-clip={`header:${clip.id}`}
                      data-selected={isSel ? 'true' : 'false'}
                      style={{
                        left: `${effStart * pxPerSec}px`,
                        width: `${Math.max(24, clipDur * pxPerSec)}px`,
                        opacity: isDragging ? 0.65 : resolvedHeader.enabled ? 1 : 0.45,
                        transition: isDragging ? 'none' : EASED_TRANSITION,
                        zIndex: isDragging ? 15 : isSel ? 10 : 5,
                      }}
                      onPointerDown={(e) => handleMediaClipPointerDown(e, 'header', clip)}
                      title="Nhấn để chỉnh Tiêu đề · Ctrl/Cmd+Click chọn nhiều clip khác rãnh · Giữ 0.2s hoặc Chuột phải kéo để di chuyển nhóm"
                      className={`group/clip absolute top-1 bottom-1 rounded-[7px] border px-3 flex items-center justify-between gap-2 overflow-hidden touch-none shadow-[inset_0_1px_0_rgba(255,255,255,0.10)] ${
                        isDragging
                          ? 'cursor-grabbing bg-[#3F2E14]/95 border-white/95 ring-2 ring-[#0A84FF] shadow-[0_12px_28px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.18)]'
                          : isHolding
                            ? 'cursor-grab bg-[#382912]/95 border-white/90 ring-2 ring-[#0A84FF]/90 shadow-lg'
                            : isSel
                              ? 'cursor-pointer bg-[#342611]/95 border-white/90 ring-2 ring-[#0A84FF] shadow-[0_4px_14px_rgba(0,0,0,0.38),inset_0_1px_0_rgba(255,255,255,0.14)]'
                              : 'cursor-pointer bg-[#271E10]/90 border-[#FF9F0A]/32 hover:bg-[#302413]/95 hover:border-[#FF9F0A]/58'
                      }`}
                    >
                      {groupTone && (
                        <div
                          style={{ backgroundColor: groupTone.border }}
                          className="absolute inset-x-1.5 top-0 h-[2px] rounded-b-full opacity-90 pointer-events-none"
                        />
                      )}
                      {/* Instant 0ms Left Trim Handle */}
                      <div
                        onPointerDown={(e) => {
                          const bounds = computeMediaEdgeBounds('header', clip);
                          handleEdgePointerDown(e, {
                            kind: 'media-start',
                            track: 'header',
                            clipId: clip.id,
                            origStart: clip.timelineStart,
                            origEnd: clip.timelineEnd,
                            minBound: bounds.minBound,
                            maxBound: bounds.maxBound,
                          });
                        }}
                        title="Kéo cạnh đầu (0ms) để chỉnh điểm bắt đầu Tiêu đề (Q cắt tại Playhead · Chuột phải bỏ bắt dính)"
                        className="group/trim absolute left-0 top-0 bottom-0 w-3 z-10 flex items-center justify-center hover:bg-[#FF9F0A]/35 cursor-ew-resize transition-colors duration-150"
                      >
                        <span className="w-[2px] h-3.5 rounded-full bg-[#FF9F0A]/65 group-hover/clip:bg-[#FF9F0A] group-hover/trim:bg-white group-hover/trim:h-4 transition-all duration-150" />
                      </div>

                      <div className="flex items-center gap-1.5 min-w-0 pl-1 pointer-events-none">
                        {groupTone && (
                          <span
                            style={{
                              backgroundColor: groupTone.bg,
                              color: groupTone.text,
                              borderColor: groupTone.border,
                            }}
                            className="px-1 py-[0.5px] rounded border text-[9px] font-mono font-bold leading-none shrink-0"
                          >
                            {groupTone.shortLabel}
                          </span>
                        )}
                        <span className="px-1.5 py-[0.5px] rounded bg-[#FF9F0A]/18 text-[#FF9F0A] font-mono tabular-nums text-[9.5px] font-semibold shrink-0">
                          {headerClips.length > 1
                            ? `#${idx + 1}`
                            : cleanHeaderSubtitle
                              ? '3 dòng'
                              : '2 dòng'}
                        </span>
                        <span className="text-[11px] font-medium text-white/95 truncate">
                          {headerClipSummary}
                        </span>
                      </div>

                      <span className="text-[10px] font-mono tabular-nums text-[#FF9F0A] pointer-events-none shrink-0 pr-1">
                        {effStart.toFixed(1)}s–{effEnd.toFixed(1)}s
                      </span>

                      {/* Instant 0ms Right Trim Handle */}
                      <div
                        onPointerDown={(e) => {
                          const bounds = computeMediaEdgeBounds('header', clip);
                          handleEdgePointerDown(e, {
                            kind: 'media-end',
                            track: 'header',
                            clipId: clip.id,
                            origStart: clip.timelineStart,
                            origEnd: clip.timelineEnd,
                            minBound: bounds.minBound,
                            maxBound: bounds.maxBound,
                          });
                        }}
                        title="Kéo cạnh cuối (0ms) để chỉnh điểm kết thúc Tiêu đề (W cắt tại Playhead · Chuột phải bỏ bắt dính)"
                        className="group/trim absolute right-0 top-0 bottom-0 w-3 z-10 flex items-center justify-center hover:bg-[#FF9F0A]/35 cursor-ew-resize transition-colors duration-150"
                      >
                        <span className="w-[2px] h-3.5 rounded-full bg-[#FF9F0A]/65 group-hover/clip:bg-[#FF9F0A] group-hover/trim:bg-white group-hover/trim:h-4 transition-all duration-150" />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Track 2: Video 02 (Hàng 2/5) — Multi-Clip Freely Movable, Trimmable & Splittable */}
            {trackVisibility.video02 && (
              <div
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) {
                    onSeek(clientXToRawTime(e.clientX));
                  }
                }}
                className="h-9 border-b border-white/[0.06] relative shrink-0"
              >
                {v2Clips.map((clip, idx) => {
                  const { isDragging, isHolding, effStart, effEnd } = getMediaClipDisplayState(
                    'video02',
                    clip
                  );
                  const isSel = isMediaClipSelected('video02', clip, idx);
                  const clipDur = Math.max(0.2, effEnd - effStart);
                  const adjacentPrev = hasAdjacentPreviousClip(v2Clips, clip);
                  const groupTone = getGroupBadgeTone(clip.groupId);

                  return (
                    <div
                      key={clip.id}
                      data-track-clip={`video02:${clip.id}`}
                      data-selected={isSel ? 'true' : 'false'}
                      style={{
                        left: `${effStart * pxPerSec}px`,
                        width: `${Math.max(24, clipDur * pxPerSec)}px`,
                        opacity: isDragging ? 0.65 : 1,
                        transition: isDragging ? 'none' : EASED_TRANSITION,
                        zIndex: isDragging ? 15 : isSel ? 10 : 5,
                      }}
                      onPointerDown={(e) => handleMediaClipPointerDown(e, 'video02', clip)}
                      title="Nhấn để chỉnh Video 02 · Ctrl/Cmd+Click chọn nhiều clip khác rãnh · Giữ 0.2s hoặc Chuột phải kéo để di chuyển nhóm"
                      className={`group/clip absolute top-1 bottom-1 rounded-[7px] border px-3 flex items-center justify-between gap-2 overflow-hidden touch-none shadow-[inset_0_1px_0_rgba(255,255,255,0.10)] ${
                        isDragging
                          ? 'cursor-grabbing bg-[#1A422B]/95 border-white/95 ring-2 ring-[#0A84FF] shadow-[0_12px_28px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.18)]'
                          : isHolding
                            ? 'cursor-grab bg-[#173B27]/95 border-white/90 ring-2 ring-[#0A84FF]/90 shadow-lg'
                            : isSel
                              ? 'cursor-pointer bg-[#153624]/95 border-white/90 ring-2 ring-[#0A84FF] shadow-[0_4px_14px_rgba(0,0,0,0.38),inset_0_1px_0_rgba(255,255,255,0.14)]'
                              : 'cursor-pointer bg-[#11281B]/90 border-[#30D158]/32 hover:bg-[#153122]/95 hover:border-[#30D158]/58'
                      }`}
                    >
                      {groupTone && (
                        <div
                          style={{ backgroundColor: groupTone.border }}
                          className="absolute inset-x-1.5 top-0 h-[2px] rounded-b-full opacity-90 pointer-events-none z-10"
                        />
                      )}
                      {/* Visual 0.25s Fade-In Wedge Overlay (hidden on seamless continuation cuts) */}
                      {!adjacentPrev && (
                        <div
                          style={{
                            width: `${Math.max(
                              14,
                              Math.round(VIDEO02_CROSSFADE_DURATION * pxPerSec)
                            )}px`,
                          }}
                          className="absolute left-0 top-0 bottom-0 pointer-events-none overflow-hidden"
                        >
                          <svg
                            viewBox="0 0 100 100"
                            preserveAspectRatio="none"
                            className="w-full h-full"
                          >
                            <polygon points="0,100 100,0 0,0" fill="rgba(0, 0, 0, 0.42)" />
                            <line
                              x1="0"
                              y1="100"
                              x2="100"
                              y2="0"
                              stroke="#30D158"
                              strokeWidth="3"
                              strokeOpacity="0.85"
                            />
                          </svg>
                        </div>
                      )}

                      {/* Instant 0ms Left Trim Handle */}
                      <div
                        id={idx === 0 ? 'timeline-v2-trim-start-handle' : undefined}
                        onPointerDown={(e) => {
                          const bounds = computeMediaEdgeBounds('video02', clip);
                          handleEdgePointerDown(e, {
                            kind: 'media-start',
                            track: 'video02',
                            clipId: clip.id,
                            origStart: clip.timelineStart,
                            origEnd: clip.timelineEnd,
                            minBound: bounds.minBound,
                            maxBound: bounds.maxBound,
                          });
                        }}
                        title="Kéo cạnh đầu (0ms) để cắt bỏ phần thừa đầu Video 02 (Q cắt tại Playhead · Chuột phải bỏ bắt dính)"
                        className="group/trim absolute left-0 top-0 bottom-0 w-3 z-10 flex items-center justify-center hover:bg-[#30D158]/35 cursor-ew-resize transition-colors duration-150"
                      >
                        <span className="w-[2px] h-3.5 rounded-full bg-[#30D158]/65 group-hover/clip:bg-[#30D158] group-hover/trim:bg-white group-hover/trim:h-4 transition-all duration-150" />
                      </div>

                      <div className="flex items-center gap-1.5 min-w-0 pl-1.5 z-[1] pointer-events-none">
                        {groupTone && (
                          <span
                            style={{
                              backgroundColor: groupTone.bg,
                              color: groupTone.text,
                              borderColor: groupTone.border,
                            }}
                            className="px-1 py-[0.5px] rounded border text-[9px] font-mono font-bold leading-none shrink-0"
                          >
                            {groupTone.shortLabel}
                          </span>
                        )}
                        {!adjacentPrev && (
                          <span className="px-1.5 py-[0.5px] rounded bg-[#30D158]/20 text-[#30D158] font-mono tabular-nums text-[9.5px] font-semibold shrink-0">
                            Fade 0.25s
                          </span>
                        )}
                        <span className="text-[11px] font-medium text-white/90 truncate tabular-nums">
                          {v2Clips.length > 1 ? `V2 #${idx + 1} · ` : 'Hàng 2/5 · '}
                          {config.video02.fileName} ({clip.sourceStart.toFixed(1)}s–
                          {clip.sourceEnd.toFixed(1)}s)
                        </span>
                      </div>

                      <span className="text-[10px] font-mono tabular-nums text-[#30D158] pointer-events-none shrink-0 pr-1 z-[1]">
                        {clipDur.toFixed(1)}s
                      </span>

                      {/* Instant 0ms Right Trim Handle */}
                      <div
                        id={idx === 0 ? 'timeline-v2-trim-end-handle' : undefined}
                        onPointerDown={(e) => {
                          const bounds = computeMediaEdgeBounds('video02', clip);
                          handleEdgePointerDown(e, {
                            kind: 'media-end',
                            track: 'video02',
                            clipId: clip.id,
                            origStart: clip.timelineStart,
                            origEnd: clip.timelineEnd,
                            minBound: bounds.minBound,
                            maxBound: bounds.maxBound,
                          });
                        }}
                        title="Kéo cạnh cuối (0ms) để cắt hoặc kéo dài Video 02 (W cắt tại Playhead · Chuột phải bỏ bắt dính)"
                        className="group/trim absolute right-0 top-0 bottom-0 w-3 z-10 flex items-center justify-center hover:bg-[#30D158]/35 cursor-ew-resize transition-colors duration-150"
                      >
                        <span className="w-[2px] h-3.5 rounded-full bg-[#30D158]/65 group-hover/clip:bg-[#30D158] group-hover/trim:bg-white group-hover/trim:h-4 transition-all duration-150" />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Track 3: Video 01 (145:108) — Multi-Clip Freely Movable, Trimmable & Splittable */}
            {trackVisibility.video01 && (
              <div
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) {
                    onSeek(clientXToRawTime(e.clientX));
                  }
                }}
                className="h-9 border-b border-white/[0.06] relative shrink-0"
              >
                {v1Clips.map((clip, idx) => {
                  const { isDragging, isHolding, effStart, effEnd } = getMediaClipDisplayState(
                    'video01',
                    clip
                  );
                  const isSel = isMediaClipSelected('video01', clip, idx);
                  const clipDur = Math.max(0.2, effEnd - effStart);
                  const clipSpd = clip.speed ?? config.video01.speed;
                  const groupTone = getGroupBadgeTone(clip.groupId);

                  return (
                    <div
                      key={clip.id}
                      data-track-clip={`video01:${clip.id}`}
                      data-selected={isSel ? 'true' : 'false'}
                      style={{
                        left: `${effStart * pxPerSec}px`,
                        width: `${Math.max(24, clipDur * pxPerSec)}px`,
                        opacity: isDragging ? 0.65 : 1,
                        transition: isDragging ? 'none' : EASED_TRANSITION,
                        zIndex: isDragging ? 15 : isSel ? 10 : 5,
                      }}
                      onPointerDown={(e) => handleMediaClipPointerDown(e, 'video01', clip)}
                      title="Nhấn để chỉnh Video 01 · Ctrl/Cmd+Click chọn nhiều clip khác rãnh · Giữ 0.2s hoặc Chuột phải kéo để di chuyển nhóm"
                      className={`group/clip absolute top-1 bottom-1 rounded-[7px] border px-3 flex items-center justify-between gap-2 overflow-hidden touch-none shadow-[inset_0_1px_0_rgba(255,255,255,0.10)] ${
                        isDragging
                          ? 'cursor-grabbing bg-[#1C3658]/95 border-white/95 ring-2 ring-[#0A84FF] shadow-[0_12px_28px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.18)]'
                          : isHolding
                            ? 'cursor-grab bg-[#193050]/95 border-white/90 ring-2 ring-[#0A84FF]/90 shadow-lg'
                            : isSel
                              ? 'cursor-pointer bg-[#172C48]/95 border-white/90 ring-2 ring-[#0A84FF] shadow-[0_4px_14px_rgba(0,0,0,0.38),inset_0_1px_0_rgba(255,255,255,0.14)]'
                              : 'cursor-pointer bg-[#132236]/90 border-[#0A84FF]/32 hover:bg-[#172942]/95 hover:border-[#0A84FF]/58'
                      }`}
                    >
                      {groupTone && (
                        <div
                          style={{ backgroundColor: groupTone.border }}
                          className="absolute inset-x-1.5 top-0 h-[2px] rounded-b-full opacity-90 pointer-events-none"
                        />
                      )}
                      {/* Instant 0ms Left Trim Handle */}
                      <div
                        id={idx === 0 ? 'timeline-v1-trim-start-handle' : undefined}
                        onPointerDown={(e) => {
                          const bounds = computeMediaEdgeBounds('video01', clip);
                          handleEdgePointerDown(e, {
                            kind: 'media-start',
                            track: 'video01',
                            clipId: clip.id,
                            origStart: clip.timelineStart,
                            origEnd: clip.timelineEnd,
                            minBound: bounds.minBound,
                            maxBound: bounds.maxBound,
                          });
                        }}
                        title="Kéo cạnh đầu (0ms) để cắt bỏ phần thừa đầu Video 01 (Q cắt tại Playhead · Chuột phải bỏ bắt dính)"
                        className="group/trim absolute left-0 top-0 bottom-0 w-3 z-10 flex items-center justify-center hover:bg-[#0A84FF]/35 cursor-ew-resize transition-colors duration-150"
                      >
                        <span className="w-[2px] h-3.5 rounded-full bg-[#0A84FF]/70 group-hover/clip:bg-[#0A84FF] group-hover/trim:bg-white group-hover/trim:h-4 transition-all duration-150" />
                      </div>

                      <div className="flex items-center gap-1.5 min-w-0 pl-1 pointer-events-none">
                        {groupTone && (
                          <span
                            style={{
                              backgroundColor: groupTone.bg,
                              color: groupTone.text,
                              borderColor: groupTone.border,
                            }}
                            className="px-1 py-[0.5px] rounded border text-[9px] font-mono font-bold leading-none shrink-0"
                          >
                            {groupTone.shortLabel}
                          </span>
                        )}
                        <span className="text-[11px] font-medium text-white/90 truncate tabular-nums">
                          {v1Clips.length > 1 ? `V1 #${idx + 1} · ` : ''}
                          {config.video01.fileName} ({clip.sourceStart.toFixed(1)}s–
                          {clip.sourceEnd.toFixed(1)}s · {clipSpd.toFixed(2)}×)
                        </span>
                      </div>

                      <span className="text-[10px] font-mono tabular-nums text-[#5AC8FA] pointer-events-none shrink-0 pr-1">
                        {clipDur.toFixed(1)}s
                      </span>

                      {/* Instant 0ms Right Trim Handle */}
                      <div
                        id={idx === 0 ? 'timeline-v1-trim-end-handle' : undefined}
                        onPointerDown={(e) => {
                          const bounds = computeMediaEdgeBounds('video01', clip);
                          handleEdgePointerDown(e, {
                            kind: 'media-end',
                            track: 'video01',
                            clipId: clip.id,
                            origStart: clip.timelineStart,
                            origEnd: clip.timelineEnd,
                            minBound: bounds.minBound,
                            maxBound: bounds.maxBound,
                          });
                        }}
                        title="Kéo cạnh cuối (0ms) để cắt bỏ phần thừa cuối Video 01 (W cắt tại Playhead · Chuột phải bỏ bắt dính)"
                        className="group/trim absolute right-0 top-0 bottom-0 w-3 z-10 flex items-center justify-center hover:bg-[#0A84FF]/35 cursor-ew-resize transition-colors duration-150"
                      >
                        <span className="w-[2px] h-3.5 rounded-full bg-[#0A84FF]/70 group-hover/clip:bg-[#0A84FF] group-hover/trim:bg-white group-hover/trim:h-4 transition-all duration-150" />
                      </div>
                    </div>
                  );
                })}

                {!Array.isArray(config.video01.clips) &&
                  v1Clips.length === 1 &&
                  v1Clips[0].timelineEnd < lastObjectEnd - 0.05 && (
                    <div
                      style={{
                        left: `${v1Clips[0].timelineEnd * pxPerSec}px`,
                        width: `${(lastObjectEnd - v1Clips[0].timelineEnd) * pxPerSec}px`,
                      }}
                      className="absolute top-1.5 bottom-1.5 rounded-r-[6px] border border-dashed border-white/[0.12] bg-white/[0.02] px-2 flex items-center overflow-hidden pointer-events-none"
                    >
                      <span className="text-[10px] text-white/40 truncate">Giữ khung cuối</span>
                    </div>
                  )}
              </div>
            )}

            {/* Track 4: Nhạc nền BGM — Multi-Clip Freely Movable, Trimmable & Splittable with Per-Clip Sliced Waveform */}
            {trackVisibility.bgm && (
              <div
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) {
                    onSeek(clientXToRawTime(e.clientX));
                  }
                }}
                className={`${showTextBundleRow ? 'h-12' : 'h-14'} relative shrink-0`}
              >
                {bgmClips.map((clip, idx) => {
                  const { isDragging, isHolding, effStart, effEnd } = getMediaClipDisplayState(
                    'bgm',
                    clip
                  );
                  const isSel = isMediaClipSelected('bgm', clip, idx);
                  const clipDur = Math.max(0.2, effEnd - effStart);
                  const clipSpd = clip.speed ?? config.bgm.speed;
                  const clipVol = clip.volume ?? config.bgm.volume;
                  const groupTone = getGroupBadgeTone(clip.groupId);
                  const totalBgmSrc = Math.max(0.2, config.bgm.duration || clip.sourceEnd || 1);
                  const startIdx = Math.floor(
                    clamp(clip.sourceStart / totalBgmSrc, 0, 0.98) * waveformPeaks.length
                  );
                  const endIdx = Math.max(
                    startIdx + 4,
                    Math.ceil(clamp(clip.sourceEnd / totalBgmSrc, 0.02, 1) * waveformPeaks.length)
                  );
                  const slicedPeaks = waveformPeaks.slice(
                    startIdx,
                    Math.min(waveformPeaks.length, endIdx)
                  );

                  return (
                    <div
                      key={clip.id}
                      data-track-clip={`bgm:${clip.id}`}
                      data-selected={isSel ? 'true' : 'false'}
                      style={{
                        left: `${effStart * pxPerSec}px`,
                        width: `${Math.max(24, clipDur * pxPerSec)}px`,
                        opacity: isDragging ? 0.65 : 1,
                        transition: isDragging ? 'none' : EASED_TRANSITION,
                        zIndex: isDragging ? 15 : isSel ? 10 : 5,
                      }}
                      onPointerDown={(e) => handleMediaClipPointerDown(e, 'bgm', clip)}
                      title="Nhấn để chỉnh Nhạc nền BGM · Ctrl/Cmd+Click chọn nhiều clip khác rãnh · Giữ 0.2s hoặc Chuột phải kéo để di chuyển nhóm"
                      className={`group/clip absolute top-1 bottom-1 rounded-[7px] border px-2.5 flex flex-col justify-between overflow-hidden touch-none shadow-[inset_0_1px_0_rgba(255,255,255,0.10)] ${
                        isDragging
                          ? 'cursor-grabbing bg-[#193A52]/95 border-white/95 ring-2 ring-[#0A84FF] shadow-[0_12px_28px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.18)]'
                          : isHolding
                            ? 'cursor-grab bg-[#163449]/95 border-white/90 ring-2 ring-[#0A84FF]/90 shadow-lg'
                            : isSel
                              ? 'cursor-pointer bg-[#142E41]/95 border-white/90 ring-2 ring-[#0A84FF] shadow-[0_4px_14px_rgba(0,0,0,0.38),inset_0_1px_0_rgba(255,255,255,0.14)]'
                              : 'cursor-pointer bg-[#102330]/92 border-[#0A84FF]/28 hover:bg-[#142A3A]/95 hover:border-[#0A84FF]/54'
                      }`}
                    >
                      {groupTone && (
                        <div
                          style={{ backgroundColor: groupTone.border }}
                          className="absolute inset-x-1.5 top-0 h-[2px] rounded-b-full opacity-90 pointer-events-none z-20"
                        />
                      )}
                      {/* Instant 0ms Left Trim Handle */}
                      <div
                        id={idx === 0 ? 'timeline-bgm-trim-start-handle' : undefined}
                        onPointerDown={(e) => {
                          const bounds = computeMediaEdgeBounds('bgm', clip);
                          handleEdgePointerDown(e, {
                            kind: 'media-start',
                            track: 'bgm',
                            clipId: clip.id,
                            origStart: clip.timelineStart,
                            origEnd: clip.timelineEnd,
                            minBound: bounds.minBound,
                            maxBound: bounds.maxBound,
                          });
                        }}
                        title="Kéo cạnh đầu (0ms) để cắt phần đầu BGM (Q cắt tại Playhead · Chuột phải bỏ bắt dính)"
                        className="group/trim absolute left-0 top-0 bottom-0 w-2.5 hover:bg-[#0A84FF]/35 flex items-center justify-center cursor-ew-resize z-20 transition-colors duration-150"
                      >
                        <span className="w-[2px] h-4 rounded-full bg-white/40 group-hover/clip:bg-white/75 group-hover/trim:bg-white group-hover/trim:h-5 transition-all duration-150" />
                      </div>

                      <div className="flex items-center justify-between text-[10px] text-white/85 z-10 pointer-events-none pt-0.5 pl-1 pr-1 tabular-nums">
                        <div className="flex items-center gap-1 min-w-0">
                          {groupTone && (
                            <span
                              style={{
                                backgroundColor: groupTone.bg,
                                color: groupTone.text,
                                borderColor: groupTone.border,
                              }}
                              className="px-1 py-[0.5px] rounded border text-[8.5px] font-mono font-bold leading-none shrink-0"
                            >
                              {groupTone.shortLabel}
                            </span>
                          )}
                          <span className="truncate font-medium">
                            {bgmClips.length > 1 ? `#${idx + 1} · ` : ''}
                            {config.bgm.fileName} ({clipSpd.toFixed(2)}× · {Math.round(clipVol * 100)}
                            %)
                          </span>
                        </div>
                        <span className="font-mono text-white/55 shrink-0 ml-1">
                          {clipDur.toFixed(2)}s
                        </span>
                      </div>

                      <div
                        className={`${
                          showTextBundleRow ? 'h-5' : 'h-7'
                        } w-full flex items-end gap-[1px] pb-0.5 pointer-events-none`}
                      >
                        {slicedPeaks.map((peak, pIdx) => {
                          const isBeatPeak = peak >= 0.72;
                          return (
                            <div
                              key={pIdx}
                              style={{ height: `${Math.max(8, Math.round(peak * 100))}%` }}
                              className={`flex-1 min-w-[1px] rounded-t-[1px] ${
                                isBeatPeak ? 'bg-[#5AC8FA]/95' : 'bg-[#0A84FF]/65'
                              }`}
                            />
                          );
                        })}
                      </div>

                      {/* Instant 0ms Right Trim Handle */}
                      <div
                        id={idx === 0 ? 'timeline-bgm-trim-end-handle' : undefined}
                        onPointerDown={(e) => {
                          const bounds = computeMediaEdgeBounds('bgm', clip);
                          handleEdgePointerDown(e, {
                            kind: 'media-end',
                            track: 'bgm',
                            clipId: clip.id,
                            origStart: clip.timelineStart,
                            origEnd: clip.timelineEnd,
                            minBound: bounds.minBound,
                            maxBound: bounds.maxBound,
                          });
                        }}
                        title="Kéo cạnh cuối (0ms) để cắt điểm kết thúc BGM (W cắt tại Playhead · Chuột phải bỏ bắt dính)"
                        className="group/trim absolute right-0 top-0 bottom-0 w-2.5 hover:bg-[#0A84FF]/35 flex items-center justify-center cursor-ew-resize z-20 transition-colors duration-150"
                      >
                        <span className="w-[2px] h-4 rounded-full bg-white/40 group-hover/clip:bg-white/75 group-hover/trim:bg-white group-hover/trim:h-5 transition-all duration-150" />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Vertical Beat-Drop T0 Reference Line Across All Tracks */}
            <div
              style={{ left: `${t0Left}px` }}
              className="absolute top-0 bottom-0 w-[1px] border-l border-dashed border-[#FF9F0A]/45 z-[18] pointer-events-none"
            />

            {/* Crisp Magnetic Snap Guide Vertical Line */}
            {snapGuideTime !== null && (
              <div
                id="timeline-magnetic-snap-guide"
                style={{ left: `${snapGuideTime * pxPerSec}px` }}
                className="absolute top-0 bottom-0 w-[1.5px] bg-[#FF9F0A] shadow-[0_0_8px_rgba(255,159,10,0.65)] z-20 pointer-events-none"
              />
            )}

            {/* Crisp 1.5px Playhead Indicator Line */}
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
              <div className="w-[1.5px] h-full bg-white shadow-[0_0_8px_rgba(10,132,255,0.45)]" />
              {playheadScrub?.rightClickFree && (
                <div className="absolute top-1 left-2 px-1.5 py-0.5 rounded-[5px] bg-[#FF9F0A] text-black font-mono text-[9px] font-bold whitespace-nowrap shadow-md">
                  TỰ DO
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ======================================================================== */}
      {/* DOCKED MACOS SLIM HORIZONTAL TIMELINE SCROLLBAR (2-way synced)           */}
      {/* ======================================================================== */}
      <div
        id="timeline-horizontal-scrollbar"
        ref={hScrollbarBarRef}
        className="group/hbar h-5 shrink-0 flex bg-[#0D0D10] border-t border-white/[0.08] select-none"
      >
        {/* Pinned Left Corner aligned directly under Track Headers */}
        <div
          title="Khung thời gian đang hiển thị trên Timeline (Shift + Cuộn chuột để kéo ngang)"
          className="w-36 sm:w-44 shrink-0 bg-[#16161A] border-r border-white/[0.08] px-2.5 flex items-center justify-between text-[9.5px] font-mono tabular-nums text-[rgba(235,235,245,0.48)]"
        >
          <span className="truncate">
            {formatTimecode(visibleStartSec).slice(0, 5)}–{formatTimecode(visibleEndSec).slice(0, 5)}
          </span>
          <span className="text-[8.5px] text-white/25 hidden sm:inline">Shift+Cuộn</span>
        </div>

        {/* Interactive macOS Slim Scrollbar Rail + Draggable Thumb */}
        <div className="flex-1 px-2 flex items-center bg-[#0D0D10]">
          <div
            ref={hScrollbarTrackRef}
            role="scrollbar"
            aria-label="Thanh kéo ngang Timeline"
            aria-orientation="horizontal"
            aria-controls="studio-timeline-panel"
            aria-valuemin={0}
            aria-valuemax={Math.round(scrollMetrics.maxScroll)}
            aria-valuenow={Math.round(scrollMetrics.scrollLeft)}
            onPointerDown={handleHScrollbarTrackPointerDown}
            title={
              canHScroll
                ? 'Kéo thanh trượt hoặc nhấn vào rãnh để cuộn ngang Timeline (hỗ trợ Shift + Cuộn chuột)'
                : 'Toàn bộ Timeline đang hiển thị vừa khung nhìn'
            }
            className={`relative w-full rounded-full bg-white/[0.05] border border-white/[0.06] transition-[height,background-color] duration-150 touch-none ${
              isDraggingHScroll
                ? 'h-2.5 bg-white/[0.09]'
                : canHScroll
                  ? 'h-2 group-hover/hbar:h-2.5 hover:bg-white/[0.085] cursor-pointer'
                  : 'h-2 opacity-60 cursor-default'
            }`}
          >
            {/* Subtle Playhead Position Tick inside Rail */}
            <div
              style={{ left: `${playheadRailPct.toFixed(2)}%` }}
              className="absolute top-0 bottom-0 w-[1.5px] -ml-[0.75px] bg-white/45 rounded-full pointer-events-none z-10"
            />

            {/* Draggable Horizontal Scroll Thumb */}
            <div
              id="timeline-horizontal-scrollbar-thumb"
              onPointerDown={handleHScrollbarThumbPointerDown}
              style={{
                width:
                  hRailWidth > 0
                    ? `${hThumbWidthPx}px`
                    : `${(hVisibleRatio * 100).toFixed(2)}%`,
                left: hRailWidth > 0 ? `${hThumbLeftPx}px` : '0%',
              }}
              className={`absolute top-[1px] bottom-[1px] rounded-full flex items-center justify-center z-20 transition-colors duration-150 ${
                !canHScroll
                  ? 'bg-white/[0.16] cursor-default'
                  : isDraggingHScroll
                    ? 'bg-[#0A84FF] shadow-[0_0_0_2px_rgba(10,132,255,0.30)] cursor-grabbing'
                    : 'bg-white/[0.28] group-hover/hbar:bg-white/[0.42] hover:!bg-white/[0.56] cursor-grab'
              }`}
            >
              {canHScroll && (
                <span className="w-5 h-[1.5px] rounded-full bg-white/50 pointer-events-none" />
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
