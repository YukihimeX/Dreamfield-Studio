/**
 * Professional Magazine / Portrait & Latest Smartphone Camera, Lens, and Aperture Presets.
 * Pure JS (zero DOM dependencies) so prompts can be previewed, persisted, and unit-tested.
 */

export const PRO_CAMERAS = [
    { id: '', label: 'None (Auto)', group: 'none', prompt: '' },

    // ── Professional Magazine, Fashion & Portrait Cameras ────────────────────
    {
        id: 'hasselblad_x2d_100c',
        label: 'Hasselblad X2D 100C (Medium Format)',
        group: 'editorial',
        prompt: 'shot on Hasselblad X2D 100C medium format camera, natural Hasselblad color science, rich skin tones, editorial magazine quality',
    },
    {
        id: 'hasselblad_h6d_100c',
        label: 'Hasselblad H6D-100c (Commercial Studio)',
        group: 'editorial',
        prompt: 'shot on Hasselblad H6D-100c medium format studio camera, crisp high-fashion commercial detail, creamy tonal transitions',
    },
    {
        id: 'phase_one_iq4_150mp',
        label: 'Phase One IQ4 150MP (Luxury Editorial)',
        group: 'editorial',
        prompt: 'shot on Phase One IQ4 150MP digital back, ultra-high resolution Vogue cover editorial clarity, impeccable micro-contrast',
    },
    {
        id: 'fujifilm_gfx_100_ii',
        label: 'Fujifilm GFX 100 II (Medium Format)',
        group: 'editorial',
        prompt: 'shot on Fujifilm GFX 100 II medium format camera, smooth tonal gradation, refined portrait color depth',
    },
    {
        id: 'leica_m11',
        label: 'Leica M11 (Rangefinder Portrait)',
        group: 'editorial',
        prompt: 'shot on Leica M11 rangefinder camera, unmistakable Leica micro-contrast and timeless editorial color rendition',
    },
    {
        id: 'leica_sl3',
        label: 'Leica SL3 (Full-Frame Editorial)',
        group: 'editorial',
        prompt: 'shot on Leica SL3 full-frame camera, glossy European fashion magazine look, crisp optical clarity',
    },
    {
        id: 'canon_eos_r5_ii',
        label: 'Canon EOS R5 Mark II (Beauty & Portrait)',
        group: 'editorial',
        prompt: 'shot on Canon EOS R5 Mark II, flattering warm natural skin tones, professional magazine beauty portrait photography',
    },
    {
        id: 'sony_a7r_v',
        label: 'Sony A7R V (Studio Commercial)',
        group: 'editorial',
        prompt: 'shot on Sony A7R V full-frame camera, razor-sharp commercial studio detail, accurate modern editorial color',
    },
    {
        id: 'nikon_z8',
        label: 'Nikon Z8 (Fashion & Location)',
        group: 'editorial',
        prompt: 'shot on Nikon Z8 full-frame camera, high-dynamic-range fashion editorial lighting, crisp eye focus',
    },
    {
        id: 'mamiya_rz67',
        label: 'Mamiya RZ67 Pro II (6×7 Medium Format Film)',
        group: 'editorial',
        prompt: 'shot on Mamiya RZ67 Pro II 6x7 medium format film camera, Kodak Portra 400 film stock, subtle organic grain, dreamy editorial skin tones',
    },
    {
        id: 'contax_g2',
        label: 'Contax G2 (35mm Fashion Film)',
        group: 'editorial',
        prompt: 'shot on Contax G2 35mm film camera, candid luxury fashion editorial aesthetic, natural film grain and warm highlights',
    },
    {
        id: 'arri_alexa_35',
        label: 'ARRI Alexa 35 (Cinema Still)',
        group: 'editorial',
        prompt: 'captured on ARRI Alexa 35 cinema camera, cinematic filmic highlight roll-off, theatrical magazine portrait',
    },

    // ── Latest Smartphone Cameras (Selfies & Candid Portraits) ───────────────
    {
        id: 'iphone_17_pro_max',
        label: 'iPhone 17 Pro Max (Flagship Selfie/Portrait)',
        group: 'smartphone',
        prompt: 'captured on iPhone 17 Pro Max camera, authentic computational HDR, natural realistic skin texture, candid smartphone portrait',
    },
    {
        id: 'iphone_16_pro_max',
        label: 'iPhone 16 Pro Max (ProRAW Candid)',
        group: 'smartphone',
        prompt: 'captured on iPhone 16 Pro Max ProRAW, authentic candid lifestyle photo, balanced highlights, natural skin pores',
    },
    {
        id: 'samsung_s25_ultra',
        label: 'Samsung Galaxy S25 Ultra',
        group: 'smartphone',
        prompt: 'captured on Samsung Galaxy S25 Ultra camera, crisp flagship smartphone portrait mode, clean dynamic range, natural daylight',
    },
    {
        id: 'pixel_10_pro',
        label: 'Google Pixel 10 Pro (Real Tone)',
        group: 'smartphone',
        prompt: 'captured on Google Pixel 10 Pro, authentic Pixel Real Tone skin color accuracy, candid handheld smartphone aesthetic',
    },
    {
        id: 'xiaomi_15_ultra',
        label: 'Xiaomi 15 Ultra (Leica Mobile)',
        group: 'smartphone',
        prompt: 'captured on Xiaomi 15 Ultra Leica smartphone camera, contrasty mobile street portrait look, natural vignette',
    },
    {
        id: 'vivo_x200_ultra',
        label: 'Vivo X200 Ultra (Zeiss Portrait)',
        group: 'smartphone',
        prompt: 'captured on Vivo X200 Ultra Zeiss portrait camera, silky mobile portrait bokeh, flattering natural face rendering',
    },
];

