'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { clamp } from '../../../../shared/easing';

export interface AnimationDurationBarProps {
  /** Optional heading label (e.g. "Tiêu đề", "Phụ đề", "Credit", "Ngôi sao ★", "Vào / Ra") */
  label?: string;
  /** Optional subtle subtitle or badge shown next to the label */
  badge?: string;
  /** Active clip duration in seconds (dynamic clamp ceiling: fadeIn + fadeOut <= clipDuration) */
  clipDuration: number;
  /** Fade-In duration (`Vào`) in seconds */
  fadeIn: number;
  /** Fade-Out duration (`Ra`) in seconds */
  fadeOut: number;
  /** Optional default Fade-In for double-click / reset button */
  defaultFadeIn?: number;
  /** Optional default Fade-Out for double-click / reset button */
  defaultFadeOut?: number;
  /** Step granularity in seconds (default 0.05s) */
  step?: number;
  /** Disable left (Fade-In) handle/input */
  disabledIn?: boolean;
  /** Disable right (Fade-Out) handle/input */
  disabledOut?: boolean;
  /** Compact spacing for stacked multi-element inspectors (e.g. Header 4 elements) */
  compact?: boolean;
  /** Called live while dragging or editing numeric inputs */
  onChange: (next: { fadeIn: number; fadeOut: number }) => void;
}

function quantizeStep(value: number, step: number): number {
  const s = step > 0 ? step : 0.05;
  return Number((Math.round(value / s) * s).toFixed(2));
}

/**
 * CapCut-style single-track dual-thumb Fade-In (`Vào`) / Fade-Out (`Ra`) control
 * paired with two-way synced numeric inputs (`Vào (s)` & `Ra (s)`).
 * Dynamically enforces `fadeIn + fadeOut <= clipDuration` with 0.05s step precision.
 */
