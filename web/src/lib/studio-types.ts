export type WorkflowStep = 1 | 2 | 3 | 4;
export type LeftPanelTab = 'media' | 'lyrics' | 'effects';

export type SelectedTimelineItem =
  | { kind: 'lyric'; segmentId: string }
  | { kind: 'video02' }
  | { kind: 'video01' }
  | { kind: 'bgm' };

export interface LoadedMediaStatus {
  bgmLoaded: boolean;
  video01Loaded: boolean;
  video02Loaded: boolean;
  isSyntheticDemo: boolean;
}
