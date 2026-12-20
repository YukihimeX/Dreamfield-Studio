/**
 * Lightweight, lazily-loaded store for unique recent prompts.
 * Intentionally reads from localStorage ONLY when explicitly requested so
 * older prompts are never loaded into memory unnecessarily at startup.
 *
 * Shows 3 prompts initially; users can click "Load more" to view older ones.
 */

export const RECENT_PROMPTS_STORAGE_KEY = 'dreamfield_recent_prompts';
export const DEFAULT_VISIBLE_PROMPTS = 3;
export const MAX_RECENT_PROMPTS = 50;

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

export function getRecentPromptsPage({ offset = 0, limit = DEFAULT_VISIBLE_PROMPTS } = {}) {
    const all = getRecentPrompts(MAX_RECENT_PROMPTS);
    const start = Math.max(0, Number(offset) || 0);
    const size = Math.max(1, Number(limit) || DEFAULT_VISIBLE_PROMPTS);
    const items = all.slice(start, start + size);
    return {
        items,
        total: all.length,
        hasMore: start + items.length < all.length,
    };
}

export function saveRecentPrompt(prompt, limit = MAX_RECENT_PROMPTS) {
    const text = String(prompt ?? '').trim();
    if (!text) return getRecentPrompts(limit);
    const next = normalizeRecentPrompts([text, ...getRecentPrompts(MAX_RECENT_PROMPTS)], limit);
    if (typeof localStorage !== 'undefined') {
        try {
            localStorage.setItem(RECENT_PROMPTS_STORAGE_KEY, JSON.stringify(next));
        } catch (_) { /* ignore quota errors */ }
    }
    return next;
}

export function mergeRecentPrompts(importedList, limit = MAX_RECENT_PROMPTS) {
    const merged = normalizeRecentPrompts([...(Array.isArray(importedList) ? importedList : []), ...getRecentPrompts(MAX_RECENT_PROMPTS)], limit);
    if (typeof localStorage !== 'undefined') {
        try {
            localStorage.setItem(RECENT_PROMPTS_STORAGE_KEY, JSON.stringify(merged));
        } catch (_) { /* ignore quota errors */ }
    }
    return merged;
}

export function clearRecentPrompts() {
    if (typeof localStorage === 'undefined') return;
    try {
        localStorage.removeItem(RECENT_PROMPTS_STORAGE_KEY);
    } catch (_) { /* ignore */ }
}
