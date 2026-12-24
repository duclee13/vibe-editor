import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import {
  BLUR_RAMP_DELAY_OFFSET,
  BUILT_IN_FONTS,
  DEFAULT_BGM_FADE_IN,
  DEFAULT_BGM_FADE_OUT,
  DEFAULT_BLUR_RAMP_DURATION,
  DEFAULT_COLOR_GRADE,
  DEFAULT_CUSTOM_TEXT_FADE_IN,
  DEFAULT_CUSTOM_TEXT_FADE_OUT,
  DEFAULT_END_FADE_OUT,
  DEFAULT_HEADER_CREDIT_FADE_IN,
  DEFAULT_HEADER_CREDIT_FADE_OUT,
  DEFAULT_HEADER_CREDIT_FONT,
  DEFAULT_HEADER_CREDIT_SIZE,
  DEFAULT_HEADER_STAR_FADE_IN,
  DEFAULT_HEADER_STAR_FADE_OUT,
  DEFAULT_HEADER_STAR_SIZE,
  DEFAULT_HEADER_SUBTITLE_ALPHA,
  DEFAULT_HEADER_SUBTITLE_FADE_IN,
  DEFAULT_HEADER_SUBTITLE_FADE_OUT,
  DEFAULT_HEADER_SUBTITLE_FONT,
  DEFAULT_HEADER_SUBTITLE_SIZE,
  DEFAULT_HEADER_TITLE_FADE_IN,
  DEFAULT_HEADER_TITLE_FADE_OUT,
  DEFAULT_HEADER_TITLE_FONT,
  DEFAULT_HEADER_TITLE_SIZE,
  DEFAULT_MASTER_AUDIO_FADE_OUT,
  DEFAULT_MASTER_BLACK_TAIL,
  DEFAULT_MASTER_VIDEO_FADE_OUT,
  DEFAULT_MUSIC_BAR_FADE_IN,
  DEFAULT_MUSIC_BAR_FADE_OUT,
  DEFAULT_MUSIC_BAR_GLOW,
  DEFAULT_MUSIC_BAR_SHADOW,
  DEFAULT_STAR_ROTATION_SPEED,
  DEFAULT_VIDEO01_FADE_IN,
  DEFAULT_VIDEO01_FADE_OUT,
  ProjectConfig,
  VIDEO02_CROSSFADE_DURATION,
  computeCenteredCropForRatio,
  createDefaultLyricLine,
  createDefaultLyricStyle,
  createDefaultProjectConfig,
  createLyEdTextObject,
  findActiveClipAtTime,
  getProgramDuration,
  getResolvedBgmClips,
  getResolvedHeaderClips,
  getResolvedVideo01Clips,
  getResolvedVideo02Clips,
  normalizeProjectConfig,
  parseEditorialHeaderFromFilename,
  parsePhraseBracketLine,
} from '../../shared/schema';
import {
  deleteMediaTrackClip,
  deleteUnifiedClipGroup,
  duplicateMediaTrackClip,
  expandSelectionKeysWithGroups,
  groupSelectedClips,
  moveMediaTrackClip,
  moveUnifiedClipGroup,
  pasteMediaTrackClipAtTime,
  splitMediaTrackClipAtTime,
  trimMediaTrackClipLeft,
  trimMediaTrackClipRight,
  ungroupSelectedClips,
} from '../../shared/timeline-utils';
import {
  HEADER_CASCADE_BASE_DELAY,
  HEADER_STAGGER_STEP,
  OverlayCanvasContext,
  computeActiveBarRect,
  computeHeaderBlockBounds,
  computeHeaderStaggerOffsets,
  computeStaggeredWordStarts,
  computeTimelineEnvelope,
  easeCosineFadeOut,
  easeMasterBlackFade,
  easeOutFadeIn,
  easeQuarterSineFadeOut,
  renderOverlayFrame,
} from '../../shared/overlay-engine';
import {
  buildFfmpegColorGradeClause,
  runHybridRenderPipeline,
} from './ffmpeg-pipeline';
import { registerRendererFontFamilies } from './overlay-renderer';

/**
 * Synthetic End-to-End 4K 60fps Smoke Test:
 * 1. Generates synthetic Spotify dark-scroll video01.mp4, active #1DB954 bar video02.mp4, and stereo bgm.mp3
 * 2. Renders a full 4K (3840x2836 @ 60fps) video verifying:
 *    - ZERO raindrop effect
 *    - Luminous Auto-Glow on both Vietnamese & English uppercase lyrics
 *    - Multi-Lane Depth Ordering (laneIndex 0 drawn ON TOP of laneIndex 1)
 * 3. Verifies output streams with ffprobe and extracts PNG verification frames
 */
