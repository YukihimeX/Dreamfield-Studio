import { httpRequest, fileToDataUrl, sleep } from './httpClient.js';
import { getProviderApiKey, getSyncedModels, setSyncedModels } from './providerStore.js';

const SIRAY_BASE = 'https://api.siray.ai/v1';

export const SIRAY_CURATED_IMAGE_MODELS = [
    // T2I (verified active on api.siray.ai/v1/models)
    { id: 'alibaba/z-image-turbo-t2i', name: 'Z-Image Turbo', mode: 't2i', family: 'alibaba', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], resolutions: ['1k', '2k'] },
    { id: 'alibaba/z-image-spicy-pro-t2i', name: 'Z-Image Spicy Pro', mode: 't2i', family: 'alibaba', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], resolutions: ['1k', '2k'] },
    { id: 'bytedance/seedream-5.5-t2i-spicy', name: 'Seedream 5.5 Spicy', mode: 't2i', family: 'bytedance', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'], resolutions: ['2k', '4k'] },
    { id: 'bytedance/seedream-5.0-pro-t2i-spicy', name: 'Seedream 5.0 Pro Spicy', mode: 't2i', family: 'bytedance', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], resolutions: ['2k', '4k'] },
    { id: 'bytedance/seedream-4.5-t2i', name: 'Seedream 4.5', mode: 't2i', family: 'bytedance', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], resolutions: ['2k', '4k'] },
    { id: 'google/nano-banana-2.1-t2i', name: 'Nano Banana 2.1', mode: 't2i', family: 'google', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], resolutions: ['1k', '2k', '4k'] },
    { id: 'alibaba/qwen-image-3-t2i', name: 'Qwen Image 3', mode: 't2i', family: 'alibaba', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], resolutions: ['1k', '2k'] },
    { id: 'black-forest-labs/flux-1.1-pro-ultra-t2i', name: 'FLUX 1.1 Pro Ultra', mode: 't2i', family: 'black-forest-labs', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'] },
    { id: 'kuaishou/kling-image-4.0-text-to-image', name: 'Kling Image 4.0', mode: 't2i', family: 'kuaishou', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'], resolutions: ['2k', '4k', '8k'] },
    { id: 'openai/gpt-image-2.6-flare-t2i', name: 'GPT Image 2.6 Flare', mode: 't2i', family: 'openai', aspectRatios: ['1:1', '16:9', '9:16', '3:2', '2:3'] },
    { id: 'x-ai/grok-imagine-image-2-t2i', name: 'Grok Imagine 2', mode: 't2i', family: 'x-ai', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'] },
    // I2I / Edit
    { id: 'bytedance/seedream-5.5-i2i-spicy', name: 'Seedream 5.5 I2I Spicy', mode: 'i2i', family: 'bytedance', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], resolutions: ['2k', '4k'], maxImages: 10 },
    { id: 'google/nano-banana-2.1-i2i', name: 'Nano Banana 2.1 I2I', mode: 'i2i', family: 'google', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], resolutions: ['1k', '2k', '4k'], maxImages: 10 },
    { id: 'alibaba/qwen-image-3-edit', name: 'Qwen Image 3 Edit', mode: 'i2i', family: 'alibaba', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], resolutions: ['1k', '2k'], maxImages: 6 },
    { id: 'alibaba/wan-2.7-image-i2i-spicy', name: 'Wan 2.7 Image I2I Spicy', mode: 'i2i', family: 'alibaba', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], resolutions: ['1k', '2k'], maxImages: 9 },
    { id: 'black-forest-labs/flux-kontext-i2i-pro', name: 'FLUX Kontext Pro I2I', mode: 'i2i', family: 'black-forest-labs', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], maxImages: 4 },
    { id: 'kuaishou/kling-image-4.0-edit', name: 'Kling Image 4.0 Edit', mode: 'i2i', family: 'kuaishou', aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], resolutions: ['2k', '4k', '8k'], maxImages: 10 },
];

