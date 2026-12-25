import { LocalModelManager } from './LocalModelManager.js';
import { buildAccountSyncPanel } from './AccountModal.js';
import { getAccountConfig, getAccountSession, pushSettingsToAccount } from '../lib/accountAuth.js';
import { isLocalAIAvailable } from '../lib/localInferenceClient.js';
import { getThemePreference, setThemePreference, resolveEffectiveTheme } from '../lib/themeService.js';
import {
    getProviderApiKey,
    setProviderApiKey,
    getCustomProviders,
    saveCustomProvider,
    deleteCustomProvider,
    getQueueConcurrency,
    setQueueConcurrency,
    getDefaultSafetyChecker,
    setDefaultSafetyChecker,
    exportSettingsBackup,
    importSettingsBackup,
} from '../lib/providers/providerStore.js';
import { syncModelsForProvider } from '../lib/providers/index.js';
import { testCustomProvider, syncCustomProviderModels } from '../lib/providers/customApiClient.js';
import {
    isElectronStorageAvailable,
    isElectronCloudAvailable,
    getWebAutoDownload,
    setWebAutoDownload,
    getWebDirectoryName,
    pickWebDirectory,
    isCapacitorNative,
    isMobileDevice,
    getCustomLocalFolder,
    setCustomLocalFolder,
    getMergedAutoSave,
    setMergedAutoSave,
    getMergedLocalFolder,
    setMergedLocalFolder,
    getWebMergedDirectoryName,
    pickWebMergedDirectory,
} from '../lib/autoSaveService.js';
import {
    getMobileCloudConfig,
    saveMobileCloudConfig,
    startMobileGDriveOAuth,
    uploadMobileCloud,
    getMobileCorsProxy,
    setMobileCorsProxy,
} from '../lib/mobileCloudSync.js';
import { t } from '../lib/i18n.js';

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function SettingsModal(onClose, initialTab = 'api') {
    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center z-[120] p-0 sm:p-4';

    const modal = document.createElement('div');
    modal.className = 'bg-[#0e0e14] border-t sm:border border-white/10 rounded-t-3xl sm:rounded-2xl w-full max-w-3xl max-h-[92dvh] sm:max-h-[88vh] flex flex-col overflow-hidden shadow-4xl pb-safe';

    // ── Header ────────────────────────────────────────────────────────────────
    const header = document.createElement('div');
    header.className = 'flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 border-b border-white/10 shrink-0';
    header.innerHTML = `
        <div class="flex items-center gap-2.5">
            <h2 class="text-sm sm:text-base font-black text-white m-0">Dreamfield-Studio ${t('settings.title')}</h2>
            <span class="px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[10px] font-bold">Mobile v2.3.12</span>
        </div>
        <button id="settings-close-btn" type="button" class="w-8 h-8 rounded-lg bg-white/5 hover:bg-white/15 text-white/60 hover:text-white flex items-center justify-center">✕</button>
    `;
    modal.appendChild(header);

    // ── Tabs ──────────────────────────────────────────────────────────────────
    const TABS = [
        { id: 'api', label: `🔑 ${t('settings.providers')}` },
        { id: 'account', label: '👤 Account & Sync' },
        { id: 'appearance', label: '🎨 Appearance' },
        { id: 'storage', label: `📂 ${t('settings.storage')}` },
        { id: 'cloud', label: `☁ ${t('settings.cloud')}` },
        ...(isLocalAIAvailable() ? [{ id: 'local', label: `⚡ ${t('settings.localModels')}` }] : []),
    ];

    let activeTab = TABS.some((tb) => tb.id === initialTab) ? initialTab : 'api';

    const tabBar = document.createElement('div');
    tabBar.className = 'flex items-center gap-1 px-4 sm:px-6 pt-2.5 sm:pt-3 border-b border-white/10 shrink-0 overflow-x-auto no-scrollbar';
    const tabBtns = {};
    TABS.forEach(({ id, label }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = label;
        btn.className = 'px-3 sm:px-3.5 py-2 rounded-t-xl text-xs font-bold transition-all whitespace-nowrap';
        btn.onclick = () => switchTab(id);
        tabBtns[id] = btn;
        tabBar.appendChild(btn);
    });
    modal.appendChild(tabBar);

    const body = document.createElement('div');
    body.className = 'flex-1 overflow-y-auto custom-scrollbar p-4 sm:p-6 text-xs text-white';
    modal.appendChild(body);

    const close = () => {
        document.removeEventListener('keydown', onKeyDown);
        if (overlay.parentNode) overlay.remove();
        onClose?.();
    };
    const onKeyDown = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKeyDown);
    header.querySelector('#settings-close-btn').onclick = close;
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

    // =========================================================================
    // TAB 1: API PROVIDERS (Muapi, WaveSpeed, Siray, Unlimited Custom APIs)
    // =========================================================================
    let editingCustomId = null;

    function buildApiPanel() {
        const panel = document.createElement('div');
        panel.className = 'flex flex-col gap-6';

        const muapiKey = getProviderApiKey('muapi');
        const wsKey = getProviderApiKey('wavespeed');
        const sirayKey = getProviderApiKey('siray');
        const concurrency = getQueueConcurrency();
        const safetyDefault = getDefaultSafetyChecker();
        const customProviders = getCustomProviders();
        const editingProvider = editingCustomId ? customProviders.find((p) => p.id === editingCustomId) : null;

        panel.innerHTML = `
            <!-- Built-in Providers -->
            <div class="flex flex-col gap-3">
                <div class="flex items-center justify-between">
                    <h3 class="text-xs font-black uppercase tracking-wider text-white/80">Built-In Providers</h3>
                    <span class="text-[11px] text-white/40">Keys stay locally (or encrypted in your Account)</span>
                </div>

                <!-- Muapi.ai -->
                <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col gap-2">
                    <div class="flex items-center justify-between">
                        <div class="flex items-center gap-2">
                            <span class="px-1.5 py-0.5 rounded text-[9px] font-black text-black" style="background:#22d3ee">MU</span>
                            <span class="font-bold text-white">Muapi.ai</span>
                            <span class="text-[10px] ${muapiKey ? 'text-emerald-400' : 'text-white/35'}">${muapiKey ? '● Configured' : '○ Not set'}</span>
                        </div>
                        <div class="flex items-center gap-3">
                            <button id="sync-muapi" type="button" class="text-[11px] font-bold text-cyan-300 hover:underline">↻ Sync Live Models</button>
                            <a href="https://muapi.ai/access-keys" target="_blank" rel="noreferrer" class="text-[11px] text-primary hover:underline">Get key ↗</a>
                        </div>
                    </div>
                    <input id="key-muapi" type="password" value="${escapeHtml(muapiKey)}" placeholder="Paste Muapi access key..." class="w-full bg-black/40 border border-white/10 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-primary/60">
                </div>

                <!-- WaveSpeedAI -->
                <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col gap-2">
                    <div class="flex items-center justify-between">
                        <div class="flex items-center gap-2">
                            <span class="px-1.5 py-0.5 rounded text-[9px] font-black text-black" style="background:#f59e0b">WS</span>
                            <span class="font-bold text-white">WaveSpeedAI</span>
                            <span class="text-[10px] ${wsKey ? 'text-emerald-400' : 'text-white/35'}">${wsKey ? '● Configured' : '○ Not set'}</span>
                        </div>
                        <div class="flex items-center gap-3">
                            <button id="sync-wavespeed" type="button" class="text-[11px] font-bold text-amber-300 hover:underline">↻ Sync Live Models</button>
                            <a href="https://wavespeed.ai/accesskey" target="_blank" rel="noreferrer" class="text-[11px] text-primary hover:underline">Get key ↗</a>
                        </div>
                    </div>
                    <input id="key-wavespeed" type="password" value="${escapeHtml(wsKey)}" placeholder="Paste WaveSpeedAI API key..." class="w-full bg-black/40 border border-white/10 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-primary/60">
                </div>

                <!-- Siray.ai -->
                <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col gap-2">
                    <div class="flex items-center justify-between">
                        <div class="flex items-center gap-2">
                            <span class="px-1.5 py-0.5 rounded text-[9px] font-black text-black" style="background:#a855f7">SR</span>
                            <span class="font-bold text-white">Siray.ai</span>
                            <span class="text-[10px] ${sirayKey ? 'text-emerald-400' : 'text-white/35'}">${sirayKey ? '● Configured' : '○ Not set'}</span>
                        </div>
                        <div class="flex items-center gap-3">
                            <button id="sync-siray" type="button" class="text-[11px] font-bold text-purple-300 hover:underline">↻ Sync Live Models</button>
                            <a href="https://siray.ai/" target="_blank" rel="noreferrer" class="text-[11px] text-primary hover:underline">Get key ↗</a>
                        </div>
                    </div>
                    <input id="key-siray" type="password" value="${escapeHtml(sirayKey)}" placeholder="Paste Siray.ai API key..." class="w-full bg-black/40 border border-white/10 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-primary/60">
                </div>

                <!-- Queue Concurrency + Safety Checker Default + Save -->
                <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col gap-3">
                    <div class="flex flex-wrap items-center justify-between gap-4">
                        <div class="flex flex-col gap-1 flex-1 min-w-[200px]">
                            <div class="flex items-center justify-between">
                                <span class="font-bold text-white/85">Batch Queue Max Concurrency</span>
                                <span id="concurrency-val" class="text-primary font-black">${concurrency} parallel jobs</span>
                            </div>
                            <input id="concurrency-slider" type="range" min="1" max="8" step="1" value="${concurrency}" class="w-full accent-primary cursor-pointer">
                        </div>
                        <button id="save-builtin-keys" type="button" class="px-5 py-2.5 rounded-xl bg-primary text-black font-black hover:brightness-110 transition-all">Save Keys & Settings</button>
                    </div>
                    <label class="flex items-center justify-between pt-3 border-t border-white/10 cursor-pointer">
                        <div>
                            <div class="font-bold text-white">Enable Safety Checker (Default: Off)</div>
                            <div class="text-[10px] text-white/45">When off, sends <code class="text-white/70">enable_safety_checker: false</code> to supported providers (WaveSpeed, Muapi, Custom).</div>
                        </div>
                        <input id="default-safety-toggle" type="checkbox" ${safetyDefault ? 'checked' : ''} class="w-4 h-4 accent-primary cursor-pointer">
                    </label>
                    ${!isElectronStorageAvailable() ? `
                        <div class="flex flex-col gap-1.5 pt-3 border-t border-white/10">
                            <label class="text-[10px] font-bold uppercase tracking-wider text-white/50">Mobile / Browser CORS Proxy URL (Optional)</label>
                            <input id="mobile-cors-proxy" type="text" value="${escapeHtml(getMobileCorsProxy())}" placeholder="https://your-worker.workers.dev/?url=" class="w-full bg-black/40 border border-white/10 rounded-xl px-3.5 py-2 text-white font-mono text-[11px] focus:outline-none focus:border-primary/60">
                            <span class="text-[10px] text-white/40">Only needed if a custom API blocks browser CORS. Native Capacitor builds bypass CORS automatically.</span>
                        </div>
                    ` : ''}
                    <div class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/10">
                        <span class="text-[11px] text-white/45">Backup or transfer settings & custom APIs between PC, Mac, Linux & Mobile</span>
                        <div class="flex items-center gap-2">
                            <button id="export-backup-btn" type="button" class="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-white/80 font-bold text-[11px]">↓ Export JSON</button>
                            <button id="import-backup-btn" type="button" class="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-white/80 font-bold text-[11px]">↑ Import JSON</button>
                            <input id="import-backup-file" type="file" accept=".json,application/json" class="hidden">
                        </div>
                    </div>
                </div>
            </div>

            <!-- Custom OpenAI / Streamable HTTP API Providers -->
            <div class="flex flex-col gap-3 pt-4 border-t border-white/10">
                <div class="flex items-center justify-between">
                    <div>
                        <h3 class="text-xs font-black uppercase tracking-wider text-white/80">Custom API Providers (OpenAI / Streamable HTTP)</h3>
                        <p class="text-[11px] text-white/45 mt-0.5">Add any OpenAI-compatible Images API, Streamable HTTP SSE Chat endpoint (OpenRouter, Gemini proxy, NewAPI, OneAPI), or Async REST endpoint.</p>
                    </div>
                </div>

                <!-- Existing Custom Providers -->
                ${customProviders.length > 0 ? `
                    <div class="flex flex-col gap-2">
                        ${customProviders.map((cp) => `
                            <div class="p-3 rounded-xl bg-white/[0.04] border border-white/10 flex items-center justify-between gap-3">
                                <div class="min-w-0">
                                    <div class="flex items-center gap-2">
                                        <span class="px-1.5 py-0.5 rounded bg-emerald-400 text-black text-[9px] font-black uppercase">API</span>
                                        <span class="font-bold text-white truncate">${escapeHtml(cp.name)}</span>
                                        <span class="px-1.5 py-0.5 rounded bg-white/10 text-[10px] text-white/60">${escapeHtml(cp.protocol)}</span>
                                    </div>
                                    <div class="text-[10px] text-white/40 font-mono truncate mt-0.5">${escapeHtml(cp.baseUrl)} · ${cp.models?.length || 0} models</div>
                                </div>
                                <div class="flex items-center gap-1.5 shrink-0">
                                    <button type="button" data-sync-cp="${escapeHtml(cp.id)}" class="cp-sync-btn px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-primary font-bold text-[11px]">↻ Sync</button>
                                    <button type="button" data-edit-cp="${escapeHtml(cp.id)}" class="cp-edit-btn px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-white/80 font-bold text-[11px]">Edit</button>
                                    <button type="button" data-del-cp="${escapeHtml(cp.id)}" class="cp-del-btn px-2 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/35 text-red-300 font-bold text-[11px]">🗑</button>
                                </div>
                            </div>
                        `).join('')}
                    </div>
                ` : ''}

                <!-- Add / Edit Custom Provider Form -->
                <div class="p-4 rounded-2xl bg-black/40 border border-white/10 flex flex-col gap-3">
                    <div class="flex items-center justify-between flex-wrap gap-2">
                        <span class="font-black text-white">${editingProvider ? `Editing: ${escapeHtml(editingProvider.name)}` : '+ Add Custom API Provider'}</span>
                        <div class="flex items-center gap-1.5">
                            ${!editingProvider ? `
                                <button type="button" data-cp-preset="fal" class="cp-preset-btn px-2 py-1 rounded-lg bg-white/5 hover:bg-primary/20 border border-white/10 hover:border-primary/40 text-[10px] font-bold text-white/75 hover:text-primary transition-all">⚡ fal.ai Preset</button>
                                <button type="button" data-cp-preset="kinovi" class="cp-preset-btn px-2 py-1 rounded-lg bg-white/5 hover:bg-primary/20 border border-white/10 hover:border-primary/40 text-[10px] font-bold text-white/75 hover:text-primary transition-all">⚡ Kinovi Preset</button>
                            ` : `<button id="cp-cancel-edit" type="button" class="text-[11px] text-white/50 hover:text-white">Cancel edit</button>`}
                        </div>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div class="flex flex-col gap-1">
                            <label class="text-[10px] font-bold uppercase text-white/45">Provider Name</label>
                            <input id="cp-name" type="text" value="${escapeHtml(editingProvider?.name || '')}" placeholder="e.g. fal.ai, Kinovi, OpenAI, OpenRouter" class="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-primary/60">
                        </div>
                        <div class="flex flex-col gap-1">
                            <label class="text-[10px] font-bold uppercase text-white/45">Base URL</label>
                            <input id="cp-url" type="text" value="${escapeHtml(editingProvider?.baseUrl || '')}" placeholder="https://queue.fal.run or https://api.openai.com/v1" class="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-white font-mono focus:outline-none focus:border-primary/60">
                        </div>
                        <div class="flex flex-col gap-1">
                            <label class="text-[10px] font-bold uppercase text-white/45">API Key</label>
                            <input id="cp-key" type="password" value="${escapeHtml(editingProvider?.apiKey || '')}" placeholder="sk-... or FAL_KEY (optional for local proxies)" class="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-primary/60">
                        </div>
                        <div class="flex flex-col gap-1">
                            <label class="text-[10px] font-bold uppercase text-white/45">Protocol Mode</label>
                            <select id="cp-protocol" class="bg-[#14141e] border border-white/10 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-primary/60">
                                <option value="openai-images" ${(!editingProvider || editingProvider.protocol === 'openai-images') ? 'selected' : ''}>OpenAI Images API (/images/generations)</option>
                                <option value="openai-chat-stream" ${editingProvider?.protocol === 'openai-chat-stream' ? 'selected' : ''}>OpenAI Chat — Streamable HTTP / SSE (/chat/completions)</option>
                                <option value="async-poll" ${editingProvider?.protocol === 'async-poll' ? 'selected' : ''}>Async Submit + Poll REST (fal.ai / Kinovi / Queue)</option>
                            </select>
                        </div>
                        <div class="flex flex-col gap-1">
                            <label class="text-[10px] font-bold uppercase text-white/45">Auth Header</label>
                            <select id="cp-auth-type" class="bg-[#14141e] border border-white/10 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-primary/60">
                                <option value="bearer" ${(!editingProvider || editingProvider.authType === 'bearer') ? 'selected' : ''}>Authorization: Bearer &lt;key&gt;</option>
                                <option value="key" ${editingProvider?.authType === 'key' ? 'selected' : ''}>Authorization: Key &lt;key&gt; (fal.ai)</option>
                                <option value="x-api-key" ${editingProvider?.authType === 'x-api-key' ? 'selected' : ''}>x-api-key: &lt;key&gt;</option>
                                <option value="none" ${editingProvider?.authType === 'none' ? 'selected' : ''}>No Auth (Local Server)</option>
                            </select>
                        </div>
                        <div class="flex flex-col gap-1">
                            <label class="text-[10px] font-bold uppercase text-white/45">Custom Endpoint Path (Optional)</label>
                            <input id="cp-submit-path" type="text" value="${escapeHtml(editingProvider?.submitPath || '')}" placeholder="Default: /{model} for fal.ai/async-poll" class="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-white font-mono focus:outline-none focus:border-primary/60">
                        </div>
                        <div class="sm:col-span-2 flex flex-col gap-1">
                            <label class="text-[10px] font-bold uppercase text-white/45">Model IDs (comma-separated, or click Sync after saving)</label>
                            <input id="cp-models" type="text" value="${escapeHtml((editingProvider?.models || []).map((m) => m.id || m).join(', '))}" placeholder="e.g. fal-ai/flux/dev, fal-ai/kling-video/v2/master/text-to-video" class="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-white font-mono focus:outline-none focus:border-primary/60">
                        </div>
                    </div>
                    <div class="flex items-center justify-between gap-2 pt-1">
                        <span id="cp-status" class="text-[11px] text-white/50"></span>
                        <div class="flex items-center gap-2">
                            <button id="cp-test-btn" type="button" class="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold">Test /models</button>
                            <button id="cp-save-btn" type="button" class="px-4 py-2 rounded-xl bg-emerald-400 text-black font-black hover:brightness-110">${editingProvider ? 'Update Provider' : '+ Add Provider'}</button>
                        </div>
                    </div>
                </div>
            </div>
        `;

        // Handlers
        const concSlider = panel.querySelector('#concurrency-slider');
        const concVal = panel.querySelector('#concurrency-val');
        concSlider.oninput = (e) => { concVal.textContent = `${e.target.value} parallel jobs`; };

        const saveBuiltins = () => {
            setProviderApiKey('muapi', panel.querySelector('#key-muapi').value);
            setProviderApiKey('wavespeed', panel.querySelector('#key-wavespeed').value);
            setProviderApiKey('siray', panel.querySelector('#key-siray').value);
            setQueueConcurrency(concSlider.value);
            setDefaultSafetyChecker(Boolean(panel.querySelector('#default-safety-toggle')?.checked));
            const corsInput = panel.querySelector('#mobile-cors-proxy');
            if (corsInput) setMobileCorsProxy(corsInput.value);
        };

        panel.querySelector('#save-builtin-keys').onclick = (e) => {
            saveBuiltins();
            const session = getAccountSession();
            if (session && getAccountConfig().autoSync) {
                pushSettingsToAccount().catch(() => {});
            }
            e.target.textContent = '✓ Saved!';
            setTimeout(() => { e.target.textContent = 'Save Keys & Settings'; switchTab('api'); }, 900);
        };

        panel.querySelector('#export-backup-btn')?.addEventListener('click', () => {
            const includeKeys = confirm('Include your API keys in the exported backup JSON? Click Cancel to export without secret keys.');
            const json = exportSettingsBackup({ includeKeys });
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `dreamfield-studio-backup-${new Date().toISOString().slice(0, 10)}.json`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        });

        const importInput = panel.querySelector('#import-backup-file');
        panel.querySelector('#import-backup-btn')?.addEventListener('click', () => importInput?.click());
        importInput?.addEventListener('change', async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
                const text = await file.text();
                importSettingsBackup(text);
                alert('Backup imported successfully!');
                switchTab('api');
            } catch (err) {
                alert(`Import failed: ${err.message}`);
            }
            importInput.value = '';
        });

        const bindSync = (btnId, providerId) => {
            const btn = panel.querySelector(btnId);
            if (!btn) return;
            btn.onclick = async () => {
                saveBuiltins();
                btn.textContent = 'Syncing...';
                btn.disabled = true;
                try {
                    const models = await syncModelsForProvider(providerId);
                    btn.textContent = `✓ Synced ${models.length} models`;
                } catch (err) {
                    alert(err.message);
                    btn.textContent = '↻ Sync Live Models';
                } finally {
                    btn.disabled = false;
                }
            };
        };
        bindSync('#sync-muapi', 'muapi');
        bindSync('#sync-wavespeed', 'wavespeed');
        bindSync('#sync-siray', 'siray');

        const readCustomForm = () => {
            const rawModels = panel.querySelector('#cp-models').value
                .split(/[\n,]/)
                .map((s) => s.trim())
                .filter(Boolean)
                .map((id) => ({ id, name: id, mode: /edit|i2i/i.test(id) ? 'i2i' : 't2i' }));
            return {
                id: editingCustomId || undefined,
                name: panel.querySelector('#cp-name').value.trim() || 'Custom API',
                baseUrl: panel.querySelector('#cp-url').value.trim(),
                apiKey: panel.querySelector('#cp-key').value.trim(),
                protocol: panel.querySelector('#cp-protocol').value,
                authType: panel.querySelector('#cp-auth-type').value,
                submitPath: panel.querySelector('#cp-submit-path').value.trim(),
                models: rawModels,
            };
        };

        panel.querySelectorAll('.cp-preset-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const preset = btn.dataset.cpPreset;
                const presets = {
                    fal: {
                        name: 'fal.ai',
                        baseUrl: 'https://queue.fal.run',
                        protocol: 'async-poll',
                        authType: 'key',
                        submitPath: '',
                        status: '✓ Filled fal.ai preset — paste your fal.ai API Key, Save, then click ↻ Sync.',
                    },
                    kinovi: {
                        name: 'Kinovi',
                        baseUrl: 'https://kinovi.ai/api/v1',
                        protocol: 'async-poll',
                        authType: 'bearer',
                        submitPath: '',
                        status: '✓ Filled Kinovi preset — paste your Kinovi API Key, Save, then click ↻ Sync.',
                    },
                };
                const cfg = presets[preset];
                if (!cfg) return;
                panel.querySelector('#cp-name').value = cfg.name;
                panel.querySelector('#cp-url').value = cfg.baseUrl;
                panel.querySelector('#cp-protocol').value = cfg.protocol;
                panel.querySelector('#cp-auth-type').value = cfg.authType;
                panel.querySelector('#cp-submit-path').value = cfg.submitPath;
                const statusEl = panel.querySelector('#cp-status');
                if (statusEl) {
                    statusEl.textContent = cfg.status;
                    statusEl.className = 'text-[11px] text-emerald-400 font-bold';
                }
            });
        });

        panel.querySelector('#cp-cancel-edit')?.addEventListener('click', () => {
            editingCustomId = null;
            switchTab('api');
        });

        panel.querySelector('#cp-test-btn').onclick = async () => {
            const status = panel.querySelector('#cp-status');
            status.textContent = 'Testing connection...';
            status.className = 'text-[11px] text-white/60';
            try {
                const res = await testCustomProvider(readCustomForm());
                status.textContent = `✓ Connected (HTTP ${res.status}, ${res.modelCount} models found)`;
                status.className = 'text-[11px] text-emerald-400 font-bold';
            } catch (err) {
                status.textContent = `✗ ${err.message}`;
                status.className = 'text-[11px] text-red-400 font-bold';
            }
        };

        panel.querySelector('#cp-save-btn').onclick = () => {
            const draft = readCustomForm();
            if (!draft.baseUrl) {
                alert('Please enter a Base URL (e.g. https://api.openai.com/v1).');
                return;
            }
            saveCustomProvider(draft);
            editingCustomId = null;
            switchTab('api');
        };

        panel.querySelectorAll('.cp-edit-btn').forEach((btn) => {
            btn.onclick = () => { editingCustomId = btn.dataset.editCp; switchTab('api'); };
        });
        panel.querySelectorAll('.cp-del-btn').forEach((btn) => {
            btn.onclick = () => {
                deleteCustomProvider(btn.dataset.delCp);
                if (editingCustomId === btn.dataset.delCp) editingCustomId = null;
                switchTab('api');
            };
        });
        panel.querySelectorAll('.cp-sync-btn').forEach((btn) => {
            btn.onclick = async () => {
                const id = btn.dataset.syncCp;
                btn.textContent = '...';
                try {
                    const models = await syncCustomProviderModels(id);
                    alert(`Synced ${models.length} models.`);
                    switchTab('api');
                } catch (err) {
                    alert(`Sync failed: ${err.message}`);
                    btn.textContent = '↻ Sync';
                }
            };
        });

        return panel;
    }

    // =========================================================================
    // TAB 2: LOCAL AUTO-SAVE STORAGE
    // =========================================================================
    async function buildStoragePanel() {
        const panel = document.createElement('div');
        panel.className = 'flex flex-col gap-5';

        if (!isElectronStorageAvailable()) {
            const webAuto = getWebAutoDownload();
            const dirName = getWebDirectoryName();
            const customFolder = getCustomLocalFolder();
            const mergedAuto = getMergedAutoSave();
            const mergedFolder = getMergedLocalFolder();
            const mergedDirName = getWebMergedDirectoryName();
            const isMobile = isMobileDevice();
            const isCap = isCapacitorNative();
            const isMobilePwa = isMobile && !isCap;
            panel.innerHTML = `
                <div class="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-200 leading-relaxed">
                    ${isCap
                        ? `<strong>Mobile App Storage (Android / iOS):</strong> Choose a custom subfolder below to organize saved media, or use <strong>Cloud Sync</strong> (Google Drive / S3 / WebDAV) for cross-device backup.`
                        : `<strong>${isMobilePwa ? 'Mobile Browser / PWA Download Rule:' : 'Web Preview Mode:'}</strong> ${isMobilePwa
                            ? 'Android & iOS browsers block web apps/PWAs from writing to custom folders like <code>Pictures/</code> — all downloads always go to your phone’s default <code>Download</code> folder. Set a <strong>Filename Prefix</strong> below so your files are easy to filter in <code>Download</code>, or use <strong>Cloud Sync</strong> / the <strong>Desktop App</strong> for custom folders.'
                            : 'Full arbitrary PC folder auto-save + JSON sidecars runs natively in the <strong>Dreamfield-Studio desktop app (.exe / .dmg / AppImage)</strong>. In Chrome/Edge desktop you can pick local session folders below.'
                        }`
                    }
                </div>

                <!-- Custom Local Folder (Desktop/APK) or Filename Prefix (Mobile PWA) -->
                <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col gap-3">
                    <div>
                        <div class="font-bold text-white">📁 ${isMobilePwa ? 'Download Filename Prefix (saved inside Download/)' : 'Custom Local Folder'}</div>
                        <div id="custom-dir-status" class="text-[11px] text-emerald-300/90 mt-0.5 font-mono">${isMobilePwa ? `Saves to Download/ with prefix: ${escapeHtml(customFolder.split('/').filter(Boolean).pop() || 'Dreamfield')}-...` : `Active: ${escapeHtml(customFolder)}`}</div>
                    </div>
                    ${!isMobilePwa ? `
                        <div class="flex flex-wrap gap-1.5">
                            ${['Pictures/Dreamfield-Studio', 'Download/Dreamfield-Studio', 'Documents/Dreamfield-Studio'].map((preset) => `
                                <button type="button" data-folder-preset="${preset}" class="folder-preset-btn px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-all ${customFolder === preset ? 'bg-primary/20 border-primary/50 text-primary' : 'bg-white/5 border-white/10 text-white/75 hover:bg-white/10'}">${preset.split('/')[0]}</button>
                            `).join('')}
                        </div>
                    ` : ''}
                    <div class="flex items-center gap-2">
                        <input id="custom-dir-input" type="text" value="${escapeHtml(customFolder)}" placeholder="${isMobilePwa ? 'Dreamfield' : 'Pictures/Dreamfield-Studio'}" class="flex-1 min-w-0 bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono text-[11px] focus:outline-none focus:border-primary/60">
                        <button id="custom-dir-save" type="button" class="px-3.5 py-2 rounded-xl bg-primary text-black font-black text-xs hover:brightness-110 shrink-0">Save</button>
                    </div>
                </div>

                <!-- Multi-Image Merged Reference Images Auto-Save -->
                <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col gap-3">
                    <label class="flex items-center justify-between cursor-pointer gap-3">
                        <div>
                            <div class="font-bold text-white">🧩 Auto-save combined Multi-Image Merged JPG to local</div>
                            <div class="text-[11px] text-white/45 mt-0.5">Whenever 2+ reference images are merged, automatically saves the combined JPEG locally${isMobilePwa ? ' (in Download/ with the prefix below)' : ''}.</div>
                        </div>
                        <input id="merged-auto-dl" type="checkbox" ${mergedAuto ? 'checked' : ''} class="w-4 h-4 accent-primary shrink-0">
                    </label>
                    <div class="flex items-center gap-2 pt-2 border-t border-white/10">
                        <input id="merged-dir-input" type="text" value="${escapeHtml(mergedFolder)}" placeholder="${isMobilePwa ? 'Merged' : 'Pictures/Dreamfield-Studio/Merged'}" class="flex-1 min-w-0 bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono text-[11px] focus:outline-none focus:border-primary/60">
                        <button id="merged-dir-save" type="button" class="px-3.5 py-2 rounded-xl bg-primary text-black font-black text-xs hover:brightness-110 shrink-0">Save</button>
                    </div>
                    <div id="merged-dir-status" class="text-[11px] text-emerald-300/90 font-mono">${isMobilePwa ? `Saves to Download/ with prefix: ${escapeHtml(mergedFolder.split('/').filter(Boolean).pop() || 'Merged')}_...jpg` : `Merged folder: ${escapeHtml(mergedDirName || mergedFolder)}`}</div>
                    ${!isCap && !isMobilePwa ? `
                        <div class="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
                            <span class="text-[11px] text-white/55">Desktop Chrome/Edge session folder for merged images</span>
                            <button id="merged-pick-dir" type="button" class="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-[11px] shrink-0">Choose Merged Folder</button>
                        </div>
                        <div class="text-[11px] text-red-300 hidden" id="merged-dir-err"></div>
                    ` : ''}
                </div>

                <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col gap-3">
                    ${!isCap && !isMobilePwa ? `
                        <div class="flex items-center justify-between gap-2">
                            <div class="min-w-0">
                                <div class="font-bold text-white">Desktop Browser Folder Picker (File System Access API)</div>
                                <div id="web-dir-label" class="text-[11px] text-white/45 mt-0.5">${dirName ? `Selected: ${escapeHtml(dirName)}` : 'No folder selected yet'}</div>
                            </div>
                            <button id="web-pick-dir" type="button" class="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold shrink-0">Choose Folder</button>
                        </div>
                        <div class="text-[11px] text-red-300 hidden" id="web-dir-err"></div>
                    ` : ''}
                    <label class="flex items-center justify-between ${!isCap && !isMobilePwa ? 'pt-3 border-t border-white/10' : ''} cursor-pointer gap-3">
                        <span class="font-bold text-white">Auto-trigger safe download when generation completes</span>
                        <input id="web-auto-dl" type="checkbox" ${webAuto ? 'checked' : ''} class="w-4 h-4 accent-primary shrink-0">
                    </label>
                </div>
            `;

            const customInput = panel.querySelector('#custom-dir-input');
            const customStatus = panel.querySelector('#custom-dir-status');
            const saveCustomFolder = (val) => {
                const savedPath = setCustomLocalFolder(val);
                if (customInput) customInput.value = savedPath;
                if (customStatus) customStatus.textContent = `Active: ${savedPath}`;
                panel.querySelectorAll('.folder-preset-btn').forEach((b) => {
                    const active = b.dataset.folderPreset === savedPath;
                    b.className = `folder-preset-btn px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-all ${active ? 'bg-primary/20 border-primary/50 text-primary' : 'bg-white/5 border-white/10 text-white/75 hover:bg-white/10'}`;
                });
            };
            panel.querySelectorAll('.folder-preset-btn').forEach((btn) => {
                btn.onclick = () => saveCustomFolder(btn.dataset.folderPreset);
            });
            panel.querySelector('#custom-dir-save')?.addEventListener('click', () => saveCustomFolder(customInput?.value || ''));

            const mergedInput = panel.querySelector('#merged-dir-input');
            const mergedStatus = panel.querySelector('#merged-dir-status');
            panel.querySelector('#merged-auto-dl').onchange = (e) => setMergedAutoSave(e.target.checked);
            panel.querySelector('#merged-dir-save')?.addEventListener('click', () => {
                const savedPath = setMergedLocalFolder(mergedInput?.value || '');
                if (mergedInput) mergedInput.value = savedPath;
                if (mergedStatus) mergedStatus.textContent = `Merged folder: ${savedPath}`;
            });
            panel.querySelector('#merged-pick-dir')?.addEventListener('click', async () => {
                const errEl = panel.querySelector('#merged-dir-err');
                if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
                try {
                    const result = await pickWebMergedDirectory();
                    if (result?.cancelled) return;
                    if (result?.name && mergedStatus) {
                        mergedStatus.textContent = `Merged folder: ${result.name} (active session)`;
                    }
                } catch (err) {
                    if (errEl) {
                        errEl.textContent = err.message;
                        errEl.classList.remove('hidden');
                    }
                }
            });

            panel.querySelector('#web-pick-dir')?.addEventListener('click', async () => {
                const errEl = panel.querySelector('#web-dir-err');
                if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
                try {
                    const result = await pickWebDirectory();
                    if (result?.cancelled) return;
                    const name = typeof result === 'string' ? result : result?.name;
                    if (name) {
                        panel.querySelector('#web-dir-label').textContent = `Selected: ${name}`;
                        saveCustomFolder(name);
                    }
                } catch (err) {
                    if (errEl) {
                        errEl.textContent = err.message;
                        errEl.classList.remove('hidden');
                    }
                }
            });
            panel.querySelector('#web-auto-dl').onchange = (e) => setWebAutoDownload(e.target.checked);
            return panel;
        }

        const cfg = await window.dreamfield.storage.getConfig();
        panel.innerHTML = `
            <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col gap-4">
                <label class="flex items-center justify-between cursor-pointer">
                    <div>
                        <div class="font-bold text-white text-sm">Automatically download finished images & videos to PC</div>
                        <div class="text-[11px] text-white/45 mt-0.5">Every generation is immediately saved to your chosen folder so you never lose local copies.</div>
                    </div>
                    <input id="st-autosave" type="checkbox" ${cfg.autoSave ? 'checked' : ''} class="w-5 h-5 accent-primary cursor-pointer">
                </label>

                <div class="flex flex-col gap-1.5">
                    <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Local Output Folder</label>
                    <div class="flex items-center gap-2">
                        <input id="st-output-dir" type="text" value="${escapeHtml(cfg.outputDir || '')}" class="flex-1 bg-black/40 border border-white/10 rounded-xl px-3.5 py-2.5 text-white font-mono text-[11px] focus:outline-none focus:border-primary/60">
                        <button id="st-browse" type="button" class="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold">Browse...</button>
                        <button id="st-open" type="button" class="px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-primary font-bold">Open</button>
                    </div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div class="flex flex-col gap-1.5">
                        <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Folder Organization</label>
                        <select id="st-organize" class="bg-[#14141e] border border-white/10 rounded-xl px-3 py-2.5 text-white focus:outline-none focus:border-primary/60">
                            <option value="date" ${cfg.organizeBy === 'date' ? 'selected' : ''}>By Date (YYYY-MM-DD/)</option>
                            <option value="model" ${cfg.organizeBy === 'model' ? 'selected' : ''}>By Model Name</option>
                            <option value="flat" ${cfg.organizeBy === 'flat' ? 'selected' : ''}>Flat (all in one folder)</option>
                        </select>
                    </div>
                    <label class="flex items-center justify-between p-3 rounded-xl bg-black/30 border border-white/10 cursor-pointer">
                        <div>
                            <div class="font-bold text-white">Save Metadata .json Sidecar</div>
                            <div class="text-[10px] text-white/40">Stores prompt, model, seed & settings next to each file</div>
                        </div>
                        <input id="st-save-json" type="checkbox" ${cfg.saveMetadataJson !== false ? 'checked' : ''} class="w-4 h-4 accent-primary cursor-pointer">
                    </label>
                </div>
            </div>

            <!-- Cloud Sync Mirror Folder (Google Drive Desktop / OneDrive / Dropbox) -->
            <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col gap-3">
                <label class="flex items-center justify-between cursor-pointer">
                    <div>
                        <div class="font-bold text-white">Mirror Copies to a Cloud Sync Folder (Zero-Config)</div>
                        <div class="text-[11px] text-white/45 mt-0.5">Automatically copy every generation to your local Google Drive, OneDrive, Dropbox, or iCloud Drive folder.</div>
                    </div>
                    <input id="st-mirror-enabled" type="checkbox" ${cfg.mirrorEnabled ? 'checked' : ''} class="w-5 h-5 accent-primary cursor-pointer">
                </label>
                <div class="flex items-center gap-2">
                    <input id="st-mirror-dir" type="text" value="${escapeHtml(cfg.mirrorDir || '')}" placeholder="e.g. C:\\Users\\You\\Google Drive\\Dreamfield-Studio" class="flex-1 bg-black/40 border border-white/10 rounded-xl px-3.5 py-2.5 text-white font-mono text-[11px] focus:outline-none focus:border-primary/60">
                    <button id="st-browse-mirror" type="button" class="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold">Browse...</button>
                </div>
            </div>

            <div class="flex justify-end">
                <button id="st-save" type="button" class="px-5 py-2.5 rounded-xl bg-primary text-black font-black hover:brightness-110">Save Storage Settings</button>
            </div>
        `;

        panel.querySelector('#st-browse').onclick = async () => {
            const picked = await window.dreamfield.storage.pickFolder({ title: 'Choose Dreamfield-Studio Output Folder' });
            if (picked) panel.querySelector('#st-output-dir').value = picked;
        };
        panel.querySelector('#st-browse-mirror').onclick = async () => {
            const picked = await window.dreamfield.storage.pickFolder({ title: 'Choose Cloud Sync Mirror Folder (Google Drive / OneDrive / Dropbox)' });
            if (picked) {
                panel.querySelector('#st-mirror-dir').value = picked;
                panel.querySelector('#st-mirror-enabled').checked = true;
            }
        };
        panel.querySelector('#st-open').onclick = () => {
            const dir = panel.querySelector('#st-output-dir').value.trim();
            window.dreamfield.storage.openFolder(dir);
        };
        panel.querySelector('#st-save').onclick = async (e) => {
            await window.dreamfield.storage.setConfig({
                autoSave: panel.querySelector('#st-autosave').checked,
                outputDir: panel.querySelector('#st-output-dir').value.trim(),
                organizeBy: panel.querySelector('#st-organize').value,
                saveMetadataJson: panel.querySelector('#st-save-json').checked,
                mirrorEnabled: panel.querySelector('#st-mirror-enabled').checked,
                mirrorDir: panel.querySelector('#st-mirror-dir').value.trim(),
            });
            e.target.textContent = '✓ Saved!';
            setTimeout(() => { e.target.textContent = 'Save Storage Settings'; }, 1200);
        };

        return panel;
    }

    // =========================================================================
    // TAB 3: CLOUD STORAGE SYNC (Google Drive, S3/R2/B2/MinIO, WebDAV)
    // Works natively on Android/iOS Mobile PWA (mobileCloudSync.js) AND Desktop Electron!
    // =========================================================================
    async function buildCloudPanel() {
        const panel = document.createElement('div');
        panel.className = 'flex flex-col gap-5';

        const isDesktop = isElectronCloudAvailable();
        const cfg = isDesktop ? await window.dreamfield.cloud.getConfig() : getMobileCloudConfig();
        let selectedProvider = cfg.provider || 'none';
        const mobileRedirectUri = typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '';

        const renderCloudForm = () => {
            panel.innerHTML = `
                <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col gap-4">
                    <div class="flex items-center justify-between gap-2">
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${isDesktop ? 'bg-cyan-500/15 text-cyan-300' : 'bg-emerald-500/15 text-emerald-300'}">
                            ${isDesktop ? 'Desktop Native Sync' : '📱 Mobile / Browser Direct Sync'}
                        </span>
                        <span class="text-[10px] text-white/40">Auto-saves every finished creation to your cloud</span>
                    </div>

                    <label class="flex items-center justify-between cursor-pointer">
                        <div>
                            <div class="font-bold text-white text-sm">Auto-upload finished generations to Cloud Storage</div>
                            <div class="text-[11px] text-white/45 mt-0.5">Uploads images & videos in the background right after generation finishes — great for phones & cross-device galleries.</div>
                        </div>
                        <input id="cl-enabled" type="checkbox" ${cfg.enabled ? 'checked' : ''} class="w-5 h-5 accent-primary cursor-pointer shrink-0 ml-3">
                    </label>

                    <div class="flex flex-col gap-1.5">
                        <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Cloud Storage Provider</label>
                        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            ${[
                                ['none', 'Disabled'],
                                ['gdrive', 'Google Drive'],
                                ['s3', 'S3 / R2 / B2'],
                                ['webdav', 'WebDAV / NAS'],
                            ].map(([id, lbl]) => `
                                <button type="button" data-cl-prov="${id}" class="cl-prov-btn py-2.5 px-3 rounded-xl border font-bold text-xs transition-all ${
                                    selectedProvider === id
                                        ? 'bg-primary/20 border-primary/50 text-primary'
                                        : 'bg-white/5 border-white/10 text-white/65 hover:text-white'
                                }">${lbl}</button>
                            `).join('')}
                        </div>
                    </div>
                </div>

                ${selectedProvider === 'gdrive' ? `
                    <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col gap-3">
                        <div class="flex items-center justify-between">
                            <span class="font-black text-white">Google Drive (API v3)</span>
                            <span class="text-[11px] ${cfg.gdrive.accessToken ? 'text-emerald-400 font-bold' : 'text-white/40'}">${cfg.gdrive.accessToken ? '● Connected' : '○ Not connected'}</span>
                        </div>
                        <p class="text-[11px] text-white/45 leading-relaxed">
                            ${isDesktop
                                ? 'Create a free Desktop OAuth Client ID in Google Cloud Console (enable Google Drive API), paste it below, and click <strong>Sign in with Google</strong> — or paste an OAuth Access Token directly.'
                                : `Create a free <strong>Web Application</strong> OAuth Client ID in Google Cloud Console (enable Google Drive API) and add <code class="text-white/80 break-all">${escapeHtml(mobileRedirectUri)}</code> as an Authorized Redirect URI, then tap <strong>Sign in with Google</strong> — or paste an Access Token directly.`
                            }
                        </p>
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Google OAuth Client ID</label>
                                <input id="gd-client-id" type="text" value="${escapeHtml(cfg.gdrive.clientId)}" placeholder="xxxx.apps.googleusercontent.com" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono">
                            </div>
                            ${isDesktop ? `
                                <div class="flex flex-col gap-1">
                                    <label class="text-[10px] font-bold uppercase text-white/45">Client Secret (Optional for Desktop PKCE)</label>
                                    <input id="gd-client-secret" type="password" value="${escapeHtml(cfg.gdrive.clientSecret || '')}" placeholder="GOCSPX-..." class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono">
                                </div>
                            ` : ''}
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Drive Folder Name</label>
                                <input id="gd-folder-name" type="text" value="${escapeHtml(cfg.gdrive.folderName || 'Dreamfield-Studio')}" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white">
                            </div>
                            <div class="flex flex-col gap-1 ${isDesktop ? '' : 'sm:col-span-2'}">
                                <label class="text-[10px] font-bold uppercase text-white/45">Or Direct Access Token</label>
                                <input id="gd-access-token" type="password" value="${escapeHtml(cfg.gdrive.accessToken)}" placeholder="ya29...." class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono">
                            </div>
                        </div>
                        <div class="flex items-center gap-2 pt-1">
                            <button id="gd-oauth-btn" type="button" class="px-4 py-2 rounded-xl bg-white text-black font-black hover:brightness-90">Sign in with Google</button>
                        </div>
                    </div>
                ` : ''}

                ${selectedProvider === 's3' ? `
                    <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col gap-3">
                        <span class="font-black text-white">S3-Compatible Object Storage (Cloudflare R2, AWS S3, Backblaze B2, MinIO)</span>
                        ${!isDesktop ? `<p class="text-[11px] text-white/45">Uses native Web Crypto AWS Signature V4 right from your phone. Make sure your R2/S3 bucket allows CORS <code class="text-white/75">PUT</code> from this origin.</p>` : ''}
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Endpoint URL</label>
                                <input id="s3-endpoint" type="text" value="${escapeHtml(cfg.s3.endpoint)}" placeholder="https://<account>.r2.cloudflarestorage.com" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono">
                            </div>
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Region</label>
                                <input id="s3-region" type="text" value="${escapeHtml(cfg.s3.region || 'auto')}" placeholder="auto or us-east-1" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono">
                            </div>
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Bucket Name</label>
                                <input id="s3-bucket" type="text" value="${escapeHtml(cfg.s3.bucket)}" placeholder="my-dreamfield-bucket" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono">
                            </div>
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Folder Prefix</label>
                                <input id="s3-prefix" type="text" value="${escapeHtml(cfg.s3.prefix || 'dreamfield/')}" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono">
                            </div>
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Access Key ID</label>
                                <input id="s3-ak" type="text" value="${escapeHtml(cfg.s3.accessKeyId)}" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono">
                            </div>
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Secret Access Key</label>
                                <input id="s3-sk" type="password" value="${escapeHtml(cfg.s3.secretAccessKey)}" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono">
                            </div>
                            <div class="sm:col-span-2 flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Public URL Base (Optional, for clickable links)</label>
                                <input id="s3-public" type="text" value="${escapeHtml(cfg.s3.publicBaseUrl)}" placeholder="https://cdn.example.com" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono">
                            </div>
                        </div>
                    </div>
                ` : ''}

                ${selectedProvider === 'webdav' ? `
                    <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col gap-3">
                        <span class="font-black text-white">WebDAV (Nextcloud, OwnCloud, Synology NAS, Koofr, Jianguoyun)</span>
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div class="sm:col-span-2 flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">WebDAV Server URL</label>
                                <input id="wd-url" type="text" value="${escapeHtml(cfg.webdav.url)}" placeholder="https://cloud.example.com/remote.php/dav/files/username" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono">
                            </div>
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Username</label>
                                <input id="wd-user" type="text" value="${escapeHtml(cfg.webdav.username)}" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white">
                            </div>
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Password / App Password</label>
                                <input id="wd-pass" type="password" value="${escapeHtml(cfg.webdav.password)}" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white">
                            </div>
                            <div class="sm:col-span-2 flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Remote Folder</label>
                                <input id="wd-folder" type="text" value="${escapeHtml(cfg.webdav.folder || 'Dreamfield-Studio')}" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white">
                            </div>
                        </div>
                    </div>
                ` : ''}

                <div class="flex flex-wrap items-center justify-between gap-2">
                    <span id="cl-status" class="text-[11px] text-white/50"></span>
                    <div class="flex items-center gap-2 ml-auto">
                        ${selectedProvider !== 'none' ? `<button id="cl-sync-gallery" type="button" class="px-3.5 py-2.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-200 font-bold">☁ Sync Gallery</button>` : ''}
                        ${selectedProvider !== 'none' ? `<button id="cl-test" type="button" class="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold">Test Upload</button>` : ''}
                        <button id="cl-save" type="button" class="px-5 py-2.5 rounded-xl bg-primary text-black font-black hover:brightness-110">Save Cloud Settings</button>
                    </div>
                </div>
            `;

            const collectCloudPayload = () => {
                const next = {
                    enabled: panel.querySelector('#cl-enabled')?.checked ?? cfg.enabled,
                    provider: selectedProvider,
                };
                if (selectedProvider === 'gdrive') {
                    next.gdrive = {
                        ...cfg.gdrive,
                        clientId: panel.querySelector('#gd-client-id').value.trim(),
                        ...(isDesktop ? { clientSecret: panel.querySelector('#gd-client-secret')?.value.trim() || '' } : {}),
                        folderName: panel.querySelector('#gd-folder-name').value.trim() || 'Dreamfield-Studio',
                        accessToken: panel.querySelector('#gd-access-token').value.trim(),
                    };
                } else if (selectedProvider === 's3') {
                    next.s3 = {
                        ...cfg.s3,
                        endpoint: panel.querySelector('#s3-endpoint').value.trim(),
                        region: panel.querySelector('#s3-region').value.trim() || 'auto',
                        bucket: panel.querySelector('#s3-bucket').value.trim(),
                        prefix: panel.querySelector('#s3-prefix').value.trim(),
                        accessKeyId: panel.querySelector('#s3-ak').value.trim(),
                        secretAccessKey: panel.querySelector('#s3-sk').value.trim(),
                        publicBaseUrl: panel.querySelector('#s3-public').value.trim(),
                    };
                } else if (selectedProvider === 'webdav') {
                    next.webdav = {
                        ...cfg.webdav,
                        url: panel.querySelector('#wd-url').value.trim(),
                        username: panel.querySelector('#wd-user').value.trim(),
                        password: panel.querySelector('#wd-pass').value,
                        folder: panel.querySelector('#wd-folder').value.trim(),
                    };
                }
                return next;
            };

            panel.querySelectorAll('.cl-prov-btn').forEach((btn) => {
                btn.onclick = () => {
                    Object.assign(cfg, collectCloudPayload());
                    selectedProvider = btn.dataset.clProv;
                    cfg.provider = selectedProvider;
                    renderCloudForm();
                };
            });

            panel.querySelector('#gd-oauth-btn')?.addEventListener('click', async (e) => {
                const btn = e.target;
                const status = panel.querySelector('#cl-status');
                const payload = collectCloudPayload();
                if (isDesktop) {
                    await window.dreamfield.cloud.setConfig(payload);
                    btn.textContent = 'Waiting for browser sign-in...';
                    btn.disabled = true;
                    status.textContent = 'Complete Google sign-in in your browser window...';
                    try {
                        const res = await window.dreamfield.cloud.startGDriveAuth({
                            clientId: payload.gdrive.clientId,
                            clientSecret: payload.gdrive.clientSecret,
                        });
                        Object.assign(cfg, res.config);
                        renderCloudForm();
                    } catch (err) {
                        status.textContent = `✗ ${err.message}`;
                        status.className = 'text-[11px] text-red-400 font-bold';
                        btn.textContent = 'Sign in with Google';
                        btn.disabled = false;
                    }
                } else {
                    try {
                        saveMobileCloudConfig(payload);
                        startMobileGDriveOAuth(payload.gdrive.clientId);
                    } catch (err) {
                        status.textContent = `✗ ${err.message}`;
                        status.className = 'text-[11px] text-red-400 font-bold';
                    }
                }
            });

            panel.querySelector('#cl-sync-gallery')?.addEventListener('click', async () => {
                const status = panel.querySelector('#cl-status');
                status.textContent = 'Syncing gallery index with cloud...';
                status.className = 'text-[11px] text-cyan-300';
                try {
                    const payload = collectCloudPayload();
                    const updated = isDesktop
                        ? await window.dreamfield.cloud.setConfig(payload)
                        : saveMobileCloudConfig(payload);
                    Object.assign(cfg, updated);
                    const { listGalleryItems, mergeGalleryItems } = await import('../lib/galleryStore.js');
                    const { syncGalleryWithCloud } = await import('../lib/autoSaveService.js');
                    const localAll = await listGalleryItems(null);
                    const res = await syncGalleryWithCloud(localAll);
                    const merged = await mergeGalleryItems(res?.items || []);
                    status.textContent = `✓ Synced! ${merged.added} pulled, ${res?.mergedCount || 0} total in cloud index.`;
                    status.className = 'text-[11px] text-emerald-400 font-bold';
                    window.dispatchEvent(new CustomEvent('dreamfield:gallery-synced'));
                } catch (err) {
                    status.textContent = `✗ ${err.message}`;
                    status.className = 'text-[11px] text-red-400 font-bold';
                }
            });

            panel.querySelector('#cl-test')?.addEventListener('click', async () => {
                const status = panel.querySelector('#cl-status');
                status.textContent = 'Uploading test file...';
                status.className = 'text-[11px] text-white/60';
                try {
                    const payload = collectCloudPayload();
                    let res;
                    if (isDesktop) {
                        res = await window.dreamfield.cloud.testConnection(payload);
                    } else {
                        const merged = saveMobileCloudConfig(payload);
                        res = await uploadMobileCloud({
                            blobOverride: new Blob([`Dreamfield-Studio Mobile Cloud Sync Test — ${new Date().toISOString()}\n`], { type: 'text/plain' }),
                            filename: `dreamfield-mobile-test-${Date.now()}.txt`,
                            configOverride: merged,
                        });
                    }
                    status.textContent = `✓ Test upload succeeded!`;
                    status.className = 'text-[11px] text-emerald-400 font-bold';
                    if (res?.cloudUrl) status.title = res.cloudUrl;
                } catch (err) {
                    status.textContent = `✗ ${err.message}`;
                    status.className = 'text-[11px] text-red-400 font-bold';
                }
            });

            panel.querySelector('#cl-save').onclick = async (e) => {
                const payload = collectCloudPayload();
                const updated = isDesktop
                    ? await window.dreamfield.cloud.setConfig(payload)
                    : saveMobileCloudConfig(payload);
                Object.assign(cfg, updated);
                e.target.textContent = '✓ Saved!';
                setTimeout(() => { e.target.textContent = 'Save Cloud Settings'; }, 1200);
            };
        };

        renderCloudForm();
        return panel;
    }

    // =========================================================================
    // TAB: APPEARANCE (Dark / Light (White) / System Auto)
    // =========================================================================
    function buildAppearancePanel() {
        const panel = document.createElement('div');
        panel.className = 'flex flex-col gap-5';

        const render = () => {
            const pref = getThemePreference();
            const effective = resolveEffectiveTheme(pref);
            const cards = [
                {
                    id: 'dark',
                    title: 'Dark Studio',
                    icon: '🌙',
                    desc: 'Deep charcoal studio canvas ideal for low-light creative sessions and accurate color preview.',
                    preview: '<div style="display:flex;gap:4px;height:36px;border-radius:8px;overflow:hidden;border:1px solid #334155;background:#09090b;padding:5px;"><div style="width:28%;border-radius:4px;background:#18181b;"></div><div style="flex:1;border-radius:4px;background:#27272a;display:flex;align-items:center;justify-content:center;"><span style="width:18px;height:6px;border-radius:3px;background:#22d3ee;"></span></div></div>',
                },
                {
                    id: 'light',
                    title: 'Light (White)',
                    icon: '☀️',
                    desc: 'Crisp white surfaces with high-contrast slate typography engineered for bright daytime clarity.',
                    preview: '<div style="display:flex;gap:4px;height:36px;border-radius:8px;overflow:hidden;border:1px solid #cbd5e1;background:#f1f5f9;padding:5px;"><div style="width:28%;border-radius:4px;background:#e2e8f0;"></div><div style="flex:1;border-radius:4px;background:#ffffff;border:1px solid #cbd5e1;display:flex;align-items:center;justify-content:center;"><span style="width:18px;height:6px;border-radius:3px;background:#0891b2;"></span></div></div>',
                },
                {
                    id: 'system',
                    title: 'System (Auto)',
                    icon: '💻',
                    desc: `Automatically follows your device appearance setting (currently ${effective === 'light' ? 'Light' : 'Dark'}).`,
                    preview: '<div style="display:flex;height:36px;border-radius:8px;overflow:hidden;border:1px solid #64748b;"><div style="flex:1;background:#09090b;display:flex;align-items:center;justify-content:center;"><span style="width:12px;height:6px;border-radius:3px;background:#22d3ee;"></span></div><div style="flex:1;background:#f8fafc;display:flex;align-items:center;justify-content:center;"><span style="width:12px;height:6px;border-radius:3px;background:#0891b2;"></span></div></div>',
                },
            ];

            panel.innerHTML = `
                <div>
                    <h3 class="text-sm font-black text-white m-0">Theme & Appearance</h3>
                    <p class="text-[11px] text-white/55 mt-1 m-0">Choose your preferred color theme. Changes apply immediately and are saved on this device.</p>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    ${cards.map((c) => {
                        const active = pref === c.id;
                        return `
                            <button type="button" data-theme-choice="${c.id}" class="theme-choice-btn text-left p-4 rounded-2xl border transition-all flex flex-col gap-3 ${active ? 'border-primary ring-2 ring-primary/30 bg-white/10' : 'border-white/10 bg-white/[0.03] hover:bg-white/10'}">
                                ${c.preview}
                                <div class="flex items-center justify-between gap-2 w-full">
                                    <span class="font-black text-xs text-white">${c.icon} ${c.title}</span>
                                    ${active ? '<span class="px-2 py-0.5 rounded-full bg-primary text-black text-[9px] font-black uppercase">Active</span>' : ''}
                                </div>
                                <span class="text-[11px] leading-relaxed text-white/55">${c.desc}</span>
                            </button>
                        `;
                    }).join('')}
                </div>
                <div class="p-3.5 rounded-2xl bg-white/[0.03] border border-white/10 flex items-center justify-between gap-2 text-[11px]">
                    <span class="text-white/60">Active resolved theme:</span>
                    <span class="font-black text-primary uppercase">${effective === 'light' ? '☀️ Light (White)' : '🌙 Dark Studio'}</span>
                </div>
            `;

            panel.querySelectorAll('.theme-choice-btn').forEach((btn) => {
                btn.onclick = () => {
                    setThemePreference(btn.dataset.themeChoice);
                    render();
                };
            });
        };

        render();
        return panel;
    }

    // ── Tab Switcher ──────────────────────────────────────────────────────────
    let localPanel = null;
    async function switchTab(id) {
        activeTab = id;
        TABS.forEach(({ id: tid }) => {
            const btn = tabBtns[tid];
            if (!btn) return;
            if (tid === id) {
                btn.className = 'px-2.5 sm:px-3.5 py-2 rounded-t-xl text-[11px] sm:text-xs font-bold transition-all whitespace-nowrap bg-white/10 text-white border-b-2 border-primary';
            } else {
                btn.className = 'px-2.5 sm:px-3.5 py-2 rounded-t-xl text-[11px] sm:text-xs font-bold transition-all whitespace-nowrap text-white/45 hover:text-white/80';
            }
        });

        body.innerHTML = '';
        if (id === 'api') {
            body.appendChild(buildApiPanel());
        } else if (id === 'account') {
            body.appendChild(buildAccountSyncPanel());
        } else if (id === 'appearance') {
            body.appendChild(buildAppearancePanel());
        } else if (id === 'storage') {
            body.appendChild(await buildStoragePanel());
        } else if (id === 'cloud') {
            body.appendChild(await buildCloudPanel());
        } else if (id === 'local') {
            if (!localPanel) localPanel = LocalModelManager();
            body.appendChild(localPanel);
        }
    }

    switchTab(activeTab);

    overlay.appendChild(modal);
    return overlay;
}
