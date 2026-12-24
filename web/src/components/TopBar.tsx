'use client';

import React from 'react';
import {
  ArrowLeft,
  ChevronDown,
  Crop,
  Film,
  Layout,
  PanelLeft,
  PanelRight,
  Redo2,
  Share,
  Type,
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
      className="h-12 min-h-[48px] w-full max-w-full overflow-x-clip bg-[#111114]/88 backdrop-blur-2xl border-b border-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] px-2 sm:px-4 flex items-center justify-between gap-1.5 sm:gap-2 select-none shrink-0 z-30"
    >
      {/* Left: Studio Brand + Compact Project Switcher Pill */}
      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 sm:flex-1">
        <button
          id="tablet-left-drawer-btn"
          type="button"
          onClick={onToggleTabletLeftDrawer}
          title="Mở bảng Media & Lyrics"
          aria-label="Mở bảng Media & Lyrics"
          className="hidden md:flex xl:hidden w-8 h-8 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:bg-[#2F2F38] active:scale-[0.97] border border-white/[0.08] shadow-apple-sm items-center justify-center text-white/80 hover:text-white transition-[transform,background-color,color] duration-150 shrink-0"
        >
          <PanelLeft className="w-4 h-4" strokeWidth={1.75} />
        </button>

        <div className="hidden sm:flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-[8px] bg-gradient-to-b from-[#2094FF] to-[#0A84FF] shadow-[0_2px_6px_rgba(10,132,255,0.32),inset_0_1px_0_rgba(255,255,255,0.25)] flex items-center justify-center text-white">
            <Film className="w-3.5 h-3.5" strokeWidth={1.85} />
          </div>
          <span className="text-[13.5px] font-semibold tracking-[-0.02em] text-white/95 hidden md:inline">
            Vibe
          </span>
        </div>

        <button
          id="open-projects-drawer-btn"
          type="button"
          onClick={onOpenProjectDrawer}
          title="Quản lý, đổi tên hoặc tạo dự án mới"
          className="group h-[30px] max-w-[108px] sm:max-w-[244px] pl-1.5 sm:pl-2.5 pr-1.5 sm:pr-2 rounded-full bg-[#1F1F24] hover:bg-[#28282F] active:bg-[#2F2F38] active:scale-[0.975] border border-white/[0.08] shadow-apple-sm text-[12px] sm:text-[12.5px] text-white/90 flex items-center gap-1 sm:gap-1.5 min-w-0 transition-[transform,background-color,border-color] duration-150"
        >
          <span className="sm:hidden w-4 h-4 rounded-[5px] bg-gradient-to-b from-[#2094FF] to-[#0A84FF] flex items-center justify-center text-white shrink-0">
            <Film className="w-2.5 h-2.5" strokeWidth={1.85} />
          </span>
          <span className="truncate font-medium tracking-[-0.01em]">
            {config.projectName || 'Dự án Vibe'}
          </span>
          <span className="hidden xs:inline-block sm:inline-block px-1.5 py-[0.5px] rounded-full bg-white/[0.08] text-[10.5px] font-mono tabular-nums text-[rgba(235,235,245,0.68)] shrink-0">
            {projectCount}
          </span>
          <ChevronDown
            className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-white/45 group-hover:text-white/85 shrink-0 transition-colors duration-150"
            strokeWidth={1.75}
          />
        </button>
      </div>

      {/* Center: Clean 2-Tab Sliding Glass Apple Segmented Control (Workspace | Cài đặt) or LyEd Back Bridge */}
      <div className="shrink-0">
        {activeMainTab === 'lyed' ? (
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              id="topbar-back-to-workspace-btn"
              type="button"
              onClick={() => onMainTabChange('workspace')}
              title="Quay lại không gian dựng chính"
              className="h-[30px] px-2.5 sm:px-3 rounded-full bg-[#1F1F24] hover:bg-[#28282F] active:bg-[#2F2F38] active:scale-[0.975] border border-white/[0.10] shadow-apple-sm text-[12px] sm:text-[12.5px] font-medium text-white/95 hover:text-white flex items-center gap-1.5 whitespace-nowrap transition-[transform,background-color,border-color,color] duration-150"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#0A84FF]" strokeWidth={2} />
              <span>Quay lại Workspace</span>
            </button>
            <div className="hidden sm:flex items-center gap-1.5 h-[26px] px-2.5 rounded-full bg-[#0A84FF]/14 border border-[#0A84FF]/30 text-[11px] font-semibold tracking-[-0.01em] text-[#64D2FF] whitespace-nowrap">
              <Type className="w-3 h-3 text-[#0A84FF]" strokeWidth={2} />
              <span>LyEd · Lyrics Editor</span>
            </div>
          </div>
        ) : (
          <SegmentedControl<'workspace' | 'settings'>
            ariaLabel="Chế độ làm việc"
            size="sm"
            value={activeMainTab}
            onChange={(tab) => onMainTabChange(tab)}
            options={[
              {
                value: 'workspace',
                id: 'topbar-tab-workspace',
                label: 'Workspace',
                icon: <Layout className="w-3.5 h-3.5 hidden sm:block" strokeWidth={1.75} />,
                title: 'Không gian dựng chính',
              },
              {
                value: 'settings',
                id: 'topbar-tab-settings',
                label: 'Cài đặt',
                icon: <Crop className="w-3.5 h-3.5 hidden sm:block" strokeWidth={1.75} />,
                title: 'Căn khung 145:108 & Dải nhạc Hàng 2/5',
              },
            ]}
          />
        )}
      </div>

      {/* Right: Tactile Undo/Redo Capsule + Primary Xuất Video Pill */}
      <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0 sm:flex-1">
        <div className="flex items-center rounded-full bg-[#1F1F24] border border-white/[0.08] shadow-apple-sm p-[2px]">
          <button
            id="topbar-undo-btn"
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title="Hoàn tác (Ctrl+Z)"
            aria-label="Hoàn tác (Ctrl+Z)"
            className="w-6 sm:w-7 h-[26px] rounded-full flex items-center justify-center text-white/85 hover:bg-[#28282F] active:bg-[#2F2F38] active:scale-[0.94] hover:text-white disabled:opacity-25 disabled:pointer-events-none transition-[transform,background-color,color] duration-150"
          >
            <Undo2 className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
          <div className="w-px h-3.5 bg-white/[0.08]" />
          <button
            id="topbar-redo-btn"
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title="Làm lại (Ctrl+Y / Ctrl+Shift+Z)"
            aria-label="Làm lại (Ctrl+Y / Ctrl+Shift+Z)"
            className="w-6 sm:w-7 h-[26px] rounded-full flex items-center justify-center text-white/85 hover:bg-[#28282F] active:bg-[#2F2F38] active:scale-[0.94] hover:text-white disabled:opacity-25 disabled:pointer-events-none transition-[transform,background-color,color] duration-150"
          >
            <Redo2 className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </div>

        <button
          id="open-export-4k-btn"
          type="button"
          onClick={onOpenExportModal}
          title="Xuất video chất lượng cao (4K / 60–120fps)"
          className="h-[30px] px-2.5 sm:px-3.5 rounded-full bg-[#0A84FF] hover:bg-[#2094FF] active:bg-[#0070E0] active:scale-[0.975] text-white font-medium text-[12px] sm:text-[12.5px] tracking-[-0.015em] flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 shadow-[0_2px_10px_rgba(10,132,255,0.28),inset_0_1px_0_rgba(255,255,255,0.20)] transition-[transform,background-color,box-shadow] duration-150"
        >
          <Share className="w-3.5 h-3.5 shrink-0" strokeWidth={1.85} />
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
          className="hidden md:flex lg:hidden w-8 h-8 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:bg-[#2F2F38] active:scale-[0.97] border border-white/[0.08] shadow-apple-sm items-center justify-center text-white/80 hover:text-white transition-[transform,background-color,color] duration-150 shrink-0"
        >
          <PanelRight className="w-4 h-4" strokeWidth={1.75} />
        </button>
      </div>
    </header>
  );
}
