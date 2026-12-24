import { MediaTrackKind, ProjectConfig } from '../../../shared/schema';

export type StudioMainTab = 'workspace' | 'settings' | 'lyed';
export type LeftPanelTab = 'media' | 'lyrics' | 'effects';
export type MobileActivePane = 'timeline' | 'left' | 'inspector';
export type CropWorkspaceTarget = 'video01' | 'video02' | 'strip';

export type LyEdPlaybackSpeed = 0.5 | 0.75 | 0.85 | 1 | 1.25;
export const LYED_PLAYBACK_SPEEDS: readonly LyEdPlaybackSpeed[] = [0.5, 0.75, 0.85, 1, 1.25];

export interface StudioToastItem {
  id: number;
  message: string;
  tone?: 'info' | 'warning' | 'success';
}

export type UnifiedClipKind = 'lyric' | MediaTrackKind;

export interface UnifiedClipRef {
  kind: UnifiedClipKind;
  id: string;
}

export function toSelectionKey(kind: UnifiedClipKind, id: string): string {
  return `${kind}:${id}`;
}

export function parseSelectionKey(key: string): UnifiedClipRef | null {
  const colonIdx = key.indexOf(':');
  if (colonIdx <= 0) return null;
  const kind = key.slice(0, colonIdx);
  const id = key.slice(colonIdx + 1);
  if (!id) return null;
  if (
    kind === 'lyric' ||
    kind === 'header' ||
    kind === 'video02' ||
    kind === 'video01' ||
    kind === 'bgm'
  ) {
    return { kind, id };
  }
  return null;
}

export type SelectedTimelineItem =
  | { kind: 'lyric'; segmentId: string }
  | { kind: 'lyric-bundle' }
  | { kind: 'header'; clipId?: string }
  | { kind: 'video02'; clipId?: string }
  | { kind: 'video01'; clipId?: string }
  | { kind: 'bgm'; clipId?: string }
  | { kind: 'none' };

export interface LoadedMediaStatus {
  bgmLoaded: boolean;
  video01Loaded: boolean;
  video02Loaded: boolean;
  isSyntheticDemo: boolean;
}

export interface TrackVisibilityState {
  header?: boolean;
  video02: boolean;
  video01: boolean;
  bgm: boolean;
}

export interface SavedProjectRecord {
  id: string;
  updatedAt: number;
  config: ProjectConfig;
}

export type ExportJobPhase =
  | 'creating-release'
  | 'uploading-media'
  | 'dispatching'
  | 'queued'
  | 'in_progress'
  | 'completed'
  | 'failed';

export interface BackgroundExportJob {
  id: string;
  jobTag: string;
  releaseId?: number;
  projectId: string;
  projectName: string;
  resolution: '4k' | '1440p' | '1080p';
  fps: 60 | 120 | 30;
  phase: ExportJobPhase;
  stepDetail: string;
  uploadPercent?: number;
  createdAt: number;
  releaseHtmlUrl?: string;
  runHtmlUrl?: string;
  renderedMp4Url?: string;
  /** True when Video 02 is a distinct file/URL from Video 01; false when shared (V2 falls back to V1) */
  video02Separate?: boolean;
  releaseAssets?: Array<{
    name: string;
    sizeMb: number;
    downloadUrl: string;
  }>;
  resolvedMediaUrls?: {
    projectUrl?: string;
    video01Url?: string;
    video02Url?: string;
    bgmUrl?: string;
  };
  manualUrls?: {
    video01Url?: string;
    video02Url?: string;
    bgmUrl?: string;
  };
  error?: string;
}