export const PRO_LENSES = [
    { id: '', label: 'None (Auto)', group: 'none', prompt: '', builtInAperture: '' },

    // ── Professional Portrait & Editorial Lenses ─────────────────────────────
    { id: '85mm_1_2', label: '85mm f/1.2 Portrait Prime', group: 'pro', prompt: '85mm prime portrait lens, flattering facial compression', builtInAperture: 'f/1.2' },
    { id: '105mm_1_4', label: '105mm f/1.4 Headshot Prime', group: 'pro', prompt: '105mm telephoto portrait lens, magazine headshot separation', builtInAperture: 'f/1.4' },
    { id: '135mm_1_8', label: '135mm f/1.8 Telephoto Prime', group: 'pro', prompt: '135mm telephoto lens, dreamy background compression', builtInAperture: 'f/1.8' },
    { id: '110mm_2_0_mf', label: '110mm f/2 Medium Format Prime', group: 'pro', prompt: '110mm medium format portrait lens, signature creamy roll-off', builtInAperture: 'f/2.0' },
    { id: '80mm_1_9_mf', label: '80mm f/1.9 Classic MF Film Lens', group: 'pro', prompt: '80mm medium format film lens, gentle vintage falloff', builtInAperture: 'f/1.9' },
    { id: '50mm_1_2', label: '50mm f/1.2 Standard Prime', group: 'pro', prompt: '50mm standard prime lens, natural eye perspective', builtInAperture: 'f/1.2' },
    { id: '35mm_1_4', label: '35mm f/1.4 Environmental Editorial', group: 'pro', prompt: '35mm wide editorial prime lens, immersive environmental portrait', builtInAperture: 'f/1.4' },
    { id: '24mm_1_4', label: '24mm f/1.4 Wide Fashion', group: 'pro', prompt: '24mm wide-angle lens, dramatic full-body fashion framing', builtInAperture: 'f/1.4' },
    { id: '70_200_2_8', label: '70-200mm f/2.8 Studio/Runway Zoom', group: 'pro', prompt: '70-200mm telephoto zoom lens, crisp fashion runway compression', builtInAperture: 'f/2.8' },

    // ── Smartphone Optics ────────────────────────────────────────────────────
    { id: 'selfie_23mm', label: 'Front Selfie Camera (23mm Wide)', group: 'smartphone', prompt: '23mm front-facing smartphone selfie camera, casual arm-length framing', builtInAperture: 'f/1.8' },
    { id: 'phone_24mm_main', label: 'Smartphone 1× Main (24mm)', group: 'smartphone', prompt: '24mm smartphone main wide lens, authentic handheld perspective', builtInAperture: 'f/1.7' },
    { id: 'phone_85mm_tele', label: 'Smartphone 3×–5× Portrait Tele', group: 'smartphone', prompt: 'smartphone telephoto portrait lens, soft computational background blur', builtInAperture: 'f/2.0' },
];

