/**
 * Handles automatic saving of finished generations to the user's chosen local folder
 * (via Electron native FS or browser File System Access API fallback) and optional
 * automatic upload to configured Cloud Storage (Google Drive, S3/R2, WebDAV, or Mirror Folder).
 */

import { getMobileCloudConfig, uploadMobileCloud, syncMobileGalleryIndex } from './mobileCloudSync.js';

let webDirectoryHandle = null;
let webMergedDirectoryHandle = null;
const WEB_AUTO_DOWNLOAD_KEY = 'dreamfield_web_auto_download';
const CUSTOM_LOCAL_FOLDER_KEY = 'dreamfield_custom_local_folder';
const MERGED_AUTO_SAVE_KEY = 'dreamfield_merged_auto_save';
const MERGED_LOCAL_FOLDER_KEY = 'dreamfield_merged_local_folder';

export function isElectronStorageAvailable() {
    return typeof window !== 'undefined' && Boolean(window.dreamfield?.storage);
}

export function isElectronCloudAvailable() {
    return typeof window !== 'undefined' && Boolean(window.dreamfield?.cloud);
}

export function isAnyCloudAvailable() {
    return true; // Works via Electron IPC on desktop AND mobileCloudSync on iOS/Android/Web
}

export function isCapacitorNative() {
    return typeof window !== 'undefined' && Boolean(window.Capacitor?.isNativePlatform?.());
}

export function isMobileDevice() {
    if (isCapacitorNative()) return true;
    if (typeof navigator === 'undefined') return false;
    return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || '');
}

export function isDirectoryPickerSupported() {
    return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function' && !isCapacitorNative();
}

export function getCustomLocalFolder() {
    if (typeof localStorage === 'undefined') return 'Pictures/Dreamfield-Studio';
    return localStorage.getItem(CUSTOM_LOCAL_FOLDER_KEY) || 'Pictures/Dreamfield-Studio';
}

export function setCustomLocalFolder(folderPath) {
    const clean = String(folderPath || '')
        .replace(/\\+/g, '/')
        .replace(/\.\./g, '')
        .replace(/^\/+|\/+$/g, '')
        .trim();
    const finalPath = clean || 'Pictures/Dreamfield-Studio';
    if (typeof localStorage !== 'undefined') {
        localStorage.setItem(CUSTOM_LOCAL_FOLDER_KEY, finalPath);
    }
    return finalPath;
}

export function getMergedAutoSave() {
    if (typeof localStorage === 'undefined') return true;
    const raw = localStorage.getItem(MERGED_AUTO_SAVE_KEY);
    return raw === null ? true : raw === 'true';
}

export function setMergedAutoSave(enabled) {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(MERGED_AUTO_SAVE_KEY, enabled ? 'true' : 'false');
}

export function getMergedLocalFolder() {
    if (typeof localStorage === 'undefined') return 'Pictures/Dreamfield-Studio/Merged';
    return localStorage.getItem(MERGED_LOCAL_FOLDER_KEY) || 'Pictures/Dreamfield-Studio/Merged';
}

export function setMergedLocalFolder(folderPath) {
    const clean = String(folderPath || '')
        .replace(/\\+/g, '/')
        .replace(/\.\./g, '')
        .replace(/^\/+|\/+$/g, '')
        .trim();
    const finalPath = clean || 'Pictures/Dreamfield-Studio/Merged';
    if (typeof localStorage !== 'undefined') {
        localStorage.setItem(MERGED_LOCAL_FOLDER_KEY, finalPath);
    }
    return finalPath;
}

export function getWebMergedDirectoryName() {
    return webMergedDirectoryHandle?.name || '';
}

export function getWebAutoDownload() {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(WEB_AUTO_DOWNLOAD_KEY) === 'true';
}

export function setWebAutoDownload(enabled) {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(WEB_AUTO_DOWNLOAD_KEY, enabled ? 'true' : 'false');
}

export function getWebDirectoryName() {
    return webDirectoryHandle?.name || '';
}

