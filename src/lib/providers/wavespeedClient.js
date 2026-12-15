import { httpRequest, arrayBufferToBase64, sleep } from './httpClient.js';
import { getProviderApiKey, getSyncedModels, setSyncedModels } from './providerStore.js';

const WAVESPEED_BASE = 'https://api.wavespeed.ai/api/v3';

export const WAVESPEED_CURATED_IMAGE_MODELS = [
    { id: 'wavespeed-ai/z-image/turbo', name: 'Z-Image Turbo', mode: 't2i', family: 'z-image', price: 0.005, aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'] },
    { id: 'wavespeed-ai/flux-dev-ultra-fast', name: 'FLUX.1 Dev Ultra Fast', mode: 't2i', family: 'flux', price: 0.005, aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'] },
    { id: 'wavespeed-ai/flux-schnell', name: 'FLUX.1 Schnell', mode: 't2i', family: 'flux', price: 0.003, aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'] },
    { id: 'bytedance/seedream-v4.5', name: 'Seedream 4.5', mode: 't2i', family: 'seedream', price: 0.04, aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'], resolutions: ['2k', '4k'] },
    { id: 'bytedance/seedream-v4', name: 'Seedream 4.0', mode: 't2i', family: 'seedream', price: 0.03, aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], resolutions: ['2k', '4k'] },
    { id: 'wavespeed-ai/qwen-image/text-to-image', name: 'Qwen Image T2I', mode: 't2i', family: 'qwen', price: 0.02, aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'] },
    { id: 'google/nano-banana-pro/text-to-image', name: 'Nano Banana Pro', mode: 't2i', family: 'google', price: 0.14, aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], resolutions: ['1k', '2k', '4k'] },
    { id: 'openai/gpt-image-1.5/text-to-image', name: 'GPT Image 1.5', mode: 't2i', family: 'openai', price: 0.08, aspectRatios: ['1:1', '16:9', '9:16', '3:2', '2:3'] },
    { id: 'wavespeed-ai/hidream-i1-full', name: 'HiDream I1 Full', mode: 't2i', family: 'hidream', price: 0.028, aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'] },
    // I2I / Edit
    { id: 'bytedance/seedream-v4.5/edit', name: 'Seedream 4.5 Edit', mode: 'i2i', family: 'seedream', price: 0.04, aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], maxImages: 10 },
    { id: 'wavespeed-ai/flux-kontext-pro', name: 'FLUX Kontext Pro', mode: 'i2i', family: 'kontext', price: 0.04, aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], maxImages: 1 },
    { id: 'wavespeed-ai/flux-kontext-max', name: 'FLUX Kontext Max', mode: 'i2i', family: 'kontext', price: 0.08, aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], maxImages: 1 },
    { id: 'google/nano-banana-pro/edit', name: 'Nano Banana Pro Edit', mode: 'i2i', family: 'google', price: 0.14, aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], maxImages: 10 },
    { id: 'wavespeed-ai/qwen-image/edit', name: 'Qwen Image Edit', mode: 'i2i', family: 'qwen', price: 0.025, aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], maxImages: 4 },
];

export const WAVESPEED_CURATED_VIDEO_MODELS = [
    { id: 'wavespeed-ai/wan-2.2/t2v-720p', name: 'Wan 2.2 T2V 720p', mode: 't2v', family: 'wan', aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 8], resolutions: ['480p', '720p'] },
    { id: 'wavespeed-ai/wan-2.2/i2v-720p', name: 'Wan 2.2 I2V 720p', mode: 'i2v', family: 'wan', aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 8], resolutions: ['480p', '720p'] },
    { id: 'bytedance/seedance-v1-pro-t2v-720p', name: 'Seedance V1 Pro T2V', mode: 't2v', family: 'seedance', aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10], resolutions: ['720p', '1080p'] },
    { id: 'bytedance/seedance-v1-pro-i2v-720p', name: 'Seedance V1 Pro I2V', mode: 'i2v', family: 'seedance', aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10], resolutions: ['720p', '1080p'] },
    { id: 'kwaivgi/kling-v2.1-t2v-pro', name: 'Kling V2.1 Pro T2V', mode: 't2v', family: 'kling', aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10], resolutions: ['720p', '1080p'] },
    { id: 'kwaivgi/kling-v2.1-i2v-pro', name: 'Kling V2.1 Pro I2V', mode: 'i2v', family: 'kling', aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10], resolutions: ['720p', '1080p'] },
    { id: 'vidu/vidu-q1-reference-to-video', name: 'Vidu Q1 Reference-to-Video', mode: 'ref2v', family: 'vidu', supportsMultiRef: true, maxImages: 7, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 8], resolutions: ['720p', '1080p'] },
    { id: 'kwaivgi/kling-video-o1/reference-to-video', name: 'Kling O1 Ref2V', mode: 'ref2v', family: 'kling', supportsMultiRef: true, supportsAudio: true, maxImages: 7, aspectRatios: ['16:9', '9:16', '1:1'], durations: [5, 10], resolutions: ['720p', '1080p'] },
];

