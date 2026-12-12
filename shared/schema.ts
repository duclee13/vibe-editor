export type AspectRatioPreset = '780:576' | '4:3' | '16:9' | '9:16' | '1:1' | 'custom';
export type LyricColorMode = 'white-all' | 'white-accent' | 'accent-all' | 'white-to-accent';
export type EntryDirection = 'left' | 'right' | 'top' | 'bottom' | 'none';
export type RevealMode = 'word-by-word' | 'line-by-line';
export type LyricGlowMode = 'auto' | 'custom';

export interface LyricWord {
  text: string;
  startTime: number | null;
}

export interface LyricLine {
  id: string;
  text: string;
  words: Array<LyricWord>;
  revealMode: RevealMode;
  manualStartTime: number;
  manualDuration: number;
  entryDuration: number;          // mặc định 0.35s
  entryDirection: EntryDirection; // mặc định 'left'
  entryDistance: number;          // mặc định 24px (hệ 1080px)
  exitDuration: number;           // mặc định 0.3s
}

export interface LyricSegment {
  id: string;
  startTime: number;
  endTime: number;
  /**
   * Explicit timeline depth lane (0 = topmost lane on timeline = drawn ON TOP of higher numbers).
   */
  laneIndex: number;
  /**
   * Optional vertical center position (0..1) on canvas; defaults to 0.78 when omitted/null.
   */
  yNormalized?: number | null;
  colorMode: LyricColorMode;
  accentColor: string;              // mặc định '#D93838'
  colorTransitionProgress: number;  // 0..1 cho white-to-accent
  colorTransitionDuration: number;  // giây
  glowIntensity: number;            // 0..1 (Auto-Glow ON by default, e.g. 0.78)
  glowMode?: LyricGlowMode;         // mặc định 'auto'
  customGlowColor?: string;         // dùng khi glowMode === 'custom'
  fontScale: number;
  lines: Array<LyricLine>;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ProjectConfig {
  version: '1.0.0';
  projectName: string;
  templateId: 'spotify-rain' | string;
  /**
   * Persistent count of lyric depth lanes on the timeline (never auto-collapsed on delete).
   */
  lyricLaneCount?: number;
  bgm: {
    fileName: string;
    duration: number;
    trimStart: number;
    trimEnd: number;
    speed: number;
    volume: number;
    fadeIn: number;
    fadeOut: number;
  };
  video01: {
    fileName: string;
    sourceWidth: number;
    sourceHeight: number;
    duration: number;
    trimStart: number;
    trimEnd: number;
    speed: number;
    crop: CropRect;
  };
  video02: {
    fileName: string;
    sourceWidth: number;
    sourceHeight: number;
    duration: number;
    trimStart: number;
    trimEnd: number;
    speed: number;
    crop: CropRect;
  };
  activeBar: {
    aspectRatio: number;            // 6.58
    yNormalized: number;            // 0..1 (vị trí mép trên của khung 6.58:1 trên chiều cao đầu ra)
    activateAt: number;             // giây trên timeline
    blurTransitionDuration: number; // 0.5s
    blurStrength: number;           // sigma (hệ 1080px)
    dimOpacity: number;             // 0..0.8
    video2OffsetX: number;          // ±px (hệ 1080px)
    video2OffsetY: number;          // ±px (hệ 1080px)
    video2StartTime: number;        // giây bắt đầu của video 02
    alignmentConfirmed: boolean;
  };
  header: {
    enabled: boolean;
    songTitle: string;
    artistName: string;
    showStar: boolean;
    starRotationSpeed: number;
    yNormalized: number | null;
  };
  atmosphere: {
    lightSlashEnabled: boolean;
    lightSlashTime: number;
    lightSlashDuration: number;
    outroMode: 'unblur-then-fade' | 'fade-to-black';
    outroDuration: number;
  };
  lyrics: Array<LyricSegment>;
  render: {
    resolution: '4k' | '1440p' | '1080p'; // mặc định '4k'
    fps: 60 | 120 | 30;                   // mặc định 60, tối đa 120
    aspectRatioPreset: AspectRatioPreset; // mặc định '780:576'
    customRatioWidth?: number;
    customRatioHeight?: number;
    entryBezier: [number, number, number, number]; // mặc định [0.16, 1, 0.3, 1]
  };
}

export interface AccentColorPreset {
  id: string;
  label: string;
  mood: string;
  hex: string;
}

export const ACCENT_COLOR_PRESETS: AccentColorPreset[] = [
  { id: 'crimson', label: 'Đỏ thẫm', mood: 'Sâu lắng · Mặc định', hex: '#D93838' },
  { id: 'coral', label: 'Đỏ san hô', mood: 'Da diết · Nồng nàn', hex: '#E04646' },
  { id: 'sunlight', label: 'Vàng nắng', mood: 'Hoài niệm · Ấm áp', hex: '#F2B705' },
  { id: 'clear-blue', label: 'Xanh lam trong', mood: 'Đêm khuya · Cô đơn', hex: '#3B82F6' },
  { id: 'warm-amber', label: 'Cam ấm', mood: 'Chiều tà · Lãng đãng', hex: '#EA7C24' },
  { id: 'soft-violet', label: 'Tím dịu', mood: 'Mộng mơ · Lofi', hex: '#A855F7' },
];

export interface VibeTemplateMeta {
  id: string;
  name: string;
  badge: string;
  description: string;
  available: boolean;
}

export const VIBE_TEMPLATES: VibeTemplateMeta[] = [
  {
    id: 'spotify-rain',
    name: 'Spotify Luminous Lyrics',
    badge: '4K · 60-120fps',
    description:
      'Cuộn danh sách Spotify tối, khoét thanh nhạc 6.58:1, nền mờ Gaussian, lời 2 dòng Fixed-Slot & Luminous Auto-Glow.',
    available: true,
  },
  {
    id: 'vinyl-minimal',
    name: 'Vinyl Night Minimal',
    badge: 'Kiến trúc mở',
    description: 'Slot mở rộng cho template đĩa than tối giản trong phiên bản tiếp theo.',
    available: false,
  },
];

export const ASPECT_RATIO_OPTIONS: Array<{
  preset: AspectRatioPreset;
  label: string;
  ratio: number;
  hint: string;
}> = [
  { preset: '780:576', label: '780:576', ratio: 780 / 576, hint: 'Chuẩn Spotify ~5 bài' },
  { preset: '4:3', label: '4:3', ratio: 4 / 3, hint: 'Cổ điển' },
  { preset: '16:9', label: '16:9', ratio: 16 / 9, hint: 'Ngang YouTube' },
  { preset: '9:16', label: '9:16', ratio: 9 / 16, hint: 'Dọc Reels / TikTok' },
  { preset: '1:1', label: '1:1', ratio: 1, hint: 'Vuông' },
  { preset: 'custom', label: 'Tùy chỉnh', ratio: 780 / 576, hint: 'Tự do W:H' },
];

export const TIMELINE_DEFAULT_MIN_DURATION = 18;
export const TIMELINE_HEADROOM_SECONDS = 30;

export function getAspectRatioValue(render: ProjectConfig['render']): number {
  switch (render.aspectRatioPreset) {
    case '780:576':
      return 780 / 576;
    case '4:3':
      return 4 / 3;
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
    case '1:1':
      return 1;
    case 'custom': {
      const w = render.customRatioWidth && render.customRatioWidth > 0 ? render.customRatioWidth : 780;
      const h = render.customRatioHeight && render.customRatioHeight > 0 ? render.customRatioHeight : 576;
      return w / h;
    }
    default:
      return 780 / 576;
  }
}

export function roundEven(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

export function getOutputDimensions(render: ProjectConfig['render']): {
  width: number;
  height: number;
  aspectRatio: number;
  scale1080: number;
} {
  const longEdge =
    render.resolution === '4k'
      ? 3840
      : render.resolution === '1440p'
        ? 2560
        : 1920;

  const ratio = getAspectRatioValue(render);
  let width: number;
  let height: number;
  if (ratio >= 1) {
    width = roundEven(longEdge);
    height = roundEven(longEdge / ratio);
  } else {
    height = roundEven(longEdge);
    width = roundEven(longEdge * ratio);
  }

  return {
    width,
    height,
    aspectRatio: width / height,
    scale1080: width / 1080,
  };
}

export function normalizeCustomAspectDimensions(
  width: number,
  height: number
): { customRatioWidth: number; customRatioHeight: number } {
  const safeW = Number.isFinite(width) && width > 0 ? width : 780;
  const safeH = Number.isFinite(height) && height > 0 ? height : 576;
  return {
    customRatioWidth: roundEven(Math.max(2, safeW)),
    customRatioHeight: roundEven(Math.max(2, safeH)),
  };
}

export interface ResolvedVideo02Window {
  trimStart: number;
  trimEnd: number;
  segmentDuration: number;
  speed: number;
  effectiveLoopDuration: number;
  initialPhaseOffset: number;
}

export function resolveVideo02LoopWindow(
  video02: ProjectConfig['video02'],
  activeBar: ProjectConfig['activeBar'],
  actualSourceDuration?: number
): ResolvedVideo02Window {
  const srcDur = Math.max(
    0.1,
    actualSourceDuration && actualSourceDuration > 0
      ? actualSourceDuration
      : video02.duration || 10
  );
  const trimStart = Math.max(0, Math.min(video02.trimStart || 0, Math.max(0, srcDur - 0.05)));
  const rawTrimEnd =
    video02.trimEnd && video02.trimEnd > trimStart
      ? Math.min(video02.trimEnd, srcDur)
      : srcDur;
  const trimEnd = Math.max(trimStart + 0.05, rawTrimEnd);
  const segmentDuration = Math.max(0.05, trimEnd - trimStart);
  const speed = Math.max(0.25, Math.min(4.0, video02.speed || 1));
  const effectiveLoopDuration = segmentDuration / speed;

  const rawStart = Number.isFinite(activeBar.video2StartTime)
    ? activeBar.video2StartTime
    : trimStart;
  let initialPhaseOffset = 0;
  if (rawStart > trimStart && rawStart < trimEnd) {
    initialPhaseOffset = rawStart - trimStart;
  } else if (rawStart > 0 && trimStart === 0 && rawStart < segmentDuration) {
    initialPhaseOffset = rawStart;
  }
  initialPhaseOffset = Math.max(
    0,
    Math.min(initialPhaseOffset, Math.max(0, segmentDuration - 0.02))
  );

  return {
    trimStart,
    trimEnd,
    segmentDuration,
    speed,
    effectiveLoopDuration,
    initialPhaseOffset,
  };
}

export function computeVideo02SourceTime(
  timelineTime: number,
  video02: ProjectConfig['video02'],
  activeBar: ProjectConfig['activeBar'],
  actualSourceDuration?: number
): number {
  const win = resolveVideo02LoopWindow(video02, activeBar, actualSourceDuration);
  const activeElapsed = Math.max(0, timelineTime - Math.max(0, activeBar.activateAt || 0));
  const sourceOffset = (win.initialPhaseOffset + activeElapsed * win.speed) % win.segmentDuration;
  const t = win.trimStart + sourceOffset;
  return Math.max(win.trimStart, Math.min(t, Math.max(win.trimStart, win.trimEnd - 0.01)));
}

export function getEffectiveBgmDuration(bgm: ProjectConfig['bgm']): number {
  const raw = Math.max(0.1, bgm.trimEnd - bgm.trimStart);
  const spd = Math.max(0.25, Math.min(4, bgm.speed || 1));
  return raw / spd;
}

export function getEffectiveVideoDuration(video: ProjectConfig['video01']): number {
  const raw = Math.max(0.1, video.trimEnd - video.trimStart);
  const spd = Math.max(0.25, Math.min(4, video.speed || 1));
  return raw / spd;
}

/**
 * Returns the furthest end timestamp of any object currently placed on the timeline.
 */
export function getLongestTimelineObjectEnd(config: ProjectConfig): number {
  const bgmEnd = getEffectiveBgmDuration(config.bgm);
  const v1End = getEffectiveVideoDuration(config.video01);
  const maxLyricEnd = (config.lyrics || []).reduce(
    (maxVal, seg) => Math.max(maxVal, Number.isFinite(seg.endTime) ? seg.endTime : 0),
    0
  );
  const barMinEnd = (config.activeBar.activateAt || 0) + 1;
  return Math.max(bgmEnd, v1End, maxLyricEnd, barMinEnd);
}

/**
 * Active program duration for playback wrap-around and 4K video export
 * (extends automatically if lyrics or video clips go beyond BGM trim).
 */
export function getProgramDuration(config: ProjectConfig): number {
  const bgmEnd = getEffectiveBgmDuration(config.bgm);
  const v1End = getEffectiveVideoDuration(config.video01);
  const maxLyricEnd = (config.lyrics || []).reduce(
    (maxVal, seg) => Math.max(maxVal, Number.isFinite(seg.endTime) ? seg.endTime : 0),
    0
  );
  return Math.max(bgmEnd, v1End, maxLyricEnd, 1);
}

/**
 * Dynamic Timeline Duration Limit (+30s Headroom):
 * timelineLimit = Math.max(longestObjectEndTime, longestImportedMediaDuration, defaultMinDuration) + 30
 */
export function computeTimelineLimit(
  config: ProjectConfig,
  defaultMinDuration = TIMELINE_DEFAULT_MIN_DURATION
): number {
  const longestObjectEndTime = getLongestTimelineObjectEnd(config);
  const longestImportedMediaDuration = Math.max(
    config.bgm.duration || 0,
    getEffectiveBgmDuration(config.bgm),
    config.video01.duration || 0,
    getEffectiveVideoDuration(config.video01),
    config.video02.duration || 0
  );
  return (
    Math.max(longestObjectEndTime, longestImportedMediaDuration, defaultMinDuration) +
    TIMELINE_HEADROOM_SECONDS
  );
}

export function computeCenteredCropForRatio(
  sourceWidth: number,
  sourceHeight: number,
  targetRatio: number
): CropRect {
  const sw = Math.max(16, sourceWidth || 1080);
  const sh = Math.max(16, sourceHeight || 1920);
  const srcRatio = sw / sh;

  let width: number;
  let height: number;
  if (srcRatio > targetRatio) {
    height = sh;
    width = Math.round(sh * targetRatio);
  } else {
    width = sw;
    height = Math.round(sw / targetRatio);
  }
  width = Math.min(sw, Math.max(16, width));
  height = Math.min(sh, Math.max(16, height));

  return {
    x: Math.round((sw - width) / 2),
    y: Math.round((sh - height) / 2),
    width,
    height,
  };
}

export function tokenizeWords(text: string): string[] {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export function createDefaultLyricLine(
  id: string,
  text: string,
  manualStartTime: number,
  manualDuration: number,
  wordTimestamps?: Array<number | null>
): LyricLine {
  const tokens = tokenizeWords(text);
  return {
    id,
    text,
    words: tokens.map((w, idx) => ({
      text: w,
      startTime: wordTimestamps && idx < wordTimestamps.length ? wordTimestamps[idx] : null,
    })),
    revealMode: 'word-by-word',
    manualStartTime,
    manualDuration,
    entryDuration: 0.35,
    entryDirection: 'left',
    entryDistance: 24,
    exitDuration: 0.3,
  };
}

/**
 * Normalizes any loaded or legacy ProjectConfig (stripping legacy rain fields,
 * ensuring explicit laneIndex, persistent lyricLaneCount, and Auto-Glow defaults).
 */
export function normalizeProjectConfig(raw: ProjectConfig): ProjectConfig {
  const lyrics: LyricSegment[] = (raw.lyrics || []).map((seg) => ({
    ...seg,
    laneIndex:
      typeof seg.laneIndex === 'number' && Number.isFinite(seg.laneIndex) && seg.laneIndex >= 0
        ? Math.floor(seg.laneIndex)
        : 0,
    glowIntensity:
      typeof seg.glowIntensity === 'number' && Number.isFinite(seg.glowIntensity)
        ? seg.glowIntensity
        : 0.78,
    glowMode: seg.glowMode === 'custom' ? 'custom' : 'auto',
    customGlowColor: seg.customGlowColor || seg.accentColor || '#D93838',
  }));

  const maxLane = lyrics.reduce((m, s) => Math.max(m, s.laneIndex), 0);
  const lyricLaneCount = Math.max(raw.lyricLaneCount ?? 1, maxLane + 1, 1);

  return {
    ...raw,
    lyricLaneCount,
    atmosphere: {
      lightSlashEnabled: Boolean(raw.atmosphere?.lightSlashEnabled ?? true),
      lightSlashTime: Number(raw.atmosphere?.lightSlashTime ?? 2.95),
      lightSlashDuration: Number(raw.atmosphere?.lightSlashDuration ?? 0.55),
      outroMode:
        raw.atmosphere?.outroMode === 'fade-to-black' ? 'fade-to-black' : 'unblur-then-fade',
      outroDuration: Number(raw.atmosphere?.outroDuration ?? 1.2),
    },
    lyrics,
  };
}

export function createDefaultProjectConfig(projectName = 'Cơn Mưa Ngang Qua - Vibe Cut'): ProjectConfig {
  const defaultRatio = 780 / 576;
  const defaultCrop = computeCenteredCropForRatio(1080, 1920, defaultRatio);

  return {
    version: '1.0.0',
    projectName,
    templateId: 'spotify-rain',
    lyricLaneCount: 1,
    bgm: {
      fileName: 'bgm.mp3',
      duration: 18,
      trimStart: 0,
      trimEnd: 18,
      speed: 1,
      volume: 1,
      fadeIn: 0.4,
      fadeOut: 1.2,
    },
    video01: {
      fileName: 'video01.mp4',
      sourceWidth: 1080,
      sourceHeight: 1920,
      duration: 18,
      trimStart: 0,
      trimEnd: 18,
      speed: 1,
      crop: { ...defaultCrop },
    },
    video02: {
      fileName: 'video02.mp4',
      sourceWidth: 1080,
      sourceHeight: 1920,
      duration: 12,
      trimStart: 0,
      trimEnd: 12,
      speed: 1,
      crop: { ...defaultCrop },
    },
    activeBar: {
      aspectRatio: 6.58,
      yNormalized: 0.22,
      activateAt: 3.2,
      blurTransitionDuration: 0.5,
      blurStrength: 26,
      dimOpacity: 0.28,
      video2OffsetX: 0,
      video2OffsetY: 0,
      video2StartTime: 0,
      alignmentConfirmed: false,
    },
    header: {
      enabled: true,
      songTitle: 'CHÚNG TA CỦA HIỆN TẠI',
      artistName: 'SƠN TÙNG M-TP',
      showStar: true,
      starRotationSpeed: 50,
      yNormalized: null,
    },
    atmosphere: {
      lightSlashEnabled: true,
      lightSlashTime: 2.95,
      lightSlashDuration: 0.55,
      outroMode: 'unblur-then-fade',
      outroDuration: 1.2,
    },
    lyrics: [
      {
        id: 'seg-1',
        startTime: 3.8,
        endTime: 8.2,
        laneIndex: 0,
        colorMode: 'white-accent',
        accentColor: '#D93838',
        colorTransitionProgress: 0.65,
        colorTransitionDuration: 0.45,
        glowIntensity: 0.78,
        glowMode: 'auto',
        fontScale: 1,
        lines: [
          createDefaultLyricLine(
            'seg-1-line-1',
            'Mùa thu mang giấc mơ quay về',
            3.8,
            1.7,
            [3.8, 4.05, 4.3, 4.58, 4.86, 5.14, 5.4]
          ),
          createDefaultLyricLine(
            'seg-1-line-2',
            'Vẫn nguyên vẹn như hôm nào',
            5.7,
            1.7,
            [5.7, 5.98, 6.28, 6.58, 6.86, 7.15]
          ),
        ],
      },
      {
        id: 'seg-2',
        startTime: 8.4,
        endTime: 13.0,
        laneIndex: 0,
        colorMode: 'white-to-accent',
        accentColor: '#D93838',
        colorTransitionProgress: 0.6,
        colorTransitionDuration: 0.5,
        glowIntensity: 0.82,
        glowMode: 'auto',
        fontScale: 1,
        lines: [
          createDefaultLyricLine(
            'seg-2-line-1',
            'Lá bay theo gió xôn xao',
            8.4,
            1.8,
            [8.4, 8.7, 9.0, 9.3, 9.6, 9.9]
          ),
          createDefaultLyricLine(
            'seg-2-line-2',
            'Chốn xưa anh chờ',
            10.4,
            1.6,
            [10.4, 10.75, 11.1, 11.45]
          ),
        ],
      },
      {
        id: 'seg-3',
        startTime: 13.2,
        endTime: 16.6,
        laneIndex: 0,
        colorMode: 'accent-all',
        accentColor: '#E04646',
        colorTransitionProgress: 0.5,
        colorTransitionDuration: 0.4,
        glowIntensity: 0.85,
        glowMode: 'auto',
        fontScale: 1,
        lines: [
          createDefaultLyricLine(
            'seg-3-line-1',
            'Điều anh luôn giữ kín trong tim',
            13.2,
            1.5
          ),
          createDefaultLyricLine(
            'seg-3-line-2',
            'Thương em đến muôn đời',
            14.8,
            1.3
          ),
        ],
      },
    ],
    render: {
      resolution: '4k',
      fps: 60,
      aspectRatioPreset: '780:576',
      entryBezier: [0.16, 1, 0.3, 1],
    },
  };
}
