'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  Download,
  ExternalLink,
  FileJson,
  Loader2,
  Link2,
  Play,
  RefreshCw,
  Server,
  X,
} from 'lucide-react';
import {
  ProjectConfig,
  getOutputDimensions,
} from '../../../shared/schema';
import { WorkflowStep } from '@/lib/studio-types';

interface ExportModalProps {
  isOpen: boolean;
  config: ProjectConfig;
  onClose: () => void;
  onGoToStep: (step: WorkflowStep) => void;
  onDownloadProjectJson: () => void;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

interface StatusResponse {
  ok: boolean;
  missingToken?: boolean;
  error?: string;
  jobTag?: string | null;
  actionsPageUrl?: string;
  run?: {
    id: number;
    title: string;
    status: string;
    conclusion: string | null;
    htmlUrl: string;
    createdAt: string;
    updatedAt: string;
  } | null;
  artifacts?: Array<{
    id: number;
    name: string;
    sizeInBytes: number;
    expired: boolean;
  }>;
  releaseHtmlUrl?: string | null;
  releaseAssets?: Array<{
    name: string;
    sizeMb: number;
    downloadUrl: string;
  }>;
  renderedMp4Url?: string | null;
}

export default function ExportModal({
  isOpen,
  config,
  onClose,
  onGoToStep,
  onDownloadProjectJson,
  onUpdateConfig,
}: ExportModalProps) {
  const [uploadMethod, setUploadMethod] = useState<'release-drop' | 'direct-urls'>('release-drop');
  const [jobTag, setJobTag] = useState<string>('');
  const [releaseHtmlUrl, setReleaseHtmlUrl] = useState<string>('');
  const [editReleaseUrl, setEditReleaseUrl] = useState<string>('');

  const [video01Url, setVideo01Url] = useState('');
  const [video02Url, setVideo02Url] = useState('');
  const [bgmUrl, setBgmUrl] = useState('');

  const [isBusy, setIsBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusData, setStatusData] = useState<StatusResponse | null>(null);
  const [isPolling, setIsPolling] = useState(false);

  const dims = getOutputDimensions(config.render);

  const fetchStatus = useCallback(async (tagToCheck: string) => {
    try {
      const qs = tagToCheck ? `?jobTag=${encodeURIComponent(tagToCheck)}` : '';
      const res = await fetch(`/api/github/status${qs}`, { cache: 'no-store' });
      const data = (await res.json()) as StatusResponse;
      setStatusData(data);
      if (data.run?.status === 'completed') {
        setIsPolling(false);
      }
    } catch {
      // silent network retry
    }
  }, []);

  useEffect(() => {
    if (!isOpen || (!isPolling && !jobTag)) return;
    void fetchStatus(jobTag);
    const timer = setInterval(() => {
      void fetchStatus(jobTag);
    }, 5000);
    return () => clearInterval(timer);
  }, [fetchStatus, isOpen, isPolling, jobTag]);

  if (!isOpen) return null;

  const handleCreateReleaseJob = async () => {
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/github/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create-release',
          project: config,
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        error?: string;
        jobTag?: string;
        releaseHtmlUrl?: string;
        editReleaseUrl?: string;
      };
      if (!json.ok || !json.jobTag) {
        setErrorMessage(json.error || 'Không thể khởi tạo GitHub Release.');
        return;
      }
      setJobTag(json.jobTag);
      setReleaseHtmlUrl(json.releaseHtmlUrl || '');
      setEditReleaseUrl(json.editReleaseUrl || json.releaseHtmlUrl || '');
      await fetchStatus(json.jobTag);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Lỗi kết nối API.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDispatchReleaseJob = async () => {
    if (!jobTag) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/github/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'dispatch',
          jobTag,
          resolution: config.render.resolution,
          fps: String(config.render.fps),
        }),
      });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!json.ok) {
        setErrorMessage(json.error || 'Không thể kích hoạt GitHub Actions VM.');
        return;
      }
      setIsPolling(true);
      await fetchStatus(jobTag);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Lỗi kết nối API.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleOneClickDirectUrls = async () => {
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/github/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'one-click',
          project: config,
          video01Url,
          video02Url,
          bgmUrl,
          resolution: config.render.resolution,
          fps: String(config.render.fps),
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        error?: string;
        jobTag?: string;
        releaseHtmlUrl?: string;
      };
      if (!json.ok || !json.jobTag) {
        setErrorMessage(json.error || 'Không thể kích hoạt Render 1-Chạm.');
        return;
      }
      setJobTag(json.jobTag);
      setReleaseHtmlUrl(json.releaseHtmlUrl || '');
      setIsPolling(true);
      await fetchStatus(json.jobTag);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Lỗi kết nối API.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div
      id="export-4k-modal"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-3xl max-h-[92vh] bg-studio-panel border border-studio-border rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="h-12 px-4 border-b border-studio-border bg-studio-bg/70 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-studio-cyan" />
            <h2 className="text-sm font-bold text-white">
              Xuất Video 4K 60fps–120fps trên GitHub Actions VM (FFmpeg + Skia C++)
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
          {/* Step 3 Alignment Notice */}
          {!config.activeBar.alignmentConfirmed && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/40 p-3 flex items-center justify-between gap-2 text-xs text-amber-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  Bạn chưa bấm <strong>&quot;Xác nhận 2 thanh nhạc đã khớp&quot;</strong> ở Bước 3.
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
                Kiểm tra Bước 3
              </button>
            </div>
          )}

          {/* Resolution & FPS Settings */}
          <div className="rounded-lg bg-studio-surface border border-studio-border p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">
                1. Thông Số Xuất Thành Phẩm (Chuẩn H.264 CRF 16 + AAC 320kbps)
              </span>
              <span className="font-mono text-xs text-studio-cyan font-semibold">
                {dims.width}×{dims.height}px · {config.render.fps}fps
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1.5">
                  Độ phân giải (Cạnh dài tối đa 3840px)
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
                  Tốc độ khung hình (Hỗ trợ tới 4K 120fps)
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

          {/* Method Switcher: Bypass Vercel 4.5MB Payload Limit */}
          <div className="rounded-lg bg-studio-surface border border-studio-border p-3.5 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-semibold text-white">
                2. Gửi 3 File Media Gốc Lên GitHub VM (Vượt Giới Hạn 4.5MB Vercel)
              </span>
              <div className="flex bg-studio-bg p-0.5 rounded-md border border-studio-border text-xs">
                <button
                  type="button"
                  onClick={() => setUploadMethod('release-drop')}
                  className={`px-2.5 py-1 rounded transition-colors flex items-center gap-1 ${
                    uploadMethod === 'release-drop'
                      ? 'bg-studio-cyan text-slate-950 font-semibold'
                      : 'text-slate-300'
                  }`}
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  <span>GitHub Release (2GB/file)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setUploadMethod('direct-urls')}
                  className={`px-2.5 py-1 rounded transition-colors flex items-center gap-1 ${
                    uploadMethod === 'direct-urls'
                      ? 'bg-studio-cyan text-slate-950 font-semibold'
                      : 'text-slate-300'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>3 Direct URLs (1-Chạm)</span>
                </button>
              </div>
            </div>

            {uploadMethod === 'release-drop' ? (
              <div className="space-y-3 text-xs">
                <p className="text-slate-300 leading-relaxed">
                  Hệ thống tạo sẵn một <strong>GitHub Prerelease</strong> kèm file{' '}
                  <code className="text-studio-cyan">project.json</code>. Bạn chỉ cần mở link Release,
                  kéo-thả 3 file gốc (<code>video01.mp4</code>, <code>video02.mp4</code>,{' '}
                  <code>bgm.mp3</code> — tối đa 2GB/file, không làm phình lịch sử Git) rồi bấm Kích hoạt!
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    id="create-release-job-btn"
                    type="button"
                    disabled={isBusy}
                    onClick={handleCreateReleaseJob}
                    className="h-9 px-3.5 rounded-md bg-studio-elevated hover:bg-studio-border border border-studio-cyan/50 text-studio-cyan font-semibold flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {isBusy && !jobTag ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CloudUpload className="w-4 h-4" />
                    )}
                    <span>Bước A: Tạo Release & Upload project.json</span>
                  </button>

                  {editReleaseUrl && (
                    <a
                      href={editReleaseUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="h-9 px-3.5 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-white font-medium inline-flex items-center gap-1.5"
                    >
                      <span>Bước B: Mở trang kéo-thả 3 file ({jobTag})</span>
                      <ExternalLink className="w-3.5 h-3.5 text-studio-cyan" />
                    </a>
                  )}

                  {jobTag && (
                    <button
                      id="dispatch-release-workflow-btn"
                      type="button"
                      disabled={isBusy}
                      onClick={handleDispatchReleaseJob}
                      className="h-9 px-4 rounded-md bg-studio-cyan hover:bg-[#2ae3e4] text-slate-950 font-bold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {isBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Play className="w-4 h-4 fill-current" />
                      )}
                      <span>Bước C: Kích hoạt Render 4K</span>
                    </button>
                  )}
                </div>

                {statusData?.releaseAssets && statusData.releaseAssets.length > 0 && (
                  <div className="rounded bg-studio-bg p-2.5 border border-studio-border">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[11px] font-semibold text-slate-300">
                        File đã có trên Release `{jobTag}`:
                      </span>
                      <button
                        type="button"
                        onClick={() => void fetchStatus(jobTag)}
                        className="text-[11px] text-studio-cyan flex items-center gap-1 hover:underline"
                      >
                        <RefreshCw className="w-3 h-3" /> Làm mới
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {statusData.releaseAssets.map((asset) => (
                        <span
                          key={asset.name}
                          className="px-2 py-0.5 rounded bg-studio-surface border border-studio-border font-mono text-[11px] text-emerald-300"
                        >
                          ✓ {asset.name} ({asset.sizeMb} MB)
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5 text-xs">
                <p className="text-slate-300">
                  Dán 3 link tải trực tiếp (Cloudflare R2 / AWS S3 / Google Drive direct) để gửi
                  thẳng vào GitHub Actions VM chỉ với 1 cú nhấp:
                </p>
                <div className="space-y-2">
                  <input
                    type="url"
                    value={video01Url}
                    onChange={(e) => setVideo01Url(e.target.value)}
                    placeholder="Direct URL cho Video 01 (https://.../video01.mp4)"
                    className="w-full h-8 rounded bg-studio-bg border border-studio-border px-2.5 text-xs text-white focus:outline-none focus:border-studio-cyan"
                  />
                  <input
                    type="url"
                    value={video02Url}
                    onChange={(e) => setVideo02Url(e.target.value)}
                    placeholder="Direct URL cho Video 02 (https://.../video02.mp4)"
                    className="w-full h-8 rounded bg-studio-bg border border-studio-border px-2.5 text-xs text-white focus:outline-none focus:border-studio-cyan"
                  />
                  <input
                    type="url"
                    value={bgmUrl}
                    onChange={(e) => setBgmUrl(e.target.value)}
                    placeholder="Direct URL cho BGM Audio (https://.../bgm.mp3)"
                    className="w-full h-8 rounded bg-studio-bg border border-studio-border px-2.5 text-xs text-white focus:outline-none focus:border-studio-cyan"
                  />
                </div>
                <button
                  id="one-click-render-btn"
                  type="button"
                  disabled={isBusy}
                  onClick={handleOneClickDirectUrls}
                  className="h-9 px-4 rounded-md bg-studio-cyan hover:bg-[#2ae3e4] text-slate-950 font-bold flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Play className="w-4 h-4 fill-current" />
                  )}
                  <span>Kích hoạt Render 4K 1-Chạm</span>
                </button>
              </div>
            )}

            {errorMessage && (
              <div className="rounded bg-rose-500/15 border border-rose-500/40 p-2.5 text-xs text-rose-200">
                {errorMessage}
              </div>
            )}
          </div>

          {/* Live GitHub Actions VM Status Panel */}
          <div className="rounded-lg bg-studio-surface border border-studio-border p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">
                3. Trạng Thái GitHub Actions VM (`render-4k.yml`)
              </span>
              <button
                type="button"
                onClick={() => void fetchStatus(jobTag)}
                className="text-xs text-studio-cyan hover:underline flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Kiểm tra ngay</span>
              </button>
            </div>

            {statusData?.run ? (
              <div className="rounded-lg bg-studio-bg border border-studio-border p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-white truncate">
                    {statusData.run.title}
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-mono uppercase ${
                      statusData.run.status === 'completed' &&
                      statusData.run.conclusion === 'success'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : statusData.run.status === 'completed'
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'bg-amber-500/20 text-amber-200'
                    }`}
                  >
                    {statusData.run.status === 'completed'
                      ? statusData.run.conclusion || 'completed'
                      : statusData.run.status}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={statusData.run.htmlUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="h-8 px-3 rounded bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-100 inline-flex items-center gap-1.5"
                  >
                    <span>Mở trang GitHub Actions & Artifact 4K</span>
                    <ExternalLink className="w-3.5 h-3.5 text-studio-cyan" />
                  </a>

                  {statusData.renderedMp4Url && (
                    <a
                      href={statusData.renderedMp4Url}
                      target="_blank"
                      rel="noreferrer"
                      className="h-8 px-3.5 rounded bg-studio-spotify hover:bg-[#22d462] text-slate-950 font-bold text-xs inline-flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Tải Trực Tiếp File MP4 4K</span>
                    </a>
                  )}
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-400">
                {jobTag
                  ? `Đang chờ workflow run cho ${jobTag} khởi động trên ubuntu-latest...`
                  : 'Chưa có tiến trình Render đang theo dõi. Bạn cũng có thể tải project.json bên dưới để chạy CLI cục bộ.'}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="h-13 px-4 py-2.5 border-t border-studio-border bg-studio-bg/70 flex items-center justify-between">
          <button
            type="button"
            onClick={onDownloadProjectJson}
            className="h-8 px-3 rounded-md bg-studio-surface hover:bg-studio-elevated border border-studio-border text-xs text-slate-200 flex items-center gap-1.5"
          >
            <FileJson className="w-3.5 h-3.5 text-amber-400" />
            <span>Tải project.json về máy</span>
          </button>

          <div className="flex items-center gap-2">
            {releaseHtmlUrl && (
              <a
                href={releaseHtmlUrl}
                target="_blank"
                rel="noreferrer"
                className="h-8 px-3 rounded-md bg-studio-surface border border-studio-border text-xs text-studio-cyan inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Trang Release</span>
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-4 rounded-md bg-studio-elevated hover:bg-studio-border text-xs font-medium text-white"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
