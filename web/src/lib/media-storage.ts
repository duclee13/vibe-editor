export type MediaSlot = 'bgm' | 'video01' | 'video02';

interface StoredMediaRecord {
  key: string;
  projectId: string;
  slot: MediaSlot;
  fileName: string;
  mimeType: string;
  updatedAt: number;
  blob: Blob;
}

const DB_NAME = 'vibe_editor_media_v1';
const DB_VERSION = 1;
const STORE_NAME = 'project_media';

function makeKey(projectId: string, slot: MediaSlot): string {
  return `${projectId}:${slot}`;
}

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('projectId', 'projectId', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function toFile(blob: Blob, fileName: string, mimeType: string): File {
  if (blob instanceof File && blob.name === fileName) {
    return blob;
  }
  try {
    return new File([blob], fileName, {
      type: mimeType || blob.type || 'application/octet-stream',
    });
  } catch {
    return blob as File;
  }
}

export async function saveProjectMedia(
  projectId: string,
  slot: MediaSlot,
  file: Blob,
  fileName?: string
): Promise<void> {
  try {
    const db = await openMediaDb();
    if (!db || !projectId) return;

    const resolvedName =
      fileName || (file instanceof File ? file.name : undefined) || `${slot}.bin`;
    const record: StoredMediaRecord = {
      key: makeKey(projectId, slot),
      projectId,
      slot,
      fileName: resolvedName,
      mimeType: file.type || 'application/octet-stream',
      updatedAt: Date.now(),
      blob: file,
    };

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      } catch {
        db.close();
        resolve();
      }
    });
  } catch {
    // ignore storage failures (e.g., private browsing quota)
  }
}

export async function loadProjectMedia(
  projectId: string
): Promise<Partial<Record<MediaSlot, File>>> {
  try {
    const db = await openMediaDb();
    if (!db || !projectId) return {};

    return await new Promise<Partial<Record<MediaSlot, File>>>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const idx = store.index('projectId');
        const req = idx.getAll(IDBKeyRange.only(projectId));
        req.onsuccess = () => {
          const rows = (req.result || []) as StoredMediaRecord[];
          const out: Partial<Record<MediaSlot, File>> = {};
          for (const row of rows) {
            if (row && row.slot && row.blob) {
              out[row.slot] = toFile(row.blob, row.fileName, row.mimeType);
            }
          }
          db.close();
          resolve(out);
        };
        req.onerror = () => {
          db.close();
          resolve({});
        };
      } catch {
        db.close();
        resolve({});
      }
    });
  } catch {
    return {};
  }
}

export async function deleteProjectMediaSlot(
  projectId: string,
  slot: MediaSlot
): Promise<void> {
  try {
    const db = await openMediaDb();
    if (!db || !projectId) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(makeKey(projectId, slot));
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      } catch {
        db.close();
        resolve();
      }
    });
  } catch {
    // ignore
  }
}

export async function deleteAllProjectMedia(projectId: string): Promise<void> {
  try {
    const db = await openMediaDb();
    if (!db || !projectId) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const idx = store.index('projectId');
        const req = idx.getAllKeys(IDBKeyRange.only(projectId));
        req.onsuccess = () => {
          const keys = (req.result || []) as IDBValidKey[];
          for (const k of keys) {
            store.delete(k);
          }
        };
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      } catch {
        db.close();
        resolve();
      }
    });
  } catch {
    // ignore
  }
}

export async function copyProjectMedia(
  fromProjectId: string,
  toProjectId: string
): Promise<void> {
  try {
    if (!fromProjectId || !toProjectId || fromProjectId === toProjectId) return;
    const loaded = await loadProjectMedia(fromProjectId);
    const entries = Object.entries(loaded) as Array<[MediaSlot, File | undefined]>;
    await Promise.all(
      entries.map(([slot, file]) =>
        file ? saveProjectMedia(toProjectId, slot, file, file.name) : Promise.resolve()
      )
    );
  } catch {
    // ignore
  }
}

export async function listProjectIdsWithMedia(): Promise<Set<string>> {
  try {
    const db = await openMediaDb();
    if (!db) return new Set();

    return await new Promise<Set<string>>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAllKeys();
        req.onsuccess = () => {
          const ids = new Set<string>();
          const keys = (req.result || []) as string[];
          for (const k of keys) {
            if (typeof k === 'string') {
              const sep = k.lastIndexOf(':');
              if (sep > 0) ids.add(k.slice(0, sep));
            }
          }
          db.close();
          resolve(ids);
        };
        req.onerror = () => {
          db.close();
          resolve(new Set());
        };
      } catch {
        db.close();
        resolve(new Set());
      }
    });
  } catch {
    return new Set();
  }
}
