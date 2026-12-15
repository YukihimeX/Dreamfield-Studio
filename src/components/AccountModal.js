import {
    OAUTH_PROVIDERS,
    getAccountConfig,
    saveAccountConfig,
    getAccountSession,
    signInWithOAuthProvider,
    signInWithCloudVaultProfile,
    signOutAccount,
    pushSettingsToAccount,
    pullSettingsFromAccount,
    createPortableSyncCode,
    restoreFromPortableSyncCode,
} from '../lib/accountAuth.js';

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const PROVIDER_SVGS = {
    google: `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="#EA4335" d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.9-5.4 3.9-3.2 0-5.9-2.7-5.9-6s2.7-6 5.9-6c1.8 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.5 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12s4.3 9.5 9.5 9.5c5.5 0 9.1-3.9 9.1-9.3 0-.6-.1-1.1-.2-1.6H12z"/></svg>`,
    twitter: `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>`,
    facebook: `<svg width="16" height="16" viewBox="0 0 24 24" fill="#1877F2" aria-hidden="true"><path d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.41c0-3.025 1.792-4.697 4.533-4.697 1.312 0 2.686.236 2.686.236v2.97h-1.513c-1.491 0-1.956.93-1.956 1.886v2.268h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073z"/></svg>`,
    apple: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z"/></svg>`,
};

/**
 * Reusable Account & Encrypted Cloud Sync panel (used in both AccountModal and SettingsModal).
 */
