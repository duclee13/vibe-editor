'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crop,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  SkipBack,
  StepBack,
  StepForward,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ProjectConfig, getOutputDimensions } from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import {
  PreviewMediaSources,
  computePreviewCanvasSize,
  renderLiveCompositePreview,
} from '@/lib/canvas-preview';
import { formatTimecode } from '@/lib/audio-utils';
import { CropWorkspaceTarget } from '@/lib/studio-types';
import AppleSlider from './ui/AppleSlider';

export interface FullscreenController {
  toggle: () => void;
  enter: () => void;
  exit: () => void;
}

interface CenterPlayerProps {
  config: ProjectConfig;
  currentTime: number;
  programDuration: number;
  isPlaying: boolean;
  isMuted: boolean;
  isFullscreen: boolean;
  mediaFrameTick?: number;
  mediaSources: PreviewMediaSources;
  onFullscreenChange: (active: boolean) => void;
  onRegisterFullscreenController?: (controller: FullscreenController | null) => void;
  onTogglePlay: () => void;
  onToggleMute: () => void;
  onSeek: (time: number) => void;
  onStepFrame: (deltaFrames: number) => void;
  onOpenCropWorkspace: (target: CropWorkspaceTarget) => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

const HUD_AUTO_HIDE_MS = 2500;

export default function CenterPlayer({
  config,
  currentTime,
  programDuration,
  isPlaying,
  isMuted,
  isFullscreen,
  mediaFrameTick = 0,
  mediaSources,
  onFullscreenChange,
  onRegisterFullscreenController,
  onTogglePlay,
  onToggleMute,
  onSeek,
  onStepFrame,
  onOpenCropWorkspace,
  onUpdateConfig,
}: CenterPlayerProps) {
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrubTrackRef = useRef<HTMLDivElement | null>(null);

  const enteredNativeFullscreenRef = useRef<boolean>(false);
  const hudHideTimerRef = useRef<number | null>(null);
  const isScrubbingRef = useRef<boolean>(false);

  const [hudVisible, setHudVisible] = useState(true);
  const [isScrubbingFs, setIsScrubbingFs] = useState(false);
  const [fsViewport, setFsViewport] = useState<{ w: number; h: number; dpr: number }>({
    w: 1280,
    h: 720,
    dpr: 1,
  });

  const outputDims = getOutputDimensions(config.render);
  const outputRatio = outputDims.width / Math.max(1, outputDims.height);
  const normalPreviewSize = computePreviewCanvasSize(config, 920);

  const fullscreenDimensions = (() => {
    const vpW = Math.max(320, fsViewport.w);
    const vpH = Math.max(240, fsViewport.h);

    let cssW = vpW;
    let cssH = cssW / outputRatio;
    if (cssH > vpH) {
      cssH = vpH;
      cssW = cssH * outputRatio;
    }

    const dpr = Math.min(2, Math.max(1, fsViewport.dpr));
    const rawPxW = cssW * dpr;
    const rawPxH = cssH * dpr;
    const capScale = Math.min(1, 2160 / Math.max(rawPxW, rawPxH, 1));
    const pxW = Math.max(2, Math.round((rawPxW * capScale) / 2) * 2);
    const pxH = Math.max(2, Math.round((rawPxH * capScale) / 2) * 2);

    return {
      cssW: Math.round(cssW),
      cssH: Math.round(cssH),
      pxW,
      pxH,
    };
  })();

  const renderSize = isFullscreen
    ? { width: fullscreenDimensions.pxW, height: fullscreenDimensions.pxH }
    : normalPreviewSize;

  const clearHudTimer = useCallback(() => {
    if (hudHideTimerRef.current !== null) {
      window.clearTimeout(hudHideTimerRef.current);
      hudHideTimerRef.current = null;
    }
  }, []);

  const scheduleHudAutoHide = useCallback(() => {
    clearHudTimer();
    if (!isFullscreen || !isPlaying || isScrubbingRef.current) {
      setHudVisible(true);
      return;
    }
    hudHideTimerRef.current = window.setTimeout(() => {
      if (!isScrubbingRef.current) {
        setHudVisible(false);
      }
    }, HUD_AUTO_HIDE_MS);
  }, [clearHudTimer, isFullscreen, isPlaying]);

  const revealHud = useCallback(() => {
    setHudVisible(true);
    scheduleHudAutoHide();
  }, [scheduleHudAutoHide]);

  const enterFullscreen = useCallback(() => {
    if (typeof window !== 'undefined') {
      setFsViewport({
        w: window.innerWidth,
        h: window.innerHeight,
        dpr: window.devicePixelRatio || 1,
      });
    }
    setHudVisible(true);
    onFullscreenChange(true);

    const el = stageContainerRef.current as FullscreenElement | null;
    if (!el) return;
    try {
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (typeof req === 'function') {
        const maybePromise = req.call(el);
        if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
          (maybePromise as Promise<void>).catch(() => {});
        }
      }
    } catch {
      // Fallback fixed-viewport overlay handles fullscreen cleanly
    }
  }, [onFullscreenChange]);