export const SIRAY_CURATED_VIDEO_MODELS = [
    { id: 'alibaba/happywan-text-to-video', name: 'HappyWan T2V', mode: 't2v', family: 'alibaba', supportsAudio: true, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10, 15], resolutions: ['480p', '720p', '1080p'] },
    { id: 'alibaba/happywan-image-to-video', name: 'HappyWan I2V', mode: 'i2v', family: 'alibaba', supportsAudio: true, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10, 15], resolutions: ['480p', '720p', '1080p'] },
    { id: 'alibaba/happywan-reference-to-video', name: 'HappyWan Ref2V', mode: 'ref2v', family: 'alibaba', supportsAudio: true, supportsMultiRef: true, maxImages: 9, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10, 15], resolutions: ['480p', '720p', '1080p'] },
    { id: 'alibaba/happywan-text-to-video-spicy', name: 'HappyWan T2V Spicy', mode: 't2v', family: 'alibaba', supportsAudio: true, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10, 15], resolutions: ['480p', '720p', '1080p'] },
    { id: 'alibaba/happywan-image-to-video-spicy', name: 'HappyWan I2V Spicy', mode: 'i2v', family: 'alibaba', supportsAudio: true, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10, 15], resolutions: ['480p', '720p', '1080p'] },
    { id: 'alibaba/happywan-reference-to-video-spicy', name: 'HappyWan Ref2V Spicy', mode: 'ref2v', family: 'alibaba', supportsAudio: true, supportsMultiRef: true, maxImages: 9, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10, 15], resolutions: ['480p', '720p', '1080p'] },
    { id: 'bytedance/seedance-2.5-t2v', name: 'Seedance 2.5 T2V', mode: 't2v', family: 'bytedance', supportsAudio: true, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10], resolutions: ['480p', '720p', '1080p'] },
    { id: 'bytedance/seedance-2.5-i2v', name: 'Seedance 2.5 I2V', mode: 'i2v', family: 'bytedance', supportsAudio: true, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10], resolutions: ['480p', '720p', '1080p'] },
    { id: 'bytedance/seedance-2.5-ref2v', name: 'Seedance 2.5 Ref2V', mode: 'ref2v', family: 'bytedance', supportsAudio: true, supportsMultiRef: true, maxImages: 9, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10], resolutions: ['480p', '720p', '1080p'] },
    { id: 'bytedance/seedance-2.5-ref2v-spicy', name: 'Seedance 2.5 Ref2V Spicy', mode: 'ref2v', family: 'bytedance', supportsAudio: true, supportsMultiRef: true, maxImages: 9, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10], resolutions: ['480p', '720p', '1080p'] },
    { id: 'kuaishou/kling-4.0-t2v', name: 'Kling 4.0 T2V', mode: 't2v', family: 'kuaishou', supportsAudio: true, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10], resolutions: ['720p', '1080p'] },
    { id: 'kuaishou/kling-4.0-i2v', name: 'Kling 4.0 I2V', mode: 'i2v', family: 'kuaishou', supportsAudio: true, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10], resolutions: ['720p', '1080p'] },
    { id: 'kuaishou/kling-4.0-ref2v', name: 'Kling 4.0 Ref2V', mode: 'ref2v', family: 'kuaishou', supportsAudio: true, supportsMultiRef: true, maxImages: 9, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10], resolutions: ['720p', '1080p'] },
    { id: 'alibaba/wan-3.0-ref2v', name: 'Wan 3.0 Ref2V', mode: 'ref2v', family: 'alibaba', supportsAudio: true, supportsMultiRef: true, maxImages: 9, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10], resolutions: ['480p', '720p', '1080p'] },
    { id: 'vidu/vidu-q4-ref2v', name: 'Vidu Q4 Ref2V', mode: 'ref2v', family: 'vidu', supportsAudio: true, supportsMultiRef: true, maxImages: 7, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 8], resolutions: ['720p', '1080p'] },
];

function getKeyOrThrow() {
    const key = getProviderApiKey('siray');
    if (!key) throw new Error('Siray.ai API key missing. Add it in Settings → API Providers.');
    return key;
}

function normalizeSirayModel(raw) {
    const id = raw.id;
    const types = Array.isArray(raw.supported_endpoint_types) ? raw.supported_endpoint_types : [];
    const isImage = types.includes('image-generation');
    const isVideo = types.includes('video-generation');
    const isAudio = types.includes('audio-generation') || types.includes('speech') || types.includes('tts');
    if (!isImage && !isVideo && !isAudio) return null;

    let mode = 't2i';
    if (isAudio) {
        mode = /lipsync|lip-sync|avatar/i.test(id) ? 'lipsync' : (/clone/i.test(id) ? 'voice-clone' : 'voice');
    } else if (isImage) {
        mode = /(-i2i|-edit|-ref2i|layerize|upscale)/i.test(id) ? 'i2i' : 't2i';
    } else if (isVideo) {
        if (/(ref2v|reference-to-video|omni-reference|multi-ref)/i.test(id)) {
            mode = 'ref2v';
        } else if (/(image-to-video|-i2v|video-edit|video-extend)/i.test(id)) {
            mode = 'i2v';
        } else {
            mode = 't2v';
        }
    }

    const family = raw.owned_by || String(id).split('/')[0] || 'siray';
    const prettyName = String(id)
        .split('/')
        .slice(1)
        .join(' ')
        .replace(/[-_]/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase()) || id;

    return {
        id,
        name: prettyName,
        mode,
        family,
        provider: 'siray',
        supportsAudio: isVideo,
        supportsMultiRef: mode === 'ref2v',
        aspectRatios: isVideo ? ['16:9', '9:16', '1:1', '4:3', '3:4'] : ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'],
        resolutions: isVideo ? ['480p', '720p', '1080p'] : ['1k', '2k', '4k'],
        durations: isVideo ? [5, 10] : [],
        maxImages: mode === 'i2i' || mode === 'ref2v' ? 10 : 1,
    };
}

