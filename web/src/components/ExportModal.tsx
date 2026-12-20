'use client';

import React, { useState } from 'react';
import { ChevronRight, Download, FileJson, Share, X } from 'lucide-react';
import { ProjectConfig, getOutputDimensions } from '../../../shared/schema';
import SegmentedControl from './ui/SegmentedControl';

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
    onClose();
  };

  return (
    <div
      id="export-4k-modal"
      className="fixed inset-0 z-50 bg-black/72 backdrop-blur-md animate-apple-backdrop flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[420px] apple-glass shadow-apple-sheet animate-apple-sheet rounded-[20px] overflow-hidden"
      >
        {/* Sheet Header */}
        <div className="h-12 px-5 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Share className="w-4 h-4 text-[#0A84FF]" strokeWidth={1.85} />
            <h2 className="text-[14.5px] font-semibold text-white tracking-[-0.018em]">
              Xuất Video
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-7 h-7 rounded-full hover:bg-white/[0.08] active:scale-[0.94] flex items-center justify-center text-white/55 hover:text-white transition-[transform,background-color,color] duration-150"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5">
          {/* 1. Resolution Segmented Control */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-medium tracking-[-0.01em] text-white/90">
                Độ phân giải
              </span>
              <span className="text-[11.5px] font-mono tabular-nums text-[rgba(235,235,245,0.56)]">
                {dims.width} × {dims.height}
              </span>
            </div>
            <SegmentedControl<'4k' | '1440p' | '1080p'>
              ariaLabel="Độ phân giải xuất"
              fullWidth
              size="md"
              value={config.render.resolution}
              onChange={(resKey) =>
                onUpdateConfig((prev) => ({
                  ...prev,
                  render: { ...prev.render, resolution: resKey },
                }))
              }
              options={[
                { value: '4k', id: 'export-res-4k', label: '4K Ultra' },
                { value: '1440p', id: 'export-res-1440p', label: '2K QHD' },
                { value: '1080p', id: 'export-res-1080p', label: 'Full HD' },
              ]}
            />
          </div>

          {/* 2. FPS Segmented Control */}
          <div className="space-y-2">
            <span className="block text-[12.5px] font-medium tracking-[-0.01em] text-white/90">
              Tốc độ khung hình
            </span>
            <SegmentedControl<60 | 30 | 120>
              ariaLabel="Tốc độ khung hình"
              fullWidth
              size="md"
              value={config.render.fps}
              onChange={(fpsVal) =>
                onUpdateConfig((prev) => ({
                  ...prev,
                  render: { ...prev.render, fps: fpsVal },
                }))
              }
              options={[
                { value: 60, id: 'export-fps-60', label: '60 FPS' },
                { value: 30, id: 'export-fps-30', label: '30 FPS' },
                { value: 120, id: 'export-fps-120', label: '120 FPS' },
              ]}
            />
          </div>

          {/* 3. Primary Export Button */}
          <button
            id="start-background-export-btn"
            type="button"
            onClick={handleExportClick}
            className="w-full h-11 rounded-full bg-[#0A84FF] hover:bg-[#2094FF] active:bg-[#0070E0] active:scale-[0.98] text-white font-semibold text-[14px] tracking-[-0.015em] flex items-center justify-center gap-2 shadow-[0_6px_20px_rgba(10,132,255,0.32),inset_0_1px_0_rgba(255,255,255,0.20)] transition-[transform,background-color,box-shadow] duration-150"
          >
            <Download className="w-4 h-4" strokeWidth={2} />
            <span>Xuất Video (Chạy nền)</span>
          </button>

          {/* Advanced Disclosure */}
          <div className="pt-2 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="text-[12px] text-[rgba(235,235,245,0.56)] hover:text-white flex items-center gap-1.5 transition-colors"
            >
              <ChevronRight
                strokeWidth={1.75}
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  showAdvanced ? 'rotate-90' : ''
                }`}
              />
              <span>Tùy chọn nâng cao</span>
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-2.5 text-xs animate-apple-pop">
                <button
                  type="button"
                  onClick={onDownloadProjectJson}
                  className="w-full h-8 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:bg-[#2F2F38] active:scale-[0.98] border border-white/[0.08] shadow-apple-sm text-white/90 flex items-center justify-center gap-1.5 transition-[transform,background-color] duration-150"
                >
                  <FileJson className="w-3.5 h-3.5 text-[#0A84FF]" strokeWidth={1.75} />
                  <span>Tải cấu hình project.json</span>
                </button>
                <div className="space-y-1.5 pt-1">
                  <div className="text-[11px] text-[rgba(235,235,245,0.48)]">
                    Link nguồn media trực tiếp (bỏ trống để tự tải từ trình duyệt):
                  </div>
                  <input
                    type="url"
                    value={video01Url}
                    onChange={(e) => setVideo01Url(e.target.value)}
                    placeholder="URL Video 01 (tùy chọn)"
                    className="w-full h-8 px-2.5 text-[12px] apple-input"
                  />
                  <input
                    type="url"
                    value={video02Url}
                    onChange={(e) => setVideo02Url(e.target.value)}
                    placeholder="URL Video 02 (tùy chọn)"
                    className="w-full h-8 px-2.5 text-[12px] apple-input"
                  />
                  <input
                    type="url"
                    value={bgmUrl}
                    onChange={(e) => setBgmUrl(e.target.value)}
                    placeholder="URL Nhạc nền BGM (tùy chọn)"
                    className="w-full h-8 px-2.5 text-[12px] apple-input"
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
