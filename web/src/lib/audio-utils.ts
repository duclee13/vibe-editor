export function formatTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const hundredths = Math.floor((safe - Math.floor(safe)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(
    hundredths
  ).padStart(2, '0')}`;
}

export async function extractAudioWaveform(
  fileOrBlob: Blob,
  barCount = 220
): Promise<{ duration: number; peaks: number[] }> {
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      : null;

  if (!AudioCtx) {
    return { duration: 18, peaks: createFallbackPeaks(barCount) };
  }

  const ctx = new AudioCtx();
  try {
    const arrayBuf = await fileOrBlob.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arrayBuf);
    const channel = audioBuf.getChannelData(0);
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

    return {
      duration: audioBuf.duration,
      peaks: peaks.map((p) => Math.max(0.08, Math.min(1, p / maxPeak))),
    };
  } catch {
    return { duration: 18, peaks: createFallbackPeaks(barCount) };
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

/**
 * Synthesizes an 18-second stereo warm lofi chord progression WAV Blob in-memory
 * so users can immediately test real audio playback, waveform scrubbing, and Tap-Sync.
 */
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
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  // Warm Am7 -> Fmaj7 -> Cmaj7 -> G6 lofi progression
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

    // Soft rhythmic pulse every 0.45s for easy Tap-Sync practice
    const beatLocal = (t % 0.45) / 0.45;
    const kick = Math.sin(2 * Math.PI * (78 * Math.exp(-beatLocal * 6)) * beatLocal) * Math.exp(-beatLocal * 11) * 0.28;
    sample += kick;

    // Gentle vinyl rain hiss
    const rainNoise = (Math.sin(i * 12.9898) * 43758.5453 % 1) * 0.015;
    sample += rainNoise;

    const clamped = Math.max(-0.95, Math.min(0.95, sample));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}
