'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
  Video,
} from 'lucide-react';
import { BackgroundExportJob } from '@/lib/studio-types';

interface BackgroundExportWidgetProps {
  jobs: BackgroundExportJob[];
  onRetryJob: (jobId: string) => void;
  onRefreshJob: (jobId: string) => void;
  onDismissJob: (jobId: string) => void;
}

function getProgressPercent(job: BackgroundExportJob): number {
  switch (job.phase) {
    case 'creating-release':
      return 12;
    case 'uploading-media': {
      const p = typeof job.uploadPercent === 'number' ? job.uploadPercent : 35;
      return Math.max(15, Math.min(58, Math.round(15 + p * 0.43)));
    }
    case 'dispatching':
      return 62;
    case 'queued':
      return 68;
    case 'in_progress':
      return 84;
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
  onRetryJob,
  onRefreshJob,
  onDismissJob,
}: BackgroundExportWidgetProps) {
  const [collapsed, setCollapsed] = useState(false);
  const prevPhasesRef = useRef<Map<string, BackgroundExportJob['phase']>>(new Map());

  // Automatically expand the floating card the instant any job finishes (completed or failed)
  // so the prominent "⬇ Tải Video MP4" button or "Thử lại" button appears immediately on screen!
  useEffect(() => {
    const prevMap = prevPhasesRef.current;
    let shouldAutoExpand = false;

    for (const job of jobs) {
      const prevPhase = prevMap.get(job.id);
      if (
        prevPhase &&
        prevPhase !== job.phase &&
        (job.phase === 'completed' || job.phase === 'failed')
      ) {
        shouldAutoExpand = true;
      }
    }

    const nextMap = new Map<string, BackgroundExportJob['phase']>();
    for (const job of jobs) {
      nextMap.set(job.id, job.phase);
    }
    prevPhasesRef.current = nextMap;

    if (shouldAutoExpand) {
      setCollapsed(false);
    }
  }, [jobs]);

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
      <div id="background-export-pill" className="fixed bottom-3.5 right-3.5 z-40 animate-apple-pop">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className={`h-9 px-3.5 rounded-full apple-glass shadow-apple-sheet active:scale-[0.975] flex items-center gap-2 text-[12.5px] font-medium text-white hover:bg-[#222228]/90 transition-[transform,background-color] duration-150 ${
            completedCount > 0 ? 'ring-1 ring-[#30D158]/70' : ''
          }`}
        >
          {activeCount > 0 ? (
            <Loader2 className="w-3.5 h-3.5 text-[#0A84FF] animate-spin" strokeWidth={2} />
          ) : completedCount > 0 ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[#30D158]" strokeWidth={2} />
          ) : (
            <Video className="w-3.5 h-3.5 text-[#FF453A]" strokeWidth={1.85} />
          )}
          <span className="tabular-nums tracking-[-0.01em]">
            {activeCount > 0
              ? `Đang xuất (${activeCount})`
              : completedCount > 0
                ? `⬇ Sẵn sàng tải MP4 (${completedCount})`
                : `Tiến trình xuất (${jobs.length})`}
          </span>
          <ChevronUp className="w-3.5 h-3.5 text-white/45" strokeWidth={1.75} />
        </button>
      </div>
    );
  }

  return (
    <aside
      id="background-export-widget"
      aria-label="Tiến trình xuất video chạy nền"
      className="fixed bottom-3.5 right-3.5 z-40 w-[336px] sm:w-[374px] max-h-[62vh] apple-glass shadow-apple-sheet animate-apple-sheet rounded-[18px] flex flex-col overflow-hidden"
    >
      <div className="h-10 px-3.5 border-b border-white/[0.08] flex items-center justify-between">
        <div className="flex items-center gap-2 text-[12.5px] font-semibold tracking-[-0.015em] text-white">
          {activeCount > 0 ? (
            <Loader2 className="w-3.5 h-3.5 text-[#0A84FF] animate-spin" strokeWidth={2} />
          ) : completedCount > 0 ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[#30D158]" strokeWidth={2} />
          ) : (
            <Video className="w-3.5 h-3.5 text-[#0A84FF]" strokeWidth={1.85} />
          )}
          <span className="tabular-nums">
            {completedCount > 0 && activeCount === 0
              ? 'Xuất video hoàn tất!'
              : `Tiến trình xuất (${jobs.length})`}
          </span>
        </div>
        <button
          id="collapse-export-widget-btn"
          type="button"
          onClick={() => setCollapsed(true)}
          title="Thu gọn thành viên thuốc"
          className="h-6 px-2 rounded-full hover:bg-white/[0.08] active:scale-[0.96] text-[rgba(235,235,245,0.60)] hover:text-white flex items-center gap-1 text-[11px] transition-[transform,background-color,color] duration-150"
        >
          <span>Thu gọn</span>
          <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {jobs.map((job) => {
          const pct = getProgressPercent(job);
          const isJobActive = job.phase !== 'completed' && job.phase !== 'failed';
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
              className={`rounded-[12px] border p-3 space-y-2.5 text-xs shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-colors duration-200 ${
                job.phase === 'completed'
                  ? 'bg-[#30D158]/[0.09] border-[#30D158]/45 ring-1 ring-[#30D158]/20'
                  : job.phase === 'failed'
                    ? 'bg-[#FF453A]/[0.08] border-[#FF453A]/40'
                    : 'bg-[#1F1F24]/80 border-white/[0.08]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-[12.5px] tracking-[-0.015em] text-white truncate">
                    {job.projectName}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-[rgba(235,235,245,0.52)]">
                    <span>
                      {resLabel(job.resolution)} · {job.fps} FPS
                    </span>
                    <span className="text-white/25">·</span>
                    <span
                      className={
                        job.phase === 'completed'
                          ? 'text-[#30D158] font-semibold'
                          : job.phase === 'failed'
                            ? 'text-[#FF453A]'
                            : 'text-[#0A84FF]'
                      }
                    >
                      {pct}%
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-0.5 shrink-0">
                  {job.jobTag && job.phase !== 'completed' && (
                    <button
                      type="button"
                      title="Làm mới trạng thái"
                      onClick={() => onRefreshJob(job.id)}
                      className="p-1.5 rounded-[7px] hover:bg-white/[0.08] active:scale-[0.94] text-white/45 hover:text-white transition-[transform,background-color,color] duration-150"
                    >
                      <RefreshCw className="w-3 h-3" strokeWidth={1.75} />
                    </button>
                  )}
                  <button
                    type="button"
                    title="Đóng mục này"
                    onClick={() => onDismissJob(job.id)}
                    className="p-1.5 rounded-[7px] hover:bg-white/[0.08] active:scale-[0.94] text-white/45 hover:text-[#FF453A] transition-[transform,background-color,color] duration-150"
                  >
                    <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                  </button>
                </div>
              </div>

              {/* Smooth Apple Progress Bar with GPU Shimmer While Rendering */}
              <div className="h-1.5 w-full rounded-full bg-white/[0.10] overflow-hidden">
                <div
                  style={{ width: `${pct}%` }}
                  className={`h-full rounded-full transition-[width,background-color] duration-500 ${
                    job.phase === 'completed'
                      ? 'bg-[#30D158]'
                      : job.phase === 'failed'
                        ? 'bg-[#FF453A]'
                        : 'bg-[#0A84FF] apple-progress-shimmer'
                  }`}
                />
              </div>

              <div className="text-[11.5px] text-[rgba(235,235,245,0.82)] flex items-start gap-1.5">
                {job.phase === 'failed' ? (
                  <AlertCircle className="w-3.5 h-3.5 text-[#FF453A] shrink-0 mt-0.5" strokeWidth={1.85} />
                ) : job.phase === 'completed' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#30D158] shrink-0 mt-0.5" strokeWidth={1.85} />
                ) : (
                  <Loader2
                    className={`w-3 h-3 shrink-0 mt-0.5 animate-spin ${
                      job.phase === 'queued' ? 'text-[#FF9F0A]' : 'text-[#0A84FF]'
                    }`}
                    strokeWidth={2}
                  />
                )}
                <span
                  className={`break-words leading-snug ${
                    job.phase === 'failed'
                      ? 'text-[#FF453A]'
                      : job.phase === 'completed'
                        ? 'text-white font-medium'
                        : ''
                  }`}
                >
                  {job.error || job.stepDetail}
                </span>
              </div>

              {/* Prominent 1-Click Direct MP4 Download Button with Spring Pop-In */}
              {job.phase === 'completed' && (
                <a
                  id={`download-completed-mp4-${job.id}`}
                  href={downloadHref}
                  download={`vibe-${job.jobTag || 'video'}.mp4`}
                  className="animate-apple-pop w-full h-10 px-4 rounded-[11px] bg-[#30D158] hover:bg-[#3CE065] active:scale-[0.98] text-black font-bold text-[13px] tracking-[-0.01em] flex items-center justify-center gap-2 shadow-[0_6px_20px_rgba(48,209,88,0.32),inset_0_1px_0_rgba(255,255,255,0.35)] transition-[transform,background-color,box-shadow] duration-150"
                >
                  <Download className="w-4 h-4 stroke-[2.4]" />
                  <span>⬇ Tải Video MP4</span>
                </a>
              )}

              {/* Concise Error Recovery: Single "Thử lại" Button */}
              {job.phase === 'failed' && (
                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    id={`retry-export-job-${job.id}`}
                    type="button"
                    onClick={() => onRetryJob(job.id)}
                    className="flex-1 h-8 px-3 rounded-[8px] bg-[#0A84FF] hover:bg-[#2094FF] active:scale-[0.975] text-white font-semibold text-[12px] inline-flex items-center justify-center gap-1.5 shadow-apple-sm transition-[transform,background-color] duration-150"
                  >
                    <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.85} />
                    <span>Thử lại</span>
                  </button>
                  {job.runHtmlUrl && (
                    <a
                      href={job.runHtmlUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="h-8 px-2.5 rounded-[8px] bg-[#1F1F24] hover:bg-[#28282F] active:scale-[0.975] border border-white/[0.08] shadow-apple-sm text-[11.5px] text-white/80 hover:text-white inline-flex items-center gap-1 transition-[transform,background-color,color] duration-150 shrink-0"
                    >
                      <span>Xem log</span>
                      <ExternalLink className="w-3 h-3 text-white/60" strokeWidth={1.75} />
                    </a>
                  )}
                </div>
              )}

              {job.runHtmlUrl && isJobActive && (
                <div className="pt-0.5">
                  <a
                    href={job.runHtmlUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-[rgba(235,235,245,0.52)] hover:text-white transition-colors"
                  >
                    <span>Xem tiến trình trên GitHub</span>
                    <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                  </a>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
