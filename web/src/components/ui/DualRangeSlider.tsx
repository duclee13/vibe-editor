'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { clamp } from '../../../../shared/easing';

interface DualRangeSliderProps {
  clipDuration: number;
  totalInDuration: number;
  totalOutDuration: number;
  defaultInDuration?: number;
  defaultOutDuration?: number;
  disabledIn?: boolean;
  disabledOut?: boolean;
  onChange: (next: { totalInDuration: number; totalOutDuration: number }) => void;
}

/**
 * Apple-style Dual-Thumb Clip Animation Timing Bar (0% -> 100% of clip duration):
 * - Left segment (0s -> Left Thumb): Tổng thời lượng Vào (`totalInDuration`, Apple Blue #0A84FF)
 * - Middle segment (Left Thumb -> Right Thumb): Giữ / Lặp (`holdDuration`)
 * - Right segment (Right Thumb -> End): Tổng thời lượng Ra (`totalOutDuration`, Warm Purple/Amber)
 * Thumbs never cross each other (`totalInDuration + totalOutDuration <= clipDuration`).
 */
export default function DualRangeSlider({
  clipDuration,
  totalInDuration,
  totalOutDuration,
  defaultInDuration = 1.2,
  defaultOutDuration = 0.35,
  disabledIn = false,
  disabledOut = false,
  onChange,
}: DualRangeSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [draggingThumb, setDraggingThumb] = useState<'in' | 'out' | null>(null);

  const safeClip = Math.max(0.2, clipDuration);
  const safeIn = disabledIn ? 0 : clamp(totalInDuration, 0, safeClip);
  const safeOut = disabledOut ? 0 : clamp(totalOutDuration, 0, Math.max(0, safeClip - safeIn));
  const holdDur = Math.max(0, safeClip - safeIn - safeOut);

  const leftPct = clamp((safeIn / safeClip) * 100, 0, 100);
  const rightThumbTime = Math.max(safeIn, safeClip - safeOut);
  const rightThumbPct = clamp((rightThumbTime / safeClip) * 100, 0, 100);
  const outWidthPct = clamp(100 - rightThumbPct, 0, 100);
  const holdWidthPct = clamp(rightThumbPct - leftPct, 0, 100);

  const latestRef = useRef({
    safeClip,
    safeIn,
    safeOut,
    disabledIn,
    disabledOut,
    onChange,
  });
  latestRef.current = {
    safeClip,
    safeIn,
    safeOut,
    disabledIn,
    disabledOut,
    onChange,
  };

  const clientXToTime = useCallback((clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1) return 0;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    return ratio * latestRef.current.safeClip;
  }, []);

  const applyThumbAtClientX = useCallback(
    (which: 'in' | 'out', clientX: number) => {
      const ctx = latestRef.current;
      const rawT = clientXToTime(clientX);

      if (which === 'in') {
        if (ctx.disabledIn) return;
        const maxIn = Math.max(0, ctx.safeClip - ctx.safeOut);
        const nextIn = Number(clamp(rawT, 0, maxIn).toFixed(2));
        ctx.onChange({
          totalInDuration: nextIn,
          totalOutDuration: ctx.safeOut,
        });
      } else {
        if (ctx.disabledOut) return;
        const minRightPos = ctx.safeIn;
        const clampedRightPos = clamp(rawT, minRightPos, ctx.safeClip);
        const nextOut = Number(clamp(ctx.safeClip - clampedRightPos, 0, ctx.safeClip - ctx.safeIn).toFixed(2));
        ctx.onChange({
          totalInDuration: ctx.safeIn,
          totalOutDuration: nextOut,
        });
      }
    },
    [clientXToTime]
  );

  useEffect(() => {
    if (!draggingThumb) return;

    const onMove = (e: PointerEvent) => {
      applyThumbAtClientX(draggingThumb, e.clientX);
    };
    const onEnd = () => {
      setDraggingThumb(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
  }, [applyThumbAtClientX, draggingThumb]);

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabledIn && disabledOut) return;
    e.preventDefault();
    const clickT = clientXToTime(e.clientX);
    let chosen: 'in' | 'out';

    if (disabledIn) {
      chosen = 'out';
    } else if (disabledOut) {
      chosen = 'in';
    } else {
      const distIn = Math.abs(clickT - safeIn);
      const distOut = Math.abs(clickT - rightThumbTime);
      if (Math.abs(distIn - distOut) < 1e-3) {
        chosen = clickT < safeIn ? 'in' : 'out';
      } else {
        chosen = distIn <= distOut ? 'in' : 'out';
      }
    }

    setDraggingThumb(chosen);
    applyThumbAtClientX(chosen, e.clientX);
  };

  return (
    <div className="space-y-1.5 select-none">
      {/* Crisp Live Tabular Readout */}
      <div className="flex items-center justify-between gap-1 text-[11px] font-mono tabular-nums">
        <span className="inline-flex items-center gap-1.5 text-[#4DA3FF] font-medium">
          <span className="w-1.5 h-1.5 rounded-full bg-[#0A84FF]" />
          Vào {safeIn.toFixed(2)}s
        </span>
        <span className="text-[rgba(235,235,245,0.48)]">· Giữ {holdDur.toFixed(2)}s ·</span>
        <span className="inline-flex items-center gap-1.5 text-[#FF9F0A] font-medium">
          Ra {safeOut.toFixed(2)}s
          <span className="w-1.5 h-1.5 rounded-full bg-[#FF9F0A]" />
        </span>
      </div>

      {/* Interactive Dual-Segment Track */}
      <div
        ref={trackRef}
        onPointerDown={handleTrackPointerDown}
        className="relative h-6 flex items-center cursor-pointer touch-none"
      >
        <div className="w-full h-[5px] rounded-full bg-white/[0.14] overflow-hidden relative flex shadow-[inset_0_0.5px_1px_rgba(0,0,0,0.35)]">
          {/* Left Segment: Total In Duration (Apple Blue) */}
          <div
            style={{ width: `${leftPct}%` }}
            className="h-full bg-[#0A84FF]"
          />
          {/* Middle Segment: Hold / Loop Duration */}
          <div
            style={{ width: `${holdWidthPct}%` }}
            className="h-full bg-transparent"
          />
          {/* Right Segment: Total Out Duration (Apple Orange) */}
          <div
            style={{ width: `${outWidthPct}%` }}
            className="h-full bg-[#FF9F0A]"
          />
        </div>

        {/* Left Thumb (Total In Duration) */}
        {!disabledIn && (
          <div
            role="slider"
            tabIndex={0}
            aria-label="Tổng thời lượng hiệu ứng Vào"
            aria-valuemin={0}
            aria-valuemax={Number((safeClip - safeOut).toFixed(2))}
            aria-valuenow={Number(safeIn.toFixed(2))}
            title="Kéo để chỉnh Tổng thời lượng Vào (nhấp đúp để đặt lại)"
            style={{
              left: `${leftPct}%`,
              transition:
                'transform 150ms var(--ease-apple-spring), box-shadow 150ms var(--ease-apple-snappy)',
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              setDraggingThumb('in');
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              const resetIn = Number(
                clamp(defaultInDuration, 0, Math.max(0, safeClip - safeOut)).toFixed(2)
              );
              onChange({ totalInDuration: resetIn, totalOutDuration: safeOut });
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                e.stopPropagation();
                const step = e.shiftKey ? 0.1 : 0.05;
                const delta = e.key === 'ArrowRight' ? step : -step;
                const nextIn = Number(
                  clamp(safeIn + delta, 0, Math.max(0, safeClip - safeOut)).toFixed(2)
                );
                onChange({ totalInDuration: nextIn, totalOutDuration: safeOut });
              }
            }}
            className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[14px] h-[14px] rounded-full bg-white border-[1.5px] border-[#0A84FF] shadow-[0_1px_4px_rgba(0,0,0,0.45)] flex items-center justify-center will-change-transform ${
              draggingThumb === 'in'
                ? 'scale-[1.15] shadow-[0_2px_6px_rgba(0,0,0,0.55),0_0_0_3px_rgba(10,132,255,0.32)] z-20'
                : 'hover:scale-[1.12] z-10'
            }`}
          />
        )}

        {/* Right Thumb (Total Out Duration) */}
        {!disabledOut && (
          <div
            role="slider"
            tabIndex={0}
            aria-label="Tổng thời lượng hiệu ứng Ra"
            aria-valuemin={0}
            aria-valuemax={Number((safeClip - safeIn).toFixed(2))}
            aria-valuenow={Number(safeOut.toFixed(2))}
            title="Kéo để chỉnh Tổng thời lượng Ra (nhấp đúp để đặt lại)"
            style={{
              left: `${rightThumbPct}%`,
              transition:
                'transform 150ms var(--ease-apple-spring), box-shadow 150ms var(--ease-apple-snappy)',
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              setDraggingThumb('out');
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              const resetOut = Number(
                clamp(defaultOutDuration, 0, Math.max(0, safeClip - safeIn)).toFixed(2)
              );
              onChange({ totalInDuration: safeIn, totalOutDuration: resetOut });
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                e.stopPropagation();
                const step = e.shiftKey ? 0.1 : 0.05;
                // Moving right thumb left increases Out duration; moving right decreases Out duration
                const deltaPos = e.key === 'ArrowRight' ? step : -step;
                const nextPos = clamp(rightThumbTime + deltaPos, safeIn, safeClip);
                const nextOut = Number(clamp(safeClip - nextPos, 0, safeClip - safeIn).toFixed(2));
                onChange({ totalInDuration: safeIn, totalOutDuration: nextOut });
              }
            }}
            className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[14px] h-[14px] rounded-full bg-white border-[1.5px] border-[#FF9F0A] shadow-[0_1px_4px_rgba(0,0,0,0.45)] flex items-center justify-center will-change-transform ${
              draggingThumb === 'out'
                ? 'scale-[1.15] shadow-[0_2px_6px_rgba(0,0,0,0.55),0_0_0_3px_rgba(255,159,10,0.32)] z-20'
                : 'hover:scale-[1.12] z-10'
            }`}
          />
        )}
      </div>
    </div>
  );
}
