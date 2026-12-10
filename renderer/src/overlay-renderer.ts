import fs from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { ProjectConfig } from '../../shared/schema';
import { OverlayCanvasContext, renderOverlayFrame } from '../../shared/overlay-engine';
import { ensureMontserratFonts, REQUIRED_FONTS } from './fetch-fonts';

let fontsRegistered = false;

export async function registerRendererFonts(fontsDir: string): Promise<string> {
  if (fontsRegistered) {
    return '"Montserrat", sans-serif';
  }

  try {
    await ensureMontserratFonts(fontsDir);
  } catch (err) {
    console.warn(
      '[overlay-renderer] Warning: Failed to auto-download Montserrat fonts, checking local files:',
      err instanceof Error ? err.message : String(err)
    );
  }

  let registeredCount = 0;
  for (const fontFile of REQUIRED_FONTS) {
    const candidate = path.join(fontsDir, fontFile);
    if (fs.existsSync(candidate)) {
      const ok = GlobalFonts.registerFromPath(candidate, 'Montserrat');
      if (ok) {
        registeredCount++;
      }
    }
  }

  if (registeredCount > 0) {
    fontsRegistered = true;
    console.log(`[overlay-renderer] Registered ${registeredCount} Montserrat font weights with Skia.`);
    return '"Montserrat", sans-serif';
  }

  // Fallback to system bold sans-serif if running completely offline without cached TTFs
  const systemFallbacks = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  ];
  for (const sysFont of systemFallbacks) {
    if (fs.existsSync(sysFont)) {
      GlobalFonts.registerFromPath(sysFont, 'Montserrat');
      fontsRegistered = true;
      console.warn(`[overlay-renderer] Using system fallback font: ${sysFont}`);
      return '"Montserrat", sans-serif';
    }
  }

  return 'sans-serif';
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
  targetStream: Writable;
  onProgress?: (frameIndex: number, totalFrames: number, elapsedMs: number) => void;
}

/**
 * Renders every 4K RGBA overlay frame via Skia (@napi-rs/canvas) using the shared
 * deterministic math engine and streams raw RGBA buffers directly into FFmpeg stdin
 * with backpressure control (zero intermediate PNG files on disk).
 */
export async function streamOverlayFramesToPipe(options: StreamOverlayOptions): Promise<void> {
  const { width, height, fps, totalDuration, config, fontsDir, targetStream, onProgress } = options;

  const fontFamily = await registerRendererFonts(fontsDir);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const overlayCtx = ctx as unknown as OverlayCanvasContext;

  const totalFrames = Math.max(1, Math.round(totalDuration * fps));
  const startedAt = Date.now();
  const reportEvery = Math.max(1, Math.floor(fps * 0.5));

  for (let frame = 0; frame < totalFrames; frame++) {
    const timeSec = frame / fps;

    renderOverlayFrame(overlayCtx, width, height, timeSec, config, {
      fontFamily,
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
