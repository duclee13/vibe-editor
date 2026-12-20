'use client';

import React from 'react';

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  id?: string;
  title?: string;
  disabled?: boolean;
}

interface SegmentedControlProps<T extends string | number> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
  size?: 'xs' | 'sm' | 'md';
  fullWidth?: boolean;
  variant?: 'neutral' | 'accent';
  ariaLabel?: string;
  className?: string;
}

export default function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  size = 'sm',
  fullWidth = false,
  variant = 'neutral',
  ariaLabel,
  className = '',
}: SegmentedControlProps<T>) {
  const heightCls =
    size === 'xs'
      ? 'h-[26px] text-[11px]'
      : size === 'sm'
        ? 'h-[30px] text-[12px]'
        : 'h-[36px] text-[13px]';

  const padXCls = fullWidth
    ? 'px-2'
    : size === 'xs'
      ? 'px-2.5'
      : size === 'sm'
        ? 'px-3.5'
        : 'px-4';

  const count = Math.max(1, options.length);
  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.value === value)
  );

  const pillSurfaceCls =
    variant === 'accent'
      ? 'bg-[#0A84FF] shadow-[0_1px_4px_rgba(10,132,255,0.42),inset_0_1px_0_rgba(255,255,255,0.22)]'
      : 'bg-[#2C2C34]/95 border border-white/[0.09] shadow-apple-pill';

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      style={{
        gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))`,
      }}
      className={`relative ${
        fullWidth ? 'grid w-full' : 'inline-grid'
      } items-center rounded-[9px] bg-[#1A1A1F]/90 border border-white/[0.08] shadow-[inset_0_1px_2px_rgba(0,0,0,0.35)] p-[2px] select-none tabular-nums ${className}`}
    >
      {/* Smoothly Gliding GPU-Accelerated Active Glass Pill */}
      {options.length > 0 && (
        <span
          aria-hidden="true"
          style={{
            width: `calc((100% - 4px) / ${count})`,
            transform: `translate3d(${activeIdx * 100}%, 0, 0)`,
            transition:
              'transform 240ms var(--ease-apple-spring), background-color 160ms var(--ease-apple-snappy), box-shadow 160ms var(--ease-apple-snappy)',
          }}
          className={`pointer-events-none absolute top-[2px] bottom-[2px] left-[2px] rounded-[7px] will-change-transform ${pillSurfaceCls}`}
        />
      )}

      {options.map((opt, idx) => {
        const active = opt.value === value;
        const showLeftDivider =
          idx > 0 && idx !== activeIdx && idx - 1 !== activeIdx;

        return (
          <button
            key={String(opt.value)}
            id={opt.id}
            role="tab"
            type="button"
            disabled={opt.disabled}
            aria-selected={active}
            title={opt.title}
            onClick={() => onChange(opt.value)}
            className={`relative z-10 ${padXCls} ${heightCls} rounded-[7px] flex items-center justify-center gap-1.5 whitespace-nowrap tracking-[-0.01em] transition-colors duration-150 active:scale-[0.98] disabled:opacity-35 ${
              active
                ? variant === 'accent'
                  ? 'text-white font-semibold'
                  : 'text-white font-medium'
                : 'text-[rgba(235,235,245,0.62)] hover:text-white/95'
            }`}
          >
            {showLeftDivider && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-0 top-1.5 bottom-1.5 w-px bg-white/[0.08] transition-opacity duration-150"
              />
            )}
            {opt.icon}
            {opt.label !== null && opt.label !== undefined && <span>{opt.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
