import fs from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { CustomFontAsset, ProjectConfig } from '../../shared/schema';
import {
  OverlayCanvasContext,
  OverlayFontFamilies,
  renderOverlayFrame,
} from '../../shared/overlay-engine';
import {
  BUNDLED_EDITORIAL_FONTS,
  ensureMontserratFonts,
  REQUIRED_FONTS,
} from './fetch-fonts';

export interface ResolvedRendererFontFamilies extends Required<Omit<OverlayFontFamilies, 'familyMap'>> {
  primary: string;
  familyMap: Record<string, string>;
}

let cachedFontFamilies: ResolvedRendererFontFamilies | null = null;
const registeredCustomFontIds = new Set<string>();

function resolveFontsDirectory(preferredDir: string): string {
  const candidates = [
    preferredDir,
    path.resolve(__dirname, '..', '..', '..', 'fonts'),
    path.resolve(__dirname, '..', 'fonts'),
    path.resolve(process.cwd(), 'renderer', 'fonts'),
    path.resolve(process.cwd(), 'fonts'),
  ];
  for (const dir of candidates) {
    if (
      REQUIRED_FONTS.every((file) => {
        const p = path.join(dir, file);
        return fs.existsSync(p) && fs.statSync(p).size >= 10_000;
      })
    ) {
      return dir;
    }
  }
  return preferredDir;
}

function buildResolvedFontFamilies(): ResolvedRendererFontFamilies {
  const hasSemiBold = GlobalFonts.has('MontserratSemiBold');
  const hasBold = GlobalFonts.has('MontserratBold');
  const hasExtraBold = GlobalFonts.has('MontserratExtraBold');
  const familyMap: Record<string, string> = {};
  if (GlobalFonts.has('UTM Neutra')) {
    familyMap['UTM Neutra'] = '"UTM Neutra", "Montserrat", sans-serif';
  }
  if (GlobalFonts.has('Arno Pro')) {
    familyMap['Arno Pro'] = '"Arno Pro", serif';
  }
  return {
    primary: '"Montserrat", sans-serif',
    semiBold: hasSemiBold ? '"MontserratSemiBold", "Montserrat", sans-serif' : '"Montserrat", sans-serif',
    bold: hasBold ? '"MontserratBold", "Montserrat", sans-serif' : '"Montserrat", sans-serif',
    extraBold: hasExtraBold ? '"MontserratExtraBold", "Montserrat", sans-serif' : '"Montserrat", sans-serif',
    familyMap,
  };
}

export async function registerRendererFontFamilies(
  fontsDir: string
): Promise<ResolvedRendererFontFamilies> {
  if (cachedFontFamilies) {
    return cachedFontFamilies;
  }

  const resolvedDir = resolveFontsDirectory(fontsDir);
  const missingLocal = REQUIRED_FONTS.some((file) => {
    const p = path.join(resolvedDir, file);
    return !fs.existsSync(p) || fs.statSync(p).size < 10_000;
  });

  if (missingLocal) {
    try {
      await ensureMontserratFonts(resolvedDir);
    } catch (err) {
      console.warn(
        '[overlay-renderer] Warning: Failed to auto-download Montserrat fonts, checking local files:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  const aliasMap: Record<string, string> = {
    'Montserrat-SemiBold.ttf': 'MontserratSemiBold',
    'Montserrat-Bold.ttf': 'MontserratBold',
    'Montserrat-ExtraBold.ttf': 'MontserratExtraBold',
  };

  let registeredCount = 0;
  for (const fontFile of REQUIRED_FONTS) {
    const candidate = path.join(resolvedDir, fontFile);
    if (fs.existsSync(candidate)) {
      const alias = aliasMap[fontFile];
      const okAlias = alias ? GlobalFonts.registerFromPath(candidate, alias) : false;
      const okBase = GlobalFonts.registerFromPath(candidate, 'Montserrat');
      if (okAlias || okBase) {
        registeredCount++;
      }
    }
  }

  let editorialRegistered = 0;
  for (const item of BUNDLED_EDITORIAL_FONTS) {
    const candidate = path.join(resolvedDir, item.fileName);
    if (fs.existsSync(candidate) && fs.statSync(candidate).size >= 10_000) {
      const ok = GlobalFonts.registerFromPath(candidate, item.family);
      if (ok || GlobalFonts.has(item.family)) {
        editorialRegistered++;
      }
    } else {
      console.warn(
        `[overlay-renderer] Warning: Missing bundled editorial font ${item.fileName} in ${resolvedDir}`
      );
    }
  }

  if (registeredCount > 0 || editorialRegistered > 0) {
    cachedFontFamilies = buildResolvedFontFamilies();
    console.log(
      `[overlay-renderer] Registered ${registeredCount} Montserrat weights + ${editorialRegistered} editorial fonts (UTM Neutra, Arno Pro) with Skia from ${resolvedDir}.`
    );
    return cachedFontFamilies;
  }

  // Fallback to system bold sans-serif if running completely offline without cached TTFs
  const systemFallbacks = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  ];
  for (const sysFont of systemFallbacks) {
    if (fs.existsSync(sysFont)) {
      GlobalFonts.registerFromPath(sysFont, 'Montserrat');
      cachedFontFamilies = {
        primary: '"Montserrat", sans-serif',
        semiBold: '"Montserrat", sans-serif',
        bold: '"Montserrat", sans-serif',
        extraBold: '"Montserrat", sans-serif',
        familyMap: {},
      };
      console.warn(`[overlay-renderer] Using system fallback font: ${sysFont}`);
      return cachedFontFamilies;
    }
  }

  return {
    primary: 'sans-serif',
    semiBold: 'sans-serif',
    bold: 'sans-serif',
    extraBold: 'sans-serif',
    familyMap: {},
  };
}

function registerProjectCustomFonts(
  customFonts: CustomFontAsset[] | undefined,
  searchDirs: string[],
  familyMap: Record<string, string>
): void {
  if (!Array.isArray(customFonts) || customFonts.length === 0) return;

  for (const font of customFonts) {
    if (!font || !font.family || !font.fileName) continue;
    const safeName = font.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');

    if (!registeredCustomFontIds.has(font.family)) {
      for (const dir of searchDirs) {
        for (const candidateName of [font.fileName, safeName]) {
          const fullPath = path.join(dir, candidateName);
          if (fs.existsSync(fullPath) && fs.statSync(fullPath).size > 256) {
            const ok = GlobalFonts.registerFromPath(fullPath, font.family);
            if (ok) {
              registeredCustomFontIds.add(font.family);
              console.log(
                `[overlay-renderer] Registered custom project font "${font.family}" (${fullPath})`
              );
              break;
            }
          }
        }
        if (registeredCustomFontIds.has(font.family)) break;
      }
    }

    if (registeredCustomFontIds.has(font.family) || GlobalFonts.has(font.family)) {
      familyMap[font.family] = `"${font.family}", "Montserrat", sans-serif`;
      if (font.displayName) {
        familyMap[font.displayName] = `"${font.family}", "Montserrat", sans-serif`;
      }
    }
  }
}

export async function registerRendererFonts(fontsDir: string): Promise<string> {
  const families = await registerRendererFontFamilies(fontsDir);
  return families.primary;
}

function writeChunkWithBackpressure(stream: Writable, chunk: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      stream.off('error', onError);
      stream.off('drain', onDrain);
    };

    stream.once('error', onError);
    const canContinue = stream.write(chunk);
    if (canContinue) {
      cleanup();
      resolve();
    } else {
      stream.once('drain', onDrain);
    }
  });
}

