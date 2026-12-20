import { generateImageUnified, generateVideoUnified } from './providers/index.js';
import { getQueueConcurrency } from './providers/providerStore.js';
import { saveGalleryItem, updateGalleryItem } from './galleryStore.js';
import { autoSaveAndSync } from './autoSaveService.js';
import { localAI } from './localInferenceClient.js';
import { estimateGenerationCost, recordEstimatedSpend, fetchAllConfiguredBalances } from './balanceAndCost.js';

const PERSISTED_QUEUE_PREFIX = 'dreamfield_pending_queue_v1_';

/**
 * Concurrent Generation Queue & Batch Manager.
 * Allows users to fire off batches and multiple independent generations without ever
 * locking the prompt composer. Tracks per-job status, progress, elapsed time, cancel, and retry.
 * Persists unstarted/interrupted batch jobs across reloads so mobile users never lose a queue.
 */
export class GenerationQueue {
    constructor(mediaType = 'image', { executor = null, onItemSaved = null } = {}) {
        this.mediaType = mediaType;
        this.jobs = [];
        this.listeners = new Set();
        this.executor = executor;
        this.onItemSaved = onItemSaved;
        this._storageKey = `${PERSISTED_QUEUE_PREFIX}${mediaType}`;

        if (!executor && typeof window !== 'undefined') {
            this._restorePersistedJobs();
            window.addEventListener('beforeunload', (e) => {
                const hasActive = this.jobs.some((j) => j.status === 'running' || j.status === 'queued');
                if (hasActive) {
                    this._persistJobs();
                    e.preventDefault();
                    e.returnValue = '';
                }
            });
        }
    }

    _persistJobs() {
        if (this.executor || typeof localStorage === 'undefined') return;
        try {
            const serializable = this.jobs
                .filter((j) => j.status === 'queued' || j.status === 'running')
                .map((j) => ({
                    id: j.id,
                    mediaType: j.mediaType,
                    status: j.status,
                    createdAt: j.createdAt,
                    batchIndex: j.batchIndex,
                    batchTotal: j.batchTotal,
                    params: j.params,
                }));
            if (serializable.length > 0) {
                localStorage.setItem(this._storageKey, JSON.stringify(serializable));
            } else {
                localStorage.removeItem(this._storageKey);
            }
        } catch (_) { /* ignore quota errors */ }
    }

