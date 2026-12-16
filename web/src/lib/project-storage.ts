import {
  ProjectConfig,
  createDefaultProjectConfig,
  isLegacyUntouchedDemoLyrics,
  normalizeProjectConfig,
} from '../../../shared/schema';
import { BackgroundExportJob, SavedProjectRecord } from './studio-types';

const PROJECTS_STORAGE_KEY = 'vibe_editor_projects_v2';
const ACTIVE_PROJECT_ID_KEY = 'vibe_editor_active_project_id_v2';
const EXPORT_QUEUE_STORAGE_KEY = 'vibe_editor_export_queue_v2';

export function generateProjectId(): string {
  return `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function loadProjectsFromStorage(): {
  projects: SavedProjectRecord[];
  activeProjectId: string;
  hadSavedProjects: boolean;
} {
  if (typeof window === 'undefined') {
    const fallbackId = 'proj-default';
    return {
      projects: [
        {
          id: fallbackId,
          updatedAt: Date.now(),
          config: createDefaultProjectConfig(),
        },
      ],
      activeProjectId: fallbackId,
      hadSavedProjects: false,
    };
  }

  try {
    const raw = window.localStorage.getItem(PROJECTS_STORAGE_KEY);
    const savedActive = window.localStorage.getItem(ACTIVE_PROJECT_ID_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedProjectRecord[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        const normalized = parsed
          .filter((item) => item && item.id && item.config)
          .map((item) => {
            const cleanedRaw: ProjectConfig = isLegacyUntouchedDemoLyrics(item.config.lyrics)
              ? { ...item.config, lyrics: [], lyricLaneCount: 0 }
              : item.config;
            return {
              id: item.id,
              updatedAt: Number(item.updatedAt) || Date.now(),
              config: normalizeProjectConfig(cleanedRaw),
            };
          });

        if (normalized.length > 0) {
          const activeExists = normalized.some((p) => p.id === savedActive);
          return {
            projects: normalized,
            activeProjectId: activeExists && savedActive ? savedActive : normalized[0].id,
            hadSavedProjects: true,
          };
        }
      }
    }
  } catch {
    // fallback to clean default project
  }

  const initialId = generateProjectId();
  const initialRecord: SavedProjectRecord = {
    id: initialId,
    updatedAt: Date.now(),
    config: createDefaultProjectConfig(),
  };

  saveProjectsToStorage([initialRecord], initialId);
  return {
    projects: [initialRecord],
    activeProjectId: initialId,
    hadSavedProjects: false,
  };
}

export function saveProjectsToStorage(
  projects: SavedProjectRecord[],
  activeProjectId: string
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PROJECTS_STORAGE_KEY, JSON.stringify(projects));
    window.localStorage.setItem(ACTIVE_PROJECT_ID_KEY, activeProjectId);
  } catch {
    // ignore storage quota errors
  }
}

export function createBlankNewProject(existingCount: number): SavedProjectRecord {
  const id = generateProjectId();
  const base = createDefaultProjectConfig(`Dự án mới #${existingCount + 1}`);
  return {
    id,
    updatedAt: Date.now(),
    config: base,
  };
}

export function duplicateSavedProject(source: SavedProjectRecord): SavedProjectRecord {
  const id = generateProjectId();
  const clonedConfig = JSON.parse(JSON.stringify(source.config)) as ProjectConfig;
  clonedConfig.projectName = `${source.config.projectName} (Bản sao)`;
  return {
    id,
    updatedAt: Date.now(),
    config: normalizeProjectConfig(clonedConfig),
  };
}

export function loadExportQueueFromStorage(): BackgroundExportJob[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(EXPORT_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as BackgroundExportJob[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveExportQueueToStorage(jobs: BackgroundExportJob[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(EXPORT_QUEUE_STORAGE_KEY, JSON.stringify(jobs));
  } catch {
    // ignore
  }
}
