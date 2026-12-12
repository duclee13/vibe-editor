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

function getStepIndex(phase: BackgroundExportJob['phase']): number {
  switch (phase) {
    case 'creating-release':
      return 1;
    case 'uploading-media':
    case 'awaiting-assets':
      return 2;
    case 'dispatching':
    case 'queued':
    case 'in_progress':
      return 3;
    case 'completed':
      return 4;
    case 'failed':
      return 0;
    default:
      return 1;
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
      <div id="background-export-pill" className="fixed bottom-3 right-3 z-40">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="h-9 px-3.5 rounded-full bg-studio-panel/95 backdrop-blur border border-studio-cyan/50 shadow-2xl flex items-center gap-2 text-xs font-semibold text-white hover:border-studio-cyan transition-all"
        >
          {activeCount > 0 ? (
            <Loader2 className="w-3.5 h-3.5 text-studio-cyan animate-spin" />
          ) : completedCount > 0 ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-studio-spotify" />
          ) : (
            <Video className="w-3.5 h-3.5 text-amber-300" />
          )}
          <span>
            {activeCount > 0
              ? `Đang xuất video (${activeCount})`
              : completedCount > 0
                ? `Sẵn sàng tải MP4 (${completedCount})`
                : `Tiến trình xuất (${jobs.length})`}
          </span>
          <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
        </button>
      </div>
    );
  }

  return (
    <aside
      id="background-export-widget"
      aria-label="Tiến trình xuất video chạy nền"
      className="fixed bottom-3 right-3 z-40 w-[336px] sm:w-[368px] max-h-[60vh] bg-studio-panel/95 backdrop-blur-md border border-studio-border rounded-xl shadow-2xl flex flex-col overflow-hidden"
    >
      <div className="h-10 px-3 bg-studio-bg/90 border-b border-studio-border flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-bold text-white">
          {activeCount > 0 ? (
            <Loader2 className="w-3.5 h-3.5 text-studio-cyan animate-spin" />
          ) : (
            <Video className="w-3.5 h-3.5 text-studio-cyan" />
          )}
          <span>Xuất Video Nền ({jobs.length})</span>
        </div>
        <button
          id="collapse-export-widget-btn"
          type="button"
          onClick={() => setCollapsed(true)}
          title="Thu gọn"
          className="h-6 px-1.5 rounded hover:bg-studio-surface text-slate-400 hover:text-white flex items-center gap-1 text-[11px]"
        >
          <span>Thu gọn</span>
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {jobs.map((job) => {
          const stepIdx = getStepIndex(job.phase);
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
              className="rounded-lg bg-studio-surface/90 border border-studio-border p-2.5 space-y-2 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate">
                    {job.projectName}
                  </div>
                  <div className="text-[10px] font-mono text-slate-400">
                    {resLabel(job.resolution)} · {job.fps} FPS
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {job.jobTag && (
                    <button
                      type="button"
                      title="Cập nhật trạng thái"
                      onClick={() => onRefreshJob(job.id)}
                      className="p-1 rounded hover:bg-studio-elevated text-slate-400 hover:text-studio-cyan"
                    >
                      <RefreshCw className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    title="Đóng thẻ"
                    onClick={() => onDismissJob(job.id)}
                    className="p-1 rounded hover:bg-studio-elevated text-slate-400 hover:text-rose-400"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {job.phase !== 'failed' && (
                <div className="grid grid-cols-4 gap-1">
                  {['Chuẩn bị', 'Tải media', 'Đang xuất', 'Hoàn tất'].map((lbl, idx) => {
                    const active = stepIdx >= idx + 1;
                    const current = stepIdx === idx + 1 && job.phase !== 'completed';
                    return (
                      <div key={lbl} className="space-y-1">
                        <div
                          className={`h-1 rounded-full transition-all ${
                            job.phase === 'completed'
                              ? 'bg-studio-spotify'
                              : current
                                ? 'bg-studio-cyan animate-pulse'
                                : active
                                  ? 'bg-studio-cyan/70'
                                  : 'bg-studio-bg'
                          }`}
                        />
                        <div className="text-[9px] text-slate-400 truncate">{lbl}</div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="text-[11px] text-slate-300 flex items-center gap-1.5">
                {job.phase === 'failed' ? (
                  <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                ) : job.phase === 'completed' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-studio-spotify shrink-0" />
                ) : (
                  <Loader2 className="w-3 h-3 text-studio-cyan animate-spin shrink-0" />
                )}
                <span className={job.phase === 'failed' ? 'text-rose-300' : ''}>
                  {job.error || job.stepDetail}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {job.phase === 'awaiting-assets' && (
                  <div className="w-full rounded-md bg-amber-500/10 border border-amber-500/30 p-2 space-y-2">
                    <div className="text-[10px] text-amber-200 leading-relaxed">
                      Kéo thả các tệp sau vào mục <strong>Attach binaries</strong> trên GitHub Release (giữ đúng tên file):
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {(job.pendingAssetFiles && job.pendingAssetFiles.length > 0
                        ? job.pendingAssetFiles
                        : [
                            { label: 'Video 01', requiredFileName: 'video01.mp4' },
                            { label: 'Video 02', requiredFileName: 'video02.mp4' },
                            { label: 'BGM', requiredFileName: 'bgm.mp3' },
                          ]
                      ).map((item) => (
                        <span
                          key={item.requiredFileName}
                          className="px-1.5 py-0.5 rounded bg-studio-bg border border-studio-border text-[10px] font-mono text-studio-cyan"
                        >
                          {item.requiredFileName}
                          {'sizeMb' in item && item.sizeMb ? ` · ${item.sizeMb.toFixed(1)} MB` : ''}
                        </span>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(job.editReleaseUrl || job.releaseHtmlUrl) && (
                        <a
                          href={job.editReleaseUrl || job.releaseHtmlUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="h-7 px-2.5 rounded bg-studio-bg hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-200 inline-flex items-center gap-1"
                        >
                          <span>Mở GitHub Release</span>
                          <ExternalLink className="w-3 h-3 text-studio-cyan" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onDispatchAwaitingJob(job.id)}
                        className="flex-1 h-7 px-2.5 rounded bg-studio-cyan hover:bg-[#2ae3e4] text-slate-950 font-bold text-[11px] inline-flex items-center justify-center gap-1"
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
                    className="flex-1 h-8 px-3 rounded-md bg-studio-spotify hover:bg-[#22d462] text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors"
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
                    className="h-7 px-2 rounded bg-studio-bg hover:bg-studio-elevated border border-studio-border text-[11px] text-slate-300 inline-flex items-center gap-1"
                  >
                    <span>Chi tiết</span>
                    <ExternalLink className="w-3 h-3 text-studio-cyan" />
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
