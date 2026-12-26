'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Layers, Mic2, Sliders } from 'lucide-react';
import {
  LyricTimingGranularity,
  ProjectConfig,
  createLyEdTextObject,
} from '../../../../shared/schema';
import { sanitizeAllLyricLaneCollisions } from '../../../../shared/timeline-utils';
import { PreviewMediaSources } from '@/lib/canvas-preview';
import { LyEdPlaybackSpeed } from '@/lib/studio-types';
import SegmentedControl from '../ui/SegmentedControl';
import PanelSplitter from '../ui/PanelSplitter';
import LyEdInspector from './LyEdInspector';
import LyEdLyricsTapPanel from './LyEdLyricsTapPanel';
import LyEdPreviewStage from './LyEdPreviewStage';
import LyEdTimeline from './LyEdTimeline';
import {
  applyTapStampToLyrics,
  buildTapBeatUnits,
  clearTapStampFromLyrics,
} from './lyed-helpers';

interface LyricsEditorWorkspaceProps {
  config: ProjectConfig;
  initialTime: number;
  subscribeLiveTime: (listener: (timeSec: number) => void) => () => void;
  getCurrentTime: () => number;
  programDuration: number;
  timelineLimit: number;
  isPlaying: boolean;
  isMuted: boolean;
  isMobileViewport?: boolean;
  playbackSpeed: LyEdPlaybackSpeed;
  onPlaybackSpeedChange: (speed: LyEdPlaybackSpeed) => void;
  hideVideoBackground: boolean;
  onHideVideoBackgroundChange: (hide: boolean) => void;
  solidBgColor: string;
  onSolidBgColorChange: (hex: string) => void;
  pxPerSec: number;
  onPxPerSecChange: (px: number) => void;
  leftPanelWidth?: number;
  onLeftPanelWidthChange?: (w: number) => void;
  rightPanelWidth?: number;
  onRightPanelWidthChange?: (w: number) => void;
  timelineHeight: number;
  onTimelineHeightChange: (h: number) => void;
  waveformPeaks: number[];
  mediaFrameTick: number;
  mediaSources: PreviewMediaSources;
  selectedSegmentIds: string[];
  activeSegmentId: string | null;
  isTapSyncActive: boolean;
  onTapSyncActiveChange: (active: boolean) => void;
  onSelectSegment: (segmentId: string, multi: boolean) => void;
  onClearSelection: () => void;
  onGroupSelected: () => void;
  onUngroupSelected: () => void;
  onDeleteSelected: () => void;
  onDuplicateSelected: () => void;
  onDuplicateSegmentById: (segmentId: string) => void;
  onCopySelected: () => void;
  onPasteAtPlayhead: () => void;
  onSplitAtPlayhead: () => void;
  onTrimLeftAtPlayhead: () => void;
  onTrimRightAtPlayhead: () => void;
  onAddLane: () => void;
  onReorderLayer: (fromLane: number, toLane: number) => void;
  onDeleteLayer: (laneIndex: number) => void;
  onTogglePlay: () => void;
  onStartPlayback: () => void;
  onPausePlayback: () => void;
  onToggleMute: () => void;
  onSeek: (time: number, opts?: { scrubbing?: boolean }) => void;
  onStepFrame: (deltaFrames: number) => void;
  getTrueBgmTimelineTime: () => number;
  onUploadCustomFont: (file: File) => Promise<string | null>;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

type MobileLyEdPane = 'tap' | 'timeline' | 'inspector';

function LyricsEditorWorkspace({
  config,
  initialTime,
  subscribeLiveTime,
  getCurrentTime,
  programDuration,
  timelineLimit,
  isPlaying,
  isMuted,
  isMobileViewport = false,
  playbackSpeed,
  onPlaybackSpeedChange,
  hideVideoBackground,
  onHideVideoBackgroundChange,
  solidBgColor,
  onSolidBgColorChange,
  pxPerSec,
  onPxPerSecChange,
  leftPanelWidth = 290,
  onLeftPanelWidthChange,
  rightPanelWidth = 310,
  onRightPanelWidthChange,
  timelineHeight,
  onTimelineHeightChange,
  waveformPeaks,
  mediaFrameTick,
  mediaSources,
  selectedSegmentIds,
  activeSegmentId,
  isTapSyncActive,
  onTapSyncActiveChange,
  onSelectSegment,
  onClearSelection,
  onGroupSelected,
  onUngroupSelected,
  onDeleteSelected,
  onDuplicateSelected,
  onDuplicateSegmentById,
  onCopySelected,
  onPasteAtPlayhead,
  onSplitAtPlayhead,
  onTrimLeftAtPlayhead,
  onTrimRightAtPlayhead,
  onAddLane,
  onReorderLayer,
  onDeleteLayer,
  onTogglePlay,
  onStartPlayback,
  onPausePlayback,
  onToggleMute,
  onSeek,
  onStepFrame,
  getTrueBgmTimelineTime,
  onUploadCustomFont,
  onUpdateConfig,
}: LyricsEditorWorkspaceProps) {
  const [granularity, setGranularity] = useState<LyricTimingGranularity>('word');
  const [tapCursor, setTapCursor] = useState<number>(0);
  const [mobilePane, setMobilePane] = useState<MobileLyEdPane>('tap');

  const lyricsRef = useRef(config.lyrics);
  lyricsRef.current = config.lyrics;

  const findPlayingSegmentId = useCallback((t: number): string | null => {
    const list = lyricsRef.current;
    for (let i = 0; i < list.length; i++) {
      const seg = list[i];
      if (t >= seg.startTime && t <= seg.endTime) {
        return seg.id;
      }
    }
    return null;
  }, []);

  const [playingSegmentId, setPlayingSegmentId] = useState<string | null>(() =>
    findPlayingSegmentId(initialTime)
  );

  // Only triggers a React update when the active lyric sentence actually changes (0 re-renders per frame while scrubbing/playing)
  useEffect(() => {
    const syncPlaying = (t: number) => {
      const nextId = findPlayingSegmentId(t);
      setPlayingSegmentId((prev) => (prev === nextId ? prev : nextId));
    };
    syncPlaying(getCurrentTime());
    return subscribeLiveTime(syncPlaying);
  }, [findPlayingSegmentId, getCurrentTime, subscribeLiveTime]);

  useEffect(() => {
    const nextId = findPlayingSegmentId(getCurrentTime());
    setPlayingSegmentId((prev) => (prev === nextId ? prev : nextId));
  }, [config.lyrics, findPlayingSegmentId, getCurrentTime]);

  const tapUnits = useMemo(
    () => buildTapBeatUnits(config.lyrics, granularity),
    [config.lyrics, granularity]
  );

  // Clamp tapCursor smoothly whenever lyrics / granularity change
  useEffect(() => {
    setTapCursor((prev) => Math.min(prev, Math.max(0, tapUnits.length)));
  }, [tapUnits.length]);

  const activeSegment = useMemo(() => {
    if (activeSegmentId) {
      const found = config.lyrics.find((s) => s.id === activeSegmentId);
      if (found) return found;
    }
    if (selectedSegmentIds.length > 0) {
      const last = selectedSegmentIds[selectedSegmentIds.length - 1];
      return config.lyrics.find((s) => s.id === last) ?? null;
    }
    return null;
  }, [activeSegmentId, config.lyrics, selectedSegmentIds]);

  const handleToggleTapSync = useCallback(() => {
    if (isTapSyncActive) {
      onTapSyncActiveChange(false);
      onPausePlayback();
      return;
    }
    const firstUnstamped = tapUnits.findIndex((u) => u.startTime === null);
    setTapCursor(firstUnstamped >= 0 ? firstUnstamped : 0);
    onTapSyncActiveChange(true);
  }, [isTapSyncActive, onPausePlayback, onTapSyncActiveChange, tapUnits]);

  const handleTapNow = useCallback(() => {
    if (!isPlaying) {
      onStartPlayback();
      return;
    }
    if (tapCursor >= tapUnits.length) {
      return;
    }
    const trueTime = getTrueBgmTimelineTime();
    const currentUnit = tapUnits[tapCursor];
    onUpdateConfig((prev) => {
      const stamped = applyTapStampToLyrics(
        prev.lyrics,
        tapUnits,
        tapCursor,
        trueTime,
        granularity,
        timelineLimit
      );
      const sanitized = sanitizeAllLyricLaneCollisions(stamped, {
        priorityIds: new Set([currentUnit.segmentId]),
        compactEmptyLanes: true,
        minLaneCount: Math.max(1, prev.lyricLaneCount ?? 1),
      });
      return {
        ...prev,
        lyricLaneCount: sanitized.laneCount,
        lyrics: sanitized.lyrics,
      };
    });
    onSelectSegment(currentUnit.segmentId, false);
    setTapCursor((c) => Math.min(tapUnits.length, c + 1));
  }, [
    getTrueBgmTimelineTime,
    granularity,
    isPlaying,
    onSelectSegment,
    onStartPlayback,
    onUpdateConfig,
    tapCursor,
    tapUnits,
    timelineLimit,
  ]);

  const handleEndLineEarly = useCallback(() => {
    const refUnit = tapUnits[Math.max(0, tapCursor - 1)] ?? tapUnits[tapCursor];
    if (!refUnit) return;
    const trueTime = getTrueBgmTimelineTime();
    onUpdateConfig((prev) => ({
      ...prev,
      lyrics: prev.lyrics.map((seg) => {
        if (seg.id !== refUnit.segmentId) return seg;
        const nextEnd = Number(Math.max(seg.startTime + 0.3, trueTime).toFixed(3));
        return {
          ...seg,
          endTime: nextEnd,
          lineEndTime: nextEnd,
        };
      }),
    }));
    // Advance cursor to the first unit of the next sentence if currently mid-sentence
    const nextSegUnitIdx = tapUnits.findIndex(
      (u, idx) => idx >= tapCursor && u.segmentId !== refUnit.segmentId
    );
    if (nextSegUnitIdx >= 0) {
      setTapCursor(nextSegUnitIdx);
    }
  }, [getTrueBgmTimelineTime, onUpdateConfig, tapCursor, tapUnits]);

  const handleUndoTap = useCallback(() => {
    if (tapUnits.length === 0) return;
    const prevIdx = Math.max(0, tapCursor - 1);
    const prevUnit = tapUnits[prevIdx];
    const prevTime = prevUnit?.startTime ?? null;
    onUpdateConfig((prev) => ({
      ...prev,
      lyrics: clearTapStampFromLyrics(prev.lyrics, tapUnits, prevIdx),
    }));
    setTapCursor(prevIdx);
    if (prevTime !== null && Number.isFinite(prevTime)) {
      onSeek(Math.max(0, prevTime - 0.3));
    }
  }, [onSeek, onUpdateConfig, tapCursor, tapUnits]);

  const handleResetAllTaps = useCallback(() => {
    onUpdateConfig((prev) => ({
      ...prev,
      lyrics: prev.lyrics.map((seg) => ({
        ...seg,
        lines: seg.lines.map((ln) => ({
          ...ln,
          words: ln.words.map((w) => ({ ...w, startTime: null })),
        })),
      })),
    }));
    setTapCursor(0);
    onPausePlayback();
  }, [onPausePlayback, onUpdateConfig]);

  // Conflict-free Tap-Sync Keyboard Controller (active ONLY when Tap-Sync mode is ON & not inside text inputs)
  useEffect(() => {
    if (!isTapSyncActive) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onTapSyncActiveChange(false);
        onPausePlayback();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        e.stopPropagation();
        handleTapNow();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        handleEndLineEarly();
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        e.stopPropagation();
        handleUndoTap();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    handleEndLineEarly,
    handleTapNow,
    handleUndoTap,
    isTapSyncActive,
    onPausePlayback,
    onTapSyncActiveChange,
  ]);

  const handleAddSentence = useCallback(() => {
    const lastEnd =
      config.lyrics.length > 0
        ? Math.max(...config.lyrics.map((s) => s.endTime)) + 0.1
        : Math.max(getCurrentTime(), config.activeBar.activateAt + 0.35);
    const created = createLyEdTextObject({
      rawText: 'Nhập câu lời mới',
      startTime: lastEnd,
      endTime: lastEnd + 3.0,
      laneIndex: 0,
      granularity,
      styleTemplate: config.lyrics[0]?.style,
    });
    onUpdateConfig((prev) => ({
      ...prev,
      lyricLaneCount: Math.max(1, prev.lyricLaneCount ?? 1),
      lyrics: [...prev.lyrics, created],
    }));
    onSelectSegment(created.id, false);
    onSeek(created.startTime + 0.1);
  }, [
    config.activeBar.activateAt,
    config.lyrics,
    getCurrentTime,
    granularity,
    onSeek,
    onSelectSegment,
    onUpdateConfig,
  ]);

  const handleSelectSingleSegment = useCallback(
    (segId: string) => {
      onSelectSegment(segId, false);
    },
    [onSelectSegment]
  );

  const handleDeleteById = useCallback(
    (segmentId: string) => {
      onUpdateConfig((prev) => {
        const remaining = prev.lyrics.filter((s) => s.id !== segmentId);
        const sanitized = sanitizeAllLyricLaneCollisions(remaining, {
          compactEmptyLanes: true,
          minLaneCount: remaining.length > 0 ? 1 : 0,
        });
        return {
          ...prev,
          lyricLaneCount: sanitized.laneCount,
          lyrics: sanitized.lyrics,
        };
      });
    },
    [onUpdateConfig]
  );

  const leftPanel = (
    <LyEdLyricsTapPanel
      config={config}
      playingSegmentId={playingSegmentId}
      getCurrentTime={getCurrentTime}
      programDuration={programDuration}
      selectedSegmentIds={selectedSegmentIds}
      granularity={granularity}
      isTapSyncActive={isTapSyncActive}
      tapUnits={tapUnits}
      tapCursor={tapCursor}
      onGranularityChange={setGranularity}
      onToggleTapSync={handleToggleTapSync}
      onTapNow={handleTapNow}
      onEndLineEarly={handleEndLineEarly}
      onUndoTap={handleUndoTap}
      onResetAllTaps={handleResetAllTaps}
      onJumpCursorToUnit={setTapCursor}
      onSelectSegment={onSelectSegment}
      onDuplicateSegment={onDuplicateSegmentById}
      onDeleteSegment={handleDeleteById}
      onSeek={onSeek}
      onUpdateConfig={onUpdateConfig}
    />
  );

  const inspectorPanel = (
    <LyEdInspector
      config={config}
      selectedSegmentIds={selectedSegmentIds}
      activeSegment={activeSegment}
      onAddSentence={handleAddSentence}
      onGroupSelected={onGroupSelected}
      onUngroupSelected={onUngroupSelected}
      onDeleteSelected={onDeleteSelected}
      onUploadCustomFont={onUploadCustomFont}
      onUpdateConfig={onUpdateConfig}
    />
  );

  const timelinePanel = (
    <LyEdTimeline
      config={config}
      initialTime={initialTime}
      subscribeLiveTime={subscribeLiveTime}
      getCurrentTime={getCurrentTime}
      isPlaying={isPlaying}
      pxPerSec={pxPerSec}
      onPxPerSecChange={onPxPerSecChange}
      timelineHeight={timelineHeight}
      onTimelineHeightChange={onTimelineHeightChange}
      waveformPeaks={waveformPeaks}
      selectedSegmentIds={selectedSegmentIds}
      onSelectSegment={onSelectSegment}
      onClearSelection={onClearSelection}
      onAddSentence={handleAddSentence}
      onGroupSelected={onGroupSelected}
      onUngroupSelected={onUngroupSelected}
      onDeleteSelected={onDeleteSelected}
      onSplitAtPlayhead={onSplitAtPlayhead}
      onTrimLeftAtPlayhead={onTrimLeftAtPlayhead}
      onTrimRightAtPlayhead={onTrimRightAtPlayhead}
      onCopySelected={onCopySelected}
      onPasteAtPlayhead={onPasteAtPlayhead}
      onDuplicateSelected={onDuplicateSelected}
      onAddLane={onAddLane}
      onReorderLayer={onReorderLayer}
      onDeleteLayer={onDeleteLayer}
      onSeek={onSeek}
      onUpdateConfig={onUpdateConfig}
    />
  );

  return (
    <div id="lyed-workspace" className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#070709]">
      {/* Upper Split: Left Tap-Sync | Center 145:108 Preview | Right Two-Level Inspector */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
        {!isMobileViewport && (
          <div
            style={{ width: `${leftPanelWidth}px` }}
            className="hidden xl:flex h-full shrink-0 overflow-hidden"
          >
            {leftPanel}
          </div>
        )}

        {!isMobileViewport && onLeftPanelWidthChange && (
          <PanelSplitter
            id="lyed-left-splitter"
            orientation="vertical"
            direction={1}
            value={leftPanelWidth}
            min={250}
            max={420}
            defaultValue={290}
            ariaLabel="Đổi chiều rộng bảng lời nhạc"
            onChange={onLeftPanelWidthChange}
            className="hidden xl:flex"
          />
        )}

        <LyEdPreviewStage
          config={config}
          initialTime={initialTime}
          subscribeLiveTime={subscribeLiveTime}
          getCurrentTime={getCurrentTime}
          programDuration={programDuration}
          isPlaying={isPlaying}
          isMuted={isMuted}
          playbackSpeed={playbackSpeed}
          hideVideoBackground={hideVideoBackground}
          solidBgColor={solidBgColor}
          selectedSegmentId={activeSegment?.id ?? null}
          mediaFrameTick={mediaFrameTick}
          mediaSources={mediaSources}
          isTapSyncActive={isTapSyncActive}
          onHideVideoBackgroundChange={onHideVideoBackgroundChange}
          onSolidBgColorChange={onSolidBgColorChange}
          onPlaybackSpeedChange={onPlaybackSpeedChange}
          onSelectSegment={handleSelectSingleSegment}
          onTogglePlay={onTogglePlay}
          onToggleMute={onToggleMute}
          onSeek={onSeek}
          onStepFrame={onStepFrame}
          onUpdateConfig={onUpdateConfig}
        />

        {!isMobileViewport && onRightPanelWidthChange && (
          <PanelSplitter
            id="lyed-right-splitter"
            orientation="vertical"
            direction={-1}
            value={rightPanelWidth}
            min={270}
            max={420}
            defaultValue={310}
            ariaLabel="Đổi chiều rộng bảng thuộc tính Text"
            onChange={onRightPanelWidthChange}
            className="hidden lg:flex"
          />
        )}

        {!isMobileViewport && (
          <div
            style={{ width: `${rightPanelWidth}px` }}
            className="hidden lg:flex h-full shrink-0 overflow-hidden"
          >
            {inspectorPanel}
          </div>
        )}
      </div>

      {/* Desktop/Tablet Bottom Dedicated LyEd Timeline (mounted ONLY when !isMobileViewport -> zero duplicate DOM IDs) */}
      {!isMobileViewport && <div className="hidden md:block shrink-0">{timelinePanel}</div>}

      {/* Mobile Tabbed Drawer (mounted ONLY when isMobileViewport) */}
      {isMobileViewport && (
        <div className="flex md:hidden h-[46vh] min-h-[260px] flex-col border-t border-white/[0.08] bg-[#16161A] shrink-0">
          <div className="px-2 py-1.5 border-b border-white/[0.08] shrink-0">
            <SegmentedControl<MobileLyEdPane>
              ariaLabel="Bảng LyEd di động"
              fullWidth
              size="sm"
              value={mobilePane}
              onChange={setMobilePane}
              options={[
                {
                  value: 'tap',
                  label: 'Lời & Tap',
                  icon: <Mic2 className="w-3.5 h-3.5" strokeWidth={1.75} />,
                },
                {
                  value: 'timeline',
                  label: 'Timeline',
                  icon: <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />,
                },
                {
                  value: 'inspector',
                  label: 'Kiểu chữ',
                  icon: <Sliders className="w-3.5 h-3.5" strokeWidth={1.75} />,
                },
              ]}
            />
          </div>
          <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
            {mobilePane === 'tap' && leftPanel}
            {mobilePane === 'timeline' && (
              <div className="flex-1 min-h-0 [&>#lyed-timeline-panel]:!h-full">{timelinePanel}</div>
            )}
            {mobilePane === 'inspector' && inspectorPanel}
          </div>
        </div>
      )}
    </div>
  );
}

export default React.memo(LyricsEditorWorkspace);
