import { muapi, syncMuapiModels, getMuapiSyncedModels, MUAPI_CURATED_VOICE_MODELS } from '../muapi.js';
import {
    t2iModels, i2iModels, t2vModels, i2vModels, lipsyncModels,
    getAspectRatiosForModel, getResolutionsForModel, getQualityFieldForModel,
    getAspectRatiosForI2IModel, getResolutionsForI2IModel, getQualityFieldForI2IModel, getMaxImagesForI2IModel,
    getAspectRatiosForVideoModel, getDurationsForModel, getResolutionsForVideoModel,
    getAspectRatiosForI2VModel, getDurationsForI2VModel, getResolutionsForI2VModel,
    getResolutionsForLipSyncModel,
} from '../models.js';
import { localAI, isLocalAIAvailable } from '../localInferenceClient.js';
import { LOCAL_MODEL_CATALOG, localT2VModels, localI2VModels } from '../localModels.js';
import { getCustomProviders, getProviderApiKey } from './providerStore.js';
import {
    getWavespeedModels,
    generateWavespeedImage,
    generateWavespeedVideo,
    generateWavespeedVoiceAudio,
    generateWavespeedLipSync,
    uploadWavespeedFile,
    syncWavespeedModels,
} from './wavespeedClient.js';
import { getSirayModels, generateSirayImage, generateSirayVideo, uploadSirayFile, syncSirayModels } from './sirayClient.js';
import {
    generateCustomImage,
    generateCustomVideo,
    uploadCustomFile,
    syncCustomProviderModels,
    normalizeCustomModelEntry,
} from './customApiClient.js';
import { fileToDataUrl } from './httpClient.js';

export const BUILTIN_PROVIDERS = [
    { id: 'muapi', name: 'Muapi.ai', badge: 'MU', color: '#22d3ee', docsUrl: 'https://muapi.ai/access-keys' },
    { id: 'wavespeed', name: 'WaveSpeedAI', badge: 'WS', color: '#f59e0b', docsUrl: 'https://wavespeed.ai/accesskey' },
    { id: 'siray', name: 'Siray.ai', badge: 'SR', color: '#a855f7', docsUrl: 'https://siray.ai/' },
];

export function getAllProviders() {
    const list = BUILTIN_PROVIDERS.map((p) => ({
        ...p,
        hasKey: Boolean(getProviderApiKey(p.id)),
        isBuiltin: true,
    }));

    getCustomProviders().forEach((cp) => {
        if (cp.enabled === false) return;
        list.push({
            id: cp.id,
            name: cp.name,
            badge: 'API',
            color: '#10b981',
            isCustom: true,
            protocol: cp.protocol,
            baseUrl: cp.baseUrl,
            hasKey: Boolean(cp.apiKey || cp.authType === 'none'),
        });
    });

    if (isLocalAIAvailable()) {
        list.push({
            id: 'local',
            name: 'Local AI',
            badge: '⚡',
            color: '#34d399',
            isLocal: true,
            hasKey: true,
        });
    }

    return list;
}

export function getProviderMeta(providerId) {
    return getAllProviders().find((p) => p.id === providerId) || {
        id: providerId,
        name: providerId,
        badge: 'AI',
        color: '#22d3ee',
    };
}

function isMuapiRef2VDefinition(m) {
    const id = String(m?.id || '');
    const inputs = m?.inputs || {};
    return /(omni-reference|reference-to-video|ref2v|multi-ref)/i.test(id)
        || Boolean(inputs.videos_list || inputs.reference_videos || inputs.audios_list || inputs.reference_audios || (inputs.images_list && /reference|omni/i.test(id)));
}

function doesMuapiVideoSupportAudio(m) {
    const inputs = m?.inputs || {};
    return Boolean(inputs.generate_audio || inputs.enable_audio || inputs.generate_audio_switch || inputs.sound || inputs.audio_setting);
}

/**
 * Returns unified normalized image models across all providers (or a single provider).
 */
