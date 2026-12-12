'use client';

import React, { useRef } from 'react';
import {
  Crop,
  Download,
  FileJson,
  Film,
  FolderKanban,
  Layout,
  Mic2,
  PanelLeft,
  PanelRight,
  Plus,
  Redo2,
  Sparkles,
  Undo2,
  Upload,
} from 'lucide-react';
import { ProjectConfig } from '../../../shared/schema';
import { StudioMainTab } from '@/lib/studio-types';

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
  onProjectNameChange: (name: string) => void;
  onOpenProjectDrawer: () => void;
  onCreateNewProject: () => void;
  onOpenTapSync: () => void;
  onDownloadProjectJson: () => void;
  onImportProjectJson: (file: File) => void;
  onLoadSyntheticDemo: () => void;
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
  onProjectNameChange,
  onOpenProjectDrawer,
  onCreateNewProject,
  onOpenTapSync,
  onDownloadProjectJson,
  onImportProjectJson,
  onLoadSyntheticDemo,
  onOpenExportModal,
  onToggleTabletLeftDrawer,
  onToggleTabletRightDrawer,
}: TopBarProps) {
  const importInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <header
      id="studio-top-bar"
      className="h-12 min-h-[48px] bg-studio-panel border-b border-studio-border px-2.5 sm:px-3 flex items-center justify-between gap-2 select-none shrink-0"
    >
      {/* Left: Brand + Projects Switcher + Inline Project Name + Undo/Redo */}
      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
        <button
          id="tablet-left-drawer-btn"
          type="button"
          onClick={onToggleTabletLeftDrawer}
          title="Mở bảng Media / Lyrics (Tablet)"
          className="hidden md:flex xl:hidden w-7 h-7 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border items-center justify-center text-slate-200 shrink-0"
        >
          <PanelLeft className="w-3.5 h-3.5" />
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="w-7 h-7 rounded-md bg-studio-cyan/15 border border-studio-cyan/40 flex items-center justify-center text-studio-cyan">
            <Film className="w-4 h-4" />
          </div>
          <h1 className="text-xs sm:text-sm font-bold tracking-tight text-white hidden sm:block">
            Vibe
          </h1>
        </div>

        <button
          id="open-projects-drawer-btn"
          type="button"
          onClick={onOpenProjectDrawer}
          title="Quản lý & chuyển đổi dự án"
          className="h-7 px-2 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-200 flex items-center gap-1.5 shrink-0 transition-colors"
        >
          <FolderKanban className="w-3.5 h-3.5 text-studio-cyan" />
          <span className="hidden 2xl:inline">Dự án</span>
          <span className="px-1 rounded bg-studio-bg text-[10px] font-mono text-studio-cyan">
            {projectCount}
          </span>
        </button>

        <button
          id="quick-new-project-btn"
          type="button"
          onClick={onCreateNewProject}
          title="Tạo dự án mới"
          className="hidden sm:flex w-7 h-7 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border items-center justify-center text-slate-200 hover:text-studio-cyan shrink-0 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>

        <input
          id="project-name-input"
          type="text"
          value={config.projectName}
          onChange={(e) => onProjectNameChange(e.target.value)}
          placeholder="Tên dự án..."
          aria-label="Tên dự án"
          className="hidden sm:block h-7 min-w-[76px] max-w-[165px] w-full rounded-md bg-studio-surface/50 hover:bg-studio-surface focus:bg-studio-surface border border-studio-border/60 focus:border-studio-cyan px-2 text-xs font-medium text-slate-100 transition-colors focus:outline-none truncate"
        />

        {/* Visible Undo & Redo Controls */}
        <div className="flex items-center bg-studio-bg rounded-md border border-studio-border p-0.5 gap-0.5 shrink-0">
          <button
            id="topbar-undo-btn"
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title="Hoàn tác (Ctrl+Z)"
            aria-label="Hoàn tác (Ctrl+Z)"
            className="w-6 h-6 rounded flex items-center justify-center text-slate-200 hover:bg-studio-surface hover:text-studio-cyan disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            id="topbar-redo-btn"
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title="Làm lại (Ctrl+Y / Ctrl+Shift+Z)"
            aria-label="Làm lại (Ctrl+Y / Ctrl+Shift+Z)"
            className="w-6 h-6 rounded flex items-center justify-center text-slate-200 hover:bg-studio-surface hover:text-studio-cyan disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Center: Streamlined 2-Tab Navigation (Workspace | Cài đặt) */}
      <nav
        aria-label="Chế độ chính"
        className="flex items-center bg-studio-bg p-0.5 rounded-lg border border-studio-border gap-1 shrink-0"
      >
        <button
          id="topbar-tab-workspace"
          type="button"
          onClick={() => onMainTabChange('workspace')}
          className={`h-7 px-3 rounded-md text-xs font-medium flex items-center gap-1.5 transition-all whitespace-nowrap ${
            activeMainTab === 'workspace'
              ? 'bg-studio-cyan text-slate-950 font-bold shadow-sm'
              : 'text-slate-300 hover:text-white hover:bg-studio-surface'
          }`}
        >
          <Layout className="w-3.5 h-3.5" />
          <span>Workspace</span>
        </button>

        <button
          id="topbar-tab-settings"
          type="button"
          onClick={() => onMainTabChange('settings')}
          className={`h-7 px-3 rounded-md text-xs font-medium flex items-center gap-1.5 transition-all whitespace-nowrap ${
            activeMainTab === 'settings'
              ? 'bg-studio-cyan text-slate-950 font-bold shadow-sm'
              : 'text-slate-300 hover:text-white hover:bg-studio-surface'
          }`}
        >
          <Crop className="w-3.5 h-3.5" />
          <span>Cài đặt</span>
        </button>
      </nav>

      {/* Right: Studio Actions */}
      <div className="flex items-center justify-end gap-1 sm:gap-1.5 shrink-0 flex-1">
        <button
          id="load-demo-btn"
          type="button"
          onClick={onLoadSyntheticDemo}
          title="Nạp nhạc nền & Spotify Demo tổng hợp"
          className="hidden md:flex h-7 px-2 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-200 items-center gap-1 transition-colors"
        >
          <Sparkles className="w-3.5 h-3.5 text-studio-spotify" />
          <span className="hidden 2xl:inline">Demo</span>
        </button>

        <button
          id="open-tapsync-btn"
          type="button"
          onClick={onOpenTapSync}
          title="Mở trình gõ nhịp Tap-Sync Lyrics"
          className="h-7 px-2 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs font-medium text-slate-100 flex items-center gap-1.5 transition-colors"
        >
          <Mic2 className="w-3.5 h-3.5 text-studio-cyan" />
          <span className="hidden lg:inline">Tap-Sync</span>
        </button>

        <input
          ref={importInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImportProjectJson(f);
            e.target.value = '';
          }}
        />

        <button
          id="import-project-json-btn"
          type="button"
          onClick={() => importInputRef.current?.click()}
          title="Mở file project.json"
          className="hidden sm:flex h-7 px-2 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-300 hover:text-white items-center gap-1 transition-colors"
        >
          <Upload className="w-3.5 h-3.5" />
        </button>

        <button
          id="download-project-json-btn"
          type="button"
          onClick={onDownloadProjectJson}
          title="Tải cấu hình project.json"
          className="hidden md:flex h-7 px-2 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-200 items-center gap-1 transition-colors"
        >
          <FileJson className="w-3.5 h-3.5 text-amber-400" />
          <span className="hidden 2xl:inline">JSON</span>
        </button>

        <button
          id="open-export-4k-btn"
          type="button"
          onClick={onOpenExportModal}
          className="h-7 px-2.5 sm:px-3 rounded-md bg-studio-cyan hover:bg-[#2be4e5] text-slate-950 font-bold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors shadow-sm"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Xuất 4K</span>
          {activeExportCount > 0 && (
            <span className="px-1 rounded-full bg-slate-950 text-studio-cyan text-[10px] font-mono">
              {activeExportCount}
            </span>
          )}
        </button>

        <button
          id="tablet-right-drawer-btn"
          type="button"
          onClick={onToggleTabletRightDrawer}
          title="Mở bảng Inspector (Tablet)"
          className="hidden md:flex xl:hidden w-7 h-7 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border items-center justify-center text-slate-200 shrink-0"
        >
          <PanelRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
}
