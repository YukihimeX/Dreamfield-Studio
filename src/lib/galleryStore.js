/**
 * Persistent Gallery Store (IndexedDB-backed with localStorage migration & fallback)
 * plus persistent Composer Draft State so prompts, reference images, and settings are
 * never lost when swapping models or restarting Dreamfield-Studio.
 */

const DB_NAME = 'DreamfieldStudioDB';
const DB_VERSION = 1;
const STORE_NAME = 'gallery';
const LEGACY_IMAGE_KEY = 'muapi_history';
const LEGACY_VIDEO_KEY = 'muapi_video_history';
const FALLBACK_KEY = 'dreamfield_gallery_fallback';
const COMPOSER_PREFIX = 'dreamfield_composer_';

let dbPromise = null;

function openDb() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
        try {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
                    store.createIndex('timestamp', 'timestamp', { unique: false });
                    store.createIndex('mediaType', 'mediaType', { unique: false });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
        } catch (_) {
            resolve(null);
        }
    });
    return dbPromise;
}

export const GALLERY_PAGE_SIZE = 20;

function normalizeEntry(entry, defaultMediaType = 'image') {
    return {
        id: String(entry.id || `df_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`),
        mediaType: entry.mediaType || defaultMediaType,
        url: entry.url || '',
        localPath: entry.localPath || '',
        fileUrl: entry.fileUrl || '',
        mirroredPath: entry.mirroredPath || '',
        cloudUrl: entry.cloudUrl || '',
        cloudProvider: entry.cloudProvider || '',
        prompt: entry.prompt || '',
        negativePrompt: entry.negativePrompt || entry.negative_prompt || '',
        provider: entry.provider || (String(entry.model || '').startsWith('local:') ? 'local' : 'muapi'),
        providerName: entry.providerName || '',
        model: entry.model || '',
        modelName: entry.modelName || entry.model || '',
        mode: entry.mode || (defaultMediaType === 'video' ? 't2v' : 't2i'),
        aspectRatio: entry.aspectRatio || entry.aspect_ratio || '1:1',
        resolution: entry.resolution || '',
        duration: entry.duration || null,
        seed: entry.seed ?? -1,
        steps: entry.steps ?? 25,
        guidanceScale: entry.guidanceScale ?? entry.guidance_scale ?? 7.5,
        style: entry.style || 'None',
        cameraSettings: entry.cameraSettings && typeof entry.cameraSettings === 'object' ? entry.cameraSettings : null,
        lora: entry.lora || '',
        loraWeight: entry.loraWeight ?? 1.0,
        referenceImages: Array.isArray(entry.referenceImages) ? entry.referenceImages : [],
        favorite: Boolean(entry.favorite),
        timestamp: entry.timestamp || new Date().toISOString(),
        durationMs: entry.durationMs || 0,
    };
}

let migratedLegacy = false;

async function migrateLegacyIfNeeded(db) {
    if (migratedLegacy || typeof localStorage === 'undefined') return;
    migratedLegacy = true;

    const legacyItems = [];
    try {
        const imgs = JSON.parse(localStorage.getItem(LEGACY_IMAGE_KEY) || '[]');
        if (Array.isArray(imgs)) {
            imgs.forEach((e) => {
                if (e?.url) legacyItems.push(normalizeEntry(e, 'image'));
            });
        }
    } catch (_) { /* ignore */ }

    try {
        const vids = JSON.parse(localStorage.getItem(LEGACY_VIDEO_KEY) || '[]');
        if (Array.isArray(vids)) {
            vids.forEach((e) => {
                if (e?.url) legacyItems.push(normalizeEntry(e, 'video'));
            });
        }
    } catch (_) { /* ignore */ }

    if (!legacyItems.length || !db) return;

    await new Promise((resolve) => {
        try {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            legacyItems.forEach((item) => {
                const getReq = store.get(item.id);
                getReq.onsuccess = () => {
                    if (!getReq.result) store.put(item);
                };
            });
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        } catch (_) {
            resolve();
        }
    });
}

export async function listGalleryItems(mediaType = 'image') {
    const db = await openDb();
    if (db) {
        await migrateLegacyIfNeeded(db);
        const all = await new Promise((resolve) => {
            try {
                const tx = db.transaction(STORE_NAME, 'readonly');
                const store = tx.objectStore(STORE_NAME);
                const req = store.getAll();
                req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
                req.onerror = () => resolve([]);
            } catch (_) {
                resolve([]);
            }
        });
        return all
            .filter((item) => !mediaType || item.mediaType === mediaType)
            .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    }

    // Fallback: localStorage
    try {
        const raw = JSON.parse(localStorage.getItem(FALLBACK_KEY) || '[]');
        return raw
            .filter((item) => !mediaType || item.mediaType === mediaType)
            .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    } catch (_) {
        return [];
    }
}

