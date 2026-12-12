import { CustomFontAsset } from '../../../shared/schema';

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

interface StoredFontRecord {
  key: string;
  projectId: string;
  fontId: string;
  family: string;
  displayName: string;
  fileName: string;
  format: 'ttf' | 'otf';
  updatedAt: number;
  blob: Blob;
}

const DB_NAME = 'vibe_editor_media_v1';
const DB_VERSION = 2;
const STORE_NAME = 'project_media';
const FONT_STORE_NAME = 'project_fonts';

const loadedBrowserFontFamilies = new Set<string>();

function makeKey(projectId: string, slot: string): string {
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
        if (!db.objectStoreNames.contains(FONT_STORE_NAME)) {
          const fontStore = db.createObjectStore(FONT_STORE_NAME, { keyPath: 'key' });
          fontStore.createIndex('projectId', 'projectId', { unique: false });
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

export async function registerFontFaceInBrowser(
  family: string,
  blob: Blob
): Promise<boolean> {
  if (typeof window === 'undefined' || typeof FontFace === 'undefined' || !document.fonts) {
    return false;
  }
  if (loadedBrowserFontFamilies.has(family)) {
    return true;
  }
  try {
    const buf = await blob.arrayBuffer();
    const face = new FontFace(family, buf);
    const loaded = await face.load();
    document.fonts.add(loaded);
    loadedBrowserFontFamilies.add(family);
    return true;
  } catch {
    return false;
  }
}

export async function saveProjectCustomFont(
  projectId: string,
  asset: CustomFontAsset,
  file: Blob
): Promise<void> {
  await registerFontFaceInBrowser(asset.family, file);

  try {
    const db = await openMediaDb();
    if (!db || !projectId) return;

    const record: StoredFontRecord = {
      key: makeKey(projectId, asset.id),
      projectId,
      fontId: asset.id,
      family: asset.family,
      displayName: asset.displayName,
      fileName: asset.fileName,
      format: asset.format,
      updatedAt: Date.now(),
      blob: file,
    };

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(FONT_STORE_NAME, 'readwrite');
        tx.objectStore(FONT_STORE_NAME).put(record);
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
    // ignore storage quota errors
  }
}

export async function loadProjectCustomFonts(
  projectId: string
): Promise<Array<{ asset: CustomFontAsset; file: File }>> {
  try {
    const db = await openMediaDb();
    if (!db || !projectId || !db.objectStoreNames.contains(FONT_STORE_NAME)) {
      db?.close();
      return [];
    }

    const rows = await new Promise<StoredFontRecord[]>((resolve) => {
      try {
        const tx = db.transaction(FONT_STORE_NAME, 'readonly');
        const idx = tx.objectStore(FONT_STORE_NAME).index('projectId');
        const req = idx.getAll(IDBKeyRange.only(projectId));
        req.onsuccess = () => {
          db.close();
          resolve((req.result || []) as StoredFontRecord[]);
        };
        req.onerror = () => {
          db.close();
          resolve([]);
        };
      } catch {
        db.close();
        resolve([]);
      }
    });

    const loaded: Array<{ asset: CustomFontAsset; file: File }> = [];
    for (const row of rows) {
      if (!row || !row.blob || !row.family) continue;
      await registerFontFaceInBrowser(row.family, row.blob);
      loaded.push({
        asset: {
          id: row.fontId,
          family: row.family,
          displayName: row.displayName,
          fileName: row.fileName,
          format: row.format,
        },
        file: toFile(
          row.blob,
          row.fileName,
          row.format === 'otf' ? 'font/otf' : 'font/ttf'
        ),
      });
    }
    return loaded;
  } catch {
    return [];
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
    // ignore storage failures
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
        const storeNames = [STORE_NAME];
        if (db.objectStoreNames.contains(FONT_STORE_NAME)) {
          storeNames.push(FONT_STORE_NAME);
        }
        const tx = db.transaction(storeNames, 'readwrite');
        for (const sName of storeNames) {
          const store = tx.objectStore(sName);
          const idx = store.index('projectId');
          const req = idx.getAllKeys(IDBKeyRange.only(projectId));
          req.onsuccess = () => {
            const keys = (req.result || []) as IDBValidKey[];
            for (const k of keys) {
              store.delete(k);
            }
          };
        }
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
    const [loadedMedia, loadedFonts] = await Promise.all([
      loadProjectMedia(fromProjectId),
      loadProjectCustomFonts(fromProjectId),
    ]);
    const entries = Object.entries(loadedMedia) as Array<[MediaSlot, File | undefined]>;
    await Promise.all([
      ...entries.map(([slot, file]) =>
        file ? saveProjectMedia(toProjectId, slot, file, file.name) : Promise.resolve()
      ),
      ...loadedFonts.map(({ asset, file }) =>
        saveProjectCustomFont(toProjectId, asset, file)
      ),
    ]);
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
