'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Film,
  FolderOpen,
  Loader2,
  Music,
  Pause,
  Play,
  Sparkles,
  Upload,
  Video,
  X,
} from 'lucide-react';
import {
  createFallbackPeaks,
  isAcceptedBgmSourceFile,
  prepareUploadedBgmFile,
} from '@/lib/audio-utils';

export interface StartupMediaSelection {
  projectName: string;
  bgmFile: File;
  bgmDuration: number;
  bgmPeaks: number[];
  video01File: File;
  video01Duration: number;
  video01Width: number;
  video01Height: number;
  video02File: File | null;
  video02Duration: number;
  video02Width: number;
  video02Height: number;
  reuseVideo01AsVideo02: boolean;
}

interface StartupMediaPickerProps {
  isOpen: boolean;
  mode: 'startup' | 'new-project';
  initialProjectName: string;
  savedProjectsCount: number;
  hasSavedProjects: boolean;
  onStartEditing: (selection: StartupMediaSelection) => void;
  onOpenSavedProjects: () => void;
  onUseDemoSample: () => void;
}

interface ProbedAudioState {
  file: File;
  objectUrl: string;
  duration: number;
  peaks: number[];
  loading: boolean;
  statusText?: string;
  extractedFromVideo?: boolean;
}

interface ProbedVideoState {
  file: File;
  objectUrl: string;
  duration: number;
  width: number;
  height: number;
  thumbnailUrl: string | null;
  loading: boolean;
}

function formatShortDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00';
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function cleanFileTitle(fileName: string): string {
  return fileName
    .replace(/\.[^/.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isVideoFile(file: File): boolean {
  if (file.type.startsWith('video/')) return true;
  return /\.(mp4|mov|webm|m4v|mkv)$/i.test(file.name);
}

function probeVideoAndThumbnail(objectUrl: string): Promise<{
  duration: number;
  width: number;
  height: number;
  thumbnailUrl: string | null;
}> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';

    let settled = false;
    const finish = (
      duration: number,
      width: number,
      height: number,
      thumbnailUrl: string | null
    ) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      video.onloadedmetadata = null;
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      video.src = '';
      resolve({
        duration: Number(Math.max(0.5, duration || 15).toFixed(2)),
        width: width || 1080,
        height: height || 1920,
        thumbnailUrl,
      });
    };

    const captureFrame = (): string | null => {
      try {
        const vw = video.videoWidth || 1080;
        const vh = video.videoHeight || 1920;
        const maxEdge = 420;
        const scale = Math.min(1, maxEdge / Math.max(vw, vh));
        const cw = Math.max(2, Math.round(vw * scale));
        const ch = Math.max(2, Math.round(vh * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(video, 0, 0, cw, ch);
        return canvas.toDataURL('image/jpeg', 0.8);
      } catch {
        return null;
      }
    };

    const timeoutId = window.setTimeout(() => {
      finish(
        Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 15,
        video.videoWidth || 1080,
        video.videoHeight || 1920,
        video.readyState >= 2 ? captureFrame() : null
      );
    }, 5500);

    video.onloadedmetadata = () => {
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 15;
      const seekTarget = Math.min(0.25, Math.max(0, dur * 0.08));
      try {
        if (seekTarget > 0.02) {
          video.currentTime = seekTarget;
        }
      } catch {
        // fallback to loadeddata
      }
    };

    video.onseeked = () => {
      finish(
        video.duration || 15,
        video.videoWidth || 1080,
        video.videoHeight || 1920,
        captureFrame()
      );
    };

    video.onloadeddata = () => {
      // If seek isn't needed or stalled, capture after a brief tick
      window.setTimeout(() => {
        if (!settled) {
          finish(
            video.duration || 15,
            video.videoWidth || 1080,
            video.videoHeight || 1920,
            captureFrame()
          );
        }
      }, 280);
    };

    video.onerror = () => {
      finish(15, 1080, 1920, null);
    };

    video.src = objectUrl;
  });
}

export default function StartupMediaPicker({
  isOpen,
  mode,
  initialProjectName,
  savedProjectsCount,
  hasSavedProjects,
  onStartEditing,
  onOpenSavedProjects,
  onUseDemoSample,
}: StartupMediaPickerProps) {
  const [projectName, setProjectName] = useState<string>(initialProjectName);
  const [nameTouched, setNameTouched] = useState<boolean>(false);

  const [bgm, setBgm] = useState<ProbedAudioState | null>(null);
  const [video01, setVideo01] = useState<ProbedVideoState | null>(null);
  const [video02, setVideo02] = useState<ProbedVideoState | null>(null);
  const [reuseVideo01AsVideo02, setReuseVideo01AsVideo02] = useState<boolean>(true);

  const [dragOverSlot, setDragOverSlot] = useState<'bgm' | 'video01' | 'video02' | null>(null);
  const [slotError, setSlotError] = useState<{
    bgm?: string;
    video01?: string;
    video02?: string;
  }>({});

  const [isPlayingBgmPreview, setIsPlayingBgmPreview] = useState<boolean>(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const bgmInputRef = useRef<HTMLInputElement | null>(null);
  const v1InputRef = useRef<HTMLInputElement | null>(null);
  const v2InputRef = useRef<HTMLInputElement | null>(null);

  // Track object URLs and async BGM decode sequence for reliable cleanup
  const activeUrlsRef = useRef<{ bgm?: string; v1?: string; v2?: string }>({});
  const bgmLoadSeqRef = useRef<number>(0);

  const revokeAllPreviewUrls = useCallback(() => {
    bgmLoadSeqRef.current += 1;
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
    }
    setIsPlayingBgmPreview(false);
    if (activeUrlsRef.current.bgm) URL.revokeObjectURL(activeUrlsRef.current.bgm);
    if (activeUrlsRef.current.v1) URL.revokeObjectURL(activeUrlsRef.current.v1);
    if (activeUrlsRef.current.v2) URL.revokeObjectURL(activeUrlsRef.current.v2);
    activeUrlsRef.current = {};
  }, []);

  // Track previous open state so slots only reset when the picker transitions from closed -> open
  const prevOpenRef = useRef<boolean>(false);

  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = isOpen;

    if (!isOpen) {
      revokeAllPreviewUrls();
      return;
    }

    if (!wasOpen) {
      setProjectName(initialProjectName);
      setNameTouched(false);
      setBgm(null);
      setVideo01(null);
      setVideo02(null);
      setReuseVideo01AsVideo02(true);
      setSlotError({});
      setDragOverSlot(null);
    }
  }, [initialProjectName, isOpen, revokeAllPreviewUrls]);

  // Sync initialProjectName on initial storage hydration if the user hasn't edited or picked BGM yet
  useEffect(() => {
    if (isOpen && !nameTouched && !bgm) {
      setProjectName(initialProjectName);
    }
  }, [bgm, initialProjectName, isOpen, nameTouched]);

  useEffect(() => {
    return () => revokeAllPreviewUrls();
  }, [revokeAllPreviewUrls]);

  const handleSelectBgm = useCallback(
    (file: File) => {
      if (!isAcceptedBgmSourceFile(file)) {
        setSlotError((prev) => ({
          ...prev,
          bgm: 'Vui lòng chọn file âm thanh hoặc video (.mp3, .wav, .m4a, .mp4).',
        }));
        return;
      }
      setSlotError((prev) => ({ ...prev, bgm: undefined }));

      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
      }
      setIsPlayingBgmPreview(false);
      if (activeUrlsRef.current.bgm) {
        URL.revokeObjectURL(activeUrlsRef.current.bgm);
        activeUrlsRef.current.bgm = undefined;
      }

      const seq = ++bgmLoadSeqRef.current;

      setBgm({
        file,
        objectUrl: '',
        duration: 0,
        peaks: createFallbackPeaks(48),
        loading: true,
        statusText: 'Đang đọc sóng âm...',
      });

      if (!nameTouched) {
        const suggested = cleanFileTitle(file.name);
        if (suggested) setProjectName(suggested);
      }

      void (async () => {
        try {
          const prepared = await prepareUploadedBgmFile(file, {
            barCount: 220,
            onStatus: (msg) => {
              if (bgmLoadSeqRef.current !== seq) return;
              setBgm((curr) => (curr ? { ...curr, statusText: msg } : curr));
            },
          });
          if (bgmLoadSeqRef.current !== seq) return;

          if (activeUrlsRef.current.bgm) {
            URL.revokeObjectURL(activeUrlsRef.current.bgm);
          }
          const finalUrl = URL.createObjectURL(prepared.audioFile);
          activeUrlsRef.current.bgm = finalUrl;

          setBgm({
            file: prepared.audioFile,
            objectUrl: finalUrl,
            duration: prepared.duration,
            peaks: prepared.peaks,
            loading: false,
            statusText: undefined,
            extractedFromVideo: prepared.extractedFromVideo,
          });
        } catch (err) {
          if (bgmLoadSeqRef.current !== seq) return;
          setBgm(null);
          setSlotError((prev) => ({
            ...prev,
            bgm:
              err instanceof Error
                ? err.message
                : 'Không thể tách âm thanh từ tệp đã chọn.',
          }));
        }
      })();
    },
    [nameTouched]
  );

  const handleSelectVideo = useCallback((slot: 'video01' | 'video02', file: File) => {
    if (!isVideoFile(file)) {
      setSlotError((prev) => ({
        ...prev,
        [slot]: 'Vui lòng chọn file video (.mp4, .mov, .webm).',
      }));
      return;
    }
    setSlotError((prev) => ({ ...prev, [slot]: undefined }));

    const urlKey = slot === 'video01' ? 'v1' : 'v2';
    if (activeUrlsRef.current[urlKey]) {
      URL.revokeObjectURL(activeUrlsRef.current[urlKey]!);
    }

    const objectUrl = URL.createObjectURL(file);
    activeUrlsRef.current[urlKey] = objectUrl;

    const setter = slot === 'video01' ? setVideo01 : setVideo02;
    setter({
      file,
      objectUrl,
      duration: 0,
      width: 1080,
      height: 1920,
      thumbnailUrl: null,
      loading: true,
    });

    void probeVideoAndThumbnail(objectUrl).then((meta) => {
      setter((curr) =>
        curr && curr.objectUrl === objectUrl
          ? {
              ...curr,
              duration: meta.duration,
              width: meta.width,
              height: meta.height,
              thumbnailUrl: meta.thumbnailUrl,
              loading: false,
            }
          : curr
      );
    });
  }, []);

  const clearBgm = () => {
    bgmLoadSeqRef.current += 1;
    if (previewAudioRef.current) previewAudioRef.current.pause();
    setIsPlayingBgmPreview(false);
    if (activeUrlsRef.current.bgm) {
      URL.revokeObjectURL(activeUrlsRef.current.bgm);
      activeUrlsRef.current.bgm = undefined;
    }
    setBgm(null);
    if (bgmInputRef.current) bgmInputRef.current.value = '';
  };

  const clearVideo = (slot: 'video01' | 'video02') => {
    const key = slot === 'video01' ? 'v1' : 'v2';
    if (activeUrlsRef.current[key]) {
      URL.revokeObjectURL(activeUrlsRef.current[key]!);
      activeUrlsRef.current[key] = undefined;
    }
    if (slot === 'video01') {
      setVideo01(null);
      if (v1InputRef.current) v1InputRef.current.value = '';
    } else {
      setVideo02(null);
      if (v2InputRef.current) v2InputRef.current.value = '';
    }
  };

  const toggleBgmPreviewPlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    const audio = previewAudioRef.current;
    if (!audio || !bgm) return;
    if (audio.paused) {
      void audio.play().catch(() => {});
      setIsPlayingBgmPreview(true);
    } else {
      audio.pause();
      setIsPlayingBgmPreview(false);
    }
  };

  if (!isOpen) return null;

  const isProbing = Boolean(bgm?.loading || video01?.loading || video02?.loading);
  const canStart = Boolean(bgm && video01 && !bgm.loading && !video01.loading && !video02?.loading);

  const handleConfirmStart = () => {
    if (!bgm || !video01 || isProbing) return;
    if (previewAudioRef.current) previewAudioRef.current.pause();
    setIsPlayingBgmPreview(false);

    onStartEditing({
      projectName: projectName.trim() || cleanFileTitle(bgm.file.name) || 'Dự án Vibe',
      bgmFile: bgm.file,
      bgmDuration: Math.max(1, bgm.duration || 18),
      bgmPeaks: bgm.peaks,
      video01File: video01.file,
      video01Duration: Math.max(0.5, video01.duration || 15),
      video01Width: video01.width || 1080,
      video01Height: video01.height || 1920,
      video02File: video02 ? video02.file : null,
      video02Duration: video02
        ? Math.max(0.5, video02.duration || 10)
        : Math.max(0.5, video01.duration || 15),
      video02Width: video02 ? video02.width || 1080 : video01.width || 1080,
      video02Height: video02 ? video02.height || 1920 : video01.height || 1920,
      reuseVideo01AsVideo02: !video02 && reuseVideo01AsVideo02,
    });
  };

  // Sample 36 bars for the compact BGM slot preview
  const previewBars = bgm
    ? Array.from({ length: 36 }, (_, idx) => {
        const srcIdx = Math.floor((idx / 36) * bgm.peaks.length);
        return bgm.peaks[srcIdx] ?? 0.35;
      })
    : [];

  return (
    <div
      id="startup-media-picker"
      className="fixed inset-0 z-50 bg-[#090a0e]/95 backdrop-blur-md overflow-y-auto flex items-center justify-center p-3 sm:p-6"
    >
      <audio
        ref={previewAudioRef}
        src={bgm?.objectUrl || undefined}
        onEnded={() => setIsPlayingBgmPreview(false)}
        className="hidden"
      />

      <div className="w-full max-w-4xl rounded-2xl bg-studio-panel border border-studio-border/90 shadow-[0_24px_80px_rgba(0,0,0,0.65)] overflow-hidden my-auto">
        {/* Top Header */}
        <div className="px-5 sm:px-7 pt-5 sm:pt-6 pb-4 border-b border-studio-border/80 bg-gradient-to-b from-studio-surface/70 to-transparent">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-studio-cyan/15 border border-studio-cyan/40 flex items-center justify-center text-studio-cyan shrink-0 shadow-inner">
                <Film className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-base sm:text-lg font-bold text-white tracking-tight">
                  {mode === 'new-project'
                    ? 'Tạo dự án mới · Chọn media bắt đầu'
                    : 'Chọn Media để bắt đầu ghép ngay'}
                </h1>
                <p className="text-xs text-slate-400 mt-0.5">
                  Kéo thả hoặc nhấn chọn Nhạc nền & Video gốc. Timeline sẽ tự mở rộng theo độ dài file (+30s).
                </p>
              </div>
            </div>

            {/* Editable Project Title */}
            <div className="sm:w-56 shrink-0">
              <label
                htmlFor="startup-project-name"
                className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1"
              >
                Tên dự án
              </label>
              <input
                id="startup-project-name"
                type="text"
                value={projectName}
                onChange={(e) => {
                  setNameTouched(true);
                  setProjectName(e.target.value);
                }}
                placeholder="Nhập tên dự án..."
                className="w-full h-8 rounded-lg bg-studio-bg border border-studio-border focus:border-studio-cyan px-2.5 text-xs text-white focus:outline-none transition-colors"
              />
            </div>
          </div>
        </div>

        {/* 3 Drag & Drop Media Slots */}
        <div className="p-5 sm:p-7">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* SLOT 1: BGM AUDIO (REQUIRED) */}
            <div
              id="startup-slot-bgm"
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverSlot('bgm');
              }}
              onDragLeave={() => setDragOverSlot((curr) => (curr === 'bgm' ? null : curr))}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverSlot(null);
                const file = e.dataTransfer.files?.[0];
                if (file) handleSelectBgm(file);
              }}
              onClick={() => bgmInputRef.current?.click()}
              className={`group relative rounded-xl border-2 border-dashed p-4 flex flex-col justify-between min-h-[230px] cursor-pointer transition-all ${
                dragOverSlot === 'bgm'
                  ? 'border-studio-cyan bg-studio-cyan/10 scale-[1.01]'
                  : bgm
                    ? 'border-studio-cyan/70 bg-studio-surface/90 border-solid'
                    : 'border-studio-border hover:border-studio-cyan/60 bg-studio-bg/60 hover:bg-studio-surface/50'
              }`}
            >
              <input
                ref={bgmInputRef}
                type="file"
                accept="audio/*,video/mp4,video/quicktime,video/webm,.mp3,.wav,.m4a,.aac,.ogg,.flac,.mp4,.mov,.webm"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleSelectBgm(file);
                }}
                className="hidden"
              />

              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      bgm
                        ? 'bg-studio-cyan/20 text-studio-cyan'
                        : 'bg-studio-surface text-studio-cyan/80 group-hover:text-studio-cyan'
                    }`}
                  >
                    <Music className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-white">1. Nhạc nền (BGM)</div>
                    <div className="text-[10px] text-slate-400 font-mono">
                      .mp3 · .wav · .m4a · .mp4
                    </div>
                  </div>
                </div>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                    bgm
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                  }`}
                >
                  {bgm ? 'Đã chọn' : 'Bắt buộc'}
                </span>
              </div>

              {bgm ? (
                <div className="my-3 space-y-2.5">
                  {/* Audio Waveform & Preview Pill */}
                  <div className="rounded-lg bg-studio-bg/90 border border-studio-border p-2.5 space-y-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={toggleBgmPreviewPlay}
                        title={isPlayingBgmPreview ? 'Tạm dừng nghe thử' : 'Nghe thử nhạc nền'}
                        className="w-7 h-7 rounded-full bg-studio-cyan hover:bg-[#2ee5e6] text-slate-950 flex items-center justify-center shrink-0 transition-colors"
                      >
                        {isPlayingBgmPreview ? (
                          <Pause className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        )}
                      </button>

                      <div className="flex-1 h-7 flex items-end gap-[2px] overflow-hidden">
                        {previewBars.map((p, idx) => (
                          <div
                            key={idx}
                            style={{ height: `${Math.max(18, Math.round(p * 100))}%` }}
                            className={`flex-1 rounded-t-[1px] transition-colors ${
                              isPlayingBgmPreview ? 'bg-studio-cyan' : 'bg-studio-cyan/60'
                            }`}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono text-slate-400">
                      <span className="text-studio-cyan font-semibold truncate">
                        {bgm.loading
                          ? bgm.statusText || 'Đang xử lý...'
                          : formatShortDuration(bgm.duration)}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {!bgm.loading && bgm.extractedFromVideo && (
                          <span className="px-1 py-0.2 rounded bg-emerald-500/15 border border-emerald-500/30 text-[9px] font-sans font-semibold text-emerald-300">
                            Đã tách MP3
                          </span>
                        )}
                        <span>{formatFileSize(bgm.file.size)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {bgm.loading ? (
                        <Loader2 className="w-3.5 h-3.5 text-studio-cyan animate-spin shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      )}
                      <span className="text-[11px] font-medium text-slate-200 truncate">
                        {bgm.file.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        clearBgm();
                      }}
                      title="Xóa file"
                      className="p-1 rounded hover:bg-studio-elevated text-slate-400 hover:text-rose-400 shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="my-4 flex flex-col items-center justify-center text-center gap-2 py-4">
                  <div className="w-10 h-10 rounded-full bg-studio-surface border border-studio-border flex items-center justify-center text-slate-400 group-hover:text-studio-cyan group-hover:border-studio-cyan/50 transition-colors">
                    <Upload className="w-4 h-4" />
                  </div>
                  <div className="text-xs font-medium text-slate-200">
                    Kéo thả file nhạc vào đây
                  </div>
                  <div className="text-[11px] text-slate-400">hoặc nhấn để chọn từ máy</div>
                </div>
              )}

              {slotError.bgm ? (
                <div className="text-[11px] text-rose-400">{slotError.bgm}</div>
              ) : (
                <div className="text-[10px] text-slate-500">
                  {bgm
                    ? 'Nhấn vào thẻ để thay file khác'
                    : 'Hỗ trợ cả video .mp4 (tự tách MP3 nhẹ & tạo sóng âm)'}
                </div>
              )}
            </div>

            {/* SLOT 2: VIDEO 01 (REQUIRED) */}
            <div
              id="startup-slot-video01"
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverSlot('video01');
              }}
              onDragLeave={() => setDragOverSlot((curr) => (curr === 'video01' ? null : curr))}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverSlot(null);
                const file = e.dataTransfer.files?.[0];
                if (file) handleSelectVideo('video01', file);
              }}
              onClick={() => v1InputRef.current?.click()}
              className={`group relative rounded-xl border-2 border-dashed p-4 flex flex-col justify-between min-h-[230px] cursor-pointer transition-all ${
                dragOverSlot === 'video01'
                  ? 'border-blue-400 bg-blue-500/10 scale-[1.01]'
                  : video01
                    ? 'border-blue-400/70 bg-studio-surface/90 border-solid'
                    : 'border-studio-border hover:border-blue-400/60 bg-studio-bg/60 hover:bg-studio-surface/50'
              }`}
            >
              <input
                ref={v1InputRef}
                type="file"
                accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,video/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleSelectVideo('video01', file);
                }}
                className="hidden"
              />

              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      video01
                        ? 'bg-blue-500/20 text-blue-400'
                        : 'bg-studio-surface text-blue-400/80 group-hover:text-blue-400'
                    }`}
                  >
                    <Video className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-white">2. Video 01 (Nền)</div>
                    <div className="text-[10px] text-slate-400 font-mono">.mp4 · .mov · .webm</div>
                  </div>
                </div>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                    video01
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                  }`}
                >
                  {video01 ? 'Đã chọn' : 'Bắt buộc'}
                </span>
              </div>

              {video01 ? (
                <div className="my-3 space-y-2">
                  <div className="relative h-24 w-full rounded-lg bg-black border border-studio-border overflow-hidden flex items-center justify-center">
                    {video01.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={video01.thumbnailUrl}
                        alt="Video 01 preview"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <Loader2 className="w-5 h-5 text-blue-400 animate-spin" />
                    )}
                    <div className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-blue-300 border border-white/10">
                      {video01.width}×{video01.height}
                    </div>
                    <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white border border-white/10">
                      {video01.loading ? '...' : formatShortDuration(video01.duration)}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {video01.loading ? (
                        <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      )}
                      <span className="text-[11px] font-medium text-slate-200 truncate">
                        {video01.file.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        clearVideo('video01');
                      }}
                      title="Xóa file"
                      className="p-1 rounded hover:bg-studio-elevated text-slate-400 hover:text-rose-400 shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="my-4 flex flex-col items-center justify-center text-center gap-2 py-4">
                  <div className="w-10 h-10 rounded-full bg-studio-surface border border-studio-border flex items-center justify-center text-slate-400 group-hover:text-blue-400 group-hover:border-blue-400/50 transition-colors">
                    <Upload className="w-4 h-4" />
                  </div>
                  <div className="text-xs font-medium text-slate-200">
                    Kéo thả Video 01 vào đây
                  </div>
                  <div className="text-[11px] text-slate-400">Video nền chính của bài hát</div>
                </div>
              )}

              {slotError.video01 ? (
                <div className="text-[11px] text-rose-400">{slotError.video01}</div>
              ) : (
                <div className="text-[10px] text-slate-500">
                  {video01
                    ? `${formatFileSize(video01.file.size)} · Nhấn để thay file`
                    : 'Tự động căn giữa vùng cắt theo tỉ lệ khung'}
                </div>
              )}
            </div>

            {/* SLOT 3: VIDEO 02 (OPTIONAL 6.58:1 STRIP) */}
            <div
              id="startup-slot-video02"
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverSlot('video02');
              }}
              onDragLeave={() => setDragOverSlot((curr) => (curr === 'video02' ? null : curr))}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverSlot(null);
                const file = e.dataTransfer.files?.[0];
                if (file) handleSelectVideo('video02', file);
              }}
              onClick={() => v2InputRef.current?.click()}
              className={`group relative rounded-xl border-2 border-dashed p-4 flex flex-col justify-between min-h-[230px] cursor-pointer transition-all ${
                dragOverSlot === 'video02'
                  ? 'border-studio-spotify bg-studio-spotify/10 scale-[1.01]'
                  : video02
                    ? 'border-studio-spotify/70 bg-studio-surface/90 border-solid'
                    : 'border-studio-border hover:border-studio-spotify/60 bg-studio-bg/60 hover:bg-studio-surface/50'
              }`}
            >
              <input
                ref={v2InputRef}
                type="file"
                accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,video/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleSelectVideo('video02', file);
                }}
                className="hidden"
              />

              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      video02
                        ? 'bg-studio-spotify/20 text-studio-spotify'
                        : 'bg-studio-surface text-studio-spotify/80 group-hover:text-studio-spotify'
                    }`}
                  >
                    <Video className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-white">3. Video 02 (Hàng 2/5)</div>
                    <div className="text-[10px] text-slate-400 font-mono">.mp4 · .mov · .webm</div>
                  </div>
                </div>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                    video02
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-slate-700/60 text-slate-300 border border-slate-600/40'
                  }`}
                >
                  {video02 ? 'Đã chọn' : 'Tùy chọn'}
                </span>
              </div>

              {video02 ? (
                <div className="my-3 space-y-2">
                  <div className="relative h-24 w-full rounded-lg bg-black border border-studio-border overflow-hidden flex items-center justify-center">
                    {video02.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={video02.thumbnailUrl}
                        alt="Video 02 preview"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <Loader2 className="w-5 h-5 text-studio-spotify animate-spin" />
                    )}
                    <div className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-emerald-300 border border-white/10">
                      {video02.width}×{video02.height}
                    </div>
                    <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white border border-white/10">
                      {video02.loading ? '...' : formatShortDuration(video02.duration)}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {video02.loading ? (
                        <Loader2 className="w-3.5 h-3.5 text-studio-spotify animate-spin shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      )}
                      <span className="text-[11px] font-medium text-slate-200 truncate">
                        {video02.file.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        clearVideo('video02');
                      }}
                      title="Xóa file"
                      className="p-1 rounded hover:bg-studio-elevated text-slate-400 hover:text-rose-400 shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="my-3 flex flex-col items-center justify-center text-center gap-2 py-2.5">
                  <div className="w-10 h-10 rounded-full bg-studio-surface border border-studio-border flex items-center justify-center text-slate-400 group-hover:text-studio-spotify group-hover:border-studio-spotify/50 transition-colors">
                    <Upload className="w-4 h-4" />
                  </div>
                  <div className="text-xs font-medium text-slate-200">
                    Kéo thả Video 02 (nếu có)
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Có thể bỏ qua hoặc thêm sau trong Workspace
                  </div>
                </div>
              )}

              {slotError.video02 ? (
                <div className="text-[11px] text-rose-400">{slotError.video02}</div>
              ) : !video02 ? (
                <label
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center gap-2 pt-2 border-t border-studio-border/60 text-[11px] text-slate-300 cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    checked={reuseVideo01AsVideo02}
                    onChange={(e) => setReuseVideo01AsVideo02(e.target.checked)}
                    className="accent-studio-spotify w-3.5 h-3.5 rounded cursor-pointer"
                  />
                  <span>Tự dùng lại Video 01 nếu bỏ trống</span>
                </label>
              ) : (
                <div className="text-[10px] text-slate-500">
                  {formatFileSize(video02.file.size)} · Nhấn để thay file
                </div>
              )}
            </div>
          </div>

          {/* Primary CTA + Secondary Actions */}
          <div className="mt-6 flex flex-col items-center gap-3">
            <button
              id="startup-start-editing-btn"
              type="button"
              disabled={!canStart}
              onClick={handleConfirmStart}
              className="w-full sm:w-auto sm:min-w-[280px] h-11 px-7 rounded-xl bg-studio-cyan hover:bg-[#2ee5e6] disabled:bg-studio-surface disabled:text-slate-500 disabled:border disabled:border-studio-border text-slate-950 font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-studio-cyan/15 disabled:shadow-none transition-all"
            >
              {isProbing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang đọc thông tin media...</span>
                </>
              ) : (
                <>
                  <span>Bắt đầu ghép ngay</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            {!canStart && !isProbing && (
              <p className="text-[11px] text-slate-400">
                {!bgm && !video01
                  ? 'Chọn Nhạc nền (BGM) và Video 01 để bắt đầu'
                  : !bgm
                    ? 'Còn thiếu Nhạc nền (BGM Audio)'
                    : 'Còn thiếu Video 01 (Video nền)'}
              </p>
            )}

            {/* Subtle Secondary Actions */}
            <div className="pt-2 flex flex-wrap items-center justify-center gap-4 text-xs">
              {(hasSavedProjects || (mode === 'new-project' && savedProjectsCount > 0)) && (
                <button
                  id="startup-open-saved-btn"
                  type="button"
                  onClick={onOpenSavedProjects}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-studio-surface/80 hover:bg-studio-elevated border border-studio-border text-slate-200 hover:text-white transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-studio-cyan" />
                  <span>
                    Mở dự án đã lưu
                    {savedProjectsCount > 1 ? ` (${savedProjectsCount})` : ''}
                  </span>
                </button>
              )}

              <button
                id="startup-demo-sample-btn"
                type="button"
                onClick={onUseDemoSample}
                className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-studio-cyan underline-offset-4 hover:underline transition-colors"
              >
                <Sparkles className="w-3 h-3" />
                <span>Xem thử mẫu demo</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
