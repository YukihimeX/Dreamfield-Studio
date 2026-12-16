import { SettingsModal } from './SettingsModal.js';
import { openAccountModal } from './AccountModal.js';
import { getAccountSession } from '../lib/accountAuth.js';
import { t, getLang, setLang } from '../lib/i18n.js';
import {
    fetchAllConfiguredBalances,
    getCachedBalances,
    getTodaySpend,
    formatUsd,
} from '../lib/balanceAndCost.js';

export function Header(navigate) {
    const header = document.createElement('header');
    header.className = 'w-full flex flex-col z-50 sticky top-0 bg-[#07070a]/95 backdrop-blur-xl pt-safe';

    const navBar = document.createElement('div');
    navBar.className = 'w-full h-14 flex items-center justify-between gap-2 px-2.5 sm:px-4 md:px-6 border-b border-white/10';

    const leftPart = document.createElement('div');
    leftPart.className = 'flex items-center gap-2 sm:gap-3 md:gap-6 min-w-0 flex-1';

    // Brand Logo + Wordmark (shrinks to compact icon on mobile vertical screens so tabs stay unobstructed)
    const logoContainer = document.createElement('div');
    logoContainer.className = 'flex items-center gap-2 sm:gap-2.5 cursor-pointer group shrink-0';
    logoContainer.title = 'Dreamfield-Studio';
    logoContainer.innerHTML = `
        <div class="w-8 h-8 rounded-xl bg-gradient-to-br from-cyan-400 via-teal-400 to-purple-500 flex items-center justify-center p-1.5 shadow-lg shadow-cyan-500/20 group-hover:scale-105 transition-transform">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M12 2L2 7L12 12L22 7L12 2Z" fill="#050508"/>
                <path d="M2 17L12 22L22 17" stroke="#050508" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M2 12L12 17L22 12" stroke="#050508" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
        </div>
        <div class="hidden md:flex flex-col leading-none">
            <span class="text-sm font-black tracking-wide text-white group-hover:text-primary transition-colors">Dreamfield-Studio</span>
            <span class="text-[9px] font-semibold uppercase tracking-[0.18em] text-white/35 mt-0.5">AI Creative Suite</span>
        </div>
    `;
    logoContainer.onclick = () => navigate('image');

    const menu = document.createElement('nav');
    menu.className = 'flex items-center gap-0.5 sm:gap-1 text-[12px] md:text-[13px] font-bold text-secondary overflow-x-auto no-scrollbar min-w-0 flex-1';
    const items = [
        { label: t('nav.image'),     page: 'image' },
        { label: t('nav.video'),     page: 'video' },
        { label: t('nav.lipsync'),   page: 'lipsync' },
        { label: t('nav.cinema'),    page: 'cinema' },
        { label: t('nav.workflows'), page: 'workflows' },
        { label: t('nav.agents'),    page: 'agents' },
        { label: t('nav.mcpcli'),    page: 'mcp-cli' },
    ];

    const navLinks = {};
    const setActiveNav = (activePage) => {
        Object.entries(navLinks).forEach(([page, link]) => {
            const isActive = page === activePage;
            link.className = `px-2 sm:px-2.5 md:px-3 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                isActive
                    ? 'bg-white/15 text-white shadow-inner'
                    : 'text-white/55 hover:text-white hover:bg-white/5'
            }`;
        });
    };

    items.forEach(({ label, page }) => {
        const link = document.createElement('button');
        link.type = 'button';
        link.textContent = label;
        link.onclick = () => {
            setActiveNav(page);
            navigate(page);
        };
        navLinks[page] = link;
        menu.appendChild(link);
    });
    setActiveNav('image');

    window.addEventListener('navigate', (e) => {
        if (e.detail?.page && navLinks[e.detail.page]) {
            setActiveNav(e.detail.page);
        }
    });

    leftPart.appendChild(logoContainer);
    leftPart.appendChild(menu);

    const rightPart = document.createElement('div');
    rightPart.className = 'flex items-center gap-1.5 sm:gap-2 shrink-0 relative';

    // PWA Install App Button (Android Chrome / Edge / Desktop PWA)
    let deferredInstallPrompt = null;
    const installBtn = document.createElement('button');
    installBtn.id = 'pwa-install-btn';
    installBtn.type = 'button';
    installBtn.className = 'hidden items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-primary text-black text-[11px] font-black hover:brightness-110 transition-all';
    installBtn.innerHTML = `<span>⬇</span><span>Install App</span>`;
    installBtn.onclick = async () => {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice.catch(() => {});
        deferredInstallPrompt = null;
        installBtn.classList.add('hidden');
        installBtn.classList.remove('flex');
    };
    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredInstallPrompt = e;
        installBtn.classList.remove('hidden');
        installBtn.classList.add('flex');
    });
    window.addEventListener('appinstalled', () => {
        deferredInstallPrompt = null;
        installBtn.classList.add('hidden');
        installBtn.classList.remove('flex');
    });
    rightPart.appendChild(installBtn);

    // Live Queue Status Pill (aggregates across both Image & Video queues accurately)
    const queueCountsByType = {};
    const queuePill = document.createElement('div');
    queuePill.id = 'header-queue-pill';
    queuePill.className = 'hidden items-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-1.5 rounded-lg bg-primary/15 border border-primary/30 text-primary text-[11px] sm:text-xs font-bold';
    queuePill.innerHTML = `<span class="w-2 h-2 rounded-full bg-primary animate-pulse"></span><span id="header-queue-text">0 active</span>`;
    window.addEventListener('dreamfield:queue-update', (e) => {
        const { mediaType = 'image', active = 0, queued = 0 } = e.detail || {};
        queueCountsByType[mediaType] = { active, queued };
        const totals = Object.values(queueCountsByType).reduce(
            (acc, c) => ({ active: acc.active + (c.active || 0), queued: acc.queued + (c.queued || 0) }),
            { active: 0, queued: 0 }
        );
        const total = totals.active + totals.queued;
        if (total > 0) {
            queuePill.classList.remove('hidden');
            queuePill.classList.add('flex');
            const label = totals.queued > 0 ? `${totals.active} · +${totals.queued}` : `${totals.active} running`;
            const textEl = queuePill.querySelector('#header-queue-text');
            if (textEl) textEl.textContent = label;
        } else {
            queuePill.classList.add('hidden');
            queuePill.classList.remove('flex');
        }
    });
    rightPart.appendChild(queuePill);

    // ── Live API Funds / Credit Balance Box ───────────────────────────────────
    const balanceWrap = document.createElement('div');
    balanceWrap.className = 'relative hidden md:block';

    const balanceBtn = document.createElement('button');
    balanceBtn.id = 'header-balance-pill';
    balanceBtn.type = 'button';
    balanceBtn.title = 'Live API Funds & Today\'s Estimated Spend — click for breakdown';
    balanceBtn.className = 'flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-emerald-400/25 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-bold text-emerald-300 transition-all';
    balanceBtn.innerHTML = `
        <span>💰</span>
        <span id="header-balance-text">Funds</span>
    `;

    const balanceMenu = document.createElement('div');
    balanceMenu.id = 'header-balance-dropdown';
    balanceMenu.className = 'hidden absolute right-0 top-full mt-2 w-72 sm:w-80 rounded-2xl bg-[#0e0e16] border border-white/15 shadow-4xl p-4 z-[110] text-xs text-white';

    let latestSnapshot = getCachedBalances();
    let balanceLoading = false;

    const getCompactBalanceLabel = () => {
        const todaySpend = getTodaySpend();
        if (balanceLoading && !latestSnapshot) return '...';
        if (latestSnapshot && typeof latestSnapshot.totalUsd === 'number') return formatUsd(latestSnapshot.totalUsd);
        if (todaySpend.total > 0) return `Today ${formatUsd(todaySpend.total)}`;
        return 'Funds';
    };

    const renderBalanceUI = () => {
        const textEl = balanceBtn.querySelector('#header-balance-text');
        const todaySpend = getTodaySpend();
        if (textEl) textEl.textContent = getCompactBalanceLabel();

        const providers = latestSnapshot?.providers || [];
        const configured = providers.filter((p) => p.configured);
        const updatedText = latestSnapshot?.updatedAt
            ? `Updated ${new Date(latestSnapshot.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
            : 'Not synced yet';

        balanceMenu.innerHTML = `
            <div class="flex items-center justify-between pb-2.5 mb-2.5 border-b border-white/10">
                <div>
                    <div class="font-black text-white text-xs">API Funds & Credits</div>
                    <div class="text-[10px] text-white/40">${updatedText}</div>
                </div>
                <button id="bal-refresh-btn" type="button" class="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-primary font-bold text-[11px] ${balanceLoading ? 'opacity-50' : ''}">
                    ${balanceLoading ? 'Checking...' : '↻ Refresh'}
                </button>
            </div>

            <div class="flex flex-col gap-2 mb-3">
                ${configured.length === 0 ? `
                    <div class="p-3 rounded-xl bg-white/[0.03] border border-white/10 text-[11px] text-white/55 text-center">
                        Add API keys (Muapi, WaveSpeed, Siray) in Settings to see live credit balances here.
                    </div>
                ` : configured.map((p) => `
                    <div class="flex items-center justify-between px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10">
                        <div class="flex items-center gap-2 min-w-0">
                            <span class="w-2 h-2 rounded-full shrink-0" style="background:${p.color || '#22d3ee'}"></span>
                            <span class="font-bold text-white truncate">${p.name}</span>
                        </div>
                        <div class="text-right shrink-0">
                            ${p.ok
                                ? `<div class="font-mono font-black text-emerald-300">${p.unitLabel}</div>${p.bonus ? `<div class="text-[9px] text-amber-300">+${formatUsd(p.bonus)} bonus</div>` : ''}`
                                : `<div class="text-[10px] text-white/40" title="${String(p.error || '').replace(/"/g, '&quot;')}">${p.error ? 'Unavailable' : 'Configured'}</div>`
                            }
                        </div>
                    </div>
                `).join('')}
            </div>

            <div class="flex items-center justify-between px-3 py-2 rounded-xl bg-cyan-500/10 border border-cyan-500/20 mb-2.5">
                <span class="text-[11px] font-bold text-white/75">Today's Est. Spend (${todaySpend.count || 0} jobs)</span>
                <span class="font-mono font-black text-cyan-300">~${formatUsd(todaySpend.total || 0)}</span>
            </div>

            <div class="flex items-center justify-between">
                <span class="text-[10px] text-white/35">Auto-refreshes after generations</span>
                <button id="bal-open-keys" type="button" class="text-[11px] font-bold text-primary hover:underline">⚙ API Keys</button>
            </div>
        `;

        balanceMenu.querySelector('#bal-refresh-btn')?.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            await refreshBalances();
        });
        balanceMenu.querySelector('#bal-open-keys')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            balanceMenu.classList.add('hidden');
            document.body.appendChild(SettingsModal(null, 'api'));
        });
    };

    const refreshBalances = async () => {
        balanceLoading = true;
        renderBalanceUI();
        try {
            latestSnapshot = await fetchAllConfiguredBalances();
        } catch (_) { /* ignore */ }
        balanceLoading = false;
        renderBalanceUI();
    };

    balanceBtn.onclick = (e) => {
        e.stopPropagation();
        const willOpen = balanceMenu.classList.contains('hidden');
        balanceMenu.classList.toggle('hidden');
        if (willOpen) {
            renderBalanceUI();
            if (!latestSnapshot || Date.now() - (latestSnapshot.updatedAt || 0) > 60_000) {
                refreshBalances();
            }
        }
    };
    balanceMenu.addEventListener('click', (e) => e.stopPropagation());
    window.addEventListener('click', () => {
        balanceMenu.classList.add('hidden');
        closeMobileSettingsMenu();
    });
    window.addEventListener('dreamfield:balances-updated', (e) => {
        if (e.detail) latestSnapshot = e.detail;
        renderBalanceUI();
    });
    window.addEventListener('dreamfield:spend-updated', () => renderBalanceUI());
    window.addEventListener('dreamfield:providers-updated', () => refreshBalances());

    renderBalanceUI();
    // Quiet initial background balance sync shortly after startup
    setTimeout(() => { refreshBalances(); }, 900);

    balanceWrap.appendChild(balanceBtn);
    balanceWrap.appendChild(balanceMenu);
    rightPart.appendChild(balanceWrap);

    // Quick-open local output folder button (Electron only)
    if (window.dreamfield?.storage) {
        const folderBtn = document.createElement('button');
        folderBtn.type = 'button';
        folderBtn.className = 'hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/5 text-xs font-bold text-white/70 hover:text-white hover:bg-white/10 transition-colors';
        folderBtn.title = 'Open local output folder';
        folderBtn.innerHTML = `
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
            </svg>
            <span class="hidden lg:inline">Outputs</span>
        `;
        folderBtn.onclick = async () => {
            const cfg = await window.dreamfield.storage.getConfig();
            if (cfg?.outputDir) {
                window.dreamfield.storage.openFolder(cfg.outputDir);
            } else {
                document.body.appendChild(SettingsModal(null, 'storage'));
            }
        };
        rightPart.appendChild(folderBtn);
    }

    // Compact Mobile Settings Popover (100% solid opaque so underlying gallery text never bleeds through)
    const mobileSettingsBackdrop = document.createElement('div');
    mobileSettingsBackdrop.id = 'header-mobile-settings-backdrop';
    mobileSettingsBackdrop.className = 'hidden md:hidden fixed inset-0 bg-black/55 z-[190]';

    const mobileSettingsMenu = document.createElement('div');
    mobileSettingsMenu.id = 'header-mobile-settings-menu';
    mobileSettingsMenu.className = 'hidden md:hidden absolute right-0 top-full mt-2 w-60 rounded-2xl bg-[#0e0e16] border border-white/20 shadow-[0_20px_50px_rgba(0,0,0,0.92)] p-2.5 z-[200] text-xs text-white flex flex-col gap-1.5';
    mobileSettingsMenu.style.backgroundColor = '#0e0e16';
    mobileSettingsMenu.addEventListener('click', (e) => e.stopPropagation());

    const closeMobileSettingsMenu = () => {
        mobileSettingsMenu.classList.add('hidden');
        mobileSettingsBackdrop.classList.add('hidden');
    };
    mobileSettingsBackdrop.addEventListener('click', (e) => {
        e.stopPropagation();
        closeMobileSettingsMenu();
    });

    const renderMobileSettingsMenu = () => {
        const session = getAccountSession();
        const curLang = getLang();
        const balText = getCompactBalanceLabel();
        mobileSettingsMenu.innerHTML = `
            <button type="button" data-mact="settings" class="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-[#191926] hover:bg-[#242436] font-bold text-white text-left">
                <span>⚙ ${t('nav.settings')}</span>
                <span class="text-[10px] text-white/50">API / Cloud</span>
            </button>
            <button type="button" data-mact="account" class="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-[#151522] hover:bg-[#202032] font-bold text-white text-left">
                <span class="truncate">👤 ${session ? String(session.name || session.email || 'Account').replace(/</g, '&lt;') : 'Sign In & Sync'}</span>
                <span class="text-[10px] ${session ? 'text-emerald-400' : 'text-primary'}">${session ? '●' : 'OAuth'}</span>
            </button>
            <button type="button" data-mact="funds" class="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-[#0e2622] hover:bg-[#13352f] border border-emerald-400/25 font-bold text-emerald-300 text-left">
                <span>💰 API Funds</span>
                <span class="font-mono">${balText}</span>
            </button>
            <button type="button" data-mact="lang" class="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-[#151522] hover:bg-[#202032] font-bold text-white/80 text-left">
                <span>🌐 Language</span>
                <span class="text-white">${curLang === 'zh-CN' ? 'Switch to EN' : '切换中文'}</span>
            </button>
        `;
        mobileSettingsMenu.querySelector('[data-mact="settings"]').onclick = () => {
            closeMobileSettingsMenu();
            document.body.appendChild(SettingsModal());
        };
        mobileSettingsMenu.querySelector('[data-mact="account"]').onclick = () => {
            closeMobileSettingsMenu();
            openAccountModal(() => renderAccountBtn());
        };
        mobileSettingsMenu.querySelector('[data-mact="funds"]').onclick = () => {
            closeMobileSettingsMenu();
            document.body.appendChild(SettingsModal(null, 'api'));
        };
        mobileSettingsMenu.querySelector('[data-mact="lang"]').onclick = () => {
            closeMobileSettingsMenu();
            setLang(curLang === 'zh-CN' ? 'en' : 'zh-CN');
        };
    };

    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'flex items-center justify-center gap-2 px-2 md:px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 text-[12px] font-bold text-white/85 hover:text-white hover:bg-white/10 hover:border-white/20 transition-colors shrink-0 relative z-[201]';
    settingsBtn.title = t('web.settingsTitle');
    settingsBtn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>
        </svg>
        <span class="hidden md:inline">${t('nav.settings')}</span>
    `;
    settingsBtn.onclick = (e) => {
        e.stopPropagation();
        if (window.innerWidth < 768) {
            const willOpen = mobileSettingsMenu.classList.contains('hidden');
            if (willOpen) {
                renderMobileSettingsMenu();
                mobileSettingsMenu.classList.remove('hidden');
                mobileSettingsBackdrop.classList.remove('hidden');
            } else {
                closeMobileSettingsMenu();
            }
            return;
        }
        document.body.appendChild(SettingsModal());
    };

    // Language toggle button (desktop; folded into mobile gear menu on < md)
    const langBtn = document.createElement('button');
    langBtn.type = 'button';
    const currentLang = getLang();
    langBtn.className = 'hidden md:flex items-center px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/5 text-[12px] font-bold text-white/75 hover:text-white hover:bg-white/10 hover:border-white/20 transition-colors';
    langBtn.title = currentLang === 'zh-CN' ? t('web.switchToEn') : t('web.switchToZh');
    langBtn.textContent = currentLang === 'zh-CN' ? 'EN' : '中文';
    langBtn.onclick = () => setLang(currentLang === 'zh-CN' ? 'en' : 'zh-CN');

    // Account Sign-In / Cross-Device Sync Pill (desktop; folded into mobile gear menu on < md)
    const accountBtn = document.createElement('button');
    accountBtn.id = 'header-account-btn';
    accountBtn.type = 'button';
    const renderAccountBtn = () => {
        const session = getAccountSession();
        if (session) {
            const initial = String(session.name || session.email || 'U').slice(0, 1).toUpperCase();
            accountBtn.className = 'hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-primary/40 bg-primary/15 hover:bg-primary/25 text-[12px] font-bold text-white transition-colors max-w-[150px]';
            accountBtn.title = `Signed in via ${session.provider === 'twitter' ? 'X' : session.provider} (${session.email || session.name}) — click to sync keys & settings`;
            accountBtn.innerHTML = session.avatar
                ? `<img src="${String(session.avatar).replace(/"/g, '&quot;')}" class="w-4 h-4 rounded-full object-cover shrink-0"><span class="truncate">${String(session.name || 'Account').replace(/</g, '&lt;')}</span>`
                : `<span class="w-4 h-4 rounded-full bg-primary text-black text-[10px] font-black flex items-center justify-center shrink-0">${initial}</span><span class="truncate">${String(session.name || 'Account').replace(/</g, '&lt;')}</span>`;
        } else {
            accountBtn.className = 'hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-white/15 bg-white/10 hover:bg-white/20 text-[12px] font-bold text-white transition-colors';
            accountBtn.title = 'Sign in with Google, X, Facebook, or Apple to sync API keys & settings across devices';
            accountBtn.innerHTML = `<span>👤</span><span>Sign In</span>`;
        }
    };
    accountBtn.onclick = () => openAccountModal(() => renderAccountBtn());
    window.addEventListener('dreamfield:account-updated', renderAccountBtn);
    renderAccountBtn();

    rightPart.appendChild(langBtn);
    rightPart.appendChild(accountBtn);
    rightPart.appendChild(settingsBtn);
    rightPart.appendChild(mobileSettingsBackdrop);
    rightPart.appendChild(mobileSettingsMenu);

    navBar.appendChild(leftPart);
    navBar.appendChild(rightPart);

    header.appendChild(navBar);

    return header;
}
