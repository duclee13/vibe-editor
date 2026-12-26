'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { clamp } from '../../../../shared/easing';

interface PanelSplitterProps {
  id?: string;
  /** 'vertical' renders a vertical divider bar between left/right columns (col-resize). 'horizontal' renders a horizontal bar between top/bottom rows (row-resize). */
  orientation: 'vertical' | 'horizontal';
  value: number;
  min: number;
  max: number | (() => number);
  defaultValue: number;
  /** +1 when dragging right/down increases value; -1 when dragging left/up increases value (e.g. right inspector or bottom timeline). */
  direction?: 1 | -1;
  ariaLabel: string;
  title?: string;
  className?: string;
  onChange: (nextPx: number) => void;
  onCommit?: (finalPx: number) => void;
}

export default function PanelSplitter({
  id,
  orientation,
  value,
  min,
  max,
  defaultValue,
  direction = 1,
  ariaLabel,
  title,
  className = '',
  onChange,
  onCommit,
}: PanelSplitterProps) {
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startPos: number;
    startValue: number;
    latestValue: number;
  } | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingValueRef = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  const resolveMax = useCallback(() => {
    const raw = typeof max === 'function' ? max() : max;
    return Math.max(min, Math.round(raw));
  }, [max, min]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const flushPending = useCallback(() => {
    rafRef.current = null;
    if (pendingValueRef.current !== null) {
      onChangeRef.current(pendingValueRef.current);
      pendingValueRef.current = null;
    }
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
    const startPos = orientation === 'vertical' ? e.clientX : e.clientY;
    dragRef.current = {
      pointerId: e.pointerId,
      startPos,
      startValue: value,
      latestValue: value,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    const pos = orientation === 'vertical' ? e.clientX : e.clientY;
    const delta = (pos - drag.startPos) * direction;
    const next = Math.round(clamp(drag.startValue + delta, min, resolveMax()));
    if (next === drag.latestValue) return;
    drag.latestValue = next;
    pendingValueRef.current = next;
    if (rafRef.current === null) {
      rafRef.current = requestAnimationFrame(flushPending);
    }
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (pendingValueRef.current !== null) {
      onChangeRef.current(pendingValueRef.current);
      pendingValueRef.current = null;
    }
    const finalVal = drag.latestValue;
    dragRef.current = null;
    setIsDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    onCommitRef.current?.(finalVal);
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const clampedDefault = Math.round(clamp(defaultValue, min, resolveMax()));
    onChange(clampedDefault);
    onCommit?.(clampedDefault);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 32 : 12;
    let next: number | null = null;
    if (orientation === 'vertical') {
      if (e.key === 'ArrowRight') next = value + step * direction;
      else if (e.key === 'ArrowLeft') next = value - step * direction;
    } else {
      if (e.key === 'ArrowDown') next = value + step * direction;
      else if (e.key === 'ArrowUp') next = value - step * direction;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      next = defaultValue;
    }
    if (next !== null) {
      e.preventDefault();
      const clamped = Math.round(clamp(next, min, resolveMax()));
      onChange(clamped);
      onCommit?.(clamped);
    }
  };

  const isVertical = orientation === 'vertical';
  const defaultTitle = isVertical
    ? 'Kéo để đổi chiều rộng bảng · Nhấp đúp để đặt lại mặc định'
    : 'Kéo để đổi chiều cao Timeline · Nhấp đúp để đặt lại mặc định';

  return (
    <div
      id={id}
      role="separator"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-orientation={orientation}
      aria-valuemin={min}
      aria-valuemax={typeof max === 'number' ? max : undefined}
      aria-valuenow={Math.round(value)}
      title={title ?? defaultTitle}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      className={`group/splitter relative shrink-0 select-none touch-none outline-none focus-visible:z-30 ${
        isVertical
          ? 'w-[5px] -mx-[2px] h-full cursor-col-resize z-20 flex items-center justify-center'
          : 'h-[6px] -my-[2px] w-full cursor-row-resize z-30 flex items-center justify-center'
      } ${className}`}
    >
      {/* Subtle full-length hairline that illuminates to #0A84FF on hover/drag */}
      <div
        aria-hidden="true"
        className={`pointer-events-none transition-[background-color,box-shadow,width,height] duration-150 ${
          isVertical
            ? isDragging
              ? 'w-[2px] h-full bg-[#0A84FF] shadow-[0_0_8px_rgba(10,132,255,0.65)]'
              : 'w-[1px] h-full bg-white/[0.08] group-hover/splitter:w-[2px] group-hover/splitter:bg-[#0A84FF]/85 group-hover/splitter:shadow-[0_0_8px_rgba(10,132,255,0.45)]'
            : isDragging
              ? 'h-[2px] w-full bg-[#0A84FF] shadow-[0_0_8px_rgba(10,132,255,0.65)]'
              : 'h-[1px] w-full bg-white/[0.08] group-hover/splitter:h-[2px] group-hover/splitter:bg-[#0A84FF]/85 group-hover/splitter:shadow-[0_0_8px_rgba(10,132,255,0.45)]'
        }`}
      />

      {/* Center micro grip pill */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute rounded-full transition-[background-color,opacity,transform] duration-150 ${
          isVertical ? 'w-[3px] h-7' : 'h-[3px] w-9'
        } ${
          isDragging
            ? 'bg-[#0A84FF] opacity-100 scale-110'
            : 'bg-white/25 opacity-0 group-hover/splitter:opacity-100 group-hover/splitter:bg-[#0A84FF]'
        }`}
      />
    </div>
  );
}