export function getUnifiedImageModels({ providerFilter = 'all' } = {}) {
    const models = [];

    if (providerFilter === 'all' || providerFilter === 'muapi') {
        const syncedImg = getMuapiSyncedModels('image');
        const syncedById = new Map(syncedImg.map((m) => [m.id, m]));
        const seenIds = new Set();

        t2iModels.forEach((m) => {
            const live = syncedById.get(m.id);
            seenIds.add(`t2i::${m.id}`);
            models.push({
                key: `muapi::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'muapi',
                providerName: 'Muapi.ai',
                mode: 't2i',
                family: m.family || live?.family || 'muapi',
                price: typeof live?.price === 'number' ? live.price : undefined,
                aspectRatios: getAspectRatiosForModel(m.id),
                resolutions: getResolutionsForModel(m.id),
                qualityField: getQualityFieldForModel(m.id),
                maxImages: 0,
            });
        });
        i2iModels.forEach((m) => {
            const live = syncedById.get(m.id);
            seenIds.add(`i2i::${m.id}`);
            models.push({
                key: `muapi::i2i::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'muapi',
                providerName: 'Muapi.ai',
                mode: 'i2i',
                family: m.family || live?.family || 'muapi',
                price: typeof live?.price === 'number' ? live.price : undefined,
                aspectRatios: getAspectRatiosForI2IModel(m.id),
                resolutions: getResolutionsForI2IModel(m.id),
                qualityField: getQualityFieldForI2IModel(m.id),
                maxImages: getMaxImagesForI2IModel(m.id),
            });
        });
        // Add newly synced live Muapi image models not in static catalog
        syncedImg.forEach((live) => {
            const tag = `${live.mode}::${live.id}`;
            if (seenIds.has(tag)) return;
            seenIds.add(tag);
            models.push({
                key: live.mode === 'i2i' ? `muapi::i2i::${live.id}` : `muapi::${live.id}`,
                id: live.id,
                name: live.name,
                provider: 'muapi',
                providerName: 'Muapi.ai',
                mode: live.mode,
                family: live.family || 'muapi',
                price: live.price,
                aspectRatios: live.aspectRatios || ['1:1', '16:9', '9:16', '4:3', '3:4'],
                resolutions: live.resolutions || ['1k', '2k'],
                maxImages: live.mode === 'i2i' ? (live.maxImages || 10) : 0,
                isSyncedLive: true,
            });
        });
    }

    if (providerFilter === 'all' || providerFilter === 'wavespeed') {
        getWavespeedModels('image').forEach((m) => {
            models.push({
                key: `wavespeed::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'wavespeed',
                providerName: 'WaveSpeedAI',
                mode: m.mode || 't2i',
                family: m.family || 'wavespeed',
                price: m.price,
                aspectRatios: m.aspectRatios || ['1:1', '16:9', '9:16', '4:3', '3:4'],
                resolutions: m.resolutions || [],
                maxImages: m.mode === 'i2i' ? (m.maxImages || 10) : 0,
            });
        });
    }

    if (providerFilter === 'all' || providerFilter === 'siray') {
        getSirayModels('image').forEach((m) => {
            models.push({
                key: `siray::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'siray',
                providerName: 'Siray.ai',
                mode: m.mode || 't2i',
                family: m.family || 'siray',
                aspectRatios: m.aspectRatios || ['1:1', '16:9', '9:16', '4:3', '3:4'],
                resolutions: m.resolutions || ['1k', '2k'],
                maxImages: m.mode === 'i2i' ? (m.maxImages || 10) : 0,
            });
        });
    }

    // Custom providers (image + untagged manual models)
    getCustomProviders().forEach((cp) => {
        if (cp.enabled === false) return;
        if (providerFilter !== 'all' && providerFilter !== cp.id) return;
        const cpModels = cp.models?.length ? cp.models : [{ id: 'gpt-image-1', name: 'Default Model (edit in Settings)', mode: 't2i', mediaType: 'image' }];
        cpModels.forEach((raw) => {
            const m = normalizeCustomModelEntry(raw);
            if (!m) return;
            if (m.mediaType === 'video' || m.mediaType === 'audio' || m.mediaType === 'lipsync') return;
            models.push({
                key: `${cp.id}::${m.id}`,
                id: m.id,
                name: m.name,
                provider: cp.id,
                providerName: cp.name,
                mode: m.mode === 'i2i' ? 'i2i' : 't2i',
                supportsBoth: true,
                family: cp.protocol || 'custom',
                price: m.price,
                aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'],
                resolutions: ['standard', 'hd'],
                maxImages: 4,
            });
        });
    });

    if (isLocalAIAvailable() && (providerFilter === 'all' || providerFilter === 'local')) {
        LOCAL_MODEL_CATALOG.filter((m) => m.type !== 'video').forEach((m) => {
            models.push({
                key: `local::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'local',
                providerName: 'Local AI',
                mode: 't2i',
                family: m.family || m.type || 'local',
                featured: Boolean(m.featured),
                defaultSteps: m.defaultSteps,
                defaultGuidance: m.defaultGuidance,
                aspectRatios: m.aspectRatios || ['1:1', '16:9', '9:16'],
                resolutions: [],
                maxImages: 0,
            });
        });
    }

    return models;
}

/**
 * Returns unified video models across Muapi, WaveSpeed, Siray, and Local Wan2GP.
 * Supports `t2v`, `i2v`, and `ref2v` (multi-media reference) modes.
 */
export function getUnifiedVideoModels({ providerFilter = 'all' } = {}) {
    const models = [];

    if (providerFilter === 'all' || providerFilter === 'muapi') {
        const syncedVid = getMuapiSyncedModels('video');
        const syncedById = new Map(syncedVid.map((m) => [m.id, m]));
        const seenIds = new Set();

        t2vModels.forEach((m) => {
            const live = syncedById.get(m.id);
            const isRef = isMuapiRef2VDefinition(m) || live?.mode === 'ref2v';
            const mode = isRef ? 'ref2v' : 't2v';
            seenIds.add(`${mode}::${m.id}`);
            seenIds.add(m.id);
            models.push({
                key: isRef ? `muapi::ref2v::${m.id}` : `muapi::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'muapi',
                providerName: 'Muapi.ai',
                mode,
                family: m.family || live?.family || 'muapi',
                price: typeof live?.price === 'number' ? live.price : undefined,
                supportsAudio: doesMuapiVideoSupportAudio(m) || Boolean(live?.supportsAudio),
                supportsMultiRef: isRef || Boolean(live?.supportsMultiRef),
                maxImages: isRef ? 9 : 0,
                aspectRatios: getAspectRatiosForVideoModel(m.id),
                durations: getDurationsForModel(m.id),
                resolutions: getResolutionsForVideoModel(m.id),
            });
        });
        i2vModels.forEach((m) => {
            const live = syncedById.get(m.id);
            const isRef = isMuapiRef2VDefinition(m) || live?.mode === 'ref2v';
            const mode = isRef ? 'ref2v' : 'i2v';
            seenIds.add(`${mode}::${m.id}`);
            seenIds.add(m.id);
            models.push({
                key: `muapi::${mode}::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'muapi',
                providerName: 'Muapi.ai',
                mode,
                family: m.family || live?.family || 'muapi',
                price: typeof live?.price === 'number' ? live.price : undefined,
                supportsAudio: doesMuapiVideoSupportAudio(m) || Boolean(live?.supportsAudio),
                supportsMultiRef: isRef || Boolean(live?.supportsMultiRef) || m.imageField === 'images_list',
                maxImages: isRef ? 9 : (m.imageField === 'images_list' ? 9 : 1),
                aspectRatios: getAspectRatiosForI2VModel(m.id),
                durations: getDurationsForI2VModel(m.id),
                resolutions: getResolutionsForI2VModel(m.id),
            });
        });
        // Add newly synced live Muapi video / ref2v models
        syncedVid.forEach((live) => {
            if (seenIds.has(live.id)) return;
            seenIds.add(live.id);
            models.push({
                key: `muapi::${live.mode}::${live.id}`,
                id: live.id,
                name: live.name,
                provider: 'muapi',
                providerName: 'Muapi.ai',
                mode: live.mode || 't2v',
                family: live.family || 'muapi',
                price: live.price,
                supportsAudio: Boolean(live.supportsAudio),
                supportsMultiRef: Boolean(live.supportsMultiRef) || live.mode === 'ref2v',
                maxImages: live.maxImages || (live.mode === 'ref2v' ? 9 : 1),
                aspectRatios: live.aspectRatios || ['16:9', '9:16', '1:1', '4:3', '3:4'],
                durations: live.durations || [5, 10],
                resolutions: live.resolutions || ['480p', '720p', '1080p'],
                isSyncedLive: true,
            });
        });
    }

    if (providerFilter === 'all' || providerFilter === 'wavespeed') {
        getWavespeedModels('video').forEach((m) => {
            models.push({
                key: `wavespeed::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'wavespeed',
                providerName: 'WaveSpeedAI',
                mode: m.mode || 't2v',
                family: m.family || 'wavespeed',
                price: m.price,
                supportsAudio: Boolean(m.supportsAudio),
                supportsMultiRef: Boolean(m.supportsMultiRef) || m.mode === 'ref2v',
                maxImages: m.maxImages || (m.mode === 'ref2v' ? 7 : 1),
                aspectRatios: m.aspectRatios || ['16:9', '9:16', '1:1'],
                durations: m.durations || [5, 10],
                resolutions: m.resolutions || ['720p'],
            });
        });
    }

    if (providerFilter === 'all' || providerFilter === 'siray') {
        getSirayModels('video').forEach((m) => {
            models.push({
                key: `siray::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'siray',
                providerName: 'Siray.ai',
                mode: m.mode || 't2v',
                family: m.family || 'siray',
                supportsAudio: m.supportsAudio !== false,
                supportsMultiRef: Boolean(m.supportsMultiRef) || m.mode === 'ref2v',
                maxImages: m.maxImages || (m.mode === 'ref2v' ? 9 : 1),
                aspectRatios: m.aspectRatios || ['16:9', '9:16', '1:1'],
                durations: m.durations || [5, 10],
                resolutions: m.resolutions || ['480p', '720p', '1080p'],
            });
        });
    }

    // Custom providers (video models + fallback manual models when provider is selected)
    getCustomProviders().forEach((cp) => {
        if (cp.enabled === false) return;
        if (providerFilter !== 'all' && providerFilter !== cp.id) return;
        const normalizedList = (Array.isArray(cp.models) ? cp.models : [])
            .map(normalizeCustomModelEntry)
            .filter(Boolean);
        const explicitVideos = normalizedList.filter((m) =>
            m.mediaType === 'video' || ['t2v', 'i2v', 'ref2v'].includes(m.mode)
        );
        // If user manually added comma-separated IDs without video keywords, still surface them when browsing that provider tab
        const toInclude = explicitVideos.length > 0
            ? explicitVideos
            : (providerFilter === cp.id ? normalizedList : []);
        toInclude.forEach((m) => {
            const vMode = ['t2v', 'i2v', 'ref2v'].includes(m.mode) ? m.mode : 't2v';
            models.push({
                key: `${cp.id}::${vMode}::${m.id}`,
                id: m.id,
                name: m.name,
                provider: cp.id,
                providerName: cp.name,
                mode: vMode,
                family: cp.protocol || 'custom',
                price: m.price,
                supportsAudio: Boolean(m.supportsAudio),
                supportsMultiRef: Boolean(m.supportsMultiRef) || vMode === 'ref2v',
                maxImages: (Boolean(m.supportsMultiRef) || vMode === 'ref2v') ? 9 : 1,
                aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
                durations: [5, 10, 15, 20, 30, 45],
                resolutions: ['480p', '720p', '1080p'],
            });
        });
    });

    if (isLocalAIAvailable() && (providerFilter === 'all' || providerFilter === 'local')) {
        [...localT2VModels.map((m) => ({ ...m, mode: 't2v' })), ...localI2VModels.map((m) => ({ ...m, mode: 'i2v' }))].forEach((m) => {
            models.push({
                key: `local::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'local',
                providerName: 'Local AI',
                mode: m.mode,
                family: m.family || 'wan2gp',
                aspectRatios: m.aspectRatios || ['16:9', '9:16', '1:1'],
                durations: [],
                resolutions: [],
            });
        });
    }

    return models;
}

