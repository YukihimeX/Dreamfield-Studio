const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { resolveMediaBuffer } = require('./storageManager');

const CLOUD_CONFIG_FILENAME = 'dreamfield-cloud.json';

function getDefaultCloudConfig() {
    return {
        enabled: false,
        provider: 'none', // 'none' | 'gdrive' | 's3' | 'webdav'
        gdrive: {
            clientId: '',
            clientSecret: '',
            accessToken: '',
            refreshToken: '',
            tokenExpiry: 0,
            folderName: 'Dreamfield-Studio',
            folderId: '',
        },
        s3: {
            endpoint: '',
            region: 'auto',
            bucket: '',
            accessKeyId: '',
            secretAccessKey: '',
            prefix: 'dreamfield/',
            publicBaseUrl: '',
            forcePathStyle: true,
        },
        webdav: {
            url: '',
            username: '',
            password: '',
            folder: 'Dreamfield-Studio',
        },
    };
}

// ── AWS Signature V4 Helper (works with AWS S3, Cloudflare R2, Backblaze B2, MinIO, Wasabi) ──
function sha256Hex(data) {
    return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
    return crypto.createHmac('sha256', key).update(data).digest();
}

function encodeS3Path(key) {
    return String(key)
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/');
}

function signS3Request({ method = 'PUT', endpoint, region = 'us-east-1', bucket, objectKey, accessKeyId, secretAccessKey, body = Buffer.alloc(0), contentType = 'application/octet-stream', forcePathStyle = true, date = new Date() }) {
    const cleanEndpoint = String(endpoint || `https://s3.${region}.amazonaws.com`).replace(/\/+$/, '');
    const parsed = new URL(cleanEndpoint);
    const cleanKey = String(objectKey || '').replace(/^\/+/, '');

    let host = parsed.host;
    let canonicalUri = '';
    let requestUrl = '';

    if (forcePathStyle) {
        canonicalUri = `/${encodeURIComponent(bucket)}/${encodeS3Path(cleanKey)}`;
        requestUrl = `${parsed.origin}${canonicalUri}`;
    } else {
        host = `${bucket}.${parsed.host}`;
        canonicalUri = `/${encodeS3Path(cleanKey)}`;
        requestUrl = `${parsed.protocol}//${host}${canonicalUri}`;
    }

    const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256Hex(body);

    const headers = {
        host,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
    };
    if (contentType && method === 'PUT') {
        headers['content-type'] = contentType;
    }

    const sortedKeys = Object.keys(headers).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${String(headers[k]).trim()}\n`).join('');
    const signedHeaders = sortedKeys.join(';');

    const canonicalRequest = [
        method,
        canonicalUri,
        '',
        canonicalHeaders,
        signedHeaders,
        payloadHash,
    ].join('\n');

    const algorithm = 'AWS4-HMAC-SHA256';
    const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
    const stringToSign = [
        algorithm,
        amzDate,
        credentialScope,
        sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

    const authorization = `${algorithm} Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const finalHeaders = {
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
        Authorization: authorization,
    };
    if (headers['content-type']) finalHeaders['Content-Type'] = headers['content-type'];

    return { url: requestUrl, headers: finalHeaders };
}

async function uploadToS3(s3Config, { buffer, filename, contentType }) {
    if (!s3Config.bucket || !s3Config.accessKeyId || !s3Config.secretAccessKey) {
        throw new Error('S3 configuration incomplete: bucket, accessKeyId, and secretAccessKey are required.');
    }
    const prefix = String(s3Config.prefix || '').replace(/^\/+/, '');
    const key = prefix ? `${prefix.replace(/\/+$/, '')}/${filename}` : filename;

    const { url, headers } = signS3Request({
        method: 'PUT',
        endpoint: s3Config.endpoint,
        region: s3Config.region || 'auto',
        bucket: s3Config.bucket,
        objectKey: key,
        accessKeyId: s3Config.accessKeyId,
        secretAccessKey: s3Config.secretAccessKey,
        body: buffer,
        contentType: contentType || 'application/octet-stream',
        forcePathStyle: s3Config.forcePathStyle !== false,
    });

    const resp = await fetch(url, { method: 'PUT', headers, body: buffer });
    if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        throw new Error(`S3 upload failed (${resp.status}): ${text.slice(0, 200)}`);
    }

    const publicUrl = s3Config.publicBaseUrl
        ? `${String(s3Config.publicBaseUrl).replace(/\/+$/, '')}/${encodeS3Path(key)}`
        : url;

    return { ok: true, provider: 's3', cloudUrl: publicUrl, key };
}

