/**
 * Dreamfield-Studio Theme Manager
 * Supports 'dark' (default), 'light' (White), and 'system' (auto-matches device preference).
 */

export const THEME_STORAGE_KEY = 'dreamfield_theme';
export const VALID_THEMES = ['dark', 'light', 'system'];

let mediaListenerAttached = false;

export function getThemePreference() {
    if (typeof localStorage === 'undefined') return 'dark';
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    return VALID_THEMES.includes(raw) ? raw : 'dark';
}

export function getSystemPrefersLight() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    try {
        return Boolean(window.matchMedia('(prefers-color-scheme: light)').matches);
    } catch (_) {
        return false;
    }
}

export function resolveEffectiveTheme(preference = getThemePreference(), systemPrefersLight = getSystemPrefersLight()) {
    const pref = VALID_THEMES.includes(preference) ? preference : 'dark';
    if (pref === 'system') return systemPrefersLight ? 'light' : 'dark';
    return pref;
}

export function applyTheme(preference = getThemePreference()) {
    const pref = VALID_THEMES.includes(preference) ? preference : 'dark';
    const effective = resolveEffectiveTheme(pref);

    if (typeof document !== 'undefined') {
        const root = document.documentElement;
        root.setAttribute('data-theme', effective);
        root.setAttribute('data-theme-pref', pref);
        root.classList.toggle('theme-light', effective === 'light');
        root.classList.toggle('theme-dark', effective !== 'light');

        const metaTheme = document.querySelector('meta[name="theme-color"]');
        if (metaTheme) {
            metaTheme.setAttribute('content', effective === 'light' ? '#f8fafc' : '#050508');
        }
    }

    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        try {
            window.dispatchEvent(new CustomEvent('dreamfield:theme-changed', {
                detail: { preference: pref, effective },
            }));
        } catch (_) { /* ignore in non-DOM envs */ }
    }

    return effective;
}

export function setThemePreference(preference) {
    const pref = VALID_THEMES.includes(preference) ? preference : 'dark';
    if (typeof localStorage !== 'undefined') {
        localStorage.setItem(THEME_STORAGE_KEY, pref);
    }
    return applyTheme(pref);
}

export function initTheme() {
    const effective = applyTheme(getThemePreference());
    if (!mediaListenerAttached && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        try {
            const mq = window.matchMedia('(prefers-color-scheme: light)');
            const onChange = () => {
                if (getThemePreference() === 'system') applyTheme('system');
            };
            if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
            else if (typeof mq.addListener === 'function') mq.addListener(onChange);
            mediaListenerAttached = true;
        } catch (_) { /* ignore */ }
    }
    return effective;
}
