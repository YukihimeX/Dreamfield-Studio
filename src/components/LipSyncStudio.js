import {
    getProviderMeta,
    getUnifiedLipSyncModels,
    getUnifiedVoiceModels,
    getVoiceAndLipSyncProviders,
    uploadFileForProvider,
    syncModelsForProvider,
    generateLipSyncUnified,
    generateVoiceAudioUnified,
} from '../lib/providers/index.js';
import { muapi } from '../lib/muapi.js';
import { estimateGenerationCost, getProviderBalanceDisplay, formatUsd, recordEstimatedSpend } from '../lib/balanceAndCost.js';
import { SettingsModal } from './SettingsModal.js';
import { t } from '../lib/i18n.js';
import { savePendingJob, removePendingJob, getPendingJobs } from '../lib/pendingJobs.js';

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Dreamfield-Studio Lip Sync & Voice/Audio Studio:
 * - Tab 1: Lip Sync (Portrait Image + Audio → Video, or Video + Audio → Video)
 * - Tab 2: Voice & Audio Services (Higgsfield-style Audio Studio: TTS, Voice Clone, SFX, Music)
 * Dynamically shows every API provider that exposes Voice / Audio or Lip Sync services
 * (Muapi.ai, WaveSpeedAI, and any synced Siray / Custom APIs with audio/voice models),
 * with 1-click "Send Audio to Lip Sync →" handoff, live balance, and cost readout below Generate.
 */