// ── WebDAV Helper (Nextcloud, OwnCloud, Synology NAS, Koofr, Jianguoyun) ──
async function uploadToWebDAV(webdavConfig, { buffer, filename, contentType }) {
    if (!webdavConfig.url) throw new Error('WebDAV server URL is required.');
    const baseUrl = String(webdavConfig.url).replace(/\/+$/, '');
    const folder = String(webdavConfig.folder || '').replace(/^\/+|\/+$/g, '');

    const headers = {};
    if (webdavConfig.username || webdavConfig.password) {
        const token = Buffer.from(`${webdavConfig.username || ''}:${webdavConfig.password || ''}`).toString('base64');
        headers.Authorization = `Basic ${token}`;
    }

    // Ensure folder exists (ignore 405 Method Not Allowed if already exists)
    if (folder) {
        const segments = folder.split('/').filter(Boolean);
        let curr = baseUrl;
        for (const seg of segments) {
            curr = `${curr}/${encodeURIComponent(seg)}`;
            await fetch(curr, { method: 'MKCOL', headers }).catch(() => {});
        }
    }

    const targetUrl = folder
        ? `${baseUrl}/${folder.split('/').map(encodeURIComponent).join('/')}/${encodeURIComponent(filename)}`
        : `${baseUrl}/${encodeURIComponent(filename)}`;

    const resp = await fetch(targetUrl, {
        method: 'PUT',
        headers: {
            ...headers,
            'Content-Type': contentType || 'application/octet-stream',
        },
        body: buffer,
    });

    if (!resp.ok && resp.status !== 201 && resp.status !== 204) {
        const text = await resp.text().catch(() => '');
        throw new Error(`WebDAV upload failed (${resp.status}): ${text.slice(0, 200)}`);
    }

    return { ok: true, provider: 'webdav', cloudUrl: targetUrl };
}

// ── Google Drive API v3 Helper ──
async function refreshGDriveTokenIfNeeded(gdriveConfig, savePartial) {
    const now = Date.now();
    if (gdriveConfig.accessToken && (!gdriveConfig.tokenExpiry || gdriveConfig.tokenExpiry > now + 60_000)) {
        return gdriveConfig.accessToken;
    }
    if (!gdriveConfig.refreshToken || !gdriveConfig.clientId) {
        if (gdriveConfig.accessToken) return gdriveConfig.accessToken;
        throw new Error('Google Drive is not signed in. Please sign in or enter an access token in Settings → Cloud Sync.');
    }

    const params = new URLSearchParams({
        client_id: gdriveConfig.clientId,
        refresh_token: gdriveConfig.refreshToken,
        grant_type: 'refresh_token',
    });
    if (gdriveConfig.clientSecret) params.set('client_secret', gdriveConfig.clientSecret);

    const resp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
    });
    const data = await resp.json();
    if (!resp.ok || !data.access_token) {
        throw new Error(`Google Drive token refresh failed: ${data.error_description || data.error || resp.status}`);
    }

    const updated = {
        ...gdriveConfig,
        accessToken: data.access_token,
        tokenExpiry: Date.now() + (data.expires_in || 3600) * 1000,
    };
    if (savePartial) savePartial({ gdrive: updated });
    return updated.accessToken;
}