/**
 * Unified Lip Sync / Talking Avatar models across all providers that support lip sync.
 */
export function getUnifiedLipSyncModels({ providerFilter = 'all' } = {}) {
    const models = [];

    if (providerFilter === 'all' || providerFilter === 'muapi') {
        const synced = getMuapiSyncedModels('lipsync');
        const syncedById = new Map(synced.map((m) => [m.id, m]));
        const seen = new Set();

        lipsyncModels.forEach((m) => {
            const live = syncedById.get(m.id);
            seen.add(m.id);
            models.push({
                key: `muapi::lipsync::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'muapi',
                providerName: 'Muapi.ai',
                category: m.category || 'image',
                description: m.description || live?.description || '',
                price: typeof live?.price === 'number' ? live.price : undefined,
                hasPrompt: Boolean(m.hasPrompt),
                hasSeed: Boolean(m.hasSeed),
                resolutions: getResolutionsForLipSyncModel(m.id),
                defaultResolution: m.inputs?.resolution?.default || '480p',
            });
        });

        synced.forEach((live) => {
            if (seen.has(live.id)) return;
            seen.add(live.id);
            models.push({
                key: `muapi::lipsync::${live.id}`,
                id: live.id,
                name: live.name,
                provider: 'muapi',
                providerName: 'Muapi.ai',
                category: live.lipsyncInputType || 'image',
                description: live.description || '',
                price: live.price,
                hasPrompt: live.inputFields?.includes('prompt') ?? true,
                hasSeed: live.inputFields?.includes('seed') ?? false,
                resolutions: ['480p', '720p'],
                defaultResolution: '480p',
                isSyncedLive: true,
            });
        });
    }

    if (providerFilter === 'all' || providerFilter === 'wavespeed') {
        getWavespeedModels('lipsync').forEach((m) => {
            models.push({
                key: `wavespeed::lipsync::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'wavespeed',
                providerName: 'WaveSpeedAI',
                category: m.lipsyncInputType || 'image',
                description: m.description || '',
                price: m.price,
                hasPrompt: true,
                hasSeed: true,
                resolutions: m.resolutions?.length ? m.resolutions : ['480p', '720p'],
                defaultResolution: m.resolutions?.[0] || '720p',
            });
        });
    }

    if (providerFilter === 'all' || providerFilter === 'siray') {
        getSirayModels('lipsync').forEach((m) => {
            models.push({
                key: `siray::lipsync::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'siray',
                providerName: 'Siray.ai',
                category: 'image',
                description: m.description || '',
                hasPrompt: true,
                resolutions: m.resolutions || ['720p'],
                defaultResolution: '720p',
            });
        });
    }

    return models;
}

/**
 * Unified Voice, TTS, Voice Cloning, SFX & Audio models across all APIs
 * that offer Voice/Audio services (like Higgsfield's Audio section).
 */
export function getUnifiedVoiceModels({ providerFilter = 'all' } = {}) {
    const models = [];

    if (providerFilter === 'all' || providerFilter === 'muapi') {
        const synced = getMuapiSyncedModels('voice');
        const byId = new Map();
        MUAPI_CURATED_VOICE_MODELS.forEach((m) => {
            byId.set(m.id, {
                key: `muapi::voice::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'muapi',
                providerName: 'Muapi.ai',
                mode: m.mode || 'voice',
                family: m.family || 'muapi',
                price: m.price,
                description: m.description || '',
                inputFields: m.inputFields || ['prompt'],
            });
        });
        synced.forEach((live) => {
            const prev = byId.get(live.id);
            byId.set(live.id, {
                key: `muapi::voice::${live.id}`,
                id: live.id,
                name: prev?.name || live.name,
                provider: 'muapi',
                providerName: 'Muapi.ai',
                mode: live.mode || prev?.mode || 'voice',
                family: live.family || prev?.family || 'muapi',
                price: typeof live.price === 'number' ? live.price : prev?.price,
                description: live.description || prev?.description || '',
                inputFields: live.inputFields?.length ? live.inputFields : (prev?.inputFields || ['prompt']),
                isSyncedLive: true,
            });
        });
        byId.forEach((m) => models.push(m));
    }

    if (providerFilter === 'all' || providerFilter === 'wavespeed') {
        getWavespeedModels('voice').forEach((m) => {
            models.push({
                key: `wavespeed::voice::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'wavespeed',
                providerName: 'WaveSpeedAI',
                mode: m.mode || 'voice',
                family: m.family || 'wavespeed',
                price: m.price,
                description: m.description || '',
                inputFields: m.schemaProps || ['prompt', 'voice_id'],
            });
        });
    }

    if (providerFilter === 'all' || providerFilter === 'siray') {
        getSirayModels('voice').forEach((m) => {
            models.push({
                key: `siray::voice::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'siray',
                providerName: 'Siray.ai',
                mode: m.mode || 'voice',
                family: m.family || 'siray',
                price: m.price,
                description: m.description || '',
                inputFields: ['prompt', 'voice_id'],
            });
        });
    }

    // Custom providers that explicitly expose voice/audio/tts models
    getCustomProviders().forEach((cp) => {
        if (cp.enabled === false) return;
        if (providerFilter !== 'all' && providerFilter !== cp.id) return;
        const voiceModels = (cp.models || []).filter((m) => {
            const id = typeof m === 'string' ? m : (m.id || '');
            return /tts|speech|voice|audio|elevenlabs|whisper|kokoro|suno|music/i.test(id);
        });
        voiceModels.forEach((m) => {
            const id = typeof m === 'string' ? m : m.id;
            const name = typeof m === 'string' ? m : (m.name || m.id);
            models.push({
                key: `${cp.id}::voice::${id}`,
                id,
                name,
                provider: cp.id,
                providerName: cp.name,
                mode: 'voice',
                family: 'custom',
                description: `Voice / Audio model on ${cp.name}`,
                inputFields: ['prompt', 'voice_id'],
            });
        });
    });

    return models;
}

