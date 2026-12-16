import { ProjectConfig } from '../../../shared/schema';

export type StudioMainTab = 'workspace' | 'settings';
export type LeftPanelTab = 'media' | 'lyrics' | 'effects';
export type MobileActivePane = 'timeline' | 'left' | 'inspector';
export type CropWorkspaceTarget = 'video01' | 'video02' | 'strip';

export type SelectedTimelineItem =
  | { kind: 'lyric'; segmentId: string }
  | { kind: 'header' }
  | { kind: 'video02' }
  | { kind: 'video01' }
  | { kind: 'bgm' }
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
  | 'awaiting-assets'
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
  createdAt: number;
  releaseHtmlUrl?: string;
  editReleaseUrl?: string;
  runHtmlUrl?: string;
  renderedMp4Url?: string;
  /** True when Video 02 is a distinct file/URL from Video 01; false when shared (V2 falls back to V1) */
  video02Separate?: boolean;
  releaseAssets?: Array<{
    name: string;
    sizeMb: number;
    downloadUrl: string;
  }>;
  pendingAssetFiles?: Array<{
    slot: 'video01' | 'video02' | 'bgm';
    label: string;
    requiredFileName: string;
    sizeMb?: number;
    reason: 'missing' | 'too-large' | 'upload-failed';
    detail?: string;
  }>;
  resolvedMediaUrls?: {
    video01Url?: string;
    video02Url?: string;
    bgmUrl?: string;
  };
  error?: string;
}