async function ensureGDriveFolder(accessToken, gdriveConfig, savePartial) {
    if (gdriveConfig.folderId) return gdriveConfig.folderId;
    const folderName = String(gdriveConfig.folderName || 'Dreamfield-Studio').trim() || 'Dreamfield-Studio';

    // Search for existing folder
    const q = `mimeType='application/vnd.google-apps.folder' and name='${folderName.replace(/'/g, "\\'")}' and trashed=false`;
    const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`;
    const searchResp = await fetch(searchUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (searchResp.ok) {
        const searchData = await searchResp.json();
        if (searchData.files?.length > 0) {
            const folderId = searchData.files[0].id;
            if (savePartial) savePartial({ gdrive: { ...gdriveConfig, folderId } });
            return folderId;
        }
    }

    // Create folder
    const createResp = await fetch('https://www.googleapis.com/drive/v3/files', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            name: folderName,
            mimeType: 'application/vnd.google-apps.folder',
        }),
    });
    if (!createResp.ok) {
        const err = await createResp.text().catch(() => '');
        throw new Error(`Failed to create Google Drive folder: ${createResp.status} ${err.slice(0, 150)}`);
    }
    const created = await createResp.json();
    if (savePartial) savePartial({ gdrive: { ...gdriveConfig, folderId: created.id } });
    return created.id;
}

async function uploadToGDrive(gdriveConfig, { buffer, filename, contentType, metadata }, savePartial) {
    const accessToken = await refreshGDriveTokenIfNeeded(gdriveConfig, savePartial);
    const folderId = await ensureGDriveFolder(accessToken, gdriveConfig, savePartial);

    const fileMeta = {
        name: filename,
        parents: [folderId],
        description: metadata?.prompt ? `Model: ${metadata.model || ''} | Prompt: ${String(metadata.prompt).slice(0, 400)}` : 'Generated by Dreamfield-Studio',
    };

    const boundary = `dreamfield_${crypto.randomBytes(12).toString('hex')}`;
    const preamble = Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(fileMeta)}\r\n` +
        `--${boundary}\r\nContent-Type: ${contentType || 'application/octet-stream'}\r\n\r\n`,
        'utf8'
    );
    const closing = Buffer.from(`\r\n--${boundary}--`, 'utf8');
    const body = Buffer.concat([preamble, buffer, closing]);

    const resp = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
    });

    if (!resp.ok) {
        const err = await resp.text().catch(() => '');
        throw new Error(`Google Drive upload failed (${resp.status}): ${err.slice(0, 200)}`);
    }

    const uploaded = await resp.json();
    return {
        ok: true,
        provider: 'gdrive',
        fileId: uploaded.id,
        cloudUrl: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
    };
}

