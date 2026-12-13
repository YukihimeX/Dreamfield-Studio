import {
    getAllProviders,
    getProviderMeta,
    getUnifiedVideoModels,
    uploadFileForProvider,
    syncModelsForProvider,
} from '../lib/providers/index.js';
import { getProviderApiKey, getFavoriteModelKeys, toggleFavoriteModelKey, getDefaultSafetyChecker } from '../lib/providers/providerStore.js';
import {
    listGalleryItems,
    updateGalleryItem,
    deleteGalleryItem,
    saveComposerState,
    loadComposerState,
    consumePendingAnimatePayload,
} from '../lib/galleryStore.js';
import { videoQueue } from '../lib/generationQueue.js';
import { isElectronStorageAvailable } from '../lib/autoSaveService.js';
import { estimateGenerationCost } from '../lib/balanceAndCost.js';
import { generateThumbnail } from '../lib/uploadHistory.js';
import { downloadImage } from '../../packages/studio/src/utils/downloadImage.js';
import { SettingsModal } from './SettingsModal.js';
import { openGalleryLightbox } from './GalleryLightbox.js';

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Dreamfield-Studio Video Studio:
 * Higgsfield-style Video Gallery + Docked Non-Blocking Composer supporting
 * Muapi, WaveSpeedAI, Siray.ai (HappyWan, Seedance 2.5, Kling 4.0), and Local Wan2GP,
 * with concurrent batch queuing, non-destructive model swapping, start/end frames,
 * and automatic local saving + cloud sync.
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
        mode: initModelObj?.mode || 't2v',
        aspectRatio: saved.aspectRatio || initModelObj?.aspectRatios?.[0] || '16:9',
        duration: saved.duration || initModelObj?.durations?.[0] || 5,
        resolution: saved.resolution || initModelObj?.resolutions?.[0] || '720p',
        enableSafetyChecker: typeof saved.enableSafetyChecker === 'boolean' ? saved.enableSafetyChecker : getDefaultSafetyChecker(),
        startFrame: saved.startFrame || null, // { url, thumbnail, name }
        endFrame: saved.endFrame || null,
        searchQuery: '',
        onlyFavorites: false,
        pickerProviderTab: 'all',
        pickerModeFilter: 'all',
        pickerSearch: '',
    };

    let galleryItems = [];
    let queueJobs = videoQueue.getJobs();
    let activePopover = null;

    let persistTimer = null;
    const schedulePersist = () => {
        clearTimeout(persistTimer);
        persistTimer = setTimeout(() => {
            saveComposerState('video', {
                prompt: state.prompt,
                provider: state.provider,
                model: state.model,
                aspectRatio: state.aspectRatio,
                duration: state.duration,
                resolution: state.resolution,
                enableSafetyChecker: state.enableSafetyChecker,
                startFrame: state.startFrame,
                endFrame: state.endFrame,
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
        if (durs.length && !durs.includes(Number(state.duration))) state.duration = durs[0];

        const resList = modelObj.resolutions || [];
        if (resList.length && !resList.includes(state.resolution)) state.resolution = resList[0];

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
        <div class="flex items-center gap-2">
            <div class="flex items-center gap-2 bg-white/5 border border-white/10 focus-within:border-primary/50 rounded-xl px-3 py-1.5 w-48 sm:w-64">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="text-white/40 shrink-0"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
                <input id="vgal-search" type="text" placeholder="Search video prompts & models..." class="bg-transparent border-none text-xs text-white placeholder:text-white/35 focus:outline-none w-full">
            </div>
            <button id="vgal-fav" type="button" class="px-2.5 py-1.5 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-xs font-bold text-white/65">★</button>
        </div>
    `;
    container.appendChild(toolbar);

    // ── Main Scrollable Video Gallery ─────────────────────────────────────────
    const galleryScroll = document.createElement('div');
    galleryScroll.className = 'flex-1 overflow-y-auto custom-scrollbar px-4 md:px-6 py-5 pb-8';

    const galleryGrid = document.createElement('div');
    galleryGrid.className = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4';
    galleryScroll.appendChild(galleryGrid);

    const emptyState = document.createElement('div');
    emptyState.className = 'w-full max-w-2xl mx-auto py-16 flex flex-col items-center text-center gap-4';
    emptyState.innerHTML = `
        <div class="w-20 h-20 rounded-3xl bg-gradient-to-br from-purple-500/20 to-cyan-500/20 border border-white/10 flex items-center justify-center text-primary">
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
        </div>
        <h1 class="text-2xl md:text-4xl font-black text-white">Dreamfield Video Studio</h1>
        <p class="text-sm text-white/50 max-w-lg">Queue videos across Muapi, WaveSpeedAI, Siray.ai (HappyWan, Seedance 2.5, Kling 4.0) or Local Wan2GP — swap models without losing prompts or frames.</p>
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
    card.className = 'w-full max-w-5xl mx-auto bg-[#111119]/95 backdrop-blur-2xl border border-white/15 rounded-2xl md:rounded-3xl p-2.5 sm:p-3 md:p-4 shadow-4xl flex flex-col gap-2.5 sm:gap-3';

    const mobileCollapseRow = document.createElement('div');
    mobileCollapseRow.className = 'flex md:hidden items-center justify-between -mt-0.5 -mb-1';
    mobileCollapseRow.innerHTML = `
        <span class="text-[10px] font-bold uppercase tracking-wider text-white/35">Video Composer</span>
        <button id="mobile-hide-video-composer" type="button" class="text-[10px] font-bold text-white/50 hover:text-white px-2 py-0.5 rounded-lg bg-white/5">▾ Hide</button>
    `;
    mobileCollapseRow.querySelector('#mobile-hide-video-composer').onclick = () => setMobileComposerCollapsed(true);
    card.appendChild(mobileCollapseRow);

    const startInput = document.createElement('input');
    startInput.type = 'file';
    startInput.accept = 'image/*';
    startInput.className = 'hidden';

    const endInput = document.createElement('input');
    endInput.type = 'file';
    endInput.accept = 'image/*';
    endInput.className = 'hidden';

    const frameTray = document.createElement('div');
    frameTray.className = 'hidden items-center gap-2 pb-2 border-b border-white/10';
    card.appendChild(frameTray);
    card.appendChild(startInput);
    card.appendChild(endInput);

    const inputRow = document.createElement('div');
    inputRow.className = 'flex items-start gap-2';

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'px-2.5 h-10 shrink-0 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-white/70 hover:text-primary transition-all';
    startBtn.textContent = '+ Frame';
    startBtn.title = 'Attach Start Frame (Image-to-Video)';
    startBtn.onclick = () => startInput.click();

    const endBtn = document.createElement('button');
    endBtn.type = 'button';
    endBtn.className = 'px-2.5 h-10 shrink-0 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-white/60 hover:text-primary transition-all';
    endBtn.textContent = '+ End';
    endBtn.title = 'Attach Optional End Frame';
    endBtn.onclick = () => endInput.click();

    const textarea = document.createElement('textarea');
    textarea.rows = 2;
    textarea.value = state.prompt;
    textarea.placeholder = 'Describe your video motion, camera movement, lighting...';
    textarea.className = 'flex-1 bg-transparent border-none text-white text-sm md:text-base placeholder:text-white/35 focus:outline-none resize-none leading-relaxed min-h-[44px] max-h-[140px] py-1';
    textarea.oninput = () => { state.prompt = textarea.value; schedulePersist(); };
    textarea.onkeydown = (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); triggerGenerate(); } };

    inputRow.appendChild(startBtn);
    inputRow.appendChild(endBtn);
    inputRow.appendChild(textarea);
    card.appendChild(inputRow);

    const controlsRow = document.createElement('div');
    controlsRow.className = 'flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10';

    const leftControls = document.createElement('div');
    leftControls.className = 'flex items-center gap-1.5 flex-wrap';

    const modelBtn = document.createElement('button');
    modelBtn.type = 'button';
    modelBtn.className = 'flex items-center gap-2 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 hover:border-primary/40 text-xs font-bold text-white max-w-[220px] sm:max-w-[260px]';
    modelBtn.innerHTML = `<span id="v-prov-badge" class="px-1.5 py-0.5 rounded text-[9px] font-black text-black uppercase">MU</span><span id="v-model-label" class="truncate"></span><span id="v-mode-badge" class="text-[9px] font-black px-1 py-0.5 rounded bg-white/10 text-white/65 uppercase">T2V</span>`;

    const arSelect = document.createElement('select');
    arSelect.className = 'bg-[#14141e] border border-white/10 rounded-xl px-2.5 py-2 text-xs font-bold text-white cursor-pointer';
    arSelect.onchange = (e) => { state.aspectRatio = e.target.value; schedulePersist(); };

    const durSelect = document.createElement('select');
    durSelect.className = 'bg-[#14141e] border border-white/10 rounded-xl px-2.5 py-2 text-xs font-bold text-white cursor-pointer';
    durSelect.onchange = (e) => { state.duration = Number(e.target.value); schedulePersist(); };

    const resSelect = document.createElement('select');
    resSelect.className = 'bg-[#14141e] border border-white/10 rounded-xl px-2.5 py-2 text-xs font-bold text-white cursor-pointer';
    resSelect.onchange = (e) => { state.resolution = e.target.value; schedulePersist(); };

    const safetyLabel = document.createElement('label');
    safetyLabel.className = 'flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-white/5 border border-white/10 text-[11px] font-bold text-white/70 cursor-pointer select-none';
    safetyLabel.title = 'Enable Safety Checker (disabled by default)';
    safetyLabel.innerHTML = `<input id="v-safety-check" type="checkbox" class="w-3.5 h-3.5 accent-primary cursor-pointer"><span>Safety</span>`;
    const safetyCheckbox = safetyLabel.querySelector('#v-safety-check');
    safetyCheckbox.checked = Boolean(state.enableSafetyChecker);
    safetyCheckbox.onchange = (e) => { state.enableSafetyChecker = e.target.checked; schedulePersist(); };

    leftControls.appendChild(modelBtn);
    leftControls.appendChild(arSelect);
    leftControls.appendChild(durSelect);
    leftControls.appendChild(resSelect);
    leftControls.appendChild(safetyLabel);

    const generateBtn = document.createElement('button');
    generateBtn.type = 'button';
    generateBtn.className = 'bg-primary text-black px-5 py-2.5 rounded-xl font-black text-xs md:text-sm hover:brightness-110 active:scale-95 transition-all ml-auto';
    generateBtn.textContent = 'Generate Video ✨';
    generateBtn.onclick = () => triggerGenerate();

    controlsRow.appendChild(leftControls);
    controlsRow.appendChild(generateBtn);
    card.appendChild(controlsRow);
    composerDock.appendChild(card);
    container.appendChild(composerDock);

    async function handleFrameUpload(file, slot) {
        if (!file) return;
        const thumb = await generateThumbnail(file);
        let url;
        try {
            if ((state.provider === 'muapi' || state.provider === 'wavespeed') && getProviderApiKey(state.provider)) {
                url = await uploadFileForProvider(state.provider, file);
            } else {
                url = await uploadFileForProvider('siray', file);
            }
        } catch (_) {
            url = await uploadFileForProvider('siray', file);
        }
        if (slot === 'start') {
            state.startFrame = { url, thumbnail: thumb, name: file.name };
            const cur = getSelectedModelObj();
            if (cur?.mode === 't2v') {
                const i2v = getUnifiedVideoModels({ providerFilter: state.provider }).find((m) => m.mode === 'i2v');
                if (i2v) selectModel(i2v);
            }
        } else {
            state.endFrame = { url, thumbnail: thumb, name: file.name };
        }
        syncUI();
        schedulePersist();
    }

    startInput.onchange = (e) => { handleFrameUpload(e.target.files?.[0], 'start'); startInput.value = ''; };
    endInput.onchange = (e) => { handleFrameUpload(e.target.files?.[0], 'end'); endInput.value = ''; };

    function renderFrameTray() {
        if (!state.startFrame && !state.endFrame) {
            frameTray.classList.add('hidden');
            frameTray.classList.remove('flex');
            return;
        }
        frameTray.classList.remove('hidden');
        frameTray.classList.add('flex');
        frameTray.innerHTML = '';
        [['Start', state.startFrame, () => { state.startFrame = null; }], ['End', state.endFrame, () => { state.endFrame = null; }]].forEach(([lbl, f, clearFn]) => {
            if (!f) return;
            const chip = document.createElement('div');
            chip.className = 'flex items-center gap-2 pr-2 rounded-xl bg-white/5 border border-white/10 overflow-hidden';
            chip.innerHTML = `<img src="${escapeHtml(f.thumbnail || f.url)}" class="w-10 h-10 object-cover"><span class="text-[10px] font-bold text-white/80">${lbl} Frame</span><button type="button" class="rm text-white/40 hover:text-red-300 text-xs font-black">✕</button>`;
            chip.querySelector('.rm').onclick = () => { clearFn(); syncUI(); schedulePersist(); };
            frameTray.appendChild(chip);
        });
    }

    function syncUI() {
        const m = getSelectedModelObj();
        const pMeta = getProviderMeta(state.provider);
        modelBtn.querySelector('#v-prov-badge').textContent = pMeta.badge;
        modelBtn.querySelector('#v-prov-badge').style.background = pMeta.color;
        modelBtn.querySelector('#v-model-label').textContent = m?.name || state.modelName;
        modelBtn.querySelector('#v-mode-badge').textContent = (m?.mode || state.mode).toUpperCase();

        const ars = m?.aspectRatios?.length ? m.aspectRatios : ['16:9', '9:16', '1:1'];
        arSelect.innerHTML = ars.map((a) => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join('');
        arSelect.value = ars.includes(state.aspectRatio) ? state.aspectRatio : ars[0];

        const durs = m?.durations || [];
        durSelect.classList.toggle('hidden', durs.length === 0);
        if (durs.length) {
            durSelect.innerHTML = durs.map((d) => `<option value="${d}">${d}s</option>`).join('');
            durSelect.value = String(durs.includes(Number(state.duration)) ? state.duration : durs[0]);
        }

        const resList = m?.resolutions || [];
        resSelect.classList.toggle('hidden', resList.length === 0);
        if (resList.length) {
            resSelect.innerHTML = resList.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');
            resSelect.value = resList.includes(state.resolution) ? state.resolution : resList[0];
        }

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
        });
        const costTag = est.totalCost > 0 ? ` · ${est.label}` : (state.provider === 'local' ? ' · Free' : '');
        generateBtn.textContent = `${active > 0 ? '+ Queue Video' : 'Generate Video'} ✨${costTag}`;
    }

    // Model Picker Popover
    modelBtn.onclick = (e) => {
        e.stopPropagation();
        if (activePopover === 'model') { closePopover(); return; }
        activePopover = 'model';
        const providers = getAllProviders().filter((p) => !p.isCustom);
        popover.innerHTML = `
            <div class="flex flex-col gap-2.5 max-h-[60vh]">
                <div class="flex items-center gap-2">
                    <input id="vmp-search" type="text" placeholder="Search video models (HappyWan, Seedance, Kling, Wan, Veo)..." value="${escapeHtml(state.pickerSearch)}" class="flex-1 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-primary/60">
                    <button id="vmp-sync" type="button" class="px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-primary">↻ Sync</button>
                </div>
                <div class="flex items-center gap-1 overflow-x-auto no-scrollbar">
                    <button type="button" data-p="all" class="vmp-tab px-2.5 py-1 rounded-lg text-[11px] font-bold">All</button>
                    ${providers.map((p) => `<button type="button" data-p="${escapeHtml(p.id)}" class="vmp-tab px-2.5 py-1 rounded-lg text-[11px] font-bold">${escapeHtml(p.name)}</button>`).join('')}
                </div>
                <div id="vmp-list" class="overflow-y-auto custom-scrollbar flex flex-col gap-1 max-h-[40vh]"></div>
            </div>
        `;
        if (window.innerWidth < 768) {
            popover.style.width = '';
            popover.style.left = '';
            popover.style.bottom = '';
            popover.className = 'fixed inset-x-0 bottom-0 z-[90] bg-[#101018]/98 backdrop-blur-2xl rounded-t-3xl border-t border-white/15 shadow-4xl p-4 pb-safe max-h-[82dvh] overflow-y-auto';
            popoverBackdrop.classList.remove('hidden');
        } else {
            popoverBackdrop.classList.add('hidden');
            popover.className = 'fixed z-[90] glass rounded-2xl border border-white/15 shadow-4xl p-3';
            const rect = modelBtn.getBoundingClientRect();
            const maxW = Math.min(480, window.innerWidth - 24);
            popover.style.width = `${maxW}px`;
            popover.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - maxW - 12))}px`;
            popover.style.bottom = `${window.innerHeight - rect.top + 10}px`;
            popover.classList.remove('hidden');
        }

        const renderList = () => {
            const favs = getFavoriteModelKeys();
            const q = state.pickerSearch.trim().toLowerCase();
            let list = getUnifiedVideoModels({ providerFilter: state.pickerProviderTab });
            if (q) list = list.filter((m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || m.providerName.toLowerCase().includes(q));
            list.sort((a, b) => (favs.has(b.key) ? 1 : 0) - (favs.has(a.key) ? 1 : 0));

            const el = popover.querySelector('#vmp-list');
            el.innerHTML = '';
            list.slice(0, 120).forEach((m) => {
                const pMeta = getProviderMeta(m.provider);
                const isSel = m.provider === state.provider && m.id === state.model;
                const isFav = favs.has(m.key);
                const row = document.createElement('div');
                row.className = `flex items-center justify-between px-3 py-2 rounded-xl cursor-pointer border ${isSel ? 'bg-primary/15 border-primary/40' : 'bg-white/[0.02] hover:bg-white/[0.07] border-transparent'}`;
                row.innerHTML = `
                    <div class="flex items-center gap-2 min-w-0">
                        <span class="px-1.5 py-0.5 rounded text-[9px] font-black text-black" style="background:${pMeta.color}">${escapeHtml(pMeta.badge)}</span>
                        <div class="min-w-0">
                            <div class="flex items-center gap-1.5"><span class="text-xs font-bold text-white truncate">${escapeHtml(m.name)}</span><span class="text-[9px] px-1 rounded bg-white/10 text-white/60 uppercase">${escapeHtml(m.mode)}</span></div>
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
                b.className = `vmp-tab px-2.5 py-1 rounded-lg text-[11px] font-bold ${b.dataset.p === state.pickerProviderTab ? 'bg-white/15 text-white' : 'bg-white/5 text-white/55'}`;
            });
        };
        popover.querySelectorAll('.vmp-tab').forEach((b) => {
            b.onclick = () => { state.pickerProviderTab = b.dataset.p; syncTabs(); renderList(); };
        });
        popover.querySelector('#vmp-search').oninput = (ev) => { state.pickerSearch = ev.target.value; renderList(); };
        popover.querySelector('#vmp-sync').onclick = async (ev) => {
            const target = state.pickerProviderTab !== 'all' ? state.pickerProviderTab : state.provider;
            if (!['wavespeed', 'siray'].includes(target)) { alert('Choose WaveSpeedAI or Siray.ai tab to sync models.'); return; }
            ev.target.textContent = '...';
            try { await syncModelsForProvider(target); renderList(); } catch (err) { alert(err.message); }
            ev.target.textContent = '↻ Sync';
        };
        syncTabs();
        renderList();
    };

    function triggerGenerate(override = null) {
        const m = getSelectedModelObj();
        const provider = override?.provider || state.provider;
        if (provider !== 'local' && !getProviderMeta(provider).hasKey) {
            document.body.appendChild(SettingsModal(null, 'api'));
            return;
        }
        const prompt = (override ? override.prompt : state.prompt).trim();
        const startUrl = override?.image_url || state.startFrame?.url;
        if (!prompt && !startUrl) { textarea.focus(); return; }

        videoQueue.enqueueBatch({
            provider,
            providerName: getProviderMeta(provider).name,
            model: override?.model || state.model,
            modelName: override?.modelName || m?.name || state.modelName,
            mode: startUrl ? 'i2v' : (m?.mode || 't2v'),
            prompt,
            aspect_ratio: override?.aspectRatio || state.aspectRatio,
            duration: override?.duration || state.duration,
            resolution: override?.resolution || state.resolution,
            enable_safety_checker: Boolean(state.enableSafetyChecker),
            image_url: startUrl || undefined,
            last_image: state.endFrame?.url || undefined,
        }, 1);
    }

    function renderGallery() {
        const q = state.searchQuery.trim().toLowerCase();
        const filtered = galleryItems.filter((it) => {
            if (state.onlyFavorites && !it.favorite) return false;
            if (q && !`${it.prompt} ${it.modelName} ${it.providerName}`.toLowerCase().includes(q)) return false;
            return true;
        });

        const running = queueJobs.filter((j) => j.status === 'running').length;
        const queued = queueJobs.filter((j) => j.status === 'queued').length;
        const failed = queueJobs.filter((j) => j.status === 'failed').length;

        toolbar.querySelector('#vgal-count').textContent = String(filtered.length);
        const qb = toolbar.querySelector('#vgal-queue-badge');
        qb.classList.toggle('hidden', running + queued === 0);
        qb.classList.toggle('flex', running + queued > 0);
        toolbar.querySelector('#vgal-queue-label').textContent = queued > 0 ? `${running} running · ${queued} queued` : `${running} rendering`;
        toolbar.querySelector('#vgal-clear-failed').classList.toggle('hidden', failed === 0);

        const hasAny = queueJobs.length > 0 || filtered.length > 0;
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

        filtered.forEach((item, idx) => {
            const pMeta = getProviderMeta(item.provider);
            const src = item.fileUrl || item.url;
            const el = document.createElement('div');
            el.className = 'group relative aspect-video rounded-2xl overflow-hidden bg-black border border-white/10 hover:border-primary/50 cursor-pointer';
            el.innerHTML = `
                <video src="${escapeHtml(src)}" muted loop playsinline class="w-full h-full object-cover"></video>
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
            el.querySelector('.vdl').onclick = (e) => { e.stopPropagation(); downloadImage(src, `dreamfield-video-${item.id}.mp4`); };
            el.querySelector('.vdel').onclick = async (e) => { e.stopPropagation(); await deleteGalleryItem(item.id); galleryItems = galleryItems.filter((g) => g.id !== item.id); renderGallery(); };
            el.onclick = () => openGalleryLightbox({
                items: filtered,
                initialIndex: idx,
                onReuseAll: (it) => { state.prompt = it.prompt || ''; textarea.value = state.prompt; syncUI(); },
                onReusePromptOnly: (it) => { state.prompt = it.prompt || ''; textarea.value = state.prompt; },
                onRegenerateVariant: (it) => triggerGenerate(it),
                onToggleFavorite: async (it) => { await updateGalleryItem(it.id, { favorite: it.favorite }); renderGallery(); },
                onDelete: async (it) => { await deleteGalleryItem(it.id); galleryItems = galleryItems.filter((g) => g.id !== it.id); renderGallery(); },
            });
            galleryGrid.appendChild(el);
        });
    }

    toolbar.querySelector('#vgal-search').oninput = (e) => { state.searchQuery = e.target.value; renderGallery(); };
    toolbar.querySelector('#vgal-fav').onclick = (e) => { state.onlyFavorites = !state.onlyFavorites; e.currentTarget.classList.toggle('text-amber-300', state.onlyFavorites); renderGallery(); };
    toolbar.querySelector('#vgal-clear-failed').onclick = () => videoQueue.clearFailed();

    // Update estimated cost live when duration or resolution changes
    durSelect.onchange = (e) => { state.duration = Number(e.target.value); syncUI(); schedulePersist(); };
    resSelect.onchange = (e) => { state.resolution = e.target.value; syncUI(); schedulePersist(); };

    // Receive 1-click "🎬 Animate in Video Studio" handoff from Image Gallery / Lightbox
    const applyAnimatePayload = (payload) => {
        if (!payload?.url) return;
        state.startFrame = {
            url: payload.url,
            thumbnail: payload.thumbnail || payload.url,
            name: payload.name || 'Image Frame',
        };
        if (payload.prompt && !state.prompt.trim()) {
            state.prompt = payload.prompt;
            textarea.value = state.prompt;
        } else if (payload.prompt) {
            state.prompt = payload.prompt;
            textarea.value = state.prompt;
        }
        const cur = getSelectedModelObj();
        if (cur?.mode === 't2v') {
            const i2v = getUnifiedVideoModels({ providerFilter: state.provider }).find((m) => m.mode === 'i2v')
                || getUnifiedVideoModels().find((m) => m.mode === 'i2v');
            if (i2v) selectModel(i2v);
        }
        syncUI();
        schedulePersist();
        setTimeout(() => textarea.focus(), 60);
    };

    window.addEventListener('dreamfield:animate-image', (e) => {
        if (e.detail) {
            consumePendingAnimatePayload(); // clear pending so it isn't applied twice
            applyAnimatePayload(e.detail);
        }
    });

    videoQueue.onItemSaved = (item) => { galleryItems.unshift(item); renderGallery(); };
    videoQueue.subscribe((jobs) => { queueJobs = jobs; syncUI(); renderGallery(); });

    const pending = consumePendingAnimatePayload();
    if (pending) applyAnimatePayload(pending);
    else syncUI();

    listGalleryItems('video').then((items) => { galleryItems = items; renderGallery(); });

    return container;
}
