export type AspectRatioPreset =
  | '145:108'
  | '65:48'
  | '780:576'
  | '4:3'
  | '16:9'
  | '9:16'
  | '1:1'
  | 'custom';
export type LyricColorMode = 'white-all' | 'white-accent' | 'accent-all' | 'white-to-accent';
export type EntryDirection = 'left' | 'right' | 'top' | 'bottom' | 'none';
export type RevealMode = 'word-by-word' | 'line-by-line';
export type LyricGlowMode = 'auto' | 'custom';

export type TextAlignMode = 'left' | 'center' | 'right';
export type TextCaseMode = 'normal' | 'uppercase' | 'lowercase';
export type TextAnimationPreset =
  | 'kinetic-word'
  | 'slide'
  | 'fade'
  | 'pop'
  | 'shrink'
  | 'none';
export type TextLoopPreset = 'none' | 'float' | 'wobble' | 'pulse';
export type EasingPreset = 'expo-out' | 'cubic-out' | 'back-out' | 'smooth' | 'linear';

/**
 * Mandatory pre-crop removing the rightmost 1.58% of source video width
 * so mobile screen-recording scrollbars never appear in viewport, preview, or 4K output.
 */
export const RIGHT_SCROLLBAR_TRIM_RATIO = 0.0158;

/**
 * Primary simplified 870:648 aspect ratio (870 ÷ 6 = 145, 648 ÷ 6 = 108).
 */
export const PRIMARY_ASPECT_RATIO = 145 / 108;

/**
 * Row 2 of 5 fixed horizontal music bar inside the 145:108 frame (top: 20%, height: 20%).
 */
export const MUSIC_BAR_TOTAL_ROWS = 5;
export const MUSIC_BAR_ROW_TOP_NORM = 0.2;
export const MUSIC_BAR_ROW_HEIGHT_NORM = 0.2;

export type LyricTimingGranularity = 'word' | 'phrase' | 'line';
export type LyricColorPreset =
  | 'all-white'
  | 'white-red-accent'
  | 'all-red'
  | 'white-to-red'
  | 'custom';

export interface TextGlowStyle {
  enabled?: boolean;
  color?: string;
  /** 0..100 glow blur/spread radius */
  blur?: number;
  /** 0..100 glow intensity */
  intensity?: number;
}

/**
 * Character / word / sub-line rich-text override indexed strictly by Unicode code points
 * against the object's plain text string (`[start, end)`). Unstyled characters inherit the
 * parent object's base style cleanly while preserving Vietnamese diacritics.
 */
export interface LyricStyleSpan {
  start: number;
  end: number;
  color?: string;
  size?: number;
  fontFamily?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  glow?: TextGlowStyle;
  /** 0..1 character/span opacity override */
  alpha?: number;
  /** px @1080p per-span letter-spacing override */
  letterSpacing?: number;
  /** px @1080p vertical baseline shift (+down / -up) */
  baselineShift?: number;
}

export interface LyricAnimationSpec {
  revealMode: RevealMode;
  direction: EntryDirection;
  fadeIn: number;
  fadeOut: number;
  easing: [number, number, number, number];
}

export interface TextSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  fontFamily?: string;
  fontSize?: number;
  glowEnabled?: boolean;
  glowAuto?: boolean;
  glowColor?: string;
  glowIntensity?: number;
  glowSpread?: number;
  /** 0..1 character/span opacity override */
  alpha?: number;
  /** px @1080p per-span letter-spacing override */
  letterSpacing?: number;
  /** px @1080p vertical baseline shift (+down / -up) */
  baselineShift?: number;
}

export interface CustomFontAsset {
  id: string;
  family: string;
  displayName: string;
  fileName: string;
  format: 'ttf' | 'otf';
}

export const BUILT_IN_FONTS: Array<{ family: string; label: string }> = [
  { family: 'UTM Neutra', label: 'UTM Neutra (CapCut Title)' },
  { family: 'Arno Pro', label: 'Arno Pro (Editorial Serif)' },
  { family: 'Montserrat', label: 'Montserrat (Studio Bold)' },
  { family: 'Inter', label: 'Inter (Clean UI)' },
  { family: 'JetBrains Mono', label: 'JetBrains Mono' },
  { family: 'Georgia', label: 'Georgia (Serif)' },
  { family: 'Arial', label: 'Arial (Sans)' },
];

export interface TextAnimationParams {
  preset: TextAnimationPreset;
  duration: number;
  direction: EntryDirection;
  distance: number;
  startScale: number;
  endScale: number;
  wordStaggerMs: number;
  easing: EasingPreset;
  easingIntensity: number; // 0..100
  /** 0..100 horizontal directional motion blur during entrance */
  motionBlur?: number;
}

export interface LyricStyleConfig {
  align: TextAlignMode;
  xNormalized: number; // 0..1 (default 0.5 = center)
  yNormalized: number; // 0..1 (default 0.78)
  rotationDeg: number; // -180..180
  opacity: number;     // 0..100
  color?: string;      // optional whole-object base text color
  fontFamily: string;
  fontSize: number;    // px @1080p reference (default 37)
  bold: boolean;
  italic: boolean;
  underline: boolean;
  letterSpacing: number; // px @1080p
  lineHeight: number;    // multiplier (default 1.48)
  textCase: TextCaseMode;
  glowEnabled: boolean;  // default true (ON)
  autoGlow: boolean;     // default true (ON)
  glowColor: string;     // manual glow color when autoGlow === false
  glowIntensity: number; // 0..100 (strictly default 30)
  glowSpread: number;    // 0..100 (strictly default 80)
  strokeEnabled: boolean; // default false (OFF)
  strokeColor: string;
  strokeWidth: number;   // px @1080p
  shadowEnabled: boolean; // default false (OFF)
  shadowColor: string;
  shadowOpacity: number; // 0..100
  shadowBlur: number;    // px @1080p
  shadowOffsetX: number; // px @1080p
  shadowOffsetY: number; // px @1080p
  bgEnabled: boolean;    // default false (OFF)
  bgColor: string;
  bgOpacity: number;     // 0..100
  bgPadding: number;     // px @1080p
  bgRadius: number;      // px @1080p
  /** Exact time from clip start until 100% of words finish entering (s) */
  totalInDuration: number;
  /** Individual word entrance duration (s, 0.05..totalInDuration) */
  perWordInDuration: number;
  /** Exact exit duration at the end of the clip (s) */
  totalOutDuration: number;
  /** Continuous hold/loop animation between In and Out */
  loopPreset: TextLoopPreset;
  loopIntensity: number; // 0..100
  animIn: TextAnimationParams;
  animOut: TextAnimationParams;
}

export interface LyricWord {
  text: string;
  startTime: number | null;
  /** Optional shared phrase identifier when words are grouped into 1 beat (`Phrase` mode) */
  phraseId?: string | null;
}

export interface LyricLine {
  id: string;
  text: string;
  spans?: Array<TextSpan>;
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
  /** Optional persistent same-type group ID assigned via Ctrl+G / cleared via Ctrl+Shift+G */
  groupId?: string | null;
  startTime: number;
  endTime: number;
  /** Canonical line end timestamp mirrored with `endTime` for LyEd line-first clips */
  lineEndTime?: number;
  /**
   * Explicit timeline depth lane (0 = topmost lane on timeline = drawn ON TOP of higher numbers).
   */
  laneIndex: number;
  /**
   * Optional vertical center position (0..1) on canvas; defaults to 0.78 when omitted/null.
   */
  yNormalized?: number | null;
  /** Tap-sync beat granularity for this text object (default 'word') */
  timingGranularity?: LyricTimingGranularity;
  colorMode: LyricColorMode;
  /** High-level LyEd line color preset mirrored with `colorMode` & `accentColor` */
  colorPreset?: LyricColorPreset;
  accentColor: string;              // mặc định '#D93838'
  colorTransitionProgress: number;  // 0..1 cho white-to-accent
  colorTransitionDuration: number;  // giây
  glowIntensity: number;            // 0..1 legacy (mirrored with style.glowIntensity / 100)
  glowMode?: LyricGlowMode;         // mặc định 'auto'
  customGlowColor?: string;         // dùng khi glowMode === 'custom'
  fontScale: number;
  style?: LyricStyleConfig;
  /** Structured animation spec synchronized with `style` & `lines[0]` */
  animation?: LyricAnimationSpec;
  /** Code-point indexed per-character / per-word / sub-line style overrides against full text */
  styleSpans?: Array<LyricStyleSpan>;
  lines: Array<LyricLine>;
}

/** First-class alias for dedicated Lyrics Editor (`LyEd`) line-first text objects. */
export type LyricTextObject = LyricSegment;

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VideoColorGradeConfig {
  enabled: boolean;
  /** Default 1.28, range 0.80..1.80 */
  contrast: number;
  /** Default -0.06, range -0.30..+0.20 (crushes washed-out dark gray into deep obsidian black) */
  brightness: number;
  /** Default 1.18, range 0.50..1.80 */
  saturation: number;
}

export interface MusicBarShadowConfig {
  enabled: boolean;
  /** Default 0.85, range 0..1.0 */
  opacity: number;
  /** Default 48 (1080p-normalized px, scaled by width / 1080), range 0..120 */
  spread: number;
}

export interface MusicBarGlowConfig {
  enabled: boolean;
  /** Default '#FFFFFF' (pure white soft luminous fluorescent dual light bars at Row 2 top/bottom) */
  color: string;
  /** Default 100 (0..100 glow intensity) */
  intensity: number;
  /** Default 32 (height/1080-normalized outer halo radius px — yields ±32*s outer halo & ±12*s inner bloom), range 8..100 */
  spread: number;
}

export const DEFAULT_COLOR_GRADE: VideoColorGradeConfig = {
  enabled: true,
  contrast: 1.28,
  brightness: -0.06,
  saturation: 1.18,
};

export const DEFAULT_MUSIC_BAR_SHADOW: MusicBarShadowConfig = {
  enabled: true,
  opacity: 0.85,
  spread: 48,
};

export const DEFAULT_MUSIC_BAR_GLOW: MusicBarGlowConfig = {
  enabled: true,
  color: '#FFFFFF',
  intensity: 100,
  spread: 32,
};

export const VIDEO02_CROSSFADE_DURATION = 0.35;
export const BLUR_RAMP_DELAY_OFFSET = 0.12;
export const DEFAULT_BLUR_RAMP_DURATION = 0.35;
export const DEFAULT_STAR_ROTATION_SPEED = -36;

// Cinematic default Fade-In / Fade-Out durations (seconds)
// Full-length master elements default to fadeOut = 0.0 so they stay cleanly active until the unified Master End Fade-Out
export const DEFAULT_MUSIC_BAR_FADE_IN = 0.35;
export const DEFAULT_MUSIC_BAR_FADE_OUT = 0.0;
export const DEFAULT_HEADER_TITLE_FADE_IN = 0.55;
export const DEFAULT_HEADER_TITLE_FADE_OUT = 0.0;
export const DEFAULT_HEADER_SUBTITLE_FADE_IN = 0.5;
export const DEFAULT_HEADER_SUBTITLE_FADE_OUT = 0.0;
export const DEFAULT_HEADER_CREDIT_FADE_IN = 0.6;
export const DEFAULT_HEADER_CREDIT_FADE_OUT = 0.0;
export const DEFAULT_HEADER_STAR_FADE_IN = 0.65;
export const DEFAULT_HEADER_STAR_FADE_OUT = 0.0;
export const DEFAULT_CUSTOM_TEXT_FADE_IN = 0.4;
export const DEFAULT_CUSTOM_TEXT_FADE_OUT = 0.4;
export const DEFAULT_VIDEO01_FADE_IN = 0.0;
export const DEFAULT_VIDEO01_FADE_OUT = 0.0;
export const DEFAULT_BGM_FADE_IN = 0.0;
export const DEFAULT_BGM_FADE_OUT = 0.0;

// Unified Master End Fade-Out defaults (0.80s visual fade-to-black + 0.10s pure black tail, 1.40s audio fade-out)
export const DEFAULT_MASTER_VIDEO_FADE_OUT = 0.8;
export const DEFAULT_MASTER_BLACK_TAIL = 0.1;
export const DEFAULT_MASTER_AUDIO_FADE_OUT = 1.4;

export const DEFAULT_HEADER_TITLE_FONT = 'UTM Neutra';
export const DEFAULT_HEADER_SUBTITLE_FONT = 'Arno Pro';
export const DEFAULT_HEADER_CREDIT_FONT = 'UTM Neutra';
export const DEFAULT_HEADER_FONT_FAMILY = DEFAULT_HEADER_TITLE_FONT;
export const DEFAULT_HEADER_TITLE_SIZE = 44;
export const DEFAULT_HEADER_SUBTITLE_SIZE = 16;
export const DEFAULT_HEADER_SUBTITLE_ALPHA = 0.75;
export const DEFAULT_HEADER_CREDIT_SIZE = 25;
export const DEFAULT_HEADER_STAR_SIZE = 16;
export const DEFAULT_HEADER_LETTER_SPACING = 7.4;
export const DEFAULT_HEADER_GLOW_INTENSITY = 46;