async function runSmokeTest(): Promise<void> {
  const workDir = path.resolve(__dirname, '..', '..', '..', 'tmp', 'smoke-test');
  const fontsDir = path.resolve(__dirname, '..', '..', '..', 'fonts');
  fs.mkdirSync(workDir, { recursive: true });

  const v1Path = path.join(workDir, 'video01.mp4');
  const v2Path = path.join(workDir, 'video02.mp4');
  const bgmPath = path.join(workDir, 'bgm.mp3');
  const projectJsonPath = path.join(workDir, 'project.json');
  const out4kPath = path.join(workDir, 'smoke-output-4k-60fps.mp4');

  console.log('[smoke-test] 1. Generating synthetic Spotify test media with FFmpeg...');

  // Verify strict Glow 30/80 defaults & Dual-Duration stagger formula before 4K render
  const defaultStyleCheck = createDefaultLyricStyle();
  if (defaultStyleCheck.glowIntensity !== 30 || defaultStyleCheck.glowSpread !== 80) {
    throw new Error(
      `Expected Glow defaults 30/80, got ${defaultStyleCheck.glowIntensity}/${defaultStyleCheck.glowSpread}`
    );
  }
  const staggerCheck = computeStaggeredWordStarts(13, 1.2, 0.25);
  const finishLast = staggerCheck.starts[12] + staggerCheck.effWordDur;
  if (Math.abs(staggerCheck.starts[0]) > 1e-6 || Math.abs(finishLast - 1.2) > 1e-6) {
    throw new Error(
      `Dual-duration stagger mismatch: start0=${staggerCheck.starts[0]}, finishLast=${finishLast}`
    );
  }

  // Register all bundled fonts (Montserrat 3 weights + UTM Neutra + Arno Pro) with Skia upfront
  const registeredFamilies = await registerRendererFontFamilies(fontsDir);
  if (!GlobalFonts.has('UTM Neutra') || !GlobalFonts.has('Arno Pro')) {
    throw new Error(
      `Bundled editorial fonts failed to register in Skia! UTM Neutra=${GlobalFonts.has('UTM Neutra')}, Arno Pro=${GlobalFonts.has('Arno Pro')}`
    );
  }
  if (
    !registeredFamilies.familyMap['UTM Neutra'] ||
    !registeredFamilies.familyMap['Arno Pro']
  ) {
    throw new Error(
      `Missing familyMap entries for bundled fonts: ${JSON.stringify(registeredFamilies.familyMap)}`
    );
  }
  if (
    BUILT_IN_FONTS[0]?.family !== 'UTM Neutra' ||
    BUILT_IN_FONTS[1]?.family !== 'Arno Pro'
  ) {
    throw new Error(
      `Expected UTM Neutra and Arno Pro at the top of BUILT_IN_FONTS, got: ${JSON.stringify(BUILT_IN_FONTS.slice(0, 3))}`
    );
  }

  // Verify Vietnamese diacritic rendering (À, Ô, Đ, Ư, Ế) in Skia for UTM Neutra & Arno Pro (zero fallback)
  {
    const fCanvas = createCanvas(900, 180);
    const fCtx = fCanvas.getContext('2d');
    const sampleVi = 'THÀNH ĐÔ ƯỚC MƠ ĐÊM KHUYA ẤN TƯỢNG Ế';
    const sampleSubVi = '[ duyviet x hân hân — ước hẹn đêm ]';

    fCtx.font = '400 44px "UTM Neutra"';
    const utmWidth = fCtx.measureText(sampleVi).width;
    fCtx.clearRect(0, 0, 900, 180);
    fCtx.fillStyle = '#FFFFFF';
    fCtx.fillText(sampleVi, 20, 90);
    const utmData = fCtx.getImageData(0, 0, 900, 180).data;
    let utmLit = 0;
    for (let i = 3; i < utmData.length; i += 4) if (utmData[i] > 32) utmLit++;

    fCtx.font = '400 44px "Arno Pro"';
    const arnoWidth = fCtx.measureText(sampleSubVi).width;
    const arnoUpperWidth = fCtx.measureText(sampleVi).width;
    fCtx.clearRect(0, 0, 900, 180);
    fCtx.fillStyle = '#FFFFFF';
    fCtx.fillText(sampleSubVi, 20, 90);
    const arnoData = fCtx.getImageData(0, 0, 900, 180).data;
    let arnoLit = 0;
    for (let i = 3; i < arnoData.length; i += 4) if (arnoData[i] > 32) arnoLit++;

    fCtx.font = '800 44px "MontserratExtraBold"';
    const montUpperWidth = fCtx.measureText(sampleVi).width;

    if (utmLit < 800 || arnoLit < 500) {
      throw new Error(
        `Vietnamese diacritics failed to rasterize in Skia: utmLit=${utmLit}, arnoLit=${arnoLit}`
      );
    }
    if (
      Math.abs(utmWidth - montUpperWidth) < 1 ||
      Math.abs(arnoUpperWidth - montUpperWidth) < 1 ||
      Math.abs(utmWidth - arnoUpperWidth) < 1
    ) {
      throw new Error(
        `Font shaping collision / fallback detected! utmW=${utmWidth}, arnoW=${arnoUpperWidth}, montW=${montUpperWidth}`
      );
    }
    console.log(
      `[smoke-test] Skia Vietnamese font check PASSED: UTM Neutra (w=${utmWidth.toFixed(1)}px, lit=${utmLit}px) & Arno Pro (w=${arnoWidth.toFixed(1)}px, lit=${arnoLit}px) distinct from Montserrat (w=${montUpperWidth.toFixed(1)}px).`
    );
  }

  // Verify default clean non-lyrics state (lyrics: [], lyricLaneCount: 0), Default Font Pairing & Polish defaults
  const defaultProjCheck = createDefaultProjectConfig();
  if (
    defaultProjCheck.header.titleFontFamily !== DEFAULT_HEADER_TITLE_FONT ||
    defaultProjCheck.header.subtitleFontFamily !== DEFAULT_HEADER_SUBTITLE_FONT ||
    defaultProjCheck.header.creditFontFamily !== DEFAULT_HEADER_CREDIT_FONT ||
    DEFAULT_HEADER_TITLE_FONT !== 'UTM Neutra' ||
    DEFAULT_HEADER_SUBTITLE_FONT !== 'Arno Pro' ||
    DEFAULT_HEADER_CREDIT_FONT !== 'UTM Neutra'
  ) {
    throw new Error(
      `Unexpected default header font pairing: ${JSON.stringify(defaultProjCheck.header)}`
    );
  }
  if (
    defaultProjCheck.header.titleSize !== 44 ||
    defaultProjCheck.header.subtitleSize !== 16 ||
    defaultProjCheck.header.subtitleAlpha !== 0.75 ||
    DEFAULT_HEADER_SUBTITLE_ALPHA !== 0.75 ||
    defaultProjCheck.header.creditSize !== 25 ||
    defaultProjCheck.header.starSize !== 16 ||
    DEFAULT_HEADER_TITLE_SIZE !== 44 ||
    DEFAULT_HEADER_SUBTITLE_SIZE !== 16 ||
    DEFAULT_HEADER_CREDIT_SIZE !== 25 ||
    DEFAULT_HEADER_STAR_SIZE !== 16
  ) {
    throw new Error(
      `Unexpected default header sizes/subtitleAlpha (expected 44/16/25/16, subtitleAlpha=0.75): ${JSON.stringify(defaultProjCheck.header)}`
    );
  }
  if (createDefaultLyricStyle().textCase !== 'normal') {
    throw new Error(`Expected default lyric textCase='normal', got '${createDefaultLyricStyle().textCase}'`);
  }
  if (
    defaultProjCheck.lyrics.length !== 0 ||
    (defaultProjCheck.lyricLaneCount ?? 0) !== 0
  ) {
    throw new Error(
      `Expected clean 0-lyrics default project (lyrics=[], lyricLaneCount=0), got lyrics=${defaultProjCheck.lyrics.length}, laneCount=${defaultProjCheck.lyricLaneCount}`
    );
  }
  if (
    !defaultProjCheck.colorGrade?.enabled ||
    defaultProjCheck.colorGrade.contrast !== DEFAULT_COLOR_GRADE.contrast ||
    defaultProjCheck.colorGrade.brightness !== DEFAULT_COLOR_GRADE.brightness ||
    defaultProjCheck.colorGrade.saturation !== DEFAULT_COLOR_GRADE.saturation
  ) {
    throw new Error(
      `Unexpected colorGrade defaults: ${JSON.stringify(defaultProjCheck.colorGrade)}`
    );
  }
  if (
    !defaultProjCheck.musicBarShadow?.enabled ||
    defaultProjCheck.musicBarShadow.opacity !== 0.85 ||
    defaultProjCheck.musicBarShadow.opacity !== DEFAULT_MUSIC_BAR_SHADOW.opacity ||
    defaultProjCheck.musicBarShadow.spread !== DEFAULT_MUSIC_BAR_SHADOW.spread
  ) {
    throw new Error(
      `Unexpected musicBarShadow defaults: ${JSON.stringify(defaultProjCheck.musicBarShadow)}`
    );
  }
  if (
    !defaultProjCheck.musicBarGlow?.enabled ||
    defaultProjCheck.musicBarGlow.color !== '#FFFFFF' ||
    defaultProjCheck.musicBarGlow.intensity !== 100 ||
    defaultProjCheck.musicBarGlow.spread !== 32 ||
    defaultProjCheck.musicBarGlow.color !== DEFAULT_MUSIC_BAR_GLOW.color ||
    defaultProjCheck.musicBarGlow.intensity !== DEFAULT_MUSIC_BAR_GLOW.intensity ||
    defaultProjCheck.musicBarGlow.spread !== DEFAULT_MUSIC_BAR_GLOW.spread
  ) {
    throw new Error(
      `Unexpected musicBarGlow defaults: ${JSON.stringify(defaultProjCheck.musicBarGlow)}`
    );
  }
  const eqClauseCheck = buildFfmpegColorGradeClause(defaultProjCheck);
  if (eqClauseCheck !== 'eq=contrast=1.2800:brightness=-0.0600:saturation=1.1800,') {
    throw new Error(`Unexpected FFmpeg eq clause: ${eqClauseCheck}`);
  }
  if (
    DEFAULT_BLUR_RAMP_DURATION !== 0.35 ||
    DEFAULT_STAR_ROTATION_SPEED !== -36 ||
    VIDEO02_CROSSFADE_DURATION !== 0.35 ||
    BLUR_RAMP_DELAY_OFFSET !== 0.12 ||
    DEFAULT_MUSIC_BAR_FADE_IN !== 0.35 ||
    DEFAULT_MUSIC_BAR_FADE_OUT !== 0.0 ||
    DEFAULT_HEADER_TITLE_FADE_IN !== 0.55 ||
    DEFAULT_HEADER_TITLE_FADE_OUT !== 0.0 ||
    DEFAULT_HEADER_SUBTITLE_FADE_IN !== 0.5 ||
    DEFAULT_HEADER_SUBTITLE_FADE_OUT !== 0.0 ||
    DEFAULT_HEADER_CREDIT_FADE_IN !== 0.6 ||
    DEFAULT_HEADER_CREDIT_FADE_OUT !== 0.0 ||
    DEFAULT_HEADER_STAR_FADE_IN !== 0.65 ||
    DEFAULT_HEADER_STAR_FADE_OUT !== 0.0 ||
    DEFAULT_CUSTOM_TEXT_FADE_IN !== 0.4 ||
    DEFAULT_CUSTOM_TEXT_FADE_OUT !== 0.4 ||
    DEFAULT_VIDEO01_FADE_IN !== 0.0 ||
    DEFAULT_VIDEO01_FADE_OUT !== 0.0 ||
    DEFAULT_BGM_FADE_IN !== 0.0 ||
    DEFAULT_BGM_FADE_OUT !== 0.0 ||
    DEFAULT_MASTER_VIDEO_FADE_OUT !== 0.8 ||
    DEFAULT_MASTER_BLACK_TAIL !== 0.1 ||
    DEFAULT_MASTER_AUDIO_FADE_OUT !== 1.4
  ) {
    throw new Error('Unexpected cinematic fadeIn/fadeOut or master end fade constants in shared/schema.ts');
  }
  if (
    defaultProjCheck.blurRampDuration !== 0.35 ||
    defaultProjCheck.activeBar.blurRampDuration !== 0.35 ||
    defaultProjCheck.video02.fadeIn !== 0.35 ||
    defaultProjCheck.video02.fadeOut !== 0.0 ||
    defaultProjCheck.video01.fadeIn !== 0.0 ||
    defaultProjCheck.video01.fadeOut !== 0.0 ||
    defaultProjCheck.bgm.fadeIn !== 0.0 ||
    defaultProjCheck.bgm.fadeOut !== 0.0 ||
    defaultProjCheck.header.titleFadeIn !== 0.55 ||
    defaultProjCheck.header.titleFadeOut !== 0.0 ||
    defaultProjCheck.header.subtitleFadeIn !== 0.5 ||
    defaultProjCheck.header.subtitleFadeOut !== 0.0 ||
    defaultProjCheck.header.creditFadeIn !== 0.6 ||
    defaultProjCheck.header.creditFadeOut !== 0.0 ||
    defaultProjCheck.header.starFadeIn !== 0.65 ||
    defaultProjCheck.header.starFadeOut !== 0.0 ||
    defaultProjCheck.header.starRotationSpeed !== DEFAULT_STAR_ROTATION_SPEED ||
    defaultStyleCheck.totalInDuration !== 0.4 ||
    defaultStyleCheck.totalOutDuration !== 0.4 ||
    defaultStyleCheck.animIn.preset !== 'fade'
  ) {
    throw new Error(
      `Unexpected cinematic fade defaults on ProjectConfig/LyricStyle: v1=${defaultProjCheck.video01.fadeIn}/${defaultProjCheck.video01.fadeOut}, v2=${defaultProjCheck.video02.fadeIn}/${defaultProjCheck.video02.fadeOut}, bgm=${defaultProjCheck.bgm.fadeIn}/${defaultProjCheck.bgm.fadeOut}, text=${defaultStyleCheck.totalInDuration}/${defaultStyleCheck.totalOutDuration}`
    );
  }
  if (
    defaultProjCheck.fadeOut?.enabled !== true ||
    defaultProjCheck.fadeOut.duration !== 0.8 ||
    defaultProjCheck.fadeOut.blackTailDuration !== 0.1 ||
    defaultProjCheck.fadeOut.audioDuration !== 1.4 ||
    !defaultProjCheck.fadeOut.fadeVideo ||
    !defaultProjCheck.fadeOut.fadeAudio
  ) {
    throw new Error(`Unexpected default master fadeOut: ${JSON.stringify(defaultProjCheck.fadeOut)}`);
  }

  // Verify permanent silent Video 02 crop lock to Video 01 (ignores tampered V2 crop/offsets)
  {
    const tamperedV2 = normalizeProjectConfig({
      ...defaultProjCheck,
      video02: {
        ...defaultProjCheck.video02,
        crop: { x: 111, y: 222, width: 333, height: 444 },
      },
      activeBar: {
        ...defaultProjCheck.activeBar,
        video2OffsetX: 42,
        video2OffsetY: -19,
      },
    });
    if (
      tamperedV2.video02.crop.x !== tamperedV2.video01.crop.x ||
      tamperedV2.video02.crop.y !== tamperedV2.video01.crop.y ||
      tamperedV2.video02.crop.width !== tamperedV2.video01.crop.width ||
      tamperedV2.video02.crop.height !== tamperedV2.video01.crop.height ||
      tamperedV2.activeBar.video2OffsetX !== 0 ||
      tamperedV2.activeBar.video2OffsetY !== 0
    ) {
      throw new Error(
        `Permanent Video 02 crop lock check failed: v1=${JSON.stringify(tamperedV2.video01.crop)}, v2=${JSON.stringify(tamperedV2.video02.crop)}, off=${tamperedV2.activeBar.video2OffsetX},${tamperedV2.activeBar.video2OffsetY}`
      );
    }
    console.log(
      '[smoke-test] Permanent silent Video 02 -> Video 01 crop lock & cinematic fade defaults check PASSED.'
    );
  }

  // Verify smart BGM filename parser preserves exact user casing for 3-line Remix vs 2-line Original
  const parsedRemix = parseEditorialHeaderFromFilename('Thành Đô (DuyViet x HanHan Remix).mp3');
  if (
    parsedRemix.songTitle !== 'Thành Đô' ||
    parsedRemix.subtitle !== 'DuyViet x HanHan Remix' ||
    !parsedRemix.isModifiedTrack
  ) {
    throw new Error(`3-line filename parse failed: ${JSON.stringify(parsedRemix)}`);
  }
  const parsedOrig = parseEditorialHeaderFromFilename('Thành Đô (Official Audio).mp3');
  if (
    parsedOrig.songTitle !== 'Thành Đô' ||
    parsedOrig.subtitle !== '' ||
    parsedOrig.isModifiedTrack
  ) {
    throw new Error(`2-line filename parse failed: ${JSON.stringify(parsedOrig)}`);
  }

  const parsedCorner = parseEditorialHeaderFromFilename(
    'Thành Đô 『duyviet x hanhan remix』.mp3'
  );
  if (
    parsedCorner.songTitle !== 'Thành Đô' ||
    parsedCorner.subtitle !== 'duyviet x hanhan remix' ||
    !parsedCorner.isModifiedTrack
  ) {
    throw new Error(`Corner-bracket filename parse failed: ${JSON.stringify(parsedCorner)}`);
  }

  execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      [
        'color=c=#121212:s=1080x1920:r=60:d=4.4',
        'drawbox=x=60:y=600:w=960:h=130:color=#1e2028:t=fill',
        'drawbox=x=60:y=755:w=960:h=130:color=#232632:t=fill',
        'drawbox=x=60:y=910:w=960:h=130:color=#1e2028:t=fill',
        'drawbox=x=60:y=1065:w=960:h=130:color=#232632:t=fill',
        'drawbox=x=60:y=1220:w=960:h=130:color=#1e2028:t=fill',
      ].join(','),
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      v1Path,
    ],
    { stdio: 'inherit' }
  );

  execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      [
        'color=c=#121212:s=1080x1920:r=60:d=2.2',
        'drawbox=x=60:y=600:w=960:h=130:color=#1e2028:t=fill',
        'drawbox=x=60:y=755:w=960:h=130:color=#173625:t=fill',
        'drawbox=x=84:y=775:w=90:h=90:color=#1DB954:t=fill',
        'drawbox=x=210:y=795:w=520:h=22:color=#1DB954:t=fill',
        'drawbox=x=210:y=832:w=310:h=14:color=#9ca3af:t=fill',
        'drawbox=x=940:y=788:w=12:h=58:color=#1DB954:t=fill',
        'drawbox=x=960:y=802:w=12:h=44:color=#1DB954:t=fill',
        'drawbox=x=980:y=780:w=12:h=66:color=#1DB954:t=fill',
        'drawbox=x=60:y=910:w=960:h=130:color=#1e2028:t=fill',
      ].join(','),
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      v2Path,
    ],
    { stdio: 'inherit' }
  );

  execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=0.2*sin(2*PI*220*t)+0.15*sin(2*PI*261.63*t)+0.12*sin(2*PI*329.63*t):s=44100:c=stereo:d=4.0',
      '-b:a',
      '192k',
      bgmPath,
    ],
    { stdio: 'inherit' }
  );

  const crop = computeCenteredCropForRatio(1080, 1920, 145 / 108);

  const testConfig: ProjectConfig = {
    version: '1.0.0',
    projectName: 'Smoke Test 4K Non-Lyrics Master (Editorial Header + T0 Drop + Backlit Glow)',
    templateId: 'spotify-rain',
    lyricLaneCount: 0,
    bgm: {
      fileName: 'bgm.mp3',
      duration: 4.0,
      trimStart: 0,
      trimEnd: 4.0,
      speed: 1,
      volume: 1,
      fadeIn: DEFAULT_BGM_FADE_IN,
      fadeOut: DEFAULT_BGM_FADE_OUT,
    },
    video01: {
      fileName: 'video01.mp4',
      sourceWidth: 1080,
      sourceHeight: 1920,
      duration: 4.4,
      trimStart: 0.4,
      trimEnd: 4.0,
      speed: 1,
      crop,
      fadeIn: DEFAULT_VIDEO01_FADE_IN,
      fadeOut: DEFAULT_VIDEO01_FADE_OUT,
    },
    video02: {
      fileName: 'video02.mp4',
      sourceWidth: 1080,
      sourceHeight: 1920,
      duration: 2.2,
      trimStart: 0.25,
      trimEnd: 1.85,
      speed: 1,
      crop,
      fadeIn: DEFAULT_MUSIC_BAR_FADE_IN,
      fadeOut: DEFAULT_MUSIC_BAR_FADE_OUT,
    },
    activeBar: {
      aspectRatio: (145 / 108) * 5,
      yNormalized: 0.2,
      activateAt: 0.85,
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
    blurRampDuration: 0.35,
    header: {
      enabled: true,
      songTitle: 'THÀNH ĐÔ',
      subtitle: 'duyviet x hanhan remix',
      artistName: 'GURBANE',
      flankingDashes: true,
      showStar: true,
      starRotationSpeed: -36,
      yNormalized: null,
      fontFamily: 'UTM Neutra',
      titleFontFamily: 'UTM Neutra',
      subtitleFontFamily: 'Arno Pro',
      creditFontFamily: 'UTM Neutra',
      titleSize: 44,
      subtitleSize: 16,
      creditSize: 25,
      starSize: 16,
      letterSpacing: 7.4,
      glowIntensity: 46,
    },
    atmosphere: {
      outroMode: 'fade-to-black',
      outroDuration: 1.0,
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

  if (Math.abs(getProgramDuration(testConfig) - 4.0) > 1e-6) {
    throw new Error(
      `Expected 0-lyrics getProgramDuration=4.0s from BGM/V1, got ${getProgramDuration(testConfig)}`
    );
  }
  const hdrBoundsCheck = computeHeaderBlockBounds(3840, 2860, testConfig);
  if (
    !hdrBoundsCheck.enabled ||
    hdrBoundsCheck.width <= 100 ||
    hdrBoundsCheck.height <= 60
  ) {
    throw new Error(
      `Invalid computeHeaderBlockBounds at 4K: ${JSON.stringify(hdrBoundsCheck)}`
    );
  }

  fs.writeFileSync(projectJsonPath, JSON.stringify(testConfig, null, 2), 'utf8');

  // Pixel-level Skia Drop Shadow verification (compares shadow ON vs shadow OFF with Glow disabled)
  {
    const cw = 640;
    const ch = 260;
    const shadowCfgBase: ProjectConfig = {
      ...testConfig,
      header: { ...testConfig.header, enabled: false },
      atmosphere: { ...testConfig.atmosphere, outroDuration: 0 },
      musicBarShadow: { enabled: false, opacity: 0, spread: 0 },
      musicBarGlow: { enabled: false, color: '#FFFFFF', intensity: 0, spread: 40 },
      lyrics: [
        {
          id: 'shadow-probe',
          startTime: 0,
          endTime: 4,
          laneIndex: 0,
          colorMode: 'white-all',
          accentColor: '#FFFFFF',
          colorTransitionProgress: 0.5,
          colorTransitionDuration: 0.3,
          glowIntensity: 0,
          fontScale: 1,
          style: createDefaultLyricStyle({
            yNormalized: 0.5,
            fontSize: 64,
            glowEnabled: false,
            glowIntensity: 0,
            shadowEnabled: false,
            shadowColor: '#000000',
            shadowOpacity: 95,
            shadowBlur: 4,
            shadowOffsetX: 28,
            shadowOffsetY: 32,
            animIn: {
              preset: 'none',
              duration: 0.1,
              direction: 'none',
              distance: 0,
              startScale: 1,
              endScale: 1,
              wordStaggerMs: 0,
              easing: 'linear',
              easingIntensity: 0,
            },
          }),
          lines: [createDefaultLyricLine('sp-1', 'SHADOW', 0, 2)],
        },
      ],
    };

    const cNoShadow = createCanvas(cw, ch);
    renderOverlayFrame(
      cNoShadow.getContext('2d') as unknown as OverlayCanvasContext,
      cw,
      ch,
      1.0,
      shadowCfgBase
    );
    const dataNo = cNoShadow.getContext('2d').getImageData(0, 0, cw, ch).data;

    const cWithShadow = createCanvas(cw, ch);
    const shadowCfgOn: ProjectConfig = {
      ...shadowCfgBase,
      lyrics: [
        {
          ...shadowCfgBase.lyrics[0],
          style: {
            ...shadowCfgBase.lyrics[0].style!,
            shadowEnabled: true,
          },
        },
      ],
    };
    renderOverlayFrame(
      cWithShadow.getContext('2d') as unknown as OverlayCanvasContext,
      cw,
      ch,
      1.0,
      shadowCfgOn
    );
    const dataYes = cWithShadow.getContext('2d').getImageData(0, 0, cw, ch).data;

    let extraShadowPixels = 0;
    for (let i = 3; i < dataYes.length; i += 4) {
      if (dataYes[i] > dataNo[i] + 12) {
        extraShadowPixels += 1;
      }
    }
    if (extraShadowPixels < 50) {
      throw new Error(
        `Drop Shadow Skia verification failed: expected >50 offset shadow pixels, got ${extraShadowPixels}`
      );
    }
    console.log(`[smoke-test] Skia Drop Shadow pixel check PASSED (+${extraShadowPixels} shadow pixels).`);
  }

  // Pixel-level Skia Row 2 Music Bar Outer Shadow + Pure-White 3-Layer Dual Light Bars check
  {
    const cw = 540;
    const ch = 402;
    const barProbeCfg: ProjectConfig = {
      ...testConfig,
      header: { ...testConfig.header, enabled: false },
      atmosphere: { ...testConfig.atmosphere, outroDuration: 0 },
      lyrics: [],
      musicBarShadow: { enabled: true, opacity: 0.82, spread: 48 },
      musicBarGlow: { enabled: false, color: '#FFFFFF', intensity: 0, spread: 40 },
    };
    const barRect = computeActiveBarRect(cw, ch, barProbeCfg.activeBar);
    const barTop = barRect.y;
    const barBottom = barRect.y + barRect.height;

    // 1) Before activateAt (0.2s < 0.85s): outer shadow must NOT render
    const cInactive = createCanvas(cw, ch);
    renderOverlayFrame(
      cInactive.getContext('2d') as unknown as OverlayCanvasContext,
      cw,
      ch,
      0.2,
      barProbeCfg
    );
    const preData = cInactive.getContext('2d').getImageData(cw >> 1, barTop - 3, 1, 1).data;
    if (preData[3] !== 0) {
      throw new Error(`Music bar shadow rendered before activateAt: alpha=${preData[3]}`);
    }

    // 2) Shadow-only active (2.0s): top & bottom outer shadows radiate strictly outside [barTop, barBottom)
    const cActive = createCanvas(cw, ch);
    renderOverlayFrame(
      cActive.getContext('2d') as unknown as OverlayCanvasContext,
      cw,
      ch,
      2.0,
      barProbeCfg
    );
    const ctxAct = cActive.getContext('2d');
    const topEdgeAlpha = ctxAct.getImageData(cw >> 1, barTop - 2, 1, 1).data[3];
    const bottomEdgeAlpha = ctxAct.getImageData(cw >> 1, barBottom + 1, 1, 1).data[3];
    const interiorMidAlpha = ctxAct.getImageData(
      cw >> 1,
      Math.round((barTop + barBottom) / 2),
      1,
      1
    ).data[3];
    const interiorTopAlpha = ctxAct.getImageData(cw >> 1, barTop + 1, 1, 1).data[3];
    const interiorBottomAlpha = ctxAct.getImageData(cw >> 1, barBottom - 2, 1, 1).data[3];

    if (topEdgeAlpha < 140 || bottomEdgeAlpha < 140) {
      throw new Error(
        `Expected strong outer shadow at Row 2 edges, got top=${topEdgeAlpha}, bottom=${bottomEdgeAlpha}`
      );
    }
    if (interiorMidAlpha !== 0 || interiorTopAlpha !== 0 || interiorBottomAlpha !== 0) {
      throw new Error(
        `Music bar outer shadow leaked inside Row 2 interior: topIn=${interiorTopAlpha}, mid=${interiorMidAlpha}, botIn=${interiorBottomAlpha}`
      );
    }
    console.log(
      `[smoke-test] Row 2 Music Bar outer shadow check PASSED (topAlpha=${topEdgeAlpha}, bottomAlpha=${bottomEdgeAlpha}, interiorAlpha=0).`
    );

    // 3) Dedicated Outward-Only Sheer White Backlit Glow check (41 stops, halfSpan = H * 0.15, zero Row 2 interior haze, source-over)
    const glowOnlyCfg: ProjectConfig = {
      ...barProbeCfg,
      musicBarShadow: { enabled: false, opacity: 0, spread: 0 },
      musicBarGlow: { enabled: true, color: '#FFFFFF', intensity: 100, spread: 32 },
      fadeOut: { enabled: true, duration: 1.0, fadeVideo: true, fadeAudio: true },
    };

    const cGlowPre = createCanvas(cw, ch);
    renderOverlayFrame(
      cGlowPre.getContext('2d') as unknown as OverlayCanvasContext,
      cw,
      ch,
      0.9, // < T0 + 0.12s (0.85 + 0.12 = 0.97s) -> must be ZERO glow before beat drop ramp!
      glowOnlyCfg
    );
    const preGlowPx = cGlowPre.getContext('2d').getImageData(cw >> 1, barTop - 1, 1, 1).data;
    if (preGlowPx[3] !== 0) {
      throw new Error(`Backlit white glow appeared before T0+0.12s ramp: alpha=${preGlowPx[3]}`);
    }

    const cGlowAct = createCanvas(cw, ch);
    renderOverlayFrame(
      cGlowAct.getContext('2d') as unknown as OverlayCanvasContext,
      cw,
      ch,
      2.0,
      glowOnlyCfg
    );
    const gCtx = cGlowAct.getContext('2d');
    // At cw=540, ch=402: barTop=80, barBottom=160, halfSpan=60.3px (15% H)
    // Interior Row 2 [barTop, barBottom) MUST have ZERO white haze (alpha === 0)
    const inTopPx = gCtx.getImageData(cw >> 1, barTop, 1, 1).data;
    const inMidPx = gCtx.getImageData(cw >> 1, Math.round((barTop + barBottom) / 2), 1, 1).data;
    const inBotPx = gCtx.getImageData(cw >> 1, barBottom - 1, 1, 1).data;

    // Outward sheer halo from tucked top anchor (yTop = barTop + Math.round(2*H/1080)) upward and yBot = barBottom downward
    const topEdgePx = gCtx.getImageData(cw >> 1, barTop - 1, 1, 1).data; // tucked +1px @ H=402 -> soft peak ~170..195
    const topMidPx = gCtx.getImageData(cw >> 1, barTop - 5, 1, 1).data; // ~1.35% H -> ~95
    const topFarPx = gCtx.getImageData(cw >> 1, barTop - 20, 1, 1).data; // ~5.1% H -> ~29
    const topTailPx = gCtx.getImageData(cw >> 1, barTop - 40, 1, 1).data; // ~10.1% H -> ~6
    const topClearPx = gCtx.getImageData(cw >> 1, barTop - 64, 1, 1).data; // > 15% H -> 0
    const botEdgePx = gCtx.getImageData(cw >> 1, barBottom, 1, 1).data;
    const botMidPx = gCtx.getImageData(cw >> 1, barBottom + 4, 1, 1).data;
    const botFarPx = gCtx.getImageData(cw >> 1, barBottom + 19, 1, 1).data;
    const botClearPx = gCtx.getImageData(cw >> 1, barBottom + 64, 1, 1).data;

    if (
      !(
        inTopPx[3] === 0 &&
        inMidPx[3] === 0 &&
        inBotPx[3] === 0 &&
        topEdgePx[0] === 255 &&
        topEdgePx[1] === 255 &&
        topEdgePx[2] === 255 &&
        topEdgePx[3] >= 165 &&
        topEdgePx[3] <= 205 &&
        topEdgePx[3] < botEdgePx[3] &&
        topEdgePx[3] > topMidPx[3] &&
        topMidPx[3] >= 75 &&
        topMidPx[3] <= 125 &&
        topMidPx[3] > topFarPx[3] &&
        topFarPx[3] >= 20 &&
        topFarPx[3] > topTailPx[3] &&
        topTailPx[3] >= 4 &&
        topClearPx[3] === 0 &&
        botEdgePx[0] === 255 &&
        botEdgePx[1] === 255 &&
        botEdgePx[2] === 255 &&
        botEdgePx[3] >= 180 &&
        botEdgePx[3] <= 218 &&
        botEdgePx[3] > botMidPx[3] &&
        botMidPx[3] >= 85 &&
        botMidPx[3] > botFarPx[3] &&
        botFarPx[3] >= 22 &&
        botClearPx[3] === 0
      )
    ) {
      throw new Error(
        `Outward-only sheer backlit glow pixel check failed: interior=[${inTopPx[3]},${inMidPx[3]},${inBotPx[3]}], topEdge=${Array.from(
          topEdgePx
        )}, topMid=${Array.from(topMidPx)}, topFar=${Array.from(
          topFarPx
        )}, topTail=${Array.from(topTailPx)}, topClear=${Array.from(
          topClearPx
        )}, botEdge=${Array.from(botEdgePx)}, botMid=${Array.from(
          botMidPx
        )}, botFar=${Array.from(botFarPx)}, botClear=${Array.from(botClearPx)}`
      );
    }

    // 3b) 4K-Height (H=2860) Parity & Smoothness Verification:
    //     - Zero glow pixels inside Row 2 y in [572, 1143]
    //     - Top anchor tucked +5px down (yTop=577), so y=571 peak (~196/255) is softly tucked vs y=1144 (~209/255)
    //     - Smooth 1px gradient slope across the entire outward 15% H (429px) falloff
    const c4kStrip = createCanvas(8, 2860);
    renderOverlayFrame(
      c4kStrip.getContext('2d') as unknown as OverlayCanvasContext,
      8,
      2860,
      2.0,
      glowOnlyCfg
    );
    const col4k = c4kStrip.getContext('2d').getImageData(4, 0, 1, 2860).data;
    let maxInterior4k = 0;
    for (let y = 572; y < 1144; y++) {
      if (col4k[y * 4 + 3] > maxInterior4k) maxInterior4k = col4k[y * 4 + 3];
    }
    const peak4kTop = col4k[571 * 4 + 3];
    const peak4kBot = col4k[1144 * 4 + 3];
    let maxOutwardStep4k = 0;
    for (let y = 148; y <= 571; y++) {
      const diff = Math.abs(col4k[y * 4 + 3] - col4k[(y - 1) * 4 + 3]);
      if (diff > maxOutwardStep4k) maxOutwardStep4k = diff;
    }
    for (let y = 1145; y <= 1580; y++) {
      const diff = Math.abs(col4k[y * 4 + 3] - col4k[(y - 1) * 4 + 3]);
      if (diff > maxOutwardStep4k) maxOutwardStep4k = diff;
    }
    if (
      maxInterior4k !== 0 ||
      peak4kTop < 180 ||
      peak4kTop > 208 ||
      peak4kTop >= peak4kBot ||
      peak4kBot < 195 ||
      peak4kBot > 218 ||
      maxOutwardStep4k > 6
    ) {
      throw new Error(
        `4K outward-only sheer glow check failed: maxInterior=${maxInterior4k}, peakTop=${peak4kTop}, peakBot=${peak4kBot}, maxOutwardStep=${maxOutwardStep4k}`
      );
    }

    // 4) Combined Shadow + Glow check: interior remains 0 alpha, outward backlit white glow stays bright over dark outer shadow
    const combinedCfg: ProjectConfig = {
      ...barProbeCfg,
      musicBarShadow: { enabled: true, opacity: 0.85, spread: 48 },
      musicBarGlow: { enabled: true, color: '#FFFFFF', intensity: 100, spread: 32 },
    };
    const cCombined = createCanvas(cw, ch);
    renderOverlayFrame(
      cCombined.getContext('2d') as unknown as OverlayCanvasContext,
      cw,
      ch,
      2.0,
      combinedCfg
    );
    const combCtx = cCombined.getContext('2d');
    const combInterior = combCtx.getImageData(cw >> 1, barTop, 1, 1).data;
    const combOutEdge = combCtx.getImageData(cw >> 1, barTop - 1, 1, 1).data;
    if (
      combInterior[3] !== 0 ||
      combOutEdge[0] < 170 ||
      combOutEdge[1] < 170 ||
      combOutEdge[2] < 170
    ) {
      throw new Error(
        `Combined shadow + outward glow check failed! combInterior=${Array.from(
          combInterior
        )}, combOutEdge=${Array.from(combOutEdge)}`
      );
    }

    // End Fade Out cleanly fades white backlit halo to pure black (#000000)
    const cGlowEnd = createCanvas(cw, ch);
    renderOverlayFrame(
      cGlowEnd.getContext('2d') as unknown as OverlayCanvasContext,
      cw,
      ch,
      4.0,
      glowOnlyCfg,
      { applyBlackFadeInCanvas: true }
    );
    const endPx = cGlowEnd.getContext('2d').getImageData(cw >> 1, barTop - 1, 1, 1).data;
    if (endPx[0] !== 0 || endPx[1] !== 0 || endPx[2] !== 0 || endPx[3] !== 255) {
      throw new Error(`End fade-out did not fade white glow to pure black: ${Array.from(endPx)}`);
    }
    console.log(
      `[smoke-test] Row 2 Outward-Only Sheer White Backlit Glow (top tucked +2px@1080p/+5px@4K, 41 stops, halfSpan=15%H, zero interior haze, source-over) PASSED (interiorA=0, edgeA=${topEdgePx[3]}/${botEdgePx[3]}, mid=${topMidPx[3]}, far=${topFarPx[3]}, tail=${topTailPx[3]}, 4K peak=${peak4kTop}/${peak4kBot}, max4kStep=${maxOutwardStep4k}/px, combinedOutRGB=${combOutEdge[0]}).`
    );
  }

  // Verify 0.35s silky ease-out V2 & Blur fade-in, default elements staying active through end (fadeOut=0),
  // Unified Master Visual Fade-to-Black (0.80s cosine + 0.10s pure black tail), qsin audio curve, and manual per-clip fadeOut overrides
  {
    const t0 = testConfig.activeBar.activateAt; // 0.85s
    const envBeforeT0 = computeTimelineEnvelope(t0 - 0.05, testConfig);
    const envMidV2PreBlur = computeTimelineEnvelope(t0 + 0.1, testConfig); // inside [T0, T0+0.12] pre-blur dissolve!
    const envMidV2 = computeTimelineEnvelope(t0 + 0.175, testConfig); // midpoint of 0.35s easeOutFadeIn -> 0.75
    const envEndV2 = computeTimelineEnvelope(t0 + 0.35, testConfig);
    const envMidBlurRamp = computeTimelineEnvelope(t0 + 0.12 + 0.175, testConfig); // midpoint of 0.35s easeOutFadeIn -> 0.75
    const envFullBlurRamp = computeTimelineEnvelope(t0 + 0.48, testConfig); // >= T0 + 0.47s
    // Unified Master Visual Fade-to-Black for T=4.0s: fade [3.10s -> 3.90s], pure black hold [3.90s -> 4.00s]
    const envPreMasterFade = computeTimelineEnvelope(3.09, testConfig);
    const envMidMasterFade = computeTimelineEnvelope(3.5, testConfig); // exact midpoint of [3.10, 3.90] -> 0.50
    const envBlackTailStart = computeTimelineEnvelope(3.9, testConfig); // T - 0.10s -> 1.0 pure black!
    const envBlackTailMid = computeTimelineEnvelope(3.95, testConfig); // inside 0.10s pure black tail -> 1.0!
    const envEnd = computeTimelineEnvelope(4.0, testConfig);

    if (
      envBeforeT0.video02Alpha !== 0 ||
      Math.abs(envMidV2.video02Alpha - easeOutFadeIn(0.5)) > 0.02 ||
      Math.abs(envEndV2.video02Alpha - 1) > 1e-4 ||
      Math.abs(envMidMasterFade.video02Alpha - 1) > 1e-4 ||
      Math.abs(envEnd.video02Alpha - 1) > 1e-4
    ) {
      throw new Error(
        `Video 02 0.35s fade-in / stay-active default mismatch: pre=${envBeforeT0.video02Alpha}, midIn=${envMidV2.video02Alpha}, endIn=${envEndV2.video02Alpha}, midMaster=${envMidMasterFade.video02Alpha}, end=${envEnd.video02Alpha}`
      );
    }
    if (
      envMidV2PreBlur.activeLayerAlpha !== 0 ||
      Math.abs(envMidBlurRamp.activeLayerAlpha - easeOutFadeIn(0.5)) > 0.02 ||
      Math.abs(envFullBlurRamp.activeLayerAlpha - 1) > 1e-4 ||
      Math.abs(envMidMasterFade.activeLayerAlpha - 1) > 1e-4 ||
      Math.abs(envEnd.activeLayerAlpha - 1) > 1e-4
    ) {
      throw new Error(
        `0.35s blur ramp / stay-active default mismatch: pre=${envMidV2PreBlur.activeLayerAlpha}, midIn=${envMidBlurRamp.activeLayerAlpha}, full=${envFullBlurRamp.activeLayerAlpha}, midMaster=${envMidMasterFade.activeLayerAlpha}, end=${envEnd.activeLayerAlpha}`
      );
    }
    if (
      Math.abs(envEnd.blackFadeStart - 3.1) > 1e-4 ||
      Math.abs(envEnd.blackFadeDuration - 0.8) > 1e-4 ||
      Math.abs(envEnd.blackTailDuration - 0.1) > 1e-4 ||
      envPreMasterFade.blackFadeAlpha !== 0 ||
      Math.abs(envMidMasterFade.blackFadeAlpha - easeMasterBlackFade(0.5)) > 1e-3 ||
      Math.abs(envBlackTailStart.blackFadeAlpha - 1) > 1e-4 ||
      Math.abs(envBlackTailMid.blackFadeAlpha - 1) > 1e-4 ||
      Math.abs(envEnd.blackFadeAlpha - 1) > 1e-4
    ) {
      throw new Error(
        `Unified Master Fade-to-Black (0.80s + 0.10s tail) mismatch: start=${envEnd.blackFadeStart}, dur=${envEnd.blackFadeDuration}, tail=${envEnd.blackTailDuration}, pre=${envPreMasterFade.blackFadeAlpha}, mid=${envMidMasterFade.blackFadeAlpha}, tailStart=${envBlackTailStart.blackFadeAlpha}, tailMid=${envBlackTailMid.blackFadeAlpha}, end=${envEnd.blackFadeAlpha}`
      );
    }
    // Verify quarter-sine audio fade-out curve matches FFmpeg afade curve=qsin
    if (
      Math.abs(easeQuarterSineFadeOut(0) - 1) > 1e-6 ||
      Math.abs(easeQuarterSineFadeOut(0.5) - Math.SQRT1_2) > 1e-4 ||
      Math.abs(easeQuarterSineFadeOut(1) - 0) > 1e-6
    ) {
      throw new Error(
        `easeQuarterSineFadeOut curve mismatch: 0=${easeQuarterSineFadeOut(0)}, 0.5=${easeQuarterSineFadeOut(0.5)}, 1=${easeQuarterSineFadeOut(1)}`
      );
    }

    // Also verify manual per-clip fadeOut overrides still work smoothly when configured by user
    {
      const manualFadeCfg: ProjectConfig = {
        ...testConfig,
        video01: { ...testConfig.video01, fadeOut: 1.8 },
        video02: { ...testConfig.video02, fadeOut: 1.5 },
        fadeOut: { enabled: false, duration: 0.8, blackTailDuration: 0.1, audioDuration: 1.4, fadeVideo: true, fadeAudio: true },
      };
      const v1StartEnv = computeTimelineEnvelope(0.0, manualFadeCfg);
      const v1MidOutEnv = computeTimelineEnvelope(4.0 - 0.9, manualFadeCfg); // midpoint of 1.80s cosine fade-out -> 0.50
      const v2MidOutEnv = computeTimelineEnvelope(4.0 - 0.75, manualFadeCfg); // midpoint of 1.50s cosine fade-out -> 0.50
      const v1EndEnv = computeTimelineEnvelope(4.0, manualFadeCfg);
      if (
        Math.abs(v1StartEnv.video01Alpha - 1) > 1e-4 ||
        Math.abs(v1MidOutEnv.video01Alpha - easeCosineFadeOut(0.5)) > 0.02 ||
        Math.abs(v2MidOutEnv.video02Alpha - easeCosineFadeOut(0.5)) > 0.02 ||
        v1EndEnv.video01Alpha > 1e-4 ||
        v1EndEnv.video02Alpha > 1e-4
      ) {
        throw new Error(
          `Manual per-clip fadeOut override mismatch: v1Start=${v1StartEnv.video01Alpha}, v1Mid=${v1MidOutEnv.video01Alpha}, v2Mid=${v2MidOutEnv.video02Alpha}, v1End=${v1EndEnv.video01Alpha}, v2End=${v1EndEnv.video02Alpha}`
        );
      }
    }

    // Skia Pure Fade-In / Optional Cosine Fade-Out 4-Object Staggered Header Choreography checks (`Title -> 『subtitle』 -> — CREDIT — -> ★`)
    const hw = 720;
    const hh = 540;
    const baseHeaderCfg: ProjectConfig = {
      ...testConfig,
      musicBarShadow: { enabled: false, opacity: 0, spread: 0 },
      musicBarGlow: { enabled: false, color: '#FFFFFF', intensity: 0, spread: 40 },
      fadeOut: { enabled: false, duration: 0.8, blackTailDuration: 0.1, audioDuration: 1.4, fadeVideo: false, fadeAudio: false },
      lyrics: [],
    };

    const inspectFrame = (
      cfg: ProjectConfig,
      t: number,
      alphaThreshold = 18
    ): {
      litCount: number;
      minX: number;
      maxX: number;
      maxY: number;
      maxAlpha: number;
      data: Uint8ClampedArray;
    } => {
      const c = createCanvas(hw, hh);
      renderOverlayFrame(c.getContext('2d') as unknown as OverlayCanvasContext, hw, hh, t, cfg);
      const d = c.getContext('2d').getImageData(0, 0, hw, hh).data;
      let litCount = 0;
      let minX = hw;
      let maxX = 0;
      let maxY = 0;
      let maxAlpha = 0;
      for (let y = 0; y < hh; y++) {
        for (let x = 0; x < hw; x++) {
          const a = d[(y * hw + x) * 4 + 3];
          if (a > maxAlpha) maxAlpha = a;
          if (a > alphaThreshold) {
            litCount++;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
      }
      return { litCount, minX, maxX, maxY, maxAlpha, data: d };
    };

    // 1) Before Title start (T0 + 0.12s < T0 + 0.17s): zero header pixels (also confirms zero shooting-star pixels!)
    const preTitle = inspectFrame(baseHeaderCfg, t0 + 0.12);
    if (preTitle.litCount !== 0) {
      throw new Error(`Expected 0 header/shooting-star pixels before T0+0.17s, got ${preTitle.litCount}`);
    }

    // 2) Object 1 Title Pure Smooth Fade-In (0.55s) stays active through end by default (titleFadeOut=0.0)
    //    AND respects manual per-element titleFadeOut when explicitly set
    const titleOnlyCfg: ProjectConfig = {
      ...baseHeaderCfg,
      header: { ...baseHeaderCfg.header, subtitle: '', artistName: '', showStar: false },
    };
    const titleEarly = inspectFrame(titleOnlyCfg, t0 + 0.22, 10);
    const titleSettled = inspectFrame(titleOnlyCfg, t0 + 0.85, 10);
    const titleNearEndDefault = inspectFrame(titleOnlyCfg, 3.85, 10); // default fadeOut=0 -> stays full opacity until master fade-to-black!
    const titleManualFadeOutCfg: ProjectConfig = {
      ...titleOnlyCfg,
      header: { ...titleOnlyCfg.header, titleFadeOut: 0.6 },
    };
    const titleMidOut = inspectFrame(titleManualFadeOutCfg, 4.0 - 0.3, 10); // midpoint of explicit 0.60s cosine fade-out
    const titleEndOut = inspectFrame(titleManualFadeOutCfg, 4.0, 10);
    const earlySpanX = titleEarly.maxX - titleEarly.minX;
    const settledSpanX = titleSettled.maxX - titleSettled.minX;
    if (
      !(
        titleEarly.litCount > 0 &&
        titleSettled.maxAlpha > titleEarly.maxAlpha &&
        Math.abs(earlySpanX - settledSpanX) <= 12 &&
        titleNearEndDefault.maxAlpha === titleSettled.maxAlpha &&
        titleMidOut.maxAlpha < titleSettled.maxAlpha &&
        titleMidOut.maxAlpha > 30 &&
        titleEndOut.litCount === 0
      )
    ) {
      throw new Error(
        `Title Pure Fade-In/Out check failed: earlySpanX=${earlySpanX}, settledSpanX=${settledSpanX}, earlyMaxA=${titleEarly.maxAlpha}, settledMaxA=${titleSettled.maxAlpha}, nearEndDefaultMaxA=${titleNearEndDefault.maxAlpha}, midOutMaxA=${titleMidOut.maxAlpha}, endLit=${titleEndOut.litCount}`
      );
    }

    // 3) Brisk 0.10s Header Stagger Cascade: Title (+0.17s) -> Subtitle (+0.27s) -> Credit (+0.37s) -> Star (+0.47s)
    //    AND empty Subtitle slot collapse: Title (+0.17s) -> Credit (+0.27s) -> Star (+0.37s)
    if (HEADER_CASCADE_BASE_DELAY !== 0.17 || HEADER_STAGGER_STEP !== 0.1) {
      throw new Error(
        `Unexpected header cascade constants: base=${HEADER_CASCADE_BASE_DELAY}, step=${HEADER_STAGGER_STEP}`
      );
    }
    const offsets3Line = computeHeaderStaggerOffsets({
      hasTitle: true,
      hasSubtitle: true,
      hasCredit: true,
      showStar: true,
    });
    const offsets2Line = computeHeaderStaggerOffsets({
      hasTitle: true,
      hasSubtitle: false,
      hasCredit: true,
      showStar: true,
    });
    if (
      offsets3Line.titleOffset !== 0.17 ||
      offsets3Line.subtitleOffset !== 0.27 ||
      offsets3Line.creditOffset !== 0.37 ||
      offsets3Line.starOffset !== 0.47 ||
      offsets2Line.titleOffset !== 0.17 ||
      offsets2Line.creditOffset !== 0.27 ||
      offsets2Line.starOffset !== 0.37
    ) {
      throw new Error(
        `Header stagger offset mismatch: 3-line=${JSON.stringify(offsets3Line)}, 2-line=${JSON.stringify(offsets2Line)}`
      );
    }

    const atCreditBeforeStar = inspectFrame(baseHeaderCfg, t0 + 0.42);
    const settled3Line = inspectFrame(baseHeaderCfg, t0 + 1.25);
    const twoLineCfg: ProjectConfig = {
      ...baseHeaderCfg,
      header: { ...baseHeaderCfg.header, subtitle: '' },
    };
    const twoLineBeforeStar = inspectFrame(twoLineCfg, t0 + 0.32);
    const twoLineWithStar = inspectFrame(twoLineCfg, t0 + 0.44);
    const settled2Line = inspectFrame(twoLineCfg, t0 + 1.25);
    if (
      !(
        settled3Line.maxY > atCreditBeforeStar.maxY + 8 &&
        settled3Line.litCount > atCreditBeforeStar.litCount + 15 &&
        settled3Line.maxY > settled2Line.maxY &&
        twoLineWithStar.maxY > twoLineBeforeStar.maxY + 8
      )
    ) {
      throw new Error(
        `Brisk 0.10s cascade / empty-slot collapse check failed: atCreditBeforeStar=${JSON.stringify({
          lit: atCreditBeforeStar.litCount,
          maxY: atCreditBeforeStar.maxY,
        })}, settled3=${JSON.stringify({
          lit: settled3Line.litCount,
          maxY: settled3Line.maxY,
        })}, twoLineBeforeStarMaxY=${twoLineBeforeStar.maxY}, twoLineWithStarMaxY=${twoLineWithStar.maxY}`
      );
    }

    // 4) Credit Line Pure Fade-In (0.60s) & Cosine Fade-Out (0.55s) + #CFCFCF (0.75) + procedural 『 ... 』
    const creditOnlyCfg: ProjectConfig = {
      ...baseHeaderCfg,
      header: {
        ...baseHeaderCfg.header,
        songTitle: '',
        subtitle: 'duyviet x hanhan remix',
        artistName: 'GURBANE',
        showStar: false,
      },
    };
    const subOnlySettled = inspectFrame(
      {
        ...creditOnlyCfg,
        header: { ...creditOnlyCfg.header, artistName: '' },
      },
      t0 + 0.85
    );

    // Verify procedural vector corner brackets 『 ... 』 render symmetrically left & right of Arno Pro subtitle text
    {
      const mCanvas = createCanvas(320, 64);
      const mCtx = mCanvas.getContext('2d');
      const scaleProbe = hw / 1080;
      const subPx = Math.round((creditOnlyCfg.header.subtitleSize ?? 16) * scaleProbe);
      mCtx.font = `400 ${subPx}px "Arno Pro"`;
      const plainSubWidth = mCtx.measureText('duyviet x hanhan remix').width;
      const centerX = hw / 2;
      const expectedLeftMax = centerX - plainSubWidth / 2 - 2;
      const expectedRightMin = centerX + plainSubWidth / 2 + 2;
      if (
        !(
          subOnlySettled.litCount > 30 &&
          subOnlySettled.minX < expectedLeftMax &&
          subOnlySettled.maxX > expectedRightMin &&
          subOnlySettled.maxAlpha >= 170 &&
          subOnlySettled.maxAlpha <= 215
        )
      ) {
        throw new Error(
          `Procedural vector 『...』 subtitle brackets / 0.75 alpha check failed: minX=${subOnlySettled.minX} (expected < ${expectedLeftMax.toFixed(
            1
          )}), maxX=${subOnlySettled.maxX} (expected > ${expectedRightMin.toFixed(
            1
          )}), maxAlpha=${subOnlySettled.maxAlpha} (expected 170..215 for alpha=0.75)`
        );
      }
      console.log(
        `[smoke-test] Procedural vector 『 ... 』 subtitle brackets & alpha=0.75 check PASSED (span=${
          subOnlySettled.maxX - subOnlySettled.minX
        }px vs text=${plainSubWidth.toFixed(1)}px, maxAlpha=${subOnlySettled.maxAlpha}/255 ≈ ${(
          subOnlySettled.maxAlpha / 255
        ).toFixed(2)}).`
      );
    }

    const pureCreditCfg: ProjectConfig = {
      ...baseHeaderCfg,
      header: {
        ...baseHeaderCfg.header,
        songTitle: '',
        subtitle: '',
        artistName: 'Gurbane',
        showStar: false,
      },
    };
    // With Title & Subtitle empty, Credit collapses cleanly to the first cascade slot (T0 + 0.17s)
    const creditEarly = inspectFrame(pureCreditCfg, t0 + 0.22, 4);
    const creditSettled = inspectFrame(pureCreditCfg, t0 + 0.85, 4);
    if (
      !(
        creditEarly.litCount > 0 &&
        creditSettled.maxAlpha > creditEarly.maxAlpha &&
        Math.abs((creditEarly.maxX - creditEarly.minX) - (creditSettled.maxX - creditSettled.minX)) <= 12
      )
    ) {
      throw new Error(
        `Credit Pure Fade-In check failed: earlyMaxA=${creditEarly.maxAlpha}, settledMaxA=${creditSettled.maxAlpha}`
      );
    }

    // 5) Continuous -36°/s Counter-Clockwise Star Rotation
    const starOnlyCfg: ProjectConfig = {
      ...baseHeaderCfg,
      header: { ...baseHeaderCfg.header, songTitle: '', subtitle: '', artistName: '', showStar: true },
    };
    const starF1 = inspectFrame(starOnlyCfg, t0 + 0.9);
    const starF2 = inspectFrame(starOnlyCfg, t0 + 1.7); // 0.8s * -36°/s = -28.8° counter-clockwise
    let starDiffPixels = 0;
    for (let i = 3; i < starF1.data.length; i += 4) {
      if (Math.abs(starF1.data[i] - starF2.data[i]) > 20) {
        starDiffPixels++;
      }
    }
    if (starDiffPixels < 10) {
      throw new Error(`Expected active -36°/s star rotation, got diffPixels=${starDiffPixels}`);
    }

    console.log(
      `[smoke-test] Beat-Drop Choreography PASSED (0.10s cascade Title->Sub->Credit->Star + empty-slot collapse, V2+Blur 0.35s/1.50s, Pure Fade-In/Out Title 0.55/0.60, Sub 0.50/0.50 @0.75, Credit 0.60/0.55, Star 0.65/0.55 -36°/s).`
    );
  }

  console.log('[smoke-test] 2. Running full 4K (3840x2860 @ 60fps) hybrid FFmpeg + Skia pipeline...');
  const result = await runHybridRenderPipeline({
    config: testConfig,
    video01Path: v1Path,
    video02Path: v2Path,
    bgmPath,
    outputPath: out4kPath,
    fontsDir,
    x264Preset: 'ultrafast',
  });

  console.log('[smoke-test] 3. Probing rendered 4K 60fps MP4 with ffprobe...');
  const probeRaw = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate:format=duration,size',
      '-of',
      'json',
      result.outputPath,
    ],
    { encoding: 'utf8' }
  );

  const probe = JSON.parse(probeRaw) as {
    streams: Array<{
      codec_type: string;
      codec_name: string;
      width?: number;
      height?: number;
      pix_fmt?: string;
      r_frame_rate?: string;
    }>;
    format: { duration: string; size: string };
  };

  console.log('[smoke-test] ffprobe result:', JSON.stringify(probe, null, 2));

  const vStream = probe.streams.find((s) => s.codec_type === 'video');
  const aStream = probe.streams.find((s) => s.codec_type === 'audio');

  if (!vStream || vStream.codec_name !== 'h264' || vStream.width !== 3840 || vStream.height !== 2860) {
    throw new Error(`Expected H.264 3840x2860 video stream, got: ${JSON.stringify(vStream)}`);
  }
  if (vStream.r_frame_rate !== '60/1') {
    throw new Error(`Expected 60/1 frame rate, got: ${vStream.r_frame_rate}`);
  }
  if (!aStream || aStream.codec_name !== 'aac') {
    throw new Error(`Expected AAC audio stream, got: ${JSON.stringify(aStream)}`);
  }
  const probedDur = Number(probe.format.duration);
  if (!Number.isFinite(probedDur) || Math.abs(probedDur - 4.0) > 0.2) {
    throw new Error(`Expected 4.0s output duration for 0-lyrics master render, got: ${probe.format.duration}`);
  }

  const framePrePath = path.join(workDir, 'verify-frame-preblur.png');
  const frameActivePath = path.join(workDir, 'verify-frame-active-4k.png');

  execFileSync('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-ss',
    '0.4',
    '-i',
    out4kPath,
    '-frames:v',
    '1',
    '-vf',
    'scale=960:-2',
    framePrePath,
  ]);
  execFileSync('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-ss',
    '2.75',
    '-i',
    out4kPath,
    '-frames:v',
    '1',
    '-vf',
    'scale=960:-2',
    frameActivePath,
  ]);

  // Verify rendered 4K MP4 stays full-brightness before T-0.90s (t=3.00s) and holds pure black during final 0.10s tail (t=3.95s)
  {
    const probeMaxRgbAt = (sec: number): number => {
      const buf = execFileSync(
        'ffmpeg',
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          sec.toFixed(3),
          '-i',
          out4kPath,
          '-frames:v',
          '1',
          '-vf',
          'scale=160:-2',
          '-f',
          'rawvideo',
          '-pix_fmt',
          'rgb24',
          'pipe:1',
        ],
        { maxBuffer: 4 * 1024 * 1024 }
      );
      let maxVal = 0;
      for (let i = 0; i < buf.length; i++) {
        if (buf[i] > maxVal) maxVal = buf[i];
      }
      return maxVal;
    };
    const preFadeMaxRgb = probeMaxRgbAt(3.0);
    const tailBlackMaxRgb = probeMaxRgbAt(3.95);
    if (preFadeMaxRgb < 150 || tailBlackMaxRgb > 6) {
      throw new Error(
        `Rendered 4K Master Fade-to-Black (+0.10s pure black tail) verification failed: t=3.00s maxRGB=${preFadeMaxRgb} (expected >=150), t=3.95s maxRGB=${tailBlackMaxRgb} (expected <=6)`
      );
    }
    console.log(
      `[smoke-test] 4K MP4 Master Fade-to-Black (0.80s + 0.10s pure black tail) PASSED (t=3.00s maxRGB=${preFadeMaxRgb}, t=3.95s pure-black tail maxRGB=${tailBlackMaxRgb}).`
    );
  }

  // 4. Verify Universal Multi-Clip Editing (BGM, Video 01, Video 02, Header) + Cross-Type Group Move/Delete + Multi-Clip FFmpeg Parity
  console.log('[smoke-test] 4. Verifying universal multi-clip editing (split/move/trim/duplicate/paste/delete/unified-group) & FFmpeg multi-clip render...');
  {
    let mc: ProjectConfig = JSON.parse(JSON.stringify(testConfig)) as ProjectConfig;
    const tlLimit = 40;

    // Split ALL 4 tracks independently
    const bgmInit = getResolvedBgmClips(mc)[0];
    const bgmSplit = splitMediaTrackClipAtTime(mc, 'bgm', bgmInit.id, 1.5);
    mc = bgmSplit.config;
    const bgmClipsAfterSplit = getResolvedBgmClips(mc);
    if (!bgmSplit.rightClipId || bgmClipsAfterSplit.length !== 2) {
      throw new Error(`BGM split failed: ${JSON.stringify(bgmClipsAfterSplit)}`);
    }
    // Move second BGM clip to create a 0.35s silence gap [1.50, 1.85]
    mc = moveMediaTrackClip(mc, 'bgm', bgmSplit.rightClipId, 1.85, tlLimit);
    mc = trimMediaTrackClipRight(mc, 'bgm', bgmSplit.rightClipId, 3.3, tlLimit);

    const v1Init = getResolvedVideo01Clips(mc)[0];
    const v1Split = splitMediaTrackClipAtTime(mc, 'video01', v1Init.id, 1.2);
    mc = v1Split.config;
    if (!v1Split.rightClipId || getResolvedVideo01Clips(mc).length !== 2) {
      throw new Error('Video 01 split failed');
    }
    mc = moveMediaTrackClip(mc, 'video01', v1Split.rightClipId, 1.5, tlLimit);
    mc = trimMediaTrackClipRight(mc, 'video01', v1Split.rightClipId, 2.6, tlLimit);

    const v2Init = getResolvedVideo02Clips(mc)[0];
    const v2Split = splitMediaTrackClipAtTime(mc, 'video02', v2Init.id, 1.6);
    mc = v2Split.config;
    if (!v2Split.rightClipId || getResolvedVideo02Clips(mc).length !== 2) {
      throw new Error('Video 02 split failed');
    }
    // Seamless continuity across adjacent split cut (no re-fade blink at t=1.62s)
    const envAdjacentV2 = computeTimelineEnvelope(1.62, mc);
    if (
      Math.abs(envAdjacentV2.video02Alpha - 1) > 1e-4 ||
      Math.abs(envAdjacentV2.activeLayerAlpha - 1) > 1e-4
    ) {
      throw new Error(
        `Expected seamless video02Alpha=1 & activeLayerAlpha=1 across adjacent split seam, got v2=${envAdjacentV2.video02Alpha}, blur=${envAdjacentV2.activeLayerAlpha}`
      );
    }
    // Now move right V2 clip to create a gap [1.60, 1.95] -> video02Alpha MUST be 0 inside gap!
    mc = moveMediaTrackClip(mc, 'video02', v2Split.rightClipId, 1.95, tlLimit);
    mc = trimMediaTrackClipRight(mc, 'video02', v2Split.rightClipId, 2.75, tlLimit);
    const envGapV2 = computeTimelineEnvelope(1.75, mc);
    if (envGapV2.video02Alpha !== 0 || envGapV2.activeLayerAlpha !== 0) {
      throw new Error(`Expected V2/blur off inside gap, got ${JSON.stringify(envGapV2)}`);
    }

    const hdrInit = getResolvedHeaderClips(mc)[0];
    const hdrSplit = splitMediaTrackClipAtTime(mc, 'header', hdrInit.id, 1.7);
    mc = hdrSplit.config;
    if (!hdrSplit.rightClipId || getResolvedHeaderClips(mc).length !== 2) {
      throw new Error('Header split failed');
    }
    mc = moveMediaTrackClip(mc, 'header', hdrSplit.rightClipId, 2.05, tlLimit);
    mc = trimMediaTrackClipLeft(mc, 'header', hdrSplit.rightClipId, 2.1, tlLimit);
    mc = trimMediaTrackClipRight(mc, 'header', hdrSplit.rightClipId, 2.75, tlLimit);

    // Verify Header hides cleanly during gap [1.70, 2.10]
    const hdrGapCanvas = createCanvas(360, 270);
    renderOverlayFrame(
      hdrGapCanvas.getContext('2d') as unknown as OverlayCanvasContext,
      360,
      270,
      1.9,
      {
        ...mc,
        musicBarShadow: { enabled: false, opacity: 0, spread: 0 },
        musicBarGlow: { enabled: false, color: '#FFFFFF', intensity: 0, spread: 32 },
        fadeOut: { enabled: false, duration: 1, fadeVideo: false, fadeAudio: false },
      }
    );
    const gapPixels = hdrGapCanvas.getContext('2d').getImageData(0, 0, 360, 270).data;
    let gapLit = 0;
    for (let i = 3; i < gapPixels.length; i += 4) if (gapPixels[i] > 10) gapLit++;
    if (gapLit !== 0) {
      throw new Error(`Header leaked ${gapLit} pixels inside split gap [1.70, 2.10]`);
    }

    // Verify Duplicate, Paste, and Delete on a scratch copy
    const dupRes = duplicateMediaTrackClip(mc, 'header', hdrInit.id, tlLimit);
    if (!dupRes.newClipId || getResolvedHeaderClips(dupRes.config).length !== 3) {
      throw new Error('Header duplicateMediaTrackClip failed');
    }
    const pastedRes = pasteMediaTrackClipAtTime(
      dupRes.config,
      'header',
      getResolvedHeaderClips(dupRes.config)[0],
      5.0,
      tlLimit
    );
    if (getResolvedHeaderClips(pastedRes.config).length !== 4) {
      throw new Error('Header pasteMediaTrackClipAtTime failed');
    }
    const delRes = deleteMediaTrackClip(pastedRes.config, 'header', pastedRes.newClipId);
    if (getResolvedHeaderClips(delRes.config).length !== 3) {
      throw new Error('Header deleteMediaTrackClip failed');
    }
    // Deleting ALL clips on a track leaves explicit empty clips=[] (does NOT resurrect legacy clip!)
    let clearedCfg = mc;
    for (const c of getResolvedHeaderClips(mc)) {
      clearedCfg = deleteMediaTrackClip(clearedCfg, 'header', c.id).config;
    }
    if (getResolvedHeaderClips(clearedCfg).length !== 0 || findActiveClipAtTime(getResolvedHeaderClips(clearedCfg), 1.0) !== null) {
      throw new Error('Deleting all header clips failed to leave empty clips=[]');
    }

    // Verify Cross-Type & Cross-Layer Unified Group Move + t=0 Clamping + Atomic Cross-Type Batch Delete
    {
      const mixedCfg: ProjectConfig = {
        ...JSON.parse(JSON.stringify(mc)),
        lyricLaneCount: 2,
        lyrics: [
          {
            id: 'grp-lyr-1',
            startTime: 2.2,
            endTime: 3.4,
            laneIndex: 1,
            colorMode: 'white-all',
            accentColor: '#FFFFFF',
            colorTransitionProgress: 0.5,
            colorTransitionDuration: 0.3,
            glowIntensity: 30,
            fontScale: 1,
            style: createDefaultLyricStyle(),
            lines: [createDefaultLyricLine('gl-1', 'MIXED GROUP', 2.2, 1.2)],
          },
        ],
      };
      const rBgm = getResolvedBgmClips(mixedCfg)[1];
      const rV1 = getResolvedVideo01Clips(mixedCfg)[1];
      const rV2 = getResolvedVideo02Clips(mixedCfg)[1];
      const rHdr = getResolvedHeaderClips(mixedCfg)[1];
      const lyr = mixedCfg.lyrics[0];

      const groupItems = [
        { kind: 'bgm' as const, id: rBgm.id, origStart: rBgm.timelineStart, origEnd: rBgm.timelineEnd },
        { kind: 'video01' as const, id: rV1.id, origStart: rV1.timelineStart, origEnd: rV1.timelineEnd },
        { kind: 'video02' as const, id: rV2.id, origStart: rV2.timelineStart, origEnd: rV2.timelineEnd },
        { kind: 'header' as const, id: rHdr.id, origStart: rHdr.timelineStart, origEnd: rHdr.timelineEnd },
        { kind: 'lyric' as const, id: lyr.id, origStart: lyr.startTime, origEnd: lyr.endTime, origLane: lyr.laneIndex },
      ];

      // 1) Shift all 5 mixed clips right by +1.25s synchronously (deltaLane=1 must be ignored since media is included)
      const movedRight = moveUnifiedClipGroup(mixedCfg, groupItems, 1.25, 1, tlLimit);
      const mBgm = getResolvedBgmClips(movedRight).find((c) => c.id === rBgm.id)!;
      const mV1 = getResolvedVideo01Clips(movedRight).find((c) => c.id === rV1.id)!;
      const mV2 = getResolvedVideo02Clips(movedRight).find((c) => c.id === rV2.id)!;
      const mHdr = getResolvedHeaderClips(movedRight).find((c) => c.id === rHdr.id)!;
      const mLyr = movedRight.lyrics.find((s) => s.id === lyr.id)!;

      if (
        Math.abs(mBgm.timelineStart - (rBgm.timelineStart + 1.25)) > 1e-3 ||
        Math.abs(mV1.timelineStart - (rV1.timelineStart + 1.25)) > 1e-3 ||
        Math.abs(mV2.timelineStart - (rV2.timelineStart + 1.25)) > 1e-3 ||
        Math.abs(mHdr.timelineStart - (rHdr.timelineStart + 1.25)) > 1e-3 ||
        Math.abs(mLyr.startTime - (lyr.startTime + 1.25)) > 1e-3
      ) {
        throw new Error('moveUnifiedClipGroup did not shift all 5 mixed clip types synchronously by +1.25s');
      }

      // 2) Attempt to drag left by -10s -> must clamp entire group by -minOrigStart (-1.50s from rV1) so NO clip goes < 0
      const clampedLeft = moveUnifiedClipGroup(mixedCfg, groupItems, -10.0, 0, tlLimit);
      const cV1 = getResolvedVideo01Clips(clampedLeft).find((c) => c.id === rV1.id)!;
      const cBgm = getResolvedBgmClips(clampedLeft).find((c) => c.id === rBgm.id)!;
      const cLyr = clampedLeft.lyrics.find((s) => s.id === lyr.id)!;
      // rV1 started at 1.50s (the earliest in group), so clamped delta = -1.50s -> rBgm (1.85 -> 0.35), lyr (2.20 -> 0.70)
      if (
        Math.abs(cV1.timelineStart - 0) > 1e-3 ||
        Math.abs(cBgm.timelineStart - (rBgm.timelineStart - rV1.timelineStart)) > 1e-3 ||
        Math.abs(cLyr.startTime - (lyr.startTime - rV1.timelineStart)) > 1e-3
      ) {
        throw new Error(
          `moveUnifiedClipGroup t=0 group clamp failed: cV1=${cV1.timelineStart}, cBgm=${cBgm.timelineStart}, cLyr=${cLyr.startTime}`
        );
      }

      // 3) Atomic cross-type batch deletion removes all 5 mixed clips in 1 call
      const deletedMix = deleteUnifiedClipGroup(mixedCfg, [
        `bgm:${rBgm.id}`,
        `video01:${rV1.id}`,
        `video02:${rV2.id}`,
        `header:${rHdr.id}`,
        `lyric:${lyr.id}`,
      ]);
      if (
        getResolvedBgmClips(deletedMix).length !== 1 ||
        getResolvedVideo01Clips(deletedMix).length !== 1 ||
        getResolvedVideo02Clips(deletedMix).length !== 1 ||
        getResolvedHeaderClips(deletedMix).length !== 1 ||
        deletedMix.lyrics.length !== 0
      ) {
        throw new Error('deleteUnifiedClipGroup failed atomic cross-type batch delete');
      }
      console.log(
        '[smoke-test] Cross-Type & Cross-Layer Unified Group Move (+1.25s sync, t=0 clamp) & Atomic Batch Delete PASSED.'
      );

      // 4) LyEd defaults (including yNormalized=0.74 safe lower-third position) & Phrase bracket parser
      const lyedPhraseObj = createLyEdTextObject({
        rawText: 'Thành Đô [ước mơ] đêm',
        startTime: 2.0,
        endTime: 5.0,
        laneIndex: 0,
        granularity: 'phrase',
      });
      if (
        lyedPhraseObj.animation?.revealMode !== 'word-by-word' ||
        lyedPhraseObj.animation?.direction !== 'left' ||
        Math.abs((lyedPhraseObj.animation?.fadeOut ?? 0) - 0.3) > 1e-6 ||
        lyedPhraseObj.colorPreset !== 'all-white' ||
        (lyedPhraseObj.styleSpans?.length ?? 0) !== 0 ||
        Math.abs((lyedPhraseObj.yNormalized ?? 0) - 0.74) > 1e-6 ||
        Math.abs((lyedPhraseObj.style?.yNormalized ?? 0) - 0.74) > 1e-6
      ) {
        throw new Error(
          `Unexpected createLyEdTextObject defaults: ${JSON.stringify(lyedPhraseObj.animation)} colorPreset=${lyedPhraseObj.colorPreset} y=${lyedPhraseObj.yNormalized}/${lyedPhraseObj.style?.yNormalized}`
        );
      }
      const parsedPhrase = parsePhraseBracketLine('Thành Đô [ước mơ] đêm');
      const uocWord = parsedPhrase.words.find((w) => w.text === 'ước');
      const moWord = parsedPhrase.words.find((w) => w.text === 'mơ');
      if (!uocWord?.phraseId || uocWord.phraseId !== moWord?.phraseId) {
        throw new Error(
          `parsePhraseBracketLine failed to assign shared phraseId: ${JSON.stringify(parsedPhrase.words)}`
        );
      }

      // 5) Two-level rich-text styleSpans Vietnamese Skia parity + Preview-Only Light-BG Auto-Inversion (#111114)
      const richBase = createLyEdTextObject({
        rawText: 'Thành Đô ước mơ đêm',
        startTime: 1.0,
        endTime: 5.0,
        laneIndex: 0,
        granularity: 'word',
      });
      const richStamps = [1.0, 1.3, 1.6, 1.9, 2.2];
      const richObj = {
        ...richBase,
        lines: richBase.lines.map((ln) => ({
          ...ln,
          words: ln.words.map((w, idx) => ({ ...w, startTime: richStamps[idx] ?? 2.2 })),
        })),
        styleSpans: [
          {
            start: 0,
            end: 8,
            color: '#FF453A',
            size: 54,
            fontFamily: 'UTM Neutra',
            glow: { enabled: true, color: '#0A84FF', blur: 60, intensity: 75 },
            alpha: 0.85,
            letterSpacing: 3,
            baselineShift: -6,
          },
          {
            start: 9,
            end: 15,
            color: '#FFD60A',
            size: 42,
            fontFamily: 'Arno Pro',
            italic: true,
          },
        ],
      };
      const richCfg = normalizeProjectConfig({
        ...createDefaultProjectConfig(),
        lyrics: [richObj],
        lyricLaneCount: 1,
      });
      const richCanvas = createCanvas(960, 720);
      const richCtx = richCanvas.getContext('2d') as unknown as OverlayCanvasContext;
      renderOverlayFrame(richCtx, 960, 720, 2.6, richCfg, { lyricsOnly: true });
      const richData = richCanvas.getContext('2d').getImageData(0, 0, 960, 720).data;
      let richLit = 0;
      let redLit = 0;
      let yellowLit = 0;
      let richMaxLitY = 0;
      for (let i = 0; i < richData.length; i += 4) {
        const r = richData[i];
        const g = richData[i + 1];
        const b = richData[i + 2];
        const a = richData[i + 3];
        if (a > 40) {
          richLit++;
          const py = Math.floor((i / 4) / 960);
          if (py > richMaxLitY) richMaxLitY = py;
          if (r > 180 && g < 110 && b < 110) redLit++;
          if (r > 180 && g > 150 && b < 100) yellowLit++;
        }
      }
      if (richLit <= 200 || redLit <= 20 || yellowLit <= 20 || richMaxLitY >= 705) {
        throw new Error(
          `LyEd rich styleSpans Skia render failed: lit=${richLit}, red=${redLit}, yellow=${yellowLit}, maxY=${richMaxLitY}`
        );
      }

      // Ensure pure white lyric:
      //  (a) with NO previewContrastHelperBgHex (4K Skia export) -> pure white, ZERO dark pixels
      //  (b) with previewContrastHelperBgHex='#000000' -> pure white, ZERO dark pixels
      //  (c) with previewContrastHelperBgHex='#FFFFFF' (light LyEd preview) -> auto-inverted to crisp dark charcoal #111114
      const pureWhiteBase = createLyEdTextObject({
        rawText: 'Sáng trắng',
        startTime: 0.5,
        endTime: 4.0,
        laneIndex: 0,
        granularity: 'word',
      });
      const pureWhiteObj = {
        ...pureWhiteBase,
        style: createDefaultLyricStyle({
          ...pureWhiteBase.style,
          autoGlow: false,
          glowIntensity: 0,
          shadowOpacity: 0,
        }),
        lines: pureWhiteBase.lines.map((ln) => ({
          ...ln,
          words: ln.words.map((w, idx) => ({ ...w, startTime: 0.5 + idx * 0.2 })),
        })),
      };
      const whiteCfg = normalizeProjectConfig({
        ...createDefaultProjectConfig(),
        lyrics: [pureWhiteObj],
        lyricLaneCount: 1,
      });

      const countBrightAndDarkPx = (bgHex?: string) => {
        const cv = createCanvas(960, 720);
        const cx = cv.getContext('2d') as unknown as OverlayCanvasContext;
        renderOverlayFrame(cx, 960, 720, 1.5, whiteCfg, {
          lyricsOnly: true,
          previewContrastHelperBgHex: bgHex,
        });
        const img = cv.getContext('2d').getImageData(0, 0, 960, 720).data;
        let bright = 0;
        let dark = 0;
        for (let i = 0; i < img.length; i += 4) {
          if (img[i + 3] <= 20) continue;
          if (img[i] > 230 && img[i + 1] > 230 && img[i + 2] > 230) bright++;
          if (img[i] <= 30 && img[i + 1] <= 30 && img[i + 2] <= 30 && img[i + 3] > 180) dark++;
        }
        return { bright, dark };
      };

      const exportWhiteStats = countBrightAndDarkPx(undefined);
      const darkBgWhiteStats = countBrightAndDarkPx('#000000');
      const lightBgInvertStats = countBrightAndDarkPx('#FFFFFF');

      if (exportWhiteStats.bright < 100 || exportWhiteStats.dark > 0) {
        throw new Error(
          `Expected pure white pixels and 0 dark pixels in 4K Skia export when previewContrastHelperBgHex is omitted, got ${JSON.stringify(exportWhiteStats)}`
        );
      }
      if (darkBgWhiteStats.bright < 100 || darkBgWhiteStats.dark > 0) {
        throw new Error(
          `Expected pure white pixels and 0 dark pixels on #000000 backdrop, got ${JSON.stringify(darkBgWhiteStats)}`
        );
      }
      if (lightBgInvertStats.dark < 100 || lightBgInvertStats.bright > 0) {
        throw new Error(
          `Expected automatic dark charcoal #111114 auto-inversion on #FFFFFF preview backdrop, got ${JSON.stringify(lightBgInvertStats)}`
        );
      }

      // 6) Universal Same-Type Grouping (Ctrl+G / Ctrl+Shift+G)
      const mcBgm = getResolvedBgmClips(mc);
      const grpRes = groupSelectedClips(mc, [`bgm:${mcBgm[0].id}`, `bgm:${mcBgm[1].id}`]);
      if (!grpRes.ok) {
        throw new Error(`Expected same-type BGM grouping to succeed, got: ${grpRes.message}`);
      }
      const groupedBgm = getResolvedBgmClips(grpRes.config);
      if (!groupedBgm[0].groupId || groupedBgm[0].groupId !== groupedBgm[1].groupId) {
        throw new Error('groupSelectedClips did not assign shared groupId to both BGM clips');
      }
      const expandedKeys = expandSelectionKeysWithGroups(grpRes.config, [`bgm:${mcBgm[0].id}`]);
      if (expandedKeys.length !== 2) {
        throw new Error(`expandSelectionKeysWithGroups expected 2 keys, got ${expandedKeys.length}`);
      }
      const mixedGrpRes = groupSelectedClips(mixedCfg, [`bgm:${rBgm.id}`, `lyric:${lyr.id}`]);
      if (
        mixedGrpRes.ok ||
        mixedGrpRes.reason !== 'mixed-types' ||
        mixedGrpRes.message !== 'Chỉ nhóm được các object cùng loại'
      ) {
        throw new Error(
          `Expected mixed-types refusal toast, got: ${JSON.stringify(mixedGrpRes)}`
        );
      }
      const ungrpRes = ungroupSelectedClips(grpRes.config, [`bgm:${mcBgm[0].id}`]);
      if (!ungrpRes.ok) {
        throw new Error('ungroupSelectedClips failed on grouped BGM clips');
      }
      const ungroupedBgm = getResolvedBgmClips(ungrpRes.config);
      if (ungroupedBgm[0].groupId || ungroupedBgm[1].groupId) {
        throw new Error('ungroupSelectedClips did not clear groupId on both BGM clips');
      }
      console.log(
        `[smoke-test] LyEd defaults (y=0.74, maxY=${richMaxLitY}/720), Phrase brackets, Rich styleSpans Skia parity (lit=${richLit}, red=${redLit}, yellow=${yellowLit}), Preview Light-BG #111114 auto-invert (whiteBgDarkPx=${lightBgInvertStats.dark}, exportDarkPx=${exportWhiteStats.dark}) & Ctrl+G grouping PASSED.`
      );
    }

    // Run real multi-clip FFmpeg + Skia render at 1080p @ 30fps (fast verification of complex filtergraph)
    const multiClipOutPath = path.join(workDir, 'smoke-output-multiclip-1080p.mp4');
    const mcRenderCfg: ProjectConfig = {
      ...mc,
      render: {
        ...mc.render,
        resolution: '1080p',
        fps: 30,
      },
      fadeOut: { enabled: true, duration: 0.4, fadeVideo: true, fadeAudio: true },
    };

    const mcResult = await runHybridRenderPipeline({
      config: mcRenderCfg,
      video01Path: v1Path,
      video02Path: v2Path,
      bgmPath,
      outputPath: multiClipOutPath,
      fontsDir,
      x264Preset: 'ultrafast',
    });

    const mcProbeRaw = execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type,codec_name,width,height:format=duration',
        '-of',
        'json',
        mcResult.outputPath,
      ],
      { encoding: 'utf8' }
    );
    const mcProbe = JSON.parse(mcProbeRaw) as {
      streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number }>;
      format: { duration: string };
    };
    const mcV = mcProbe.streams.find((s) => s.codec_type === 'video');
    const mcA = mcProbe.streams.find((s) => s.codec_type === 'audio');
    if (!mcV || mcV.codec_name !== 'h264' || !mcA || mcA.codec_name !== 'aac') {
      throw new Error(`Multi-clip FFmpeg output stream invalid: ${mcProbeRaw}`);
    }
    console.log(
      `[smoke-test] Universal Multi-Clip (BGM + V1 + V2 + Header split/move/trim/gap) PASSED (dur=${Number(mcProbe.format.duration).toFixed(2)}s, ${mcV.width}x${mcV.height} H.264 + AAC).`
    );
  }

  console.log(
    '[smoke-test] SUCCESS! All 4K 60fps & Universal Multi-Clip assertions passed (fluorescent white dual-bar glow spread=32, Subtitle alpha=0.75, cross-type group move/delete, 3-line Editorial Header, T0 drop choreography, multi-clip BGM/V1/V2/Header verified via ffprobe H.264 + AAC).'
  );
  console.log(`  - Pre-blur frame  : ${framePrePath}`);
  console.log(`  - Active 4K frame : ${frameActivePath}`);
}

runSmokeTest().catch((err) => {
  console.error('[smoke-test] FAILED:', err);
  process.exitCode = 1;
});