export const WAVESPEED_CURATED_VOICE_MODELS = [
    { id: 'minimax/speech-02-hd', name: 'MiniMax Speech 02 HD', mode: 'voice', family: 'minimax', price: 0.05, description: 'High-definition expressive speech & voiceover synthesis' },
    { id: 'minimax/speech-02-turbo', name: 'MiniMax Speech 02 Turbo', mode: 'voice', family: 'minimax', price: 0.03, description: 'Fast text-to-speech with speed, pitch & emotion' },
    { id: 'wavespeed-ai/dia-tts', name: 'Dia Dialogue TTS', mode: 'voice', family: 'wavespeed', price: 0.02, description: 'Multi-speaker dialogue & natural voice synthesis' },
    { id: 'wavespeed-ai/mmaudio-v2', name: 'MMAudio v2 Audio SFX', mode: 'audio', family: 'wavespeed', price: 0.01, description: 'Generate sound effects and ambient audio from prompts' },
];

export const WAVESPEED_CURATED_LIPSYNC_MODELS = [
    { id: 'bytedance/omnihuman', name: 'OmniHuman Lip Sync', mode: 'lipsync', lipsyncInputType: 'image', family: 'bytedance', price: 0.15, description: 'Portrait image + audio expressive talking avatar' },
    { id: 'wavespeed-ai/infinitetalk', name: 'InfiniteTalk Lip Sync', mode: 'lipsync', lipsyncInputType: 'image', family: 'wavespeed', price: 0.12, description: 'Long-form audio-driven talking portrait video' },
    { id: 'wavespeed-ai/latentsync', name: 'LatentSync Video Lip Sync', mode: 'lipsync', lipsyncInputType: 'video', family: 'wavespeed', price: 0.05, description: 'Sync lip movements on an existing video clip to new audio' },
];

export function aspectRatioToWavespeedSize(ar, resolution = '', customWidth = 0, customHeight = 0) {
    if (customWidth > 0 && customHeight > 0) {
        return `${customWidth}*${customHeight}`;
    }
    const is2k = /2k|4k|high|hd/i.test(String(resolution || ''));
    const map1k = {
        '1:1': '1024*1024',
        '16:9': '1280*720',
        '9:16': '720*1280',
        '4:3': '1152*864',
        '3:4': '864*1152',
        '3:2': '1248*832',
        '2:3': '832*1248',
        '21:9': '1536*640',
    };
    const map2k = {
        '1:1': '2048*2048',
        '16:9': '2560*1440',
        '9:16': '1440*2560',
        '4:3': '2304*1728',
        '3:4': '1728*2304',
        '3:2': '2496*1664',
        '2:3': '1664*2496',
        '21:9': '3024*1296',
    };
    const table = is2k ? map2k : map1k;
    return table[ar] || '1024*1024';
}

function getKeyOrThrow() {
    const key = getProviderApiKey('wavespeed');
    if (!key) throw new Error('WaveSpeedAI API key missing. Add it in Settings → API Providers.');
    return key;
}

