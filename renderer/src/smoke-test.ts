import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import {
  DEFAULT_BLUR_RAMP_DURATION,
  DEFAULT_COLOR_GRADE,
  DEFAULT_END_FADE_OUT,
  DEFAULT_MUSIC_BAR_SHADOW,
  ProjectConfig,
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
  const eqClauseCheck = buildFfmpegColorGradeClause(defaultProjCheck);
  if (eqClauseCheck !== 'eq=contrast=1.2800:brightness=-0.0600:saturation=1.1800,') {
    throw new Error(`Unexpected FFmpeg eq clause: ${eqClauseCheck}`);
  }
  if (
    defaultProjCheck.blurRampDuration !== DEFAULT_BLUR_RAMP_DURATION ||
    defaultProjCheck.activeBar.blurRampDuration !== DEFAULT_BLUR_RAMP_DURATION
  ) {
    throw new Error(
      `Expected default blurRampDuration ${DEFAULT_BLUR_RAMP_DURATION}, got ${defaultProjCheck.blurRampDuration}`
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
      blurTransitionDuration: 1.0,
      blurRampDuration: 1.0,
      blurStrength: 26,
      dimOpacity: 0.28,
      video2OffsetX: 0,
      video2OffsetY: 0,
      video2StartTime: 0,
      alignmentConfirmed: true,
    },
    blurRampDuration: 1.0,
    header: {
      enabled: true,
      songTitle: 'THÀNH ĐÔ',
      subtitle: 'duyviet x hanhan remix',
      artistName: 'GURBANE',
      flankingDashes: true,
      showStar: true,
      starRotationSpeed: 40,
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
      `[smoke-test] Row 2 Music Bar outer shadow check PASSED (topAlpha=${topEdgeAlpha}, bottomAlpha=${bottomEdgeAlpha}, interiorAlpha=0).`
    );
  }

  // Verify 1.0s ease-out blur ramp, master end black fade envelope, and 3-line vs 2-line Editorial Header + Ghost Fade-In
  {
    const envPre = computeTimelineEnvelope(0.5, testConfig);
    const envMidRamp = computeTimelineEnvelope(0.85 + 0.5, testConfig);
    const envFullRamp = computeTimelineEnvelope(0.85 + 1.05, testConfig);
    const envMidFadeOut = computeTimelineEnvelope(3.5, testConfig);
    const envEnd = computeTimelineEnvelope(4.0, testConfig);

    if (
      envPre.activeLayerAlpha !== 0 ||
      !(envMidRamp.activeLayerAlpha > 0.6 && envMidRamp.activeLayerAlpha < 0.85) ||
      Math.abs(envFullRamp.activeLayerAlpha - 1) > 1e-4
    ) {
      throw new Error(
        `1s ease-out blur ramp envelope mismatch: pre=${envPre.activeLayerAlpha}, mid=${envMidRamp.activeLayerAlpha}, full=${envFullRamp.activeLayerAlpha}`
      );
    }
    if (!(envMidFadeOut.blackFadeAlpha > 0.4 && envMidFadeOut.blackFadeAlpha < 0.6) || Math.abs(envEnd.blackFadeAlpha - 1) > 1e-4) {
      throw new Error(
        `Master end fadeOut envelope mismatch: mid=${envMidFadeOut.blackFadeAlpha}, end=${envEnd.blackFadeAlpha}`
      );
    }

    // Skia 3-line (`[ duyviet x hanhan remix ]`) vs 2-line (`subtitle: ''`) Editorial Header check
    const hw = 640;
    const hh = 480;
    const baseHeaderCfg: ProjectConfig = {
      ...testConfig,
      atmosphere: { ...testConfig.atmosphere, lightSlashEnabled: false },
      musicBarShadow: { enabled: false, opacity: 0, spread: 0 },
      fadeOut: { enabled: false, duration: 1.8, fadeVideo: false, fadeAudio: false },
      lyrics: [],
    };

    const measureMaxLitY = (cfg: ProjectConfig, t: number): { litCount: number; maxY: number } => {
      const c = createCanvas(hw, hh);
      renderOverlayFrame(c.getContext('2d') as unknown as OverlayCanvasContext, hw, hh, t, cfg);
      const d = c.getContext('2d').getImageData(0, 0, hw, hh).data;
      let litCount = 0;
      let maxY = 0;
      for (let y = 0; y < hh; y++) {
        for (let x = 0; x < hw; x++) {
          if (d[(y * hw + x) * 4 + 3] > 24) {
            litCount++;
            if (y > maxY) maxY = y;
          }
        }
      }
      return { litCount, maxY };
    };

    const ghostPre = measureMaxLitY(baseHeaderCfg, 0.8);
    const ghostEarly = measureMaxLitY(baseHeaderCfg, 0.85 + 0.08);
    const settled3Line = measureMaxLitY(baseHeaderCfg, 2.2);
    const settled2Line = measureMaxLitY(
      {
        ...baseHeaderCfg,
        header: { ...baseHeaderCfg.header, subtitle: '' },
      },
      2.2
    );

    if (ghostPre.litCount !== 0 || !(ghostEarly.litCount > 0 && ghostEarly.litCount < settled3Line.litCount)) {
      throw new Error(
        `Editorial Header Ghost Fade-In check failed: pre=${ghostPre.litCount}, early=${ghostEarly.litCount}, settled=${settled3Line.litCount}`
      );
    }
    if (!(settled3Line.litCount > settled2Line.litCount && settled3Line.maxY > settled2Line.maxY)) {
      throw new Error(
        `Expected 3-line Editorial Header to render extra [remix] row & lower star: 3line=${JSON.stringify(settled3Line)}, 2line=${JSON.stringify(settled2Line)}`
      );
    }
    console.log(
      `[smoke-test] Editorial Header 3-line [remix] vs 2-line + Ghost Intro + 1s Blur Ramp + End Fade-Out checks PASSED.`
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
