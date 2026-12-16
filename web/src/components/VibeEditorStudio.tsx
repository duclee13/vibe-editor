'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { upload as uploadToVercelBlob } from '@vercel/blob/client';
import { FolderOpen, Layers, Sliders } from 'lucide-react';
import {
  CustomFontAsset,
  LyricSegment,
  MUSIC_BAR_ROW_TOP_NORM,
  ProjectConfig,
  computeCenteredCropForRatio,
  computeTimelineLimit,
  computeVideo02SourceTime,
  createDefaultProjectConfig,
  createStarterLyricSegment,
  getAspectRatioValue,
  getEffectiveBgmDuration,
  getProgramDuration,
  mirrorCropBetweenSources,
  normalizeProjectConfig,
  parseEditorialHeaderFromFilename,
  resolveEndFadeOut,
  resolveVideo02LoopWindow,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import {
  cloneSegmentAtTime,
  compactLyricLanes,
  deleteLyricLayer,
  intervalsOverlap,
  reorderLyricLayer,
  sanitizeAllLyricLaneCollisions,
  trimLyricSegmentLeft,
} from '../../../shared/timeline-utils';
import {
  createFallbackPeaks,
  createSyntheticDemoBgmWavBlob,
  extractAudioWaveform,
  isAcceptedBgmSourceFile,
  prepareUploadedBgmFile,
} from '@/lib/audio-utils';
import {
  MediaSlot,
  copyProjectMedia,
  deleteAllProjectMedia,
  deleteProjectMediaSlot,
  listProjectIdsWithMedia,
  loadProjectCustomFonts,
  loadProjectMedia,
  saveProjectCustomFont,
  saveProjectMedia,
} from '@/lib/media-storage';
import {
  BackgroundExportJob,
  CropWorkspaceTarget,
  LeftPanelTab,
  LoadedMediaStatus,
  MobileActivePane,
  SavedProjectRecord,
  SelectedTimelineItem,
  StudioMainTab,
  TrackVisibilityState,
} from '@/lib/studio-types';
import {
  createBlankNewProject,
  duplicateSavedProject,
  loadExportQueueFromStorage,
  loadProjectsFromStorage,
  saveExportQueueToStorage,
  saveProjectsToStorage,
} from '@/lib/project-storage';
import {
  preloadBundledStudioFonts,
} from '@/lib/canvas-preview';
import TopBar from './TopBar';
import LeftPanel from './LeftPanel';
import CenterPlayer, { FullscreenController } from './CenterPlayer';
import RightInspector from './RightInspector';
import TimelinePanel, { SpawnAnimationOrigin } from './TimelinePanel';
import LyricTapSyncModal from './LyricTapSyncModal';
import ExportModal, { StartBackgroundExportPayload } from './ExportModal';
import CropViewportModal from './CropViewportModal';
import ProjectManagerDrawer from './ProjectManagerDrawer';
import BackgroundExportWidget from './BackgroundExportWidget';
import StartupMediaPicker, { StartupMediaSelection } from './StartupMediaPicker';

const MAX_SERVERLESS_UPLOAD_BYTES = 4 * 1024 * 1024;
const UNDO_COALESCE_WINDOW_MS = 450;
const MAX_UNDO_HISTORY = 60;

function computeHistoryEditSignature(
  prev: ProjectConfig,
  next: ProjectConfig,
  nowMs: number
): { signature: string; coalesceable: boolean } {
  if (
    next.lyrics.length !== prev.lyrics.length ||
    (next.lyricLaneCount ?? 1) !== (prev.lyricLaneCount ?? 1) ||
    (next.customFonts?.length ?? 0) !== (prev.customFonts?.length ?? 0)
  ) {
    return { signature: `discrete-structure-${nowMs}`, coalesceable: false };
  }

  if (next.projectName !== prev.projectName) {
    return { signature: 'project-name', coalesceable: true };
  }
  if (next.render !== prev.render) {
    return { signature: 'render-crop', coalesceable: true };
  }
  if (next.bgm !== prev.bgm) {
    return { signature: 'bgm-props', coalesceable: true };
  }
  if (next.video01 !== prev.video01) {
    return { signature: 'video01-props', coalesceable: true };
  }
  if (next.video02 !== prev.video02) {
    return { signature: 'video02-props', coalesceable: true };
  }
  if (next.activeBar !== prev.activeBar) {
    return { signature: 'activebar-props', coalesceable: true };
  }
  if (next.header !== prev.header) {
    return { signature: 'header-props', coalesceable: true };
  }
  if (next.atmosphere !== prev.atmosphere) {
    return { signature: 'atmosphere-props', coalesceable: true };
  }

  if (next.lyrics !== prev.lyrics) {
    const changedSegIds: string[] = [];
    let laneOrOrderChanged = false;
    for (let i = 0; i < next.lyrics.length; i++) {
      const a = prev.lyrics[i];
      const b = next.lyrics[i];
      if (!a || a.id !== b.id) {
        laneOrOrderChanged = true;
        break;
      }
      if (a !== b) {
        changedSegIds.push(b.id);
        if ((a.laneIndex ?? 0) !== (b.laneIndex ?? 0)) {
          laneOrOrderChanged = true;
        }
      }
    }
    if (laneOrOrderChanged || changedSegIds.length > 1) {
      return { signature: `discrete-lyrics-${nowMs}`, coalesceable: false };
    }
    if (changedSegIds.length === 1) {
      return { signature: `lyric-edit-${changedSegIds[0]}`, coalesceable: true };
    }
  }

  return { signature: `edit-${nowMs}`, coalesceable: false };
}

export default function VibeEditorStudio() {
  const [projects, setProjects] = useState<SavedProjectRecord[]>(() => [
    {
      id: 'proj-initial',
      updatedAt: Date.now(),
      config: createDefaultProjectConfig(),
    },
  ]);
  const [activeProjectId, setActiveProjectId] = useState<string>('proj-initial');
  const [savedMediaProjectIds, setSavedMediaProjectIds] = useState<Set<string>>(() => new Set());
  const [storageHydrated, setStorageHydrated] = useState<boolean>(false);
  const [hadSavedProjects, setHadSavedProjects] = useState<boolean>(false);
  const [showStartupPicker, setShowStartupPicker] = useState<boolean>(true);
  const [startupPickerMode, setStartupPickerMode] = useState<'startup' | 'new-project'>('startup');
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(false);

  const [config, setConfig] = useState<ProjectConfig>(() => createDefaultProjectConfig());
  const [activeMainTab, setActiveMainTab] = useState<StudioMainTab>('workspace');
  const [leftTab, setLeftTab] = useState<LeftPanelTab>('media');
  const [mobilePane, setMobilePane] = useState<MobileActivePane>('timeline');
  const [tabletLeftOpen, setTabletLeftOpen] = useState<boolean>(false);
  const [tabletRightOpen, setTabletRightOpen] = useState<boolean>(false);

  // Unified Multi-Select & Layer Selection State (Default Non-Lyrics Master State)
  const [selectedItem, setSelectedItem] = useState<SelectedTimelineItem>({
    kind: 'none',
  });
  const [selectedSegmentIds, setSelectedSegmentIds] = useState<string[]>([]);
  const [selectedLayerIndex, setSelectedLayerIndex] = useState<number | null>(null);

  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isPreviewMuted, setIsPreviewMuted] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [mediaFrameTick, setMediaFrameTick] = useState<number>(0);
  const [pxPerSec, setPxPerSec] = useState<number>(48);
  const [timelineHeight, setTimelineHeight] = useState<number>(236);
  const [trackVisibility, setTrackVisibility] = useState<TrackVisibilityState>({
    header: true,
    video02: true,
    video01: true,
    bgm: true,
  });

  const [waveformPeaks, setWaveformPeaks] = useState<number[]>(() =>
    createFallbackPeaks(320)
  );
  const [bgmExtractingStatus, setBgmExtractingStatus] = useState<string | null>(null);
  const [spawnOrigins, setSpawnOrigins] = useState<SpawnAnimationOrigin[]>([]);

  // Modals & Dedicated Workspaces
  const [isTapSyncOpen, setIsTapSyncOpen] = useState<boolean>(false);
  const [isExportOpen, setIsExportOpen] = useState<boolean>(false);
  const [isProjectDrawerOpen, setIsProjectDrawerOpen] = useState<boolean>(false);
  const [cropWorkspaceTarget, setCropWorkspaceTarget] =
    useState<CropWorkspaceTarget | null>(null);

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

  // Raw uploaded Files retained in memory for seamless 1-click background export uploads
  const bgmFileRef = useRef<File | null>(null);
  const video01FileRef = useRef<File | null>(null);
  const video02FileRef = useRef<File | null>(null);
  const customFontFilesRef = useRef<Map<string, File>>(new Map());
  const activeObjectUrlsRef = useRef<{
    bgm: string | null;
    video01: string | null;
    video02: string | null;
  }>({ bgm: null, video01: null, video02: null });
  const mediaLoadSeqRef = useRef<number>(0);

  // WebAudio GainNode graph for true 0% - 200% BGM preview amplification
  const audioGraphRef = useRef<{
    ctx: AudioContext | null;
    source: MediaElementAudioSourceNode | null;
    gain: GainNode | null;
  }>({ ctx: null, source: null, gain: null });

  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const video01Ref = useRef<HTMLVideoElement | null>(null);
  const video02Ref = useRef<HTMLVideoElement | null>(null);
  const fitZoomHandlerRef = useRef<(() => void) | null>(null);
  const fullscreenControllerRef = useRef<FullscreenController | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameWallMsRef = useRef<number>(0);
  const currentTimeRef = useRef<number>(0);
  currentTimeRef.current = currentTime;

  // Batch Clipboard & Complete Undo/Redo History Stack
  const clipboardSegmentsRef = useRef<LyricSegment[]>([]);
  const undoStackRef = useRef<ProjectConfig[]>([]);
  const redoStackRef = useRef<ProjectConfig[]>([]);
  const lastUndoPushMsRef = useRef<number>(0);
  const lastUndoSignatureRef = useRef<string>('');
  const [historyCounts, setHistoryCounts] = useState<{ undo: number; redo: number }>({
    undo: 0,
    redo: 0,
  });

  const programDuration = useMemo(() => getProgramDuration(config), [config]);
  const timelineLimit = useMemo(() => computeTimelineLimit(config), [config]);

  const resetHistoryStacks = useCallback(() => {
    undoStackRef.current = [];
    redoStackRef.current = [];
    lastUndoPushMsRef.current = 0;
    lastUndoSignatureRef.current = '';
    setHistoryCounts({ undo: 0, redo: 0 });
  }, []);

  const setSlotObjectUrl = useCallback((slot: MediaSlot, nextUrl: string | null) => {
    const prevUrl = activeObjectUrlsRef.current[slot];
    if (prevUrl && prevUrl !== nextUrl) {
      URL.revokeObjectURL(prevUrl);
    }
    activeObjectUrlsRef.current[slot] = nextUrl;
    if (slot === 'bgm') setBgmUrl(nextUrl);
    else if (slot === 'video01') setVideo01Url(nextUrl);
    else setVideo02Url(nextUrl);
  }, []);

  const refreshSavedMediaIndex = useCallback(async () => {
    const ids = await listProjectIdsWithMedia();
    setSavedMediaProjectIds(ids);
  }, []);

  const revokeAndClearActiveMedia = useCallback(() => {
    mediaLoadSeqRef.current += 1;
    bgmFileRef.current = null;
    video01FileRef.current = null;
    video02FileRef.current = null;
    customFontFilesRef.current.clear();
    setSlotObjectUrl('bgm', null);
    setSlotObjectUrl('video01', null);
    setSlotObjectUrl('video02', null);
    setWaveformPeaks(createFallbackPeaks(320));
    setBgmExtractingStatus(null);
    setMediaStatus({
      bgmLoaded: false,
      video01Loaded: false,
      video02Loaded: false,
      isSyntheticDemo: false,
    });
  }, [setSlotObjectUrl]);

  const restoreProjectMediaFromDb = useCallback(
    async (projectId: string, opts?: { isInitialHydration?: boolean }) => {
      revokeAndClearActiveMedia();
      const seq = mediaLoadSeqRef.current;

      const [dbMedia, dbFonts] = await Promise.all([
        loadProjectMedia(projectId),
        loadProjectCustomFonts(projectId),
      ]);
      if (seq !== mediaLoadSeqRef.current) return;

      const hasBgm = Boolean(dbMedia.bgm);
      const hasV1 = Boolean(dbMedia.video01);
      const hasV2 = Boolean(dbMedia.video02);

      if (dbMedia.bgm) {
        bgmFileRef.current = dbMedia.bgm;
        const nextBgmUrl = URL.createObjectURL(dbMedia.bgm);
        setSlotObjectUrl('bgm', nextBgmUrl);
        void extractAudioWaveform(dbMedia.bgm, 320).then((res) => {
          if (seq === mediaLoadSeqRef.current) {
            setWaveformPeaks(res.peaks);
          }
        });
      }

      if (dbMedia.video01) {
        video01FileRef.current = dbMedia.video01;
        const nextV1Url = URL.createObjectURL(dbMedia.video01);
        setSlotObjectUrl('video01', nextV1Url);
      }

      if (dbMedia.video02) {
        video02FileRef.current = dbMedia.video02;
        const nextV2Url = URL.createObjectURL(dbMedia.video02);
        setSlotObjectUrl('video02', nextV2Url);
      }

      if (dbFonts.length > 0) {
        for (const item of dbFonts) {
          customFontFilesRef.current.set(item.asset.fileName, item.file);
        }
        setConfig((prev) => {
          const existingIds = new Set((prev.customFonts ?? []).map((f) => f.id));
          const missing = dbFonts
            .map((f) => f.asset)
            .filter((a) => !existingIds.has(a.id));
          if (missing.length === 0) return prev;
          return {
            ...prev,
            customFonts: [...(prev.customFonts ?? []), ...missing],
          };
        });
        setMediaFrameTick((n) => n + 1);
      }

      setMediaStatus({
        bgmLoaded: hasBgm,
        video01Loaded: hasV1,
        video02Loaded: hasV2,
        isSyntheticDemo: false,
      });

      if (opts?.isInitialHydration) {
        setShowStartupPicker(!(hasBgm || hasV1));
      }

      void refreshSavedMediaIndex();
    },
    [refreshSavedMediaIndex, revokeAndClearActiveMedia, setSlotObjectUrl]
  );

  // Hydrate saved multi-projects, IndexedDB media/fonts, viewport media query & background export jobs
  useEffect(() => {
    const loaded = loadProjectsFromStorage();
    setProjects(loaded.projects);
    setActiveProjectId(loaded.activeProjectId);
    setHadSavedProjects(loaded.hadSavedProjects);
    const activeRec =
      loaded.projects.find((p) => p.id === loaded.activeProjectId) ?? loaded.projects[0];
    if (activeRec) {
      const normalized = normalizeProjectConfig(activeRec.config);
      const sanitized = sanitizeAllLyricLaneCollisions(normalized.lyrics, {
        compactEmptyLanes: true,
        minLaneCount: normalized.lyrics.length > 0 ? 1 : 0,
      });
      const cleanConfig: ProjectConfig = {
        ...normalized,
        lyricLaneCount: sanitized.laneCount,
        lyrics: sanitized.lyrics,
      };
      setConfig(cleanConfig);
      setSelectedItem({ kind: 'none' });
      setSelectedSegmentIds([]);
      void restoreProjectMediaFromDb(activeRec.id, { isInitialHydration: true });
    }

    const savedJobs = loadExportQueueFromStorage();
    setExportJobs(savedJobs);
    setStorageHydrated(true);

    // Preload bundled UTM Neutra & Arno Pro fonts and force Canvas redraw once ready
    void preloadBundledStudioFonts().then(() => {
      setMediaFrameTick((n) => n + 1);
    });

    const mql = window.matchMedia('(max-width: 767px)');
    setIsMobileViewport(mql.matches);
    const onMqlChange = (ev: MediaQueryListEvent) => setIsMobileViewport(ev.matches);
    mql.addEventListener('change', onMqlChange);
    return () => mql.removeEventListener('change', onMqlChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Revoke all active ObjectURLs and close WebAudio context on unmount
  useEffect(() => {
    const urls = activeObjectUrlsRef.current;
    const graph = audioGraphRef.current;
    return () => {
      if (urls.bgm) URL.revokeObjectURL(urls.bgm);
      if (urls.video01) URL.revokeObjectURL(urls.video01);
      if (urls.video02) URL.revokeObjectURL(urls.video02);
      if (graph.ctx && graph.ctx.state !== 'closed') {
        void graph.ctx.close().catch(() => {});
      }
    };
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

  // Keep selectedSegmentIds pruned if segments are removed/undone
  useEffect(() => {
    const validIds = new Set(config.lyrics.map((s) => s.id));
    setSelectedSegmentIds((prev) => {
      const filtered = prev.filter((id) => validIds.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [config.lyrics]);

  const updateConfig = useCallback(
    (updater: (prev: ProjectConfig) => ProjectConfig) => {
      let countsAfter: { undo: number; redo: number } | null = null;

      setConfig((prev) => {
        const rawNext = updater(prev);
        if (rawNext === prev) return prev;

        let next = rawNext;

        // Guarantee ZERO same-lane overlaps across all lyric operations while preserving intentional empty lanes
        if (rawNext.lyrics !== prev.lyrics) {
          const hasAnySameLaneOverlap = rawNext.lyrics.some((seg, i) =>
            rawNext.lyrics.some(
              (other, j) =>
                i < j &&
                (seg.laneIndex ?? 0) === (other.laneIndex ?? 0) &&
                intervalsOverlap(seg.startTime, seg.endTime, other.startTime, other.endTime)
            )
          );
          if (hasAnySameLaneOverlap) {
            const changedIds = new Set(
              rawNext.lyrics
                .filter((seg) => {
                  const old = prev.lyrics.find((p) => p.id === seg.id);
                  return (
                    !old ||
                    old.startTime !== seg.startTime ||
                    old.endTime !== seg.endTime ||
                    (old.laneIndex ?? 0) !== (seg.laneIndex ?? 0)
                  );
                })
                .map((s) => s.id)
            );
            const sanitized = sanitizeAllLyricLaneCollisions(rawNext.lyrics, {
              priorityIds: changedIds.size > 0 ? changedIds : undefined,
              compactEmptyLanes: false,
              minLaneCount: rawNext.lyricLaneCount,
            });
            next = {
              ...rawNext,
              lyricLaneCount: sanitized.laneCount,
              lyrics: sanitized.lyrics,
            };
          }
        }

        const nowMs = Date.now();
        const { signature, coalesceable } = computeHistoryEditSignature(prev, next, nowMs);
        const shouldCoalesce =
          coalesceable &&
          signature === lastUndoSignatureRef.current &&
          nowMs - lastUndoPushMsRef.current < UNDO_COALESCE_WINDOW_MS &&
          undoStackRef.current.length > 0;

        if (!shouldCoalesce) {
          undoStackRef.current = [
            ...undoStackRef.current.slice(-(MAX_UNDO_HISTORY - 1)),
            prev,
          ];
        }
        lastUndoSignatureRef.current = signature;
        lastUndoPushMsRef.current = nowMs;
        redoStackRef.current = [];
        countsAfter = { undo: undoStackRef.current.length, redo: 0 };

        return next;
      });

      if (countsAfter) {
        setHistoryCounts(countsAfter);
      }
    },
    []
  );

  const handleUndo = useCallback(() => {
    const prevSnap = undoStackRef.current.pop();
    if (!prevSnap) return;
    lastUndoSignatureRef.current = '';
    lastUndoPushMsRef.current = 0;
    setConfig((curr) => {
      redoStackRef.current.push(curr);
      return prevSnap;
    });
    setHistoryCounts({
      undo: undoStackRef.current.length,
      redo: redoStackRef.current.length,
    });
  }, []);

  const handleRedo = useCallback(() => {
    const nextSnap = redoStackRef.current.pop();
    if (!nextSnap) return;
    lastUndoSignatureRef.current = '';
    lastUndoPushMsRef.current = 0;
    setConfig((curr) => {
      undoStackRef.current.push(curr);
      return nextSnap;
    });
    setHistoryCounts({
      undo: undoStackRef.current.length,
      redo: redoStackRef.current.length,
    });
  }, []);

  const ensureAudioGainGraph = useCallback(() => {
    const audio = bgmAudioRef.current;
    if (!audio || typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const graph = audioGraphRef.current;
      if (!graph.ctx) {
        graph.ctx = new AudioCtx();
      }
      if (graph.ctx.state === 'suspended') {
        void graph.ctx.resume().catch(() => {});
      }
      if (!graph.source && graph.ctx) {
        graph.source = graph.ctx.createMediaElementSource(audio);
        graph.gain = graph.ctx.createGain();
        graph.source.connect(graph.gain);
        graph.gain.connect(graph.ctx.destination);
        audio.volume = 1;
      }
    } catch {
      // Fallback to native HTMLAudioElement volume if WebAudio is blocked
    }
  }, []);

  const applyPreviewVolume = useCallback(
    (fadeGain = 1) => {
      const audio = bgmAudioRef.current;
      if (!audio) return;
      const targetGain = isPreviewMuted ? 0 : clamp(config.bgm.volume * fadeGain, 0, 3);
      const graph = audioGraphRef.current;
      if (graph.gain && graph.ctx) {
        graph.gain.gain.value = targetGain;
        audio.muted = isPreviewMuted;
        audio.volume = 1;
      } else {
        audio.muted = isPreviewMuted;
        audio.volume = clamp(targetGain, 0, 1);
      }
    },
    [config.bgm.volume, isPreviewMuted]
  );

  const computeAudioFadeGainAtTime = useCallback(
    (timeSec: number): number => {
      let fadeGain = 1;
      const bgmEff = getEffectiveBgmDuration(config.bgm);
      if (config.bgm.fadeIn > 0.01 && timeSec < config.bgm.fadeIn) {
        fadeGain *= clamp(timeSec / config.bgm.fadeIn, 0, 1);
      }
      if (config.bgm.fadeOut > 0.01 && timeSec > bgmEff - config.bgm.fadeOut) {
        fadeGain *= clamp((bgmEff - timeSec) / config.bgm.fadeOut, 0, 1);
      }
      const endFade = resolveEndFadeOut(config.fadeOut);
      if (endFade.enabled && endFade.fadeAudio && programDuration > 0.05) {
        const masterDur = Math.min(programDuration, clamp(endFade.duration, 0.5, 5.0));
        const masterStart = Math.max(0, programDuration - masterDur);
        if (masterDur > 0.02 && timeSec > masterStart) {
          // Linear triangular (`curve=tri`) master audio fade-out matching FFmpeg `afade`
          fadeGain *= clamp((programDuration - timeSec) / masterDur, 0, 1);
        }
      }
      return fadeGain;
    },
    [config.bgm, config.fadeOut, programDuration]
  );

  // Keep preview audio mute & true 0-200% GainNode volume live-synced (never interrupts playback)
  useEffect(() => {
    applyPreviewVolume(computeAudioFadeGainAtTime(currentTimeRef.current));
  }, [applyPreviewVolume, computeAudioFadeGainAtTime]);

  // ================= SELECTION HELPERS =================
  const revealRightInspectorForText = useCallback(
    (options?: { deferMobileSwitch?: boolean }) => {
      setTabletLeftOpen(false);
      if (typeof window !== 'undefined') {
        const vw = window.innerWidth;
        if (vw >= 768 && vw < 1024) {
          setTabletRightOpen(true);
        } else if (vw < 768 && !options?.deferMobileSwitch) {
          setMobilePane('inspector');
        }
      } else {
        setTabletRightOpen(true);
      }
    },
    []
  );

  const handleSelectItem = useCallback(
    (item: SelectedTimelineItem) => {
      setSelectedItem(item);
      setSelectedLayerIndex(null);
      if (item.kind === 'lyric') {
        setSelectedSegmentIds([item.segmentId]);
        revealRightInspectorForText();
      } else {
        setSelectedSegmentIds([]);
      }
    },
    [revealRightInspectorForText]
  );

  const handleToggleSelectSegment = useCallback(
    (
      segmentId: string,
      multi: boolean,
      options?: { deferMobileSwitch?: boolean }
    ) => {
      setSelectedLayerIndex(null);
      if (!multi) {
        setSelectedSegmentIds([segmentId]);
        setSelectedItem({ kind: 'lyric', segmentId });
        revealRightInspectorForText(options);
        return;
      }

      setSelectedSegmentIds((prev) => {
        const exists = prev.includes(segmentId);
        const next = exists ? prev.filter((id) => id !== segmentId) : [...prev, segmentId];
        if (next.length > 0) {
          setSelectedItem({ kind: 'lyric', segmentId: next[next.length - 1] });
          revealRightInspectorForText(options);
        } else {
          setSelectedItem({ kind: 'none' });
        }
        return next;
      });
    },
    [revealRightInspectorForText]
  );

  const handleSelectLayer = useCallback(
    (laneIndex: number) => {
      const inLane = config.lyrics.filter((s) => (s.laneIndex ?? 0) === laneIndex);
      setSelectedLayerIndex(laneIndex);
      const ids = inLane.map((s) => s.id);
      setSelectedSegmentIds(ids);
      if (ids.length > 0) {
        setSelectedItem({ kind: 'lyric', segmentId: ids[0] });
        revealRightInspectorForText();
      } else {
        setSelectedItem({ kind: 'none' });
      }
    },
    [config.lyrics, revealRightInspectorForText]
  );

  const handleClearSelection = useCallback(() => {
    setSelectedSegmentIds([]);
    setSelectedLayerIndex(null);
    setSelectedItem({ kind: 'none' });
  }, []);

  const handleSelectAllLyrics = useCallback(() => {
    const allIds = config.lyrics.map((s) => s.id);
    setSelectedLayerIndex(null);
    setSelectedSegmentIds(allIds);
    if (allIds.length > 0) {
      setSelectedItem({ kind: 'lyric', segmentId: allIds[0] });
    }
  }, [config.lyrics]);

  // ================= SYNC MEDIA & PLAYBACK =================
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
        const win = resolveVideo02LoopWindow(config.video02, config.activeBar, v2Dur);
        const targetV2 = computeVideo02SourceTime(
          timelineTime,
          config.video02,
          config.activeBar,
          v2Dur
        );

        v2.playbackRate = clamp(win.speed, 0.25, 4);
        const outOfTrimBounds =
          v2.currentTime < win.trimStart - 0.04 || v2.currentTime >= win.trimEnd - 0.04;
        if (outOfTrimBounds || Math.abs(v2.currentTime - targetV2) > (playing ? 0.2 : 0.03)) {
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
      config.activeBar,
      config.video01.speed,
      config.video01.trimEnd,
      config.video01.trimStart,
      config.video02,
      mediaStatus.video01Loaded,
      mediaStatus.video02Loaded,
    ]
  );

  const seekTo = useCallback(
    (time: number) => {
      const clamped = clamp(time, 0, timelineLimit);
      currentTimeRef.current = clamped;
      setCurrentTime(clamped);

      const audio = bgmAudioRef.current;
      const bgmEff = getEffectiveBgmDuration(config.bgm);
      if (audio && bgmUrl) {
        if (clamped < bgmEff) {
          applyPreviewVolume(computeAudioFadeGainAtTime(clamped));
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
      applyPreviewVolume,
      bgmUrl,
      computeAudioFadeGainAtTime,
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

  const openCropSettings = useCallback(
    (target: CropWorkspaceTarget = 'video01') => {
      pausePlayback();
      setCropWorkspaceTarget(target);
      setActiveMainTab('settings');
    },
    [pausePlayback]
  );

  const closeCropSettings = useCallback(() => {
    pausePlayback();
    setCropWorkspaceTarget(null);
    setActiveMainTab('workspace');
  }, [pausePlayback]);

  const handleMainTabChange = useCallback(
    (tab: StudioMainTab) => {
      if (tab === 'settings') {
        openCropSettings('video01');
      } else {
        closeCropSettings();
      }
    },
    [closeCropSettings, openCropSettings]
  );

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      pausePlayback();
      return;
    }

    let startAt = currentTimeRef.current;
    if (startAt >= programDuration - 0.04) {
      startAt = 0;
      currentTimeRef.current = 0;
      setCurrentTime(0);
    }

    const audio = bgmAudioRef.current;
    const bgmEff = getEffectiveBgmDuration(config.bgm);
    if (audio && bgmUrl && startAt < bgmEff) {
      ensureAudioGainGraph();
      applyPreviewVolume(computeAudioFadeGainAtTime(startAt));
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
    applyPreviewVolume,
    bgmUrl,
    computeAudioFadeGainAtTime,
    config.bgm,
    ensureAudioGainGraph,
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

      const prevTime = currentTimeRef.current;
      const audio = bgmAudioRef.current;
      const bgmEff = getEffectiveBgmDuration(config.bgm);
      let nextTime: number;

      if (audio && !audio.paused && audio.readyState >= 2 && prevTime < bgmEff - 0.02) {
        nextTime = Math.max(
          0,
          (audio.currentTime - config.bgm.trimStart) / Math.max(0.25, config.bgm.speed)
        );
        applyPreviewVolume(computeAudioFadeGainAtTime(nextTime));
      } else {
        if (audio && !audio.paused && prevTime >= bgmEff) {
          audio.pause();
        }
        nextTime = prevTime + dtSec;
      }

      if (nextTime >= programDuration) {
        currentTimeRef.current = programDuration;
        setCurrentTime(programDuration);
        pausePlayback();
        return;
      }

      currentTimeRef.current = nextTime;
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
    applyPreviewVolume,
    computeAudioFadeGainAtTime,
    config.bgm,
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

  // ================= BATCH DELETE, COPY, PASTE, DUPLICATE & LAYER OPS =================
  const resolveSelectedSegments = useCallback((): LyricSegment[] => {
    if (selectedSegmentIds.length > 0) {
      const set = new Set(selectedSegmentIds);
      return config.lyrics
        .filter((s) => set.has(s.id))
        .sort((a, b) => (a.laneIndex ?? 0) - (b.laneIndex ?? 0) || a.startTime - b.startTime);
    }
    return [];
  }, [config.lyrics, selectedSegmentIds]);

  const handleDeleteSelected = useCallback(() => {
    if (selectedSegmentIds.length === 0) return;
    const delSet = new Set(selectedSegmentIds);
    updateConfig((prev) => {
      const remaining = prev.lyrics.filter((s) => !delSet.has(s.id));
      const compacted = compactLyricLanes(remaining);
      return {
        ...prev,
        lyricLaneCount: compacted.laneCount,
        lyrics: compacted.lyrics,
      };
    });
    setSelectedSegmentIds([]);
    setSelectedLayerIndex(null);
    setSelectedItem({ kind: 'none' });
  }, [selectedSegmentIds, updateConfig]);

  const handleCopySelected = useCallback(() => {
    const selected = resolveSelectedSegments();
    if (selected.length === 0) return;
    clipboardSegmentsRef.current = JSON.parse(JSON.stringify(selected)) as LyricSegment[];
  }, [resolveSelectedSegments]);

  const handlePasteAtPlayhead = useCallback(() => {
    const batch =
      clipboardSegmentsRef.current.length > 0
        ? clipboardSegmentsRef.current
        : resolveSelectedSegments();
    if (batch.length === 0) return;

    const minStart = Math.min(...batch.map((s) => s.startTime));
    const maxEnd = Math.max(...batch.map((s) => s.endTime));
    const groupSpan = Math.max(0.3, maxEnd - minStart);
    const limit = computeTimelineLimit(config);

    const anchorStart =
      currentTime + groupSpan > limit
        ? Math.max(0, currentTime - groupSpan)
        : Math.max(0, currentTime);

    const newIds: string[] = [];
    const origins: SpawnAnimationOrigin[] = [];
    const stamp = Date.now().toString(36);

    batch.forEach((src, idx) => {
      const newId = `seg-${stamp}-p${idx}-${Math.random().toString(36).slice(2, 5)}`;
      newIds.push(newId);
      origins.push({
        segmentId: newId,
        fromStartTime: src.startTime,
        fromEndTime: src.endTime,
        fromLaneIndex: src.laneIndex ?? 0,
      });
    });

      updateConfig((prev) => {
        const placed = [...prev.lyrics];

        batch.forEach((src, idx) => {
          const relOffset = src.startTime - minStart;
          const nextStart = Number(Math.max(0, anchorStart + relOffset).toFixed(3));
          placed.push(cloneSegmentAtTime(src, newIds[idx], nextStart, src.laneIndex ?? 0));
        });

        const sanitized = sanitizeAllLyricLaneCollisions(placed, {
          priorityIds: new Set(newIds),
          compactEmptyLanes: true,
        });
        return {
          ...prev,
          lyricLaneCount: sanitized.laneCount,
          lyrics: sanitized.lyrics,
        };
      });

      setSpawnOrigins(origins);
      setSelectedLayerIndex(null);
      setSelectedSegmentIds(newIds);
      if (newIds.length > 0) {
        setSelectedItem({ kind: 'lyric', segmentId: newIds[newIds.length - 1] });
        revealRightInspectorForText({ deferMobileSwitch: true });
      }
    },
    [config, currentTime, resolveSelectedSegments, revealRightInspectorForText, updateConfig]
  );

  const handleDuplicateBatch = useCallback(
    (sources: LyricSegment[]) => {
      if (sources.length === 0) return;
      const newIds: string[] = [];
      const origins: SpawnAnimationOrigin[] = [];
      const stamp = Date.now().toString(36);

      sources.forEach((src, idx) => {
        const newId = `seg-${stamp}-d${idx}-${Math.random().toString(36).slice(2, 5)}`;
        newIds.push(newId);
        origins.push({
          segmentId: newId,
          fromStartTime: src.startTime,
          fromEndTime: src.endTime,
          fromLaneIndex: (src.laneIndex ?? 0) + 1,
        });
      });

      updateConfig((prev) => {
        const placed = [...prev.lyrics];

        sources.forEach((src, idx) => {
          placed.push(
            cloneSegmentAtTime(src, newIds[idx], src.startTime, src.laneIndex ?? 0)
          );
        });

        const sanitized = sanitizeAllLyricLaneCollisions(placed, {
          priorityIds: new Set(newIds),
          compactEmptyLanes: true,
        });
        return {
          ...prev,
          lyricLaneCount: sanitized.laneCount,
          lyrics: sanitized.lyrics,
        };
      });

      setSpawnOrigins(origins);
      setSelectedLayerIndex(null);
      setSelectedSegmentIds(newIds);
      if (newIds.length > 0) {
        setSelectedItem({ kind: 'lyric', segmentId: newIds[newIds.length - 1] });
        revealRightInspectorForText({ deferMobileSwitch: true });
      }
    },
    [revealRightInspectorForText, updateConfig]
  );

  const handleDuplicateSegmentById = useCallback(
    (segmentId: string) => {
      const src = config.lyrics.find((s) => s.id === segmentId);
      if (!src) return;
      handleDuplicateBatch([src]);
    },
    [config.lyrics, handleDuplicateBatch]
  );

  const handleDuplicateSelected = useCallback(() => {
    const selected = resolveSelectedSegments();
    if (selected.length === 0) return;
    handleDuplicateBatch(selected);
  }, [handleDuplicateBatch, resolveSelectedSegments]);

  const handleAddLane = useCallback(() => {
    updateConfig((prev) => {
      const maxExisting =
        prev.lyrics.length > 0
          ? prev.lyrics.reduce((m, s) => Math.max(m, s.laneIndex ?? 0), 0) + 1
          : 0;
      const curr = Math.max(0, prev.lyricLaneCount ?? 0, maxExisting);
      return { ...prev, lyricLaneCount: curr + 1 };
    });
  }, [updateConfig]);

  const handleAddFirstLyric = useCallback(() => {
    const startAt = Math.max(currentTime, config.activeBar.activateAt + 0.5);
    const starter = createStarterLyricSegment(startAt, 0, timelineLimit);
    updateConfig((prev) => ({
      ...prev,
      lyricLaneCount: Math.max(1, prev.lyricLaneCount ?? 1),
      lyrics: [...prev.lyrics, starter],
    }));
    setSelectedLayerIndex(null);
    setSelectedSegmentIds([starter.id]);
    setSelectedItem({ kind: 'lyric', segmentId: starter.id });
    revealRightInspectorForText();
  }, [
    config.activeBar.activateAt,
    currentTime,
    revealRightInspectorForText,
    timelineLimit,
    updateConfig,
  ]);

  const handleReorderLayer = useCallback(
    (fromLane: number, toLane: number) => {
      updateConfig((prev) => {
        const res = reorderLyricLayer(
          prev.lyrics,
          prev.lyricLaneCount ?? 1,
          fromLane,
          toLane
        );
        return {
          ...prev,
          lyricLaneCount: res.laneCount,
          lyrics: res.lyrics,
        };
      });
      setSelectedLayerIndex(toLane);
    },
    [updateConfig]
  );

  const handleDeleteLayer = useCallback(
    (laneIndex: number) => {
      updateConfig((prev) => {
        const res = deleteLyricLayer(prev.lyrics, laneIndex);
        return {
          ...prev,
          lyricLaneCount: res.laneCount,
          lyrics: res.lyrics,
        };
      });
      setSelectedLayerIndex(null);
      setSelectedSegmentIds([]);
      setSelectedItem({ kind: 'none' });
    },
    [updateConfig]
  );

  // Split & Trim at Playhead
  const handleSplitAtPlayhead = useCallback(() => {
    if (selectedItem.kind === 'video02' || selectedItem.kind === 'header') {
      const nextT0 = Number(currentTime.toFixed(2));
      updateConfig((prev) => ({
        ...prev,
        activeBar: {
          ...prev.activeBar,
          activateAt: nextT0,
        },
        atmosphere: {
          ...prev.atmosphere,
          lightSlashTime: Math.max(0, Number((nextT0 - 0.25).toFixed(2))),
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
    const leftSeg: LyricSegment = { ...targetSeg, endTime: splitPoint };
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

    updateConfig((prev) => {
      const replaced = prev.lyrics.flatMap((s) =>
        s.id === targetSeg.id ? [leftSeg, rightSeg] : [s]
      );
      const sanitized = sanitizeAllLyricLaneCollisions(replaced, {
        priorityIds: new Set([rightId]),
        compactEmptyLanes: true,
      });
      return {
        ...prev,
        lyricLaneCount: sanitized.laneCount,
        lyrics: sanitized.lyrics,
      };
    });
    setSelectedSegmentIds([rightId]);
    setSelectedItem({ kind: 'lyric', segmentId: rightId });
  }, [config.lyrics, currentTime, selectedItem, updateConfig]);

  const handleTrimLeftAtPlayhead = useCallback(() => {
    const t = Number(currentTime.toFixed(2));
    if (selectedItem.kind === 'lyric') {
      const targetId = selectedItem.segmentId;
      updateConfig((prev) => {
        const updated = prev.lyrics.map((s) =>
          s.id === targetId && t < s.endTime - 0.25 ? trimLyricSegmentLeft(s, t) : s
        );
        const sanitized = sanitizeAllLyricLaneCollisions(updated, {
          priorityIds: new Set([targetId]),
          compactEmptyLanes: true,
        });
        return {
          ...prev,
          lyricLaneCount: sanitized.laneCount,
          lyrics: sanitized.lyrics,
        };
      });
    } else if (selectedItem.kind === 'video02' || selectedItem.kind === 'header') {
      updateConfig((prev) => ({
        ...prev,
        activeBar: { ...prev.activeBar, activateAt: t },
        atmosphere: {
          ...prev.atmosphere,
          lightSlashTime: Math.max(0, Number((t - 0.25).toFixed(2))),
        },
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
      const targetId = selectedItem.segmentId;
      updateConfig((prev) => {
        const updated = prev.lyrics.map((s) =>
          s.id === targetId && t > s.startTime + 0.25 ? { ...s, endTime: t } : s
        );
        const sanitized = sanitizeAllLyricLaneCollisions(updated, {
          priorityIds: new Set([targetId]),
          compactEmptyLanes: true,
        });
        return {
          ...prev,
          lyricLaneCount: sanitized.laneCount,
          lyrics: sanitized.lyrics,
        };
      });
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

  // ================= FULL KEYBOARD SHORTCUTS =================
  // Ignore when focus is inside <input>, <textarea>, or RichTextEditor contentEditable!
  useEffect(() => {
    if (
      showStartupPicker ||
      isTapSyncOpen ||
      isExportOpen ||
      isProjectDrawerOpen
    ) {
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      // Inside Crop/Settings view: support Space/Arrow playback scrubbing & Escape to return to Workspace
      if (cropWorkspaceTarget !== null) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeCropSettings();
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
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        if (isFullscreen) {
          fullscreenControllerRef.current?.exit();
        } else {
          handleClearSelection();
        }
        return;
      }

      if (!mod && !e.altKey && key === 'f' && tag !== 'select') {
        e.preventDefault();
        fullscreenControllerRef.current?.toggle();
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

      // While watching Fullscreen Preview, support M mute toggle & block editing shortcuts
      if (isFullscreen) {
        if (!mod && !e.altKey && key === 'm') {
          e.preventDefault();
          setIsPreviewMuted((v) => !v);
        }
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedSegmentIds.length > 0) {
          e.preventDefault();
          handleDeleteSelected();
        }
        return;
      }

      if (mod && key === 'a') {
        e.preventDefault();
        handleSelectAllLyrics();
        return;
      }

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
    closeCropSettings,
    cropWorkspaceTarget,
    handleClearSelection,
    handleCopySelected,
    handleDeleteSelected,
    handleDuplicateSelected,
    handlePasteAtPlayhead,
    handleRedo,
    handleSelectAllLyrics,
    handleSplitAtPlayhead,
    handleTrimLeftAtPlayhead,
    handleTrimRightAtPlayhead,
    handleUndo,
    isExportOpen,
    isFullscreen,
    isProjectDrawerOpen,
    isTapSyncOpen,
    selectedSegmentIds.length,
    showStartupPicker,
    stepFrame,
    togglePlay,
  ]);

  // ================= MULTI-PROJECT & STARTUP MEDIA PICKER ACTIONS =================
  const handleCreateNewProject = useCallback(() => {
    pausePlayback();
    revokeAndClearActiveMedia();
    setIsFullscreen(false);
    setIsProjectDrawerOpen(false);
    setCropWorkspaceTarget(null);
    setActiveMainTab('workspace');
    setStartupPickerMode('new-project');
    setShowStartupPicker(true);
  }, [pausePlayback, revokeAndClearActiveMedia]);

  const handleStartFromMediaPicker = useCallback(
    (selection: StartupMediaSelection) => {
      pausePlayback();
      mediaLoadSeqRef.current += 1;

      bgmFileRef.current = selection.bgmFile;
      video01FileRef.current = selection.video01File;
      const effectiveV2File =
        selection.video02File ??
        (selection.reuseVideo01AsVideo02 ? selection.video01File : null);
      video02FileRef.current = effectiveV2File;

      const nextBgmUrl = URL.createObjectURL(selection.bgmFile);
      const nextV1Url = URL.createObjectURL(selection.video01File);
      const nextV2Url = effectiveV2File ? URL.createObjectURL(effectiveV2File) : null;

      setSlotObjectUrl('bgm', nextBgmUrl);
      setSlotObjectUrl('video01', nextV1Url);
      setSlotObjectUrl('video02', nextV2Url);
      setWaveformPeaks(
        selection.bgmPeaks.length > 0 ? selection.bgmPeaks : createFallbackPeaks(220)
      );

      const applyMediaToConfig = (base: ProjectConfig): ProjectConfig => {
        const nextRender = {
          ...base.render,
          aspectRatioPreset: '145:108' as const,
        };
        const ratio = getAspectRatioValue(nextRender);
        const v1Crop = computeCenteredCropForRatio(
          selection.video01Width,
          selection.video01Height,
          ratio
        );
        const v2Width = effectiveV2File ? selection.video02Width : selection.video01Width;
        const v2Height = effectiveV2File ? selection.video02Height : selection.video01Height;
        const v2Crop = mirrorCropBetweenSources(
          v1Crop,
          selection.video01Width,
          selection.video01Height,
          v2Width,
          v2Height
        );

        const parsedHeader = parseEditorialHeaderFromFilename(
          selection.bgmOriginalFileName || selection.bgmFile.name
        );

        return {
          ...base,
          projectName: selection.projectName || base.projectName,
          render: nextRender,
          bgm: {
            ...base.bgm,
            fileName: selection.bgmFile.name,
            duration: selection.bgmDuration,
            trimStart: 0,
            trimEnd: selection.bgmDuration,
          },
          header: {
            ...base.header,
            songTitle: parsedHeader.songTitle || base.header.songTitle,
            subtitle: parsedHeader.subtitle,
          },
          video01: {
            ...base.video01,
            fileName: selection.video01File.name,
            sourceWidth: selection.video01Width,
            sourceHeight: selection.video01Height,
            duration: selection.video01Duration,
            trimStart: 0,
            trimEnd: selection.video01Duration,
            crop: v1Crop,
          },
          video02: effectiveV2File
            ? {
                ...base.video02,
                fileName: effectiveV2File.name,
                sourceWidth: v2Width,
                sourceHeight: v2Height,
                duration: selection.video02Duration,
                trimStart: 0,
                trimEnd: selection.video02Duration,
                crop: v2Crop,
              }
            : {
                ...base.video02,
                sourceWidth: v2Width,
                sourceHeight: v2Height,
                crop: v2Crop,
              },
          activeBar: {
            ...base.activeBar,
            yNormalized: MUSIC_BAR_ROW_TOP_NORM,
            video2StartTime: 0,
            alignmentConfirmed: false,
          },
        };
      };

      let targetProjectId = activeProjectId;
      if (startupPickerMode === 'new-project') {
        const blank = createBlankNewProject(projects.length);
        const populatedConfig = applyMediaToConfig(blank.config);
        const newRec: SavedProjectRecord = {
          ...blank,
          config: populatedConfig,
        };
        targetProjectId = newRec.id;
        const nextList = [newRec, ...projects];
        setProjects(nextList);
        setActiveProjectId(newRec.id);
        setConfig(populatedConfig);
        saveProjectsToStorage(nextList, newRec.id);
        setSelectedLayerIndex(null);
        setSelectedItem({ kind: 'none' });
        setSelectedSegmentIds([]);
      } else {
        setConfig((prev) => applyMediaToConfig(prev));
        setSelectedItem({ kind: 'none' });
        setSelectedSegmentIds([]);
      }

      // Persist media blobs strictly under targetProjectId in IndexedDB
      void (async () => {
        await Promise.all([
          saveProjectMedia(targetProjectId, 'bgm', selection.bgmFile, selection.bgmFile.name),
          saveProjectMedia(
            targetProjectId,
            'video01',
            selection.video01File,
            selection.video01File.name
          ),
          effectiveV2File
            ? saveProjectMedia(
                targetProjectId,
                'video02',
                effectiveV2File,
                effectiveV2File.name
              )
            : deleteProjectMediaSlot(targetProjectId, 'video02'),
        ]);
        await refreshSavedMediaIndex();
      })();

      setMediaStatus({
        bgmLoaded: true,
        video01Loaded: true,
        video02Loaded: Boolean(effectiveV2File),
        isSyntheticDemo: false,
      });
      setHadSavedProjects(true);
      resetHistoryStacks();
      setCurrentTime(0);
      setTrackVisibility({ header: true, video02: true, video01: true, bgm: true });
      setShowStartupPicker(false);

      // Auto-Flow: Open the 145:108 Crop / Viewport alignment step first right after media selection!
      setActiveMainTab('settings');
      setCropWorkspaceTarget('video01');

      window.setTimeout(() => {
        fitZoomHandlerRef.current?.();
      }, 120);
    },
    [
      activeProjectId,
      pausePlayback,
      projects,
      refreshSavedMediaIndex,
      resetHistoryStacks,
      setSlotObjectUrl,
      startupPickerMode,
    ]
  );

  const handleOpenSavedProjectsFromPicker = useCallback(() => {
    setShowStartupPicker(false);
    if (!bgmUrl && !video01Url) {
      void restoreProjectMediaFromDb(activeProjectId);
    }
    if (startupPickerMode === 'new-project' || projects.length > 1) {
      setIsProjectDrawerOpen(true);
    }
  }, [
    activeProjectId,
    bgmUrl,
    projects.length,
    restoreProjectMediaFromDb,
    startupPickerMode,
    video01Url,
  ]);

  const handleSwitchProject = useCallback(
    (projectId: string) => {
      const target = projects.find((p) => p.id === projectId);
      if (!target) return;
      pausePlayback();
      const normalized = normalizeProjectConfig(target.config);
      const sanitized = sanitizeAllLyricLaneCollisions(normalized.lyrics, {
        compactEmptyLanes: true,
        minLaneCount: normalized.lyrics.length > 0 ? 1 : 0,
      });
      const cleanCfg: ProjectConfig = {
        ...normalized,
        lyricLaneCount: sanitized.laneCount,
        lyrics: sanitized.lyrics,
      };
      setActiveProjectId(target.id);
      setConfig(cleanCfg);
      saveProjectsToStorage(projects, target.id);
      resetHistoryStacks();
      setCurrentTime(0);
      setCropWorkspaceTarget(null);
      setActiveMainTab('workspace');
      setSelectedLayerIndex(null);
      setSelectedItem({ kind: 'none' });
      setSelectedSegmentIds([]);
      setShowStartupPicker(false);
      void restoreProjectMediaFromDb(target.id);
    },
    [pausePlayback, projects, resetHistoryStacks, restoreProjectMediaFromDb]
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
        updateConfig((prev) => ({ ...prev, projectName: nextName }));
      }
    },
    [activeProjectId, updateConfig]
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
      resetHistoryStacks();
      saveProjectsToStorage(next, dup.id);
      void (async () => {
        await copyProjectMedia(projectId, dup.id);
        await restoreProjectMediaFromDb(dup.id);
      })();
    },
    [projects, resetHistoryStacks, restoreProjectMediaFromDb]
  );

  const handleDeleteProject = useCallback(
    (projectId: string) => {
      if (projects.length <= 1) return;
      const remaining = projects.filter((p) => p.id !== projectId);
      setProjects(remaining);
      void deleteAllProjectMedia(projectId).then(() => refreshSavedMediaIndex());

      if (activeProjectId === projectId) {
        const fallback = remaining[0];
        setActiveProjectId(fallback.id);
        setConfig(fallback.config);
        resetHistoryStacks();
        saveProjectsToStorage(remaining, fallback.id);
        void restoreProjectMediaFromDb(fallback.id);
      } else {
        saveProjectsToStorage(remaining, activeProjectId);
      }
    },
    [activeProjectId, projects, refreshSavedMediaIndex, resetHistoryStacks, restoreProjectMediaFromDb]
  );

  // ================= CUSTOM FONT UPLOAD (.TTF / .OTF) =================
  const handleUploadCustomFont = useCallback(
    async (file: File): Promise<string | null> => {
      const extMatch = file.name.toLowerCase().match(/\.(ttf|otf)$/);
      if (!extMatch) {
        alert('Vui lòng chọn tệp phông chữ định dạng .ttf hoặc .otf.');
        return null;
      }
      const format = extMatch[1] as 'ttf' | 'otf';
      const rawDisplayName = file.name
        .replace(/\.(ttf|otf)$/i, '')
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const displayName = rawDisplayName || 'Custom Font';
      const id = `font-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const family = `VibeFont_${id.replace(/[^a-z0-9]/gi, '_')}`;
      const fileName = `${id}.${format}`;

      const asset: CustomFontAsset = {
        id,
        family,
        displayName,
        fileName,
        format,
      };

      const normalizedFile = new File([file], fileName, {
        type: format === 'otf' ? 'font/otf' : 'font/ttf',
      });

      await saveProjectCustomFont(activeProjectId, asset, normalizedFile);
      customFontFilesRef.current.set(fileName, normalizedFile);

      updateConfig((prev) => ({
        ...prev,
        customFonts: [...(prev.customFonts ?? []), asset],
      }));
      setMediaFrameTick((n) => n + 1);
      return asset.family;
    },
    [activeProjectId, updateConfig]
  );

  // ================= 1-CLICK BACKGROUND AUTO-UPLOAD EXPORT ENGINE =================
  const safeParseApiJson = async <T extends { ok?: boolean; error?: string }>(
    res: Response
  ): Promise<T> => {
    const rawText = await res.text();
    try {
      return JSON.parse(rawText) as T;
    } catch {
      return {
        ok: false,
        error: `Máy chủ trả về HTTP ${res.status}. Kiểm tra lại GITHUB_TOKEN trên Vercel.`,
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
          failedStep?: string | null;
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
            const exactFailMsg = data.run.failedStep
              ? `Xuất video thất bại tại bước "${data.run.failedStep}" (${data.run.conclusion || 'failure'}).`
              : `Xuất video thất bại (${data.run.conclusion || 'error'}). Bấm Xem tiến trình để đọc log.`;
            return {
              ...j,
              phase: ok ? 'completed' : 'failed',
              stepDetail: ok
                ? 'Đã xuất xong! Nhấn Tải MP4 để lưu về máy.'
                : exactFailMsg,
              runHtmlUrl: data.run.htmlUrl,
              renderedMp4Url: data.renderedMp4Url ?? j.renderedMp4Url,
              releaseAssets: data.releaseAssets ?? j.releaseAssets,
              error: ok ? undefined : exactFailMsg,
            };
          }

          return {
            ...j,
            phase: data.run.status === 'in_progress' ? 'in_progress' : 'queued',
            stepDetail:
              data.run.status === 'in_progress'
                ? 'Đang xuất video chất lượng cao...'
                : 'Đang xếp hàng xử lý video...',
            runHtmlUrl: data.run.htmlUrl,
            releaseAssets: data.releaseAssets ?? j.releaseAssets,
          };
        })
      );
    } catch {
      // silent retry
    }
  }, []);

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
      const fontAssets = projectSnapshot.customFonts ?? [];

      const areSameMediaFiles = (a: File | null, b: File | null): boolean => {
        if (!a || !b) return false;
        if (a === b) return true;
        return a.size === b.size && a.name === b.name && a.lastModified === b.lastModified;
      };

      const normalizeExportUploadFile = (
        rawFile: File,
        canonicalName: 'video01.mp4' | 'video02.mp4' | 'bgm.mp3',
        slot: 'video01' | 'video02' | 'bgm'
      ): File => {
        const rawType = (rawFile.type || '').trim().toLowerCase();
        const fallbackType = slot === 'bgm' ? 'audio/mpeg' : 'video/mp4';
        const validPrefix = slot === 'bgm' ? /^(audio|video)\// : /^video\//;
        const safeType = validPrefix.test(rawType) ? rawType : fallbackType;
        return new File([rawFile], canonicalName, {
          type: safeType,
          lastModified: rawFile.lastModified || Date.now(),
        });
      };

      const isHttpUrl = (u?: string): u is string =>
        Boolean(u && /^https?:\/\/\S+/i.test(u.trim()));

      const newJob: BackgroundExportJob = {
        id: localJobId,
        jobTag: '',
        projectId: activeProjectId,
        projectName: projectSnapshot.projectName || 'Dự án Vibe',
        resolution: projectSnapshot.render.resolution,
        fps: projectSnapshot.render.fps,
        phase: 'creating-release',
        stepDetail: 'Đang chuẩn bị & kiểm tra tệp nguồn...',
        createdAt: Date.now(),
      };

      setExportJobs((prev) => [newJob, ...prev]);

      void (async () => {
        try {
          let v1File = video01FileRef.current;
          let v2File = video02FileRef.current;
          let bgmFile = bgmFileRef.current;

          // Recover media blobs & custom fonts from IndexedDB if refs have not finished hydrating yet
          if (!v1File || !bgmFile) {
            try {
              const dbMedia = await loadProjectMedia(activeProjectId);
              if (!v1File && dbMedia.video01) v1File = dbMedia.video01;
              if (!v2File && dbMedia.video02) v2File = dbMedia.video02;
              if (!bgmFile && dbMedia.bgm) bgmFile = dbMedia.bgm;
            } catch {
              // ignore IndexedDB error and let strict pending check catch missing slots
            }
          }
          if (fontAssets.length > 0 && customFontFilesRef.current.size < fontAssets.length) {
            try {
              const dbFonts = await loadProjectCustomFonts(activeProjectId);
              for (const item of dbFonts) {
                if (!customFontFilesRef.current.has(item.asset.fileName)) {
                  customFontFilesRef.current.set(item.asset.fileName, item.file);
                }
              }
            } catch {
              // non-fatal font recovery
            }
          }

          const urls = {
            video01Url: isHttpUrl(payload.manualUrls?.video01Url)
              ? payload.manualUrls!.video01Url!.trim()
              : undefined,
            video02Url: isHttpUrl(payload.manualUrls?.video02Url)
              ? payload.manualUrls!.video02Url!.trim()
              : undefined,
            bgmUrl: isHttpUrl(payload.manualUrls?.bgmUrl)
              ? payload.manualUrls!.bgmUrl!.trim()
              : undefined,
          };

          const video02Separate = urls.video02Url
            ? urls.video02Url !== urls.video01Url
            : Boolean(v2File && (!v1File || !areSameMediaFiles(v1File, v2File)));

          // Normalize canonical filenames in project.json (zero spaces like "video 1.mp4")
          projectSnapshot.video01.fileName = 'video01.mp4';
          projectSnapshot.video02.fileName = video02Separate ? 'video02.mp4' : 'video01.mp4';
          projectSnapshot.bgm.fileName = 'bgm.mp3';

          const hasAllRequiredManualUrls = Boolean(
            urls.video01Url &&
              urls.bgmUrl &&
              (!video02Separate || urls.video02Url)
          );

          // Step 1: Create job Release & upload project.json
          const relRes = await fetch('/api/github/trigger', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: hasAllRequiredManualUrls && fontAssets.length === 0 ? 'one-click' : 'create-release',
              project: projectSnapshot,
              video01Url: urls.video01Url,
              video02Url: urls.video02Url || (hasAllRequiredManualUrls ? urls.video01Url : undefined),
              bgmUrl: urls.bgmUrl,
              video02Separate,
              resolution: projectSnapshot.render.resolution,
              fps: String(projectSnapshot.render.fps),
            }),
          });

          const relJson = await safeParseApiJson<{
            ok: boolean;
            error?: string;
            jobTag?: string;
            releaseId?: number;
            releaseHtmlUrl?: string;
            editReleaseUrl?: string;
          }>(relRes);

          if (!relJson.ok || !relJson.jobTag || !relJson.releaseId) {
            setExportJobs((prev) =>
              prev.map((j) =>
                j.id === localJobId
                  ? {
                      ...j,
                      phase: 'failed',
                      stepDetail: 'Không thể khởi tạo GitHub Release & project.json.',
                      error: relJson.error || 'Lỗi khởi tạo Release.',
                    }
                  : j
              )
            );
            return;
          }

          const jobTag = relJson.jobTag;
          const releaseId = relJson.releaseId;

          // Upload any project custom fonts (.ttf / .otf) to the Release so 4K Skia loads them identically
          if (fontAssets.length > 0) {
            for (const fontAsset of fontAssets) {
              const fontFile = customFontFilesRef.current.get(fontAsset.fileName);
              if (fontFile && fontFile.size <= MAX_SERVERLESS_UPLOAD_BYTES) {
                try {
                  await fetch(
                    `/api/github/upload-asset?releaseId=${encodeURIComponent(
                      String(releaseId)
                    )}&fileName=${encodeURIComponent(fontAsset.fileName)}`,
                    {
                      method: 'POST',
                      headers: {
                        'Content-Type': fontFile.type || 'application/octet-stream',
                      },
                      body: fontFile,
                    }
                  );
                } catch {
                  // non-fatal fallback if font upload fails
                }
              }
            }
          }

          if (hasAllRequiredManualUrls && fontAssets.length === 0) {
            setExportJobs((prev) =>
              prev.map((j) =>
                j.id === localJobId
                  ? {
                      ...j,
                      jobTag,
                      releaseId,
                      video02Separate,
                      releaseHtmlUrl: relJson.releaseHtmlUrl,
                      editReleaseUrl: relJson.editReleaseUrl || relJson.releaseHtmlUrl,
                      resolvedMediaUrls: {
                        video01Url: urls.video01Url,
                        video02Url: urls.video02Url || urls.video01Url,
                        bgmUrl: urls.bgmUrl,
                      },
                      phase: 'queued',
                      stepDetail: 'Đã xếp hàng xử lý video...',
                    }
                  : j
              )
            );
            void pollSingleExportJob(localJobId, jobTag);
            return;
          }

          // Step 2: Upload & strictly verify every required media slot before workflow_dispatch
          const uploads: Array<{
            slot: 'video01' | 'video02' | 'bgm';
            label: string;
            fileName: 'video01.mp4' | 'video02.mp4' | 'bgm.mp3';
            file: File | null;
            url?: string;
          }> = [
            {
              slot: 'video01',
              label: 'Video 01',
              fileName: 'video01.mp4',
              file: v1File,
              url: urls.video01Url,
            },
            ...(video02Separate
              ? [
                  {
                    slot: 'video02' as const,
                    label: 'Video 02',
                    fileName: 'video02.mp4' as const,
                    file: v2File,
                    url: urls.video02Url,
                  },
                ]
              : []),
            {
              slot: 'bgm',
              label: 'BGM',
              fileName: 'bgm.mp3',
              file: bgmFile,
              url: urls.bgmUrl,
            },
          ];

          const resolvedUrls: { video01Url?: string; video02Url?: string; bgmUrl?: string } = {
            video01Url: urls.video01Url,
            video02Url: urls.video02Url,
            bgmUrl: urls.bgmUrl,
          };
          const uploadedToRelease = new Set<'video01' | 'video02' | 'bgm'>();

          const hasLargeLocalFile = uploads.some(
            (u) => !u.url && u.file && u.file.size > MAX_SERVERLESS_UPLOAD_BYTES
          );

          let blobUploadAvailable = false;
          if (hasLargeLocalFile) {
            try {
              const probeRes = await fetch('/api/blob/upload', { cache: 'no-store' });
              const probeJson = (await probeRes.json()) as { configured?: boolean };
              blobUploadAvailable = Boolean(probeJson.configured);
            } catch {
              blobUploadAvailable = false;
            }
          }

          const pendingAssets: NonNullable<BackgroundExportJob['pendingAssetFiles']> = [];

          const tryVercelBlobUpload = async (
            slot: 'video01' | 'video02' | 'bgm',
            label: string,
            canonicalName: 'video01.mp4' | 'video02.mp4' | 'bgm.mp3',
            normalizedFile: File,
            fileSizeMb: number
          ): Promise<string | null> => {
            setExportJobs((prev) =>
              prev.map((j) =>
                j.id === localJobId
                  ? {
                      ...j,
                      jobTag,
                      releaseId,
                      video02Separate,
                      releaseHtmlUrl: relJson.releaseHtmlUrl,
                      editReleaseUrl: relJson.editReleaseUrl || relJson.releaseHtmlUrl,
                      phase: 'uploading-media',
                      stepDetail: `Đang tải thẳng ${label} (${fileSizeMb} MB) lên Cloud...`,
                    }
                  : j
              )
            );
            const blobRes = await uploadToVercelBlob(
              `vibe-jobs/${jobTag}/${canonicalName}`,
              normalizedFile,
              {
                access: 'public',
                handleUploadUrl: '/api/blob/upload',
                multipart: true,
              }
            );
            return isHttpUrl(blobRes?.url) ? blobRes.url.trim() : null;
          };

          for (const item of uploads) {
            if (isHttpUrl(item.url)) continue;

            if (!item.file || item.file.size === 0) {
              pendingAssets.push({
                slot: item.slot,
                label: item.label,
                requiredFileName: item.fileName,
                reason: 'missing',
                detail: `Chưa có tệp ${item.label} trong dự án (cần chọn tệp hoặc đính kèm ${item.fileName}).`,
              });
              continue;
            }

            const normalizedFile = normalizeExportUploadFile(
              item.file,
              item.fileName,
              item.slot
            );
            const fileSizeMb = Number((normalizedFile.size / (1024 * 1024)).toFixed(1));

            if (normalizedFile.size > MAX_SERVERLESS_UPLOAD_BYTES) {
              if (!blobUploadAvailable) {
                pendingAssets.push({
                  slot: item.slot,
                  label: item.label,
                  requiredFileName: item.fileName,
                  sizeMb: fileSizeMb,
                  reason: 'too-large',
                  detail: `${item.label} (${fileSizeMb} MB > 4 MB) — cần đính kèm lên GitHub Release.`,
                });
                continue;
              }

              try {
                const cloudUrl = await tryVercelBlobUpload(
                  item.slot,
                  item.label,
                  item.fileName,
                  normalizedFile,
                  fileSizeMb
                );
                if (cloudUrl) {
                  if (item.slot === 'video01') resolvedUrls.video01Url = cloudUrl;
                  if (item.slot === 'video02') resolvedUrls.video02Url = cloudUrl;
                  if (item.slot === 'bgm') resolvedUrls.bgmUrl = cloudUrl;
                  continue;
                }
                pendingAssets.push({
                  slot: item.slot,
                  label: item.label,
                  requiredFileName: item.fileName,
                  sizeMb: fileSizeMb,
                  reason: 'upload-failed',
                  detail: `Tải ${item.fileName} lên Vercel Blob không trả về URL hợp lệ.`,
                });
                continue;
              } catch (blobErr) {
                pendingAssets.push({
                  slot: item.slot,
                  label: item.label,
                  requiredFileName: item.fileName,
                  sizeMb: fileSizeMb,
                  reason: 'upload-failed',
                  detail:
                    blobErr instanceof Error
                      ? `Vercel Blob lỗi: ${blobErr.message}`
                      : `Tải ${item.fileName} lên Vercel Blob thất bại.`,
                });
                continue;
              }
            }

            setExportJobs((prev) =>
              prev.map((j) =>
                j.id === localJobId
                  ? {
                      ...j,
                      jobTag,
                      releaseId,
                      video02Separate,
                      releaseHtmlUrl: relJson.releaseHtmlUrl,
                      editReleaseUrl: relJson.editReleaseUrl || relJson.releaseHtmlUrl,
                      phase: 'uploading-media',
                      stepDetail: `Đang tự động tải ${item.label} (${fileSizeMb} MB)...`,
                    }
                  : j
              )
            );

            const upRes = await fetch(
              `/api/github/upload-asset?releaseId=${encodeURIComponent(
                String(releaseId)
              )}&fileName=${encodeURIComponent(item.fileName)}`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': normalizedFile.type || 'application/octet-stream',
                },
                body: normalizedFile,
              }
            );

            if (upRes.status === 413) {
              // If near 4MB boundary hit serverless limit, try Vercel Blob before falling back to manual attach
              if (blobUploadAvailable) {
                try {
                  const cloudUrl = await tryVercelBlobUpload(
                    item.slot,
                    item.label,
                    item.fileName,
                    normalizedFile,
                    fileSizeMb
                  );
                  if (cloudUrl) {
                    if (item.slot === 'video01') resolvedUrls.video01Url = cloudUrl;
                    if (item.slot === 'video02') resolvedUrls.video02Url = cloudUrl;
                    if (item.slot === 'bgm') resolvedUrls.bgmUrl = cloudUrl;
                    continue;
                  }
                } catch {
                  // fall through to pendingAssets
                }
              }
              pendingAssets.push({
                slot: item.slot,
                label: item.label,
                requiredFileName: item.fileName,
                sizeMb: fileSizeMb,
                reason: 'too-large',
                detail: `${item.label} (${fileSizeMb} MB) vượt giới hạn 4 MB serverless.`,
              });
              continue;
            }

            const upJson = await safeParseApiJson<{
              ok: boolean;
              size?: number;
              error?: string;
            }>(upRes);
            if (!upJson.ok || (typeof upJson.size === 'number' && upJson.size <= 0)) {
              pendingAssets.push({
                slot: item.slot,
                label: item.label,
                requiredFileName: item.fileName,
                sizeMb: fileSizeMb,
                reason: 'upload-failed',
                detail: upJson.error || `Tải ${item.fileName} lên GitHub Release thất bại.`,
              });
              continue;
            }

            uploadedToRelease.add(item.slot);
          }

          // When Video 02 is shared with Video 01 and Video 01 uploaded to Vercel Blob, mirror URL cleanly
          if (!video02Separate && isHttpUrl(resolvedUrls.video01Url) && !resolvedUrls.video02Url) {
            resolvedUrls.video02Url = resolvedUrls.video01Url;
          }

          // Strict Pre-Dispatch Verification Gate: NEVER trigger GitHub Actions if ANY required asset is unverified!
          const v1Verified = isHttpUrl(resolvedUrls.video01Url) || uploadedToRelease.has('video01');
          const v2Verified =
            !video02Separate ||
            isHttpUrl(resolvedUrls.video02Url) ||
            uploadedToRelease.has('video02');
          const bgmVerified = isHttpUrl(resolvedUrls.bgmUrl) || uploadedToRelease.has('bgm');

          if (!v1Verified && !pendingAssets.some((p) => p.slot === 'video01')) {
            pendingAssets.push({
              slot: 'video01',
              label: 'Video 01',
              requiredFileName: 'video01.mp4',
              reason: 'missing',
              detail: 'Chưa xác thực được video01.mp4.',
            });
          }
          if (!v2Verified && !pendingAssets.some((p) => p.slot === 'video02')) {
            pendingAssets.push({
              slot: 'video02',
              label: 'Video 02',
              requiredFileName: 'video02.mp4',
              reason: 'missing',
              detail: 'Chưa xác thực được video02.mp4.',
            });
          }
          if (!bgmVerified && !pendingAssets.some((p) => p.slot === 'bgm')) {
            pendingAssets.push({
              slot: 'bgm',
              label: 'BGM',
              requiredFileName: 'bgm.mp3',
              reason: 'missing',
              detail: 'Chưa xác thực được bgm.mp3.',
            });
          }

          if (pendingAssets.length > 0 || !v1Verified || !v2Verified || !bgmVerified) {
            const missingNames = pendingAssets.map((p) => p.requiredFileName).join(', ');
            const firstFailureDetail = pendingAssets.find(
              (p) => p.reason === 'upload-failed' && p.detail
            )?.detail;
            setExportJobs((prev) =>
              prev.map((j) =>
                j.id === localJobId
                  ? {
                      ...j,
                      jobTag,
                      releaseId,
                      video02Separate,
                      releaseHtmlUrl: relJson.releaseHtmlUrl,
                      editReleaseUrl: relJson.editReleaseUrl || relJson.releaseHtmlUrl,
                      pendingAssetFiles: pendingAssets,
                      resolvedMediaUrls: resolvedUrls,
                      phase: 'awaiting-assets',
                      stepDetail: firstFailureDetail
                        ? `${firstFailureDetail} — Đính kèm ${missingNames} lên GitHub Release rồi bấm Chạy Render.`
                        : `Tạm dừng chờ đính kèm ${missingNames} lên GitHub Release rồi bấm Chạy Render.`,
                    }
                  : j
              )
            );
            return;
          }

          // Step 3: All assets strictly verified -> dispatch render-4k.yml workflow!
          setExportJobs((prev) =>
            prev.map((j) =>
              j.id === localJobId
                ? {
                    ...j,
                    jobTag,
                    releaseId,
                    video02Separate,
                    releaseHtmlUrl: relJson.releaseHtmlUrl,
                    editReleaseUrl: relJson.editReleaseUrl || relJson.releaseHtmlUrl,
                    resolvedMediaUrls: resolvedUrls,
                    phase: 'dispatching',
                    stepDetail: 'Đã đủ tệp nguồn — đang kích hoạt Render 4K...',
                  }
                : j
            )
          );

          const dispRes = await fetch('/api/github/trigger', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'dispatch',
              jobTag,
              video01Url: resolvedUrls.video01Url,
              video02Url: resolvedUrls.video02Url,
              bgmUrl: resolvedUrls.bgmUrl,
              video02Separate,
              resolution: projectSnapshot.render.resolution,
              fps: String(projectSnapshot.render.fps),
            }),
          });
          const dispJson = await safeParseApiJson<{
            ok: boolean;
            error?: string;
            awaitingAssets?: boolean;
            missingFiles?: Array<{
              slot: 'video01' | 'video02' | 'bgm';
              label: string;
              requiredFileName: string;
            }>;
          }>(dispRes);
          if (!dispJson.ok) {
            if (dispJson.awaitingAssets) {
              setExportJobs((prev) =>
                prev.map((j) =>
                  j.id === localJobId
                    ? {
                        ...j,
                        phase: 'awaiting-assets',
                        pendingAssetFiles:
                          dispJson.missingFiles?.map((m) => ({
                            ...m,
                            reason: 'missing' as const,
                          })) ?? j.pendingAssetFiles,
                        stepDetail:
                          dispJson.error ||
                          'Chưa tìm thấy đủ tệp trên GitHub Release. Hãy đính kèm và bấm Update release.',
                        error: undefined,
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
                      phase: 'failed',
                      stepDetail: 'Không thể khởi chạy tiến trình xuất.',
                      error: dispJson.error || 'Lỗi khởi chạy.',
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
                    phase: 'queued',
                    stepDetail: 'Đang xếp hàng xử lý video...',
                  }
                : j
            )
          );
          void pollSingleExportJob(localJobId, jobTag);
        } catch (err) {
          setExportJobs((prev) =>
            prev.map((j) =>
              j.id === localJobId
                ? {
                    ...j,
                    phase: 'failed',
                    stepDetail: 'Lỗi kết nối.',
                    error: err instanceof Error ? err.message : 'Lỗi kết nối mạng.',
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
                stepDetail: 'Đang kiểm tra tệp trên GitHub Release...',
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
            video01Url: target.resolvedMediaUrls?.video01Url,
            video02Url: target.resolvedMediaUrls?.video02Url,
            bgmUrl: target.resolvedMediaUrls?.bgmUrl,
            video02Separate: Boolean(target.video02Separate),
            resolution: target.resolution,
            fps: String(target.fps),
          }),
        });
        const json = await safeParseApiJson<{
          ok: boolean;
          error?: string;
          awaitingAssets?: boolean;
          missingFiles?: Array<{
            slot: 'video01' | 'video02' | 'bgm';
            label: string;
            requiredFileName: string;
          }>;
        }>(res);
        if (!json.ok) {
          if (json.awaitingAssets) {
            setExportJobs((prev) =>
              prev.map((j) =>
                j.id === jobId
                  ? {
                      ...j,
                      phase: 'awaiting-assets',
                      pendingAssetFiles:
                        json.missingFiles && json.missingFiles.length > 0
                          ? json.missingFiles.map((m) => ({
                              ...m,
                              reason: 'missing' as const,
                              detail: `Chưa thấy ${m.requiredFileName} trên Release (nhớ bấm Update release sau khi đính kèm).`,
                            }))
                          : j.pendingAssetFiles,
                      stepDetail:
                        json.error ||
                        'Chưa thấy đủ tệp trên GitHub Release. Vui lòng đính kèm và bấm Update release.',
                      error: undefined,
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
                    phase: 'failed',
                    stepDetail: 'Không thể khởi chạy.',
                    error: json.error || 'Lỗi kích hoạt.',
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
                  pendingAssetFiles: [],
                  phase: 'queued',
                  stepDetail: 'Đã xác thực đủ tệp — đang xếp hàng xử lý video...',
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

  // ================= MEDIA UPLOADS (BGM ACCEPTS .MP4/.MOV/.WEBM -> AUTO-EXTRACTS .MP3) =================
  const handleUploadBgm = async (file: File) => {
    if (!isAcceptedBgmSourceFile(file)) {
      alert('Vui lòng chọn tệp âm thanh hoặc video (.mp3, .wav, .m4a, .mp4).');
      return;
    }

    pausePlayback();
    setBgmExtractingStatus('Đang xử lý âm thanh...');

    try {
      const prepared = await prepareUploadedBgmFile(file, {
        barCount: 320,
        onStatus: setBgmExtractingStatus,
      });

      bgmFileRef.current = prepared.audioFile;
      const nextUrl = URL.createObjectURL(prepared.audioFile);
      setSlotObjectUrl('bgm', nextUrl);
      setWaveformPeaks(prepared.peaks);

      void saveProjectMedia(
        activeProjectId,
        'bgm',
        prepared.audioFile,
        prepared.audioFile.name
      ).then(() => refreshSavedMediaIndex());

      const parsedHeader = parseEditorialHeaderFromFilename(file.name);

      updateConfig((prev) => ({
        ...prev,
        bgm: {
          ...prev.bgm,
          fileName: prepared.audioFile.name,
          duration: prepared.duration,
          trimStart: 0,
          trimEnd: prepared.duration,
        },
        header: {
          ...prev.header,
          songTitle: parsedHeader.songTitle || prev.header.songTitle,
          subtitle: parsedHeader.subtitle,
        },
      }));
      setMediaStatus((s) => ({ ...s, bgmLoaded: true, isSyntheticDemo: false }));
      handleSelectItem({ kind: 'bgm' });
      setCurrentTime(0);
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : 'Không thể đọc hoặc tách âm thanh từ tệp này.'
      );
    } finally {
      setBgmExtractingStatus(null);
    }
  };

  const handleUploadVideo01 = (file: File) => {
    pausePlayback();
    video01FileRef.current = file;
    const nextUrl = URL.createObjectURL(file);
    setSlotObjectUrl('video01', nextUrl);

    void saveProjectMedia(activeProjectId, 'video01', file, file.name).then(() =>
      refreshSavedMediaIndex()
    );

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
        const mirroredV2 = mirrorCropBetweenSources(centered, vw, vh, v2Sw, v2Sh);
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
            crop: mirroredV2,
          },
          activeBar: {
            ...prev.activeBar,
            yNormalized: MUSIC_BAR_ROW_TOP_NORM,
            alignmentConfirmed: false,
          },
        };
      });
      setMediaStatus((s) => ({ ...s, video01Loaded: true, isSyntheticDemo: false }));
      handleSelectItem({ kind: 'video01' });
    };
  };

  const handleUploadVideo02 = (file: File) => {
    pausePlayback();
    video02FileRef.current = file;
    const nextUrl = URL.createObjectURL(file);
    setSlotObjectUrl('video02', nextUrl);

    void saveProjectMedia(activeProjectId, 'video02', file, file.name).then(() =>
      refreshSavedMediaIndex()
    );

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
        const mirroredV2 = mirrorCropBetweenSources(
          prev.video01.crop,
          sw1,
          sh1,
          vw,
          vh
        );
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
            crop: mirroredV2,
          },
          activeBar: {
            ...prev.activeBar,
            yNormalized: MUSIC_BAR_ROW_TOP_NORM,
            video2StartTime: 0,
            alignmentConfirmed: false,
          },
        };
      });
      setMediaStatus((s) => ({ ...s, video02Loaded: true, isSyntheticDemo: false }));
      handleSelectItem({ kind: 'video02' });
    };
  };

  const handleLoadSyntheticDemo = async () => {
    pausePlayback();
    revokeAndClearActiveMedia();

    const defaultCfg = createDefaultProjectConfig(
      config.projectName || 'Thành Đô - Vibe Cut'
    );
    const demoCfg: ProjectConfig = {
      ...defaultCfg,
      lyrics: [],
      lyricLaneCount: 0,
      header: {
        ...defaultCfg.header,
        enabled: true,
        songTitle: 'THÀNH ĐÔ',
        subtitle: 'duyviet x hanhan remix',
        artistName: 'GURBANE',
        flankingDashes: true,
        showStar: true,
      },
    };
    setConfig(demoCfg);
    resetHistoryStacks();

    const wavBlob = createSyntheticDemoBgmWavBlob(18);
    const nextBgmUrl = URL.createObjectURL(wavBlob);
    setSlotObjectUrl('bgm', nextBgmUrl);
    const decoded = await extractAudioWaveform(wavBlob, 320);
    setWaveformPeaks(decoded.peaks);

    setMediaStatus({
      bgmLoaded: false,
      video01Loaded: false,
      video02Loaded: false,
      isSyntheticDemo: true,
    });
    setCropWorkspaceTarget(null);
    setActiveMainTab('workspace');
    setLeftTab('media');
    setCurrentTime(4.4);
    setSelectedSegmentIds([]);
    setSelectedItem({ kind: 'none' });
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
        const norm = normalizeProjectConfig(parsed);
        const sanitized = sanitizeAllLyricLaneCollisions(norm.lyrics, {
          compactEmptyLanes: true,
        });
        updateConfig(() => ({
          ...norm,
          lyricLaneCount: sanitized.laneCount,
          lyrics: sanitized.lyrics,
        }));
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
      j.phase === 'uploading-media' ||
      j.phase === 'dispatching' ||
      j.phase === 'queued' ||
      j.phase === 'in_progress'
  ).length;

  const mediaSources = {
    video01El: video01Ref.current,
    video02El: video02Ref.current,
    hasVideo01: mediaStatus.video01Loaded,
    hasVideo02: mediaStatus.video02Loaded,
  };

  const leftPanelEl = (
    <LeftPanel
      config={config}
      activeTab={leftTab}
      onTabChange={setLeftTab}
      mediaStatus={mediaStatus}
      bgmExtractingStatus={bgmExtractingStatus}
      selectedItem={selectedItem}
      selectedSegmentIds={selectedSegmentIds}
      currentTime={currentTime}
      onSelectItem={handleSelectItem}
      onToggleSelectSegment={handleToggleSelectSegment}
      onOpenCropWorkspace={(target) => openCropSettings(target)}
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
      onAddPersistentLane={handleAddLane}
      onUpdateConfig={updateConfig}
    />
  );

  const rightInspectorEl = (
    <RightInspector
      config={config}
      mediaStatus={mediaStatus}
      selectedItem={selectedItem}
      selectedSegmentIds={selectedSegmentIds}
      currentTime={currentTime}
      programDuration={programDuration}
      onOpenCropWorkspace={(target) => openCropSettings(target)}
      onDeleteSelected={handleDeleteSelected}
      onSelectItem={handleSelectItem}
      onOpenTapSync={() => {
        pausePlayback();
        setIsTapSyncOpen(true);
      }}
      onUploadBgm={(f) => void handleUploadBgm(f)}
      onUploadVideo01={handleUploadVideo01}
      onUploadVideo02={handleUploadVideo02}
      onUploadCustomFont={handleUploadCustomFont}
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
      selectedSegmentIds={selectedSegmentIds}
      selectedLayerIndex={selectedLayerIndex}
      spawnOrigins={spawnOrigins}
      onClearSpawnOrigins={() => setSpawnOrigins([])}
      onSelectItem={handleSelectItem}
      onToggleSelectSegment={handleToggleSelectSegment}
      onRevealTextInspector={() => revealRightInspectorForText()}
      onSelectLayer={handleSelectLayer}
      onClearSelection={handleClearSelection}
      onDeleteSelected={handleDeleteSelected}
      onReorderLayer={handleReorderLayer}
      onDeleteLayer={handleDeleteLayer}
      onSeek={seekTo}
      onSplitAtPlayhead={handleSplitAtPlayhead}
      onTrimLeftAtPlayhead={handleTrimLeftAtPlayhead}
      onTrimRightAtPlayhead={handleTrimRightAtPlayhead}
      onCopySelected={handleCopySelected}
      onPasteAtPlayhead={handlePasteAtPlayhead}
      onDuplicateSelected={handleDuplicateSelected}
      onAddLane={handleAddLane}
      onAddFirstLyric={handleAddFirstLyric}
      onRegisterFitZoomHandler={(fn) => {
        fitZoomHandlerRef.current = fn;
      }}
      onUpdateConfig={updateConfig}
    />
  );

  return (
    <div className="w-screen h-screen bg-studio-bg text-slate-100 flex flex-col overflow-hidden relative">
      {/* Hidden synchronized HTML5 Media Elements */}
      <audio
        ref={bgmAudioRef}
        src={bgmUrl ?? undefined}
        muted={isPreviewMuted}
        preload="auto"
      />
      <video
        ref={video01Ref}
        src={video01Url ?? undefined}
        muted
        playsInline
        preload="auto"
        onLoadedData={() => setMediaFrameTick((n) => n + 1)}
        onSeeked={() => setMediaFrameTick((n) => n + 1)}
        className="hidden"
      />
      <video
        ref={video02Ref}
        src={video02Url ?? undefined}
        muted
        playsInline
        preload="auto"
        onLoadedData={() => setMediaFrameTick((n) => n + 1)}
        onSeeked={() => setMediaFrameTick((n) => n + 1)}
        className="hidden"
      />

      {/* 1. Unified 48px macOS-Style TopBar */}
      <TopBar
        config={config}
        projectCount={projects.length}
        activeExportCount={activeExportCount}
        activeMainTab={activeMainTab}
        canUndo={historyCounts.undo > 0}
        canRedo={historyCounts.redo > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onMainTabChange={handleMainTabChange}
        onOpenProjectDrawer={() => setIsProjectDrawerOpen(true)}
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
        <div className="hidden xl:flex h-full shrink-0">{leftPanelEl}</div>

        {tabletLeftOpen && (
          <div
            className="hidden md:flex xl:hidden fixed inset-x-0 top-12 bottom-0 z-30 bg-black/60 backdrop-blur-sm"
            onClick={() => setTabletLeftOpen(false)}
          >
            <div className="w-[300px] h-full shadow-apple-sheet" onClick={(e) => e.stopPropagation()}>
              {leftPanelEl}
            </div>
          </div>
        )}

        {/* Single Main Preview Canvas */}
        <div className="shrink-0 md:flex-1 md:min-w-0 md:h-full flex flex-col overflow-hidden">
          <CenterPlayer
            config={config}
            currentTime={currentTime}
            programDuration={programDuration}
            isPlaying={isPlaying}
            isMuted={isPreviewMuted}
            isFullscreen={isFullscreen}
            selectedItem={selectedItem}
            mediaFrameTick={mediaFrameTick}
            mediaSources={mediaSources}
            onFullscreenChange={setIsFullscreen}
            onRegisterFullscreenController={(ctrl) => {
              fullscreenControllerRef.current = ctrl;
            }}
            onSelectItem={handleSelectItem}
            onTogglePlay={togglePlay}
            onToggleMute={() => setIsPreviewMuted((v) => !v)}
            onSeek={seekTo}
            onStepFrame={stepFrame}
            onOpenCropWorkspace={(target) => openCropSettings(target)}
            onUpdateConfig={updateConfig}
          />
        </div>

        <div className="hidden lg:flex h-full shrink-0">{rightInspectorEl}</div>

        {tabletRightOpen && (
          <div
            className="hidden md:flex lg:hidden fixed inset-x-0 top-12 bottom-0 z-30 bg-black/60 backdrop-blur-sm justify-end"
            onClick={() => setTabletRightOpen(false)}
          >
            <div className="w-[340px] max-w-sm h-full shadow-apple-sheet" onClick={(e) => e.stopPropagation()}>
              {rightInspectorEl}
            </div>
          </div>
        )}

        {/* Mobile (< 768px) Touch-Friendly (>=40px) Tabbed Bottom Control Drawer */}
        <div className="flex md:hidden flex-1 min-h-0 flex-col overflow-hidden border-t border-white/[0.08]">
          <div className="h-11 bg-[#111114] border-b border-white/[0.08] grid grid-cols-3 p-1 gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setMobilePane('timeline')}
              className={`min-h-[36px] rounded-lg text-[12px] font-medium flex items-center justify-center gap-1.5 transition-all ${
                mobilePane === 'timeline'
                  ? 'bg-[#2C2C33] text-white shadow-apple-pill'
                  : 'text-white/55 hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Timeline</span>
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('left')}
              className={`min-h-[36px] rounded-lg text-[12px] font-medium flex items-center justify-center gap-1.5 transition-all ${
                mobilePane === 'left'
                  ? 'bg-[#2C2C33] text-white shadow-apple-pill'
                  : 'text-white/55 hover:text-white'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Media</span>
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('inspector')}
              className={`min-h-[36px] rounded-lg text-[12px] font-medium flex items-center justify-center gap-1.5 transition-all ${
                mobilePane === 'inspector'
                  ? 'bg-[#2C2C33] text-white shadow-apple-pill'
                  : 'text-white/55 hover:text-white'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Thuộc tính</span>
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
        savedMediaProjectIds={savedMediaProjectIds}
        onClose={() => setIsProjectDrawerOpen(false)}
        onCreateNewProject={handleCreateNewProject}
        onSwitchProject={handleSwitchProject}
        onRenameProject={handleRenameProject}
        onDuplicateProject={handleDuplicateProject}
        onDeleteProject={handleDeleteProject}
        onDownloadProjectJson={handleDownloadProjectJson}
        onImportProjectJson={(f) => void handleImportProjectJson(f)}
      />

      {/* 6. Dedicated Cài đặt (145:108 Crop + Row 2/5 Music Bar + Red Safety Lock + Scrubber) */}
      <CropViewportModal
        isOpen={cropWorkspaceTarget !== null}
        initialTarget={cropWorkspaceTarget ?? 'video01'}
        config={config}
        currentTime={currentTime}
        programDuration={programDuration}
        isPlaying={isPlaying}
        mediaFrameTick={mediaFrameTick}
        mediaSources={mediaSources}
        onTogglePlay={togglePlay}
        onSeek={seekTo}
        onClose={closeCropSettings}
        onUpdateConfig={updateConfig}
        onApply={(patch) => {
          updateConfig((prev) => ({
            ...prev,
            render: {
              ...prev.render,
              aspectRatioPreset: patch.aspectRatioPreset,
              ...(patch.aspectRatioPreset === 'custom' &&
              patch.customRatioWidth &&
              patch.customRatioHeight
                ? {
                    customRatioWidth: patch.customRatioWidth,
                    customRatioHeight: patch.customRatioHeight,
                  }
                : {}),
            },
            video01: { ...prev.video01, crop: patch.video01Crop },
            video02: { ...prev.video02, crop: patch.video02Crop },
            activeBar: {
              ...prev.activeBar,
              yNormalized: patch.yNormalized,
              video2OffsetX: patch.video2OffsetX,
              video2OffsetY: patch.video2OffsetY,
              alignmentConfirmed: true,
            },
          }));
        }}
      />

      {/* 7. Sub-Editor Modals */}
      <LyricTapSyncModal
        isOpen={isTapSyncOpen}
        config={config}
        bgmObjectUrl={bgmUrl}
        onClose={() => setIsTapSyncOpen(false)}
        onApplySegments={(segments) => {
          updateConfig((prev) => {
            const normalized = normalizeProjectConfig({
              ...prev,
              lyrics: segments,
            });
            const sanitized = sanitizeAllLyricLaneCollisions(normalized.lyrics, {
              compactEmptyLanes: true,
            });
            return {
              ...prev,
              lyricLaneCount: sanitized.laneCount,
              lyrics: sanitized.lyrics,
            };
          });
          if (segments[0]) {
            setSelectedSegmentIds([segments[0].id]);
            setSelectedItem({ kind: 'lyric', segmentId: segments[0].id });
          }
          setLeftTab('lyrics');
        }}
      />

      <ExportModal
        isOpen={isExportOpen}
        config={config}
        onClose={() => setIsExportOpen(false)}
        onDownloadProjectJson={handleDownloadProjectJson}
        onStartBackgroundExport={handleStartBackgroundExport}
        onUpdateConfig={updateConfig}
      />

      {/* 8. Quick Media Onboarding / New Project Picker */}
      <StartupMediaPicker
        isOpen={showStartupPicker}
        mode={startupPickerMode}
        initialProjectName={
          startupPickerMode === 'new-project'
            ? `Dự án mới #${projects.length + 1}`
            : config.projectName
        }
        savedProjectsCount={projects.length}
        hasSavedProjects={hadSavedProjects || projects.length > 1}
        onStartEditing={handleStartFromMediaPicker}
        onOpenSavedProjects={handleOpenSavedProjectsFromPicker}
        onUseDemoSample={() => {
          setShowStartupPicker(false);
          void handleLoadSyntheticDemo();
        }}
      />
    </div>
  );
}