function normalizeModelEntry(raw) {
    const id = raw.model_id || raw.id || raw.name;
    const type = String(raw.type || '').toLowerCase();
    const runSchema = raw.api_schema?.api_schemas?.find((s) => s.type === 'model_run') || raw.api_schema?.api_schemas?.[0];
    const props = runSchema?.request_schema?.properties || {};
    const propKeys = Object.keys(props);

    let mode = 't2i';
    if (/lipsync|lip-sync|omnihuman|infinitetalk|latentsync|avatar|talking/i.test(id) || type.includes('audio-to-video')) {
        mode = 'lipsync';
    } else if (type.includes('audio') || type.includes('speech') || type.includes('tts') || type.includes('music') || /speech|tts|voice|mmaudio|elevenlabs|kokoro/i.test(id)) {
        mode = /clone/i.test(id) ? 'voice-clone' : (/speech|tts|voice|elevenlabs|kokoro|dia/i.test(id) ? 'voice' : 'audio');
    } else if (type.includes('reference-to-video') || /reference-to-video|ref2v|multi-ref|omni-ref/i.test(id) || (type.includes('video') && (props.images || props.reference_images || props.videos))) {
        mode = 'ref2v';
    } else if (type.includes('image-to-image') || /edit|kontext|i2i/i.test(id)) {
        mode = 'i2i';
    } else if (type.includes('image-to-video') || /i2v/i.test(id)) {
        mode = 'i2v';
    } else if (type.includes('text-to-video') || /t2v/i.test(id) || type.includes('video')) {
        mode = 't2v';
    }

    const isVideo = mode === 't2v' || mode === 'i2v' || mode === 'ref2v';
    const aspectRatios = props.aspect_ratio?.enum || (isVideo ? ['16:9', '9:16', '1:1', '4:3', '3:4'] : ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3']);
    const resolutions = props.resolution?.enum || [];
    const durations = props.duration?.enum || (isVideo ? [5, 10] : []);
    const family = String(id).split('/')[0] || 'wavespeed';
    const prettyName = raw.name && raw.name !== id
        ? raw.name
        : String(id).split('/').slice(1).join(' / ').replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) || id;

    return {
        id,
        name: prettyName,
        mode,
        family,
        provider: 'wavespeed',
        price: typeof raw.base_price === 'number' ? raw.base_price : undefined,
        description: raw.description || '',
        apiPath: runSchema?.api_path || `/api/v3/${id}`,
        schemaProps: propKeys,
        supportsAudio: propKeys.some((k) => ['generate_audio', 'enable_audio', 'audio', 'with_audio'].includes(k)),
        supportsMultiRef: mode === 'ref2v' || Boolean(props.images || props.reference_images),
        aspectRatios,
        resolutions,
        durations,
        maxImages: (props.images || props.reference_images || mode === 'ref2v') ? 10 : 1,
        lipsyncInputType: mode === 'lipsync'
            ? (props.video && !props.image ? 'video' : 'image')
            : undefined,
    };
}

export function getWavespeedModels(category = 'image') {
    const synced = getSyncedModels('wavespeed');
    const curatedMap = {
        image: WAVESPEED_CURATED_IMAGE_MODELS,
        video: WAVESPEED_CURATED_VIDEO_MODELS,
        voice: WAVESPEED_CURATED_VOICE_MODELS,
        lipsync: WAVESPEED_CURATED_LIPSYNC_MODELS,
    };
    const curated = curatedMap[category] || WAVESPEED_CURATED_IMAGE_MODELS;
    const byId = new Map();

    curated.forEach((m) => byId.set(m.id, { ...m, provider: 'wavespeed' }));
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
            byId.set(m.id, { ...m, provider: 'wavespeed' });
        }
    });
    return Array.from(byId.values());
}

