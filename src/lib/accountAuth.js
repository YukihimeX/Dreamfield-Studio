/**
 * Dreamfield-Studio Account Auth & Encrypted Cross-Device Settings Sync.
 *
 * Supports Sign-In with:
 *   - Google (`google`)
 *   - X / Twitter (`twitter`)
 *   - Facebook (`facebook`)
 *   - Apple (`apple`)
 *
 * End-to-end encrypts API keys & studio settings with PBKDF2 + AES-GCM (256-bit)
 * before syncing to Supabase Auth user_metadata (works across Windows, macOS,
 * Linux, Web & Mobile with zero SQL setup), or to the user's connected Cloud
 * Storage vault (Google Drive / S3 / WebDAV), or via portable DFSYNC codes.
 */

import { exportSettingsBackup, importSettingsBackup, emitProvidersUpdated } from './providers/providerStore.js';
import { httpRequest } from './providers/httpClient.js';

const ACCOUNT_SESSION_KEY = 'dreamfield_account_session_v1';
const ACCOUNT_CONFIG_KEY = 'dreamfield_account_config_v1';

export const OAUTH_PROVIDERS = [
    { id: 'google', label: 'Google', supabaseProvider: 'google', fallbackProviders: [], dashboardName: 'Google', color: '#4285F4', badge: 'G' },
    { id: 'twitter', label: 'X (Twitter)', supabaseProvider: 'x', fallbackProviders: ['twitter'], dashboardName: 'X / Twitter (OAuth 2.0)', color: '#111111', badge: '𝕏' },
    { id: 'facebook', label: 'Facebook', supabaseProvider: 'facebook', fallbackProviders: [], dashboardName: 'Facebook', color: '#1877F2', badge: 'f' },
    { id: 'apple', label: 'Apple', supabaseProvider: 'apple', fallbackProviders: [], dashboardName: 'Apple', color: '#ffffff', badge: '' },
];

function safeLS() {
    return typeof localStorage !== 'undefined' ? localStorage : null;
}

function getCryptoSubtle() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) return globalThis.crypto;
    return null;
}

function toBase64(bytes) {
    let bin = '';
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
}

function fromBase64(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

/**
 * Encrypts a JSON-serializable object using PBKDF2 (SHA-256, 120k iterations) + AES-256-GCM.
 */
export async function encryptVaultPayload(plainObj, passphrase) {
    const cryptoObj = getCryptoSubtle();
    if (!cryptoObj) throw new Error('Web Crypto API is unavailable in this environment.');
    const secret = String(passphrase || '');
    if (!secret) throw new Error('A sync passphrase or account secret is required to encrypt your API keys.');

    const enc = new TextEncoder();
    const salt = cryptoObj.getRandomValues(new Uint8Array(16));
    const iv = cryptoObj.getRandomValues(new Uint8Array(12));
    const keyMaterial = await cryptoObj.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
    const aesKey = await cryptoObj.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: 120_000, hash: 'SHA-256' },
        keyMaterial,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt']
    );

    const plaintext = enc.encode(typeof plainObj === 'string' ? plainObj : JSON.stringify(plainObj));
    const cipherBuf = await cryptoObj.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext);

    return {
        v: 1,
        alg: 'PBKDF2-SHA256-AES256GCM',
        salt: toBase64(salt),
        iv: toBase64(iv),
        ct: toBase64(new Uint8Array(cipherBuf)),
        updatedAt: new Date().toISOString(),
    };
}

/**
 * Decrypts an AES-256-GCM encrypted vault payload back to its original string/JSON.
 */
export async function decryptVaultPayload(envelope, passphrase) {
    const cryptoObj = getCryptoSubtle();
    if (!cryptoObj) throw new Error('Web Crypto API is unavailable in this environment.');
    if (!envelope?.salt || !envelope?.iv || !envelope?.ct) {
        throw new Error('Invalid encrypted vault payload.');
    }

    const enc = new TextEncoder();
    const salt = fromBase64(envelope.salt);
    const iv = fromBase64(envelope.iv);
    const ct = fromBase64(envelope.ct);

    const keyMaterial = await cryptoObj.subtle.importKey('raw', enc.encode(String(passphrase || '')), 'PBKDF2', false, ['deriveKey']);
    const aesKey = await cryptoObj.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: 120_000, hash: 'SHA-256' },
        keyMaterial,
        { name: 'AES-GCM', length: 256 },
        false,
        ['decrypt']
    );

    try {
        const plainBuf = await cryptoObj.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
        return new TextDecoder().decode(plainBuf);
    } catch (_) {
        throw new Error('Could not decrypt synced vault — check your Sync Passphrase.');
    }
}

