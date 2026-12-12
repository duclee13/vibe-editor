import fs from 'node:fs';
import path from 'node:path';
import { ProjectConfig } from '../../shared/schema';
import { runHybridRenderPipeline } from './ffmpeg-pipeline';

interface CliArgs {
  projectPath: string;
  video01Path: string;
  video02Path: string;
  bgmPath: string;
  outputPath: string;
  fontsDir: string;
  preset: 'ultrafast' | 'veryfast' | 'fast' | 'medium' | 'slow';
  resolutionOverride?: '4k' | '1440p' | '1080p';
  fpsOverride?: 30 | 60 | 120;
  maxDuration?: number;
}

function parseArgs(argv: string[]): CliArgs {
  const map = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        map.set(key, next);
        i++;
      } else {
        map.set(key, 'true');
      }
    }
  }

  const projectPath = path.resolve(map.get('project') ?? './project.json');
  const baseDir = path.dirname(projectPath);

  const presetRaw = map.get('preset') ?? 'medium';
  const validPresets = ['ultrafast', 'veryfast', 'fast', 'medium', 'slow'] as const;
  const preset = (validPresets as readonly string[]).includes(presetRaw)
    ? (presetRaw as CliArgs['preset'])
    : 'medium';

  const resRaw = map.get('resolution');
  const resolutionOverride =
    resRaw === '4k' || resRaw === '1440p' || resRaw === '1080p' ? resRaw : undefined;

  const fpsRaw = map.get('fps') ? Number(map.get('fps')) : undefined;
  const fpsOverride =
    fpsRaw === 30 || fpsRaw === 60 || fpsRaw === 120 ? fpsRaw : undefined;

  const maxDurRaw = map.get('max-duration') ? Number(map.get('max-duration')) : undefined;

  return {
    projectPath,
    video01Path: path.resolve(map.get('video01') ?? path.join(baseDir, 'video01.mp4')),
    video02Path: path.resolve(map.get('video02') ?? path.join(baseDir, 'video02.mp4')),
    bgmPath: path.resolve(map.get('bgm') ?? path.join(baseDir, 'bgm.mp3')),
    outputPath: path.resolve(map.get('output') ?? path.join(baseDir, 'output-4k.mp4')),
    fontsDir: path.resolve(
      map.get('fonts-dir') ??
        (fs.existsSync(path.resolve(__dirname, '..', '..', '..', 'fonts'))
          ? path.resolve(__dirname, '..', '..', '..', 'fonts')
          : path.resolve(__dirname, '..', 'fonts'))
    ),
    preset,
    resolutionOverride,
    fpsOverride,
    maxDuration: maxDurRaw && Number.isFinite(maxDurRaw) && maxDurRaw > 0 ? maxDurRaw : undefined,
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (!fs.existsSync(args.projectPath)) {
    throw new Error(`Project configuration file not found: ${args.projectPath}`);
  }

  const rawJson = fs.readFileSync(args.projectPath, 'utf8');
  const config = JSON.parse(rawJson) as ProjectConfig;

  if (args.resolutionOverride) {
    config.render.resolution = args.resolutionOverride;
  }
  if (args.fpsOverride) {
    config.render.fps = args.fpsOverride;
  }

  console.log('====================================================');
  console.log(` Vibe Editor 4K Renderer — "${config.projectName}"`);
  console.log(` Template   : ${config.templateId}`);
  console.log(` Resolution : ${config.render.resolution.toUpperCase()} @ ${config.render.fps}fps`);
  console.log(` Aspect     : ${config.render.aspectRatioPreset}`);
  console.log('====================================================');

  const result = await runHybridRenderPipeline({
    config,
    video01Path: args.video01Path,
    video02Path: args.video02Path,
    bgmPath: args.bgmPath,
    outputPath: args.outputPath,
    fontsDir: args.fontsDir,
    x264Preset: args.preset,
    maxDurationOverride: args.maxDuration,
  });

  const sizeMb = (fs.statSync(result.outputPath).size / (1024 * 1024)).toFixed(2);
  console.log(
    `[done] Output saved: ${result.outputPath} (${sizeMb} MB, ${result.width}x${result.height} @ ${result.fps}fps)`
  );
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[renderer] Fatal error:', err);
    process.exitCode = 1;
  });
}

export { runHybridRenderPipeline } from './ffmpeg-pipeline';
export { streamOverlayFramesToPipe, registerRendererFonts } from './overlay-renderer';
export { solveCubicBezier, DEFAULT_ENTRY_BEZIER } from './easing';
