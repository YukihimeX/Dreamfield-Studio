import {
    getAllProviders,
    getProviderMeta,
    getUnifiedImageModels,
    uploadFileForProvider,
    syncModelsForProvider,
} from '../lib/providers/index.js';
import {
    getProviderApiKey,
    getFavoriteModelKeys,
    toggleFavoriteModelKey,
    getDefaultSafetyChecker,
} from '../lib/providers/providerStore.js';
import {
    GALLERY_PAGE_SIZE,
    listGalleryItems,
    listGalleryPage,
    updateGalleryItem,
    deleteGalleryItem,
    mergeGalleryItems,
    saveComposerState,
    loadComposerState,
    requestAnimateInVideoStudio,
} from '../lib/galleryStore.js';
import { imageQueue } from '../lib/generationQueue.js';
import { isElectronStorageAvailable, syncGalleryWithCloud, saveMergedImageToLocal } from '../lib/autoSaveService.js';
import { ENHANCE_TAGS, QUICK_PROMPTS } from '../lib/promptUtils.js';
import {
    PRO_CAMERAS,
    PRO_LENSES,
    PRO_APERTURES,
    QUICK_CAMERA_KITS,
    buildCameraPromptSuffix,
    appendCameraToPrompt,
    getCameraShortSummary,
} from '../lib/cameraPresets.js';
import { downloadImage } from '../../packages/studio/src/utils/downloadImage.js';
import { generateThumbnail } from '../lib/uploadHistory.js';
import { SettingsModal } from './SettingsModal.js';
import { openGalleryLightbox } from './GalleryLightbox.js';
import { openElementModal } from './ElementModal.js';
import { getSavedElements, resolveElementsInPrompt } from '../lib/elementsStore.js';
import {
    DEFAULT_VISIBLE_PROMPTS,
    getRecentPromptsPage,
    saveRecentPrompt,
    clearRecentPrompts,
} from '../lib/recentPrompts.js';
import { mergeReferenceImagesToJpeg } from '../lib/imageMerger.js';
import {
    isHttpUrl,
    isDataUrl,
    parseReferenceUrls,
    extractExactReferenceImages,
    deriveRefNameFromUrl,
} from '../lib/referenceUtils.js';
import { expandPromptMatrix, buildCompareJobs } from '../lib/promptMatrix.js';
import {
    estimateGenerationCost,
    formatUsd,
    getProviderBalanceDisplay,
    fetchAllConfiguredBalances,
} from '../lib/balanceAndCost.js';
import { renderAspectRatioIcon } from '../lib/aspectRatioIcons.js';
import { t } from '../lib/i18n.js';

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STYLE_PRESETS = ['None', 'Photorealistic', 'Anime', 'Cinematic', 'Oil Painting', 'Watercolor', 'Digital Art', 'Concept Art', 'Cyberpunk'];

function buildStyledPrompt(basePrompt, style) {
    const clean = String(basePrompt || '').trim();
    if (!style || style === 'None') return clean;
    if (!clean) return `${style} style`;
    return `${clean}, ${style} style`;
}

