import { getModelById, getVideoModelById, getI2IModelById, getI2VModelById, getV2VModelById, getLipSyncModelById } from './models.js';
import { pollForGenerationResult } from '../../packages/studio/src/utils/generationLifecycle.js';
import { httpRequest, hasElectronHttp } from './providers/httpClient.js';
import { getSyncedModels, setSyncedModels } from './providers/providerStore.js';

export const MUAPI_CURATED_VOICE_MODELS = [
    { id: 'elevenlabs-v4', name: 'ElevenLabs v4 TTS', mode: 'voice', category: 'Text to Audio', family: 'elevenlabs', price: 0.08, inputFields: ['prompt', 'voice_id'], description: 'Natural, expressive text-to-speech voice synthesis' },
    { id: 'elevenlabs-v4-turbo', name: 'ElevenLabs v4 Turbo', mode: 'voice', category: 'Text to Audio', family: 'elevenlabs', price: 0.04, inputFields: ['prompt', 'voice_id'], description: 'Fast low-latency ElevenLabs v4 voice generation' },
    { id: 'elevenlabs-tts-turbo-2-5', name: 'ElevenLabs TTS Turbo 2.5', mode: 'voice', category: 'Text to Audio', family: 'elevenlabs', price: 0.05, inputFields: ['prompt', 'voice_id', 'stability', 'similarity_boost', 'speed', 'language_code'], description: 'Multilingual TTS with speed & stability controls' },
    { id: 'seed-tts-3.0', name: 'Seed TTS 3.0', mode: 'voice', category: 'Text to Audio', family: 'bytedance', price: 0.025, inputFields: ['prompt', 'voice_id', 'language_code', 'style_instructions', 'speed', 'pitch'], description: 'ByteDance Seed 3.0 expressive speech synthesis' },
    { id: 'fish-s2-1-pro', name: 'Fish Audio S2.1 Pro', mode: 'voice', category: 'Text to Audio', family: 'fish', price: 0.015, inputFields: ['prompt', 'voice_id'], description: 'High-fidelity low-cost AI voiceover synthesis' },
    { id: 'minimax-speech-2.6-hd', name: 'MiniMax Speech 2.6 HD', mode: 'voice', category: 'Text to Audio', family: 'minimax', price: 0.65, inputFields: ['prompt', 'voice_id', 'speed', 'volume', 'pitch', 'emotion'], description: 'Studio-grade HD speech with emotion control' },
    { id: 'minimax-speech-2.6-turbo', name: 'MiniMax Speech 2.6 Turbo', mode: 'voice', category: 'Text to Audio', family: 'minimax', price: 0.65, inputFields: ['prompt', 'voice_id', 'speed', 'volume', 'pitch', 'emotion'], description: 'Fast emotional speech synthesis' },
    { id: 'minimax-voice-clone', name: 'MiniMax Voice Clone', mode: 'voice-clone', category: 'Text to Audio', family: 'minimax', price: 0.65, inputFields: ['audio_url', 'prompt', 'custom_voice_id'], description: 'Clone a voice from a short reference audio clip' },
    { id: 'suno-speech', name: 'Suno Speech', mode: 'voice', category: 'Text to Audio', family: 'suno', price: 0.10, inputFields: ['prompt', 'script', 'tone', 'vocal_gender'], description: 'Narrated voice & dialogue generation' },
    { id: 'mmaudio-v2-text-to-audio', name: 'MMAudio v2 SFX', mode: 'audio', category: 'Text to Audio', family: 'mmaudio', price: 0.01, inputFields: ['prompt', 'duration'], description: 'Sound effects & ambient audio from text' },
    { id: 'seed-audio-1.5-text-to-audio', name: 'Seed Audio 1.5 SFX/Speech', mode: 'audio', category: 'Text to Audio', family: 'bytedance', price: 0.18, inputFields: ['prompt', 'duration', 'speed', 'pitch'], description: 'Rich audio, soundscapes and speech' },
    { id: 'suno-create-music', name: 'Suno Create Music', mode: 'audio', category: 'Text to Audio', family: 'suno', price: 0.09, inputFields: ['prompt', 'style', 'title', 'duration', 'instrumental'], description: 'Full-song music & vocal track generation' },
];

