/**
 * Live API Account Balance Fetcher, Cost Estimator & Daily Spend Ledger.
 *
 * Queries real-time remaining balances directly from:
 *  - Muapi.ai:     GET https://api.muapi.ai/api/v1/account/balance
 *  - WaveSpeedAI:  GET https://api.wavespeed.ai/api/v3/balance
 *  - Siray.ai:     GET https://api.siray.ai/v1/account/balance
 *
 * Also estimates per-generation / per-batch cost (including per-input-image
 * savings when Smart Auto-Merge collapses N reference images into 1!) and
 * tracks daily estimated spend locally.
 */

import { httpRequest } from './providers/httpClient.js';
import { getProviderApiKey } from './providers/providerStore.js';
import { getProviderMeta } from './providers/index.js';

const BALANCE_CACHE_KEY = 'dreamfield_balance_cache_v1';
const SPEND_LEDGER_KEY = 'dreamfield_spend_ledger_v1';

// Curated fallback estimates (USD) when a model doesn't carry an explicit live price
const FALLBACK_IMAGE_PRICES = [
    { match: /seedream-5\.5/i, base: 0.02, perExtraInput: 0.008 },
    { match: /seedream-5\.0|seedream-4\.5/i, base: 0.03, perExtraInput: 0.006 },
    { match: /seedream/i, base: 0.03, perExtraInput: 0.005 },
    { match: /kling-image-4/i, base: 0.063, perExtraInput: 0.003 },
    { match: /nano-banana-2|nano-banana-pro/i, base: 0.09, perExtraInput: 0.005 },
    { match: /nano-banana/i, base: 0.04, perExtraInput: 0.004 },
    { match: /z-image/i, base: 0.005, perExtraInput: 0 },
    { match: /flux-schnell/i, base: 0.003, perExtraInput: 0 },
    { match: /flux-kontext-max/i, base: 0.08, perExtraInput: 0 },
    { match: /flux/i, base: 0.025, perExtraInput: 0 },
    { match: /gpt-image/i, base: 0.06, perExtraInput: 0.004 },
    { match: /qwen-image/i, base: 0.02, perExtraInput: 0.002 },
    { match: /grok-imagine/i, base: 0.03, perExtraInput: 0 },
];

const FALLBACK_VIDEO_PER_SEC = [
    { match: /seedance-2\.5/i, perSec: 0.26 },
    { match: /seedance-2/i, perSec: 0.14 },
    { match: /seedance/i, perSec: 0.07 },
    { match: /kling-4|kling-v2/i, perSec: 0.15 },
    { match: /happywan|wan-2/i, perSec: 0.06 },
    { match: /veo/i, perSec: 0.25 },
];

export function formatUsd(amount) {
    const n = Number(amount);
    if (!Number.isFinite(n)) return '—';
    if (n === 0) return '$0.00';
    if (Math.abs(n) < 0.01) return `$${n.toFixed(4)}`;
    if (Math.abs(n) < 1) return `$${n.toFixed(3)}`;
    return `$${n.toFixed(2)}`;
}

/**
 * Estimates generation cost & highlights exact cost savings from Auto-Merging multiple input images.
 */