export interface StreamOverlayOptions {
  width: number;
  height: number;
  fps: number;
  totalDuration: number;
  config: ProjectConfig;
  fontsDir: string;
  extraFontSearchDirs?: string[];
  targetStream: Writable;
  onProgress?: (frameIndex: number, totalFrames: number, elapsedMs: number) => void;
}

/**
 * Renders every 4K RGBA overlay frame via Skia (@napi-rs/canvas) using the shared
 * deterministic math engine and streams raw RGBA buffers directly into FFmpeg stdin
 * with backpressure control (zero intermediate PNG files on disk).
 */
export async function streamOverlayFramesToPipe(options: StreamOverlayOptions): Promise<void> {
  const {
    width,
    height,
    fps,
    totalDuration,
    config,
    fontsDir,
    extraFontSearchDirs = [],
    targetStream,
    onProgress,
  } = options;

  const fontFamilies = await registerRendererFontFamilies(fontsDir);
  const familyMap: Record<string, string> = { ...fontFamilies.familyMap };
  registerProjectCustomFonts(
    config.customFonts,
    [
      fontsDir,
      ...extraFontSearchDirs,
      path.resolve(process.cwd(), 'workspace'),
      path.resolve(process.cwd(), 'renderer', 'fonts'),
    ],
    familyMap
  );

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const overlayCtx = ctx as unknown as OverlayCanvasContext;

  const totalFrames = Math.max(1, Math.round(totalDuration * fps));
  const startedAt = Date.now();
  const reportEvery = Math.max(1, Math.floor(fps * 0.5));

  for (let frame = 0; frame < totalFrames; frame++) {
    const timeSec = frame / fps;

    renderOverlayFrame(overlayCtx, width, height, timeSec, config, {
      fontFamily: fontFamilies.primary,
      fontFamilies: {
        semiBold: fontFamilies.semiBold,
        bold: fontFamilies.bold,
        extraBold: fontFamilies.extraBold,
        familyMap,
      },
      clearCanvas: true,
      // FFmpeg filtergraph applies final video fade-to-black natively on the composite stream
      applyBlackFadeInCanvas: false,
    });

    // getImageData guarantees standard unpremultiplied RGBA byte order across all CPU architectures
    const imageData = ctx.getImageData(0, 0, width, height);
    const frameBuffer = Buffer.from(
      imageData.data.buffer,
      imageData.data.byteOffset,
      imageData.data.byteLength
    );

    await writeChunkWithBackpressure(targetStream, frameBuffer);

    if (onProgress && (frame % reportEvery === 0 || frame === totalFrames - 1)) {
      onProgress(frame + 1, totalFrames, Date.now() - startedAt);
    }
  }

  await new Promise<void>((resolve) => {
    targetStream.end(() => resolve());
  });
}