/**
 * Returns only providers that have Voice/Audio or Lip Sync capabilities
 * (so APIs appear in the Lip Sync & Voice section dynamically if they have Voice services).
 */
export function getVoiceAndLipSyncProviders() {
    const lipSyncModels = getUnifiedLipSyncModels();
    const voiceModels = getUnifiedVoiceModels();
    const allProviders = getAllProviders();

    return allProviders
        .map((p) => {
            const lsCount = lipSyncModels.filter((m) => m.provider === p.id).length;
            const voiceCount = voiceModels.filter((m) => m.provider === p.id).length;
            return {
                ...p,
                lipSyncCount: lsCount,
                voiceCount,
                hasLipSync: lsCount > 0,
                hasVoice: voiceCount > 0,
            };
        })
        .filter((p) => p.hasLipSync || p.hasVoice);
}

export async function uploadFileForProvider(providerId, file) {
    if (providerId === 'muapi') return muapi.uploadFile(file);
    if (providerId === 'wavespeed') return uploadWavespeedFile(file);
    if (providerId === 'siray') return uploadSirayFile(file);
    if (providerId === 'local') return URL.createObjectURL(file);
    if (providerId?.startsWith('custom_')) return uploadCustomFile(file);
    return fileToDataUrl(file);
}

export async function syncModelsForProvider(providerId) {
    if (providerId === 'muapi') return syncMuapiModels();
    if (providerId === 'wavespeed') return syncWavespeedModels();
    if (providerId === 'siray') return syncSirayModels();
    if (providerId?.startsWith('custom_')) return syncCustomProviderModels(providerId);
    return [];
}