function startGDriveOAuthFlow({ clientId, clientSecret, shell }) {
    if (!clientId) throw new Error('Enter your Google OAuth Desktop Client ID first.');

    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const state = crypto.randomBytes(16).toString('hex');

    return new Promise((resolve, reject) => {
        const server = http.createServer();
        let finished = false;
        const cleanup = () => {
            if (!finished) {
                finished = true;
                try { server.close(); } catch (_) { /* ignore */ }
            }
        };

        const timeout = setTimeout(() => {
            cleanup();
            reject(new Error('Google sign-in timed out after 3 minutes.'));
        }, 180_000);

        server.on('request', async (req, res) => {
            try {
                const reqUrl = new URL(req.url, 'http://127.0.0.1');
                if (reqUrl.pathname !== '/callback') {
                    res.writeHead(404);
                    res.end('Not found');
                    return;
                }
                const code = reqUrl.searchParams.get('code');
                const returnedState = reqUrl.searchParams.get('state');
                const error = reqUrl.searchParams.get('error');

                if (error) {
                    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                    res.end('<h2>Google Drive sign-in cancelled</h2><p>You can close this tab and return to Dreamfield-Studio.</p>');
                    clearTimeout(timeout);
                    cleanup();
                    reject(new Error(`Google OAuth error: ${error}`));
                    return;
                }
                if (!code || returnedState !== state) {
                    res.writeHead(400, { 'Content-Type': 'text/plain' });
                    res.end('Invalid OAuth callback');
                    return;
                }

                const port = server.address().port;
                const redirectUri = `http://127.0.0.1:${port}/callback`;
                const tokenParams = new URLSearchParams({
                    client_id: clientId,
                    code,
                    code_verifier: verifier,
                    grant_type: 'authorization_code',
                    redirect_uri: redirectUri,
                });
                if (clientSecret) tokenParams.set('client_secret', clientSecret);

                const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: tokenParams.toString(),
                });
                const tokenData = await tokenResp.json();
                if (!tokenResp.ok || !tokenData.access_token) {
                    res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
                    res.end('<h2>Sign-in failed</h2><p>Return to Dreamfield-Studio to inspect the error.</p>');
                    clearTimeout(timeout);
                    cleanup();
                    reject(new Error(tokenData.error_description || tokenData.error || 'Token exchange failed'));
                    return;
                }

                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                res.end('<body style="font-family:system-ui;background:#0a0a0f;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center"><h2 style="color:#22d3ee">Connected to Google Drive ✓</h2><p style="opacity:.7">You can close this browser tab and return to Dreamfield-Studio.</p></div></body>');
                clearTimeout(timeout);
                cleanup();
                resolve({
                    accessToken: tokenData.access_token,
                    refreshToken: tokenData.refresh_token || '',
                    tokenExpiry: Date.now() + (tokenData.expires_in || 3600) * 1000,
                });
            } catch (err) {
                clearTimeout(timeout);
                cleanup();
                reject(err);
            }
        });

        server.listen(0, '127.0.0.1', () => {
            const port = server.address().port;
            const redirectUri = `http://127.0.0.1:${port}/callback`;
            const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
            authUrl.searchParams.set('client_id', clientId);
            authUrl.searchParams.set('redirect_uri', redirectUri);
            authUrl.searchParams.set('response_type', 'code');
            authUrl.searchParams.set('scope', 'https://www.googleapis.com/auth/drive.file');
            authUrl.searchParams.set('access_type', 'offline');
            authUrl.searchParams.set('prompt', 'consent');
            authUrl.searchParams.set('state', state);
            authUrl.searchParams.set('code_challenge', challenge);
            authUrl.searchParams.set('code_challenge_method', 'S256');

            shell.openExternal(authUrl.toString());
        });
    });
}