export function ImageStudio() {
    const container = document.createElement('div');
    container.className = 'w-full h-full flex flex-col bg-app-bg relative overflow-hidden';

    // ── Restore Persisted Composer State (never lose prompt/model/settings/refs) ──
    const allInitModels = getUnifiedImageModels();
    const saved = loadComposerState('image') || {};
    const initialModelObj =
        allInitModels.find((m) => m.provider === saved.provider && m.id === saved.model) ||
        allInitModels.find((m) => m.provider === 'muapi' && m.mode === 't2i') ||
        allInitModels[0];

    const state = {
        prompt: saved.prompt || '',
        negativePrompt: saved.negativePrompt || '',
        provider: initialModelObj?.provider || 'muapi',
        model: initialModelObj?.id || 'nano-banana-pro',
        modelName: initialModelObj?.name || 'Nano Banana Pro',
        mode: initialModelObj?.mode || 't2i',
        aspectRatio: saved.aspectRatio || initialModelObj?.aspectRatios?.[0] || '1:1',
        resolution: saved.resolution || initialModelObj?.resolutions?.[0] || '',
        batchCount: Math.max(1, Math.min(4, Number(saved.batchCount) || 1)),
        style: saved.style || 'None',
        seed: Number.isFinite(saved.seed) ? saved.seed : -1,
        steps: Number.isFinite(saved.steps) ? saved.steps : 25,
        guidanceScale: Number.isFinite(saved.guidanceScale) ? saved.guidanceScale : 7.5,
        customWidth: Number(saved.customWidth) || 0,
        customHeight: Number(saved.customHeight) || 0,
        referenceStrength: Number.isFinite(saved.referenceStrength) ? saved.referenceStrength : 50,
        lora: saved.lora || '',
        loraWeight: Number.isFinite(saved.loraWeight) ? saved.loraWeight : 1.0,
        enableSafetyChecker: typeof saved.enableSafetyChecker === 'boolean' ? saved.enableSafetyChecker : getDefaultSafetyChecker(),
        referenceImages: Array.isArray(saved.referenceImages) ? saved.referenceImages : [], // [{ url, thumbnail, name }]
        useReferences: saved.useReferences !== false,
        autoMergeRefs: Boolean(saved.autoMergeRefs),
        composerCollapsed: false,
        showAdvanced: false,
        showTools: false,
        showCamera: false,
        showCompare: false,
        // Optional Pro / Smartphone Camera, Lens & Aperture prompt injection
        cameraEnabled: Boolean(saved.cameraEnabled),
        cameraId: saved.cameraId || '',
        lensId: saved.lensId || '',
        apertureId: saved.apertureId || '',
        compareModels: [],
        compareVariantsText: '',
        compareLockSeed: true,
        compareSearch: '',
        // Gallery filters & bulk select
        searchQuery: '',
        onlyFavorites: false,
        galleryProviderFilter: 'all',
        gridDensity: 'md', // 'sm' | 'md' | 'lg'
        selectMode: false,
        selectedIds: new Set(),
        // Model picker filter state
        pickerProviderTab: 'all',
        pickerModeFilter: 'all', // 'all' | 't2i' | 'i2i' | 'fav'
        pickerSearch: '',
    };

    let galleryItems = [];
    let galleryTotal = 0;
    let galleryHasMore = false;
    let galleryLoadingMore = false;
    let galleryLoadToken = 0;
    let queueJobs = imageQueue.getJobs();
    let activePopover = null; // 'model' | 'ar' | 'quality' | null

    let persistTimer = null;
    const schedulePersist = () => {
        clearTimeout(persistTimer);
        persistTimer = setTimeout(() => {
            saveComposerState('image', {
                prompt: state.prompt,
                negativePrompt: state.negativePrompt,
                provider: state.provider,
                model: state.model,
                aspectRatio: state.aspectRatio,
                resolution: state.resolution,
                batchCount: state.batchCount,
                style: state.style,
                seed: state.seed,
                steps: state.steps,
                guidanceScale: state.guidanceScale,
                customWidth: state.customWidth,
                customHeight: state.customHeight,
                referenceStrength: state.referenceStrength,
                lora: state.lora,
                loraWeight: state.loraWeight,
                enableSafetyChecker: state.enableSafetyChecker,
                referenceImages: state.referenceImages,
                useReferences: state.useReferences,
                autoMergeRefs: state.autoMergeRefs,
                cameraEnabled: state.cameraEnabled,
                cameraId: state.cameraId,
                lensId: state.lensId,
                apertureId: state.apertureId,
            });
        }, 200);
    };

    const getSelectedModelObj = () => {
        const list = getUnifiedImageModels();
        return list.find((m) => m.provider === state.provider && m.id === state.model && m.mode === state.mode)
            || list.find((m) => m.provider === state.provider && m.id === state.model)
            || list[0];
    };

    /**
     * Non-destructive model switch!
     * Preserves prompt, negativePrompt, reference images, seed, steps, CFG, style, batchCount,
     * and keeps aspectRatio & resolution whenever supported by the new model.
     */
    const selectModel = (modelObj) => {
        if (!modelObj) return;
        state.provider = modelObj.provider;
        state.model = modelObj.id;
        state.modelName = modelObj.name;
        state.mode = modelObj.mode || 't2i';

        const ars = modelObj.aspectRatios?.length ? modelObj.aspectRatios : ['1:1', '16:9', '9:16', '4:3', '3:4'];
        if (!ars.includes(state.aspectRatio)) {
            state.aspectRatio = ars[0];
        }

        const resList = modelObj.resolutions || [];
        if (resList.length > 0) {
            if (!resList.includes(state.resolution)) {
                state.resolution = resList[0];
            }
        } else {
            state.resolution = '';
        }

        if (modelObj.provider === 'local') {
            if (Number.isFinite(modelObj.defaultSteps)) state.steps = modelObj.defaultSteps;
            if (Number.isFinite(modelObj.defaultGuidance)) state.guidanceScale = modelObj.defaultGuidance;
        }

        syncComposerUI();
        schedulePersist();
    };

    // =========================================================================
    // 1. TOP GALLERY TOOLBAR
    // =========================================================================
    const toolbar = document.createElement('div');
    toolbar.className = 'w-full px-4 md:px-6 py-2.5 border-b border-white/10 bg-[#09090e]/90 backdrop-blur-xl flex flex-wrap items-center justify-between gap-3 shrink-0 z-20';
    toolbar.innerHTML = `
        <div class="flex items-center gap-3 min-w-0">
            <h2 class="text-sm font-black tracking-wide text-white flex items-center gap-2 shrink-0">
                <span>Gallery</span>
                <span id="gal-count" class="px-2 py-0.5 rounded-full bg-white/10 text-[11px] font-bold text-white/70">0</span>
            </h2>
            <div id="gal-queue-badge" class="hidden items-center gap-2 px-2.5 py-1 rounded-full bg-primary/15 border border-primary/30 text-[11px] font-bold text-primary">
                <span class="w-1.5 h-1.5 rounded-full bg-primary animate-pulse"></span>
                <span id="gal-queue-label"></span>
            </div>
            <button id="gal-clear-failed" type="button" class="hidden text-[11px] font-bold text-red-300 hover:text-red-200 px-2 py-1 rounded-lg bg-red-500/15 border border-red-500/30">Clear failed</button>
        </div>

        <div class="flex items-center gap-2 flex-wrap">
            <!-- Search Gallery -->
            <div class="flex items-center gap-2 bg-white/5 border border-white/10 focus-within:border-primary/50 rounded-xl px-3 py-1.5 w-48 sm:w-64 transition-colors">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="text-white/40 shrink-0"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
                <input id="gal-search" type="text" placeholder="${t('gallery.searchPlaceholder')}" class="bg-transparent border-none text-xs text-white placeholder:text-white/35 focus:outline-none w-full">
            </div>

            <!-- Favorites Filter -->
            <button id="gal-fav-filter" type="button" class="px-2.5 py-1.5 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-xs font-bold text-white/65 transition-all" title="Show favorites only">
                ★
            </button>

            <!-- Provider Filter -->
            <select id="gal-provider-filter" class="bg-[#12121a] border border-white/10 rounded-xl px-2.5 py-1.5 text-xs font-bold text-white/80 focus:outline-none focus:border-primary/50 cursor-pointer">
                <option value="all">All Providers</option>
            </select>

            <!-- Grid Density -->
            <div class="hidden sm:flex items-center bg-white/5 border border-white/10 rounded-xl p-0.5 text-[11px] font-bold">
                <button type="button" data-density="sm" class="density-btn px-2 py-1 rounded-lg text-white/50 hover:text-white">S</button>
                <button type="button" data-density="md" class="density-btn px-2 py-1 rounded-lg bg-white/15 text-white">M</button>
                <button type="button" data-density="lg" class="density-btn px-2 py-1 rounded-lg text-white/50 hover:text-white">L</button>
            </div>

            <!-- Bulk Select Mode -->
            <button id="gal-select-btn" type="button" class="px-2.5 py-1.5 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] font-bold text-white/70 hover:text-white transition-all" title="Select multiple images for bulk download or delete">
                ☑ Select
            </button>

            <!-- Refresh Gallery -->
            <button id="gal-refresh-btn" type="button" class="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] font-bold text-white/75 hover:text-primary transition-all" title="Refresh Gallery">
                <span class="gal-refresh-icon inline-block">↻</span>
                <span class="hidden sm:inline">Refresh</span>
            </button>

            <!-- Cloud Gallery Read-Back Sync -->
            <button id="gal-cloud-sync-btn" type="button" class="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-cyan-500/25 bg-cyan-500/10 hover:bg-cyan-500/20 text-[11px] font-bold text-cyan-300 transition-all" title="Pull & Push gallery index with Cloud Storage (Google Drive / S3 / WebDAV)">
                <span>☁ Sync</span>
            </button>

            <!-- Active Provider Live Balance Pill -->
            <button id="gal-balance-pill" type="button" class="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-emerald-400/25 bg-emerald-500/10 hover:bg-emerald-500/20 text-[11px] font-bold text-emerald-300 transition-all" title="Active provider balance — click to refresh">
                <span>💰</span>
                <span id="gal-balance-text">Balance</span>
            </button>

            <!-- Auto-save folder status pill -->
            <button id="gal-autosave-btn" type="button" class="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] font-bold text-white/70 hover:text-white transition-all" title="Local Auto-Save & Cloud Storage Settings">
                <span id="gal-autosave-dot" class="w-1.5 h-1.5 rounded-full bg-white/30"></span>
                <span id="gal-autosave-label">Storage</span>
            </button>
        </div>
    `;
    container.appendChild(toolbar);

    // Bulk Selection Action Bar (shown when Select Mode is active)
    const bulkBar = document.createElement('div');
    bulkBar.id = 'gal-bulk-bar';
    bulkBar.className = 'hidden w-full px-4 md:px-6 py-2 bg-primary/10 border-b border-primary/25 items-center justify-between gap-2 text-xs shrink-0 z-20';
    bulkBar.innerHTML = `
        <div class="flex items-center gap-3">
            <span id="bulk-count" class="font-black text-primary">0 selected</span>
            <button id="bulk-select-all" type="button" class="text-[11px] font-bold text-white/80 hover:text-white underline">Select All</button>
            <button id="bulk-clear" type="button" class="text-[11px] font-bold text-white/55 hover:text-white">Clear</button>
        </div>
        <div class="flex items-center gap-2">
            <button id="bulk-download" type="button" class="px-3 py-1.5 rounded-lg bg-primary text-black font-black text-[11px] hover:brightness-110">↓ Download Selected</button>
            <button id="bulk-fav" type="button" class="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-amber-300 font-bold text-[11px]">★ Favorite</button>
            <button id="bulk-delete" type="button" class="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/40 border border-red-500/30 text-red-200 font-bold text-[11px]">🗑 Delete</button>
            <button id="bulk-done" type="button" class="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-white/70 font-bold text-[11px]">Done</button>
        </div>
    `;
    container.appendChild(bulkBar);

    // =========================================================================
    // 2. MAIN GALLERY GRID AREA
    // =========================================================================
    const galleryScroll = document.createElement('div');
    galleryScroll.className = 'flex-1 overflow-y-auto custom-scrollbar px-4 md:px-6 py-5 pb-8';

    const galleryGrid = document.createElement('div');
    galleryGrid.id = 'dreamfield-gallery-grid';
    galleryScroll.appendChild(galleryGrid);

    const loadMoreWrap = document.createElement('div');
    loadMoreWrap.id = 'gal-load-more-wrap';
    loadMoreWrap.className = 'hidden w-full py-6 flex flex-col items-center justify-center gap-2 text-xs text-white/50';
    loadMoreWrap.innerHTML = `
        <button id="gal-load-more-btn" type="button" class="px-5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-white/85 font-bold transition-all"></button>
        <div id="gal-load-more-sentinel" class="w-full h-2"></div>
    `;
    galleryScroll.appendChild(loadMoreWrap);

    const emptyState = document.createElement('div');
    emptyState.className = 'w-full max-w-3xl mx-auto py-12 md:py-20 flex flex-col items-center text-center gap-5';
    emptyState.innerHTML = `
        <div class="relative">
            <div class="absolute inset-0 bg-primary/25 blur-[70px] rounded-full"></div>
            <div class="relative w-20 h-20 rounded-3xl bg-gradient-to-br from-cyan-500/20 via-teal-500/10 to-purple-500/20 border border-white/10 flex items-center justify-center shadow-2xl">
                <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" class="text-primary">
                    <rect x="3" y="3" width="18" height="18" rx="3"/>
                    <circle cx="8.5" cy="8.5" r="1.5"/>
                    <polyline points="21 15 16 10 5 21"/>
                </svg>
            </div>
        </div>
        <div>
            <h1 class="text-2xl md:text-4xl font-black text-white tracking-tight">${t('gallery.emptyTitle')}</h1>
            <p class="text-sm text-white/50 mt-2 max-w-xl mx-auto leading-relaxed">${t('gallery.emptySubtitle')}</p>
        </div>
        <div class="flex flex-wrap justify-center gap-2 mt-2">
            ${QUICK_PROMPTS.slice(0, 4).map((q) => `
                <button type="button" class="empty-starter-btn px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 hover:border-primary/40 text-xs font-bold text-white/75 hover:text-primary transition-all" data-prompt="${escapeHtml(q.prompt)}">
                    ✨ ${escapeHtml(q.label)}
                </button>
            `).join('')}
        </div>
    `;
    galleryScroll.appendChild(emptyState);
    container.appendChild(galleryScroll);

    // =========================================================================
    // 3. FLOATING POPOVERS / MOBILE BOTTOM SHEETS
    // =========================================================================
    const popoverBackdrop = document.createElement('div');
    popoverBackdrop.className = 'fixed inset-0 z-[85] hidden bg-black/65 backdrop-blur-xs md:hidden';
    container.appendChild(popoverBackdrop);

    const popover = document.createElement('div');
    popover.className = 'fixed z-[90] hidden glass rounded-2xl border border-white/15 shadow-4xl p-3';
    container.appendChild(popover);

    const closePopover = () => {
        popover.classList.add('hidden');
        popoverBackdrop.classList.add('hidden');
        activePopover = null;
    };
    popoverBackdrop.addEventListener('click', closePopover);

    // =========================================================================
    // 4. DOCKED BOTTOM COMPOSER (Collapsible on Mobile for full-screen gallery)
    // =========================================================================
    let mobileComposerCollapsed = false;

    const floatingCreateBtn = document.createElement('button');
    floatingCreateBtn.id = 'mobile-open-composer-btn';
    floatingCreateBtn.type = 'button';
    floatingCreateBtn.className = 'hidden md:hidden fixed right-4 bottom-20 z-40 px-4 py-3 rounded-2xl bg-primary text-black font-black text-xs shadow-2xl shadow-cyan-500/30 items-center gap-1.5 active:scale-95 transition-transform';
    floatingCreateBtn.innerHTML = `<span>✨</span><span>Create</span>`;
    container.appendChild(floatingCreateBtn);

    const composerDock = document.createElement('div');
    composerDock.className = 'w-full px-2.5 sm:px-3 md:px-6 pb-2.5 sm:pb-3 pt-1.5 sm:pt-2 bg-gradient-to-t from-[#050508] via-[#050508]/95 to-transparent shrink-0 z-30 relative';

    const setMobileComposerCollapsed = (collapsed) => {
        mobileComposerCollapsed = collapsed;
        composerDock.classList.toggle('hidden', collapsed);
        floatingCreateBtn.classList.toggle('hidden', !collapsed);
        floatingCreateBtn.classList.toggle('flex', collapsed);
    };
    floatingCreateBtn.onclick = () => setMobileComposerCollapsed(false);

    // Collapsible Advanced Panel (floats neatly above composer)
    const advancedDrawer = document.createElement('div');
    advancedDrawer.className = 'hidden w-full max-w-5xl mx-auto mb-2.5 bg-[#101018]/95 backdrop-blur-2xl border border-white/15 rounded-2xl p-4 shadow-4xl max-h-[45vh] overflow-y-auto custom-scrollbar';
    advancedDrawer.innerHTML = `
        <div class="flex items-center justify-between pb-2.5 mb-3 border-b border-white/10">
            <span class="text-xs font-black uppercase tracking-wider text-white">Advanced Parameters</span>
            <button id="adv-close" type="button" class="text-white/40 hover:text-white text-xs font-bold px-2 py-0.5 rounded-lg hover:bg-white/10">✕ Close</button>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <div class="md:col-span-2 lg:col-span-3 flex flex-col gap-1.5">
                <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Style Preset</label>
                <div id="adv-styles" class="flex flex-wrap gap-1.5">
                    ${STYLE_PRESETS.map((s) => `<button type="button" data-style="${s}" class="adv-style-btn px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all">${s}</button>`).join('')}
                </div>
            </div>
            <div class="md:col-span-2 flex flex-col gap-1.5">
                <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Negative Prompt</label>
                <input id="adv-neg-prompt" type="text" placeholder="blurry, distorted, low quality, watermark..." class="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-white placeholder:text-white/30 focus:outline-none focus:border-primary/50">
            </div>
            <div class="flex flex-col gap-1.5">
                <div class="flex items-center justify-between">
                    <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Seed (-1 random)</label>
                    <button id="adv-rand-seed" type="button" class="text-[10px] font-bold text-primary hover:underline">🎲 Randomize</button>
                </div>
                <input id="adv-seed" type="number" class="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-primary/50">
            </div>
            <div class="flex flex-col gap-1.5">
                <div class="flex items-center justify-between">
                    <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Steps</label>
                    <span id="adv-steps-val" class="text-primary font-bold">25</span>
                </div>
                <input id="adv-steps" type="range" min="1" max="50" step="1" class="w-full accent-primary cursor-pointer">
            </div>
            <div class="flex flex-col gap-1.5">
                <div class="flex items-center justify-between">
                    <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Guidance Scale (CFG)</label>
                    <span id="adv-cfg-val" class="text-primary font-bold">7.5</span>
                </div>
                <input id="adv-cfg" type="range" min="1" max="20" step="0.5" class="w-full accent-primary cursor-pointer">
            </div>
            <div class="flex flex-col gap-1.5">
                <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Custom Width × Height (0 = auto)</label>
                <div class="flex items-center gap-2">
                    <input id="adv-width" type="number" min="0" step="64" placeholder="Width" class="w-1/2 bg-white/5 border border-white/10 rounded-xl px-3 py-1.5 text-white focus:outline-none focus:border-primary/50">
                    <input id="adv-height" type="number" min="0" step="64" placeholder="Height" class="w-1/2 bg-white/5 border border-white/10 rounded-xl px-3 py-1.5 text-white focus:outline-none focus:border-primary/50">
                </div>
            </div>
            <div class="md:col-span-2 flex flex-col gap-1.5">
                <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">LoRA Path / Civitai ID (Optional)</label>
                <div class="flex items-center gap-2">
                    <input id="adv-lora" type="text" placeholder="e.g. civitai:1642876@1864626 or HuggingFace URL" class="flex-1 bg-white/5 border border-white/10 rounded-xl px-3 py-1.5 text-white placeholder:text-white/30 focus:outline-none focus:border-primary/50">
                    <input id="adv-lora-weight" type="number" min="0" max="4" step="0.1" class="w-20 bg-white/5 border border-white/10 rounded-xl px-2.5 py-1.5 text-white text-center focus:outline-none focus:border-primary/50" title="LoRA Weight">
                </div>
            </div>
            <div class="flex flex-col gap-1.5">
                <div class="flex items-center justify-between">
                    <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Reference Strength</label>
                    <span id="adv-ref-val" class="text-primary font-bold">50%</span>
                </div>
                <input id="adv-ref-strength" type="range" min="0" max="100" step="5" class="w-full accent-primary cursor-pointer">
            </div>
            <div class="md:col-span-2 lg:col-span-3 pt-2 border-t border-white/10">
                <label class="flex items-center justify-between cursor-pointer bg-white/[0.03] border border-white/10 rounded-xl px-3.5 py-2.5 hover:border-white/20 transition-all">
                    <div>
                        <span class="font-bold text-white">Enable Safety Checker</span>
                        <span class="text-[10px] text-white/45 ml-2">Disabled by default — sends <code class="text-white/65">enable_safety_checker: false</code> to supported providers</span>
                    </div>
                    <input id="adv-safety-checker" type="checkbox" class="w-4 h-4 accent-primary cursor-pointer">
                </label>
            </div>
        </div>
    `;
    composerDock.appendChild(advancedDrawer);

    // Quick Tools Drawer
    const toolsDrawer = document.createElement('div');
    toolsDrawer.className = 'hidden w-full max-w-5xl mx-auto mb-2.5 bg-[#101018]/95 backdrop-blur-2xl border border-white/15 rounded-2xl p-4 shadow-4xl max-h-[42vh] overflow-y-auto custom-scrollbar';
    toolsDrawer.innerHTML = `
        <div class="flex items-center justify-between pb-2.5 mb-3 border-b border-white/10">
            <span class="text-xs font-black uppercase tracking-wider text-white">Prompt Starters & Enhancer Tags</span>
            <button id="tools-close" type="button" class="text-white/40 hover:text-white text-xs font-bold px-2 py-0.5 rounded-lg hover:bg-white/10">✕ Close</button>
        </div>
        <div class="flex flex-col gap-3">
            <div class="flex flex-wrap gap-1.5">
                ${QUICK_PROMPTS.map((q) => `<button type="button" class="tool-starter-btn px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-white/75 hover:text-primary" data-prompt="${escapeHtml(q.prompt)}">${escapeHtml(q.label)}</button>`).join('')}
            </div>
            <div class="border-t border-white/10 pt-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-white/40 mb-2">Click tags to append to your prompt</div>
                <div class="flex flex-wrap gap-1.5">
                    ${Object.values(ENHANCE_TAGS).flat().map((tag) => `<button type="button" class="tool-tag-btn px-2 py-1 rounded-full bg-white/5 hover:bg-primary/20 border border-white/10 hover:border-primary/40 text-[10px] font-bold text-white/70 hover:text-primary" data-tag="${escapeHtml(tag)}">+ ${escapeHtml(tag)}</button>`).join('')}
                </div>
            </div>
        </div>
    `;
    composerDock.appendChild(toolsDrawer);

    // Collapsible Camera / Lens / Aperture Prompt Drawer (Pro Magazine + Latest Smartphones)
    const cameraDrawer = document.createElement('div');
    cameraDrawer.id = 'camera-preset-drawer';
    cameraDrawer.className = 'hidden w-full max-w-5xl mx-auto mb-2.5 bg-[#101018] border border-white/15 rounded-2xl p-4 shadow-4xl max-h-[50vh] overflow-y-auto custom-scrollbar text-xs';
    cameraDrawer.style.backgroundColor = '#101018';
    const editorialCams = PRO_CAMERAS.filter((c) => c.group === 'editorial');
    const smartphoneCams = PRO_CAMERAS.filter((c) => c.group === 'smartphone');
    const proLenses = PRO_LENSES.filter((l) => l.group === 'pro');
    const smartphoneLenses = PRO_LENSES.filter((l) => l.group === 'smartphone');
    cameraDrawer.innerHTML = `
        <div class="flex items-center justify-between gap-2 pb-2.5 mb-3 border-b border-white/10">
            <div class="flex items-center gap-2.5 flex-wrap">
                <span class="text-xs font-black uppercase tracking-wider text-white">📷 Camera, Lens &amp; Aperture</span>
                <label class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 border border-white/15 cursor-pointer select-none">
                    <input id="cam-enabled-check" type="checkbox" class="w-3.5 h-3.5 accent-primary cursor-pointer">
                    <span class="text-[11px] font-bold text-white/90">Include in Prompt</span>
                </label>
            </div>
            <div class="flex items-center gap-1.5">
                <button id="cam-reset-btn" type="button" class="text-white/55 hover:text-white text-[11px] font-bold px-2 py-0.5 rounded-lg hover:bg-white/10">Reset</button>
                <button id="cam-close-btn" type="button" class="text-white/45 hover:text-white text-xs font-bold px-2 py-0.5 rounded-lg hover:bg-white/10">✕ Close</button>
            </div>
        </div>
        <div class="flex flex-col gap-3">
            <div class="flex flex-col gap-1.5">
                <span class="text-[10px] font-bold uppercase tracking-wider text-white/45">1-Click Magazine &amp; Smartphone Kits</span>
                <div id="cam-kits" class="flex flex-wrap gap-1.5">
                    ${QUICK_CAMERA_KITS.map((k) => `<button type="button" data-kit="${escapeHtml(k.id)}" class="cam-kit-btn px-2.5 py-1.5 rounded-lg bg-[#191926] hover:bg-[#232336] border border-white/10 text-[11px] font-bold text-white/85 hover:text-primary transition-all">${escapeHtml(k.label)}</button>`).join('')}
                </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div class="flex flex-col gap-1">
                    <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Camera Body</label>
                    <select id="cam-body-select" class="bg-[#181824] border border-white/15 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-primary/60">
                        <option value="">None (Auto)</option>
                        <optgroup label="📸 Magazine &amp; Portrait Cameras">
                            ${editorialCams.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)}</option>`).join('')}
                        </optgroup>
                        <optgroup label="📱 Latest Smartphone Cameras (Selfie / Candid)">
                            ${smartphoneCams.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)}</option>`).join('')}
                        </optgroup>
                    </select>
                </div>
                <div class="flex flex-col gap-1">
                    <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Lens</label>
                    <select id="cam-lens-select" class="bg-[#181824] border border-white/15 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-primary/60">
                        <option value="">None (Auto)</option>
                        <optgroup label="🔭 Pro Portrait &amp; Editorial Lenses">
                            ${proLenses.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.label)}</option>`).join('')}
                        </optgroup>
                        <optgroup label="📱 Smartphone Lenses">
                            ${smartphoneLenses.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.label)}</option>`).join('')}
                        </optgroup>
                    </select>
                </div>
                <div class="flex flex-col gap-1">
                    <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Aperture (Depth of Field)</label>
                    <select id="cam-aperture-select" class="bg-[#181824] border border-white/15 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-primary/60">
                        ${PRO_APERTURES.map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.label)}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div class="p-2.5 rounded-xl bg-black/50 border border-white/10 flex flex-col gap-1">
                <span class="text-[10px] font-bold uppercase tracking-wider text-white/40">Prompt Suffix Preview (Appended Automatically on Generate)</span>
                <div id="cam-prompt-preview" class="text-[11px] font-mono text-white/70 leading-relaxed break-words">Off — enable "Include in Prompt" and choose a camera, lens, or aperture.</div>
            </div>
        </div>
    `;
    composerDock.appendChild(cameraDrawer);

    // Collapsible A-B Model Compare & Prompt Matrix Drawer
    const compareDrawer = document.createElement('div');
    compareDrawer.id = 'compare-matrix-drawer';
    compareDrawer.className = 'hidden w-full max-w-5xl mx-auto mb-2.5 bg-[#101018]/95 backdrop-blur-2xl border border-white/15 rounded-2xl p-4 shadow-4xl max-h-[52vh] overflow-y-auto custom-scrollbar text-xs';
    composerDock.appendChild(compareDrawer);

    // Main Composer Card (bounded scroll on mobile/short viewports so Generate stays visible above bottom tabs)
    const composerCard = document.createElement('div');
    composerCard.className = 'w-full max-w-5xl mx-auto bg-[#111119]/95 backdrop-blur-2xl border border-white/15 rounded-2xl md:rounded-3xl p-2.5 sm:p-3 md:p-4 shadow-4xl flex flex-col gap-2.5 sm:gap-3 transition-all relative max-h-[48dvh] md:max-h-[60dvh] overflow-y-auto overscroll-contain custom-scrollbar';

    // Mobile-only compact collapse header (gives full-screen gallery browsing on phones)
    const mobileCollapseRow = document.createElement('div');
    mobileCollapseRow.className = 'flex md:hidden items-center justify-between -mt-0.5 -mb-1 shrink-0';
    mobileCollapseRow.innerHTML = `
        <span class="text-[10px] font-bold uppercase tracking-wider text-white/35">Image Composer</span>
        <button id="mobile-hide-composer" type="button" class="text-[10px] font-bold text-white/50 hover:text-white px-2 py-0.5 rounded-lg bg-white/5">▾ Hide</button>
    `;
    mobileCollapseRow.querySelector('#mobile-hide-composer').onclick = () => setMobileComposerCollapsed(true);
    composerCard.appendChild(mobileCollapseRow);

    // @ Elements / Soul ID Quick-Insert Bar
    const elementsBar = document.createElement('div');
    elementsBar.id = 'df-elements-bar';
    elementsBar.className = 'flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-2 border-b border-white/10 shrink-0';
    composerCard.appendChild(elementsBar);

    // Lazily populated Recent Prompts panel (shows 3 initially; Load more loads older prompts on demand)
    let recentPromptsOpen = false;
    let recentPromptsLimit = DEFAULT_VISIBLE_PROMPTS;
    const recentPromptsPanel = document.createElement('div');
    recentPromptsPanel.id = 'df-recent-prompts-panel';
    recentPromptsPanel.className = 'hidden flex-col gap-1.5 pb-2 border-b border-white/10 shrink-0';
    composerCard.appendChild(recentPromptsPanel);

    // Reference Images Tray (stays intact across model switches! Scrollable when many images are attached)
    const refTray = document.createElement('div');
    refTray.id = 'ref-tray';
    refTray.className = 'hidden items-center gap-2 flex-wrap pb-2 border-b border-white/10 max-h-28 overflow-y-auto overscroll-contain custom-scrollbar shrink-0';
    composerCard.appendChild(refTray);

    // Hidden file input for adding reference images
    const refFileInput = document.createElement('input');
    refFileInput.type = 'file';
    refFileInput.accept = 'image/*';
    refFileInput.multiple = true;
    refFileInput.className = 'hidden';
    composerCard.appendChild(refFileInput);

    // Live `@` Autocomplete Dropdown for saved @ Elements / Soul IDs
    const atSuggestBox = document.createElement('div');
    atSuggestBox.id = 'df-at-suggest';
    atSuggestBox.className = 'hidden absolute left-4 bottom-full mb-2 w-72 max-h-56 overflow-y-auto custom-scrollbar rounded-2xl bg-[#10101a] border border-primary/40 shadow-4xl p-1.5 z-[95]';
    composerCard.appendChild(atSuggestBox);

    // Top Input Row
    const inputRow = document.createElement('div');
    inputRow.className = 'flex items-start gap-2.5';

    const addRefBtn = document.createElement('button');
    addRefBtn.type = 'button';
    addRefBtn.className = 'w-10 h-10 shrink-0 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 hover:border-primary/40 flex items-center justify-center text-white/60 hover:text-primary transition-all relative';
    addRefBtn.title = 'Attach reference image(s) — or drag & drop / Ctrl+V paste';
    addRefBtn.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="3" y="3" width="18" height="18" rx="3"/>
            <circle cx="8.5" cy="8.5" r="1.5"/>
            <polyline points="21 15 16 10 5 21"/>
        </svg>
        <span id="ref-count-dot" class="hidden absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-primary text-black text-[9px] font-black items-center justify-center">0</span>
    `;
    addRefBtn.onclick = () => refFileInput.click();

    const textarea = document.createElement('textarea');
    textarea.id = 'dreamfield-prompt-input';
    textarea.rows = 2;
    textarea.placeholder = 'Describe your image... Type @ for Soul ID / Elements · Use {a|b} for variants · Drag/paste refs';
    textarea.className = 'flex-1 bg-transparent border-none text-white text-sm md:text-base placeholder:text-white/35 focus:outline-none resize-none leading-relaxed min-h-[44px] max-h-[160px] overflow-y-auto custom-scrollbar py-1';
    textarea.value = state.prompt;

    const autoResizeTextarea = () => {
        textarea.style.height = 'auto';
        textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
    };

    const insertElementHandle = (handle, replaceTriggerRange = null) => {
        const val = textarea.value;
        const pos = textarea.selectionStart ?? val.length;
        let nextVal;
        let nextCursor;
        if (replaceTriggerRange) {
            nextVal = `${val.slice(0, replaceTriggerRange.start)}@${handle} ${val.slice(replaceTriggerRange.end)}`;
            nextCursor = replaceTriggerRange.start + handle.length + 2;
        } else {
            const prefix = val.slice(0, pos);
            const needSpace = prefix.length > 0 && !/\s$/.test(prefix);
            const insertText = `${needSpace ? ' ' : ''}@${handle} `;
            nextVal = prefix + insertText + val.slice(pos);
            nextCursor = pos + insertText.length;
        }
        textarea.value = nextVal;
        state.prompt = nextVal;
        atSuggestBox.classList.add('hidden');
        autoResizeTextarea();
        updateGenerateButtonLabel();
        schedulePersist();
        textarea.focus();
        try { textarea.setSelectionRange(nextCursor, nextCursor); } catch (_) { /* ignore */ }
    };

    const updateAtAutocomplete = () => {
        const pos = textarea.selectionStart ?? textarea.value.length;
        const before = textarea.value.slice(0, pos);
        const match = /(?:^|\s)@([a-zA-Z0-9_\-\u4e00-\u9fff]*)$/.exec(before);
        if (!match) {
            atSuggestBox.classList.add('hidden');
            return;
        }
        const query = match[1].toLowerCase();
        const savedEls = getSavedElements().filter((el) =>
            !query || el.handle.toLowerCase().includes(query) || el.name.toLowerCase().includes(query)
        );
        if (!savedEls.length) {
            atSuggestBox.classList.add('hidden');
            return;
        }
        const rangeStart = pos - match[1].length - 1;
        atSuggestBox.innerHTML = '';
        savedEls.slice(0, 8).forEach((el) => {
            const thumb = el.images?.[0]?.thumbnail || el.images?.[0]?.url || '';
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-primary/15 text-left transition-all';
            row.innerHTML = `
                ${thumb ? `<img src="${escapeHtml(thumb)}" class="w-7 h-7 rounded-lg object-cover shrink-0 border border-white/15">` : `<span class="w-7 h-7 rounded-lg bg-primary/20 text-primary font-black text-xs flex items-center justify-center shrink-0">@</span>`}
                <div class="min-w-0 flex-1">
                    <div class="text-xs font-bold text-white truncate">@${escapeHtml(el.handle)}</div>
                    <div class="text-[10px] text-white/45 truncate">${escapeHtml(el.triggerPrompt || el.name)}</div>
                </div>
            `;
            row.onclick = () => insertElementHandle(el.handle, { start: rangeStart, end: pos });
            atSuggestBox.appendChild(row);
        });
        atSuggestBox.classList.remove('hidden');
    };

    textarea.oninput = () => {
        state.prompt = textarea.value;
        autoResizeTextarea();
        updateAtAutocomplete();
        updateGenerateButtonLabel();
        schedulePersist();
    };
    textarea.onblur = () => {
        setTimeout(() => atSuggestBox.classList.add('hidden'), 150);
    };
    textarea.onkeydown = (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            triggerGenerate();
        } else if (e.key === 'Escape') {
            atSuggestBox.classList.add('hidden');
        }
    };

    const refBtnCol = document.createElement('div');
    refBtnCol.className = 'flex flex-col gap-1 shrink-0';
    refBtnCol.appendChild(addRefBtn);

    const addRefUrlBtn = document.createElement('button');
    addRefUrlBtn.type = 'button';
    addRefUrlBtn.id = 'df-add-ref-url-btn';
    addRefUrlBtn.className = 'w-10 h-6 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 hover:border-primary/40 flex items-center justify-center text-[10px] font-bold text-white/60 hover:text-primary transition-all';
    addRefUrlBtn.title = 'Add reference image(s) by URL (no local upload / saves RAM)';
    addRefUrlBtn.textContent = '🔗';
    refBtnCol.appendChild(addRefUrlBtn);

    const refUrlBar = document.createElement('div');
    refUrlBar.id = 'df-ref-url-bar';
    refUrlBar.className = 'hidden items-center gap-2 pt-1.5 border-t border-white/10 shrink-0';
    refUrlBar.innerHTML = `
        <input id="df-ref-url-input" type="text" placeholder="Paste reference image URL(s) (https://...) — comma or space separated" class="flex-1 min-w-0 bg-black/40 border border-white/10 rounded-xl px-3 py-1.5 text-[11px] text-white font-mono placeholder:text-white/35 focus:outline-none focus:border-primary/60">
        <button id="df-ref-url-add" type="button" class="px-3 py-1.5 rounded-xl bg-primary text-black font-black text-[11px] hover:brightness-110 shrink-0">Add URL</button>
        <button id="df-ref-url-close" type="button" class="px-2 py-1.5 rounded-xl bg-white/5 hover:bg-white/15 text-white/60 text-[11px] font-bold shrink-0">✕</button>
    `;

    const submitRefUrls = () => {
        const input = refUrlBar.querySelector('#df-ref-url-input');
        const urls = parseReferenceUrls(input?.value || '');
        if (!urls.length) return;
        const existing = new Set(state.referenceImages.map((r) => r.url));
        for (const u of urls) {
            if (!existing.has(u)) {
                existing.add(u);
                state.referenceImages.push({ url: u, thumbnail: u, name: deriveRefNameFromUrl(u, 'Ref URL') });
            }
        }
        state.useReferences = true;
        input.value = '';
        refUrlBar.classList.add('hidden');
        refUrlBar.classList.remove('flex');
        syncComposerUI();
        schedulePersist();
    };

    addRefUrlBtn.onclick = () => {
        const hidden = refUrlBar.classList.contains('hidden');
        refUrlBar.classList.toggle('hidden', !hidden);
        refUrlBar.classList.toggle('flex', hidden);
        if (hidden) refUrlBar.querySelector('#df-ref-url-input')?.focus();
    };
    refUrlBar.querySelector('#df-ref-url-add').onclick = submitRefUrls;
    refUrlBar.querySelector('#df-ref-url-close').onclick = () => {
        refUrlBar.classList.add('hidden');
        refUrlBar.classList.remove('flex');
    };
    refUrlBar.querySelector('#df-ref-url-input').onkeydown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            submitRefUrls();
        } else if (e.key === 'Escape') {
            refUrlBar.classList.add('hidden');
            refUrlBar.classList.remove('flex');
        }
    };

    inputRow.appendChild(refBtnCol);
    inputRow.appendChild(textarea);
    composerCard.appendChild(inputRow);
    composerCard.appendChild(refUrlBar);

    // Controls + Generate Row
    const controlsRow = document.createElement('div');
    controlsRow.className = 'flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10';

    const leftControls = document.createElement('div');
    leftControls.className = 'flex items-center gap-1.5 flex-wrap';

    // Model Selector Pill
    const modelBtn = document.createElement('button');
    modelBtn.type = 'button';
    modelBtn.id = 'df-model-btn';
    modelBtn.className = 'flex items-center gap-2 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 hover:border-primary/40 text-xs font-bold text-white transition-all max-w-[260px]';
    modelBtn.innerHTML = `
        <span id="df-provider-badge" class="px-1.5 py-0.5 rounded text-[9px] font-black text-black uppercase shrink-0">MU</span>
        <span id="df-model-label" class="truncate"></span>
        <span id="df-mode-badge" class="text-[9px] font-black px-1 py-0.5 rounded bg-white/10 text-white/70 uppercase shrink-0">T2I</span>
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" class="opacity-40 shrink-0"><path d="M6 9l6 6 6-6"/></svg>
    `;

    // Aspect Ratio Pill (with dynamic proportional square / rectangle icon)
    const arBtn = document.createElement('button');
    arBtn.type = 'button';
    arBtn.id = 'df-ar-btn';
    arBtn.className = 'flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-white/85 transition-all';
    arBtn.innerHTML = `<span id="df-ar-icon" class="text-primary flex items-center"></span><span id="df-ar-label">1:1</span>`;

    // Resolution / Quality Pill
    const qualityBtn = document.createElement('button');
    qualityBtn.type = 'button';
    qualityBtn.id = 'df-quality-btn';
    qualityBtn.className = 'flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-white/85 transition-all';
    qualityBtn.innerHTML = `<span class="opacity-50">HD</span><span id="df-quality-label">1k</span>`;

    // Batch Count Segmented Control (1x / 2x / 3x / 4x right on the bar!)
    const batchGroup = document.createElement('div');
    batchGroup.className = 'flex items-center bg-white/5 border border-white/10 rounded-xl p-0.5';
    batchGroup.title = 'Batch count — queue multiple variations at once';
    [1, 2, 3, 4].forEach((n) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.batch = String(n);
        b.textContent = `${n}×`;
        b.className = 'batch-btn px-2 py-1.5 rounded-lg text-[11px] font-black transition-all';
        b.onclick = () => {
            state.batchCount = n;
            syncComposerUI();
            schedulePersist();
        };
        batchGroup.appendChild(b);
    });

    // Advanced, Tools & Compare Matrix Buttons
    const advBtn = document.createElement('button');
    advBtn.type = 'button';
    advBtn.className = 'px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-white/75 hover:text-white transition-all';
    advBtn.textContent = '⚙ Advanced';
    advBtn.onclick = () => {
        state.showAdvanced = !state.showAdvanced;
        if (state.showAdvanced) { state.showTools = false; state.showCamera = false; state.showCompare = false; }
        syncComposerUI();
    };

    const cameraBtn = document.createElement('button');
    cameraBtn.id = 'df-camera-btn';
    cameraBtn.type = 'button';
    cameraBtn.className = 'px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-white/75 hover:text-white transition-all flex items-center gap-1';
    cameraBtn.title = 'Add pro magazine or latest smartphone camera, lens & aperture to your prompt';
    cameraBtn.innerHTML = `<span>📷 Camera</span><span id="df-camera-dot" class="hidden w-1.5 h-1.5 rounded-full bg-primary"></span>`;
    cameraBtn.onclick = () => {
        state.showCamera = !state.showCamera;
        if (state.showCamera) { state.showAdvanced = false; state.showTools = false; state.showCompare = false; }
        syncComposerUI();
    };

    const toolsBtn = document.createElement('button');
    toolsBtn.type = 'button';
    toolsBtn.className = 'px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-white/75 hover:text-white transition-all';
    toolsBtn.textContent = '✨ Tools';
    toolsBtn.onclick = () => {
        state.showTools = !state.showTools;
        if (state.showTools) { state.showAdvanced = false; state.showCamera = false; state.showCompare = false; }
        syncComposerUI();
    };

    const compareBtn = document.createElement('button');
    compareBtn.id = 'df-compare-btn';
    compareBtn.type = 'button';
    compareBtn.className = 'px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-white/75 hover:text-white transition-all';
    compareBtn.textContent = '⚖ Compare';
    compareBtn.title = 'A-B Model Compare & Prompt Variable Matrix ({a|b|c})';
    compareBtn.onclick = () => {
        state.showCompare = !state.showCompare;
        if (state.showCompare) {
            state.showAdvanced = false;
            state.showTools = false;
            state.showCamera = false;
            if (state.compareModels.length === 0) {
                const cur = getSelectedModelObj();
                if (cur) state.compareModels.push(cur);
            }
        }
        syncComposerUI();
    };

    leftControls.appendChild(modelBtn);
    leftControls.appendChild(arBtn);
    leftControls.appendChild(qualityBtn);
    leftControls.appendChild(batchGroup);
    leftControls.appendChild(cameraBtn);
    leftControls.appendChild(advBtn);
    leftControls.appendChild(toolsBtn);
    leftControls.appendChild(compareBtn);

    const rightControls = document.createElement('div');
    rightControls.className = 'flex flex-col items-end gap-1 ml-auto';

    // Non-blocking Generate / Queue button
    const generateBtn = document.createElement('button');
    generateBtn.type = 'button';
    generateBtn.id = 'df-generate-btn';
    generateBtn.className = 'bg-primary text-black px-5 md:px-6 py-2.5 rounded-xl font-black text-xs md:text-sm hover:brightness-110 active:scale-95 transition-all flex items-center gap-2 shadow-lg shadow-cyan-500/20 whitespace-nowrap';
    generateBtn.onclick = () => triggerGenerate();

    // Estimated Batch Cost + Balance + Auto-Merge Savings directly BELOW the Generate button
    const costBadge = document.createElement('div');
    costBadge.id = 'df-cost-badge';
    costBadge.className = 'flex flex-col items-end leading-tight text-right pr-0.5';

    rightControls.appendChild(generateBtn);
    rightControls.appendChild(costBadge);
    controlsRow.appendChild(leftControls);
    controlsRow.appendChild(rightControls);
    composerCard.appendChild(controlsRow);
    composerDock.appendChild(composerCard);
    container.appendChild(composerDock);

    // =========================================================================
    // REFERENCE IMAGE UPLOAD / DRAG-DROP / PASTE (Never cleared on model swap!)
    // =========================================================================
    async function addReferenceFiles(files) {
        const imageFiles = Array.from(files || []).filter((f) => f.type?.startsWith('image/'));
        if (!imageFiles.length) return;

        addRefBtn.classList.add('opacity-50', 'pointer-events-none');
        try {
            for (const file of imageFiles) {
                const thumb = await generateThumbnail(file);
                let url = '';
                try {
                    // For providers requiring hosted URLs (Muapi, WaveSpeed), upload if key exists;
                    // otherwise keep data URL so user can swap providers freely!
                    if ((state.provider === 'muapi' || state.provider === 'wavespeed') && getProviderApiKey(state.provider)) {
                        url = await uploadFileForProvider(state.provider, file);
                    } else {
                        url = await uploadFileForProvider('siray', file); // data URL works everywhere & uploads on demand
                    }
                } catch (err) {
                    // Fallback to data URL so we NEVER lose the user's selected image
                    url = await uploadFileForProvider('siray', file);
                    console.warn('[ImageStudio] Provider upload deferred to data URL:', err.message);
                }
                state.referenceImages.push({ url, thumbnail: thumb, name: file.name });
            }
            state.useReferences = true;

            // Gentle helpful UX: if current model is T2I-only, offer/auto-select sibling I2I ONLY if user hasn't explicitly chosen one,
            // while NEVER wiping prompt or settings!
            const currentModel = getSelectedModelObj();
            if (currentModel && currentModel.mode === 't2i' && !currentModel.supportsBoth) {
                const sameProviderI2I = getUnifiedImageModels({ providerFilter: state.provider }).filter((m) => m.mode === 'i2i');
                if (sameProviderI2I.length > 0) {
                    const familyMatch = sameProviderI2I.find((m) => m.family === currentModel.family) || sameProviderI2I[0];
                    selectModel(familyMatch);
                }
            } else {
                syncComposerUI();
                schedulePersist();
            }
        } finally {
            addRefBtn.classList.remove('opacity-50', 'pointer-events-none');
            refFileInput.value = '';
        }
    }

    refFileInput.onchange = (e) => addReferenceFiles(e.target.files);

    // Drag & drop directly onto composer
    composerCard.addEventListener('dragover', (e) => {
        e.preventDefault();
        composerCard.classList.add('border-primary/70', 'ring-2', 'ring-primary/20');
    });
    composerCard.addEventListener('dragleave', () => {
        composerCard.classList.remove('border-primary/70', 'ring-2', 'ring-primary/20');
    });
    composerCard.addEventListener('drop', (e) => {
        e.preventDefault();
        composerCard.classList.remove('border-primary/70', 'ring-2', 'ring-primary/20');
        if (e.dataTransfer?.files?.length) addReferenceFiles(e.dataTransfer.files);
    });

    // Clipboard image paste into textarea
    textarea.addEventListener('paste', (e) => {
        const items = Array.from(e.clipboardData?.items || []);
        const imgFiles = items
            .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
            .map((it) => it.getAsFile())
            .filter(Boolean);
        if (imgFiles.length) {
            e.preventDefault();
            addReferenceFiles(imgFiles);
        }
    });

    function openMergePreviewModal(refs) {
        const overlay = document.createElement('div');
        overlay.className = 'fixed inset-0 z-[145] bg-black/85 backdrop-blur-md flex items-center justify-center p-4';
        overlay.innerHTML = `
            <div class="bg-[#0e0e15] border border-white/15 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-4xl text-xs text-white">
                <div class="flex items-center justify-between px-5 py-3.5 border-b border-white/10">
                    <div>
                        <div class="font-black text-sm">🧩 Smart Zero-Crop Merged Preview (JPG)</div>
                        <div id="mp-meta" class="text-[11px] text-white/50 mt-0.5">Composing ${refs.length} images...</div>
                    </div>
                    <button id="mp-close" type="button" class="w-8 h-8 rounded-lg bg-white/5 hover:bg-white/15 text-white/60 hover:text-white">✕</button>
                </div>
                <div id="mp-stage" class="flex-1 overflow-auto p-4 bg-[#06060a] flex items-center justify-center min-h-[240px]">
                    <div class="w-8 h-8 rounded-full border-2 border-primary/30 border-t-primary animate-spin"></div>
                </div>
                <div class="px-5 py-3 border-t border-white/10 bg-[#09090e] flex flex-wrap items-center justify-between gap-2">
                    <span class="text-[10px] text-white/45">Max 5000×5000px · Original aspect ratios preserved · JPEG compressed</span>
                    <div class="flex items-center gap-2">
                        <button id="mp-keep-auto" type="button" class="px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 font-bold">✓ Keep Auto-Merge ON</button>
                        <button id="mp-replace-now" type="button" class="px-3.5 py-2 rounded-xl bg-primary text-black font-black hover:brightness-110">Flatten into 1 Ref Now</button>
                    </div>
                </div>
            </div>
        `;
        const close = () => { if (overlay.parentNode) overlay.remove(); };
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
        overlay.querySelector('#mp-close').onclick = close;
        document.body.appendChild(overlay);

        let mergedResult = null;
        mergeReferenceImagesToJpeg(refs, { maxDimension: 5000, quality: 0.9 })
            .then((res) => {
                mergedResult = res;
                const kb = Math.round(res.sizeBytes / 1024);
                const sizeNote = res.normalized ? 'Sizes averaged (high variance)' : 'Original sizes preserved';
                const capNote = res.capped ? ' · Scaled to ≤5000px' : '';
                overlay.querySelector('#mp-meta').textContent =
                    `${res.count} images → ${res.width}×${res.height}px · ${kb} KB JPG · ${sizeNote}${capNote}`;
                overlay.querySelector('#mp-stage').innerHTML =
                    `<img src="${res.dataUrl}" class="max-h-[60vh] max-w-full object-contain rounded-xl border border-white/10 shadow-2xl">`;
            })
            .catch((err) => {
                overlay.querySelector('#mp-stage').innerHTML = `<div class="text-red-300 font-bold">Merge failed: ${escapeHtml(err.message)}</div>`;
            });

        overlay.querySelector('#mp-keep-auto').onclick = () => {
            state.autoMergeRefs = true;
            syncComposerUI();
            schedulePersist();
            close();
        };
        overlay.querySelector('#mp-replace-now').onclick = () => {
            if (!mergedResult) return;
            state.referenceImages = [{
                url: mergedResult.dataUrl,
                thumbnail: mergedResult.dataUrl,
                name: mergedResult.filename,
            }];
            state.autoMergeRefs = false;
            state.useReferences = true;
            syncComposerUI();
            schedulePersist();
            close();
        };
    }

    function renderElementsBar() {
        const savedEls = getSavedElements();
        elementsBar.innerHTML = '';

        const label = document.createElement('span');
        label.className = 'text-[10px] font-black uppercase tracking-wider text-white/40 shrink-0 mr-0.5';
        label.textContent = '@ Elements';
        elementsBar.appendChild(label);

        savedEls.forEach((el) => {
            const isMentioned = new RegExp(`@${el.handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(state.prompt);
            const thumb = el.images?.[0]?.thumbnail || el.images?.[0]?.url || '';
            const chip = document.createElement('div');
            chip.className = `flex items-center gap-1.5 pl-1.5 pr-1 py-1 rounded-xl border text-[11px] font-bold shrink-0 transition-all cursor-pointer ${
                isMentioned
                    ? 'bg-primary/20 border-primary/50 text-primary'
                    : 'bg-white/5 hover:bg-white/10 border-white/10 text-white/80'
            }`;
            chip.title = `${el.name}${el.triggerPrompt ? ` — ${el.triggerPrompt}` : ''} (Click to insert @${el.handle})`;
            chip.innerHTML = `
                ${thumb ? `<img src="${escapeHtml(thumb)}" class="w-5 h-5 rounded-md object-cover border border-white/15">` : `<span class="w-5 h-5 rounded-md bg-white/10 text-[10px] flex items-center justify-center">@</span>`}
                <span class="max-w-[110px] truncate">@${escapeHtml(el.handle)}</span>
                <button type="button" class="el-edit-chip px-1 text-[10px] text-white/40 hover:text-white" title="Edit @${escapeHtml(el.handle)}">✎</button>
            `;
            chip.onclick = () => insertElementHandle(el.handle);
            chip.querySelector('.el-edit-chip').onclick = (e) => {
                e.stopPropagation();
                openElementModal({ existing: el, onSaved: () => syncComposerUI() });
            };
            elementsBar.appendChild(chip);
        });

        const addBtn = document.createElement('button');
        addBtn.id = 'df-add-element-btn';
        addBtn.type = 'button';
        addBtn.className = 'px-2.5 py-1 rounded-xl bg-white/5 hover:bg-primary/15 border border-dashed border-white/20 hover:border-primary/50 text-[11px] font-bold text-white/65 hover:text-primary shrink-0 transition-all';
        addBtn.textContent = savedEls.length ? '+ New @ Element' : '+ Create @ Element / Soul ID';
        addBtn.onclick = () => openElementModal({
            seedImages: state.referenceImages,
            onSaved: (created) => {
                if (created?.handle) insertElementHandle(created.handle);
                syncComposerUI();
            },
        });
        elementsBar.appendChild(addBtn);

        const recentBtn = document.createElement('button');
        recentBtn.id = 'df-recent-prompts-btn';
        recentBtn.type = 'button';
        recentBtn.className = `px-2.5 py-1 rounded-xl border text-[11px] font-bold shrink-0 transition-all ${
            recentPromptsOpen
                ? 'bg-primary/20 border-primary/50 text-primary'
                : 'bg-white/5 hover:bg-white/10 border-white/15 hover:border-primary/40 text-white/70 hover:text-primary'
        }`;
        recentBtn.title = 'Load recent unique prompts (shows 3 initially, click Load more for older)';
        recentBtn.textContent = '🕘 Recent Prompt';
        recentBtn.onclick = () => {
            recentPromptsOpen = !recentPromptsOpen;
            if (recentPromptsOpen) recentPromptsLimit = DEFAULT_VISIBLE_PROMPTS;
            renderRecentPromptsPanel();
            renderElementsBar();
        };
        elementsBar.appendChild(recentBtn);
    }

    function renderRecentPromptsPanel() {
        if (!recentPromptsOpen) {
            // Unload DOM nodes & reset limit when closed so older prompts never stay in memory
            recentPromptsLimit = DEFAULT_VISIBLE_PROMPTS;
            recentPromptsPanel.innerHTML = '';
            recentPromptsPanel.classList.add('hidden');
            recentPromptsPanel.classList.remove('flex');
            return;
        }

        const page = getRecentPromptsPage({ offset: 0, limit: recentPromptsLimit });
        const prompts = page.items;
        recentPromptsPanel.classList.remove('hidden');
        recentPromptsPanel.classList.add('flex');
        recentPromptsPanel.innerHTML = '';

        const headerRow = document.createElement('div');
        headerRow.className = 'flex items-center justify-between gap-2';
        headerRow.innerHTML = `
            <span class="text-[10px] font-black uppercase tracking-wider text-white/45">Recent Unique Prompts${page.total ? ` (${prompts.length} of ${page.total})` : ''}</span>
            <div class="flex items-center gap-1.5">
                ${page.total ? '<button id="df-recent-clear" type="button" class="text-[10px] font-bold text-white/45 hover:text-red-300 px-1.5 py-0.5 rounded-lg">Clear</button>' : ''}
                <button id="df-recent-close" type="button" class="text-[10px] font-bold text-white/45 hover:text-white px-1.5 py-0.5 rounded-lg">✕</button>
            </div>
        `;
        headerRow.querySelector('#df-recent-close').onclick = () => {
            recentPromptsOpen = false;
            renderRecentPromptsPanel();
            renderElementsBar();
        };
        headerRow.querySelector('#df-recent-clear')?.addEventListener('click', () => {
            clearRecentPrompts();
            recentPromptsLimit = DEFAULT_VISIBLE_PROMPTS;
            renderRecentPromptsPanel();
        });
        recentPromptsPanel.appendChild(headerRow);

        if (!prompts.length) {
            const empty = document.createElement('div');
            empty.className = 'text-[11px] text-white/45 py-1.5 px-2.5 rounded-xl bg-white/[0.03] border border-white/10';
            empty.textContent = 'No recent prompts saved yet. Generate an image to save it here.';
            recentPromptsPanel.appendChild(empty);
            return;
        }

        const listWrap = document.createElement('div');
        listWrap.className = 'flex flex-col gap-1.5 max-h-48 overflow-y-auto overscroll-contain custom-scrollbar';
        prompts.forEach((pText, idx) => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'w-full text-left px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-primary/15 border border-white/10 hover:border-primary/40 transition-all flex items-start gap-2';
            row.innerHTML = `
                <span class="text-[10px] font-black text-primary shrink-0 mt-0.5">#${idx + 1}</span>
                <span class="text-[11px] text-white/85 leading-snug line-clamp-2 break-words">${escapeHtml(pText)}</span>
            `;
            row.onclick = () => {
                state.prompt = pText;
                textarea.value = pText;
                autoResizeTextarea();
                recentPromptsOpen = false;
                renderRecentPromptsPanel();
                syncComposerUI();
                schedulePersist();
                textarea.focus();
            };
            listWrap.appendChild(row);
        });
        recentPromptsPanel.appendChild(listWrap);

        if (page.hasMore) {
            const remaining = page.total - prompts.length;
            const loadMoreBtn = document.createElement('button');
            loadMoreBtn.id = 'df-recent-load-more';
            loadMoreBtn.type = 'button';
            loadMoreBtn.className = 'w-full py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-[11px] font-bold text-white/75 hover:text-primary transition-all';
            loadMoreBtn.textContent = `Load more (+${Math.min(DEFAULT_VISIBLE_PROMPTS, remaining)} older prompt${remaining === 1 ? '' : 's'} · ${remaining} left)`;
            loadMoreBtn.onclick = () => {
                recentPromptsLimit += DEFAULT_VISIBLE_PROMPTS;
                renderRecentPromptsPanel();
            };
            recentPromptsPanel.appendChild(loadMoreBtn);
        }
    }

    function renderCompareDrawer() {
        if (!state.showCompare) return;
        const allModels = getUnifiedImageModels();
        const selectedKeys = new Set(state.compareModels.map((m) => `${m.provider}:${m.id}`));
        const q = (state.compareSearch || '').trim().toLowerCase();
        const filteredModels = q
            ? allModels.filter((m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || m.providerName.toLowerCase().includes(q))
            : allModels.slice(0, 24);

        const extraLines = state.compareVariantsText.split('\n').map((s) => s.trim()).filter(Boolean);
        const promptPreview = expandPromptMatrix(state.prompt || 'Your prompt here', extraLines);
        const modelCount = Math.max(1, state.compareModels.length);
        const totalJobs = promptPreview.length * modelCount;
        const activeRefsCount = state.useReferences ? state.referenceImages.length : 0;
        const totalEstUsd = (state.compareModels.length ? state.compareModels : [getSelectedModelObj()].filter(Boolean))
            .reduce((sum, m) => sum + estimateGenerationCost({
                provider: m.provider,
                modelObj: m,
                modelId: m.id,
                mediaType: 'image',
                batchCount: promptPreview.length,
                inputImageCount: activeRefsCount,
                mergedInput: state.autoMergeRefs && activeRefsCount >= 2,
                resolution: state.resolution,
            }).totalCost, 0);

        compareDrawer.innerHTML = `
            <div class="flex items-center justify-between pb-2.5 mb-3 border-b border-white/10">
                <div>
                    <span class="text-xs font-black uppercase tracking-wider text-white">⚖ A-B Model Compare & Prompt Variable Matrix</span>
                    <span class="ml-2 text-[10px] text-white/45">Compare 2–4 models side-by-side or expand <code class="text-primary">{option A|option B}</code> wildcards</span>
                </div>
                <button id="cmp-close" type="button" class="text-white/40 hover:text-white text-xs font-bold px-2 py-0.5 rounded-lg hover:bg-white/10">✕ Close</button>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <!-- Left: Pick 2-4 Models -->
                <div class="flex flex-col gap-2">
                    <div class="flex items-center justify-between">
                        <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Models to Compare (${state.compareModels.length}/4)</label>
                        <input id="cmp-model-search" type="text" value="${escapeHtml(state.compareSearch)}" placeholder="Filter models..." class="bg-white/5 border border-white/10 rounded-lg px-2.5 py-1 text-[11px] text-white focus:outline-none focus:border-primary/50 w-40">
                    </div>
                    <div class="flex flex-wrap gap-1.5">
                        ${state.compareModels.map((m) => {
                            const pm = getProviderMeta(m.provider);
                            return `<span class="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-primary/15 border border-primary/40 text-[11px] font-bold text-white">
                                <span class="px-1 rounded text-[9px] font-black text-black" style="background:${pm.color}">${escapeHtml(pm.badge)}</span>
                                <span class="truncate max-w-[130px]">${escapeHtml(m.name)}</span>
                                <button type="button" data-rm-cmp="${escapeHtml(`${m.provider}:${m.id}`)}" class="cmp-rm text-white/50 hover:text-red-300">✕</button>
                            </span>`;
                        }).join('')}
                    </div>
                    <div class="max-h-32 overflow-y-auto custom-scrollbar flex flex-col gap-1 pr-1">
                        ${filteredModels.slice(0, 30).map((m) => {
                            const key = `${m.provider}:${m.id}`;
                            const picked = selectedKeys.has(key);
                            const pm = getProviderMeta(m.provider);
                            return `<button type="button" data-toggle-cmp="${escapeHtml(key)}" class="cmp-pick-btn flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-left transition-all ${
                                picked ? 'bg-primary/15 border-primary/40 text-white' : 'bg-white/[0.03] hover:bg-white/[0.08] border-white/5 text-white/75'
                            }">
                                <span class="flex items-center gap-1.5 min-w-0">
                                    <span class="px-1 rounded text-[9px] font-black text-black shrink-0" style="background:${pm.color}">${escapeHtml(pm.badge)}</span>
                                    <span class="truncate font-bold text-[11px]">${escapeHtml(m.name)}</span>
                                </span>
                                <span class="text-[10px] font-black ${picked ? 'text-primary' : 'text-white/30'}">${picked ? '✓' : '+'}</span>
                            </button>`;
                        }).join('')}
                    </div>
                </div>

                <!-- Right: Prompt Variants + Seed + Launch -->
                <div class="flex flex-col gap-2.5">
                    <div class="flex flex-col gap-1">
                        <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Extra Prompt Variants (Optional, 1 per line · or use {a|b|c} in main prompt)</label>
                        <textarea id="cmp-variants" rows="3" placeholder="Optional extra prompt lines to run alongside your main prompt..." class="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-primary/50 resize-none">${escapeHtml(state.compareVariantsText)}</textarea>
                    </div>
                    <label class="flex items-center justify-between px-3 py-2 rounded-xl bg-white/[0.03] border border-white/10 cursor-pointer">
                        <span class="text-[11px] font-bold text-white/80">Lock shared seed across compared models</span>
                        <input id="cmp-lock-seed" type="checkbox" ${state.compareLockSeed ? 'checked' : ''} class="w-4 h-4 accent-primary cursor-pointer">
                    </label>
                    <div class="flex items-center justify-between gap-2 pt-1 mt-auto">
                        <div class="text-[11px] text-white/60">
                            <strong class="text-white">${totalJobs} jobs</strong> (${modelCount} model${modelCount > 1 ? 's' : ''} × ${promptPreview.length} prompt${promptPreview.length > 1 ? 's' : ''}) · Est. <strong class="text-emerald-300">~${formatUsd(totalEstUsd)}</strong>
                        </div>
                        <button id="cmp-run-btn" type="button" class="px-4 py-2 rounded-xl bg-primary text-black font-black text-xs hover:brightness-110 transition-all">⚡ Queue Matrix (${totalJobs})</button>
                    </div>
                </div>
            </div>
        `;

        compareDrawer.querySelector('#cmp-close').onclick = () => { state.showCompare = false; syncComposerUI(); };
        compareDrawer.querySelector('#cmp-model-search').oninput = (e) => {
            state.compareSearch = e.target.value;
            renderCompareDrawer();
            const inp = compareDrawer.querySelector('#cmp-model-search');
            if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
        };
        compareDrawer.querySelector('#cmp-variants').oninput = (e) => {
            state.compareVariantsText = e.target.value;
            // Refresh job count without losing textarea focus
            const extra = state.compareVariantsText.split('\n').map((s) => s.trim()).filter(Boolean);
            const cnt = expandPromptMatrix(state.prompt || 'Your prompt', extra).length * Math.max(1, state.compareModels.length);
            const runBtn = compareDrawer.querySelector('#cmp-run-btn');
            if (runBtn) runBtn.textContent = `⚡ Queue Matrix (${cnt})`;
        };
        compareDrawer.querySelector('#cmp-lock-seed').onchange = (e) => { state.compareLockSeed = e.target.checked; };

        const toggleCompareModel = (composite) => {
            const idx = state.compareModels.findIndex((m) => `${m.provider}:${m.id}` === composite);
            if (idx >= 0) {
                state.compareModels.splice(idx, 1);
            } else {
                if (state.compareModels.length >= 4) {
                    alert('You can compare up to 4 models at once.');
                    return;
                }
                const found = allModels.find((m) => `${m.provider}:${m.id}` === composite);
                if (found) state.compareModels.push(found);
            }
            renderCompareDrawer();
        };

        compareDrawer.querySelectorAll('.cmp-rm').forEach((b) => {
            b.onclick = () => toggleCompareModel(b.dataset.rmCmp);
        });
        compareDrawer.querySelectorAll('.cmp-pick-btn').forEach((b) => {
            b.onclick = () => toggleCompareModel(b.dataset.toggleCmp);
        });

        compareDrawer.querySelector('#cmp-run-btn').onclick = async () => {
            const models = state.compareModels.length > 0 ? state.compareModels : [getSelectedModelObj()].filter(Boolean);
            const extra = state.compareVariantsText.split('\n').map((s) => s.trim()).filter(Boolean);
            const prompts = expandPromptMatrix(state.prompt, extra);
            if (!prompts.length) {
                textarea.focus();
                alert('Enter a prompt (with optional {a|b|c} wildcards) before running the Compare Matrix.');
                return;
            }
            // Ensure API keys exist for all chosen non-local models
            for (const m of models) {
                if (m.provider !== 'local' && !getProviderMeta(m.provider).hasKey) {
                    alert(`API key missing for ${getProviderMeta(m.provider).name}. Configure it in Settings first.`);
                    document.body.appendChild(SettingsModal(null, 'api'));
                    return;
                }
            }
            const sharedSeed = state.compareLockSeed
                ? (state.seed >= 0 ? state.seed : Math.floor(Math.random() * 999_999_999))
                : -1;
            const jobs = buildCompareJobs({ baseParams: {}, models, prompts, sharedSeed });
            state.showCompare = false;
            syncComposerUI();
            for (const j of jobs) {
                await triggerGenerate({
                    provider: j.provider,
                    model: j.model,
                    modelName: j.modelName,
                    mode: j.mode,
                    prompt: j.prompt,
                    seed: j.seed,
                });
            }
        };
    }

    function renderRefTray() {
        const countDot = addRefBtn.querySelector('#ref-count-dot');
        if (state.referenceImages.length === 0) {
            refTray.classList.add('hidden');
            refTray.classList.remove('flex');
            if (countDot) countDot.classList.add('hidden');
            return;
        }
        refTray.classList.remove('hidden');
        refTray.classList.add('flex');
        if (countDot) {
            countDot.textContent = String(state.referenceImages.length);
            countDot.classList.remove('hidden');
            countDot.classList.add('flex');
        }

        refTray.innerHTML = '';
        state.referenceImages.forEach((ref, idx) => {
            const chip = document.createElement('div');
            const isHosted = isHttpUrl(ref.url);
            const isLowRes = Boolean(ref.isLowResThumb);
            chip.className = `relative group/ref w-12 h-12 rounded-xl overflow-hidden border transition-all ${
                isLowRes
                    ? 'border-amber-400/80'
                    : (state.useReferences ? 'border-primary/70' : 'border-white/15 opacity-45')
            }`;
            chip.innerHTML = `
                <img src="${escapeHtml(ref.thumbnail || ref.url)}" class="w-full h-full object-cover" title="${escapeHtml(isLowRes ? 'Low-res legacy thumbnail — re-upload original for exact character identity' : (isHosted ? `${ref.name || 'Reference'} (${ref.url})` : (ref.name || 'Reference image')))}">
                ${isLowRes ? '<span class="absolute bottom-0.5 left-0.5 px-1 rounded bg-amber-500/90 text-black text-[8px] font-black leading-tight" title="Low-res legacy thumbnail — re-upload original for exact identity">⚠</span>' : (isHosted ? '<span class="absolute bottom-0.5 left-0.5 px-1 rounded bg-black/75 text-[8px] leading-tight text-white" title="Using hosted server URL (full resolution, low RAM)">🔗</span>' : '')}
                <button type="button" class="remove-ref absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/80 text-white text-[9px] font-black flex items-center justify-center opacity-0 group-hover/ref:opacity-100 hover:bg-red-500 transition-all">✕</button>
            `;
            chip.querySelector('.remove-ref').onclick = () => {
                state.referenceImages.splice(idx, 1);
                syncComposerUI();
                schedulePersist();
            };
            refTray.appendChild(chip);
        });

        // Toggle pill: lets user pause/resume reference images WITHOUT deleting them!
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = `px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all ${
            state.useReferences
                ? 'bg-primary/15 border-primary/40 text-primary'
                : 'bg-white/5 border-white/15 text-white/50 hover:text-white'
        }`;
        toggleBtn.textContent = state.useReferences ? '✓ Using Ref Images' : 'Refs Paused (Click to Enable)';
        toggleBtn.onclick = () => {
            state.useReferences = !state.useReferences;
            syncComposerUI();
            schedulePersist();
        };
        refTray.appendChild(toggleBtn);

        // Smart Multi-Image Auto-Merge (Save Cost on Seedream 5.5, Kling, etc. — zero crop, ≤5000px JPG!)
        if (state.referenceImages.length >= 2) {
            const mergeToggle = document.createElement('label');
            mergeToggle.id = 'df-automerge-toggle';
            mergeToggle.title = 'Automatically combine multiple input images into 1 zero-crop JPEG (≤5000×5000px, auto-averaged sizes when differing widely) to save per-input-image fees!';
            mergeToggle.className = `flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-black border cursor-pointer transition-all select-none ${
                state.autoMergeRefs
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                    : 'bg-white/5 border-white/15 text-white/65 hover:text-emerald-200 hover:border-emerald-400/35'
            }`;
            mergeToggle.innerHTML = `<input type="checkbox" ${state.autoMergeRefs ? 'checked' : ''} class="w-3.5 h-3.5 accent-emerald-400"><span>Merge ${state.referenceImages.length}→1 JPG (≤5000px)</span>`;
            mergeToggle.querySelector('input').onchange = (e) => {
                state.autoMergeRefs = Boolean(e.target.checked);
                syncComposerUI();
                schedulePersist();
            };
            refTray.appendChild(mergeToggle);

            const previewBtn = document.createElement('button');
            previewBtn.id = 'df-preview-merge-btn';
            previewBtn.type = 'button';
            previewBtn.className = 'px-2 py-1 rounded-lg text-[10px] font-bold bg-white/5 hover:bg-white/15 border border-white/10 text-white/75 hover:text-white transition-all';
            previewBtn.textContent = '👁 Preview Merge';
            previewBtn.onclick = () => openMergePreviewModal(state.referenceImages);
            refTray.appendChild(previewBtn);
        }

        // Quick-save current refs as an @ Element / Soul ID
        const saveElBtn = document.createElement('button');
        saveElBtn.type = 'button';
        saveElBtn.className = 'px-2 py-1 rounded-lg text-[10px] font-bold bg-white/5 hover:bg-primary/15 border border-white/10 text-white/65 hover:text-primary transition-all';
        saveElBtn.textContent = '@ Save as Element';
        saveElBtn.onclick = () => openElementModal({
            seedImages: state.referenceImages,
            onSaved: (created) => {
                if (created?.handle) insertElementHandle(created.handle);
                syncComposerUI();
            },
        });
        refTray.appendChild(saveElBtn);

        const clearAllBtn = document.createElement('button');
        clearAllBtn.type = 'button';
        clearAllBtn.className = 'text-[10px] font-bold text-white/40 hover:text-red-300 px-2 py-1';
        clearAllBtn.textContent = 'Clear Refs';
        clearAllBtn.onclick = () => {
            state.referenceImages = [];
            syncComposerUI();
            schedulePersist();
        };
        refTray.appendChild(clearAllBtn);
    }

    // =========================================================================
    // SYNC COMPOSER UI
    // =========================================================================
    function syncComposerUI() {
        const modelObj = getSelectedModelObj();
        const providerMeta = getProviderMeta(state.provider);

        const badgeEl = modelBtn.querySelector('#df-provider-badge');
        const labelEl = modelBtn.querySelector('#df-model-label');
        const modeEl = modelBtn.querySelector('#df-mode-badge');
        if (badgeEl) {
            badgeEl.textContent = providerMeta.badge || 'AI';
            badgeEl.style.background = providerMeta.color || '#22d3ee';
        }
        if (labelEl) labelEl.textContent = modelObj?.name || state.modelName || state.model;
        if (modeEl) {
            const effectiveMode = (state.referenceImages.length > 0 && state.useReferences && (modelObj?.mode === 'i2i' || modelObj?.supportsBoth))
                ? 'I2I'
                : (modelObj?.mode || 't2i').toUpperCase();
            modeEl.textContent = effectiveMode;
        }

        const arIcon = arBtn.querySelector('#df-ar-icon');
        if (arIcon) arIcon.innerHTML = renderAspectRatioIcon(state.aspectRatio, { size: 13 });
        const arLabel = arBtn.querySelector('#df-ar-label');
        if (arLabel) arLabel.textContent = state.aspectRatio;

        const resolutions = modelObj?.resolutions || [];
        if (resolutions.length > 0) {
            qualityBtn.classList.remove('hidden');
            qualityBtn.classList.add('flex');
            const qLabel = qualityBtn.querySelector('#df-quality-label');
            if (qLabel) qLabel.textContent = state.resolution || resolutions[0];
        } else {
            qualityBtn.classList.add('hidden');
            qualityBtn.classList.remove('flex');
        }

        // Batch count buttons
        batchGroup.querySelectorAll('.batch-btn').forEach((btn) => {
            const active = Number(btn.dataset.batch) === state.batchCount;
            btn.className = `batch-btn px-2 py-1.5 rounded-lg text-[11px] font-black transition-all ${
                active ? 'bg-primary text-black' : 'text-white/55 hover:text-white'
            }`;
        });

        // Drawers
        advancedDrawer.classList.toggle('hidden', !state.showAdvanced);
        toolsDrawer.classList.toggle('hidden', !state.showTools);
        cameraDrawer.classList.toggle('hidden', !state.showCamera);
        compareDrawer.classList.toggle('hidden', !state.showCompare);
        advBtn.classList.toggle('border-primary/50', state.showAdvanced);
        advBtn.classList.toggle('text-primary', state.showAdvanced);
        toolsBtn.classList.toggle('border-primary/50', state.showTools);
        toolsBtn.classList.toggle('text-primary', state.showTools);
        const camSettings = {
            enabled: state.cameraEnabled,
            cameraId: state.cameraId,
            lensId: state.lensId,
            apertureId: state.apertureId,
        };
        const camSuffix = buildCameraPromptSuffix(camSettings);
        const camActive = Boolean(camSuffix);
        cameraBtn.classList.toggle('border-primary/50', state.showCamera || camActive);
        cameraBtn.classList.toggle('text-primary', state.showCamera || camActive);
        const camDot = cameraBtn.querySelector('#df-camera-dot');
        if (camDot) camDot.classList.toggle('hidden', !camActive);
        const camShort = getCameraShortSummary(camSettings);
        cameraBtn.title = camActive
            ? `Active in prompt: ${camSuffix}`
            : 'Add pro magazine or latest smartphone camera, lens & aperture to your prompt';
        const camLabelSpan = cameraBtn.querySelector('span');
        if (camLabelSpan) camLabelSpan.textContent = camShort ? `📷 ${camShort}` : '📷 Camera';
        compareBtn.classList.toggle('border-primary/50', state.showCompare);
        compareBtn.classList.toggle('text-primary', state.showCompare);
        if (state.showCompare) renderCompareDrawer();

        // Sync Camera Drawer inputs & preview
        const camCheckEl = cameraDrawer.querySelector('#cam-enabled-check');
        if (camCheckEl) camCheckEl.checked = Boolean(state.cameraEnabled);
        const camBodyEl = cameraDrawer.querySelector('#cam-body-select');
        if (camBodyEl) camBodyEl.value = state.cameraId || '';
        const camLensEl = cameraDrawer.querySelector('#cam-lens-select');
        if (camLensEl) camLensEl.value = state.lensId || '';
        const camApEl = cameraDrawer.querySelector('#cam-aperture-select');
        if (camApEl) camApEl.value = state.apertureId || '';
        const camPreviewEl = cameraDrawer.querySelector('#cam-prompt-preview');
        if (camPreviewEl) {
            camPreviewEl.textContent = camSuffix
                ? `, ${camSuffix}`
                : (state.cameraEnabled
                    ? 'Select a camera body, lens, or aperture above to append to your prompt.'
                    : 'Off — enable "Include in Prompt" and choose a camera, lens, or aperture.');
            camPreviewEl.className = `text-[11px] font-mono leading-relaxed break-words ${camSuffix ? 'text-cyan-300' : 'text-white/50'}`;
        }
        cameraDrawer.querySelectorAll('.cam-kit-btn').forEach((btn) => {
            const kit = QUICK_CAMERA_KITS.find((k) => k.id === btn.dataset.kit);
            const activeKit = Boolean(
                kit && state.cameraEnabled &&
                state.cameraId === kit.cameraId &&
                state.lensId === kit.lensId &&
                state.apertureId === kit.apertureId
            );
            btn.className = `cam-kit-btn px-2.5 py-1.5 rounded-lg border text-[11px] font-bold transition-all ${
                activeKit
                    ? 'bg-primary/20 border-primary/50 text-primary'
                    : 'bg-[#191926] hover:bg-[#232336] border-white/10 text-white/85 hover:text-primary'
            }`;
        });

        // Sync Advanced inputs
        const negEl = advancedDrawer.querySelector('#adv-neg-prompt');
        if (negEl && negEl.value !== state.negativePrompt) negEl.value = state.negativePrompt;
        const seedEl = advancedDrawer.querySelector('#adv-seed');
        if (seedEl) seedEl.value = String(state.seed);
        const stepsEl = advancedDrawer.querySelector('#adv-steps');
        if (stepsEl) stepsEl.value = String(state.steps);
        const stepsVal = advancedDrawer.querySelector('#adv-steps-val');
        if (stepsVal) stepsVal.textContent = String(state.steps);
        const cfgEl = advancedDrawer.querySelector('#adv-cfg');
        if (cfgEl) cfgEl.value = String(state.guidanceScale);
        const cfgVal = advancedDrawer.querySelector('#adv-cfg-val');
        if (cfgVal) cfgVal.textContent = String(state.guidanceScale);
        const wEl = advancedDrawer.querySelector('#adv-width');
        if (wEl) wEl.value = state.customWidth ? String(state.customWidth) : '';
        const hEl = advancedDrawer.querySelector('#adv-height');
        if (hEl) hEl.value = state.customHeight ? String(state.customHeight) : '';
        const loraEl = advancedDrawer.querySelector('#adv-lora');
        if (loraEl && loraEl.value !== state.lora) loraEl.value = state.lora;
        const loraWEl = advancedDrawer.querySelector('#adv-lora-weight');
        if (loraWEl) loraWEl.value = String(state.loraWeight);
        const refStrEl = advancedDrawer.querySelector('#adv-ref-strength');
        if (refStrEl) refStrEl.value = String(state.referenceStrength);
        const refStrVal = advancedDrawer.querySelector('#adv-ref-val');
        if (refStrVal) refStrVal.textContent = `${state.referenceStrength}%`;
        const safetyEl = advancedDrawer.querySelector('#adv-safety-checker');
        if (safetyEl) safetyEl.checked = Boolean(state.enableSafetyChecker);

        advancedDrawer.querySelectorAll('.adv-style-btn').forEach((btn) => {
            const active = btn.dataset.style === state.style;
            btn.className = `adv-style-btn px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all ${
                active
                    ? 'bg-primary/20 border-primary/50 text-primary'
                    : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
            }`;
        });

        renderElementsBar();
        renderRefTray();
        updateGenerateButtonLabel();
    }

    function updateImageBalancePill(snapshot = null) {
        const bal = getProviderBalanceDisplay(state.provider, snapshot);
        const pMeta = getProviderMeta(state.provider);
        const el = toolbar.querySelector('#gal-balance-text');
        if (el) el.textContent = `${pMeta.badge}: ${bal.label}`;
        return bal;
    }

    function updateGenerateButtonLabel(snapshot = null) {
        const runningOrQueued = queueJobs.filter((j) => j.status === 'running' || j.status === 'queued').length;
        const modelObj = getSelectedModelObj();
        const elResolved = resolveElementsInPrompt(state.prompt);
        const rawInputCount = (state.useReferences ? state.referenceImages.length : 0) + elResolved.elementImages.length;
        const expandedPrompts = expandPromptMatrix(state.prompt);
        const effectiveCount = Math.max(1, expandedPrompts.length) * state.batchCount;
        const batchSuffix = effectiveCount > 1 ? ` (${effectiveCount}×)` : '';

        const est = estimateGenerationCost({
            provider: state.provider,
            modelObj,
            modelId: state.model,
            mediaType: 'image',
            batchCount: effectiveCount,
            inputImageCount: rawInputCount,
            mergedInput: state.autoMergeRefs && rawInputCount >= 2,
            resolution: state.resolution,
        });
        const bal = updateImageBalancePill(snapshot);

        if (costBadge) {
            costBadge.innerHTML = `
                <div class="flex items-center gap-1.5 text-[10px] font-mono">
                    <span class="font-bold text-white/80">Est. Cost: <span class="text-primary">${escapeHtml(est.label)}</span></span>
                    <span class="text-white/25">·</span>
                    <span class="${bal.ok ? 'text-emerald-300' : 'text-white/45'}">Bal: ${escapeHtml(bal.label)}</span>
                </div>
                ${est.savedCost > 0 ? `<span class="text-[9px] font-black text-emerald-400">Merged · Saved ${formatUsd(est.savedCost)}</span>` : ''}
            `;
        }

        if (runningOrQueued > 0) {
            generateBtn.innerHTML = `<span>+ Queue${batchSuffix} ✨</span>`;
        } else {
            generateBtn.innerHTML = `<span>Generate${batchSuffix} ✨</span>`;
        }
    }

    // Bind Advanced Drawer controls
    advancedDrawer.querySelector('#adv-close').onclick = () => { state.showAdvanced = false; syncComposerUI(); };
    advancedDrawer.querySelector('#adv-neg-prompt').oninput = (e) => { state.negativePrompt = e.target.value; schedulePersist(); };
    advancedDrawer.querySelector('#adv-seed').oninput = (e) => { state.seed = parseInt(e.target.value, 10); if (!Number.isFinite(state.seed)) state.seed = -1; schedulePersist(); };
    advancedDrawer.querySelector('#adv-rand-seed').onclick = () => { state.seed = Math.floor(Math.random() * 999999999); syncComposerUI(); schedulePersist(); };
    advancedDrawer.querySelector('#adv-steps').oninput = (e) => { state.steps = parseInt(e.target.value, 10) || 25; syncComposerUI(); schedulePersist(); };
    advancedDrawer.querySelector('#adv-cfg').oninput = (e) => { state.guidanceScale = parseFloat(e.target.value) || 7.5; syncComposerUI(); schedulePersist(); };
    advancedDrawer.querySelector('#adv-width').oninput = (e) => { state.customWidth = parseInt(e.target.value, 10) || 0; schedulePersist(); };
    advancedDrawer.querySelector('#adv-height').oninput = (e) => { state.customHeight = parseInt(e.target.value, 10) || 0; schedulePersist(); };
    advancedDrawer.querySelector('#adv-lora').oninput = (e) => { state.lora = e.target.value.trim(); schedulePersist(); };
    advancedDrawer.querySelector('#adv-lora-weight').oninput = (e) => { state.loraWeight = parseFloat(e.target.value) || 1.0; schedulePersist(); };
    advancedDrawer.querySelector('#adv-ref-strength').oninput = (e) => { state.referenceStrength = parseInt(e.target.value, 10) || 50; syncComposerUI(); schedulePersist(); };
    advancedDrawer.querySelector('#adv-safety-checker').onchange = (e) => { state.enableSafetyChecker = e.target.checked; schedulePersist(); };
    advancedDrawer.querySelectorAll('.adv-style-btn').forEach((btn) => {
        btn.onclick = () => { state.style = btn.dataset.style; syncComposerUI(); schedulePersist(); };
    });

    // Bind Tools Drawer controls
    toolsDrawer.querySelector('#tools-close').onclick = () => { state.showTools = false; syncComposerUI(); };
    toolsDrawer.querySelectorAll('.tool-starter-btn').forEach((btn) => {
        btn.onclick = () => {
            state.prompt = btn.dataset.prompt || '';
            textarea.value = state.prompt;
            autoResizeTextarea();
            schedulePersist();
        };
    });
    toolsDrawer.querySelectorAll('.tool-tag-btn').forEach((btn) => {
        btn.onclick = () => {
            const tag = btn.dataset.tag;
            state.prompt = state.prompt.trim() ? `${state.prompt.trim()}, ${tag}` : tag;
            textarea.value = state.prompt;
            autoResizeTextarea();
            schedulePersist();
        };
    });

    // Bind Camera / Lens / Aperture Drawer controls
    cameraDrawer.querySelector('#cam-close-btn').onclick = () => { state.showCamera = false; syncComposerUI(); };
    cameraDrawer.querySelector('#cam-reset-btn').onclick = () => {
        state.cameraEnabled = false;
        state.cameraId = '';
        state.lensId = '';
        state.apertureId = '';
        syncComposerUI();
        schedulePersist();
    };
    cameraDrawer.querySelector('#cam-enabled-check').onchange = (e) => {
        state.cameraEnabled = e.target.checked;
        syncComposerUI();
        schedulePersist();
    };
    cameraDrawer.querySelector('#cam-body-select').onchange = (e) => {
        state.cameraId = e.target.value;
        if (state.cameraId) state.cameraEnabled = true;
        syncComposerUI();
        schedulePersist();
    };
    cameraDrawer.querySelector('#cam-lens-select').onchange = (e) => {
        state.lensId = e.target.value;
        if (state.lensId) state.cameraEnabled = true;
        syncComposerUI();
        schedulePersist();
    };
    cameraDrawer.querySelector('#cam-aperture-select').onchange = (e) => {
        state.apertureId = e.target.value;
        if (state.apertureId) state.cameraEnabled = true;
        syncComposerUI();
        schedulePersist();
    };
    cameraDrawer.querySelectorAll('.cam-kit-btn').forEach((btn) => {
        btn.onclick = () => {
            const kit = QUICK_CAMERA_KITS.find((k) => k.id === btn.dataset.kit);
            if (!kit) return;
            state.cameraEnabled = true;
            state.cameraId = kit.cameraId;
            state.lensId = kit.lensId;
            state.apertureId = kit.apertureId;
            syncComposerUI();
            schedulePersist();
        };
    });

    // Empty state starters
    emptyState.querySelectorAll('.empty-starter-btn').forEach((btn) => {
        btn.onclick = () => {
            state.prompt = btn.dataset.prompt || '';
            textarea.value = state.prompt;
            autoResizeTextarea();
            textarea.focus();
            schedulePersist();
        };
    });

    // =========================================================================
    // POPOVERS: SEARCHABLE MULTI-PROVIDER MODEL PICKER, AR, QUALITY
    // =========================================================================
    function positionPopover(anchorBtn, widthPx) {
        if (window.innerWidth < 768) {
            popover.style.width = '';
            popover.style.left = '';
            popover.style.bottom = '';
            popover.className = 'fixed inset-x-0 bottom-0 z-[90] bg-[#101018] backdrop-blur-2xl rounded-t-3xl border-t border-white/15 shadow-4xl p-4 pb-safe max-h-[82dvh] overflow-y-auto';
            popoverBackdrop.classList.remove('hidden');
            return;
        }
        popoverBackdrop.classList.add('hidden');
        popover.className = 'fixed z-[90] glass rounded-2xl border border-white/15 shadow-4xl p-3';
        const rect = anchorBtn.getBoundingClientRect();
        const maxW = Math.min(widthPx, window.innerWidth - 24);
        popover.style.width = `${maxW}px`;
        const left = Math.max(12, Math.min(rect.left, window.innerWidth - maxW - 12));
        popover.style.left = `${left}px`;
        popover.style.bottom = `${window.innerHeight - rect.top + 10}px`;
        popover.classList.remove('hidden');
    }

    function openModelPicker() {
        activePopover = 'model';
        const providers = getAllProviders();

        popover.innerHTML = `
            <div class="flex flex-col gap-2.5 max-h-[65vh]">
                <!-- Search + Sync Header -->
                <div class="flex items-center gap-2">
                    <div class="flex-1 flex items-center gap-2 bg-white/5 border border-white/10 focus-within:border-primary/60 rounded-xl px-3 py-2">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="text-white/40"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
                        <input id="mp-search" type="text" placeholder="Search across Muapi, WaveSpeed, Siray, Custom..." value="${escapeHtml(state.pickerSearch)}" class="bg-transparent border-none text-xs text-white placeholder:text-white/35 focus:outline-none w-full">
                    </div>
                    <button id="mp-sync-btn" type="button" class="px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-primary whitespace-nowrap" title="Fetch latest live models from API">↻ Sync</button>
                    <button id="mp-settings-btn" type="button" class="px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-white/70 hover:text-white whitespace-nowrap" title="Configure API Keys & Custom Endpoints">⚙ Keys</button>
                </div>

                <!-- Provider Tabs -->
                <div id="mp-provider-tabs" class="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
                    <button type="button" data-prov="all" class="mp-prov-tab px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition-all">All</button>
                    ${providers.map((p) => `
                        <button type="button" data-prov="${escapeHtml(p.id)}" class="mp-prov-tab px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap flex items-center gap-1.5 transition-all">
                            <span class="w-1.5 h-1.5 rounded-full" style="background:${p.hasKey ? p.color : '#52525b'}"></span>
                            ${escapeHtml(p.name)}
                        </button>
                    `).join('')}
                </div>

                <!-- Mode Filter Pills -->
                <div class="flex items-center justify-between gap-2 text-[10px]">
                    <div class="flex items-center gap-1">
                        ${[['all', 'All Modes'], ['t2i', 'Text → Image'], ['i2i', 'Image → Image / Edit'], ['fav', '★ Favorites']].map(([id, lbl]) => `
                            <button type="button" data-mode="${id}" class="mp-mode-btn px-2 py-1 rounded-lg font-bold transition-all">${lbl}</button>
                        `).join('')}
                    </div>
                    <span id="mp-count" class="text-white/35 font-bold"></span>
                </div>

                <!-- Model List -->
                <div id="mp-list" class="flex-1 overflow-y-auto custom-scrollbar flex flex-col gap-1 pr-1 min-h-[200px] max-h-[42vh]"></div>
            </div>
        `;

        positionPopover(modelBtn, 520);

        const listEl = popover.querySelector('#mp-list');
        const countEl = popover.querySelector('#mp-count');
        const searchEl = popover.querySelector('#mp-search');
        const syncBtn = popover.querySelector('#mp-sync-btn');

        const renderModelList = () => {
            const favs = getFavoriteModelKeys();
            const q = state.pickerSearch.trim().toLowerCase();
            let models = getUnifiedImageModels({ providerFilter: state.pickerProviderTab });

            if (state.pickerModeFilter === 't2i') models = models.filter((m) => m.mode === 't2i' || m.supportsBoth);
            else if (state.pickerModeFilter === 'i2i') models = models.filter((m) => m.mode === 'i2i' || m.supportsBoth);
            else if (state.pickerModeFilter === 'fav') models = models.filter((m) => favs.has(m.key));

            if (q) {
                models = models.filter((m) =>
                    m.name.toLowerCase().includes(q) ||
                    m.id.toLowerCase().includes(q) ||
                    m.providerName.toLowerCase().includes(q) ||
                    String(m.family || '').toLowerCase().includes(q)
                );
            }

            // Sort favorites first
            models.sort((a, b) => (favs.has(b.key) ? 1 : 0) - (favs.has(a.key) ? 1 : 0));

            countEl.textContent = `${models.length} models`;
            listEl.innerHTML = '';

            if (!models.length) {
                listEl.innerHTML = `<div class="py-10 text-center text-xs text-white/40">No models match your filter.</div>`;
                return;
            }

            models.slice(0, 150).forEach((m) => {
                const isSelected = m.provider === state.provider && m.id === state.model && m.mode === state.mode;
                const isFav = favs.has(m.key);
                const pMeta = getProviderMeta(m.provider);

                const row = document.createElement('div');
                row.className = `flex items-center justify-between gap-2 px-3 py-2 rounded-xl cursor-pointer border transition-all ${
                    isSelected
                        ? 'bg-primary/15 border-primary/40'
                        : 'bg-white/[0.02] hover:bg-white/[0.07] border-transparent hover:border-white/10'
                }`;
                row.innerHTML = `
                    <div class="flex items-center gap-2.5 min-w-0">
                        <span class="px-1.5 py-0.5 rounded text-[9px] font-black text-black uppercase shrink-0" style="background:${pMeta.color}">${escapeHtml(pMeta.badge)}</span>
                        <div class="flex flex-col min-w-0">
                            <div class="flex items-center gap-1.5">
                                <span class="text-xs font-bold text-white truncate">${escapeHtml(m.name)}</span>
                                <span class="text-[9px] font-black px-1 py-0.5 rounded ${m.mode === 'i2i' ? 'bg-purple-500/20 text-purple-300' : 'bg-white/10 text-white/55'} uppercase shrink-0">${m.mode}</span>
                                ${typeof m.price === 'number' ? `<span class="text-[9px] text-emerald-400 font-mono shrink-0">$${m.price}</span>` : ''}
                            </div>
                            <span class="text-[10px] text-white/35 truncate font-mono">${escapeHtml(m.id)}</span>
                        </div>
                    </div>
                    <div class="flex items-center gap-1.5 shrink-0">
                        <button type="button" class="mp-fav-btn w-6 h-6 rounded-lg flex items-center justify-center text-xs ${isFav ? 'text-amber-300' : 'text-white/25 hover:text-white/70'}" title="Favorite model">${isFav ? '★' : '☆'}</button>
                        ${isSelected ? '<span class="text-primary font-black text-xs">✓</span>' : ''}
                    </div>
                `;
                row.querySelector('.mp-fav-btn').onclick = (e) => {
                    e.stopPropagation();
                    toggleFavoriteModelKey(m.key);
                    renderModelList();
                };
                row.onclick = () => {
                    selectModel(m);
                    closePopover();
                };
                listEl.appendChild(row);
            });
        };

        const syncTabStyles = () => {
            popover.querySelectorAll('.mp-prov-tab').forEach((btn) => {
                const active = btn.dataset.prov === state.pickerProviderTab;
                btn.className = `mp-prov-tab px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap flex items-center gap-1.5 transition-all ${
                    active ? 'bg-white/15 text-white' : 'bg-white/5 text-white/55 hover:text-white'
                }`;
            });
            popover.querySelectorAll('.mp-mode-btn').forEach((btn) => {
                const active = btn.dataset.mode === state.pickerModeFilter;
                btn.className = `mp-mode-btn px-2 py-1 rounded-lg font-bold transition-all ${
                    active ? 'bg-primary/20 text-primary' : 'bg-white/5 text-white/50 hover:text-white'
                }`;
            });
        };

        popover.querySelectorAll('.mp-prov-tab').forEach((btn) => {
            btn.onclick = (e) => {
                e.stopPropagation();
                state.pickerProviderTab = btn.dataset.prov;
                syncTabStyles();
                renderModelList();
            };
        });
        popover.querySelectorAll('.mp-mode-btn').forEach((btn) => {
            btn.onclick = (e) => {
                e.stopPropagation();
                state.pickerModeFilter = btn.dataset.mode;
                syncTabStyles();
                renderModelList();
            };
        });

        searchEl.oninput = (e) => {
            state.pickerSearch = e.target.value;
            renderModelList();
        };

        syncBtn.onclick = async (e) => {
            e.stopPropagation();
            const target = state.pickerProviderTab !== 'all' ? state.pickerProviderTab : state.provider;
            if (!['muapi', 'wavespeed', 'siray'].includes(target) && !target.startsWith('custom_')) {
                alert('Select Muapi.ai, WaveSpeedAI, Siray.ai, or a Custom API tab to sync live models from the provider.');
                return;
            }
            syncBtn.textContent = 'Syncing...';
            syncBtn.disabled = true;
            try {
                const fetched = await syncModelsForProvider(target);
                syncBtn.textContent = `✓ ${fetched.length}`;
                renderModelList();
                setTimeout(() => { syncBtn.textContent = '↻ Sync'; syncBtn.disabled = false; }, 1800);
            } catch (err) {
                alert(`Model sync failed: ${err.message}`);
                syncBtn.textContent = '↻ Sync';
                syncBtn.disabled = false;
            }
        };

        popover.querySelector('#mp-settings-btn').onclick = (e) => {
            e.stopPropagation();
            closePopover();
            document.body.appendChild(SettingsModal(null, 'api'));
        };

        syncTabStyles();
        renderModelList();
        setTimeout(() => searchEl.focus(), 10);
    }

    function openArPicker() {
        activePopover = 'ar';
        const modelObj = getSelectedModelObj();
        const ars = modelObj?.aspectRatios?.length ? modelObj.aspectRatios : ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'];
        popover.innerHTML = `
            <div class="text-[10px] font-bold uppercase tracking-widest text-white/45 px-2 pb-2 mb-2 border-b border-white/10">Aspect Ratio</div>
            <div class="grid grid-cols-2 gap-1.5">
                ${ars.map((r) => `
                    <button type="button" data-ar="${escapeHtml(r)}" class="ar-opt px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between gap-2 border transition-all ${
                        state.aspectRatio === r
                            ? 'bg-primary/20 border-primary/50 text-primary'
                            : 'bg-white/5 border-white/5 text-white/80 hover:bg-white/10'
                    }">
                        <span class="flex items-center gap-2">
                            ${renderAspectRatioIcon(r, { size: 14 })}
                            <span>${escapeHtml(r)}</span>
                        </span>
                        ${state.aspectRatio === r ? '<span>✓</span>' : ''}
                    </button>
                `).join('')}
            </div>
        `;
        positionPopover(arBtn, 250);
        popover.querySelectorAll('.ar-opt').forEach((btn) => {
            btn.onclick = (e) => {
                e.stopPropagation();
                state.aspectRatio = btn.dataset.ar;
                syncComposerUI();
                schedulePersist();
                closePopover();
            };
        });
    }

    function openQualityPicker() {
        activePopover = 'quality';
        const modelObj = getSelectedModelObj();
        const opts = modelObj?.resolutions || [];
        if (!opts.length) return;
        popover.innerHTML = `
            <div class="text-[10px] font-bold uppercase tracking-widest text-white/45 px-2 pb-2 mb-2 border-b border-white/10">Resolution / Quality</div>
            <div class="flex flex-col gap-1">
                ${opts.map((opt) => `
                    <button type="button" data-q="${escapeHtml(opt)}" class="q-opt px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between border transition-all ${
                        state.resolution === opt
                            ? 'bg-primary/20 border-primary/50 text-primary'
                            : 'bg-white/5 border-white/5 text-white/80 hover:bg-white/10'
                    }">
                        <span>${escapeHtml(opt)}</span>
                        ${state.resolution === opt ? '<span>✓</span>' : ''}
                    </button>
                `).join('')}
            </div>
        `;
        positionPopover(qualityBtn, 200);
        popover.querySelectorAll('.q-opt').forEach((btn) => {
            btn.onclick = (e) => {
                e.stopPropagation();
                state.resolution = btn.dataset.q;
                syncComposerUI();
                schedulePersist();
                closePopover();
            };
        });
    }

    modelBtn.onclick = (e) => {
        e.stopPropagation();
        if (activePopover === 'model') closePopover();
        else openModelPicker();
    };
    arBtn.onclick = (e) => {
        e.stopPropagation();
        if (activePopover === 'ar') closePopover();
        else openArPicker();
    };
    qualityBtn.onclick = (e) => {
        e.stopPropagation();
        if (activePopover === 'quality') closePopover();
        else openQualityPicker();
    };
    popover.addEventListener('click', (e) => e.stopPropagation());
    window.addEventListener('click', closePopover);

    // =========================================================================
    // GENERATION / BATCH QUEUING (NEVER BLOCKS COMPOSER!)
    // Supports @ Elements / Soul IDs, {a|b|c} wildcards, and Smart Auto-Merge N->1 JPG
    // =========================================================================
    async function triggerGenerate(overrideParams = null) {
        const modelObj = getSelectedModelObj();
        const provider = overrideParams?.provider || state.provider;
        const model = overrideParams?.model || state.model;
        const modelName = overrideParams?.modelName || modelObj?.name || state.modelName;
        const mode = overrideParams?.mode || modelObj?.mode || state.mode;
        const rawPrompt = overrideParams ? overrideParams.prompt : state.prompt;
        const style = overrideParams ? (overrideParams.style ?? state.style) : state.style;

        // 1. Resolve @ Elements / Soul IDs in prompt
        const elResolved = resolveElementsInPrompt(rawPrompt);
        const promptTemplates = overrideParams
            ? [elResolved.expandedPrompt]
            : (expandPromptMatrix(elResolved.expandedPrompt).length
                ? expandPromptMatrix(elResolved.expandedPrompt)
                : [elResolved.expandedPrompt]);

        const exactOverrideRefs = overrideParams ? extractExactReferenceImages(overrideParams) : [];
        const baseRefs = overrideParams
            ? exactOverrideRefs
            : (state.useReferences ? state.referenceImages : []);

        // Combine attached refs + any @ Element reference images (deduplicated)
        const combinedRefs = [];
        const seenRefUrls = new Set();
        for (const r of [...baseRefs, ...elResolved.elementImages]) {
            const u = r?.url || r;
            if (u && !seenRefUrls.has(u)) {
                seenRefUrls.add(u);
                combinedRefs.push(typeof r === 'string' ? { url: r, thumbnail: r, name: 'ref' } : r);
            }
        }

        // Validate API key (unless Local or Custom authType === 'none')
        if (provider !== 'local') {
            const pMeta = getProviderMeta(provider);
            if (!pMeta.hasKey) {
                document.body.appendChild(SettingsModal(null, 'api'));
                return;
            }
        }

        if (mode === 'i2i' && combinedRefs.length === 0) {
            alert('This image-to-image / edit model requires at least one reference image. Please attach an image first.');
            return;
        }
        if (mode !== 'i2i' && !promptTemplates[0]) {
            textarea.focus();
            composerCard.classList.add('border-red-500/60');
            setTimeout(() => composerCard.classList.remove('border-red-500/60'), 1200);
            return;
        }

        // 2. Smart Multi-Image Auto-Merge (N -> 1 zero-crop JPEG <= 5000x5000px to save API cost!)
        let finalRefs = combinedRefs;
        if (state.autoMergeRefs && combinedRefs.length >= 2) {
            const prevHtml = generateBtn.innerHTML;
            generateBtn.disabled = true;
            generateBtn.innerHTML = `<span>🧩 Merging ${combinedRefs.length}→1 JPG...</span>`;
            try {
                const merged = await mergeReferenceImagesToJpeg(combinedRefs, { maxDimension: 5000, quality: 0.9 });
                saveMergedImageToLocal(merged).catch(() => {});
                let uploadedUrl = merged.dataUrl;
                if ((provider === 'muapi' || provider === 'wavespeed') && getProviderApiKey(provider)) {
                    try {
                        uploadedUrl = await uploadFileForProvider(provider, merged.file);
                    } catch (upErr) {
                        console.warn('[ImageStudio] Merged JPG upload fallback to data URL:', upErr.message);
                    }
                }
                finalRefs = [{
                    url: uploadedUrl,
                    thumbnail: isHttpUrl(uploadedUrl) ? uploadedUrl : merged.dataUrl,
                    name: merged.filename,
                }];
            } catch (mergeErr) {
                console.warn('[ImageStudio] Auto-merge failed, falling back to separate images:', mergeErr.message);
            } finally {
                generateBtn.disabled = false;
                generateBtn.innerHTML = prevHtml;
            }
        }

        // 3. Ensure full-resolution data URL references are uploaded to hosted URLs on Muapi/WaveSpeed
        // so the API gets full fidelity AND gallery metadata persists the exact reusable server URL!
        if ((provider === 'muapi' || provider === 'wavespeed') && getProviderApiKey(provider)) {
            const needsUpload = finalRefs.some((r) => isDataUrl(r?.url) && !r?.isLowResThumb);
            if (needsUpload) {
                const prevHtml = generateBtn.innerHTML;
                generateBtn.disabled = true;
                generateBtn.innerHTML = '<span>↑ Uploading full-res ref...</span>';
                try {
                    const upgraded = [];
                    for (const ref of finalRefs) {
                        if (isDataUrl(ref?.url) && !ref?.isLowResThumb) {
                            try {
                                const blobResp = await fetch(ref.url);
                                const blob = await blobResp.blob();
                                const file = new File([blob], ref.name || 'reference.png', { type: blob.type || 'image/png' });
                                const hostedUrl = await uploadFileForProvider(provider, file);
                                if (isHttpUrl(hostedUrl)) {
                                    upgraded.push({ url: hostedUrl, thumbnail: hostedUrl, name: ref.name || 'Reference' });
                                    continue;
                                }
                            } catch (upErr) {
                                console.warn('[ImageStudio] Deferred ref upload failed:', upErr?.message || upErr);
                            }
                        }
                        upgraded.push(ref);
                    }
                    finalRefs = upgraded;
                } finally {
                    generateBtn.disabled = false;
                    generateBtn.innerHTML = prevHtml;
                }
            }
        }

        const providerMeta = getProviderMeta(provider);
        const count = overrideParams ? 1 : state.batchCount;
        const effectiveLora = (overrideParams?.lora !== undefined ? overrideParams.lora : state.lora) || elResolved.lora || undefined;
        const effectiveLoraWeight = overrideParams?.loraWeight !== undefined
            ? overrideParams.loraWeight
            : (state.lora ? state.loraWeight : (elResolved.loraWeight ?? state.loraWeight));
        const effectiveMode = finalRefs.length > 0 && (mode === 'i2i' || modelObj?.supportsBoth) ? 'i2i' : mode;

        const effectiveCamera = overrideParams?.cameraSettings ?? {
            enabled: Boolean(state.cameraEnabled),
            cameraId: state.cameraId || '',
            lensId: state.lensId || '',
            apertureId: state.apertureId || '',
        };
        const hasCameraSelection = Boolean(buildCameraPromptSuffix(effectiveCamera));
        if (String(rawPrompt || '').trim()) {
            saveRecentPrompt(rawPrompt);
        }

        for (const expanded of promptTemplates) {
            const styledPrompt = buildStyledPrompt(expanded, style);
            const finalPrompt = appendCameraToPrompt(styledPrompt, effectiveCamera);
            imageQueue.enqueueBatch({
                provider,
                providerName: providerMeta.name,
                model,
                modelName,
                mode: effectiveMode,
                prompt: finalPrompt,
                negative_prompt: overrideParams?.negativePrompt ?? state.negativePrompt,
                aspect_ratio: overrideParams?.aspectRatio || state.aspectRatio,
                resolution: overrideParams?.resolution ?? state.resolution,
                seed: overrideParams?.seed ?? state.seed,
                steps: overrideParams?.steps ?? state.steps,
                guidance_scale: overrideParams?.guidanceScale ?? state.guidanceScale,
                style,
                cameraSettings: hasCameraSelection ? effectiveCamera : null,
                width: state.customWidth || undefined,
                height: state.customHeight || undefined,
                reference_strength: state.referenceStrength,
                lora: effectiveLora,
                lora_weight: effectiveLoraWeight,
                enable_safety_checker: Boolean(state.enableSafetyChecker),
                images_list: finalRefs.map((r) => r.url || r).filter(Boolean),
                image_url: finalRefs[0]?.url || finalRefs[0] || undefined,
                referenceImages: finalRefs.map((r) => ({ url: r.url || r, thumbnail: r.thumbnail || r.url || r, name: r.name || '' })),
            }, count);
        }

        // Scroll gallery to top so user immediately sees their new shimmer cards!
        galleryScroll.scrollTo({ top: 0, behavior: 'smooth' });
    }

    // =========================================================================
    // REUSE SETTINGS / USE AS REFERENCE HANDLERS
    // =========================================================================
    function applyItemToComposer(item, { promptOnly = false } = {}) {
        state.prompt = item.prompt || '';
        textarea.value = state.prompt;
        autoResizeTextarea();

        if (!promptOnly) {
            if (item.negativePrompt !== undefined) state.negativePrompt = item.negativePrompt;
            if (item.aspectRatio) state.aspectRatio = item.aspectRatio;
            if (item.resolution !== undefined) state.resolution = item.resolution;
            if (Number.isFinite(item.seed)) state.seed = item.seed;
            if (Number.isFinite(item.steps)) state.steps = item.steps;
            if (Number.isFinite(item.guidanceScale)) state.guidanceScale = item.guidanceScale;
            if (item.style) state.style = item.style;
            if (item.cameraSettings && typeof item.cameraSettings === 'object') {
                state.cameraEnabled = Boolean(item.cameraSettings.enabled);
                state.cameraId = item.cameraSettings.cameraId || '';
                state.lensId = item.cameraSettings.lensId || '';
                state.apertureId = item.cameraSettings.apertureId || '';
            }
            if (item.lora !== undefined) state.lora = item.lora;
            const exactRefs = extractExactReferenceImages(item);
            state.referenceImages = exactRefs;
            state.useReferences = exactRefs.length > 0;
            const targetModel = getUnifiedImageModels().find((m) => m.provider === item.provider && m.id === item.model);
            if (targetModel) {
                state.provider = targetModel.provider;
                state.model = targetModel.id;
                state.modelName = targetModel.name;
                state.mode = targetModel.mode;
            }
        }

        syncComposerUI();
        schedulePersist();
        textarea.focus();
    }

    function useGeneratedImageAsReference(item) {
        const refUrl = item.url || item.fileUrl;
        if (!refUrl) return;
        state.referenceImages.push({
            url: refUrl,
            thumbnail: item.fileUrl || item.url,
            name: `${item.modelName || 'generated'}.png`,
        });
        state.useReferences = true;
        // Auto-select sibling I2I model if current model is T2I-only
        const current = getSelectedModelObj();
        if (current && current.mode === 't2i' && !current.supportsBoth) {
            const i2i = getUnifiedImageModels({ providerFilter: state.provider }).find((m) => m.mode === 'i2i');
            if (i2i) selectModel(i2i);
            else syncComposerUI();
        } else {
            syncComposerUI();
        }
        schedulePersist();
    }

    // =========================================================================
    // GALLERY + LIVE QUEUE RENDERING
    // =========================================================================
    function getFilteredGallery() {
        const q = state.searchQuery.trim().toLowerCase();
        return galleryItems.filter((item) => {
            if (state.onlyFavorites && !item.favorite) return false;
            if (state.galleryProviderFilter !== 'all' && item.provider !== state.galleryProviderFilter) return false;
            if (q) {
                const hay = `${item.prompt} ${item.modelName} ${item.model} ${item.providerName} ${item.provider}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }

    function getGridClasses() {
        if (state.gridDensity === 'sm') return 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3';
        if (state.gridDensity === 'lg') return 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4';
        return 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5';
    }

    function updateLoadMoreFooter() {
        const btn = loadMoreWrap.querySelector('#gal-load-more-btn');
        const remaining = Math.max(0, galleryTotal - galleryItems.length);
        if (!galleryHasMore && remaining <= 0) {
            loadMoreWrap.classList.add('hidden');
            return;
        }
        loadMoreWrap.classList.remove('hidden');
        if (btn) {
            btn.disabled = galleryLoadingMore;
            btn.textContent = galleryLoadingMore
                ? 'Loading more images...'
                : `Load ${Math.min(GALLERY_PAGE_SIZE, remaining || GALLERY_PAGE_SIZE)} more${remaining > 0 ? ` (${remaining} remaining)` : ''}`;
        }
    }

    function createGalleryCard(item, idx) {
        const pMeta = getProviderMeta(item.provider || 'muapi');
        const imgSrc = item.fileUrl || item.url;
        const isChecked = state.selectMode && state.selectedIds.has(item.id);
        const card = document.createElement('div');
        card.className = `gallery-card-cv group relative aspect-square rounded-2xl overflow-hidden bg-[#0e0e15] border transition-all cursor-pointer shadow-lg ${
            isChecked ? 'border-primary ring-2 ring-primary/40' : 'border-white/10 hover:border-primary/50'
        }`;
        card.innerHTML = `
            <img src="${escapeHtml(imgSrc)}" loading="lazy" decoding="async" fetchpriority="low" alt="${escapeHtml(item.prompt)}" class="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105">

            ${state.selectMode ? `
                <div class="absolute top-2.5 left-2.5 z-20 w-6 h-6 rounded-lg border-2 flex items-center justify-center font-black text-xs transition-all ${
                    isChecked ? 'bg-primary border-primary text-black' : 'bg-black/60 border-white/50 text-transparent'
                }">✓</div>
            ` : ''}

            <!-- Top Bar Badges -->
            <div class="absolute top-2 ${state.selectMode ? 'left-10' : 'left-2'} right-2 flex items-center justify-between gap-1 pointer-events-none">
                <div class="flex items-center gap-1 min-w-0 bg-black/65 backdrop-blur-md px-2 py-0.5 rounded-lg border border-white/10">
                    <span class="w-1.5 h-1.5 rounded-full shrink-0" style="background:${pMeta.color}"></span>
                    <span class="text-[10px] font-bold text-white/90 truncate max-w-[110px]">${escapeHtml(item.modelName || item.model)}</span>
                </div>
                <div class="flex items-center gap-1 pointer-events-auto">
                    ${item.localPath ? '<span class="px-1.5 py-0.5 rounded-md bg-emerald-500/25 border border-emerald-400/40 text-emerald-200 text-[9px] font-bold" title="Auto-saved to local PC">💾</span>' : ''}
                    ${item.cloudUrl ? '<span class="px-1.5 py-0.5 rounded-md bg-cyan-500/25 border border-cyan-400/40 text-cyan-200 text-[9px] font-bold" title="Synced to Cloud">☁</span>' : ''}
                    <button type="button" class="card-fav w-6 h-6 rounded-lg bg-black/65 backdrop-blur-md border border-white/10 flex items-center justify-center text-xs ${item.favorite ? 'text-amber-300' : 'text-white/40 opacity-0 group-hover:opacity-100 hover:text-amber-300'} transition-all" title="Favorite">${item.favorite ? '★' : '☆'}</button>
                </div>
            </div>

            <!-- Hover Bottom Action Overlay -->
            <div class="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black/95 via-black/75 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex flex-col gap-2">
                <p class="text-[11px] text-white/90 line-clamp-2 leading-snug">${escapeHtml(item.prompt || '(No prompt)')}</p>
                <div class="flex items-center justify-between gap-1">
                    <div class="flex items-center gap-1">
                        <button type="button" class="card-reuse px-2 py-1 rounded-lg bg-primary text-black text-[10px] font-black hover:brightness-110 transition-all" title="${t('gallery.reuseSettings')}">↻ Reuse</button>
                        <button type="button" class="card-ref px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[10px] font-bold transition-all" title="${t('gallery.useAsReference')}">🖼 Ref</button>
                        <button type="button" class="card-animate px-1.5 py-1 rounded-lg bg-purple-500/30 hover:bg-purple-500/55 text-purple-100 text-[10px] font-bold transition-all" title="Animate this image in Video Studio">🎬</button>
                    </div>
                    <div class="flex items-center gap-1">
                        ${item.localPath && isElectronStorageAvailable() ? '<button type="button" class="card-folder w-6 h-6 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[10px] flex items-center justify-center" title="Show in Folder">📂</button>' : ''}
                        <button type="button" class="card-dl w-6 h-6 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold flex items-center justify-center" title="Download">↓</button>
                        <button type="button" class="card-del w-6 h-6 rounded-lg bg-red-500/25 hover:bg-red-500/60 text-red-200 text-[10px] flex items-center justify-center" title="Delete">🗑</button>
                    </div>
                </div>
            </div>
        `;

        card.querySelector('.card-fav').onclick = async (e) => {
            e.stopPropagation();
            item.favorite = !item.favorite;
            await updateGalleryItem(item.id, { favorite: item.favorite });
            renderGallery();
        };
        card.querySelector('.card-reuse').onclick = (e) => {
            e.stopPropagation();
            applyItemToComposer(item, { promptOnly: false });
        };
        card.querySelector('.card-ref').onclick = (e) => {
            e.stopPropagation();
            useGeneratedImageAsReference(item);
        };
        card.querySelector('.card-animate').onclick = (e) => {
            e.stopPropagation();
            requestAnimateInVideoStudio(item);
        };
        card.querySelector('.card-folder')?.addEventListener('click', (e) => {
            e.stopPropagation();
            window.dreamfield?.storage?.revealFile(item.localPath);
        });
        card.querySelector('.card-dl').onclick = (e) => {
            e.stopPropagation();
            downloadImage(imgSrc, `dreamfield-${item.id || idx}.png`);
        };
        card.querySelector('.card-del').onclick = async (e) => {
            e.stopPropagation();
            await deleteGalleryItem(item.id);
            galleryItems = galleryItems.filter((g) => g.id !== item.id);
            galleryTotal = Math.max(galleryItems.length, galleryTotal - 1);
            state.selectedIds.delete(item.id);
            renderGallery();
        };

        card.onclick = () => {
            if (state.selectMode) {
                if (state.selectedIds.has(item.id)) state.selectedIds.delete(item.id);
                else state.selectedIds.add(item.id);
                renderGallery();
                return;
            }
            const currentIdx = Math.max(0, galleryItems.findIndex((g) => g.id === item.id));
            openGalleryLightbox({
                items: galleryItems,
                initialIndex: currentIdx,
                onReuseAll: (it) => applyItemToComposer(it, { promptOnly: false }),
                onReusePromptOnly: (it) => applyItemToComposer(it, { promptOnly: true }),
                onUseAsReference: (it) => useGeneratedImageAsReference(it),
                onRegenerateVariant: (it) => triggerGenerate({ ...it, seed: -1 }),
                onToggleFavorite: async (it) => {
                    await updateGalleryItem(it.id, { favorite: it.favorite });
                    renderGallery();
                },
                onItemUpdated: async (it) => {
                    await updateGalleryItem(it.id, { cloudUrl: it.cloudUrl, cloudProvider: it.cloudProvider });
                    renderGallery();
                },
                onDelete: async (it) => {
                    await deleteGalleryItem(it.id);
                    galleryItems = galleryItems.filter((g) => g.id !== it.id);
                    galleryTotal = Math.max(galleryItems.length, galleryTotal - 1);
                    renderGallery();
                },
            });
        };

        return card;
    }

    function renderGallery() {
        const filtered = getFilteredGallery();
        const activeCount = queueJobs.filter((j) => j.status === 'running').length;
        const queuedCount = queueJobs.filter((j) => j.status === 'queued').length;
        const failedCount = queueJobs.filter((j) => j.status === 'failed').length;

        const totalShown = Math.max(galleryTotal, filtered.length);
        toolbar.querySelector('#gal-count').textContent = filtered.length < totalShown
            ? `${filtered.length}/${totalShown}`
            : String(totalShown);
        const qBadge = toolbar.querySelector('#gal-queue-badge');
        const qLabel = toolbar.querySelector('#gal-queue-label');
        const clearFailedBtn = toolbar.querySelector('#gal-clear-failed');

        if (activeCount + queuedCount > 0) {
            qBadge.classList.remove('hidden');
            qBadge.classList.add('flex');
            qLabel.textContent = queuedCount > 0 ? `${activeCount} running · ${queuedCount} queued` : `${activeCount} generating`;
        } else {
            qBadge.classList.add('hidden');
            qBadge.classList.remove('flex');
        }
        clearFailedBtn.classList.toggle('hidden', failedCount === 0);
        updateGenerateButtonLabel();

        const hasAnything = queueJobs.length > 0 || filtered.length > 0;
        emptyState.classList.toggle('hidden', hasAnything);
        galleryGrid.className = getGridClasses();
        galleryGrid.innerHTML = '';

        if (!hasAnything) {
            updateLoadMoreFooter();
            return;
        }

        // ── 1. Render Live Queue / Failed Cards at top of Gallery ──
        queueJobs.forEach((job) => {
            const pMeta = getProviderMeta(job.params.provider || 'muapi');
            const card = document.createElement('div');
            const isFailed = job.status === 'failed';
            const elapsedSec = job.startedAt ? Math.max(0, Math.floor((Date.now() - job.startedAt) / 1000)) : 0;
            const pct = job.progress > 0 ? Math.min(100, Math.round(job.progress * 100)) : 0;

            card.className = `relative aspect-square rounded-2xl overflow-hidden border flex flex-col justify-between p-3.5 transition-all ${
                isFailed
                    ? 'bg-red-950/30 border-red-500/40'
                    : 'bg-[#11111a] border-primary/35 shadow-lg shadow-cyan-500/5'
            }`;
            card.innerHTML = `
                ${!isFailed ? '<div class="absolute inset-0 bg-gradient-to-br from-primary/10 via-transparent to-purple-500/10 animate-pulse pointer-events-none"></div>' : ''}
                <div class="relative z-10 flex items-center justify-between gap-2">
                    <div class="flex items-center gap-1.5 min-w-0">
                        <span class="px-1.5 py-0.5 rounded text-[9px] font-black text-black uppercase shrink-0" style="background:${pMeta.color}">${escapeHtml(pMeta.badge)}</span>
                        <span class="text-[11px] font-bold text-white/85 truncate">${escapeHtml(job.params.modelName || job.params.model)}</span>
                    </div>
                    <button type="button" class="job-cancel w-6 h-6 rounded-lg bg-black/50 hover:bg-red-500/80 text-white/70 hover:text-white text-[10px] font-black flex items-center justify-center shrink-0" title="${isFailed ? 'Dismiss' : 'Cancel'}">✕</button>
                </div>

                <div class="relative z-10 flex flex-col items-center justify-center text-center gap-2 my-auto px-1">
                    ${isFailed ? `
                        <span class="text-red-400 text-lg">⚠</span>
                        <div class="text-[11px] font-bold text-red-200 line-clamp-3 break-words">${escapeHtml(job.error || 'Generation failed')}</div>
                        <button type="button" class="job-retry mt-1 px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold">↻ Retry</button>
                    ` : `
                        <div class="w-9 h-9 rounded-full border-2 border-primary/30 border-t-primary animate-spin"></div>
                        <div class="text-xs font-bold text-white">${escapeHtml(job.statusMessage || (job.status === 'queued' ? 'Queued' : 'Generating...'))}</div>
                        <div class="job-elapsed text-[10px] font-mono text-white/45" data-running="${job.status === 'running' ? '1' : '0'}" data-started-at="${job.startedAt || 0}" data-batch-suffix="${job.batchTotal > 1 ? ` · #${job.batchIndex}/${job.batchTotal}` : ''}">${job.status === 'running' ? `${elapsedSec}s elapsed` : 'Waiting for slot'}${job.batchTotal > 1 ? ` · #${job.batchIndex}/${job.batchTotal}` : ''}</div>
                        ${pct > 0 ? `<div class="w-full h-1.5 rounded-full bg-white/10 overflow-hidden mt-1"><div class="h-full bg-primary transition-all" style="width:${pct}%"></div></div>` : ''}
                    `}
                </div>

                <div class="relative z-10 text-[10px] text-white/45 truncate" title="${escapeHtml(job.params.prompt)}">
                    ${escapeHtml(job.params.prompt || '(Image-to-Image)')}
                </div>
            `;

            card.querySelector('.job-cancel').onclick = (e) => {
                e.stopPropagation();
                if (isFailed) imageQueue.dismissJob(job.id);
                else imageQueue.cancelJob(job.id);
            };
            card.querySelector('.job-retry')?.addEventListener('click', (e) => {
                e.stopPropagation();
                imageQueue.retryJob(job.id);
            });
            galleryGrid.appendChild(card);
        });

        // ── 2. Render Loaded Gallery Cards (Pinterest-style 20 per page) ──
        bulkBar.classList.toggle('hidden', !state.selectMode);
        bulkBar.classList.toggle('flex', state.selectMode);
        const bulkCountEl = bulkBar.querySelector('#bulk-count');
        if (bulkCountEl) bulkCountEl.textContent = `${state.selectedIds.size} selected`;

        const frag = document.createDocumentFragment();
        filtered.forEach((item, idx) => {
            frag.appendChild(createGalleryCard(item, idx));
        });
        galleryGrid.appendChild(frag);
        updateLoadMoreFooter();
    }

    // =========================================================================
    // TOOLBAR FILTERS, BULK SELECT & KEYBOARD SHORTCUTS
    // =========================================================================
    function refreshProviderFilterOptions() {
        const sel = toolbar.querySelector('#gal-provider-filter');
        if (!sel) return;
        const current = state.galleryProviderFilter;
        const providers = getAllProviders();
        sel.innerHTML = `<option value="all">All Providers</option>` +
            providers.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');
        sel.value = current;
    }

    async function refreshStorageStatusBadge() {
        const dot = toolbar.querySelector('#gal-autosave-dot');
        const lbl = toolbar.querySelector('#gal-autosave-label');
        if (!dot || !lbl) return;
        if (isElectronStorageAvailable()) {
            try {
                const cfg = await window.dreamfield.storage.getConfig();
                if (cfg?.autoSave && cfg?.outputDir) {
                    dot.className = 'w-1.5 h-1.5 rounded-full bg-emerald-400';
                    const folderName = cfg.outputDir.split(/[\\/]/).filter(Boolean).pop() || 'Auto-Save';
                    lbl.textContent = `Auto-Save: ${folderName}`;
                } else {
                    dot.className = 'w-1.5 h-1.5 rounded-full bg-amber-400';
                    lbl.textContent = 'Auto-Save Off';
                }
            } catch (_) { /* ignore */ }
        } else {
            try {
                const raw = localStorage.getItem('dreamfield_mobile_cloud_config');
                const mCfg = raw ? JSON.parse(raw) : null;
                if (mCfg?.enabled && mCfg?.provider && mCfg.provider !== 'none') {
                    dot.className = 'w-1.5 h-1.5 rounded-full bg-emerald-400';
                    const names = { gdrive: 'Google Drive', s3: 'S3 / R2', webdav: 'WebDAV' };
                    lbl.textContent = `☁ ${names[mCfg.provider] || 'Cloud'}`;
                } else {
                    dot.className = 'w-1.5 h-1.5 rounded-full bg-cyan-400/70';
                    lbl.textContent = '☁ Cloud';
                }
            } catch (_) {
                dot.className = 'w-1.5 h-1.5 rounded-full bg-white/35';
                lbl.textContent = '☁ Cloud';
            }
        }
    }

    let galSearchTimer = null;
    toolbar.querySelector('#gal-search').oninput = (e) => {
        state.searchQuery = e.target.value;
        clearTimeout(galSearchTimer);
        galSearchTimer = setTimeout(() => refreshImageGallery(), 180);
    };
    toolbar.querySelector('#gal-fav-filter').onclick = (e) => {
        state.onlyFavorites = !state.onlyFavorites;
        e.currentTarget.className = `px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all ${
            state.onlyFavorites
                ? 'border-amber-400/50 bg-amber-400/20 text-amber-300'
                : 'border-white/10 bg-white/5 hover:bg-white/10 text-white/65'
        }`;
        refreshImageGallery();
    };
    toolbar.querySelector('#gal-provider-filter').onchange = (e) => {
        state.galleryProviderFilter = e.target.value;
        refreshImageGallery();
    };
    toolbar.querySelectorAll('.density-btn').forEach((btn) => {
        btn.onclick = () => {
            state.gridDensity = btn.dataset.density;
            toolbar.querySelectorAll('.density-btn').forEach((b) => {
                b.className = `density-btn px-2 py-1 rounded-lg ${
                    b.dataset.density === state.gridDensity ? 'bg-white/15 text-white' : 'text-white/50 hover:text-white'
                }`;
            });
            renderGallery();
        };
    });
    toolbar.querySelector('#gal-select-btn').onclick = (e) => {
        state.selectMode = !state.selectMode;
        if (!state.selectMode) state.selectedIds.clear();
        e.currentTarget.classList.toggle('border-primary/50', state.selectMode);
        e.currentTarget.classList.toggle('text-primary', state.selectMode);
        renderGallery();
    };
    bulkBar.querySelector('#bulk-select-all').onclick = () => {
        getFilteredGallery().forEach((it) => state.selectedIds.add(it.id));
        renderGallery();
    };
    bulkBar.querySelector('#bulk-clear').onclick = () => {
        state.selectedIds.clear();
        renderGallery();
    };
    bulkBar.querySelector('#bulk-done').onclick = () => {
        state.selectMode = false;
        state.selectedIds.clear();
        toolbar.querySelector('#gal-select-btn')?.classList.remove('border-primary/50', 'text-primary');
        renderGallery();
    };
    bulkBar.querySelector('#bulk-download').onclick = () => {
        const chosen = galleryItems.filter((it) => state.selectedIds.has(it.id));
        chosen.forEach((it, idx) => {
            setTimeout(() => downloadImage(it.fileUrl || it.url, `dreamfield-${it.id || idx}.png`), idx * 180);
        });
    };
    bulkBar.querySelector('#bulk-fav').onclick = async () => {
        const chosen = galleryItems.filter((it) => state.selectedIds.has(it.id));
        for (const it of chosen) {
            it.favorite = true;
            await updateGalleryItem(it.id, { favorite: true });
        }
        renderGallery();
    };
    bulkBar.querySelector('#bulk-delete').onclick = async () => {
        const count = state.selectedIds.size;
        if (!count || !confirm(`Delete ${count} selected image${count > 1 ? 's' : ''} from gallery?`)) return;
        for (const id of Array.from(state.selectedIds)) {
            await deleteGalleryItem(id);
        }
        galleryItems = galleryItems.filter((g) => !state.selectedIds.has(g.id));
        galleryTotal = Math.max(galleryItems.length, galleryTotal - count);
        state.selectedIds.clear();
        renderGallery();
    };

    async function refreshImageGallery() {
        const token = ++galleryLoadToken;
        galleryLoadingMore = false;
        const icon = toolbar.querySelector('.gal-refresh-icon');
        if (icon) icon.classList.add('animate-spin');
        try {
            const page = await listGalleryPage({
                mediaType: 'image',
                offset: 0,
                limit: GALLERY_PAGE_SIZE,
                searchQuery: state.searchQuery,
                onlyFavorites: state.onlyFavorites,
                providerFilter: state.galleryProviderFilter,
            });
            if (token !== galleryLoadToken) return;
            galleryItems = page.items;
            galleryTotal = page.total;
            galleryHasMore = page.hasMore;
            renderGallery();
        } finally {
            setTimeout(() => icon?.classList.remove('animate-spin'), 350);
        }
    }

    async function loadNextImageGalleryPage() {
        if (galleryLoadingMore || !galleryHasMore) return;
        const token = galleryLoadToken;
        galleryLoadingMore = true;
        updateLoadMoreFooter();
        try {
            const page = await listGalleryPage({
                mediaType: 'image',
                offset: galleryItems.length,
                limit: GALLERY_PAGE_SIZE,
                searchQuery: state.searchQuery,
                onlyFavorites: state.onlyFavorites,
                providerFilter: state.galleryProviderFilter,
            });
            if (token !== galleryLoadToken) return;
            const seen = new Set(galleryItems.map((it) => it.id));
            const newItems = page.items.filter((it) => !seen.has(it.id));
            const startIdx = galleryItems.length;
            galleryItems.push(...newItems);
            galleryTotal = Math.max(page.total, galleryItems.length);
            galleryHasMore = page.hasMore && newItems.length > 0;

            // Append ONLY the newly fetched 20 cards without clearing or re-decoding existing images!
            if (newItems.length > 0) {
                const frag = document.createDocumentFragment();
                newItems.forEach((item, offsetIdx) => {
                    frag.appendChild(createGalleryCard(item, startIdx + offsetIdx));
                });
                galleryGrid.appendChild(frag);
            }
            const countEl = toolbar.querySelector('#gal-count');
            if (countEl) {
                countEl.textContent = galleryItems.length < galleryTotal
                    ? `${galleryItems.length}/${galleryTotal}`
                    : String(galleryTotal);
            }
        } finally {
            galleryLoadingMore = false;
            updateLoadMoreFooter();
        }
    }

    loadMoreWrap.querySelector('#gal-load-more-btn')?.addEventListener('click', () => loadNextImageGalleryPage());
    if (typeof IntersectionObserver !== 'undefined') {
        const galSentinel = loadMoreWrap.querySelector('#gal-load-more-sentinel');
        if (galSentinel) {
            const galObserver = new IntersectionObserver((entries) => {
                if (entries.some((e) => e.isIntersecting)) {
                    loadNextImageGalleryPage();
                }
            }, { root: galleryScroll, rootMargin: '260px' });
            galObserver.observe(galSentinel);
        }
    }

    toolbar.querySelector('#gal-clear-failed').onclick = () => imageQueue.clearFailed();
    toolbar.querySelector('#gal-refresh-btn').onclick = () => refreshImageGallery();
    toolbar.querySelector('#gal-balance-pill').onclick = async () => {
        const txt = toolbar.querySelector('#gal-balance-text');
        if (txt) txt.textContent = '...';
        try { await fetchAllConfiguredBalances(); } catch (_) { /* ignore */ }
        updateGenerateButtonLabel();
    };
    toolbar.querySelector('#gal-cloud-sync-btn').onclick = async (e) => {
        const btn = e.currentTarget;
        const prev = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<span>☁ Syncing...</span>';
        try {
            const allLocal = await listGalleryItems(null);
            const res = await syncGalleryWithCloud(allLocal);
            const merged = await mergeGalleryItems(res?.items || []);
            await refreshImageGallery();
            btn.innerHTML = `<span>✓ +${merged.added}</span>`;
            setTimeout(() => { btn.innerHTML = prev; btn.disabled = false; }, 1800);
        } catch (err) {
            btn.innerHTML = prev;
            btn.disabled = false;
            if (/Configure/i.test(err.message)) {
                document.body.appendChild(SettingsModal(() => refreshStorageStatusBadge(), 'cloud'));
            } else {
                alert(`Cloud gallery sync failed: ${err.message}`);
            }
        }
    };
    toolbar.querySelector('#gal-autosave-btn').onclick = () => {
        document.body.appendChild(SettingsModal(() => refreshStorageStatusBadge(), isElectronStorageAvailable() ? 'storage' : 'cloud'));
    };

    // Pro keyboard shortcuts: Ctrl+K / Cmd+K opens searchable Model Picker; "/" focuses gallery search
    window.addEventListener('keydown', (e) => {
        if (container.offsetParent === null) return; // hidden tab
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            if (activePopover === 'model') closePopover();
            else openModelPicker();
        } else if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
            e.preventDefault();
            toolbar.querySelector('#gal-search')?.focus();
        }
    });

    // =========================================================================
    // LIVE SUBSCRIPTIONS & INITIAL LOAD
    // =========================================================================
    imageQueue.onItemSaved = (newItem) => {
        galleryItems.unshift(newItem);
        galleryTotal++;
        renderGallery();
    };
    imageQueue.subscribe((jobs) => {
        queueJobs = jobs;
        renderGallery();
    });

    // Tick elapsed timer in-place without rebuilding gallery DOM cards (zero flicker / thrashing)
    setInterval(() => {
        if (!queueJobs.some((j) => j.status === 'running')) return;
        const now = Date.now();
        galleryGrid.querySelectorAll('.job-elapsed[data-running="1"]').forEach((el) => {
            const startedAt = Number(el.dataset.startedAt) || 0;
            const sec = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
            el.textContent = `${sec}s elapsed${el.dataset.batchSuffix || ''}`;
        });
    }, 1000);

    window.addEventListener('dreamfield:providers-updated', () => {
        refreshProviderFilterOptions();
        syncComposerUI();
    });
    window.addEventListener('dreamfield:balances-updated', (e) => {
        updateGenerateButtonLabel(e.detail);
    });
    window.addEventListener('dreamfield:elements-updated', () => {
        renderElementsBar();
        updateGenerateButtonLabel();
    });
    window.addEventListener('dreamfield:gallery-synced', () => {
        refreshImageGallery();
    });

    // Initial hydration
    refreshProviderFilterOptions();
    refreshStorageStatusBadge();
    syncComposerUI();
    autoResizeTextarea();
    refreshImageGallery();

    return container;
}