export async function syncWavespeedModels() {
    const key = getKeyOrThrow();
    const resp = await httpRequest({
        url: `${WAVESPEED_BASE}/models`,
        method: 'GET',
        headers: { Authorization: `Bearer ${key}` },
        timeoutMs: 60_000,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || (data.code && data.code !== 200)) {
        throw new Error(data.message || `WaveSpeed models fetch failed (HTTP ${resp.status})`);
    }
    const list = Array.isArray(data.data) ? data.data : [];
    const normalized = list
        .filter((m) => /image|video|audio|voice|speech|tts|music|lipsync|avatar/i.test(`${m.type || ''} ${m.model_id || m.id || ''}`))
        .map(normalizeModelEntry);
    setSyncedModels('wavespeed', normalized);
    return normalized;
}

export async function uploadWavespeedFile(file) {
    const key = getKeyOrThrow();
    const filename = file.name || `upload_${Date.now()}.png`;
    const contentType = file.type || 'image/png';
    const size = file.size;

    // Step 1: Request signed direct upload ticket
    const ticketResp = await httpRequest({
        url: `${WAVESPEED_BASE}/media/uploads`,
        method: 'POST',
        headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ filename, size, content_type: contentType }),
    });
    const ticketJson = await ticketResp.json().catch(() => ({}));
    if (!ticketResp.ok || !ticketJson?.data?.upload?.url) {
        throw new Error(ticketJson?.message || `WaveSpeed upload ticket failed (HTTP ${ticketResp.status})`);
    }

    const ticket = ticketJson.data;
    const arrBuf = await file.arrayBuffer();
    const putResp = await httpRequest({
        url: ticket.upload.url,
        method: ticket.upload.method || 'PUT',
        headers: ticket.upload.headers || { 'Content-Type': contentType },
        body: arrayBufferToBase64(arrBuf),
        bodyEncoding: 'base64',
        timeoutMs: 180_000,
    });
    if (!putResp.ok) {
        throw new Error(`WaveSpeed direct media upload failed (HTTP ${putResp.status})`);
    }
    return ticket.download_url;
}

async function pollWavespeedPrediction(taskId, key, { signal, onProgress, maxAttempts = 240 } = {}) {
    const url = `${WAVESPEED_BASE}/predictions/${encodeURIComponent(taskId)}/result`;
    let pollDelay = 2000;
    let transientErrors = 0;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        try {
            const resp = await httpRequest({
                url,
                method: 'GET',
                headers: { Authorization: `Bearer ${key}` },
                signal,
                timeoutMs: 30_000,
            });
            const body = await resp.json().catch(() => ({}));
            if (!resp.ok) {
                const transient = resp.status === 429 || resp.status >= 500;
                if (!transient || ++transientErrors > 5) {
                    throw new Error(body.message || `WaveSpeed poll error (HTTP ${resp.status})`);
                }
                await sleep(Math.min(10_000, 1000 * transientErrors), signal);
                continue;
            }
            transientErrors = 0;
            const data = body.data || body;
            const status = String(data.status || '').toLowerCase();
            if (onProgress) onProgress({ status: status || 'processing', taskId });

            if (status === 'completed' || status === 'succeeded') {
                const outputs = Array.isArray(data.outputs) ? data.outputs : (data.output ? [data.output] : []);
                return {
                    id: data.id || taskId,
                    url: outputs[0] || '',
                    outputs,
                    seed: data.seed,
                    raw: data,
                };
            }
            if (['failed', 'cancelled', 'timeout', 'deleted'].includes(status)) {
                throw new Error(data.error || `WaveSpeed task ${status}`);
            }
        } catch (err) {
            if (err.name === 'AbortError') throw err;
            if (++transientErrors > 5) throw err;
        }
        await sleep(pollDelay, signal);
        pollDelay = Math.min(6000, pollDelay + 500);
    }
    throw new Error('WaveSpeed generation timed out while polling.');
}