export function estimateGenerationCost({
    provider = 'muapi',
    modelObj = null,
    modelId = '',
    mediaType = 'image',
    batchCount = 1,
    inputImageCount = 0,
    mergedInput = false,
    resolution = '',
    duration = 5,
    audioEnabled = false,
}) {
    if (provider === 'local') {
        return { unitCost: 0, totalCost: 0, savedCost: 0, isEstimate: false, label: 'Free (Local)' };
    }

    const id = String(modelObj?.id || modelId || '');
    const count = Math.max(1, Number(batchCount) || 1);
    const rawInputs = Math.max(0, Number(inputImageCount) || 0);
    const effectiveInputs = mergedInput && rawInputs > 1 ? 1 : rawInputs;

    if (mediaType === 'voice' || mediaType === 'audio') {
        const unitCost = typeof modelObj?.price === 'number'
            ? modelObj.price
            : (/minimax/i.test(id) ? 0.15 : (/elevenlabs/i.test(id) ? 0.05 : (/suno/i.test(id) ? 0.09 : 0.03)));
        const totalCost = Number((unitCost * count).toFixed(4));
        return {
            unitCost,
            totalCost,
            savedCost: 0,
            isEstimate: typeof modelObj?.price !== 'number',
            label: `~${formatUsd(totalCost)}`,
        };
    }

    if (mediaType === 'lipsync') {
        const unitCost = typeof modelObj?.price === 'number'
            ? modelObj.price
            : (/kling-v2/i.test(id) ? 0.50 : (/omnihuman/i.test(id) ? 0.25 : 0.15));
        const totalCost = Number((unitCost * count).toFixed(4));
        return {
            unitCost,
            totalCost,
            savedCost: 0,
            isEstimate: typeof modelObj?.price !== 'number',
            label: `~${formatUsd(totalCost)}`,
        };
    }

    if (mediaType === 'video') {
        const secs = Math.max(1, Number(duration) || 5);
        const match = FALLBACK_VIDEO_PER_SEC.find((r) => r.match.test(id));
        const resMul = /1080p|4k/i.test(String(resolution)) ? 1.45 : (/480p/i.test(String(resolution)) ? 0.6 : 1);
        const audioMul = audioEnabled ? 1.25 : 1;
        const rate = typeof modelObj?.price === 'number' ? modelObj.price / 5 : (match?.perSec ?? 0.10);
        const unitCost = Number((rate * secs * resMul * audioMul).toFixed(4));
        const totalCost = Number((unitCost * count).toFixed(4));
        return {
            unitCost,
            totalCost,
            savedCost: 0,
            isEstimate: typeof modelObj?.price !== 'number',
            label: `~${formatUsd(totalCost)}`,
        };
    }

    // Image cost
    const rule = FALLBACK_IMAGE_PRICES.find((r) => r.match.test(id));
    let base = typeof modelObj?.price === 'number' ? modelObj.price : (rule?.base ?? 0.025);
    const perExtraInput = rule?.perExtraInput ?? (rawInputs > 1 && /i2i|edit/i.test(id) ? 0.004 : 0);

    // Higher resolution multiplier (4k / 8k)
    if (/8k/i.test(String(resolution))) base *= 2.4;
    else if (/4k/i.test(String(resolution))) base *= 1.5;

    const unitWithoutMerge = base + perExtraInput * rawInputs;
    const unitWithMerge = base + perExtraInput * effectiveInputs;
    const totalCost = Number((unitWithMerge * count).toFixed(4));
    const savedCost = mergedInput && rawInputs > 1
        ? Number(Math.max(0, (unitWithoutMerge - unitWithMerge) * count).toFixed(4))
        : 0;

    return {
        unitCost: Number(unitWithMerge.toFixed(4)),
        totalCost,
        savedCost,
        isEstimate: typeof modelObj?.price !== 'number',
        label: `~${formatUsd(totalCost)}`,
    };
}

/**
 * Returns formatted balance info for a specific provider from the cached snapshot.
 */
export function getProviderBalanceDisplay(providerId, snapshot = null) {
    if (providerId === 'local') {
        return { configured: true, ok: true, label: 'Free (Local)', balance: null };
    }
    const snap = snapshot || getCachedBalances();
    const entry = snap?.providers?.find((p) => p.provider === providerId);
    if (!entry) {
        const hasKey = Boolean(getProviderApiKey(providerId));
        return { configured: hasKey, ok: false, label: hasKey ? 'Check bal' : 'No key', balance: null };
    }
    if (!entry.configured) {
        return { configured: false, ok: false, label: 'No key', balance: null };
    }
    if (entry.ok) {
        return { configured: true, ok: true, label: entry.unitLabel, balance: entry.balance, bonus: entry.bonus || 0 };
    }
    return { configured: true, ok: false, label: 'Bal N/A', balance: null, error: entry.error };
}

// ── Daily Spend Ledger ────────────────────────────────────────────────────────
function getTodayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function readLedger() {
    if (typeof localStorage === 'undefined') return {};
    try {
        return JSON.parse(localStorage.getItem(SPEND_LEDGER_KEY) || '{}') || {};
    } catch (_) {
        return {};
    }
}

export function recordEstimatedSpend(provider, amountUsd) {
    const amt = Number(amountUsd);
    if (!Number.isFinite(amt) || amt <= 0) return;
    const ledger = readLedger();
    const today = getTodayKey();
    if (!ledger[today]) ledger[today] = { total: 0, count: 0, byProvider: {} };
    ledger[today].total = Number((ledger[today].total + amt).toFixed(4));
    ledger[today].count += 1;
    ledger[today].byProvider[provider] = Number(((ledger[today].byProvider[provider] || 0) + amt).toFixed(4));

    // Keep last 30 days
    const keys = Object.keys(ledger).sort();
    while (keys.length > 30) {
        delete ledger[keys.shift()];
    }
    if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SPEND_LEDGER_KEY, JSON.stringify(ledger));
    }
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('dreamfield:spend-updated', { detail: ledger[today] }));
    }
}

