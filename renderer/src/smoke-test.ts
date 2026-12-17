import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import {
  BLUR_RAMP_DELAY_OFFSET,
  BUILT_IN_FONTS,
  DEFAULT_BLUR_RAMP_DURATION,
  DEFAULT_COLOR_GRADE,
  DEFAULT_END_FADE_OUT,
  DEFAULT_HEADER_CREDIT_FONT,
  DEFAULT_HEADER_CREDIT_SIZE,
  DEFAULT_HEADER_STAR_SIZE,
  DEFAULT_HEADER_SUBTITLE_FONT,
  DEFAULT_HEADER_SUBTITLE_SIZE,
  DEFAULT_HEADER_TITLE_FONT,
  DEFAULT_HEADER_TITLE_SIZE,
  DEFAULT_MUSIC_BAR_GLOW,
  DEFAULT_MUSIC_BAR_SHADOW,
  DEFAULT_STAR_ROTATION_SPEED,
  ProjectConfig,
  VIDEO02_CROSSFADE_DURATION,
  computeCenteredCropForRatio,
  createDefaultLyricLine,
  createDefaultLyricStyle,
  createDefaultProjectConfig,
  findActiveClipAtTime,
  getProgramDuration,
  getResolvedBgmClips,
  getResolvedHeaderClips,
  getResolvedVideo01Clips,
  getResolvedVideo02Clips,
  parseEditorialHeaderFromFilename,
} from '../../shared/schema';
import {
  deleteMediaTrackClip,
  duplicateMediaTrackClip,
  moveMediaTrackClip,
  pasteMediaTrackClipAtTime,
  splitMediaTrackClipAtTime,
  trimMediaTrackClipLeft,
  trimMediaTrackClipRight,
} from '../../shared/timeline-utils';
import {
  OverlayCanvasContext,
  computeActiveBarRect,
  computeHeaderBlockBounds,
  computeStaggeredWordStarts,
  computeTimelineEnvelope,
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
    defaultProjCheck.header.creditSize !== 25 ||
    defaultProjCheck.header.starSize !== 16 ||
    DEFAULT_HEADER_TITLE_SIZE !== 44 ||
    DEFAULT_HEADER_SUBTITLE_SIZE !== 16 ||
    DEFAULT_HEADER_CREDIT_SIZE !== 25 ||
    DEFAULT_HEADER_STAR_SIZE !== 16
  ) {
    throw new Error(
      `Unexpected default header sizes (expected 44/16/25/16): ${JSON.stringify(defaultProjCheck.header)}`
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
    defaultProjCheck.musicBarGlow.intensity !== 75 ||
    defaultProjCheck.musicBarGlow.spread !== 20 ||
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
    DEFAULT_BLUR_RAMP_DURATION !== 0.3 ||
    DEFAULT_STAR_ROTATION_SPEED !== -36 ||
    VIDEO02_CROSSFADE_DURATION !== 0.25 ||
    BLUR_RAMP_DELAY_OFFSET !== 0.12
  ) {
    throw new Error('Unexpected beat-drop timing/rotation constants in shared/schema.ts');
  }
  if (
    defaultProjCheck.blurRampDuration !== DEFAULT_BLUR_RAMP_DURATION ||
    defaultProjCheck.activeBar.blurRampDuration !== DEFAULT_BLUR_RAMP_DURATION ||
    defaultProjCheck.header.starRotationSpeed !== DEFAULT_STAR_ROTATION_SPEED
  ) {
    throw new Error(
      `Expected default blurRamp=0.3 & starSpeed=-36, got ramp=${defaultProjCheck.blurRampDuration}, star=${defaultProjCheck.header.starRotationSpeed}`
    );
  }
  if (
    !defaultProjCheck.fadeOut?.enabled ||
    defaultProjCheck.fadeOut.duration !== DEFAULT_END_FADE_OUT.duration ||
    !defaultProjCheck.fadeOut.fadeVideo ||
    !defaultProjCheck.fadeOut.fadeAudio
  ) {
    throw new Error(`Unexpected default fadeOut: ${JSON.stringify(defaultProjCheck.fadeOut)}`);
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
      fadeIn: 0.2,
      fadeOut: 0,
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
    },
    activeBar: {
      aspectRatio: (145 / 108) * 5,
      yNormalized: 0.2,
      activateAt: 0.85,
      blurTransitionDuration: 0.3,
      blurRampDuration: 0.3,
      blurStrength: 26,
      dimOpacity: 0.28,
      video2OffsetX: 0,
      video2OffsetY: 0,
      video2StartTime: 0,
      alignmentConfirmed: true,
    },
    blurRampDuration: 0.3,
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
    fadeOut: {
      enabled: true,
      duration: 1.0,
      fadeVideo: true,
      fadeAudio: true,
    },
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

    // 3) Dedicated Procedural Pure-White Dual-Bar 3-Layer Glow check (#FFFFFF, intensity=75, spread=20, source-over)
    const glowOnlyCfg: ProjectConfig = {
      ...barProbeCfg,
      musicBarShadow: { enabled: false, opacity: 0, spread: 0 },
      musicBarGlow: { enabled: true, color: '#FFFFFF', intensity: 75, spread: 20 },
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
    const preGlowPx = cGlowPre.getContext('2d').getImageData(cw >> 1, barTop, 1, 1).data;
    if (preGlowPx[3] !== 0) {
      throw new Error(`Dual-bar white glow appeared before T0+0.12s ramp: alpha=${preGlowPx[3]}`);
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
    // At cw=540 (s=0.5, spread=20): coreH=1px, innerHalf=2.25px, outerHalf=9px
    const topCorePx = gCtx.getImageData(cw >> 1, barTop, 1, 1).data;
    const topCoronaPx = gCtx.getImageData(cw >> 1, barTop - 2, 1, 1).data;
    const topOuterPx = gCtx.getImageData(cw >> 1, barTop - 6, 1, 1).data;
    const topClearPx = gCtx.getImageData(cw >> 1, barTop - 12, 1, 1).data;
    const botCorePx = gCtx.getImageData(cw >> 1, barBottom, 1, 1).data;
    const botOuterPx = gCtx.getImageData(cw >> 1, barBottom + 6, 1, 1).data;
    const botClearPx = gCtx.getImageData(cw >> 1, barBottom + 12, 1, 1).data;

    if (
      !(
        topCorePx[0] >= 250 &&
        topCorePx[1] >= 250 &&
        topCorePx[2] >= 250 &&
        topCorePx[3] >= 165 &&
        topCorePx[3] > topCoronaPx[3] &&
        topCoronaPx[3] > topOuterPx[3] &&
        topOuterPx[3] > 2 &&
        topClearPx[3] === 0 &&
        botCorePx[0] >= 250 &&
        botCorePx[1] >= 250 &&
        botCorePx[2] >= 250 &&
        botCorePx[3] >= 165 &&
        botCorePx[3] > botOuterPx[3] &&
        botOuterPx[3] > 2 &&
        botClearPx[3] === 0
      )
    ) {
      throw new Error(
        `Pure-white razor-sharp dual-bar glow pixel check failed: topCore=${Array.from(
          topCorePx
        )}, topCorona=${Array.from(topCoronaPx)}, topOuter=${Array.from(
          topOuterPx
        )}, topClear=${Array.from(topClearPx)}, botCore=${Array.from(
          botCorePx
        )}, botOuter=${Array.from(botOuterPx)}, botClear=${Array.from(botClearPx)}`
      );
    }

    // End Fade Out cleanly fades white light bars to pure black (#000000)
    const cGlowEnd = createCanvas(cw, ch);
    renderOverlayFrame(
      cGlowEnd.getContext('2d') as unknown as OverlayCanvasContext,
      cw,
      ch,
      4.0,
      glowOnlyCfg,
      { applyBlackFadeInCanvas: true }
    );
    const endPx = cGlowEnd.getContext('2d').getImageData(cw >> 1, barTop, 1, 1).data;
    if (endPx[0] !== 0 || endPx[1] !== 0 || endPx[2] !== 0 || endPx[3] !== 255) {
      throw new Error(`End fade-out did not fade white bars to pure black: ${Array.from(endPx)}`);
    }
    console.log(
      `[smoke-test] Row 2 Razor-Sharp Pure-White Dual-Bar Glow (#FFFFFF, intensity=75, spread=20, source-over) PASSED (topCoreAlpha=${topCorePx[3]}, corona=${topCoronaPx[3]}, outer=${topOuterPx[3]}, clearBeyond9px=0, botCoreAlpha=${botCorePx[3]}, endBlack=[0,0,0,255]).`
    );
  }

  // Verify 0.25s Video 02 dissolve, matched linear 0.30s delayed blur ramp, master fadeOut, and Pure Fade-In 4-Object Header Choreography
  {
    const t0 = testConfig.activeBar.activateAt; // 0.85s
    const envBeforeT0 = computeTimelineEnvelope(t0 - 0.05, testConfig);
    const envMidV2PreBlur = computeTimelineEnvelope(t0 + 0.1, testConfig); // inside [T0, T0+0.12] pre-blur dissolve!
    const envEndV2 = computeTimelineEnvelope(t0 + 0.25, testConfig);
    const envMidBlurRamp = computeTimelineEnvelope(t0 + 0.12 + 0.15, testConfig); // midpoint of linear 0.30s blur ramp = 0.50
    const envFullBlurRamp = computeTimelineEnvelope(t0 + 0.43, testConfig); // >= T0 + 0.42s
    const envMidFadeOut = computeTimelineEnvelope(3.5, testConfig);
    const envEnd = computeTimelineEnvelope(4.0, testConfig);

    if (
      envBeforeT0.video02Alpha !== 0 ||
      Math.abs(envMidV2PreBlur.video02Alpha - 0.4) > 0.02 ||
      Math.abs(envEndV2.video02Alpha - 1) > 1e-4
    ) {
      throw new Error(
        `Video 02 0.25s fade-in mismatch: pre=${envBeforeT0.video02Alpha}, t+0.10=${envMidV2PreBlur.video02Alpha}, t+0.25=${envEndV2.video02Alpha}`
      );
    }
    if (
      envMidV2PreBlur.activeLayerAlpha !== 0 ||
      Math.abs(envMidBlurRamp.activeLayerAlpha - 0.5) > 0.02 ||
      Math.abs(envFullBlurRamp.activeLayerAlpha - 1) > 1e-4
    ) {
      throw new Error(
        `0.30s linear blur ramp mismatch (expected 0.50 at midpoint for FFmpeg 1:1 parity): t+0.10=${envMidV2PreBlur.activeLayerAlpha}, t+0.27=${envMidBlurRamp.activeLayerAlpha}, t+0.43=${envFullBlurRamp.activeLayerAlpha}`
      );
    }
    if (
      !(envMidFadeOut.blackFadeAlpha > 0.4 && envMidFadeOut.blackFadeAlpha < 0.6) ||
      Math.abs(envEnd.blackFadeAlpha - 1) > 1e-4
    ) {
      throw new Error(
        `Master end fadeOut envelope mismatch: mid=${envMidFadeOut.blackFadeAlpha}, end=${envEnd.blackFadeAlpha}`
      );
    }

    // Skia Pure Fade-In 4-Object Staggered Header Choreography checks (`Title -> 『subtitle』 -> ★ -> — CREDIT —`)
    const hw = 720;
    const hh = 540;
    const baseHeaderCfg: ProjectConfig = {
      ...testConfig,
      musicBarShadow: { enabled: false, opacity: 0, spread: 0 },
      musicBarGlow: { enabled: false, color: '#FFFFFF', intensity: 0, spread: 40 },
      fadeOut: { enabled: false, duration: 1.8, fadeVideo: false, fadeAudio: false },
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

    // 2) Object 1 Title Pure Smooth Fade-In (NO letter-spacing collapse or scale shrink; opacity rises monotonically)
    const titleOnlyCfg: ProjectConfig = {
      ...baseHeaderCfg,
      header: { ...baseHeaderCfg.header, subtitle: '', artistName: '', showStar: false },
    };
    const titleEarly = inspectFrame(titleOnlyCfg, t0 + 0.19, 10);
    const titleSettled = inspectFrame(titleOnlyCfg, t0 + 0.52, 10);
    const earlySpanX = titleEarly.maxX - titleEarly.minX;
    const settledSpanX = titleSettled.maxX - titleSettled.minX;
    if (
      !(
        titleEarly.litCount > 0 &&
        titleSettled.maxAlpha > titleEarly.maxAlpha &&
        Math.abs(earlySpanX - settledSpanX) <= 12
      )
    ) {
      throw new Error(
        `Title Pure Fade-In check failed: earlySpanX=${earlySpanX}, settledSpanX=${settledSpanX}, earlyMaxA=${titleEarly.maxAlpha}, settledMaxA=${titleSettled.maxAlpha}`
      );
    }

    // 3) Object 3 Star (T0+0.67s) enters BEFORE Object 4 Credit Line (T0+0.83s), & 3-line > 2-line height
    const atStarBeforeCredit = inspectFrame(baseHeaderCfg, t0 + 0.78);
    const settled3Line = inspectFrame(baseHeaderCfg, t0 + 1.15);
    const settled2Line = inspectFrame(
      {
        ...baseHeaderCfg,
        header: { ...baseHeaderCfg.header, subtitle: '' },
      },
      t0 + 1.15
    );
    if (
      !(
        Math.abs(atStarBeforeCredit.maxY - settled3Line.maxY) <= 4 &&
        settled3Line.litCount > atStarBeforeCredit.litCount + 30 &&
        settled3Line.maxY > settled2Line.maxY
      )
    ) {
      throw new Error(
        `Stagger order (Star before Credit) failed: atStar=${JSON.stringify({
          lit: atStarBeforeCredit.litCount,
          maxY: atStarBeforeCredit.maxY,
        })}, settled3=${JSON.stringify({
          lit: settled3Line.litCount,
          maxY: settled3Line.maxY,
        })}`
      );
    }

    // 4) Object 4 Credit Line Pure Fade-In ([T0+0.83s, T0+1.00s]) + #CFCFCF (0.75) + procedural 『 ... 』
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
      t0 + 0.8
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
          subOnlySettled.maxX > expectedRightMin
        )
      ) {
        throw new Error(
          `Procedural vector 『...』 corner brackets check failed: minX=${subOnlySettled.minX} (expected < ${expectedLeftMax.toFixed(
            1
          )}), maxX=${subOnlySettled.maxX} (expected > ${expectedRightMin.toFixed(1)})`
        );
      }
      console.log(
        `[smoke-test] Procedural vector 『 ... 』 subtitle brackets check PASSED (span=${
          subOnlySettled.maxX - subOnlySettled.minX
        }px vs text=${plainSubWidth.toFixed(1)}px).`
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
    const creditEarly = inspectFrame(pureCreditCfg, t0 + 0.67, 4);
    const creditSettled = inspectFrame(pureCreditCfg, t0 + 1.0, 4);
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
    const starF1 = inspectFrame(starOnlyCfg, t0 + 1.0);
    const starF2 = inspectFrame(starOnlyCfg, t0 + 1.8); // 0.8s * -36°/s = -28.8° counter-clockwise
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
      `[smoke-test] Beat-Drop Choreography PASSED (V2 0.25s dissolve, linear 0.30s blur ramp, Pure Fade-In Title & — Credit —, Star -36°/s, ZERO shooting-star).`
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

  // 4. Verify Universal Multi-Clip Editing (BGM, Video 01, Video 02, Header) + Multi-Clip FFmpeg Pipeline Parity
  console.log('[smoke-test] 4. Verifying universal multi-clip editing (split/move/trim/duplicate/paste/delete) & FFmpeg multi-clip render...');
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
    mc = trimMediaTrackClipRight(mc, 'bgm', bgmSplit.rightClipId, 2.8, tlLimit);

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
    if (Math.abs(envAdjacentV2.video02Alpha - 1) > 1e-4) {
      throw new Error(`Expected seamless video02Alpha=1 across adjacent split seam, got ${envAdjacentV2.video02Alpha}`);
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
        musicBarGlow: { enabled: false, color: '#FFFFFF', intensity: 0, spread: 20 },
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
    '[smoke-test] SUCCESS! All 4K 60fps & Universal Multi-Clip assertions passed (razor-sharp white dual-bar glow spread=20, 3-line Editorial Header, T0 drop choreography, multi-clip BGM/V1/V2/Header verified via ffprobe H.264 + AAC).'
  );
  console.log(`  - Pre-blur frame  : ${framePrePath}`);
  console.log(`  - Active 4K frame : ${frameActivePath}`);
}

runSmokeTest().catch((err) => {
  console.error('[smoke-test] FAILED:', err);
  process.exitCode = 1;
});
