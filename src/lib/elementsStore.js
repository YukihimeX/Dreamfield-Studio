/**
 * @ Elements / Soul ID Presets Store for Dreamfield-Studio.
 *
 * Inspired by Higgsfield Soul ID & @ Elements:
 * Save reusable Characters, Styles, Products, or Scenes with reference images,
 * trigger prompt descriptions, and optional LoRA weights. Mentioning `@Handle`
 * in any prompt automatically injects its trigger prompt, attaches its reference
 * images, and applies its LoRA without re-uploading every time.
 */

export const ELEMENTS_STORAGE_KEY = 'dreamfield_elements_v1';

export function sanitizeElementHandle(raw) {
    const cleaned = String(raw || '')
        .trim()
        .replace(/^@+/, '')
        .replace(/[^a-zA-Z0-9_\-\u4e00-\u9fff]+/g, '_')
        .replace(/^_+|_+$/g, '');
    return cleaned || `Element_${Date.now().toString(36).slice(-4)}`;
}

export function getSavedElements() {
    if (typeof localStorage === 'undefined') return [];
    try {
        const parsed = JSON.parse(localStorage.getItem(ELEMENTS_STORAGE_KEY) || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
        return [];
    }
}

function writeElements(list) {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(ELEMENTS_STORAGE_KEY, JSON.stringify(list));
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('dreamfield:elements-updated', { detail: { count: list.length } }));
    }
}

export function saveElement(element) {
    const list = getSavedElements();
    const id = element.id || `el_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const name = String(element.name || element.handle || 'Untitled Element').trim();
    const handle = sanitizeElementHandle(element.handle || name);

    const record = {
        id,
        handle,
        name,
        category: element.category || 'character', // 'character' | 'style' | 'product' | 'scene'
        triggerPrompt: String(element.triggerPrompt || '').trim(),
        lora: String(element.lora || '').trim(),
        loraWeight: Number.isFinite(Number(element.loraWeight)) ? Number(element.loraWeight) : 0.85,
        images: Array.isArray(element.images)
            ? element.images.filter((img) => img && (img.url || img.thumbnail)).slice(0, 6)
            : [],
        createdAt: element.createdAt || Date.now(),
        updatedAt: Date.now(),
    };

    const idx = list.findIndex((e) => e.id === id);
    if (idx >= 0) list[idx] = record;
    else list.unshift(record);
    writeElements(list);
    return record;
}

export function deleteElement(id) {
    const list = getSavedElements().filter((e) => e.id !== id);
    writeElements(list);
    return list;
}

/**
 * Resolves `@Handle` tokens inside a prompt against saved Elements.
 * Pure function (accepts `elements` explicitly for deterministic unit tests).
 *
 * @param {string} prompt
 * @param {Array} [elements]
 * @returns {{
 *   expandedPrompt: string,
 *   matchedElements: Array,
 *   elementImages: Array<{ url: string, thumbnail: string, name: string }>,
 *   lora: string,
 *   loraWeight: number | null
 * }}
 */
export function resolveElementsInPrompt(prompt, elements = getSavedElements()) {
    const rawPrompt = String(prompt || '');
    if (!rawPrompt || !Array.isArray(elements) || elements.length === 0) {
        return {
            expandedPrompt: rawPrompt,
            matchedElements: [],
            elementImages: [],
            lora: '',
            loraWeight: null,
        };
    }

    const byLowerHandle = new Map();
    elements.forEach((el) => {
        if (el?.handle) byLowerHandle.set(el.handle.toLowerCase(), el);
    });

    const matchedMap = new Map();
    const expandedPrompt = rawPrompt.replace(/@([a-zA-Z0-9_\-\u4e00-\u9fff]+)/g, (fullMatch, token) => {
        const el = byLowerHandle.get(token.toLowerCase());
        if (!el) return fullMatch;
        matchedMap.set(el.id, el);
        if (el.triggerPrompt) return el.triggerPrompt;
        return el.name || token;
    });

    const matchedElements = Array.from(matchedMap.values());
    const seenUrls = new Set();
    const elementImages = [];
    let lora = '';
    let loraWeight = null;

    for (const el of matchedElements) {
        if (!lora && el.lora) {
            lora = el.lora;
            loraWeight = el.loraWeight ?? 0.85;
        }
        for (const img of el.images || []) {
            const key = img.url || img.thumbnail;
            if (key && !seenUrls.has(key)) {
                seenUrls.add(key);
                elementImages.push({
                    url: img.url || img.thumbnail,
                    thumbnail: img.thumbnail || img.url,
                    name: img.name || `@${el.handle}`,
                });
            }
        }
    }

    return {
        expandedPrompt,
        matchedElements,
        elementImages,
        lora,
        loraWeight,
    };
}
