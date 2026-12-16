import { BackgroundExportJob } from './studio-types';

let sharedNotifyAudioCtx: AudioContext | null = null;

function getOrCreateNotifyAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedNotifyAudioCtx || sharedNotifyAudioCtx.state === 'closed') {
    try {
      sharedNotifyAudioCtx = new AudioCtx();
    } catch {
      return null;
    }
  }
  return sharedNotifyAudioCtx;
}

/**
 * Call directly inside the user's "Xuất Video" click gesture:
 * 1. Requests browser/Windows OS Notification permission if still 'default'.
 * 2. Unlocks a lightweight WebAudio AudioContext so the completion chime can play in the background.
 */
export function primeExportCompletionAlerts(): void {
  if (typeof window === 'undefined') return;

  if ('Notification' in window && Notification.permission === 'default') {
    try {
      void Notification.requestPermission().catch(() => {});
    } catch {
      // ignore older callback-only browsers
    }
  }

  const ctx = getOrCreateNotifyAudioContext();
  if (!ctx) return;

  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    // Play an inaudible 10ms pulse during user gesture to permanently unlock audio output
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.00001, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.01);
  } catch {
    // non-fatal if audio hardware is unavailable
  }
}

/**
 * Plays a pleasant, crisp 2-note ascending chime (C6 1046.5Hz -> G6 1567.98Hz)
 * synthesized via WebAudio API with zero external audio file dependencies.
 */
export function playExportCompletedChime(): void {
  const ctx = getOrCreateNotifyAudioContext();
  if (!ctx) return;

  const scheduleNotes = () => {
    const now = ctx.currentTime + 0.01;
    const notes: Array<{ freq: number; startOffset: number; duration: number; peak: number }> = [
      { freq: 1046.5, startOffset: 0, duration: 0.36, peak: 0.16 }, // C6
      { freq: 1567.98, startOffset: 0.13, duration: 0.52, peak: 0.18 }, // G6
    ];

    for (const note of notes) {
      const t0 = now + note.startOffset;
      const t1 = t0 + note.duration;

      const mainOsc = ctx.createOscillator();
      const overtoneOsc = ctx.createOscillator();
      const env = ctx.createGain();
      const overtoneGain = ctx.createGain();

      mainOsc.type = 'sine';
      mainOsc.frequency.setValueAtTime(note.freq, t0);

      overtoneOsc.type = 'triangle';
      overtoneOsc.frequency.setValueAtTime(note.freq * 2, t0);
      overtoneGain.gain.setValueAtTime(0.18, t0);

      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(note.peak, t0 + 0.014);
      env.gain.exponentialRampToValueAtTime(0.0008, t1);

      mainOsc.connect(env);
      overtoneOsc.connect(overtoneGain);
      overtoneGain.connect(env);
      env.connect(ctx.destination);

      mainOsc.start(t0);
      overtoneOsc.start(t0);
      mainOsc.stop(t1 + 0.02);
      overtoneOsc.stop(t1 + 0.02);
    }
  };

  try {
    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(scheduleNotes)
        .catch(() => {});
    } else {
      scheduleNotes();
    }
  } catch {
    // non-fatal
  }
}

/**
 * Triggers a Windows / macOS Desktop Notification when a background 4K export finishes.
 * Clicking the OS notification focuses the browser window immediately.
 */
export function triggerExportCompletedNotification(
  job: Pick<BackgroundExportJob, 'id' | 'projectName' | 'resolution' | 'fps'>
): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const resText =
    job.resolution === '4k' ? '4K' : job.resolution === '1440p' ? '2K' : 'Full HD';

  try {
    const notif = new Notification('Xuất video hoàn tất!', {
      body: `${job.projectName} (${resText} ${job.fps}fps) đã sẵn sàng tải về.`,
      tag: `vibe-export-complete-${job.id}`,
      icon: '/icon.svg',
    });
    notif.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore
      }
      notif.close();
    };
  } catch {
    // ignore environments where Notification constructor is restricted (e.g. mobile webview)
  }
}