function register() {
    const { app, ipcMain, shell } = require('electron');
    const configPath = path.join(app.getPath('userData'), CLOUD_CONFIG_FILENAME);

    function loadConfig() {
        const defaults = getDefaultCloudConfig();
        try {
            if (fs.existsSync(configPath)) {
                const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
                return {
                    ...defaults,
                    ...parsed,
                    gdrive: { ...defaults.gdrive, ...(parsed.gdrive || {}) },
                    s3: { ...defaults.s3, ...(parsed.s3 || {}) },
                    webdav: { ...defaults.webdav, ...(parsed.webdav || {}) },
                };
            }
        } catch (err) {
            console.warn('[CloudStorage] Failed reading config:', err.message);
        }
        return defaults;
    }

    function saveConfig(partial) {
        const current = loadConfig();
        const merged = {
            ...current,
            ...(partial || {}),
            gdrive: { ...current.gdrive, ...(partial?.gdrive || {}) },
            s3: { ...current.s3, ...(partial?.s3 || {}) },
            webdav: { ...current.webdav, ...(partial?.webdav || {}) },
        };
        fs.mkdirSync(path.dirname(configPath), { recursive: true });
        fs.writeFileSync(configPath, JSON.stringify(merged, null, 2), 'utf8');
        return merged;
    }

    ipcMain.handle('cloud:get-config', () => loadConfig());
    ipcMain.handle('cloud:set-config', (_, partial) => saveConfig(partial));

    ipcMain.handle('cloud:gdrive-auth', async (_, opts = {}) => {
        const cfg = loadConfig();
        const clientId = opts.clientId || cfg.gdrive.clientId;
        const clientSecret = opts.clientSecret ?? cfg.gdrive.clientSecret;
        const tokens = await startGDriveOAuthFlow({ clientId, clientSecret, shell });
        const updated = saveConfig({
            gdrive: {
                clientId,
                clientSecret,
                accessToken: tokens.accessToken,
                refreshToken: tokens.refreshToken || cfg.gdrive.refreshToken,
                tokenExpiry: tokens.tokenExpiry,
            },
        });
        return { ok: true, config: updated };
    });

    ipcMain.handle('cloud:test', async (_, overrideCfg) => {
        const cfg = overrideCfg ? saveConfig(overrideCfg) : loadConfig();
        const testBuffer = Buffer.from(`Dreamfield-Studio cloud sync test at ${new Date().toISOString()}\n`, 'utf8');
        const filename = `dreamfield_connection_test.txt`;

        if (cfg.provider === 'gdrive') {
            return uploadToGDrive(cfg.gdrive, { buffer: testBuffer, filename, contentType: 'text/plain', metadata: {} }, saveConfig);
        }
        if (cfg.provider === 's3') {
            return uploadToS3(cfg.s3, { buffer: testBuffer, filename, contentType: 'text/plain' });
        }
        if (cfg.provider === 'webdav') {
            return uploadToWebDAV(cfg.webdav, { buffer: testBuffer, filename, contentType: 'text/plain' });
        }
        throw new Error('Select a cloud storage provider (Google Drive, S3/R2, or WebDAV) first.');
    });

    ipcMain.handle('cloud:upload', async (_, payload = {}) => {
        const cfg = loadConfig();
        if (!cfg.provider || cfg.provider === 'none') {
            return { ok: false, skipped: true, reason: 'No cloud provider configured' };
        }

        let buffer;
        let contentType = payload.contentType || 'application/octet-stream';
        let filename = payload.filename;

        if (payload.localPath && fs.existsSync(payload.localPath)) {
            buffer = await fsp.readFile(payload.localPath);
            filename = filename || path.basename(payload.localPath);
        } else if (payload.url) {
            const resolved = await resolveMediaBuffer(payload.url, payload.mediaType === 'video' ? 'mp4' : 'png');
            buffer = resolved.buffer;
            contentType = resolved.contentType || contentType;
            filename = filename || `dreamfield_${Date.now()}.${resolved.ext}`;
        } else {
            throw new Error('Neither localPath nor url was provided for cloud upload.');
        }

        if (cfg.provider === 'gdrive') {
            return uploadToGDrive(cfg.gdrive, { buffer, filename, contentType, metadata: payload.metadata }, saveConfig);
        }
        if (cfg.provider === 's3') {
            return uploadToS3(cfg.s3, { buffer, filename, contentType });
        }
        if (cfg.provider === 'webdav') {
            return uploadToWebDAV(cfg.webdav, { buffer, filename, contentType });
        }
        return { ok: false, skipped: true };
    });

    ipcMain.handle('cloud:sync-gallery', async (_, payload = {}) => {
        const cfg = loadConfig();
        if (!cfg.provider || cfg.provider === 'none') {
            throw new Error('Configure a Cloud Sync provider (Google Drive, S3/R2, or WebDAV) in Settings → Cloud Sync first.');
        }
        return syncGalleryIndex(cfg, payload.items || [], saveConfig);
    });

    ipcMain.handle('cloud:sync-vault', async (_, payload = {}) => {
        const cfg = loadConfig();
        if (!cfg.provider || cfg.provider === 'none') {
            throw new Error('Configure a Cloud Sync provider (Google Drive, S3/R2, or WebDAV) in Settings → Cloud Sync first.');
        }
        return syncAccountVault(cfg, payload, saveConfig);
    });
}