export async function generateImageUnified(params) {
    const provider = params.provider || 'muapi';

    if (provider === 'local') {
        const unsub = localAI.onProgress((p) => params.onProgress?.(p));
        try {
            const res = await localAI.generate({
                model: params.model,
                prompt: params.prompt,
                negative_prompt: params.negative_prompt || undefined,
                aspect_ratio: params.aspect_ratio,
                steps: params.steps,
                guidance_scale: params.guidance_scale,
                seed: params.seed,
            });
            if (!res?.url) throw new Error('No output returned from local generation.');
            return { id: `local_${Date.now()}`, url: res.url, outputs: [res.url], seed: res.seed };
        } finally {
            unsub();
        }
    }

    if (provider === 'wavespeed') {
        return generateWavespeedImage(params);
    }

    if (provider === 'siray') {
        return generateSirayImage(params);
    }

    if (provider.startsWith('custom_')) {
        return generateCustomImage(provider, params);
    }

    // Default: Muapi.ai
    const useI2I = params.mode === 'i2i' && (params.images_list?.length > 0 || params.image_url);
    if (useI2I) {
        const genParams = {
            model: params.model,
            prompt: params.prompt,
            images_list: params.images_list,
            image_url: params.images_list?.[0] || params.image_url,
            aspect_ratio: params.aspect_ratio,
            enable_safety_checker: Boolean(params.enable_safety_checker),
            signal: params.signal,
            onRequestId: params.onRequestId,
        };
        const qField = getQualityFieldForI2IModel(params.model);
        if (qField && params.resolution) genParams[qField] = params.resolution;
        return muapi.generateI2I(genParams);
    }

    const genParams = {
        model: params.model,
        prompt: params.prompt,
        aspect_ratio: params.aspect_ratio,
        seed: params.seed,
        enable_safety_checker: Boolean(params.enable_safety_checker),
        signal: params.signal,
        onRequestId: params.onRequestId,
    };
    const qField = getQualityFieldForModel(params.model);
    if (qField && params.resolution) genParams[qField] = params.resolution;
    return muapi.generateImage(genParams);
}