export function LipSyncStudio() {
    const container = document.createElement('div');
    container.className = 'w-full h-full flex flex-col bg-app-bg relative overflow-hidden';

    const state = {
        section: 'lipsync', // 'lipsync' | 'voice'
        providerFilter: 'all',
        // Lip Sync state
        lipSyncInputMode: 'image', // 'image' | 'video'
        lipSyncProvider: 'muapi',
        lipSyncModelId: '',
        lipSyncResolution: '480p',
        uploadedImageUrl: '',
        uploadedImageName: '',
        uploadedVideoUrl: '',
        uploadedVideoName: '',
        uploadedAudioUrl: '',
        uploadedAudioName: '',
        lipSyncPrompt: '',
        // Voice & Audio state
        voiceProvider: 'muapi',
        voiceModelId: '',
        voiceText: '',
        voiceId: '',
        voiceSpeed: 1.0,
        voiceEmotion: 'neutral',
        voiceDuration: 10,
        voiceCloneAudioUrl: '',
        voiceCloneAudioName: '',
        // Busy flags & results
        generating: false,
        latestResult: null, // { type: 'video'|'audio', url, modelName, providerName, prompt, timestamp }
    };

    const history = [];
    try {
        const saved = JSON.parse(localStorage.getItem('lipsync_history') || '[]');
        if (Array.isArray(saved)) saved.forEach((e) => history.push(e));
    } catch (_) { /* ignore */ }

    const saveHistory = () => {
        try {
            localStorage.setItem('lipsync_history', JSON.stringify(history.slice(0, 40)));
        } catch (_) { /* ignore */ }
    };

    const getFilteredLipSyncModels = () => {
        const all = getUnifiedLipSyncModels({ providerFilter: state.providerFilter });
        const byCat = all.filter((m) => (m.category || 'image') === state.lipSyncInputMode);
        return byCat.length ? byCat : all;
    };

    const getSelectedLipSyncModel = () => {
        const list = getFilteredLipSyncModels();
        return list.find((m) => m.provider === state.lipSyncProvider && m.id === state.lipSyncModelId)
            || list[0]
            || null;
    };

    const getFilteredVoiceModels = () => {
        return getUnifiedVoiceModels({ providerFilter: state.providerFilter });
    };

    const getSelectedVoiceModel = () => {
        const list = getFilteredVoiceModels();
        return list.find((m) => m.provider === state.voiceProvider && m.id === state.voiceModelId)
            || list[0]
            || null;
    };

    // Initialize defaults
    const initLs = getSelectedLipSyncModel();
    if (initLs) {
        state.lipSyncProvider = initLs.provider;
        state.lipSyncModelId = initLs.id;
        state.lipSyncResolution = initLs.defaultResolution || initLs.resolutions?.[0] || '480p';
    }
    const initVoice = getSelectedVoiceModel();
    if (initVoice) {
        state.voiceProvider = initVoice.provider;
        state.voiceModelId = initVoice.id;
    }

    // ── Top Section & API Provider Bar ────────────────────────────────────────
    const topBar = document.createElement('div');
    topBar.className = 'w-full px-4 md:px-6 py-2.5 border-b border-white/10 bg-[#09090e]/90 backdrop-blur-xl flex flex-wrap items-center justify-between gap-3 shrink-0 z-20';
    container.appendChild(topBar);

    // ── Main Content Layout (Workspace + Recent Output & History) ─────────────
    const mainScroll = document.createElement('div');
    mainScroll.className = 'flex-1 overflow-y-auto custom-scrollbar px-4 md:px-6 py-6';
    container.appendChild(mainScroll);

    const workspace = document.createElement('div');
    workspace.className = 'w-full max-w-5xl mx-auto flex flex-col gap-6';
    mainScroll.appendChild(workspace);

    // Hidden file inputs
    const imgInput = document.createElement('input');
    imgInput.type = 'file';
    imgInput.accept = 'image/*';
    imgInput.className = 'hidden';

    const vidInput = document.createElement('input');
    vidInput.type = 'file';
    vidInput.accept = 'video/*';
    vidInput.className = 'hidden';

    const audInput = document.createElement('input');
    audInput.type = 'file';
    audInput.accept = 'audio/*';
    audInput.className = 'hidden';

    const cloneAudInput = document.createElement('input');
    cloneAudInput.type = 'file';
    cloneAudInput.accept = 'audio/*';
    cloneAudInput.className = 'hidden';

    container.appendChild(imgInput);
    container.appendChild(vidInput);
    container.appendChild(audInput);
    container.appendChild(cloneAudInput);

    async function uploadForActiveProvider(file, providerId) {
        const meta = getProviderMeta(providerId);
        if (!meta.hasKey) {
            document.body.appendChild(SettingsModal(() => renderAll(), 'api'));
            throw new Error(`Add your ${meta.name} API key in Settings first.`);
        }
        return uploadFileForProvider(providerId, file);
    }

    imgInput.onchange = async (e) => {
        const file = e.target.files?.[0];
        imgInput.value = '';
        if (!file) return;
        const m = getSelectedLipSyncModel();
        try {
            state.uploadedImageName = 'Uploading...';
            renderWorkspace();
            state.uploadedImageUrl = await uploadForActiveProvider(file, m?.provider || 'muapi');
            state.uploadedImageName = file.name;
        } catch (err) {
            state.uploadedImageName = '';
            alert(`Image upload failed: ${err.message}`);
        }
        renderWorkspace();
    };

    vidInput.onchange = async (e) => {
        const file = e.target.files?.[0];
        vidInput.value = '';
        if (!file) return;
        const m = getSelectedLipSyncModel();
        try {
            state.uploadedVideoName = 'Uploading...';
            renderWorkspace();
            state.uploadedVideoUrl = await uploadForActiveProvider(file, m?.provider || 'muapi');
            state.uploadedVideoName = file.name;
        } catch (err) {
            state.uploadedVideoName = '';
            alert(`Video upload failed: ${err.message}`);
        }
        renderWorkspace();
    };

    audInput.onchange = async (e) => {
        const file = e.target.files?.[0];
        audInput.value = '';
        if (!file) return;
        const m = getSelectedLipSyncModel();
        try {
            state.uploadedAudioName = 'Uploading...';
            renderWorkspace();
            state.uploadedAudioUrl = await uploadForActiveProvider(file, m?.provider || 'muapi');
            state.uploadedAudioName = file.name;
        } catch (err) {
            state.uploadedAudioName = '';
            alert(`Audio upload failed: ${err.message}`);
        }
        renderWorkspace();
    };

    cloneAudInput.onchange = async (e) => {
        const file = e.target.files?.[0];
        cloneAudInput.value = '';
        if (!file) return;
        const m = getSelectedVoiceModel();
        try {
            state.voiceCloneAudioName = 'Uploading...';
            renderWorkspace();
            state.voiceCloneAudioUrl = await uploadForActiveProvider(file, m?.provider || 'muapi');
            state.voiceCloneAudioName = file.name;
        } catch (err) {
            state.voiceCloneAudioName = '';
            alert(`Reference audio upload failed: ${err.message}`);
        }
        renderWorkspace();
    };

    function renderTopBar() {
        const capableProviders = getVoiceAndLipSyncProviders().filter((p) =>
            state.section === 'voice' ? p.hasVoice : p.hasLipSync
        );
        if (state.providerFilter !== 'all' && !capableProviders.some((p) => p.id === state.providerFilter)) {
            state.providerFilter = 'all';
        }

        const activeProvider = state.section === 'voice'
            ? (getSelectedVoiceModel()?.provider || 'muapi')
            : (getSelectedLipSyncModel()?.provider || 'muapi');
        const activeMeta = getProviderMeta(activeProvider);
        const bal = getProviderBalanceDisplay(activeProvider);

        topBar.innerHTML = `
            <div class="flex items-center gap-2 flex-wrap">
                <div class="flex items-center bg-white/5 border border-white/10 rounded-xl p-0.5">
                    <button type="button" data-sec="lipsync" class="ls-sec-btn px-3.5 py-1.5 rounded-lg text-xs font-black transition-all ${state.section === 'lipsync' ? 'bg-primary text-black' : 'text-white/65 hover:text-white'}">
                        🎙 Lip Sync
                    </button>
                    <button type="button" data-sec="voice" class="ls-sec-btn px-3.5 py-1.5 rounded-lg text-xs font-black transition-all ${state.section === 'voice' ? 'bg-primary text-black' : 'text-white/65 hover:text-white'}">
                        🔊 Voice & Audio
                    </button>
                </div>

                <!-- Dynamic APIs that have Voice / Lip Sync Services -->
                <div class="flex items-center gap-1 overflow-x-auto no-scrollbar">
                    <button type="button" data-prov="all" class="ls-prov-btn px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${state.providerFilter === 'all' ? 'bg-white/15 text-white' : 'bg-white/5 text-white/55 hover:text-white'}">
                        All APIs (${capableProviders.length})
                    </button>
                    ${capableProviders.map((p) => `
                        <button type="button" data-prov="${escapeHtml(p.id)}" class="ls-prov-btn px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap transition-all ${state.providerFilter === p.id ? 'bg-white/15 text-white border border-white/20' : 'bg-white/5 text-white/60 hover:text-white border border-transparent'}">
                            <span class="w-1.5 h-1.5 rounded-full" style="background:${p.hasKey ? p.color : '#52525b'}"></span>
                            <span>${escapeHtml(p.name)}</span>
                            <span class="text-[9px] text-white/40">${state.section === 'voice' ? p.voiceCount : p.lipSyncCount}</span>
                        </button>
                    `).join('')}
                </div>
            </div>

            <div class="flex items-center gap-2">
                <button id="ls-sync-btn" type="button" class="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-primary transition-all" title="Sync latest live Voice & Lip Sync models from providers">
                    ↻ Sync Models
                </button>
                <span class="px-2.5 py-1.5 rounded-xl border border-emerald-400/25 bg-emerald-500/10 text-[11px] font-bold text-emerald-300">
                    💰 ${escapeHtml(activeMeta.badge)}: ${escapeHtml(bal.label)}
                </span>
            </div>
        `;

        topBar.querySelectorAll('.ls-sec-btn').forEach((btn) => {
            btn.onclick = () => {
                state.section = btn.dataset.sec;
                renderAll();
            };
        });
        topBar.querySelectorAll('.ls-prov-btn').forEach((btn) => {
            btn.onclick = () => {
                state.providerFilter = btn.dataset.prov;
                if (state.section === 'voice') {
                    const first = getFilteredVoiceModels()[0];
                    if (first) { state.voiceProvider = first.provider; state.voiceModelId = first.id; }
                } else {
                    const first = getFilteredLipSyncModels()[0];
                    if (first) { state.lipSyncProvider = first.provider; state.lipSyncModelId = first.id; }
                }
                renderAll();
            };
        });
        topBar.querySelector('#ls-sync-btn').onclick = async (e) => {
            const btn = e.currentTarget;
            const target = state.providerFilter !== 'all' ? state.providerFilter : activeProvider;
            btn.textContent = 'Syncing...';
            btn.disabled = true;
            try {
                const models = await syncModelsForProvider(target);
                btn.textContent = `✓ ${models.length}`;
                setTimeout(() => renderAll(), 900);
            } catch (err) {
                alert(err.message);
                btn.textContent = '↻ Sync Models';
                btn.disabled = false;
            }
        };
    }

    function renderWorkspace() {
        const isVoice = state.section === 'voice';
        const voiceModels = getFilteredVoiceModels();
        const selectedVoice = getSelectedVoiceModel();
        const lipSyncModels = getFilteredLipSyncModels();
        const selectedLipSync = getSelectedLipSyncModel();

        if (selectedLipSync) {
            state.lipSyncProvider = selectedLipSync.provider;
            state.lipSyncModelId = selectedLipSync.id;
            const resOpts = selectedLipSync.resolutions || [];
            if (resOpts.length && !resOpts.includes(state.lipSyncResolution)) {
                state.lipSyncResolution = selectedLipSync.defaultResolution || resOpts[0];
            }
        }
        if (selectedVoice) {
            state.voiceProvider = selectedVoice.provider;
            state.voiceModelId = selectedVoice.id;
        }

        const activeModel = isVoice ? selectedVoice : selectedLipSync;
        const activeProvider = activeModel?.provider || 'muapi';
        const pMeta = getProviderMeta(activeProvider);
        const est = estimateGenerationCost({
            provider: activeProvider,
            modelObj: activeModel,
            modelId: activeModel?.id || '',
            mediaType: isVoice ? 'voice' : 'lipsync',
            batchCount: 1,
        });
        const bal = getProviderBalanceDisplay(activeProvider);

        const voiceFields = selectedVoice?.inputFields || [];
        const needsCloneAudio = selectedVoice?.mode === 'voice-clone' || voiceFields.includes('audio_url');
        const supportsVoiceId = voiceFields.includes('voice_id') || selectedVoice?.mode === 'voice';
        const supportsEmotion = voiceFields.includes('emotion');
        const supportsDuration = voiceFields.includes('duration') || selectedVoice?.mode === 'audio';

        workspace.innerHTML = `
            <!-- Header Hero -->
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                    <h1 class="text-xl md:text-2xl font-black text-white tracking-tight flex items-center gap-2">
                        <span>${isVoice ? '🔊 Voice & Audio Studio' : `🎙 ${t('lipsync.title')}`}</span>
                        <span class="px-2 py-0.5 rounded-lg text-[10px] font-black text-black" style="background:${pMeta.color}">${escapeHtml(pMeta.name)}</span>
                    </h1>
                    <p class="text-xs text-white/50 mt-1">
                        ${isVoice
                            ? 'Generate expressive AI voiceovers, clone voices, sound effects & music across all configured APIs with Voice services — then send straight to Lip Sync.'
                            : 'Animate portraits or dub existing videos with synchronized lip movement across every API supporting Lip Sync.'}
                    </p>
                </div>
                ${!pMeta.hasKey ? `
                    <button id="ls-add-key-btn" type="button" class="px-3.5 py-2 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs font-bold hover:bg-amber-500/30 shrink-0">
                        🔑 Add ${escapeHtml(pMeta.name)} Key
                    </button>
                ` : ''}
            </div>

            <!-- Composer Card -->
            <div class="w-full bg-[#111119]/95 backdrop-blur-2xl border border-white/15 rounded-2xl md:rounded-3xl p-4 md:p-5 shadow-4xl flex flex-col gap-4">
                ${isVoice ? `
                    <!-- VOICE & AUDIO STUDIO CONTROLS -->
                    <div class="flex flex-col gap-2">
                        <div class="flex items-center justify-between">
                            <label class="text-[10px] font-black uppercase tracking-wider text-white/45">Voice / Audio Model (${voiceModels.length} available)</label>
                            ${selectedVoice?.description ? `<span class="text-[10px] text-white/40 truncate max-w-[60%]">${escapeHtml(selectedVoice.description)}</span>` : ''}
                        </div>
                        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-44 overflow-y-auto custom-scrollbar pr-1">
                            ${voiceModels.map((m) => {
                                const pm = getProviderMeta(m.provider);
                                const sel = m.provider === state.voiceProvider && m.id === state.voiceModelId;
                                return `
                                    <button type="button" data-vm-key="${escapeHtml(`${m.provider}::${m.id}`)}" class="ls-voice-card text-left p-2.5 rounded-xl border transition-all ${sel ? 'bg-primary/15 border-primary/50' : 'bg-white/[0.03] hover:bg-white/[0.07] border-white/10'}">
                                        <div class="flex items-center justify-between gap-1.5">
                                            <span class="px-1.5 py-0.5 rounded text-[9px] font-black text-black uppercase" style="background:${pm.color}">${escapeHtml(pm.badge)}</span>
                                            <span class="text-[9px] uppercase font-bold px-1.5 py-0.5 rounded bg-white/10 text-white/60">${escapeHtml(m.mode)}</span>
                                            ${typeof m.price === 'number' ? `<span class="text-[9px] font-mono text-emerald-400 ml-auto">${formatUsd(m.price)}</span>` : ''}
                                        </div>
                                        <div class="text-xs font-bold text-white truncate mt-1.5">${escapeHtml(m.name)}</div>
                                        <div class="text-[10px] text-white/40 truncate mt-0.5">${escapeHtml(m.description || m.id)}</div>
                                    </button>
                                `;
                            }).join('')}
                        </div>
                    </div>

                    <div class="flex flex-col gap-1.5">
                        <label class="text-[10px] font-black uppercase tracking-wider text-white/45">${selectedVoice?.mode === 'audio' ? 'Sound / Music Prompt' : 'Speech Script / Text to Speak'}</label>
                        <textarea id="ls-voice-text" rows="3" placeholder="${selectedVoice?.mode === 'audio' ? 'Describe sound effects, ambience, or music track...' : 'Type the dialogue or narration to synthesize into speech...'}" class="w-full bg-black/40 border border-white/10 focus:border-primary/50 rounded-2xl px-4 py-3 text-sm text-white placeholder:text-white/35 focus:outline-none resize-none">${escapeHtml(state.voiceText)}</textarea>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        ${supportsVoiceId ? `
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Voice ID / Preset (Optional)</label>
                                <input id="ls-voice-id" type="text" value="${escapeHtml(state.voiceId)}" placeholder="Default voice (or paste voice_id)" class="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-primary/50">
                            </div>
                        ` : ''}
                        <div class="flex flex-col gap-1">
                            <label class="text-[10px] font-bold uppercase text-white/45">Speed (${state.voiceSpeed}×)</label>
                            <input id="ls-voice-speed" type="range" min="0.5" max="2.0" step="0.1" value="${state.voiceSpeed}" class="w-full accent-primary cursor-pointer mt-2">
                        </div>
                        ${supportsEmotion ? `
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Emotion</label>
                                <select id="ls-voice-emotion" class="bg-[#14141e] border border-white/10 rounded-xl px-3 py-2 text-white">
                                    ${['neutral', 'happy', 'sad', 'angry', 'fearful', 'surprised', 'calm'].map((em) => `<option value="${em}" ${state.voiceEmotion === em ? 'selected' : ''}>${em}</option>`).join('')}
                                </select>
                            </div>
                        ` : ''}
                        ${supportsDuration ? `
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Duration (seconds)</label>
                                <input id="ls-voice-dur" type="number" min="2" max="60" value="${state.voiceDuration}" class="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-white">
                            </div>
                        ` : ''}
                        ${needsCloneAudio ? `
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Reference Voice Audio</label>
                                <button id="ls-clone-aud-btn" type="button" class="px-3 py-2 rounded-xl border text-left truncate font-bold ${state.voiceCloneAudioUrl ? 'bg-primary/15 border-primary/40 text-primary' : 'bg-white/5 border-white/10 text-white/70 hover:text-white'}">
                                    ${state.voiceCloneAudioName ? `🎵 ${escapeHtml(state.voiceCloneAudioName)}` : '+ Upload Reference Clip'}
                                </button>
                            </div>
                        ` : ''}
                    </div>
                ` : `
                    <!-- LIP SYNC CONTROLS -->
                    <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
                        <div class="flex items-center gap-2">
                            <span class="text-[10px] font-black uppercase tracking-wider text-white/45">${t('lipsync.input')}</span>
                            <button id="ls-mode-img" type="button" class="px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-all ${state.lipSyncInputMode === 'image' ? 'border-primary bg-primary/15 text-primary' : 'border-white/10 text-white/60 hover:text-white'}">${t('lipsync.portraitImage')}</button>
                            <button id="ls-mode-vid" type="button" class="px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-all ${state.lipSyncInputMode === 'video' ? 'border-primary bg-primary/15 text-primary' : 'border-white/10 text-white/60 hover:text-white'}">${t('lipsync.video')}</button>
                        </div>
                        <button id="ls-switch-to-voice" type="button" class="text-[11px] font-bold text-primary hover:underline">Need a voiceover? Generate in Voice & Audio →</button>
                    </div>

                    <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <!-- Source Visual (Portrait Image or Source Video) -->
                        <div class="p-3.5 rounded-2xl bg-white/[0.03] border border-white/10 flex items-center justify-between gap-3">
                            <div class="min-w-0">
                                <div class="text-[10px] font-bold uppercase text-white/45">${state.lipSyncInputMode === 'image' ? 'Portrait Image' : 'Source Video'}</div>
                                <div class="text-xs font-bold mt-0.5 truncate ${(state.lipSyncInputMode === 'image' ? state.uploadedImageUrl : state.uploadedVideoUrl) ? 'text-primary' : 'text-white/50'}">
                                    ${state.lipSyncInputMode === 'image'
                                        ? (state.uploadedImageName ? `✓ ${escapeHtml(state.uploadedImageName)}` : t('lipsync.noImage'))
                                        : (state.uploadedVideoName ? `✓ ${escapeHtml(state.uploadedVideoName)}` : t('lipsync.noVideo'))}
                                </div>
                            </div>
                            <div class="flex items-center gap-1.5 shrink-0">
                                ${state.lipSyncInputMode === 'image' && state.uploadedImageUrl ? `<img src="${escapeHtml(state.uploadedImageUrl)}" class="w-10 h-10 rounded-lg object-cover border border-white/15">` : ''}
                                <button id="ls-upload-visual" type="button" class="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white">
                                    ${(state.lipSyncInputMode === 'image' ? state.uploadedImageUrl : state.uploadedVideoUrl) ? 'Change' : '+ Upload'}
                                </button>
                            </div>
                        </div>

                        <!-- Driving Audio -->
                        <div class="p-3.5 rounded-2xl bg-white/[0.03] border border-white/10 flex items-center justify-between gap-3">
                            <div class="min-w-0">
                                <div class="text-[10px] font-bold uppercase text-white/45">Driving Audio</div>
                                <div class="text-xs font-bold mt-0.5 truncate ${state.uploadedAudioUrl ? 'text-primary' : 'text-white/50'}">
                                    ${state.uploadedAudioName ? `🎵 ${escapeHtml(state.uploadedAudioName)}` : t('lipsync.noAudio')}
                                </div>
                            </div>
                            <div class="flex items-center gap-1.5 shrink-0">
                                ${state.uploadedAudioUrl ? `<button id="ls-clear-audio" type="button" class="px-2 py-2 rounded-xl bg-white/5 hover:bg-red-500/20 text-xs text-white/60 hover:text-red-300">✕</button>` : ''}
                                <button id="ls-upload-audio" type="button" class="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white">
                                    ${state.uploadedAudioUrl ? 'Change' : '+ Audio'}
                                </button>
                            </div>
                        </div>
                    </div>

                    ${selectedLipSync?.hasPrompt ? `
                        <textarea id="ls-prompt-input" rows="2" placeholder="${t('lipsync.promptPlaceholder')}" class="w-full bg-black/40 border border-white/10 focus:border-primary/50 rounded-2xl px-4 py-2.5 text-sm text-white placeholder:text-white/35 focus:outline-none resize-none">${escapeHtml(state.lipSyncPrompt)}</textarea>
                    ` : ''}

                    <!-- Model + Resolution Selectors -->
                    <div class="flex flex-wrap items-center gap-2">
                        <select id="ls-model-select" class="bg-[#14141e] border border-white/10 rounded-xl px-3 py-2 text-xs font-bold text-white cursor-pointer max-w-xs">
                            ${lipSyncModels.map((m) => `
                                <option value="${escapeHtml(`${m.provider}::${m.id}`)}" ${m.provider === state.lipSyncProvider && m.id === state.lipSyncModelId ? 'selected' : ''}>
                                    [${escapeHtml(getProviderMeta(m.provider).badge)}] ${escapeHtml(m.name)}${typeof m.price === 'number' ? ` (${formatUsd(m.price)})` : ''}
                                </option>
                            `).join('')}
                        </select>
                        ${(selectedLipSync?.resolutions || []).length > 0 ? `
                            <select id="ls-res-select" class="bg-[#14141e] border border-white/10 rounded-xl px-3 py-2 text-xs font-bold text-white cursor-pointer">
                                ${selectedLipSync.resolutions.map((r) => `<option value="${escapeHtml(r)}" ${r === state.lipSyncResolution ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('')}
                            </select>
                        ` : ''}
                    </div>
                `}

                <!-- Action Bar with Generate Button + Cost & Balance Right Below -->
                <div class="flex items-center justify-between gap-3 pt-3 border-t border-white/10">
                    <span id="ls-status-msg" class="text-xs text-white/50 truncate"></span>
                    <div class="flex flex-col items-end gap-1 ml-auto">
                        <button id="ls-gen-btn" type="button" ${state.generating ? 'disabled' : ''} class="px-6 py-2.5 rounded-xl bg-primary text-black font-black text-xs md:text-sm hover:brightness-110 active:scale-95 transition-all shadow-lg shadow-cyan-500/20 disabled:opacity-50">
                            ${state.generating ? `◌ ${t('common.generating')}` : (isVoice ? 'Generate Voice / Audio ✨' : 'Generate Lip Sync ✨')}
                        </button>
                        <div class="flex items-center gap-1.5 text-[10px] font-mono">
                            <span class="font-bold text-white/80">Est. Cost: <span class="text-primary">${escapeHtml(est.label)}</span></span>
                            <span class="text-white/25">·</span>
                            <span class="${bal.ok ? 'text-emerald-300' : 'text-white/45'}">Bal: ${escapeHtml(bal.label)}</span>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Latest Output Preview -->
            ${state.latestResult ? `
                <div class="p-4 md:p-5 rounded-2xl bg-[#101018] border border-primary/30 flex flex-col gap-3 shadow-2xl">
                    <div class="flex items-center justify-between gap-2">
                        <div class="text-xs font-black text-white">
                            ${state.latestResult.type === 'audio' ? '🎵 Generated Voice / Audio' : '🎬 Generated Lip Sync Video'}
                            <span class="text-white/45 font-medium ml-2">${escapeHtml(state.latestResult.modelName || '')}</span>
                        </div>
                        <div class="flex items-center gap-2">
                            ${state.latestResult.type === 'audio' ? `
                                <button id="ls-send-audio" type="button" class="px-3 py-1.5 rounded-xl bg-purple-500/25 hover:bg-purple-500/40 border border-purple-400/40 text-purple-200 text-xs font-black">🎙 Use in Lip Sync →</button>
                            ` : ''}
                            <a href="${escapeHtml(state.latestResult.url)}" download target="_blank" rel="noreferrer" class="px-3 py-1.5 rounded-xl bg-primary text-black text-xs font-black">↓ Download</a>
                        </div>
                    </div>
                    ${state.latestResult.type === 'audio'
                        ? `<audio src="${escapeHtml(state.latestResult.url)}" controls autoplay class="w-full"></audio>`
                        : `<video src="${escapeHtml(state.latestResult.url)}" controls autoplay loop playsinline class="max-h-[50vh] rounded-2xl border border-white/10 mx-auto"></video>`
                    }
                </div>
            ` : ''}

            <!-- History Grid -->
            ${history.length > 0 ? `
                <div class="flex flex-col gap-2.5">
                    <div class="flex items-center justify-between">
                        <h3 class="text-xs font-black uppercase tracking-wider text-white/60">Recent Lip Sync & Voice Outputs (${history.length})</h3>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        ${history.slice(0, 18).map((entry, idx) => `
                            <div class="p-3 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col gap-2">
                                <div class="flex items-center justify-between gap-2 text-[10px]">
                                    <span class="font-bold text-white/80 truncate">${entry.type === 'audio' ? '🔊' : '🎬'} ${escapeHtml(entry.modelName || entry.model || 'Clip')}</span>
                                    <button type="button" data-del-h="${idx}" class="ls-h-del text-white/35 hover:text-red-300">🗑</button>
                                </div>
                                ${entry.type === 'audio'
                                    ? `<audio src="${escapeHtml(entry.url)}" controls class="w-full h-9"></audio>`
                                    : `<video src="${escapeHtml(entry.url)}" controls playsinline class="w-full aspect-video rounded-xl object-cover bg-black"></video>`
                                }
                                <div class="flex items-center justify-between gap-2">
                                    <span class="text-[10px] text-white/40 truncate">${escapeHtml(entry.prompt || '')}</span>
                                    ${entry.type === 'audio' ? `<button type="button" data-use-h="${idx}" class="ls-h-use px-2 py-1 rounded-lg bg-purple-500/20 text-purple-200 text-[10px] font-bold shrink-0">→ Lip Sync</button>` : ''}
                                </div>
                            </div>
                        `).join('')}
                    </div>
                </div>
            ` : ''}
        `;

        // Bind events
        workspace.querySelector('#ls-add-key-btn')?.addEventListener('click', () => {
            document.body.appendChild(SettingsModal(() => renderAll(), 'api'));
        });

        if (isVoice) {
            workspace.querySelectorAll('.ls-voice-card').forEach((btn) => {
                btn.onclick = () => {
                    const [prov, ...rest] = btn.dataset.vmKey.split('::');
                    state.voiceProvider = prov;
                    state.voiceModelId = rest.join('::');
                    renderAll();
                };
            });
            workspace.querySelector('#ls-voice-text')?.addEventListener('input', (e) => { state.voiceText = e.target.value; });
            workspace.querySelector('#ls-voice-id')?.addEventListener('input', (e) => { state.voiceId = e.target.value; });
            workspace.querySelector('#ls-voice-speed')?.addEventListener('input', (e) => { state.voiceSpeed = parseFloat(e.target.value) || 1.0; });
            workspace.querySelector('#ls-voice-emotion')?.addEventListener('change', (e) => { state.voiceEmotion = e.target.value; });
            workspace.querySelector('#ls-voice-dur')?.addEventListener('input', (e) => { state.voiceDuration = parseInt(e.target.value, 10) || 10; });
            workspace.querySelector('#ls-clone-aud-btn')?.addEventListener('click', () => cloneAudInput.click());
        } else {
            workspace.querySelector('#ls-mode-img')?.addEventListener('click', () => {
                state.lipSyncInputMode = 'image';
                const first = getFilteredLipSyncModels()[0];
                if (first) { state.lipSyncProvider = first.provider; state.lipSyncModelId = first.id; }
                renderAll();
            });
            workspace.querySelector('#ls-mode-vid')?.addEventListener('click', () => {
                state.lipSyncInputMode = 'video';
                const first = getFilteredLipSyncModels()[0];
                if (first) { state.lipSyncProvider = first.provider; state.lipSyncModelId = first.id; }
                renderAll();
            });
            workspace.querySelector('#ls-switch-to-voice')?.addEventListener('click', () => {
                state.section = 'voice';
                renderAll();
            });
            workspace.querySelector('#ls-upload-visual')?.addEventListener('click', () => {
                if (state.lipSyncInputMode === 'image') imgInput.click();
                else vidInput.click();
            });
            workspace.querySelector('#ls-upload-audio')?.addEventListener('click', () => audInput.click());
            workspace.querySelector('#ls-clear-audio')?.addEventListener('click', () => {
                state.uploadedAudioUrl = '';
                state.uploadedAudioName = '';
                renderWorkspace();
            });
            workspace.querySelector('#ls-prompt-input')?.addEventListener('input', (e) => { state.lipSyncPrompt = e.target.value; });
            workspace.querySelector('#ls-model-select')?.addEventListener('change', (e) => {
                const [prov, ...rest] = e.target.value.split('::');
                state.lipSyncProvider = prov;
                state.lipSyncModelId = rest.join('::');
                renderAll();
            });
            workspace.querySelector('#ls-res-select')?.addEventListener('change', (e) => {
                state.lipSyncResolution = e.target.value;
            });
        }

        workspace.querySelector('#ls-send-audio')?.addEventListener('click', () => {
            if (!state.latestResult?.url) return;
            state.uploadedAudioUrl = state.latestResult.url;
            state.uploadedAudioName = `${state.latestResult.modelName || 'Voice'}.mp3`;
            state.section = 'lipsync';
            renderAll();
        });

        workspace.querySelectorAll('.ls-h-del').forEach((btn) => {
            btn.onclick = () => {
                const idx = Number(btn.dataset.delH);
                history.splice(idx, 1);
                saveHistory();
                renderWorkspace();
            };
        });
        workspace.querySelectorAll('.ls-h-use').forEach((btn) => {
            btn.onclick = () => {
                const entry = history[Number(btn.dataset.useH)];
                if (!entry?.url) return;
                state.uploadedAudioUrl = entry.url;
                state.uploadedAudioName = `${entry.modelName || 'Voice'}.mp3`;
                state.section = 'lipsync';
                renderAll();
            };
        });

        workspace.querySelector('#ls-gen-btn')?.addEventListener('click', handleGenerate);
    }

    async function handleGenerate() {
        if (state.generating) return;
        const isVoice = state.section === 'voice';
        const model = isVoice ? getSelectedVoiceModel() : getSelectedLipSyncModel();
        if (!model) return;

        const pMeta = getProviderMeta(model.provider);
        if (!pMeta.hasKey) {
            document.body.appendChild(SettingsModal(() => renderAll(), 'api'));
            return;
        }

        if (isVoice) {
            if (!state.voiceText.trim() && !state.voiceCloneAudioUrl) {
                alert('Enter a script/prompt (or upload reference audio for voice cloning) first.');
                return;
            }
        } else {
            if (!state.uploadedAudioUrl) { alert(t('lipsync.noAudioAlert')); return; }
            if (state.lipSyncInputMode === 'image' && !state.uploadedImageUrl) { alert(t('lipsync.noImageAlert')); return; }
            if (state.lipSyncInputMode === 'video' && !state.uploadedVideoUrl) { alert(t('lipsync.noVideoAlert')); return; }
        }

        state.generating = true;
        renderWorkspace();
        const statusEl = workspace.querySelector('#ls-status-msg');
        if (statusEl) statusEl.textContent = `Submitting to ${pMeta.name}...`;

        let capturedRequestId = null;
        try {
            let res;
            if (isVoice) {
                res = await generateVoiceAudioUnified({
                    provider: model.provider,
                    model: model.id,
                    prompt: state.voiceText.trim(),
                    voice_id: state.voiceId.trim() || undefined,
                    speed: state.voiceSpeed,
                    emotion: state.voiceEmotion,
                    duration: state.voiceDuration,
                    audio_url: state.voiceCloneAudioUrl || undefined,
                });
            } else {
                const onRequestId = (rid) => {
                    capturedRequestId = rid;
                    if (model.provider === 'muapi') {
                        savePendingJob({
                            requestId: rid,
                            studioType: 'lipsync',
                            historyMeta: { prompt: state.lipSyncPrompt, model: model.id, modelName: model.name, type: 'video' },
                            maxAttempts: 900,
                            interval: 2000,
                            submittedAt: Date.now(),
                        });
                    }
                };
                res = await generateLipSyncUnified({
                    provider: model.provider,
                    model: model.id,
                    audio_url: state.uploadedAudioUrl,
                    image_url: state.lipSyncInputMode === 'image' ? state.uploadedImageUrl : undefined,
                    video_url: state.lipSyncInputMode === 'video' ? state.uploadedVideoUrl : undefined,
                    prompt: state.lipSyncPrompt.trim() || undefined,
                    resolution: state.lipSyncResolution,
                    seed: model.hasSeed ? -1 : undefined,
                    onRequestId,
                });
            }

            if (capturedRequestId) removePendingJob(capturedRequestId);
            if (!res?.url) throw new Error('API returned no output media URL.');

            const entry = {
                id: res.id || capturedRequestId || Date.now().toString(),
                type: isVoice ? 'audio' : 'video',
                url: res.url,
                provider: model.provider,
                providerName: pMeta.name,
                model: model.id,
                modelName: model.name,
                prompt: isVoice ? state.voiceText.trim() : state.lipSyncPrompt.trim(),
                timestamp: new Date().toISOString(),
            };
            state.latestResult = entry;
            history.unshift(entry);
            saveHistory();

            const est = estimateGenerationCost({
                provider: model.provider,
                modelObj: model,
                modelId: model.id,
                mediaType: isVoice ? 'voice' : 'lipsync',
            });
            if (est.totalCost > 0) recordEstimatedSpend(model.provider, est.totalCost);
        } catch (err) {
            if (capturedRequestId) removePendingJob(capturedRequestId);
            alert(`${isVoice ? 'Voice/Audio' : 'Lip Sync'} failed: ${err.message}`);
        } finally {
            state.generating = false;
            renderAll();
        }
    }

    function renderAll() {
        renderTopBar();
        renderWorkspace();
    }

    // Resume any pending Muapi lipsync jobs from before reload
    (async () => {
        const pending = getPendingJobs('lipsync');
        if (!pending.length) return;
        const apiKey = localStorage.getItem('muapi_key');
        if (!apiKey) return;
        pending.forEach(async (job) => {
            const elapsed = Math.floor((Date.now() - job.submittedAt) / job.interval);
            const left = Math.max(1, job.maxAttempts - elapsed);
            try {
                const result = await muapi.pollForResult(job.requestId, apiKey, left, job.interval);
                const url = result.outputs?.[0] || result.url || result.output?.url;
                if (url) {
                    history.unshift({ id: job.requestId, type: 'video', url, ...job.historyMeta, timestamp: new Date().toISOString() });
                    saveHistory();
                    renderWorkspace();
                }
            } catch (_) { /* ignore */ }
            finally { removePendingJob(job.requestId); }
        });
    })();

    window.addEventListener('dreamfield:providers-updated', () => renderAll());
    window.addEventListener('dreamfield:balances-updated', () => renderAll());

    renderAll();
    return container;
}
