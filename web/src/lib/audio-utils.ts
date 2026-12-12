export function formatTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const hundredths = Math.floor((safe - Math.floor(safe)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(
    hundredths
  ).padStart(2, '0')}`;
}

export function isVideoContainerFile(file: File): boolean {
  if (file.type && file.type.toLowerCase().startsWith('video/')) {
    return true;
  }
  return /\.(mp4|mov|webm|m4v|mkv)$/i.test(file.name);
}

export function isAcceptedBgmSourceFile(file: File): boolean {
  if (file.type) {
    const t = file.type.toLowerCase();
    if (t.startsWith('audio/') || t.startsWith('video/')) return true;
  }
  return /\.(mp3|wav|m4a|aac|ogg|flac|mp4|mov|webm|m4v|mkv)$/i.test(file.name);
}

function getAudioContextClass(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

export function computeWaveformPeaksFromAudioBuffer(
  audioBuf: AudioBuffer,
  barCount = 220
): number[] {
  const channel = audioBuf.getChannelData(0);
  if (!channel || channel.length === 0) return createFallbackPeaks(barCount);

  const samplesPerBar = Math.max(1, Math.floor(channel.length / barCount));
  const peaks: number[] = [];
  let maxPeak = 0.001;

  for (let i = 0; i < barCount; i++) {
    const start = i * samplesPerBar;
    const end = Math.min(channel.length, start + samplesPerBar);
    let sumSq = 0;
    let localMax = 0;
    const step = Math.max(1, Math.floor((end - start) / 64));
    let count = 0;
    for (let j = start; j < end; j += step) {
      const v = Math.abs(channel[j]);
      if (v > localMax) localMax = v;
      sumSq += v * v;
      count++;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    const val = localMax * 0.45 + rms * 0.55;
    if (val > maxPeak) maxPeak = val;
    peaks.push(val);
  }

  return peaks.map((p) => Math.max(0.08, Math.min(1, p / maxPeak)));
}

export async function extractAudioWaveform(
  fileOrBlob: Blob,
  barCount = 220
): Promise<{ duration: number; peaks: number[] }> {
  const AudioCtx = getAudioContextClass();
  if (!AudioCtx) {
    return { duration: 18, peaks: createFallbackPeaks(barCount) };
  }

  const ctx = new AudioCtx();
  try {
    const arrayBuf = await fileOrBlob.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arrayBuf);
    return {
      duration: audioBuf.duration,
      peaks: computeWaveformPeaksFromAudioBuffer(audioBuf, barCount),
    };
  } catch {
    return { duration: 18, peaks: createFallbackPeaks(barCount) };
  } finally {
    void ctx.close().catch(() => {});
  }
}

function floatTo16BitPCM(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

function encodeAudioBufferToCompactWavBlob(audioBuf: AudioBuffer): Blob {
  // Downmix to mono 22050Hz 16-bit PCM as compact lossless fallback
  const targetRate = Math.min(audioBuf.sampleRate, 22050);
  const ratio = audioBuf.sampleRate / targetRate;
  const srcLeft = audioBuf.getChannelData(0);
  const srcRight = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : null;
  const numSamples = Math.max(1, Math.floor(srcLeft.length / ratio));

  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    const srcIdx = Math.min(srcLeft.length - 1, Math.floor(i * ratio));
    const sample = srcRight ? (srcLeft[srcIdx] + srcRight[srcIdx]) * 0.5 : srcLeft[srcIdx];
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff), true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

async function encodeAudioBufferToMp3File(
  audioBuf: AudioBuffer,
  baseName: string,
  onStatus?: (msg: string) => void
): Promise<File> {
  const safeBase = (baseName || 'extracted-bgm')
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9._-\u00C0-\u1EF9 ]/g, '_')
    .trim() || 'extracted-bgm';

  try {
    const lameModule = await import('@breezystack/lamejs');
    const Mp3Encoder = lameModule.Mp3Encoder;
    const channels = Math.min(2, Math.max(1, audioBuf.numberOfChannels));
    const sampleRate = audioBuf.sampleRate || 44100;
    const kbps = 128;

    const encoder = new Mp3Encoder(channels, sampleRate, kbps);
    const leftPcm = floatTo16BitPCM(audioBuf.getChannelData(0));
    const rightPcm =
      channels === 2 ? floatTo16BitPCM(audioBuf.getChannelData(1)) : undefined;

    const blockSize = 1152;
    const yieldEveryBlocks = 96; // yield every ~2.5s of audio to keep UI responsive
    const chunks: BlobPart[] = [];
    const totalSamples = leftPcm.length;

    let blockCounter = 0;
    for (let i = 0; i < totalSamples; i += blockSize) {
      const leftSub = leftPcm.subarray(i, i + blockSize);
      const rightSub = rightPcm ? rightPcm.subarray(i, i + blockSize) : undefined;
      const mp3buf =
        channels === 2 && rightSub
          ? encoder.encodeBuffer(leftSub, rightSub)
          : encoder.encodeBuffer(leftSub);
      if (mp3buf && mp3buf.length > 0) {
        chunks.push(new Uint8Array(mp3buf));
      }

      blockCounter++;
      if (blockCounter % yieldEveryBlocks === 0) {
        const pct = Math.min(99, Math.round((i / Math.max(1, totalSamples)) * 100));
        onStatus?.(`Đang nén âm thanh sang MP3 (${pct}%)...`);
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    const tail = encoder.flush();
    if (tail && tail.length > 0) {
      chunks.push(new Uint8Array(tail));
    }

    if (chunks.length > 0) {
      const blob = new Blob(chunks, { type: 'audio/mpeg' });
      return new File([blob], `${safeBase}.mp3`, { type: 'audio/mpeg' });
    }
  } catch {
    // Fall through to compact WAV fallback
  }

  onStatus?.('Đang đóng gói âm thanh WAV nhẹ...');
  const wavBlob = encodeAudioBufferToCompactWavBlob(audioBuf);
  return new File([wavBlob], `${safeBase}.wav`, { type: 'audio/wav' });
}

/**
 * Accepts either a standard audio file (.mp3/.wav/.m4a) OR a video file (.mp4/.mov/.webm).
 * If a video file is supplied, decodes its audio track via WebAudio, computes waveform peaks,
 * and encodes a lightweight .mp3 File for fast IndexedDB storage & 4K export upload.
 */
export async function prepareUploadedBgmFile(
  sourceFile: File,
  options?: {
    barCount?: number;
    onStatus?: (status: string) => void;
  }
): Promise<{
  audioFile: File;
  duration: number;
  peaks: number[];
  extractedFromVideo: boolean;
}> {
  const barCount = options?.barCount ?? 220;
  const onStatus = options?.onStatus;

  if (!isVideoContainerFile(sourceFile)) {
    onStatus?.('Đang đọc sóng âm (Waveform)...');
    const decoded = await extractAudioWaveform(sourceFile, barCount);
    return {
      audioFile: sourceFile,
      duration: Number(Math.max(1, decoded.duration || 18).toFixed(2)),
      peaks: decoded.peaks,
      extractedFromVideo: false,
    };
  }

  const AudioCtx = getAudioContextClass();
  if (!AudioCtx) {
    throw new Error('Trình duyệt không hỗ trợ WebAudio để tách nhạc từ video.');
  }

  onStatus?.('Đang tách âm thanh từ video...');
  const ctx = new AudioCtx();
  try {
    const arrayBuf = await sourceFile.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arrayBuf);
    const peaks = computeWaveformPeaksFromAudioBuffer(audioBuf, barCount);
    onStatus?.('Đang nén sang MP3 nhẹ...');
    const mp3File = await encodeAudioBufferToMp3File(audioBuf, sourceFile.name, onStatus);
    return {
      audioFile: mp3File,
      duration: Number(Math.max(1, audioBuf.duration || 18).toFixed(2)),
      peaks,
      extractedFromVideo: true,
    };
  } catch {
    throw new Error(
      'Không tìm thấy kênh âm thanh hợp lệ trong file video này. Vui lòng chọn video có tiếng hoặc file .mp3/.wav.'
    );
  } finally {
    void ctx.close().catch(() => {});
  }
}

export function createFallbackPeaks(barCount = 220): number[] {
  const peaks: number[] = [];
  for (let i = 0; i < barCount; i++) {
    const t = i / barCount;
    const env = Math.sin(Math.PI * Math.min(1, t * 1.12)) * 0.72 + 0.22;
    const beat =
      0.5 +
      0.28 * Math.sin(i * 0.65) +
      0.16 * Math.cos(i * 1.9) +
      0.1 * Math.sin(i * 3.7);
    peaks.push(Math.max(0.1, Math.min(0.98, env * beat)));
  }
  return peaks;
}

export function createSyntheticDemoBgmWavBlob(durationSec = 18): Blob {
  const sampleRate = 22050;
  const numChannels = 1;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  const chords = [
    [220.0, 261.63, 329.63, 392.0],
    [174.61, 220.0, 261.63, 329.63],
    [130.81, 196.0, 246.94, 329.63],
    [196.0, 246.94, 293.66, 329.63],
  ];

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const barIdx = Math.floor(t / 2.25) % chords.length;
    const barLocal = (t % 2.25) / 2.25;
    const chord = chords[barIdx];

    const chordEnv = Math.sin(Math.min(1, barLocal * 8) * (Math.PI / 2)) * Math.exp(-barLocal * 1.4);
    let sample = 0;
    for (const freq of chord) {
      sample += Math.sin(2 * Math.PI * freq * t) * 0.14 * chordEnv;
      sample += Math.sin(2 * Math.PI * (freq * 2) * t) * 0.03 * chordEnv;
    }

    const beatLocal = (t % 0.45) / 0.45;
    const kick = Math.sin(2 * Math.PI * (78 * Math.exp(-beatLocal * 6)) * beatLocal) * Math.exp(-beatLocal * 11) * 0.28;
    sample += kick;

    const ambientShimmer = ((Math.sin(i * 12.9898) * 43758.5453) % 1) * 0.015;
    sample += ambientShimmer;

    const clamped = Math.max(-0.95, Math.min(0.95, sample));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}
