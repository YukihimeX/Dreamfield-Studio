/**
 * Proportional square and rectangle SVG & symbol helpers for aspect ratios
 * (e.g., 1:1 square, 16:9 / 4:3 / 3:2 / 21:9 horizontal rectangles,
 *  9:16 / 3:4 / 2:3 vertical rectangles, and auto frame).
 */

export function parseAspectRatioDimensions(ratioStr, maxBox = 14) {
    const raw = String(ratioStr || '1:1').trim().toLowerCase();
    if (raw === 'auto' || raw === 'match_input_image' || raw === 'original') {
        return { kind: 'auto', width: maxBox, height: maxBox, w: 1, h: 1 };
    }
    const m = /^(\d+(?:\.\d+)?)\s*[:xX/]\s*(\d+(?:\.\d+)?)$/.exec(raw);
    if (!m) {
        return { kind: 'square', width: Math.round(maxBox * 0.8), height: Math.round(maxBox * 0.8), w: 1, h: 1 };
    }
    const w = parseFloat(m[1]);
    const h = parseFloat(m[2]);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
        return { kind: 'square', width: Math.round(maxBox * 0.8), height: Math.round(maxBox * 0.8), w: 1, h: 1 };
    }
    const ratio = w / h;
    let kind = 'square';
    if (ratio > 1.05) kind = 'landscape';
    else if (ratio < 0.95) kind = 'portrait';

    let rectW;
    let rectH;
    if (kind === 'square') {
        rectW = Math.round(maxBox * 0.78);
        rectH = rectW;
    } else if (kind === 'landscape') {
        rectW = maxBox;
        rectH = Math.max(5, Math.round(maxBox / Math.min(ratio, 2.5)));
    } else {
        rectH = maxBox;
        rectW = Math.max(5, Math.round(maxBox * Math.max(ratio, 0.4)));
    }

    return { kind, width: rectW, height: rectH, w, h };
}

/**
 * Returns a crisp inline SVG square or rectangle icon scaled to the aspect ratio.
 */
export function renderAspectRatioIcon(ratioStr, { size = 14, className = 'inline-block shrink-0' } = {}) {
    const { kind, width, height } = parseAspectRatioDimensions(ratioStr, size);
    const viewW = size + 2;
    const viewH = size + 2;
    const x = ((viewW - width) / 2).toFixed(1);
    const y = ((viewH - height) / 2).toFixed(1);

    if (kind === 'auto') {
        return `<svg width="${viewW}" height="${viewH}" viewBox="0 0 ${viewW} ${viewH}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2.5 2" class="${className}" aria-hidden="true"><rect x="2" y="2" width="${size - 2}" height="${size - 2}" rx="2"/></svg>`;
    }

    return `<svg width="${viewW}" height="${viewH}" viewBox="0 0 ${viewW} ${viewH}" fill="none" stroke="currentColor" stroke-width="1.6" class="${className}" aria-hidden="true"><rect x="${x}" y="${y}" width="${width}" height="${height}" rx="1.8"/></svg>`;
}

/**
 * Returns a Unicode symbol representation for plain-text contexts (<option>, tooltips).
 * Square: ◻, Horizontal rectangle: ▭, Vertical rectangle: ▯
 */
export function getAspectRatioSymbol(ratioStr) {
    const { kind } = parseAspectRatioDimensions(ratioStr);
    if (kind === 'landscape') return '▭';
    if (kind === 'portrait') return '▯';
    if (kind === 'auto') return '⬚';
    return '◻';
}