const INDEX_FILENAME = 'dreamfield-gallery-index.json';
const VAULT_FILENAME_PREFIX = 'dreamfield-account-vault';

function sanitizeIndexItem(it) {
    return {
        id: it.id,
        mediaType: it.mediaType || 'image',
        url: it.url || it.cloudUrl || '',
        cloudUrl: it.cloudUrl || '',
        cloudProvider: it.cloudProvider || '',
        prompt: it.prompt || '',
        negativePrompt: it.negativePrompt || '',
        provider: it.provider || 'muapi',
        providerName: it.providerName || '',
        model: it.model || '',
        modelName: it.modelName || '',
        mode: it.mode || 't2i',
        aspectRatio: it.aspectRatio || '1:1',
        resolution: it.resolution || '',
        seed: it.seed ?? -1,
        favorite: Boolean(it.favorite),
        timestamp: it.timestamp || new Date().toISOString(),
    };
}

function mergeGalleryIndexArrays(localItems = [], remoteItems = []) {
    const byId = new Map();
    for (const raw of [...remoteItems, ...localItems]) {
        if (!raw?.id || !(raw.url || raw.cloudUrl)) continue;
        const clean = sanitizeIndexItem(raw);
        const prev = byId.get(clean.id);
        if (!prev) {
            byId.set(clean.id, clean);
        } else {
            byId.set(clean.id, {
                ...prev,
                ...clean,
                cloudUrl: clean.cloudUrl || prev.cloudUrl,
                cloudProvider: clean.cloudProvider || prev.cloudProvider,
                favorite: Boolean(clean.favorite || prev.favorite),
            });
        }
    }
    return Array.from(byId.values())
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
        .slice(0, 500);
}

