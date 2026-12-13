'use client';

import React from 'react';
import {
  ChevronDown,
  Crop,
  Film,
  Layout,
  PanelLeft,
  PanelRight,
  Redo2,
  Share,
  Undo2,
} from 'lucide-react';
import { ProjectConfig } from '../../../shared/schema';
import { StudioMainTab } from '@/lib/studio-types';
import SegmentedControl from './ui/SegmentedControl';

interface TopBarProps {
  config: ProjectConfig;
  projectCount: number;
  activeExportCount: number;
  activeMainTab: StudioMainTab;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onMainTabChange: (tab: StudioMainTab) => void;
  onOpenProjectDrawer: () => void;
  onOpenExportModal: () => void;
  onToggleTabletLeftDrawer: () => void;
  onToggleTabletRightDrawer: () => void;
}

export default function TopBar({
  config,
  projectCount,
  activeExportCount,
  activeMainTab,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onMainTabChange,
  onOpenProjectDrawer,
  onOpenExportModal,
  onToggleTabletLeftDrawer,
  onToggleTabletRightDrawer,
}: TopBarProps) {
  return (
    <header
      id="studio-top-bar"
      className="h-12 min-h-[48px] w-full max-w-full overflow-x-clip bg-[#111114]/95 backdrop-blur-xl border-b border-white/[0.08] px-2 sm:px-4 flex items-center justify-between gap-1.5 sm:gap-2 select-none shrink-0 z-30"
    >
      {/* Left: Studio Brand + Compact Project Switcher Pill */}
      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 sm:flex-1">
        <button
          id="tablet-left-drawer-btn"
          type="button"
          onClick={onToggleTabletLeftDrawer}
          title="Mở bảng Media & Lyrics"
          aria-label="Mở bảng Media & Lyrics"
          className="hidden md:flex xl:hidden w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] items-center justify-center text-white/80 hover:text-white transition-colors shrink-0"
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <div className="hidden sm:flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-[8px] bg-gradient-to-b from-[#2492FF] to-[#0A84FF] shadow-apple-sm flex items-center justify-center text-white">
            <Film className="w-3.5 h-3.5" />
          </div>
          <span className="text-[13.5px] font-semibold tracking-[-0.015em] text-white/95 hidden md:inline">
            Vibe
          </span>
        </div>

        <button
          id="open-projects-drawer-btn"
          type="button"
          onClick={onOpenProjectDrawer}
          title="Quản lý, đổi tên hoặc tạo dự án mới"
          className="group h-[30px] max-w-[104px] sm:max-w-[240px] pl-1.5 sm:pl-2.5 pr-1.5 sm:pr-2 rounded-full bg-white/[0.055] hover:bg-white/[0.09] border border-white/[0.08] text-[12px] sm:text-[12.5px] text-white/90 flex items-center gap-1 sm:gap-1.5 min-w-0 transition-all"
        >
          <span className="sm:hidden w-4 h-4 rounded-[5px] bg-gradient-to-b from-[#2492FF] to-[#0A84FF] flex items-center justify-center text-white shrink-0">
            <Film className="w-2.5 h-2.5" />
          </span>
          <span className="truncate font-medium">
            {config.projectName || 'Dự án Vibe'}
          </span>
          <span className="hidden xs:inline-block sm:inline-block px-1.5 py-[1px] rounded-full bg-white/[0.08] text-[10.5px] font-mono tabular-nums text-white/65 shrink-0">
            {projectCount}
          </span>
          <ChevronDown className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-white/45 group-hover:text-white/80 shrink-0 transition-colors" />
        </button>
      </div>

      {/* Center: Clean 2-Tab Apple Segmented Control (Workspace | Cài đặt) */}
      <div className="shrink-0">
        <SegmentedControl<StudioMainTab>
          ariaLabel="Chế độ làm việc"
          size="sm"
          value={activeMainTab}
          onChange={onMainTabChange}
          options={[
            {
              value: 'workspace',
              id: 'topbar-tab-workspace',
              label: 'Workspace',
              icon: <Layout className="w-3.5 h-3.5 hidden sm:block" />,
              title: 'Không gian dựng chính',
            },
            {
              value: 'settings',
              id: 'topbar-tab-settings',
              label: 'Cài đặt',
              icon: <Crop className="w-3.5 h-3.5 hidden sm:block" />,
              title: 'Căn khung 145:108 & Dải nhạc Hàng 2/5',
            },
          ]}
        />
      </div>

      {/* Right: Minimal Undo/Redo Pair + Single Refined Xuất Video Pill */}
      <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0 sm:flex-1">
        <div className="flex items-center rounded-full bg-white/[0.05] border border-white/[0.08] p-[2px]">
          <button
            id="topbar-undo-btn"
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title="Hoàn tác (Ctrl+Z)"
            aria-label="Hoàn tác (Ctrl+Z)"
            className="w-6 sm:w-7 h-[26px] rounded-full flex items-center justify-center text-white/85 hover:bg-white/[0.09] hover:text-white disabled:opacity-25 disabled:pointer-events-none transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-3.5 bg-white/[0.08]" />
          <button
            id="topbar-redo-btn"
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title="Làm lại (Ctrl+Y / Ctrl+Shift+Z)"
            aria-label="Làm lại (Ctrl+Y / Ctrl+Shift+Z)"
            className="w-6 sm:w-7 h-[26px] rounded-full flex items-center justify-center text-white/85 hover:bg-white/[0.09] hover:text-white disabled:opacity-25 disabled:pointer-events-none transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <button
          id="open-export-4k-btn"
          type="button"
          onClick={onOpenExportModal}
          title="Xuất video chất lượng cao (4K / 60–120fps)"
          className="h-[30px] px-2.5 sm:px-3.5 rounded-full bg-[#0A84FF] hover:bg-[#2994FF] active:bg-[#0070E0] text-white font-medium text-[12px] sm:text-[12.5px] tracking-[-0.01em] flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 shadow-apple-sm transition-all"
        >
          <Share className="w-3.5 h-3.5 shrink-0" />
          <span>
            Xuất<span className="hidden sm:inline"> Video</span>
          </span>
          {activeExportCount > 0 && (
            <span className="px-1.5 py-[0.5px] rounded-full bg-black/30 text-white text-[10.5px] font-mono tabular-nums">
              {activeExportCount}
            </span>
          )}
        </button>

        <button
          id="tablet-right-drawer-btn"
          type="button"
          onClick={onToggleTabletRightDrawer}
          title="Mở bảng Thuộc tính (Inspector)"
          aria-label="Mở bảng Thuộc tính"
          className="hidden md:flex lg:hidden w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] items-center justify-center text-white/80 hover:text-white transition-colors shrink-0"
        >
          <PanelRight className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
}