function matchesGalleryFilter(item, { mediaType = 'image', searchQuery = '', onlyFavorites = false, providerFilter = 'all' } = {}) {
    if (mediaType && item.mediaType !== mediaType) return false;
    if (onlyFavorites && !item.favorite) return false;
    if (providerFilter && providerFilter !== 'all' && item.provider !== providerFilter) return false;
    const q = String(searchQuery || '').trim().toLowerCase();
    if (q) {
        const hay = `${item.prompt || ''} ${item.modelName || ''} ${item.model || ''} ${item.providerName || ''} ${item.provider || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
    }
    return true;
}

/**
 * Loads only a single page (default: 20 most recent) of gallery items using an
 * IndexedDB descending `timestamp` cursor so mobile PWAs never pull 100+ full
 * records (and embedded reference thumbnails) into RAM on startup.
 */
export async function listGalleryPage({
    mediaType = 'image',
    offset = 0,
    limit = GALLERY_PAGE_SIZE,
    searchQuery = '',
    onlyFavorites = false,
    providerFilter = 'all',
} = {}) {
    const safeOffset = Math.max(0, Number(offset) || 0);
    const safeLimit = Math.max(1, Number(limit) || GALLERY_PAGE_SIZE);
    const filterOpts = { mediaType, searchQuery, onlyFavorites, providerFilter };

    const db = await openDb();
    if (db) {
        await migrateLegacyIfNeeded(db);
        const pageResult = await new Promise((resolve) => {
            try {
                const tx = db.transaction(STORE_NAME, 'readonly');
                const store = tx.objectStore(STORE_NAME);
                const source = store.indexNames.contains('timestamp') ? store.index('timestamp') : store;
                const req = source.openCursor(null, 'prev');
                const items = [];
                let matched = 0;
                let hasMore = false;

                req.onsuccess = (ev) => {
                    const cursor = ev.target.result;
                    if (!cursor) {
                        resolve({ items, total: matched, hasMore, nextOffset: safeOffset + items.length });
                        return;
                    }
                    const val = cursor.value;
                    if (val && matchesGalleryFilter(val, filterOpts)) {
                        if (matched >= safeOffset && items.length < safeLimit) {
                            items.push(val);
                        } else if (matched >= safeOffset + safeLimit) {
                            hasMore = true;
                        }
                        matched++;
                    }
                    cursor.continue();
                };
                req.onerror = () => resolve({ items: [], total: 0, hasMore: false, nextOffset: safeOffset });
            } catch (_) {
                resolve({ items: [], total: 0, hasMore: false, nextOffset: safeOffset });
            }
        });
        return pageResult;
    }

    // Fallback: localStorage
    try {
        const raw = JSON.parse(localStorage.getItem(FALLBACK_KEY) || '[]');
        const filtered = raw
            .filter((item) => matchesGalleryFilter(item, filterOpts))
            .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
        const items = filtered.slice(safeOffset, safeOffset + safeLimit);
        return {
            items,
            total: filtered.length,
            hasMore: safeOffset + items.length < filtered.length,
            nextOffset: safeOffset + items.length,
        };
    } catch (_) {
        return { items: [], total: 0, hasMore: false, nextOffset: safeOffset };
    }
}

export async function saveGalleryItem(rawEntry) {
    const entry = normalizeEntry(rawEntry, rawEntry.mediaType || 'image');
    const db = await openDb();
    if (db) {
        await new Promise((resolve) => {
            try {
                const tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).put(entry);
                tx.oncomplete = () => resolve();
                tx.onerror = () => resolve();
            } catch (_) {
                resolve();
            }
        });
        return entry;
    }

    try {
        const list = JSON.parse(localStorage.getItem(FALLBACK_KEY) || '[]');
        const idx = list.findIndex((x) => x.id === entry.id);
        if (idx >= 0) list[idx] = entry;
        else list.unshift(entry);
        localStorage.setItem(FALLBACK_KEY, JSON.stringify(list.slice(0, 150)));
    } catch (_) { /* ignore */ }
    return entry;
}

export async function updateGalleryItem(id, patch) {
    const db = await openDb();
    if (db) {
        // Direct O(1) key lookup instead of loading the entire gallery into RAM
        const existing = await new Promise((resolve) => {
            try {
                const tx = db.transaction(STORE_NAME, 'readonly');
                const req = tx.objectStore(STORE_NAME).get(id);
                req.onsuccess = () => resolve(req.result || null);
                req.onerror = () => resolve(null);
            } catch (_) {
                resolve(null);
            }
        });
        if (!existing) return null;
        return saveGalleryItem({ ...existing, ...patch });
    }

    const items = await listGalleryItems(null);
    const existing = items.find((i) => i.id === id);
    if (!existing) return null;
    const updated = { ...existing, ...patch };
    return saveGalleryItem(updated);
}

export async function deleteGalleryItem(id) {
    const db = await openDb();
    if (db) {
        await new Promise((resolve) => {
            try {
                const tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).delete(id);
                tx.oncomplete = () => resolve();
                tx.onerror = () => resolve();
            } catch (_) {
                resolve();
            }
        });
        return;
    }

    try {
        const list = JSON.parse(localStorage.getItem(FALLBACK_KEY) || '[]').filter((x) => x.id !== id);
        localStorage.setItem(FALLBACK_KEY, JSON.stringify(list));
    } catch (_) { /* ignore */ }
}

// ── Persistent Composer State (never lose prompt/model/settings/refs on swap or reload) ──
export function saveComposerState(studioKey, state) {
    if (typeof localStorage === 'undefined') return;
    try {
        // Avoid bloating localStorage with massive inline data URLs in reference images
        const sanitized = {
            ...state,
            referenceImages: Array.isArray(state.referenceImages)
                ? state.referenceImages.map((ref) => ({
                    url: String(ref.url || '').length < 400_000 ? ref.url : '',
                    thumbnail: String(ref.thumbnail || '').length < 80_000 ? ref.thumbnail : '',
                    name: ref.name || '',
                })).filter((r) => r.url)
                : [],
        };
        localStorage.setItem(`${COMPOSER_PREFIX}${studioKey}`, JSON.stringify(sanitized));
    } catch (err) {
        console.warn('[GalleryStore] Failed saving composer state:', err.message);
    }
}

export function loadComposerState(studioKey) {
    if (typeof localStorage === 'undefined') return null;
    try {
        const raw = localStorage.getItem(`${COMPOSER_PREFIX}${studioKey}`);
        return raw ? JSON.parse(raw) : null;
    } catch (_) {
        return null;
    }
}

/**
 * Merges remote cloud gallery index items into local IndexedDB without duplicating
 * existing entries (backfills cloudUrl/favorite when missing).
 */
export async function mergeGalleryItems(remoteItems = []) {
    if (!Array.isArray(remoteItems) || remoteItems.length === 0) return { added: 0, updated: 0 };
    const existingAll = await listGalleryItems(null);
    const byId = new Map(existingAll.map((it) => [it.id, it]));
    let added = 0;
    let updated = 0;

    for (const raw of remoteItems) {
        if (!raw?.id || !(raw.url || raw.cloudUrl)) continue;
        const cur = byId.get(raw.id);
        if (!cur) {
            await saveGalleryItem({
                ...raw,
                url: raw.url || raw.cloudUrl,
                localPath: '',
                fileUrl: '',
            });
            added++;
        } else if ((!cur.cloudUrl && raw.cloudUrl) || (!cur.favorite && raw.favorite)) {
            await updateGalleryItem(cur.id, {
                cloudUrl: cur.cloudUrl || raw.cloudUrl || '',
                cloudProvider: cur.cloudProvider || raw.cloudProvider || '',
                favorite: cur.favorite || Boolean(raw.favorite),
            });
            updated++;
        }
    }
    return { added, updated };
}

// ── 1-Click Image -> Video Studio ("Animate") Handoff Bridge ──────────────────
let pendingAnimatePayload = null;

export function requestAnimateInVideoStudio(item) {
    if (!item) return;
    const payload = {
        url: item.url || item.fileUrl || '',
        thumbnail: item.fileUrl || item.url || '',
        prompt: item.prompt || '',
        aspectRatio: item.aspectRatio || '16:9',
        name: `Gallery_${String(item.id || '').slice(0, 8)}`,
    };
    pendingAnimatePayload = payload;
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('navigate', { detail: { page: 'video' } }));
        setTimeout(() => {
            window.dispatchEvent(new CustomEvent('dreamfield:animate-image', { detail: payload }));
        }, 30);
    }
}

export function consumePendingAnimatePayload() {
    const p = pendingAnimatePayload;
    pendingAnimatePayload = null;
    return p;
}
