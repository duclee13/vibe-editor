'use client';

import React, { useState } from 'react';
import { ChevronRight } from 'lucide-react';

interface DisclosureSectionProps {
  title: string;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  rightSlot?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
}

export default function DisclosureSection({
  title,
  icon,
  badge,
  rightSlot,
  defaultOpen = true,
  children,
  className = '',
}: DisclosureSectionProps) {
  const [open, setOpen] = useState<boolean>(defaultOpen);

  return (
    <section
      className={`rounded-xl apple-card overflow-hidden ${className}`}
    >
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
        className="min-h-[38px] px-3 py-2 flex items-center justify-between gap-2 cursor-pointer select-none hover:bg-white/[0.03] transition-colors duration-150"
      >
        <div className="flex items-center gap-2 min-w-0">
          <ChevronRight
            style={{ transition: 'transform 200ms var(--ease-apple-spring)' }}
            className={`w-3.5 h-3.5 text-white/45 shrink-0 ${
              open ? 'rotate-90 text-white/80' : ''
            }`}
          />
          {icon && <span className="text-[#0A84FF] shrink-0">{icon}</span>}
          <span className="text-[12.5px] font-semibold text-white/95 truncate tracking-[-0.015em]">
            {title}
          </span>
          {badge}
        </div>

        {rightSlot && (
          <div onClick={(e) => e.stopPropagation()} className="shrink-0">
            {rightSlot}
          </div>
        )}
      </div>

      {open && (
        <div className="px-3 pb-3 pt-2 border-t border-white/[0.06] space-y-3 animate-apple-pop">
          {children}
        </div>
      )}
    </section>
  );
}