  const exitFullscreen = useCallback(() => {
    clearHudTimer();
    setHudVisible(true);
    onFullscreenChange(false);

    const doc = document as FullscreenDocument;
    const activeNative = doc.fullscreenElement || doc.webkitFullscreenElement;
    if (activeNative) {
      try {
        const exitFn = doc.exitFullscreen || doc.webkitExitFullscreen;
        if (typeof exitFn === 'function') {
          const res = exitFn.call(doc);
          if (res && typeof (res as Promise<void>).catch === 'function') {
            (res as Promise<void>).catch(() => {});
          }
        }
      } catch {
        // ignore
      }
    }
    enteredNativeFullscreenRef.current = false;
  }, [clearHudTimer, onFullscreenChange]);

  const toggleFullscreen = useCallback(() => {
    if (isFullscreen) {
      exitFullscreen();
    } else {
      enterFullscreen();
    }
  }, [enterFullscreen, exitFullscreen, isFullscreen]);

  useEffect(() => {
    if (!onRegisterFullscreenController) return;
    onRegisterFullscreenController({
      toggle: toggleFullscreen,
      enter: enterFullscreen,
      exit: exitFullscreen,
    });
    return () => onRegisterFullscreenController(null);
  }, [enterFullscreen, exitFullscreen, onRegisterFullscreenController, toggleFullscreen]);

