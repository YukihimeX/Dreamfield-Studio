/**
 * Handles automatic saving of finished generations to the user's chosen local folder
 * (via Electron native FS or browser File System Access API fallback) and optional
 * automatic upload to configured Cloud Storage (Google Drive, S3/R2, WebDAV, or Mirror Folder).
 */

import { getMobileCloudConfig, uploadMobileCloud, syncMobileGalleryIndex } from './mobileCloudSync.js';

let webDirectoryHandle = null;
const WEB_AUTO_DOWNLOAD_KEY = 'dreamfield_web_auto_download';
const CUSTOM_LOCAL_FOLDER_KEY = 'dreamfield_custom_local_folder';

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

async function trySaveToCapacitorFilesystem(url, mediaType, filename) {
    const fsPlugin = typeof window !== 'undefined' ? window.Capacitor?.Plugins?.Filesystem : null;
    if (!fsPlugin || typeof fsPlugin.writeFile !== 'function') return '';
    try {
        const resp = await fetch(url);
        if (!resp.ok) return '';
        const blob = await resp.blob();
        const base64Data = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
                const res = String(reader.result || '');
                const idx = res.indexOf(',');
                resolve(idx >= 0 ? res.slice(idx + 1) : res);
            };
            reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
            reader.readAsDataURL(blob);
        });
        const customFolder = getCustomLocalFolder();
        const targetPath = `${customFolder}/${filename}`;
        await fsPlugin.writeFile({
            path: targetPath,
            data: base64Data,
            directory: 'DOCUMENTS',
            recursive: true,
        });
        return `Documents/${targetPath}`;
    } catch (err) {
        console.warn('[AutoSave] Capacitor Filesystem save skipped:', err?.message || err);
        return '';
    }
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
        const ext = mediaType === 'video' ? 'mp4' : 'png';
        const filename = `dreamfield_${Date.now()}_${String(metadata.id || '').slice(0, 8)}.${ext}`;
        const capSaved = await trySaveToCapacitorFilesystem(url, mediaType, filename);
        if (capSaved) result.localPath = capSaved;
        else if (getWebAutoDownload()) await triggerSafeBlobDownload(url, filename);
    } else if (getWebAutoDownload()) {
        const ext = mediaType === 'video' ? 'mp4' : 'png';
        const filename = `dreamfield-${metadata.id || Date.now()}.${ext}`;
        await triggerSafeBlobDownload(url, filename);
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

export async function syncGalleryWithCloud(localItems = []) {
    if (isElectronCloudAvailable() && window.dreamfield.cloud.syncGallery) {
        return window.dreamfield.cloud.syncGallery({ items: localItems });
    }
    return syncMobileGalleryIndex(localItems);
}
