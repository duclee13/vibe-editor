'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, Layers, Sliders } from 'lucide-react';
import {
  LyricSegment,
  ProjectConfig,
  computeCenteredCropForRatio,
  computeTimelineLimit,
  createDefaultProjectConfig,
  getAspectRatioValue,
  getEffectiveBgmDuration,
  getProgramDuration,
  normalizeProjectConfig,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import {
  cloneSegmentAtTime,
  resolveNonOverlappingLane,
} from '../../../shared/timeline-utils';
import {
  createFallbackPeaks,
  createSyntheticDemoBgmWavBlob,
  extractAudioWaveform,
} from '@/lib/audio-utils';
import {
  BackgroundExportJob,
  LeftPanelTab,
  LoadedMediaStatus,
  MobileActivePane,
  SavedProjectRecord,
  SelectedTimelineItem,
  TrackVisibilityState,
  WorkflowStep,
} from '@/lib/studio-types';
import {
  createBlankNewProject,
  duplicateSavedProject,
  loadExportQueueFromStorage,
  loadProjectsFromStorage,
  saveExportQueueToStorage,
  saveProjectsToStorage,
} from '@/lib/project-storage';
import TopBar from './TopBar';
import LeftPanel from './LeftPanel';
import CenterPlayer from './CenterPlayer';
import RightInspector from './RightInspector';
import TimelinePanel, { SpawnAnimationOrigin } from './TimelinePanel';
import LyricTapSyncModal from './LyricTapSyncModal';
import ExportModal, { StartBackgroundExportPayload } from './ExportModal';
import ProjectManagerDrawer from './ProjectManagerDrawer';
import BackgroundExportWidget from './BackgroundExportWidget';

export default function VibeEditorStudio() {
  const [projects, setProjects] = useState<SavedProjectRecord[]>(() => [
    {
      id: 'proj-initial',
      updatedAt: Date.now(),
      config: createDefaultProjectConfig(),
    },
  ]);
  const [activeProjectId, setActiveProjectId] = useState<string>('proj-initial');
  const [storageHydrated, setStorageHydrated] = useState<boolean>(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(false);

  const [config, setConfig] = useState<ProjectConfig>(() => createDefaultProjectConfig());
  const [activeStep, setActiveStep] = useState<WorkflowStep>(1);
  const [allControlsMode, setAllControlsMode] = useState<boolean>(false);
  const [leftTab, setLeftTab] = useState<LeftPanelTab>('media');
  const [mobilePane, setMobilePane] = useState<MobileActivePane>('timeline');
  const [tabletLeftOpen, setTabletLeftOpen] = useState<boolean>(false);
  const [tabletRightOpen, setTabletRightOpen] = useState<boolean>(false);

  const [selectedItem, setSelectedItem] = useState<SelectedTimelineItem>({
    kind: 'lyric',
    segmentId: 'seg-1',
  });

  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [pxPerSec, setPxPerSec] = useState<number>(48);
  const [timelineHeight, setTimelineHeight] = useState<number>(248);
  const [trackVisibility, setTrackVisibility] = useState<TrackVisibilityState>({
    video02: true,
    video01: true,
    bgm: true,
  });

  const [directCropMode, setDirectCropMode] = useState<boolean>(false);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>(() =>
    createFallbackPeaks(220)
  );
  const [spawnOrigin, setSpawnOrigin] = useState<SpawnAnimationOrigin | null>(null);

  const [isTapSyncOpen, setIsTapSyncOpen] = useState<boolean>(false);
  const [isExportOpen, setIsExportOpen] = useState<boolean>(false);
  const [isProjectDrawerOpen, setIsProjectDrawerOpen] = useState<boolean>(false);

  const [exportJobs, setExportJobs] = useState<BackgroundExportJob[]>([]);

  const [bgmUrl, setBgmUrl] = useState<string | null>(null);
  const [video01Url, setVideo01Url] = useState<string | null>(null);
  const [video02Url, setVideo02Url] = useState<string | null>(null);
  const [mediaStatus, setMediaStatus] = useState<LoadedMediaStatus>({
    bgmLoaded: false,
    video01Loaded: false,
    video02Loaded: false,
    isSyntheticDemo: true,
  });

  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const video01Ref = useRef<HTMLVideoElement | null>(null);
  const video02Ref = useRef<HTMLVideoElement | null>(null);
  const fitZoomHandlerRef = useRef<(() => void) | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameWallMsRef = useRef<number>(0);

  // Clipboard & Undo/Redo stacks
  const clipboardSegmentRef = useRef<LyricSegment | null>(null);
  const undoStackRef = useRef<ProjectConfig[]>([]);
  const redoStackRef = useRef<ProjectConfig[]>([]);

  const programDuration = useMemo(() => getProgramDuration(config), [config]);
  const timelineLimit = useMemo(() => computeTimelineLimit(config), [config]);

  // Hydrate saved multi-projects, viewport media query & background export jobs on client mount
  useEffect(() => {
    const loaded = loadProjectsFromStorage();
    setProjects(loaded.projects);
    setActiveProjectId(loaded.activeProjectId);
    const activeRec =
      loaded.projects.find((p) => p.id === loaded.activeProjectId) ?? loaded.projects[0];
    if (activeRec) {
      setConfig(activeRec.config);
      if (activeRec.config.lyrics[0]) {
        setSelectedItem({ kind: 'lyric', segmentId: activeRec.config.lyrics[0].id });
      }
    }

    const savedJobs = loadExportQueueFromStorage();
    setExportJobs(savedJobs);
    setStorageHydrated(true);

    const mql = window.matchMedia('(max-width: 767px)');
    setIsMobileViewport(mql.matches);
    const onMqlChange = (ev: MediaQueryListEvent) => setIsMobileViewport(ev.matches);
    mql.addEventListener('change', onMqlChange);
    return () => mql.removeEventListener('change', onMqlChange);
  }, []);

  // Persist active config into projects array & localStorage
  useEffect(() => {
    if (!storageHydrated) return;
    setProjects((prev) => {
      const next = prev.map((p) =>
        p.id === activeProjectId ? { ...p, updatedAt: Date.now(), config } : p
      );
      saveProjectsToStorage(next, activeProjectId);
      return next;
    });
  }, [activeProjectId, config, storageHydrated]);

  useEffect(() => {
    if (!storageHydrated) return;
    saveExportQueueToStorage(exportJobs);
  }, [exportJobs, storageHydrated]);

  const updateConfig = useCallback(
    (updater: (prev: ProjectConfig) => ProjectConfig) => {
      setConfig((prev) => {
        const next = updater(prev);
        if (next !== prev) {
          undoStackRef.current = [...undoStackRef.current.slice(-35), prev];
          redoStackRef.current = [];
        }
        return next;
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    const prevSnap = undoStackRef.current.pop();
    if (!prevSnap) return;
    setConfig((curr) => {
      redoStackRef.current.push(curr);
      return prevSnap;
    });
  }, []);

  const handleRedo = useCallback(() => {
    const nextSnap = redoStackRef.current.pop();
    if (!nextSnap) return;
    setConfig((curr) => {
      undoStackRef.current.push(curr);
      return nextSnap;
    });
  }, []);

  // Initialize built-in synthetic demo BGM WAV on mount
  useEffect(() => {
    const wavBlob = createSyntheticDemoBgmWavBlob(18);
    const url = URL.createObjectURL(wavBlob);
    setBgmUrl(url);
    void extractAudioWaveform(wavBlob, 220).then((res) => {
      setWaveformPeaks(res.peaks);
    });
    return () => {
      URL.revokeObjectURL(url);
    };
  }, []);

  const syncVideoElementsToTime = useCallback(
    (timelineTime: number, playing: boolean) => {
      const v1 = video01Ref.current;
      if (v1 && mediaStatus.video01Loaded && v1.readyState >= 1) {
        const v1MaxRaw = Math.max(0, config.video01.trimEnd - 0.02);
        const targetV1 = Math.min(
          v1MaxRaw,
          config.video01.trimStart + timelineTime * config.video01.speed
        );
        if (targetV1 >= v1MaxRaw - 0.03) {
          if (!v1.paused) v1.pause();
          if (Math.abs(v1.currentTime - v1MaxRaw) > 0.04) {
            v1.currentTime = v1MaxRaw;
          }
        } else {
          v1.playbackRate = clamp(config.video01.speed, 0.25, 4);
          if (Math.abs(v1.currentTime - targetV1) > (playing ? 0.22 : 0.03)) {
            v1.currentTime = targetV1;
          }
          if (playing && v1.paused) {
            void v1.play().catch(() => {});
          } else if (!playing && !v1.paused) {
            v1.pause();
          }
        }
      }

      const v2 = video02Ref.current;
      if (v2 && mediaStatus.video02Loaded && v2.readyState >= 1) {
        const v2Dur = Math.max(0.2, v2.duration || config.video02.duration || 5);
        const startOff = clamp(config.activeBar.video2StartTime, 0, Math.max(0, v2Dur - 0.05));
        const activeElapsed = Math.max(0, timelineTime - config.activeBar.activateAt);
        const targetV2 = (startOff + activeElapsed * config.video02.speed) % v2Dur;

        v2.playbackRate = clamp(config.video02.speed, 0.25, 4);
        if (Math.abs(v2.currentTime - targetV2) > (playing ? 0.25 : 0.03)) {
          v2.currentTime = targetV2;
        }
        if (playing && timelineTime >= config.activeBar.activateAt - 0.1) {
          if (v2.paused) void v2.play().catch(() => {});
        } else if (!v2.paused) {
          v2.pause();
        }
      }
    },
    [
      config.activeBar.activateAt,
      config.activeBar.video2StartTime,
      config.video01.speed,
      config.video01.trimEnd,
      config.video01.trimStart,
      config.video02.duration,
      config.video02.speed,
      mediaStatus.video01Loaded,
      mediaStatus.video02Loaded,
    ]
  );

  const seekTo = useCallback(
    (time: number) => {
      const clamped = clamp(time, 0, timelineLimit);
      setCurrentTime(clamped);

      const audio = bgmAudioRef.current;
      const bgmEff = getEffectiveBgmDuration(config.bgm);
      if (audio && bgmUrl) {
        if (clamped < bgmEff) {
          const targetAudioSec = config.bgm.trimStart + clamped * config.bgm.speed;
          if (Number.isFinite(targetAudioSec)) {
            try {
              audio.currentTime = targetAudioSec;
            } catch {
              // ignore before metadata loaded
            }
          }
        } else if (!audio.paused) {
          audio.pause();
        }
      }
      syncVideoElementsToTime(clamped, isPlaying);
    },
    [
      bgmUrl,
      config.bgm,
      isPlaying,
      syncVideoElementsToTime,
      timelineLimit,
    ]
  );

  const pausePlayback = useCallback(() => {
    setIsPlaying(false);
    bgmAudioRef.current?.pause();
    video01Ref.current?.pause();
    video02Ref.current?.pause();
  }, []);

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      pausePlayback();
      return;
    }

    let startAt = currentTime;
    if (startAt >= programDuration - 0.04) {
      startAt = 0;
      setCurrentTime(0);
    }

    const audio = bgmAudioRef.current;
    const bgmEff = getEffectiveBgmDuration(config.bgm);
    if (audio && bgmUrl && startAt < bgmEff) {
      audio.playbackRate = clamp(config.bgm.speed || 1, 0.25, 4);
      try {
        audio.currentTime = config.bgm.trimStart + startAt * config.bgm.speed;
      } catch {
        // ignore
      }
      void audio.play().catch(() => {});
    }

    syncVideoElementsToTime(startAt, true);
    lastFrameWallMsRef.current = performance.now();
    setIsPlaying(true);
  }, [
    bgmUrl,
    config.bgm,
    currentTime,
    isPlaying,
    pausePlayback,
    programDuration,
    syncVideoElementsToTime,
  ]);

  useEffect(() => {
    if (!isPlaying) return;

    const loop = (nowMs: number) => {
      const dtSec = Math.min(0.1, Math.max(0, (nowMs - lastFrameWallMsRef.current) / 1000));
      lastFrameWallMsRef.current = nowMs;

      const audio = bgmAudioRef.current;
      const bgmEff = getEffectiveBgmDuration(config.bgm);
      let nextTime: number;

      if (audio && !audio.paused && audio.readyState >= 2 && currentTime < bgmEff - 0.02) {
        nextTime = Math.max(
          0,
          (audio.currentTime - config.bgm.trimStart) / Math.max(0.25, config.bgm.speed)
        );
        let fadeGain = 1;
        if (config.bgm.fadeIn > 0.01 && nextTime < config.bgm.fadeIn) {
          fadeGain *= clamp(nextTime / config.bgm.fadeIn, 0, 1);
        }
        if (config.bgm.fadeOut > 0.01 && nextTime > bgmEff - config.bgm.fadeOut) {
          fadeGain *= clamp((bgmEff - nextTime) / config.bgm.fadeOut, 0, 1);
        }
        audio.volume = clamp(config.bgm.volume * fadeGain, 0, 1);
      } else {
        if (audio && !audio.paused && currentTime >= bgmEff) {
          audio.pause();
        }
        nextTime = currentTime + dtSec;
      }

      if (nextTime >= programDuration) {
        setCurrentTime(programDuration);
        pausePlayback();
        return;
      }

      setCurrentTime(nextTime);
      syncVideoElementsToTime(nextTime, true);
      rafIdRef.current = requestAnimationFrame(loop);
    };

    lastFrameWallMsRef.current = performance.now();
    rafIdRef.current = requestAnimationFrame(loop);
    return () => {
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
    };
  }, [
    config.bgm,
    currentTime,
    isPlaying,
    pausePlayback,
    programDuration,
    syncVideoElementsToTime,
  ]);

  const stepFrame = useCallback(
    (deltaFrames: number) => {
      pausePlayback();
      const frameDur = 1 / (config.render.fps || 60);
      seekTo(currentTime + deltaFrames * frameDur);
    },
    [config.render.fps, currentTime, pausePlayback, seekTo]
  );

  // ================= COPY (Ctrl+C), PASTE (Ctrl+V), DUPLICATE (Ctrl+D) =================
  const resolveTargetLyricSegment = useCallback((): LyricSegment | null => {
    if (selectedItem.kind === 'lyric') {
      const found = config.lyrics.find((s) => s.id === selectedItem.segmentId);
      if (found) return found;
    }
    return (
      config.lyrics.find(
        (s) => currentTime >= s.startTime && currentTime <= s.endTime
      ) ??
      config.lyrics[0] ??
      null
    );
  }, [config.lyrics, currentTime, selectedItem]);

  const handleCopySelected = useCallback(() => {
    const seg = resolveTargetLyricSegment();
    if (!seg) return;
    clipboardSegmentRef.current = JSON.parse(JSON.stringify(seg)) as LyricSegment;
  }, [resolveTargetLyricSegment]);

  const handlePasteAtPlayhead = useCallback(() => {
    const source = clipboardSegmentRef.current ?? resolveTargetLyricSegment();
    if (!source) return;

    const dur = Math.max(0.3, source.endTime - source.startTime);
    const limit = computeTimelineLimit(config);

    // Default: start at playheadTime; if playheadTime + duration > timelineLimit, place end at playheadTime!
    const targetStart =
      currentTime + dur > limit
        ? Math.max(0, currentTime - dur)
        : Math.max(0, currentTime);
    const targetEnd = targetStart + dur;

    const newId = `seg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;

    updateConfig((prev) => {
      const maxExistingLane = prev.lyrics.reduce(
        (m, s) => Math.max(m, s.laneIndex ?? 0),
        0
      );
      const currLanes = Math.max(1, prev.lyricLaneCount ?? 1, maxExistingLane + 1);
      const resolved = resolveNonOverlappingLane({
        segments: prev.lyrics,
        startTime: targetStart,
        endTime: targetEnd,
        preferredLane: source.laneIndex ?? 0,
        currentLaneCount: currLanes,
      });

      const cloned = cloneSegmentAtTime(source, newId, targetStart, resolved.laneIndex);
      return {
        ...prev,
        lyricLaneCount: resolved.nextLaneCount,
        lyrics: [...prev.lyrics, cloned],
      };
    });

    // Smooth eased glide from copied clip's coordinates into pasted slot
    setSpawnOrigin({
      segmentId: newId,
      fromStartTime: source.startTime,
      fromEndTime: source.endTime,
      fromLaneIndex: source.laneIndex ?? 0,
    });
    setSelectedItem({ kind: 'lyric', segmentId: newId });
  }, [config, currentTime, resolveTargetLyricSegment, updateConfig]);

  const handleDuplicateSegmentById = useCallback(
    (segmentId: string) => {
      const source = config.lyrics.find((s) => s.id === segmentId);
      if (!source) return;

      const newId = `seg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;

      updateConfig((prev) => {
        const maxExistingLane = prev.lyrics.reduce(
          (m, s) => Math.max(m, s.laneIndex ?? 0),
          0
        );
        const currLanes = Math.max(1, prev.lyricLaneCount ?? 1, maxExistingLane + 1);

        // Ctrl+D: Exact same start & end timestamps, placed on a new/lower depth lane!
        const resolved = resolveNonOverlappingLane({
          segments: prev.lyrics,
          startTime: source.startTime,
          endTime: source.endTime,
          preferredLane: source.laneIndex ?? 0,
          currentLaneCount: currLanes,
          forceBelowPreferred: true,
        });

        const cloned = cloneSegmentAtTime(
          source,
          newId,
          source.startTime,
          resolved.laneIndex
        );
        return {
          ...prev,
          lyricLaneCount: resolved.nextLaneCount,
          lyrics: [...prev.lyrics, cloned],
        };
      });

      setSpawnOrigin({
        segmentId: newId,
        fromStartTime: source.startTime,
        fromEndTime: source.endTime,
        fromLaneIndex: source.laneIndex ?? 0,
      });
      setSelectedItem({ kind: 'lyric', segmentId: newId });
    },
    [config.lyrics, updateConfig]
  );

  const handleDuplicateSelected = useCallback(() => {
    const seg = resolveTargetLyricSegment();
    if (!seg) return;
    handleDuplicateSegmentById(seg.id);
  }, [handleDuplicateSegmentById, resolveTargetLyricSegment]);

  // Persistent Lanes Actions
  const handleAddPersistentLane = useCallback(() => {
    updateConfig((prev) => {
      const maxExisting = prev.lyrics.reduce((m, s) => Math.max(m, s.laneIndex ?? 0), 0);
      const curr = Math.max(1, prev.lyricLaneCount ?? 1, maxExisting + 1);
      return { ...prev, lyricLaneCount: curr + 1 };
    });
  }, [updateConfig]);

  const handleRemoveEmptyLane = useCallback(
    (laneIndexToRemove: number) => {
      updateConfig((prev) => {
        const hasAny = prev.lyrics.some((s) => (s.laneIndex ?? 0) === laneIndexToRemove);
        if (hasAny) return prev;
        const maxExisting = prev.lyrics.reduce((m, s) => Math.max(m, s.laneIndex ?? 0), 0);
        const curr = Math.max(1, prev.lyricLaneCount ?? 1, maxExisting + 1);
        if (curr <= 1) return prev;

        return {
          ...prev,
          lyricLaneCount: curr - 1,
          lyrics: prev.lyrics.map((s) => ({
            ...s,
            laneIndex:
              (s.laneIndex ?? 0) > laneIndexToRemove
                ? (s.laneIndex ?? 0) - 1
                : s.laneIndex ?? 0,
          })),
        };
      });
    },
    [updateConfig]
  );

  // Split & Trim at Playhead
  const handleSplitAtPlayhead = useCallback(() => {
    if (selectedItem.kind === 'video02') {
      updateConfig((prev) => ({
        ...prev,
        activeBar: {
          ...prev.activeBar,
          activateAt: Number(currentTime.toFixed(2)),
        },
      }));
      return;
    }

    const targetSeg =
      selectedItem.kind === 'lyric'
        ? config.lyrics.find((s) => s.id === selectedItem.segmentId)
        : config.lyrics.find(
            (s) => currentTime > s.startTime + 0.3 && currentTime < s.endTime - 0.3
          );

    if (
      !targetSeg ||
      currentTime <= targetSeg.startTime + 0.25 ||
      currentTime >= targetSeg.endTime - 0.25
    ) {
      return;
    }

    const splitPoint = Number(currentTime.toFixed(2));
    const rightId = `seg-${Date.now().toString(36)}`;
    const leftSeg: LyricSegment = {
      ...targetSeg,
      endTime: splitPoint,
    };
    const rightSeg: LyricSegment = {
      ...targetSeg,
      id: rightId,
      startTime: Number((splitPoint + 0.05).toFixed(2)),
      lines: targetSeg.lines.map((ln, idx) => ({
        ...ln,
        id: `${rightId}-l${idx + 1}`,
        manualStartTime: Number((splitPoint + 0.05 + idx * 0.8).toFixed(2)),
        words: ln.words.map((w) => ({ ...w, startTime: null })),
      })),
    };

    updateConfig((prev) => ({
      ...prev,
      lyrics: prev.lyrics.flatMap((s) =>
        s.id === targetSeg.id ? [leftSeg, rightSeg] : [s]
      ),
    }));
    setSelectedItem({ kind: 'lyric', segmentId: rightId });
  }, [config.lyrics, currentTime, selectedItem, updateConfig]);

  const handleTrimLeftAtPlayhead = useCallback(() => {
    const t = Number(currentTime.toFixed(2));
    if (selectedItem.kind === 'lyric') {
      updateConfig((prev) => ({
        ...prev,
        lyrics: prev.lyrics.map((s) =>
          s.id === selectedItem.segmentId && t < s.endTime - 0.25
            ? { ...s, startTime: t }
            : s
        ),
      }));
    } else if (selectedItem.kind === 'video02') {
      updateConfig((prev) => ({
        ...prev,
        activeBar: { ...prev.activeBar, activateAt: t },
      }));
    } else if (selectedItem.kind === 'video01') {
      updateConfig((prev) => {
        const nextStart = clamp(
          prev.video01.trimStart + t * prev.video01.speed,
          0,
          prev.video01.trimEnd - 0.3
        );
        return {
          ...prev,
          video01: { ...prev.video01, trimStart: Number(nextStart.toFixed(2)) },
        };
      });
    } else if (selectedItem.kind === 'bgm') {
      updateConfig((prev) => {
        const nextStart = clamp(
          prev.bgm.trimStart + t * prev.bgm.speed,
          0,
          prev.bgm.trimEnd - 0.5
        );
        return {
          ...prev,
          bgm: { ...prev.bgm, trimStart: Number(nextStart.toFixed(2)) },
        };
      });
      setCurrentTime(0);
    }
  }, [currentTime, selectedItem, updateConfig]);

  const handleTrimRightAtPlayhead = useCallback(() => {
    const t = Number(currentTime.toFixed(2));
    if (selectedItem.kind === 'lyric') {
      updateConfig((prev) => ({
        ...prev,
        lyrics: prev.lyrics.map((s) =>
          s.id === selectedItem.segmentId && t > s.startTime + 0.25
            ? { ...s, endTime: t }
            : s
        ),
      }));
    } else if (selectedItem.kind === 'video01') {
      updateConfig((prev) => {
        const nextEnd = clamp(
          prev.video01.trimStart + Math.max(0.3, t) * prev.video01.speed,
          prev.video01.trimStart + 0.3,
          prev.video01.duration
        );
        return {
          ...prev,
          video01: { ...prev.video01, trimEnd: Number(nextEnd.toFixed(2)) },
        };
      });
    } else if (selectedItem.kind === 'bgm') {
      updateConfig((prev) => {
        const nextEnd = clamp(
          prev.bgm.trimStart + Math.max(0.5, t) * prev.bgm.speed,
          prev.bgm.trimStart + 0.5,
          prev.bgm.duration
        );
        return {
          ...prev,
          bgm: { ...prev.bgm, trimEnd: Number(nextEnd.toFixed(2)) },
        };
      });
    }
  }, [currentTime, selectedItem, updateConfig]);

  // Global Studio Keyboard Shortcuts (Space, Arrows, Ctrl+C/V/D/B/Z, Q, W, Shift+Z)
  useEffect(() => {
    if (isTapSyncOpen || isExportOpen || isProjectDrawerOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === 'c') {
        e.preventDefault();
        handleCopySelected();
        return;
      }
      if (mod && key === 'v') {
        e.preventDefault();
        handlePasteAtPlayhead();
        return;
      }
      if (mod && key === 'd') {
        e.preventDefault();
        handleDuplicateSelected();
        return;
      }
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }
      if (mod && key === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (mod && key === 'b') {
        e.preventDefault();
        handleSplitAtPlayhead();
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
        return;
      }
      if (e.code === 'ArrowLeft') {
        e.preventDefault();
        stepFrame(e.shiftKey ? -10 : -1);
        return;
      }
      if (e.code === 'ArrowRight') {
        e.preventDefault();
        stepFrame(e.shiftKey ? 10 : 1);
        return;
      }
      if (activeStep === 2 && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) {
        e.preventDefault();
        const delta = e.code === 'ArrowUp' ? -0.002 : 0.002;
        updateConfig((prev) => ({
          ...prev,
          activeBar: {
            ...prev.activeBar,
            yNormalized: Number(
              clamp(prev.activeBar.yNormalized + delta, 0, 0.85).toFixed(4)
            ),
          },
        }));
        return;
      }
      if (!mod && key === 'q') {
        e.preventDefault();
        handleTrimLeftAtPlayhead();
        return;
      }
      if (!mod && key === 'w') {
        e.preventDefault();
        handleTrimRightAtPlayhead();
        return;
      }
      if (e.shiftKey && key === 'z') {
        e.preventDefault();
        fitZoomHandlerRef.current?.();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeStep,
    handleCopySelected,
    handleDuplicateSelected,
    handlePasteAtPlayhead,
    handleRedo,
    handleSplitAtPlayhead,
    handleTrimLeftAtPlayhead,
    handleTrimRightAtPlayhead,
    handleUndo,
    isExportOpen,
    isProjectDrawerOpen,
    isTapSyncOpen,
    stepFrame,
    togglePlay,
    updateConfig,
  ]);

  // ================= MULTI-PROJECT ACTIONS =================
  const handleCreateNewProject = useCallback(() => {
    pausePlayback();
    const newRec = createBlankNewProject(projects.length);
    const nextList = [newRec, ...projects];
    setProjects(nextList);
    setActiveProjectId(newRec.id);
    setConfig(newRec.config);
    saveProjectsToStorage(nextList, newRec.id);
    undoStackRef.current = [];
    redoStackRef.current = [];
    setCurrentTime(0);
    setActiveStep(1);
    setAllControlsMode(false);
    setTrackVisibility({ video02: true, video01: true, bgm: true });
    if (newRec.config.lyrics[0]) {
      setSelectedItem({ kind: 'lyric', segmentId: newRec.config.lyrics[0].id });
    }
  }, [pausePlayback, projects]);

  const handleSwitchProject = useCallback(
    (projectId: string) => {
      const target = projects.find((p) => p.id === projectId);
      if (!target) return;
      pausePlayback();
      setActiveProjectId(target.id);
      setConfig(target.config);
      saveProjectsToStorage(projects, target.id);
      undoStackRef.current = [];
      redoStackRef.current = [];
      setCurrentTime(0);
      if (target.config.lyrics[0]) {
        setSelectedItem({ kind: 'lyric', segmentId: target.config.lyrics[0].id });
      }
    },
    [pausePlayback, projects]
  );

  const handleRenameProject = useCallback(
    (projectId: string, nextName: string) => {
      setProjects((prev) => {
        const next = prev.map((p) =>
          p.id === projectId
            ? {
                ...p,
                updatedAt: Date.now(),
                config: { ...p.config, projectName: nextName },
              }
            : p
        );
        saveProjectsToStorage(next, activeProjectId);
        return next;
      });
      if (projectId === activeProjectId) {
        setConfig((prev) => ({ ...prev, projectName: nextName }));
      }
    },
    [activeProjectId]
  );

  const handleDuplicateProject = useCallback(
    (projectId: string) => {
      const src = projects.find((p) => p.id === projectId);
      if (!src) return;
      const dup = duplicateSavedProject(src);
      const next = [dup, ...projects];
      setProjects(next);
      setActiveProjectId(dup.id);
      setConfig(dup.config);
      saveProjectsToStorage(next, dup.id);
    },
    [projects]
  );

  const handleDeleteProject = useCallback(
    (projectId: string) => {
      if (projects.length <= 1) return;
      const remaining = projects.filter((p) => p.id !== projectId);
      setProjects(remaining);
      if (activeProjectId === projectId) {
        const fallback = remaining[0];
        setActiveProjectId(fallback.id);
        setConfig(fallback.config);
        saveProjectsToStorage(remaining, fallback.id);
      } else {
        saveProjectsToStorage(remaining, activeProjectId);
      }
    },
    [activeProjectId, projects]
  );

  // ================= BACKGROUND EXPORT QUEUE ENGINE =================
  const safeParseApiJson = async <T extends { ok?: boolean; error?: string }>(
    res: Response
  ): Promise<T> => {
    const rawText = await res.text();
    try {
      return JSON.parse(rawText) as T;
    } catch {
      return {
        ok: false,
        error: `Máy chủ trả về HTTP ${res.status}. Hãy cấu hình GITHUB_TOKEN trên Vercel để kết nối GitHub VM.`,
      } as T;
    }
  };

  const pollSingleExportJob = useCallback(async (jobId: string, jobTag: string) => {
    if (!jobTag) return;
    try {
      const res = await fetch(
        `/api/github/status?jobTag=${encodeURIComponent(jobTag)}`,
        { cache: 'no-store' }
      );
      const data = await safeParseApiJson<{
        ok: boolean;
        error?: string;
        run?: {
          status: string;
          conclusion: string | null;
          htmlUrl: string;
        } | null;
        releaseHtmlUrl?: string | null;
        releaseAssets?: Array<{ name: string; sizeMb: number; downloadUrl: string }>;
        renderedMp4Url?: string | null;
      }>(res);

      if (!data.ok) return;

      setExportJobs((prev) =>
        prev.map((j) => {
          if (j.id !== jobId) return j;
          if (!data.run) {
            return {
              ...j,
              releaseHtmlUrl: data.releaseHtmlUrl ?? j.releaseHtmlUrl,
              releaseAssets: data.releaseAssets ?? j.releaseAssets,
              renderedMp4Url: data.renderedMp4Url ?? j.renderedMp4Url,
            };
          }

          if (data.run.status === 'completed') {
            const ok = data.run.conclusion === 'success';
            return {
              ...j,
              phase: ok ? 'completed' : 'failed',
              stepDetail: ok
                ? 'Render 4K hoàn tất! Bấm Tải MP4 để lưu về máy.'
                : `Workflow kết thúc: ${data.run.conclusion || 'lỗi'}`,
              runHtmlUrl: data.run.htmlUrl,
              renderedMp4Url: data.renderedMp4Url ?? j.renderedMp4Url,
              releaseAssets: data.releaseAssets ?? j.releaseAssets,
              error: ok ? undefined : `Render thất bại (${data.run.conclusion || 'error'}).`,
            };
          }

          return {
            ...j,
            phase: data.run.status === 'in_progress' ? 'in_progress' : 'queued',
            stepDetail:
              data.run.status === 'in_progress'
                ? 'GitHub VM đang render 4K bằng FFmpeg + Skia...'
                : 'Đang chờ cấp phát máy ảo ubuntu-latest...',
            runHtmlUrl: data.run.htmlUrl,
            releaseAssets: data.releaseAssets ?? j.releaseAssets,
          };
        })
      );
    } catch {
      // silent retry on next interval
    }
  }, []);

  // Poll all active background jobs every 5 seconds across all projects
  useEffect(() => {
    const pollable = exportJobs.filter(
      (j) =>
        j.jobTag &&
        (j.phase === 'queued' || j.phase === 'in_progress' || j.phase === 'dispatching')
    );
    if (pollable.length === 0) return;

    const timer = setInterval(() => {
      for (const job of pollable) {
        void pollSingleExportJob(job.id, job.jobTag);
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [exportJobs, pollSingleExportJob]);

  const handleStartBackgroundExport = useCallback(
    (payload: StartBackgroundExportPayload) => {
      const localJobId = `exp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const projectSnapshot = JSON.parse(JSON.stringify(config)) as ProjectConfig;

      const newJob: BackgroundExportJob = {
        id: localJobId,
        jobTag: '',
        projectId: activeProjectId,
        projectName: projectSnapshot.projectName || 'Dự án Vibe',
        resolution: projectSnapshot.render.resolution,
        fps: projectSnapshot.render.fps,
        uploadMethod: payload.uploadMethod,
        phase: 'creating-release',
        stepDetail: 'Đang khởi tạo GitHub Prerelease & đẩy project.json...',
        createdAt: Date.now(),
      };

      setExportJobs((prev) => [newJob, ...prev]);

      void (async () => {
        try {
          if (payload.uploadMethod === 'direct-urls') {
            const res = await fetch('/api/github/trigger', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'one-click',
                project: projectSnapshot,
                video01Url: payload.video01Url,
                video02Url: payload.video02Url,
                bgmUrl: payload.bgmUrl,
                resolution: projectSnapshot.render.resolution,
                fps: String(projectSnapshot.render.fps),
              }),
            });
            const json = await safeParseApiJson<{
              ok: boolean;
              error?: string;
              jobTag?: string;
              releaseHtmlUrl?: string;
            }>(res);
            if (!json.ok || !json.jobTag) {
              setExportJobs((prev) =>
                prev.map((j) =>
                  j.id === localJobId
                    ? {
                        ...j,
                        phase: 'failed',
                        stepDetail: 'Không thể kích hoạt GitHub Actions.',
                        error: json.error || 'Lỗi kích hoạt API.',
                      }
                    : j
                )
              );
              return;
            }

            setExportJobs((prev) =>
              prev.map((j) =>
                j.id === localJobId
                  ? {
                      ...j,
                      jobTag: json.jobTag!,
                      releaseHtmlUrl: json.releaseHtmlUrl,
                      phase: 'queued',
                      stepDetail: 'Đã gửi lệnh tới GitHub VM, đang đợi bắt đầu...',
                    }
                  : j
              )
            );
            void pollSingleExportJob(localJobId, json.jobTag);
          } else {
            // 2GB Release Drop Mode
            const res = await fetch('/api/github/trigger', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'create-release',
                project: projectSnapshot,
              }),
            });
            const json = await safeParseApiJson<{
              ok: boolean;
              error?: string;
              jobTag?: string;
              releaseHtmlUrl?: string;
              editReleaseUrl?: string;
            }>(res);
            if (!json.ok || !json.jobTag) {
              setExportJobs((prev) =>
                prev.map((j) =>
                  j.id === localJobId
                    ? {
                        ...j,
                        phase: 'failed',
                        stepDetail: 'Không tạo được GitHub Release.',
                        error: json.error || 'Lỗi GitHub API.',
                      }
                    : j
                )
              );
              return;
            }

            setExportJobs((prev) =>
              prev.map((j) =>
                j.id === localJobId
                  ? {
                      ...j,
                      jobTag: json.jobTag!,
                      releaseHtmlUrl: json.releaseHtmlUrl,
                      editReleaseUrl: json.editReleaseUrl || json.releaseHtmlUrl,
                      phase: 'awaiting-assets',
                      stepDetail:
                        'Đã tạo Release! Kéo-thả 3 file media vào Release rồi bấm Kích hoạt.',
                    }
                  : j
              )
            );
          }
        } catch (err) {
          setExportJobs((prev) =>
            prev.map((j) =>
              j.id === localJobId
                ? {
                    ...j,
                    phase: 'failed',
                    stepDetail: 'Lỗi kết nối mạng.',
                    error: err instanceof Error ? err.message : 'Lỗi kết nối.',
                  }
                : j
            )
          );
        }
      })();
    },
    [activeProjectId, config, pollSingleExportJob]
  );

  const handleDispatchAwaitingJob = useCallback(
    async (jobId: string) => {
      const target = exportJobs.find((j) => j.id === jobId);
      if (!target || !target.jobTag) return;

      setExportJobs((prev) =>
        prev.map((j) =>
          j.id === jobId
            ? {
                ...j,
                phase: 'dispatching',
                stepDetail: 'Đang kích hoạt workflow_dispatch trên GitHub VM...',
                error: undefined,
              }
            : j
        )
      );

      try {
        const res = await fetch('/api/github/trigger', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'dispatch',
            jobTag: target.jobTag,
            resolution: target.resolution,
            fps: String(target.fps),
          }),
        });
        const json = await safeParseApiJson<{ ok: boolean; error?: string }>(res);
        if (!json.ok) {
          setExportJobs((prev) =>
            prev.map((j) =>
              j.id === jobId
                ? {
                    ...j,
                    phase: 'failed',
                    stepDetail: 'Kích hoạt thất bại.',
                    error: json.error || 'Không kích hoạt được workflow.',
                  }
                : j
            )
          );
          return;
        }

        setExportJobs((prev) =>
          prev.map((j) =>
            j.id === jobId
              ? {
                  ...j,
                  phase: 'queued',
                  stepDetail: 'Đang chờ GitHub Actions VM khởi chạy...',
                }
              : j
          )
        );
        void pollSingleExportJob(jobId, target.jobTag);
      } catch (err) {
        setExportJobs((prev) =>
          prev.map((j) =>
            j.id === jobId
              ? {
                  ...j,
                  phase: 'failed',
                  stepDetail: 'Lỗi kết nối.',
                  error: err instanceof Error ? err.message : 'Lỗi mạng.',
                }
              : j
          )
        );
      }
    },
    [exportJobs, pollSingleExportJob]
  );

  // ================= MEDIA UPLOADS (Expand dynamic timeline seamlessly!) =================
  const handleUploadBgm = async (file: File) => {
    pausePlayback();
    if (bgmUrl) URL.revokeObjectURL(bgmUrl);
    const nextUrl = URL.createObjectURL(file);
    setBgmUrl(nextUrl);

    const decoded = await extractAudioWaveform(file, 220);
    setWaveformPeaks(decoded.peaks);
    const dur = Number(Math.max(1, decoded.duration).toFixed(2));

    updateConfig((prev) => ({
      ...prev,
      bgm: {
        ...prev.bgm,
        fileName: file.name,
        duration: dur,
        trimStart: 0,
        trimEnd: dur,
      },
    }));
    setMediaStatus((s) => ({ ...s, bgmLoaded: true, isSyntheticDemo: false }));
    setSelectedItem({ kind: 'bgm' });
    setCurrentTime(0);
  };

  const handleUploadVideo01 = (file: File) => {
    pausePlayback();
    if (video01Url) URL.revokeObjectURL(video01Url);
    const nextUrl = URL.createObjectURL(file);
    setVideo01Url(nextUrl);

    const probeEl = document.createElement('video');
    probeEl.preload = 'metadata';
    probeEl.src = nextUrl;
    probeEl.onloadedmetadata = () => {
      const vw = probeEl.videoWidth || 1080;
      const vh = probeEl.videoHeight || 1920;
      const dur = Number(Math.max(0.5, probeEl.duration || 15).toFixed(2));

      updateConfig((prev) => {
        const ratio = getAspectRatioValue(prev.render);
        const centered = computeCenteredCropForRatio(vw, vh, ratio);
        const v2Sw = prev.video02.sourceWidth || vw;
        const v2Sh = prev.video02.sourceHeight || vh;
        return {
          ...prev,
          video01: {
            ...prev.video01,
            fileName: file.name,
            sourceWidth: vw,
            sourceHeight: vh,
            duration: dur,
            trimStart: 0,
            trimEnd: dur,
            crop: centered,
          },
          video02: {
            ...prev.video02,
            crop: {
              x: Math.round((centered.x * v2Sw) / vw),
              y: Math.round((centered.y * v2Sh) / vh),
              width: Math.round((centered.width * v2Sw) / vw),
              height: Math.round((centered.height * v2Sh) / vh),
            },
          },
          activeBar: { ...prev.activeBar, alignmentConfirmed: false },
        };
      });
      setMediaStatus((s) => ({ ...s, video01Loaded: true, isSyntheticDemo: false }));
      setSelectedItem({ kind: 'video01' });
    };
  };

  const handleUploadVideo02 = (file: File) => {
    pausePlayback();
    if (video02Url) URL.revokeObjectURL(video02Url);
    const nextUrl = URL.createObjectURL(file);
    setVideo02Url(nextUrl);

    const probeEl = document.createElement('video');
    probeEl.preload = 'metadata';
    probeEl.src = nextUrl;
    probeEl.onloadedmetadata = () => {
      const vw = probeEl.videoWidth || 1080;
      const vh = probeEl.videoHeight || 1920;
      const dur = Number(Math.max(0.5, probeEl.duration || 10).toFixed(2));

      updateConfig((prev) => {
        const sw1 = prev.video01.sourceWidth || vw;
        const sh1 = prev.video01.sourceHeight || vh;
        return {
          ...prev,
          video02: {
            ...prev.video02,
            fileName: file.name,
            sourceWidth: vw,
            sourceHeight: vh,
            duration: dur,
            trimStart: 0,
            trimEnd: dur,
            crop: {
              x: Math.round((prev.video01.crop.x * vw) / sw1),
              y: Math.round((prev.video01.crop.y * vh) / sh1),
              width: Math.round((prev.video01.crop.width * vw) / sw1),
              height: Math.round((prev.video01.crop.height * vh) / sh1),
            },
          },
          activeBar: {
            ...prev.activeBar,
            video2StartTime: 0,
            alignmentConfirmed: false,
          },
        };
      });
      setMediaStatus((s) => ({ ...s, video02Loaded: true, isSyntheticDemo: false }));
      setSelectedItem({ kind: 'video02' });
    };
  };

  const handleStepChange = useCallback(
    (step: WorkflowStep) => {
      setAllControlsMode(false);
      setActiveStep(step);
      if (step !== 1) setDirectCropMode(false);
      if (step === 2 || step === 3) {
        pausePlayback();
        seekTo(config.activeBar.activateAt);
      }
      if (step === 4) {
        setLeftTab('lyrics');
        // B4 automatically collapses non-lyric media tracks so Multi-Lane Lyrics gets full focus!
        setTrackVisibility({ video02: false, video01: false, bgm: false });
      } else if (step === 1) {
        setLeftTab('media');
        setTrackVisibility({ video02: true, video01: true, bgm: true });
      }
    },
    [config.activeBar.activateAt, pausePlayback, seekTo]
  );

  const handleLoadSyntheticDemo = async () => {
    pausePlayback();
    const defaultCfg = createDefaultProjectConfig(config.projectName || 'Cơn Mưa Ngang Qua - Vibe Cut');
    setConfig(defaultCfg);
    if (video01Url) URL.revokeObjectURL(video01Url);
    if (video02Url) URL.revokeObjectURL(video02Url);
    setVideo01Url(null);
    setVideo02Url(null);

    if (bgmUrl) URL.revokeObjectURL(bgmUrl);
    const wavBlob = createSyntheticDemoBgmWavBlob(18);
    const nextBgmUrl = URL.createObjectURL(wavBlob);
    setBgmUrl(nextBgmUrl);
    const decoded = await extractAudioWaveform(wavBlob, 220);
    setWaveformPeaks(decoded.peaks);

    setMediaStatus({
      bgmLoaded: false,
      video01Loaded: false,
      video02Loaded: false,
      isSyntheticDemo: true,
    });
    setCurrentTime(7.2);
    handleStepChange(4);
  };

  const handleDownloadProjectJson = () => {
    const blob = new Blob([JSON.stringify(config, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'project.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportProjectJson = async (file: File) => {
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt) as ProjectConfig;
      if (parsed && parsed.version === '1.0.0') {
        pausePlayback();
        setConfig(normalizeProjectConfig(parsed));
        setCurrentTime(0);
      } else {
        alert('File project.json không đúng chuẩn version 1.0.0.');
      }
    } catch {
      alert('Không thể đọc file project.json.');
    }
  };

  const activeExportCount = exportJobs.filter(
    (j) =>
      j.phase === 'creating-release' ||
      j.phase === 'dispatching' ||
      j.phase === 'queued' ||
      j.phase === 'in_progress'
  ).length;

  const leftPanelEl = (
    <LeftPanel
      config={config}
      activeStep={activeStep}
      allControlsMode={allControlsMode}
      activeTab={leftTab}
      onTabChange={setLeftTab}
      mediaStatus={mediaStatus}
      selectedItem={selectedItem}
      currentTime={currentTime}
      onSelectItem={setSelectedItem}
      onSeek={seekTo}
      onUploadBgm={(f) => void handleUploadBgm(f)}
      onUploadVideo01={handleUploadVideo01}
      onUploadVideo02={handleUploadVideo02}
      onLoadSyntheticDemo={() => void handleLoadSyntheticDemo()}
      onOpenTapSync={() => {
        pausePlayback();
        setIsTapSyncOpen(true);
      }}
      onDuplicateSegmentById={handleDuplicateSegmentById}
      onAddPersistentLane={handleAddPersistentLane}
      onUpdateConfig={updateConfig}
    />
  );

  const rightInspectorEl = (
    <RightInspector
      config={config}
      activeStep={activeStep}
      allControlsMode={allControlsMode}
      selectedItem={selectedItem}
      currentTime={currentTime}
      directCropMode={directCropMode}
      onToggleDirectCropMode={() => setDirectCropMode((v) => !v)}
      onStepChange={handleStepChange}
      onSelectItem={setSelectedItem}
      onOpenTapSync={() => {
        pausePlayback();
        setIsTapSyncOpen(true);
      }}
      onUpdateConfig={updateConfig}
    />
  );

  const timelineEl = (
    <TimelinePanel
      config={config}
      currentTime={currentTime}
      isPlaying={isPlaying}
      pxPerSec={pxPerSec}
      onPxPerSecChange={setPxPerSec}
      timelineHeight={timelineHeight}
      onTimelineHeightChange={setTimelineHeight}
      trackVisibility={trackVisibility}
      onTrackVisibilityChange={setTrackVisibility}
      waveformPeaks={waveformPeaks}
      selectedItem={selectedItem}
      spawnOrigin={spawnOrigin}
      onClearSpawnOrigin={() => setSpawnOrigin(null)}
      onSelectItem={setSelectedItem}
      onSeek={seekTo}
      onSplitAtPlayhead={handleSplitAtPlayhead}
      onTrimLeftAtPlayhead={handleTrimLeftAtPlayhead}
      onTrimRightAtPlayhead={handleTrimRightAtPlayhead}
      onCopySelected={handleCopySelected}
      onPasteAtPlayhead={handlePasteAtPlayhead}
      onDuplicateSelected={handleDuplicateSelected}
      onAddPersistentLane={handleAddPersistentLane}
      onRemoveEmptyLane={handleRemoveEmptyLane}
      onRegisterFitZoomHandler={(fn) => {
        fitZoomHandlerRef.current = fn;
      }}
      onUpdateConfig={updateConfig}
    />
  );

  return (
    <div className="w-screen h-screen bg-studio-bg text-slate-100 flex flex-col overflow-hidden relative">
      {/* Hidden synchronized HTML5 Media Elements */}
      <audio ref={bgmAudioRef} src={bgmUrl ?? undefined} preload="auto" />
      <video
        ref={video01Ref}
        src={video01Url ?? undefined}
        muted
        playsInline
        preload="auto"
        className="hidden"
      />
      <video
        ref={video02Ref}
        src={video02Url ?? undefined}
        muted
        playsInline
        loop
        preload="auto"
        className="hidden"
      />

      {/* 1. Top Studio Navigation Bar */}
      <TopBar
        config={config}
        projectCount={projects.length}
        activeExportCount={activeExportCount}
        activeStep={activeStep}
        allControlsMode={allControlsMode}
        mediaStatus={mediaStatus}
        onToggleAllControlsMode={() => {
          setAllControlsMode((prev) => {
            const next = !prev;
            if (next) {
              setTrackVisibility({ video02: true, video01: true, bgm: true });
            }
            return next;
          });
        }}
        onStepChange={handleStepChange}
        onProjectNameChange={(projectName) =>
          updateConfig((prev) => ({ ...prev, projectName }))
        }
        onOpenProjectDrawer={() => setIsProjectDrawerOpen(true)}
        onCreateNewProject={handleCreateNewProject}
        onOpenTapSync={() => {
          pausePlayback();
          setIsTapSyncOpen(true);
        }}
        onDownloadProjectJson={handleDownloadProjectJson}
        onImportProjectJson={(f) => void handleImportProjectJson(f)}
        onLoadSyntheticDemo={() => void handleLoadSyntheticDemo()}
        onOpenExportModal={() => {
          pausePlayback();
          setIsExportOpen(true);
        }}
        onToggleTabletLeftDrawer={() => {
          setTabletLeftOpen((v) => !v);
          setTabletRightOpen(false);
        }}
        onToggleTabletRightDrawer={() => {
          setTabletRightOpen((v) => !v);
          setTabletLeftOpen(false);
        }}
      />

      {/* 2. Workspace: Desktop 3-Pane | Tablet Slide-Over Drawers | Mobile Sticky Canvas + Tabs */}
      <main className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden relative">
        {/* Desktop Left Panel (>= 1280px) */}
        <div className="hidden xl:flex h-full shrink-0">{leftPanelEl}</div>

        {/* Tablet Slide-Over Left Drawer (768px - 1279px) */}
        {tabletLeftOpen && (
          <div
            className="hidden md:flex xl:hidden fixed inset-x-0 top-12 bottom-0 z-30 bg-black/55"
            onClick={() => setTabletLeftOpen(false)}
          >
            <div
              className="w-80 h-full shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {leftPanelEl}
            </div>
          </div>
        )}

        {/* Center Canvas Player (Sticky compact top on Mobile, full flex center on Tablet/Desktop) */}
        <div className="shrink-0 md:flex-1 md:min-w-0 md:h-full flex flex-col overflow-hidden">
          <CenterPlayer
            config={config}
            activeStep={activeStep}
            allControlsMode={allControlsMode}
            currentTime={currentTime}
            programDuration={programDuration}
            isPlaying={isPlaying}
            directCropMode={directCropMode}
            onToggleDirectCropMode={() => setDirectCropMode((v) => !v)}
            mediaSources={{
              video01El: video01Ref.current,
              video02El: video02Ref.current,
              hasVideo01: mediaStatus.video01Loaded,
              hasVideo02: mediaStatus.video02Loaded,
            }}
            onTogglePlay={togglePlay}
            onSeek={seekTo}
            onStepFrame={stepFrame}
            onStepChange={handleStepChange}
            onUpdateConfig={updateConfig}
          />
        </div>

        {/* Desktop Right Inspector (>= 1280px) */}
        <div className="hidden xl:flex h-full shrink-0">{rightInspectorEl}</div>

        {/* Tablet Slide-Over Right Drawer (768px - 1279px) */}
        {tabletRightOpen && (
          <div
            className="hidden md:flex xl:hidden fixed inset-x-0 top-12 bottom-0 z-30 bg-black/55 justify-end"
            onClick={() => setTabletRightOpen(false)}
          >
            <div
              className="w-88 max-w-sm h-full shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {rightInspectorEl}
            </div>
          </div>
        )}

        {/* Mobile (< 768px) Tabbed Bottom Control Drawer */}
        <div className="flex md:hidden flex-1 min-h-0 flex-col overflow-hidden border-t border-studio-border">
          <div className="h-9 bg-studio-panel border-b border-studio-border grid grid-cols-3 p-1 gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setMobilePane('timeline')}
              className={`rounded text-xs font-medium flex items-center justify-center gap-1 ${
                mobilePane === 'timeline'
                  ? 'bg-studio-cyan text-slate-950 font-bold'
                  : 'text-slate-300'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Timeline</span>
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('left')}
              className={`rounded text-xs font-medium flex items-center justify-center gap-1 ${
                mobilePane === 'left'
                  ? 'bg-studio-cyan text-slate-950 font-bold'
                  : 'text-slate-300'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Media / Lyrics</span>
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('inspector')}
              className={`rounded text-xs font-medium flex items-center justify-center gap-1 ${
                mobilePane === 'inspector'
                  ? 'bg-studio-cyan text-slate-950 font-bold'
                  : 'text-slate-300'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Inspector</span>
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
            {isMobileViewport && mobilePane === 'timeline' && (
              <div className="flex-1 min-h-0 flex flex-col [&>#studio-timeline-panel]:!h-full">
                {timelineEl}
              </div>
            )}
            {mobilePane === 'left' && (
              <div className="flex-1 min-h-0 overflow-hidden">{leftPanelEl}</div>
            )}
            {mobilePane === 'inspector' && (
              <div className="flex-1 min-h-0 overflow-hidden">{rightInspectorEl}</div>
            )}
          </div>
        </div>
      </main>

      {/* 3. Tablet & Desktop Resizable Bottom Multi-Track Timeline */}
      {!isMobileViewport && <div className="hidden md:block shrink-0">{timelineEl}</div>}

      {/* 4. Non-Blocking Persistent Background Corner Export Queue */}
      <BackgroundExportWidget
        jobs={exportJobs}
        onDispatchAwaitingJob={(jobId) => void handleDispatchAwaitingJob(jobId)}
        onRefreshJob={(jobId) => {
          const j = exportJobs.find((item) => item.id === jobId);
          if (j?.jobTag) void pollSingleExportJob(j.id, j.jobTag);
        }}
        onDismissJob={(jobId) =>
          setExportJobs((prev) => prev.filter((j) => j.id !== jobId))
        }
      />

      {/* 5. Multi-Project Manager Drawer */}
      <ProjectManagerDrawer
        isOpen={isProjectDrawerOpen}
        projects={projects}
        activeProjectId={activeProjectId}
        onClose={() => setIsProjectDrawerOpen(false)}
        onCreateNewProject={handleCreateNewProject}
        onSwitchProject={handleSwitchProject}
        onRenameProject={handleRenameProject}
        onDuplicateProject={handleDuplicateProject}
        onDeleteProject={handleDeleteProject}
      />

      {/* 6. Sub-Editor Modals */}
      <LyricTapSyncModal
        isOpen={isTapSyncOpen}
        config={config}
        bgmObjectUrl={bgmUrl}
        onClose={() => setIsTapSyncOpen(false)}
        onApplySegments={(segments) => {
          updateConfig((prev) => ({ ...prev, lyrics: segments }));
          if (segments[0]) {
            setSelectedItem({ kind: 'lyric', segmentId: segments[0].id });
          }
          handleStepChange(4);
        }}
      />

      <ExportModal
        isOpen={isExportOpen}
        config={config}
        onClose={() => setIsExportOpen(false)}
        onGoToStep={handleStepChange}
        onDownloadProjectJson={handleDownloadProjectJson}
        onStartBackgroundExport={handleStartBackgroundExport}
        onUpdateConfig={updateConfig}
      />
    </div>
  );
}
