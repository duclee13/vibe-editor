'use client';

import React, { useCallback, useRef, useState } from 'react';
import { clamp } from '../../../../shared/easing';

interface AppleSliderProps {
  id?: string;
  label?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  disabled?: boolean;
  formatValue?: (val: number) => string;
  accentColor?: 'blue' | 'green';
  ariaLabel?: string;
  className?: string;
  onChange: (nextValue: number) => void;
}

function snapToStep(raw: number, min: number, max: number, step: number): number {
  const safeStep = step > 0 ? step : 1;
  const steps = Math.round((raw - min) / safeStep);
  const snapped = min + steps * safeStep;
  const decimals = (String(safeStep).split('.')[1] || '').length;
  return Number(clamp(snapped, min, max).toFixed(Math.min(4, decimals)));
}

export default function AppleSlider({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue,
  disabled = false,
  formatValue,
  accentColor = 'blue',
  ariaLabel,
  className = '',
  onChange,
}: AppleSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const safeMax = max > min ? max : min + 1;
  const clampedValue = clamp(Number.isFinite(value) ? value : min, min, safeMax);
  const ratio = clamp((clampedValue - min) / (safeMax - min), 0, 1);
  const pct = ratio * 100;

  const commitFromClientX = useCallback(
    (clientX: number) => {
      if (disabled) return;
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const r = clamp((clientX - rect.left) / rect.width, 0, 1);
      const raw = min + r * (safeMax - min);
      onChange(snapToStep(raw, min, safeMax, step));
    },
    [disabled, min, onChange, safeMax, step]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    setDragging(true);
    commitFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || disabled) return;
    commitFromClientX(e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
  };

  const handleReset = () => {
    if (disabled || defaultValue === undefined) return;
    onChange(snapToStep(defaultValue, min, safeMax, step));
  };

  const displayReadout = formatValue
    ? formatValue(clampedValue)
    : Number.isInteger(step)
      ? String(Math.round(clampedValue))
      : clampedValue.toFixed((String(step).split('.')[1] || '').length);

  const fillBg =
    accentColor === 'green'
      ? 'bg-[#30D158]'
      : 'bg-[#0A84FF]';

  return (
    <div className={`select-none ${disabled ? 'opacity-40 pointer-events-none' : ''} ${className}`}>
      {label !== undefined && (
        <div className="flex items-center justify-between gap-2 mb-1">
          <span className="text-[12px] text-white/75 truncate">{label}</span>
          <button
            type="button"
            onDoubleClick={handleReset}
            title={
              defaultValue !== undefined
                ? 'Nhấp đúp để đặt lại mặc định'
                : undefined
            }
            className="text-[11.5px] font-mono tabular-nums text-white/90 hover:text-[#0A84FF] transition-colors shrink-0"
          >
            {displayReadout}
          </button>
        </div>
      )}

      <div
        id={id}
        ref={trackRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={ariaLabel || label || 'Thanh trượt'}
        aria-valuemin={min}
        aria-valuemax={safeMax}
        aria-valuenow={clampedValue}
        aria-disabled={disabled}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleReset}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault();
            onChange(snapToStep(clampedValue - step, min, safeMax, step));
          } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault();
            onChange(snapToStep(clampedValue + step, min, safeMax, step));
          }
        }}
        title={
          defaultValue !== undefined
            ? 'Kéo để chỉnh · Nhấp đúp để đặt lại mặc định'
            : undefined
        }
        className="group relative h-5 flex items-center cursor-pointer touch-none focus:outline-none"
      >
        {/* 3px Apple track */}
        <div className="w-full h-[3px] rounded-full bg-white/[0.13] overflow-hidden">
          <div
            style={{ width: `${pct}%` }}
            className={`h-full rounded-full ${fillBg}`}
          />
        </div>

        {/* 14px tactile white thumb */}
        <div
          style={{ left: `${pct}%` }}
          className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[14px] h-[14px] rounded-full bg-white border border-black/30 shadow-[0_1px_4px_rgba(0,0,0,0.55)] transition-transform duration-150 ${
            dragging
              ? 'scale-115 ring-2 ring-[#0A84FF]/45'
              : 'group-hover:scale-110 group-focus-visible:ring-2 group-focus-visible:ring-[#0A84FF]'
          }`}
        />
      </div>
    </div>
  );
}
