'use client';

import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Loader2,
  Play,
  RefreshCw,
  Trash2,
  Video,
} from 'lucide-react';
import { BackgroundExportJob } from '@/lib/studio-types';

interface BackgroundExportWidgetProps {
  jobs: BackgroundExportJob[];
  onDispatchAwaitingJob: (jobId: string) => void;
  onRefreshJob: (jobId: string) => void;
  onDismissJob: (jobId: string) => void;
}

function getProgressPercent(phase: BackgroundExportJob['phase']): number {
  switch (phase) {
    case 'creating-release':
      return 18;
    case 'uploading-media':
      return 42;
    case 'awaiting-assets':
      return 48;
    case 'dispatching':
    case 'queued':
      return 64;
    case 'in_progress':
      return 82;
    case 'completed':
      return 100;
    case 'failed':
      return 100;
    default:
      return 15;
  }
}

export default function BackgroundExportWidget({
  jobs,
  onDispatchAwaitingJob,
  onRefreshJob,
  onDismissJob,
}: BackgroundExportWidgetProps) {
  const [collapsed, setCollapsed] = useState(false);

  if (jobs.length === 0) return null;

  const activeCount = jobs.filter(
    (j) =>
      j.phase === 'creating-release' ||
      j.phase === 'uploading-media' ||
      j.phase === 'dispatching' ||
      j.phase === 'queued' ||
      j.phase === 'in_progress'
  ).length;
  const completedCount = jobs.filter((j) => j.phase === 'completed').length;

  const resLabel = (res: BackgroundExportJob['resolution']) =>
    res === '4k' ? '4K' : res === '1440p' ? '2K' : 'Full HD';

  if (collapsed) {
    return (
      <div id="background-export-pill" className="fixed bottom-3.5 right-3.5 z-40">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="h-9 px-3.5 rounded-full apple-glass shadow-apple-sheet flex items-center gap-2 text-[12.5px] font-medium text-white hover:bg-[#222228]/90 transition-all"
        >
          {activeCount > 0 ? (
            <Loader2 className="w-3.5 h-3.5 text-[#0A84FF] animate-spin" />
          ) : completedCount > 0 ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[#30D158]" />
          ) : (
            <Video className="w-3.5 h-3.5 text-[#FFD60A]" />
          )}
          <span className="tabular-nums">
            {activeCount > 0
              ? `Đang xuất (${activeCount})`
              : completedCount > 0
                ? `Sẵn sàng tải MP4 (${completedCount})`
                : `Tiến trình xuất (${jobs.length})`}
          </span>
          <ChevronUp className="w-3.5 h-3.5 text-white/45" />
        </button>
      </div>
    );
  }

  return (
    <aside
      id="background-export-widget"
      aria-label="Tiến trình xuất video chạy nền"
      className="fixed bottom-3.5 right-3.5 z-40 w-[332px] sm:w-[364px] max-h-[60vh] apple-glass shadow-apple-sheet rounded-[18px] flex flex-col overflow-hidden"
    >
      <div className="h-10 px-3.5 border-b border-white/[0.08] flex items-center justify-between">
        <div className="flex items-center gap-2 text-[12.5px] font-semibold text-white">
          {activeCount > 0 ? (
            <Loader2 className="w-3.5 h-3.5 text-[#0A84FF] animate-spin" />
          ) : (
            <Video className="w-3.5 h-3.5 text-[#0A84FF]" />
          )}
          <span className="tabular-nums">Tiến trình xuất ({jobs.length})</span>
        </div>
        <button
          id="collapse-export-widget-btn"
          type="button"
          onClick={() => setCollapsed(true)}
          title="Thu gọn thành viên thuốc"
          className="h-6 px-2 rounded-full hover:bg-white/[0.08] text-white/55 hover:text-white flex items-center gap-1 text-[11px] transition-colors"
        >
          <span>Thu gọn</span>
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {jobs.map((job) => {
          const pct = getProgressPercent(job.phase);
          const downloadHref = `/api/github/download?jobTag=${encodeURIComponent(
            job.jobTag || ''
          )}${
            job.renderedMp4Url
              ? `&directUrl=${encodeURIComponent(job.renderedMp4Url)}`
              : ''
          }`;

          return (
            <div
              key={job.id}
              className="rounded-xl bg-white/[0.04] border border-white/[0.07] p-3 space-y-2.5 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-[12.5px] text-white truncate">
                    {job.projectName}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-white/45">
                    {resLabel(job.resolution)} · {job.fps} FPS
                  </div>
                </div>

                <div className="flex items-center gap-0.5 shrink-0">
                  {job.jobTag && (
                    <button
                      type="button"
                      title="Làm mới trạng thái"
                      onClick={() => onRefreshJob(job.id)}
                      className="p-1.5 rounded-md hover:bg-white/[0.08] text-white/45 hover:text-white transition-colors"
                    >
                      <RefreshCw className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    title="Đóng mục này"
                    onClick={() => onDismissJob(job.id)}
                    className="p-1.5 rounded-md hover:bg-white/[0.08] text-white/45 hover:text-[#FF453A] transition-colors"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Smooth Apple Progress Bar */}
              <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  style={{ width: `${pct}%` }}
                  className={`h-full rounded-full transition-all duration-500 ${
                    job.phase === 'completed'
                      ? 'bg-[#30D158]'
                      : job.phase === 'failed'
                        ? 'bg-[#FF453A]'
                        : 'bg-[#0A84FF]'
                  }`}
                />
              </div>

              <div className="text-[11.5px] text-white/75 flex items-start gap-1.5">
                {job.phase === 'failed' ? (
                  <AlertCircle className="w-3.5 h-3.5 text-[#FF453A] shrink-0 mt-0.5" />
                ) : job.phase === 'completed' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#30D158] shrink-0 mt-0.5" />
                ) : job.phase === 'awaiting-assets' ? (
                  <AlertCircle className="w-3.5 h-3.5 text-[#FFD60A] shrink-0 mt-0.5" />
                ) : (
                  <Loader2 className="w-3 h-3 text-[#0A84FF] animate-spin shrink-0 mt-0.5" />
                )}
                <span
                  className={`break-words leading-snug ${
                    job.phase === 'failed'
                      ? 'text-[#FF453A]'
                      : job.phase === 'awaiting-assets'
                        ? 'text-[#FFD60A]'
                        : ''
                  }`}
                >
                  {job.error || job.stepDetail}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {job.phase === 'awaiting-assets' && (
                  <div className="w-full rounded-xl bg-[#FFD60A]/10 border border-[#FFD60A]/25 p-2.5 space-y-2">
                    <div className="text-[11px] text-white/85 leading-relaxed">
                      Đính kèm tệp còn thiếu với đúng tên chuẩn vào ô <strong>Attach binaries</strong> trên GitHub Release và bấm <strong>Update release</strong>:
                    </div>
                    <div className="space-y-1">
                      {(job.pendingAssetFiles && job.pendingAssetFiles.length > 0
                        ? job.pendingAssetFiles
                        : [
                            {
                              slot: 'video01' as const,
                              label: 'Video 01',
                              requiredFileName: 'video01.mp4',
                              reason: 'too-large' as const,
                            },
                          ]
                      ).map((item) => {
                        const reasonText =
                          item.reason === 'too-large'
                            ? '> 4MB (chưa cấu hình Vercel Blob)'
                            : item.reason === 'upload-failed'
                              ? 'Tải tự động lỗi — cần đính kèm tay'
                              : 'Còn thiếu trên Release';
                        return (
                          <div
                            key={item.requiredFileName}
                            className="px-2 py-1.5 rounded-md bg-black/45 border border-white/[0.08] space-y-0.5 text-[10.5px]"
                          >
                            <div className="font-mono tabular-nums font-semibold text-[#FFD60A]">
                              {item.requiredFileName}
                              {item.sizeMb ? ` · ${item.sizeMb.toFixed(1)} MB` : ''}
                            </div>
                            <div className="text-white/70 break-words leading-snug">
                              {item.detail || reasonText}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {job.releaseHtmlUrl && (
                      <a
                        href={job.editReleaseUrl || job.releaseHtmlUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="block text-[10.5px] font-mono text-[#0A84FF] hover:underline truncate"
                        title={job.editReleaseUrl || job.releaseHtmlUrl}
                      >
                        {job.releaseHtmlUrl}
                      </a>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {(job.editReleaseUrl || job.releaseHtmlUrl) && (
                        <a
                          href={job.editReleaseUrl || job.releaseHtmlUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="h-7 px-2.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[11.5px] text-white inline-flex items-center gap-1 transition-colors"
                        >
                          <span>Mở Release</span>
                          <ExternalLink className="w-3 h-3 text-white/70" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onDispatchAwaitingJob(job.id)}
                        className="flex-1 h-7 px-3 rounded-lg bg-[#0A84FF] hover:bg-[#2994FF] text-white font-semibold text-[11.5px] inline-flex items-center justify-center gap-1 transition-colors"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>Đã đính kèm xong → Chạy Render</span>
                      </button>
                    </div>
                  </div>
                )}

                {job.phase === 'completed' && (
                  <a
                    href={downloadHref}
                    download={`vibe-${job.jobTag || 'video'}.mp4`}
                    className="flex-1 h-8 px-3 rounded-full bg-[#30D158] hover:bg-[#3CE065] text-black font-semibold text-[12px] inline-flex items-center justify-center gap-1.5 shadow-apple-sm transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Tải MP4</span>
                  </a>
                )}

                {job.runHtmlUrl && job.phase !== 'completed' && (
                  <a
                    href={job.runHtmlUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="h-7 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[11px] text-white/75 hover:text-white inline-flex items-center gap-1 transition-colors"
                  >
                    <span>Chi tiết</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
