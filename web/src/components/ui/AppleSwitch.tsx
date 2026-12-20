'use client';

import React from 'react';

interface AppleSwitchProps {
  id?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
  color?: 'blue' | 'green';
  title?: string;
}

export default function AppleSwitch({
  id,
  checked,
  onChange,
  disabled = false,
  label,
  color = 'green',
  title,
}: AppleSwitchProps) {
  const activeBg =
    color === 'blue'
      ? 'bg-[#0A84FF] shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]'
      : 'bg-[#30D158] shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]';

  const switchEl = (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label || title}
      title={title}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onChange(!checked);
      }}
      className={`relative inline-flex h-[20px] w-[34px] shrink-0 cursor-pointer items-center rounded-full p-[2px] transition-colors duration-200 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed ${
        checked
          ? activeBg
          : 'bg-white/[0.16] hover:bg-white/[0.22] shadow-[inset_0_1px_2px_rgba(0,0,0,0.3)]'
      }`}
    >
      <span
        style={{
          transition: 'transform 220ms var(--ease-apple-spring)',
        }}
        className={`pointer-events-none inline-block h-[16px] w-[16px] rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.45)] will-change-transform ${
          checked ? 'translate-x-[14px]' : 'translate-x-0'
        }`}
      />
    </button>
  );

  if (!label) return switchEl;

  return (
    <label
      title={title}
      onClick={(e) => {
        e.preventDefault();
        if (!disabled) onChange(!checked);
      }}
      className={`inline-flex items-center justify-between gap-2.5 cursor-pointer select-none ${
        disabled ? 'opacity-40 pointer-events-none' : ''
      }`}
    >
      <span className="text-[12px] text-[rgba(235,235,245,0.82)] tracking-[-0.01em]">
        {label}
      </span>
      {switchEl}
    </label>
  );
}