export interface ResolvedHeaderConfig {
  enabled: boolean;
  songTitle: string;
  subtitle: string;
  artistName: string;
  flankingDashes: boolean;
  showStar: boolean;
  starRotationSpeed: number;
  yNormalized: number | null;
  fontFamily: string;
  titleFontFamily: string;
  subtitleFontFamily: string;
  creditFontFamily: string;
  titleSize: number;
  subtitleSize: number;
  subtitleAlpha: number;
  creditSize: number;
  starSize: number;
  letterSpacing: number;
  glowIntensity: number;
  titleFadeIn: number;
  titleFadeOut: number;
  subtitleFadeIn: number;
  subtitleFadeOut: number;
  creditFadeIn: number;
  creditFadeOut: number;
  starFadeIn: number;
  starFadeOut: number;
}

export function resolveHeaderConfig(
  raw?: Partial<ProjectConfig['header']> | null
): ResolvedHeaderConfig {
  const clampNum = (v: unknown, fallback: number, min: number, max: number): number => {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    return Math.min(max, Math.max(min, n));
  };
  const rawY = raw?.yNormalized;
  const yNormalized =
    typeof rawY === 'number' && Number.isFinite(rawY)
      ? Number(Math.min(0.76, Math.max(0.32, rawY)).toFixed(4))
      : null;

  const legacyFont = typeof raw?.fontFamily === 'string' ? raw.fontFamily.trim() : '';
  const nonDefaultLegacyFont =
    legacyFont && legacyFont.toLowerCase() !== 'montserrat' ? legacyFont : '';

  const rawTitleFont =
    typeof raw?.titleFontFamily === 'string' ? raw.titleFontFamily.trim() : '';
  const rawSubtitleFont =
    typeof raw?.subtitleFontFamily === 'string' ? raw.subtitleFontFamily.trim() : '';
  const rawCreditFont =
    typeof raw?.creditFontFamily === 'string' ? raw.creditFontFamily.trim() : '';

  const titleFontFamily = rawTitleFont || nonDefaultLegacyFont || DEFAULT_HEADER_TITLE_FONT;
  const subtitleFontFamily = rawSubtitleFont || DEFAULT_HEADER_SUBTITLE_FONT;
  const creditFontFamily = rawCreditFont || nonDefaultLegacyFont || DEFAULT_HEADER_CREDIT_FONT;

  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : true,
    songTitle: typeof raw?.songTitle === 'string' ? raw.songTitle : 'THÀNH ĐÔ',
    subtitle: typeof raw?.subtitle === 'string' ? raw.subtitle : '',
    artistName: typeof raw?.artistName === 'string' ? raw.artistName : 'GURBANE',
    flankingDashes: typeof raw?.flankingDashes === 'boolean' ? raw.flankingDashes : true,
    showStar: typeof raw?.showStar === 'boolean' ? raw.showStar : true,
    starRotationSpeed: Number(
      clampNum(raw?.starRotationSpeed, DEFAULT_STAR_ROTATION_SPEED, -360, 360).toFixed(2)
    ),
    yNormalized,
    fontFamily: titleFontFamily,
    titleFontFamily,
    subtitleFontFamily,
    creditFontFamily,
    titleSize: Number(clampNum(raw?.titleSize, DEFAULT_HEADER_TITLE_SIZE, 14, 96).toFixed(2)),
    subtitleSize: Number(
      clampNum(raw?.subtitleSize, DEFAULT_HEADER_SUBTITLE_SIZE, 8, 40).toFixed(2)
    ),
    subtitleAlpha: Number(
      clampNum(raw?.subtitleAlpha, DEFAULT_HEADER_SUBTITLE_ALPHA, 0.1, 1.0).toFixed(3)
    ),
    creditSize: Number(
      clampNum(raw?.creditSize, DEFAULT_HEADER_CREDIT_SIZE, 8, 48).toFixed(2)
    ),
    starSize: Number(clampNum(raw?.starSize, DEFAULT_HEADER_STAR_SIZE, 4, 36).toFixed(2)),
    letterSpacing: Number(
      clampNum(raw?.letterSpacing, DEFAULT_HEADER_LETTER_SPACING, 0, 24).toFixed(2)
    ),
    glowIntensity: Number(
      clampNum(raw?.glowIntensity, DEFAULT_HEADER_GLOW_INTENSITY, 0, 100).toFixed(1)
    ),
    titleFadeIn: Number(
      clampNum(raw?.titleFadeIn, DEFAULT_HEADER_TITLE_FADE_IN, 0, 15).toFixed(2)
    ),
    titleFadeOut: Number(
      clampNum(raw?.titleFadeOut, DEFAULT_HEADER_TITLE_FADE_OUT, 0, 15).toFixed(2)
    ),
    subtitleFadeIn: Number(
      clampNum(raw?.subtitleFadeIn, DEFAULT_HEADER_SUBTITLE_FADE_IN, 0, 15).toFixed(2)
    ),
    subtitleFadeOut: Number(
      clampNum(raw?.subtitleFadeOut, DEFAULT_HEADER_SUBTITLE_FADE_OUT, 0, 15).toFixed(2)
    ),
    creditFadeIn: Number(
      clampNum(raw?.creditFadeIn, DEFAULT_HEADER_CREDIT_FADE_IN, 0, 15).toFixed(2)
    ),
    creditFadeOut: Number(
      clampNum(raw?.creditFadeOut, DEFAULT_HEADER_CREDIT_FADE_OUT, 0, 15).toFixed(2)
    ),
    starFadeIn: Number(
      clampNum(raw?.starFadeIn, DEFAULT_HEADER_STAR_FADE_IN, 0, 15).toFixed(2)
    ),
    starFadeOut: Number(
      clampNum(raw?.starFadeOut, DEFAULT_HEADER_STAR_FADE_OUT, 0, 15).toFixed(2)
    ),
  };
}

export interface EndFadeOutConfig {
  enabled: boolean;
  /** Master visual fade-to-black duration in seconds (default 0.80s, adjustable 0.1s..5.0s) */
  duration: number;
  /** Pure black hold tail at the very end in seconds (default 0.10s, adjustable 0..1.0s) */
  blackTailDuration?: number;
  /** Master audio fade-out duration in seconds (default 1.40s, adjustable 0.1s..5.0s) */
  audioDuration?: number;
  /** Fade entire composite frame (bg, Row 2 bar, header, star, lyrics) to pure #000000 */
  fadeVideo: boolean;
  /** Smoothly attenuate final audio stream down to 0 */
  fadeAudio: boolean;
}

export interface ResolvedEndFadeOutConfig extends EndFadeOutConfig {
  blackTailDuration: number;
  audioDuration: number;
}

export const DEFAULT_END_FADE_OUT: ResolvedEndFadeOutConfig = {
  enabled: true,
  duration: DEFAULT_MASTER_VIDEO_FADE_OUT,
  blackTailDuration: DEFAULT_MASTER_BLACK_TAIL,
  audioDuration: DEFAULT_MASTER_AUDIO_FADE_OUT,
  fadeVideo: true,
  fadeAudio: true,
};

export function resolveEndFadeOut(
  raw?: Partial<EndFadeOutConfig> | null
): ResolvedEndFadeOutConfig {
  const rawDur =
    typeof raw?.duration === 'number' && Number.isFinite(raw.duration)
      ? raw.duration
      : DEFAULT_END_FADE_OUT.duration;
  const rawTail =
    typeof raw?.blackTailDuration === 'number' && Number.isFinite(raw.blackTailDuration)
      ? raw.blackTailDuration
      : DEFAULT_END_FADE_OUT.blackTailDuration;
  const rawAudioDur =
    typeof raw?.audioDuration === 'number' && Number.isFinite(raw.audioDuration)
      ? raw.audioDuration
      : DEFAULT_END_FADE_OUT.audioDuration;
  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : DEFAULT_END_FADE_OUT.enabled,
    duration: Number(Math.min(5.0, Math.max(0.1, rawDur)).toFixed(2)),
    blackTailDuration: Number(Math.min(1.0, Math.max(0, rawTail)).toFixed(2)),
    audioDuration: Number(Math.min(5.0, Math.max(0.1, rawAudioDur)).toFixed(2)),
    fadeVideo:
      typeof raw?.fadeVideo === 'boolean' ? raw.fadeVideo : DEFAULT_END_FADE_OUT.fadeVideo,
    fadeAudio:
      typeof raw?.fadeAudio === 'boolean' ? raw.fadeAudio : DEFAULT_END_FADE_OUT.fadeAudio,
  };
}

export function resolveBlurRampDuration(
  activeBar?: Partial<ProjectConfig['activeBar']> | null,
  topLevelBlurRamp?: number
): number {
  const candidate =
    typeof topLevelBlurRamp === 'number' && Number.isFinite(topLevelBlurRamp)
      ? topLevelBlurRamp
      : typeof activeBar?.blurRampDuration === 'number' &&
          Number.isFinite(activeBar.blurRampDuration)
        ? activeBar.blurRampDuration
        : typeof activeBar?.fadeInDuration === 'number' &&
            Number.isFinite(activeBar.fadeInDuration)
          ? activeBar.fadeInDuration
          : typeof activeBar?.blurTransitionDuration === 'number' &&
              Number.isFinite(activeBar.blurTransitionDuration) &&
              Math.abs(activeBar.blurTransitionDuration - 0.5) > 1e-3
            ? activeBar.blurTransitionDuration
            : DEFAULT_BLUR_RAMP_DURATION;
  return Number(Math.min(15, Math.max(0, candidate)).toFixed(3));
}

export function resolveMusicBarFade(
  video02?: Partial<ProjectConfig['video02']> | null,
  activeBar?: Partial<ProjectConfig['activeBar']> | null,
  topLevelBlurRamp?: number,
  clip?: TimelineMediaClip | null
): { fadeIn: number; fadeOut: number; blurRampIn: number } {
  const rawIn =
    typeof clip?.fadeIn === 'number' && Number.isFinite(clip.fadeIn)
      ? clip.fadeIn
      : typeof video02?.fadeIn === 'number' && Number.isFinite(video02.fadeIn)
        ? video02.fadeIn
        : typeof activeBar?.fadeInDuration === 'number' &&
            Number.isFinite(activeBar.fadeInDuration)
          ? activeBar.fadeInDuration
          : DEFAULT_MUSIC_BAR_FADE_IN;
  const rawOut =
    typeof clip?.fadeOut === 'number' && Number.isFinite(clip.fadeOut)
      ? clip.fadeOut
      : typeof video02?.fadeOut === 'number' && Number.isFinite(video02.fadeOut)
        ? video02.fadeOut
        : typeof activeBar?.fadeOutDuration === 'number' &&
            Number.isFinite(activeBar.fadeOutDuration)
          ? activeBar.fadeOutDuration
          : DEFAULT_MUSIC_BAR_FADE_OUT;
  const blurRampIn =
    typeof clip?.fadeIn === 'number' && Number.isFinite(clip.fadeIn)
      ? Number(Math.min(15, Math.max(0, clip.fadeIn)).toFixed(3))
      : resolveBlurRampDuration(activeBar, topLevelBlurRamp);
  return {
    fadeIn: Number(Math.min(15, Math.max(0, rawIn)).toFixed(3)),
    fadeOut: Number(Math.min(15, Math.max(0, rawOut)).toFixed(3)),
    blurRampIn,
  };
}

export function resolveVideo01Fade(
  video01?: Partial<ProjectConfig['video01']> | null,
  clip?: TimelineMediaClip | null
): { fadeIn: number; fadeOut: number } {
  const rawIn =
    typeof clip?.fadeIn === 'number' && Number.isFinite(clip.fadeIn)
      ? clip.fadeIn
      : typeof video01?.fadeIn === 'number' && Number.isFinite(video01.fadeIn)
        ? video01.fadeIn
        : DEFAULT_VIDEO01_FADE_IN;
  const rawOut =
    typeof clip?.fadeOut === 'number' && Number.isFinite(clip.fadeOut)
      ? clip.fadeOut
      : typeof video01?.fadeOut === 'number' && Number.isFinite(video01.fadeOut)
        ? video01.fadeOut
        : DEFAULT_VIDEO01_FADE_OUT;
  return {
    fadeIn: Number(Math.min(15, Math.max(0, rawIn)).toFixed(3)),
    fadeOut: Number(Math.min(15, Math.max(0, rawOut)).toFixed(3)),
  };
}

