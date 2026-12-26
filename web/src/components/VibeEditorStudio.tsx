'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { upload as uploadToVercelBlob } from '@vercel/blob/client';
import { FolderOpen, Layers, Sliders } from 'lucide-react';
import {
  CustomFontAsset,
  LyricSegment,
  MUSIC_BAR_ROW_TOP_NORM,
  MediaTrackKind,
  ProjectConfig,
  TimelineMediaClip,
  computeCenteredCropForRatio,
  computeClipSourceTime,
  computeTimelineLimit,
  computeVideo02SourceTime,
  createDefaultProjectConfig,
  createStarterLyricSegment,
  findActiveClipAtTime,
  getAspectRatioValue,
  getProgramDuration,
  getResolvedBgmClips,
  getResolvedHeaderClips,
  getResolvedTrackClips,
  getResolvedVideo01Clips,
  getResolvedVideo02Clips,
  getTrackClipById,
  hasAdjacentNextClip,
  hasAdjacentPreviousClip,
  mirrorCropBetweenSources,
  normalizeProjectConfig,
  parseEditorialHeaderFromFilename,
  resolveBgmFade,
  resolveEndFadeOut,
  resolveVideo02LoopWindow,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import { easeOutFadeIn, easeQuarterSineFadeOut } from '../../../shared/overlay-engine';
import {
  cloneSegmentAtTime,
  deleteLyricLayer,
  deleteMediaTrackClip,
  deleteUnifiedClipGroup,
  duplicateMediaTrackClip,
  duplicateMediaTrackClipBatch,
  expandSelectionKeysWithGroups,
  groupSelectedClips,
  intervalsOverlap,
  pasteMediaTrackClipAtTime,
  reorderLyricLayer,
  sanitizeAllLyricLaneCollisions,
  splitMediaTrackClipAtTime,
  trimLyricSegmentLeft,
  trimMediaTrackClipLeft,
  trimMediaTrackClipRight,
  ungroupSelectedClips,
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
  LyEdPlaybackSpeed,
  MobileActivePane,
  SavedProjectRecord,
  SelectedTimelineItem,
  StudioMainTab,
  StudioToastItem,
  TrackVisibilityState,
  UnifiedClipKind,
  parseSelectionKey,
  toSelectionKey,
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
  clearCachedPreviewVideoFrames,
  preloadBundledStudioFonts,
} from '@/lib/canvas-preview';
import {
  playExportCompletedChime,
  primeExportCompletionAlerts,
  triggerExportCompletedNotification,
} from '@/lib/export-notifications';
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
import SegmentedControl from './ui/SegmentedControl';
import LyricsEditorWorkspace from './lyed/LyricsEditorWorkspace';
import PanelSplitter from './ui/PanelSplitter';

const UNDO_COALESCE_WINDOW_MS = 450;
const MAX_UNDO_HISTORY = 60;

const PANEL_LAYOUT_STORAGE_KEY = 'vibe-studio-panel-layout-v1';
const DEFAULT_LEFT_PANEL_WIDTH = 290;
const MIN_LEFT_PANEL_WIDTH = 250;
const MAX_LEFT_PANEL_WIDTH = 420;
const DEFAULT_RIGHT_PANEL_WIDTH = 310;
const MIN_RIGHT_PANEL_WIDTH = 270;
const MAX_RIGHT_PANEL_WIDTH = 420;
const DEFAULT_TIMELINE_HEIGHT = 275;
const MIN_TIMELINE_HEIGHT = 200;
const MAX_TIMELINE_VIEWPORT_RATIO = 0.52;

type TimelineClipboardPayload =
  | { kind: 'lyrics'; segments: LyricSegment[] }
  | { kind: 'media-clip'; track: MediaTrackKind; clip: TimelineMediaClip }
  | null;

function hasMediaClipGroupIdDiff(
  prevClips: TimelineMediaClip[] | undefined,
  nextClips: TimelineMediaClip[] | undefined
): boolean {
  const aList = prevClips ?? [];
  const bList = nextClips ?? [];
  if (aList.length !== bList.length) return true;
  for (let i = 0; i < aList.length; i++) {
    if ((aList[i]?.groupId ?? null) !== (bList[i]?.groupId ?? null)) {
      return true;
    }
  }
  return false;
}

function computeHistoryEditSignature(
  prev: ProjectConfig,
  next: ProjectConfig,
  nowMs: number
): { signature: string; coalesceable: boolean } {
  if (
    next.lyrics.length !== prev.lyrics.length ||
    (next.lyricLaneCount ?? 1) !== (prev.lyricLaneCount ?? 1) ||
    (next.customFonts?.length ?? 0) !== (prev.customFonts?.length ?? 0) ||
    (next.bgm.clips?.length ?? -1) !== (prev.bgm.clips?.length ?? -1) ||
    (next.video01.clips?.length ?? -1) !== (prev.video01.clips?.length ?? -1) ||
    (next.video02.clips?.length ?? -1) !== (prev.video02.clips?.length ?? -1) ||
    (next.header.clips?.length ?? -1) !== (prev.header.clips?.length ?? -1)
  ) {
    return { signature: `discrete-structure-${nowMs}`, coalesceable: false };
  }

  // Group/Ungroup (`Ctrl+G` / `Ctrl+Shift+G`) is ALWAYS 1 atomic Undo/Redo entry
  if (
    hasMediaClipGroupIdDiff(prev.bgm.clips, next.bgm.clips) ||
    hasMediaClipGroupIdDiff(prev.video01.clips, next.video01.clips) ||
    hasMediaClipGroupIdDiff(prev.video02.clips, next.video02.clips) ||
    hasMediaClipGroupIdDiff(prev.header.clips, next.header.clips)
  ) {
    return { signature: `discrete-groupid-${nowMs}`, coalesceable: false };
  }

  // Any cross-track group move or multi-track edit is ALWAYS 1 clean atomic Undo/Redo step
  const changedTracksCount =
    Number(next.bgm !== prev.bgm) +
    Number(next.video01 !== prev.video01) +
    Number(next.video02 !== prev.video02) +
    Number(next.header !== prev.header) +
    Number(next.lyrics !== prev.lyrics);
  if (changedTracksCount >= 2) {
    return { signature: `discrete-group-${nowMs}`, coalesceable: false };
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
        if (
          (a.laneIndex ?? 0) !== (b.laneIndex ?? 0) ||
          (a.groupId ?? null) !== (b.groupId ?? null)
        ) {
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

  // Unified Cross-Type & Cross-Layer Multi-Select State (`${kind}:${id}`)
  const [selectedItem, setSelectedItem] = useState<SelectedTimelineItem>({
    kind: 'none',
  });
  const [selectedClipKeys, setSelectedClipKeys] = useState<string[]>([]);
  const selectedSegmentIds = useMemo(
    () =>
      selectedClipKeys
        .filter((k) => k.startsWith('lyric:'))
        .map((k) => k.slice(6)),
    [selectedClipKeys]
  );
  const setSelectedSegmentIds = useCallback((ids: string[]) => {
    setSelectedClipKeys(ids.map((id) => toSelectionKey('lyric', id)));
  }, []);
  const [selectedLayerIndex, setSelectedLayerIndex] = useState<number | null>(null);

  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isPreviewMuted, setIsPreviewMuted] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [mediaFrameTick, setMediaFrameTick] = useState<number>(0);
  const [pxPerSec, setPxPerSec] = useState<number>(48);
  const [leftPanelWidth, setLeftPanelWidth] = useState<number>(DEFAULT_LEFT_PANEL_WIDTH);
  const [rightPanelWidth, setRightPanelWidth] = useState<number>(DEFAULT_RIGHT_PANEL_WIDTH);
  const [timelineHeight, setTimelineHeight] = useState<number>(DEFAULT_TIMELINE_HEIGHT);
  const panelLayoutHydratedRef = useRef<boolean>(false);

  // Hydrate persisted splitter dimensions from localStorage & clamp timeline height to viewport on resize
  useEffect(() => {
    const maxTimelineH = () =>
      Math.max(MIN_TIMELINE_HEIGHT, Math.round(window.innerHeight * MAX_TIMELINE_VIEWPORT_RATIO));

    try {
      const raw = window.localStorage.getItem(PANEL_LAYOUT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<{
          leftPanelWidth: number;
          rightPanelWidth: number;
          timelineHeight: number;
        }>;
        if (typeof parsed.leftPanelWidth === 'number' && Number.isFinite(parsed.leftPanelWidth)) {
          setLeftPanelWidth(
            Math.round(clamp(parsed.leftPanelWidth, MIN_LEFT_PANEL_WIDTH, MAX_LEFT_PANEL_WIDTH))
          );
        }
        if (typeof parsed.rightPanelWidth === 'number' && Number.isFinite(parsed.rightPanelWidth)) {
          setRightPanelWidth(
            Math.round(clamp(parsed.rightPanelWidth, MIN_RIGHT_PANEL_WIDTH, MAX_RIGHT_PANEL_WIDTH))
          );
        }
        if (typeof parsed.timelineHeight === 'number' && Number.isFinite(parsed.timelineHeight)) {
          setTimelineHeight(
            Math.round(clamp(parsed.timelineHeight, MIN_TIMELINE_HEIGHT, maxTimelineH()))
          );
        }
      }
    } catch {
      // ignore corrupted localStorage
    }
    panelLayoutHydratedRef.current = true;

    const handleResize = () => {
      const cap = maxTimelineH();
      setTimelineHeight((prev) => (prev > cap ? cap : prev));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (!panelLayoutHydratedRef.current) return;
    try {
      window.localStorage.setItem(
        PANEL_LAYOUT_STORAGE_KEY,
        JSON.stringify({ leftPanelWidth, rightPanelWidth, timelineHeight })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [leftPanelWidth, rightPanelWidth, timelineHeight]);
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

  // Dedicated Lyrics Editor (LyEd) state & Variable Playback Speed
  const [lyedPlaybackSpeed, setLyEdPlaybackSpeed] = useState<LyEdPlaybackSpeed>(1);
  const [lyedHideVideoBg, setLyEdHideVideoBg] = useState<boolean>(true);
  const [lyedSolidBgColor, setLyEdSolidBgColor] = useState<string>('#FFFFFF');
  const [isLyEdTapSyncActive, setIsLyEdTapSyncActive] = useState<boolean>(false);
  const activeMainTabRef = useRef<StudioMainTab>(activeMainTab);
  activeMainTabRef.current = activeMainTab;
  const lyedHideVideoBgRef = useRef<boolean>(lyedHideVideoBg);
  lyedHideVideoBgRef.current = lyedHideVideoBg;
  const lyedEntryTimeRef = useRef<number>(0);
  const playbackSpeedMulRef = useRef<number>(1);
  playbackSpeedMulRef.current = activeMainTab === 'lyed' ? lyedPlaybackSpeed : 1;

  // Non-blocking floating Apple-style toast feedback
  const [toast, setToast] = useState<StudioToastItem | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback(
    (message: string, tone: StudioToastItem['tone'] = 'info') => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      setToast({ id: Date.now(), message, tone });
      toastTimerRef.current = setTimeout(() => {
        setToast(null);
        toastTimerRef.current = null;
      }, 2600);
    },
    []
  );
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const [exportJobs, setExportJobs] = useState<BackgroundExportJob[]>([]);
  const notifiedCompletedIdsRef = useRef<Set<string>>(new Set());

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
  const fileObjectUrlCacheRef = useRef<WeakMap<File, string>>(new WeakMap());
  const createdObjectUrlsRef = useRef<Set<string>>(new Set());
  const rehydrateAttemptRef = useRef<Record<MediaSlot, number>>({
    bgm: 0,
    video01: 0,
    video02: 0,
  });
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
  const timeListenersRef = useRef<Set<(timeSec: number) => void>>(new Set());

  const subscribeLiveTime = useCallback((listener: (timeSec: number) => void) => {
    timeListenersRef.current.add(listener);
    return () => {
      timeListenersRef.current.delete(listener);
    };
  }, []);

  const notifyLiveTime = useCallback((timeSec: number) => {
    timeListenersRef.current.forEach((listener) => {
      listener(timeSec);
    });
  }, []);

  const getCurrentTime = useCallback(() => currentTimeRef.current, []);

  const commitCurrentTime = useCallback(
    (timeSec: number, syncReact = true) => {
      currentTimeRef.current = timeSec;
      notifyLiveTime(timeSec);
      if (syncReact) {
        setCurrentTime(timeSec);
      }
    },
    [notifyLiveTime]
  );

  // Universal Clipboard (Lyrics + BGM/V1/V2/Header Clips) & Complete Undo/Redo History Stack
  const clipboardRef = useRef<TimelineClipboardPayload>(null);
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

  /**
   * Returns a stable cached Blob ObjectURL for a given File/Blob so unrelated state edits
   * never recreate or revoke active media URLs.
   */
  const getStableObjectUrl = useCallback(
    (file: File, forceFresh = false): string => {
      if (!forceFresh) {
        const cached = fileObjectUrlCacheRef.current.get(file);
        if (cached && createdObjectUrlsRef.current.has(cached)) {
          return cached;
        }
      }
      const next = URL.createObjectURL(file);
      fileObjectUrlCacheRef.current.set(file, next);
      createdObjectUrlsRef.current.add(next);
      return next;
    },
    []
  );

  const setSlotObjectUrl = useCallback((slot: MediaSlot, nextUrl: string | null) => {
    const prevUrl = activeObjectUrlsRef.current[slot];
    if (prevUrl === nextUrl) return;
    activeObjectUrlsRef.current[slot] = nextUrl;
    if (slot === 'bgm') setBgmUrl(nextUrl);
    else if (slot === 'video01') setVideo01Url(nextUrl);
    else setVideo02Url(nextUrl);

    if (prevUrl) {
      const stillReferenced =
        activeObjectUrlsRef.current.bgm === prevUrl ||
        activeObjectUrlsRef.current.video01 === prevUrl ||
        activeObjectUrlsRef.current.video02 === prevUrl;
      if (!stillReferenced) {
        // Defer revocation briefly so any in-flight video/canvas paint completes cleanly
        window.setTimeout(() => {
          const usedNow =
            activeObjectUrlsRef.current.bgm === prevUrl ||
            activeObjectUrlsRef.current.video01 === prevUrl ||
            activeObjectUrlsRef.current.video02 === prevUrl;
          if (!usedNow && createdObjectUrlsRef.current.has(prevUrl)) {
            URL.revokeObjectURL(prevUrl);
            createdObjectUrlsRef.current.delete(prevUrl);
          }
        }, 600);
      }
    }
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
    clearCachedPreviewVideoFrames();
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

  const rehydrateMediaSlotFromDb = useCallback(
    async (slot: MediaSlot) => {
      const now = Date.now();
      if (now - rehydrateAttemptRef.current[slot] < 1200) return;
      rehydrateAttemptRef.current[slot] = now;

      let file: File | null =
        slot === 'bgm'
          ? bgmFileRef.current
          : slot === 'video01'
            ? video01FileRef.current
            : video02FileRef.current ?? video01FileRef.current;

      if (!file) {
        try {
          const dbMedia = await loadProjectMedia(activeProjectId);
          if (slot === 'bgm' && dbMedia.bgm) {
            bgmFileRef.current = dbMedia.bgm;
            file = dbMedia.bgm;
          } else if (slot === 'video01' && dbMedia.video01) {
            video01FileRef.current = dbMedia.video01;
            file = dbMedia.video01;
          } else if (slot === 'video02') {
            if (dbMedia.video02) {
              video02FileRef.current = dbMedia.video02;
              file = dbMedia.video02;
            } else if (dbMedia.video01) {
              video01FileRef.current = video01FileRef.current ?? dbMedia.video01;
              video02FileRef.current = dbMedia.video01;
              file = dbMedia.video01;
            }
          }
        } catch {
          return;
        }
      }

      if (!file) return;
      const freshUrl = getStableObjectUrl(file, true);
      setSlotObjectUrl(slot, freshUrl);
      setMediaStatus((prev) => ({
        ...prev,
        bgmLoaded: slot === 'bgm' ? true : prev.bgmLoaded,
        video01Loaded: slot === 'video01' ? true : prev.video01Loaded,
        video02Loaded: slot === 'video02' || slot === 'video01' ? true : prev.video02Loaded,
        isSyntheticDemo: false,
      }));
      setMediaFrameTick((n) => n + 1);
    },
    [activeProjectId, getStableObjectUrl, setSlotObjectUrl]
  );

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
        const nextBgmUrl = getStableObjectUrl(dbMedia.bgm);
        setSlotObjectUrl('bgm', nextBgmUrl);
        void extractAudioWaveform(dbMedia.bgm, 320).then((res) => {
          if (seq === mediaLoadSeqRef.current) {
            setWaveformPeaks(res.peaks);
          }
        });
      }

      let v1StableUrl: string | null = null;
      if (dbMedia.video01) {
        video01FileRef.current = dbMedia.video01;
        v1StableUrl = getStableObjectUrl(dbMedia.video01);
        setSlotObjectUrl('video01', v1StableUrl);
      }

      if (dbMedia.video02) {
        video02FileRef.current = dbMedia.video02;
        const nextV2Url = getStableObjectUrl(dbMedia.video02);
        setSlotObjectUrl('video02', nextV2Url);
      } else if (dbMedia.video01 && v1StableUrl) {
        // Share the exact same stable ObjectURL when Video 02 reuses Video 01
        video02FileRef.current = dbMedia.video01;
        setSlotObjectUrl('video02', v1StableUrl);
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
        video02Loaded: hasV2 || hasV1,
        isSyntheticDemo: false,
      });

      if (opts?.isInitialHydration) {
        setShowStartupPicker(!(hasBgm || hasV1));
      }

      void refreshSavedMediaIndex();
    },
    [getStableObjectUrl, refreshSavedMediaIndex, revokeAndClearActiveMedia, setSlotObjectUrl]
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

    const rawSavedJobs = loadExportQueueFromStorage();
    const savedJobs: BackgroundExportJob[] = rawSavedJobs.map((j) => {
      const legacyPhase = (j as unknown as { phase: string }).phase;
      if (legacyPhase === 'awaiting-assets') {
        return {
          ...j,
          phase: 'failed',
          stepDetail: 'Phiên tải cũ chưa hoàn tất — bấm Thử lại để tự động xuất.',
          error: 'Phiên tải cũ chưa hoàn tất — bấm Thử lại để tự động xuất.',
        };
      }
      return j;
    });
    for (const job of savedJobs) {
      if (job.phase === 'completed') {
        notifiedCompletedIdsRef.current.add(job.id);
      }
    }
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

  // Revoke all created ObjectURLs and close WebAudio context strictly on unmount
  useEffect(() => {
    const created = createdObjectUrlsRef.current;
    const graph = audioGraphRef.current;
    return () => {
      created.forEach((u) => URL.revokeObjectURL(u));
      created.clear();
      if (graph.ctx && graph.ctx.state !== 'closed') {
        void graph.ctx.close().catch(() => {});
      }
    };
  }, []);

  // Auto-rehydrate from IndexedDB if an active project's video loses its Blob URL or errors
  useEffect(() => {
    if (!storageHydrated || mediaStatus.isSyntheticDemo) return;
    if (mediaStatus.video01Loaded && (!video01Url || video01Ref.current?.error)) {
      void rehydrateMediaSlotFromDb('video01');
    }
    if (mediaStatus.video02Loaded && (!video02Url || video02Ref.current?.error)) {
      void rehydrateMediaSlotFromDb('video02');
    }
    if (
      !mediaStatus.video01Loaded &&
      !video01Url &&
      savedMediaProjectIds.has(activeProjectId) &&
      !showStartupPicker
    ) {
      void rehydrateMediaSlotFromDb('video01');
      void rehydrateMediaSlotFromDb('video02');
    }
  }, [
    activeProjectId,
    mediaStatus.isSyntheticDemo,
    mediaStatus.video01Loaded,
    mediaStatus.video02Loaded,
    rehydrateMediaSlotFromDb,
    savedMediaProjectIds,
    showStartupPicker,
    storageHydrated,
    video01Url,
    video02Url,
  ]);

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
    for (const job of exportJobs) {
      if (job.phase === 'completed' && !notifiedCompletedIdsRef.current.has(job.id)) {
        notifiedCompletedIdsRef.current.add(job.id);
        playExportCompletedChime();
        triggerExportCompletedNotification(job);
      }
    }
  }, [exportJobs, storageHydrated]);

  // Keep unified selectedClipKeys pruned whenever clips across ANY track are removed/undone
  useEffect(() => {
    const validKeys = new Set<string>();
    for (const seg of config.lyrics) validKeys.add(toSelectionKey('lyric', seg.id));
    for (const c of getResolvedHeaderClips(config)) validKeys.add(toSelectionKey('header', c.id));
    for (const c of getResolvedVideo02Clips(config)) validKeys.add(toSelectionKey('video02', c.id));
    for (const c of getResolvedVideo01Clips(config)) validKeys.add(toSelectionKey('video01', c.id));
    for (const c of getResolvedBgmClips(config)) validKeys.add(toSelectionKey('bgm', c.id));

    setSelectedClipKeys((prev) => {
      const filtered = prev.filter((k) => validKeys.has(k));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [config]);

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
    (fadeGain = 1, clipVolumeOverride?: number) => {
      const audio = bgmAudioRef.current;
      if (!audio) return;
      const baseVol =
        typeof clipVolumeOverride === 'number' && Number.isFinite(clipVolumeOverride)
          ? clipVolumeOverride
          : config.bgm.volume;
      const targetGain = isPreviewMuted ? 0 : clamp(baseVol * fadeGain, 0, 3);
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
    (timeSec: number, activeBgmClip?: TimelineMediaClip | null): number => {
      let fadeGain = 1;
      const bgmClips = getResolvedBgmClips(config);
      const clip = activeBgmClip ?? findActiveClipAtTime(bgmClips, timeSec);
      let endingClipHasOwnFadeOut = false;
      if (clip) {
        const clipDur = Math.max(0.05, clip.timelineEnd - clip.timelineStart);
        const adjacentPrev = hasAdjacentPreviousClip(bgmClips, clip);
        const adjacentNext = hasAdjacentNextClip(bgmClips, clip);
        const cFade = resolveBgmFade(config.bgm, clip);
        const effIn =
          adjacentPrev && clip.fadeIn === undefined ? 0 : clamp(cFade.fadeIn, 0, clipDur);
        const effOut =
          adjacentNext && clip.fadeOut === undefined
            ? 0
            : clamp(cFade.fadeOut, 0, Math.max(0, clipDur - effIn));
        const isLast = bgmClips[bgmClips.length - 1]?.id === clip.id;
        if (isLast && effOut > 0.01) {
          endingClipHasOwnFadeOut = true;
        }
        const clipLocal = Math.max(0, timeSec - clip.timelineStart);
        const clipRemaining = Math.max(0, clip.timelineEnd - timeSec);
        if (effIn > 0.01 && clipLocal < effIn) {
          fadeGain *= easeOutFadeIn(clipLocal / effIn);
        }
        if (effOut > 0.01 && clipRemaining < effOut) {
          fadeGain *= easeQuarterSineFadeOut(1 - clipRemaining / effOut);
        }
      }
      const endFade = resolveEndFadeOut(config.fadeOut);
      if (
        !endingClipHasOwnFadeOut &&
        endFade.enabled &&
        endFade.fadeAudio &&
        programDuration > 0.05
      ) {
        const masterDur = Math.min(programDuration, clamp(endFade.audioDuration, 0.1, 5.0));
        const masterStart = Math.max(0, programDuration - masterDur);
        if (masterDur > 0.02 && timeSec > masterStart) {
          fadeGain *= easeQuarterSineFadeOut((timeSec - masterStart) / masterDur);
        }
      }
      return fadeGain;
    },
    [config, programDuration]
  );

  // Keep preview audio mute & true 0-200% GainNode volume live-synced (never interrupts playback)
  useEffect(() => {
    const activeClip = findActiveClipAtTime(getResolvedBgmClips(config), currentTimeRef.current);
    applyPreviewVolume(
      computeAudioFadeGainAtTime(currentTimeRef.current, activeClip),
      activeClip?.volume
    );
  }, [applyPreviewVolume, computeAudioFadeGainAtTime, config]);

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

  const selectionKeyToItem = (key: string): SelectedTimelineItem => {
    const parsed = parseSelectionKey(key);
    if (!parsed) return { kind: 'none' };
    if (parsed.kind === 'lyric') return { kind: 'lyric', segmentId: parsed.id };
    return { kind: parsed.kind, clipId: parsed.id };
  };

  const handleSelectItem = useCallback(
    (item: SelectedTimelineItem) => {
      setSelectedItem(item);
      setSelectedLayerIndex(null);
      if (item.kind === 'lyric') {
        setSelectedClipKeys(
          expandSelectionKeysWithGroups(config, [toSelectionKey('lyric', item.segmentId)])
        );
        revealRightInspectorForText();
      } else if (item.kind === 'lyric-bundle') {
        setSelectedClipKeys(config.lyrics.map((s) => toSelectionKey('lyric', s.id)));
        revealRightInspectorForText({ deferMobileSwitch: true });
      } else if (item.kind === 'none') {
        setSelectedClipKeys([]);
      } else {
        const targetClip = getTrackClipById(config, item.kind, item.clipId);
        setSelectedClipKeys(
          targetClip
            ? expandSelectionKeysWithGroups(config, [toSelectionKey(item.kind, targetClip.id)])
            : []
        );
        revealRightInspectorForText({ deferMobileSwitch: true });
      }
    },
    [config, revealRightInspectorForText]
  );

  const handleToggleSelectClip = useCallback(
    (
      kind: UnifiedClipKind,
      id: string,
      multi: boolean,
      options?: { deferMobileSwitch?: boolean }
    ) => {
      const key = toSelectionKey(kind, id);
      const memberKeys = expandSelectionKeysWithGroups(config, [key]);
      setSelectedLayerIndex(null);
      if (!multi) {
        setSelectedClipKeys(memberKeys);
        setSelectedItem(
          kind === 'lyric' ? { kind: 'lyric', segmentId: id } : { kind, clipId: id }
        );
        revealRightInspectorForText(options);
        return;
      }

      setSelectedClipKeys((prev) => {
        const exists = prev.includes(key);
        const memberSet = new Set(memberKeys);
        const next = exists
          ? prev.filter((k) => !memberSet.has(k))
          : Array.from(new Set([...prev, ...memberKeys]));
        if (next.length > 0) {
          setSelectedItem(selectionKeyToItem(next[next.length - 1]));
          revealRightInspectorForText(options);
        } else {
          setSelectedItem({ kind: 'none' });
        }
        return next;
      });
    },
    [config, revealRightInspectorForText]
  );

  const handleSelectTextBundle = useCallback(
    (multi: boolean) => {
      const allLyricKeys = config.lyrics.map((s) => toSelectionKey('lyric', s.id));
      if (allLyricKeys.length === 0) return;
      setSelectedLayerIndex(null);
      if (!multi) {
        setSelectedClipKeys(allLyricKeys);
        setSelectedItem({ kind: 'lyric-bundle' });
        revealRightInspectorForText({ deferMobileSwitch: true });
        return;
      }
      setSelectedClipKeys((prev) => {
        const allPresent = allLyricKeys.every((k) => prev.includes(k));
        const lyricKeySet = new Set(allLyricKeys);
        const next = allPresent
          ? prev.filter((k) => !lyricKeySet.has(k))
          : Array.from(new Set([...prev, ...allLyricKeys]));
        if (next.length === 0) {
          setSelectedItem({ kind: 'none' });
        } else if (next.every((k) => k.startsWith('lyric:'))) {
          setSelectedItem({ kind: 'lyric-bundle' });
          revealRightInspectorForText({ deferMobileSwitch: true });
        } else {
          setSelectedItem(selectionKeyToItem(next[next.length - 1]));
          revealRightInspectorForText({ deferMobileSwitch: true });
        }
        return next;
      });
    },
    [config.lyrics, revealRightInspectorForText]
  );

  const handleToggleSelectSegment = useCallback(
    (
      segmentId: string,
      multi: boolean,
      options?: { deferMobileSwitch?: boolean }
    ) => {
      handleToggleSelectClip('lyric', segmentId, multi, options);
    },
    [handleToggleSelectClip]
  );

  const handleSelectTrack = useCallback(
    (track: MediaTrackKind, multi = false) => {
      const clips = getResolvedTrackClips(config, track);
      const keys = clips.map((c) => toSelectionKey(track, c.id));
      setSelectedLayerIndex(null);
      if (!multi) {
        setSelectedClipKeys(keys);
        setSelectedItem({ kind: track, clipId: clips[0]?.id });
        revealRightInspectorForText({ deferMobileSwitch: true });
        return;
      }

      if (keys.length === 0) {
        setSelectedItem({ kind: track });
        return;
      }

      setSelectedClipKeys((prev) => {
        const allPresent = keys.every((k) => prev.includes(k));
        const next = allPresent
          ? prev.filter((k) => !keys.includes(k))
          : Array.from(new Set([...prev, ...keys]));
        if (next.length > 0) {
          setSelectedItem(selectionKeyToItem(next[next.length - 1]));
          revealRightInspectorForText({ deferMobileSwitch: true });
        } else {
          setSelectedItem({ kind: 'none' });
        }
        return next;
      });
    },
    [config, revealRightInspectorForText]
  );

  const handleSelectLayer = useCallback(
    (laneIndex: number, multi = false) => {
      const inLane = config.lyrics.filter((s) => (s.laneIndex ?? 0) === laneIndex);
      const keys = inLane.map((s) => toSelectionKey('lyric', s.id));
      if (!multi) {
        setSelectedLayerIndex(laneIndex);
        setSelectedClipKeys(keys);
        if (inLane.length > 0) {
          setSelectedItem({ kind: 'lyric', segmentId: inLane[0].id });
          revealRightInspectorForText();
        } else {
          setSelectedItem({ kind: 'none' });
        }
        return;
      }

      setSelectedLayerIndex(null);
      setSelectedClipKeys((prev) => {
        const allPresent = keys.length > 0 && keys.every((k) => prev.includes(k));
        const next = allPresent
          ? prev.filter((k) => !keys.includes(k))
          : Array.from(new Set([...prev, ...keys]));
        if (next.length > 0) {
          setSelectedItem(selectionKeyToItem(next[next.length - 1]));
          revealRightInspectorForText();
        } else {
          setSelectedItem({ kind: 'none' });
        }
        return next;
      });
    },
    [config.lyrics, revealRightInspectorForText]
  );

  const handleClearSelection = useCallback(() => {
    setSelectedClipKeys([]);
    setSelectedLayerIndex(null);
    setSelectedItem({ kind: 'none' });
  }, []);

  const handleSelectAllLyrics = useCallback(() => {
    setSelectedLayerIndex(null);
    if (config.lyrics.length > 0) {
      const allKeys = config.lyrics.map((s) => toSelectionKey('lyric', s.id));
      setSelectedClipKeys(allKeys);
      setSelectedItem({ kind: 'lyric', segmentId: config.lyrics[0].id });
      return;
    }
    const allMediaKeys: string[] = [
      ...getResolvedHeaderClips(config).map((c) => toSelectionKey('header', c.id)),
      ...getResolvedVideo02Clips(config).map((c) => toSelectionKey('video02', c.id)),
      ...getResolvedVideo01Clips(config).map((c) => toSelectionKey('video01', c.id)),
      ...getResolvedBgmClips(config).map((c) => toSelectionKey('bgm', c.id)),
    ];
    setSelectedClipKeys(allMediaKeys);
    if (allMediaKeys.length > 0) {
      setSelectedItem(selectionKeyToItem(allMediaKeys[0]));
    }
  }, [config]);

  // ================= SYNC MEDIA & PLAYBACK (MULTI-CLIP AWARE) =================
  const syncVideoElementsToTime = useCallback(
    (timelineTime: number, playing: boolean) => {
      const rateMul = playbackSpeedMulRef.current;
      const v1 = video01Ref.current;
      if (v1 && mediaStatus.video01Loaded && v1.readyState >= 1) {
        if (Array.isArray(config.video01.clips)) {
          const activeV1 = findActiveClipAtTime(getResolvedVideo01Clips(config), timelineTime);
          if (!activeV1) {
            if (!v1.paused) v1.pause();
          } else {
            const cSpd = clamp(activeV1.speed ?? config.video01.speed ?? 1, 0.25, 4);
            const v1MaxRaw = Math.max(0, activeV1.sourceEnd - 0.02);
            const targetV1 = computeClipSourceTime(activeV1, timelineTime, cSpd, false);
            if (targetV1 >= v1MaxRaw - 0.03) {
              if (!v1.paused) v1.pause();
              if (Math.abs(v1.currentTime - v1MaxRaw) > 0.04) {
                v1.currentTime = v1MaxRaw;
              }
            } else {
              v1.playbackRate = clamp(cSpd * rateMul, 0.125, 4);
              if (Math.abs(v1.currentTime - targetV1) > (playing ? 0.22 : 0.04)) {
                v1.currentTime = targetV1;
              }
              if (playing && v1.paused) {
                void v1.play().catch(() => {});
              } else if (!playing && !v1.paused) {
                v1.pause();
              }
            }
          }
        } else {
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
            v1.playbackRate = clamp(config.video01.speed * rateMul, 0.125, 4);
            if (Math.abs(v1.currentTime - targetV1) > (playing ? 0.22 : 0.04)) {
              v1.currentTime = targetV1;
            }
            if (playing && v1.paused) {
              void v1.play().catch(() => {});
            } else if (!playing && !v1.paused) {
              v1.pause();
            }
          }
        }
      }

      const v2 = video02Ref.current;
      if (v2 && mediaStatus.video02Loaded && v2.readyState >= 1) {
        const v2Dur = Math.max(0.2, v2.duration || config.video02.duration || 5);
        if (Array.isArray(config.video02.clips)) {
          const activeV2 = findActiveClipAtTime(getResolvedVideo02Clips(config), timelineTime);
          if (!activeV2) {
            if (!v2.paused) v2.pause();
          } else {
            const cSpd = clamp(activeV2.speed ?? config.video02.speed ?? 1, 0.25, 4);
            const targetV2 = computeClipSourceTime(activeV2, timelineTime, cSpd, true);
            v2.playbackRate = clamp(cSpd * rateMul, 0.125, 4);
            const outOfTrimBounds =
              v2.currentTime < activeV2.sourceStart - 0.04 ||
              v2.currentTime >= activeV2.sourceEnd - 0.04;
            if (outOfTrimBounds || Math.abs(v2.currentTime - targetV2) > (playing ? 0.2 : 0.04)) {
              v2.currentTime = targetV2;
            }
            if (playing) {
              if (v2.paused) void v2.play().catch(() => {});
            } else if (!v2.paused) {
              v2.pause();
            }
          }
        } else {
          const win = resolveVideo02LoopWindow(config.video02, config.activeBar, v2Dur);
          const targetV2 = computeVideo02SourceTime(
            timelineTime,
            config.video02,
            config.activeBar,
            v2Dur
          );

          v2.playbackRate = clamp(win.speed * rateMul, 0.125, 4);
          const outOfTrimBounds =
            v2.currentTime < win.trimStart - 0.04 || v2.currentTime >= win.trimEnd - 0.04;
          if (outOfTrimBounds || Math.abs(v2.currentTime - targetV2) > (playing ? 0.2 : 0.04)) {
            v2.currentTime = targetV2;
          }
          if (playing && timelineTime >= config.activeBar.activateAt - 0.1) {
            if (v2.paused) void v2.play().catch(() => {});
          } else if (!v2.paused) {
            v2.pause();
          }
        }
      }
    },
    [
      config,
      mediaStatus.video01Loaded,
      mediaStatus.video02Loaded,
    ]
  );

  // Re-sync paused HTMLVideoElement frames ONLY when video timing/trim/clips/T0/load status actually change
  // (NEVER re-seek <video> on unrelated text/glow/header/BGM edits!)
  const videoTimingSyncKey = useMemo(
    () =>
      JSON.stringify({
        v1: {
          ts: config.video01.trimStart,
          te: config.video01.trimEnd,
          sp: config.video01.speed,
          c: config.video01.clips,
        },
        v2: {
          ts: config.video02.trimStart,
          te: config.video02.trimEnd,
          sp: config.video02.speed,
          c: config.video02.clips,
        },
        t0: config.activeBar.activateAt,
        v2s: config.activeBar.video2StartTime,
        l1: mediaStatus.video01Loaded,
        l2: mediaStatus.video02Loaded,
      }),
    [
      config.activeBar.activateAt,
      config.activeBar.video2StartTime,
      config.video01.clips,
      config.video01.speed,
      config.video01.trimEnd,
      config.video01.trimStart,
      config.video02.clips,
      config.video02.speed,
      config.video02.trimEnd,
      config.video02.trimStart,
      mediaStatus.video01Loaded,
      mediaStatus.video02Loaded,
    ]
  );

  const syncVideoRef = useRef(syncVideoElementsToTime);
  syncVideoRef.current = syncVideoElementsToTime;

  useEffect(() => {
    if (!isPlaying && !(activeMainTabRef.current === 'lyed' && lyedHideVideoBgRef.current)) {
      syncVideoRef.current(currentTimeRef.current, false);
    }
  }, [isPlaying, videoTimingSyncKey]);

  // When toggling `Ẩn nền video` in LyEd, pause hidden videos to save decode CPU or immediately resync frames when revealed
  useEffect(() => {
    if (activeMainTab !== 'lyed') return;
    if (lyedHideVideoBg) {
      video01Ref.current?.pause();
      video02Ref.current?.pause();
    } else {
      syncVideoRef.current(currentTimeRef.current, isPlaying);
      setMediaFrameTick((n) => n + 1);
    }
  }, [activeMainTab, isPlaying, lyedHideVideoBg]);

  const seekTo = useCallback(
    (time: number, opts?: { scrubbing?: boolean }) => {
      const clamped = clamp(time, 0, timelineLimit);
      const rateMul = playbackSpeedMulRef.current;
      const inLyEd = activeMainTabRef.current === 'lyed';
      const isLyEdScrub = inLyEd && Boolean(opts?.scrubbing);

      // In LyEd scrub mode, notify 60fps subscribers imperatively without re-rendering VibeEditorStudio on every pointermove
      commitCurrentTime(clamped, !isLyEdScrub);

      const audio = bgmAudioRef.current;
      if (audio && bgmUrl && !(isLyEdScrub && !isPlaying)) {
        const activeBgmClip = findActiveClipAtTime(getResolvedBgmClips(config), clamped);
        if (activeBgmClip) {
          const clipSpeed = clamp(activeBgmClip.speed ?? config.bgm.speed ?? 1, 0.25, 4);
          applyPreviewVolume(
            computeAudioFadeGainAtTime(clamped, activeBgmClip),
            activeBgmClip.volume
          );
          audio.playbackRate = clamp(clipSpeed * rateMul, 0.125, 4);
          const targetAudioSec = computeClipSourceTime(activeBgmClip, clamped, clipSpeed, false);
          if (Number.isFinite(targetAudioSec)) {
            try {
              audio.currentTime = targetAudioSec;
            } catch {
              // ignore before metadata loaded
            }
          }
          if (isPlaying && audio.paused) {
            void audio.play().catch(() => {});
          }
        } else if (!audio.paused) {
          audio.pause();
        }
      }
      if (!(inLyEd && lyedHideVideoBgRef.current)) {
        syncVideoElementsToTime(clamped, isPlaying);
      }
    },
    [
      applyPreviewVolume,
      bgmUrl,
      commitCurrentTime,
      computeAudioFadeGainAtTime,
      config,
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
    commitCurrentTime(currentTimeRef.current, true);
  }, [commitCurrentTime]);

  const openCropSettings = useCallback(
    (target: CropWorkspaceTarget = 'video01') => {
      pausePlayback();
      setIsLyEdTapSyncActive(false);
      setLyEdPlaybackSpeed(1);
      setCropWorkspaceTarget(target);
      setActiveMainTab('settings');
    },
    [pausePlayback]
  );

  const closeCropSettings = useCallback(() => {
    pausePlayback();
    setIsLyEdTapSyncActive(false);
    setLyEdPlaybackSpeed(1);
    setCropWorkspaceTarget(null);
    setActiveMainTab('workspace');
  }, [pausePlayback]);

  const openLyEd = useCallback(() => {
    pausePlayback();
    lyedEntryTimeRef.current = currentTimeRef.current;
    setCropWorkspaceTarget(null);
    setIsLyEdTapSyncActive(false);
    setActiveMainTab('lyed');
    if (selectedSegmentIds.length === 0 && config.lyrics[0]) {
      const firstId = config.lyrics[0].id;
      setSelectedClipKeys(
        expandSelectionKeysWithGroups(config, [toSelectionKey('lyric', firstId)])
      );
      setSelectedItem({ kind: 'lyric', segmentId: firstId });
    } else if (selectedItem.kind === 'lyric-bundle' && config.lyrics[0]) {
      setSelectedItem({ kind: 'lyric', segmentId: config.lyrics[0].id });
    }
  }, [config, pausePlayback, selectedItem.kind, selectedSegmentIds.length]);

  const handleMainTabChange = useCallback(
    (tab: StudioMainTab) => {
      if (tab === 'lyed') {
        openLyEd();
      } else if (tab === 'settings') {
        openCropSettings('video01');
      } else {
        closeCropSettings();
      }
    },
    [closeCropSettings, openCropSettings, openLyEd]
  );

  const getTrueBgmTimelineTime = useCallback((): number => {
    const fallback = clamp(currentTimeRef.current, 0, timelineLimit);
    const audio = bgmAudioRef.current;
    if (!audio || !bgmUrl || audio.paused || audio.readyState < 1) {
      return fallback;
    }
    const bgmClips = getResolvedBgmClips(config);
    const activeClip = findActiveClipAtTime(bgmClips, currentTimeRef.current);
    if (!activeClip) return fallback;
    const baseClipSpeed = clamp(activeClip.speed ?? config.bgm.speed ?? 1, 0.25, 4);
    const audioTimelineT =
      activeClip.timelineStart + (audio.currentTime - activeClip.sourceStart) / baseClipSpeed;
    if (!Number.isFinite(audioTimelineT)) return fallback;
    return clamp(audioTimelineT, 0, timelineLimit);
  }, [bgmUrl, config, timelineLimit]);

  const startPlayback = useCallback(() => {
    if (isPlaying) return;
    const rateMul = playbackSpeedMulRef.current;
    const inLyEd = activeMainTabRef.current === 'lyed';

    let startAt = currentTimeRef.current;
    if (startAt >= programDuration - 0.04) {
      startAt = 0;
      commitCurrentTime(0, !inLyEd);
    }

    const audio = bgmAudioRef.current;
    if (audio && bgmUrl) {
      const activeBgmClip = findActiveClipAtTime(getResolvedBgmClips(config), startAt);
      if (activeBgmClip) {
        const clipSpeed = clamp(activeBgmClip.speed ?? config.bgm.speed ?? 1, 0.25, 4);
        ensureAudioGainGraph();
        applyPreviewVolume(
          computeAudioFadeGainAtTime(startAt, activeBgmClip),
          activeBgmClip.volume
        );
        audio.playbackRate = clamp(clipSpeed * rateMul, 0.125, 4);
        try {
          audio.currentTime = computeClipSourceTime(activeBgmClip, startAt, clipSpeed, false);
        } catch {
          // ignore
        }
        void audio.play().catch(() => {});
      } else if (!audio.paused) {
        audio.pause();
      }
    }

    if (!(inLyEd && lyedHideVideoBgRef.current)) {
      syncVideoElementsToTime(startAt, true);
    }
    lastFrameWallMsRef.current = performance.now();
    setIsPlaying(true);
  }, [
    applyPreviewVolume,
    bgmUrl,
    commitCurrentTime,
    computeAudioFadeGainAtTime,
    config,
    ensureAudioGainGraph,
    isPlaying,
    programDuration,
    syncVideoElementsToTime,
  ]);

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      pausePlayback();
      return;
    }
    startPlayback();
  }, [isPlaying, pausePlayback, startPlayback]);

  // Immediately sync media playbackRate when user changes LyEd speed mid-playback
  useEffect(() => {
    const rateMul = activeMainTab === 'lyed' ? lyedPlaybackSpeed : 1;
    playbackSpeedMulRef.current = rateMul;
    const audio = bgmAudioRef.current;
    if (audio && bgmUrl) {
      const activeClip = findActiveClipAtTime(getResolvedBgmClips(config), currentTimeRef.current);
      if (activeClip) {
        const baseClipSpeed = clamp(activeClip.speed ?? config.bgm.speed ?? 1, 0.25, 4);
        audio.playbackRate = clamp(baseClipSpeed * rateMul, 0.125, 4);
      }
    }
    if (isPlaying && !(activeMainTab === 'lyed' && lyedHideVideoBgRef.current)) {
      syncVideoElementsToTime(currentTimeRef.current, true);
    }
  }, [activeMainTab, bgmUrl, config, isPlaying, lyedPlaybackSpeed, syncVideoElementsToTime]);

  useEffect(() => {
    if (!isPlaying) return;

    const loop = (nowMs: number) => {
      const dtSec = Math.min(0.1, Math.max(0, (nowMs - lastFrameWallMsRef.current) / 1000));
      lastFrameWallMsRef.current = nowMs;
      const rateMul = playbackSpeedMulRef.current;
      const inLyEd = activeMainTabRef.current === 'lyed';

      const prevTime = currentTimeRef.current;
      const audio = bgmAudioRef.current;
      const bgmClips = getResolvedBgmClips(config);
      const prevClip = findActiveClipAtTime(bgmClips, prevTime);
      let nextTime = prevTime + dtSec * rateMul;

      if (
        audio &&
        bgmUrl &&
        prevClip &&
        !audio.paused &&
        audio.readyState >= 2 &&
        prevTime < prevClip.timelineEnd - 0.02
      ) {
        const clipSpeed = clamp(prevClip.speed ?? config.bgm.speed ?? 1, 0.25, 4);
        const audioTimelineT =
          prevClip.timelineStart + (audio.currentTime - prevClip.sourceStart) / clipSpeed;
        if (
          Number.isFinite(audioTimelineT) &&
          Math.abs(audioTimelineT - nextTime) < 0.25
        ) {
          nextTime = Math.max(prevClip.timelineStart, audioTimelineT);
        }
      }

      if (nextTime >= programDuration) {
        commitCurrentTime(programDuration, true);
        pausePlayback();
        return;
      }

      if (audio && bgmUrl) {
        const nextClip = findActiveClipAtTime(bgmClips, nextTime);
        if (nextClip) {
          const clipSpeed = clamp(nextClip.speed ?? config.bgm.speed ?? 1, 0.25, 4);
          const expectedSrc = computeClipSourceTime(nextClip, nextTime, clipSpeed, false);
          audio.playbackRate = clamp(clipSpeed * rateMul, 0.125, 4);
          applyPreviewVolume(
            computeAudioFadeGainAtTime(nextTime, nextClip),
            nextClip.volume
          );
          const switchedClip = !prevClip || prevClip.id !== nextClip.id;
          if (switchedClip || Math.abs(audio.currentTime - expectedSrc) > 0.22) {
            try {
              audio.currentTime = expectedSrc;
            } catch {
              // ignore
            }
          }
          if (audio.paused) {
            ensureAudioGainGraph();
            void audio.play().catch(() => {});
          }
        } else if (!audio.paused) {
          audio.pause();
        }
      }

      // In LyEd, push 60fps imperative time directly to canvas, playhead & timecode without triggering 60fps React re-renders
      commitCurrentTime(nextTime, !inLyEd);
      if (!(inLyEd && lyedHideVideoBgRef.current)) {
        syncVideoElementsToTime(nextTime, true);
      }
      rafIdRef.current = requestAnimationFrame(loop);
    };

    lastFrameWallMsRef.current = performance.now();
    rafIdRef.current = requestAnimationFrame(loop);
    return () => {
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
    };
  }, [
    applyPreviewVolume,
    bgmUrl,
    commitCurrentTime,
    computeAudioFadeGainAtTime,
    config,
    ensureAudioGainGraph,
    isPlaying,
    pausePlayback,
    programDuration,
    syncVideoElementsToTime,
  ]);

  const stepFrame = useCallback(
    (deltaFrames: number) => {
      pausePlayback();
      const frameDur = 1 / (config.render.fps || 60);
      seekTo(currentTimeRef.current + deltaFrames * frameDur);
    },
    [config.render.fps, pausePlayback, seekTo]
  );

  // ================= UNIVERSAL DELETE, COPY, PASTE, DUPLICATE, SPLIT & TRIM OPS =================
  const isMediaSelectedItem = (
    item: SelectedTimelineItem
  ): item is Extract<SelectedTimelineItem, { kind: MediaTrackKind }> =>
    item.kind === 'bgm' ||
    item.kind === 'video01' ||
    item.kind === 'video02' ||
    item.kind === 'header';

  const resolveSelectedSegments = useCallback((): LyricSegment[] => {
    if (selectedSegmentIds.length > 0) {
      const set = new Set(selectedSegmentIds);
      return config.lyrics
        .filter((s) => set.has(s.id))
        .sort((a, b) => (a.laneIndex ?? 0) - (b.laneIndex ?? 0) || a.startTime - b.startTime);
    }
    return [];
  }, [config.lyrics, selectedSegmentIds]);

  const handleGroupSelected = useCallback(() => {
    if (
      activeMainTab !== 'lyed' &&
      (selectedItem.kind === 'lyric-bundle' ||
        (selectedClipKeys.length > 0 && selectedClipKeys.every((k) => k.startsWith('lyric:'))))
    ) {
      showToast('Mở LyEd để nhóm các câu Text', 'info');
      return;
    }

    const res = groupSelectedClips(config, selectedClipKeys);
    if (!res.ok) {
      showToast(res.message, res.reason === 'mixed-types' ? 'warning' : 'info');
      return;
    }

    updateConfig(() => res.config);
    setSelectedClipKeys(res.memberKeys);
    showToast(`Đã nhóm ${res.count} object`, 'success');
  }, [activeMainTab, config, selectedClipKeys, selectedItem.kind, showToast, updateConfig]);

  const handleUngroupSelected = useCallback(() => {
    const effectiveKeys =
      selectedClipKeys.length > 0
        ? selectedClipKeys
        : isMediaSelectedItem(selectedItem) && selectedItem.clipId
          ? [toSelectionKey(selectedItem.kind, selectedItem.clipId)]
          : [];
    const res = ungroupSelectedClips(config, effectiveKeys);
    if (!res.ok) {
      showToast('Không có nhóm nào đang chọn để rã', 'info');
      return;
    }
    updateConfig(() => res.config);
    showToast('Đã rã nhóm object', 'info');
  }, [config, selectedClipKeys, selectedItem, showToast, updateConfig]);

  const handleDeleteSelected = useCallback(() => {
    if (selectedItem.kind === 'lyric-bundle' && selectedClipKeys.length === 0) {
      updateConfig((prev) =>
        deleteUnifiedClipGroup(
          prev,
          prev.lyrics.map((s) => toSelectionKey('lyric', s.id))
        )
      );
      setSelectedClipKeys([]);
      setSelectedLayerIndex(null);
      setSelectedItem({ kind: 'none' });
      return;
    }

    const expandedKeys = expandSelectionKeysWithGroups(config, selectedClipKeys);
    if (expandedKeys.length > 1) {
      updateConfig((prev) => deleteUnifiedClipGroup(prev, expandedKeys));
      setSelectedClipKeys([]);
      setSelectedLayerIndex(null);
      setSelectedItem({ kind: 'none' });
      return;
    }

    if (expandedKeys.length === 1) {
      const only = parseSelectionKey(expandedKeys[0]);
      if (only && only.kind === 'lyric') {
        updateConfig((prev) => deleteUnifiedClipGroup(prev, [expandedKeys[0]]));
        setSelectedClipKeys([]);
        setSelectedLayerIndex(null);
        setSelectedItem({ kind: 'none' });
        return;
      }
      if (only && only.kind !== 'lyric') {
        const track = only.kind;
        let nextSelId: string | null = null;
        updateConfig((prev) => {
          const res = deleteMediaTrackClip(prev, track, only.id);
          nextSelId = res.nextSelectedClipId;
          return res.config;
        });
        setSelectedLayerIndex(null);
        if (nextSelId) {
          setSelectedClipKeys([toSelectionKey(track, nextSelId)]);
          setSelectedItem({ kind: track, clipId: nextSelId });
        } else {
          setSelectedClipKeys([]);
          setSelectedItem({ kind: 'none' });
        }
        return;
      }
    }

    if (isMediaSelectedItem(selectedItem)) {
      const track = selectedItem.kind;
      const targetClip = getTrackClipById(config, track, selectedItem.clipId);
      if (!targetClip) return;
      let nextSelId: string | null = null;
      updateConfig((prev) => {
        const res = deleteMediaTrackClip(prev, track, targetClip.id);
        nextSelId = res.nextSelectedClipId;
        return res.config;
      });
      if (nextSelId) {
        setSelectedClipKeys([toSelectionKey(track, nextSelId)]);
        setSelectedItem({ kind: track, clipId: nextSelId });
      } else {
        setSelectedClipKeys([]);
        setSelectedItem({ kind: 'none' });
      }
    }
  }, [config, selectedClipKeys, selectedItem, updateConfig]);

  const handleCopySelected = useCallback(() => {
    const selected = resolveSelectedSegments();
    if (selected.length > 0) {
      clipboardRef.current = {
        kind: 'lyrics',
        segments: JSON.parse(JSON.stringify(selected)) as LyricSegment[],
      };
      return;
    }

    if (isMediaSelectedItem(selectedItem)) {
      const track = selectedItem.kind;
      const clip = getTrackClipById(config, track, selectedItem.clipId);
      if (!clip) return;
      clipboardRef.current = {
        kind: 'media-clip',
        track,
        clip: JSON.parse(JSON.stringify(clip)) as TimelineMediaClip,
      };
    }
  }, [config, resolveSelectedSegments, selectedItem]);

  const handlePasteAtPlayhead = useCallback(() => {
    const payload = clipboardRef.current;
    const limit = computeTimelineLimit(config);
    const liveTime = currentTimeRef.current;

    // Media/Header clip paste
    if (payload?.kind === 'media-clip') {
      let pastedId: string | null = null;
      updateConfig((prev) => {
        const res = pasteMediaTrackClipAtTime(
          prev,
          payload.track,
          payload.clip,
          liveTime,
          limit
        );
        pastedId = res.newClipId;
        return res.config;
      });
      if (pastedId) {
        setSelectedLayerIndex(null);
        setSelectedClipKeys([toSelectionKey(payload.track, pastedId)]);
        setSelectedItem({ kind: payload.track, clipId: pastedId });
      }
      return;
    }

    // Fallback: if clipboard empty and a media/header clip is currently selected, paste it at playhead
    if (!payload && isMediaSelectedItem(selectedItem)) {
      const track = selectedItem.kind;
      const clip = getTrackClipById(config, track, selectedItem.clipId);
      if (!clip) return;
      let pastedId: string | null = null;
      updateConfig((prev) => {
        const res = pasteMediaTrackClipAtTime(prev, track, clip, liveTime, limit);
        pastedId = res.newClipId;
        return res.config;
      });
      if (pastedId) {
        setSelectedLayerIndex(null);
        setSelectedClipKeys([toSelectionKey(track, pastedId)]);
        setSelectedItem({ kind: track, clipId: pastedId });
      }
      return;
    }

    const batch =
      payload?.kind === 'lyrics' && payload.segments.length > 0
        ? payload.segments
        : resolveSelectedSegments();
    if (batch.length === 0) return;

    const minStart = Math.min(...batch.map((s) => s.startTime));
    const maxEnd = Math.max(...batch.map((s) => s.endTime));
    const groupSpan = Math.max(0.3, maxEnd - minStart);

    const anchorStart =
      liveTime + groupSpan > limit
        ? Math.max(0, liveTime - groupSpan)
        : Math.max(0, liveTime);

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
  }, [
    config,
    resolveSelectedSegments,
    revealRightInspectorForText,
    selectedItem,
    setSelectedSegmentIds,
    updateConfig,
  ]);

  const handleDuplicateBatch = useCallback(
    (sources: LyricSegment[]) => {
      if (sources.length === 0) return;
      const expandedKeys = expandSelectionKeysWithGroups(
        config,
        sources.map((s) => toSelectionKey('lyric', s.id))
      );
      const expandedIds = new Set(
        expandedKeys.filter((k) => k.startsWith('lyric:')).map((k) => k.slice(6))
      );
      const effectiveSources =
        expandedIds.size > sources.length
          ? config.lyrics.filter((s) => expandedIds.has(s.id))
          : sources;

      const newIds: string[] = [];
      const origins: SpawnAnimationOrigin[] = [];
      const stamp = Date.now().toString(36);

      // Count groupId occurrences so cloned pairs keep a fresh shared groupId
      const groupCounts = new Map<string, number>();
      effectiveSources.forEach((src) => {
        if (src.groupId) {
          groupCounts.set(src.groupId, (groupCounts.get(src.groupId) ?? 0) + 1);
        }
      });
      const groupRemap = new Map<string, string>();
      Array.from(groupCounts.entries()).forEach(([gid, cnt], gIdx) => {
        if (cnt >= 2) {
          groupRemap.set(gid, `grp-${stamp}-d${gIdx}`);
        }
      });

      effectiveSources.forEach((src, idx) => {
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

        effectiveSources.forEach((src, idx) => {
          const nextGroupId = src.groupId ? (groupRemap.get(src.groupId) ?? null) : null;
          placed.push(
            cloneSegmentAtTime(src, newIds[idx], src.startTime, src.laneIndex ?? 0, nextGroupId)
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
    [config, revealRightInspectorForText, setSelectedSegmentIds, updateConfig]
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
    if (selected.length > 0) {
      handleDuplicateBatch(selected);
      return;
    }

    const expanded = expandSelectionKeysWithGroups(config, selectedClipKeys);
    const parsedList = expanded
      .map((k) => parseSelectionKey(k))
      .filter((p): p is NonNullable<typeof p> => p !== null);

    if (parsedList.length >= 2) {
      const firstKind = parsedList[0].kind;
      if (firstKind !== 'lyric' && parsedList.every((p) => p.kind === firstKind)) {
        const limit = computeTimelineLimit(config);
        let newIds: string[] = [];
        updateConfig((prev) => {
          const res = duplicateMediaTrackClipBatch(
            prev,
            firstKind,
            parsedList.map((p) => p.id),
            limit
          );
          newIds = res.newClipIds;
          return res.config;
        });
        if (newIds.length > 0) {
          setSelectedClipKeys(newIds.map((id) => toSelectionKey(firstKind, id)));
          setSelectedItem({ kind: firstKind, clipId: newIds[newIds.length - 1] });
        }
        return;
      }
    }

    if (isMediaSelectedItem(selectedItem)) {
      const track = selectedItem.kind;
      const clip = getTrackClipById(config, track, selectedItem.clipId);
      if (!clip) return;
      let dupId: string | null = null;
      const limit = computeTimelineLimit(config);
      updateConfig((prev) => {
        const res = duplicateMediaTrackClip(prev, track, clip.id, limit);
        dupId = res.newClipId;
        return res.config;
      });
      if (dupId) {
        setSelectedClipKeys([toSelectionKey(track, dupId)]);
        setSelectedItem({ kind: track, clipId: dupId });
      }
    }
  }, [
    config,
    handleDuplicateBatch,
    resolveSelectedSegments,
    selectedClipKeys,
    selectedItem,
    updateConfig,
  ]);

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
    const startAt = Math.max(currentTimeRef.current, config.activeBar.activateAt + 0.5);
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
    revealRightInspectorForText,
    setSelectedSegmentIds,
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
    [setSelectedSegmentIds, updateConfig]
  );

  // Universal Split (Ctrl+B) & Trim (Q/W) at Playhead across ALL 5 track types
  const handleSplitAtPlayhead = useCallback(() => {
    const splitPoint = Number(currentTimeRef.current.toFixed(3));

    const trySplitMediaTrack = (track: MediaTrackKind, preferredClipId?: string): boolean => {
      const clips = getResolvedTrackClips(config, track);
      const preferred = preferredClipId ? clips.find((c) => c.id === preferredClipId) : null;
      const targetClip =
        preferred &&
        splitPoint > preferred.timelineStart + 0.15 &&
        splitPoint < preferred.timelineEnd - 0.15
          ? preferred
          : clips.find(
              (c) => splitPoint > c.timelineStart + 0.15 && splitPoint < c.timelineEnd - 0.15
            );
      if (!targetClip) return false;

      let rightClipId: string | null = null;
      updateConfig((prev) => {
        const res = splitMediaTrackClipAtTime(prev, track, targetClip.id, splitPoint);
        rightClipId = res.rightClipId;
        return res.config;
      });
      if (rightClipId) {
        setSelectedLayerIndex(null);
        setSelectedClipKeys([toSelectionKey(track, rightClipId)]);
        setSelectedItem({ kind: track, clipId: rightClipId });
        return true;
      }
      return false;
    };

    if (isMediaSelectedItem(selectedItem)) {
      trySplitMediaTrack(selectedItem.kind, selectedItem.clipId);
      return;
    }

    const targetSeg =
      selectedItem.kind === 'lyric'
        ? config.lyrics.find((s) => s.id === selectedItem.segmentId)
        : config.lyrics.find(
            (s) => splitPoint > s.startTime + 0.25 && splitPoint < s.endTime - 0.25
          );

    if (
      targetSeg &&
      splitPoint > targetSeg.startTime + 0.25 &&
      splitPoint < targetSeg.endTime - 0.25
    ) {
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
      return;
    }

    // If nothing is selected, smartly split the topmost media/header clip spanning Playhead
    if (selectedItem.kind === 'none') {
      for (const track of ['header', 'video02', 'video01', 'bgm'] as MediaTrackKind[]) {
        if (trySplitMediaTrack(track)) return;
      }
    }
  }, [config, selectedItem, setSelectedSegmentIds, updateConfig]);

  const handleTrimLeftAtPlayhead = useCallback(() => {
    const t = Number(currentTimeRef.current.toFixed(3));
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
      return;
    }

    if (isMediaSelectedItem(selectedItem)) {
      const track = selectedItem.kind;
      const clip = getTrackClipById(config, track, selectedItem.clipId);
      if (!clip) return;
      updateConfig((prev) =>
        trimMediaTrackClipLeft(prev, track, clip.id, t, timelineLimit)
      );
    }
  }, [config, selectedItem, timelineLimit, updateConfig]);

  const handleTrimRightAtPlayhead = useCallback(() => {
    const t = Number(currentTimeRef.current.toFixed(3));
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
      return;
    }

    if (isMediaSelectedItem(selectedItem)) {
      const track = selectedItem.kind;
      const clip = getTrackClipById(config, track, selectedItem.clipId);
      if (!clip) return;
      updateConfig((prev) =>
        trimMediaTrackClipRight(prev, track, clip.id, t, timelineLimit)
      );
    }
  }, [config, selectedItem, timelineLimit, updateConfig]);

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
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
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

      // Universal Same-Type Grouping (`Ctrl/Cmd + G` / `Ctrl/Cmd + Shift + G`) — prevent browser Find!
      if (!isFullscreen && mod && key === 'g') {
        e.preventDefault();
        if (e.shiftKey) {
          handleUngroupSelected();
        } else {
          handleGroupSelected();
        }
        return;
      }

      // Allow Undo/Redo even while Tap-Sync is active, then yield Space/Enter/Backspace/Escape to LyEd Tap-Sync
      if (activeMainTab === 'lyed' && isLyEdTapSyncActive) {
        if (mod && key === 'z') {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
          return;
        }
        if (mod && key === 'y') {
          e.preventDefault();
          handleRedo();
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

      if (!mod && !e.altKey && key === 'f') {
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
        if (selectedClipKeys.length > 0 || selectedItem.kind !== 'none') {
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
    activeMainTab,
    closeCropSettings,
    cropWorkspaceTarget,
    handleClearSelection,
    handleCopySelected,
    handleDeleteSelected,
    handleDuplicateSelected,
    handleGroupSelected,
    handlePasteAtPlayhead,
    handleRedo,
    handleSelectAllLyrics,
    handleSplitAtPlayhead,
    handleTrimLeftAtPlayhead,
    handleTrimRightAtPlayhead,
    handleUndo,
    handleUngroupSelected,
    isExportOpen,
    isFullscreen,
    isLyEdTapSyncActive,
    isProjectDrawerOpen,
    isTapSyncOpen,
    selectedClipKeys.length,
    selectedItem.kind,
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
      clearCachedPreviewVideoFrames();

      bgmFileRef.current = selection.bgmFile;
      video01FileRef.current = selection.video01File;
      const effectiveV2File =
        selection.video02File ??
        (selection.reuseVideo01AsVideo02 ? selection.video01File : null);
      video02FileRef.current = effectiveV2File;

      const nextBgmUrl = getStableObjectUrl(selection.bgmFile);
      const nextV1Url = getStableObjectUrl(selection.video01File);
      const nextV2Url = effectiveV2File
        ? effectiveV2File === selection.video01File
          ? nextV1Url
          : getStableObjectUrl(effectiveV2File)
        : null;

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
            clips: undefined,
          },
          header: {
            ...base.header,
            songTitle: parsedHeader.songTitle || base.header.songTitle,
            subtitle: parsedHeader.subtitle,
            clips: undefined,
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
            clips: undefined,
          },
          video02: effectiveV2File
            ? {
                ...base.video02,
                fileName: effectiveV2File.name,
                sourceWidth: v2Width,
                sourceHeight: v2Height,
                duration: selection.video02File
                  ? selection.video02Duration
                  : selection.video01Duration,
                trimStart: 0,
                trimEnd: selection.video02File
                  ? selection.video02Duration
                  : selection.video01Duration,
                crop: v2Crop,
                clips: undefined,
              }
            : {
                ...base.video02,
                sourceWidth: v2Width,
                sourceHeight: v2Height,
                crop: v2Crop,
                clips: undefined,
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
      commitCurrentTime(0);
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
      commitCurrentTime,
      getStableObjectUrl,
      pausePlayback,
      projects,
      refreshSavedMediaIndex,
      resetHistoryStacks,
      setSelectedSegmentIds,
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
      commitCurrentTime(0);
      setCropWorkspaceTarget(null);
      setActiveMainTab('workspace');
      setSelectedLayerIndex(null);
      setSelectedItem({ kind: 'none' });
      setSelectedSegmentIds([]);
      setShowStartupPicker(false);
      void restoreProjectMediaFromDb(target.id);
    },
    [
      commitCurrentTime,
      pausePlayback,
      projects,
      resetHistoryStacks,
      restoreProjectMediaFromDb,
      setSelectedSegmentIds,
    ]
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

  const runAutomaticExportPipeline = useCallback(
    async (params: {
      localJobId: string;
      targetProjectId: string;
      projectSnapshot: ProjectConfig;
      manualUrls?: StartBackgroundExportPayload['manualUrls'];
    }) => {
      const { localJobId, targetProjectId, projectSnapshot, manualUrls } = params;
      const fontAssets = projectSnapshot.customFonts ?? [];
      const shortId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const proposedJobTag = `job-${shortId}`;

      const areSameMediaFiles = (a: File | null, b: File | null): boolean => {
        if (!a || !b) return false;
        if (a === b) return true;
        return a.size === b.size && a.name === b.name && a.lastModified === b.lastModified;
      };

      const isHttpUrl = (u?: string): u is string =>
        Boolean(u && /^https?:\/\/\S+/i.test(u.trim()));

      const resolveSafeUploadMime = (
        rawFile: File,
        slot: 'video01' | 'video02' | 'bgm'
      ): string => {
        const rawType = (rawFile.type || '').trim().toLowerCase();
        if (slot === 'bgm') {
          if (/^(audio|video)\//.test(rawType)) return rawType;
          const lower = rawFile.name.toLowerCase();
          if (lower.endsWith('.wav')) return 'audio/wav';
          if (lower.endsWith('.m4a') || lower.endsWith('.mp4')) return 'audio/mp4';
          return 'audio/mpeg';
        }
        if (/^video\//.test(rawType)) return rawType;
        const lower = rawFile.name.toLowerCase();
        if (lower.endsWith('.mov')) return 'video/quicktime';
        if (lower.endsWith('.webm')) return 'video/webm';
        return 'video/mp4';
      };

      const failJob = (errorMessage: string) => {
        setExportJobs((prev) =>
          prev.map((j) =>
            j.id === localJobId
              ? {
                  ...j,
                  phase: 'failed',
                  stepDetail: errorMessage,
                  error: errorMessage,
                }
              : j
          )
        );
      };

      try {
        let v1File = targetProjectId === activeProjectId ? video01FileRef.current : null;
        let v2File = targetProjectId === activeProjectId ? video02FileRef.current : null;
        let bgmFile = targetProjectId === activeProjectId ? bgmFileRef.current : null;

        if (!v1File || !bgmFile || targetProjectId !== activeProjectId) {
          try {
            const dbMedia = await loadProjectMedia(targetProjectId);
            if (!v1File && dbMedia.video01) v1File = dbMedia.video01;
            if (!v2File && dbMedia.video02) v2File = dbMedia.video02;
            if (!bgmFile && dbMedia.bgm) bgmFile = dbMedia.bgm;
          } catch {
            // handled by strict validation below
          }
        }

        const fontFileMap = new Map<string, File>();
        if (targetProjectId === activeProjectId) {
          customFontFilesRef.current.forEach((f, k) => fontFileMap.set(k, f));
        }
        if (fontAssets.length > 0 && fontFileMap.size < fontAssets.length) {
          try {
            const dbFonts = await loadProjectCustomFonts(targetProjectId);
            for (const item of dbFonts) {
              if (!fontFileMap.has(item.asset.fileName)) {
                fontFileMap.set(item.asset.fileName, item.file);
              }
            }
          } catch {
            // non-fatal font lookup
          }
        }

        const manualV1 = isHttpUrl(manualUrls?.video01Url)
          ? manualUrls!.video01Url!.trim()
          : undefined;
        const manualV2 = isHttpUrl(manualUrls?.video02Url)
          ? manualUrls!.video02Url!.trim()
          : undefined;
        const manualBgm = isHttpUrl(manualUrls?.bgmUrl)
          ? manualUrls!.bgmUrl!.trim()
          : undefined;

        if (!manualV1 && (!v1File || v1File.size === 0)) {
          failJob(
            'Chưa có tệp Video 01 trên timeline. Vui lòng tải Video 01 vào dự án rồi bấm Thử lại.'
          );
          return;
        }
        if (!manualBgm && (!bgmFile || bgmFile.size === 0)) {
          failJob(
            'Chưa có Nhạc nền BGM trên timeline. Vui lòng chọn tệp nhạc nền rồi bấm Thử lại.'
          );
          return;
        }

        const video02Separate = manualV2
          ? manualV2 !== manualV1
          : Boolean(v2File && (!v1File || !areSameMediaFiles(v1File, v2File)));

        // Canonical normalized filenames in project.json (never alters raw video bytes!)
        projectSnapshot.video01.fileName = 'video01.mp4';
        projectSnapshot.video02.fileName = video02Separate ? 'video02.mp4' : 'video01.mp4';
        projectSnapshot.bgm.fileName = 'bgm.mp3';

        const needsBlobUpload =
          !manualV1 ||
          !manualBgm ||
          (video02Separate && !manualV2) ||
          fontAssets.length > 0;

        if (needsBlobUpload) {
          const probeRes = await fetch('/api/blob/upload', { cache: 'no-store' });
          const probeJson = await safeParseApiJson<{
            ok?: boolean;
            configured?: boolean;
            error?: string;
          }>(probeRes);
          if (!probeJson.configured) {
            failJob(
              probeJson.error ||
                'Chưa tìm thấy biến BLOB_READ_WRITE_TOKEN (hoặc *_READ_WRITE_TOKEN) trên máy chủ Vercel. Vui lòng kiểm tra Storage → Blob rồi bấm Thử lại.'
            );
            return;
          }
        }

        const uploadBlobDirect = async (
          blobPath: string,
          fileOrBlob: File | Blob,
          contentType: string,
          label: string,
          progressBase: number,
          progressSpan: number
        ): Promise<string> => {
          const sizeMb = (fileOrBlob.size / (1024 * 1024)).toFixed(1);
          const updateUploadUi = (pct: number) => {
            const overall = Math.min(
              100,
              Math.max(0, Math.round(progressBase + (pct / 100) * progressSpan))
            );
            setExportJobs((prev) =>
              prev.map((j) =>
                j.id === localJobId
                  ? {
                      ...j,
                      video02Separate,
                      phase: 'uploading-media',
                      uploadPercent: overall,
                      stepDetail: `Đang tải tự động ${label} (${sizeMb} MB) — ${Math.round(pct)}%...`,
                    }
                  : j
              )
            );
          };

          updateUploadUi(0);

          try {
            const blobRes = await uploadToVercelBlob(blobPath, fileOrBlob, {
              access: 'public',
              contentType,
              handleUploadUrl: '/api/blob/upload',
              multipart: true,
              onUploadProgress: ({ percentage }) => updateUploadUi(percentage),
            });
            if (!isHttpUrl(blobRes?.url)) {
              throw new Error(`Vercel Blob không trả về URL hợp lệ cho ${label}.`);
            }
            return blobRes.url.trim();
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            // Automatic fallback if the connected Vercel Blob store is configured as private
            if (/private/i.test(msg)) {
              const privBlob = await uploadToVercelBlob(blobPath, fileOrBlob, {
                access: 'private',
                contentType,
                handleUploadUrl: '/api/blob/upload',
                multipart: true,
                onUploadProgress: ({ percentage }) => updateUploadUi(percentage),
              });
              const presignRes = await fetch('/api/blob/upload', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'presign-get',
                  pathname: privBlob.pathname,
                }),
              });
              const presignJson = await safeParseApiJson<{
                ok?: boolean;
                downloadUrl?: string;
                error?: string;
              }>(presignRes);
              if (presignJson.ok && isHttpUrl(presignJson.downloadUrl)) {
                return presignJson.downloadUrl.trim();
              }
              throw new Error(
                presignJson.error || `Không tạo được URL tải cho ${label} trên Private Blob.`
              );
            }
            throw err;
          }
        };

        // 1. Upload Video 01 (untouched raw .mp4/.mov/.webm bytes)
        let video01Url = manualV1;
        if (!video01Url && v1File) {
          const v1Mime = resolveSafeUploadMime(v1File, 'video01');
          const normalizedV1 = new File([v1File], 'video01.mp4', {
            type: v1Mime,
            lastModified: v1File.lastModified || Date.now(),
          });
          video01Url = await uploadBlobDirect(
            `vibe-jobs/${proposedJobTag}/video01.mp4`,
            normalizedV1,
            v1Mime,
            'Video 01',
            0,
            video02Separate ? 42 : 68
          );
        }

        // 2. Upload Video 02 if distinct (untouched raw bytes); otherwise reuse video01Url
        let video02Url = manualV2;
        if (video02Separate) {
          if (!video02Url && v2File) {
            const v2Mime = resolveSafeUploadMime(v2File, 'video02');
            const normalizedV2 = new File([v2File], 'video02.mp4', {
              type: v2Mime,
              lastModified: v2File.lastModified || Date.now(),
            });
            video02Url = await uploadBlobDirect(
              `vibe-jobs/${proposedJobTag}/video02.mp4`,
              normalizedV2,
              v2Mime,
              'Video 02',
              42,
              30
            );
          }
        } else {
          video02Url = video01Url;
        }

        // 3. Upload BGM audio
        let bgmExportUrl = manualBgm;
        if (!bgmExportUrl && bgmFile) {
          const bgmMime = resolveSafeUploadMime(bgmFile, 'bgm');
          const normalizedBgm = new File([bgmFile], 'bgm.mp3', {
            type: bgmMime,
            lastModified: bgmFile.lastModified || Date.now(),
          });
          bgmExportUrl = await uploadBlobDirect(
            `vibe-jobs/${proposedJobTag}/bgm.mp3`,
            normalizedBgm,
            bgmMime,
            'Nhạc nền BGM',
            video02Separate ? 72 : 68,
            20
          );
        }

        // 4. Upload custom .ttf / .otf fonts (if any)
        const uploadedFontUrls: Array<{ fileName: string; url: string }> = [];
        if (fontAssets.length > 0) {
          for (let i = 0; i < fontAssets.length; i++) {
            const fontAsset = fontAssets[i];
            const fontFile = fontFileMap.get(fontAsset.fileName);
            if (!fontFile) continue;
            const fontMime =
              fontAsset.format === 'otf' ? 'font/otf' : 'font/ttf';
            const fontUrl = await uploadBlobDirect(
              `vibe-jobs/${proposedJobTag}/fonts/${fontAsset.fileName}`,
              fontFile,
              fontMime,
              `Font ${fontAsset.displayName}`,
              88,
              6
            );
            uploadedFontUrls.push({
              fileName: fontAsset.fileName,
              url: fontUrl,
            });
          }
        }

        // 5. Upload project.json directly to Vercel Blob as well
        const projectJsonBlob = new Blob([JSON.stringify(projectSnapshot, null, 2)], {
          type: 'application/json',
        });
        const projectUrl = await uploadBlobDirect(
          `vibe-jobs/${proposedJobTag}/project.json`,
          projectJsonBlob,
          'application/json',
          'Cấu hình project.json',
          94,
          6
        );

        if (
          !isHttpUrl(video01Url) ||
          !isHttpUrl(bgmExportUrl) ||
          (video02Separate && !isHttpUrl(video02Url))
        ) {
          failJob('Chưa xác thực đủ URL tệp nguồn sau khi tải lên. Vui lòng bấm Thử lại.');
          return;
        }

        // 6. Trigger 1-Click GitHub Prerelease + render-4k.yml workflow_dispatch
        setExportJobs((prev) =>
          prev.map((j) =>
            j.id === localJobId
              ? {
                  ...j,
                  video02Separate,
                  uploadPercent: 100,
                  resolvedMediaUrls: {
                    projectUrl,
                    video01Url,
                    video02Url: video02Url || video01Url,
                    bgmUrl: bgmExportUrl,
                  },
                  phase: 'dispatching',
                  stepDetail: 'Đã tải đủ tệp lên Cloud — đang kích hoạt Render 4K...',
                }
              : j
          )
        );

        const triggerRes = await fetch('/api/github/trigger', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'one-click',
            jobTag: proposedJobTag,
            project: projectSnapshot,
            projectUrl,
            video01Url,
            video02Url: video02Url || video01Url,
            bgmUrl: bgmExportUrl,
            fontUrlsJson:
              uploadedFontUrls.length > 0 ? JSON.stringify(uploadedFontUrls) : '',
            video02Separate,
            resolution: projectSnapshot.render.resolution,
            fps: String(projectSnapshot.render.fps),
          }),
        });

        const triggerJson = await safeParseApiJson<{
          ok: boolean;
          error?: string;
          jobTag?: string;
          releaseId?: number;
          releaseHtmlUrl?: string;
        }>(triggerRes);

        if (!triggerJson.ok || !triggerJson.jobTag) {
          failJob(triggerJson.error || 'Không thể kích hoạt tiến trình Render 4K trên GitHub.');
          return;
        }

        const confirmedJobTag = triggerJson.jobTag;
        setExportJobs((prev) =>
          prev.map((j) =>
            j.id === localJobId
              ? {
                  ...j,
                  jobTag: confirmedJobTag,
                  releaseId: triggerJson.releaseId,
                  releaseHtmlUrl: triggerJson.releaseHtmlUrl,
                  video02Separate,
                  phase: 'queued',
                  stepDetail: 'Đang xếp hàng xử lý video 4K...',
                  error: undefined,
                }
              : j
          )
        );
        void pollSingleExportJob(localJobId, confirmedJobTag);
      } catch (err) {
        const rawMsg =
          err instanceof Error ? err.message : 'Lỗi kết nối mạng khi tải tệp nguồn.';
        const cleanMsg = /retrieve the client token/i.test(rawMsg)
          ? 'Không lấy được token tải tệp từ /api/blob/upload. Hãy kiểm tra biến BLOB_READ_WRITE_TOKEN (hoặc *_READ_WRITE_TOKEN) trên Vercel và Redeploy rồi bấm Thử lại.'
          : rawMsg;
        failJob(cleanMsg);
      }
    },
    [activeProjectId, pollSingleExportJob]
  );

  const handleStartBackgroundExport = useCallback(
    (payload: StartBackgroundExportPayload) => {
      primeExportCompletionAlerts();

      const localJobId = `exp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const projectSnapshot = JSON.parse(JSON.stringify(config)) as ProjectConfig;

      const newJob: BackgroundExportJob = {
        id: localJobId,
        jobTag: '',
        projectId: activeProjectId,
        projectName: projectSnapshot.projectName || 'Dự án Vibe',
        resolution: projectSnapshot.render.resolution,
        fps: projectSnapshot.render.fps,
        phase: 'creating-release',
        stepDetail: 'Đang chuẩn bị tệp nguồn từ timeline...',
        uploadPercent: 0,
        createdAt: Date.now(),
        manualUrls: payload.manualUrls,
      };

      setExportJobs((prev) => [newJob, ...prev]);

      void runAutomaticExportPipeline({
        localJobId,
        targetProjectId: activeProjectId,
        projectSnapshot,
        manualUrls: payload.manualUrls,
      });
    },
    [activeProjectId, config, runAutomaticExportPipeline]
  );

  const handleRetryExportJob = useCallback(
    (jobId: string) => {
      primeExportCompletionAlerts();

      const target = exportJobs.find((j) => j.id === jobId);
      if (!target) return;

      notifiedCompletedIdsRef.current.delete(jobId);

      const sourceConfig =
        target.projectId === activeProjectId
          ? config
          : projects.find((p) => p.id === target.projectId)?.config ?? config;

      const projectSnapshot = JSON.parse(JSON.stringify(sourceConfig)) as ProjectConfig;
      projectSnapshot.render = {
        ...projectSnapshot.render,
        resolution: target.resolution,
        fps: target.fps,
      };

      setExportJobs((prev) =>
        prev.map((j) =>
          j.id === jobId
            ? {
                ...j,
                phase: 'creating-release',
                stepDetail: 'Đang thử lại tải tự động tệp nguồn lên Cloud...',
                uploadPercent: 0,
                error: undefined,
              }
            : j
        )
      );

      void runAutomaticExportPipeline({
        localJobId: jobId,
        targetProjectId: target.projectId || activeProjectId,
        projectSnapshot,
        manualUrls: target.manualUrls,
      });
    },
    [activeProjectId, config, exportJobs, projects, runAutomaticExportPipeline]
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
      const nextUrl = getStableObjectUrl(prepared.audioFile);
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
          clips: undefined,
        },
        header: {
          ...prev.header,
          songTitle: parsedHeader.songTitle || prev.header.songTitle,
          subtitle: parsedHeader.subtitle,
        },
      }));
      setMediaStatus((s) => ({ ...s, bgmLoaded: true, isSyntheticDemo: false }));
      handleSelectItem({ kind: 'bgm' });
      commitCurrentTime(0);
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
    const prevV1 = video01FileRef.current;
    const wasSharingV1 =
      !video02FileRef.current || video02FileRef.current === prevV1;
    clearCachedPreviewVideoFrames(wasSharingV1 ? undefined : 'video01');
    video01FileRef.current = file;
    const nextUrl = getStableObjectUrl(file);
    setSlotObjectUrl('video01', nextUrl);

    if (wasSharingV1) {
      video02FileRef.current = file;
      setSlotObjectUrl('video02', nextUrl);
    }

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
        const v2Sw = wasSharingV1 ? vw : prev.video02.sourceWidth || vw;
        const v2Sh = wasSharingV1 ? vh : prev.video02.sourceHeight || vh;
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
            clips: undefined,
          },
          video02: wasSharingV1
            ? {
                ...prev.video02,
                fileName: file.name,
                sourceWidth: vw,
                sourceHeight: vh,
                duration: dur,
                trimStart: 0,
                trimEnd: dur,
                crop: mirroredV2,
                clips: undefined,
              }
            : {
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
      setMediaStatus((s) => ({
        ...s,
        video01Loaded: true,
        video02Loaded: s.video02Loaded || wasSharingV1,
        isSyntheticDemo: false,
      }));
      handleSelectItem({ kind: 'video01' });
    };
  };

  const handleUploadVideo02 = (file: File) => {
    pausePlayback();
    clearCachedPreviewVideoFrames('video02');
    video02FileRef.current = file;
    const nextUrl = getStableObjectUrl(file);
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
            clips: undefined,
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
    createdObjectUrlsRef.current.add(nextBgmUrl);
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
    commitCurrentTime(4.4);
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
        commitCurrentTime(0);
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

  const mediaSources = useMemo(
    () => ({
      video01El: video01Url ? video01Ref.current : null,
      video02El: video02Url ? video02Ref.current : null,
      hasVideo01: mediaStatus.video01Loaded,
      hasVideo02: mediaStatus.video02Loaded,
      isSyntheticDemo: mediaStatus.isSyntheticDemo,
    }),
    [
      mediaStatus.isSyntheticDemo,
      mediaStatus.video01Loaded,
      mediaStatus.video02Loaded,
      video01Url,
      video02Url,
    ]
  );

  const handleToggleMute = useCallback(() => {
    setIsPreviewMuted((v) => !v);
  }, []);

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
      onOpenLyEd={openLyEd}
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
      selectedClipCount={selectedClipKeys.length}
      currentTime={currentTime}
      programDuration={programDuration}
      timelineLimit={timelineLimit}
      onOpenCropWorkspace={(target) => openCropSettings(target)}
      onDeleteSelected={handleDeleteSelected}
      onSplitAtPlayhead={handleSplitAtPlayhead}
      onDuplicateSelected={handleDuplicateSelected}
      onSelectItem={handleSelectItem}
      onOpenTapSync={() => {
        pausePlayback();
        setIsTapSyncOpen(true);
      }}
      onOpenLyEd={openLyEd}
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
      selectedClipKeys={selectedClipKeys}
      selectedLayerIndex={selectedLayerIndex}
      spawnOrigins={spawnOrigins}
      onClearSpawnOrigins={() => setSpawnOrigins([])}
      onSelectItem={handleSelectItem}
      onToggleSelectClip={handleToggleSelectClip}
      onToggleSelectSegment={handleToggleSelectSegment}
      onSelectTrack={handleSelectTrack}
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
      onOpenLyEd={openLyEd}
      onSelectTextBundle={handleSelectTextBundle}
      onGroupSelected={handleGroupSelected}
      onUngroupSelected={handleUngroupSelected}
      onRegisterFitZoomHandler={(fn) => {
        fitZoomHandlerRef.current = fn;
      }}
      onUpdateConfig={updateConfig}
    />
  );

  return (
    <div className="w-screen h-screen bg-[#111114] text-white flex flex-col overflow-hidden relative">
      {/* Hidden synchronized HTML5 Media Elements */}
      <audio
        ref={bgmAudioRef}
        src={bgmUrl ?? undefined}
        muted={isPreviewMuted}
        preload="auto"
        onError={() => {
          void rehydrateMediaSlotFromDb('bgm');
        }}
      />
      <video
        ref={video01Ref}
        src={video01Url ?? undefined}
        muted
        playsInline
        preload="auto"
        onLoadedMetadata={() => {
          syncVideoRef.current(currentTimeRef.current, isPlaying);
          setMediaFrameTick((n) => n + 1);
        }}
        onLoadedData={() => setMediaFrameTick((n) => n + 1)}
        onCanPlay={() => setMediaFrameTick((n) => n + 1)}
        onSeeked={() => setMediaFrameTick((n) => n + 1)}
        onError={() => {
          void rehydrateMediaSlotFromDb('video01');
        }}
        className="hidden"
      />
      <video
        ref={video02Ref}
        src={video02Url ?? undefined}
        muted
        playsInline
        preload="auto"
        onLoadedMetadata={() => {
          syncVideoRef.current(currentTimeRef.current, isPlaying);
          setMediaFrameTick((n) => n + 1);
        }}
        onLoadedData={() => setMediaFrameTick((n) => n + 1)}
        onCanPlay={() => setMediaFrameTick((n) => n + 1)}
        onSeeked={() => setMediaFrameTick((n) => n + 1)}
        onError={() => {
          void rehydrateMediaSlotFromDb('video02');
        }}
        className="hidden"
      />

      {/* 1. Unified 48px macOS Sequoia TopBar */}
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
          primeExportCompletionAlerts();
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

      {/* 2. Active Workspace: Dedicated Lyrics Editor (LyEd) OR Main 3-Pane Studio */}
      {activeMainTab === 'lyed' ? (
        <LyricsEditorWorkspace
          config={config}
          initialTime={lyedEntryTimeRef.current}
          subscribeLiveTime={subscribeLiveTime}
          getCurrentTime={getCurrentTime}
          programDuration={programDuration}
          timelineLimit={timelineLimit}
          isPlaying={isPlaying}
          isMuted={isPreviewMuted}
          isMobileViewport={isMobileViewport}
          playbackSpeed={lyedPlaybackSpeed}
          onPlaybackSpeedChange={setLyEdPlaybackSpeed}
          hideVideoBackground={lyedHideVideoBg}
          onHideVideoBackgroundChange={setLyEdHideVideoBg}
          solidBgColor={lyedSolidBgColor}
          onSolidBgColorChange={setLyEdSolidBgColor}
          pxPerSec={pxPerSec}
          onPxPerSecChange={setPxPerSec}
          leftPanelWidth={leftPanelWidth}
          onLeftPanelWidthChange={setLeftPanelWidth}
          rightPanelWidth={rightPanelWidth}
          onRightPanelWidthChange={setRightPanelWidth}
          timelineHeight={timelineHeight}
          onTimelineHeightChange={setTimelineHeight}
          waveformPeaks={waveformPeaks}
          mediaFrameTick={mediaFrameTick}
          mediaSources={mediaSources}
          selectedSegmentIds={selectedSegmentIds}
          activeSegmentId={
            selectedItem.kind === 'lyric'
              ? selectedItem.segmentId
              : selectedSegmentIds[selectedSegmentIds.length - 1] ?? null
          }
          isTapSyncActive={isLyEdTapSyncActive}
          onTapSyncActiveChange={setIsLyEdTapSyncActive}
          onSelectSegment={handleToggleSelectSegment}
          onClearSelection={handleClearSelection}
          onGroupSelected={handleGroupSelected}
          onUngroupSelected={handleUngroupSelected}
          onDeleteSelected={handleDeleteSelected}
          onDuplicateSelected={handleDuplicateSelected}
          onDuplicateSegmentById={handleDuplicateSegmentById}
          onCopySelected={handleCopySelected}
          onPasteAtPlayhead={handlePasteAtPlayhead}
          onSplitAtPlayhead={handleSplitAtPlayhead}
          onTrimLeftAtPlayhead={handleTrimLeftAtPlayhead}
          onTrimRightAtPlayhead={handleTrimRightAtPlayhead}
          onAddLane={handleAddLane}
          onReorderLayer={handleReorderLayer}
          onDeleteLayer={handleDeleteLayer}
          onTogglePlay={togglePlay}
          onStartPlayback={startPlayback}
          onPausePlayback={pausePlayback}
          onToggleMute={handleToggleMute}
          onSeek={seekTo}
          onStepFrame={stepFrame}
          getTrueBgmTimelineTime={getTrueBgmTimelineTime}
          onUploadCustomFont={handleUploadCustomFont}
          onUpdateConfig={updateConfig}
        />
      ) : (
        <>
          {/* Main Workspace: Desktop Resizable 3-Pane | Tablet Slide-Over Drawers | Mobile Sticky Canvas + Tabs */}
          <main className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden relative">
            {!isMobileViewport && (
              <div
                style={{ width: `${leftPanelWidth}px` }}
                className="hidden xl:flex h-full shrink-0 overflow-hidden"
              >
                {leftPanelEl}
              </div>
            )}

            {!isMobileViewport && (
              <PanelSplitter
                id="studio-left-splitter"
                orientation="vertical"
                direction={1}
                value={leftPanelWidth}
                min={MIN_LEFT_PANEL_WIDTH}
                max={MAX_LEFT_PANEL_WIDTH}
                defaultValue={DEFAULT_LEFT_PANEL_WIDTH}
                ariaLabel="Đổi chiều rộng bảng trái"
                onChange={setLeftPanelWidth}
                className="hidden xl:flex"
              />
            )}

            {tabletLeftOpen && (
              <div
                className="hidden md:flex xl:hidden fixed inset-x-0 top-12 bottom-0 z-30 bg-black/62 backdrop-blur-md animate-apple-backdrop"
                onClick={() => setTabletLeftOpen(false)}
              >
                <div
                  className="w-[300px] h-full shadow-apple-sheet animate-apple-drawer-left"
                  onClick={(e) => e.stopPropagation()}
                >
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
                onToggleMute={handleToggleMute}
                onSeek={seekTo}
                onStepFrame={stepFrame}
                onOpenCropWorkspace={(target) => openCropSettings(target)}
                onUpdateConfig={updateConfig}
              />
            </div>

            {!isMobileViewport && (
              <PanelSplitter
                id="studio-right-splitter"
                orientation="vertical"
                direction={-1}
                value={rightPanelWidth}
                min={MIN_RIGHT_PANEL_WIDTH}
                max={MAX_RIGHT_PANEL_WIDTH}
                defaultValue={DEFAULT_RIGHT_PANEL_WIDTH}
                ariaLabel="Đổi chiều rộng bảng thuộc tính"
                onChange={setRightPanelWidth}
                className="hidden lg:flex"
              />
            )}

            {!isMobileViewport && (
              <div
                style={{ width: `${rightPanelWidth}px` }}
                className="hidden lg:flex h-full shrink-0 overflow-hidden"
              >
                {rightInspectorEl}
              </div>
            )}

            {tabletRightOpen && (
              <div
                className="hidden md:flex lg:hidden fixed inset-x-0 top-12 bottom-0 z-30 bg-black/62 backdrop-blur-md animate-apple-backdrop justify-end"
                onClick={() => setTabletRightOpen(false)}
              >
                <div
                  className="w-[340px] max-w-sm h-full shadow-apple-sheet animate-apple-drawer-right"
                  onClick={(e) => e.stopPropagation()}
                >
                  {rightInspectorEl}
                </div>
              </div>
            )}

            {/* Mobile (< 768px) Touch-Friendly Sliding Glass Tabbed Bottom Control Drawer */}
            {isMobileViewport && (
              <div className="flex md:hidden flex-1 min-h-0 flex-col overflow-hidden border-t border-white/[0.08] bg-[#16161A]">
                <div className="px-2 py-1.5 bg-[#16161A] border-b border-white/[0.08] shrink-0">
                  <SegmentedControl<MobileActivePane>
                    ariaLabel="Bảng điều khiển di động"
                    fullWidth
                    size="sm"
                    value={mobilePane}
                    onChange={setMobilePane}
                    options={[
                      {
                        value: 'timeline',
                        label: 'Timeline',
                        icon: <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />,
                      },
                      {
                        value: 'left',
                        label: 'Media',
                        icon: <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />,
                      },
                      {
                        value: 'inspector',
                        label: 'Thuộc tính',
                        icon: <Sliders className="w-3.5 h-3.5" strokeWidth={1.75} />,
                      },
                    ]}
                  />
                </div>

                <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
                  {mobilePane === 'timeline' && (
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
            )}
          </main>

          {/* 3. Tablet & Desktop Resizable Bottom Multi-Track Timeline */}
          {!isMobileViewport && <div className="hidden md:block shrink-0">{timelineEl}</div>}
        </>
      )}

      {/* 4. Non-Blocking Persistent Background Corner Export Queue */}
      <BackgroundExportWidget
        jobs={exportJobs}
        onRetryJob={(jobId) => handleRetryExportJob(jobId)}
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
            video02: {
              ...prev.video02,
              crop: mirrorCropBetweenSources(
                patch.video01Crop,
                prev.video01.sourceWidth || 1080,
                prev.video01.sourceHeight || 1920,
                prev.video02.sourceWidth || prev.video01.sourceWidth || 1080,
                prev.video02.sourceHeight || prev.video01.sourceHeight || 1920
              ),
            },
            activeBar: {
              ...prev.activeBar,
              yNormalized: patch.yNormalized,
              video2OffsetX: 0,
              video2OffsetY: 0,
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

      {/* 9. Floating Non-Blocking Apple Frosted-Glass Toast */}
      {toast && (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          className="fixed top-14 left-1/2 -translate-x-1/2 z-[120] pointer-events-none apple-glass px-3.5 py-2 rounded-full border border-white/[0.12] shadow-[0_14px_34px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.12)] flex items-center gap-2 text-[12px] font-medium text-white/95 tracking-[-0.01em] animate-apple-sheet"
        >
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{
              backgroundColor:
                toast.tone === 'warning'
                  ? '#FF9F0A'
                  : toast.tone === 'success'
                    ? '#30D158'
                    : '#0A84FF',
            }}
          />
          <span className="whitespace-nowrap">{toast.message}</span>
        </div>
      )}
    </div>
  );
}
