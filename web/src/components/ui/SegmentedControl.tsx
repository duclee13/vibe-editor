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

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`${
        fullWidth ? 'flex w-full' : 'inline-flex'
      } items-center rounded-[9px] bg-white/[0.055] border border-white/[0.07] p-[2px] gap-[2px] select-none ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        const activeCls =
          variant === 'accent'
            ? 'bg-[#0A84FF] text-white font-semibold shadow-apple-pill'
            : 'bg-[#2C2C33] text-white font-medium shadow-apple-pill';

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
            className={`${
              fullWidth ? 'flex-1' : 'px-2.5'
            } ${heightCls} rounded-[7px] flex items-center justify-center gap-1.5 whitespace-nowrap transition-all duration-150 disabled:opacity-35 ${
              active
                ? activeCls
                : 'text-white/60 hover:text-white/90 hover:bg-white/[0.04]'
            }`}
          >
            {opt.icon}
            {opt.label !== null && opt.label !== undefined && <span>{opt.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
