/**
 * Lightweight, lazily-loaded store for the last 3 unique prompts.
 * Intentionally reads from localStorage ONLY when explicitly requested so
 * older prompts are never loaded into memory unnecessarily at startup.
 */

export const RECENT_PROMPTS_STORAGE_KEY = 'dreamfield_recent_prompts';
export const MAX_RECENT_PROMPTS = 3;

export function normalizeRecentPrompts(list, limit = MAX_RECENT_PROMPTS) {
    const cap = Math.max(1, Math.min(Number(limit) || MAX_RECENT_PROMPTS, MAX_RECENT_PROMPTS));
    const seen = new Set();
    const out = [];
    for (const raw of Array.isArray(list) ? list : []) {
        const text = String(raw ?? '').trim();
        if (!text) continue;
        const key = text.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(text);
        if (out.length >= cap) break;
    }
    return out;
}

export function getRecentPrompts(limit = MAX_RECENT_PROMPTS) {
    if (typeof localStorage === 'undefined') return [];
    try {
        const raw = localStorage.getItem(RECENT_PROMPTS_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return normalizeRecentPrompts(parsed, limit);
    } catch (_) {
        return [];
    }
}

export function saveRecentPrompt(prompt, limit = MAX_RECENT_PROMPTS) {
    const text = String(prompt ?? '').trim();
    if (!text) return getRecentPrompts(limit);
    const next = normalizeRecentPrompts([text, ...getRecentPrompts(limit)], limit);
    if (typeof localStorage !== 'undefined') {
        try {
            localStorage.setItem(RECENT_PROMPTS_STORAGE_KEY, JSON.stringify(next));
        } catch (_) { /* ignore quota errors */ }
    }
    return next;
}

export function clearRecentPrompts() {
    if (typeof localStorage === 'undefined') return;
    try {
        localStorage.removeItem(RECENT_PROMPTS_STORAGE_KEY);
    } catch (_) { /* ignore */ }
}