export const PRO_APERTURES = [
    { id: '', label: 'Auto', prompt: '' },
    { id: 'f/1.2', label: 'f/1.2 — Ultra-shallow dreamy bokeh', prompt: 'shot at f/1.2, razor-thin depth of field, ultra-creamy dreamy bokeh' },
    { id: 'f/1.4', label: 'f/1.4 — Creamy portrait bokeh', prompt: 'shot at f/1.4, very shallow depth of field, soft creamy bokeh' },
    { id: 'f/1.8', label: 'f/1.8 — Natural soft background', prompt: 'shot at f/1.8, shallow depth of field, soft background blur' },
    { id: 'f/2.0', label: 'f/2.0 — Classic portrait separation', prompt: 'shot at f/2.0, balanced portrait separation, sharp eyelashes' },
    { id: 'f/2.8', label: 'f/2.8 — Editorial fashion sharp', prompt: 'shot at f/2.8, sharp face and eyes with smooth background falloff' },
    { id: 'f/4', label: 'f/4 — Clean magazine studio', prompt: 'shot at f/4, crisp editorial detail across face and wardrobe' },
    { id: 'f/5.6', label: 'f/5.6 — Commercial beauty sharp', prompt: 'shot at f/5.6, tack-sharp commercial beauty studio focus' },
    { id: 'f/8', label: 'f/8 — Studio sweet spot', prompt: 'shot at f/8, edge-to-edge crisp magazine studio sharpness' },
    { id: 'f/11', label: 'f/11 — Deep focus editorial', prompt: 'shot at f/11, deep depth of field, sharp subject and set' },
    { id: 'f/16', label: 'f/16 — Full scene clarity', prompt: 'shot at f/16, maximum foreground-to-background sharpness' },
];

export const QUICK_CAMERA_KITS = [
    { id: 'vogue_cover', label: '📖 Vogue Cover', cameraId: 'hasselblad_x2d_100c', lensId: '110mm_2_0_mf', apertureId: 'f/2.8' },
    { id: 'beauty_headshot', label: '💄 Beauty Studio', cameraId: 'phase_one_iq4_150mp', lensId: '105mm_1_4', apertureId: 'f/5.6' },
    { id: 'creamy_portrait', label: '✨ Creamy Bokeh', cameraId: 'canon_eos_r5_ii', lensId: '85mm_1_2', apertureId: 'f/1.2' },
    { id: 'portra_film', label: '🎞 Portra Film', cameraId: 'mamiya_rz67', lensId: '80mm_1_9_mf', apertureId: 'f/2.0' },
    { id: 'iphone_selfie', label: '🤳 iPhone Selfie', cameraId: 'iphone_17_pro_max', lensId: 'selfie_23mm', apertureId: 'f/1.8' },
    { id: 'pixel_candid', label: '📱 Pixel Candid', cameraId: 'pixel_10_pro', lensId: 'phone_24mm_main', apertureId: 'f/1.8' },
    { id: 'zeiss_mobile', label: '🔮 Zeiss Mobile', cameraId: 'vivo_x200_ultra', lensId: 'phone_85mm_tele', apertureId: 'f/2.0' },
];

export function getCameraById(id) {
    return PRO_CAMERAS.find((c) => c.id === id) || PRO_CAMERAS[0];
}

export function getLensById(id) {
    return PRO_LENSES.find((l) => l.id === id) || PRO_LENSES[0];
}

export function getApertureById(id) {
    return PRO_APERTURES.find((a) => a.id === id) || PRO_APERTURES[0];
}

/**
 * Builds the concise camera/lens/aperture prompt suffix from user selections.
 * Returns '' if disabled or no option is selected.
 */
export function buildCameraPromptSuffix({ enabled = false, cameraId = '', lensId = '', apertureId = '' } = {}) {
    if (!enabled) return '';
    const parts = [];
    const cam = getCameraById(cameraId);
    const lens = getLensById(lensId);
    const ap = getApertureById(apertureId);

    if (cam?.prompt) parts.push(cam.prompt);
    if (lens?.prompt) parts.push(lens.prompt);
    if (ap?.prompt) parts.push(ap.prompt);
    return parts.join(', ');
}

/**
 * Appends the active camera/lens/aperture prompt suffix onto a base prompt cleanly.
 */
export function appendCameraToPrompt(basePrompt, cameraSettings = {}) {
    const clean = String(basePrompt || '').trim();
    const suffix = buildCameraPromptSuffix(cameraSettings);
    if (!suffix) return clean;
    if (!clean) return suffix;
    // Prevent duplicate injection when user reuses a prompt that already contains this exact suffix
    if (clean.toLowerCase().includes(suffix.toLowerCase())) return clean;
    return `${clean}, ${suffix}`;
}

/**
 * Short display badge label for the composer button (e.g. "Hasselblad X2D · f/2.8").
 */
export function getCameraShortSummary({ enabled = false, cameraId = '', lensId = '', apertureId = '' } = {}) {
    if (!enabled) return '';
    const bits = [];
    const cam = getCameraById(cameraId);
    const lens = getLensById(lensId);
    if (cam?.id) {
        bits.push(cam.label.split(' (')[0].replace(/^Samsung Galaxy /, 'Galaxy ').replace(/^Google Pixel /, 'Pixel '));
    } else if (lens?.id) {
        bits.push(lens.label.split(' ')[0]);
    }
    if (apertureId) bits.push(apertureId);
    return bits.join(' · ');
}
