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
import AppleSwitch from './ui/AppleSwitch';

export interface StartupMediaSelection {
  projectName: string;
  bgmFile: File;
  bgmOriginalFileName?: string;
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
  originalFileName: string;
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
        return canvas.toDataURL('image/jpeg', 0.82);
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
          bgm: 'Vui lòng chọn tệp âm thanh hoặc video (.mp3, .wav, .m4a, .mp4).',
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
        originalFileName: file.name,
        objectUrl: '',
        duration: 0,
        peaks: createFallbackPeaks(48),
        loading: true,
        statusText: 'Đang phân tích sóng âm...',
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
            originalFileName: file.name,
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
        [slot]: 'Vui lòng chọn tệp video (.mp4, .mov, .webm).',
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
    if (!audio || !bgm || bgm.loading) return;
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
      projectName: projectName.trim() || cleanFileTitle(bgm.originalFileName || bgm.file.name) || 'Dự án Vibe',
      bgmFile: bgm.file,
      bgmOriginalFileName: bgm.originalFileName || bgm.file.name,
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

  const previewBars = bgm
    ? Array.from({ length: 36 }, (_, idx) => {
        const srcIdx = Math.floor((idx / 36) * bgm.peaks.length);
        return bgm.peaks[srcIdx] ?? 0.35;
      })
    : [];

  return (
    <div
      id="startup-media-picker"
      className="fixed inset-0 z-50 bg-[#070709]/88 backdrop-blur-2xl animate-apple-backdrop overflow-y-auto flex items-center justify-center p-3 sm:p-6"
    >
      <audio
        ref={previewAudioRef}
        src={bgm?.objectUrl || undefined}
        onEnded={() => setIsPlayingBgmPreview(false)}
        className="hidden"
      />

      <div className="w-full max-w-[920px] rounded-[22px] apple-glass shadow-apple-sheet animate-apple-sheet overflow-hidden my-auto">
        {/* Spacious Apple Header */}
        <div className="px-6 sm:px-8 pt-6 sm:pt-7 pb-5 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-[12px] bg-gradient-to-b from-[#2094FF] to-[#0A84FF] shadow-[0_4px_14px_rgba(10,132,255,0.34),inset_0_1px_0_rgba(255,255,255,0.28)] flex items-center justify-center text-white shrink-0">
              <Film className="w-5 h-5" strokeWidth={1.85} />
            </div>
            <div>
              <h1 className="text-[17px] sm:text-[19px] font-semibold text-white tracking-[-0.022em]">
                {mode === 'new-project' ? 'Dự án mới' : 'Bắt đầu dựng video'}
              </h1>
              <p className="text-[12.5px] text-[rgba(235,235,245,0.60)] mt-0.5">
                Chọn Nhạc nền & Video gốc để căn khung 145:108 (tự gọt 1.58% lề cuộn phải).
              </p>
            </div>
          </div>

          <div className="sm:w-60 shrink-0">
            <label
              htmlFor="startup-project-name"
              className="block apple-section-label mb-1"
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
              className="w-full h-9 px-3 text-[13px] apple-input"
            />
          </div>
        </div>

        {/* 3 Clean Tactile Drop Zones */}
        <div className="p-6 sm:p-8">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* SLOT 1: BGM AUDIO (.mp3 / .wav / .m4a / .mp4) */}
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
              className={`group relative rounded-[16px] border p-4 flex flex-col justify-between min-h-[232px] cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-[transform,background-color,border-color] duration-150 ${
                dragOverSlot === 'bgm'
                  ? 'border-[#0A84FF] bg-[#0A84FF]/12 scale-[1.01]'
                  : bgm
                    ? 'border-white/[0.14] bg-[#1F1F24]/90'
                    : 'border-dashed border-white/[0.12] hover:border-white/[0.24] bg-[#16161A]/85 hover:bg-[#1F1F24]/75'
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
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-[9px] bg-[#0A84FF]/15 text-[#0A84FF] flex items-center justify-center shrink-0">
                    <Music className="w-4 h-4" strokeWidth={1.75} />
                  </div>
                  <div>
                    <div className="text-[13px] font-semibold tracking-[-0.015em] text-white">
                      Nhạc nền
                    </div>
                    <div className="text-[11px] text-[rgba(235,235,245,0.48)] font-mono">
                      .mp3 · .wav · .mp4
                    </div>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0 ${
                    bgm
                      ? 'bg-[#30D158]/15 text-[#30D158]'
                      : 'bg-white/[0.07] text-[rgba(235,235,245,0.60)]'
                  }`}
                >
                  {bgm ? 'Sẵn sàng' : 'Bắt buộc'}
                </span>
              </div>

