/**
 * Unified HTTP & Streamable HTTP (SSE) client.
 * Uses Electron main-process IPC (`window.dreamfield.http`) when available to avoid CORS issues
 * on third-party and custom API endpoints, and falls back to native `fetch()` in browser environments.
 */

import { getMobileCorsProxy } from '../mobileCloudSync.js';

export function hasElectronHttp() {
    return typeof window !== 'undefined' && Boolean(window.dreamfield?.http?.request);
}

function applyCorsProxyIfSet(url) {
    const proxy = getMobileCorsProxy();
    if (!proxy || !/^https?:\/\//i.test(url)) return url;
    if (proxy.includes('{url}')) return proxy.replace('{url}', encodeURIComponent(url));
    return `${proxy.replace(/\/+$/, '')}/${url}`;
}

export async function httpRequest({
    url,
    method = 'GET',
    headers = {},
    body = undefined,
    bodyEncoding = 'utf8',
    signal = undefined,
    timeoutMs = 120_000,
}) {
    if (signal?.aborted) {
        throw new DOMException('Request aborted', 'AbortError');
    }

    if (hasElectronHttp() && !(body instanceof FormData)) {
        const res = await window.dreamfield.http.request({
            url,
            method,
            headers,
            body,
            bodyEncoding,
            timeoutMs,
        });
        return {
            ok: res.ok,
            status: res.status,
            statusText: res.statusText || '',
            headers: res.headers || {},
            text: async () => res.body ?? '',
            json: async () => JSON.parse(res.body || '{}'),
        };
    }

function base64ToUint8Array(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
}

    const fetchOpts = { method, headers };
    if (body !== undefined && body !== null && method !== 'GET' && method !== 'HEAD') {
        if (bodyEncoding === 'base64' && typeof body === 'string') {
            fetchOpts.body = base64ToUint8Array(body);
        } else {
            fetchOpts.body = body;
        }
    }
    if (signal) fetchOpts.signal = signal;

    const resp = await fetch(applyCorsProxyIfSet(url), fetchOpts);
    const respHeaders = {};
    resp.headers.forEach((v, k) => { respHeaders[k.toLowerCase()] = v; });
    const textBody = await resp.text();
    return {
        ok: resp.ok,
        status: resp.status,
        statusText: resp.statusText,
        headers: respHeaders,
        text: async () => textBody,
        json: async () => JSON.parse(textBody || '{}'),
    };
}

export async function httpStream({
    url,
    method = 'POST',
    headers = {},
    body = undefined,
    onChunk = null,
    signal = undefined,
    timeoutMs = 300_000,
}) {
    if (signal?.aborted) {
        throw new DOMException('Request aborted', 'AbortError');
    }

    if (typeof window !== 'undefined' && window.dreamfield?.http?.streamStart) {
        const streamId = `df_stream_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const unsub = window.dreamfield.http.onStreamChunk((evt) => {
            if (evt?.streamId === streamId && onChunk) {
                onChunk(evt.chunk);
            }
        });
        const onAbort = () => {
            window.dreamfield.http.streamAbort(streamId).catch(() => {});
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        try {
            const res = await window.dreamfield.http.streamStart({
                streamId,
                url,
                method,
                headers,
                body,
                timeoutMs,
            });
            return {
                ok: res.ok,
                status: res.status,
                statusText: res.statusText || '',
                headers: res.headers || {},
                body: res.body || '',
            };
        } finally {
            unsub();
            signal?.removeEventListener('abort', onAbort);
        }
    }

    const resp = await fetch(url, { method, headers, body, signal });
    const respHeaders = {};
    resp.headers.forEach((v, k) => { respHeaders[k.toLowerCase()] = v; });

    if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        return {
            ok: false,
            status: resp.status,
            statusText: resp.statusText,
            headers: respHeaders,
            body: errText,
        };
    }

    if (!resp.body) {
        const text = await resp.text();
        if (onChunk && text) onChunk(text);
        return { ok: true, status: resp.status, statusText: resp.statusText, headers: respHeaders, body: text };
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let full = '';
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        full += chunk;
        if (onChunk) onChunk(chunk);
    }
    const tail = decoder.decode();
    if (tail) {
        full += tail;
        if (onChunk) onChunk(tail);
    }
    return { ok: true, status: resp.status, statusText: resp.statusText, headers: respHeaders, body: full };
}

export function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read file as data URL'));
        reader.readAsDataURL(file);
    });
}

export function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
}

export function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}