/**
 * Picks a session directory on Desktop Chromium browsers.
 * Returns `{ cancelled: true, name: '' }` on user cancel, never throwing a raw AbortError popup.
 * Throws a clear mobile-friendly error when Android WebView/APK blocks showDirectoryPicker.
 */
export async function pickWebDirectory() {
    if (isCapacitorNative() || typeof window === 'undefined' || typeof window.showDirectoryPicker !== 'function') {
        throw new Error('Android/iOS apps and mobile WebViews do not support desktop folder pickers. Choose or type a Custom Local Folder above instead.');
    }
    try {
        webDirectoryHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
        return { cancelled: false, name: webDirectoryHandle.name };
    } catch (err) {
        if (err?.name === 'AbortError') {
            if (isMobileDevice()) {
                throw new Error('Android blocked the system folder picker. Select or type a Custom Local Folder above (e.g. Pictures/Dreamfield-Studio or Download/Dreamfield-Studio).');
            }
            return { cancelled: true, name: '' };
        }
        throw err;
    }
}

async function saveToWebDirectory(url, filename) {
    if (!webDirectoryHandle) return null;
    const resp = await fetch(url);
    const blob = await resp.blob();
    const fileHandle = await webDirectoryHandle.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    return `${webDirectoryHandle.name}/${filename}`;
}

export function resolveCapacitorSaveTargets(customFolder, filename) {
    const cleanFolder = String(customFolder || 'Pictures/Dreamfield-Studio')
        .replace(/\\+/g, '/')
        .replace(/\.\./g, '')
        .replace(/^\/+|\/+$/g, '')
        .trim() || 'Pictures/Dreamfield-Studio';
    const targetPath = `${cleanFolder}/${filename}`;
    const targets = [];
    if (/^(download|downloads|pictures|dcim|movies)\//i.test(cleanFolder)) {
        targets.push({ directory: 'EXTERNAL_STORAGE', path: targetPath, label: targetPath });
    }
    const docRel = cleanFolder.replace(/^documents\//i, '');
    targets.push({ directory: 'DOCUMENTS', path: `${docRel}/${filename}`, label: `Documents/${docRel}/${filename}` });
    targets.push({ directory: 'DATA', path: targetPath, label: `AppData/${targetPath}` });
    return targets;
}

async function ensureCapacitorFsPermission(fsPlugin) {
    try {
        if (typeof fsPlugin.checkPermissions === 'function') {
            const status = await fsPlugin.checkPermissions();
            if (status?.publicStorage === 'granted') return true;
        }
        if (typeof fsPlugin.requestPermissions === 'function') {
            const req = await fsPlugin.requestPermissions();
            return req?.publicStorage === 'granted';
        }
    } catch (_) { /* Android 11+ scoped storage handles Documents without legacy permission */ }
    return false;
}

function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
}

