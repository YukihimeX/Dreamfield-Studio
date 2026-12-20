/**
 * Persistent provider credentials, custom OpenAI/Streamable HTTP endpoints,
 * synced model catalogs, and favorite model bookmarks.
 */

const KEYS = {
    MUAPI_KEY: 'muapi_key',
    WAVESPEED_KEY: 'dreamfield_wavespeed_key',
    SIRAY_KEY: 'dreamfield_siray_key',
    CUSTOM_PROVIDERS: 'dreamfield_custom_providers',
    SYNCED_MODELS: 'dreamfield_synced_models',
    FAVORITE_MODELS: 'dreamfield_favorite_models',
    QUEUE_CONCURRENCY: 'dreamfield_queue_concurrency',
    SAFETY_CHECKER_DEFAULT: 'dreamfield_enable_safety_checker',
};

function safeStorage() {
    return typeof localStorage !== 'undefined' ? localStorage : null;
}

function readJson(key, fallback) {
    const ls = safeStorage();
    if (!ls) return fallback;
    try {
        const raw = ls.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
        return fallback;
    }
}

function writeJson(key, value) {
    const ls = safeStorage();
    if (!ls) return;
    try {
        ls.setItem(key, JSON.stringify(value));
    } catch (err) {
        console.warn('[ProviderStore] Failed saving', key, err.message);
    }
}

export function emitProvidersUpdated() {
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('dreamfield:providers-updated'));
    }
}

export function getProviderApiKey(providerId) {
    const ls = safeStorage();
    if (!ls) return '';
    if (providerId === 'muapi') return (typeof window !== 'undefined' && window.__MUAPI_KEY__) || ls.getItem(KEYS.MUAPI_KEY) || '';
    if (providerId === 'wavespeed') return ls.getItem(KEYS.WAVESPEED_KEY) || '';
    if (providerId === 'siray') return ls.getItem(KEYS.SIRAY_KEY) || '';
    const custom = getCustomProviders().find((p) => p.id === providerId);
    return custom?.apiKey || '';
}

export function setProviderApiKey(providerId, key) {
    const ls = safeStorage();
    if (!ls) return;
    const trimmed = String(key || '').trim();
    if (providerId === 'muapi') {
        if (trimmed) ls.setItem(KEYS.MUAPI_KEY, trimmed);
        else ls.removeItem(KEYS.MUAPI_KEY);
    } else if (providerId === 'wavespeed') {
        if (trimmed) ls.setItem(KEYS.WAVESPEED_KEY, trimmed);
        else ls.removeItem(KEYS.WAVESPEED_KEY);
    } else if (providerId === 'siray') {
        if (trimmed) ls.setItem(KEYS.SIRAY_KEY, trimmed);
        else ls.removeItem(KEYS.SIRAY_KEY);
    }
    emitProvidersUpdated();
}

export function getCustomProviders() {
    const list = readJson(KEYS.CUSTOM_PROVIDERS, []);
    return Array.isArray(list) ? list : [];
}