export function buildAccountSyncPanel({ onStatusChange = null } = {}) {
    const panel = document.createElement('div');
    panel.className = 'flex flex-col gap-5 text-xs text-white';

    let showCloudSetup = false;
    let showPortable = false;
    let statusMessage = '';
    let statusTone = 'muted'; // 'muted' | 'ok' | 'err'

    const setStatus = (msg, tone = 'muted') => {
        statusMessage = msg;
        statusTone = tone;
        const el = panel.querySelector('#acct-status');
        if (el) {
            el.textContent = msg;
            el.className = !msg
                ? 'hidden'
                : `text-[11px] font-bold whitespace-pre-line leading-relaxed ${tone === 'ok' ? 'text-emerald-400' : (tone === 'err' ? 'text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl p-3' : 'text-white/55')}`;
        }
    };

    const render = () => {
        const session = getAccountSession();
        const cfg = getAccountConfig();
        const hasCloudAuth = Boolean(cfg.supabaseUrl && cfg.supabaseAnonKey);

        panel.innerHTML = `
            ${session ? `
                <!-- SIGNED-IN PROFILE CARD -->
                <div class="p-4 rounded-2xl bg-gradient-to-br from-cyan-500/10 via-white/[0.03] to-purple-500/10 border border-primary/30 flex flex-col gap-4">
                    <div class="flex items-center justify-between gap-3">
                        <div class="flex items-center gap-3 min-w-0">
                            ${session.avatar
                                ? `<img src="${escapeHtml(session.avatar)}" class="w-11 h-11 rounded-full object-cover border border-white/20 shrink-0">`
                                : `<div class="w-11 h-11 rounded-full bg-primary/20 border border-primary/40 flex items-center justify-center text-primary font-black text-base shrink-0">${escapeHtml((session.name || 'U').slice(0, 1).toUpperCase())}</div>`
                            }
                            <div class="min-w-0">
                                <div class="flex items-center gap-2">
                                    <span class="font-black text-sm text-white truncate">${escapeHtml(session.name || 'Creator')}</span>
                                    <span class="px-2 py-0.5 rounded-full bg-white/10 text-[10px] font-bold text-white/80 capitalize flex items-center gap-1">
                                        ${PROVIDER_SVGS[session.provider] || ''}
                                        <span>${escapeHtml(session.provider === 'twitter' ? 'X' : session.provider)}</span>
                                    </span>
                                </div>
                                <div class="text-[11px] text-white/50 truncate">${escapeHtml(session.email || `Account ID: ${session.uid}`)}</div>
                                <div class="text-[10px] text-emerald-300/80 mt-0.5">
                                    ${session.lastSyncedAt ? `✓ Last synced ${new Date(session.lastSyncedAt).toLocaleString()}` : 'Signed in — ready to sync keys & settings'}
                                </div>
                            </div>
                        </div>
                        <button id="acct-signout-btn" type="button" class="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-red-500/20 border border-white/10 hover:border-red-400/40 text-[11px] font-bold text-white/70 hover:text-red-200 shrink-0">
                            Sign Out
                        </button>
                    </div>

                    <div class="flex flex-col gap-1.5">
                        <label class="text-[10px] font-bold uppercase tracking-wider text-white/45">Optional Encryption Passphrase (Extra Zero-Knowledge Lock)</label>
                        <input id="acct-passphrase" type="password" placeholder="Leave blank for 1-click account sync, or enter custom passphrase..." class="w-full bg-black/40 border border-white/10 rounded-xl px-3.5 py-2 text-white focus:outline-none focus:border-primary/60">
                    </div>

                    <div class="flex flex-wrap items-center gap-2">
                        <button id="acct-push-btn" type="button" class="flex-1 py-2.5 px-4 rounded-xl bg-primary text-black font-black text-xs hover:brightness-110 transition-all">
                            ↑ Save & Push API Keys to Account
                        </button>
                        <button id="acct-pull-btn" type="button" class="flex-1 py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/10 text-white font-black text-xs transition-all">
                            ↓ Pull Keys & Settings to This Device
                        </button>
                    </div>

                    <label class="flex items-center justify-between pt-2 border-t border-white/10 cursor-pointer">
                        <span class="text-[11px] text-white/75 font-bold">Auto-sync API keys & settings when updated</span>
                        <input id="acct-autosync" type="checkbox" ${cfg.autoSync ? 'checked' : ''} class="w-4 h-4 accent-primary cursor-pointer">
                    </label>
                </div>
            ` : `
                <!-- SIGN-IN PROVIDERS (GOOGLE, X, FACEBOOK, APPLE) -->
                <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col gap-3.5">
                    <div>
                        <div class="font-black text-sm text-white">Sign in to Sync API Keys & Settings Across Devices</div>
                        <p class="text-[11px] text-white/50 mt-1 leading-relaxed">
                            Sign in with <strong>Google</strong>, <strong>X</strong>, <strong>Facebook</strong>, or <strong>Apple</strong>. Your API keys (Muapi, WaveSpeed, Siray, Custom APIs), favorites, @ Elements, and studio settings are AES-256-GCM encrypted and restored automatically on any new device.
                        </p>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        ${OAUTH_PROVIDERS.map((p) => `
                            <button type="button" data-oauth="${p.id}" class="acct-oauth-btn flex items-center justify-center gap-2.5 py-3 px-4 rounded-xl font-black text-xs transition-all border ${
                                p.id === 'google'
                                    ? 'bg-white text-black border-white hover:brightness-95'
                                    : (p.id === 'apple'
                                        ? 'bg-white/95 text-black border-white/90 hover:brightness-95'
                                        : (p.id === 'facebook'
                                            ? 'bg-[#1877F2]/20 hover:bg-[#1877F2]/30 text-white border-[#1877F2]/50'
                                            : 'bg-black hover:bg-white/10 text-white border-white/20'))
                            }">
                                ${PROVIDER_SVGS[p.id]}
                                <span>Continue with ${escapeHtml(p.label)}</span>
                            </button>
                        `).join('')}
                    </div>

                    ${!hasCloudAuth ? `
                        <div class="p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/25 text-[11px] text-cyan-100/85 leading-relaxed">
                            <strong>Tip:</strong> Connect a free <strong>Supabase Auth</strong> URL + Anon Key below for 1-click live Google/X/Facebook/Apple OAuth across all devices — or click a button above to link with your existing <strong>Cloud Storage Vault</strong> (Google Drive / S3 / WebDAV).
                        </div>
                    ` : `
                        <div class="text-[11px] text-emerald-400 font-bold">● Cloud OAuth Backend Connected (${escapeHtml(cfg.supabaseUrl)})</div>
                    `}
                </div>
            `}

            <div id="acct-status" class="text-[11px] font-bold whitespace-pre-line leading-relaxed ${statusTone === 'ok' ? 'text-emerald-400' : (statusTone === 'err' ? 'text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl p-3' : 'text-white/55')}">${escapeHtml(statusMessage)}</div>

            <!-- Cloud OAuth Backend Setup (Supabase Auth for Google/X/Facebook/Apple) -->
            <div class="rounded-2xl bg-white/[0.02] border border-white/10 overflow-hidden">
                <button id="acct-toggle-setup" type="button" class="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-white/[0.03]">
                    <span class="font-bold text-white/85">⚙ OAuth Cloud Backend (Supabase — Google / X / Facebook / Apple)</span>
                    <span class="text-white/40">${showCloudSetup ? '▲' : '▼'}</span>
                </button>
                ${showCloudSetup ? `
                    <div class="p-4 pt-1 border-t border-white/10 flex flex-col gap-3">
                        <p class="text-[11px] text-white/55 leading-relaxed">
                            Create a free project at <code>supabase.com</code>, paste your <strong>Project URL</strong> &amp; <strong>Publishable / Anon Key</strong> below, then enable <strong>Google</strong>, <strong>X / Twitter (OAuth 2.0)</strong>, <strong>Facebook</strong>, or <strong>Apple</strong> under <em>Authentication → Sign In / Providers</em> (no database tables needed — encrypted vaults sync via user metadata!).
                        </p>
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Supabase Project URL</label>
                                <input id="acct-sb-url" type="text" value="${escapeHtml(cfg.supabaseUrl)}" placeholder="https://xxxx.supabase.co" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono">
                            </div>
                            <div class="flex flex-col gap-1">
                                <label class="text-[10px] font-bold uppercase text-white/45">Supabase Publishable / Anon Key</label>
                                <input id="acct-sb-key" type="password" value="${escapeHtml(cfg.supabaseAnonKey)}" placeholder="sb_publishable_... or eyJhbGciOi..." class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono">
                            </div>
                        </div>
                        <div class="p-2.5 rounded-xl bg-black/35 border border-white/10 text-[10px] text-white/60 leading-relaxed flex flex-col gap-1">
                            <div><strong class="text-white/80">1. OAuth Callback URL</strong> (paste into Google Cloud / X Developer Portal): <code class="text-cyan-300 select-all">${escapeHtml(cfg.supabaseUrl ? `${cfg.supabaseUrl}/auth/v1/callback` : 'https://<your-project>.supabase.co/auth/v1/callback')}</code></div>
                            <div><strong class="text-white/80">2. Supabase Redirect URLs</strong> (add in <em>Authentication → URL Configuration</em>): <code class="text-cyan-300 select-all">${escapeHtml(typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null' ? `${window.location.origin}${window.location.pathname}**` : 'https://yukihimex.github.io/Dreamfield-Studio/**')}</code> &amp; <code class="text-cyan-300 select-all">http://127.0.0.1:*/oauth-callback</code></div>
                        </div>
                        <div class="flex justify-end">
                            <button id="acct-save-cfg" type="button" class="px-4 py-2 rounded-xl bg-primary text-black font-black hover:brightness-110">Save OAuth Backend</button>
                        </div>
                    </div>
                ` : ''}
            </div>

            <!-- Instant Encrypted Cross-Device Sync Code (Zero-Server Fallback) -->
            <div class="rounded-2xl bg-white/[0.02] border border-white/10 overflow-hidden">
                <button id="acct-toggle-portable" type="button" class="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-white/[0.03]">
                    <span class="font-bold text-white/85">🔐 Instant Encrypted Sync Code (Copy / Paste Across Devices)</span>
                    <span class="text-white/40">${showPortable ? '▲' : '▼'}</span>
                </button>
                ${showPortable ? `
                    <div class="p-4 pt-1 border-t border-white/10 flex flex-col gap-3">
                        <p class="text-[11px] text-white/45">Encrypt all your API keys & settings with a passphrase into a single copyable <code>DFSYNC:...</code> code to unlock immediately on another PC, Mac, or phone.</p>
                        <input id="acct-port-pass" type="password" placeholder="Enter encryption passphrase..." class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white">
                        <textarea id="acct-port-code" rows="2" placeholder="Generated DFSYNC:... code appears here — or paste a code from another device..." class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white font-mono text-[10px] resize-none"></textarea>
                        <div class="flex items-center gap-2">
                            <button id="acct-gen-code" type="button" class="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold">Generate & Copy Code</button>
                            <button id="acct-restore-code" type="button" class="px-3.5 py-2 rounded-xl bg-emerald-400 text-black font-black">Restore From Code</button>
                        </div>
                    </div>
                ` : ''}
            </div>
        `;

        // Bind events
        panel.querySelectorAll('.acct-oauth-btn').forEach((btn) => {
            btn.onclick = async () => {
                const providerId = btn.dataset.oauth;
                const origHtml = btn.innerHTML;
                btn.disabled = true;
                btn.textContent = 'Checking sign-in...';
                setStatus(`Signing in with ${providerId === 'twitter' ? 'X' : providerId}...`, 'muted');
                try {
                    const res = await signInWithOAuthProvider(providerId);
                    if (res?.redirecting) return;
                    setStatus('Signed in! Pulling your synced API keys & settings...', 'ok');
                    try {
                        const pulled = await pullSettingsFromAccount();
                        if (pulled?.ok) setStatus('✓ Signed in & restored your API keys and settings!', 'ok');
                        else setStatus('✓ Signed in! Click "Save & Push" to back up this device\'s keys.', 'ok');
                    } catch (_) {
                        setStatus('✓ Signed in! Enter your Sync Passphrase & click Pull if encrypted.', 'ok');
                    }
                    onStatusChange?.();
                    render();
                } catch (err) {
                    if (err.code === 'CLOUD_AUTH_NOT_CONFIGURED') {
                        const email = prompt(
                            `No Supabase OAuth URL configured yet.\n\nOption 1: Click Cancel to enter your Supabase Project URL below for live ${err.provider.label} OAuth.\nOption 2: Enter your ${err.provider.label} email/handle to link a Cloud Storage Vault profile (Google Drive / S3 / WebDAV):`
                        );
                        if (email && email.trim()) {
                            signInWithCloudVaultProfile({ provider: providerId, email: email.trim() });
                            setStatus(`✓ Linked ${err.provider.label} vault profile (${email.trim()}).`, 'ok');
                            onStatusChange?.();
                            render();
                            return;
                        }
                        showCloudSetup = true;
                        setStatus('Enter your Supabase Project URL & Publishable / Anon Key below to enable live OAuth.', 'muted');
                        render();
                    } else if (err.code === 'PROVIDER_NOT_ENABLED') {
                        showCloudSetup = true;
                        setStatus(`⚠ ${err.message}`, 'err');
                        render();
                    } else {
                        setStatus(`✗ ${err.message}`, 'err');
                        btn.innerHTML = origHtml;
                        btn.disabled = false;
                    }
                }
            };
        });

        panel.querySelector('#acct-signout-btn')?.addEventListener('click', () => {
            signOutAccount();
            setStatus('Signed out.', 'muted');
            onStatusChange?.();
            render();
        });

        panel.querySelector('#acct-autosync')?.addEventListener('change', (e) => {
            saveAccountConfig({ autoSync: e.target.checked });
        });

        panel.querySelector('#acct-push-btn')?.addEventListener('click', async () => {
            const pass = panel.querySelector('#acct-passphrase')?.value || '';
            setStatus('Encrypting & pushing API keys and settings...', 'muted');
            try {
                await pushSettingsToAccount({ passphrase: pass });
                setStatus('✓ Encrypted API keys & settings synced to your account!', 'ok');
                render();
            } catch (err) {
                setStatus(`✗ ${err.message}`, 'err');
            }
        });

        panel.querySelector('#acct-pull-btn')?.addEventListener('click', async () => {
            const pass = panel.querySelector('#acct-passphrase')?.value || '';
            setStatus('Pulling & decrypting keys from your account...', 'muted');
            try {
                const res = await pullSettingsFromAccount({ passphrase: pass });
                if (res?.empty) setStatus(res.message, 'muted');
                else setStatus('✓ Restored API keys, custom providers, favorites & @ Elements!', 'ok');
                render();
            } catch (err) {
                setStatus(`✗ ${err.message}`, 'err');
            }
        });

        panel.querySelector('#acct-toggle-setup')?.addEventListener('click', () => {
            showCloudSetup = !showCloudSetup;
            render();
        });
        panel.querySelector('#acct-save-cfg')?.addEventListener('click', () => {
            saveAccountConfig({
                supabaseUrl: panel.querySelector('#acct-sb-url')?.value || '',
                supabaseAnonKey: panel.querySelector('#acct-sb-key')?.value || '',
            });
            setStatus('✓ Saved OAuth backend configuration!', 'ok');
            render();
        });

        panel.querySelector('#acct-toggle-portable')?.addEventListener('click', () => {
            showPortable = !showPortable;
            render();
        });
        panel.querySelector('#acct-gen-code')?.addEventListener('click', async () => {
            const pass = panel.querySelector('#acct-port-pass')?.value?.trim();
            if (!pass) { setStatus('Enter a passphrase first to encrypt your sync code.', 'err'); return; }
            try {
                const code = await createPortableSyncCode(pass);
                const ta = panel.querySelector('#acct-port-code');
                if (ta) ta.value = code;
                await navigator.clipboard?.writeText(code).catch(() => {});
                setStatus('✓ Encrypted DFSYNC code generated & copied to clipboard!', 'ok');
            } catch (err) {
                setStatus(`✗ ${err.message}`, 'err');
            }
        });
        panel.querySelector('#acct-restore-code')?.addEventListener('click', async () => {
            const pass = panel.querySelector('#acct-port-pass')?.value?.trim();
            const code = panel.querySelector('#acct-port-code')?.value?.trim();
            if (!pass || !code) { setStatus('Paste a DFSYNC code and enter its passphrase.', 'err'); return; }
            try {
                await restoreFromPortableSyncCode(code, pass);
                setStatus('✓ All API keys & settings restored to this device!', 'ok');
                onStatusChange?.();
            } catch (err) {
                setStatus(`✗ ${err.message}`, 'err');
            }
        });
    };

    render();
    return panel;
}

/**
 * Opens the standalone Account Sign-In & Sync Modal (from Header Sign In button).
 */
export function openAccountModal(onClose) {
    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-[130] p-4';

    const modal = document.createElement('div');
    modal.className = 'bg-[#0e0e14] border border-white/15 rounded-2xl w-full max-w-xl max-h-[88vh] flex flex-col overflow-hidden shadow-4xl';

    const header = document.createElement('div');
    header.className = 'flex items-center justify-between px-5 py-4 border-b border-white/10 shrink-0';
    header.innerHTML = `
        <div class="flex items-center gap-2">
            <span class="text-base">👤</span>
            <h2 class="text-sm font-black text-white m-0">Dreamfield Account & Cross-Device Sync</h2>
        </div>
        <button id="acct-modal-close" type="button" class="w-8 h-8 rounded-lg bg-white/5 hover:bg-white/15 text-white/60 hover:text-white flex items-center justify-center">✕</button>
    `;
    modal.appendChild(header);

    const body = document.createElement('div');
    body.className = 'flex-1 overflow-y-auto custom-scrollbar p-5';
    body.appendChild(buildAccountSyncPanel());
    modal.appendChild(body);

    const close = () => {
        document.removeEventListener('keydown', onKeyDown);
        if (overlay.parentNode) overlay.remove();
        onClose?.();
    };
    const onKeyDown = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKeyDown);
    header.querySelector('#acct-modal-close').onclick = close;
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    return overlay;
}