async function fetchMediaAsBase64(url) {
    if (String(url).startsWith('data:')) {
        const idx = url.indexOf(',');
        return idx >= 0 ? url.slice(idx + 1) : url;
    }
    // 1. Prefer native CapacitorHttp (bypasses WebView CORS on CDN URLs)
    const capHttp = typeof window !== 'undefined' ? window.Capacitor?.Plugins?.CapacitorHttp : null;
    if (capHttp && typeof capHttp.get === 'function') {
        try {
            const res = await capHttp.get({ url, responseType: 'arraybuffer' });
            if (res && res.status >= 200 && res.status < 300 && res.data) {
                if (typeof res.data === 'string') return res.data;
                return arrayBufferToBase64(res.data);
            }
        } catch (_) { /* fall through to fetch */ }
    }
    // 2. Fallback to standard fetch + FileReader
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} fetching media`);
    const blob = await resp.blob();
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
            const res = String(reader.result || '');
            const idx = res.indexOf(',');
            resolve(idx >= 0 ? res.slice(idx + 1) : res);
        };
        reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
        reader.readAsDataURL(blob);
    });
}

async function trySaveToCapacitorFilesystem(url, mediaType, filename) {
    const fsPlugin = typeof window !== 'undefined' ? window.Capacitor?.Plugins?.Filesystem : null;
    if (!fsPlugin || (typeof fsPlugin.writeFile !== 'function' && typeof fsPlugin.downloadFile !== 'function')) {
        return { localPath: '', error: 'Capacitor Filesystem plugin unavailable.' };
    }

    await ensureCapacitorFsPermission(fsPlugin);

    const targets = resolveCapacitorSaveTargets(getCustomLocalFolder(), filename);
    const isDataUrl = String(url).startsWith('data:');
    let lastError = '';

    // Fast path for http(s) URLs: native downloadFile (zero CORS, zero base64 RAM overhead)
    if (!isDataUrl && typeof fsPlugin.downloadFile === 'function') {
        for (const t of targets) {
            try {
                const res = await fsPlugin.downloadFile({
                    url,
                    path: t.path,
                    directory: t.directory,
                    recursive: true,
                });
                if (res?.path) return { localPath: t.label, error: '' };
            } catch (err) {
                lastError = err?.message || String(err);
            }
        }
    }

    // Fallback path: fetch bytes (CapacitorHttp -> fetch -> data URL) and writeFile
    if (typeof fsPlugin.writeFile === 'function') {
        try {
            const base64Data = await fetchMediaAsBase64(url);
            for (const t of targets) {
                try {
                    await fsPlugin.writeFile({
                        path: t.path,
                        data: base64Data,
                        directory: t.directory,
                        recursive: true,
                    });
                    return { localPath: t.label, error: '' };
                } catch (err) {
                    lastError = err?.message || String(err);
                }
            }
        } catch (err) {
            lastError = err?.message || String(err);
        }
    }

    if (lastError) {
        console.warn('[AutoSave] Capacitor Filesystem save failed:', lastError);
    }
    return { localPath: '', error: lastError };
}

async function triggerSafeBlobDownload(url, filename) {
    if (typeof document === 'undefined' || typeof fetch !== 'function' || typeof URL?.createObjectURL !== 'function') {
        return false;
    }
    try {
        const resp = await fetch(url, { mode: 'cors' });
        if (!resp.ok) return false;
        const blob = await resp.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = filename;
        a.rel = 'noopener noreferrer';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => {
            try { URL.revokeObjectURL(blobUrl); } catch (_) { /* ignore */ }
        }, 1500);
        return true;
    } catch (err) {
        // NEVER fall back to clicking a cross-origin URL in the current tab:
        // mobile browsers ignore `download` on cross-origin links and navigate
        // away from the app, destroying the active generation queue!
        console.warn('[AutoSave] Skipped web auto-download (CORS prevented blob fetch; media is safely saved in Gallery):', err?.message || err);
        return false;
    }
}

export async function autoSaveAndSync({ url, mediaType = 'image', metadata = {} }) {
    const result = {
        localPath: '',
        fileUrl: '',
        mirroredPath: '',
        cloudUrl: '',
        cloudProvider: '',
        saveError: '',
        cloudError: '',
    };

    if (!url) return result;

    // ── Local Auto-Save ───────────────────────────────────────────────────────
    if (isElectronStorageAvailable()) {
        try {
            const storageCfg = await window.dreamfield.storage.getConfig();
            if (storageCfg?.autoSave && storageCfg?.outputDir) {
                const saved = await window.dreamfield.storage.saveMedia({
                    url,
                    mediaType,
                    metadata,
                });
                if (saved?.ok) {
                    result.localPath = saved.localPath || '';
                    result.fileUrl = saved.fileUrl || '';
                    result.mirroredPath = saved.mirroredPath || '';
                }
            }
        } catch (err) {
            console.warn('[AutoSave] Local save failed:', err.message);
            result.saveError = err.message;
        }
    } else if (webDirectoryHandle) {
        try {
            const ext = mediaType === 'video' ? 'mp4' : 'png';
            const filename = `dreamfield_${Date.now()}_${String(metadata.id || '').slice(0, 8)}.${ext}`;
            const rel = await saveToWebDirectory(url, filename);
            if (rel) result.localPath = rel;
        } catch (err) {
            result.saveError = err.message;
        }
    } else if (isCapacitorNative()) {
        if (getWebAutoDownload()) {
            const ext = mediaType === 'video' ? 'mp4' : 'png';
            const filename = `dreamfield_${Date.now()}_${String(metadata.id || '').slice(0, 8)}.${ext}`;
            const capSaved = await trySaveToCapacitorFilesystem(url, mediaType, filename);
            if (capSaved.localPath) {
                result.localPath = capSaved.localPath;
            } else {
                if (capSaved.error) result.saveError = capSaved.error;
                await triggerSafeBlobDownload(url, filename);
            }
        }
    } else if (getWebAutoDownload()) {
        const ext = mediaType === 'video' ? 'mp4' : 'png';
        const prefix = buildFolderFilenamePrefix(getCustomLocalFolder(), 'dreamfield');
        const filename = `${prefix}-${metadata.id || Date.now()}.${ext}`;
        const ok = await triggerSafeBlobDownload(url, filename);
        if (!ok) {
            result.saveError = 'Browser blocked automatic download (CORS). Image is safely saved in your Gallery.';
        }
    }

    // ── Cloud Storage Auto-Sync (Electron OR Mobile Browser!) ─────────────────
    if (isElectronCloudAvailable()) {
        try {
            const cloudCfg = await window.dreamfield.cloud.getConfig();
            if (cloudCfg?.enabled && cloudCfg?.provider && cloudCfg.provider !== 'none') {
                const uploaded = await window.dreamfield.cloud.upload({
                    localPath: result.localPath || undefined,
                    url,
                    mediaType,
                    metadata,
                });
                if (uploaded?.ok) {
                    result.cloudUrl = uploaded.cloudUrl || '';
                    result.cloudProvider = uploaded.provider || cloudCfg.provider;
                }
            }
        } catch (err) {
            console.warn('[AutoSave] Cloud sync failed:', err.message);
            result.cloudError = err.message;
        }
    } else {
        try {
            const mobileCfg = getMobileCloudConfig();
            if (mobileCfg?.enabled && mobileCfg?.provider && mobileCfg.provider !== 'none') {
                const uploaded = await uploadMobileCloud({ url, mediaType, metadata });
                if (uploaded?.ok) {
                    result.cloudUrl = uploaded.cloudUrl || '';
                    result.cloudProvider = uploaded.provider || mobileCfg.provider;
                }
            }
        } catch (err) {
            console.warn('[AutoSave] Mobile cloud sync failed:', err.message);
            result.cloudError = err.message;
        }
    }

    return result;
}

export async function manualCloudUpload(entry) {
    if (isElectronCloudAvailable()) {
        return window.dreamfield.cloud.upload({
            localPath: entry.localPath || undefined,
            url: entry.url,
            mediaType: entry.mediaType || 'image',
            metadata: {
                id: entry.id,
                prompt: entry.prompt,
                model: entry.model,
                provider: entry.provider,
            },
        });
    }
    return uploadMobileCloud({
        url: entry.url,
        mediaType: entry.mediaType || 'image',
        metadata: {
            id: entry.id,
            prompt: entry.prompt,
            model: entry.model,
            provider: entry.provider,
        },
    });
}

export function buildFolderFilenamePrefix(folderPath, fallback = 'dreamfield') {
    const clean = String(folderPath || '')
        .replace(/\\+/g, '/')
        .replace(/\.\./g, '')
        .replace(/^\/+|\/+$/g, '')
        .trim();
    const leaf = clean.split('/').filter(Boolean).pop() || fallback;
    return leaf.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').slice(0, 32) || fallback;
}

/**
 * Picks a dedicated local folder for saving combined multi-image merged references
 * (Desktop Chromium File System Access API).
 */
export async function pickWebMergedDirectory() {
    if (isCapacitorNative() || typeof window === 'undefined' || typeof window.showDirectoryPicker !== 'function') {
        throw new Error('Mobile browsers/PWAs restrict custom folder pickers and save downloads to your default Download folder. You can set a Merged Folder label/prefix above or use the Desktop app for custom paths.');
    }
    try {
        webMergedDirectoryHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
        return { cancelled: false, name: webMergedDirectoryHandle.name };
    } catch (err) {
        if (err?.name === 'AbortError') {
            if (isMobileDevice()) {
                throw new Error('Android blocked the system folder picker. Combined images will download to your default Download folder using your custom prefix.');
            }
            return { cancelled: true, name: '' };
        }
        throw err;
    }
}

async function saveBlobToDirectoryHandle(handle, blob, filename) {
    if (!handle || !blob) return '';
    const fileHandle = await handle.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    return `${handle.name}/${filename}`;
}

async function triggerBlobFileDownload(blob, filename) {
    if (!blob || typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') {
        return false;
    }
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => {
        try { URL.revokeObjectURL(blobUrl); } catch (_) { /* ignore */ }
    }, 1500);
    return true;
}

/**
 * Automatically saves a combined multi-image merged JPEG to local storage
 * (Electron native FS -> dedicated merged folder handle -> main folder handle ->
 * Capacitor Filesystem -> safe same-origin Blob download into Download/).
 */
export async function saveMergedImageToLocal(merged) {
    if (!merged || !getMergedAutoSave()) {
        return { saved: false, skipped: true, localPath: '', error: '' };
    }

    const prefix = buildFolderFilenamePrefix(getMergedLocalFolder(), 'Merged');
    const dims = merged.width && merged.height ? `${merged.width}x${merged.height}` : 'combined';
    const filename = `${prefix}_${dims}_${Date.now()}.jpg`;
    const blob = merged.blob || merged.file || null;

    try {
        // 1. Electron Desktop native FS
        if (isElectronStorageAvailable() && window.dreamfield?.storage?.saveMedia && merged.dataUrl) {
            const saved = await window.dreamfield.storage.saveMedia({
                url: merged.dataUrl,
                mediaType: 'image',
                metadata: {
                    id: `merged_${Date.now()}`,
                    model: 'merged-reference',
                    prompt: `Merged reference (${dims})`,
                    customSubdir: getMergedLocalFolder(),
                },
            });
            if (saved?.ok) {
                return { saved: true, skipped: false, localPath: saved.localPath || filename, error: '' };
            }
        }

        // 2. Dedicated Desktop Browser merged folder handle
        if (webMergedDirectoryHandle && blob) {
            const localPath = await saveBlobToDirectoryHandle(webMergedDirectoryHandle, blob, filename);
            return { saved: true, skipped: false, localPath, error: '' };
        }

        // 3. Main Desktop Browser folder handle
        if (webDirectoryHandle && blob) {
            const localPath = await saveBlobToDirectoryHandle(webDirectoryHandle, blob, filename);
            return { saved: true, skipped: false, localPath, error: '' };
        }

        // 4. Capacitor Native App
        if (isCapacitorNative() && merged.dataUrl) {
            const capRes = await trySaveToCapacitorFilesystem(merged.dataUrl, 'image', filename);
            if (capRes?.localPath) {
                return { saved: true, skipped: false, localPath: capRes.localPath, error: '' };
            }
        }

        // 5. Web / Mobile PWA safe same-origin Blob download (saves into OS Download/)
        if (blob) {
            const ok = await triggerBlobFileDownload(blob, filename);
            if (ok) return { saved: true, skipped: false, localPath: `Download/${filename}`, error: '' };
        }
        if (merged.dataUrl) {
            const ok = await triggerSafeBlobDownload(merged.dataUrl, filename);
            if (ok) return { saved: true, skipped: false, localPath: `Download/${filename}`, error: '' };
        }
        return { saved: false, skipped: false, localPath: '', error: 'Could not save merged image locally.' };
    } catch (err) {
        console.warn('[AutoSave] Merged image local save failed:', err?.message || err);
        return { saved: false, skipped: false, localPath: '', error: err?.message || String(err) };
    }
}

export async function syncGalleryWithCloud(localItems = []) {
    if (isElectronCloudAvailable() && window.dreamfield.cloud.syncGallery) {
        return window.dreamfield.cloud.syncGallery({ items: localItems });
    }
    return syncMobileGalleryIndex(localItems);
}
