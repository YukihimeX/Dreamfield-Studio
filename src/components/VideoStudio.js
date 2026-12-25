import {
    getAllProviders,
    getProviderMeta,
    getUnifiedVideoModels,
    uploadFileForProvider,
    syncModelsForProvider,
} from '../lib/providers/index.js';
import { getProviderApiKey, getFavoriteModelKeys, toggleFavoriteModelKey, getDefaultSafetyChecker } from '../lib/providers/providerStore.js';
import {
    GALLERY_PAGE_SIZE,
    listGalleryItems,
    listGalleryPage,
    updateGalleryItem,
    deleteGalleryItem,
    mergeGalleryItems,
    saveComposerState,
    loadComposerState,
    consumePendingAnimatePayload,
} from '../lib/galleryStore.js';
import { videoQueue } from '../lib/generationQueue.js';
import { isElectronStorageAvailable, syncGalleryWithCloud, saveMergedImageToLocal } from '../lib/autoSaveService.js';
import {
    estimateGenerationCost,
    getProviderBalanceDisplay,
    fetchAllConfiguredBalances,
    formatUsd,
} from '../lib/balanceAndCost.js';
import { renderAspectRatioIcon } from '../lib/aspectRatioIcons.js';
import { generateThumbnail } from '../lib/uploadHistory.js';
import { mergeReferenceImagesToJpeg } from '../lib/imageMerger.js';
import {
    parseReferenceUrls,
    extractExactReferenceImages,
    deriveRefNameFromUrl,
} from '../lib/referenceUtils.js';
import { downloadImage } from '../../packages/studio/src/utils/downloadImage.js';
import { SettingsModal } from './SettingsModal.js';
import { openGalleryLightbox } from './GalleryLightbox.js';

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Dreamfield-Studio Video Studio:
 * Higgsfield-style Video Gallery + Docked Non-Blocking Composer supporting
 * Muapi, WaveSpeedAI, Siray.ai (HappyWan, Seedance 2.5, Kling 4.0) and Local Wan2GP,
 * with T2V, I2V (Start/End frames), Ref2V (multi-media images/videos/audio),
 * Audio Enable toggle, proportional aspect-ratio symbols, gallery refresh,
 * live balance, and cost readout directly beneath the Generate button.
 */
