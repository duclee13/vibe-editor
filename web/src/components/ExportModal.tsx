'use client';

import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Download, FileJson, X } from 'lucide-react';
import { ProjectConfig, getOutputDimensions } from '../../../shared/schema';

export interface StartBackgroundExportPayload {
  manualUrls?: {
    video01Url?: string;
    video02Url?: string;
    bgmUrl?: string;
  };
}

interface ExportModalProps {
  isOpen: boolean;
  config: ProjectConfig;
  onClose: () => void;
  onDownloadProjectJson: () => void;
  onStartBackgroundExport: (payload: StartBackgroundExportPayload) => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

export default function ExportModal({
  isOpen,
  config,
  onClose,
  onDownloadProjectJson,
  onStartBackgroundExport,
  onUpdateConfig,
}: ExportModalProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [video01Url, setVideo01Url] = useState('');
  const [video02Url, setVideo02Url] = useState('');
  const [bgmUrl, setBgmUrl] = useState('');

  if (!isOpen) return null;

  const dims = getOutputDimensions(config.render);

  const handleExportClick = () => {
    const hasManualUrls =
      Boolean(video01Url.trim()) ||
      Boolean(video02Url.trim()) ||
      Boolean(bgmUrl.trim());

    onStartBackgroundExport(
      hasManualUrls
        ? {
            manualUrls: {
              video01Url: video01Url.trim() || undefined,
              video02Url: video02Url.trim() || undefined,
              bgmUrl: bgmUrl.trim() || undefined,
            },
          }
        : {}
    );
    // Close modal immediately — progress runs smoothly in the bottom-right widget!
    onClose();
  };

  return (
    <div
      id="export-4k-modal"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-studio-panel border border-studio-border rounded-2xl shadow-2xl overflow-hidden"
      >
        {/* Clean CapCut Header */}
        <div className="h-12 px-5 border-b border-studio-border flex items-center justify-between">
          <h2 className="text-sm font-bold text-white">Xuất Video</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-7 h-7 rounded-md hover:bg-studio-surface flex items-center justify-center text-slate-400 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Minimal 2-Control Body */}
        <div className="p-5 space-y-5">
          {/* 1. Độ phân giải */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">Độ phân giải</span>
              <span className="text-[11px] font-mono text-slate-400">
                {dims.width} × {dims.height}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['4k', '4K'],
                  ['1440p', '2K'],
                  ['1080p', 'Full HD'],
                ] as const
              ).map(([resKey, label]) => {
                const active = config.render.resolution === resKey;
                return (
                  <button
                    key={resKey}
                    id={`export-res-${resKey}`}
                    type="button"
                    onClick={() =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        render: { ...prev.render, resolution: resKey },
                      }))
                    }
                    className={`h-10 rounded-lg border text-xs font-semibold transition-all ${
                      active
                        ? 'bg-studio-cyan/15 border-studio-cyan text-studio-cyan shadow-sm'
                        : 'bg-studio-surface border-studio-border text-slate-300 hover:border-slate-500 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. FPS */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-200">FPS</span>
            <div className="grid grid-cols-3 gap-2">
              {([60, 30, 120] as const).map((fpsVal) => {
                const active = config.render.fps === fpsVal;
                return (
                  <button
                    key={fpsVal}
                    id={`export-fps-${fpsVal}`}
                    type="button"
                    onClick={() =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        render: { ...prev.render, fps: fpsVal },
                      }))
                    }
                    className={`h-10 rounded-lg border text-xs font-semibold transition-all ${
                      active
                        ? 'bg-studio-cyan/15 border-studio-cyan text-studio-cyan shadow-sm'
                        : 'bg-studio-surface border-studio-border text-slate-300 hover:border-slate-500 hover:text-white'
                    }`}
                  >
                    {fpsVal} FPS
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. One Clean Primary CTA */}
          <button
            id="start-background-export-btn"
            type="button"
            onClick={handleExportClick}
            className="w-full h-11 rounded-xl bg-studio-cyan hover:bg-[#2ae3e4] text-slate-950 font-bold text-sm flex items-center justify-center gap-2 shadow-lg transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>Xuất Video</span>
          </button>

          {/* Subtle Collapsed Advanced Disclosure */}
          <div className="pt-1 border-t border-studio-border/70">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="text-[11px] text-slate-400 hover:text-slate-200 flex items-center gap-1 transition-colors"
            >
              {showAdvanced ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
              <span>Nâng cao</span>
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-2.5 text-xs">
                <button
                  type="button"
                  onClick={onDownloadProjectJson}
                  className="w-full h-8 rounded-lg bg-studio-surface hover:bg-studio-elevated border border-studio-border text-slate-200 flex items-center justify-center gap-1.5"
                >
                  <FileJson className="w-3.5 h-3.5 text-amber-400" />
                  <span>Tải file project.json</span>
                </button>
                <div className="space-y-1.5 pt-1">
                  <div className="text-[10px] text-slate-400">
                    Link nguồn media tùy chọn (bỏ trống để tự động tải tệp từ trình duyệt):
                  </div>
                  <input
                    type="url"
                    value={video01Url}
                    onChange={(e) => setVideo01Url(e.target.value)}
                    placeholder="URL Video 01 (tùy chọn)"
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-[11px] text-white focus:outline-none focus:border-studio-cyan"
                  />
                  <input
                    type="url"
                    value={video02Url}
                    onChange={(e) => setVideo02Url(e.target.value)}
                    placeholder="URL Video 02 (tùy chọn)"
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-[11px] text-white focus:outline-none focus:border-studio-cyan"
                  />
                  <input
                    type="url"
                    value={bgmUrl}
                    onChange={(e) => setBgmUrl(e.target.value)}
                    placeholder="URL Nhạc nền BGM (tùy chọn)"
                    className="w-full h-7 rounded bg-studio-bg border border-studio-border px-2 text-[11px] text-white focus:outline-none focus:border-studio-cyan"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
