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
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[420px] apple-glass shadow-apple-sheet rounded-[20px] overflow-hidden"
      >
        {/* Sheet Header */}
        <div className="h-12 px-5 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Share className="w-4 h-4 text-[#0A84FF]" />
            <h2 className="text-[14.5px] font-semibold text-white tracking-[-0.01em]">
              Xuất Video
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-7 h-7 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-white/55 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5">
          {/* 1. Resolution Segmented Control */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-medium text-white/85">Độ phân giải</span>
              <span className="text-[11.5px] font-mono tabular-nums text-white/50">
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
            <span className="block text-[12.5px] font-medium text-white/85">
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
            className="w-full h-11 rounded-full bg-[#0A84FF] hover:bg-[#2994FF] active:bg-[#0070E0] text-white font-semibold text-[14px] flex items-center justify-center gap-2 shadow-apple-sm transition-all"
          >
            <Download className="w-4 h-4" />
            <span>Xuất Video (Chạy nền)</span>
          </button>

          {/* Advanced Disclosure */}
          <div className="pt-2 border-t border-white/[0.07]">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="text-[12px] text-white/50 hover:text-white/85 flex items-center gap-1.5 transition-colors"
            >
              <ChevronRight
                className={`w-3.5 h-3.5 transition-transform duration-150 ${
                  showAdvanced ? 'rotate-90' : ''
                }`}
              />
              <span>Tùy chọn nâng cao</span>
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-2.5 text-xs">
                <button
                  type="button"
                  onClick={onDownloadProjectJson}
                  className="w-full h-8 rounded-lg bg-white/[0.055] hover:bg-white/[0.09] border border-white/[0.08] text-white/85 flex items-center justify-center gap-1.5 transition-colors"
                >
                  <FileJson className="w-3.5 h-3.5 text-[#0A84FF]" />
                  <span>Tải cấu hình project.json</span>
                </button>
                <div className="space-y-1.5 pt-1">
                  <div className="text-[11px] text-white/45">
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