export function VideoStudio() {
    const container = document.createElement('div');
    container.className = 'w-full h-full flex flex-col bg-app-bg relative overflow-hidden';

    const initModels = getUnifiedVideoModels();
    const saved = loadComposerState('video') || {};
    const initModelObj =
        initModels.find((m) => m.provider === saved.provider && m.id === saved.model) ||
        initModels[0];

    const state = {
        prompt: saved.prompt || '',
        provider: initModelObj?.provider || 'muapi',
        model: initModelObj?.id || '',
        modelName: initModelObj?.name || 'Video Model',
        mode: saved.mode || initModelObj?.mode || 't2v', // 't2v' | 'i2v' | 'ref2v'
        aspectRatio: saved.aspectRatio || initModelObj?.aspectRatios?.[0] || '16:9',
        duration: saved.duration || initModelObj?.durations?.[0] || 5,
        resolution: saved.resolution || initModelObj?.resolutions?.[0] || '720p',
        enableAudio: typeof saved.enableAudio === 'boolean' ? saved.enableAudio : true,
        enableSafetyChecker: typeof saved.enableSafetyChecker === 'boolean' ? saved.enableSafetyChecker : getDefaultSafetyChecker(),
        // I2V Start / End frames
        startFrame: saved.startFrame || null, // { url, thumbnail, name }
        endFrame: saved.endFrame || null,
        // Ref2V Multi-Media inputs (not limited to Start/End frames!)
        refImages: Array.isArray(saved.refImages) ? saved.refImages : [], // [{ url, thumbnail, name }]
        autoMergeRefImages: Boolean(saved.autoMergeRefImages),
        refVideos: Array.isArray(saved.refVideos) ? saved.refVideos : [], // [{ url, name }]
        refAudios: Array.isArray(saved.refAudios) ? saved.refAudios : [], // [{ url, name }]
        searchQuery: '',
        onlyFavorites: false,
        pickerProviderTab: 'all',
        pickerModeFilter: 'all', // 'all' | 't2v' | 'i2v' | 'ref2v' | 'fav'
        pickerSearch: '',
    };

    let galleryItems = [];
    let galleryTotal = 0;
    let galleryHasMore = false;
    let galleryLoadingMore = false;
    let galleryLoadToken = 0;
    let queueJobs = videoQueue.getJobs();
    let activePopover = null; // 'model' | 'ar' | null

    let persistTimer = null;
    const schedulePersist = () => {
        clearTimeout(persistTimer);
        persistTimer = setTimeout(() => {
            saveComposerState('video', {
                prompt: state.prompt,
                provider: state.provider,
                model: state.model,
                mode: state.mode,
                aspectRatio: state.aspectRatio,
                duration: state.duration,
                resolution: state.resolution,
                enableAudio: state.enableAudio,
                enableSafetyChecker: state.enableSafetyChecker,
                startFrame: state.startFrame,
                endFrame: state.endFrame,
                refImages: state.refImages.slice(0, 9),
                autoMergeRefImages: state.autoMergeRefImages,
                refVideos: state.refVideos.slice(0, 3),
                refAudios: state.refAudios.slice(0, 3),
            });
        }, 200);
    };

    const getSelectedModelObj = () => {
        const list = getUnifiedVideoModels();
        return list.find((m) => m.provider === state.provider && m.id === state.model && m.mode === state.mode)
            || list.find((m) => m.provider === state.provider && m.id === state.model)
            || list[0];
    };

    const selectModel = (modelObj) => {
        if (!modelObj) return;
        state.provider = modelObj.provider;
        state.model = modelObj.id;
        state.modelName = modelObj.name;
        state.mode = modelObj.mode || 't2v';

        const ars = modelObj.aspectRatios?.length ? modelObj.aspectRatios : ['16:9', '9:16', '1:1'];
        if (!ars.includes(state.aspectRatio)) state.aspectRatio = ars[0];

        const durs = modelObj.durations || [];
        const curDur = Number(state.duration);
        if (!Number.isFinite(curDur) || curDur < 1 || curDur > MAX_VIDEO_DURATION) {
            state.duration = durs[0] || 5;
        }

        const resList = modelObj.resolutions || [];
        if (resList.length && !resList.includes(state.resolution)) state.resolution = resList[0];

        syncUI();
        schedulePersist();
    };

    const switchVideoMode = (targetMode) => {
        if (!['t2v', 'i2v', 'ref2v'].includes(targetMode)) return;
        state.mode = targetMode;
        const cur = getSelectedModelObj();
        if (cur?.mode !== targetMode) {
            const sameProv = getUnifiedVideoModels({ providerFilter: state.provider }).filter((m) => m.mode === targetMode);
            const fallback = getUnifiedVideoModels().filter((m) => m.mode === targetMode);
            const match = sameProv.find((m) => m.family === cur?.family) || sameProv[0] || fallback[0];
            if (match) {
                selectModel(match);
                return;
            }
        }
        syncUI();
        schedulePersist();
    };

    // ── Top Toolbar ───────────────────────────────────────────────────────────
    const toolbar = document.createElement('div');
    toolbar.className = 'w-full px-4 md:px-6 py-2.5 border-b border-white/10 bg-[#09090e]/90 backdrop-blur-xl flex flex-wrap items-center justify-between gap-3 shrink-0 z-20';
    toolbar.innerHTML = `
        <div class="flex items-center gap-3">
            <h2 class="text-sm font-black tracking-wide text-white flex items-center gap-2">
                <span>Video Gallery</span>
                <span id="vgal-count" class="px-2 py-0.5 rounded-full bg-white/10 text-[11px] font-bold text-white/70">0</span>
            </h2>
            <div id="vgal-queue-badge" class="hidden items-center gap-2 px-2.5 py-1 rounded-full bg-primary/15 border border-primary/30 text-[11px] font-bold text-primary">
                <span class="w-1.5 h-1.5 rounded-full bg-primary animate-pulse"></span>
                <span id="vgal-queue-label"></span>
            </div>
            <button id="vgal-clear-failed" type="button" class="hidden text-[11px] font-bold text-red-300 px-2 py-1 rounded-lg bg-red-500/15 border border-red-500/30">Clear failed</button>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
            <div class="flex items-center gap-2 bg-white/5 border border-white/10 focus-within:border-primary/50 rounded-xl px-3 py-1.5 w-44 sm:w-60">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="text-white/40 shrink-0"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
                <input id="vgal-search" type="text" placeholder="Search video prompts & models..." class="bg-transparent border-none text-xs text-white placeholder:text-white/35 focus:outline-none w-full">
            </div>
            <button id="vgal-fav" type="button" class="px-2.5 py-1.5 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-xs font-bold text-white/65" title="Show favorites only">★</button>
            <button id="vgal-refresh" type="button" class="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] font-bold text-white/75 hover:text-primary transition-all" title="Refresh Video Gallery">
                <span class="vgal-refresh-icon inline-block">↻</span>
                <span class="hidden sm:inline">Refresh</span>
            </button>
            <button id="vgal-balance-pill" type="button" class="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-emerald-400/25 bg-emerald-500/10 hover:bg-emerald-500/20 text-[11px] font-bold text-emerald-300 transition-all" title="Active provider balance — click to refresh">
                <span>💰</span>
                <span id="vgal-balance-text">Balance</span>
            </button>
        </div>
    `;
    container.appendChild(toolbar);

    // ── Main Scrollable Video Gallery ─────────────────────────────────────────
    const galleryScroll = document.createElement('div');
    galleryScroll.className = 'flex-1 overflow-y-auto custom-scrollbar px-4 md:px-6 py-5 pb-8';

    const galleryGrid = document.createElement('div');
    galleryGrid.className = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4';
    galleryScroll.appendChild(galleryGrid);

    const vloadMoreWrap = document.createElement('div');
    vloadMoreWrap.id = 'vgal-load-more-wrap';
    vloadMoreWrap.className = 'hidden w-full py-6 flex flex-col items-center justify-center gap-2 text-xs text-white/50';
    vloadMoreWrap.innerHTML = `
        <button id="vgal-load-more-btn" type="button" class="px-5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-white/85 font-bold transition-all"></button>
        <div id="vgal-load-more-sentinel" class="w-full h-2"></div>
    `;
    galleryScroll.appendChild(vloadMoreWrap);

    const emptyState = document.createElement('div');
    emptyState.className = 'w-full max-w-2xl mx-auto py-16 flex flex-col items-center text-center gap-4';
    emptyState.innerHTML = `
        <div class="w-20 h-20 rounded-3xl bg-gradient-to-br from-purple-500/20 to-cyan-500/20 border border-white/10 flex items-center justify-center text-primary">
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
        </div>
        <h1 class="text-2xl md:text-4xl font-black text-white">Dreamfield Video Studio</h1>
        <p class="text-sm text-white/50 max-w-lg">Queue T2V, I2V (Start/End Frames), or Ref2V (Multi-Media Images, Videos & Audio) across Muapi, WaveSpeedAI, Siray.ai, or Local Wan2GP — with native Audio generation and live cost preview.</p>
    `;
    galleryScroll.appendChild(emptyState);
    container.appendChild(galleryScroll);

    // ── Popover / Mobile Bottom Sheet ─────────────────────────────────────────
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
    popover.addEventListener('click', (e) => e.stopPropagation());
    window.addEventListener('click', closePopover);

    // ── Docked Bottom Composer (Collapsible on Mobile) ───────────────────────
    const floatingCreateBtn = document.createElement('button');
    floatingCreateBtn.id = 'mobile-open-video-composer-btn';
    floatingCreateBtn.type = 'button';
    floatingCreateBtn.className = 'hidden md:hidden fixed right-4 bottom-20 z-40 px-4 py-3 rounded-2xl bg-primary text-black font-black text-xs shadow-2xl shadow-cyan-500/30 items-center gap-1.5 active:scale-95 transition-transform';
    floatingCreateBtn.innerHTML = `<span>🎬</span><span>Create Video</span>`;
    container.appendChild(floatingCreateBtn);

    const composerDock = document.createElement('div');
    composerDock.className = 'w-full px-2.5 sm:px-3 md:px-6 pb-2.5 sm:pb-3 pt-1.5 sm:pt-2 bg-gradient-to-t from-[#050508] via-[#050508]/95 to-transparent shrink-0 z-30';

    const setMobileComposerCollapsed = (collapsed) => {
        composerDock.classList.toggle('hidden', collapsed);
        floatingCreateBtn.classList.toggle('hidden', !collapsed);
        floatingCreateBtn.classList.toggle('flex', collapsed);
    };
    floatingCreateBtn.onclick = () => setMobileComposerCollapsed(false);

    const card = document.createElement('div');
    card.className = 'w-full max-w-5xl mx-auto bg-[#111119]/95 backdrop-blur-2xl border border-white/15 rounded-2xl md:rounded-3xl p-2.5 sm:p-3 md:p-4 shadow-4xl flex flex-col gap-2.5 max-h-[48dvh] md:max-h-[60dvh] overflow-y-auto overscroll-contain custom-scrollbar';

    const mobileCollapseRow = document.createElement('div');
    mobileCollapseRow.className = 'flex md:hidden items-center justify-between -mt-0.5 -mb-1 shrink-0';
    mobileCollapseRow.innerHTML = `
        <span class="text-[10px] font-bold uppercase tracking-wider text-white/35">Video Composer</span>
        <button id="mobile-hide-video-composer" type="button" class="text-[10px] font-bold text-white/50 hover:text-white px-2 py-0.5 rounded-lg bg-white/5">▾ Hide</button>
    `;
    mobileCollapseRow.querySelector('#mobile-hide-video-composer').onclick = () => setMobileComposerCollapsed(true);
    card.appendChild(mobileCollapseRow);

    // Mode Switcher Bar (T2V / I2V / Ref2V Multi-Media)
    const modeBar = document.createElement('div');
    modeBar.className = 'flex items-center justify-between gap-2 flex-wrap pb-2 border-b border-white/10 shrink-0';
    modeBar.innerHTML = `
        <div class="flex items-center gap-1.5 flex-wrap">
            <span class="text-[10px] font-black uppercase tracking-wider text-white/40 mr-1">Mode</span>
            <button type="button" data-vmode="t2v" class="vmode-pill px-2.5 py-1 rounded-lg text-[11px] font-black border transition-all">Text → Video</button>
            <button type="button" data-vmode="i2v" class="vmode-pill px-2.5 py-1 rounded-lg text-[11px] font-black border transition-all">I2V (Start / End)</button>
            <button type="button" data-vmode="ref2v" class="vmode-pill px-2.5 py-1 rounded-lg text-[11px] font-black border transition-all">Ref2V (Multi-Media)</button>
        </div>
        <span id="vmode-hint" class="text-[10px] text-white/40 hidden sm:inline"></span>
    `;
    modeBar.querySelectorAll('.vmode-pill').forEach((btn) => {
        btn.onclick = () => switchVideoMode(btn.dataset.vmode);
    });
    card.appendChild(modeBar);

    // Hidden File Inputs
    const startInput = document.createElement('input');
    startInput.type = 'file';
    startInput.accept = 'image/*';
    startInput.className = 'hidden';

    const endInput = document.createElement('input');
    endInput.type = 'file';
    endInput.accept = 'image/*';
    endInput.className = 'hidden';

    const refImagesInput = document.createElement('input');
    refImagesInput.type = 'file';
    refImagesInput.accept = 'image/*';
    refImagesInput.multiple = true;
    refImagesInput.className = 'hidden';

    const refVideosInput = document.createElement('input');
    refVideosInput.type = 'file';
    refVideosInput.accept = 'video/*';
    refVideosInput.multiple = true;
    refVideosInput.className = 'hidden';

    const refAudiosInput = document.createElement('input');
    refAudiosInput.type = 'file';
    refAudiosInput.accept = 'audio/*';
    refAudiosInput.multiple = true;
    refAudiosInput.className = 'hidden';

    const frameTray = document.createElement('div');
    frameTray.className = 'hidden items-center gap-2 flex-wrap pb-2 border-b border-white/10 max-h-28 overflow-y-auto overscroll-contain custom-scrollbar shrink-0';
    card.appendChild(frameTray);
    card.appendChild(startInput);
    card.appendChild(endInput);
    card.appendChild(refImagesInput);
    card.appendChild(refVideosInput);
    card.appendChild(refAudiosInput);

    const inputRow = document.createElement('div');
    inputRow.className = 'flex items-start gap-2';
    // Media attach buttons container (adapts cleanly between I2V Start/End and Ref2V Multi-Media)
    const mediaBtnGroup = document.createElement('div');
    mediaBtnGroup.className = 'flex items-center gap-1.5 shrink-0 flex-wrap';

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'px-2.5 h-10 shrink-0 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-white/75 hover:text-primary transition-all';
    startBtn.textContent = '+ Start';
    startBtn.title = 'Attach Start Frame (Image-to-Video)';
    startBtn.onclick = () => startInput.click();

    const endBtn = document.createElement('button');
    endBtn.type = 'button';
    endBtn.className = 'px-2.5 h-10 shrink-0 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-white/60 hover:text-primary transition-all';
    endBtn.textContent = '+ End';
    endBtn.title = 'Attach Optional End Frame';
    endBtn.onclick = () => endInput.click();

    const refImgBtn = document.createElement('button');
    refImgBtn.type = 'button';
    refImgBtn.className = 'hidden px-2.5 h-10 shrink-0 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 border border-purple-400/35 text-[11px] font-bold text-purple-200 transition-all';
    refImgBtn.textContent = '+ Images';
    refImgBtn.title = 'Attach multiple reference images (@image1..@image9)';
    refImgBtn.onclick = () => refImagesInput.click();

    const refVidBtn = document.createElement('button');
    refVidBtn.type = 'button';
    refVidBtn.className = 'hidden px-2.5 h-10 shrink-0 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-[11px] font-bold text-cyan-200 transition-all';
    refVidBtn.textContent = '+ Video';
    refVidBtn.title = 'Attach reference video clip(s) (@video1..@video3)';
    refVidBtn.onclick = () => refVideosInput.click();

    const refAudBtn = document.createElement('button');
    refAudBtn.type = 'button';
    refAudBtn.className = 'hidden px-2.5 h-10 shrink-0 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-[11px] font-bold text-amber-200 transition-all';
    refAudBtn.textContent = '+ Audio';
    refAudBtn.title = 'Attach reference audio clip(s) (@audio1..@audio3)';
    refAudBtn.onclick = () => refAudiosInput.click();

    const refUrlBtn = document.createElement('button');
    refUrlBtn.type = 'button';
    refUrlBtn.className = 'px-2.5 h-10 shrink-0 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 hover:border-primary/40 text-[11px] font-bold text-white/75 hover:text-primary transition-all';
    refUrlBtn.textContent = '🔗 URL';
    refUrlBtn.title = 'Add reference image URL(s) directly (saves RAM)';
    refUrlBtn.onclick = () => {
        const raw = prompt('Paste reference image URL(s) (https://...), comma or space separated:');
        const urls = parseReferenceUrls(raw || '');
        if (!urls.length) return;
        const existing = new Set(state.refImages.map((r) => r.url));
        for (const u of urls) {
            if (!existing.has(u) && state.refImages.length < 9) {
                existing.add(u);
                state.refImages.push({ url: u, thumbnail: u, name: deriveRefNameFromUrl(u, 'Ref URL') });
            }
        }
        if (state.mode !== 'ref2v') switchVideoMode('ref2v');
        syncUI();
        schedulePersist();
    };

    mediaBtnGroup.appendChild(startBtn);
    mediaBtnGroup.appendChild(endBtn);
    mediaBtnGroup.appendChild(refImgBtn);
    mediaBtnGroup.appendChild(refUrlBtn);
    mediaBtnGroup.appendChild(refVidBtn);
    mediaBtnGroup.appendChild(refAudBtn);

    const textarea = document.createElement('textarea');
    textarea.rows = 2;
    textarea.value = state.prompt;
    textarea.placeholder = 'Describe your video motion, camera movement, lighting...';
    textarea.className = 'flex-1 bg-transparent border-none text-white text-sm md:text-base placeholder:text-white/35 focus:outline-none resize-none leading-relaxed min-h-[44px] max-h-[140px] py-1';
    textarea.oninput = () => { state.prompt = textarea.value; schedulePersist(); };
    textarea.onkeydown = (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); triggerGenerate(); } };

    inputRow.appendChild(mediaBtnGroup);
    inputRow.appendChild(textarea);
    card.appendChild(inputRow);

    const controlsRow = document.createElement('div');
    controlsRow.className = 'flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10';

    const leftControls = document.createElement('div');
    leftControls.className = 'flex items-center gap-1.5 flex-wrap';

    const modelBtn = document.createElement('button');
    modelBtn.type = 'button';
    modelBtn.className = 'flex items-center gap-2 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 hover:border-primary/40 text-xs font-bold text-white max-w-[220px] sm:max-w-[260px]';
    modelBtn.innerHTML = `<span id="v-prov-badge" class="px-1.5 py-0.5 rounded text-[9px] font-black text-black uppercase shrink-0">MU</span><span id="v-model-label" class="truncate"></span><span id="v-mode-badge" class="text-[9px] font-black px-1 py-0.5 rounded bg-white/10 text-white/65 uppercase shrink-0">T2V</span>`;

    // Aspect Ratio Pill with Square / Rectangle SVG Symbols
    const arBtn = document.createElement('button');
    arBtn.id = 'v-ar-btn';
    arBtn.type = 'button';
    arBtn.className = 'flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-white/85 transition-all';
    arBtn.innerHTML = `<span id="v-ar-icon" class="text-primary flex items-center"></span><span id="v-ar-label">16:9</span>`;

    const MAX_VIDEO_DURATION = 45;
    const durSelect = document.createElement('select');
    durSelect.id = 'v-dur-select';
    durSelect.className = 'bg-[#14141e] border border-white/10 rounded-xl px-2.5 py-2 text-xs font-bold text-white cursor-pointer';

    const customDurWrap = document.createElement('div');
    customDurWrap.id = 'v-dur-custom-wrap';
    customDurWrap.className = 'hidden items-center gap-1 bg-[#14141e] border border-primary/40 rounded-xl px-2 py-1.5';
    customDurWrap.innerHTML = `<input id="v-dur-custom-input" type="number" min="1" max="${MAX_VIDEO_DURATION}" step="1" class="w-11 bg-transparent text-xs font-black text-white text-center focus:outline-none" title="Custom video duration (1–${MAX_VIDEO_DURATION}s)"><span class="text-[10px] font-bold text-white/50">s</span>`;
    const customDurInput = customDurWrap.querySelector('#v-dur-custom-input');
    customDurInput.onchange = (e) => {
        const clamped = Math.max(1, Math.min(MAX_VIDEO_DURATION, Math.round(Number(e.target.value) || 5)));
        state.duration = clamped;
        customDurInput.value = String(clamped);
        syncUI();
        schedulePersist();
    };
    durSelect.onchange = (e) => {
        if (e.target.value === 'custom') {
            customDurWrap.classList.remove('hidden');
            customDurWrap.classList.add('flex');
            customDurInput.value = String(Math.max(1, Math.min(MAX_VIDEO_DURATION, Number(state.duration) || 15)));
            customDurInput.focus();
            customDurInput.select();
            return;
        }
        state.duration = Math.max(1, Math.min(MAX_VIDEO_DURATION, Number(e.target.value) || 5));
        syncUI();
        schedulePersist();
    };

    const resSelect = document.createElement('select');
    resSelect.className = 'bg-[#14141e] border border-white/10 rounded-xl px-2.5 py-2 text-xs font-bold text-white cursor-pointer';
    resSelect.onchange = (e) => { state.resolution = e.target.value; syncUI(); schedulePersist(); };

    // Audio Enable Toggle (Native Sound / Dialogue / SFX generation)
    const audioLabel = document.createElement('label');
    audioLabel.id = 'v-audio-toggle';
    audioLabel.className = 'flex items-center gap-1.5 px-2.5 py-2 rounded-xl border text-[11px] font-bold cursor-pointer select-none transition-all';
    audioLabel.title = 'Enable native AI audio / sound generation for supported video models';
    audioLabel.innerHTML = `<input id="v-audio-check" type="checkbox" class="w-3.5 h-3.5 accent-primary cursor-pointer"><span id="v-audio-text">🔊 Audio</span>`;
    const audioCheckbox = audioLabel.querySelector('#v-audio-check');
    audioCheckbox.checked = Boolean(state.enableAudio);
    audioCheckbox.onchange = (e) => {
        state.enableAudio = e.target.checked;
        syncUI();
        schedulePersist();
    };

    const safetyLabel = document.createElement('label');
    safetyLabel.className = 'flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-white/5 border border-white/10 text-[11px] font-bold text-white/70 cursor-pointer select-none';
    safetyLabel.title = 'Enable Safety Checker (disabled by default)';
    safetyLabel.innerHTML = `<input id="v-safety-check" type="checkbox" class="w-3.5 h-3.5 accent-primary cursor-pointer"><span>Safety</span>`;
    const safetyCheckbox = safetyLabel.querySelector('#v-safety-check');
    safetyCheckbox.checked = Boolean(state.enableSafetyChecker);
    safetyCheckbox.onchange = (e) => { state.enableSafetyChecker = e.target.checked; schedulePersist(); };

    leftControls.appendChild(modelBtn);
    leftControls.appendChild(arBtn);
    leftControls.appendChild(durSelect);
    leftControls.appendChild(customDurWrap);
    leftControls.appendChild(resSelect);
    leftControls.appendChild(audioLabel);
    leftControls.appendChild(safetyLabel);

    // Generate Button + Cost & Balance right below it
    const generateCol = document.createElement('div');
    generateCol.className = 'flex flex-col items-end gap-1 ml-auto';

    const generateBtn = document.createElement('button');
    generateBtn.id = 'v-generate-btn';
    generateBtn.type = 'button';
    generateBtn.className = 'bg-primary text-black px-5 py-2.5 rounded-xl font-black text-xs md:text-sm hover:brightness-110 active:scale-95 transition-all whitespace-nowrap shadow-lg shadow-cyan-500/20';
    generateBtn.textContent = 'Generate Video ✨';
    generateBtn.onclick = () => triggerGenerate();

    const generateCostRow = document.createElement('div');
    generateCostRow.id = 'v-cost-below';
    generateCostRow.className = 'flex items-center gap-2 text-[10px] font-mono text-white/60 pr-0.5';

    generateCol.appendChild(generateBtn);
    generateCol.appendChild(generateCostRow);

    controlsRow.appendChild(leftControls);
    controlsRow.appendChild(generateCol);
    card.appendChild(controlsRow);
    composerDock.appendChild(card);
    container.appendChild(composerDock);

    // ── File Uploads (I2V Start/End + Ref2V Multi-Media) ──────────────────────
    async function uploadMediaSmart(file) {
        try {
            if ((state.provider === 'muapi' || state.provider === 'wavespeed') && getProviderApiKey(state.provider)) {
                return await uploadFileForProvider(state.provider, file);
            }
            return await uploadFileForProvider('siray', file);
        } catch (_) {
            return await uploadFileForProvider('siray', file);
        }
    }

    async function handleFrameUpload(file, slot) {
        if (!file) return;
        const thumb = await generateThumbnail(file);
        const url = await uploadMediaSmart(file);
        if (slot === 'start') {
            state.startFrame = { url, thumbnail: thumb, name: file.name };
            if (state.mode === 't2v') switchVideoMode('i2v');
            else { syncUI(); schedulePersist(); }
        } else {
            state.endFrame = { url, thumbnail: thumb, name: file.name };
            if (state.mode === 't2v') switchVideoMode('i2v');
            else { syncUI(); schedulePersist(); }
        }
    }

    async function handleMultiRefFiles(files, kind = 'image') {
        const list = Array.from(files || []);
        if (!list.length) return;
        for (const file of list) {
            if (kind === 'image' && state.refImages.length < 9) {
                const thumb = await generateThumbnail(file);
                const url = await uploadMediaSmart(file);
                state.refImages.push({ url, thumbnail: thumb, name: file.name });
            } else if (kind === 'video' && state.refVideos.length < 3) {
                const url = await uploadMediaSmart(file);
                state.refVideos.push({ url, name: file.name });
            } else if (kind === 'audio' && state.refAudios.length < 3) {
                const url = await uploadMediaSmart(file);
                state.refAudios.push({ url, name: file.name });
            }
        }
        if (state.mode !== 'ref2v') switchVideoMode('ref2v');
        else { syncUI(); schedulePersist(); }
    }

    startInput.onchange = (e) => { handleFrameUpload(e.target.files?.[0], 'start'); startInput.value = ''; };
    endInput.onchange = (e) => { handleFrameUpload(e.target.files?.[0], 'end'); endInput.value = ''; };
    refImagesInput.onchange = (e) => { handleMultiRefFiles(e.target.files, 'image'); refImagesInput.value = ''; };
    refVideosInput.onchange = (e) => { handleMultiRefFiles(e.target.files, 'video'); refVideosInput.value = ''; };
    refAudiosInput.onchange = (e) => { handleMultiRefFiles(e.target.files, 'audio'); refAudiosInput.value = ''; };

    // Drag & Drop directly onto Video composer (1 image in I2V -> Start Frame; multiple or video/audio -> Ref2V!)
    card.addEventListener('dragover', (e) => {
        e.preventDefault();
        card.classList.add('border-primary/70', 'ring-2', 'ring-primary/20');
    });
    card.addEventListener('dragleave', () => {
        card.classList.remove('border-primary/70', 'ring-2', 'ring-primary/20');
    });
    card.addEventListener('drop', async (e) => {
        e.preventDefault();
        card.classList.remove('border-primary/70', 'ring-2', 'ring-primary/20');
        const files = Array.from(e.dataTransfer?.files || []);
        if (!files.length) return;
        const imgs = files.filter((f) => f.type.startsWith('image/'));
        const vids = files.filter((f) => f.type.startsWith('video/'));
        const auds = files.filter((f) => f.type.startsWith('audio/'));
        if (state.mode === 'ref2v' || imgs.length > 1 || vids.length > 0 || auds.length > 0) {
            if (imgs.length) await handleMultiRefFiles(imgs, 'image');
            if (vids.length) await handleMultiRefFiles(vids, 'video');
            if (auds.length) await handleMultiRefFiles(auds, 'audio');
        } else if (imgs.length === 1) {
            await handleFrameUpload(imgs[0], state.startFrame ? 'end' : 'start');
        }
    });

    function renderFrameTray() {
        const isRefMode = state.mode === 'ref2v';
        const hasI2VFrames = Boolean(state.startFrame || state.endFrame);
        const hasRefMedia = state.refImages.length > 0 || state.refVideos.length > 0 || state.refAudios.length > 0;

        if ((!isRefMode && !hasI2VFrames) || (isRefMode && !hasRefMedia)) {
            frameTray.classList.add('hidden');
            frameTray.classList.remove('flex');
            return;
        }

        frameTray.classList.remove('hidden');
        frameTray.classList.add('flex');
        frameTray.innerHTML = '';

        if (!isRefMode) {
            [['Start', state.startFrame, () => { state.startFrame = null; }], ['End', state.endFrame, () => { state.endFrame = null; }]].forEach(([lbl, f, clearFn]) => {
                if (!f) return;
                const chip = document.createElement('div');
                chip.className = 'flex items-center gap-2 pr-2 rounded-xl bg-white/5 border border-white/10 overflow-hidden';
                chip.innerHTML = `<img src="${escapeHtml(f.thumbnail || f.url)}" class="w-10 h-10 object-cover"><span class="text-[10px] font-bold text-white/80">${lbl} Frame</span><button type="button" class="rm text-white/40 hover:text-red-300 text-xs font-black">✕</button>`;
                chip.querySelector('.rm').onclick = () => { clearFn(); syncUI(); schedulePersist(); };
                frameTray.appendChild(chip);
            });
            return;
        }

        // Ref2V Multi-Media Tray: @image1..N, @video1..N, @audio1..N
        state.refImages.forEach((img, idx) => {
            const chip = document.createElement('div');
            chip.className = 'relative group flex items-center gap-1.5 pr-2 rounded-xl bg-purple-500/10 border border-purple-400/30 overflow-hidden';
            chip.innerHTML = `
                <img src="${escapeHtml(img.thumbnail || img.url)}" class="w-10 h-10 object-cover">
                <span class="text-[10px] font-black text-purple-200">@image${idx + 1}</span>
                <button type="button" class="rm text-white/40 hover:text-red-300 text-xs font-black">✕</button>
            `;
            chip.querySelector('.rm').onclick = () => { state.refImages.splice(idx, 1); syncUI(); schedulePersist(); };
            frameTray.appendChild(chip);
        });

        state.refVideos.forEach((vid, idx) => {
            const chip = document.createElement('div');
            chip.className = 'flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-cyan-500/10 border border-cyan-400/30 text-[10px] font-bold text-cyan-200';
            chip.innerHTML = `<span>🎬 @video${idx + 1}</span><span class="max-w-[90px] truncate text-white/60">${escapeHtml(vid.name || 'clip')}</span><button type="button" class="rm text-white/40 hover:text-red-300 text-xs font-black ml-1">✕</button>`;
            chip.querySelector('.rm').onclick = () => { state.refVideos.splice(idx, 1); syncUI(); schedulePersist(); };
            frameTray.appendChild(chip);
        });

        state.refAudios.forEach((aud, idx) => {
            const chip = document.createElement('div');
            chip.className = 'flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-amber-500/10 border border-amber-400/30 text-[10px] font-bold text-amber-200';
            chip.innerHTML = `<span>🎵 @audio${idx + 1}</span><span class="max-w-[90px] truncate text-white/60">${escapeHtml(aud.name || 'audio')}</span><button type="button" class="rm text-white/40 hover:text-red-300 text-xs font-black ml-1">✕</button>`;
            chip.querySelector('.rm').onclick = () => { state.refAudios.splice(idx, 1); syncUI(); schedulePersist(); };
            frameTray.appendChild(chip);
        });

        if (state.refImages.length >= 2) {
            const mergeLabel = document.createElement('label');
            mergeLabel.id = 'vgal-automerge-toggle';
            mergeLabel.title = 'Merge multiple input images into 1 zero-crop JPEG (max 5000×5000 px) before sending to the API';
            mergeLabel.className = `flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[10px] font-black border cursor-pointer transition-all select-none ${
                state.autoMergeRefImages
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                    : 'bg-white/5 border-white/15 text-white/65 hover:text-emerald-200 hover:border-emerald-400/35'
            }`;
            mergeLabel.innerHTML = `<input type="checkbox" ${state.autoMergeRefImages ? 'checked' : ''} class="w-3.5 h-3.5 accent-emerald-400"><span>Merge ${state.refImages.length}→1 JPG (≤5000px)</span>`;
            mergeLabel.querySelector('input').onchange = (e) => {
                state.autoMergeRefImages = Boolean(e.target.checked);
                syncUI();
                schedulePersist();
            };
            frameTray.appendChild(mergeLabel);
        }

        const clearRefsBtn = document.createElement('button');
        clearRefsBtn.type = 'button';
        clearRefsBtn.className = 'text-[10px] font-bold text-white/40 hover:text-red-300 px-2 py-1 ml-auto';
        clearRefsBtn.textContent = 'Clear Media';
        clearRefsBtn.onclick = () => {
            state.refImages = [];
            state.refVideos = [];
            state.refAudios = [];
            syncUI();
            schedulePersist();
        };
        frameTray.appendChild(clearRefsBtn);
    }

    function updateBalanceUI(snapshot = null) {
        const bal = getProviderBalanceDisplay(state.provider, snapshot);
        const pillText = toolbar.querySelector('#vgal-balance-text');
        if (pillText) {
            const pMeta = getProviderMeta(state.provider);
            pillText.textContent = `${pMeta.badge}: ${bal.label}`;
        }
        return bal;
    }

    function syncUI() {
        const m = getSelectedModelObj();
        const pMeta = getProviderMeta(state.provider);

        // Mode switcher pills
        modeBar.querySelectorAll('.vmode-pill').forEach((btn) => {
            const active = btn.dataset.vmode === state.mode;
            btn.className = `vmode-pill px-2.5 py-1 rounded-lg text-[11px] font-black border transition-all ${
                active
                    ? (state.mode === 'ref2v'
                        ? 'bg-purple-500/20 border-purple-400/50 text-purple-200'
                        : 'bg-primary/20 border-primary/50 text-primary')
                    : 'bg-white/5 border-white/10 text-white/55 hover:text-white'
            }`;
        });
        const hintEl = modeBar.querySelector('#vmode-hint');
        if (hintEl) {
            if (state.mode === 'ref2v') hintEl.textContent = 'Attach multiple images, videos & audio · Reference via @image1, @video1, @audio1';
            else if (state.mode === 'i2v') hintEl.textContent = 'Attach a Start Frame and optional End Frame to animate';
            else hintEl.textContent = 'Pure prompt-to-video generation';
        }

        // Toggle attach buttons based on mode
        const isRef = state.mode === 'ref2v';
        startBtn.classList.toggle('hidden', isRef);
        endBtn.classList.toggle('hidden', isRef);
        refImgBtn.classList.toggle('hidden', !isRef);
        refVidBtn.classList.toggle('hidden', !isRef);
        refAudBtn.classList.toggle('hidden', !isRef);

        modelBtn.querySelector('#v-prov-badge').textContent = pMeta.badge;
        modelBtn.querySelector('#v-prov-badge').style.background = pMeta.color;
        modelBtn.querySelector('#v-model-label').textContent = m?.name || state.modelName;
        const modeBadge = modelBtn.querySelector('#v-mode-badge');
        modeBadge.textContent = (m?.mode || state.mode).toUpperCase();
        modeBadge.className = `text-[9px] font-black px-1 py-0.5 rounded uppercase shrink-0 ${
            (m?.mode || state.mode) === 'ref2v'
                ? 'bg-purple-500/25 text-purple-200'
                : 'bg-white/10 text-white/65'
        }`;

        // Aspect ratio button with square/rectangle icon
        const ars = m?.aspectRatios?.length ? m.aspectRatios : ['16:9', '9:16', '1:1'];
        if (!ars.includes(state.aspectRatio)) state.aspectRatio = ars[0];
        const arIconEl = arBtn.querySelector('#v-ar-icon');
        const arLblEl = arBtn.querySelector('#v-ar-label');
        if (arIconEl) arIconEl.innerHTML = renderAspectRatioIcon(state.aspectRatio, { size: 13 });
        if (arLblEl) arLblEl.textContent = state.aspectRatio;

        const baseDurs = m?.durations?.length ? m.durations : [5, 10];
        const hideDur = m?.provider === 'local' && !(m?.durations?.length);
        const presetDurs = [...new Set([...baseDurs, 15, 20, 30, 45])]
            .map((d) => Number(d))
            .filter((d) => Number.isFinite(d) && d >= 1 && d <= MAX_VIDEO_DURATION)
            .sort((a, b) => a - b);
        const curDur = Math.max(1, Math.min(MAX_VIDEO_DURATION, Math.round(Number(state.duration) || presetDurs[0] || 5)));
        state.duration = curDur;
        durSelect.classList.toggle('hidden', hideDur);
        if (!hideDur) {
            durSelect.innerHTML = presetDurs.map((d) => `<option value="${d}">${d}s</option>`).join('')
                + `<option value="custom">Custom (1–${MAX_VIDEO_DURATION}s)...</option>`;
            const isPreset = presetDurs.includes(curDur);
            durSelect.value = isPreset ? String(curDur) : 'custom';
            customDurWrap.classList.toggle('hidden', isPreset);
            customDurWrap.classList.toggle('flex', !isPreset);
            if (!isPreset) customDurInput.value = String(curDur);
        } else {
            customDurWrap.classList.add('hidden');
            customDurWrap.classList.remove('flex');
        }

        const resList = m?.resolutions || [];
        resSelect.classList.toggle('hidden', resList.length === 0);
        if (resList.length) {
            resSelect.innerHTML = resList.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');
            resSelect.value = resList.includes(state.resolution) ? state.resolution : resList[0];
        }

        // Audio toggle styling
        audioCheckbox.checked = Boolean(state.enableAudio);
        audioLabel.className = `flex items-center gap-1.5 px-2.5 py-2 rounded-xl border text-[11px] font-bold cursor-pointer select-none transition-all ${
            state.enableAudio
                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                : 'bg-white/5 border-white/10 text-white/55'
        }`;
        audioLabel.querySelector('#v-audio-text').textContent = state.enableAudio ? '🔊 Audio On' : '🔇 Audio Off';

        renderFrameTray();

        const active = queueJobs.filter((j) => j.status === 'running' || j.status === 'queued').length;
        const est = estimateGenerationCost({
            provider: state.provider,
            modelObj: m,
            modelId: state.model,
            mediaType: 'video',
            batchCount: 1,
            resolution: state.resolution,
            duration: state.duration,
            audioEnabled: state.enableAudio,
        });
        const bal = updateBalanceUI();
        generateBtn.textContent = `${active > 0 ? '+ Queue Video' : 'Generate Video'} ✨`;
        generateCostRow.innerHTML = `
            <span class="font-bold text-white/80">Est. Cost: <span class="text-primary">${escapeHtml(est.label)}</span></span>
            <span class="text-white/25">·</span>
            <span class="${bal.ok ? 'text-emerald-300' : 'text-white/45'}">Bal: ${escapeHtml(bal.label)}</span>
        `;
    }

    // ── Aspect Ratio Popover (with proportional Square & Rectangle symbols) ──
    function openArPicker() {
        activePopover = 'ar';
        const m = getSelectedModelObj();
        const ars = m?.aspectRatios?.length ? m.aspectRatios : ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'];
        popover.innerHTML = `
            <div class="text-[10px] font-bold uppercase tracking-widest text-white/45 px-2 pb-2 mb-2 border-b border-white/10">Aspect Ratio</div>
            <div class="grid grid-cols-2 gap-1.5">
                ${ars.map((r) => `
                    <button type="button" data-ar="${escapeHtml(r)}" class="var-opt px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between gap-2 border transition-all ${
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
        if (window.innerWidth < 768) {
            popover.style.width = '';
            popover.style.left = '';
            popover.style.bottom = '';
            popover.className = 'fixed inset-x-0 bottom-0 z-[90] bg-[#101018] backdrop-blur-2xl rounded-t-3xl border-t border-white/15 shadow-4xl p-4 pb-safe max-h-[65dvh] overflow-y-auto';
            popoverBackdrop.classList.remove('hidden');
        } else {
            popoverBackdrop.classList.add('hidden');
            popover.className = 'fixed z-[90] glass rounded-2xl border border-white/15 shadow-4xl p-3';
            const rect = arBtn.getBoundingClientRect();
            const maxW = Math.min(250, window.innerWidth - 24);
            popover.style.width = `${maxW}px`;
            popover.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - maxW - 12))}px`;
            popover.style.bottom = `${window.innerHeight - rect.top + 10}px`;
            popover.classList.remove('hidden');
        }

        popover.querySelectorAll('.var-opt').forEach((btn) => {
            btn.onclick = (ev) => {
                ev.stopPropagation();
                state.aspectRatio = btn.dataset.ar;
                syncUI();
                schedulePersist();
                closePopover();
            };
        });
    }

    arBtn.onclick = (e) => {
        e.stopPropagation();
        if (activePopover === 'ar') closePopover();
        else openArPicker();
    };

    // ── Model Picker Popover (with T2V / I2V / Ref2V filters & Muapi Live Sync) ──
    modelBtn.onclick = (e) => {
        e.stopPropagation();
        if (activePopover === 'model') { closePopover(); return; }
        activePopover = 'model';
        const providers = getAllProviders();
        popover.innerHTML = `
            <div class="flex flex-col gap-2.5 max-h-[65vh]">
                <div class="flex items-center gap-2">
                    <input id="vmp-search" type="text" placeholder="Search video models (Seedance, HappyWan, Kling, Wan, Veo, Ref2V)..." value="${escapeHtml(state.pickerSearch)}" class="flex-1 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-primary/60">
                    <button id="vmp-sync" type="button" class="px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-primary whitespace-nowrap" title="Sync Live Models from Muapi, WaveSpeed, Siray, or Custom API">↻ Sync</button>
                </div>
                <div class="flex items-center gap-1 overflow-x-auto no-scrollbar">
                    <button type="button" data-p="all" class="vmp-tab px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap">All</button>
                    ${providers.map((p) => `<button type="button" data-p="${escapeHtml(p.id)}" class="vmp-tab px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full" style="background:${p.hasKey ? p.color : '#52525b'}"></span>${escapeHtml(p.name)}</button>`).join('')}
                </div>
                <div class="flex items-center justify-between gap-1 text-[10px]">
                    <div class="flex items-center gap-1 flex-wrap">
                        ${[['all', 'All'], ['t2v', 'T2V'], ['i2v', 'I2V'], ['ref2v', 'Ref2V'], ['fav', '★ Fav']].map(([id, lbl]) => `
                            <button type="button" data-vm="${id}" class="vmp-mode px-2 py-1 rounded-lg font-bold transition-all">${lbl}</button>
                        `).join('')}
                    </div>
                    <span id="vmp-count" class="text-white/35 font-bold"></span>
                </div>
                <div id="vmp-list" class="overflow-y-auto custom-scrollbar flex flex-col gap-1 max-h-[38vh]"></div>
            </div>
        `;
        if (window.innerWidth < 768) {
            popover.style.width = '';
            popover.style.left = '';
            popover.style.bottom = '';
            popover.className = 'fixed inset-x-0 bottom-0 z-[90] bg-[#101018] backdrop-blur-2xl rounded-t-3xl border-t border-white/15 shadow-4xl p-4 pb-safe max-h-[82dvh] overflow-y-auto';
            popoverBackdrop.classList.remove('hidden');
        } else {
            popoverBackdrop.classList.add('hidden');
            popover.className = 'fixed z-[90] glass rounded-2xl border border-white/15 shadow-4xl p-3';
            const rect = modelBtn.getBoundingClientRect();
            const maxW = Math.min(520, window.innerWidth - 24);
            popover.style.width = `${maxW}px`;
            popover.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - maxW - 12))}px`;
            popover.style.bottom = `${window.innerHeight - rect.top + 10}px`;
            popover.classList.remove('hidden');
        }

        const renderList = () => {
            const favs = getFavoriteModelKeys();
            const q = state.pickerSearch.trim().toLowerCase();
            let list = getUnifiedVideoModels({ providerFilter: state.pickerProviderTab });
            if (state.pickerModeFilter === 'fav') list = list.filter((m) => favs.has(m.key));
            else if (state.pickerModeFilter !== 'all') list = list.filter((m) => m.mode === state.pickerModeFilter);

            if (q) list = list.filter((m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || m.providerName.toLowerCase().includes(q) || String(m.mode).toLowerCase().includes(q));
            list.sort((a, b) => (favs.has(b.key) ? 1 : 0) - (favs.has(a.key) ? 1 : 0));

            const countEl = popover.querySelector('#vmp-count');
            if (countEl) countEl.textContent = `${list.length} models`;

            const el = popover.querySelector('#vmp-list');
            el.innerHTML = '';
            if (!list.length) {
                el.innerHTML = `<div class="py-8 text-center text-xs text-white/40">No video models match this filter.</div>`;
                return;
            }
            list.slice(0, 150).forEach((m) => {
                const pMeta = getProviderMeta(m.provider);
                const isSel = m.provider === state.provider && m.id === state.model && m.mode === state.mode;
                const isFav = favs.has(m.key);
                const row = document.createElement('div');
                row.className = `flex items-center justify-between px-3 py-2 rounded-xl cursor-pointer border ${isSel ? 'bg-primary/15 border-primary/40' : 'bg-white/[0.02] hover:bg-white/[0.07] border-transparent'}`;
                const modeCls = m.mode === 'ref2v'
                    ? 'bg-purple-500/25 text-purple-200'
                    : (m.mode === 'i2v' ? 'bg-cyan-500/20 text-cyan-200' : 'bg-white/10 text-white/60');
                row.innerHTML = `
                    <div class="flex items-center gap-2 min-w-0">
                        <span class="px-1.5 py-0.5 rounded text-[9px] font-black text-black shrink-0" style="background:${pMeta.color}">${escapeHtml(pMeta.badge)}</span>
                        <div class="min-w-0">
                            <div class="flex items-center gap-1.5">
                                <span class="text-xs font-bold text-white truncate">${escapeHtml(m.name)}</span>
                                <span class="text-[9px] px-1 rounded font-black uppercase shrink-0 ${modeCls}">${escapeHtml(m.mode)}</span>
                                ${m.supportsAudio ? `<span class="text-[9px] text-emerald-300 shrink-0" title="Supports Audio">🔊</span>` : ''}
                                ${typeof m.price === 'number' ? `<span class="text-[9px] text-emerald-400 font-mono shrink-0">${formatUsd(m.price)}</span>` : ''}
                            </div>
                            <div class="text-[10px] text-white/35 font-mono truncate">${escapeHtml(m.id)}</div>
                        </div>
                    </div>
                    <button type="button" class="vfav text-xs ${isFav ? 'text-amber-300' : 'text-white/25'}">${isFav ? '★' : '☆'}</button>
                `;
                row.querySelector('.vfav').onclick = (ev) => { ev.stopPropagation(); toggleFavoriteModelKey(m.key); renderList(); };
                row.onclick = () => { selectModel(m); closePopover(); };
                el.appendChild(row);
            });
        };

        const syncTabs = () => {
            popover.querySelectorAll('.vmp-tab').forEach((b) => {
                b.className = `vmp-tab px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap flex items-center gap-1 ${b.dataset.p === state.pickerProviderTab ? 'bg-white/15 text-white' : 'bg-white/5 text-white/55'}`;
            });
            popover.querySelectorAll('.vmp-mode').forEach((b) => {
                b.className = `vmp-mode px-2 py-1 rounded-lg font-bold transition-all ${b.dataset.vm === state.pickerModeFilter ? 'bg-primary/20 text-primary' : 'bg-white/5 text-white/55 hover:text-white'}`;
            });
        };
        popover.querySelectorAll('.vmp-tab').forEach((b) => {
            b.onclick = () => { state.pickerProviderTab = b.dataset.p; syncTabs(); renderList(); };
        });
        popover.querySelectorAll('.vmp-mode').forEach((b) => {
            b.onclick = () => { state.pickerModeFilter = b.dataset.vm; syncTabs(); renderList(); };
        });
        popover.querySelector('#vmp-search').oninput = (ev) => { state.pickerSearch = ev.target.value; renderList(); };
        popover.querySelector('#vmp-sync').onclick = async (ev) => {
            const btn = ev.currentTarget;
            const target = state.pickerProviderTab !== 'all' ? state.pickerProviderTab : state.provider;
            if (!['muapi', 'wavespeed', 'siray'].includes(target) && !String(target || '').startsWith('custom_')) {
                alert('Choose Muapi.ai, WaveSpeedAI, Siray.ai, or a Custom API tab to sync live models.');
                return;
            }
            btn.textContent = 'Syncing...';
            btn.disabled = true;
            try {
                const fetched = await syncModelsForProvider(target);
                btn.textContent = `✓ ${fetched.length}`;
                renderList();
                setTimeout(() => { btn.textContent = '↻ Sync'; btn.disabled = false; }, 1600);
            } catch (err) {
                alert(err.message);
                btn.textContent = '↻ Sync';
                btn.disabled = false;
            }
        };
        syncTabs();
        renderList();
    };

    async function triggerGenerate(override = null) {
        const m = getSelectedModelObj();
        const provider = override?.provider || state.provider;
        if (provider !== 'local' && !getProviderMeta(provider).hasKey) {
            document.body.appendChild(SettingsModal(null, 'api'));
            return;
        }
        const prompt = (override ? override.prompt : state.prompt).trim();
        const isRef = state.mode === 'ref2v';
        let refImgUrls = isRef ? state.refImages.map((r) => r.url).filter(Boolean) : [];
        const refVidUrls = isRef ? state.refVideos.map((v) => v.url).filter(Boolean) : [];
        const refAudUrls = isRef ? state.refAudios.map((a) => a.url).filter(Boolean) : [];

        if (isRef && state.autoMergeRefImages && state.refImages.length >= 2) {
            const prevHtml = generateBtn.innerHTML;
            generateBtn.disabled = true;
            generateBtn.innerHTML = `<span>🧩 Merging ${state.refImages.length}→1...</span>`;
            try {
                const merged = await mergeReferenceImagesToJpeg(state.refImages, { maxDimension: 5000, quality: 0.9 });
                saveMergedImageToLocal(merged).catch(() => {});
                let uploadedUrl = merged.dataUrl;
                if ((provider === 'muapi' || provider === 'wavespeed') && getProviderApiKey(provider)) {
                    try {
                        uploadedUrl = await uploadFileForProvider(provider, merged.file);
                    } catch (upErr) {
                        console.warn('[VideoStudio] Merged JPG upload fallback to data URL:', upErr.message);
                    }
                }
                refImgUrls = [uploadedUrl];
            } catch (mergeErr) {
                console.warn('[VideoStudio] Auto-merge failed, falling back to separate images:', mergeErr.message);
            } finally {
                generateBtn.disabled = false;
                generateBtn.innerHTML = prevHtml;
            }
        }

        const startUrl = override?.image_url || (!isRef ? state.startFrame?.url : refImgUrls[0]);

        if (!prompt && !startUrl && refImgUrls.length === 0 && refVidUrls.length === 0) {
            textarea.focus();
            return;
        }

        const effectiveMode = isRef
            ? 'ref2v'
            : (startUrl ? 'i2v' : (m?.mode || state.mode || 't2v'));

        videoQueue.enqueueBatch({
            provider,
            providerName: getProviderMeta(provider).name,
            model: override?.model || state.model,
            modelName: override?.modelName || m?.name || state.modelName,
            mode: effectiveMode,
            prompt,
            aspect_ratio: override?.aspectRatio || state.aspectRatio,
            duration: override?.duration || state.duration,
            resolution: override?.resolution || state.resolution,
            enable_audio: Boolean(state.enableAudio),
            generate_audio: Boolean(state.enableAudio),
            enable_safety_checker: Boolean(state.enableSafetyChecker),
            image_url: startUrl || undefined,
            last_image: !isRef ? (state.endFrame?.url || undefined) : undefined,
            images_list: refImgUrls.length > 0 ? refImgUrls : (startUrl ? [startUrl] : undefined),
            videos_list: refVidUrls.length > 0 ? refVidUrls : undefined,
            audios_list: refAudUrls.length > 0 ? refAudUrls : undefined,
            modelPrice: typeof m?.price === 'number' ? m.price : undefined,
        }, 1);
    }

    function updateVideoLoadMoreFooter() {
        const btn = vloadMoreWrap.querySelector('#vgal-load-more-btn');
        const remaining = Math.max(0, galleryTotal - galleryItems.length);
        if (!galleryHasMore && remaining <= 0) {
            vloadMoreWrap.classList.add('hidden');
            return;
        }
        vloadMoreWrap.classList.remove('hidden');
        if (btn) {
            btn.disabled = galleryLoadingMore;
            btn.textContent = galleryLoadingMore
                ? 'Loading more videos...'
                : `Load ${Math.min(GALLERY_PAGE_SIZE, remaining || GALLERY_PAGE_SIZE)} more${remaining > 0 ? ` (${remaining} remaining)` : ''}`;
        }
    }

    function createVideoCard(item, idx) {
        const pMeta = getProviderMeta(item.provider);
        const src = item.fileUrl || item.url;
        const el = document.createElement('div');
        el.className = 'gallery-card-cv group relative aspect-video rounded-2xl overflow-hidden bg-black border border-white/10 hover:border-primary/50 cursor-pointer';
        el.innerHTML = `
            <video src="${escapeHtml(src)}" muted loop playsinline preload="metadata" class="w-full h-full object-cover"></video>
            <div class="absolute top-2 left-2 right-2 flex items-center justify-between pointer-events-none">
                <span class="px-2 py-0.5 rounded-lg bg-black/70 text-[10px] font-bold text-white/90 border border-white/10 truncate max-w-[70%]"><span class="inline-block w-1.5 h-1.5 rounded-full mr-1" style="background:${pMeta.color}"></span>${escapeHtml(item.modelName || item.model)}</span>
                <button type="button" class="vfav pointer-events-auto w-6 h-6 rounded-lg bg-black/70 text-xs ${item.favorite ? 'text-amber-300' : 'text-white/40'}">${item.favorite ? '★' : '☆'}</button>
            </div>
            <div class="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black/95 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-between gap-2">
                <button type="button" class="vreuse px-2.5 py-1 rounded-lg bg-primary text-black text-[10px] font-black">↻ Reuse</button>
                <div class="flex items-center gap-1">
                    ${item.localPath && isElectronStorageAvailable() ? '<button type="button" class="vfolder px-2 py-1 rounded-lg bg-white/15 text-white text-[10px]">📂</button>' : ''}
                    <button type="button" class="vdl px-2 py-1 rounded-lg bg-white/15 text-white text-[10px]">↓</button>
                    <button type="button" class="vdel px-2 py-1 rounded-lg bg-red-500/30 text-red-200 text-[10px]">🗑</button>
                </div>
            </div>
        `;
        const vid = el.querySelector('video');
        el.onmouseenter = () => vid.play().catch(() => {});
        el.onmouseleave = () => { vid.pause(); vid.currentTime = 0; };
        el.querySelector('.vfav').onclick = async (e) => { e.stopPropagation(); item.favorite = !item.favorite; await updateGalleryItem(item.id, { favorite: item.favorite }); renderGallery(); };
        el.querySelector('.vreuse').onclick = (e) => {
            e.stopPropagation();
            state.prompt = item.prompt || '';
            textarea.value = state.prompt;
            const found = getUnifiedVideoModels().find((m) => m.provider === item.provider && m.id === item.model);
            if (found) selectModel(found);
            else syncUI();
        };
        el.querySelector('.vfolder')?.addEventListener('click', (e) => { e.stopPropagation(); window.dreamfield?.storage?.revealFile(item.localPath); });
        el.querySelector('.vdl').onclick = (e) => { e.stopPropagation(); downloadImage(src, `dreamfield-video-${item.id || idx}.mp4`); };
        el.querySelector('.vdel').onclick = async (e) => {
            e.stopPropagation();
            await deleteGalleryItem(item.id);
            galleryItems = galleryItems.filter((g) => g.id !== item.id);
            galleryTotal = Math.max(galleryItems.length, galleryTotal - 1);
            renderGallery();
        };
        el.onclick = () => {
            const currentIdx = Math.max(0, galleryItems.findIndex((g) => g.id === item.id));
            openGalleryLightbox({
                items: galleryItems,
                initialIndex: currentIdx,
                onReuseAll: (it) => { state.prompt = it.prompt || ''; textarea.value = state.prompt; syncUI(); },
                onReusePromptOnly: (it) => { state.prompt = it.prompt || ''; textarea.value = state.prompt; },
                onRegenerateVariant: (it) => triggerGenerate(it),
                onToggleFavorite: async (it) => { await updateGalleryItem(it.id, { favorite: it.favorite }); renderGallery(); },
                onDelete: async (it) => {
                    await deleteGalleryItem(it.id);
                    galleryItems = galleryItems.filter((g) => g.id !== it.id);
                    galleryTotal = Math.max(galleryItems.length, galleryTotal - 1);
                    renderGallery();
                },
            });
        };
        return el;
    }

    function renderGallery() {
        const running = queueJobs.filter((j) => j.status === 'running').length;
        const queued = queueJobs.filter((j) => j.status === 'queued').length;
        const failed = queueJobs.filter((j) => j.status === 'failed').length;

        const totalShown = Math.max(galleryTotal, galleryItems.length);
        toolbar.querySelector('#vgal-count').textContent = galleryItems.length < totalShown
            ? `${galleryItems.length}/${totalShown}`
            : String(totalShown);
        const qb = toolbar.querySelector('#vgal-queue-badge');
        qb.classList.toggle('hidden', running + queued === 0);
        qb.classList.toggle('flex', running + queued > 0);
        toolbar.querySelector('#vgal-queue-label').textContent = queued > 0 ? `${running} running · ${queued} queued` : `${running} rendering`;
        toolbar.querySelector('#vgal-clear-failed').classList.toggle('hidden', failed === 0);

        const hasAny = queueJobs.length > 0 || galleryItems.length > 0;
        emptyState.classList.toggle('hidden', hasAny);
        galleryGrid.innerHTML = '';

        queueJobs.forEach((job) => {
            const pMeta = getProviderMeta(job.params.provider);
            const isFailed = job.status === 'failed';
            const el = document.createElement('div');
            el.className = `aspect-video rounded-2xl border p-4 flex flex-col justify-between ${isFailed ? 'bg-red-950/30 border-red-500/40' : 'bg-[#11111a] border-primary/35'}`;
            el.innerHTML = `
                <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-bold text-white truncate"><span class="px-1.5 py-0.5 rounded text-[9px] text-black mr-1.5" style="background:${pMeta.color}">${escapeHtml(pMeta.badge)}</span>${escapeHtml(job.params.modelName)}</span>
                    <button type="button" class="vcancel text-xs text-white/60 hover:text-red-300">✕</button>
                </div>
                <div class="text-center my-auto">
                    ${isFailed
                        ? `<div class="text-xs text-red-200 line-clamp-2">${escapeHtml(job.error)}</div><button type="button" class="vretry mt-2 px-3 py-1 rounded-lg bg-white/10 text-xs font-bold text-white">↻ Retry</button>`
                        : `<div class="w-8 h-8 mx-auto rounded-full border-2 border-primary/30 border-t-primary animate-spin mb-2"></div><div class="text-xs font-bold text-white">${escapeHtml(job.statusMessage || 'Rendering...')}</div>`
                    }
                </div>
                <div class="text-[10px] text-white/45 truncate">${escapeHtml(job.params.prompt || '(Image-to-Video)')}</div>
            `;
            el.querySelector('.vcancel').onclick = () => isFailed ? videoQueue.dismissJob(job.id) : videoQueue.cancelJob(job.id);
            el.querySelector('.vretry')?.addEventListener('click', () => videoQueue.retryJob(job.id));
            galleryGrid.appendChild(el);
        });

        const frag = document.createDocumentFragment();
        galleryItems.forEach((item, idx) => frag.appendChild(createVideoCard(item, idx)));
        galleryGrid.appendChild(frag);
        updateVideoLoadMoreFooter();
    }

    async function refreshGallery({ tryCloud = false } = {}) {
        const token = ++galleryLoadToken;
        galleryLoadingMore = false;
        const icon = toolbar.querySelector('.vgal-refresh-icon');
        if (icon) icon.classList.add('animate-spin');
        try {
            if (tryCloud && window.dreamfield?.cloud) {
                try {
                    const cfg = await window.dreamfield.cloud.getConfig();
                    if (cfg?.enabled && cfg?.provider && cfg.provider !== 'none') {
                        const allLocal = await listGalleryItems(null);
                        const res = await syncGalleryWithCloud(allLocal);
                        if (res?.items?.length) await mergeGalleryItems(res.items);
                    }
                } catch (_) { /* local reload still proceeds */ }
            }
            const page = await listGalleryPage({
                mediaType: 'video',
                offset: 0,
                limit: GALLERY_PAGE_SIZE,
                searchQuery: state.searchQuery,
                onlyFavorites: state.onlyFavorites,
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

    async function loadNextVideoGalleryPage() {
        if (galleryLoadingMore || !galleryHasMore) return;
        const token = galleryLoadToken;
        galleryLoadingMore = true;
        updateVideoLoadMoreFooter();
        try {
            const page = await listGalleryPage({
                mediaType: 'video',
                offset: galleryItems.length,
                limit: GALLERY_PAGE_SIZE,
                searchQuery: state.searchQuery,
                onlyFavorites: state.onlyFavorites,
            });
            if (token !== galleryLoadToken) return;
            const seen = new Set(galleryItems.map((it) => it.id));
            const newItems = page.items.filter((it) => !seen.has(it.id));
            const startIdx = galleryItems.length;
            galleryItems.push(...newItems);
            galleryTotal = Math.max(page.total, galleryItems.length);
            galleryHasMore = page.hasMore && newItems.length > 0;
            if (newItems.length > 0) {
                const frag = document.createDocumentFragment();
                newItems.forEach((item, off) => frag.appendChild(createVideoCard(item, startIdx + off)));
                galleryGrid.appendChild(frag);
            }
            const countEl = toolbar.querySelector('#vgal-count');
            if (countEl) {
                countEl.textContent = galleryItems.length < galleryTotal
                    ? `${galleryItems.length}/${galleryTotal}`
                    : String(galleryTotal);
            }
        } finally {
            galleryLoadingMore = false;
            updateVideoLoadMoreFooter();
        }
    }

    vloadMoreWrap.querySelector('#vgal-load-more-btn')?.addEventListener('click', () => loadNextVideoGalleryPage());
    if (typeof IntersectionObserver !== 'undefined') {
        const vSentinel = vloadMoreWrap.querySelector('#vgal-load-more-sentinel');
        if (vSentinel) {
            const vObserver = new IntersectionObserver((entries) => {
                if (entries.some((e) => e.isIntersecting)) loadNextVideoGalleryPage();
            }, { root: galleryScroll, rootMargin: '260px' });
            vObserver.observe(vSentinel);
        }
    }

    let vSearchTimer = null;
    toolbar.querySelector('#vgal-search').oninput = (e) => {
        state.searchQuery = e.target.value;
        clearTimeout(vSearchTimer);
        vSearchTimer = setTimeout(() => refreshGallery({ tryCloud: false }), 180);
    };
    toolbar.querySelector('#vgal-fav').onclick = (e) => { state.onlyFavorites = !state.onlyFavorites; e.currentTarget.classList.toggle('text-amber-300', state.onlyFavorites); refreshGallery({ tryCloud: false }); };
    toolbar.querySelector('#vgal-clear-failed').onclick = () => videoQueue.clearFailed();
    toolbar.querySelector('#vgal-refresh').onclick = () => refreshGallery({ tryCloud: true });
    toolbar.querySelector('#vgal-balance-pill').onclick = async () => {
        const txt = toolbar.querySelector('#vgal-balance-text');
        if (txt) txt.textContent = '...';
        try { await fetchAllConfiguredBalances(); } catch (_) { /* ignore */ }
        syncUI();
    };

    // Receive 1-click "🎬 Animate in Video Studio" handoff from Image Gallery / Lightbox
    const applyAnimatePayload = (payload) => {
        if (!payload?.url) return;
        state.startFrame = {
            url: payload.url,
            thumbnail: payload.thumbnail || payload.url,
            name: payload.name || 'Image Frame',
        };
        if (payload.prompt) {
            state.prompt = payload.prompt;
            textarea.value = state.prompt;
        }
        switchVideoMode('i2v');
        setTimeout(() => textarea.focus(), 60);
    };

    window.addEventListener('dreamfield:animate-image', (e) => {
        if (e.detail) {
            consumePendingAnimatePayload();
            applyAnimatePayload(e.detail);
        }
    });
    window.addEventListener('dreamfield:providers-updated', () => syncUI());
    window.addEventListener('dreamfield:balances-updated', (e) => {
        updateBalanceUI(e.detail);
        syncUI();
    });
    window.addEventListener('dreamfield:gallery-synced', () => refreshGallery({ tryCloud: false }));

    videoQueue.onItemSaved = (item) => { galleryItems.unshift(item); galleryTotal++; renderGallery(); };
    videoQueue.subscribe((jobs) => { queueJobs = jobs; syncUI(); renderGallery(); });

    const pending = consumePendingAnimatePayload();
    if (pending) applyAnimatePayload(pending);
    else syncUI();

    refreshGallery({ tryCloud: false });

    return container;
}
