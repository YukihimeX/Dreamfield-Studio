/**
 * Smart Zero-Crop Multi-Image Auto-Merger for Dreamfield-Studio.
 *
 * Designed specifically to save per-input-image API costs (e.g. Seedream 5.5,
 * Kling Image 4.0, Nano Banana, etc.) without ever cropping or using rigid templates:
 *  1. Preserves every image's original pixel dimensions UNLESS images differ too much
 *     in size (max/min geometric size ratio > sizeVarianceThreshold, default 1.6×).
 *  2. When sizes differ too much, averages all image sizes so larger images scale down
 *     and smaller images scale up toward the mean — keeping each image's exact original
 *     aspect ratio with ZERO cropping.
 *  3. Automatically chooses the cleanest multi-row layout with minimal wasted space.
 *  4. Enforces a hard maximum bounding box of 5000 × 5000 px (scaling uniformly down
 *     if exceeded).
 *  5. Exports as compressed JPEG to minimize upload size & bandwidth.
 */

export const DEFAULT_MAX_MERGE_DIMENSION = 5000;
export const DEFAULT_SIZE_VARIANCE_THRESHOLD = 1.6;
export const DEFAULT_MERGE_GAP = 8;

/**
 * Pure layout calculator (unit-testable in Node without DOM).
 *
 * @param {Array<{ width: number, height: number }>} sizes
 * @param {object} [options]
 * @returns {{
 *   canvasWidth: number,
 *   canvasHeight: number,
 *   normalized: boolean,
 *   capped: boolean,
 *   rows: number,
 *   placements: Array<{ index: number, x: number, y: number, width: number, height: number, origWidth: number, origHeight: number }>
 * }}
 */
export function computeSmartMergeLayout(sizes, options = {}) {
    if (!Array.isArray(sizes) || sizes.length === 0) {
        throw new Error('At least one image is required to compute a merge layout.');
    }

    const maxDimension = Math.max(256, Number(options.maxDimension) || DEFAULT_MAX_MERGE_DIMENSION);
    const gap = Math.max(0, Number.isFinite(options.gap) ? Number(options.gap) : DEFAULT_MERGE_GAP);
    const varianceThreshold = Math.max(1.05, Number(options.sizeVarianceThreshold) || DEFAULT_SIZE_VARIANCE_THRESHOLD);

    // Sanitize dimensions
    const clean = sizes.map((s, index) => ({
        index,
        origWidth: Math.max(1, Math.round(Number(s.width) || 1024)),
        origHeight: Math.max(1, Math.round(Number(s.height) || 1024)),
    }));

    // Step 1: Decide whether to keep original sizes or normalize toward the average size
    const diags = clean.map((it) => Math.sqrt(it.origWidth * it.origHeight));
    const minDiag = Math.min(...diags);
    const maxDiag = Math.max(...diags);
    const sizeRatio = minDiag > 0 ? maxDiag / minDiag : 1;
    const shouldNormalize = clean.length >= 2 && sizeRatio > varianceThreshold;
    const avgDiag = diags.reduce((a, b) => a + b, 0) / diags.length;

    const working = clean.map((it, idx) => {
        if (!shouldNormalize) {
            return { ...it, w: it.origWidth, h: it.origHeight };
        }
        const scale = avgDiag / diags[idx];
        return {
            ...it,
            w: Math.max(1, Math.round(it.origWidth * scale)),
            h: Math.max(1, Math.round(it.origHeight * scale)),
        };
    });

    // Step 2: Evaluate balanced row partitions (1..N rows) with zero cropping & minimal empty space
    const n = working.length;
    const candidateRowCounts = [];
    for (let r = 1; r <= n; r++) candidateRowCounts.push(r);

    let bestLayout = null;
    for (const rowCount of candidateRowCounts) {
        // Partition items evenly across rowCount rows preserving user's attachment order
        const rows = [];
        let cursor = 0;
        for (let r = 0; r < rowCount; r++) {
            const remainingItems = n - cursor;
            const remainingRows = rowCount - r;
            const take = Math.ceil(remainingItems / remainingRows);
            rows.push(working.slice(cursor, cursor + take));
            cursor += take;
        }

        const rowMetrics = rows.map((row) => {
            const rowW = row.reduce((sum, it) => sum + it.w, 0) + gap * Math.max(0, row.length - 1);
            const rowH = Math.max(...row.map((it) => it.h));
            return { row, rowW, rowH };
        });

        const totalW = Math.max(...rowMetrics.map((m) => m.rowW));
        const totalH = rowMetrics.reduce((sum, m) => sum + m.rowH, 0) + gap * Math.max(0, rowMetrics.length - 1);
        const totalImgArea = working.reduce((sum, it) => sum + it.w * it.h, 0);
        const canvasArea = Math.max(1, totalW * totalH);
        const fillRatio = totalImgArea / canvasArea; // higher is better (less wasted space)
        const aspectPenalty = Math.max(totalW / totalH, totalH / totalW); // closer to 1 is better

        // Score balances minimal empty space and reasonable aspect ratio (avoids super skinny strips)
        const score = (1 - fillRatio) * 2.2 + Math.max(0, aspectPenalty - 1.5) * 0.45;

        if (!bestLayout || score < bestLayout.score) {
            const placements = [];
            let curY = 0;
            for (const { row, rowW, rowH } of rowMetrics) {
                // Horizontally center narrower rows, vertically center shorter images in the row
                let curX = Math.floor((totalW - rowW) / 2);
                for (const it of row) {
                    const offsetY = Math.floor((rowH - it.h) / 2);
                    placements.push({
                        index: it.index,
                        x: curX,
                        y: curY + offsetY,
                        width: it.w,
                        height: it.h,
                        origWidth: it.origWidth,
                        origHeight: it.origHeight,
                    });
                    curX += it.w + gap;
                }
                curY += rowH + gap;
            }

            bestLayout = {
                score,
                rows: rowCount,
                canvasWidth: totalW,
                canvasHeight: totalH,
                placements,
            };
        }
    }

    // Step 3: Enforce hard maxDimension (default 5000 × 5000 px) without changing aspect ratios
    let canvasWidth = bestLayout.canvasWidth;
    let canvasHeight = bestLayout.canvasHeight;
    let placements = bestLayout.placements;
    let capped = false;

    if (canvasWidth > maxDimension || canvasHeight > maxDimension) {
        capped = true;
        const capScale = Math.min(maxDimension / canvasWidth, maxDimension / canvasHeight);
        canvasWidth = Math.min(maxDimension, Math.max(1, Math.floor(canvasWidth * capScale)));
        canvasHeight = Math.min(maxDimension, Math.max(1, Math.floor(canvasHeight * capScale)));
        placements = placements.map((p) => ({
            ...p,
            x: Math.round(p.x * capScale),
            y: Math.round(p.y * capScale),
            width: Math.max(1, Math.round(p.width * capScale)),
            height: Math.max(1, Math.round(p.height * capScale)),
        }));
    }

    return {
        canvasWidth,
        canvasHeight,
        normalized: shouldNormalize,
        capped,
        rows: bestLayout.rows,
        placements,
    };
}