export function getAccountConfig() {
    const envUrl = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_URL) || '';
    const envAnon = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_ANON_KEY) || '';
    const ls = safeLS();
    let stored = {};
    try {
        stored = ls ? JSON.parse(ls.getItem(ACCOUNT_CONFIG_KEY) || '{}') : {};
    } catch (_) { stored = {}; }
    return {
        supabaseUrl: String(stored.supabaseUrl || envUrl || '').trim().replace(/\/+$/, ''),
        supabaseAnonKey: String(stored.supabaseAnonKey || envAnon || '').trim(),
        autoSync: stored.autoSync !== false,
    };
}

export function saveAccountConfig(partial) {
    const ls = safeLS();
    if (!ls) return getAccountConfig();
    const merged = { ...getAccountConfig(), ...(partial || {}) };
    merged.supabaseUrl = String(merged.supabaseUrl || '').trim().replace(/\/+$/, '');
    merged.supabaseAnonKey = String(merged.supabaseAnonKey || '').trim();
    ls.setItem(ACCOUNT_CONFIG_KEY, JSON.stringify(merged));
    emitAccountUpdated();
    return merged;
}

export function getAccountSession() {
    const ls = safeLS();
    if (!ls) return null;
    try {
        const raw = ls.getItem(ACCOUNT_SESSION_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch (_) {
        return null;
    }
}

export function saveAccountSession(session) {
    const ls = safeLS();
    if (!ls) return;
    if (session) ls.setItem(ACCOUNT_SESSION_KEY, JSON.stringify(session));
    else ls.removeItem(ACCOUNT_SESSION_KEY);
    emitAccountUpdated();
}

export function emitAccountUpdated() {
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('dreamfield:account-updated', { detail: getAccountSession() }));
    }
}

export function signOutAccount() {
    saveAccountSession(null);
}

/**
 * Generates PKCE verifier + S256 challenge for browser/Electron OAuth2 flows.
 */
