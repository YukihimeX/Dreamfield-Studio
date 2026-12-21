/**
 * Helpers for hosted reference image URLs (RAM-saving Reuse & Variant parity).
 *
 * Most providers (e.g. WaveSpeedAI, Muapi) keep uploaded reference image URLs
 * on their CDN for a long time. Storing and reusing those hosted https:// URLs
 * avoids duplicating base64 image blobs in IndexedDB/RAM and ensures "Variant"
 * and "Reuse Prompt & All Settings" always use the exact full-resolution originals.
 */

export function isHttpUrl(value) {
    if (typeof value !== 'string') return false;
    const s = value.trim();
    if (!/^https?:\/\/\S+$/i.test(s)) return false;
    try {
        const u = new URL(s);
        return u.protocol === 'http:' || u.protocol === 'https:';
    } catch (_) {
        return false;
    }
}

export function isDataUrl(value) {
    return typeof value === 'string' && value.trim().startsWith('data:');
}

/**
 * Parses one or more http(s) URLs from a text input (newline, comma, or whitespace separated).
 * Deduplicates while preserving order.
 */
export function parseReferenceUrls(rawText) {
    const seen = new Set();
    const out = [];
    const parts = String(rawText || '').split(/[\s,]+/);
    for (const part of parts) {
        const trimmed = part.trim();
        if (isHttpUrl(trimmed) && !seen.has(trimmed)) {
            seen.add(trimmed);
            out.push(trimmed);
        }
    }
    return out;
}

export function deriveRefNameFromUrl(url, fallback = 'Reference') {
    if (!isHttpUrl(url)) return fallback;
    try {
        const pathname = new URL(url).pathname || '';
        const last = pathname.split('/').filter(Boolean).pop() || '';
        return last ? decodeURIComponent(last).slice(0, 48) : fallback;
    } catch (_) {
        return fallback;
    }
}

/**
 * Normalizes a reference image entry.
 * For hosted http(s) URLs, reuses the URL directly as thumbnail to avoid wasting RAM on base64 duplicates.
 */
export function normalizeReferenceEntry(ref, fallbackName = 'Reference') {
    if (typeof ref === 'string') {
        const url = ref.trim();
        if (!url) return null;
        return {
            url,
            thumbnail: url,
            name: deriveRefNameFromUrl(url, fallbackName),
        };
    }
    if (!ref || typeof ref !== 'object') return null;
    const rawUrl = String(ref.url || '').trim();
    const rawThumb = String(ref.thumbnail || '').trim();
    const url = isHttpUrl(rawUrl)
        ? rawUrl
        : (isHttpUrl(rawThumb) ? rawThumb : (rawUrl || rawThumb));
    if (!url) return null;
    const thumb = isHttpUrl(url) ? url : (rawThumb || url);
    return {
        url,
        thumbnail: thumb,
        name: String(ref.name || deriveRefNameFromUrl(url, fallbackName)),
        ...(ref.isLowResThumb ? { isLowResThumb: true } : {}),
    };
}

/**
 * Builds lightweight persisted reference metadata for Gallery items.
 * Always prefers hosted http(s) URLs (from referenceImages or imagesList) and strips
 * redundant base64 thumbnails whenever an http(s) URL is present.
 *
 * CRITICAL: Never silently substitute a tiny compressed thumbnail as the primary `url`
 * for AI generation — doing so makes Variant/Reuse lose character identity!
 * If no hosted URL exists and rawUrl is too large to persist inline, mark `isLowResThumb: true`
 * so the UI can warn the user instead of silently sending a blurry thumbnail.
 */
export function buildPersistedReferenceImages(referenceImages = [], imagesList = []) {
    const out = [];
    const seen = new Set();

    const rawRefs = Array.isArray(referenceImages) ? referenceImages : [];
    const rawUrls = Array.isArray(imagesList) ? imagesList : [];

    for (let i = 0; i < Math.max(rawRefs.length, rawUrls.length); i++) {
        const r = rawRefs[i];
        const fallbackUrl = typeof rawUrls[i] === 'string' ? rawUrls[i].trim() : '';
        const rawUrl = String((typeof r === 'string' ? r : r?.url) || fallbackUrl || '').trim();
        const rawThumb = String((typeof r === 'object' && r?.thumbnail) || '').trim();
        const name = String((typeof r === 'object' && r?.name) || deriveRefNameFromUrl(rawUrl, `ref_${i + 1}`));

        // Prefer any hosted http(s) URL over inline data URLs
        const hostedUrl = isHttpUrl(rawUrl)
            ? rawUrl
            : (isHttpUrl(fallbackUrl) ? fallbackUrl : (isHttpUrl(rawThumb) ? rawThumb : ''));

        if (hostedUrl) {
            if (!seen.has(hostedUrl)) {
                seen.add(hostedUrl);
                out.push({ url: hostedUrl, thumbnail: hostedUrl, name });
            }
            continue;
        }

        // No hosted URL available (e.g. Siray/Custom or upload fallback):
        // Keep the full-resolution data URL in IndexedDB (up to 6MB) so Variant & Reuse
        // ALWAYS preserve exact character identity and merged multi-image refs.
        // (Gallery pagination loads only 20 items at a time, so IndexedDB disk storage stays RAM-safe.)
        const MAX_INLINE_REF_CHARS = 6_000_000;
        const safeThumb = isDataUrl(rawThumb) && rawThumb.length > 60_000 ? '' : rawThumb;
        if (rawUrl && (!isDataUrl(rawUrl) || rawUrl.length <= MAX_INLINE_REF_CHARS)) {
            if (!seen.has(rawUrl)) {
                seen.add(rawUrl);
                out.push({ url: rawUrl, thumbnail: safeThumb || rawUrl, name });
            }
        } else if (safeThumb && !seen.has(safeThumb)) {
            seen.add(safeThumb);
            out.push({ url: safeThumb, thumbnail: safeThumb, name, isLowResThumb: true });
        }
    }

    return out;
}

/**
 * Extracts the exact reference images that generated a gallery item.
 * Reads referenceImages first, then falls back to imagesList / images_list.
 */
export function extractExactReferenceImages(item) {
    if (!item || typeof item !== 'object') return [];
    const sources = [];
    if (Array.isArray(item.referenceImages) && item.referenceImages.length > 0) {
        sources.push(...item.referenceImages);
    } else if (Array.isArray(item.imagesList) && item.imagesList.length > 0) {
        sources.push(...item.imagesList);
    } else if (Array.isArray(item.images_list) && item.images_list.length > 0) {
        sources.push(...item.images_list);
    }

    const out = [];
    const seen = new Set();
    for (const s of sources) {
        const entry = normalizeReferenceEntry(s);
        if (entry && entry.url && !seen.has(entry.url)) {
            seen.add(entry.url);
            out.push(entry);
        }
    }
    return out;
}
