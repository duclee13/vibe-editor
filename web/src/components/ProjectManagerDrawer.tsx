'use client';

import React, { useRef, useState } from 'react';
import {
  Check,
  Copy,
  Edit3,
  FileDown,
  FileUp,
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
  onDownloadProjectJson?: () => void;
  onImportProjectJson?: (file: File) => void;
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
  onDownloadProjectJson,
  onImportProjectJson,
}: ProjectManagerDrawerProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState<string>('');
  const importJsonRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  return (
    <div
      id="project-manager-drawer"
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-md flex justify-start"
      onClick={onClose}
    >
      <input
        ref={importJsonRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && onImportProjectJson) {
            onImportProjectJson(f);
            onClose();
          }
          e.target.value = '';
        }}
      />

      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md h-full bg-[#111114]/95 backdrop-blur-2xl border-r border-white/[0.08] shadow-apple-sheet flex flex-col"
      >
        {/* Header */}
        <div className="h-12 px-4 border-b border-white/[0.08] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <FolderKanban className="w-4 h-4 text-[#0A84FF]" />
            <h2 className="text-[14px] font-semibold text-white">
              Dự án của tôi ({projects.length})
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

        {/* Create New Project + JSON Backup Actions */}
        <div className="p-4 border-b border-white/[0.08] space-y-2.5 shrink-0">
          <button
            id="create-new-project-btn"
            type="button"
            onClick={() => {
              onCreateNewProject();
              onClose();
            }}
            className="w-full h-9 rounded-full bg-[#0A84FF] hover:bg-[#2994FF] text-white font-semibold text-[12.5px] flex items-center justify-center gap-1.5 shadow-apple-sm transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Tạo dự án mới</span>
          </button>

          {(onImportProjectJson || onDownloadProjectJson) && (
            <div className="grid grid-cols-2 gap-2">
              {onImportProjectJson && (
                <button
                  type="button"
                  onClick={() => importJsonRef.current?.click()}
                  className="h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[12px] text-white/80 hover:text-white flex items-center justify-center gap-1.5 transition-colors"
                >
                  <FileUp className="w-3.5 h-3.5 text-[#0A84FF]" />
                  <span>Mở project.json</span>
                </button>
              )}
              {onDownloadProjectJson && (
                <button
                  type="button"
                  onClick={onDownloadProjectJson}
                  className="h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[12px] text-white/80 hover:text-white flex items-center justify-center gap-1.5 transition-colors"
                >
                  <FileDown className="w-3.5 h-3.5 text-[#0A84FF]" />
                  <span>Lưu project.json</span>
                </button>
              )}
            </div>
          )}

          <p className="text-[11.5px] text-white/45 leading-relaxed">
            Mỗi dự án lưu riêng media & phông chữ trong trình duyệt (IndexedDB), cho phép dựng dự án mới ngay khi dự án khác đang xuất nền.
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
                className={`rounded-xl border p-3.5 transition-all cursor-pointer ${
                  isActive
                    ? 'bg-[#1C1C21] border-[#0A84FF]/70 ring-1 ring-[#0A84FF]/25'
                    : 'bg-[#16161A] border-white/[0.07] hover:border-white/[0.16]'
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
                          className="flex-1 h-7 px-2.5 text-xs apple-input"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            onRenameProject(proj.id, draftName.trim() || 'Dự án Vibe');
                            setEditingId(null);
                          }}
                          className="h-7 px-2.5 rounded-lg bg-[#0A84FF] text-white text-xs font-semibold"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-white truncate">
                          {proj.config.projectName || 'Dự án chưa đặt tên'}
                        </span>
                        {isActive && (
                          <span className="px-2 py-[1px] rounded-full bg-[#0A84FF]/15 text-[#0A84FF] text-[10.5px] font-medium shrink-0">
                            Đang mở
                          </span>
                        )}
                      </div>
                    )}

                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-white/45 font-mono tabular-nums">
                      <span>
                        {proj.config.render.resolution.toUpperCase()} · {proj.config.render.fps}fps
                      </span>
                      <span>·</span>
                      <span>{proj.config.lyrics.length} đoạn lời</span>
                      {savedMediaProjectIds && (
                        <>
                          <span>·</span>
                          <span
                            className={`px-1.5 py-[0.5px] rounded-full text-[10px] font-sans font-medium ${
                              savedMediaProjectIds.has(proj.id)
                                ? 'bg-[#30D158]/15 text-[#30D158]'
                                : 'bg-white/[0.06] text-white/45'
                            }`}
                          >
                            {savedMediaProjectIds.has(proj.id) ? 'Đã lưu media' : 'Chưa có media'}
                          </span>
                        </>
                      )}
                      <span>·</span>
                      <span>{formatRelativeDate(proj.updatedAt)}</span>
                    </div>
                  </div>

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
                        className="p-1.5 rounded-lg hover:bg-white/[0.08] text-white/45 hover:text-white transition-colors"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Nhân bản dự án"
                        onClick={() => onDuplicateProject(proj.id)}
                        className="p-1.5 rounded-lg hover:bg-white/[0.08] text-white/45 hover:text-white transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      {projects.length > 1 && (
                        <button
                          type="button"
                          title="Xóa dự án"
                          onClick={() => onDeleteProject(proj.id)}
                          className="p-1.5 rounded-lg hover:bg-white/[0.08] text-white/45 hover:text-[#FF453A] transition-colors"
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
