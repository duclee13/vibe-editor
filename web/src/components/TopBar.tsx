'use client';

import React, { useRef } from 'react';
import {
  CheckCircle2,
  Download,
  FileJson,
  Film,
  Mic2,
  Sparkles,
  Upload,
} from 'lucide-react';
import { ProjectConfig, VIBE_TEMPLATES } from '../../../shared/schema';
import { WorkflowStep } from '@/lib/studio-types';

interface TopBarProps {
  config: ProjectConfig;
  activeStep: WorkflowStep;
  onStepChange: (step: WorkflowStep) => void;
  onProjectNameChange: (name: string) => void;
  onTemplateChange: (templateId: string) => void;
  onOpenTapSync: () => void;
  onDownloadProjectJson: () => void;
  onImportProjectJson: (file: File) => void;
  onLoadSyntheticDemo: () => void;
  onOpenExportModal: () => void;
}

const WORKFLOW_STEPS: Array<{
  step: WorkflowStep;
  short: string;
  compact: string;
  label: string;
}> = [
  { step: 1, short: 'B1', compact: 'BGM & V1', label: 'BGM & Video 01' },
  { step: 2, short: 'B2', compact: 'Khung 6.58', label: 'Khung 6.58:1' },
  { step: 3, short: 'B3', compact: 'Video 02', label: 'Xác nhận Video 02' },
  { step: 4, short: 'B4', compact: 'Lyrics', label: 'Lyrics & Hiệu ứng' },
];

export default function TopBar({
  config,
  activeStep,
  onStepChange,
  onProjectNameChange,
  onTemplateChange,
  onOpenTapSync,
  onDownloadProjectJson,
  onImportProjectJson,
  onLoadSyntheticDemo,
  onOpenExportModal,
}: TopBarProps) {
  const importInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <header
      id="studio-top-bar"
      className="h-13 min-h-[52px] bg-studio-panel border-b border-studio-border px-3 flex items-center justify-between gap-2 select-none"
    >
      {/* Left: Brand + Template Selector + Inline Project Title */}
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-md bg-studio-cyan/15 border border-studio-cyan/40 flex items-center justify-center text-studio-cyan">
            <Film className="w-4 h-4" />
          </div>
          <h1 className="text-sm font-bold tracking-tight text-white hidden sm:block">
            Vibe Editor
          </h1>
        </div>

        <select
          id="template-selector"
          aria-label="Chọn Template"
          value={config.templateId}
          onChange={(e) => onTemplateChange(e.target.value)}
          className="h-7 max-w-[165px] rounded-md bg-studio-surface border border-studio-border px-2 text-xs text-slate-200 focus:outline-none focus:border-studio-cyan cursor-pointer hidden 2xl:block shrink-0"
        >
          {VIBE_TEMPLATES.map((tpl) => (
            <option key={tpl.id} value={tpl.id} disabled={!tpl.available}>
              {tpl.name} {!tpl.available ? '(Sắp ra mắt)' : ''}
            </option>
          ))}
        </select>

        <div className="h-4 w-px bg-studio-border hidden sm:block shrink-0" />

        <input
          id="project-name-input"
          type="text"
          value={config.projectName}
          onChange={(e) => onProjectNameChange(e.target.value)}
          placeholder="Tên dự án..."
          aria-label="Tên dự án"
          className="h-7 min-w-[96px] max-w-[190px] w-full rounded-md bg-studio-surface/50 hover:bg-studio-surface focus:bg-studio-surface border border-studio-border/60 focus:border-studio-cyan px-2 text-xs font-medium text-slate-100 transition-colors focus:outline-none truncate"
        />
      </div>

      {/* Center: 4-Step CapCut Workflow Switcher */}
      <nav
        aria-label="Luồng 4 bước dựng video"
        className="flex items-center bg-studio-bg p-1 rounded-lg border border-studio-border gap-1 shrink-0"
      >
        {WORKFLOW_STEPS.map((item) => {
          const isActive = activeStep === item.step;
          const isStep3Confirmed = item.step === 3 && config.activeBar.alignmentConfirmed;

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
                className={`px-1 py-0.2 rounded text-[10px] font-mono ${
                  isActive
                    ? 'bg-slate-950/20 text-slate-950'
                    : 'bg-studio-surface text-studio-cyan'
                }`}
              >
                {item.short}
              </span>
              <span className="hidden lg:inline 2xl:hidden">{item.compact}</span>
              <span className="hidden 2xl:inline">{item.label}</span>
              {isStep3Confirmed && (
                <CheckCircle2
                  className={`w-3.5 h-3.5 ${
                    isActive ? 'text-slate-950' : 'text-studio-spotify'
                  }`}
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Right: Studio Actions */}
      <div className="flex items-center justify-end gap-1.5 shrink-0 flex-1">
        <button
          id="load-demo-btn"
          type="button"
          onClick={onLoadSyntheticDemo}
          title="Nạp nhạc nền & Spotify Demo tổng hợp để thử nghiệm ngay"
          className="h-7 px-2.5 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-200 flex items-center gap-1.5 transition-colors"
        >
          <Sparkles className="w-3.5 h-3.5 text-studio-spotify" />
          <span className="hidden lg:inline">Nạp Demo</span>
        </button>

        <button
          id="open-tapsync-btn"
          type="button"
          onClick={onOpenTapSync}
          className="h-7 px-2.5 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs font-medium text-slate-100 flex items-center gap-1.5 transition-colors"
        >
          <Mic2 className="w-3.5 h-3.5 text-studio-cyan" />
          <span className="hidden sm:inline">Tap-Sync Lyrics</span>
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
          title="Mở file project.json đã lưu"
          className="h-7 px-2 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-300 hover:text-white flex items-center gap-1 transition-colors"
        >
          <Upload className="w-3.5 h-3.5" />
          <span className="hidden 2xl:inline">Mở JSON</span>
        </button>

        <button
          id="download-project-json-btn"
          type="button"
          onClick={onDownloadProjectJson}
          title="Tải cấu hình project.json"
          className="h-7 px-2.5 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-200 flex items-center gap-1.5 transition-colors"
        >
          <FileJson className="w-3.5 h-3.5 text-amber-400" />
          <span className="hidden xl:inline">project.json</span>
        </button>

        <button
          id="open-export-4k-btn"
          type="button"
          onClick={onOpenExportModal}
          className="h-7 px-3 rounded-md bg-studio-cyan hover:bg-[#2be4e5] text-slate-950 font-semibold text-xs flex items-center gap-1.5 transition-colors shadow-sm"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Xuất 4K</span>
        </button>
      </div>
    </header>
  );
}