function loadImageElement(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`Failed to decode reference image for merging.`));
        img.src = src;
    });
}

async function resolveLoadableImage(ref) {
    const primary = typeof ref === 'string' ? ref : (ref.url || ref.thumbnail);
    const fallback = typeof ref === 'object' ? (ref.thumbnail || ref.url) : '';
    try {
        return await loadImageElement(primary);
    } catch (_) {
        if (fallback && fallback !== primary) {
            return loadImageElement(fallback);
        }
        // Try fetching as blob to avoid tainted-canvas CORS issues when possible
        const resp = await fetch(primary);
        if (!resp.ok) throw new Error(`Could not fetch image for merge (HTTP ${resp.status})`);
        const blob = await resp.blob();
        const objUrl = URL.createObjectURL(blob);
        try {
            return await loadImageElement(objUrl);
        } finally {
            setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
        }
    }
}

/**
 * Merges 2+ reference images into a single zero-crop, size-normalized JPEG
 * capped at 5000×5000 px so multi-reference models (like Seedream 5.5) only bill 1 input image!
 */
export async function mergeReferenceImagesToJpeg(refImages, options = {}) {
    if (!Array.isArray(refImages) || refImages.length < 2) {
        throw new Error('Select at least 2 reference images to merge.');
    }

    const maxDimension = options.maxDimension || DEFAULT_MAX_MERGE_DIMENSION;
    const quality = typeof options.quality === 'number' ? options.quality : 0.9;
    const background = options.background || '#0b0b10';

    const loadedImgs = [];
    for (const ref of refImages) {
        loadedImgs.push(await resolveLoadableImage(ref));
    }

    const sizes = loadedImgs.map((img) => ({
        width: img.naturalWidth || img.width || 1024,
        height: img.naturalHeight || img.height || 1024,
    }));

    const layout = computeSmartMergeLayout(sizes, {
        maxDimension,
        gap: options.gap ?? DEFAULT_MERGE_GAP,
        sizeVarianceThreshold: options.sizeVarianceThreshold ?? DEFAULT_SIZE_VARIANCE_THRESHOLD,
    });

    const canvas = document.createElement('canvas');
    canvas.width = layout.canvasWidth;
    canvas.height = layout.canvasHeight;

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    for (const p of layout.placements) {
        const img = loadedImgs[p.index];
        ctx.drawImage(img, p.x, p.y, p.width, p.height);
    }

    const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Canvas JPEG export failed'))),
            'image/jpeg',
            quality
        );
    });

    const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Failed reading merged JPEG'));
        reader.readAsDataURL(blob);
    });

    const filename = `dreamfield-merged-${refImages.length}x-${layout.canvasWidth}x${layout.canvasHeight}.jpg`;
    const file = typeof File !== 'undefined'
        ? new File([blob], filename, { type: 'image/jpeg' })
        : blob;

    return {
        dataUrl,
        blob,
        file,
        filename,
        width: layout.canvasWidth,
        height: layout.canvasHeight,
        count: refImages.length,
        sizeBytes: blob.size,
        normalized: layout.normalized,
        capped: layout.capped,
        rows: layout.rows,
    };
}
