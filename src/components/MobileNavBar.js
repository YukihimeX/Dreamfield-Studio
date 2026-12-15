import { SettingsModal } from './SettingsModal.js';

/**
 * Ergonomic thumb-zone Bottom Navigation Bar for Android & iOS (< md screens).
 * Respects iOS safe-area-inset-bottom and displays live active queue badge.
 */
export function MobileNavBar(navigate) {
    const nav = document.createElement('nav');
    nav.id = 'mobile-bottom-nav';
    nav.className = 'md:hidden w-full bg-[#09090f]/95 backdrop-blur-2xl border-t border-white/10 shrink-0 z-40 pb-safe';

    const row = document.createElement('div');
    row.className = 'grid grid-cols-5 h-16 px-1.5 items-center';

    const tabs = [
        {
            id: 'image',
            label: 'Image',
            icon: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`,
        },
        {
            id: 'video',
            label: 'Video',
            icon: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>`,
        },
        {
            id: 'lipsync',
            label: 'Audio',
            icon: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/></svg>`,
        },
        {
            id: 'cinema',
            label: 'Cinema',
            icon: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 8h20M7 4v4M17 4v4"/></svg>`,
        },
        {
            id: 'settings',
            label: 'Settings',
            icon: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
        },
    ];

    const btns = {};
    const setActive = (activeId) => {
        Object.entries(btns).forEach(([id, btn]) => {
            const active = id === activeId;
            btn.className = `flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl transition-all relative ${
                active ? 'text-primary bg-primary/10' : 'text-white/50 active:bg-white/5'
            }`;
        });
    };

    tabs.forEach((tab) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.innerHTML = `
            <div class="relative">
                ${tab.icon}
                ${tab.id === 'image' ? '<span id="mobile-nav-queue-dot" class="hidden absolute -top-1 -right-2 min-w-[14px] h-3.5 px-1 rounded-full bg-primary text-black text-[9px] font-black items-center justify-center">0</span>' : ''}
            </div>
            <span class="text-[10px] font-bold leading-none">${tab.label}</span>
        `;
        btn.onclick = () => {
            if (tab.id === 'settings') {
                document.body.appendChild(SettingsModal(null, 'cloud'));
                return;
            }
            setActive(tab.id);
            navigate(tab.id);
        };
        btns[tab.id] = btn;
        row.appendChild(btn);
    });

    setActive('image');

    window.addEventListener('navigate', (e) => {
        if (e.detail?.page && btns[e.detail.page]) setActive(e.detail.page);
    });

    window.addEventListener('dreamfield:queue-update', (e) => {
        const total = (e.detail?.active || 0) + (e.detail?.queued || 0);
        const dot = nav.querySelector('#mobile-nav-queue-dot');
        if (!dot) return;
        if (total > 0) {
            dot.textContent = String(total);
            dot.classList.remove('hidden');
            dot.classList.add('flex');
        } else {
            dot.classList.add('hidden');
            dot.classList.remove('flex');
        }
    });

    nav.appendChild(row);
    return nav;
}
