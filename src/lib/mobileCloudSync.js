/**
 * Browser & Mobile-Native Cloud Sync Engine (Zero Node.js dependencies).
 * Works directly on Android, iOS Safari/PWA, Capacitor, and desktop browsers:
 *  - Google Drive API v3 (OAuth2 implicit browser sign-in or direct Access Token)
 *  - S3-Compatible Storage (Cloudflare R2, AWS S3, Backblaze B2, MinIO) via Web Crypto SigV4
 *  - WebDAV (Nextcloud, OwnCloud, Synology NAS, Koofr, Jianguoyun)
 *  - Native iOS / Android Share Sheet (`navigator.share`) for 1-tap Save to Photos / Drive
 */

const MOBILE_CLOUD_KEY = 'dreamfield_mobile_cloud_config';
const CORS_PROXY_KEY = 'dreamfield_mobile_cors_proxy';

export function getDefaultMobileCloudConfig() {
    return {
        enabled: false,
        provider: 'none', // 'none' | 'gdrive' | 's3' | 'webdav'
        gdrive: {
            clientId: '',
            accessToken: '',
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

export function getMobileCorsProxy() {
    if (typeof localStorage === 'undefined') return '';
    return localStorage.getItem(CORS_PROXY_KEY) || '';
}

export function setMobileCorsProxy(url) {
    if (typeof localStorage === 'undefined') return;
    const clean = String(url || '').trim();
    if (clean) localStorage.setItem(CORS_PROXY_KEY, clean);
    else localStorage.removeItem(CORS_PROXY_KEY);
}

export function getMobileCloudConfig() {
    const defaults = getDefaultMobileCloudConfig();
    if (typeof localStorage === 'undefined') return defaults;
    try {
        const parsed = JSON.parse(localStorage.getItem(MOBILE_CLOUD_KEY) || '{}');
        return {
            ...defaults,
            ...parsed,
            gdrive: { ...defaults.gdrive, ...(parsed.gdrive || {}) },
            s3: { ...defaults.s3, ...(parsed.s3 || {}) },
            webdav: { ...defaults.webdav, ...(parsed.webdav || {}) },
        };
    } catch (_) {
        return defaults;
    }
}

export function saveMobileCloudConfig(partial) {
    const cur = getMobileCloudConfig();
    const merged = {
        ...cur,
        ...(partial || {}),
        gdrive: { ...cur.gdrive, ...(partial?.gdrive || {}) },
        s3: { ...cur.s3, ...(partial?.s3 || {}) },
        webdav: { ...cur.webdav, ...(partial?.webdav || {}) },
    };
    if (typeof localStorage !== 'undefined') {
        localStorage.setItem(MOBILE_CLOUD_KEY, JSON.stringify(merged));
    }
    return merged;
}

/**
 * Checks URL hash on page load for Google OAuth2 redirect access_token
 * (used when signing in to Google Drive directly on iOS/Android PWA).
 */
export function captureGDriveOAuthCallbackFromHash() {
    if (typeof window === 'undefined' || !window.location.hash) return null;
    const hash = window.location.hash.replace(/^#/, '');
    if (!hash.includes('access_token=')) return null;
    const params = new URLSearchParams(hash);
    const token = params.get('access_token');
    const state = params.get('state');
    if (token && state === 'dreamfield_gdrive_mobile') {
        saveMobileCloudConfig({ gdrive: { accessToken: token }, provider: 'gdrive' });
        try {
            window.history.replaceState(null, '', window.location.pathname + window.location.search);
        } catch (_) { /* ignore */ }
        return token;
    }
    return null;
}

export function startMobileGDriveOAuth(clientId) {
    if (!clientId) throw new Error('Enter your Google OAuth Web Client ID first.');
    const redirectUri = `${window.location.origin}${window.location.pathname}`;
    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'token');
    authUrl.searchParams.set('scope', 'https://www.googleapis.com/auth/drive.file');
    authUrl.searchParams.set('include_granted_scopes', 'true');
    authUrl.searchParams.set('state', 'dreamfield_gdrive_mobile');
    window.location.href = authUrl.toString();
}

async function resolveBlob(url, fallbackMime = 'image/png') {
    if (url.startsWith('data:')) {
        const resp = await fetch(url);
        const blob = await resp.blob();
        return { blob, contentType: blob.type || fallbackMime };
    }
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Failed fetching media (HTTP ${resp.status})`);
    const blob = await resp.blob();
    return { blob, contentType: blob.type || fallbackMime };
}

// ── Web Crypto AWS Signature V4 (works natively in iOS Safari & Android Chrome) ──
const encoder = new TextEncoder();

function toHex(buf) {
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256HexWeb(data) {
    const bytes = data instanceof Uint8Array ? data : (data instanceof ArrayBuffer ? new Uint8Array(data) : encoder.encode(String(data)));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return toHex(digest);
}

async function hmacSha256Web(keyData, msg) {
    const rawKey = keyData instanceof Uint8Array ? keyData : encoder.encode(String(keyData));
    const cryptoKey = await crypto.subtle.importKey('raw', rawKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(String(msg)));
    return new Uint8Array(sig);
}

function encodeS3Path(key) {
    return String(key).split('/').map(encodeURIComponent).join('/');
}

export async function signS3RequestWeb({ method = 'PUT', endpoint, region = 'auto', bucket, objectKey, accessKeyId, secretAccessKey, bodyBytes, contentType = 'application/octet-stream', forcePathStyle = true, date = new Date() }) {
    const cleanEndpoint = String(endpoint || `https://s3.${region}.amazonaws.com`).replace(/\/+$/, '');
    const parsed = new URL(cleanEndpoint);
    const cleanKey = String(objectKey || '').replace(/^\/+/, '');

    let host = parsed.host;
    let canonicalUri;
    let requestUrl;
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
    const payloadHash = await sha256HexWeb(bodyBytes);

    const headers = {
        host,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
    };
    if (contentType && method === 'PUT') headers['content-type'] = contentType;

    const sortedKeys = Object.keys(headers).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${String(headers[k]).trim()}\n`).join('');
    const signedHeaders = sortedKeys.join(';');
    const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');

    const algorithm = 'AWS4-HMAC-SHA256';
    const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
    const stringToSign = [algorithm, amzDate, credentialScope, await sha256HexWeb(canonicalRequest)].join('\n');

    const kDate = await hmacSha256Web(`AWS4${secretAccessKey}`, dateStamp);
    const kRegion = await hmacSha256Web(kDate, region);
    const kService = await hmacSha256Web(kRegion, 's3');
    const kSigning = await hmacSha256Web(kService, 'aws4_request');
    const signature = toHex(await hmacSha256Web(kSigning, stringToSign));

    const outHeaders = {
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
        Authorization: `${algorithm} Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
    if (contentType && method === 'PUT') outHeaders['Content-Type'] = contentType;

    return { url: requestUrl, headers: outHeaders };
}

async function ensureGDriveFolderMobile(gdrive) {
    if (gdrive.folderId) return gdrive.folderId;
    const folderName = String(gdrive.folderName || 'Dreamfield-Studio').trim() || 'Dreamfield-Studio';
    const q = `mimeType='application/vnd.google-apps.folder' and name='${folderName.replace(/'/g, "\\'")}' and trashed=false`;
    const searchResp = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`,
        { headers: { Authorization: `Bearer ${gdrive.accessToken}` } }
    );
    if (searchResp.ok) {
        const data = await searchResp.json();
        if (data.files?.length > 0) {
            saveMobileCloudConfig({ gdrive: { folderId: data.files[0].id } });
            return data.files[0].id;
        }
    }
    const createResp = await fetch('https://www.googleapis.com/drive/v3/files', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${gdrive.accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: folderName, mimeType: 'application/vnd.google-apps.folder' }),
    });
    if (!createResp.ok) throw new Error(`Google Drive folder creation failed (HTTP ${createResp.status})`);
    const created = await createResp.json();
    saveMobileCloudConfig({ gdrive: { folderId: created.id } });
    return created.id;
}

export async function uploadMobileCloud({ url, blobOverride = null, filename, mediaType = 'image', metadata = {}, configOverride = null }) {
    const cfg = configOverride || getMobileCloudConfig();
    if (!cfg.provider || cfg.provider === 'none') {
        return { ok: false, skipped: true, reason: 'No cloud provider configured.' };
    }

    const fallbackMime = mediaType === 'video' ? 'video/mp4' : 'image/png';
    const { blob, contentType } = blobOverride
        ? { blob: blobOverride, contentType: blobOverride.type || fallbackMime }
        : await resolveBlob(url, fallbackMime);

    const ext = contentType.includes('jpeg') ? 'jpg' : (contentType.includes('webp') ? 'webp' : (contentType.includes('mp4') ? 'mp4' : 'png'));
    const safeName = filename || `dreamfield_${Date.now()}.${ext}`;

    if (cfg.provider === 'gdrive') {
        if (!cfg.gdrive.accessToken) throw new Error('Connect Google Drive or paste an Access Token in Settings → Cloud Sync.');
        const folderId = await ensureGDriveFolderMobile(cfg.gdrive);
        const form = new FormData();
        const meta = {
            name: safeName,
            parents: [folderId],
            description: metadata?.prompt ? `Model: ${metadata.model || ''} | ${String(metadata.prompt).slice(0, 350)}` : 'Dreamfield-Studio Mobile',
        };
        form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
        form.append('file', blob, safeName);

        const resp = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink', {
            method: 'POST',
            headers: { Authorization: `Bearer ${cfg.gdrive.accessToken}` },
            body: form,
        });
        if (!resp.ok) {
            const errText = await resp.text().catch(() => '');
            throw new Error(`Google Drive upload failed (${resp.status}): ${errText.slice(0, 160)}`);
        }
        const uploaded = await resp.json();
        return {
            ok: true,
            provider: 'gdrive',
            cloudUrl: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
        };
    }

    if (cfg.provider === 's3') {
        const s3 = cfg.s3;
        if (!s3.bucket || !s3.accessKeyId || !s3.secretAccessKey) {
            throw new Error('Complete S3 bucket, Access Key ID, and Secret Access Key first.');
        }
        const prefix = String(s3.prefix || '').replace(/^\/+/, '');
        const key = prefix ? `${prefix.replace(/\/+$/, '')}/${safeName}` : safeName;
        const bodyBytes = new Uint8Array(await blob.arrayBuffer());
        const signed = await signS3RequestWeb({
            method: 'PUT',
            endpoint: s3.endpoint,
            region: s3.region || 'auto',
            bucket: s3.bucket,
            objectKey: key,
            accessKeyId: s3.accessKeyId,
            secretAccessKey: s3.secretAccessKey,
            bodyBytes,
            contentType,
            forcePathStyle: s3.forcePathStyle !== false,
        });
        const resp = await fetch(signed.url, { method: 'PUT', headers: signed.headers, body: bodyBytes });
        if (!resp.ok) throw new Error(`S3 upload failed (HTTP ${resp.status}). Check bucket CORS settings.`);
        const publicUrl = s3.publicBaseUrl
            ? `${String(s3.publicBaseUrl).replace(/\/+$/, '')}/${encodeS3Path(key)}`
            : signed.url;
        return { ok: true, provider: 's3', cloudUrl: publicUrl };
    }

    if (cfg.provider === 'webdav') {
        const wd = cfg.webdav;
        if (!wd.url) throw new Error('Enter a WebDAV server URL first.');
        const base = String(wd.url).replace(/\/+$/, '');
        const folder = String(wd.folder || '').replace(/^\/+|\/+$/g, '');
        const headers = {};
        if (wd.username || wd.password) {
            headers.Authorization = `Basic ${btoa(`${wd.username || ''}:${wd.password || ''}`)}`;
        }
        if (folder) {
            await fetch(`${base}/${folder.split('/').map(encodeURIComponent).join('/')}`, { method: 'MKCOL', headers }).catch(() => {});
        }
        const target = folder
            ? `${base}/${folder.split('/').map(encodeURIComponent).join('/')}/${encodeURIComponent(safeName)}`
            : `${base}/${encodeURIComponent(safeName)}`;
        const resp = await fetch(target, { method: 'PUT', headers: { ...headers, 'Content-Type': contentType }, body: blob });
        if (!resp.ok && resp.status !== 201 && resp.status !== 204) {
            throw new Error(`WebDAV upload failed (HTTP ${resp.status}).`);
        }
        return { ok: true, provider: 'webdav', cloudUrl: target };
    }

    return { ok: false, skipped: true };
}

/**
 * Uses the native iOS / Android Share Sheet (`navigator.share`) to save directly
 * to Camera Roll, Photos, Google Drive app, Files, AirDrop, or WhatsApp!
 */
export async function shareMediaNatively({ url, filename, prompt = '', mediaType = 'image' }) {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
        return false;
    }
    try {
        const { blob, contentType } = await resolveBlob(url, mediaType === 'video' ? 'video/mp4' : 'image/png');
        const file = new File([blob], filename || `dreamfield.${mediaType === 'video' ? 'mp4' : 'png'}`, { type: contentType });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({
                files: [file],
                title: 'Dreamfield-Studio',
                text: prompt ? prompt.slice(0, 140) : 'Created with Dreamfield-Studio',
            });
            return true;
        }
        await navigator.share({ title: 'Dreamfield-Studio', text: prompt, url });
        return true;
    } catch (err) {
        if (err?.name === 'AbortError') return true; // user dismissed share sheet
        return false;
    }
}

const MOBILE_INDEX_FILENAME = 'dreamfield-gallery-index.json';

function mergeMobileIndexArrays(localItems = [], remoteItems = []) {
    const byId = new Map();
    for (const raw of [...remoteItems, ...localItems]) {
        if (!raw?.id || !(raw.url || raw.cloudUrl)) continue;
        const clean = {
            id: raw.id,
            mediaType: raw.mediaType || 'image',
            url: raw.url || raw.cloudUrl || '',
            cloudUrl: raw.cloudUrl || '',
            cloudProvider: raw.cloudProvider || '',
            prompt: raw.prompt || '',
            negativePrompt: raw.negativePrompt || '',
            provider: raw.provider || 'muapi',
            providerName: raw.providerName || '',
            model: raw.model || '',
            modelName: raw.modelName || '',
            mode: raw.mode || 't2i',
            aspectRatio: raw.aspectRatio || '1:1',
            resolution: raw.resolution || '',
            seed: raw.seed ?? -1,
            favorite: Boolean(raw.favorite),
            timestamp: raw.timestamp || new Date().toISOString(),
        };
        const prev = byId.get(clean.id);
        byId.set(clean.id, prev ? {
            ...prev,
            ...clean,
            cloudUrl: clean.cloudUrl || prev.cloudUrl,
            cloudProvider: clean.cloudProvider || prev.cloudProvider,
            favorite: Boolean(clean.favorite || prev.favorite),
        } : clean);
    }
    return Array.from(byId.values())
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
        .slice(0, 500);
}

/**
 * Bidirectional Cloud Gallery Index sync directly from Mobile / Browser
 * (Google Drive, S3/R2 via Web Crypto SigV4, or WebDAV).
 */
export async function syncMobileGalleryIndex(localItems = [], configOverride = null) {
    const cfg = configOverride || getMobileCloudConfig();
    if (!cfg.provider || cfg.provider === 'none') {
        throw new Error('Configure a Cloud Sync provider (Google Drive, S3/R2, or WebDAV) in Settings → Cloud Sync first.');
    }

    let remoteItems = [];

    if (cfg.provider === 'gdrive') {
        if (!cfg.gdrive.accessToken) throw new Error('Connect Google Drive in Settings → Cloud Sync first.');
        const folderId = await ensureGDriveFolderMobile(cfg.gdrive);
        const q = `name='${MOBILE_INDEX_FILENAME}' and '${folderId}' in parents and trashed=false`;
        const findResp = await fetch(
            `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`,
            { headers: { Authorization: `Bearer ${cfg.gdrive.accessToken}` } }
        );
        let existingId = '';
        if (findResp.ok) {
            const found = await findResp.json();
            if (found.files?.length > 0) {
                existingId = found.files[0].id;
                const dl = await fetch(`https://www.googleapis.com/drive/v3/files/${existingId}?alt=media`, {
                    headers: { Authorization: `Bearer ${cfg.gdrive.accessToken}` },
                });
                if (dl.ok) {
                    const parsed = await dl.json().catch(() => null);
                    if (Array.isArray(parsed?.items)) remoteItems = parsed.items;
                }
            }
        }
        const merged = mergeMobileIndexArrays(localItems, remoteItems);
        const jsonBlob = new Blob([JSON.stringify({ app: 'Dreamfield-Studio', updatedAt: new Date().toISOString(), items: merged }, null, 2)], { type: 'application/json' });
        if (existingId) {
            const upd = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=media`, {
                method: 'PATCH',
                headers: { Authorization: `Bearer ${cfg.gdrive.accessToken}`, 'Content-Type': 'application/json' },
                body: jsonBlob,
            });
            if (!upd.ok) throw new Error(`Google Drive index update failed (${upd.status})`);
        } else {
            await uploadMobileCloud({ blobOverride: jsonBlob, filename: MOBILE_INDEX_FILENAME, configOverride: cfg });
        }
        return { ok: true, provider: 'gdrive', remoteCount: remoteItems.length, mergedCount: merged.length, items: merged };
    }

    if (cfg.provider === 's3') {
        const s3 = cfg.s3;
        const prefix = String(s3.prefix || '').replace(/^\/+/, '');
        const key = prefix ? `${prefix.replace(/\/+$/, '')}/${MOBILE_INDEX_FILENAME}` : MOBILE_INDEX_FILENAME;
        try {
            const getSigned = await signS3RequestWeb({
                method: 'GET',
                endpoint: s3.endpoint,
                region: s3.region || 'auto',
                bucket: s3.bucket,
                objectKey: key,
                accessKeyId: s3.accessKeyId,
                secretAccessKey: s3.secretAccessKey,
                bodyBytes: new Uint8Array(0),
                forcePathStyle: s3.forcePathStyle !== false,
            });
            const dl = await fetch(getSigned.url, { method: 'GET', headers: getSigned.headers });
            if (dl.ok) {
                const parsed = await dl.json().catch(() => null);
                if (Array.isArray(parsed?.items)) remoteItems = parsed.items;
            }
        } catch (_) { /* first sync */ }
        const merged = mergeMobileIndexArrays(localItems, remoteItems);
        const jsonBlob = new Blob([JSON.stringify({ app: 'Dreamfield-Studio', updatedAt: new Date().toISOString(), items: merged }, null, 2)], { type: 'application/json' });
        await uploadMobileCloud({ blobOverride: jsonBlob, filename: MOBILE_INDEX_FILENAME, configOverride: cfg });
        return { ok: true, provider: 's3', remoteCount: remoteItems.length, mergedCount: merged.length, items: merged };
    }

    if (cfg.provider === 'webdav') {
        const wd = cfg.webdav;
        const base = String(wd.url || '').replace(/\/+$/, '');
        const folder = String(wd.folder || '').replace(/^\/+|\/+$/g, '');
        const target = folder
            ? `${base}/${folder.split('/').map(encodeURIComponent).join('/')}/${MOBILE_INDEX_FILENAME}`
            : `${base}/${MOBILE_INDEX_FILENAME}`;
        const headers = {};
        if (wd.username || wd.password) headers.Authorization = `Basic ${btoa(`${wd.username || ''}:${wd.password || ''}`)}`;
        try {
            const dl = await fetch(target, { method: 'GET', headers });
            if (dl.ok) {
                const parsed = await dl.json().catch(() => null);
                if (Array.isArray(parsed?.items)) remoteItems = parsed.items;
            }
        } catch (_) { /* first sync */ }
        const merged = mergeMobileIndexArrays(localItems, remoteItems);
        const jsonBlob = new Blob([JSON.stringify({ app: 'Dreamfield-Studio', updatedAt: new Date().toISOString(), items: merged }, null, 2)], { type: 'application/json' });
        await uploadMobileCloud({ blobOverride: jsonBlob, filename: MOBILE_INDEX_FILENAME, configOverride: cfg });
        return { ok: true, provider: 'webdav', remoteCount: remoteItems.length, mergedCount: merged.length, items: merged };
    }

    throw new Error(`Unsupported mobile cloud provider: ${cfg.provider}`);
}