export function saveCustomProvider(provider) {
    const list = getCustomProviders();
    const id = provider.id || `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const normalized = {
        id,
        name: String(provider.name || 'Custom API').trim(),
        baseUrl: String(provider.baseUrl || '').trim().replace(/\/+$/, ''),
        apiKey: String(provider.apiKey || '').trim(),
        authType: provider.authType || 'bearer', // 'bearer' | 'x-api-key' | 'custom' | 'none'
        authHeaderName: provider.authHeaderName || 'Authorization',
        protocol: provider.protocol || 'openai-images', // 'openai-images' | 'openai-chat-stream' | 'async-poll'
        submitPath: provider.submitPath || '',
        pollPath: provider.pollPath || '',
        models: Array.isArray(provider.models) ? provider.models : [],
        extraHeaders: provider.extraHeaders || {},
        extraBody: provider.extraBody || {},
        enabled: provider.enabled !== false,
    };

    const idx = list.findIndex((p) => p.id === id);
    if (idx >= 0) list[idx] = normalized;
    else list.push(normalized);

    writeJson(KEYS.CUSTOM_PROVIDERS, list);
    emitProvidersUpdated();
    return normalized;
}

export function deleteCustomProvider(id) {
    const list = getCustomProviders().filter((p) => p.id !== id);
    writeJson(KEYS.CUSTOM_PROVIDERS, list);
    emitProvidersUpdated();
}

export function getSyncedModels(providerId) {
    const cache = readJson(KEYS.SYNCED_MODELS, {});
    return Array.isArray(cache[providerId]) ? cache[providerId] : [];
}

export function setSyncedModels(providerId, models) {
    const cache = readJson(KEYS.SYNCED_MODELS, {});
    cache[providerId] = Array.isArray(models) ? models : [];
    writeJson(KEYS.SYNCED_MODELS, cache);
    emitProvidersUpdated();
}

export function getFavoriteModelKeys() {
    const favs = readJson(KEYS.FAVORITE_MODELS, []);
    return new Set(Array.isArray(favs) ? favs : []);
}

export function toggleFavoriteModelKey(compositeKey) {
    const favs = getFavoriteModelKeys();
    if (favs.has(compositeKey)) favs.delete(compositeKey);
    else favs.add(compositeKey);
    writeJson(KEYS.FAVORITE_MODELS, Array.from(favs));
    emitProvidersUpdated();
    return favs.has(compositeKey);
}

export function getQueueConcurrency() {
    const ls = safeStorage();
    const val = parseInt(ls?.getItem(KEYS.QUEUE_CONCURRENCY) || '4', 10);
    return Number.isFinite(val) ? Math.min(8, Math.max(1, val)) : 4;
}

export function setQueueConcurrency(n) {
    const ls = safeStorage();
    if (!ls) return;
    const clamped = Math.min(8, Math.max(1, parseInt(n, 10) || 4));
    ls.setItem(KEYS.QUEUE_CONCURRENCY, String(clamped));
    emitProvidersUpdated();
}

export function getDefaultSafetyChecker() {
    const ls = safeStorage();
    if (!ls) return false;
    return ls.getItem(KEYS.SAFETY_CHECKER_DEFAULT) === 'true';
}

export function setDefaultSafetyChecker(enabled) {
    const ls = safeStorage();
    if (!ls) return;
    ls.setItem(KEYS.SAFETY_CHECKER_DEFAULT, enabled ? 'true' : 'false');
    emitProvidersUpdated();
}

/**
 * Exports provider configs (excluding secrets unless includeKeys=true),
 * favorite models, concurrency, and safety checker preference for cross-device sync.
 */
export function exportSettingsBackup({ includeKeys = false } = {}) {
    const elements = readJson('dreamfield_elements_v1', []);
    const recentPrompts = readJson('dreamfield_recent_prompts', []);
    return JSON.stringify({
        app: 'Dreamfield-Studio',
        version: '2.3',
        exportedAt: new Date().toISOString(),
        queueConcurrency: getQueueConcurrency(),
        enableSafetyChecker: getDefaultSafetyChecker(),
        favoriteModels: Array.from(getFavoriteModelKeys()),
        elements: Array.isArray(elements) ? elements : [],
        recentPrompts: Array.isArray(recentPrompts) ? recentPrompts.slice(0, 50) : [],
        customProviders: getCustomProviders().map((p) => (
            includeKeys ? p : { ...p, apiKey: '' }
        )),
        ...(includeKeys ? {
            keys: {
                muapi: getProviderApiKey('muapi'),
                wavespeed: getProviderApiKey('wavespeed'),
                siray: getProviderApiKey('siray'),
            },
        } : {}),
    }, null, 2);
}

export function importSettingsBackup(jsonString) {
    const data = JSON.parse(jsonString);
    if (!data || typeof data !== 'object') throw new Error('Invalid backup JSON');
    if (Number.isFinite(data.queueConcurrency)) setQueueConcurrency(data.queueConcurrency);
    if (typeof data.enableSafetyChecker === 'boolean') setDefaultSafetyChecker(data.enableSafetyChecker);
    if (Array.isArray(data.favoriteModels)) {
        writeJson(KEYS.FAVORITE_MODELS, data.favoriteModels);
    }
    if (Array.isArray(data.elements)) {
        const existing = readJson('dreamfield_elements_v1', []);
        const byId = new Map((Array.isArray(existing) ? existing : []).map((e) => [e.id, e]));
        data.elements.forEach((el) => { if (el?.id && el?.handle) byId.set(el.id, el); });
        writeJson('dreamfield_elements_v1', Array.from(byId.values()));
    }
    if (Array.isArray(data.recentPrompts)) {
        const existingPrompts = readJson('dreamfield_recent_prompts', []);
        const seen = new Set();
        const merged = [];
        for (const raw of [...data.recentPrompts, ...(Array.isArray(existingPrompts) ? existingPrompts : [])]) {
            const text = String(raw ?? '').trim();
            if (!text) continue;
            const key = text.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            merged.push(text);
            if (merged.length >= 50) break;
        }
        writeJson('dreamfield_recent_prompts', merged);
    }
    if (Array.isArray(data.customProviders)) {
        data.customProviders.forEach((cp) => {
            if (cp?.baseUrl) saveCustomProvider(cp);
        });
    }
    if (data.keys && typeof data.keys === 'object') {
        if (data.keys.muapi) setProviderApiKey('muapi', data.keys.muapi);
        if (data.keys.wavespeed) setProviderApiKey('wavespeed', data.keys.wavespeed);
        if (data.keys.siray) setProviderApiKey('siray', data.keys.siray);
    }
    emitProvidersUpdated();
    return true;
}