              {bgm ? (
                <div className="my-3 space-y-2.5">
                  <div className="rounded-xl bg-[#111114]/90 border border-white/[0.07] p-3 space-y-2">
                    {bgm.loading ? (
                      <div className="space-y-2 py-1">
                        <div className="flex items-center gap-2 text-[11.5px] text-[#0A84FF]">
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          <span className="truncate">
                            {bgm.statusText || 'Đang xử lý âm thanh...'}
                          </span>
                        </div>
                        <div className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
                          <div className="h-full w-2/3 rounded-full bg-[#0A84FF] apple-progress-shimmer" />
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={toggleBgmPreviewPlay}
                          title={isPlayingBgmPreview ? 'Tạm dừng' : 'Nghe thử'}
                          className="w-7 h-7 rounded-full bg-[#0A84FF] hover:bg-[#2094FF] active:scale-[0.94] text-white flex items-center justify-center shrink-0 transition-[transform,background-color] duration-150"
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
                              className={`flex-1 rounded-full transition-colors ${
                                isPlayingBgmPreview ? 'bg-[#0A84FF]' : 'bg-[#0A84FF]/65'
                              }`}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-1.5 text-[11px] font-mono tabular-nums text-[rgba(235,235,245,0.52)]">
                      <span className="text-white/90">
                        {bgm.loading ? '••:••' : formatShortDuration(bgm.duration)}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {!bgm.loading && bgm.extractedFromVideo && (
                          <span className="px-1.5 py-[1px] rounded-full bg-[#30D158]/15 text-[10px] font-sans font-medium text-[#30D158]">
                            Đã tách MP3
                          </span>
                        )}
                        <span>{formatFileSize(bgm.file.size)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
                      <span className="text-[12px] text-white/85 truncate">
                        {bgm.file.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        clearBgm();
                      }}
                      title="Gỡ tệp"
                      className="p-1 rounded-md hover:bg-white/[0.08] text-white/45 hover:text-[#FF453A] shrink-0 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="my-4 flex flex-col items-center justify-center text-center gap-2 py-4">
                  <div className="w-10 h-10 rounded-full bg-[#1F1F24] border border-white/[0.08] shadow-apple-sm flex items-center justify-center text-white/60 group-hover:text-white group-hover:scale-105 transition-[transform,color] duration-150">
                    <Upload className="w-4 h-4" strokeWidth={1.75} />
                  </div>
                  <div className="text-[12.5px] font-medium text-white/90">
                    Thả tệp nhạc hoặc video .mp4
                  </div>
                  <div className="text-[11.5px] text-[rgba(235,235,245,0.48)]">
                    hoặc nhấn để chọn từ máy
                  </div>
                </div>
              )}

              {slotError.bgm ? (
                <div className="text-[11.5px] text-[#FF453A]">{slotError.bgm}</div>
              ) : (
                <div className="text-[11px] text-[rgba(235,235,245,0.44)]">
                  {bgm ? 'Nhấn để đổi tệp khác' : 'Tự động tách MP3 nhẹ nếu chọn video'}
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
              className={`group relative rounded-[16px] border p-4 flex flex-col justify-between min-h-[232px] cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-[transform,background-color,border-color] duration-150 ${
                dragOverSlot === 'video01'
                  ? 'border-[#0A84FF] bg-[#0A84FF]/12 scale-[1.01]'
                  : video01
                    ? 'border-white/[0.14] bg-[#1F1F24]/90'
                    : 'border-dashed border-white/[0.12] hover:border-white/[0.24] bg-[#16161A]/85 hover:bg-[#1F1F24]/75'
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
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-[9px] bg-[#0A84FF]/15 text-[#0A84FF] flex items-center justify-center shrink-0">
                    <Video className="w-4 h-4" strokeWidth={1.75} />
                  </div>
                  <div>
                    <div className="text-[13px] font-semibold tracking-[-0.015em] text-white">
                      Video 01 (Nền)
                    </div>
                    <div className="text-[11px] text-[rgba(235,235,245,0.48)] font-mono">
                      .mp4 · .mov · .webm
                    </div>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0 ${
                    video01
                      ? 'bg-[#30D158]/15 text-[#30D158]'
                      : 'bg-white/[0.07] text-[rgba(235,235,245,0.60)]'
                  }`}
                >
                  {video01 ? 'Sẵn sàng' : 'Bắt buộc'}
                </span>
              </div>

              {video01 ? (
                <div className="my-3 space-y-2.5">
                  <div className="relative h-24 w-full rounded-xl bg-black/75 border border-white/[0.08] overflow-hidden flex items-center justify-center">
                    {video01.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={video01.thumbnailUrl}
                        alt="Xem trước Video 01"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <Loader2 className="w-5 h-5 text-[#0A84FF] animate-spin" />
                    )}
                    <div className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-black/75 backdrop-blur-md text-[10px] font-mono tabular-nums text-white/85">
                      {video01.width}×{video01.height}
                    </div>
                    <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-black/75 backdrop-blur-md text-[10px] font-mono tabular-nums text-white/90">
                      {video01.loading ? '...' : formatShortDuration(video01.duration)}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
                      <span className="text-[12px] text-white/85 truncate">
                        {video01.file.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        clearVideo('video01');
                      }}
                      title="Gỡ tệp"
                      className="p-1 rounded-md hover:bg-white/[0.08] text-white/45 hover:text-[#FF453A] shrink-0 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="my-4 flex flex-col items-center justify-center text-center gap-2 py-4">
                  <div className="w-10 h-10 rounded-full bg-[#1F1F24] border border-white/[0.08] shadow-apple-sm flex items-center justify-center text-white/60 group-hover:text-white group-hover:scale-105 transition-[transform,color] duration-150">
                    <Upload className="w-4 h-4" strokeWidth={1.75} />
                  </div>
                  <div className="text-[12.5px] font-medium text-white/90">
                    Thả Video 01 vào đây
                  </div>
                  <div className="text-[11.5px] text-[rgba(235,235,245,0.48)]">
                    Bản quay màn hình danh sách nhạc
                  </div>
                </div>
              )}

              {slotError.video01 ? (
                <div className="text-[11.5px] text-[#FF453A]">{slotError.video01}</div>
              ) : (
                <div className="text-[11px] text-[rgba(235,235,245,0.44)] tabular-nums">
                  {video01
                    ? `${formatFileSize(video01.file.size)} · Nhấn để thay tệp`
                    : 'Tự động căn giữa khung 145:108'}
                </div>
              )}
            </div>

            {/* SLOT 3: VIDEO 02 (OPTIONAL ROW 2/5 STRIP) */}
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
              className={`group relative rounded-[16px] border p-4 flex flex-col justify-between min-h-[232px] cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-[transform,background-color,border-color] duration-150 ${
                dragOverSlot === 'video02'
                  ? 'border-[#30D158] bg-[#30D158]/12 scale-[1.01]'
                  : video02
                    ? 'border-white/[0.14] bg-[#1F1F24]/90'
                    : 'border-dashed border-white/[0.12] hover:border-white/[0.24] bg-[#16161A]/85 hover:bg-[#1F1F24]/75'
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
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-[9px] bg-[#30D158]/15 text-[#30D158] flex items-center justify-center shrink-0">
                    <Video className="w-4 h-4" strokeWidth={1.75} />
                  </div>
                  <div>
                    <div className="text-[13px] font-semibold tracking-[-0.015em] text-white">
                      Video 02 (Hàng 2/5)
                    </div>
                    <div className="text-[11px] text-[rgba(235,235,245,0.48)] font-mono">
                      .mp4 · .mov · .webm
                    </div>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0 ${
                    video02
                      ? 'bg-[#30D158]/15 text-[#30D158]'
                      : 'bg-white/[0.05] text-[rgba(235,235,245,0.48)]'
                  }`}
                >
                  {video02 ? 'Sẵn sàng' : 'Tùy chọn'}
                </span>
              </div>

              {video02 ? (
                <div className="my-3 space-y-2.5">
                  <div className="relative h-24 w-full rounded-xl bg-black/75 border border-white/[0.08] overflow-hidden flex items-center justify-center">
                    {video02.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={video02.thumbnailUrl}
                        alt="Xem trước Video 02"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <Loader2 className="w-5 h-5 text-[#30D158] animate-spin" />
                    )}
                    <div className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-black/75 backdrop-blur-md text-[10px] font-mono tabular-nums text-white/85">
                      {video02.width}×{video02.height}
                    </div>
                    <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-black/75 backdrop-blur-md text-[10px] font-mono tabular-nums text-white/90">
                      {video02.loading ? '...' : formatShortDuration(video02.duration)}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
                      <span className="text-[12px] text-white/85 truncate">
                        {video02.file.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        clearVideo('video02');
                      }}
                      title="Gỡ tệp"
                      className="p-1 rounded-md hover:bg-white/[0.08] text-white/45 hover:text-[#FF453A] shrink-0 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="my-3 flex flex-col items-center justify-center text-center gap-2 py-2.5">
                  <div className="w-10 h-10 rounded-full bg-[#1F1F24] border border-white/[0.08] shadow-apple-sm flex items-center justify-center text-white/60 group-hover:text-white group-hover:scale-105 transition-[transform,color] duration-150">
                    <Upload className="w-4 h-4" strokeWidth={1.75} />
                  </div>
                  <div className="text-[12.5px] font-medium text-white/90">
                    Thả Video 02 (nếu có)
                  </div>
                  <div className="text-[11.5px] text-[rgba(235,235,245,0.48)]">
                    Dải sóng nhạc rõ nét ở Hàng 2/5
                  </div>
                </div>
              )}