export function formatApiError(status, statusText, errText = '') {
    if (status === 401 || status === 403) {
        return 'Invalid or missing API key. Add a valid Muapi API key in Settings (get one at muapi.ai).';
    }
    if (status === 402) {
        return 'Insufficient credits. Generation needs a Muapi API key with credit balance - top up at muapi.ai and try again.';
    }
    return `API Request Failed: ${status} ${statusText} - ${String(errText).slice(0, 100)}`;
}

/**
 * Normalizes a live model entry returned by GET https://api.muapi.ai/api/v1/models
 * into Dreamfield-Studio's unified catalog format (image, video, ref2v, lipsync, voice/audio).
 */
export function normalizeMuapiModel(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.is_enabled === 0 || raw.is_coming_soon === true) return null;

    const id = String(raw.endpoint_url || raw.name || raw.id || '').replace(/^\/api\/v1\//, '').trim();
    if (!id) return null;

    const category = String(raw.category || '').toLowerCase();
    const groupOf = String(raw.group_of || '').toLowerCase();
    const fields = Array.isArray(raw.input_fields) ? raw.input_fields : [];
    const endpoint = String(raw.endpoint || `/api/v1/${id}`).replace(/^\/api\/v1\//, '');

    let mode = null;
    let mediaCategory = null;

    if (category === 'text to image' || (raw.type === 'image' && !/edit|i2i|kontext|reference/i.test(id))) {
        mode = 't2i';
        mediaCategory = 'image';
    } else if (category === 'image to image' || (raw.type === 'image' && /edit|i2i|kontext|reference/i.test(id))) {
        mode = 'i2i';
        mediaCategory = 'image';
    } else if (category === 'audio to video' || groupOf === 'avatar' || /lipsync|lip-sync|omnihuman|infinitetalk|heygen-avatar|latent-sync|kling-.*avatar/i.test(id)) {
        mode = 'lipsync';
        mediaCategory = 'lipsync';
    } else if (category === 'text to audio' || category === 'audio to audio' || category === 'video to audio' || groupOf === 'audio' || groupOf === 'music') {
        mode = /clone/i.test(id) ? 'voice-clone' : (/tts|speech|voice|elevenlabs|fish|dialogue/i.test(id) ? 'voice' : 'audio');
        mediaCategory = 'voice';
    } else if (category === 'image to video' || category === 'text to video' || groupOf === 'video' || raw.type === 'video') {
        const hasMultiMediaFields =
            fields.includes('videos_list') ||
            fields.includes('audios_list') ||
            fields.includes('reference_images') ||
            fields.includes('reference_videos') ||
            fields.includes('reference_audios') ||
            fields.includes('video_files') ||
            fields.includes('audio_files') ||
            fields.includes('omni_reference_task_type');
        const isRefName = /(omni-reference|reference-to-video|ref2v|multi-ref|reference-video|r2v)/i.test(id);
        if (hasMultiMediaFields || isRefName) {
            mode = 'ref2v';
        } else if (category === 'image to video' || fields.includes('image_url') || fields.includes('images_list') || /i2v|image-to-video/i.test(id)) {
            mode = 'i2v';
        } else {
            mode = 't2v';
        }
        mediaCategory = 'video';
    } else {
        return null;
    }

    const prettyName = String(raw.display_name || raw.title || id)
        .replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());

    const supportsAudio = fields.some((f) => ['generate_audio', 'enable_audio', 'generate_audio_switch', 'sound', 'audio_setting'].includes(f));
    const audioField = ['generate_audio', 'enable_audio', 'generate_audio_switch', 'sound'].find((f) => fields.includes(f)) || 'generate_audio';

    const imageField = fields.includes('images_list')
        ? 'images_list'
        : (fields.includes('reference_images') ? 'reference_images' : 'image_url');
    const lastImageField = fields.includes('last_image')
        ? 'last_image'
        : (fields.includes('end_image_url') ? 'end_image_url' : (fields.includes('last_image_url') ? 'last_image_url' : null));
    const videoListField = ['videos_list', 'reference_videos', 'video_files'].find((f) => fields.includes(f)) || null;
    const audioListField = ['audios_list', 'reference_audios', 'audio_files', 'audio_urls'].find((f) => fields.includes(f)) || null;

    return {
        id,
        name: prettyName,
        endpoint,
        mode,
        mediaCategory,
        category: raw.category || '',
        groupOf,
        family: raw.family || 'muapi',
        provider: 'muapi',
        price: typeof raw.cost === 'number' ? raw.cost : undefined,
        description: raw.description || '',
        inputFields: fields,
        requiredFields: Array.isArray(raw.required_fields) ? raw.required_fields : [],
        supportsAudio,
        audioField,
        imageField,
        lastImageField,
        videoListField,
        audioListField,
        supportsMultiRef: mode === 'ref2v' || imageField === 'images_list' || imageField === 'reference_images',
        maxImages: mode === 'ref2v' ? 9 : (imageField === 'images_list' ? 10 : (mode === 'i2i' || mode === 'i2v' ? 1 : 0)),
        aspectRatios: mediaCategory === 'video'
            ? ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']
            : ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'],
        durations: mediaCategory === 'video' ? [5, 10] : [],
        resolutions: mediaCategory === 'video' ? ['480p', '720p', '1080p'] : ['1k', '2k'],
        lipsyncInputType: mode === 'lipsync'
            ? (fields.includes('video_url') && !fields.includes('image_url') ? 'video' : 'image')
            : undefined,
    };
}