export function resolveBgmFade(
  bgm?: Partial<ProjectConfig['bgm']> | null,
  clip?: TimelineMediaClip | null
): { fadeIn: number; fadeOut: number } {
  const rawIn =
    typeof clip?.fadeIn === 'number' && Number.isFinite(clip.fadeIn)
      ? clip.fadeIn
      : typeof bgm?.fadeIn === 'number' && Number.isFinite(bgm.fadeIn)
        ? bgm.fadeIn
        : DEFAULT_BGM_FADE_IN;
  const rawOut =
    typeof clip?.fadeOut === 'number' && Number.isFinite(clip.fadeOut)
      ? clip.fadeOut
      : typeof bgm?.fadeOut === 'number' && Number.isFinite(bgm.fadeOut)
        ? bgm.fadeOut
        : DEFAULT_BGM_FADE_OUT;
  return {
    fadeIn: Number(Math.min(15, Math.max(0, rawIn)).toFixed(3)),
    fadeOut: Number(Math.min(15, Math.max(0, rawOut)).toFixed(3)),
  };
}

const VERSION_KEYWORD_RE =
  /(?:^|[\s([『「\-–—|+_/])(remix|rmx|mashup|lofi|lo-fi|cover|ver|version|edit|slowed|speed\s*up|sped\s*up|rework|bootleg|nightcore|flip)(?=$|[\s)\]』」\-–—|+_/.,!])/i;

const OFFICIAL_NOISE_RE =
  /^\s*(?:official\s*(?:music\s*)?(?:video|audio|mv|lyric[s]?\s*video)|mv\s*official|lyric[s]?\s*video|audio|hd|4k|hq|visualizer)\s*$/i;

/**
 * Smart filename parser for BGM imports:
 * - Detects modified-track version keywords (`remix`, `mashup`, `lofi`, `cover`, `ver`, `edit`, `slowed`, `speed up`)
 *   and splits into `{ songTitle, subtitle }` (activating 3-line Editorial Header mode `[ subtitle ]`).
 * - Leaves `subtitle` empty (`""`) for original tracks (activating clean 2-line Editorial Header mode).
 */
export function parseEditorialHeaderFromFilename(fileName: string): {
  songTitle: string;
  subtitle: string;
  isModifiedTrack: boolean;
} {
  const base = (fileName || '')
    .replace(/^.*[\\/]/, '')
    .replace(/\.[^/.]+$/, '')
    .replace(/(?:[_-]extracted|[_-]audio)$/i, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!base) {
    return { songTitle: '', subtitle: '', isModifiedTrack: false };
  }

  const versionChunks: string[] = [];

  // 1. Inspect (...), [...], 『...』, and 「...」 groups first
  let workTitle = base.replace(
    /\(([^()]+)\)|\[([^\[\]]+)\]|『([^『』]+)』|「([^「」]+)」/g,
    (full, p1, p2, p3, p4) => {
      const inner = String(p1 ?? p2 ?? p3 ?? p4 ?? '').trim();
      if (!inner) return ' ';
      if (VERSION_KEYWORD_RE.test(inner)) {
        versionChunks.push(inner);
        return ' ';
      }
      if (OFFICIAL_NOISE_RE.test(inner)) {
        return ' ';
      }
      return full;
    }
  );

  workTitle = workTitle.replace(/\s+/g, ' ').trim();

  // 2. Inspect spaced dash / pipe segments (" - ", " – ", " | ")
  const parts = workTitle.split(/\s+(?:[-–—|]|\/\/)\s+/);
  if (parts.length > 1) {
    const keptParts: string[] = [];
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      if (VERSION_KEYWORD_RE.test(trimmed)) {
        versionChunks.push(trimmed);
      } else if (!OFFICIAL_NOISE_RE.test(trimmed)) {
        keptParts.push(trimmed);
      }
    }
    if (keptParts.length > 0) {
      workTitle = keptParts.join(' - ');
    }
  }

  // 3. Fallback for unbracketed trailing version phrases (e.g. "Thành Đô lofi ver", "Thành Đô slowed + reverb")
  if (versionChunks.length === 0 && VERSION_KEYWORD_RE.test(workTitle)) {
    const trailingMatch = workTitle.match(
      /^(.*?)\s+((?:(?:lofi|lo-fi|chill|acoustic|piano|guitar|sad|deep|vinahouse)\s+)?(?:remix|rmx|mashup|lofi|lo-fi|cover|ver|version|edit|slowed|speed\s*up|sped\s*up|rework|bootleg|nightcore|flip)\b.*)$/i
    );
    if (trailingMatch && trailingMatch[1]?.trim()) {
      workTitle = trailingMatch[1].trim();
      versionChunks.push(trailingMatch[2].trim());
    }
  }

  const cleanSubtitle = versionChunks
    .map((s) => s.replace(/^[\[\]『』「」()\-–—\s]+|[\[\]『』「」()\-–—\s]+$/g, '').trim())
    .filter(Boolean)
    .join(' · ');

  const cleanTitle = workTitle
    .replace(/^[\[\]『』「」()\-–—\s]+|[\[\]『』「」()\-–—\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    songTitle: cleanTitle || base,
    subtitle: cleanSubtitle,
    isModifiedTrack: cleanSubtitle.length > 0,
  };
}

export function resolveColorGrade(
  raw?: Partial<VideoColorGradeConfig> | null
): VideoColorGradeConfig {
  const clampNum = (v: unknown, fallback: number, min: number, max: number): number => {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    return Math.min(max, Math.max(min, n));
  };
  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : DEFAULT_COLOR_GRADE.enabled,
    contrast: Number(
      clampNum(raw?.contrast, DEFAULT_COLOR_GRADE.contrast, 0.8, 1.8).toFixed(4)
    ),
    brightness: Number(
      clampNum(raw?.brightness, DEFAULT_COLOR_GRADE.brightness, -0.3, 0.2).toFixed(4)
    ),
    saturation: Number(
      clampNum(raw?.saturation, DEFAULT_COLOR_GRADE.saturation, 0.5, 1.8).toFixed(4)
    ),
  };
}

export function resolveMusicBarShadow(
  raw?: Partial<MusicBarShadowConfig> | null
): MusicBarShadowConfig {
  const clampNum = (v: unknown, fallback: number, min: number, max: number): number => {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    return Math.min(max, Math.max(min, n));
  };
  return {
    enabled:
      typeof raw?.enabled === 'boolean' ? raw.enabled : DEFAULT_MUSIC_BAR_SHADOW.enabled,
    opacity: Number(
      clampNum(raw?.opacity, DEFAULT_MUSIC_BAR_SHADOW.opacity, 0, 1).toFixed(4)
    ),
    spread: Number(
      clampNum(raw?.spread, DEFAULT_MUSIC_BAR_SHADOW.spread, 0, 120).toFixed(2)
    ),
  };
}

export function resolveMusicBarGlow(
  raw?: Partial<MusicBarGlowConfig> | null
): MusicBarGlowConfig {
  const clampNum = (v: unknown, fallback: number, min: number, max: number): number => {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    return Math.min(max, Math.max(min, n));
  };
  const rawColor = typeof raw?.color === 'string' ? raw.color.trim().toUpperCase() : '';
  const validHex =
    /^#([0-9A-F]{3}|[0-9A-F]{6})$/.test(rawColor) && rawColor !== '#7EF2A8'
      ? rawColor
      : DEFAULT_MUSIC_BAR_GLOW.color;
  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : DEFAULT_MUSIC_BAR_GLOW.enabled,
    color: validHex,
    intensity: Number(
      clampNum(raw?.intensity, DEFAULT_MUSIC_BAR_GLOW.intensity, 0, 100).toFixed(2)
    ),
    spread: Number(
      clampNum(raw?.spread, DEFAULT_MUSIC_BAR_GLOW.spread, 8, 100).toFixed(2)
    ),
  };
}

export type MediaTrackKind = 'bgm' | 'video01' | 'video02' | 'header';

/**
 * Universal CapCut-style clip descriptor supporting independent move, trim, split (Ctrl+B),
 * copy/paste, duplicate, and delete across BGM, Video 01, Video 02, and Header tracks.
 */
export interface TimelineMediaClip {
  id: string;
  /** Optional persistent same-type group ID assigned via Ctrl+G / cleared via Ctrl+Shift+G */
  groupId?: string | null;
  /** Start timestamp on master timeline in seconds (>= 0) */
  timelineStart: number;
  /** End timestamp on master timeline in seconds (> timelineStart) */
  timelineEnd: number;
  /** Source media trim-in timestamp in seconds (>= 0; elapsed offset for header clips) */
  sourceStart: number;
  /** Source media trim-out timestamp in seconds (> sourceStart) */
  sourceEnd: number;
  /** Optional per-clip playback speed (defaults to track speed) */
  speed?: number;
  /** Optional per-clip audio volume for BGM clips (defaults to bgm.volume) */
  volume?: number;
  /** Optional per-clip Fade-In duration in seconds (>= 0) */
  fadeIn?: number;
  /** Optional per-clip Fade-Out duration in seconds (>= 0) */
  fadeOut?: number;
}