              {slotError.video02 ? (
                <div className="text-[11.5px] text-[#FF453A]">{slotError.video02}</div>
              ) : !video02 ? (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="pt-2.5 border-t border-white/[0.07] flex items-center justify-between gap-2"
                >
                  <span className="text-[11.5px] text-[rgba(235,235,245,0.68)]">
                    Dùng lại Video 01
                  </span>
                  <AppleSwitch
                    checked={reuseVideo01AsVideo02}
                    onChange={setReuseVideo01AsVideo02}
                    title="Tự động dùng Video 01 cho Hàng 2/5 nếu bỏ trống"
                  />
                </div>
              ) : (
                <div className="text-[11px] text-[rgba(235,235,245,0.44)] tabular-nums">
                  {formatFileSize(video02.file.size)} · Nhấn để thay tệp
                </div>
              )}
            </div>
          </div>

          {/* Primary CTA + Secondary Links */}
          <div className="mt-7 flex flex-col items-center gap-3.5">
            <button
              id="startup-start-editing-btn"
              type="button"
              disabled={!canStart}
              onClick={handleConfirmStart}
              className="w-full sm:w-auto sm:min-w-[284px] h-11 px-7 rounded-full bg-[#0A84FF] hover:bg-[#2094FF] active:bg-[#0070E0] active:scale-[0.98] disabled:bg-white/[0.06] disabled:text-white/30 disabled:pointer-events-none text-white font-semibold text-[14px] tracking-[-0.015em] flex items-center justify-center gap-2 shadow-[0_6px_22px_rgba(10,132,255,0.34),inset_0_1px_0_rgba(255,255,255,0.22)] disabled:shadow-none transition-[transform,background-color,box-shadow] duration-150"
            >
              {isProbing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang chuẩn bị media...</span>
                </>
              ) : (
                <>
                  <span>Tiếp tục chỉnh khung</span>
                  <ArrowRight className="w-4 h-4" strokeWidth={2} />
                </>
              )}
            </button>

            {!canStart && !isProbing && (
              <p className="text-[12px] text-[rgba(235,235,245,0.48)]">
                {!bgm && !video01
                  ? 'Chọn Nhạc nền và Video 01 để tiếp tục'
                  : !bgm
                    ? 'Vui lòng chọn thêm Nhạc nền'
                    : 'Vui lòng chọn thêm Video 01'}
              </p>
            )}

            <div className="pt-1 flex flex-wrap items-center justify-center gap-4 text-[12px]">
              {(hasSavedProjects || (mode === 'new-project' && savedProjectsCount > 0)) && (
                <button
                  id="startup-open-saved-btn"
                  type="button"
                  onClick={onOpenSavedProjects}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#1F1F24] hover:bg-[#28282F] active:scale-[0.975] border border-white/[0.08] shadow-apple-sm text-white/85 hover:text-white tabular-nums transition-[transform,background-color,color] duration-150"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[#0A84FF]" strokeWidth={1.75} />
                  <span>
                    Dự án đã lưu
                    {savedProjectsCount > 1 ? ` (${savedProjectsCount})` : ''}
                  </span>
                </button>
              )}

              <button
                id="startup-demo-sample-btn"
                type="button"
                onClick={onUseDemoSample}
                className="inline-flex items-center gap-1.5 text-[12px] text-[rgba(235,235,245,0.56)] hover:text-white transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#0A84FF]" strokeWidth={1.75} />
                <span>Mở bản mẫu Demo</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