export function getSirayModels(category = 'image') {
    const synced = getSyncedModels('siray');
    const curated = category === 'video'
        ? SIRAY_CURATED_VIDEO_MODELS
        : (category === 'image' ? SIRAY_CURATED_IMAGE_MODELS : []);
    const byId = new Map();

    curated.forEach((m) => byId.set(m.id, { ...m, provider: 'siray' }));
    synced.forEach((m) => {
        const isVideo = m.mode === 't2v' || m.mode === 'i2v' || m.mode === 'ref2v';
        const isVoice = m.mode === 'voice' || m.mode === 'voice-clone' || m.mode === 'audio';
        const isLipSync = m.mode === 'lipsync';
        const isImage = !isVideo && !isVoice && !isLipSync;
        if (
            (category === 'video' && isVideo) ||
            (category === 'image' && isImage) ||
            (category === 'voice' && isVoice) ||
            (category === 'lipsync' && isLipSync)
        ) {
            byId.set(m.id, { ...m, provider: 'siray' });
        }
    });
    return Array.from(byId.values());
}

export async function syncSirayModels() {
    const key = getKeyOrThrow();
    const resp = await httpRequest({
        url: `${SIRAY_BASE}/models`,
        method: 'GET',
        headers: { Authorization: `Bearer ${key}` },
        timeoutMs: 60_000,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
        throw new Error(data?.error?.message || data?.message || `Siray models fetch failed (HTTP ${resp.status})`);
    }
    const list = Array.isArray(data.data) ? data.data : [];
    const normalized = list
        .filter((m) => !m.status || m.status === 'active')
        .map(normalizeSirayModel)
        .filter(Boolean);
    setSyncedModels('siray', normalized);
    return normalized;
}

export async function uploadSirayFile(file) {
    // Siray accepts base64 data URLs directly in `images: [...]` or `image: "..."`
    return fileToDataUrl(file);
}

function extractSirayOutputs(data) {
    const out = [];
    if (Array.isArray(data.outputs)) {
        for (const item of data.outputs) {
            if (typeof item === 'string') out.push(item);
            else if (item?.url) out.push(item.url);
        }
    }
    if (typeof data.output === 'string') out.push(data.output);
    else if (data.output?.url) out.push(data.output.url);
    if (typeof data.url === 'string') out.push(data.url);
    if (typeof data.image === 'string') out.push(data.image);
    if (typeof data.video === 'string') out.push(data.video);
    return out.filter(Boolean);
}

async function pollSirayTask(statusUrl, taskId, key, { signal, onProgress, maxAttempts = 240 } = {}) {
    let pollDelay = 2500;
    let transientErrors = 0;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        try {
            const resp = await httpRequest({
                url: statusUrl,
                method: 'GET',
                headers: { Authorization: `Bearer ${key}` },
                signal,
                timeoutMs: 30_000,
            });
            const body = await resp.json().catch(() => ({}));
            if (!resp.ok) {
                if ((resp.status === 429 || resp.status >= 500) && ++transientErrors <= 5) {
                    await sleep(2000 * transientErrors, signal);
                    continue;
                }
                throw new Error(body?.error?.message || body?.message || `Siray poll error (HTTP ${resp.status})`);
            }
            transientErrors = 0;
            const data = body.data || body;
            const status = String(data.status || '').toUpperCase();
            if (onProgress) onProgress({ status: status.toLowerCase() || 'processing', taskId, progress: data.progress });

            if (status === 'SUCCESS' || status === 'COMPLETED' || status === 'SUCCEEDED') {
                const outputs = extractSirayOutputs(data);
                if (!outputs.length) throw new Error('Siray task succeeded but returned no output URLs.');
                return { id: taskId, url: outputs[0], outputs, raw: data };
            }
            if (status === 'FAILURE' || status === 'FAILED' || status === 'CANCELLED' || status === 'ERROR') {
                throw new Error(data.fail_reason || data.error || data.message || `Siray task ${status}`);
            }
        } catch (err) {
            if (err.name === 'AbortError') throw err;
            if (++transientErrors > 5) throw err;
        }
        await sleep(pollDelay, signal);
        pollDelay = Math.min(6000, pollDelay + 500);
    }
    throw new Error('Siray generation timed out while polling.');
}

