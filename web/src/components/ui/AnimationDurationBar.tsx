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

  const [nudgedField, setNudgedField] = useState<'in' | 'out' | null>(null);
  const nudgeTimerRef = useRef<number | null>(null);

  const pulseNudge = (field: 'in' | 'out') => {
    setNudgedField(field);
    if (nudgeTimerRef.current !== null) {
      window.clearTimeout(nudgeTimerRef.current);
    }
    nudgeTimerRef.current = window.setTimeout(() => {
      setNudgedField(null);
      nudgeTimerRef.current = null;
    }, 180);
  };

  useEffect(() => {
    return () => {
      if (nudgeTimerRef.current !== null) {
        window.clearTimeout(nudgeTimerRef.current);
      }
    };
  }, []);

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
        pulseNudge('in');
      } else if (field === 'out' && !disabledOut) {
        const maxOut = Math.max(0, safeClip - safeIn);
        const nextOut = clamp(
          Number((safeOut + delta).toFixed(2)),
          0,
          Number(maxOut.toFixed(2))
        );
        onChange({ fadeIn: Number(safeIn.toFixed(2)), fadeOut: nextOut });
        setOutDraft(nextOut.toFixed(2));
        pulseNudge('out');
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
      className={`rounded-[11px] bg-[#1F1F24]/85 border border-white/[0.08] shadow-apple-sm ${
        compact ? 'p-2.5 space-y-2' : 'p-3 space-y-2.5'
      } select-none tabular-nums`}
    >
      {/* Optional header row */}
      {(label || badge || hasDefaults) && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {label && (
              <span
                className={`${
                  compact ? 'text-[11.5px]' : 'text-[12px]'
                } font-medium text-white/92 tracking-[-0.01em] truncate`}
              >
                {label}
              </span>
            )}
            {badge && (
              <span className="text-[9.5px] font-mono tabular-nums text-[rgba(235,235,245,0.55)] bg-white/[0.06] px-1.5 py-0.5 rounded shrink-0">
                {badge}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[10.5px] font-mono tabular-nums text-[rgba(235,235,245,0.48)]">
              {safeClip.toFixed(2)}s
            </span>
            {hasDefaults && (
              <button
                type="button"
                onClick={handleResetDefaults}
                title={`Đặt lại mặc định (${defaultFadeIn?.toFixed(2)}s / ${defaultFadeOut?.toFixed(2)}s)`}
                className="w-5 h-5 rounded-md bg-white/[0.06] hover:bg-white/[0.13] active:scale-95 text-white/60 hover:text-white flex items-center justify-center transition-all duration-150"
              >
                <RotateCcw className="w-2.5 h-2.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Sleek Apple Dual-Thumb Animation Track (4px recessed rail + crisp In/Out fills + 14px white circular thumbs) */}
      <div
        ref={trackRef}
        onPointerDown={handleTrackPointerDown}
        className={`group/track relative ${
          compact ? 'h-6' : 'h-7'
        } flex items-center cursor-pointer touch-none`}
      >
        <div className="relative w-full h-[6px] rounded-full bg-white/[0.14] overflow-hidden shadow-[inset_0_0.5px_1px_rgba(0,0,0,0.4)]">
          {/* Left fill: Vào (Fade-In) from 0% rightward */}
          {!disabledIn && inPct > 0.15 && (
            <div
              className="absolute inset-y-0 left-0 bg-[#0A84FF] pointer-events-none"
              style={{ width: `${inPct}%` }}
            />
          )}

          {/* Right fill: Ra (Fade-Out) anchored at right end moving leftward */}
          {!disabledOut && outPct > 0.15 && (
            <div
              className="absolute inset-y-0 right-0 bg-[#FF9F0A] pointer-events-none"
              style={{ width: `${outPct}%` }}
            />
          )}
        </div>

        {/* Subtle Middle Hold readout when ample hold window exists */}
        {holdPct >= 34 && (
          <div
            className="pointer-events-none absolute -top-2 flex items-center justify-center overflow-hidden"
            style={{ left: `${inPct}%`, width: `${holdPct}%` }}
          >
            <span className="text-[9px] font-mono tabular-nums text-[rgba(235,235,245,0.38)] truncate px-1">
              Giữ {holdDur.toFixed(1)}s
            </span>
          </div>
        )}

        {/* Left Draggable Thumb (Vào / Fade-In) — Pure white 14px circular thumb */}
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
                pulseNudge('in');
              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                e.preventDefault();
                onChange({
                  fadeIn: Number(clamp(safeIn - step, 0, safeClip).toFixed(2)),
                  fadeOut: Number(safeOut.toFixed(2)),
                });
                pulseNudge('in');
              }
            }}
            style={{
              left: `${inPct}%`,
              transition:
                'transform 150ms var(--ease-apple-spring), box-shadow 150ms var(--ease-apple-snappy)',
            }}
            className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 w-[14px] h-[14px] rounded-full bg-white border-[1.5px] border-[#0A84FF] shadow-[0_1px_4px_rgba(0,0,0,0.45)] flex items-center justify-center will-change-transform ${
              draggingThumb === 'in'
                ? 'scale-[1.15] shadow-[0_2px_6px_rgba(0,0,0,0.55),0_0_0_3px_rgba(10,132,255,0.32)] cursor-grabbing'
                : 'hover:scale-[1.12] cursor-ew-resize'
            }`}
          />
        )}

        {/* Right Draggable Thumb (Ra / Fade-Out) — Pure white 14px circular thumb */}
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
                pulseNudge('out');
              } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                e.preventDefault();
                onChange({
                  fadeIn: Number(safeIn.toFixed(2)),
                  fadeOut: Number(clamp(safeOut - step, 0, safeClip).toFixed(2)),
                });
                pulseNudge('out');
              }
            }}
            style={{
              left: `${rightThumbLeftPct}%`,
              transition:
                'transform 150ms var(--ease-apple-spring), box-shadow 150ms var(--ease-apple-snappy)',
            }}
            className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 w-[14px] h-[14px] rounded-full bg-white border-[1.5px] border-[#FF9F0A] shadow-[0_1px_4px_rgba(0,0,0,0.45)] flex items-center justify-center will-change-transform ${
              draggingThumb === 'out'
                ? 'scale-[1.15] shadow-[0_2px_6px_rgba(0,0,0,0.55),0_0_0_3px_rgba(255,159,10,0.32)] cursor-grabbing'
                : 'hover:scale-[1.12] cursor-ew-resize'
            }`}
          />
        )}
      </div>

      {/* Paired Numeric Inputs: Vào (s) on left, Ra (s) on right */}
      <div className="grid grid-cols-2 gap-2">
        <label
          className={`flex items-center justify-between gap-1.5 rounded-[8px] bg-[#16161A] border px-2.5 ${
            compact ? 'h-7' : 'h-8'
          } transition-all duration-150 ${
            disabledIn
              ? 'opacity-40 border-white/[0.05] pointer-events-none'
              : nudgedField === 'in'
                ? 'border-[#0A84FF] bg-[#0A84FF]/12 shadow-[0_0_0_3px_rgba(10,132,255,0.28)]'
                : editingField === 'in'
                  ? 'border-[#0A84FF] bg-[#191920] shadow-[0_0_0_3px_rgba(10,132,255,0.32)]'
                  : 'border-white/[0.08] hover:border-white/[0.15] hover:bg-[#1B1B20]'
          }`}
        >
          <span className="flex items-center gap-1.5 text-[10.5px] font-medium text-[rgba(235,235,245,0.68)] shrink-0">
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
            className="w-12 bg-transparent text-right font-mono tabular-nums text-[11.5px] font-semibold text-white outline-none"
          />
        </label>

        <label
          className={`flex items-center justify-between gap-1.5 rounded-[8px] bg-[#16161A] border px-2.5 ${
            compact ? 'h-7' : 'h-8'
          } transition-all duration-150 ${
            disabledOut
              ? 'opacity-40 border-white/[0.05] pointer-events-none'
              : nudgedField === 'out'
                ? 'border-[#FF9F0A] bg-[#FF9F0A]/12 shadow-[0_0_0_3px_rgba(255,159,10,0.28)]'
                : editingField === 'out'
                  ? 'border-[#0A84FF] bg-[#191920] shadow-[0_0_0_3px_rgba(10,132,255,0.32)]'
                  : 'border-white/[0.08] hover:border-white/[0.15] hover:bg-[#1B1B20]'
          }`}
        >
          <span className="flex items-center gap-1.5 text-[10.5px] font-medium text-[rgba(235,235,245,0.68)] shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF9F0A]" />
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
            className="w-12 bg-transparent text-right font-mono tabular-nums text-[11.5px] font-semibold text-white outline-none"
          />
        </label>
      </div>
    </div>
  );
}