export interface ProjectConfig {
  version: '1.0.0';
  projectName: string;
  templateId: 'spotify-rain' | string;
  /**
   * Persistent count of lyric depth lanes on the timeline.
   */
  lyricLaneCount?: number;
  /**
   * Custom uploaded TTF/OTF fonts persisted per project in IndexedDB & bundled into 4K render jobs.
   */
  customFonts?: Array<CustomFontAsset>;
  bgm: {
    fileName: string;
    duration: number;
    trimStart: number;
    trimEnd: number;
    speed: number;
    volume: number;
    fadeIn: number;
    fadeOut: number;
    /** Optional multi-clip list; when omitted/undefined, auto-migrates from [0, effectiveDur] */
    clips?: Array<TimelineMediaClip>;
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
    /** Fade-In duration in seconds (default 0.00s) */
    fadeIn?: number;
    /** Fade-Out duration in seconds (default 1.80s) */
    fadeOut?: number;
    /** Optional multi-clip list; when omitted/undefined, auto-migrates from [0, effectiveDur] */
    clips?: Array<TimelineMediaClip>;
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
    /** Music Bar (Video 02 + Row 2 White Glow) Fade-In duration in seconds (default 0.35s) */
    fadeIn?: number;
    /** Music Bar (Video 02 + Row 2 White Glow) & Blur Fade-Out duration in seconds (default 1.50s) */
    fadeOut?: number;
    /** Optional multi-clip list; when omitted/undefined, auto-migrates from [activateAt, programEnd] */
    clips?: Array<TimelineMediaClip>;
  };
  activeBar: {
    aspectRatio: number;            // (145/108)*5 = 6.7130 (Row 2 of 5)
    yNormalized: number;            // locked to 0.20 (top 20%)
    activateAt: number;             // giây trên timeline (blurStartTime)
    blurTransitionDuration: number; // mirrored with blurRampDuration (default 0.35s)
    /** Progressive blur + dim + Row 2 shadow/glow ramp duration (default 0.35s) */
    blurRampDuration?: number;
    /** Synced Music Bar Fade-In duration (default 0.35s) */
    fadeInDuration?: number;
    /** Synced Music Bar + Glow + Blur Fade-Out duration (default 1.50s) */
    fadeOutDuration?: number;
    blurStrength: number;           // sigma (hệ 1080px)
    dimOpacity: number;             // 0..0.8
    video2OffsetX: number;          // permanently locked to 0
    video2OffsetY: number;          // permanently locked to 0
    video2StartTime: number;        // giây bắt đầu của video 02
    alignmentConfirmed: boolean;
  };
  /** Optional top-level alias synced with activeBar.blurRampDuration */
  blurRampDuration?: number;
  header: {
    enabled: boolean;
    songTitle: string;
    /** Optional Remix/Mashup/Cover version tag; empty = 2-line Original mode, non-empty = 3-line `[ subtitle ]` mode */
    subtitle?: string;
    artistName: string;
    /** Wrap credit/artist line with flanking em-dashes `—  CREDIT  —` (default true) */
    flankingDashes?: boolean;
    showStar: boolean;
    /** Smooth star rotation speed in deg/sec (default -36°/s counter-clockwise = 10s / revolution) */
    starRotationSpeed: number;
    yNormalized: number | null;
    /** Legacy shared font alias (mirrored with titleFontFamily) */
    fontFamily?: string;
    /** Font family for Title line (default 'UTM Neutra') */
    titleFontFamily?: string;
    /** Font family for Subtitle `『 remix 』` line (default 'Arno Pro') */
    subtitleFontFamily?: string;
    /** Font family for Credit `— GURBANE —` line (default 'UTM Neutra') */
    creditFontFamily?: string;
    /** Title font size in 1080p-normalized px (default 44, range 14..96) */
    titleSize?: number;
    /** Subtitle `『 remix 』` font size in 1080p-normalized px (default 16, range 8..40) */
    subtitleSize?: number;
    /** Subtitle `『 remix 』` text & bracket opacity 0.1..1.0 (default 0.75) */
    subtitleAlpha?: number;
    /** Credit `— GURBANE —` font size in 1080p-normalized px (default 25, range 8..48) */
    creditSize?: number;
    /** 5-point star outer radius in 1080p-normalized px (default 16, range 4..36) */
    starSize?: number;
    /** Title base letter-spacing in 1080p-normalized px (default 7.4, range 0..24) */
    letterSpacing?: number;
    /** Soft white Auto-Glow intensity 0..100 (default 46) */
    glowIntensity?: number;
    /** Individual Fade-In / Fade-Out durations (seconds) for each editorial header element */
    titleFadeIn?: number;
    titleFadeOut?: number;
    subtitleFadeIn?: number;
    subtitleFadeOut?: number;
    creditFadeIn?: number;
    creditFadeOut?: number;
    starFadeIn?: number;
    starFadeOut?: number;
    /** Optional multi-clip list; when omitted/undefined, auto-migrates from [activateAt, programEnd] */
    clips?: Array<TimelineMediaClip>;
  };
  atmosphere: {
    outroMode: 'unblur-then-fade' | 'fade-to-black';
    outroDuration: number;
  };
  /** Master cinematic end fade-out (composite video to #000000 + audio to 0) */
  fadeOut?: EndFadeOutConfig;
  /** High-contrast deep-black video color grade applied identically to Video 01 & Video 02 */
  colorGrade?: VideoColorGradeConfig;
  /** Soft outer top & bottom radiating shadow elevating the Row 2 Music Bar */
  musicBarShadow?: MusicBarShadowConfig;
  /** Pure-white 3-layer procedural dual light bars at Row 2 top & bottom seams */
  musicBarGlow?: MusicBarGlowConfig;
  lyrics: Array<LyricSegment>;
  render: {
    resolution: '4k' | '1440p' | '1080p'; // mặc định '4k'
    fps: 60 | 120 | 30;                   // mặc định 60, tối đa 120
    aspectRatioPreset: AspectRatioPreset; // mặc định '145:108'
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
      'Khung 145:108 tự gọt 1.58% thanh cuộn phải, dải nhạc Hàng 2/5, nền mờ Gaussian & Rich Character Auto-Glow.',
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
  { preset: '145:108', label: '145:108', ratio: 145 / 108, hint: 'Chuẩn Spotify 5 hàng (870:648)' },
  { preset: '4:3', label: '4:3', ratio: 4 / 3, hint: 'Cổ điển' },
  { preset: '16:9', label: '16:9', ratio: 16 / 9, hint: 'Ngang YouTube' },
  { preset: '9:16', label: '9:16', ratio: 9 / 16, hint: 'Dọc Reels / TikTok' },
  { preset: '1:1', label: '1:1', ratio: 1, hint: 'Vuông' },
  { preset: 'custom', label: 'Tùy chỉnh', ratio: 145 / 108, hint: 'Tự do W:H' },
];

export const TIMELINE_DEFAULT_MIN_DURATION = 18;
export const TIMELINE_HEADROOM_SECONDS = 30;

/**
 * Computes the usable horizontal source width after automatically stripping the rightmost 1.58% scrollbar.
 */
export function getUsableSourceWidth(sourceWidth: number): number {
  const sw = Math.max(16, sourceWidth || 1080);
  return Math.max(16, Math.floor(sw * (1 - RIGHT_SCROLLBAR_TRIM_RATIO)));
}

export function getAspectRatioValue(render: ProjectConfig['render']): number {
  switch (render.aspectRatioPreset) {
    case '145:108':
    case '65:48':
    case '780:576':
      return PRIMARY_ASPECT_RATIO;
    case '4:3':
      return 4 / 3;
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
    case '1:1':
      return 1;
    case 'custom': {
      const w = render.customRatioWidth && render.customRatioWidth > 0 ? render.customRatioWidth : 870;
      const h = render.customRatioHeight && render.customRatioHeight > 0 ? render.customRatioHeight : 648;
      return w / h;
    }
    default:
      return PRIMARY_ASPECT_RATIO;
  }
}

export function roundEven(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

export function normalizeCustomAspectDimensions(
  width: number,
  height: number
): { customRatioWidth: number; customRatioHeight: number } {
  const safeW = Number.isFinite(width) && width > 0 ? width : 870;
  const safeH = Number.isFinite(height) && height > 0 ? height : 648;
  return {
    customRatioWidth: roundEven(Math.max(2, safeW)),
    customRatioHeight: roundEven(Math.max(2, safeH)),
  };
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

export function sanitizeMediaClips(
  clips: Array<TimelineMediaClip>,
  maxSourceDur?: number
): Array<TimelineMediaClip> {
  const hasMaxSrc =
    typeof maxSourceDur === 'number' && Number.isFinite(maxSourceDur) && maxSourceDur > 0.1;
  const maxSrc = hasMaxSrc ? maxSourceDur! : Number.POSITIVE_INFINITY;

  return clips
    .filter((c) => c && typeof c.id === 'string' && c.id.length > 0)
    .map((c) => {
      const tlStart = Math.max(0, Number.isFinite(c.timelineStart) ? c.timelineStart : 0);
      const tlEnd = Math.max(
        tlStart + 0.05,
        Number.isFinite(c.timelineEnd) ? c.timelineEnd : tlStart + 0.5
      );
      const rawSrcStart = Math.max(0, Number.isFinite(c.sourceStart) ? c.sourceStart : 0);
      const srcStart = hasMaxSrc
        ? Math.min(rawSrcStart, Math.max(0, maxSrc - 0.05))
        : rawSrcStart;
      const rawSrcEnd = Number.isFinite(c.sourceEnd) ? c.sourceEnd : srcStart + (tlEnd - tlStart);
      const srcEnd = Math.max(
        srcStart + 0.05,
        hasMaxSrc ? Math.min(rawSrcEnd, maxSrc) : rawSrcEnd
      );
      const next: TimelineMediaClip = {
        id: c.id,
        timelineStart: Number(tlStart.toFixed(3)),
        timelineEnd: Number(tlEnd.toFixed(3)),
        sourceStart: Number(srcStart.toFixed(3)),
        sourceEnd: Number(srcEnd.toFixed(3)),
      };
      if (typeof c.groupId === 'string' && c.groupId.trim().length > 0) {
        next.groupId = c.groupId.trim();
      }
      if (typeof c.speed === 'number' && Number.isFinite(c.speed)) {
        next.speed = Number(Math.max(0.25, Math.min(4, c.speed)).toFixed(3));
      }
      if (typeof c.volume === 'number' && Number.isFinite(c.volume)) {
        next.volume = Number(Math.max(0, Math.min(3, c.volume)).toFixed(3));
      }
      if (typeof c.fadeIn === 'number' && Number.isFinite(c.fadeIn)) {
        next.fadeIn = Number(Math.max(0, Math.min(15, c.fadeIn)).toFixed(3));
      }
      if (typeof c.fadeOut === 'number' && Number.isFinite(c.fadeOut)) {
        next.fadeOut = Number(Math.max(0, Math.min(15, c.fadeOut)).toFixed(3));
      }
      return next;
    })
    .sort((a, b) => a.timelineStart - b.timelineStart || a.timelineEnd - b.timelineEnd);
}

export function getResolvedBgmClips(config: ProjectConfig): Array<TimelineMediaClip> {
  if (Array.isArray(config.bgm.clips)) {
    return sanitizeMediaClips(config.bgm.clips, config.bgm.duration);
  }
  const effDur = getEffectiveBgmDuration(config.bgm);
  const bgmFade = resolveBgmFade(config.bgm);
  return [
    {
      id: 'bgm-clip-1',
      timelineStart: 0,
      timelineEnd: Number(effDur.toFixed(3)),
      sourceStart: Number(Math.max(0, config.bgm.trimStart || 0).toFixed(3)),
      sourceEnd: Number(
        Math.max((config.bgm.trimStart || 0) + 0.1, config.bgm.trimEnd || config.bgm.duration || effDur).toFixed(3)
      ),
      speed: config.bgm.speed,
      volume: config.bgm.volume,
      fadeIn: bgmFade.fadeIn,
      fadeOut: bgmFade.fadeOut,
    },
  ];
}

export function getResolvedVideo01Clips(config: ProjectConfig): Array<TimelineMediaClip> {
  if (Array.isArray(config.video01.clips)) {
    return sanitizeMediaClips(config.video01.clips, config.video01.duration);
  }
  const effDur = getEffectiveVideoDuration(config.video01);
  const v1Fade = resolveVideo01Fade(config.video01);
  return [
    {
      id: 'v1-clip-1',
      timelineStart: 0,
      timelineEnd: Number(effDur.toFixed(3)),
      sourceStart: Number(Math.max(0, config.video01.trimStart || 0).toFixed(3)),
      sourceEnd: Number(
        Math.max(
          (config.video01.trimStart || 0) + 0.05,
          config.video01.trimEnd || config.video01.duration || effDur
        ).toFixed(3)
      ),
      speed: config.video01.speed,
      fadeIn: v1Fade.fadeIn,
      fadeOut: v1Fade.fadeOut,
    },
  ];
}

function getBaseMediaProgramEnd(config: ProjectConfig): number {
  const bgmClips = getResolvedBgmClips(config);
  const v1Clips = getResolvedVideo01Clips(config);
  const bgmMax = bgmClips.reduce((m, c) => Math.max(m, c.timelineEnd), 0);
  const v1Max = v1Clips.reduce((m, c) => Math.max(m, c.timelineEnd), 0);
  const maxLyricEnd = (config.lyrics || []).reduce(
    (maxVal, seg) => Math.max(maxVal, Number.isFinite(seg.endTime) ? seg.endTime : 0),
    0
  );
  return Math.max(bgmMax, v1Max, maxLyricEnd, 1);
}

export function getResolvedVideo02Clips(config: ProjectConfig): Array<TimelineMediaClip> {
  if (Array.isArray(config.video02.clips)) {
    return sanitizeMediaClips(config.video02.clips, config.video02.duration);
  }
  const t0 = Math.max(0, config.activeBar.activateAt || 0);
  const baseEnd = getBaseMediaProgramEnd(config);
  const tlEnd = Math.max(t0 + 0.5, baseEnd);
  const v2Fade = resolveMusicBarFade(config.video02, config.activeBar, config.blurRampDuration);
  return [
    {
      id: 'v2-clip-1',
      timelineStart: Number(t0.toFixed(3)),
      timelineEnd: Number(tlEnd.toFixed(3)),
      sourceStart: Number(Math.max(0, config.video02.trimStart || 0).toFixed(3)),
      sourceEnd: Number(
        Math.max(
          (config.video02.trimStart || 0) + 0.05,
          config.video02.trimEnd || config.video02.duration || 10
        ).toFixed(3)
      ),
      speed: config.video02.speed,
      fadeIn: v2Fade.fadeIn,
      fadeOut: v2Fade.fadeOut,
    },
  ];
}

export function getResolvedHeaderClips(config: ProjectConfig): Array<TimelineMediaClip> {
  if (Array.isArray(config.header.clips)) {
    return sanitizeMediaClips(config.header.clips);
  }
  const t0 = Math.max(0, config.activeBar.activateAt || 0);
  const baseEnd = getBaseMediaProgramEnd(config);
  const tlEnd = Math.max(t0 + 1, baseEnd);
  return [
    {
      id: 'header-clip-1',
      timelineStart: Number(t0.toFixed(3)),
      timelineEnd: Number(tlEnd.toFixed(3)),
      sourceStart: 0,
      sourceEnd: Number(Math.max(0.5, tlEnd - t0).toFixed(3)),
    },
  ];
}

export function getResolvedTrackClips(
  config: ProjectConfig,
  track: MediaTrackKind
): Array<TimelineMediaClip> {
  switch (track) {
    case 'bgm':
      return getResolvedBgmClips(config);
    case 'video01':
      return getResolvedVideo01Clips(config);
    case 'video02':
      return getResolvedVideo02Clips(config);
    case 'header':
      return getResolvedHeaderClips(config);
  }
}

export function getTrackClipById(
  config: ProjectConfig,
  track: MediaTrackKind,
  clipId?: string
): TimelineMediaClip | null {
  const clips = getResolvedTrackClips(config, track);
  if (clips.length === 0) return null;
  if (clipId) {
    const found = clips.find((c) => c.id === clipId);
    if (found) return found;
  }
  return clips[0];
}

export function findActiveClipAtTime(
  clips: Array<TimelineMediaClip>,
  timeSec: number
): TimelineMediaClip | null {
  if (!clips || clips.length === 0) return null;
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const isLast = i === clips.length - 1;
    if (
      timeSec >= c.timelineStart - 1e-4 &&
      (timeSec < c.timelineEnd - 1e-4 || (isLast && timeSec <= c.timelineEnd + 1e-4))
    ) {
      return c;
    }
  }
  return null;
}

export function hasAdjacentPreviousClip(
  clips: Array<TimelineMediaClip>,
  clip: TimelineMediaClip,
  epsilon = 0.04
): boolean {
  return clips.some(
    (other) =>
      other.id !== clip.id &&
      Math.abs(other.timelineEnd - clip.timelineStart) <= epsilon
  );
}

export function hasAdjacentNextClip(
  clips: Array<TimelineMediaClip>,
  clip: TimelineMediaClip,
  epsilon = 0.04
): boolean {
  return clips.some(
    (other) =>
      other.id !== clip.id &&
      Math.abs(other.timelineStart - clip.timelineEnd) <= epsilon
  );
}

export function computeClipSourceTime(
  clip: TimelineMediaClip,
  timeSec: number,
  fallbackSpeed = 1,
  loopWithinSource = false,
  initialPhaseOffset = 0
): number {
  const spd = Math.max(0.25, Math.min(4, clip.speed ?? fallbackSpeed ?? 1));
  const srcStart = Math.max(0, clip.sourceStart || 0);
  const srcEnd = Math.max(srcStart + 0.05, clip.sourceEnd || srcStart + 0.05);
  const span = Math.max(0.05, srcEnd - srcStart);
  const elapsed = Math.max(0, timeSec - clip.timelineStart);
  if (loopWithinSource) {
    const offset = (Math.max(0, initialPhaseOffset) + elapsed * spd) % span;
    return Math.max(srcStart, Math.min(srcStart + offset, Math.max(srcStart, srcEnd - 0.01)));
  }
  const raw = srcStart + elapsed * spd;
  return Math.max(srcStart, Math.min(raw, Math.max(srcStart, srcEnd - 0.01)));
}

/**
 * Writes an explicit clip array to the target track while keeping legacy top-level
 * trimStart/trimEnd fields in sync with the primary clip for seamless backward compatibility.
 */
export function syncLegacyTrackFieldsFromClips(
  config: ProjectConfig,
  track: MediaTrackKind,
  rawClips: Array<TimelineMediaClip>
): ProjectConfig {
  if (track === 'bgm') {
    const clips = sanitizeMediaClips(rawClips, config.bgm.duration);
    const primary = clips[0];
    return {
      ...config,
      bgm: {
        ...config.bgm,
        ...(primary
          ? {
              trimStart: primary.sourceStart,
              trimEnd: primary.sourceEnd,
            }
          : {}),
        clips,
      },
    };
  }
  if (track === 'video01') {
    const clips = sanitizeMediaClips(rawClips, config.video01.duration);
    const primary = clips[0];
    return {
      ...config,
      video01: {
        ...config.video01,
        ...(primary
          ? {
              trimStart: primary.sourceStart,
              trimEnd: primary.sourceEnd,
            }
          : {}),
        clips,
      },
    };
  }
  if (track === 'video02') {
    const clips = sanitizeMediaClips(rawClips, config.video02.duration);
    const primary = clips[0];
    return {
      ...config,
      video02: {
        ...config.video02,
        ...(primary
          ? {
              trimStart: primary.sourceStart,
              trimEnd: primary.sourceEnd,
            }
          : {}),
        clips,
      },
    };
  }
  const clips = sanitizeMediaClips(rawClips);
  return {
    ...config,
    header: {
      ...config.header,
      clips,
    },
  };
}

export function getLongestTimelineObjectEnd(config: ProjectConfig): number {
  const bgmMax = getResolvedBgmClips(config).reduce((m, c) => Math.max(m, c.timelineEnd), 0);
  const v1Max = getResolvedVideo01Clips(config).reduce((m, c) => Math.max(m, c.timelineEnd), 0);
  const v2Max = Array.isArray(config.video02.clips)
    ? sanitizeMediaClips(config.video02.clips, config.video02.duration).reduce(
        (m, c) => Math.max(m, c.timelineEnd),
        0
      )
    : (config.activeBar.activateAt || 0) + 1;
  const headerMax = Array.isArray(config.header.clips)
    ? sanitizeMediaClips(config.header.clips).reduce((m, c) => Math.max(m, c.timelineEnd), 0)
    : 0;
  const maxLyricEnd = (config.lyrics || []).reduce(
    (maxVal, seg) => Math.max(maxVal, Number.isFinite(seg.endTime) ? seg.endTime : 0),
    0
  );
  return Math.max(bgmMax, v1Max, v2Max, headerMax, maxLyricEnd, 1);
}

export function getProgramDuration(config: ProjectConfig): number {
  const bgmMax = getResolvedBgmClips(config).reduce((m, c) => Math.max(m, c.timelineEnd), 0);
  const v1Max = getResolvedVideo01Clips(config).reduce((m, c) => Math.max(m, c.timelineEnd), 0);
  const v2Max = Array.isArray(config.video02.clips)
    ? sanitizeMediaClips(config.video02.clips, config.video02.duration).reduce(
        (m, c) => Math.max(m, c.timelineEnd),
        0
      )
    : 0;
  const headerMax = Array.isArray(config.header.clips)
    ? sanitizeMediaClips(config.header.clips).reduce((m, c) => Math.max(m, c.timelineEnd), 0)
    : 0;
  const maxLyricEnd = (config.lyrics || []).reduce(
    (maxVal, seg) => Math.max(maxVal, Number.isFinite(seg.endTime) ? seg.endTime : 0),
    0
  );
  return Math.max(bgmMax, v1Max, v2Max, headerMax, maxLyricEnd, 1);
}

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

/**
 * Computes centered crop strictly within the pre-cropped usable width (x=0..usableWidth),
 * automatically stripping the rightmost 1.58% mobile scrollbar.
 */
export function computeCenteredCropForRatio(
  sourceWidth: number,
  sourceHeight: number,
  targetRatio: number
): CropRect {
  const usableW = getUsableSourceWidth(sourceWidth || 1080);
  const sh = Math.max(16, sourceHeight || 1920);
  const safeRatio =
    Number.isFinite(targetRatio) && targetRatio > 0 ? targetRatio : PRIMARY_ASPECT_RATIO;
  const srcRatio = usableW / sh;

  let width: number;
  let height: number;
  if (srcRatio > safeRatio) {
    height = sh;
    width = Math.round(sh * safeRatio);
  } else {
    width = usableW;
    height = Math.round(usableW / safeRatio);
  }
  width = Math.min(usableW, Math.max(16, width));
  height = Math.min(sh, Math.max(16, height));

  return {
    x: Math.max(0, Math.round((usableW - width) / 2)),
    y: Math.max(0, Math.round((sh - height) / 2)),
    width,
    height,
  };
}

/**
 * Clamps any CropRect into the pre-cropped usable source domain [0..usableW] x [0..sourceHeight].
 */
export function clampCropToUsableBounds(
  crop: CropRect | undefined,
  sourceWidth: number,
  sourceHeight: number,
  lockedRatio?: number | null
): CropRect {
  const usableW = getUsableSourceWidth(sourceWidth || 1080);
  const sh = Math.max(16, sourceHeight || 1920);
  if (!crop || !Number.isFinite(crop.width) || crop.width <= 0) {
    return computeCenteredCropForRatio(
      sourceWidth,
      sourceHeight,
      lockedRatio || PRIMARY_ASPECT_RATIO
    );
  }

  let width = Math.min(usableW, Math.max(16, Math.round(crop.width)));
  let height = Math.min(sh, Math.max(16, Math.round(crop.height)));
  if (lockedRatio && lockedRatio > 0) {
    height = Math.round(width / lockedRatio);
    if (height > sh) {
      height = sh;
      width = Math.min(usableW, Math.max(16, Math.round(height * lockedRatio)));
    }
  }
  const x = Math.max(0, Math.min(Math.round(crop.x || 0), Math.max(0, usableW - width)));
  const y = Math.max(0, Math.min(Math.round(crop.y || 0), Math.max(0, sh - height)));
  return { x, y, width, height };
}

/**
 * Mirrors Video 01's exact viewport onto Video 02 within usable pre-cropped dimensions.
 */
export function mirrorCropBetweenSources(
  sourceCrop: CropRect,
  fromSourceW: number,
  fromSourceH: number,
  toSourceW: number,
  toSourceH: number
): CropRect {
  const u1 = getUsableSourceWidth(fromSourceW || 1080);
  const h1 = Math.max(16, fromSourceH || 1920);
  const u2 = getUsableSourceWidth(toSourceW || fromSourceW || 1080);
  const h2 = Math.max(16, toSourceH || fromSourceH || 1920);
  const rx = u2 / u1;
  const ry = h2 / h1;
  return clampCropToUsableBounds(
    {
      x: Math.round(sourceCrop.x * rx),
      y: Math.round(sourceCrop.y * ry),
      width: Math.round(sourceCrop.width * rx),
      height: Math.round(sourceCrop.height * ry),
    },
    toSourceW || fromSourceW || 1080,
    h2
  );
}

export function tokenizeWords(text: string): string[] {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

// ================= RICH TEXT SPAN & STYLE HELPERS =================

export function createDefaultLyricStyle(
  partial?: Partial<LyricStyleConfig>,
  legacySeg?: Partial<LyricSegment>
): LyricStyleConfig {
  const firstLine = legacySeg?.lines?.[0];
  const baseFontPx = Math.max(
    14,
    Math.round(37 * (legacySeg?.fontScale && legacySeg.fontScale > 0 ? legacySeg.fontScale : 1))
  );

  const defaultPerWordIn = Number.isFinite(partial?.perWordInDuration)
    ? Math.max(0.05, Number(partial!.perWordInDuration))
    : Number.isFinite(partial?.animIn?.duration)
      ? Math.max(0.05, Number(partial!.animIn!.duration))
      : firstLine?.entryDuration ?? DEFAULT_CUSTOM_TEXT_FADE_IN;

  const segClipDur =
    legacySeg &&
    typeof legacySeg.startTime === 'number' &&
    typeof legacySeg.endTime === 'number' &&
    legacySeg.endTime > legacySeg.startTime
      ? legacySeg.endTime - legacySeg.startTime
      : 3.6;

  const defaultOutDur = Number.isFinite(partial?.totalOutDuration)
    ? Math.max(0, Number(partial!.totalOutDuration))
    : Number.isFinite(partial?.animOut?.duration)
      ? Math.max(0, Number(partial!.animOut!.duration))
      : firstLine?.exitDuration ?? DEFAULT_CUSTOM_TEXT_FADE_OUT;

  const defaultTotalIn = Number.isFinite(partial?.totalInDuration)
    ? Math.max(0, Number(partial!.totalInDuration))
    : Math.min(DEFAULT_CUSTOM_TEXT_FADE_IN, Math.max(0.05, segClipDur - defaultOutDur));

  return {
    align: partial?.align ?? 'center',
    xNormalized: Number.isFinite(partial?.xNormalized) ? Number(partial!.xNormalized) : 0.5,
    yNormalized: Number.isFinite(partial?.yNormalized)
      ? Number(partial!.yNormalized)
      : legacySeg?.yNormalized !== null &&
          legacySeg?.yNormalized !== undefined &&
          Number.isFinite(legacySeg.yNormalized)
        ? legacySeg.yNormalized
        : 0.74,
    rotationDeg: Number.isFinite(partial?.rotationDeg) ? Number(partial!.rotationDeg) : 0,
    opacity: Number.isFinite(partial?.opacity) ? Number(partial!.opacity) : 100,
    color: partial?.color,
    fontFamily: partial?.fontFamily || 'Montserrat',
    fontSize: Number.isFinite(partial?.fontSize) ? Number(partial!.fontSize) : baseFontPx,
    bold: partial?.bold ?? true,
    italic: partial?.italic ?? false,
    underline: partial?.underline ?? false,
    letterSpacing: Number.isFinite(partial?.letterSpacing) ? Number(partial!.letterSpacing) : 0,
    lineHeight: Number.isFinite(partial?.lineHeight) ? Number(partial!.lineHeight) : 1.48,
    textCase: partial?.textCase ?? 'normal',
    glowEnabled: partial?.glowEnabled ?? true,
    autoGlow:
      partial?.autoGlow !== undefined
        ? partial.autoGlow
        : legacySeg?.glowMode === 'custom'
          ? false
          : true,
    glowColor: partial?.glowColor || legacySeg?.customGlowColor || '#FFFFFF',
    glowIntensity: Number.isFinite(partial?.glowIntensity)
      ? Number(partial!.glowIntensity)
      : 30,
    glowSpread: Number.isFinite(partial?.glowSpread) ? Number(partial!.glowSpread) : 80,
    strokeEnabled: partial?.strokeEnabled ?? false,
    strokeColor: partial?.strokeColor || '#000000',
    strokeWidth: Number.isFinite(partial?.strokeWidth) ? Number(partial!.strokeWidth) : 2,
    shadowEnabled: partial?.shadowEnabled ?? false,
    shadowColor: partial?.shadowColor || '#000000',
    shadowOpacity: Number.isFinite(partial?.shadowOpacity) ? Number(partial!.shadowOpacity) : 75,
    shadowBlur: Number.isFinite(partial?.shadowBlur) ? Number(partial!.shadowBlur) : 14,
    shadowOffsetX: Number.isFinite(partial?.shadowOffsetX) ? Number(partial!.shadowOffsetX) : 0,
    shadowOffsetY: Number.isFinite(partial?.shadowOffsetY) ? Number(partial!.shadowOffsetY) : 5,
    bgEnabled: partial?.bgEnabled ?? false,
    bgColor: partial?.bgColor || '#000000',
    bgOpacity: Number.isFinite(partial?.bgOpacity) ? Number(partial!.bgOpacity) : 55,
    bgPadding: Number.isFinite(partial?.bgPadding) ? Number(partial!.bgPadding) : 16,
    bgRadius: Number.isFinite(partial?.bgRadius) ? Number(partial!.bgRadius) : 12,
    totalInDuration: defaultTotalIn,
    perWordInDuration: Math.min(defaultPerWordIn, Math.max(0.05, defaultTotalIn || DEFAULT_CUSTOM_TEXT_FADE_IN)),
    totalOutDuration: defaultOutDur,
    loopPreset: partial?.loopPreset ?? 'none',
    loopIntensity: Number.isFinite(partial?.loopIntensity) ? Number(partial!.loopIntensity) : 40,
    animIn: {
      preset: partial?.animIn?.preset ?? 'fade',
      duration: defaultTotalIn,
      direction: partial?.animIn?.direction ?? firstLine?.entryDirection ?? 'none',
      distance: Number.isFinite(partial?.animIn?.distance)
        ? Number(partial!.animIn!.distance)
        : firstLine?.entryDistance ?? 24,
      startScale: Number.isFinite(partial?.animIn?.startScale)
        ? Number(partial!.animIn!.startScale)
        : 1,
      endScale: Number.isFinite(partial?.animIn?.endScale)
        ? Number(partial!.animIn!.endScale)
        : 1,
      wordStaggerMs: Number.isFinite(partial?.animIn?.wordStaggerMs)
        ? Number(partial!.animIn!.wordStaggerMs)
        : 0,
      easing: partial?.animIn?.easing ?? 'expo-out',
      easingIntensity: Number.isFinite(partial?.animIn?.easingIntensity)
        ? Number(partial!.animIn!.easingIntensity)
        : 85,
      motionBlur: Number.isFinite(partial?.animIn?.motionBlur)
        ? Number(partial!.animIn!.motionBlur)
        : 0,
    },
    animOut: {
      preset: partial?.animOut?.preset ?? 'fade',
      duration: defaultOutDur,
      direction: partial?.animOut?.direction ?? 'none',
      distance: Number.isFinite(partial?.animOut?.distance)
        ? Number(partial!.animOut!.distance)
        : 16,
      startScale: Number.isFinite(partial?.animOut?.startScale)
        ? Number(partial!.animOut!.startScale)
        : 1,
      endScale: Number.isFinite(partial?.animOut?.endScale)
        ? Number(partial!.animOut!.endScale)
        : 1,
      wordStaggerMs: Number.isFinite(partial?.animOut?.wordStaggerMs)
        ? Number(partial!.animOut!.wordStaggerMs)
        : 0,
      easing: partial?.animOut?.easing ?? 'smooth',
      easingIntensity: Number.isFinite(partial?.animOut?.easingIntensity)
        ? Number(partial!.animOut!.easingIntensity)
        : 70,
    },
  };
}

export function spansHaveEqualStyle(a: TextSpan, b: TextSpan): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.color === b.color &&
    a.fontFamily === b.fontFamily &&
    a.fontSize === b.fontSize &&
    a.glowEnabled === b.glowEnabled &&
    a.glowAuto === b.glowAuto &&
    a.glowColor === b.glowColor &&
    a.glowIntensity === b.glowIntensity &&
    a.glowSpread === b.glowSpread &&
    a.alpha === b.alpha &&
    a.letterSpacing === b.letterSpacing &&
    a.baselineShift === b.baselineShift
  );
}

export function mergeAdjacentSpans(spans: TextSpan[]): TextSpan[] {
  const out: TextSpan[] = [];
  for (const s of spans) {
    if (!s || !s.text) continue;
    const prev = out[out.length - 1];
    if (prev && spansHaveEqualStyle(prev, s)) {
      prev.text += s.text;
    } else {
      out.push({ ...s });
    }
  }
  return out;
}

export function ensureLineSpans(line: LyricLine): TextSpan[] {
  if (Array.isArray(line.spans) && line.spans.length > 0) {
    const joined = line.spans.map((s) => s.text).join('');
    if (joined === line.text) {
      return mergeAdjacentSpans(line.spans);
    }
  }
  return line.text ? [{ text: line.text }] : [];
}

/**
 * Applies a partial style patch to characters in `[startIdx, endIdx)` (measured in code points),
 * or to the entire span list if nothing is selected (`startIdx >= endIdx`).
 */
export function applySpanPatchToRange(
  spans: TextSpan[],
  startIdx: number,
  endIdx: number,
  patch: Partial<Omit<TextSpan, 'text'>>
): TextSpan[] {
  const cells: Array<{ ch: string; style: Omit<TextSpan, 'text'> }> = [];
  for (const span of spans) {
    const { text, ...style } = span;
    for (const ch of Array.from(text)) {
      cells.push({ ch, style: { ...style } });
    }
  }
  if (cells.length === 0) return [];

  const applyAll = startIdx < 0 || endIdx <= startIdx;
  const lo = applyAll ? 0 : Math.max(0, Math.min(cells.length, startIdx));
  const hi = applyAll ? cells.length : Math.max(lo, Math.min(cells.length, endIdx));

  for (let i = lo; i < hi; i++) {
    const nextStyle = { ...cells[i].style };
    for (const [k, v] of Object.entries(patch) as Array<[keyof Omit<TextSpan, 'text'>, unknown]>) {
      if (v === undefined) {
        delete nextStyle[k];
      } else {
        (nextStyle as Record<string, unknown>)[k] = v;
      }
    }
    cells[i].style = nextStyle;
  }

  return mergeAdjacentSpans(cells.map((c) => ({ text: c.ch, ...c.style })));
}

/**
 * Updates `spans` when plain text is edited at the character level while preserving
 * adjacent character formatting cleanly (zero caret-jump diff algorithm).
 */
export function applyPlainTextEditToSpans(
  prevSpans: TextSpan[],
  nextPlainText: string,
  fallbackStyle?: Omit<TextSpan, 'text'>
): TextSpan[] {
  if (!nextPlainText) return [];
  const oldCells: Array<{ ch: string; style: Omit<TextSpan, 'text'> }> = [];
  for (const s of prevSpans) {
    const { text, ...style } = s;
    for (const ch of Array.from(text)) {
      oldCells.push({ ch, style });
    }
  }
  const newChars = Array.from(nextPlainText);
  if (oldCells.length === 0) {
    return [{ text: nextPlainText, ...(fallbackStyle ?? {}) }];
  }

  let prefix = 0;
  while (
    prefix < oldCells.length &&
    prefix < newChars.length &&
    oldCells[prefix].ch === newChars[prefix]
  ) {
    prefix++;
  }

  let oldSuffix = oldCells.length - 1;
  let newSuffix = newChars.length - 1;
  while (
    oldSuffix >= prefix &&
    newSuffix >= prefix &&
    oldCells[oldSuffix].ch === newChars[newSuffix]
  ) {
    oldSuffix--;
    newSuffix--;
  }

  const inheritStyle: Omit<TextSpan, 'text'> =
    prefix > 0
      ? { ...oldCells[prefix - 1].style }
      : prefix < oldCells.length
        ? { ...oldCells[prefix].style }
        : { ...(fallbackStyle ?? {}) };

  const nextCells: Array<{ ch: string; style: Omit<TextSpan, 'text'> }> = [];
  for (let i = 0; i < prefix; i++) {
    nextCells.push(oldCells[i]);
  }
  for (let i = prefix; i <= newSuffix; i++) {
    nextCells.push({ ch: newChars[i], style: { ...inheritStyle } });
  }
  for (let i = oldSuffix + 1; i < oldCells.length; i++) {
    nextCells.push(oldCells[i]);
  }

  return mergeAdjacentSpans(nextCells.map((c) => ({ text: c.ch, ...c.style })));
}

export function syncLineTextAndWordsFromSpans(
  line: LyricLine,
  nextSpans: TextSpan[]
): LyricLine {
  const merged = mergeAdjacentSpans(nextSpans);
  const nextText = merged.map((s) => s.text).join('');
  const tokens = tokenizeWords(nextText);
  return {
    ...line,
    text: nextText,
    spans: merged,
    words: tokens.map((tok, idx) => ({
      text: tok,
      startTime: line.words[idx]?.text === tok ? line.words[idx]?.startTime ?? null : null,
      ...(line.words[idx]?.text === tok && line.words[idx]?.phraseId
        ? { phraseId: line.words[idx]?.phraseId }
        : {}),
    })),
  };
}

/**
 * Joins all `LyricLine[]` of a segment into ONE unified multi-line `TextSpan[]`
 * separated by `\n` so the single WYSIWYG editor edits multi-line text naturally.
 */
export function joinLinesToUnifiedSpans(
  lines: LyricLine[],
  lineFallbackColor?: (lineIdx: number) => string | undefined
): TextSpan[] {
  if (!lines || lines.length === 0) return [];
  const raw: TextSpan[] = [];
  lines.forEach((ln, idx) => {
    if (idx > 0) {
      raw.push({ text: '\n' });
    }
    const lineSpans = ensureLineSpans(ln);
    const fallbackHex = lineFallbackColor ? lineFallbackColor(idx) : undefined;
    for (const sp of lineSpans) {
      raw.push(fallbackHex && !sp.color ? { ...sp, color: fallbackHex } : { ...sp });
    }
  });
  return mergeAdjacentSpans(raw);
}

/**
 * Splits a unified multi-line `TextSpan[]` on `\n` back into `LyricLine[]`,
 * preserving every newline (including trailing empty lines while pressing Enter!)
 * and retaining existing Tap-Sync timestamps & phrase groupings for matching words.
 */
export function splitUnifiedSpansToLines(
  unifiedSpans: TextSpan[],
  prevLines: LyricLine[],
  segmentStartTime: number,
  style?: LyricStyleConfig
): LyricLine[] {
  const lineBuckets: TextSpan[][] = [[]];

  for (const span of unifiedSpans) {
    if (!span || !span.text) continue;
    const { text, ...restStyle } = span;
    const parts = text.split('\n');
    parts.forEach((part, pIdx) => {
      if (pIdx > 0) {
        lineBuckets.push([]);
      }
      if (part.length > 0) {
        lineBuckets[lineBuckets.length - 1].push({ text: part, ...restStyle });
      }
    });
  }

  if (lineBuckets.length === 0) {
    lineBuckets.push([]);
  }

  const stamp = Date.now().toString(36);
  return lineBuckets.map((bucket, idx) => {
    const merged = mergeAdjacentSpans(bucket);
    const plain = merged.map((s) => s.text).join('');
    const tokens = tokenizeWords(plain);
    const prev = prevLines[idx];

    if (prev) {
      return {
        ...prev,
        text: plain,
        spans: merged,
        words: tokens.map((tok, wIdx) => ({
          text: tok,
          startTime:
            prev.words[wIdx]?.text === tok ? prev.words[wIdx]?.startTime ?? null : null,
          ...(prev.words[wIdx]?.text === tok && prev.words[wIdx]?.phraseId
            ? { phraseId: prev.words[wIdx]?.phraseId }
            : {}),
        })),
      };
    }

    const created = createDefaultLyricLine(
      `ln-${stamp}-${idx + 1}`,
      plain,
      Number((segmentStartTime + idx * 0.6).toFixed(2)),
      1.4
    );
    return {
      ...created,
      spans: merged,
      revealMode:
        prevLines[0]?.revealMode ??
        (style?.animIn.preset === 'kinetic-word' ? 'word-by-word' : 'line-by-line'),
      entryDuration: style?.perWordInDuration ?? DEFAULT_CUSTOM_TEXT_FADE_IN,
      entryDirection: style?.animIn.direction ?? 'none',
      entryDistance: style?.animIn.distance ?? 24,
      exitDuration: style?.totalOutDuration ?? DEFAULT_CUSTOM_TEXT_FADE_OUT,
    };
  });
}

/**
 * Converts a unified multi-line `TextSpan[]` array into compact code-point indexed
 * `LyricStyleSpan[]` (`{ start, end, ...overrides }`) containing ONLY characters that
 * actually override at least one style property relative to the parent object.
 */
export function textSpansToStyleSpans(unifiedSpans: TextSpan[]): LyricStyleSpan[] {
  const out: LyricStyleSpan[] = [];
  let cursor = 0;
  for (const sp of mergeAdjacentSpans(unifiedSpans)) {
    if (!sp || !sp.text) continue;
    const len = Array.from(sp.text).length;
    const start = cursor;
    const end = cursor + len;
    cursor = end;

    const entry: LyricStyleSpan = { start, end };
    let hasOverride = false;

    if (sp.color !== undefined) {
      entry.color = sp.color;
      hasOverride = true;
    }
    if (sp.fontSize !== undefined && Number.isFinite(sp.fontSize) && sp.fontSize > 0) {
      entry.size = sp.fontSize;
      hasOverride = true;
    }
    if (sp.fontFamily !== undefined && sp.fontFamily.trim().length > 0) {
      entry.fontFamily = sp.fontFamily;
      hasOverride = true;
    }
    if (sp.bold !== undefined) {
      entry.bold = sp.bold;
      hasOverride = true;
    }
    if (sp.italic !== undefined) {
      entry.italic = sp.italic;
      hasOverride = true;
    }
    if (sp.underline !== undefined) {
      entry.underline = sp.underline;
      hasOverride = true;
    }
    if (
      sp.glowEnabled !== undefined ||
      sp.glowColor !== undefined ||
      sp.glowSpread !== undefined ||
      sp.glowIntensity !== undefined
    ) {
      entry.glow = {
        ...(sp.glowEnabled !== undefined ? { enabled: sp.glowEnabled } : {}),
        ...(sp.glowColor !== undefined ? { color: sp.glowColor } : {}),
        ...(sp.glowSpread !== undefined ? { blur: sp.glowSpread } : {}),
        ...(sp.glowIntensity !== undefined ? { intensity: sp.glowIntensity } : {}),
      };
      hasOverride = true;
    }
    if (sp.alpha !== undefined && Number.isFinite(sp.alpha)) {
      entry.alpha = Number(Math.max(0, Math.min(1, sp.alpha)).toFixed(3));
      hasOverride = true;
    }
    if (sp.letterSpacing !== undefined && Number.isFinite(sp.letterSpacing)) {
      entry.letterSpacing = Number(sp.letterSpacing.toFixed(2));
      hasOverride = true;
    }
    if (sp.baselineShift !== undefined && Number.isFinite(sp.baselineShift)) {
      entry.baselineShift = Number(sp.baselineShift.toFixed(2));
      hasOverride = true;
    }

    if (hasOverride && end > start) {
      out.push(entry);
    }
  }
  return out;
}

/**
 * Hydrates a plain text string + code-point indexed `LyricStyleSpan[]` back into
 * contiguous `TextSpan[]` runs safely preserving Vietnamese diacritics.
 */
export function styleSpansToTextSpans(
  plainText: string,
  styleSpans?: LyricStyleSpan[]
): TextSpan[] {
  const chars = Array.from(plainText || '');
  if (chars.length === 0) return [];
  if (!Array.isArray(styleSpans) || styleSpans.length === 0) {
    return [{ text: plainText }];
  }

  const cells: Array<{ ch: string; style: Omit<TextSpan, 'text'> }> = chars.map((ch) => ({
    ch,
    style: {},
  }));

  for (const span of styleSpans) {
    if (!span || !Number.isFinite(span.start) || !Number.isFinite(span.end)) continue;
    const lo = Math.max(0, Math.min(chars.length, Math.floor(span.start)));
    const hi = Math.max(lo, Math.min(chars.length, Math.floor(span.end)));
    for (let i = lo; i < hi; i++) {
      const st = cells[i].style;
      if (span.color !== undefined) st.color = span.color;
      if (span.size !== undefined && Number.isFinite(span.size) && span.size > 0) {
        st.fontSize = span.size;
      }
      if (span.fontFamily !== undefined) st.fontFamily = span.fontFamily;
      if (span.bold !== undefined) st.bold = span.bold;
      if (span.italic !== undefined) st.italic = span.italic;
      if (span.underline !== undefined) st.underline = span.underline;
      if (span.glow) {
        if (span.glow.enabled !== undefined) st.glowEnabled = span.glow.enabled;
        if (span.glow.color !== undefined) {
          st.glowColor = span.glow.color;
          st.glowAuto = false;
        }
        if (span.glow.blur !== undefined && Number.isFinite(span.glow.blur)) {
          st.glowSpread = span.glow.blur;
        }
        if (span.glow.intensity !== undefined && Number.isFinite(span.glow.intensity)) {
          st.glowIntensity = span.glow.intensity;
        }
      }
      if (span.alpha !== undefined && Number.isFinite(span.alpha)) {
        st.alpha = Math.max(0, Math.min(1, span.alpha));
      }
      if (span.letterSpacing !== undefined && Number.isFinite(span.letterSpacing)) {
        st.letterSpacing = span.letterSpacing;
      }
      if (span.baselineShift !== undefined && Number.isFinite(span.baselineShift)) {
        st.baselineShift = span.baselineShift;
      }
    }
  }

  return mergeAdjacentSpans(cells.map((c) => ({ text: c.ch, ...c.style })));
}

export function getSegmentPlainText(segment: Pick<LyricSegment, 'lines'>): string {
  return (segment.lines || []).map((l) => l.text).join('\n');
}

/**
 * Synchronizes `segment.styleSpans` from its current `lines[].spans` so both representations
 * remain 100% consistent across Web Preview, LyEd Rich-Text Inspector, and 4K Skia Export.
 */
export function syncSegmentStyleSpans(segment: LyricSegment): LyricSegment {
  const unified = joinLinesToUnifiedSpans(segment.lines);
  return {
    ...segment,
    lineEndTime: segment.endTime,
    styleSpans: textSpansToStyleSpans(unified),
  };
}

/**
 * Parses a line optionally containing `[phrase words]` square-bracket markers into
 * clean display text (brackets stripped) and `LyricWord[]` with shared `phraseId`s.
 */
export function parsePhraseBracketLine(rawLine: string): {
  cleanText: string;
  words: LyricWord[];
  hasPhrases: boolean;
} {
  const words: LyricWord[] = [];
  let hasPhrases = false;
  let phraseCounter = 0;

  const regex = /\[([^\[\]]+)\]|([^\s\[\]]+)/g;
  let match: RegExpExecArray | null = regex.exec(rawLine);
  while (match) {
    if (match[1] !== undefined) {
      const innerTokens = tokenizeWords(match[1]);
      if (innerTokens.length > 0) {
        phraseCounter += 1;
        const pid = innerTokens.length > 1 ? `ph-${phraseCounter}` : null;
        if (pid) hasPhrases = true;
        for (const tok of innerTokens) {
          words.push({
            text: tok,
            startTime: null,
            ...(pid ? { phraseId: pid } : {}),
          });
        }
      }
    } else if (match[2] !== undefined) {
      words.push({ text: match[2], startTime: null });
    }
    match = regex.exec(rawLine);
  }

  const cleanText = words.map((w) => w.text).join(' ');
  return { cleanText, words, hasPhrases };
}

export const DEFAULT_LYED_WORD_FADE_IN = 0.35;
export const DEFAULT_LYED_LINE_FADE_OUT = 0.3;

export function resolveLyricColorPreset(segment: LyricSegment): LyricColorPreset {
  if (segment.colorPreset) return segment.colorPreset;
  if (segment.style?.color && segment.style.color.toUpperCase() !== '#FFFFFF') {
    return 'custom';
  }
  switch (segment.colorMode) {
    case 'white-all':
      return 'all-white';
    case 'white-accent':
      return 'white-red-accent';
    case 'accent-all':
      return 'all-red';
    case 'white-to-accent':
      return 'white-to-red';
    default:
      return 'all-white';
  }
}

export const DEFAULT_LYED_Y_NORMALIZED = 0.74;

export function createLyEdDefaultStyle(
  partial?: Partial<LyricStyleConfig>,
  clipDuration = 3.2
): LyricStyleConfig {
  const base = createDefaultLyricStyle(
    {
      fontFamily: 'Montserrat',
      fontSize: 38,
      bold: true,
      align: 'center',
      xNormalized: 0.5,
      yNormalized: DEFAULT_LYED_Y_NORMALIZED,
      opacity: 100,
      letterSpacing: 0,
      lineHeight: 1.44,
      glowEnabled: true,
      autoGlow: true,
      glowColor: '#FFFFFF',
      glowIntensity: 30,
      glowSpread: 80,
      totalInDuration: Math.min(DEFAULT_LYED_WORD_FADE_IN, Math.max(0.1, clipDuration * 0.45)),
      perWordInDuration: DEFAULT_LYED_WORD_FADE_IN,
      totalOutDuration: Math.min(DEFAULT_LYED_LINE_FADE_OUT, Math.max(0, clipDuration * 0.4)),
      animIn: {
        preset: 'slide',
        duration: DEFAULT_LYED_WORD_FADE_IN,
        direction: 'left', // glides smoothly Left-to-Right (→)
        distance: 22,
        startScale: 1,
        endScale: 1,
        wordStaggerMs: 0,
        easing: 'expo-out', // cubic-bezier(0.16, 1, 0.3, 1)
        easingIntensity: 100,
        motionBlur: 0,
      },
      animOut: {
        preset: 'fade',
        duration: DEFAULT_LYED_LINE_FADE_OUT,
        direction: 'none',
        distance: 14,
        startScale: 1,
        endScale: 1,
        wordStaggerMs: 0,
        easing: 'smooth',
        easingIntensity: 75,
      },
      ...partial,
    },
    { startTime: 0, endTime: clipDuration }
  );
  return base;
}

/**
 * Creates a line-first `LyricTextObject` for the dedicated Lyrics Editor (`LyEd`)
 * with default Word-by-Word reveal, Left-to-Right (`→`) `cubic-bezier(0.16, 1, 0.3, 1)`
 * horizontal glide + opacity fade-in, and `0.30s` smooth line fade-out.
 */
export function createLyEdTextObject(params: {
  id?: string;
  rawText: string;
  startTime: number;
  endTime: number;
  laneIndex?: number;
  granularity?: LyricTimingGranularity;
  colorPreset?: LyricColorPreset;
  accentColor?: string;
  styleTemplate?: Partial<LyricStyleConfig>;
  groupId?: string | null;
}): LyricTextObject {
  const safeStart = Number(Math.max(0, params.startTime).toFixed(3));
  const safeEnd = Number(Math.max(safeStart + 0.35, params.endTime).toFixed(3));
  const clipDur = safeEnd - safeStart;
  const id =
    params.id ||
    `lyr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const rawLines = (params.rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n');
  const effectiveRawLines = rawLines.length > 0 ? rawLines : [''];
  const granularity = params.granularity ?? 'word';
  const revealMode: RevealMode = granularity === 'line' ? 'line-by-line' : 'word-by-word';
  const style = createLyEdDefaultStyle(params.styleTemplate, clipDur);
  const perLineDur = Math.max(0.25, Number((clipDur / effectiveRawLines.length).toFixed(3)));

  const lines: LyricLine[] = effectiveRawLines.map((lnText, idx) => {
    const parsed = parsePhraseBracketLine(lnText);
    const clean = parsed.cleanText || lnText.trim();
    const lnStart = Number((safeStart + idx * perLineDur).toFixed(3));
    return {
      id: `${id}-l${idx + 1}`,
      text: clean,
      spans: clean ? [{ text: clean }] : [],
      words: parsed.words,
      revealMode,
      manualStartTime: lnStart,
      manualDuration: perLineDur,
      entryDuration: style.perWordInDuration,
      entryDirection: style.animIn.direction,
      entryDistance: style.animIn.distance,
      exitDuration: style.totalOutDuration,
    };
  });

  const colorPreset = params.colorPreset ?? 'all-white';
  const accentColor = params.accentColor || '#D93838';
  const colorMode: LyricColorMode =
    colorPreset === 'white-red-accent'
      ? 'white-accent'
      : colorPreset === 'all-red'
        ? 'accent-all'
        : colorPreset === 'white-to-red'
          ? 'white-to-accent'
          : 'white-all';

  return {
    id,
    ...(params.groupId ? { groupId: params.groupId } : {}),
    startTime: safeStart,
    endTime: safeEnd,
    lineEndTime: safeEnd,
    laneIndex: Math.max(0, Math.floor(params.laneIndex ?? 0)),
    yNormalized: style.yNormalized,
    timingGranularity: granularity,
    colorMode,
    colorPreset,
    accentColor,
    colorTransitionProgress: 0.5,
    colorTransitionDuration: 0.35,
    glowIntensity: style.glowIntensity / 100,
    glowMode: style.autoGlow ? 'auto' : 'custom',
    customGlowColor: style.glowColor,
    fontScale: 1,
    style,
    animation: {
      revealMode,
      direction: style.animIn.direction,
      fadeIn: style.perWordInDuration,
      fadeOut: style.totalOutDuration,
      easing: [0.16, 1, 0.3, 1],
    },
    styleSpans: [],
    lines,
  };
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
    spans: text ? [{ text }] : [],
    words: tokens.map((w, idx) => ({
      text: w,
      startTime: wordTimestamps && idx < wordTimestamps.length ? wordTimestamps[idx] : null,
    })),
    revealMode: 'line-by-line',
    manualStartTime,
    manualDuration,
    entryDuration: DEFAULT_CUSTOM_TEXT_FADE_IN,
    entryDirection: 'none',
    entryDistance: 24,
    exitDuration: DEFAULT_CUSTOM_TEXT_FADE_OUT,
  };
}

/**
 * Normalizes any loaded or legacy ProjectConfig (enforcing 1.58% right scrollbar pre-crop,
 * 145:108 primary preset, permanent silent V2-to-V1 crop lock, Row 2 of 5 music bar,
 * rich LyricStyleConfig defaults, explicit laneIndex, styleSpans, and cinematic fadeIn/fadeOut values).
 */
export function normalizeProjectConfig(raw: ProjectConfig): ProjectConfig {
  const rawPreset = raw.render?.aspectRatioPreset;
  const normalizedPreset: AspectRatioPreset =
    rawPreset === '780:576' || rawPreset === '65:48' || !rawPreset
      ? '145:108'
      : rawPreset;
  const normalizedRender: ProjectConfig['render'] = {
    ...raw.render,
    resolution: raw.render?.resolution ?? '4k',
    fps: raw.render?.fps ?? 60,
    aspectRatioPreset: normalizedPreset,
    entryBezier: raw.render?.entryBezier ?? [0.16, 1, 0.3, 1],
  };

  const lockedRatio =
    normalizedPreset === 'custom' ? null : getAspectRatioValue(normalizedRender);

  const v1Sw = raw.video01?.sourceWidth || 1080;
  const v1Sh = raw.video01?.sourceHeight || 1920;
  const v2Sw = raw.video02?.sourceWidth || v1Sw;
  const v2Sh = raw.video02?.sourceHeight || v1Sh;

  const v1Crop = clampCropToUsableBounds(raw.video01?.crop, v1Sw, v1Sh, lockedRatio);
  // Silently and permanently lock Video 02 crop & 1.58% right pre-crop identically to Video 01
  const v2Crop = mirrorCropBetweenSources(v1Crop, v1Sw, v1Sh, v2Sw, v2Sh);

  const lyrics: LyricSegment[] = (raw.lyrics || []).map((seg) => {
    const style = createDefaultLyricStyle(seg.style, seg);
    let lines: LyricLine[] = (seg.lines || []).map((ln) => ({
      ...ln,
      spans: ensureLineSpans(ln),
    }));

    // If caller supplied indexed `styleSpans` without hydrated per-line spans, hydrate them cleanly
    const hasPerLineOverrides = lines.some((ln) =>
      (ln.spans || []).some((sp) => Object.keys(sp).length > 1)
    );
    if (!hasPerLineOverrides && Array.isArray(seg.styleSpans) && seg.styleSpans.length > 0) {
      const fullPlain = lines.map((l) => l.text).join('\n');
      const hydratedUnified = styleSpansToTextSpans(fullPlain, seg.styleSpans);
      lines = splitUnifiedSpansToLines(hydratedUnified, lines, seg.startTime, style);
    }

    const unified = joinLinesToUnifiedSpans(lines);
    const derivedStyleSpans = textSpansToStyleSpans(unified);
    const cleanGroupId =
      typeof seg.groupId === 'string' && seg.groupId.trim().length > 0
        ? seg.groupId.trim()
        : undefined;

    return {
      ...seg,
      ...(cleanGroupId ? { groupId: cleanGroupId } : { groupId: undefined }),
      lineEndTime: Number.isFinite(seg.lineEndTime) ? seg.lineEndTime : seg.endTime,
      laneIndex:
        typeof seg.laneIndex === 'number' && Number.isFinite(seg.laneIndex) && seg.laneIndex >= 0
          ? Math.floor(seg.laneIndex)
          : 0,
      yNormalized: style.yNormalized,
      timingGranularity: seg.timingGranularity ?? 'word',
      colorPreset: resolveLyricColorPreset({ ...seg, style }),
      glowIntensity:
        typeof seg.glowIntensity === 'number' && Number.isFinite(seg.glowIntensity)
          ? seg.glowIntensity
          : style.glowIntensity / 100,
      glowMode: style.autoGlow ? 'auto' : 'custom',
      customGlowColor: style.glowColor || seg.customGlowColor || seg.accentColor || '#D93838',
      style,
      animation: seg.animation ?? {
        revealMode: lines[0]?.revealMode ?? 'word-by-word',
        direction: style.animIn.direction,
        fadeIn: style.perWordInDuration,
        fadeOut: style.totalOutDuration,
        easing: normalizedRender.entryBezier,
      },
      styleSpans: derivedStyleSpans,
      lines,
    };
  });

  const maxLane = lyrics.reduce((m, s) => Math.max(m, s.laneIndex), 0);
  const lyricLaneCount =
    lyrics.length === 0
      ? Math.max(0, Math.floor(raw.lyricLaneCount ?? 0))
      : Math.max(raw.lyricLaneCount ?? 1, maxLane + 1, 1);

  const v1Fade = resolveVideo01Fade(raw.video01);
  const bgmFade = resolveBgmFade(raw.bgm);
  const v2Fade = resolveMusicBarFade(raw.video02, raw.activeBar, raw.blurRampDuration);
  const blurRampDuration = v2Fade.blurRampIn;
  const resolvedHeader = resolveHeaderConfig(raw.header);

  const bgmClips = Array.isArray(raw.bgm?.clips)
    ? sanitizeMediaClips(raw.bgm.clips, raw.bgm.duration)
    : undefined;
  const v1Clips = Array.isArray(raw.video01?.clips)
    ? sanitizeMediaClips(raw.video01.clips, raw.video01.duration)
    : undefined;
  const v2Clips = Array.isArray(raw.video02?.clips)
    ? sanitizeMediaClips(raw.video02.clips, raw.video02.duration)
    : undefined;
  const headerClips = Array.isArray(raw.header?.clips)
    ? sanitizeMediaClips(raw.header.clips)
    : undefined;

  return {
    ...raw,
    lyricLaneCount,
    customFonts: Array.isArray(raw.customFonts) ? raw.customFonts : [],
    blurRampDuration,
    render: normalizedRender,
    bgm: {
      ...raw.bgm,
      fadeIn: bgmFade.fadeIn,
      fadeOut: bgmFade.fadeOut,
      ...(bgmClips !== undefined ? { clips: bgmClips } : {}),
    },
    video01: {
      ...raw.video01,
      crop: v1Crop,
      fadeIn: v1Fade.fadeIn,
      fadeOut: v1Fade.fadeOut,
      ...(v1Clips !== undefined ? { clips: v1Clips } : {}),
    },
    video02: {
      ...raw.video02,
      crop: v2Crop,
      fadeIn: v2Fade.fadeIn,
      fadeOut: v2Fade.fadeOut,
      ...(v2Clips !== undefined ? { clips: v2Clips } : {}),
    },
    activeBar: {
      ...raw.activeBar,
      aspectRatio: PRIMARY_ASPECT_RATIO * MUSIC_BAR_TOTAL_ROWS,
      yNormalized: MUSIC_BAR_ROW_TOP_NORM,
      blurTransitionDuration: blurRampDuration,
      blurRampDuration,
      fadeInDuration: v2Fade.fadeIn,
      fadeOutDuration: v2Fade.fadeOut,
      video2OffsetX: 0,
      video2OffsetY: 0,
    },
    header: {
      ...resolvedHeader,
      ...(headerClips !== undefined ? { clips: headerClips } : {}),
    },
    atmosphere: {
      outroMode:
        raw.atmosphere?.outroMode === 'unblur-then-fade' ? 'unblur-then-fade' : 'fade-to-black',
      outroDuration: Number(raw.atmosphere?.outroDuration ?? 1.8),
    },
    fadeOut: resolveEndFadeOut(raw.fadeOut),
    colorGrade: resolveColorGrade(raw.colorGrade),
    musicBarShadow: resolveMusicBarShadow(raw.musicBarShadow),
    musicBarGlow: resolveMusicBarGlow(raw.musicBarGlow),
    lyrics,
  };
}

/**
 * Creates a single clean starter lyric segment on demand when the user explicitly clicks `+ Thêm Lyrics`.
 */
export function createStarterLyricSegment(
  startTime: number,
  laneIndex = 0,
  maxEndLimit?: number
): LyricSegment {
  const safeStart = Number(Math.max(0, startTime).toFixed(2));
  const rawEnd = safeStart + 3.6;
  const safeEnd = Number(
    (maxEndLimit && maxEndLimit > safeStart + 0.5
      ? Math.min(rawEnd, maxEndLimit)
      : rawEnd
    ).toFixed(2)
  );
  const id = `seg-${Date.now().toString(36)}`;
  const style = createDefaultLyricStyle();
  return {
    id,
    startTime: safeStart,
    endTime: Math.max(Number((safeStart + 0.8).toFixed(2)), safeEnd),
    laneIndex: Math.max(0, Math.floor(laneIndex)),
    yNormalized: style.yNormalized,
    colorMode: 'white-all',
    accentColor: '#D93838',
    colorTransitionProgress: 0.65,
    colorTransitionDuration: 0.45,
    glowIntensity: style.glowIntensity / 100,
    glowMode: 'auto',
    fontScale: 1,
    style,
    lines: [
      createDefaultLyricLine(
        `${id}-l1`,
        'Nhập lời bài hát tại đây',
        safeStart,
        Math.max(0.8, Number((safeEnd - safeStart - 0.3).toFixed(2)))
      ),
    ],
  };
}

/**
 * Detects untouched legacy 3-segment demo lyrics (`Mùa thu mang giấc mơ quay về...`)
 * from older localStorage snapshots so existing sessions clean up to zero fake lyrics automatically.
 */
export function isLegacyUntouchedDemoLyrics(lyrics?: LyricSegment[] | null): boolean {
  if (!Array.isArray(lyrics) || lyrics.length !== 3) return false;
  return (
    lyrics[0]?.id === 'seg-1' &&
    lyrics[1]?.id === 'seg-2' &&
    lyrics[2]?.id === 'seg-3' &&
    lyrics[0]?.lines?.[0]?.text === 'Mùa thu mang giấc mơ quay về' &&
    lyrics[1]?.lines?.[0]?.text === 'Lá bay theo gió xôn xao' &&
    lyrics[2]?.lines?.[0]?.text === 'Điều anh luôn giữ kín trong tim'
  );
}

export function createDefaultProjectConfig(projectName = 'Thành Đô - Vibe Cut'): ProjectConfig {
  const defaultRatio = PRIMARY_ASPECT_RATIO;
  const defaultCrop = computeCenteredCropForRatio(1080, 1920, defaultRatio);

  const raw: ProjectConfig = {
    version: '1.0.0',
    projectName,
    templateId: 'spotify-rain',
    lyricLaneCount: 0,
    customFonts: [],
    bgm: {
      fileName: 'bgm.mp3',
      duration: 18,
      trimStart: 0,
      trimEnd: 18,
      speed: 1,
      volume: 1,
      fadeIn: DEFAULT_BGM_FADE_IN,
      fadeOut: DEFAULT_BGM_FADE_OUT,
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
      fadeIn: DEFAULT_VIDEO01_FADE_IN,
      fadeOut: DEFAULT_VIDEO01_FADE_OUT,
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
      fadeIn: DEFAULT_MUSIC_BAR_FADE_IN,
      fadeOut: DEFAULT_MUSIC_BAR_FADE_OUT,
    },
    activeBar: {
      aspectRatio: PRIMARY_ASPECT_RATIO * MUSIC_BAR_TOTAL_ROWS,
      yNormalized: MUSIC_BAR_ROW_TOP_NORM,
      activateAt: 3.2,
      blurTransitionDuration: DEFAULT_BLUR_RAMP_DURATION,
      blurRampDuration: DEFAULT_BLUR_RAMP_DURATION,
      fadeInDuration: DEFAULT_MUSIC_BAR_FADE_IN,
      fadeOutDuration: DEFAULT_MUSIC_BAR_FADE_OUT,
      blurStrength: 26,
      dimOpacity: 0.28,
      video2OffsetX: 0,
      video2OffsetY: 0,
      video2StartTime: 0,
      alignmentConfirmed: true,
    },
    blurRampDuration: DEFAULT_BLUR_RAMP_DURATION,
    header: resolveHeaderConfig({
      enabled: true,
      songTitle: 'THÀNH ĐÔ',
      subtitle: '',
      artistName: 'GURBANE',
      flankingDashes: true,
      showStar: true,
      starRotationSpeed: DEFAULT_STAR_ROTATION_SPEED,
      yNormalized: null,
    }),
    atmosphere: {
      outroMode: 'fade-to-black',
      outroDuration: 1.8,
    },
    fadeOut: { ...DEFAULT_END_FADE_OUT },
    colorGrade: { ...DEFAULT_COLOR_GRADE },
    musicBarShadow: { ...DEFAULT_MUSIC_BAR_SHADOW },
    musicBarGlow: { ...DEFAULT_MUSIC_BAR_GLOW },
    lyrics: [],
    render: {
      resolution: '4k',
      fps: 60,
      aspectRatioPreset: '145:108',
      entryBezier: [0.16, 1, 0.3, 1],
    },
  };

  return normalizeProjectConfig(raw);
}