  useEffect(() => {
    const handleNativeFullscreenChange = () => {
      const doc = document as FullscreenDocument;
      const activeNative = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
      if (activeNative) {
        enteredNativeFullscreenRef.current = true;
        setFsViewport({
          w: window.innerWidth,
          h: window.innerHeight,
          dpr: window.devicePixelRatio || 1,
        });
      } else if (enteredNativeFullscreenRef.current) {
        enteredNativeFullscreenRef.current = false;
        onFullscreenChange(false);
      }
    };

    document.addEventListener('fullscreenchange', handleNativeFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleNativeFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleNativeFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleNativeFullscreenChange);
    };
  }, [onFullscreenChange]);

  useEffect(() => {
    if (!isFullscreen) return;
    const updateVp = () => {
      setFsViewport({
        w: window.innerWidth,
        h: window.innerHeight,
        dpr: window.devicePixelRatio || 1,
      });
    };
    updateVp();
    window.addEventListener('resize', updateVp);
    return () => window.removeEventListener('resize', updateVp);
  }, [isFullscreen]);

  useEffect(() => {
    if (!isFullscreen) {
      clearHudTimer();
      setHudVisible(true);
      return;
    }
    if (!isPlaying) {
      clearHudTimer();
      setHudVisible(true);
      return;
    }
    scheduleHudAutoHide();
    return () => clearHudTimer();
  }, [clearHudTimer, isFullscreen, isPlaying, scheduleHudAutoHide]);

  // Unified Live Composite Canvas Render (100% Mathematical Parity with 4K Skia Renderer)
  useEffect(() => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;

    if (canvas.width !== renderSize.width || canvas.height !== renderSize.height) {
      canvas.width = renderSize.width;
      canvas.height = renderSize.height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    renderLiveCompositePreview(
      ctx,
      renderSize.width,
      renderSize.height,
      currentTime,
      config,
      mediaSources
    );
  }, [
    config,
    currentTime,
    isFullscreen,
    isPlaying,
    mediaFrameTick,
    mediaSources,
    renderSize.height,
    renderSize.width,
  ]);

  const seekFromScrubClientX = useCallback(
    (clientX: number) => {
      const track = scrubTrackRef.current;
      if (!track) return;
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      onSeek(ratio * Math.max(0.1, programDuration));
    },
    [onSeek, programDuration]
  );

  useEffect(() => {
    if (!isScrubbingFs) return;
    const onMove = (e: PointerEvent) => {
      seekFromScrubClientX(e.clientX);
    };
    const onUp = () => {
      isScrubbingRef.current = false;
      setIsScrubbingFs(false);
      scheduleHudAutoHide();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [isScrubbingFs, scheduleHudAutoHide, seekFromScrubClientX]);

  const progressPct = clamp(
    (currentTime / Math.max(0.1, programDuration)) * 100,
    0,
    100
  );

  const ratioBadgeLabel =
    config.render.aspectRatioPreset === '780:576' ||
    config.render.aspectRatioPreset === '65:48'
      ? '145:108'
      : config.render.aspectRatioPreset === 'custom'
        ? `${config.render.customRatioWidth ?? 870}:${config.render.customRatioHeight ?? 648}`
        : config.render.aspectRatioPreset;

  return (
    <section
      id="studio-center-player"
      className="flex-1 min-w-0 bg-[#070709] flex flex-col justify-between overflow-hidden"
    >
      {/* Distraction-Free #070709 Preview Stage */}
      <div
        ref={stageContainerRef}
        id={isFullscreen ? 'studio-fullscreen-stage' : 'studio-preview-stage'}
        onPointerMove={() => {
          if (isFullscreen) revealHud();
        }}
        onPointerDown={() => {
          if (isFullscreen) revealHud();
        }}
        className={
          isFullscreen
            ? `fixed inset-0 z-[100] bg-black flex items-center justify-center overflow-hidden select-none ${
                isPlaying && !hudVisible ? 'cursor-none' : 'cursor-default'
              }`
            : 'flex-1 min-h-0 flex flex-col items-center justify-center p-2.5 sm:p-4 overflow-hidden relative'
        }
      >
        <div
          className={
            isFullscreen
              ? 'relative flex items-center justify-center w-full h-full'
              : 'relative inline-flex items-center justify-center max-w-full max-h-full min-h-0'
          }
        >
          <canvas
            id="studio-preview-canvas"
            ref={mainCanvasRef}
            style={
              isFullscreen
                ? {
                    width: `${fullscreenDimensions.cssW}px`,
                    height: `${fullscreenDimensions.cssH}px`,
                  }
                : undefined
            }
            onClick={() => {
              if (isFullscreen) {
                onTogglePlay();
                revealHud();
              }
            }}
            className={
              isFullscreen
                ? 'bg-black block shrink-0'
                : 'max-w-full max-h-[28vh] md:max-h-[calc(100vh-362px)] rounded-xl ring-1 ring-white/[0.09] shadow-[0_20px_60px_rgba(0,0,0,0.75)] bg-black object-contain'
            }
          />
        </div>

        {/* Fullscreen Auto-Hiding Frosted HUD */}
        {isFullscreen && (
          <>
            <div
              onClick={(e) => e.stopPropagation()}
              className={`absolute inset-x-0 top-0 z-20 px-4 sm:px-7 pt-4 pb-10 bg-gradient-to-b from-black/80 via-black/35 to-transparent flex items-center justify-between gap-3 transition-all duration-300 ${
                hudVisible
                  ? 'opacity-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 -translate-y-2 pointer-events-none'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-xs sm:text-sm font-semibold text-white truncate drop-shadow">
                  {config.projectName || 'Vibe Studio'}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10.5px] font-mono tabular-nums text-white/85 shrink-0 backdrop-blur-md">
                  {config.render.resolution.toUpperCase()} · {config.render.fps}fps
                </span>
              </div>

              <button
                id="fullscreen-top-exit-btn"
                type="button"
                onClick={exitFullscreen}
                title="Thoát toàn màn hình (Esc)"
                className="h-8 px-3.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 backdrop-blur-md transition-colors shrink-0"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Thoát (Esc)</span>
              </button>
            </div>

            <div
              id="fullscreen-playback-hud"
              onClick={(e) => e.stopPropagation()}
              onPointerEnter={() => {
                clearHudTimer();
                setHudVisible(true);
              }}
              onPointerLeave={() => {
                scheduleHudAutoHide();
              }}
              className={`absolute inset-x-0 bottom-0 z-20 px-4 sm:px-8 pb-5 sm:pb-7 pt-14 bg-gradient-to-t from-black/92 via-black/60 to-transparent transition-all duration-300 ${
                hudVisible
                  ? 'opacity-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 translate-y-3 pointer-events-none'
              }`}
            >
              <div className="max-w-4xl mx-auto space-y-3">
                <div
                  ref={scrubTrackRef}
                  id="fullscreen-scrub-bar"
                  role="slider"
                  aria-label="Thanh thời gian phát"
                  aria-valuemin={0}
                  aria-valuemax={Number(programDuration.toFixed(2))}
                  aria-valuenow={Number(currentTime.toFixed(2))}
                  tabIndex={0}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    isScrubbingRef.current = true;
                    setIsScrubbingFs(true);
                    clearHudTimer();
                    setHudVisible(true);
                    seekFromScrubClientX(e.clientX);
                  }}
                  className="group relative h-5 flex items-center cursor-pointer touch-none"
                >
                  <div className="w-full h-1 group-hover:h-1.5 rounded-full bg-white/25 overflow-hidden transition-all">
                    <div
                      style={{ width: `${progressPct}%` }}
                      className="h-full bg-[#0A84FF] rounded-full"
                    />
                  </div>
                  <div
                    style={{ left: `${progressPct}%` }}
                    className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white shadow-md transition-transform ${
                      isScrubbingFs ? 'scale-125' : 'scale-95 group-hover:scale-110'
                    }`}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                    <button
                      id="fullscreen-play-pause-btn"
                      type="button"
                      onClick={() => {
                        onTogglePlay();
                        revealHud();
                      }}
                      title="Phát / Tạm dừng (Space)"
                      className="w-10 h-10 rounded-full bg-white hover:bg-white/90 text-black flex items-center justify-center shadow-lg transition-colors shrink-0"
                    >
                      {isPlaying ? (
                        <Pause className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onSeek(0);
                        revealHud();
                      }}
                      title="Về đầu video"
                      className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors shrink-0"
                    >
                      <SkipBack className="w-3.5 h-3.5" />
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        id="fullscreen-mute-btn"
                        type="button"
                        onClick={() => {
                          onToggleMute();
                          revealHud();
                        }}
                        title={isMuted ? 'Bật âm thanh (M)' : 'Tắt tiếng (M)'}
                        className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors shrink-0"
                      >
                        {isMuted || config.bgm.volume <= 0.01 ? (
                          <VolumeX className="w-4 h-4 text-[#FF453A]" />
                        ) : config.bgm.volume < 0.5 ? (
                          <Volume1 className="w-4 h-4" />
                        ) : (
                          <Volume2 className="w-4 h-4" />
                        )}
                      </button>

                      <div className="hidden sm:block w-24">
                        <AppleSlider
                          ariaLabel="Âm lượng"
                          min={0}
                          max={2}
                          step={0.05}
                          defaultValue={1}
                          value={isMuted ? 0 : config.bgm.volume}
                          onChange={(v) => {
                            if (isMuted && v > 0) onToggleMute();
                            onUpdateConfig((prev) => ({
                              ...prev,
                              bgm: { ...prev.bgm, volume: v },
                            }));
                            revealHud();
                          }}
                        />
                      </div>
                    </div>

                    <div className="font-mono tabular-nums text-xs sm:text-sm text-white/95 whitespace-nowrap pl-1">
                      <span>{formatTimecode(currentTime)}</span>
                      <span className="text-white/40 mx-1">/</span>
                      <span className="text-white/60">{formatTimecode(programDuration)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="hidden md:inline text-[11px] text-white/45 font-mono">
                      Space: Phát/Dừng · F / Esc: Thoát
                    </span>
                    <button
                      id="fullscreen-exit-btn"
                      type="button"
                      onClick={exitFullscreen}
                      title="Thoát toàn màn hình (Esc)"
                      className="h-9 px-3.5 rounded-full bg-white/15 hover:bg-white/25 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 backdrop-blur-md transition-colors"
                    >
                      <Minimize2 className="w-3.5 h-3.5" />
                      <span>Thu nhỏ</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Minimal Docked Apple Transport Bar */}
      <div className="h-11 px-3 sm:px-4 bg-[#111114] border-t border-white/[0.08] flex items-center justify-between gap-2 shrink-0 select-none">
        {/* Left: Tabular Timecode + Aspect/Crop Pill */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div className="font-mono tabular-nums text-[12px] text-white/90 flex items-center gap-1 whitespace-nowrap">
            <span className="font-medium">{formatTimecode(currentTime)}</span>
            <span className="text-white/30 hidden sm:inline">/</span>
            <span className="text-white/50 hidden sm:inline">
              {formatTimecode(programDuration)}
            </span>
          </div>

          <button
            id="open-crop-viewport-btn"
            type="button"
            onClick={() => onOpenCropWorkspace('video01')}
            title="Căn khung cắt 145:108 & Dải nhạc Hàng 2/5"
            className="hidden sm:inline-flex h-6 px-2 rounded-full bg-white/[0.055] hover:bg-white/[0.1] border border-white/[0.07] text-[11px] font-mono tabular-nums text-white/75 hover:text-white items-center gap-1 transition-colors shrink-0"
          >
            <Crop className="w-3 h-3 text-[#0A84FF]" />
            <span>{ratioBadgeLabel}</span>
          </button>
        </div>

        {/* Center: Play / Pause & Frame Step Cluster */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            id="transport-jump-start"
            type="button"
            onClick={() => onSeek(0)}
            title="Về đầu video"
            className="w-7 h-7 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-white/70 hover:text-white transition-colors"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>

          <button
            id="transport-prev-frame"
            type="button"
            onClick={() => onStepFrame(-1)}
            title="Lùi 1 frame (←)"
            className="w-7 h-7 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-white/70 hover:text-white transition-colors"
          >
            <StepBack className="w-3.5 h-3.5" />
          </button>

          <button
            id="transport-play-pause"
            type="button"
            onClick={onTogglePlay}
            title="Phát / Tạm dừng (Space)"
            className="w-8 h-8 rounded-full bg-white hover:bg-white/90 active:scale-95 text-black flex items-center justify-center shadow-apple-sm transition-all mx-0.5"
          >
            {isPlaying ? (
              <Pause className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
            )}
          </button>

          <button
            id="transport-next-frame"
            type="button"
            onClick={() => onStepFrame(1)}
            title="Tiến 1 frame (→)"
            className="w-7 h-7 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-white/70 hover:text-white transition-colors"
          >
            <StepForward className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Right: GainNode Volume Slider (0–200%) + Fullscreen F */}
        <div className="flex items-center justify-end gap-2 min-w-0 flex-1">
          <div className="hidden md:flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleMute}
              title={
                isMuted
                  ? 'Bật âm thanh'
                  : `Âm lượng ${Math.round(config.bgm.volume * 100)}% (nhấp đúp thanh trượt để về 100%)`
              }
              className="w-7 h-7 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-white/70 hover:text-white transition-colors shrink-0"
            >
              {isMuted || config.bgm.volume <= 0.01 ? (
                <VolumeX className="w-3.5 h-3.5 text-[#FF453A]" />
              ) : config.bgm.volume < 0.5 ? (
                <Volume1 className="w-3.5 h-3.5" />
              ) : (
                <Volume2 className="w-3.5 h-3.5" />
              )}
            </button>
            <div className="w-20">
              <AppleSlider
                ariaLabel="Âm lượng nhạc nền"
                min={0}
                max={2}
                step={0.05}
                defaultValue={1}
                value={isMuted ? 0 : config.bgm.volume}
                onChange={(v) => {
                  if (isMuted && v > 0) onToggleMute();
                  onUpdateConfig((prev) => ({
                    ...prev,
                    bgm: { ...prev.bgm, volume: v },
                  }));
                }}
              />
            </div>
            <span className="text-[11px] font-mono tabular-nums text-white/45 w-9 text-right">
              {isMuted ? '0%' : `${Math.round(config.bgm.volume * 100)}%`}
            </span>
          </div>

          <button
            id="transport-fullscreen-btn"
            type="button"
            onClick={toggleFullscreen}
            title="Xem toàn màn hình (F)"
            aria-label="Xem toàn màn hình (F)"
            className="w-7 h-7 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.07] flex items-center justify-center text-white/80 hover:text-white transition-colors shrink-0"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </section>
  );
}