export function getMuapiSyncedModels(category = null) {
    const synced = getSyncedModels('muapi');
    if (!category) return synced;
    return synced.filter((m) => m.mediaCategory === category);
}

/**
 * Helper: apply audio toggle to Muapi video payload using the model's exact audio field name.
 */
export function applyMuapiAudioParam(payload, enableAudio, syncedModelMeta = null) {
    if (typeof enableAudio !== 'boolean') return;
    const fields = syncedModelMeta?.inputFields || [];
    if (fields.includes('generate_audio_switch')) {
        payload.generate_audio_switch = enableAudio;
    } else if (fields.includes('enable_audio')) {
        payload.enable_audio = enableAudio;
    } else if (fields.includes('sound')) {
        payload.sound = enableAudio ? 'on' : 'off';
    } else if (fields.includes('generate_audio') || fields.length === 0) {
        payload.generate_audio = enableAudio;
    }
}

export class MuapiClient {
    constructor() {
        // Ideally user provides this in settings
        this.baseUrl = (typeof import.meta !== 'undefined' && import.meta.env?.DEV) ? '' : 'https://api.muapi.ai';
    }

    getKey() {
        const key = (typeof window !== 'undefined' && window.__MUAPI_KEY__) || (typeof localStorage !== 'undefined' && localStorage.getItem('muapi_key'));
        if (!key) throw new Error('API Key missing. Please set it in Settings.');
        const trimmed = String(key).trim();
        // Header values must be ISO-8859-1 / visible ASCII; unicode here makes fetch() throw.
        if (!trimmed || !/^[\x21-\x7E]+$/.test(trimmed)) {
            throw new Error('Your API key contains invalid characters (spaces or non-ASCII). Please re-enter it in Settings.');
        }
        return trimmed;
    }

