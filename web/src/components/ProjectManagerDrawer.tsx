'use client';

import React, { useState } from 'react';
import {
  Check,
  Copy,
  Edit3,
  FolderKanban,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { SavedProjectRecord } from '@/lib/studio-types';

interface ProjectManagerDrawerProps {
  isOpen: boolean;
  projects: SavedProjectRecord[];
  activeProjectId: string;
  savedMediaProjectIds?: Set<string>;
  onClose: () => void;
  onCreateNewProject: () => void;
  onSwitchProject: (projectId: string) => void;
  onRenameProject: (projectId: string, nextName: string) => void;
  onDuplicateProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
}

function formatRelativeDate(ts: number): string {
  try {
    return new Date(ts).toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return '';
  }
}

export default function ProjectManagerDrawer({
  isOpen,
  projects,
  activeProjectId,
  savedMediaProjectIds,
  onClose,
  onCreateNewProject,
  onSwitchProject,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject,
}: ProjectManagerDrawerProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState<string>('');

  if (!isOpen) return null;

  return (
    <div
      id="project-manager-drawer"
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex justify-start"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md h-full bg-studio-panel border-r border-studio-border shadow-2xl flex flex-col"
      >
        {/* Header */}
        <div className="h-13 px-4 border-b border-studio-border bg-studio-bg/80 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderKanban className="w-4 h-4 text-studio-cyan" />
            <h2 className="text-sm font-bold text-white">
              Dự Án Của Tôi ({projects.length})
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

        {/* Create New Project CTA */}
        <div className="p-3.5 border-b border-studio-border bg-studio-surface/40 space-y-2">
          <button
            id="create-new-project-btn"
            type="button"
            onClick={() => {
              onCreateNewProject();
              onClose();
            }}
            className="w-full h-9 rounded-lg bg-studio-cyan hover:bg-[#2ae3e4] text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>+ Dự án mới (Chỉnh độc lập khi đang xuất 4K nền)</span>
          </button>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            Mỗi dự án lưu cấu hình và file media gốc riêng biệt trong trình duyệt (IndexedDB). Khi Dự án A đang render 4K ở góc phải dưới, bạn có thể tạo hoặc chuyển sang Dự án B mà không lẫn media.
          </p>
        </div>

        {/* Saved Projects List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {projects.map((proj) => {
            const isActive = proj.id === activeProjectId;
            const isEditing = editingId === proj.id;

            return (
              <div
                key={proj.id}
                onClick={() => {
                  if (!isEditing) {
                    onSwitchProject(proj.id);
                    onClose();
                  }
                }}
                className={`rounded-lg border p-3 transition-all cursor-pointer ${
                  isActive
                    ? 'bg-studio-surface border-studio-cyan ring-1 ring-studio-cyan/30'
                    : 'bg-studio-surface/60 border-studio-border hover:border-slate-500'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    {isEditing ? (
                      <div
                        className="flex items-center gap-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="text"
                          autoFocus
                          value={draftName}
                          onChange={(e) => setDraftName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              onRenameProject(proj.id, draftName.trim() || 'Dự án Vibe');
                              setEditingId(null);
                            } else if (e.key === 'Escape') {
                              setEditingId(null);
                            }
                          }}
                          className="flex-1 h-7 rounded bg-studio-bg border border-studio-cyan px-2 text-xs text-white focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            onRenameProject(proj.id, draftName.trim() || 'Dự án Vibe');
                            setEditingId(null);
                          }}
                          className="h-7 px-2 rounded bg-studio-cyan text-slate-950 text-xs font-bold"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-white truncate">
                          {proj.config.projectName || 'Dự án chưa đặt tên'}
                        </span>
                        {isActive && (
                          <span className="px-1.5 py-0.5 rounded bg-studio-cyan/15 text-studio-cyan text-[10px] font-semibold shrink-0">
                            Đang mở
                          </span>
                        )}
                      </div>
                    )}

                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400 font-mono">
                      <span>{proj.config.render.resolution.toUpperCase()} · {proj.config.render.fps}fps</span>
                      <span>•</span>
                      <span>{proj.config.lyrics.length} đoạn lời</span>
                      {savedMediaProjectIds && (
                        <>
                          <span>•</span>
                          <span
                            className={`px-1.5 py-0.2 rounded text-[10px] font-sans font-medium ${
                              savedMediaProjectIds.has(proj.id)
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                : 'bg-slate-800 text-slate-400 border border-slate-700'
                            }`}
                          >
                            {savedMediaProjectIds.has(proj.id) ? 'Media đã lưu' : 'Chưa có media'}
                          </span>
                        </>
                      )}
                      <span>•</span>
                      <span>{formatRelativeDate(proj.updatedAt)}</span>
                    </div>
                  </div>

                  {/* Quick Actions */}
                  {!isEditing && (
                    <div
                      className="flex items-center gap-0.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        title="Đổi tên dự án"
                        onClick={() => {
                          setEditingId(proj.id);
                          setDraftName(proj.config.projectName);
                        }}
                        className="p-1.5 rounded hover:bg-studio-elevated text-slate-400 hover:text-white"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Nhân bản dự án"
                        onClick={() => onDuplicateProject(proj.id)}
                        className="p-1.5 rounded hover:bg-studio-elevated text-slate-400 hover:text-white"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      {projects.length > 1 && (
                        <button
                          type="button"
                          title="Xóa dự án"
                          onClick={() => onDeleteProject(proj.id)}
                          className="p-1.5 rounded hover:bg-studio-elevated text-slate-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