    _restorePersistedJobs() {
        if (typeof localStorage === 'undefined') return;
        try {
            const raw = localStorage.getItem(this._storageKey);
            if (!raw) return;
            const saved = JSON.parse(raw);
            if (!Array.isArray(saved) || !saved.length) return;
            let hasQueued = false;
            for (const entry of saved) {
                if (!entry?.params) continue;
                const wasQueued = entry.status === 'queued';
                if (wasQueued) hasQueued = true;
                this.jobs.push({
                    id: entry.id || `job_restored_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                    mediaType: this.mediaType,
                    status: wasQueued ? 'queued' : 'failed',
                    statusMessage: wasQueued ? 'Resuming queued job...' : 'Interrupted by reload',
                    progress: 0,
                    error: wasQueued ? '' : 'Tab reloaded while generating — check provider history or click Retry.',
                    createdAt: entry.createdAt || Date.now(),
                    startedAt: 0,
                    finishedAt: wasQueued ? 0 : Date.now(),
                    batchIndex: entry.batchIndex || 1,
                    batchTotal: entry.batchTotal || 1,
                    controller: new AbortController(),
                    params: entry.params,
                });
            }
            if (hasQueued) {
                setTimeout(() => this.pump(), 600);
            }
        } catch (_) { /* ignore */ }
    }

    subscribe(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    emit() {
        this._persistJobs();
        const snapshot = this.getJobs();
        this.listeners.forEach((fn) => {
            try { fn(snapshot); } catch (e) { console.error('[GenerationQueue] Listener error:', e); }
        });
        this.broadcastGlobalCounts();
    }

    broadcastGlobalCounts() {
        if (typeof window === 'undefined') return;
        const active = this.jobs.filter((j) => j.status === 'running').length;
        const queued = this.jobs.filter((j) => j.status === 'queued').length;
        window.dispatchEvent(new CustomEvent('dreamfield:queue-update', { detail: { mediaType: this.mediaType, active, queued } }));
    }

    getJobs() {
        return this.jobs.map((j) => ({
            id: j.id,
            mediaType: j.mediaType,
            status: j.status,
            statusMessage: j.statusMessage,
            progress: j.progress,
            error: j.error,
            createdAt: j.createdAt,
            startedAt: j.startedAt,
            finishedAt: j.finishedAt,
            params: j.params,
            batchIndex: j.batchIndex,
            batchTotal: j.batchTotal,
        }));
    }

    enqueueBatch(params, count = 1) {
        const total = Math.max(1, Math.min(8, parseInt(count, 10) || 1));
        const baseSeed = Number.isFinite(params.seed) && params.seed >= 0 ? params.seed : -1;
        const created = [];

        for (let i = 0; i < total; i++) {
            const jobSeed = baseSeed >= 0 ? baseSeed + i : -1;
            const job = {
                id: `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}_${i}`,
                mediaType: this.mediaType,
                status: 'queued',
                statusMessage: 'Queued',
                progress: 0,
                error: '',
                createdAt: Date.now(),
                startedAt: 0,
                finishedAt: 0,
                batchIndex: i + 1,
                batchTotal: total,
                controller: new AbortController(),
                params: { ...params, seed: jobSeed },
            };
            this.jobs.unshift(job);
            created.push(job);
        }

        this.emit();
        this.pump();
        return created;
    }

    pump() {
        const maxConcurrency = getQueueConcurrency();
        const running = this.jobs.filter((j) => j.status === 'running');
        let availableSlots = maxConcurrency - running.length;
        if (availableSlots <= 0) return;

        // Local inference runs one job at a time to avoid GPU OOM
        const localRunning = running.some((j) => j.params.provider === 'local');

        // Start oldest queued jobs first (FIFO)
        const queued = this.jobs
            .filter((j) => j.status === 'queued')
            .sort((a, b) => a.createdAt - b.createdAt);

        for (const job of queued) {
            if (availableSlots <= 0) break;
            if (job.params.provider === 'local' && localRunning) continue;
            availableSlots--;
            this.runJob(job);
            if (job.params.provider === 'local') break;
        }
    }

    async runJob(job) {
        job.status = 'running';
        job.startedAt = Date.now();
        job.statusMessage = 'Starting...';
        job.error = '';
        this.emit();

        const p = job.params;
        const runFn = this.executor || (this.mediaType === 'video' ? generateVideoUnified : generateImageUnified);

        try {
            const res = await runFn({
                ...p,
                signal: job.controller.signal,
                onProgress: (evt) => {
                    if (!evt) return;
                    if (typeof evt.progress === 'number') {
                        job.progress = evt.progress > 1 ? evt.progress / 100 : evt.progress;
                    }
                    if (evt.message) job.statusMessage = evt.message;
                    else if (evt.status) job.statusMessage = String(evt.status).replace(/^./, (c) => c.toUpperCase()) + '...';
                    this.emit();
                },
            });

            if (job.controller.signal.aborted) {
                job.status = 'cancelled';
                job.statusMessage = 'Cancelled';
                job.finishedAt = Date.now();
                this.emit();
                return;
            }

            const outputs = Array.isArray(res?.outputs) && res.outputs.length
                ? res.outputs
                : (res?.url ? [res.url] : []);

            if (!outputs.length) {
                throw new Error('API returned no output media URL.');
            }

            job.statusMessage = 'Saving...';
            this.emit();

            const savedItems = [];
            for (let idx = 0; idx < outputs.length; idx++) {
                const outUrl = outputs[idx];
                const entryId = outputs.length > 1
                    ? `${res.id || job.id}_${idx + 1}`
                    : String(res.id || job.id);

                const safeRefs = Array.isArray(p.referenceImages)
                    ? p.referenceImages.map((r) => {
                        const rawUrl = String(r?.url || (typeof r === 'string' ? r : ''));
                        const rawThumb = String(r?.thumbnail || '');
                        const safeThumb = rawThumb.startsWith('data:') && rawThumb.length > 60_000 ? '' : rawThumb;
                        const safeUrl = rawUrl.startsWith('data:') && rawUrl.length > 200_000 ? safeThumb : rawUrl;
                        return {
                            url: safeUrl,
                            thumbnail: safeThumb,
                            name: r?.name || '',
                        };
                    }).filter((r) => r.url || r.thumbnail)
                    : [];

                const metadata = {
                    id: entryId,
                    mediaType: this.mediaType,
                    url: outUrl,
                    prompt: p.prompt || '',
                    negativePrompt: p.negative_prompt || '',
                    provider: p.provider || 'muapi',
                    providerName: p.providerName || p.provider || 'Muapi.ai',
                    model: p.model,
                    modelName: p.modelName || p.model,
                    mode: p.mode || (this.mediaType === 'video' ? 't2v' : 't2i'),
                    aspectRatio: p.aspect_ratio || '1:1',
                    resolution: p.resolution || '',
                    duration: p.duration || null,
                    enableAudio: typeof (p.enable_audio ?? p.generate_audio) === 'boolean' ? Boolean(p.enable_audio ?? p.generate_audio) : undefined,
                    seed: res.seed ?? p.seed ?? -1,
                    steps: p.steps,
                    guidanceScale: p.guidance_scale,
                    style: p.style || 'None',
                    cameraSettings: p.cameraSettings && typeof p.cameraSettings === 'object' ? p.cameraSettings : null,
                    lora: p.lora || '',
                    loraWeight: p.lora_weight ?? 1.0,
                    referenceImages: safeRefs,
                    timestamp: new Date().toISOString(),
                    durationMs: Date.now() - job.startedAt,
                };

                // Persist to Gallery FIRST so finished outputs are never lost even if auto-save/cloud-sync fails
                let stored = await saveGalleryItem({
                    ...metadata,
                    localPath: '',
                    fileUrl: '',
                    mirroredPath: '',
                    cloudUrl: '',
                    cloudProvider: '',
                });

                try {
                    const savedInfo = await autoSaveAndSync({
                        url: outUrl,
                        mediaType: this.mediaType,
                        metadata,
                    });
                    if (savedInfo.localPath || savedInfo.fileUrl || savedInfo.mirroredPath || savedInfo.cloudUrl) {
                        const patch = {
                            localPath: savedInfo.localPath,
                            fileUrl: savedInfo.fileUrl,
                            mirroredPath: savedInfo.mirroredPath,
                            cloudUrl: savedInfo.cloudUrl,
                            cloudProvider: savedInfo.cloudProvider,
                        };
                        stored = (await updateGalleryItem(stored.id, patch)) || { ...stored, ...patch };
                    }
                } catch (syncErr) {
                    console.warn('[GenerationQueue] Background autoSaveAndSync error:', syncErr?.message || syncErr);
                }

                savedItems.push(stored);
            }

            // Remove completed job from active queue list once persisted to gallery
            this.jobs = this.jobs.filter((j) => j.id !== job.id);
            this.emit();
            if (this.onItemSaved) {
                savedItems.forEach((item) => this.onItemSaved(item));
            }

            // Track daily estimated spend & quietly refresh live API credit balances
            try {
                const est = estimateGenerationCost({
                    provider: p.provider,
                    modelObj: typeof p.modelPrice === 'number' ? { id: p.model, price: p.modelPrice } : null,
                    modelId: p.model,
                    mediaType: this.mediaType,
                    batchCount: 1,
                    inputImageCount: Array.isArray(p.images_list) ? p.images_list.length : (p.image_url ? 1 : 0),
                    resolution: p.resolution,
                    duration: p.duration,
                    audioEnabled: Boolean(p.enable_audio ?? p.generate_audio),
                });
                if (est.totalCost > 0) recordEstimatedSpend(p.provider || 'muapi', est.totalCost);
                if (typeof window !== 'undefined' && !this.executor) {
                    fetchAllConfiguredBalances().catch(() => {});
                }
            } catch (_) { /* ignore */ }
        } catch (err) {
            if (err?.name === 'AbortError' || job.controller.signal.aborted) {
                this.jobs = this.jobs.filter((j) => j.id !== job.id);
            } else {
                job.status = 'failed';
                job.error = err?.message || 'Generation failed';
                job.statusMessage = 'Failed';
                job.finishedAt = Date.now();
            }
            this.emit();
        } finally {
            this.pump();
        }
    }

    cancelJob(jobId) {
        const job = this.jobs.find((j) => j.id === jobId);
        if (!job) return;
        if (job.status === 'queued') {
            this.jobs = this.jobs.filter((j) => j.id !== jobId);
            this.emit();
            return;
        }
        if (job.status === 'running') {
            job.controller.abort();
            if (job.params.provider === 'local') {
                localAI.cancelGeneration().catch(() => {});
            }
            this.jobs = this.jobs.filter((j) => j.id !== jobId);
            this.emit();
            this.pump();
        }
    }

    retryJob(jobId) {
        const job = this.jobs.find((j) => j.id === jobId);
        if (!job) return;
        const params = { ...job.params };
        this.jobs = this.jobs.filter((j) => j.id !== jobId);
        this.enqueueBatch(params, 1);
    }

    dismissJob(jobId) {
        this.jobs = this.jobs.filter((j) => j.id !== jobId);
        this.emit();
    }

    clearFailed() {
        this.jobs = this.jobs.filter((j) => j.status !== 'failed');
        this.emit();
    }
}

export const imageQueue = new GenerationQueue('image');
export const videoQueue = new GenerationQueue('video');
