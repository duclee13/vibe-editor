'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LyricSegment,
  ProjectConfig,
  computeCenteredCropForRatio,
  createDefaultProjectConfig,
  getAspectRatioValue,
  getEffectiveBgmDuration,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import {
  createFallbackPeaks,
  createSyntheticDemoBgmWavBlob,
  extractAudioWaveform,
} from '@/lib/audio-utils';
import {
  LeftPanelTab,
  LoadedMediaStatus,
  SelectedTimelineItem,
  WorkflowStep,
} from '@/lib/studio-types';
import TopBar from './TopBar';
import LeftPanel from './LeftPanel';
import CenterPlayer from './CenterPlayer';
import RightInspector from './RightInspector';
import TimelinePanel from './TimelinePanel';
import LyricTapSyncModal from './LyricTapSyncModal';
import ExportModal from './ExportModal';

export default function VibeEditorStudio() {
  const [config, setConfig] = useState<ProjectConfig>(() => createDefaultProjectConfig());
  const [activeStep, setActiveStep] = useState<WorkflowStep>(1);
  const [leftTab, setLeftTab] = useState<LeftPanelTab>('media');
  const [selectedItem, setSelectedItem] = useState<SelectedTimelineItem>({
    kind: 'lyric',
    segmentId: 'seg-1',
  });

  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [pxPerSec, setPxPerSec] = useState<number>(52);
  const [directCropMode, setDirectCropMode] = useState<boolean>(false);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>(() =>
    createFallbackPeaks(220)
  );

  const [isTapSyncOpen, setIsTapSyncOpen] = useState<boolean>(false);
  const [isExportOpen, setIsExportOpen] = useState<boolean>(false);

  const [bgmUrl, setBgmUrl] = useState<string | null>(null);
  const [video01Url, setVideo01Url] = useState<string | null>(null);
  const [video02Url, setVideo02Url] = useState<string | null>(null);
  const [mediaStatus, setMediaStatus] = useState<LoadedMediaStatus>({
    bgmLoaded: false,
    video01Loaded: false,
    video02Loaded: false,
    isSyntheticDemo: true,
  });

  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const video01Ref = useRef<HTMLVideoElement | null>(null);
  const video02Ref = useRef<HTMLVideoElement | null>(null);
  const fitZoomHandlerRef = useRef<(() => void) | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameWallMsRef = useRef<number>(0);

  const totalDuration = useMemo(
    () => getEffectiveBgmDuration(config.bgm),
    [config.bgm]
  );

  const updateConfig = useCallback(
    (updater: (prev: ProjectConfig) => ProjectConfig) => {
      setConfig((prev) => updater(prev));
    },
    []
  );

  // Initialize built-in synthetic demo BGM WAV on mount so playback & Tap-Sync have real sound immediately
  useEffect(() => {
    const wavBlob = createSyntheticDemoBgmWavBlob(18);
    const url = URL.createObjectURL(wavBlob);
    setBgmUrl(url);
    void extractAudioWaveform(wavBlob, 220).then((res) => {
      setWaveformPeaks(res.peaks);
    });
    return () => {
      URL.revokeObjectURL(url);
    };
  }, []);

  // Sync video elements to a specific timeline timestamp
  const syncVideoElementsToTime = useCallback(
    (timelineTime: number, playing: boolean) => {
      const v1 = video01Ref.current;
      if (v1 && mediaStatus.video01Loaded && v1.readyState >= 1) {
        const v1MaxRaw = Math.max(0, config.video01.trimEnd - 0.02);
        const targetV1 = Math.min(
          v1MaxRaw,
          config.video01.trimStart + timelineTime * config.video01.speed
        );
        if (targetV1 >= v1MaxRaw - 0.03) {
          // Hold final frame (tpad=stop_mode=clone parity)
          if (!v1.paused) v1.pause();
          if (Math.abs(v1.currentTime - v1MaxRaw) > 0.04) {
            v1.currentTime = v1MaxRaw;
          }
        } else {
          v1.playbackRate = clamp(config.video01.speed, 0.25, 4);
          if (Math.abs(v1.currentTime - targetV1) > (playing ? 0.22 : 0.03)) {
            v1.currentTime = targetV1;
          }
          if (playing && v1.paused) {
            void v1.play().catch(() => {});
          } else if (!playing && !v1.paused) {
            v1.pause();
          }
        }
      }

      const v2 = video02Ref.current;
      if (v2 && mediaStatus.video02Loaded && v2.readyState >= 1) {
        const v2Dur = Math.max(0.2, v2.duration || config.video02.duration || 5);
        const startOff = clamp(config.activeBar.video2StartTime, 0, Math.max(0, v2Dur - 0.05));
        const activeElapsed = Math.max(0, timelineTime - config.activeBar.activateAt);
        const targetV2 = (startOff + activeElapsed * config.video02.speed) % v2Dur;

        v2.playbackRate = clamp(config.video02.speed, 0.25, 4);
        if (Math.abs(v2.currentTime - targetV2) > (playing ? 0.25 : 0.03)) {
          v2.currentTime = targetV2;
        }
        if (playing && timelineTime >= config.activeBar.activateAt - 0.1) {
          if (v2.paused) void v2.play().catch(() => {});
        } else if (!v2.paused) {
          v2.pause();
        }
      }
    },
    [
      config.activeBar.activateAt,
      config.activeBar.video2StartTime,
      config.video01.speed,
      config.video01.trimEnd,
      config.video01.trimStart,
      config.video02.duration,
      config.video02.speed,
      mediaStatus.video01Loaded,
      mediaStatus.video02Loaded,
    ]
  );

  const seekTo = useCallback(
    (time: number) => {
      const clamped = clamp(time, 0, totalDuration);
      setCurrentTime(clamped);

      const audio = bgmAudioRef.current;
      if (audio && bgmUrl) {
        const targetAudioSec = config.bgm.trimStart + clamped * config.bgm.speed;
        if (Number.isFinite(targetAudioSec)) {
          try {
            audio.currentTime = targetAudioSec;
          } catch {
            // ignore before metadata loaded
          }
        }
      }
      syncVideoElementsToTime(clamped, isPlaying);
    },
    [bgmUrl, config.bgm.speed, config.bgm.trimStart, isPlaying, syncVideoElementsToTime, totalDuration]
  );

  const pausePlayback = useCallback(() => {
    setIsPlaying(false);
    bgmAudioRef.current?.pause();
    video01Ref.current?.pause();
    video02Ref.current?.pause();
  }, []);

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      pausePlayback();
      return;
    }

    let startAt = currentTime;
    if (startAt >= totalDuration - 0.04) {
      startAt = 0;
      setCurrentTime(0);
    }

    const audio = bgmAudioRef.current;
    if (audio && bgmUrl) {
      audio.playbackRate = clamp(config.bgm.speed || 1, 0.25, 4);
      try {
        audio.currentTime = config.bgm.trimStart + startAt * config.bgm.speed;
      } catch {
        // ignore
      }
      void audio.play().catch(() => {});
    }

    syncVideoElementsToTime(startAt, true);
    lastFrameWallMsRef.current = performance.now();
    setIsPlaying(true);
  }, [
    bgmUrl,
    config.bgm.speed,
    config.bgm.trimStart,
    currentTime,
    isPlaying,
    pausePlayback,
    syncVideoElementsToTime,
    totalDuration,
  ]);

  // Real-time playback animation loop
  useEffect(() => {
    if (!isPlaying) return;

    const loop = (nowMs: number) => {
      const dtSec = Math.min(0.1, Math.max(0, (nowMs - lastFrameWallMsRef.current) / 1000));
      lastFrameWallMsRef.current = nowMs;

      const audio = bgmAudioRef.current;
      let nextTime: number;

      if (audio && !audio.paused && audio.readyState >= 2) {
        nextTime = Math.max(
          0,
          (audio.currentTime - config.bgm.trimStart) / Math.max(0.25, config.bgm.speed)
        );
        // Apply live BGM volume + fade-in / fade-out envelope
        let fadeGain = 1;
        if (config.bgm.fadeIn > 0.01 && nextTime < config.bgm.fadeIn) {
          fadeGain *= clamp(nextTime / config.bgm.fadeIn, 0, 1);
        }
        if (config.bgm.fadeOut > 0.01 && nextTime > totalDuration - config.bgm.fadeOut) {
          fadeGain *= clamp((totalDuration - nextTime) / config.bgm.fadeOut, 0, 1);
        }
        audio.volume = clamp(config.bgm.volume * fadeGain, 0, 1);
      } else {
        nextTime = currentTime + dtSec;
      }

      if (nextTime >= totalDuration) {
        setCurrentTime(totalDuration);
        pausePlayback();
        return;
      }

      setCurrentTime(nextTime);
      syncVideoElementsToTime(nextTime, true);
      rafIdRef.current = requestAnimationFrame(loop);
    };

    lastFrameWallMsRef.current = performance.now();
    rafIdRef.current = requestAnimationFrame(loop);
    return () => {
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
    };
  }, [
    config.bgm.fadeIn,
    config.bgm.fadeOut,
    config.bgm.speed,
    config.bgm.trimStart,
    config.bgm.volume,
    currentTime,
    isPlaying,
    pausePlayback,
    syncVideoElementsToTime,
    totalDuration,
  ]);

  const stepFrame = useCallback(
    (deltaFrames: number) => {
      pausePlayback();
      const frameDur = 1 / (config.render.fps || 60);
      seekTo(currentTime + deltaFrames * frameDur);
    },
    [config.render.fps, currentTime, pausePlayback, seekTo]
  );

  // Timeline Split & Trim actions (Ctrl/Cmd+B, Q, W)
  const handleSplitAtPlayhead = useCallback(() => {
    if (selectedItem.kind === 'video02') {
      updateConfig((prev) => ({
        ...prev,
        activeBar: {
          ...prev.activeBar,
          activateAt: Number(currentTime.toFixed(2)),
        },
      }));
      return;
    }

    // Split active lyric segment at playhead
    const targetSeg =
      selectedItem.kind === 'lyric'
        ? config.lyrics.find((s) => s.id === selectedItem.segmentId)
        : config.lyrics.find((s) => currentTime > s.startTime + 0.3 && currentTime < s.endTime - 0.3);

    if (
      !targetSeg ||
      currentTime <= targetSeg.startTime + 0.25 ||
      currentTime >= targetSeg.endTime - 0.25
    ) {
      return;
    }

    const splitPoint = Number(currentTime.toFixed(2));
    const rightId = `seg-${Date.now().toString(36)}`;
    const leftSeg: LyricSegment = {
      ...targetSeg,
      endTime: splitPoint,
    };
    const rightSeg: LyricSegment = {
      ...targetSeg,
      id: rightId,
      startTime: Number((splitPoint + 0.05).toFixed(2)),
      lines: targetSeg.lines.map((ln, idx) => ({
        ...ln,
        id: `${rightId}-l${idx + 1}`,
        manualStartTime: Number((splitPoint + 0.05 + idx * 0.8).toFixed(2)),
        words: ln.words.map((w) => ({ ...w, startTime: null })),
      })),
    };

    updateConfig((prev) => ({
      ...prev,
      lyrics: prev.lyrics
        .flatMap((s) => (s.id === targetSeg.id ? [leftSeg, rightSeg] : [s]))
        .sort((a, b) => a.startTime - b.startTime),
    }));
    setSelectedItem({ kind: 'lyric', segmentId: rightId });
  }, [config.lyrics, currentTime, selectedItem, updateConfig]);

  const handleTrimLeftAtPlayhead = useCallback(() => {
    const t = Number(currentTime.toFixed(2));
    if (selectedItem.kind === 'lyric') {
      updateConfig((prev) => ({
        ...prev,
        lyrics: prev.lyrics.map((s) =>
          s.id === selectedItem.segmentId && t < s.endTime - 0.25
            ? { ...s, startTime: t }
            : s
        ),
      }));
    } else if (selectedItem.kind === 'video02') {
      updateConfig((prev) => ({
        ...prev,
        activeBar: { ...prev.activeBar, activateAt: t },
      }));
    } else if (selectedItem.kind === 'video01') {
      updateConfig((prev) => {
        const nextStart = clamp(
          prev.video01.trimStart + t * prev.video01.speed,
          0,
          prev.video01.trimEnd - 0.3
        );
        return {
          ...prev,
          video01: { ...prev.video01, trimStart: Number(nextStart.toFixed(2)) },
        };
      });
    } else if (selectedItem.kind === 'bgm') {
      updateConfig((prev) => {
        const nextStart = clamp(
          prev.bgm.trimStart + t * prev.bgm.speed,
          0,
          prev.bgm.trimEnd - 0.5
        );
        return {
          ...prev,
          bgm: { ...prev.bgm, trimStart: Number(nextStart.toFixed(2)) },
        };
      });
      setCurrentTime(0);
    }
  }, [currentTime, selectedItem, updateConfig]);

  const handleTrimRightAtPlayhead = useCallback(() => {
    const t = Number(currentTime.toFixed(2));
    if (selectedItem.kind === 'lyric') {
      updateConfig((prev) => ({
        ...prev,
        lyrics: prev.lyrics.map((s) =>
          s.id === selectedItem.segmentId && t > s.startTime + 0.25
            ? { ...s, endTime: t }
            : s
        ),
      }));
    } else if (selectedItem.kind === 'video01') {
      updateConfig((prev) => {
        const nextEnd = clamp(
          prev.video01.trimStart + Math.max(0.3, t) * prev.video01.speed,
          prev.video01.trimStart + 0.3,
          prev.video01.duration
        );
        return {
          ...prev,
          video01: { ...prev.video01, trimEnd: Number(nextEnd.toFixed(2)) },
        };
      });
    } else if (selectedItem.kind === 'bgm') {
      updateConfig((prev) => {
        const nextEnd = clamp(
          prev.bgm.trimStart + Math.max(0.5, t) * prev.bgm.speed,
          prev.bgm.trimStart + 0.5,
          prev.bgm.duration
        );
        return {
          ...prev,
          bgm: { ...prev.bgm, trimEnd: Number(nextEnd.toFixed(2)) },
        };
      });
    }
  }, [currentTime, selectedItem, updateConfig]);

  // Global CapCut Keyboard Shortcuts
  useEffect(() => {
    if (isTapSyncOpen || isExportOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
        return;
      }
      if (e.code === 'ArrowLeft') {
        e.preventDefault();
        stepFrame(e.shiftKey ? -10 : -1);
        return;
      }
      if (e.code === 'ArrowRight') {
        e.preventDefault();
        stepFrame(e.shiftKey ? 10 : 1);
        return;
      }
      if (activeStep === 2 && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) {
        e.preventDefault();
        const delta = e.code === 'ArrowUp' ? -0.002 : 0.002;
        updateConfig((prev) => ({
          ...prev,
          activeBar: {
            ...prev.activeBar,
            yNormalized: Number(clamp(prev.activeBar.yNormalized + delta, 0, 0.85).toFixed(4)),
          },
        }));
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        handleSplitAtPlayhead();
        return;
      }
      if (!e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'q') {
        e.preventDefault();
        handleTrimLeftAtPlayhead();
        return;
      }
      if (!e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'w') {
        e.preventDefault();
        handleTrimRightAtPlayhead();
        return;
      }
      if (e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        fitZoomHandlerRef.current?.();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeStep,
    handleSplitAtPlayhead,
    handleTrimLeftAtPlayhead,
    handleTrimRightAtPlayhead,
    isExportOpen,
    isTapSyncOpen,
    stepFrame,
    togglePlay,
    updateConfig,
  ]);

  // Media file upload handlers
  const handleUploadBgm = async (file: File) => {
    pausePlayback();
    if (bgmUrl) URL.revokeObjectURL(bgmUrl);
    const nextUrl = URL.createObjectURL(file);
    setBgmUrl(nextUrl);

    const decoded = await extractAudioWaveform(file, 220);
    setWaveformPeaks(decoded.peaks);
    const dur = Number(Math.max(1, decoded.duration).toFixed(2));

    updateConfig((prev) => ({
      ...prev,
      bgm: {
        ...prev.bgm,
        fileName: file.name,
        duration: dur,
        trimStart: 0,
        trimEnd: dur,
      },
    }));
    setMediaStatus((s) => ({ ...s, bgmLoaded: true, isSyntheticDemo: false }));
    setSelectedItem({ kind: 'bgm' });
    setCurrentTime(0);
  };

  const handleUploadVideo01 = (file: File) => {
    pausePlayback();
    if (video01Url) URL.revokeObjectURL(video01Url);
    const nextUrl = URL.createObjectURL(file);
    setVideo01Url(nextUrl);

    const probeEl = document.createElement('video');
    probeEl.preload = 'metadata';
    probeEl.src = nextUrl;
    probeEl.onloadedmetadata = () => {
      const vw = probeEl.videoWidth || 1080;
      const vh = probeEl.videoHeight || 1920;
      const dur = Number(Math.max(0.5, probeEl.duration || 15).toFixed(2));

      updateConfig((prev) => {
        const ratio = getAspectRatioValue(prev.render);
        const centered = computeCenteredCropForRatio(vw, vh, ratio);
        const v2Sw = prev.video02.sourceWidth || vw;
        const v2Sh = prev.video02.sourceHeight || vh;
        return {
          ...prev,
          video01: {
            ...prev.video01,
            fileName: file.name,
            sourceWidth: vw,
            sourceHeight: vh,
            duration: dur,
            trimStart: 0,
            trimEnd: dur,
            crop: centered,
          },
          video02: {
            ...prev.video02,
            crop: {
              x: Math.round((centered.x * v2Sw) / vw),
              y: Math.round((centered.y * v2Sh) / vh),
              width: Math.round((centered.width * v2Sw) / vw),
              height: Math.round((centered.height * v2Sh) / vh),
            },
          },
          activeBar: { ...prev.activeBar, alignmentConfirmed: false },
        };
      });
      setMediaStatus((s) => ({ ...s, video01Loaded: true, isSyntheticDemo: false }));
      setSelectedItem({ kind: 'video01' });
    };
  };

  const handleUploadVideo02 = (file: File) => {
    pausePlayback();
    if (video02Url) URL.revokeObjectURL(video02Url);
    const nextUrl = URL.createObjectURL(file);
    setVideo02Url(nextUrl);

    const probeEl = document.createElement('video');
    probeEl.preload = 'metadata';
    probeEl.src = nextUrl;
    probeEl.onloadedmetadata = () => {
      const vw = probeEl.videoWidth || 1080;
      const vh = probeEl.videoHeight || 1920;
      const dur = Number(Math.max(0.5, probeEl.duration || 10).toFixed(2));

      updateConfig((prev) => {
        const sw1 = prev.video01.sourceWidth || vw;
        const sh1 = prev.video01.sourceHeight || vh;
        return {
          ...prev,
          video02: {
            ...prev.video02,
            fileName: file.name,
            sourceWidth: vw,
            sourceHeight: vh,
            duration: dur,
            trimStart: 0,
            trimEnd: dur,
            crop: {
              x: Math.round((prev.video01.crop.x * vw) / sw1),
              y: Math.round((prev.video01.crop.y * vh) / sh1),
              width: Math.round((prev.video01.crop.width * vw) / sw1),
              height: Math.round((prev.video01.crop.height * vh) / sh1),
            },
          },
          activeBar: {
            ...prev.activeBar,
            video2StartTime: 0,
            alignmentConfirmed: false,
          },
        };
      });
      setMediaStatus((s) => ({ ...s, video02Loaded: true, isSyntheticDemo: false }));
      setSelectedItem({ kind: 'video02' });
    };
  };

  const handleLoadSyntheticDemo = async () => {
    pausePlayback();
    const defaultCfg = createDefaultProjectConfig();
    setConfig(defaultCfg);
    if (video01Url) URL.revokeObjectURL(video01Url);
    if (video02Url) URL.revokeObjectURL(video02Url);
    setVideo01Url(null);
    setVideo02Url(null);

    if (bgmUrl) URL.revokeObjectURL(bgmUrl);
    const wavBlob = createSyntheticDemoBgmWavBlob(18);
    const nextBgmUrl = URL.createObjectURL(wavBlob);
    setBgmUrl(nextBgmUrl);
    const decoded = await extractAudioWaveform(wavBlob, 220);
    setWaveformPeaks(decoded.peaks);

    setMediaStatus({
      bgmLoaded: false,
      video01Loaded: false,
      video02Loaded: false,
      isSyntheticDemo: true,
    });
    setCurrentTime(4.35);
    setActiveStep(4);
  };

  const handleDownloadProjectJson = () => {
    const blob = new Blob([JSON.stringify(config, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'project.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportProjectJson = async (file: File) => {
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt) as ProjectConfig;
      if (parsed && parsed.version === '1.0.0') {
        pausePlayback();
        setConfig(parsed);
        setCurrentTime(0);
      } else {
        alert('File project.json không đúng chuẩn version 1.0.0.');
      }
    } catch {
      alert('Không thể đọc file project.json.');
    }
  };

  return (
    <div className="w-screen h-screen bg-studio-bg text-slate-100 flex flex-col overflow-hidden">
      {/* Hidden synchronized HTML5 Media Elements */}
      <audio ref={bgmAudioRef} src={bgmUrl ?? undefined} preload="auto" />
      <video
        ref={video01Ref}
        src={video01Url ?? undefined}
        muted
        playsInline
        preload="auto"
        className="hidden"
      />
      <video
        ref={video02Ref}
        src={video02Url ?? undefined}
        muted
        playsInline
        loop
        preload="auto"
        className="hidden"
      />

      {/* 1. Top Studio Navigation Bar */}
      <TopBar
        config={config}
        activeStep={activeStep}
        onStepChange={(step) => {
          setActiveStep(step);
          if (step !== 1) setDirectCropMode(false);
          if (step === 2 || step === 3) {
            pausePlayback();
            seekTo(config.activeBar.activateAt);
          }
          if (step === 4) {
            setLeftTab('lyrics');
          }
        }}
        onProjectNameChange={(projectName) =>
          updateConfig((prev) => ({ ...prev, projectName }))
        }
        onTemplateChange={(templateId) =>
          updateConfig((prev) => ({ ...prev, templateId }))
        }
        onOpenTapSync={() => {
          pausePlayback();
          setIsTapSyncOpen(true);
        }}
        onDownloadProjectJson={handleDownloadProjectJson}
        onImportProjectJson={(f) => void handleImportProjectJson(f)}
        onLoadSyntheticDemo={() => void handleLoadSyntheticDemo()}
        onOpenExportModal={() => {
          pausePlayback();
          setIsExportOpen(true);
        }}
      />

      {/* 2. Middle 3-Column Studio Workspace: Left Panel | Center Player | Right Inspector */}
      <main className="flex-1 min-h-0 flex overflow-hidden">
        <LeftPanel
          config={config}
          activeTab={leftTab}
          onTabChange={setLeftTab}
          mediaStatus={mediaStatus}
          selectedItem={selectedItem}
          currentTime={currentTime}
          onSelectItem={setSelectedItem}
          onSeek={seekTo}
          onUploadBgm={(f) => void handleUploadBgm(f)}
          onUploadVideo01={handleUploadVideo01}
          onUploadVideo02={handleUploadVideo02}
          onLoadSyntheticDemo={() => void handleLoadSyntheticDemo()}
          onOpenTapSync={() => {
            pausePlayback();
            setIsTapSyncOpen(true);
          }}
          onUpdateConfig={updateConfig}
        />

        <CenterPlayer
          config={config}
          activeStep={activeStep}
          currentTime={currentTime}
          totalDuration={totalDuration}
          isPlaying={isPlaying}
          directCropMode={directCropMode}
          onToggleDirectCropMode={() => setDirectCropMode((v) => !v)}
          mediaSources={{
            video01El: video01Ref.current,
            video02El: video02Ref.current,
            hasVideo01: mediaStatus.video01Loaded,
            hasVideo02: mediaStatus.video02Loaded,
          }}
          onTogglePlay={togglePlay}
          onSeek={seekTo}
          onStepFrame={stepFrame}
          onStepChange={setActiveStep}
          onUpdateConfig={updateConfig}
        />

        <RightInspector
          config={config}
          activeStep={activeStep}
          selectedItem={selectedItem}
          currentTime={currentTime}
          directCropMode={directCropMode}
          onToggleDirectCropMode={() => setDirectCropMode((v) => !v)}
          onStepChange={setActiveStep}
          onSelectItem={setSelectedItem}
          onOpenTapSync={() => {
            pausePlayback();
            setIsTapSyncOpen(true);
          }}
          onUpdateConfig={updateConfig}
        />
      </main>

      {/* 3. Bottom Multi-Track CapCut Timeline */}
      <TimelinePanel
        config={config}
        currentTime={currentTime}
        totalDuration={totalDuration}
        pxPerSec={pxPerSec}
        onPxPerSecChange={setPxPerSec}
        waveformPeaks={waveformPeaks}
        selectedItem={selectedItem}
        onSelectItem={setSelectedItem}
        onSeek={seekTo}
        onSplitAtPlayhead={handleSplitAtPlayhead}
        onTrimLeftAtPlayhead={handleTrimLeftAtPlayhead}
        onTrimRightAtPlayhead={handleTrimRightAtPlayhead}
        onRegisterFitZoomHandler={(fn) => {
          fitZoomHandlerRef.current = fn;
        }}
        onUpdateConfig={updateConfig}
      />

      {/* 4. Sub-Editor Modals */}
      <LyricTapSyncModal
        isOpen={isTapSyncOpen}
        config={config}
        bgmObjectUrl={bgmUrl}
        onClose={() => setIsTapSyncOpen(false)}
        onApplySegments={(segments) => {
          updateConfig((prev) => ({ ...prev, lyrics: segments }));
          if (segments[0]) {
            setSelectedItem({ kind: 'lyric', segmentId: segments[0].id });
          }
          setActiveStep(4);
          setLeftTab('lyrics');
        }}
      />

      <ExportModal
        isOpen={isExportOpen}
        config={config}
        onClose={() => setIsExportOpen(false)}
        onGoToStep={(s) => setActiveStep(s)}
        onDownloadProjectJson={handleDownloadProjectJson}
        onUpdateConfig={updateConfig}
      />
    </div>
  );
}
