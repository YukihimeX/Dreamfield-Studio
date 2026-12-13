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
        if (provider.authType === 'x-api-key') {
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

export async function syncCustomProviderModels(providerId) {
    const provider = getCustomProviders().find((p) => p.id === providerId);
    if (!provider) throw new Error('Custom provider not found.');
    if (!provider.baseUrl) throw new Error('Base URL is required.');

    const url = `${provider.baseUrl.replace(/\/+$/, '')}/models`;
    const resp = await httpRequest({
        url,
        method: 'GET',
        headers: buildCustomHeaders(provider),
        timeoutMs: 30_000,
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) {
        throw new Error(body?.error?.message || body?.message || `Failed fetching /models (HTTP ${resp.status})`);
    }

    const rawList = Array.isArray(body.data) ? body.data : (Array.isArray(body.models) ? body.models : []);
    const models = rawList.map((m) => {
        const id = typeof m === 'string' ? m : (m.id || m.model_id || m.name);
        return {
            id,
            name: m.name || id,
            mode: /edit|i2i/i.test(id) ? 'i2i' : 't2i',
        };
    }).filter((m) => Boolean(m.id));

    if (models.length > 0) {
        saveCustomProvider({ ...provider, models });
    }
    return models;
}

export async function testCustomProvider(provider) {
    const baseUrl = String(provider.baseUrl || '').replace(/\/+$/, '');
    if (!baseUrl) throw new Error('Enter a Base URL first.');
    const resp = await httpRequest({
        url: `${baseUrl}/models`,
        method: 'GET',
        headers: buildCustomHeaders(provider),
        timeoutMs: 15_000,
    });
    const text = await resp.text();
    if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}: ${text.slice(0, 160)}`);
    }
    let count = 0;
    try {
        const json = JSON.parse(text);
        count = (json.data || json.models || []).length;
    } catch (_) { /* ok */ }
    return { ok: true, status: resp.status, modelCount: count };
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

        const immediate = extractImagesFromTextOrJson(text);
        if (immediate.length > 0) {
            return { id: `custom_${Date.now().toString(36)}`, url: immediate[0], outputs: immediate };
        }

        const parsed = JSON.parse(text || '{}');
        const data = parsed.data || parsed;
        const taskId = data.task_id || data.request_id || data.id;
        if (!taskId) throw new Error('Custom async API returned neither images nor a task ID.');

        const pollTemplate = provider.pollPath || '/predictions/{id}/result';
        const pollPath = pollTemplate.replace('{id}', encodeURIComponent(taskId)).replace('{task_id}', encodeURIComponent(taskId));
        const pollUrl = pollPath.startsWith('http') ? pollPath : `${baseUrl}${pollPath.startsWith('/') ? '' : '/'}${pollPath}`;

        for (let i = 0; i < 200; i++) {
            await sleep(2500, params.signal);
            const pollResp = await httpRequest({ url: pollUrl, method: 'GET', headers, signal: params.signal });
            const pollText = await pollResp.text();
            if (!pollResp.ok) throw new Error(`Custom poll error (${pollResp.status}): ${pollText.slice(0, 180)}`);
            const pollJson = JSON.parse(pollText || '{}');
            const pData = pollJson.data || pollJson;
            const st = String(pData.status || '').toLowerCase();
            params.onProgress?.({ status: st || 'processing' });
            if (['completed', 'succeeded', 'success'].includes(st)) {
                const imgs = extractImagesFromTextOrJson(pData);
                if (!imgs.length) throw new Error('Custom async task completed with no image URL.');
                return { id: taskId, url: imgs[0], outputs: imgs };
            }
            if (['failed', 'failure', 'error', 'cancelled'].includes(st)) {
                throw new Error(pData.error || pData.message || `Custom task ${st}`);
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
