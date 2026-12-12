'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  CloudUpload,
  FileJson,
  Link2,
  Rocket,
  Server,
  X,
} from 'lucide-react';
import {
  ProjectConfig,
  getOutputDimensions,
} from '../../../shared/schema';
import { WorkflowStep } from '@/lib/studio-types';

export interface StartBackgroundExportPayload {
  uploadMethod: 'release-drop' | 'direct-urls';
  video01Url?: string;
  video02Url?: string;
  bgmUrl?: string;
}

interface ExportModalProps {
  isOpen: boolean;
  config: ProjectConfig;
  onClose: () => void;
  onGoToStep: (step: WorkflowStep) => void;
  onDownloadProjectJson: () => void;
  onStartBackgroundExport: (payload: StartBackgroundExportPayload) => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

export default function ExportModal({
  isOpen,
  config,
  onClose,
  onGoToStep,
  onDownloadProjectJson,
  onStartBackgroundExport,
  onUpdateConfig,
}: ExportModalProps) {
  const [uploadMethod, setUploadMethod] = useState<'release-drop' | 'direct-urls'>('direct-urls');
  const [video01Url, setVideo01Url] = useState('');
  const [video02Url, setVideo02Url] = useState('');
  const [bgmUrl, setBgmUrl] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  if (!isOpen) return null;

  const dims = getOutputDimensions(config.render);

  const handleLaunchBackgroundJob = () => {
    setValidationError(null);
    if (uploadMethod === 'direct-urls') {
      if (!video01Url.trim() || !video02Url.trim() || !bgmUrl.trim()) {
        setValidationError(
          'Vui lòng nhập đủ 3 Direct URL (Video 01, Video 02, BGM) hoặc chuyển sang tab GitHub Release (2GB/file).'
        );
        return;
      }
    }

    onStartBackgroundExport({
      uploadMethod,
      video01Url: video01Url.trim(),
      video02Url: video02Url.trim(),
      bgmUrl: bgmUrl.trim(),
    });
    // Close modal immediately — progress runs non-blocking in the bottom-right corner card!
    onClose();
  };

  return (
    <div
      id="export-4k-modal"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl max-h-[90vh] bg-studio-panel border border-studio-border rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="h-12 px-4 border-b border-studio-border bg-studio-bg/80 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-studio-cyan" />
            <h2 className="text-sm font-bold text-white">
              Xuất Video 4K Chạy Nền (FFmpeg + Google Skia VM)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded hover:bg-studio-surface flex items-center justify-center text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {!config.activeBar.alignmentConfirmed && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/40 p-3 flex items-center justify-between gap-2 text-xs text-amber-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  Chưa khóa xác nhận khớp thanh `6.58:1` ở Bước 3 (vẫn có thể xuất ngay nếu đã căn chuẩn).
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoToStep(3);
                }}
                className="px-2.5 py-1 rounded bg-amber-400/20 hover:bg-amber-400/30 text-amber-100 font-medium shrink-0"
              >
                Mở Bước 3
              </button>
            </div>
          )}

          {/* Resolution & FPS */}
          <div className="rounded-lg bg-studio-surface border border-studio-border p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">
                1. Chất Lượng Thành Phẩm (H.264 CRF 16 · AAC 320kbps)
              </span>
              <span className="font-mono text-xs text-studio-cyan font-semibold">
                {dims.width}×{dims.height}px · {config.render.fps}fps
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1.5">
                  Độ phân giải
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['4k', '4K Ultra'],
                      ['1440p', '2K 1440p'],
                      ['1080p', 'Full HD'],
                    ] as const
                  ).map(([resKey, label]) => (
                    <button
                      key={resKey}
                      type="button"
                      onClick={() =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          render: { ...prev.render, resolution: resKey },
                        }))
                      }
                      className={`h-8 rounded border text-xs font-medium transition-colors ${
                        config.render.resolution === resKey
                          ? 'bg-studio-cyan/15 border-studio-cyan text-studio-cyan font-semibold'
                          : 'bg-studio-bg border-studio-border text-slate-300'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1.5">
                  Tốc độ khung hình
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {([60, 120, 30] as const).map((fpsVal) => (
                    <button
                      key={fpsVal}
                      type="button"
                      onClick={() =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          render: { ...prev.render, fps: fpsVal },
                        }))
                      }
                      className={`h-8 rounded border text-xs font-medium transition-colors ${
                        config.render.fps === fpsVal
                          ? 'bg-studio-cyan/15 border-studio-cyan text-studio-cyan font-semibold'
                          : 'bg-studio-bg border-studio-border text-slate-300'
                      }`}
                    >
                      {fpsVal} FPS
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Media Delivery Mode */}
          <div className="rounded-lg bg-studio-surface border border-studio-border p-3.5 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-semibold text-white">
                2. Nguồn Media Gốc Cho GitHub Actions VM
              </span>
              <div className="flex bg-studio-bg p-0.5 rounded-md border border-studio-border text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setUploadMethod('direct-urls');
                    setValidationError(null);
                  }}
                  className={`px-2.5 py-1 rounded transition-colors flex items-center gap-1 ${
                    uploadMethod === 'direct-urls'
                      ? 'bg-studio-cyan text-slate-950 font-semibold'
                      : 'text-slate-300'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>3 Direct URLs (1-Chạm)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUploadMethod('release-drop');
                    setValidationError(null);
                  }}
                  className={`px-2.5 py-1 rounded transition-colors flex items-center gap-1 ${
                    uploadMethod === 'release-drop'
                      ? 'bg-studio-cyan text-slate-950 font-semibold'
                      : 'text-slate-300'
                  }`}
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  <span>GitHub Release (2GB/file)</span>
                </button>
              </div>
            </div>

            {uploadMethod === 'direct-urls' ? (
              <div className="space-y-2 text-xs">
                <p className="text-slate-300">
                  Dán 3 link trực tiếp (Cloudflare R2 / S3 / Drive direct). Bấm <strong>Xuất Video 4K</strong> để đóng hộp thoại ngay và theo dõi tiến trình ở <strong>góc phải dưới màn hình</strong>:
                </p>
                <input
                  type="url"
                  value={video01Url}
                  onChange={(e) => setVideo01Url(e.target.value)}
                  placeholder="Direct URL Video 01 (https://.../video01.mp4)"
                  className="w-full h-8 rounded bg-studio-bg border border-studio-border px-2.5 text-xs text-white focus:outline-none focus:border-studio-cyan"
                />
                <input
                  type="url"
                  value={video02Url}
                  onChange={(e) => setVideo02Url(e.target.value)}
                  placeholder="Direct URL Video 02 (https://.../video02.mp4)"
                  className="w-full h-8 rounded bg-studio-bg border border-studio-border px-2.5 text-xs text-white focus:outline-none focus:border-studio-cyan"
                />
                <input
                  type="url"
                  value={bgmUrl}
                  onChange={(e) => setBgmUrl(e.target.value)}
                  placeholder="Direct URL BGM Audio (https://.../bgm.mp3)"
                  className="w-full h-8 rounded bg-studio-bg border border-studio-border px-2.5 text-xs text-white focus:outline-none focus:border-studio-cyan"
                />
              </div>
            ) : (
              <p className="text-xs text-slate-300 leading-relaxed">
                Hệ thống sẽ tạo <strong>GitHub Prerelease</strong> đính kèm sẵn <code>project.json</code> ở chế độ chạy nền và ghim thẻ tiến trình xuống <strong>góc phải dưới</strong>. Từ thẻ góc phải, bạn mở trang kéo-thả 3 file (tối đa 2GB/file) rồi bấm <strong>Kích hoạt Render</strong> bất cứ lúc nào trong khi vẫn tự do dựng dự án mới!
              </p>
            )}

            {validationError && (
              <div className="rounded bg-rose-500/15 border border-rose-500/40 p-2.5 text-xs text-rose-200">
                {validationError}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="h-14 px-4 py-2.5 border-t border-studio-border bg-studio-bg/80 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onDownloadProjectJson}
            className="h-9 px-3 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-200 flex items-center gap-1.5"
          >
            <FileJson className="w-3.5 h-3.5 text-amber-400" />
            <span>Tải project.json</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3.5 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-200"
            >
              Đóng
            </button>
            <button
              id="start-background-export-btn"
              type="button"
              onClick={handleLaunchBackgroundJob}
              className="h-9 px-4 rounded-md bg-studio-cyan hover:bg-[#2ae3e4] text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-sm transition-colors"
            >
              <Rocket className="w-3.5 h-3.5" />
              <span>Xuất Video 4K (Chạy Nền)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
