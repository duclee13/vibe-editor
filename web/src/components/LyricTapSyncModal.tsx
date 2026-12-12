'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  FileDown,
  FileUp,
  Mic2,
  Pause,
  Play,
  RotateCcw,
  Undo2,
  X,
} from 'lucide-react';
import {
  LyricSegment,
  ProjectConfig,
  RevealMode,
  tokenizeWords,
} from '../../../shared/schema';
import { formatTimecode } from '@/lib/audio-utils';

interface LyricTapSyncModalProps {
  isOpen: boolean;
  config: ProjectConfig;
  bgmObjectUrl: string | null;
  onClose: () => void;
  onApplySegments: (segments: LyricSegment[]) => void;
}

interface ParsedDraftSegment {
  lines: Array<{
    text: string;
    words: string[];
  }>;
}

function segmentsToRawText(segments: LyricSegment[]): string {
  return segments
    .map((seg) => seg.lines.map((l) => l.text).join('\n'))
    .join('\n\n');
}

function parseRawLyricsToDraft(rawText: string): ParsedDraftSegment[] {
  const blocks = rawText
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  const result: ParsedDraftSegment[] = [];
  for (const block of blocks) {
    const rawLines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    // Group every 2 lines into a segment if user pasted >2 lines in a single block
    for (let i = 0; i < rawLines.length; i += 2) {
      const slice = rawLines.slice(i, i + 2);
      result.push({
        lines: slice.map((lineText) => ({
          text: lineText,
          words: tokenizeWords(lineText),
        })),
      });
    }
  }
  return result;
}

interface TapUnit {
  segIdx: number;
  lineIdx: number;
  wordIdx: number | null; // null when mode === 'line-by-line'
  label: string;
}