export default function AnimationDurationBar({
  label,
  badge,
  clipDuration,
  fadeIn,
  fadeOut,
  defaultFadeIn,
  defaultFadeOut,
  step = 0.05,
  disabledIn = false,
  disabledOut = false,
  compact = false,
  onChange,
}: AnimationDurationBarProps) {
  const safeClip = Math.max(0.1, Number.isFinite(clipDuration) ? clipDuration : 3.6);
  const safeIn = disabledIn ? 0 : clamp(Number.isFinite(fadeIn) ? fadeIn : 0, 0, safeClip);
  const safeOut = disabledOut
    ? 0
    : clamp(Number.isFinite(fadeOut) ? fadeOut : 0, 0, Math.max(0, safeClip - safeIn));
  const holdDur = Math.max(0, safeClip - safeIn - safeOut);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const [draggingThumb, setDraggingThumb] = useState<'in' | 'out' | null>(null);

  // Local text draft state so user can type decimals freely without cursor jumps
  const [inDraft, setInDraft] = useState<string>(safeIn.toFixed(2));
  const [outDraft, setOutDraft] = useState<string>(safeOut.toFixed(2));
  const [editingField, setEditingField] = useState<'in' | 'out' | null>(null);

  useEffect(() => {
    if (editingField !== 'in') {
      setInDraft(safeIn.toFixed(2));
    }
  }, [safeIn, editingField]);

  useEffect(() => {
    if (editingField !== 'out') {
      setOutDraft(safeOut.toFixed(2));
    }
  }, [safeOut, editingField]);

  const latestRef = useRef({
    safeClip,
    safeIn,
    safeOut,
    step,
    disabledIn,
    disabledOut,
    onChange,
  });
  latestRef.current = {
    safeClip,
    safeIn,
    safeOut,
    step,
    disabledIn,
    disabledOut,
    onChange,
  };

  const applyPointerAt = useCallback((clientX: number, thumb: 'in' | 'out') => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 4) return;
    const ctx = latestRef.current;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);

    if (thumb === 'in' && !ctx.disabledIn) {
      const maxIn = Math.max(0, ctx.safeClip - ctx.safeOut);
      const raw = ratio * ctx.safeClip;
      const quantized = clamp(quantizeStep(raw, ctx.step), 0, Number(maxIn.toFixed(2)));
      ctx.onChange({
        fadeIn: quantized,
        fadeOut: Number(ctx.safeOut.toFixed(2)),
      });
    } else if (thumb === 'out' && !ctx.disabledOut) {
      const maxOut = Math.max(0, ctx.safeClip - ctx.safeIn);
      const raw = (1 - ratio) * ctx.safeClip;
      const quantized = clamp(quantizeStep(raw, ctx.step), 0, Number(maxOut.toFixed(2)));
      ctx.onChange({
        fadeIn: Number(ctx.safeIn.toFixed(2)),
        fadeOut: quantized,
      });
    }
  }, []);

  useEffect(() => {
    if (!draggingThumb) return;
    const onMove = (e: PointerEvent) => {
      e.preventDefault();
      applyPointerAt(e.clientX, draggingThumb);
    };
    const onUp = () => setDraggingThumb(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [draggingThumb, applyPointerAt]);

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 4) return;
    const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const inPos = safeIn / safeClip;
    const outPos = 1 - safeOut / safeClip;

    let target: 'in' | 'out' | null = null;
    if (disabledIn && !disabledOut) {
      target = 'out';
    } else if (!disabledIn && disabledOut) {
      target = 'in';
    } else if (!disabledIn && !disabledOut) {
      const distIn = Math.abs(ratio - inPos);
      const distOut = Math.abs(ratio - outPos);
      // Tie-break cleanly when both thumbs meet in the middle
      if (Math.abs(distIn - distOut) < 0.005) {
        target = ratio < inPos ? 'in' : 'out';
      } else {
        target = distIn <= distOut ? 'in' : 'out';
      }
    }

    if (!target) return;
    e.preventDefault();
    setDraggingThumb(target);
    applyPointerAt(e.clientX, target);
  };

  const commitField = (field: 'in' | 'out', rawStr: string) => {
    const parsed = parseFloat(rawStr.replace(',', '.'));
    if (!Number.isFinite(parsed)) {
      if (field === 'in') setInDraft(safeIn.toFixed(2));
      else setOutDraft(safeOut.toFixed(2));
      return;
    }
    if (field === 'in') {
      const maxIn = Math.max(0, safeClip - safeOut);
      const nextIn = clamp(Number(parsed.toFixed(2)), 0, Number(maxIn.toFixed(2)));
      onChange({ fadeIn: nextIn, fadeOut: Number(safeOut.toFixed(2)) });
      setInDraft(nextIn.toFixed(2));
    } else {
      const maxOut = Math.max(0, safeClip - safeIn);
      const nextOut = clamp(Number(parsed.toFixed(2)), 0, Number(maxOut.toFixed(2)));
      onChange({ fadeIn: Number(safeIn.toFixed(2)), fadeOut: nextOut });
      setOutDraft(nextOut.toFixed(2));
    }
  };

  const handleFieldKeyDown = (
    field: 'in' | 'out',
    e: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const delta = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? step * 5 : step);
      if (field === 'in' && !disabledIn) {
        const maxIn = Math.max(0, safeClip - safeOut);
        const nextIn = clamp(
          Number((safeIn + delta).toFixed(2)),
          0,
          Number(maxIn.toFixed(2))
        );
        onChange({ fadeIn: nextIn, fadeOut: Number(safeOut.toFixed(2)) });
        setInDraft(nextIn.toFixed(2));
      } else if (field === 'out' && !disabledOut) {
        const maxOut = Math.max(0, safeClip - safeIn);
        const nextOut = clamp(
          Number((safeOut + delta).toFixed(2)),
          0,
          Number(maxOut.toFixed(2))
        );
        onChange({ fadeIn: Number(safeIn.toFixed(2)), fadeOut: nextOut });
        setOutDraft(nextOut.toFixed(2));
      }
    } else if (e.key === 'Enter') {
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      setEditingField(null);
      setInDraft(safeIn.toFixed(2));
      setOutDraft(safeOut.toFixed(2));
      e.currentTarget.blur();
    }
  };

  const handleResetDefaults = () => {
    const defIn =
      disabledIn
        ? 0
        : clamp(defaultFadeIn ?? 0.4, 0, safeClip);
    const defOut =
      disabledOut
        ? 0
        : clamp(defaultFadeOut ?? 0.4, 0, Math.max(0, safeClip - defIn));
    onChange({
      fadeIn: Number(defIn.toFixed(2)),
      fadeOut: Number(defOut.toFixed(2)),
    });
  };

  const hasDefaults =
    defaultFadeIn !== undefined &&
    defaultFadeOut !== undefined &&
    (Math.abs(safeIn - clamp(defaultFadeIn, 0, safeClip)) > 0.015 ||
      Math.abs(safeOut - clamp(defaultFadeOut, 0, Math.max(0, safeClip - clamp(defaultFadeIn, 0, safeClip)))) > 0.015);

  const inPct = clamp((safeIn / safeClip) * 100, 0, 100);
  const outPct = clamp((safeOut / safeClip) * 100, 0, 100);
  const holdPct = Math.max(0, 100 - inPct - outPct);
  const rightThumbLeftPct = clamp(100 - outPct, inPct, 100);

  return (
    <div
      className={`rounded-xl bg-white/[0.025] border border-white/[0.07] ${
        compact ? 'p-2.5 space-y-2' : 'p-3 space-y-2.5'
      } select-none`}
    >
      {/* Optional header row */}
      {(label || badge || hasDefaults) && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {label && (
              <span
                className={`${
                  compact ? 'text-[11px]' : 'text-[11.5px]'
                } font-semibold text-white/90 truncate`}
              >
                {label}
              </span>
            )}
            {badge && (
              <span className="text-[9.5px] font-mono text-white/40 bg-white/[0.05] px-1.5 py-0.5 rounded shrink-0">
                {badge}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[10px] font-mono tabular-nums text-white/40">
              {safeClip.toFixed(2)}s
            </span>
            {hasDefaults && (
              <button
                type="button"
                onClick={handleResetDefaults}
                title={`Đặt lại mặc định (${defaultFadeIn?.toFixed(2)}s / ${defaultFadeOut?.toFixed(2)}s)`}
                className="w-5 h-5 rounded-md bg-white/[0.05] hover:bg-white/[0.12] text-white/55 hover:text-white flex items-center justify-center transition-colors"
              >
                <RotateCcw className="w-2.5 h-2.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Single CapCut-style Dual-Thumb Track */}
      <div
        ref={trackRef}
        onPointerDown={handleTrackPointerDown}
        className={`relative ${
          compact ? 'h-6' : 'h-7'
        } rounded-lg bg-[#101014] border border-white/[0.1] cursor-pointer touch-none overflow-visible`}
      >
        {/* Left fill: Vào (Fade-In) from 0% rightward */}
        {!disabledIn && inPct > 0.15 && (
          <div
            className="absolute inset-y-0 left-0 rounded-l-[7px] bg-gradient-to-r from-[#0A84FF]/70 via-[#0A84FF]/45 to-[#0A84FF]/25 border-r border-[#38A1FF]/70 pointer-events-none"
            style={{ width: `${inPct}%` }}
          />
        )}

        {/* Middle Hold readout */}
        {holdPct >= 26 && (
          <div
            className="absolute inset-y-0 flex items-center justify-center pointer-events-none overflow-hidden"
            style={{ left: `${inPct}%`, width: `${holdPct}%` }}
          >
            <span className="text-[9.5px] font-mono tabular-nums text-white/30 truncate px-1">
              Giữ {holdDur.toFixed(1)}s
            </span>
          </div>
        )}

        {/* Right fill: Ra (Fade-Out) anchored at right end moving leftward */}
        {!disabledOut && outPct > 0.15 && (
          <div
            className="absolute inset-y-0 right-0 rounded-r-[7px] bg-gradient-to-l from-[#BF5AF2]/70 via-[#BF5AF2]/45 to-[#BF5AF2]/25 border-l border-[#D88BFF]/70 pointer-events-none"
            style={{ width: `${outPct}%` }}
          />
        )}

        {/* Left Draggable Thumb (Vào / Fade-In) */}
        {!disabledIn && (
          <button
            type="button"
            aria-label={label ? `${label} Vào (Fade-In)` : 'Vào (Fade-In)'}
            title={`Kéo để chỉnh Vào (0.05s/bước) · Nhấp đúp để đặt lại${
              defaultFadeIn !== undefined ? ` (${defaultFadeIn.toFixed(2)}s)` : ''
            }`}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              setDraggingThumb('in');
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              if (defaultFadeIn === undefined) return;
              const maxIn = Math.max(0, safeClip - safeOut);
              onChange({
                fadeIn: Number(clamp(defaultFadeIn, 0, maxIn).toFixed(2)),
                fadeOut: Number(safeOut.toFixed(2)),
              });
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                e.preventDefault();
                const maxIn = Math.max(0, safeClip - safeOut);
                onChange({
                  fadeIn: Number(clamp(safeIn + step, 0, maxIn).toFixed(2)),
                  fadeOut: Number(safeOut.toFixed(2)),
                });
              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                e.preventDefault();
                onChange({
                  fadeIn: Number(clamp(safeIn - step, 0, safeClip).toFixed(2)),
                  fadeOut: Number(safeOut.toFixed(2)),
                });
              }
            }}
            style={{ left: `${inPct}%` }}
            className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 ${
              compact ? 'w-3.5 h-5' : 'w-4 h-5.5'
            } rounded-md bg-white border-2 border-[#0A84FF] shadow-[0_2px_8px_rgba(10,132,255,0.5)] flex items-center justify-center transition-transform ${
              draggingThumb === 'in'
                ? 'scale-110 ring-2 ring-[#0A84FF]/40 cursor-grabbing'
                : 'hover:scale-105 cursor-ew-resize'
            }`}
          >
            <span className="w-[2px] h-2.5 rounded-full bg-[#0A84FF]" />
          </button>
        )}

        {/* Right Draggable Thumb (Ra / Fade-Out) */}
        {!disabledOut && (
          <button
            type="button"
            aria-label={label ? `${label} Ra (Fade-Out)` : 'Ra (Fade-Out)'}
            title={`Kéo để chỉnh Ra (0.05s/bước) · Nhấp đúp để đặt lại${
              defaultFadeOut !== undefined ? ` (${defaultFadeOut.toFixed(2)}s)` : ''
            }`}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              setDraggingThumb('out');
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              if (defaultFadeOut === undefined) return;
              const maxOut = Math.max(0, safeClip - safeIn);
              onChange({
                fadeIn: Number(safeIn.toFixed(2)),
                fadeOut: Number(clamp(defaultFadeOut, 0, maxOut).toFixed(2)),
              });
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                e.preventDefault();
                const maxOut = Math.max(0, safeClip - safeIn);
                onChange({
                  fadeIn: Number(safeIn.toFixed(2)),
                  fadeOut: Number(clamp(safeOut + step, 0, maxOut).toFixed(2)),
                });
              } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                e.preventDefault();
                onChange({
                  fadeIn: Number(safeIn.toFixed(2)),
                  fadeOut: Number(clamp(safeOut - step, 0, safeClip).toFixed(2)),
                });
              }
            }}
            style={{ left: `${rightThumbLeftPct}%` }}
            className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 ${
              compact ? 'w-3.5 h-5' : 'w-4 h-5.5'
            } rounded-md bg-white border-2 border-[#BF5AF2] shadow-[0_2px_8px_rgba(191,90,242,0.5)] flex items-center justify-center transition-transform ${
              draggingThumb === 'out'
                ? 'scale-110 ring-2 ring-[#BF5AF2]/40 cursor-grabbing'
                : 'hover:scale-105 cursor-ew-resize'
            }`}
          >
            <span className="w-[2px] h-2.5 rounded-full bg-[#BF5AF2]" />
          </button>
        )}
      </div>

      {/* Paired Numeric Inputs: Vào (s) on left, Ra (s) on right */}
      <div className="grid grid-cols-2 gap-2">
        <label
          className={`flex items-center justify-between gap-1.5 rounded-lg bg-[#121216] border px-2 ${
            compact ? 'h-7' : 'h-8'
          } transition-colors ${
            disabledIn
              ? 'opacity-40 border-white/[0.05] pointer-events-none'
              : editingField === 'in'
                ? 'border-[#0A84FF]/70 bg-[#0A84FF]/[0.06]'
                : 'border-white/[0.08] hover:border-white/[0.16]'
          }`}
        >
          <span className="flex items-center gap-1 text-[10px] font-medium text-[#64B5FF] shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-[#0A84FF]" />
            Vào (s)
          </span>
          <input
            type="text"
            inputMode="decimal"
            disabled={disabledIn}
            value={inDraft}
            onFocus={(e) => {
              setEditingField('in');
              e.currentTarget.select();
            }}
            onChange={(e) => {
              const raw = e.target.value;
              setInDraft(raw);
              const parsed = parseFloat(raw.replace(',', '.'));
              if (Number.isFinite(parsed) && parsed >= 0) {
                const maxIn = Math.max(0, safeClip - safeOut);
                const nextIn = clamp(Number(parsed.toFixed(2)), 0, Number(maxIn.toFixed(2)));
                onChange({ fadeIn: nextIn, fadeOut: Number(safeOut.toFixed(2)) });
              }
            }}
            onBlur={() => {
              setEditingField(null);
              commitField('in', inDraft);
            }}
            onKeyDown={(e) => handleFieldKeyDown('in', e)}
            className="w-12 bg-transparent text-right font-mono tabular-nums text-[11px] font-semibold text-white outline-none"
          />
        </label>

        <label
          className={`flex items-center justify-between gap-1.5 rounded-lg bg-[#121216] border px-2 ${
            compact ? 'h-7' : 'h-8'
          } transition-colors ${
            disabledOut
              ? 'opacity-40 border-white/[0.05] pointer-events-none'
              : editingField === 'out'
                ? 'border-[#BF5AF2]/70 bg-[#BF5AF2]/[0.06]'
                : 'border-white/[0.08] hover:border-white/[0.16]'
          }`}
        >
          <span className="flex items-center gap-1 text-[10px] font-medium text-[#DA9CFF] shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-[#BF5AF2]" />
            Ra (s)
          </span>
          <input
            type="text"
            inputMode="decimal"
            disabled={disabledOut}
            value={outDraft}
            onFocus={(e) => {
              setEditingField('out');
              e.currentTarget.select();
            }}
            onChange={(e) => {
              const raw = e.target.value;
              setOutDraft(raw);
              const parsed = parseFloat(raw.replace(',', '.'));
              if (Number.isFinite(parsed) && parsed >= 0) {
                const maxOut = Math.max(0, safeClip - safeIn);
                const nextOut = clamp(Number(parsed.toFixed(2)), 0, Number(maxOut.toFixed(2)));
                onChange({ fadeIn: Number(safeIn.toFixed(2)), fadeOut: nextOut });
              }
            }}
            onBlur={() => {
              setEditingField(null);
              commitField('out', outDraft);
            }}
            onKeyDown={(e) => handleFieldKeyDown('out', e)}
            className="w-12 bg-transparent text-right font-mono tabular-nums text-[11px] font-semibold text-white outline-none"
          />
        </label>
      </div>
    </div>
  );
}