    async _postJson(url, key, payload, signal) {
        const fullUrl = url.startsWith('http')
            ? url
            : (hasElectronHttp() ? `https://api.muapi.ai${url}` : `${this.baseUrl}${url}`);
        return httpRequest({
            url: fullUrl,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': key,
            },
            body: JSON.stringify(payload),
            signal,
        });
    }

    /**
     * Generates an image (Text-to-Image or Image-to-Image)
     * @param {Object} params
     * @param {string} params.model
     * @param {string} params.prompt
     * @param {string} params.negative_prompt
     * @param {string} params.aspect_ratio
     * @param {number} params.steps
     * @param {number} params.guidance_scale
     * @param {number} params.seed
     * @param {string} [params.image_url] - If present, treats as Image-to-Image
     */
    async generateImage(params) {
        const key = this.getKey();

        // Resolve endpoint from model definition or synced catalog
        const syncedInfo = getMuapiSyncedModels('image').find((m) => m.id === params.model);
        const modelInfo = getModelById(params.model) || syncedInfo;
        const endpoint = modelInfo?.endpoint || params.model;
        const url = `${this.baseUrl}/api/v1/${endpoint}`;

        // Build payload matching the API's expected format
        const finalPayload = {
            prompt: params.prompt,
        };

        // Aspect ratio (send as string, the API handles it)
        if (params.aspect_ratio) {
            finalPayload.aspect_ratio = params.aspect_ratio;
        }

        // Resolution
        if (params.resolution) {
            finalPayload.resolution = params.resolution;
        }

        // Quality (used by seedream and similar models)
        if (params.quality) {
            finalPayload.quality = params.quality;
        }

        // Image-to-Image
        if (params.image_url) {
            finalPayload.image_url = params.image_url;
            finalPayload.strength = params.strength || 0.6;
        } else {
            finalPayload.image_url = null;
        }

        // Optional params if supported by model
        if (params.seed && params.seed !== -1) {
            finalPayload.seed = params.seed;
        }
        if (typeof params.enable_safety_checker === 'boolean') {
            finalPayload.enable_safety_checker = params.enable_safety_checker;
        }

        console.log('[Muapi] Requesting:', url);
        console.log('[Muapi] Payload:', finalPayload);

        try {
            // Step 1: Submit the task
            const response = await this._postJson(url, key, finalPayload, params.signal);

            if (!response.ok) {
                const errText = await response.text();
                console.error('[Muapi] API Error Body:', errText);
                throw new Error(formatApiError(response.status, response.statusText, errText));
            }

            const submitData = await response.json();
            console.log('[Muapi] Submit Response:', submitData);

            // Extract request_id for polling
            const requestId = submitData.request_id || submitData.id;
            if (!requestId) {
                // Some endpoints return the result directly
                return submitData;
            }

            // Notify caller of requestId so they can persist it before polling begins
            if (params.onRequestId) params.onRequestId(requestId);

            // Step 2: Poll for results
            console.log('[Muapi] Polling for results, request_id:', requestId);
            const result = await this.pollForResult(requestId, key);

            // Normalize: extract image URL from outputs array
            const imageUrl = result.outputs?.[0] || result.url || result.output?.url;
            console.log('[Muapi] Image URL:', imageUrl);
            return { ...result, url: imageUrl };

        } catch (error) {
            console.error("Muapi Client Error:", error);
            throw error;
        }
    }

    /**
     * Polls the predictions endpoint until the result is ready.
     * @param {string} requestId - The request ID from the submit response
     * @param {string} key - The API key
     * @param {number} maxAttempts - Maximum polling attempts (default 60 = ~2 min)
     * @param {number} interval - Polling interval in ms (default 2000)
     */
    async pollForResult(requestId, key, maxAttempts = 60, interval = 2000) {
        return pollForGenerationResult({
            baseUrl: this.baseUrl,
            requestId,
            apiKey: key,
            maxAttempts,
            interval,
        });
    }

    async generateVideo(params) {
        const key = this.getKey();

        const syncedInfo = getMuapiSyncedModels('video').find((m) => m.id === params.model);
        const modelInfo = getVideoModelById(params.model) || syncedInfo;
        const endpoint = modelInfo?.endpoint || params.model;
        const url = `${this.baseUrl}/api/v1/${endpoint}`;

        const finalPayload = {};

        if (params.prompt) finalPayload.prompt = params.prompt;
        if (params.request_id) finalPayload.request_id = params.request_id;
        if (params.aspect_ratio) finalPayload.aspect_ratio = params.aspect_ratio;
        if (params.duration) finalPayload.duration = params.duration;
        if (params.resolution) finalPayload.resolution = params.resolution;
        if (params.quality) finalPayload.quality = params.quality;
        if (params.mode) finalPayload.mode = params.mode;
        if (params.image_url) finalPayload.image_url = params.image_url;
        if (typeof params.enable_safety_checker === 'boolean') {
            finalPayload.enable_safety_checker = params.enable_safety_checker;
        }
        applyMuapiAudioParam(finalPayload, params.enable_audio ?? params.generate_audio, syncedInfo);

        console.log('[Muapi] Video Request:', url);
        console.log('[Muapi] Video Payload:', finalPayload);

        try {
            const response = await this._postJson(url, key, finalPayload, params.signal);

            if (!response.ok) {
                const errText = await response.text();
                console.error('[Muapi] API Error Body:', errText);
                throw new Error(formatApiError(response.status, response.statusText, errText));
            }

            const submitData = await response.json();
            console.log('[Muapi] Video Submit Response:', submitData);

            const requestId = submitData.request_id || submitData.id;
            if (!requestId) return submitData;

            if (params.onRequestId) params.onRequestId(requestId);

            console.log('[Muapi] Polling for video results, request_id:', requestId);
            const result = await this.pollForResult(requestId, key, 900, 2000);

            const videoUrl = result.outputs?.[0] || result.url || result.output?.url;
            console.log('[Muapi] Video URL:', videoUrl);
            return { ...result, url: videoUrl };

        } catch (error) {
            console.error("Muapi Video Client Error:", error);
            throw error;
        }
    }

    /**
     * Generates an image using an Image-to-Image model.
     * The model's imageField determines which payload key receives the uploaded image URL.
     * @param {Object} params
     * @param {string} params.model - i2iModel id
     * @param {string} params.image_url - The uploaded reference image URL
     * @param {string} [params.prompt] - Optional text prompt
     * @param {string} [params.aspect_ratio]
     * @param {string} [params.resolution]
     */
    async generateI2I(params) {
        const key = this.getKey();
        const syncedInfo = getMuapiSyncedModels('image').find((m) => m.id === params.model);
        const modelInfo = getI2IModelById(params.model) || syncedInfo;
        const endpoint = modelInfo?.endpoint || params.model;
        const url = `${this.baseUrl}/api/v1/${endpoint}`;

        const finalPayload = {};

        // Only include prompt if the model supports it and one was provided
        finalPayload.prompt = params.prompt || '';

        // Place the uploaded image(s) in the correct field for this model
        const imageField = modelInfo?.imageField || 'image_url';
        const imagesList = params.images_list?.length > 0 ? params.images_list : (params.image_url ? [params.image_url] : null);
        if (imagesList) {
            if (imageField === 'images_list' || imageField === 'reference_images') {
                finalPayload[imageField] = imagesList;
            } else {
                finalPayload[imageField] = imagesList[0];
            }
        }

        if (params.aspect_ratio) finalPayload.aspect_ratio = params.aspect_ratio;
        if (params.resolution) finalPayload.resolution = params.resolution;
        if (params.quality) finalPayload.quality = params.quality;
        if (typeof params.enable_safety_checker === 'boolean') {
            finalPayload.enable_safety_checker = params.enable_safety_checker;
        }

        console.log('[Muapi] I2I Request:', url);
        console.log('[Muapi] I2I Payload:', finalPayload);

        try {
            const response = await this._postJson(url, key, finalPayload, params.signal);

            if (!response.ok) {
                const errText = await response.text();
                throw new Error(formatApiError(response.status, response.statusText, errText));
            }

            const submitData = await response.json();
            console.log('[Muapi] I2I Submit Response:', submitData);

            const requestId = submitData.request_id || submitData.id;
            if (!requestId) return submitData;

            if (params.onRequestId) params.onRequestId(requestId);

            const result = await this.pollForResult(requestId, key);
            const imageUrl = result.outputs?.[0] || result.url || result.output?.url;
            console.log('[Muapi] I2I Result URL:', imageUrl);
            return { ...result, url: imageUrl };
        } catch (error) {
            console.error('Muapi I2I Error:', error);
            throw error;
        }
    }

    /**
     * Generates a video using an Image-to-Video or Reference-to-Video (Ref2V / Omni Reference) model.
     * Supports single start/end frames as well as multi-media reference arrays
     * (`images_list`, `videos_list`, `audios_list`).
     */
    async generateI2V(params) {
        const key = this.getKey();
        const syncedInfo = getMuapiSyncedModels('video').find((m) => m.id === params.model);
        const modelInfo = getI2VModelById(params.model) || getVideoModelById(params.model) || syncedInfo;
        const endpoint = modelInfo?.endpoint || params.model;
        const url = `${this.baseUrl}/api/v1/${endpoint}`;

        const finalPayload = {};

        if (params.prompt) finalPayload.prompt = params.prompt;

        // Place image(s) in the correct field for this model
        const isRef2V = params.mode === 'ref2v' || syncedInfo?.mode === 'ref2v' || (params.images_list && params.images_list.length > 1);
        const imageField = modelInfo?.imageField
            || syncedInfo?.imageField
            || (isRef2V ? 'images_list' : 'image_url');

        if (params.images_list && params.images_list.length > 0) {
            if (imageField === 'images_list' || imageField === 'reference_images') {
                finalPayload[imageField] = params.images_list;
            } else if (isRef2V) {
                finalPayload.images_list = params.images_list;
                finalPayload[imageField] = params.images_list[0];
            } else {
                finalPayload[imageField] = params.images_list[0];
            }
        } else if (params.image_url) {
            if (imageField === 'images_list' || imageField === 'reference_images') {
                finalPayload[imageField] = [params.image_url];
            } else {
                finalPayload[imageField] = params.image_url;
            }
        }

        // Optional end-frame image — supports models declaring lastImageField or synced metadata
        const lastImageField = modelInfo?.lastImageField || syncedInfo?.lastImageField || (params.last_image ? 'last_image' : null);
        if (lastImageField && params.last_image && !isRef2V) {
            if (lastImageField === 'images_list') {
                if (!finalPayload.images_list) finalPayload.images_list = [];
                if (finalPayload.images_list.indexOf(params.last_image) === -1) {
                    finalPayload.images_list.push(params.last_image);
                }
            } else {
                finalPayload[lastImageField] = params.last_image;
            }
        }

        // Multi-media Reference Videos & Reference Audios for Ref2V / Omni Reference models
        if (Array.isArray(params.videos_list) && params.videos_list.length > 0) {
            const vField = syncedInfo?.videoListField || 'videos_list';
            finalPayload[vField] = params.videos_list;
        }
        if (Array.isArray(params.audios_list) && params.audios_list.length > 0) {
            const aField = syncedInfo?.audioListField || 'audios_list';
            finalPayload[aField] = params.audios_list;
        }

        if (params.aspect_ratio) finalPayload.aspect_ratio = params.aspect_ratio;
        if (params.duration) finalPayload.duration = params.duration;
        if (params.resolution) finalPayload.resolution = params.resolution;
        if (params.quality) finalPayload.quality = params.quality;
        if (params.mode && !['t2v', 'i2v', 'ref2v'].includes(params.mode)) finalPayload.mode = params.mode;
        if (params.name) finalPayload.name = params.name;
        if (typeof params.enable_safety_checker === 'boolean') {
            finalPayload.enable_safety_checker = params.enable_safety_checker;
        }
        applyMuapiAudioParam(finalPayload, params.enable_audio ?? params.generate_audio, syncedInfo);

        console.log('[Muapi] I2V/Ref2V Request:', url);
        console.log('[Muapi] I2V/Ref2V Payload:', finalPayload);

        try {
            const response = await this._postJson(url, key, finalPayload, params.signal);

            if (!response.ok) {
                const errText = await response.text();
                throw new Error(formatApiError(response.status, response.statusText, errText));
            }

            const submitData = await response.json();
            console.log('[Muapi] I2V Submit Response:', submitData);

            const requestId = submitData.request_id || submitData.id;
            if (!requestId) return submitData;

            if (params.onRequestId) params.onRequestId(requestId);

            const result = await this.pollForResult(requestId, key, 900, 2000);
            const videoUrl = result.outputs?.[0] || result.url || result.output?.url;
            console.log('[Muapi] I2V Result URL:', videoUrl);
            return { ...result, url: videoUrl };
        } catch (error) {
            console.error('Muapi I2V Error:', error);
            throw error;
        }
    }

    /**
     * Uploads a file to muapi and returns the hosted URL.
     * @param {File} file - The image/video/audio file to upload
     * @returns {Promise<string>} The hosted URL of the uploaded file
     */
    async uploadFile(file) {
        const key = this.getKey();
        const url = `${this.baseUrl}/api/v1/upload_file`;

        const formData = new FormData();
        formData.append('file', file);

        console.log('[Muapi] Uploading file:', file.name);

        const response = await fetch(url, {
            method: 'POST',
            headers: { 'x-api-key': key },
            body: formData
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`File upload failed: ${response.status} - ${errText.slice(0, 100)}`);
        }

        const data = await response.json();
        console.log('[Muapi] Upload response:', data);

        const fileUrl = data.url || data.file_url || data.data?.url;
        if (!fileUrl) throw new Error('No URL returned from file upload');
        return fileUrl;
    }

    /**
     * Processes a video through a Video-to-Video model.
     */
    async processV2V(params) {
        const key = this.getKey();
        const modelInfo = getV2VModelById(params.model);
        const endpoint = modelInfo?.endpoint || params.model;
        const url = `${this.baseUrl}/api/v1/${endpoint}`;

        const videoField = modelInfo?.videoField || 'video_url';
        const finalPayload = { [videoField]: params.video_url };

        if (modelInfo?.imageField && params.image_url) {
            finalPayload[modelInfo.imageField] = params.image_url;
        }
        if (modelInfo?.hasPrompt && params.prompt) {
            finalPayload.prompt = params.prompt;
        }

        console.log('[Muapi] V2V Request:', url);
        console.log('[Muapi] V2V Payload:', finalPayload);

        try {
            const response = await this._postJson(url, key, finalPayload, params.signal);

            if (!response.ok) {
                const errText = await response.text();
                throw new Error(formatApiError(response.status, response.statusText, errText));
            }

            const submitData = await response.json();
            console.log('[Muapi] V2V Submit Response:', submitData);

            const requestId = submitData.request_id || submitData.id;
            if (!requestId) return submitData;

            if (params.onRequestId) params.onRequestId(requestId);

            const result = await this.pollForResult(requestId, key, 900, 2000);
            const videoUrl = result.outputs?.[0] || result.url || result.output?.url;
            console.log('[Muapi] V2V Result URL:', videoUrl);
            return { ...result, url: videoUrl };
        } catch (error) {
            console.error('Muapi V2V Error:', error);
            throw error;
        }
    }

    /**
     * Processes lipsync / speech-to-video generation.
     * Supports image+audio → video and video+audio → video models.
     */
    async processLipSync(params) {
        const key = this.getKey();
        const syncedInfo = getMuapiSyncedModels('lipsync').find((m) => m.id === params.model);
        const modelInfo = getLipSyncModelById(params.model) || syncedInfo;
        const endpoint = modelInfo?.endpoint || params.model;
        const url = `${this.baseUrl}/api/v1/${endpoint}`;

        const finalPayload = {};

        if (params.audio_url) finalPayload.audio_url = params.audio_url;
        if (params.image_url) finalPayload.image_url = params.image_url;
        if (params.video_url) finalPayload.video_url = params.video_url;
        if (modelInfo?.hasPrompt || params.prompt) finalPayload.prompt = params.prompt || '';
        if (params.resolution) finalPayload.resolution = params.resolution;
        if (params.seed !== undefined && params.seed !== -1) finalPayload.seed = params.seed;

        console.log('[Muapi] LipSync Request:', url);
        console.log('[Muapi] LipSync Payload:', finalPayload);

        try {
            const response = await this._postJson(url, key, finalPayload, params.signal);

            if (!response.ok) {
                const errText = await response.text();
                console.error('[Muapi] LipSync API Error:', errText);
                throw new Error(formatApiError(response.status, response.statusText, errText));
            }

            const submitData = await response.json();
            console.log('[Muapi] LipSync Submit Response:', submitData);

            const requestId = submitData.request_id || submitData.id;
            if (!requestId) return submitData;

            if (params.onRequestId) params.onRequestId(requestId);

            const result = await this.pollForResult(requestId, key, 900, 2000);
            const videoUrl = result.outputs?.[0] || result.url || result.output?.url;
            console.log('[Muapi] LipSync Result URL:', videoUrl);
            return { ...result, url: videoUrl };
        } catch (error) {
            console.error('Muapi LipSync Error:', error);
            throw error;
        }
    }

    /**
     * Generates Voice / TTS / Speech / Audio / SFX / Music via Muapi Audio endpoints.
     */
    async generateVoiceAudio(params) {
        const key = this.getKey();
        const syncedInfo = getMuapiSyncedModels('voice').find((m) => m.id === params.model)
            || MUAPI_CURATED_VOICE_MODELS.find((m) => m.id === params.model);
        const endpoint = syncedInfo?.endpoint || params.model;
        const url = `${this.baseUrl}/api/v1/${endpoint}`;
        const fields = syncedInfo?.inputFields || [];

        const finalPayload = {};
        if (params.prompt) {
            if (fields.includes('script') && !fields.includes('prompt')) finalPayload.script = params.prompt;
            else finalPayload.prompt = params.prompt;
        }
        if (params.voice_id) finalPayload.voice_id = params.voice_id;
        if (params.audio_url) finalPayload.audio_url = params.audio_url;
        if (params.language_code) finalPayload.language_code = params.language_code;
        if (params.emotion) finalPayload.emotion = params.emotion;
        if (params.style) finalPayload.style = params.style;
        if (Number.isFinite(Number(params.speed)) && Number(params.speed) > 0) finalPayload.speed = Number(params.speed);
        if (Number.isFinite(Number(params.duration)) && Number(params.duration) > 0) finalPayload.duration = Number(params.duration);

        console.log('[Muapi] Voice/Audio Request:', url);
        console.log('[Muapi] Voice/Audio Payload:', finalPayload);

        const response = await this._postJson(url, key, finalPayload, params.signal);
        if (!response.ok) {
            const errText = await response.text();
            throw new Error(formatApiError(response.status, response.statusText, errText));
        }

        const submitData = await response.json();
        const requestId = submitData.request_id || submitData.id;
        if (!requestId) {
            const directUrl = submitData.outputs?.[0] || submitData.url || submitData.audio_url || submitData.output?.url;
            return { ...submitData, url: directUrl };
        }

        if (params.onRequestId) params.onRequestId(requestId);

        const result = await this.pollForResult(requestId, key, 300, 2000);
        const audioUrl = result.outputs?.[0] || result.url || result.audio_url || result.output?.url;
        return { ...result, url: audioUrl };
    }

    getDimensionsFromAR(ar) {
        // Base unit 1024 (Flux standard)
        switch (ar) {
            case '1:1': return [1024, 1024];
            case '16:9': return [1280, 720]; // 1024*1024 area approx
            case '9:16': return [720, 1280];
            case '4:3': return [1152, 864];
            case '3:2': return [1216, 832];
            case '21:9': return [1536, 640];
            default: return [1024, 1024];
        }
    }
}

