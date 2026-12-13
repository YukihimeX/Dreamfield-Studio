/**
 * Handles automatic saving of finished generations to the user's chosen local folder
 * (via Electron native FS or browser File System Access API fallback) and optional
 * automatic upload to configured Cloud Storage (Google Drive, S3/R2, WebDAV, or Mirror Folder).
 */

let webDirectoryHandle = null;
const WEB_AUTO_DOWNLOAD_KEY = 'dreamfield_web_auto_download';

export function isElectronStorageAvailable() {
    return typeof window !== 'undefined' && Boolean(window.dreamfield?.storage);
}

export function isElectronCloudAvailable() {
    return typeof window !== 'undefined' && Boolean(window.dreamfield?.cloud);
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

export async function pickWebDirectory() {
    if (typeof window === 'undefined' || typeof window.showDirectoryPicker !== 'function') {
        throw new Error('Directory picker requires the Dreamfield-Studio desktop app (.exe) or a Chromium browser.');
    }
    webDirectoryHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
    return webDirectoryHandle.name;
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

    // ── Electron Native Local Auto-Save ───────────────────────────────────────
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
    } else if (getWebAutoDownload()) {
        try {
            const a = document.createElement('a');
            a.href = url;
            a.download = `dreamfield-${metadata.id || Date.now()}.${mediaType === 'video' ? 'mp4' : 'png'}`;
            document.body.appendChild(a);
            a.click();
            a.remove();
        } catch (_) { /* ignore */ }
    }

    // ── Electron Cloud Storage Auto-Sync ──────────────────────────────────────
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
    }

    return result;
}

export async function manualCloudUpload(entry) {
    if (!isElectronCloudAvailable()) {
        throw new Error('Cloud sync is available in the Dreamfield-Studio desktop app (.exe).');
    }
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

export async function syncGalleryWithCloud(localItems = []) {
    if (isElectronCloudAvailable() && window.dreamfield.cloud.syncGallery) {
        return window.dreamfield.cloud.syncGallery({ items: localItems });
    }
    throw new Error('Configure Cloud Sync in Settings (or use Desktop / Mobile branch) to sync your gallery index.');
}
