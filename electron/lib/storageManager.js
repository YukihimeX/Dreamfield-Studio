const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const { pathToFileURL, fileURLToPath } = require('url');

const CONFIG_FILENAME = 'dreamfield-storage.json';

function getDefaultOutputDir(app) {
    try {
        if (app && typeof app.getPath === 'function') {
            return path.join(app.getPath('pictures'), 'Dreamfield-Studio');
        }
    } catch (_) { /* ignore */ }
    return path.join(os.homedir(), 'Pictures', 'Dreamfield-Studio');
}

function getDefaultConfig(app) {
    return {
        outputDir: getDefaultOutputDir(app),
        autoSave: true,
        organizeBy: 'date', // 'flat' | 'date' | 'model'
        saveMetadataJson: true,
        mirrorEnabled: false,
        mirrorDir: '',
    };
}

function sanitizeSegment(str, maxLen = 40) {
    return String(str || '')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
        .replace(/\s+/g, '_')
        .replace(/_+/g, '_')
        .replace(/^[._]+|[._]+$/g, '')
        .slice(0, maxLen) || 'output';
}

function extFromMime(contentType, fallback = 'png') {
    const ct = String(contentType || '').toLowerCase().split(';')[0].trim();
    const map = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/jpg': 'jpg',
        'image/webp': 'webp',
        'image/gif': 'gif',
        'image/avif': 'avif',
        'video/mp4': 'mp4',
        'video/webm': 'webm',
        'video/quicktime': 'mov',
        'audio/mpeg': 'mp3',
        'audio/wav': 'wav',
        'audio/ogg': 'ogg',
    };
    return map[ct] || fallback;
}

function extFromUrl(urlStr, fallback = 'png') {
    try {
        if (String(urlStr).startsWith('data:')) {
            const match = /^data:([^;,]+)/i.exec(urlStr);
            if (match) return extFromMime(match[1], fallback);
        }
        const parsed = new URL(urlStr);
        const ext = path.extname(parsed.pathname).replace(/^\./, '').toLowerCase();
        if (ext && /^[a-z0-9]{2,5}$/.test(ext)) return ext;
    } catch (_) { /* ignore */ }
    return fallback;
}