async function createPkcePair() {
    const cryptoObj = getCryptoSubtle();
    const raw = cryptoObj.getRandomValues(new Uint8Array(32));
    const verifier = toBase64(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const digest = await cryptoObj.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = toBase64(new Uint8Array(digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return { verifier, challenge };
}

async function fetchSupabaseUser(supabaseUrl, anonKey, accessToken) {
    const resp = await httpRequest({
        url: `${supabaseUrl}/auth/v1/user`,
        method: 'GET',
        headers: {
            apikey: anonKey,
            Authorization: `Bearer ${accessToken}`,
        },
        timeoutMs: 20_000,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
        throw new Error(data?.msg || data?.error_description || data?.message || `Failed fetching user profile (HTTP ${resp.status})`);
    }
    return data;
}

async function exchangeSupabasePkceCode(supabaseUrl, anonKey, authCode, codeVerifier) {
    const resp = await httpRequest({
        url: `${supabaseUrl}/auth/v1/token?grant_type=pkce`,
        method: 'POST',
        headers: {
            apikey: anonKey,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ auth_code: authCode, code_verifier: codeVerifier }),
        timeoutMs: 20_000,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.access_token) {
        throw new Error(data?.error_description || data?.msg || data?.message || `OAuth token exchange failed (HTTP ${resp.status})`);
    }
    return data;
}

function normalizeUserSession(providerId, user, tokens = {}) {
    const meta = user?.user_metadata || {};
    const provider = providerId || user?.app_metadata?.provider || 'google';
    return {
        uid: user?.id || `${provider}_${Date.now()}`,
        provider,
        email: user?.email || meta.email || '',
        name: meta.full_name || meta.name || meta.user_name || user?.email?.split('@')[0] || 'Creator',
        avatar: meta.avatar_url || meta.picture || '',
        accessToken: tokens.accessToken || '',
        refreshToken: tokens.refreshToken || '',
        expiresAt: tokens.expiresIn ? Date.now() + tokens.expiresIn * 1000 : 0,
        backend: tokens.backend || 'supabase',
        lastSyncedAt: null,
        signedInAt: new Date().toISOString(),
    };
}

/**
 * Queries Supabase `/auth/v1/settings` using the Publishable / Anon key to check
 * which social OAuth providers are currently enabled on the user's project.
 */
export async function fetchSupabaseAuthSettings(supabaseUrl, apiKey) {
    const cleanUrl = String(supabaseUrl || '').trim().replace(/\/+$/, '');
    const cleanKey = String(apiKey || '').trim();
    if (!cleanUrl || !cleanKey) return null;
    try {
        const resp = await httpRequest({
            url: `${cleanUrl}/auth/v1/settings`,
            method: 'GET',
            headers: { apikey: cleanKey },
            timeoutMs: 10_000,
        });
        if (!resp.ok) return null;
        return await resp.json().catch(() => null);
    } catch (_) {
        return null;
    }
}

/**
 * Resolves the exact Supabase provider slug (e.g. 'x' with automatic fallback to
 * legacy 'twitter') and throws a structured `PROVIDER_NOT_ENABLED` error before
 * redirecting if the provider is still turned off in Supabase Dashboard.
 */
export async function resolveSupabaseOAuthProvider(prov, cfg, settingsOverride = undefined) {
    const candidates = [prov.supabaseProvider, ...(prov.fallbackProviders || [])].filter(Boolean);
    const settings = settingsOverride !== undefined
        ? settingsOverride
        : await fetchSupabaseAuthSettings(cfg.supabaseUrl, cfg.supabaseAnonKey);

    const external = settings?.external;
    if (external && typeof external === 'object') {
        for (const slug of candidates) {
            if (external[slug] === true) return slug;
        }
        const anyKnownFalse = candidates.some((slug) => external[slug] === false);
        if (anyKnownFalse) {
            const callbackUrl = `${cfg.supabaseUrl}/auth/v1/callback`;
            const appOrigin = typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
                ? `${window.location.origin}${window.location.pathname}`
                : 'https://yukihimex.github.io/Dreamfield-Studio/';
            const err = new Error(
                `${prov.label} sign-in is disabled in your Supabase project.\n` +
                `1. Open Supabase Dashboard → Authentication → Sign In / Providers → ${prov.dashboardName || prov.label}, toggle it ON, and save your OAuth Client ID & Secret (Callback URL: ${callbackUrl}).\n` +
                `2. Under Authentication → URL Configuration → Redirect URLs, add: ${appOrigin} and http://127.0.0.1:*/oauth-callback`
            );
            err.code = 'PROVIDER_NOT_ENABLED';
            err.provider = prov;
            err.callbackUrl = callbackUrl;
            err.redirectUrl = appOrigin;
            throw err;
        }
    }

    return candidates[0];
}

/**
 * Starts OAuth sign-in with Google, X (Twitter), Facebook, or Apple.
 * Uses Electron loopback OAuth in desktop builds or browser redirect in web mode.
 */
export async function signInWithOAuthProvider(providerId) {
    const prov = OAUTH_PROVIDERS.find((p) => p.id === providerId);
    if (!prov) throw new Error(`Unsupported sign-in provider: ${providerId}`);

    const cfg = getAccountConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) {
        const err = new Error('CLOUD_AUTH_NOT_CONFIGURED');
        err.code = 'CLOUD_AUTH_NOT_CONFIGURED';
        err.provider = prov;
        throw err;
    }

    const resolvedProviderSlug = await resolveSupabaseOAuthProvider(prov, cfg);
    const { verifier, challenge } = await createPkcePair();

    // ── Electron Desktop Flow (system browser -> localhost callback) ──
    if (typeof window !== 'undefined' && window.dreamfield?.auth?.startOAuth) {
        const result = await window.dreamfield.auth.startOAuth({
            provider: prov.id,
            authorizeBaseUrl: `${cfg.supabaseUrl}/auth/v1/authorize`,
            extraParams: {
                provider: resolvedProviderSlug,
                code_challenge: challenge,
                code_challenge_method: 's256',
            },
        });

        let accessToken = result.accessToken || '';
        let refreshToken = result.refreshToken || '';
        let expiresIn = Number(result.expiresIn) || 3600;
        let user = null;

        if (result.code) {
            const exchanged = await exchangeSupabasePkceCode(cfg.supabaseUrl, cfg.supabaseAnonKey, result.code, verifier);
            accessToken = exchanged.access_token;
            refreshToken = exchanged.refresh_token || '';
            expiresIn = exchanged.expires_in || 3600;
            user = exchanged.user || null;
        }
        if (!accessToken) throw new Error('OAuth completed without returning an access token.');
        if (!user) user = await fetchSupabaseUser(cfg.supabaseUrl, cfg.supabaseAnonKey, accessToken);

        const session = normalizeUserSession(prov.id, user, { accessToken, refreshToken, expiresIn, backend: 'supabase' });
        saveAccountSession(session);
        return { session, user };
    }

    // ── Web Browser Flow (redirect & resume on return) ──
    if (typeof window !== 'undefined') {
        const ls = safeLS();
        ls?.setItem('dreamfield_oauth_pkce_verifier', verifier);
        ls?.setItem('dreamfield_oauth_pending_provider', prov.id);
        const redirectTo = `${window.location.origin}${window.location.pathname}`;
        const authUrl = new URL(`${cfg.supabaseUrl}/auth/v1/authorize`);
        authUrl.searchParams.set('provider', resolvedProviderSlug);
        authUrl.searchParams.set('redirect_to', redirectTo);
        authUrl.searchParams.set('code_challenge', challenge);
        authUrl.searchParams.set('code_challenge_method', 's256');
        window.location.assign(authUrl.toString());
        return { redirecting: true };
    }

    throw new Error('OAuth sign-in requires a browser or Electron window.');
}

/**
 * Completes a web-mode OAuth redirect if `?code=` or `#access_token=` is present in window.location.
 */
export async function handleWebOAuthRedirect() {
    if (typeof window === 'undefined') return null;
    const url = new URL(window.location.href);
    const code = url.searchParams.get('code');
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const hashToken = hashParams.get('access_token');
    if (!code && !hashToken) return null;

    const cfg = getAccountConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) return null;

    const ls = safeLS();
    const pendingProv = ls?.getItem('dreamfield_oauth_pending_provider') || 'google';
    const verifier = ls?.getItem('dreamfield_oauth_pkce_verifier') || '';

    try {
        let accessToken = hashToken || '';
        let refreshToken = hashParams.get('refresh_token') || '';
        let expiresIn = Number(hashParams.get('expires_in')) || 3600;
        let user = null;

        if (code && verifier) {
            const exchanged = await exchangeSupabasePkceCode(cfg.supabaseUrl, cfg.supabaseAnonKey, code, verifier);
            accessToken = exchanged.access_token;
            refreshToken = exchanged.refresh_token || '';
            expiresIn = exchanged.expires_in || 3600;
            user = exchanged.user || null;
        }
        if (!accessToken) return null;
        if (!user) user = await fetchSupabaseUser(cfg.supabaseUrl, cfg.supabaseAnonKey, accessToken);

        const session = normalizeUserSession(pendingProv, user, { accessToken, refreshToken, expiresIn, backend: 'supabase' });
        saveAccountSession(session);

        // Clean OAuth params from URL
        url.searchParams.delete('code');
        url.searchParams.delete('state');
        window.history.replaceState({}, document.title, url.pathname + url.search);
        ls?.removeItem('dreamfield_oauth_pkce_verifier');
        ls?.removeItem('dreamfield_oauth_pending_provider');

        // Auto-pull encrypted vault on sign-in
        try {
            await pullSettingsFromAccount();
        } catch (_) { /* may require user passphrase */ }

        return session;
    } catch (err) {
        console.warn('[AccountAuth] Web OAuth callback failed:', err.message);
        return null;
    }
}

/**
 * Creates a quick profile linked with Google Drive / S3 / WebDAV cloud vault sync
 * (when user doesn't host a Supabase Auth project).
 */
export function signInWithCloudVaultProfile({ provider = 'google', name = '', email = '' }) {
    const cleanEmail = String(email || '').trim();
    const cleanName = String(name || '').trim() || cleanEmail.split('@')[0] || 'Creator';
    const session = {
        uid: `vault_${provider}_${cleanEmail || cleanName}`.toLowerCase().replace(/[^a-z0-9_]/g, '_'),
        provider,
        email: cleanEmail,
        name: cleanName,
        avatar: '',
        accessToken: '',
        refreshToken: '',
        backend: 'cloud-vault',
        lastSyncedAt: null,
        signedInAt: new Date().toISOString(),
    };
    saveAccountSession(session);
    return session;
}

function getDefaultVaultSecret(session, explicitPassphrase = '') {
    if (explicitPassphrase && String(explicitPassphrase).trim()) return String(explicitPassphrase).trim();
    // Deterministic account-bound key when user opts for 1-click zero-passphrase sync
    return `df_v1_${session?.uid || 'local'}_${session?.email || session?.provider || 'acct'}`;
}

/**
 * Encrypts all API keys, custom providers, favorites, @ Elements & settings and
 * pushes them to the signed-in user's cloud account (Supabase or Cloud Storage Vault).
 */
export async function pushSettingsToAccount({ passphrase = '' } = {}) {
    const session = getAccountSession();
    if (!session) throw new Error('Sign in to an account first.');

    const backupJson = exportSettingsBackup({ includeKeys: true });
    const secret = getDefaultVaultSecret(session, passphrase);
    const encryptedVault = await encryptVaultPayload(backupJson, secret);

    if (session.backend === 'supabase' && session.accessToken) {
        const cfg = getAccountConfig();
        const resp = await httpRequest({
            url: `${cfg.supabaseUrl}/auth/v1/user`,
            method: 'PUT',
            headers: {
                apikey: cfg.supabaseAnonKey,
                Authorization: `Bearer ${session.accessToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                data: {
                    dreamfield_vault: encryptedVault,
                    dreamfield_vault_updated: encryptedVault.updatedAt,
                },
            }),
            timeoutMs: 25_000,
        });
        const body = await resp.json().catch(() => ({}));
        if (!resp.ok) {
            throw new Error(body?.msg || body?.error_description || body?.message || `Cloud sync upload failed (HTTP ${resp.status})`);
        }
        session.lastSyncedAt = encryptedVault.updatedAt;
        saveAccountSession(session);
        return { ok: true, backend: 'supabase', updatedAt: encryptedVault.updatedAt };
    }

    if (typeof window !== 'undefined' && window.dreamfield?.cloud?.syncVault) {
        const res = await window.dreamfield.cloud.syncVault({
            action: 'push',
            accountId: session.uid,
            vault: encryptedVault,
        });
        session.lastSyncedAt = encryptedVault.updatedAt;
        saveAccountSession(session);
        return { ok: true, backend: res?.provider || 'cloud', updatedAt: encryptedVault.updatedAt };
    }

    throw new Error('Configure Supabase Auth or Electron Cloud Storage (Google Drive / S3 / WebDAV) — or use Copy Encrypted Sync Code below.');
}

/**
 * Pulls and decrypts the signed-in user's API keys & settings from their cloud account
 * and immediately applies them on this device.
 */
export async function pullSettingsFromAccount({ passphrase = '' } = {}) {
    const session = getAccountSession();
    if (!session) throw new Error('Sign in to an account first.');

    let encryptedVault = null;

    if (session.backend === 'supabase' && session.accessToken) {
        const cfg = getAccountConfig();
        const user = await fetchSupabaseUser(cfg.supabaseUrl, cfg.supabaseAnonKey, session.accessToken);
        encryptedVault = user?.user_metadata?.dreamfield_vault || null;
    } else if (typeof window !== 'undefined' && window.dreamfield?.cloud?.syncVault) {
        const res = await window.dreamfield.cloud.syncVault({
            action: 'pull',
            accountId: session.uid,
        });
        encryptedVault = res?.vault || null;
    } else {
        throw new Error('No cloud sync backend configured yet.');
    }

    if (!encryptedVault) {
        return { ok: false, empty: true, message: 'No synced keys found in this account yet — push from your primary device first.' };
    }

    const secret = getDefaultVaultSecret(session, passphrase);
    const plainJson = await decryptVaultPayload(encryptedVault, secret);
    importSettingsBackup(plainJson);

    session.lastSyncedAt = encryptedVault.updatedAt || new Date().toISOString();
    saveAccountSession(session);
    emitProvidersUpdated();
    return { ok: true, updatedAt: session.lastSyncedAt };
}

/**
 * Portable encrypted sync code (`DFSYNC:...`) for instant cross-device restore
 * without requiring any external backend.
 */
export async function createPortableSyncCode(passphrase) {
    const backupJson = exportSettingsBackup({ includeKeys: true });
    const env = await encryptVaultPayload(backupJson, passphrase);
    return `DFSYNC:${toBase64(new TextEncoder().encode(JSON.stringify(env)))}`;
}

export async function restoreFromPortableSyncCode(code, passphrase) {
    const trimmed = String(code || '').trim();
    if (!trimmed.startsWith('DFSYNC:')) {
        throw new Error('Invalid sync code — must start with DFSYNC:');
    }
    const rawJson = new TextDecoder().decode(fromBase64(trimmed.slice(7)));
    const env = JSON.parse(rawJson);
    const plainJson = await decryptVaultPayload(env, passphrase);
    importSettingsBackup(plainJson);
    emitProvidersUpdated();
    return true;
}
