'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftToLine,
  ArrowRightToLine,
  Maximize2,
  Music,
  Scissors,
  Type,
  Video,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ProjectConfig,
  getEffectiveBgmDuration,
  getEffectiveVideoDuration,
} from '../../../shared/schema';
import { clamp } from '../../../shared/easing';
import { SelectedTimelineItem } from '@/lib/studio-types';
import { formatTimecode } from '@/lib/audio-utils';

interface TimelinePanelProps {
  config: ProjectConfig;
  currentTime: number;
  totalDuration: number;
  pxPerSec: number;
  onPxPerSecChange: (px: number) => void;
  waveformPeaks: number[];
  selectedItem: SelectedTimelineItem;
  onSelectItem: (item: SelectedTimelineItem) => void;
  onSeek: (time: number) => void;
  onSplitAtPlayhead: () => void;
  onTrimLeftAtPlayhead: () => void;
  onTrimRightAtPlayhead: () => void;
  onRegisterFitZoomHandler?: (fn: () => void) => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

type DragAction =
  | { type: 'playhead' }
  | {
      type: 'lyric-move' | 'lyric-start' | 'lyric-end';
      segmentId: string;
      startClientX: number;
      origStart: number;
      origEnd: number;
    }
  | {
      type: 'v2-activate';
      startClientX: number;
      origActivateAt: number;
    }
  | {
      type: 'v1-end';
      startClientX: number;
      origTrimEnd: number;
    }
  | {
      type: 'bgm-end';
      startClientX: number;
      origTrimEnd: number;
    };

export default function TimelinePanel({
  config,
  currentTime,
  totalDuration,
  pxPerSec,
  onPxPerSecChange,
  waveformPeaks,
  selectedItem,
  onSelectItem,
  onSeek,
  onSplitAtPlayhead,
  onTrimLeftAtPlayhead,
  onTrimRightAtPlayhead,
  onRegisterFitZoomHandler,
  onUpdateConfig,
}: TimelinePanelProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const tracksAreaRef = useRef<HTMLDivElement | null>(null);
  const [dragAction, setDragAction] = useState<DragAction | null>(null);

  const fitTimelineToViewport = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const usableW = Math.max(240, el.clientWidth - 40);
    const ideal = clamp(Math.floor(usableW / Math.max(2, totalDuration)), 18, 220);
    onPxPerSecChange(ideal);
  }, [onPxPerSecChange, totalDuration]);

  useEffect(() => {
    if (onRegisterFitZoomHandler) {
      onRegisterFitZoomHandler(fitTimelineToViewport);
    }
  }, [fitTimelineToViewport, onRegisterFitZoomHandler]);

  const timelineDurationSpan = Math.max(totalDuration + 1.5, 6);
  const trackPixelWidth = Math.max(480, Math.round(timelineDurationSpan * pxPerSec));

  const clientXToTime = useCallback(
    (clientX: number): number => {
      const area = tracksAreaRef.current;
      if (!area) return 0;
      const rect = area.getBoundingClientRect();
      const x = clientX - rect.left;
      return clamp(x / pxPerSec, 0, totalDuration);
    },
    [pxPerSec, totalDuration]
  );

  // Unified pointer move / up handler for smooth playhead & clip edge trimming
  useEffect(() => {
    if (!dragAction) return;

    const handleMove = (e: PointerEvent) => {
      if (dragAction.type === 'playhead') {
        onSeek(clientXToTime(e.clientX));
        return;
      }

      const deltaSec = (e.clientX - dragAction.startClientX) / pxPerSec;

      if (
        dragAction.type === 'lyric-move' ||
        dragAction.type === 'lyric-start' ||
        dragAction.type === 'lyric-end'
      ) {
        onUpdateConfig((prev) => ({
          ...prev,
          lyrics: prev.lyrics.map((seg) => {
            if (seg.id !== dragAction.segmentId) return seg;
            if (dragAction.type === 'lyric-move') {
              const dur = dragAction.origEnd - dragAction.origStart;
              const newStart = clamp(
                Number((dragAction.origStart + deltaSec).toFixed(2)),
                0,
                Math.max(0, totalDuration - dur)
              );
              const shift = newStart - seg.startTime;
              return {
                ...seg,
                startTime: newStart,
                endTime: Number((newStart + dur).toFixed(2)),
                lines: seg.lines.map((ln) => ({
                  ...ln,
                  manualStartTime: Number(Math.max(0, ln.manualStartTime + shift).toFixed(2)),
                  words: ln.words.map((w) => ({
                    ...w,
                    startTime:
                      w.startTime !== null
                        ? Number(Math.max(0, w.startTime + shift).toFixed(2))
                        : null,
                  })),
                })),
              };
            }
            if (dragAction.type === 'lyric-start') {
              const newStart = clamp(
                Number((dragAction.origStart + deltaSec).toFixed(2)),
                0,
                dragAction.origEnd - 0.3
              );
              return { ...seg, startTime: newStart };
            }
            const newEnd = clamp(
              Number((dragAction.origEnd + deltaSec).toFixed(2)),
              dragAction.origStart + 0.3,
              totalDuration
            );
            return { ...seg, endTime: newEnd };
          }),
        }));
        return;
      }

      if (dragAction.type === 'v2-activate') {
        const nextAct = clamp(
          Number((dragAction.origActivateAt + deltaSec).toFixed(2)),
          0,
          Math.max(0.1, totalDuration - 0.2)
        );
        onUpdateConfig((prev) => ({
          ...prev,
          activeBar: { ...prev.activeBar, activateAt: nextAct },
        }));
        return;
      }

      if (dragAction.type === 'v1-end') {
        onUpdateConfig((prev) => {
          const nextTrimEnd = clamp(
            Number((dragAction.origTrimEnd + deltaSec * prev.video01.speed).toFixed(2)),
            prev.video01.trimStart + 0.3,
            prev.video01.duration
          );
          return {
            ...prev,
            video01: { ...prev.video01, trimEnd: nextTrimEnd },
          };
        });
        return;
      }

      if (dragAction.type === 'bgm-end') {
        onUpdateConfig((prev) => {
          const nextTrimEnd = clamp(
            Number((dragAction.origTrimEnd + deltaSec * prev.bgm.speed).toFixed(2)),
            prev.bgm.trimStart + 0.5,
            prev.bgm.duration
          );
          return {
            ...prev,
            bgm: { ...prev.bgm, trimEnd: nextTrimEnd },
          };
        });
      }
    };

    const handleUp = () => setDragAction(null);

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [clientXToTime, dragAction, onSeek, onUpdateConfig, pxPerSec, totalDuration]);

  // Adaptive ruler ticks
  const rulerTicks = useMemo(() => {
    const step = pxPerSec >= 110 ? 0.5 : pxPerSec >= 50 ? 1 : pxPerSec >= 25 ? 2 : 5;
    const list: Array<{ sec: number; major: boolean }> = [];
    const maxSec = Math.ceil(timelineDurationSpan);
    for (let t = 0; t <= maxSec; t += step) {
      const rounded = Number(t.toFixed(2));
      const major = step < 1 ? Math.abs(rounded % 1) < 1e-3 : true;
      list.push({ sec: rounded, major });
    }
    return list;
  }, [pxPerSec, timelineDurationSpan]);

  const v1EffDur = getEffectiveVideoDuration(config.video01);
  const bgmEffDur = getEffectiveBgmDuration(config.bgm);
  const playheadLeft = currentTime * pxPerSec;

  return (
    <section
      id="studio-timeline-panel"
      className="h-60 shrink-0 bg-studio-panel border-t border-studio-border flex flex-col select-none"
    >
      {/* Timeline Toolbar */}
      <div className="h-9 px-3 border-b border-studio-border bg-studio-bg/70 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5">
          <button
            id="timeline-split-btn"
            type="button"
            onClick={onSplitAtPlayhead}
            title="Cắt tại Playhead (Ctrl/Cmd + B)"
            className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-200 flex items-center gap-1"
          >
            <Scissors className="w-3 h-3 text-studio-cyan" />
            <span>Tách (Ctrl+B)</span>
          </button>

          <button
            id="timeline-trim-left-btn"
            type="button"
            onClick={onTrimLeftAtPlayhead}
            title="Cắt đầu clip tới Playhead (Phím Q)"
            className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-200 flex items-center gap-1"
          >
            <ArrowLeftToLine className="w-3 h-3" />
            <span>Cắt trái (Q)</span>
          </button>

          <button
            id="timeline-trim-right-btn"
            type="button"
            onClick={onTrimRightAtPlayhead}
            title="Cắt cuối clip tới Playhead (Phím W)"
            className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-200 flex items-center gap-1"
          >
            <ArrowRightToLine className="w-3 h-3" />
            <span>Cắt phải (W)</span>
          </button>

          <span className="hidden xl:inline text-[11px] text-slate-500 ml-2">
            Phím tắt: Space (Phát) · ←/→ (±1 frame) · Ctrl+B (Cắt) · Q/W (Trim) · Shift+Z (Fit)
          </span>
        </div>

        {/* Right: Zoom Controls */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onPxPerSecChange(clamp(Math.round(pxPerSec * 0.8), 16, 240))}
            title="Thu nhỏ Timeline"
            className="w-6 h-6 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border flex items-center justify-center text-slate-300"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>

          <input
            aria-label="Thanh phóng đại Timeline"
            type="range"
            min={16}
            max={240}
            value={pxPerSec}
            onChange={(e) => onPxPerSecChange(Number(e.target.value))}
            className="w-24 studio-slider"
          />

          <button
            type="button"
            onClick={() => onPxPerSecChange(clamp(Math.round(pxPerSec * 1.25), 16, 240))}
            title="Phóng to Timeline"
            className="w-6 h-6 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border flex items-center justify-center text-slate-300"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          <button
            id="timeline-fit-zoom-btn"
            type="button"
            onClick={fitTimelineToViewport}
            title="Thu vừa toàn bộ Timeline (Shift + Z)"
            className="h-6 px-2 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-200 flex items-center gap-1"
          >
            <Maximize2 className="w-3 h-3 text-studio-cyan" />
            <span>Fit (Shift+Z)</span>
          </button>
        </div>
      </div>

      {/* Multi-Track Body */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Fixed Track Headers */}
        <div className="w-36 shrink-0 bg-studio-panel border-r border-studio-border flex flex-col text-[11px]">
          <div className="h-6 border-b border-studio-border px-2.5 flex items-center text-[10px] font-mono text-slate-400">
            TIMELINE
          </div>
          <div
            onClick={() => {
              if (config.lyrics[0]) {
                onSelectItem({ kind: 'lyric', segmentId: config.lyrics[0].id });
              }
            }}
            className="h-10 border-b border-studio-border/60 px-2.5 flex items-center gap-1.5 text-rose-300 cursor-pointer hover:bg-studio-surface/50"
          >
            <Type className="w-3.5 h-3.5 text-studio-crimson shrink-0" />
            <span className="truncate font-medium">Lyrics (2 dòng)</span>
          </div>
          <div
            onClick={() => onSelectItem({ kind: 'video02' })}
            className="h-10 border-b border-studio-border/60 px-2.5 flex items-center gap-1.5 text-emerald-300 cursor-pointer hover:bg-studio-surface/50"
          >
            <Video className="w-3.5 h-3.5 text-studio-spotify shrink-0" />
            <span className="truncate font-medium">Video 02 (6.58:1)</span>
          </div>
          <div
            onClick={() => onSelectItem({ kind: 'video01' })}
            className="h-10 border-b border-studio-border/60 px-2.5 flex items-center gap-1.5 text-blue-300 cursor-pointer hover:bg-studio-surface/50"
          >
            <Video className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span className="truncate font-medium">Video 01 (Nền)</span>
          </div>
          <div
            onClick={() => onSelectItem({ kind: 'bgm' })}
            className="flex-1 px-2.5 flex items-center gap-1.5 text-studio-cyan cursor-pointer hover:bg-studio-surface/50"
          >
            <Music className="w-3.5 h-3.5 text-studio-cyan shrink-0" />
            <span className="truncate font-medium">BGM Audio</span>
          </div>
        </div>

        {/* Right Scrollable Tracks Canvas */}
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-x-auto overflow-y-hidden bg-[#12131a] relative"
        >
          <div
            ref={tracksAreaRef}
            style={{ width: `${trackPixelWidth}px` }}
            className="h-full relative flex flex-col"
          >
            {/* 1. Time Ruler */}
            <div
              onPointerDown={(e) => {
                onSeek(clientXToTime(e.clientX));
                setDragAction({ type: 'playhead' });
              }}
              className="h-6 border-b border-studio-border bg-studio-bg/90 relative cursor-ew-resize"
            >
              {rulerTicks.map((tick) => (
                <div
                  key={tick.sec}
                  style={{ left: `${tick.sec * pxPerSec}px` }}
                  className="absolute top-0 bottom-0 flex flex-col justify-end pointer-events-none"
                >
                  {tick.major && (
                    <span className="text-[9px] font-mono text-slate-400 pl-1 leading-none mb-0.5">
                      {formatTimecode(tick.sec).slice(0, 5)}
                    </span>
                  )}
                  <div
                    className={`w-px ${
                      tick.major ? 'h-2.5 bg-slate-500' : 'h-1.5 bg-slate-700'
                    }`}
                  />
                </div>
              ))}
            </div>

            {/* 2. Track 1: Lyrics Segments */}
            <div
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  onSeek(clientXToTime(e.clientX));
                }
              }}
              className="h-10 border-b border-studio-border/50 relative"
            >
              {config.lyrics.map((seg) => {
                const left = seg.startTime * pxPerSec;
                const width = Math.max(14, (seg.endTime - seg.startTime) * pxPerSec);
                const isSel =
                  selectedItem.kind === 'lyric' && selectedItem.segmentId === seg.id;

                return (
                  <div
                    key={seg.id}
                    style={{ left: `${left}px`, width: `${width}px` }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onSelectItem({ kind: 'lyric', segmentId: seg.id });
                      setDragAction({
                        type: 'lyric-move',
                        segmentId: seg.id,
                        startClientX: e.clientX,
                        origStart: seg.startTime,
                        origEnd: seg.endTime,
                      });
                    }}
                    className={`absolute top-1 bottom-1 rounded-md border px-2 flex items-center overflow-hidden cursor-grab active:cursor-grabbing ${
                      isSel
                        ? 'bg-rose-600/35 border-studio-cyan ring-1 ring-studio-cyan/50'
                        : 'bg-rose-900/40 border-rose-500/50 hover:border-rose-400'
                    }`}
                  >
                    {/* Left Trim Handle */}
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        onSelectItem({ kind: 'lyric', segmentId: seg.id });
                        setDragAction({
                          type: 'lyric-start',
                          segmentId: seg.id,
                          startClientX: e.clientX,
                          origStart: seg.startTime,
                          origEnd: seg.endTime,
                        });
                      }}
                      className="absolute left-0 top-0 bottom-0 w-2 bg-rose-400/50 hover:bg-studio-cyan cursor-ew-resize"
                    />
                    <span className="text-[10px] font-medium text-rose-100 truncate pointer-events-none">
                      {seg.lines.map((l) => l.text).join(' / ')}
                    </span>
                    {/* Right Trim Handle */}
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        onSelectItem({ kind: 'lyric', segmentId: seg.id });
                        setDragAction({
                          type: 'lyric-end',
                          segmentId: seg.id,
                          startClientX: e.clientX,
                          origStart: seg.startTime,
                          origEnd: seg.endTime,
                        });
                      }}
                      className="absolute right-0 top-0 bottom-0 w-2 bg-rose-400/50 hover:bg-studio-cyan cursor-ew-resize"
                    />
                  </div>
                );
              })}
            </div>

            {/* 3. Track 2: Video 02 Active Bar (starts at activateAt) */}
            <div
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  onSeek(clientXToTime(e.clientX));
                }
              }}
              className="h-10 border-b border-studio-border/50 relative"
            >
              <div
                style={{
                  left: `${config.activeBar.activateAt * pxPerSec}px`,
                  width: `${Math.max(
                    16,
                    (totalDuration - config.activeBar.activateAt) * pxPerSec
                  )}px`,
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onSelectItem({ kind: 'video02' });
                }}
                className={`absolute top-1 bottom-1 rounded-md border px-2.5 flex items-center justify-between overflow-hidden ${
                  selectedItem.kind === 'video02'
                    ? 'bg-emerald-600/35 border-studio-cyan ring-1 ring-studio-cyan/50'
                    : 'bg-emerald-900/35 border-studio-spotify/60 hover:border-studio-spotify'
                }`}
              >
                {/* Left drag handle adjusts activateAt */}
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectItem({ kind: 'video02' });
                    setDragAction({
                      type: 'v2-activate',
                      startClientX: e.clientX,
                      origActivateAt: config.activeBar.activateAt,
                    });
                  }}
                  title="Kéo cạnh trái để đổi mốc bung Blur & Video 02"
                  className="absolute left-0 top-0 bottom-0 w-2.5 bg-studio-spotify/70 hover:bg-studio-cyan cursor-ew-resize"
                />
                <span className="text-[10px] font-medium text-emerald-100 truncate pointer-events-none pl-1">
                  Thanh 6.58:1 ({config.video02.fileName}) + Blur σ={config.activeBar.blurStrength}
                </span>
                <span className="text-[9px] font-mono text-emerald-300 pointer-events-none">
                  từ {config.activeBar.activateAt.toFixed(2)}s
                </span>
              </div>
            </div>

            {/* 4. Track 3: Video 01 Base + Optional Clone Pad */}
            <div
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  onSeek(clientXToTime(e.clientX));
                }
              }}
              className="h-10 border-b border-studio-border/50 relative"
            >
              <div
                style={{
                  left: '0px',
                  width: `${Math.min(v1EffDur, totalDuration) * pxPerSec}px`,
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onSelectItem({ kind: 'video01' });
                }}
                className={`absolute top-1 bottom-1 rounded-md border px-2 flex items-center justify-between overflow-hidden ${
                  selectedItem.kind === 'video01'
                    ? 'bg-blue-600/35 border-studio-cyan ring-1 ring-studio-cyan/50'
                    : 'bg-blue-900/35 border-blue-500/50 hover:border-blue-400'
                }`}
              >
                <span className="text-[10px] font-medium text-blue-100 truncate pointer-events-none">
                  {config.video01.fileName} ({config.video01.speed.toFixed(2)}x ·{' '}
                  {config.render.aspectRatioPreset})
                </span>
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectItem({ kind: 'video01' });
                    setDragAction({
                      type: 'v1-end',
                      startClientX: e.clientX,
                      origTrimEnd: config.video01.trimEnd,
                    });
                  }}
                  className="absolute right-0 top-0 bottom-0 w-2 bg-blue-400/60 hover:bg-studio-cyan cursor-ew-resize"
                />
              </div>

              {v1EffDur < totalDuration - 0.05 && (
                <div
                  style={{
                    left: `${v1EffDur * pxPerSec}px`,
                    width: `${(totalDuration - v1EffDur) * pxPerSec}px`,
                  }}
                  className="absolute top-1.5 bottom-1.5 rounded-r border border-dashed border-blue-400/40 bg-blue-950/20 px-2 flex items-center overflow-hidden pointer-events-none"
                >
                  <span className="text-[9px] font-mono text-blue-300/75 truncate">
                    Giữ khung cuối (tpad=clone)
                  </span>
                </div>
              )}
            </div>

            {/* 5. Track 4: BGM Audio Waveform */}
            <div
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  onSeek(clientXToTime(e.clientX));
                }
              }}
              className="flex-1 relative min-h-[44px]"
            >
              <div
                style={{
                  left: '0px',
                  width: `${Math.max(20, bgmEffDur * pxPerSec)}px`,
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onSelectItem({ kind: 'bgm' });
                }}
                className={`absolute top-1 bottom-1 rounded-md border px-2 flex flex-col justify-between overflow-hidden ${
                  selectedItem.kind === 'bgm'
                    ? 'bg-cyan-900/35 border-studio-cyan ring-1 ring-studio-cyan/50'
                    : 'bg-cyan-950/40 border-studio-cyan/40 hover:border-studio-cyan/80'
                }`}
              >
                <div className="flex items-center justify-between text-[9px] text-cyan-200/90 z-10 pointer-events-none pt-0.5">
                  <span className="truncate font-medium">
                    {config.bgm.fileName} ({Math.round(config.bgm.volume * 100)}%)
                  </span>
                  <span className="font-mono">{bgmEffDur.toFixed(2)}s</span>
                </div>

                {/* Live Audio Waveform Bars */}
                <div className="h-6 w-full flex items-end gap-[1.5px] pb-0.5 pointer-events-none">
                  {waveformPeaks.map((peak, idx) => (
                    <div
                      key={idx}
                      style={{ height: `${Math.round(peak * 100)}%` }}
                      className="flex-1 min-w-[1px] bg-studio-cyan/70 rounded-t-[1px]"
                    />
                  ))}
                </div>

                {/* Right trim handle for BGM */}
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectItem({ kind: 'bgm' });
                    setDragAction({
                      type: 'bgm-end',
                      startClientX: e.clientX,
                      origTrimEnd: config.bgm.trimEnd,
                    });
                  }}
                  className="absolute right-0 top-0 bottom-0 w-2 bg-studio-cyan/70 hover:bg-white cursor-ew-resize z-20"
                />
              </div>
            </div>

            {/* Playhead Cursor spanning entire height */}
            <div
              style={{ left: `${playheadLeft}px` }}
              onPointerDown={(e) => {
                e.stopPropagation();
                setDragAction({ type: 'playhead' });
              }}
              className="absolute top-0 bottom-0 w-4 -ml-2 cursor-ew-resize z-30 flex flex-col items-center group"
            >
              <div className="w-3 h-3 bg-white rotate-45 -mt-1.5 rounded-[2px] border border-slate-900 shadow group-hover:bg-studio-cyan transition-colors" />
              <div className="w-[1.5px] flex-1 bg-white group-hover:bg-studio-cyan shadow-[0_0_6px_rgba(255,255,255,0.8)]" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