export async function generateVideoUnified(params) {
    const provider = params.provider || 'muapi';
    if (provider === 'wavespeed') return generateWavespeedVideo(params);
    if (provider === 'siray') return generateSirayVideo(params);
    if (provider.startsWith('custom_')) return generateCustomVideo(provider, params);
    if (provider === 'local') {
        const unsub = localAI.onProgress((p) => params.onProgress?.(p));
        try {
            const res = await localAI.generate({
                model: params.model,
                prompt: params.prompt,
                aspect_ratio: params.aspect_ratio,
                image_url: params.image_url,
            });
            if (!res?.url) throw new Error('No output returned from local video generation.');
            return { id: `local_${Date.now()}`, url: res.url, outputs: [res.url] };
        } finally {
            unsub();
        }
    }
    const hasMediaRefs = Boolean(
        params.image_url ||
        (Array.isArray(params.images_list) && params.images_list.length > 0) ||
        (Array.isArray(params.videos_list) && params.videos_list.length > 0) ||
        (Array.isArray(params.audios_list) && params.audios_list.length > 0)
    );
    if (params.mode === 'ref2v' || (params.mode === 'i2v' && hasMediaRefs) || hasMediaRefs) {
        return muapi.generateI2V(params);
    }
    return muapi.generateVideo(params);
}

export async function generateLipSyncUnified(params) {
    const provider = params.provider || 'muapi';
    if (provider === 'wavespeed') return generateWavespeedLipSync(params);
    return muapi.processLipSync(params);
}

export async function generateVoiceAudioUnified(params) {
    const provider = params.provider || 'muapi';
    if (provider === 'wavespeed') return generateWavespeedVoiceAudio(params);
    return muapi.generateVoiceAudio(params);
}

