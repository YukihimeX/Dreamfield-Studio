import { muapi } from '../muapi.js';
import {
    t2iModels, i2iModels, t2vModels, i2vModels,
    getAspectRatiosForModel, getResolutionsForModel, getQualityFieldForModel,
    getAspectRatiosForI2IModel, getResolutionsForI2IModel, getQualityFieldForI2IModel, getMaxImagesForI2IModel,
    getAspectRatiosForVideoModel, getDurationsForModel, getResolutionsForVideoModel,
    getAspectRatiosForI2VModel, getDurationsForI2VModel, getResolutionsForI2VModel,
} from '../models.js';
import { localAI, isLocalAIAvailable } from '../localInferenceClient.js';
import { LOCAL_MODEL_CATALOG, localT2VModels, localI2VModels } from '../localModels.js';
import { getCustomProviders, getProviderApiKey } from './providerStore.js';
import { getWavespeedModels, generateWavespeedImage, generateWavespeedVideo, uploadWavespeedFile, syncWavespeedModels } from './wavespeedClient.js';
import { getSirayModels, generateSirayImage, generateSirayVideo, uploadSirayFile, syncSirayModels } from './sirayClient.js';
import { generateCustomImage, uploadCustomFile, syncCustomProviderModels } from './customApiClient.js';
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

/**
 * Returns unified normalized image models across all providers (or a single provider).
 */
export function getUnifiedImageModels({ providerFilter = 'all' } = {}) {
    const models = [];

    if (providerFilter === 'all' || providerFilter === 'muapi') {
        t2iModels.forEach((m) => {
            models.push({
                key: `muapi::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'muapi',
                providerName: 'Muapi.ai',
                mode: 't2i',
                family: m.family || 'muapi',
                aspectRatios: getAspectRatiosForModel(m.id),
                resolutions: getResolutionsForModel(m.id),
                qualityField: getQualityFieldForModel(m.id),
                maxImages: 0,
            });
        });
        i2iModels.forEach((m) => {
            models.push({
                key: `muapi::i2i::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'muapi',
                providerName: 'Muapi.ai',
                mode: 'i2i',
                family: m.family || 'muapi',
                aspectRatios: getAspectRatiosForI2IModel(m.id),
                resolutions: getResolutionsForI2IModel(m.id),
                qualityField: getQualityFieldForI2IModel(m.id),
                maxImages: getMaxImagesForI2IModel(m.id),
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

    // Custom providers
    getCustomProviders().forEach((cp) => {
        if (cp.enabled === false) return;
        if (providerFilter !== 'all' && providerFilter !== cp.id) return;
        const cpModels = cp.models?.length ? cp.models : [{ id: 'gpt-image-1', name: 'Default Model (edit in Settings)', mode: 't2i' }];
        cpModels.forEach((m) => {
            const id = typeof m === 'string' ? m : m.id;
            const name = typeof m === 'string' ? m : (m.name || m.id);
            const mode = typeof m === 'string' ? 't2i' : (m.mode || 't2i');
            models.push({
                key: `${cp.id}::${id}`,
                id,
                name,
                provider: cp.id,
                providerName: cp.name,
                mode,
                supportsBoth: true,
                family: cp.protocol || 'custom',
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
 */
export function getUnifiedVideoModels({ providerFilter = 'all' } = {}) {
    const models = [];

    if (providerFilter === 'all' || providerFilter === 'muapi') {
        t2vModels.forEach((m) => {
            models.push({
                key: `muapi::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'muapi',
                providerName: 'Muapi.ai',
                mode: 't2v',
                family: m.family || 'muapi',
                aspectRatios: getAspectRatiosForVideoModel(m.id),
                durations: getDurationsForModel(m.id),
                resolutions: getResolutionsForVideoModel(m.id),
            });
        });
        i2vModels.forEach((m) => {
            models.push({
                key: `muapi::i2v::${m.id}`,
                id: m.id,
                name: m.name,
                provider: 'muapi',
                providerName: 'Muapi.ai',
                mode: 'i2v',
                family: m.family || 'muapi',
                aspectRatios: getAspectRatiosForI2VModel(m.id),
                durations: getDurationsForI2VModel(m.id),
                resolutions: getResolutionsForI2VModel(m.id),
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
                aspectRatios: m.aspectRatios || ['16:9', '9:16', '1:1'],
                durations: m.durations || [5, 10],
                resolutions: m.resolutions || ['480p', '720p', '1080p'],
            });
        });
    }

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

export async function uploadFileForProvider(providerId, file) {
    if (providerId === 'muapi') return muapi.uploadFile(file);
    if (providerId === 'wavespeed') return uploadWavespeedFile(file);
    if (providerId === 'siray') return uploadSirayFile(file);
    if (providerId === 'local') return URL.createObjectURL(file);
    if (providerId?.startsWith('custom_')) return uploadCustomFile(file);
    return fileToDataUrl(file);
}

export async function syncModelsForProvider(providerId) {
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
    if (params.mode === 'i2v' && params.image_url) {
        return muapi.generateI2V(params);
    }
    return muapi.generateVideo(params);
}
