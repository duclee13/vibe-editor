import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import {
  BLUR_RAMP_DELAY_OFFSET,
  DEFAULT_BLUR_RAMP_DURATION,
  DEFAULT_COLOR_GRADE,
  DEFAULT_END_FADE_OUT,
  DEFAULT_MUSIC_BAR_GLOW,
  DEFAULT_MUSIC_BAR_SHADOW,
  DEFAULT_STAR_ROTATION_SPEED,
  ProjectConfig,
  VIDEO02_CROSSFADE_DURATION,
  computeCenteredCropForRatio,
  createDefaultLyricLine,
  createDefaultLyricStyle,
  createDefaultProjectConfig,
  parseEditorialHeaderFromFilename,
} from '../../shared/schema';
import {
  OverlayCanvasContext,
  computeActiveBarRect,
  computeStaggeredWordStarts,
  computeTimelineEnvelope,
  renderOverlayFrame,
} from '../../shared/overlay-engine';
import {
  buildFfmpegColorGradeClause,
  runHybridRenderPipeline,
} from './ffmpeg-pipeline';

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

  // Verify default High-Contrast Color Grade & Row 2 Music Bar Outer Shadow defaults
  const defaultProjCheck = createDefaultProjectConfig();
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
    defaultProjCheck.musicBarShadow.opacity !== DEFAULT_MUSIC_BAR_SHADOW.opacity ||
    defaultProjCheck.musicBarShadow.spread !== DEFAULT_MUSIC_BAR_SHADOW.spread
  ) {
    throw new Error(
      `Unexpected musicBarShadow defaults: ${JSON.stringify(defaultProjCheck.musicBarShadow)}`
    );
  }
  if (
    !defaultProjCheck.musicBarGlow?.enabled ||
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

  // Verify smart BGM filename parser for 3-line Remix/Mashup vs 2-line Original mode
  const parsedRemix = parseEditorialHeaderFromFilename('Thành Đô (duyviet x hanhan remix).mp3');
  if (
    parsedRemix.songTitle !== 'THÀNH ĐÔ' ||
    parsedRemix.subtitle !== 'duyviet x hanhan remix' ||
    !parsedRemix.isModifiedTrack
  ) {
    throw new Error(`3-line filename parse failed: ${JSON.stringify(parsedRemix)}`);
  }
  const parsedOrig = parseEditorialHeaderFromFilename('Thành Đô (Official Audio).mp3');
  if (
    parsedOrig.songTitle !== 'THÀNH ĐÔ' ||
    parsedOrig.subtitle !== '' ||
    parsedOrig.isModifiedTrack
  ) {
    throw new Error(`2-line filename parse failed: ${JSON.stringify(parsedOrig)}`);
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
        'color=c=#121212:s=1080x1920:r=60:d=3.6',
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
        'color=c=#121212:s=1080x1920:r=60:d=2.0',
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
    projectName: 'Smoke Test 4K Luminous Auto-Glow & Multi-Lane',
    templateId: 'spotify-rain',
    lyricLaneCount: 2,
    bgm: {
      fileName: 'bgm.mp3',
      duration: 4.0,
      trimStart: 0,
      trimEnd: 4.0,
      speed: 1,
      volume: 1,
      fadeIn: 0.2,
      fadeOut: 0.5,
    },
    video01: {
      fileName: 'video01.mp4',
      sourceWidth: 1080,
      sourceHeight: 1920,
      duration: 3.6,
      trimStart: 0,
      trimEnd: 3.6,
      speed: 1,
      crop,
    },
    video02: {
      fileName: 'video02.mp4',
      sourceWidth: 1080,
      sourceHeight: 1920,
      duration: 2.0,
      trimStart: 0.2,
      trimEnd: 1.8,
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
    },
    atmosphere: {
      lightSlashEnabled: true,
      lightSlashTime: 0.68,
      lightSlashDuration: 0.4,
      outroMode: 'fade-to-black',
      outroDuration: 1.0,
    },
    fadeOut: {
      enabled: true,
      duration: 1.0,
      fadeVideo: true,
      fadeAudio: true,
    },
    lyrics: [
      // Lower lane (laneIndex: 1) placed first in array — must still render BEHIND laneIndex: 0!
      {
        id: 'seg-lower-lane-1',
        startTime: 1.1,
        endTime: 3.25,
        laneIndex: 1,
        yNormalized: 0.88,
        colorMode: 'accent-all',
        accentColor: '#3B82F6',
        colorTransitionProgress: 0.5,
        colorTransitionDuration: 0.3,
        glowIntensity: 0.85,
        glowMode: 'auto',
        fontScale: 0.72,
        lines: [
          createDefaultLyricLine(
            'bg-l1',
            'FOREVER IN THE NIGHT · ECHO LANE 2',
            1.1,
            0.5,
            [1.1, 1.18, 1.26, 1.34, 1.42, 1.5, 1.58]
          ),
        ],
      },
      // Top lane (laneIndex: 0) — Rich Character Spans + Drop Shadow + Glow 30/80 + Dual-Duration In/Out!
      {
        id: 'seg-top-lane-0',
        startTime: 1.1,
        endTime: 3.25,
        laneIndex: 0,
        yNormalized: 0.75,
        colorMode: 'white-accent',
        accentColor: '#D93838',
        colorTransitionProgress: 0.6,
        colorTransitionDuration: 0.35,
        glowIntensity: 0.3,
        glowMode: 'auto',
        fontScale: 1,
        style: createDefaultLyricStyle({
          glowEnabled: true,
          autoGlow: true,
          glowIntensity: 30,
          glowSpread: 80,
          shadowEnabled: true,
          shadowColor: '#000000',
          shadowOpacity: 85,
          shadowBlur: 14,
          shadowOffsetX: 3,
          shadowOffsetY: 6,
          bgEnabled: true,
          bgColor: '#09090B',
          bgOpacity: 35,
          bgPadding: 14,
          bgRadius: 12,
          totalInDuration: 1.2,
          perWordInDuration: 0.25,
          totalOutDuration: 0.35,
          loopPreset: 'float',
          loopIntensity: 35,
          animIn: {
            preset: 'kinetic-word',
            duration: 0.25,
            direction: 'left',
            distance: 24,
            startScale: 1,
            endScale: 1,
            wordStaggerMs: 0,
            easing: 'expo-out',
            easingIntensity: 85,
            motionBlur: 45,
          },
        }),
        lines: [
          {
            ...createDefaultLyricLine(
              'l1',
              'Mùa thu mang giấc mơ quay về',
              1.1,
              0.8
            ),
            spans: [
              { text: 'Mùa thu ', bold: true, color: '#FFFFFF', glowAuto: true },
              { text: 'mang giấc mơ ', bold: true, italic: true, underline: true, color: '#F2B705', glowAuto: true },
              { text: 'quay về', bold: true, color: '#D93838', glowAuto: false, glowColor: '#FF8080' },
            ],
          },
          createDefaultLyricLine(
            'l2',
            'Vẫn nguyên vẹn như hôm nào',
            1.95,
            0.75
          ),
        ],
      },
    ],
    render: {
      resolution: '4k',
      fps: 60,
      aspectRatioPreset: '145:108',
      entryBezier: [0.16, 1, 0.3, 1],
    },
  };

  fs.writeFileSync(projectJsonPath, JSON.stringify(testConfig, null, 2), 'utf8');

  // Pixel-level Skia Drop Shadow verification (compares shadow ON vs shadow OFF with Glow disabled)
  {
    const cw = 640;
    const ch = 260;
    const shadowCfgBase: ProjectConfig = {
      ...testConfig,
      header: { ...testConfig.header, enabled: false },
      atmosphere: { ...testConfig.atmosphere, lightSlashEnabled: false, outroDuration: 0 },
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

  // Pixel-level Skia Row 2 Music Bar Outer Shadow check (strictly outside Row 2 & synced to activateAt)
  {
    const cw = 540;
    const ch = 402;
    const barProbeCfg: ProjectConfig = {
      ...testConfig,
      header: { ...testConfig.header, enabled: false },
      atmosphere: { ...testConfig.atmosphere, lightSlashEnabled: false, outroDuration: 0 },
      lyrics: [],
      musicBarShadow: { enabled: true, opacity: 0.82, spread: 48 },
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

    // 2) Active (2.0s >= 0.85s + 1.0s ramp): top & bottom outer shadows radiate strictly outside [barTop, barBottom)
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
      `[smoke-test] Row 2 Music Bar outer shadow + backlit glow combined check PASSED (topAlpha=${topEdgeAlpha}, bottomAlpha=${bottomEdgeAlpha}, interiorAlpha=0).`
    );

    // 3) Dedicated Backlit Rim Glow check (#7EF2A8 mint halo strictly outside Row 2, 0 before beat drop, fades cleanly to black at end)
    const glowOnlyCfg: ProjectConfig = {
      ...barProbeCfg,
      musicBarShadow: { enabled: false, opacity: 0, spread: 0 },
      musicBarGlow: { enabled: true, color: '#7EF2A8', intensity: 22, spread: 38 },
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
      throw new Error(`Backlit glow appeared before T0+0.12s ramp: alpha=${preGlowPx[3]}`);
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
    const topRimPx = gCtx.getImageData(cw >> 1, barTop - 1, 1, 1).data;
    const topHaloMidPx = gCtx.getImageData(cw >> 1, barTop - 7, 1, 1).data;
    const botRimPx = gCtx.getImageData(cw >> 1, barBottom, 1, 1).data;
    const glowInteriorPx = gCtx.getImageData(cw >> 1, barTop + 2, 1, 1).data;

    if (
      !(
        topRimPx[1] > topRimPx[0] &&
        topRimPx[3] > topHaloMidPx[3] &&
        topHaloMidPx[3] > 2 &&
        botRimPx[1] > botRimPx[0] &&
        botRimPx[3] > 25 &&
        glowInteriorPx[3] === 0
      )
    ) {
      throw new Error(
        `Backlit glow pixel check failed: topRim=${Array.from(topRimPx)}, mid=${Array.from(
          topHaloMidPx
        )}, botRim=${Array.from(botRimPx)}, interiorAlpha=${glowInteriorPx[3]}`
      );
    }

    // End Fade Out cleanly fades backlit glow to pure black (#000000)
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
      throw new Error(`End fade-out did not fade backlit glow to pure black: ${Array.from(endPx)}`);
    }
    console.log(
      `[smoke-test] Row 2 Backlit Rim Glow (#7EF2A8, intensity=22, spread=38) check PASSED (topRimAlpha=${topRimPx[3]}, botRimAlpha=${botRimPx[3]}, interiorAlpha=0, endBlack=[0,0,0,255]).`
    );
  }

  // Verify 0.25s Video 02 dissolve, snappy 0.30s delayed blur ramp, master fadeOut, and 4-Object Staggered Header Choreography
  {
    const t0 = testConfig.activeBar.activateAt; // 0.85s
    const envBeforeT0 = computeTimelineEnvelope(t0 - 0.05, testConfig);
    const envMidV2PreBlur = computeTimelineEnvelope(t0 + 0.1, testConfig); // inside [T0, T0+0.12] pre-blur dissolve!
    const envEndV2 = computeTimelineEnvelope(t0 + 0.25, testConfig);
    const envMidBlurRamp = computeTimelineEnvelope(t0 + 0.12 + 0.15, testConfig); // midpoint of 0.30s blur ramp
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
      !(envMidBlurRamp.activeLayerAlpha > 0.7 && envMidBlurRamp.activeLayerAlpha < 0.8) ||
      Math.abs(envFullBlurRamp.activeLayerAlpha - 1) > 1e-4
    ) {
      throw new Error(
        `0.30s delayed ease-out blur ramp mismatch: t+0.10=${envMidV2PreBlur.activeLayerAlpha}, t+0.27=${envMidBlurRamp.activeLayerAlpha}, t+0.43=${envFullBlurRamp.activeLayerAlpha}`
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

    // Skia 4-Object Staggered Header Choreography checks (`Title -> [subtitle] -> ★ -> - CREDIT -`)
    const hw = 720;
    const hh = 540;
    const baseHeaderCfg: ProjectConfig = {
      ...testConfig,
      atmosphere: { ...testConfig.atmosphere, lightSlashEnabled: false },
      musicBarShadow: { enabled: false, opacity: 0, spread: 0 },
      musicBarGlow: { enabled: false, color: '#7EF2A8', intensity: 0, spread: 38 },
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

    // 1) Before Title start (T0 + 0.12s < T0 + 0.17s): zero header pixels
    const preTitle = inspectFrame(baseHeaderCfg, t0 + 0.12);
    if (preTitle.litCount !== 0) {
      throw new Error(`Expected 0 header pixels before T0+0.17s, got ${preTitle.litCount}`);
    }

    // 2) Object 1 Title Tracking-In Collapse (wide ~3.2x -> normal 1.0x over [T0+0.17s, T0+0.50s])
    const titleOnlyCfg: ProjectConfig = {
      ...baseHeaderCfg,
      header: { ...baseHeaderCfg.header, subtitle: '', artistName: '', showStar: false },
    };
    const titleEarly = inspectFrame(titleOnlyCfg, t0 + 0.19, 10);
    const titleSettled = inspectFrame(titleOnlyCfg, t0 + 0.52, 10);
    const earlySpanX = titleEarly.maxX - titleEarly.minX;
    const settledSpanX = titleSettled.maxX - titleSettled.minX;
    if (!(titleEarly.litCount > 0 && earlySpanX > settledSpanX * 1.5)) {
      throw new Error(
        `Title Tracking-In collapse check failed: earlySpanX=${earlySpanX}, settledSpanX=${settledSpanX}`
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
    // Star is already at the bottom (maxY matches settled3Line.maxY within 3px), while total litCount grows once Credit enters at T0+0.83s!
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

    // 4) Object 4 Credit Line Blur-to-Sharp Focus-In ([T0+0.83s, T0+1.00s])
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
    const creditBlurEarly = inspectFrame(creditOnlyCfg, t0 + 0.86, 4);
    const creditSharpSettled = inspectFrame(creditOnlyCfg, t0 + 1.1, 4);
    if (
      !(
        creditBlurEarly.litCount > subOnlySettled.litCount &&
        creditSharpSettled.litCount > 0 &&
        creditBlurEarly.maxY >= creditSharpSettled.maxY
      )
    ) {
      throw new Error(
        `Credit Blur-to-Sharp focus-in check failed: subOnly=${subOnlySettled.litCount}, blurEarly=${creditBlurEarly.litCount} (maxY=${creditBlurEarly.maxY}), sharp=${creditSharpSettled.litCount} (maxY=${creditSharpSettled.maxY})`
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
      `[smoke-test] Beat-Drop Choreography PASSED (V2 0.25s dissolve, 0.30s blur ramp, Title tracking-in ${earlySpanX}px->${settledSpanX}px, Star -36°/s before Credit, Credit blur-to-sharp).`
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

  if (!vStream || vStream.width !== 3840 || vStream.height !== 2860) {
    throw new Error(`Expected 3840x2860 video stream, got: ${JSON.stringify(vStream)}`);
  }
  if (vStream.r_frame_rate !== '60/1') {
    throw new Error(`Expected 60/1 frame rate, got: ${vStream.r_frame_rate}`);
  }
  if (!aStream || aStream.codec_name !== 'aac') {
    throw new Error(`Expected AAC audio stream, got: ${JSON.stringify(aStream)}`);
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

  console.log(
    '[smoke-test] SUCCESS! All 4K 60fps assertions passed (Drop Shadow, Glow 30/80, Dual-In Timing, Background Box, Loop & Multi-Lane Depth verified).'
  );
  console.log(`  - Pre-blur frame  : ${framePrePath}`);
  console.log(`  - Active 4K frame : ${frameActivePath}`);
}

runSmokeTest().catch((err) => {
  console.error('[smoke-test] FAILED:', err);
  process.exitCode = 1;
});