async function readOrWriteRemoteJson(cfg, filename, { action = 'pull', jsonObj = null }, saveConfig) {
    if (cfg.provider === 'gdrive') {
        const token = await refreshGDriveTokenIfNeeded(cfg.gdrive, saveConfig);
        const folderId = await ensureGDriveFolder(token, cfg.gdrive, saveConfig);
        const q = `name='${filename.replace(/'/g, "\\'")}' and '${folderId}' in parents and trashed=false`;
        const findResp = await fetch(
            `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`,
            { headers: { Authorization: `Bearer ${token}` } }
        );
        let existingFileId = '';
        let existingData = null;
        if (findResp.ok) {
            const found = await findResp.json();
            if (found.files?.length > 0) {
                existingFileId = found.files[0].id;
                if (action === 'pull') {
                    const dlResp = await fetch(
                        `https://www.googleapis.com/drive/v3/files/${existingFileId}?alt=media`,
                        { headers: { Authorization: `Bearer ${token}` } }
                    );
                    if (dlResp.ok) existingData = await dlResp.json().catch(() => null);
                    return { provider: 'gdrive', data: existingData };
                }
            }
        }
        if (action === 'pull') return { provider: 'gdrive', data: null };

        const jsonBuf = Buffer.from(JSON.stringify(jsonObj, null, 2), 'utf8');
        if (existingFileId) {
            const upd = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=media`, {
                method: 'PATCH',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: jsonBuf,
            });
            if (!upd.ok) throw new Error(`Google Drive JSON update failed (${upd.status})`);
        } else {
            await uploadToGDrive(cfg.gdrive, { buffer: jsonBuf, filename, contentType: 'application/json', metadata: {} }, saveConfig);
        }
        return { provider: 'gdrive', ok: true };
    }

    if (cfg.provider === 's3') {
        const s3 = cfg.s3;
        const prefix = String(s3.prefix || '').replace(/^\/+/, '');
        const key = prefix ? `${prefix.replace(/\/+$/, '')}/${filename}` : filename;
        if (action === 'pull') {
            try {
                const getSigned = signS3Request({
                    method: 'GET',
                    endpoint: s3.endpoint,
                    region: s3.region || 'auto',
                    bucket: s3.bucket,
                    objectKey: key,
                    accessKeyId: s3.accessKeyId,
                    secretAccessKey: s3.secretAccessKey,
                    body: Buffer.alloc(0),
                    forcePathStyle: s3.forcePathStyle !== false,
                });
                const dl = await fetch(getSigned.url, { method: 'GET', headers: getSigned.headers });
                if (dl.ok) return { provider: 's3', data: await dl.json().catch(() => null) };
            } catch (_) { /* not created yet */ }
            return { provider: 's3', data: null };
        }
        const jsonBuf = Buffer.from(JSON.stringify(jsonObj, null, 2), 'utf8');
        await uploadToS3(s3, { buffer: jsonBuf, filename, contentType: 'application/json' });
        return { provider: 's3', ok: true };
    }

    if (cfg.provider === 'webdav') {
        const wd = cfg.webdav;
        const base = String(wd.url || '').replace(/\/+$/, '');
        const folder = String(wd.folder || '').replace(/^\/+|\/+$/g, '');
        const target = folder
            ? `${base}/${folder.split('/').map(encodeURIComponent).join('/')}/${encodeURIComponent(filename)}`
            : `${base}/${encodeURIComponent(filename)}`;
        const headers = {};
        if (wd.username || wd.password) {
            headers.Authorization = `Basic ${Buffer.from(`${wd.username || ''}:${wd.password || ''}`).toString('base64')}`;
        }
        if (action === 'pull') {
            try {
                const dl = await fetch(target, { method: 'GET', headers });
                if (dl.ok) return { provider: 'webdav', data: await dl.json().catch(() => null) };
            } catch (_) { /* not created yet */ }
            return { provider: 'webdav', data: null };
        }
        const jsonBuf = Buffer.from(JSON.stringify(jsonObj, null, 2), 'utf8');
        await uploadToWebDAV(wd, { buffer: jsonBuf, filename, contentType: 'application/json' });
        return { provider: 'webdav', ok: true };
    }

    throw new Error(`Unsupported cloud provider: ${cfg.provider}`);
}

async function syncAccountVault(cfg, { action = 'pull', accountId = 'default', vault = null } = {}, saveConfig) {
    const safeId = String(accountId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    const filename = `${VAULT_FILENAME_PREFIX}-${safeId}.enc.json`;
    if (action === 'push') {
        const res = await readOrWriteRemoteJson(cfg, filename, { action: 'push', jsonObj: vault }, saveConfig);
        return { ok: true, provider: res.provider };
    }
    const res = await readOrWriteRemoteJson(cfg, filename, { action: 'pull' }, saveConfig);
    return { ok: true, provider: res.provider, vault: res.data || null };
}

async function syncGalleryIndex(cfg, localItems = [], saveConfig) {
    const pulled = await readOrWriteRemoteJson(cfg, INDEX_FILENAME, { action: 'pull' }, saveConfig);
    const remoteItems = Array.isArray(pulled?.data?.items) ? pulled.data.items : [];
    const merged = mergeGalleryIndexArrays(localItems, remoteItems);
    await readOrWriteRemoteJson(
        cfg,
        INDEX_FILENAME,
        { action: 'push', jsonObj: { app: 'Dreamfield-Studio', updatedAt: new Date().toISOString(), items: merged } },
        saveConfig
    );
    return { ok: true, provider: cfg.provider, remoteCount: remoteItems.length, mergedCount: merged.length, items: merged };
}

module.exports = {
    register,
    getDefaultCloudConfig,
    signS3Request,
    uploadToS3,
    uploadToWebDAV,
    uploadToGDrive,
    mergeGalleryIndexArrays,
    syncGalleryIndex,
    syncAccountVault,
};