export default function LyricTapSyncModal({
  isOpen,
  config,
  bgmObjectUrl,
  onClose,
  onApplySegments,
}: LyricTapSyncModalProps) {
  const [rawText, setRawText] = useState<string>(() => segmentsToRawText(config.lyrics));
  const [tapMode, setTapMode] = useState<RevealMode>('word-by-word');
  const [timestamps, setTimestamps] = useState<Array<number | null>>([]);
  const [cursorIdx, setCursorIdx] = useState<number>(0);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [audioTime, setAudioTime] = useState(0);
  const [startFromActivateAt, setStartFromActivateAt] = useState(true);

  const modalAudioRef = useRef<HTMLAudioElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const rafRef = useRef<number | null>(null);

  const draftSegments = useMemo(() => parseRawLyricsToDraft(rawText), [rawText]);

  const tapUnits: TapUnit[] = useMemo(() => {
    const units: TapUnit[] = [];
    draftSegments.forEach((seg, sIdx) => {
      seg.lines.forEach((ln, lIdx) => {
        if (tapMode === 'line-by-line') {
          units.push({
            segIdx: sIdx,
            lineIdx: lIdx,
            wordIdx: null,
            label: ln.text,
          });
        } else {
          ln.words.forEach((w, wIdx) => {
            units.push({
              segIdx: sIdx,
              lineIdx: lIdx,
              wordIdx: wIdx,
              label: w,
            });
          });
        }
      });
    });
    return units;
  }, [draftSegments, tapMode]);

  // Keep timestamps array length aligned with tapUnits
  useEffect(() => {
    setTimestamps((prev) => {
      const next = new Array<number | null>(tapUnits.length).fill(null);
      for (let i = 0; i < Math.min(prev.length, next.length); i++) {
        next[i] = prev[i];
      }
      return next;
    });
    setCursorIdx((prev) => Math.min(prev, Math.max(0, tapUnits.length)));
  }, [tapUnits.length]);

  // Reset draft from latest project lyrics whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    setRawText(segmentsToRawText(config.lyrics));
    // Pre-populate timestamps if existing lyrics match word-by-word
    const initial: Array<number | null> = [];
    config.lyrics.forEach((seg) => {
      seg.lines.forEach((ln) => {
        if (tapMode === 'line-by-line') {
          initial.push(ln.words[0]?.startTime ?? ln.manualStartTime ?? null);
        } else {
          ln.words.forEach((w) => initial.push(w.startTime));
        }
      });
    });
    setTimestamps(initial);
    const firstNull = initial.findIndex((v) => v === null);
    setCursorIdx(firstNull === -1 ? initial.length : firstNull);
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Smooth RAF clock for modal audio
  useEffect(() => {
    if (!isOpen || !isAudioPlaying) return;
    const tick = () => {
      const el = modalAudioRef.current;
      if (el) {
        const timelineSec = Math.max(
          0,
          (el.currentTime - config.bgm.trimStart) / Math.max(0.25, config.bgm.speed)
        );
        setAudioTime(timelineSec);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [config.bgm.speed, config.bgm.trimStart, isAudioPlaying, isOpen]);

  const toggleModalAudio = useCallback(() => {
    const el = modalAudioRef.current;
    if (!el) return;
    if (isAudioPlaying) {
      el.pause();
      setIsAudioPlaying(false);
    } else {
      el.playbackRate = Math.max(0.25, Math.min(4, config.bgm.speed || 1));
      el.volume = Math.max(0, Math.min(1, config.bgm.volume || 1));
      if (el.currentTime <= config.bgm.trimStart + 0.05 && startFromActivateAt) {
        const targetTimeline = Math.max(0, config.activeBar.activateAt - 0.8);
        el.currentTime = config.bgm.trimStart + targetTimeline * config.bgm.speed;
      }
      void el.play().then(() => setIsAudioPlaying(true)).catch(() => {});
    }
  }, [
    config.activeBar.activateAt,
    config.bgm.speed,
    config.bgm.trimStart,
    config.bgm.volume,
    isAudioPlaying,
    startFromActivateAt,
  ]);

  const handleTapBeat = useCallback(() => {
    if (cursorIdx >= tapUnits.length) return;
    const el = modalAudioRef.current;
    const stamped = el
      ? Math.max(
          0,
          (el.currentTime - config.bgm.trimStart) / Math.max(0.25, config.bgm.speed)
        )
      : audioTime;
    const rounded = Number(stamped.toFixed(2));

    setTimestamps((prev) => {
      const next = [...prev];
      next[cursorIdx] = rounded;
      return next;
    });
    setCursorIdx((c) => Math.min(tapUnits.length, c + 1));
  }, [audioTime, config.bgm.speed, config.bgm.trimStart, cursorIdx, tapUnits.length]);

  const handleUndoBeat = useCallback(() => {
    setCursorIdx((c) => {
      const prevIdx = Math.max(0, c - 1);
      setTimestamps((arr) => {
        const copy = [...arr];
        copy[prevIdx] = null;
        return copy;
      });
      return prevIdx;
    });
  }, []);

  const handleResetAllTaps = () => {
    setTimestamps(new Array<number | null>(tapUnits.length).fill(null));
    setCursorIdx(0);
    const el = modalAudioRef.current;
    if (el) {
      el.pause();
      const targetTimeline = startFromActivateAt
        ? Math.max(0, config.activeBar.activateAt - 0.8)
        : 0;
      el.currentTime = config.bgm.trimStart + targetTimeline * config.bgm.speed;
      setAudioTime(targetTimeline);
    }
    setIsAudioPlaying(false);
  };

  // Keyboard listener inside modal: Space = Tap beat (when not typing in textarea/input), Backspace = Undo 1 beat
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'textarea' || tag === 'input' || tag === 'select') return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (!isAudioPlaying) {
          toggleModalAudio();
        } else {
          handleTapBeat();
        }
      } else if (e.code === 'Backspace') {
        e.preventDefault();
        handleUndoBeat();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTapBeat, handleUndoBeat, isAudioPlaying, isOpen, toggleModalAudio]);

  const buildOutputSegments = (): LyricSegment[] => {
    // Map unit timestamps back into structured LyricSegment[]
    let unitPointer = 0;
    const segUnitTimes: Array<Array<Array<number | null>>> = draftSegments.map((seg) =>
      seg.lines.map((ln) => {
        if (tapMode === 'line-by-line') {
          const lineStamp = timestamps[unitPointer++] ?? null;
          return [lineStamp];
        }
        return ln.words.map(() => timestamps[unitPointer++] ?? null);
      })
    );

    const built: LyricSegment[] = draftSegments.map((draftSeg, sIdx) => {
      const prevSeg = config.lyrics[sIdx];
      const fallbackStart = Number(
        (config.activeBar.activateAt + 0.5 + sIdx * 4.2).toFixed(2)
      );

      const lines = draftSeg.lines.map((ln, lIdx) => {
        const prevLine = prevSeg?.lines[lIdx];
        const stamps = segUnitTimes[sIdx][lIdx];

        if (tapMode === 'line-by-line') {
          const lineStart =
            stamps[0] !== null
              ? stamps[0]
              : prevLine?.manualStartTime ?? Number((fallbackStart + lIdx * 1.8).toFixed(2));
          return {
            id: prevLine?.id ?? `seg-${sIdx + 1}-line-${lIdx + 1}`,
            text: ln.text,
            words: ln.words.map((w, idx) => ({
              text: w,
              startTime: idx === 0 && stamps[0] !== null ? stamps[0] : null,
            })),
            revealMode: 'line-by-line' as RevealMode,
            manualStartTime: lineStart,
            manualDuration: prevLine?.manualDuration ?? 1.6,
            entryDuration: prevLine?.entryDuration ?? 0.35,
            entryDirection: prevLine?.entryDirection ?? 'left',
            entryDistance: prevLine?.entryDistance ?? 24,
            exitDuration: prevLine?.exitDuration ?? 0.3,
          };
        }

        // word-by-word
        const firstTapped = stamps.find((v) => v !== null) ?? null;
        const lastTapped = [...stamps].reverse().find((v) => v !== null) ?? null;
        const manualStart =
          firstTapped ??
          prevLine?.manualStartTime ??
          Number((fallbackStart + lIdx * 1.8).toFixed(2));
        const manualDur =
          firstTapped !== null && lastTapped !== null && lastTapped > firstTapped
            ? Number((lastTapped - firstTapped + 0.45).toFixed(2))
            : prevLine?.manualDuration ?? 1.6;

        return {
          id: prevLine?.id ?? `seg-${sIdx + 1}-line-${lIdx + 1}`,
          text: ln.text,
          words: ln.words.map((w, wIdx) => ({
            text: w,
            startTime: stamps[wIdx] ?? null,
          })),
          revealMode: 'word-by-word' as RevealMode,
          manualStartTime: manualStart,
          manualDuration: manualDur,
          entryDuration: prevLine?.entryDuration ?? 0.35,
          entryDirection: prevLine?.entryDirection ?? 'left',
          entryDistance: prevLine?.entryDistance ?? 24,
          exitDuration: prevLine?.exitDuration ?? 0.3,
        };
      });

      const segStart = Math.min(
        ...lines.map((l) => {
          const tapped = l.words.find((w) => w.startTime !== null)?.startTime;
          return tapped ?? l.manualStartTime;
        })
      );

      // End time defaults to 0.15s before next segment's first timestamp, or last word + 1.1s
      const lastLine = lines[lines.length - 1];
      const lastWordStamp = [...(lastLine?.words ?? [])]
        .reverse()
        .find((w) => w.startTime !== null)?.startTime;
      const estimatedEnd =
        lastWordStamp !== undefined && lastWordStamp !== null
          ? Number((lastWordStamp + 1.1).toFixed(2))
          : Number(
              (
                (lastLine?.manualStartTime ?? segStart) +
                (lastLine?.manualDuration ?? 1.6) +
                0.45
              ).toFixed(2)
            );

      return {
        id: prevSeg?.id ?? `seg-${sIdx + 1}`,
        startTime: Number(Math.max(0, segStart).toFixed(2)),
        endTime: Math.max(Number((segStart + 0.8).toFixed(2)), estimatedEnd),
        laneIndex: prevSeg?.laneIndex ?? 0,
        yNormalized: prevSeg?.yNormalized ?? null,
        colorMode: prevSeg?.colorMode ?? 'white-accent',
        accentColor: prevSeg?.accentColor ?? '#D93838',
        colorTransitionProgress: prevSeg?.colorTransitionProgress ?? 0.65,
        colorTransitionDuration: prevSeg?.colorTransitionDuration ?? 0.45,
        glowIntensity: prevSeg?.glowIntensity ?? 0.8,
        glowMode: prevSeg?.glowMode ?? 'auto',
        customGlowColor: prevSeg?.customGlowColor,
        fontScale: prevSeg?.fontScale ?? 1,
        lines,
      };
    });

    // Cleanly trim overlapping segment endTimes so Segment N fades out right before Segment N+1 starts
    for (let i = 0; i < built.length - 1; i++) {
      const nextStart = built[i + 1].startTime;
      if (built[i].endTime > nextStart - 0.08 && nextStart > built[i].startTime + 0.5) {
        built[i].endTime = Number((nextStart - 0.08).toFixed(2));
      }
    }

    return built;
  };

  if (!isOpen) return null;

  return (
    <div
      id="lyric-tapsync-modal"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <audio
        ref={modalAudioRef}
        src={bgmObjectUrl ?? undefined}
        onEnded={() => setIsAudioPlaying(false)}
      />

      <div className="w-full max-w-5xl max-h-[90vh] bg-studio-panel border border-studio-border rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="h-12 px-4 border-b border-studio-border flex items-center justify-between bg-studio-bg/70">
          <div className="flex items-center gap-2">
            <Mic2 className="w-4 h-4 text-studio-cyan" />
            <h2 className="text-sm font-bold text-white">
              Trình Căn Nhịp Lyrics Phụ (Tap-to-Sync Sub-Editor)
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  const parsed = JSON.parse(await f.text()) as LyricSegment[];
                  if (Array.isArray(parsed)) {
                    onApplySegments(parsed);
                    onClose();
                  }
                } catch {
                  alert('File JSON Lyrics không hợp lệ.');
                }
              }}
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="h-7 px-2.5 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-200 flex items-center gap-1"
            >
              <FileUp className="w-3.5 h-3.5" />
              <span>Import JSON</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const out = buildOutputSegments();
                const blob = new Blob([JSON.stringify(out, null, 2)], {
                  type: 'application/json',
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'vibe-tapsync-lyrics.json';
                a.click();
                URL.revokeObjectURL(url);
              }}
              className="h-7 px-2.5 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-200 flex items-center gap-1"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded hover:bg-studio-surface flex items-center justify-center text-slate-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Split Body: Left Raw Lyrics Input | Right Interactive Karaoke Tap Stage */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left Column: Text Input & Mode */}
          <div className="lg:col-span-5 border-r border-studio-border p-4 flex flex-col gap-3 overflow-y-auto">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-white">
                1. Nhập lời bài hát (2 dòng / đoạn, cách 1 dòng trống)
              </label>
              <span className="text-[11px] font-mono text-studio-cyan">
                {draftSegments.length} đoạn
              </span>
            </div>

            <textarea
              id="tapsync-raw-lyrics-textarea"
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              rows={12}
              placeholder={`Mùa thu mang giấc mơ quay về\nVẫn nguyên vẹn như hôm nào\n\nLá bay theo gió xôn xao\nChốn xưa anh chờ`}
              className="flex-1 min-h-[220px] w-full rounded-lg bg-studio-bg border border-studio-border p-3 text-xs text-slate-100 leading-relaxed focus:outline-none focus:border-studio-cyan resize-none"
            />

            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-white block">
                2. Chế độ gõ nhịp (Tap Mode)
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTapMode('word-by-word')}
                  className={`h-8 rounded-md border text-xs font-medium transition-colors ${
                    tapMode === 'word-by-word'
                      ? 'bg-studio-cyan/15 border-studio-cyan text-studio-cyan'
                      : 'bg-studio-surface border-studio-border text-slate-300'
                  }`}
                >
                  Từng từ (word-by-word)
                </button>
                <button
                  type="button"
                  onClick={() => setTapMode('line-by-line')}
                  className={`h-8 rounded-md border text-xs font-medium transition-colors ${
                    tapMode === 'line-by-line'
                      ? 'bg-studio-cyan/15 border-studio-cyan text-studio-cyan'
                      : 'bg-studio-surface border-studio-border text-slate-300'
                  }`}
                >
                  Từng câu (line-by-line)
                </button>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={startFromActivateAt}
                onChange={(e) => setStartFromActivateAt(e.target.checked)}
                className="accent-studio-cyan"
              />
              <span>
                Phát nhạc từ ngay trước mốc Blur ({Math.max(0, config.activeBar.activateAt - 0.8).toFixed(2)}s)
              </span>
            </label>
          </div>

          {/* Right Column: Tap Stage & Direct Timestamp Grid */}
          <div className="lg:col-span-7 p-4 flex flex-col gap-3 overflow-hidden">
            {/* Transport + Big Tap Button */}
            <div className="rounded-lg bg-studio-surface border border-studio-border p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  id="tapsync-play-btn"
                  type="button"
                  onClick={toggleModalAudio}
                  className="h-9 px-3.5 rounded-md bg-studio-elevated hover:bg-studio-border border border-studio-border text-xs font-semibold text-white flex items-center gap-1.5"
                >
                  {isAudioPlaying ? (
                    <Pause className="w-4 h-4 text-studio-cyan" />
                  ) : (
                    <Play className="w-4 h-4 text-studio-cyan" />
                  )}
                  <span>{isAudioPlaying ? 'Tạm dừng BGM' : 'Phát nhạc BGM'}</span>
                </button>
                <span className="font-mono text-sm font-bold text-studio-cyan px-2">
                  {formatTimecode(audioTime)}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  id="tapsync-tap-beat-btn"
                  type="button"
                  onClick={() => {
                    if (!isAudioPlaying) {
                      toggleModalAudio();
                    } else {
                      handleTapBeat();
                    }
                  }}
                  className="h-9 px-4 rounded-md bg-studio-cyan hover:bg-[#2ae3e4] text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow"
                >
                  <span>
                    {cursorIdx >= tapUnits.length
                      ? 'Đã gõ đủ nhịp ✓'
                      : isAudioPlaying
                        ? `TAP NHỊP [SPACE]: "${tapUnits[cursorIdx]?.label ?? ''}"`
                        : 'Bắt đầu Phát & Gõ [SPACE]'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleUndoBeat}
                  title="Lùi lại 1 nhịp (Backspace)"
                  className="h-9 px-2.5 rounded-md bg-studio-elevated hover:bg-studio-border border border-studio-border text-xs text-slate-200 flex items-center gap-1"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>Backspace</span>
                </button>

                <button
                  type="button"
                  onClick={handleResetAllTaps}
                  title="Làm lại từ đầu"
                  className="h-9 px-2.5 rounded-md bg-studio-elevated hover:bg-studio-border border border-studio-border text-xs text-rose-300 flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Editable Word/Line Timestamp Cards */}
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {draftSegments.map((seg, sIdx) => (
                <div
                  key={`draft-seg-${sIdx}`}
                  className="rounded-lg bg-studio-surface/60 border border-studio-border p-3 space-y-2"
                >
                  <div className="text-[11px] font-mono text-slate-400">
                    Đoạn #{sIdx + 1}
                  </div>

                  {seg.lines.map((ln, lIdx) => (
                    <div key={`draft-ln-${sIdx}-${lIdx}`} className="space-y-1">
                      <div className="text-[11px] text-slate-300 font-semibold uppercase font-montserrat">
                        {ln.text}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {tapUnits
                          .map((u, globalIdx) => ({ u, globalIdx }))
                          .filter(
                            ({ u }) => u.segIdx === sIdx && u.lineIdx === lIdx
                          )
                          .map(({ u, globalIdx }) => {
                            const isNext = globalIdx === cursorIdx;
                            const val = timestamps[globalIdx];

                            return (
                              <div
                                key={`unit-${globalIdx}`}
                                onClick={() => setCursorIdx(globalIdx)}
                                className={`rounded border px-2 py-1 flex items-center gap-1.5 cursor-pointer transition-all ${
                                  isNext
                                    ? 'bg-studio-cyan/20 border-studio-cyan ring-1 ring-studio-cyan'
                                    : val !== null
                                      ? 'bg-emerald-950/40 border-emerald-500/40'
                                      : 'bg-studio-bg border-studio-border'
                                }`}
                              >
                                <span className="text-xs font-semibold text-white">
                                  {u.label}
                                </span>
                                <input
                                  type="number"
                                  step={0.05}
                                  min={0}
                                  placeholder="--"
                                  value={val !== null ? val : ''}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    setTimestamps((prev) => {
                                      const copy = [...prev];
                                      copy[globalIdx] =
                                        raw === '' ? null : Math.max(0, Number(raw));
                                      return copy;
                                    });
                                  }}
                                  className="w-14 bg-studio-panel/80 border border-studio-border rounded px-1 py-0.5 text-[11px] font-mono text-studio-cyan focus:outline-none"
                                />
                              </div>
                            );
                          })}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="h-13 px-4 py-2.5 border-t border-studio-border bg-studio-bg/70 flex items-center justify-between">
          <span className="text-xs text-slate-400">
            Mẹo: Các dòng chưa gõ nhịp vẫn có thể chỉnh <strong>manualStartTime</strong> &{' '}
            <strong>manualDuration</strong> để tự động chia đều từng từ.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-200"
            >
              Đóng
            </button>
            <button
              id="tapsync-apply-btn"
              type="button"
              onClick={() => {
                const el = modalAudioRef.current;
                if (el) el.pause();
                onApplySegments(buildOutputSegments());
                onClose();
              }}
              className="h-8 px-4 rounded-md bg-studio-cyan hover:bg-[#2ae3e4] text-slate-950 font-bold text-xs flex items-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              <span>Áp dụng vào Timeline ({draftSegments.length} đoạn)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
