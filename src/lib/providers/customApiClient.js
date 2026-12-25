import { httpRequest, httpStream, fileToDataUrl, sleep } from './httpClient.js';
import { getCustomProviders, saveCustomProvider } from './providerStore.js';

/**
 * Builds auth + custom headers for a user-defined API provider.
 */
export function buildCustomHeaders(provider) {
    const headers = {
        'Content-Type': 'application/json',
        ...(provider.extraHeaders || {}),
    };
    if (provider.apiKey) {
        if (provider.authType === 'key') {
            headers['Authorization'] = `Key ${provider.apiKey}`;
        } else if (provider.authType === 'x-api-key') {
            headers['x-api-key'] = provider.apiKey;
        } else if (provider.authType === 'custom' && provider.authHeaderName) {
            headers[provider.authHeaderName] = provider.apiKey;
        } else if (provider.authType !== 'none') {
            headers['Authorization'] = `Bearer ${provider.apiKey}`;
        }
    }
    return headers;
}

/**
 * Extracts image URLs or base64 data URLs from OpenAI Images API, OpenAI Chat Completions,
 * OpenRouter/Gemini multimodal responses, or SSE text payloads.
 */
export function extractImagesFromTextOrJson(raw) {
    const urls = [];
    const seen = new Set();
    const push = (u) => {
        if (!u || typeof u !== 'string') return;
        const clean = u.trim().replace(/[),.;"']+$/, '');
        if (!clean || seen.has(clean)) return;
        seen.add(clean);
        urls.push(clean);
    };

    const scanObject = (obj) => {
        if (!obj || typeof obj !== 'object') return;
        if (Array.isArray(obj)) {
            obj.forEach(scanObject);
            return;
        }
        if (typeof obj.b64_json === 'string' && obj.b64_json.length > 20) {
            push(`data:image/png;base64,${obj.b64_json}`);
        }
        if (typeof obj.url === 'string' && (/^https?:\/\//i.test(obj.url) || obj.url.startsWith('data:image/'))) {
            push(obj.url);
        }
        if (obj.image_url?.url) push(obj.image_url.url);
        if (typeof obj.image_url === 'string') push(obj.image_url);
        if (Array.isArray(obj.images)) obj.images.forEach((img) => {
            if (typeof img === 'string') push(img);
            else scanObject(img);
        });
        if (Array.isArray(obj.outputs)) obj.outputs.forEach((o) => {
            if (typeof o === 'string') push(o);
            else scanObject(o);
        });
        if (Array.isArray(obj.data)) obj.data.forEach(scanObject);
        if (Array.isArray(obj.choices)) obj.choices.forEach(scanObject);
        if (obj.message) scanObject(obj.message);
        if (obj.delta) scanObject(obj.delta);
        if (Array.isArray(obj.content)) obj.content.forEach(scanObject);
        if (typeof obj.content === 'string') scanText(obj.content);
    };

    const scanText = (text) => {
        if (!text || typeof text !== 'string') return;
        // Markdown images: ![alt](url)
        const mdRe = /!\[[^\]]*\]\((data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+|https?:\/\/[^)\s]+)\)/g;
        let m;
        while ((m = mdRe.exec(text)) !== null) push(m[1]);

        // Inline data:image URLs
        const dataRe = /(data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]{40,})/g;
        while ((m = dataRe.exec(text)) !== null) push(m[1]);

        // Direct image URLs
        const urlRe = /(https?:\/\/[^\s"'<>()]+\.(?:png|jpe?g|webp|gif|avif)(?:\?[^\s"'<>()]*)?)/gi;
        while ((m = urlRe.exec(text)) !== null) push(m[1]);

        // Signed / CDN URLs without extension (if markdown or JSON didn't already catch them)
        if (urls.length === 0) {
            const anyUrlRe = /(https?:\/\/[^\s"'<>()]+)/gi;
            while ((m = anyUrlRe.exec(text)) !== null) push(m[1]);
        }
    };

    if (typeof raw === 'object' && raw !== null) {
        scanObject(raw);
    } else if (typeof raw === 'string') {
        const trimmed = raw.trim();
        // Check SSE stream lines (`data: {...}`)
        if (trimmed.includes('data:')) {
            let combinedText = '';
            const lines = trimmed.split(/\r?\n/);
            for (const line of lines) {
                const l = line.trim();
                if (!l.startsWith('data:')) continue;
                const payload = l.slice(5).trim();
                if (!payload || payload === '[DONE]') continue;
                try {
                    const parsed = JSON.parse(payload);
                    scanObject(parsed);
                    const deltaContent = parsed?.choices?.[0]?.delta?.content;
                    if (typeof deltaContent === 'string') combinedText += deltaContent;
                    const msgContent = parsed?.choices?.[0]?.message?.content;
                    if (typeof msgContent === 'string') combinedText += msgContent;
                } catch (_) {
                    combinedText += payload;
                }
            }
            if (combinedText) scanText(combinedText);
        } else {
            try {
                const parsed = JSON.parse(trimmed);
                scanObject(parsed);
            } catch (_) {
                scanText(trimmed);
            }
        }
    }

    return urls;
}

function mapAspectRatioToOpenAISize(ar) {
    const map = {
        '1:1': '1024x1024',
        '16:9': '1536x1024',
        '3:2': '1536x1024',
        '4:3': '1536x1024',
        '9:16': '1024x1536',
        '2:3': '1024x1536',
        '3:4': '1024x1536',
    };
    return map[ar] || '1024x1024';
}

const VIDEO_MODEL_HINT_RE = /\b(video|t2v|i2v|ref2v|v2v|veo|kling|sora|runway|luma|pika|hailuo|wan|seedance|vidu|pixverse|ltx|cogvideo|hunyuan-video|mochi|gen-3|gen-4|minimax-video|minimax-h3|happywan|magi-2)\b/i;
const AUDIO_MODEL_HINT_RE = /\b(audio|tts|speech|music|suno|voice|mmaudio|elevenlabs)\b/i;
const LIPSYNC_MODEL_HINT_RE = /\b(lipsync|lip-sync|avatar|omnihuman|infinitetalk|latentsync|sync-lipsync)\b/i;

/**
 * Extracts a model array from varied provider /models JSON responses:
 * - top-level array `[...]`
 * - `{ data: [...] }` (OpenAI / WaveSpeed / Siray)
 * - `{ models: [...] }` (Kinovi / Muapi / Gemini)
 * - `{ items | results | list: [...] }`
 * - nested `{ data: { models | items | list | data: [...] } }`
 */
export function extractModelsListFromResponse(body) {
    if (!body) return [];
    if (Array.isArray(body)) return body;
    if (typeof body !== 'object') return [];

    const directCandidates = [body.data, body.models, body.items, body.results, body.list];
    for (const c of directCandidates) {
        if (Array.isArray(c)) return c;
    }
    if (body.data && typeof body.data === 'object') {
        const nested = [body.data.models, body.data.items, body.data.list, body.data.data, body.data.results];
        for (const c of nested) {
            if (Array.isArray(c)) return c;
        }
    }
    return [];
}

/**
 * Normalizes a single model entry from any custom API (OpenAI, Kinovi, Muapi-style, etc.).
 * Handles `id`, `modelId`, `model_id`, `label`, `mediaType`, `category`, and infers video/image/audio modes.
 */
export function normalizeCustomModelEntry(m) {
    if (typeof m === 'string') {
        const id = m.trim();
        if (!id) return null;
        return normalizeCustomModelEntry({ id, name: id });
    }
    if (!m || typeof m !== 'object') return null;

    const id = String(m.id || m.endpoint_id || m.modelId || m.model_id || m.slug || m.key || m.name || '').trim();
    if (!id) return null;

    const name = String(m.label || m.metadata?.display_name || m.displayName || m.display_name || m.title || m.name || id).trim();
    const rawMediaType = String(m.mediaType || m.media_type || m.modality || m.type || '').toLowerCase();
    const category = String(m.category || m.metadata?.category || '').toLowerCase();
    const hintText = `${id} ${name} ${category}`;

    let mediaType = 'image';
    if (rawMediaType.includes('video') || category.includes('video') || (!rawMediaType && VIDEO_MODEL_HINT_RE.test(hintText))) {
        mediaType = 'video';
    } else if (rawMediaType.includes('lipsync') || LIPSYNC_MODEL_HINT_RE.test(hintText)) {
        mediaType = 'lipsync';
    } else if (rawMediaType.includes('audio') || rawMediaType.includes('voice') || category.includes('audio') || (!rawMediaType && AUDIO_MODEL_HINT_RE.test(hintText))) {
        mediaType = 'audio';
    } else if (rawMediaType.includes('image') || category.includes('image')) {
        mediaType = 'image';
    }

    let mode = m.mode || '';
    if (!mode) {
        if (mediaType === 'video') {
            if (/ref2v|reference|omni|multi/i.test(hintText)) mode = 'ref2v';
            else if (/i2v|image-to-video|img2vid|extend|animate/i.test(hintText)) mode = 'i2v';
            else mode = 't2v';
        } else if (mediaType === 'lipsync') {
            mode = 'lipsync';
        } else if (mediaType === 'audio') {
            mode = 'voice';
        } else {
            mode = /edit|i2i|image-to-image|img2img|inpaint|upscale/i.test(hintText) ? 'i2i' : 't2i';
        }
    }

    const supportsMultiRef = mediaType === 'video' && (/ref2v|reference|omni|seedance|wan-?3|wan3/i.test(hintText));
    const supportsAudio = mediaType === 'video' && (/seedance|veo|kling|wan|minimax|vidu|sora|audio|sound/i.test(hintText));

    return {
        id,
        name,
        mediaType,
        mode,
        category: m.category || undefined,
        supportsAudio,
        supportsMultiRef,
        ...(typeof m.price === 'number' ? { price: m.price } : {}),
        ...(typeof m.credits === 'number' ? { credits: m.credits } : {}),
    };
}

/**
 * Extracts video URLs (.mp4/.webm/.mov or explicit video_url/resultUrls/resultJson) from custom API responses.
 */
export function extractVideosFromTextOrJson(raw) {
    const urls = [];
    const seen = new Set();
    const push = (u) => {
        if (!u || typeof u !== 'string') return;
        const clean = u.trim().replace(/[),.;"']+$/, '');
        if (!clean || seen.has(clean)) return;
        seen.add(clean);
        urls.push(clean);
    };

    const scanObject = (obj) => {
        if (!obj || typeof obj !== 'object') return;
        if (Array.isArray(obj)) {
            obj.forEach(scanObject);
            return;
        }
        if (typeof obj.resultJson === 'string' && obj.resultJson.trim()) {
            try { scanObject(JSON.parse(obj.resultJson)); } catch (_) { scanText(obj.resultJson); }
        }
        for (const key of ['video_url', 'videoUrl', 'url', 'download_url']) {
            if (typeof obj[key] === 'string' && /^https?:\/\//i.test(obj[key])) push(obj[key]);
        }
        if (obj.video?.url) push(obj.video.url);
        for (const arrKey of ['resultUrls', 'videos', 'outputs', 'data', 'choices', 'content']) {
            if (Array.isArray(obj[arrKey])) {
                obj[arrKey].forEach((item) => {
                    if (typeof item === 'string' && /^https?:\/\//i.test(item)) push(item);
                    else scanObject(item);
                });
            }
        }
        if (obj.message) scanObject(obj.message);
        if (obj.delta) scanObject(obj.delta);
        if (typeof obj.content === 'string') scanText(obj.content);
    };

    const scanText = (text) => {
        if (!text || typeof text !== 'string') return;
        const vidRe = /(https?:\/\/[^\s"'<>()]+\.(?:mp4|webm|mov|m4v)(?:\?[^\s"'<>()]*)?)/gi;
        let m;
        while ((m = vidRe.exec(text)) !== null) push(m[1]);
        if (urls.length === 0) {
            const anyUrlRe = /(https?:\/\/[^\s"'<>()]+)/gi;
            while ((m = anyUrlRe.exec(text)) !== null) push(m[1]);
        }
    };

    if (typeof raw === 'object' && raw !== null) {
        scanObject(raw);
    } else if (typeof raw === 'string') {
        const trimmed = raw.trim();
        try {
            scanObject(JSON.parse(trimmed));
        } catch (_) {
            scanText(trimmed);
        }
    }
    return urls;
}

function isFalBaseUrl(baseUrl) {
    return /^https?:\/\/[^/]*fal\.(run|ai)(\/|$)/i.test(String(baseUrl || '').trim());
}

function buildModelSyncCandidateUrls(baseUrl) {
    const clean = String(baseUrl || '').replace(/\/+$/, '');
    const candidates = [];
    if (isFalBaseUrl(clean)) {
        candidates.push('https://api.fal.ai/v1/models');
    }
    candidates.push(`${clean}/models`);
    if (!/\/v\d+$/i.test(clean)) {
        candidates.push(`${clean}/v1/models`, `${clean}/api/v1/models`);
    }
    return [...new Set(candidates)];
}

export async function syncCustomProviderModels(providerId) {
    const provider = getCustomProviders().find((p) => p.id === providerId);
    if (!provider) throw new Error('Custom provider not found.');
    if (!provider.baseUrl) throw new Error('Base URL is required.');

    const headers = buildCustomHeaders(provider);
    const candidates = buildModelSyncCandidateUrls(provider.baseUrl);
    let lastError = null;
    let collected = [];

    for (const baseEndpoint of candidates) {
        try {
            const isFalModels = /api\.fal\.ai\/v1\/models/i.test(baseEndpoint);
            const limit = isFalModels ? 100 : 200;
            let offset = 0;
            let cursor = '';
            let pageModels = [];
            let endpointOk = false;

            for (let page = 0; page < 5; page++) {
                let reqUrl = `${baseEndpoint}?limit=${limit}`;
                if (cursor) reqUrl += `&cursor=${encodeURIComponent(cursor)}`;
                else if (!isFalModels) reqUrl += `&offset=${offset}`;

                let resp = await httpRequest({ url: reqUrl, method: 'GET', headers, timeoutMs: 30_000 });
                // Some strict OpenAI-compatible servers reject query params on /models; retry bare URL once
                if (!resp.ok && page === 0 && (resp.status === 400 || resp.status === 422)) {
                    resp = await httpRequest({ url: baseEndpoint, method: 'GET', headers, timeoutMs: 30_000 });
                }
                const body = await resp.json().catch(() => ({}));
                if (!resp.ok) {
                    lastError = new Error(body?.error?.message || body?.message || `Failed fetching ${baseEndpoint} (HTTP ${resp.status})`);
                    break;
                }
                endpointOk = true;
                const rawList = extractModelsListFromResponse(body);
                const normalized = rawList.map(normalizeCustomModelEntry).filter(Boolean);
                pageModels.push(...normalized);

                const nextCursor = body?.next_cursor || body?.nextCursor || '';
                const hasMore = Boolean(body?.hasMore || body?.has_more || nextCursor) && rawList.length > 0;
                if (!hasMore) break;
                if (nextCursor) cursor = String(nextCursor);
                else offset += rawList.length;
            }

            if (endpointOk && pageModels.length > 0) {
                collected = pageModels;
                break;
            }
        } catch (err) {
            lastError = err;
        }
    }

    if (collected.length === 0 && lastError) {
        throw lastError;
    }

    // Deduplicate by id while preserving any manually-added models not returned by /models
    const byId = new Map();
    for (const m of collected) {
        if (!byId.has(m.id)) byId.set(m.id, m);
    }
    if (Array.isArray(provider.models)) {
        for (const existing of provider.models) {
            const norm = normalizeCustomModelEntry(existing);
            if (norm && !byId.has(norm.id)) {
                byId.set(norm.id, norm);
            }
        }
    }
    const mergedModels = Array.from(byId.values());

    if (collected.length > 0) {
        saveCustomProvider({ ...provider, models: mergedModels });
    }
    return collected;
}

export async function testCustomProvider(provider) {
    const baseUrl = String(provider.baseUrl || '').replace(/\/+$/, '');
    if (!baseUrl) throw new Error('Enter a Base URL first.');
    const headers = buildCustomHeaders(provider);
    const candidates = buildModelSyncCandidateUrls(baseUrl);
    let lastError = null;

    for (const endpoint of candidates) {
        try {
            const resp = await httpRequest({
                url: endpoint,
                method: 'GET',
                headers,
                timeoutMs: 15_000,
            });
            const text = await resp.text();
            if (!resp.ok) {
                lastError = new Error(`HTTP ${resp.status}: ${text.slice(0, 160)}`);
                continue;
            }
            let count = 0;
            try {
                const json = JSON.parse(text);
                count = extractModelsListFromResponse(json).length;
            } catch (_) { /* ok */ }
            return { ok: true, status: resp.status, modelCount: count };
        } catch (err) {
            lastError = err;
        }
    }
    throw lastError || new Error('Failed to reach /models endpoint.');
}

export async function uploadCustomFile(file) {
    return fileToDataUrl(file);
}

export async function generateCustomImage(providerId, params) {
    const provider = getCustomProviders().find((p) => p.id === providerId);
    if (!provider) throw new Error(`Custom provider "${providerId}" not found.`);
    if (!provider.baseUrl) throw new Error(`Custom provider "${provider.name}" has no Base URL.`);

    const baseUrl = provider.baseUrl.replace(/\/+$/, '');
    const headers = buildCustomHeaders(provider);
    const images = params.images_list?.length ? params.images_list : (params.image_url ? [params.image_url] : []);

    // ── Protocol 1: OpenAI Chat Completions (Streamable HTTP / SSE) ───────────
    if (provider.protocol === 'openai-chat-stream') {
        const url = `${baseUrl}${provider.submitPath || '/chat/completions'}`;
        const userContent = [];
        if (params.prompt) {
            userContent.push({ type: 'text', text: params.prompt });
        }
        images.forEach((imgUrl) => {
            userContent.push({ type: 'image_url', image_url: { url: imgUrl } });
        });

        const payload = {
            model: params.model,
            stream: true,
            messages: [
                {
                    role: 'user',
                    content: images.length > 0 ? userContent : (params.prompt || ''),
                },
            ],
            ...(provider.extraBody || {}),
        };

        params.onProgress?.({ status: 'streaming', message: 'Connecting Streamable HTTP...' });
        let streamedChars = 0;
        const res = await httpStream({
            url,
            method: 'POST',
            headers: {
                ...headers,
                Accept: 'text/event-stream, application/json',
            },
            body: JSON.stringify(payload),
            signal: params.signal,
            onChunk: (chunk) => {
                streamedChars += chunk.length;
                params.onProgress?.({
                    status: 'streaming',
                    message: `Streaming (${(streamedChars / 1024).toFixed(1)} KB)...`,
                });
            },
        });

        if (!res.ok) {
            throw new Error(`Custom Streamable HTTP error (${res.status}): ${String(res.body).slice(0, 200)}`);
        }

        const extracted = extractImagesFromTextOrJson(res.body);
        if (!extracted.length) {
            throw new Error(`No image found in stream response. Preview: ${String(res.body).slice(0, 180)}`);
        }
        return {
            id: `custom_${Date.now().toString(36)}`,
            url: extracted[0],
            outputs: extracted,
        };
    }

    // ── Protocol 2: Generic Async Submit + Poll ───────────────────────────────
    if (provider.protocol === 'async-poll') {
        const submitPath = (provider.submitPath || '/{model}').replace('{model}', params.model);
        const submitUrl = submitPath.startsWith('http') ? submitPath : `${baseUrl}${submitPath.startsWith('/') ? '' : '/'}${submitPath}`;

        const payload = {
            model: params.model,
            prompt: params.prompt || '',
            enable_safety_checker: Boolean(params.enable_safety_checker),
            ...(params.aspect_ratio ? { aspect_ratio: params.aspect_ratio } : {}),
            ...(params.resolution ? { resolution: params.resolution } : {}),
            ...(params.negative_prompt ? { negative_prompt: params.negative_prompt } : {}),
            ...(images.length > 0 ? { images, image_url: images[0], image: images[0] } : {}),
            ...(provider.extraBody || {}),
        };

        params.onProgress?.({ status: 'submitting' });
        const resp = await httpRequest({
            url: submitUrl,
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            signal: params.signal,
        });
        const text = await resp.text();
        if (!resp.ok) throw new Error(`Custom API error (${resp.status}): ${text.slice(0, 200)}`);

        const parsed = (() => { try { return JSON.parse(text || '{}'); } catch (_) { return {}; } })();
        const data = parsed.data || parsed;
        const statusUrl = typeof data.status_url === 'string' && /^https?:\/\//i.test(data.status_url) ? data.status_url : '';
        const responseUrl = typeof data.response_url === 'string' && /^https?:\/\//i.test(data.response_url) ? data.response_url : '';
        const taskId = data.taskId || data.task_id || data.request_id || data.id;

        // If this is NOT a queue receipt (e.g. synchronous response with images), return immediately
        if (!statusUrl && !responseUrl) {
            const immediate = extractImagesFromTextOrJson(text);
            if (immediate.length > 0) {
                return { id: `custom_${Date.now().toString(36)}`, url: immediate[0], outputs: immediate };
            }
        }
        if (!taskId && !statusUrl) throw new Error('Custom async API returned neither images nor a task ID.');

        const pollTemplate = provider.pollPath || '/predictions/{id}/result';
        const pollPath = pollTemplate
            .replace('{id}', encodeURIComponent(taskId || ''))
            .replace('{task_id}', encodeURIComponent(taskId || ''))
            .replace('{taskId}', encodeURIComponent(taskId || ''));
        const pollUrl = statusUrl || (pollPath.startsWith('http') ? pollPath : `${baseUrl}${pollPath.startsWith('/') ? '' : '/'}${pollPath}`);

        for (let i = 0; i < 200; i++) {
            await sleep(2500, params.signal);
            const pollResp = await httpRequest({ url: pollUrl, method: 'GET', headers, signal: params.signal });
            const pollText = await pollResp.text();
            if (!pollResp.ok) throw new Error(`Custom poll error (${pollResp.status}): ${pollText.slice(0, 180)}`);
            const pollJson = JSON.parse(pollText || '{}');
            const pData = pollJson.data || pollJson;
            const st = String(pData.status || pData.state || '').toLowerCase();
            params.onProgress?.({ status: st || 'processing' });
            if (['completed', 'succeeded', 'success'].includes(st)) {
                let resultPayload = pData;
                const finalRespUrl = (typeof pData.response_url === 'string' && /^https?:\/\//i.test(pData.response_url))
                    ? pData.response_url
                    : responseUrl;
                if (finalRespUrl) {
                    const resResp = await httpRequest({ url: finalRespUrl, method: 'GET', headers, signal: params.signal });
                    const resText = await resResp.text();
                    if (!resResp.ok) throw new Error(`Custom result fetch error (${resResp.status}): ${resText.slice(0, 180)}`);
                    resultPayload = (() => { try { return JSON.parse(resText || '{}'); } catch (_) { return resText; } })();
                }
                const imgs = extractImagesFromTextOrJson(resultPayload);
                if (!imgs.length) throw new Error('Custom async task completed with no image URL.');
                return { id: taskId || `custom_${Date.now().toString(36)}`, url: imgs[0], outputs: imgs };
            }
            if (['failed', 'fail', 'failure', 'error', 'cancelled'].includes(st)) {
                throw new Error(pData.failMsg || pData.error || pData.message || `Custom task ${st}`);
            }
        }
        throw new Error('Custom async task timed out.');
    }

    // ── Protocol 3 (Default): OpenAI Images API (/images/generations) ─────────
    const endpointPath = provider.submitPath || '/images/generations';
    const url = `${baseUrl}${endpointPath.startsWith('/') ? '' : '/'}${endpointPath}`;
    const payload = {
        model: params.model,
        prompt: params.prompt || '',
        size: params.width && params.height ? `${params.width}x${params.height}` : mapAspectRatioToOpenAISize(params.aspect_ratio),
        n: 1,
        ...(params.resolution ? { quality: params.resolution } : {}),
        ...(images.length > 0 ? { image: images[0], images } : {}),
        ...(provider.extraBody || {}),
    };

    params.onProgress?.({ status: 'generating' });
    const resp = await httpRequest({
        url,
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: params.signal,
        timeoutMs: 180_000,
    });
    const text = await resp.text();
    if (!resp.ok) {
        throw new Error(`Custom OpenAI Images API error (${resp.status}): ${text.slice(0, 200)}`);
    }
    const extracted = extractImagesFromTextOrJson(text);
    if (!extracted.length) {
        throw new Error(`No image returned by ${provider.name}.`);
    }
    return {
        id: `custom_${Date.now().toString(36)}`,
        url: extracted[0],
        outputs: extracted,
    };
}

export async function generateCustomVideo(providerId, params) {
    const provider = getCustomProviders().find((p) => p.id === providerId);
    if (!provider) throw new Error(`Custom provider "${providerId}" not found.`);
    if (!provider.baseUrl) throw new Error(`Custom provider "${provider.name}" has no Base URL.`);

    const baseUrl = provider.baseUrl.replace(/\/+$/, '');
    const headers = buildCustomHeaders(provider);
    const images = Array.isArray(params.images_list) && params.images_list.length
        ? params.images_list.filter(Boolean)
        : (params.image_url ? [params.image_url] : []);
    const videos = Array.isArray(params.videos_list) ? params.videos_list.filter(Boolean) : [];
    const audios = Array.isArray(params.audios_list) ? params.audios_list.filter(Boolean) : [];
    const isFalStyle = isFalBaseUrl(baseUrl) || provider.authType === 'key';
    const isKinoviStyle = !isFalStyle && (/kinovi/i.test(`${provider.name || ''} ${baseUrl}`) || /createTask/i.test(provider.submitPath || ''));

    // Build payload compatible with fal.ai (/{model}), Kinovi (/jobs/createTask), generic async-poll, or /videos/generations
    const submitPath = provider.submitPath
        ? provider.submitPath.replace('{model}', params.model)
        : (isFalStyle
            ? `/${params.model}`
            : (isKinoviStyle ? '/jobs/createTask' : (provider.protocol === 'async-poll' ? `/${params.model}` : '/videos/generations')));
    const submitUrl = submitPath.startsWith('http') ? submitPath : `${baseUrl}${submitPath.startsWith('/') ? '' : '/'}${submitPath}`;

    const inputFields = {
        prompt: params.prompt || '',
        ...(params.aspect_ratio ? { aspect_ratio: params.aspect_ratio } : {}),
        ...(params.duration ? { duration: isFalStyle ? String(Number(params.duration)) : Number(params.duration) } : {}),
        ...(params.resolution ? { resolution: params.resolution } : {}),
        ...(typeof (params.enable_audio ?? params.generate_audio) === 'boolean'
            ? { generate_audio: Boolean(params.enable_audio ?? params.generate_audio), enable_audio: Boolean(params.enable_audio ?? params.generate_audio) }
            : {}),
        ...(images.length > 0 ? { imageUrls: images, image_urls: images, images, image_url: images[0], image: images[0] } : {}),
        ...(params.last_image ? { last_image: params.last_image, tail_image_url: params.last_image } : {}),
        ...(videos.length > 0 ? { videoUrls: videos, video_url: videos[0], videos } : {}),
        ...(audios.length > 0 ? { audioUrls: audios, audio_url: audios[0], audios } : {}),
    };

    const payload = isKinoviStyle
        ? { model: params.model, input: inputFields, ...(provider.extraBody || {}) }
        : (isFalStyle
            ? { ...inputFields, ...(provider.extraBody || {}) }
            : { model: params.model, ...inputFields, enable_safety_checker: Boolean(params.enable_safety_checker), ...(provider.extraBody || {}) });

    params.onProgress?.({ status: 'submitting' });
    const resp = await httpRequest({
        url: submitUrl,
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: params.signal,
        timeoutMs: 180_000,
    });
    const text = await resp.text();
    if (!resp.ok) throw new Error(`Custom Video API error (${resp.status}): ${text.slice(0, 220)}`);

    const parsed = (() => { try { return JSON.parse(text || '{}'); } catch (_) { return {}; } })();
    const data = parsed.data || parsed;
    const statusUrl = typeof data.status_url === 'string' && /^https?:\/\//i.test(data.status_url) ? data.status_url : '';
    const responseUrl = typeof data.response_url === 'string' && /^https?:\/\//i.test(data.response_url) ? data.response_url : '';
    const taskId = data.taskId || data.task_id || data.request_id || data.id;

    if (!statusUrl && !responseUrl) {
        const immediate = extractVideosFromTextOrJson(text);
        if (immediate.length > 0) {
            return { id: `custom_vid_${Date.now().toString(36)}`, url: immediate[0], outputs: immediate };
        }
    }
    if (!taskId && !statusUrl) {
        throw new Error(`No video URL or task ID returned by ${provider.name}.`);
    }

    const pollTemplate = provider.pollPath || (isKinoviStyle ? '/jobs/recordInfo?taskId={id}' : '/predictions/{id}/result');
    const pollPath = pollTemplate
        .replace('{id}', encodeURIComponent(taskId || ''))
        .replace('{task_id}', encodeURIComponent(taskId || ''))
        .replace('{taskId}', encodeURIComponent(taskId || ''));
    const pollUrl = statusUrl || (pollPath.startsWith('http') ? pollPath : `${baseUrl}${pollPath.startsWith('/') ? '' : '/'}${pollPath}`);

    for (let i = 0; i < 240; i++) {
        await sleep(2500, params.signal);
        const pollResp = await httpRequest({ url: pollUrl, method: 'GET', headers, signal: params.signal });
        const pollText = await pollResp.text();
        if (!pollResp.ok) throw new Error(`Custom video poll error (${pollResp.status}): ${pollText.slice(0, 180)}`);
        const pollJson = JSON.parse(pollText || '{}');
        const pData = pollJson.data || pollJson;
        const st = String(pData.status || pData.state || '').toLowerCase();
        params.onProgress?.({ status: st || 'processing' });
        if (['completed', 'succeeded', 'success'].includes(st)) {
            let resultPayload = pData;
            const finalRespUrl = (typeof pData.response_url === 'string' && /^https?:\/\//i.test(pData.response_url))
                ? pData.response_url
                : responseUrl;
            if (finalRespUrl) {
                const resResp = await httpRequest({ url: finalRespUrl, method: 'GET', headers, signal: params.signal });
                const resText = await resResp.text();
                if (!resResp.ok) throw new Error(`Custom video result fetch error (${resResp.status}): ${resText.slice(0, 180)}`);
                resultPayload = (() => { try { return JSON.parse(resText || '{}'); } catch (_) { return resText; } })();
            }
            const vids = extractVideosFromTextOrJson(resultPayload);
            if (!vids.length) throw new Error('Custom video task completed with no video URL.');
            return { id: taskId || `custom_vid_${Date.now().toString(36)}`, url: vids[0], outputs: vids };
        }
        if (['failed', 'fail', 'failure', 'error', 'cancelled'].includes(st)) {
            throw new Error(pData.failMsg || pData.error || pData.message || `Custom video task ${st}`);
        }
    }
    throw new Error('Custom video task timed out.');
}


