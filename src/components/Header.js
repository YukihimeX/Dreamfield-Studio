import { SettingsModal } from './SettingsModal.js';
import { t, getLang, setLang } from '../lib/i18n.js';

export function Header(navigate) {
    const header = document.createElement('header');
    header.className = 'w-full flex flex-col z-50 sticky top-0 bg-[#07070a]/95 backdrop-blur-xl pt-safe';

    const navBar = document.createElement('div');
    navBar.className = 'w-full h-14 flex items-center justify-between px-3 sm:px-4 md:px-6 border-b border-white/10';

    const leftPart = document.createElement('div');
    leftPart.className = 'flex items-center gap-4 md:gap-6 min-w-0';

    // Brand Logo + Wordmark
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
        <div class="flex flex-col leading-none">
            <span class="text-[13px] sm:text-sm font-black tracking-wide text-white group-hover:text-primary transition-colors">Dreamfield-Studio</span>
            <span class="hidden sm:inline text-[9px] font-semibold uppercase tracking-[0.18em] text-white/35 mt-0.5">AI Creative Suite</span>
        </div>
    `;
    logoContainer.onclick = () => navigate('image');

    const menu = document.createElement('nav');
    menu.className = 'hidden md:flex items-center gap-1 text-[13px] font-bold text-secondary overflow-x-auto no-scrollbar';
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
            link.className = `px-3 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                isActive
                    ? 'bg-white/10 text-white shadow-inner'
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
    rightPart.className = 'flex items-center gap-1.5 sm:gap-2.5 shrink-0';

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

    // Live Queue Status Pill (updates automatically via custom event)
    const queuePill = document.createElement('div');
    queuePill.id = 'header-queue-pill';
    queuePill.className = 'hidden items-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-1.5 rounded-lg bg-primary/15 border border-primary/30 text-primary text-[11px] sm:text-xs font-bold';
    queuePill.innerHTML = `<span class="w-2 h-2 rounded-full bg-primary animate-pulse"></span><span id="header-queue-text">0 active</span>`;
    window.addEventListener('dreamfield:queue-update', (e) => {
        const { active = 0, queued = 0 } = e.detail || {};
        const total = active + queued;
        if (total > 0) {
            queuePill.classList.remove('hidden');
            queuePill.classList.add('flex');
            const label = queued > 0 ? `${active} · +${queued}` : `${active} running`;
            const textEl = queuePill.querySelector('#header-queue-text');
            if (textEl) textEl.textContent = label;
        } else {
            queuePill.classList.add('hidden');
            queuePill.classList.remove('flex');
        }
    });
    rightPart.appendChild(queuePill);

    // Quick-open local output folder button (Electron only)
    if (window.dreamfield?.storage) {
        const folderBtn = document.createElement('button');
        folderBtn.type = 'button';
        folderBtn.className = 'hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/5 text-xs font-bold text-white/70 hover:text-white hover:bg-white/10 transition-colors';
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

    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 text-[12px] font-bold text-white/85 hover:text-white hover:bg-white/10 hover:border-white/20 transition-colors';
    settingsBtn.title = t('web.settingsTitle');
    settingsBtn.innerHTML = `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>
        </svg>
        <span class="hidden sm:inline">${t('nav.settings')}</span>
    `;
    settingsBtn.onclick = () => {
        document.body.appendChild(SettingsModal());
    };

    // Language toggle button
    const langBtn = document.createElement('button');
    langBtn.type = 'button';
    const currentLang = getLang();
    langBtn.className = 'flex items-center px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/5 text-[12px] font-bold text-white/75 hover:text-white hover:bg-white/10 hover:border-white/20 transition-colors';
    langBtn.title = currentLang === 'zh-CN' ? t('web.switchToEn') : t('web.switchToZh');
    langBtn.textContent = currentLang === 'zh-CN' ? 'EN' : '中文';
    langBtn.onclick = () => setLang(currentLang === 'zh-CN' ? 'en' : 'zh-CN');

    rightPart.appendChild(langBtn);
    rightPart.appendChild(settingsBtn);

    navBar.appendChild(leftPart);
    navBar.appendChild(rightPart);

    header.appendChild(navBar);

    return header;
}
