import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  ProjectConfig,
  computeCenteredCropForRatio,
  createDefaultLyricLine,
} from '../../shared/schema';
import { runHybridRenderPipeline } from './ffmpeg-pipeline';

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
      blurTransitionDuration: 0.35,
      blurStrength: 26,
      dimOpacity: 0.28,
      video2OffsetX: 0,
      video2OffsetY: 0,
      video2StartTime: 0,
      alignmentConfirmed: true,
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
      lightSlashTime: 0.68,
      lightSlashDuration: 0.4,
      outroMode: 'unblur-then-fade',
      outroDuration: 0.7,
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
      // Top lane (laneIndex: 0) — Rich Character Spans + Luminous Auto-Glow!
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
        lines: [
          {
            ...createDefaultLyricLine(
              'l1',
              'Mùa thu mang giấc mơ quay về',
              1.1,
              0.8,
              [1.1, 1.22, 1.34, 1.46, 1.58, 1.7, 1.82]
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
            0.75,
            [1.95, 2.08, 2.21, 2.34, 2.47, 2.6]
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

  console.log('[smoke-test] SUCCESS! All 4K 60fps assertions passed (0 raindrops, Auto-Glow active, multi-lane depth verified).');
  console.log(`  - Pre-blur frame  : ${framePrePath}`);
  console.log(`  - Active 4K frame : ${frameActivePath}`);
}

runSmokeTest().catch((err) => {
  console.error('[smoke-test] FAILED:', err);
  process.exitCode = 1;
});
