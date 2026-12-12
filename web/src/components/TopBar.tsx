'use client';

import React, { useRef } from 'react';
import {
  CheckCircle2,
  Download,
  FileJson,
  Film,
  FolderKanban,
  LayoutGrid,
  Mic2,
  PanelLeft,
  PanelRight,
  Plus,
  Sparkles,
  Upload,
} from 'lucide-react';
import { ProjectConfig } from '../../../shared/schema';
import { LoadedMediaStatus, WorkflowStep } from '@/lib/studio-types';

interface TopBarProps {
  config: ProjectConfig;
  projectCount: number;
  activeExportCount: number;
  activeStep: WorkflowStep;
  allControlsMode: boolean;
  mediaStatus: LoadedMediaStatus;
  onToggleAllControlsMode: () => void;
  onStepChange: (step: WorkflowStep) => void;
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

const WORKFLOW_STEPS: Array<{
  step: WorkflowStep;
  short: string;
  compact: string;
  label: string;
}> = [
  { step: 1, short: 'B1', compact: 'BGM & V1', label: 'BGM & Video 01' },
  { step: 2, short: 'B2', compact: 'Khung 6.58', label: 'Khung 6.58 & Theme' },
  { step: 3, short: 'B3', compact: 'Video 02', label: 'Video 02 (Cắt & Căn)' },
  { step: 4, short: 'B4', compact: 'Lyrics', label: 'Lyrics & Timing' },
];

export default function TopBar({
  config,
  projectCount,
  activeExportCount,
  activeStep,
  allControlsMode,
  mediaStatus,
  onToggleAllControlsMode,
  onStepChange,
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

  const isStepCompleted = (step: WorkflowStep): boolean => {
    switch (step) {
      case 1:
        return mediaStatus.bgmLoaded || mediaStatus.video01Loaded || config.bgm.duration > 0;
      case 2:
        return config.activeBar.aspectRatio > 0 && Boolean(config.header.songTitle?.trim());
      case 3:
        return config.activeBar.alignmentConfirmed;
      case 4:
        return config.lyrics.length > 0;
      default:
        return false;
    }
  };

  return (
    <header
      id="studio-top-bar"
      className="h-12 min-h-[48px] bg-studio-panel border-b border-studio-border px-2.5 sm:px-3 flex items-center justify-between gap-2 select-none shrink-0"
    >
      {/* Left: Brand + Projects Switcher + Inline Project Name */}
      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
        {/* Tablet Left Drawer Button (768px - 1279px) */}
        <button
          id="tablet-left-drawer-btn"
          type="button"
          onClick={onToggleTabletLeftDrawer}
          title="Mở bảng Media / Bước (Tablet)"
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
          className="hidden sm:block h-7 min-w-[76px] max-w-[175px] w-full rounded-md bg-studio-surface/50 hover:bg-studio-surface focus:bg-studio-surface border border-studio-border/60 focus:border-studio-cyan px-2 text-xs font-medium text-slate-100 transition-colors focus:outline-none truncate"
        />
      </div>

      {/* Center: Distinct B1 -> B4 Mode Switcher + "Tất cả" Toggle */}
      <nav
        aria-label="Chế độ làm việc 4 bước"
        className="flex items-center bg-studio-bg p-0.5 rounded-lg border border-studio-border gap-0.5 shrink-0"
      >
        {WORKFLOW_STEPS.map((item) => {
          const isActive = !allControlsMode && activeStep === item.step;
          const completed = isStepCompleted(item.step);

          return (
            <button
              key={item.step}
              id={`workflow-step-btn-${item.step}`}
              type="button"
              onClick={() => onStepChange(item.step)}
              className={`h-7 px-2 rounded-md text-xs font-medium flex items-center gap-1.5 transition-all whitespace-nowrap ${
                isActive
                  ? 'bg-studio-cyan text-slate-950 font-semibold shadow-sm'
                  : 'text-slate-300 hover:text-white hover:bg-studio-surface'
              }`}
            >
              <span
                className={`px-1 rounded text-[10px] font-mono ${
                  isActive
                    ? 'bg-slate-950/20 text-slate-950'
                    : 'bg-studio-surface text-studio-cyan'
                }`}
              >
                {item.short}
              </span>
              <span className="hidden lg:inline 2xl:hidden">{item.compact}</span>
              <span className="hidden 2xl:inline">{item.label}</span>
              {item.step === 3 && completed ? (
                <CheckCircle2
                  className={`w-3.5 h-3.5 ${
                    isActive ? 'text-slate-950' : 'text-studio-spotify'
                  }`}
                />
              ) : (
                completed && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isActive ? 'bg-slate-950' : 'bg-studio-spotify'
                    }`}
                  />
                )
              )}
            </button>
          );
        })}

        <div className="w-px h-4 bg-studio-border mx-0.5 hidden sm:block" />

        <button
          id="workflow-all-controls-btn"
          type="button"
          onClick={onToggleAllControlsMode}
          title="Hiện đầy đủ toàn bộ bảng điều khiển cùng lúc"
          className={`hidden sm:flex h-7 px-2 rounded-md text-xs font-medium items-center gap-1 transition-all whitespace-nowrap ${
            allControlsMode
              ? 'bg-studio-cyan text-slate-950 font-semibold shadow-sm'
              : 'text-slate-300 hover:text-white hover:bg-studio-surface'
          }`}
        >
          <LayoutGrid className="w-3 h-3" />
          <span className="hidden xl:inline">Tất cả</span>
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

        {/* Tablet Right Drawer Button (768px - 1279px) */}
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