export const muapi = new MuapiClient();

/**
 * Syncs live Muapi.ai models from GET https://api.muapi.ai/api/v1/models,
 * normalizes image/video/ref2v/lipsync/voice models, and caches them in providerStore.
 * In browser/PWA environments where api.muapi.ai blocks CORS preflight, cleanly
 * falls back to simple GET / bundled snapshot or surfaces an actionable error.
 */
export async function syncMuapiModels() {
    const key = muapi.getKey();
    const useElectronProxy = typeof window !== 'undefined' && Boolean(window.dreamfield?.http?.request);
    const primaryUrl = useElectronProxy
        ? 'https://api.muapi.ai/api/v1/models'
        : `${muapi.baseUrl}/api/v1/models`;

    let resp = null;
    let lastNetworkErr = null;

    try {
        resp = await httpRequest({
            url: primaryUrl,
            method: 'GET',
            headers: {
                'x-api-key': key,
                Authorization: `Bearer ${key}`,
            },
            timeoutMs: 60_000,
        });
    } catch (err) {
        lastNetworkErr = err;
    }

    // Retry without custom headers (avoids CORS preflight if server allows simple GET)
    if (!resp && !useElectronProxy) {
        try {
            resp = await httpRequest({
                url: primaryUrl,
                method: 'GET',
                headers: {},
                timeoutMs: 30_000,
            });
        } catch (err) {
            lastNetworkErr = err;
        }
    }

    // Optional same-origin static snapshot fallback for GitHub Pages / PWA hosting
    if (!resp && !useElectronProxy && typeof fetch === 'function') {
        try {
            const localResp = await fetch('./muapi-models.json');
            if (localResp.ok) {
                const localData = await localResp.json().catch(() => ({}));
                const localList = Array.isArray(localData)
                    ? localData
                    : (Array.isArray(localData.models) ? localData.models : (Array.isArray(localData.data) ? localData.data : []));
                if (localList.length > 0) {
                    const normalized = localList.map((m) => (m.provider === 'muapi' ? m : normalizeMuapiModel(m))).filter(Boolean);
                    setSyncedModels('muapi', normalized);
                    return normalized;
                }
            }
        } catch (_) { /* ignore */ }
    }

    if (!resp) {
        const msg = String(lastNetworkErr?.message || 'Failed to fetch');
        if (/failed to fetch|networkerror|load failed|cors/i.test(msg) && !useElectronProxy) {
            throw new Error(
                'Muapi.ai blocked this browser request (CORS policy on api.muapi.ai/api/v1/models). ' +
                'Use the Dreamfield-Studio Desktop app or Android APK (native HTTP bypasses CORS), ' +
                'or configure a Mobile / Browser CORS Proxy URL in Settings → API Providers.'
            );
        }
        throw lastNetworkErr || new Error('Failed to sync Muapi.ai models.');
    }

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
        throw new Error(formatApiError(resp.status, resp.statusText, data?.detail || data?.message || ''));
    }

    const rawList = Array.isArray(data.models)
        ? data.models
        : (Array.isArray(data.data) ? data.data : []);

    const normalized = rawList
        .map(normalizeMuapiModel)
        .filter(Boolean);

    setSyncedModels('muapi', normalized);
    return normalized;
}