export async function generateSirayImage(params) {
    const key = getKeyOrThrow();
    const payload = {
        model: params.model,
        prompt: params.prompt || '',
    };

    if (params.aspect_ratio) payload.aspect_ratio = params.aspect_ratio;
    if (params.resolution) {
        payload.size = String(params.resolution).toLowerCase();
    } else if (/kling-image-4\.0/i.test(params.model)) {
        payload.size = '2k';
    } else if (/seedream-4\.5/i.test(params.model)) {
        payload.size = '2048x2048';
    } else {
        payload.size = '1k';
    }

    if (Number.isFinite(params.seed) && params.seed >= 0) payload.seed = params.seed;
    if (params.negative_prompt) payload.negative_prompt = params.negative_prompt;
    if (/openai\/gpt-image/i.test(params.model)) {
        payload.moderation = params.enable_safety_checker ? 'auto' : 'low';
    }

    const images = params.images_list?.length ? params.images_list : (params.image_url ? [params.image_url] : []);
    if (images.length > 0) {
        payload.images = images;
    }

    params.onProgress?.({ status: 'submitting' });
    const submitUrl = `${SIRAY_BASE}/images/generations/async`;
    const resp = await httpRequest({
        url: submitUrl,
        method: 'POST',
        headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: params.signal,
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) {
        throw new Error(body?.error?.message || body?.message || `Siray image request failed (HTTP ${resp.status})`);
    }
    const data = body.data || body;
    const immediate = extractSirayOutputs(data);
    if (immediate.length > 0) {
        return { id: data.task_id || Date.now().toString(), url: immediate[0], outputs: immediate, raw: data };
    }
    const taskId = data.task_id || data.id;
    if (!taskId) throw new Error('Siray did not return a task_id.');
    params.onRequestId?.(taskId);

    return pollSirayTask(`${submitUrl}/${encodeURIComponent(taskId)}`, taskId, key, {
        signal: params.signal,
        onProgress: params.onProgress,
    });
}

export async function generateSirayVideo(params) {
    const key = getKeyOrThrow();
    const payload = {
        model: params.model,
        prompt: params.prompt || '',
    };
    if (params.aspect_ratio) payload.aspect_ratio = params.aspect_ratio;
    if (params.duration) payload.duration = Number(params.duration);
    if (params.resolution) payload.size = String(params.resolution).toLowerCase();

    const imagesList = Array.isArray(params.images_list) ? params.images_list.filter(Boolean) : [];
    const isRef2V = params.mode === 'ref2v' || /ref2v|reference-to-video/i.test(String(params.model || '')) || imagesList.length > 1;
    if (isRef2V && imagesList.length > 0) {
        payload.images = imagesList;
    } else if (params.image_url) {
        payload.image = params.image_url;
    }
    if (params.last_image && !isRef2V) payload.end_image = params.last_image;
    if (Array.isArray(params.videos_list) && params.videos_list.length > 0) {
        payload.videos = params.videos_list;
    }
    if (Array.isArray(params.audios_list) && params.audios_list.length > 0) {
        payload.audios = params.audios_list;
    }
    const audioFlag = params.enable_audio ?? params.generate_audio;
    if (typeof audioFlag === 'boolean') {
        payload.generate_audio = audioFlag;
    }

    params.onProgress?.({ status: 'submitting' });
    const submitUrl = `${SIRAY_BASE}/video/generations`;
    const resp = await httpRequest({
        url: submitUrl,
        method: 'POST',
        headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: params.signal,
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) {
        throw new Error(body?.error?.message || body?.message || `Siray video request failed (HTTP ${resp.status})`);
    }
    const data = body.data || body;
    const taskId = data.task_id || data.id;
    if (!taskId) throw new Error('Siray did not return a video task_id.');
    params.onRequestId?.(taskId);

    return pollSirayTask(`${submitUrl}/${encodeURIComponent(taskId)}`, taskId, key, {
        signal: params.signal,
        onProgress: params.onProgress,
        maxAttempts: 400,
    });
}