export async function generateWavespeedImage(params) {
    const key = getKeyOrThrow();
    const modelId = params.model;
    const modelMeta = getWavespeedModels('image').find((m) => m.id === modelId);
    const apiPath = modelMeta?.apiPath || `/api/v3/${modelId}`;
    const url = apiPath.startsWith('http') ? apiPath : `https://api.wavespeed.ai${apiPath}`;

    const payload = {
        prompt: params.prompt || '',
        enable_safety_checker: Boolean(params.enable_safety_checker),
    };

    const props = modelMeta?.schemaProps || [];
    const usesAspectRatio = props.includes('aspect_ratio') || /nano-banana|kontext/i.test(modelId);
    if (usesAspectRatio && params.aspect_ratio) {
        payload.aspect_ratio = params.aspect_ratio;
    } else {
        payload.size = aspectRatioToWavespeedSize(params.aspect_ratio, params.resolution, params.width, params.height);
    }

    if (params.resolution && (props.includes('resolution') || /seedream|nano-banana/i.test(modelId))) {
        payload.resolution = params.resolution;
    }
    if (params.negative_prompt) payload.negative_prompt = params.negative_prompt;
    if (Number.isFinite(params.seed) && params.seed >= 0) payload.seed = params.seed;
    if (Number.isFinite(params.steps) && props.includes('num_inference_steps')) payload.num_inference_steps = params.steps;
    if (Number.isFinite(params.guidance_scale) && props.includes('guidance_scale')) payload.guidance_scale = params.guidance_scale;
    if (params.lora) {
        payload.loras = [{ path: params.lora, scale: Number(params.lora_weight) || 1.0 }];
    }

    // Reference images for I2I / Edit models
    const images = params.images_list?.length ? params.images_list : (params.image_url ? [params.image_url] : []);
    if (images.length > 0) {
        if (props.includes('images') || /seedream|nano-banana|qwen-image\/edit/i.test(modelId)) {
            payload.images = images;
        } else {
            payload.image = images[0];
        }
    }

    params.onProgress?.({ status: 'submitting' });
    const resp = await httpRequest({
        url,
        method: 'POST',
        headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: params.signal,
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok || (body.code && body.code !== 200)) {
        throw new Error(body.message || body.error || `WaveSpeed request failed (HTTP ${resp.status})`);
    }
    const data = body.data || body;
    if (Array.isArray(data.outputs) && data.outputs.length > 0) {
        return { id: data.id || Date.now().toString(), url: data.outputs[0], outputs: data.outputs, raw: data };
    }
    const taskId = data.id || data.request_id;
    if (!taskId) throw new Error('WaveSpeed did not return a prediction ID.');
    params.onRequestId?.(taskId);
    return pollWavespeedPrediction(taskId, key, { signal: params.signal, onProgress: params.onProgress });
}

export async function generateWavespeedVideo(params) {
    const key = getKeyOrThrow();
    const modelId = params.model;
    const modelMeta = getWavespeedModels('video').find((m) => m.id === modelId);
    const apiPath = modelMeta?.apiPath || `/api/v3/${modelId}`;
    const url = apiPath.startsWith('http') ? apiPath : `https://api.wavespeed.ai${apiPath}`;
    const props = modelMeta?.schemaProps || [];

    const payload = {
        enable_safety_checker: Boolean(params.enable_safety_checker),
    };
    if (params.prompt) payload.prompt = params.prompt;
    if (params.aspect_ratio) payload.aspect_ratio = params.aspect_ratio;
    if (params.duration) payload.duration = Number(params.duration);
    if (params.resolution) payload.resolution = params.resolution;

    // Multi-media / Ref2V vs Start/End frame
    const imagesList = Array.isArray(params.images_list) ? params.images_list.filter(Boolean) : [];
    const isRef2V = params.mode === 'ref2v' || modelMeta?.mode === 'ref2v' || imagesList.length > 1;
    if (isRef2V && imagesList.length > 0) {
        if (props.includes('reference_images')) payload.reference_images = imagesList;
        else payload.images = imagesList;
    } else if (params.image_url) {
        payload.image = params.image_url;
    }
    if (params.last_image && !isRef2V) payload.last_image = params.last_image;
    if (Array.isArray(params.videos_list) && params.videos_list.length > 0) {
        if (props.includes('videos')) payload.videos = params.videos_list;
        else payload.video = params.videos_list[0];
    }
    if (Array.isArray(params.audios_list) && params.audios_list.length > 0) {
        payload.audio = params.audios_list[0];
    }

    // Audio Enable toggle
    const audioFlag = params.enable_audio ?? params.generate_audio;
    if (typeof audioFlag === 'boolean') {
        if (props.includes('enable_audio')) payload.enable_audio = audioFlag;
        else if (props.includes('with_audio')) payload.with_audio = audioFlag;
        else payload.generate_audio = audioFlag;
    }

    if (Number.isFinite(params.seed) && params.seed >= 0) payload.seed = params.seed;

    params.onProgress?.({ status: 'submitting' });
    const resp = await httpRequest({
        url,
        method: 'POST',
        headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: params.signal,
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok || (body.code && body.code !== 200)) {
        throw new Error(body.message || body.error || `WaveSpeed video request failed (HTTP ${resp.status})`);
    }
    const data = body.data || body;
    const taskId = data.id || data.request_id;
    if (!taskId) throw new Error('WaveSpeed did not return a task ID.');
    params.onRequestId?.(taskId);
    return pollWavespeedPrediction(taskId, key, { signal: params.signal, onProgress: params.onProgress, maxAttempts: 400 });
}

export async function generateWavespeedVoiceAudio(params) {
    const key = getKeyOrThrow();
    const modelId = params.model;
    const modelMeta = getWavespeedModels('voice').find((m) => m.id === modelId);
    const apiPath = modelMeta?.apiPath || `/api/v3/${modelId}`;
    const url = apiPath.startsWith('http') ? apiPath : `https://api.wavespeed.ai${apiPath}`;
    const props = modelMeta?.schemaProps || [];

    const payload = {};
    if (params.prompt) {
        if (props.includes('text') && !props.includes('prompt')) payload.text = params.prompt;
        else payload.text = params.prompt;
        if (props.includes('prompt') || /mmaudio|audio|music/i.test(modelId)) payload.prompt = params.prompt;
    }
    if (params.voice_id) payload.voice_id = params.voice_id;
    if (params.audio_url) payload.audio = params.audio_url;
    if (params.emotion) payload.emotion = params.emotion;
    if (Number.isFinite(Number(params.speed)) && Number(params.speed) > 0) payload.speed = Number(params.speed);
    if (Number.isFinite(Number(params.duration)) && Number(params.duration) > 0) payload.duration = Number(params.duration);

    const resp = await httpRequest({
        url,
        method: 'POST',
        headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: params.signal,
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok || (body.code && body.code !== 200)) {
        throw new Error(body.message || body.error || `WaveSpeed audio request failed (HTTP ${resp.status})`);
    }
    const data = body.data || body;
    if (Array.isArray(data.outputs) && data.outputs.length > 0) {
        return { id: data.id || Date.now().toString(), url: data.outputs[0], outputs: data.outputs, raw: data };
    }
    const taskId = data.id || data.request_id;
    if (!taskId) throw new Error('WaveSpeed did not return an audio task ID.');
    params.onRequestId?.(taskId);
    return pollWavespeedPrediction(taskId, key, { signal: params.signal, onProgress: params.onProgress, maxAttempts: 200 });
}

export async function generateWavespeedLipSync(params) {
    const key = getKeyOrThrow();
    const modelId = params.model;
    const modelMeta = getWavespeedModels('lipsync').find((m) => m.id === modelId);
    const apiPath = modelMeta?.apiPath || `/api/v3/${modelId}`;
    const url = apiPath.startsWith('http') ? apiPath : `https://api.wavespeed.ai${apiPath}`;

    const payload = {};
    if (params.audio_url) payload.audio = params.audio_url;
    if (params.image_url) payload.image = params.image_url;
    if (params.video_url) payload.video = params.video_url;
    if (params.prompt) payload.prompt = params.prompt;
    if (params.resolution) payload.resolution = params.resolution;
    if (Number.isFinite(params.seed) && params.seed >= 0) payload.seed = params.seed;

    const resp = await httpRequest({
        url,
        method: 'POST',
        headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: params.signal,
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok || (body.code && body.code !== 200)) {
        throw new Error(body.message || body.error || `WaveSpeed lip-sync request failed (HTTP ${resp.status})`);
    }
    const data = body.data || body;
    const taskId = data.id || data.request_id;
    if (!taskId) throw new Error('WaveSpeed did not return a lip-sync task ID.');
    params.onRequestId?.(taskId);
    return pollWavespeedPrediction(taskId, key, { signal: params.signal, onProgress: params.onProgress, maxAttempts: 400 });
}