export function getTodaySpend() {
    const ledger = readLedger();
    return ledger[getTodayKey()] || { total: 0, count: 0, byProvider: {} };
}

// ── Live Balance Fetchers ─────────────────────────────────────────────────────
function parseNumber(val) {
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
}

export async function fetchProviderBalance(providerId) {
    const key = getProviderApiKey(providerId);
    const meta = getProviderMeta(providerId);
    if (!key) {
        return { provider: providerId, name: meta.name, color: meta.color, configured: false, ok: false, balance: null };
    }

    try {
        if (providerId === 'wavespeed') {
            const resp = await httpRequest({
                url: 'https://api.wavespeed.ai/api/v3/balance',
                method: 'GET',
                headers: { Authorization: `Bearer ${key}` },
                timeoutMs: 15_000,
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok) throw new Error(data?.message || data?.error || `HTTP ${resp.status}`);
            const bal = parseNumber(data?.data?.balance ?? data?.balance);
            return {
                provider: 'wavespeed',
                name: 'WaveSpeedAI',
                color: meta.color,
                configured: true,
                ok: bal !== null,
                balance: bal,
                currency: 'USD',
                unitLabel: bal !== null ? formatUsd(bal) : 'N/A',
            };
        }

        if (providerId === 'siray') {
            const resp = await httpRequest({
                url: 'https://api.siray.ai/v1/account/balance',
                method: 'GET',
                headers: { Authorization: `Bearer ${key}` },
                timeoutMs: 15_000,
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok) throw new Error(data?.message || data?.error?.message || `HTTP ${resp.status}`);
            const d = data?.data || data;
            const bal = parseNumber(d?.available_balance ?? d?.balance);
            const coupon = parseNumber(d?.coupon_balance) || 0;
            return {
                provider: 'siray',
                name: 'Siray.ai',
                color: meta.color,
                configured: true,
                ok: bal !== null,
                balance: bal,
                bonus: coupon,
                currency: 'USD',
                unitLabel: bal !== null ? formatUsd(bal) : 'N/A',
            };
        }

        if (providerId === 'muapi') {
            const resp = await httpRequest({
                url: 'https://api.muapi.ai/api/v1/account/balance',
                method: 'GET',
                headers: { 'x-api-key': key, Authorization: `Bearer ${key}` },
                timeoutMs: 15_000,
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok) throw new Error(data?.detail || data?.error?.message || `HTTP ${resp.status}`);
            const bal = parseNumber(data?.balance ?? data?.data?.balance);
            const currency = String(data?.currency || 'USD').toUpperCase();
            return {
                provider: 'muapi',
                name: 'Muapi.ai',
                color: meta.color,
                configured: true,
                ok: bal !== null,
                balance: bal,
                currency,
                unitLabel: bal !== null ? (currency === 'USD' ? formatUsd(bal) : `${bal} ${currency}`) : 'N/A',
            };
        }
    } catch (err) {
        return {
            provider: providerId,
            name: meta.name,
            color: meta.color,
            configured: true,
            ok: false,
            balance: null,
            error: err.message,
        };
    }

    return { provider: providerId, name: meta.name, color: meta.color, configured: true, ok: false, balance: null };
}

export function getCachedBalances() {
    if (typeof localStorage === 'undefined') return null;
    try {
        return JSON.parse(localStorage.getItem(BALANCE_CACHE_KEY) || 'null');
    } catch (_) {
        return null;
    }
}

export async function fetchAllConfiguredBalances() {
    const ids = ['muapi', 'wavespeed', 'siray'];
    const results = await Promise.all(ids.map((id) => fetchProviderBalance(id)));
    const configured = results.filter((r) => r.configured);
    const usdSum = configured
        .filter((r) => r.ok && typeof r.balance === 'number' && (!r.currency || r.currency === 'USD'))
        .reduce((sum, r) => sum + r.balance, 0);

    const snapshot = {
        providers: results,
        configuredCount: configured.length,
        totalUsd: configured.some((r) => r.ok) ? Number(usdSum.toFixed(4)) : null,
        updatedAt: Date.now(),
    };

    if (typeof localStorage !== 'undefined') {
        localStorage.setItem(BALANCE_CACHE_KEY, JSON.stringify(snapshot));
    }
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('dreamfield:balances-updated', { detail: snapshot }));
    }
    return snapshot;
}