function formatDateStamp(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatTimeStamp(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function buildOutputFilePath({ baseDir, organizeBy = 'date', model = 'model', prompt = '', id = '', ext = 'png', date = new Date() }) {
    let subDir = baseDir;
    if (organizeBy === 'date') {
        subDir = path.join(baseDir, formatDateStamp(date));
    } else if (organizeBy === 'model') {
        subDir = path.join(baseDir, sanitizeSegment(model, 48));
    }

    const stamp = formatTimeStamp(date);
    const modelSlug = sanitizeSegment(String(model).split('/').pop(), 28);
    const promptSlug = prompt ? sanitizeSegment(prompt, 32) : '';
    const shortId = sanitizeSegment(String(id || Math.random().toString(36).slice(2, 8)), 10);

    const nameParts = [stamp, modelSlug, promptSlug, shortId].filter(Boolean);
    const cleanExt = sanitizeSegment(ext, 6).toLowerCase() || 'png';
    return path.join(subDir, `${nameParts.join('_')}.${cleanExt}`);
}

async function resolveMediaBuffer(url, fallbackExt = 'png') {
    if (!url || typeof url !== 'string') {
        throw new Error('Missing media URL to save');
    }

    if (url.startsWith('data:')) {
        const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
        if (!match) throw new Error('Invalid data URL');
        const mime = match[1] || 'image/png';
        const isBase64 = Boolean(match[2]);
        const dataStr = match[3] || '';
        const buffer = isBase64
            ? Buffer.from(dataStr, 'base64')
            : Buffer.from(decodeURIComponent(dataStr), 'utf8');
        return { buffer, contentType: mime, ext: extFromMime(mime, fallbackExt) };
    }

    if (url.startsWith('file://')) {
        const srcPath = fileURLToPath(url);
        const buffer = await fsp.readFile(srcPath);
        const ext = path.extname(srcPath).replace(/^\./, '').toLowerCase() || fallbackExt;
        return { buffer, contentType: `application/octet-stream`, ext };
    }

    if (fs.existsSync(url) && path.isAbsolute(url)) {
        const buffer = await fsp.readFile(url);
        const ext = path.extname(url).replace(/^\./, '').toLowerCase() || fallbackExt;
        return { buffer, contentType: `application/octet-stream`, ext };
    }

    // Remote HTTP(S) URL
    let lastErr;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const resp = await fetch(url, {
                redirect: 'follow',
                headers: { 'User-Agent': 'Dreamfield-Studio/2.2' },
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status} downloading output`);
            const contentType = resp.headers.get('content-type') || '';
            const arrBuf = await resp.arrayBuffer();
            const ext = extFromMime(contentType, extFromUrl(url, fallbackExt));
            return { buffer: Buffer.from(arrBuf), contentType, ext };
        } catch (err) {
            lastErr = err;
            if (attempt < 2) await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        }
    }
    throw lastErr || new Error('Failed to download generated media');
}

async function saveMediaToDisk({ url, mediaType = 'image', metadata = {}, config }) {
    const fallbackExt = mediaType === 'video' ? 'mp4' : (mediaType === 'audio' ? 'mp3' : 'png');
    const outputDir = config?.outputDir;
    if (!outputDir) throw new Error('No local output folder configured');

    const { buffer, contentType, ext } = await resolveMediaBuffer(url, fallbackExt);
    const targetPath = buildOutputFilePath({
        baseDir: outputDir,
        organizeBy: config.organizeBy || 'date',
        model: metadata.model || metadata.modelName || 'dreamfield',
        prompt: metadata.prompt || '',
        id: metadata.id || Date.now().toString(36),
        ext,
    });

    await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    await fsp.writeFile(targetPath, buffer);

    let metadataPath = null;
    if (config.saveMetadataJson !== false) {
        metadataPath = targetPath.replace(/\.[^.]+$/, '.json');
        const sidecar = {
            app: 'Dreamfield-Studio',
            savedAt: new Date().toISOString(),
            file: path.basename(targetPath),
            mediaType,
            ...metadata,
        };
        await fsp.writeFile(metadataPath, JSON.stringify(sidecar, null, 2), 'utf8');
    }

    let mirroredPath = null;
    if (config.mirrorEnabled && config.mirrorDir) {
        const rel = path.relative(outputDir, targetPath);
        mirroredPath = path.join(config.mirrorDir, rel);
        await fsp.mkdir(path.dirname(mirroredPath), { recursive: true });
        await fsp.writeFile(mirroredPath, buffer);
        if (metadataPath) {
            const mirrorMeta = mirroredPath.replace(/\.[^.]+$/, '.json');
            await fsp.copyFile(metadataPath, mirrorMeta);
        }
    }

    return {
        ok: true,
        localPath: targetPath,
        metadataPath,
        mirroredPath,
        fileUrl: pathToFileURL(targetPath).href,
        filename: path.basename(targetPath),
        contentType,
        size: buffer.length,
    };
}

function register() {
    const { app, ipcMain, dialog, shell } = require('electron');
    const configPath = path.join(app.getPath('userData'), CONFIG_FILENAME);

    function loadConfig() {
        const defaults = getDefaultConfig(app);
        try {
            if (fs.existsSync(configPath)) {
                const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
                return { ...defaults, ...parsed };
            }
        } catch (err) {
            console.warn('[StorageManager] Failed reading config:', err.message);
        }
        return defaults;
    }

    function saveConfig(next) {
        const merged = { ...loadConfig(), ...next };
        fs.mkdirSync(path.dirname(configPath), { recursive: true });
        fs.writeFileSync(configPath, JSON.stringify(merged, null, 2), 'utf8');
        return merged;
    }

    ipcMain.handle('storage:get-config', () => loadConfig());

    ipcMain.handle('storage:set-config', (_, partial) => saveConfig(partial || {}));

    ipcMain.handle('storage:pick-folder', async (_, opts = {}) => {
        const result = await dialog.showOpenDialog({
            title: opts.title || 'Choose Output Folder',
            defaultPath: opts.defaultPath || loadConfig().outputDir,
            properties: ['openDirectory', 'createDirectory'],
        });
        if (result.canceled || !result.filePaths?.length) return null;
        return result.filePaths[0];
    });

    ipcMain.handle('storage:save-media', async (_, payload) => {
        const config = loadConfig();
        return saveMediaToDisk({
            url: payload.url,
            mediaType: payload.mediaType || 'image',
            metadata: payload.metadata || {},
            config: payload.configOverride ? { ...config, ...payload.configOverride } : config,
        });
    });

    ipcMain.handle('storage:open-folder', async (_, dirPath) => {
        const target = dirPath || loadConfig().outputDir;
        if (!target) return false;
        fs.mkdirSync(target, { recursive: true });
        const err = await shell.openPath(target);
        return !err;
    });

    ipcMain.handle('storage:reveal-file', (_, filePath) => {
        if (!filePath || !fs.existsSync(filePath)) return false;
        shell.showItemInFolder(filePath);
        return true;
    });

    ipcMain.handle('storage:file-exists', (_, filePath) => {
        return Boolean(filePath && fs.existsSync(filePath));
    });
}

module.exports = {
    register,
    sanitizeSegment,
    extFromMime,
    extFromUrl,
    buildOutputFilePath,
    resolveMediaBuffer,
    saveMediaToDisk,
    getDefaultConfig,
};
