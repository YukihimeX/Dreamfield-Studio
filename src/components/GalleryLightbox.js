import { downloadImage } from '../../packages/studio/src/utils/downloadImage.js';
import { getProviderMeta } from '../lib/providers/index.js';
import { isElectronStorageAvailable, isAnyCloudAvailable, manualCloudUpload } from '../lib/autoSaveService.js';
import { shareMediaNatively } from '../lib/mobileCloudSync.js';
import { requestAnimateInVideoStudio } from '../lib/galleryStore.js';

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Clamps Picasa viewer pan offsets (tx, ty) so the zoomed image can be dragged
 * smoothly to every edge/corner while staying strictly within the viewer window bounds.
 */
export function clampPicasaPan({ tx = 0, ty = 0, scale = 1, imgWidth = 0, imgHeight = 0, stageWidth = 0, stageHeight = 0 }) {
    if (!Number.isFinite(scale) || scale <= 1) return { tx: 0, ty: 0 };
    const scaledW = Math.max(0, imgWidth) * scale;
    const scaledH = Math.max(0, imgHeight) * scale;
    const maxX = Math.max(0, (scaledW - Math.max(0, stageWidth)) / 2);
    const maxY = Math.max(0, (scaledH - Math.max(0, stageHeight)) / 2);
    return {
        tx: Math.max(-maxX, Math.min(maxX, Number(tx) || 0)),
        ty: Math.max(-maxY, Math.min(maxY, Number(ty) || 0)),
    };
}

/**
 * Picasa-style interactive Lightbox Inspector for generated images & videos.
 * Mobile-enhanced with pinch-to-zoom, bounded drag-to-pan, native Share Sheet,
 * 1-click Reuse Settings, Use as Reference, Before/After Compare, and Cloud Upload.
 */
export function openGalleryLightbox({
    items,
    initialIndex = 0,
    onReuseAll,
    onReusePromptOnly,
    onUseAsReference,
    onRegenerateVariant,
    onToggleFavorite,
    onDelete,
    onItemUpdated,
}) {
    let currentIndex = Math.max(0, Math.min(initialIndex, items.length - 1));
    let scale = 1;
    let panX = 0;
    let panY = 0;
    let compareMode = false;
    let compareSplit = 50;
    let stageCleanup = null;

    const MIN_SCALE = 1;
    const MAX_SCALE = 6;

    const resetView = () => {
        scale = 1;
        panX = 0;
        panY = 0;
    };

    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 z-[150] bg-black/95 backdrop-blur-xl flex items-center justify-center p-0 sm:p-3 md:p-6 animate-fade-in';

    const close = () => {
        if (stageCleanup) { stageCleanup(); stageCleanup = null; }
        document.removeEventListener('keydown', onKeyDown);
        if (overlay.parentNode) overlay.remove();
    };

    let applyZoomStep = null;

    const onKeyDown = (e) => {
        if (e.key === 'Escape') close();
        else if (e.key === 'ArrowLeft' && currentIndex > 0) {
            currentIndex--;
            resetView();
            compareMode = false;
            render();
        } else if (e.key === 'ArrowRight' && currentIndex < items.length - 1) {
            currentIndex++;
            resetView();
            compareMode = false;
            render();
        } else if (e.key === '+' || e.key === '=') {
            applyZoomStep?.(scale * 1.3);
        } else if (e.key === '-' || e.key === '_') {
            applyZoomStep?.(scale / 1.3);
        } else if (e.key === '0') {
            applyZoomStep?.(1);
        }
    };
    document.addEventListener('keydown', onKeyDown);

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) close();
    });

    const render = () => {
        if (stageCleanup) { stageCleanup(); stageCleanup = null; }
        applyZoomStep = null;
        const item = items[currentIndex];
        if (!item) {
            close();
            return;
        }
        const providerMeta = getProviderMeta(item.provider || 'muapi');
        const mediaSrc = item.fileUrl || item.url;
        const isVideo = item.mediaType === 'video';
        const formattedTime = item.timestamp ? new Date(item.timestamp).toLocaleString() : '';
        const firstRefUrl = !isVideo && item.referenceImages?.length
            ? (item.referenceImages[0]?.url || item.referenceImages[0]?.thumbnail || item.referenceImages[0])
            : '';

        overlay.innerHTML = `
            <div class="w-full max-w-6xl h-[100dvh] sm:h-[90vh] bg-[#0b0b10] border-0 sm:border border-white/10 rounded-none sm:rounded-3xl overflow-hidden flex flex-col lg:flex-row shadow-4xl relative pt-safe">
                <!-- Left: Picasa Interactive Media Preview Stage -->
                <div id="lb-stage" class="flex-1 bg-[#050508] relative flex items-center justify-center overflow-hidden min-h-[38dvh] select-none" style="touch-action:none;">
                    ${currentIndex > 0 ? `
                        <button id="lb-prev" type="button" class="absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-black/75 hover:bg-white/15 border border-white/15 text-white flex items-center justify-center transition-all" title="Previous (←)">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M15 18l-6-6 6-6"/></svg>
                        </button>
                    ` : ''}
                    ${currentIndex < items.length - 1 ? `
                        <button id="lb-next" type="button" class="absolute right-2.5 sm:right-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-black/75 hover:bg-white/15 border border-white/15 text-white flex items-center justify-center transition-all" title="Next (→)">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 18l6-6-6-6"/></svg>
                        </button>
                    ` : ''}

                    ${firstRefUrl ? `
                        <button id="lb-compare-toggle" type="button" class="absolute top-3 left-3 z-20 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all ${
                            compareMode
                                ? 'bg-primary text-black border-primary'
                                : 'bg-black/80 border-white/15 text-white/85 hover:bg-white/15'
                        }">
                            ${compareMode ? '✓ Comparing Before / After' : '⇆ Compare Before / After'}
                        </button>
                    ` : ''}

                    ${!isVideo && !compareMode ? `
                        <div id="lb-zoom-bar" class="absolute top-3 right-3 z-20 flex items-center gap-1 px-1.5 py-1 rounded-xl bg-black/80 border border-white/15 text-[11px] font-bold text-white shadow-lg">
                            <button id="lb-zoom-out" type="button" class="w-7 h-7 rounded-lg hover:bg-white/15 flex items-center justify-center text-sm" title="Zoom Out (-)">−</button>
                            <button id="lb-zoom-pct" type="button" class="px-2 h-7 rounded-lg hover:bg-white/15 font-mono text-[11px] min-w-[46px] text-center" title="Toggle Fit / 200%">100%</button>
                            <button id="lb-zoom-in" type="button" class="w-7 h-7 rounded-lg hover:bg-white/15 flex items-center justify-center text-sm" title="Zoom In (+)">+</button>
                            <button id="lb-zoom-fit" type="button" class="px-2 h-7 rounded-lg hover:bg-white/15 text-[10px] text-white/75 hover:text-white" title="Reset Fit (0)">Fit</button>
                        </div>
                    ` : ''}

                    <div id="lb-media-wrap" class="w-full h-full flex items-center justify-center p-3 sm:p-4 overflow-hidden">
                        ${isVideo
                            ? `<video src="${escapeHtml(mediaSrc)}" controls autoplay loop playsinline class="max-h-full max-w-full rounded-2xl shadow-2xl border border-white/10"></video>`
                            : (compareMode && firstRefUrl
                                ? `<div id="lb-compare-stage" class="relative max-h-full max-w-full rounded-2xl overflow-hidden border border-white/15 shadow-2xl select-none">
                                        <img src="${escapeHtml(mediaSrc)}" class="block max-h-[75vh] max-w-full object-contain pointer-events-none">
                                        <div id="lb-compare-before" class="absolute inset-0 overflow-hidden pointer-events-none" style="clip-path: inset(0 ${100 - compareSplit}% 0 0);">
                                            <img src="${escapeHtml(firstRefUrl)}" class="w-full h-full object-cover">
                                        </div>
                                        <div id="lb-compare-divider" class="absolute top-0 bottom-0 w-0.5 bg-primary shadow-glow pointer-events-none" style="left:${compareSplit}%">
                                            <div class="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-primary text-black font-black text-xs flex items-center justify-center shadow-lg">⇆</div>
                                        </div>
                                        <span class="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-black/70 text-[10px] font-bold text-white/80 pointer-events-none">Before (Ref)</span>
                                        <span class="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/70 text-[10px] font-bold text-primary pointer-events-none">After</span>
                                        <input id="lb-compare-range" type="range" min="0" max="100" value="${compareSplit}" class="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize">
                                   </div>`
                                : `<img id="lb-img" src="${escapeHtml(mediaSrc)}" alt="${escapeHtml(item.prompt)}" draggable="false" class="max-h-full max-w-full object-contain rounded-xl shadow-2xl will-change-transform select-none cursor-zoom-in" style="transform-origin:center center;">`
                            )
                        }
                    </div>

                    <div class="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/75 border border-white/10 text-[11px] font-bold text-white/65 pointer-events-none whitespace-nowrap">
                        ${currentIndex + 1} / ${items.length}${!isVideo && !compareMode ? ' · Scroll/Pinch to zoom · Drag to pan' : ''}
                    </div>
                </div>

                <!-- Right: Metadata & Actions Sidebar -->
                <div class="w-full lg:w-[360px] xl:w-[400px] border-t lg:border-t-0 lg:border-l border-white/10 bg-[#0e0e14] flex flex-col max-h-[54dvh] lg:max-h-full">
                    <div class="flex items-center justify-between px-4 sm:px-5 py-3 sm:py-4 border-b border-white/10 shrink-0">
                        <div class="flex items-center gap-2 min-w-0">
                            <span class="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider text-black shrink-0" style="background:${providerMeta.color}">${escapeHtml(providerMeta.name)}</span>
                            <span class="text-xs font-bold text-white truncate" title="${escapeHtml(item.modelName || item.model)}">${escapeHtml(item.modelName || item.model)}</span>
                        </div>
                        <div class="flex items-center gap-1.5 shrink-0">
                            <button id="lb-fav" type="button" class="w-8 h-8 rounded-lg flex items-center justify-center border border-white/10 ${item.favorite ? 'bg-amber-400/20 text-amber-300 border-amber-400/40' : 'bg-white/5 text-white/50 hover:text-white'}" title="Favorite">
                                ${item.favorite ? '★' : '☆'}
                            </button>
                            <button id="lb-close" type="button" class="w-8 h-8 rounded-lg bg-white/5 hover:bg-white/15 text-white/60 hover:text-white flex items-center justify-center" title="Close (Esc)">✕</button>
                        </div>
                    </div>

                    <div class="flex-1 overflow-y-auto p-4 sm:p-5 flex flex-col gap-3.5 sm:gap-4 custom-scrollbar text-xs">
                        <!-- Prompt -->
                        <div class="flex flex-col gap-1.5">
                            <div class="flex items-center justify-between">
                                <span class="text-[10px] font-bold uppercase tracking-widest text-white/40">Prompt</span>
                                <button id="lb-copy-prompt" type="button" class="text-[11px] font-bold text-primary hover:underline">Copy</button>
                            </div>
                            <div class="bg-white/5 border border-white/10 rounded-xl p-3 text-white/90 leading-relaxed whitespace-pre-wrap break-words max-h-36 overflow-y-auto custom-scrollbar">${escapeHtml(item.prompt || '(No prompt)')}</div>
                        </div>

                        ${item.negativePrompt ? `
                            <div class="flex flex-col gap-1">
                                <span class="text-[10px] font-bold uppercase tracking-widest text-white/40">Negative Prompt</span>
                                <div class="bg-white/5 border border-white/10 rounded-xl p-2.5 text-white/65 break-words">${escapeHtml(item.negativePrompt)}</div>
                            </div>
                        ` : ''}

                        <!-- Settings Grid -->
                        <div class="grid grid-cols-2 gap-2">
                            <div class="bg-white/[0.03] border border-white/5 rounded-xl p-2.5">
                                <div class="text-[10px] text-white/35 uppercase font-bold">Aspect Ratio</div>
                                <div class="text-white font-bold mt-0.5">${escapeHtml(item.aspectRatio || '1:1')}</div>
                            </div>
                            <div class="bg-white/[0.03] border border-white/5 rounded-xl p-2.5">
                                <div class="text-[10px] text-white/35 uppercase font-bold">Resolution</div>
                                <div class="text-white font-bold mt-0.5">${escapeHtml(item.resolution || 'Auto')}</div>
                            </div>
                            <div class="bg-white/[0.03] border border-white/5 rounded-xl p-2.5">
                                <div class="text-[10px] text-white/35 uppercase font-bold">Seed</div>
                                <div class="text-white font-mono font-bold mt-0.5">${item.seed >= 0 ? escapeHtml(item.seed) : 'Random'}</div>
                            </div>
                            <div class="bg-white/[0.03] border border-white/5 rounded-xl p-2.5">
                                <div class="text-[10px] text-white/35 uppercase font-bold">Mode / Time</div>
                                <div class="text-white font-bold mt-0.5 uppercase">${escapeHtml(item.mode || 't2i')}${item.durationMs ? ` · ${(item.durationMs / 1000).toFixed(1)}s` : ''}</div>
                            </div>
                        </div>

                        ${item.referenceImages?.length ? `
                            <div class="flex flex-col gap-1.5">
                                <span class="text-[10px] font-bold uppercase tracking-widest text-white/40">Reference Images (${item.referenceImages.length})</span>
                                <div class="flex gap-2 flex-wrap">
                                    ${item.referenceImages.map((ref) => `<img src="${escapeHtml(ref.thumbnail || ref.url || ref)}" class="w-12 h-12 rounded-lg object-cover border border-white/15">`).join('')}
                                </div>
                            </div>
                        ` : ''}

                        <!-- Local & Cloud Storage Status -->
                        <div class="flex flex-col gap-2 bg-white/[0.03] border border-white/10 rounded-xl p-3">
                            <div class="flex items-center justify-between gap-2">
                                <span class="text-[10px] font-bold uppercase tracking-widest text-white/40">Local File</span>
                                ${item.localPath && isElectronStorageAvailable()
                                    ? `<button id="lb-reveal" type="button" class="text-[11px] font-bold text-emerald-400 hover:underline">Show in Folder</button>`
                                    : `<span class="text-[10px] text-white/30">${item.localPath ? 'Saved' : 'Use Share / Download'}</span>`
                                }
                            </div>
                            ${item.localPath ? `<div class="text-[11px] font-mono text-white/60 truncate" title="${escapeHtml(item.localPath)}">${escapeHtml(item.localPath)}</div>` : ''}

                            <div class="flex items-center justify-between gap-2 pt-2 border-t border-white/5">
                                <span class="text-[10px] font-bold uppercase tracking-widest text-white/40">Cloud Sync</span>
                                ${item.cloudUrl
                                    ? `<a href="${escapeHtml(item.cloudUrl)}" target="_blank" rel="noreferrer" class="text-[11px] font-bold text-cyan-400 hover:underline">Synced (${escapeHtml(item.cloudProvider || 'Cloud')}) ↗</a>`
                                    : (isAnyCloudAvailable()
                                        ? `<button id="lb-cloud-upload" type="button" class="text-[11px] font-bold text-primary hover:underline">☁ Upload Now</button>`
                                        : `<span class="text-[10px] text-white/30">Configure in Settings</span>`
                                    )
                                }
                            </div>
                        </div>

                        <div class="text-[10px] text-white/30">${escapeHtml(formattedTime)}</div>
                    </div>

                    <!-- Action Buttons Footer -->
                    <div class="p-3.5 sm:p-4 pb-safe border-t border-white/10 flex flex-col gap-2 shrink-0 bg-[#09090e]">
                        <button id="lb-reuse-all" type="button" class="w-full py-2.5 rounded-xl bg-primary text-black font-black text-xs hover:brightness-110 transition-all flex items-center justify-center gap-1.5">
                            ↻ Reuse Prompt & All Settings
                        </button>
                        ${!isVideo ? `
                            <button id="lb-animate" type="button" class="w-full py-2 rounded-xl bg-purple-500/20 hover:bg-purple-500/35 border border-purple-400/35 text-purple-200 font-black text-[11px] transition-all flex items-center justify-center gap-1.5">
                                🎬 Animate in Video Studio
                            </button>
                        ` : ''}
                        <div class="grid grid-cols-2 gap-2">
                            <button id="lb-reuse-prompt" type="button" class="py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-bold text-[11px] transition-all">
                                Prompt Only
                            </button>
                            ${!isVideo ? `
                                <button id="lb-use-ref" type="button" class="py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-bold text-[11px] transition-all">
                                    🖼 Use as Reference
                                </button>
                            ` : `
                                <button id="lb-variant" type="button" class="py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-bold text-[11px] transition-all">
                                    ⚡ Variant
                                </button>
                            `}
                        </div>
                        <div class="flex items-center gap-1.5 sm:gap-2">
                            ${!isVideo ? `
                                <button id="lb-variant" type="button" class="flex-1 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/85 font-bold text-[11px] transition-all">
                                    ⚡ Variant
                                </button>
                            ` : ''}
                            <button id="lb-share" type="button" class="flex-1 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-200 font-bold text-[11px] transition-all" title="Share or Save to Photos / Drive">
                                📤 Share
                            </button>
                            <button id="lb-download" type="button" class="flex-1 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-[11px] transition-all">
                                ↓ Save
                            </button>
                            <button id="lb-delete" type="button" class="px-3 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/30 border border-red-500/30 text-red-300 font-bold text-[11px] transition-all" title="Delete from Gallery">
                                🗑
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        `;

        // Bind events
        overlay.querySelector('#lb-close')?.addEventListener('click', close);
        overlay.querySelector('#lb-prev')?.addEventListener('click', () => { currentIndex--; resetView(); compareMode = false; render(); });
        overlay.querySelector('#lb-next')?.addEventListener('click', () => { currentIndex++; resetView(); compareMode = false; render(); });
        overlay.querySelector('#lb-compare-toggle')?.addEventListener('click', () => { compareMode = !compareMode; resetView(); render(); });

        // ── Full Picasa Photo Viewer Controller (Zoom + Bounded Drag/Pan + Pinch) ──
        const stageEl = overlay.querySelector('#lb-stage');
        const imgEl = overlay.querySelector('#lb-img');
        const zoomPctEl = overlay.querySelector('#lb-zoom-pct');

        if (stageEl && imgEl && !isVideo && !compareMode) {
            let isDragging = false;
            let didDrag = false;
            let dragStartX = 0;
            let dragStartY = 0;
            let panStartX = 0;
            let panStartY = 0;
            const activePointers = new Map();
            let pinchStartDist = 0;
            let pinchStartScale = 1;
            let lastTapTime = 0;

            const updateTransform = (animate = false) => {
                const baseW = imgEl.offsetWidth || imgEl.naturalWidth || 0;
                const baseH = imgEl.offsetHeight || imgEl.naturalHeight || 0;
                const clamped = clampPicasaPan({
                    tx: panX,
                    ty: panY,
                    scale,
                    imgWidth: baseW,
                    imgHeight: baseH,
                    stageWidth: stageEl.clientWidth,
                    stageHeight: stageEl.clientHeight,
                });
                panX = clamped.tx;
                panY = clamped.ty;
                imgEl.style.transition = animate ? 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
                imgEl.style.transform = `translate3d(${panX.toFixed(1)}px, ${panY.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
                imgEl.style.cursor = scale > 1 ? (isDragging ? 'grabbing' : 'grab') : 'zoom-in';
                if (zoomPctEl) zoomPctEl.textContent = `${Math.round(scale * 100)}%`;
            };

            const setZoomAt = (nextScale, clientX = null, clientY = null, animate = false) => {
                const clampedScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, nextScale));
                if (clampedScale <= 1.01) {
                    scale = 1;
                    panX = 0;
                    panY = 0;
                    updateTransform(animate);
                    return;
                }
                if (clientX !== null && clientY !== null) {
                    const rect = stageEl.getBoundingClientRect();
                    const cx = clientX - (rect.left + rect.width / 2);
                    const cy = clientY - (rect.top + rect.height / 2);
                    const ratio = clampedScale / scale;
                    panX = cx - (cx - panX) * ratio;
                    panY = cy - (cy - panY) * ratio;
                } else {
                    const ratio = clampedScale / scale;
                    panX *= ratio;
                    panY *= ratio;
                }
                scale = clampedScale;
                updateTransform(animate);
            };

            applyZoomStep = (targetScale) => setZoomAt(targetScale, null, null, true);

            overlay.querySelector('#lb-zoom-in')?.addEventListener('click', (e) => {
                e.stopPropagation();
                setZoomAt(scale * 1.35, null, null, true);
            });
            overlay.querySelector('#lb-zoom-out')?.addEventListener('click', (e) => {
                e.stopPropagation();
                setZoomAt(scale / 1.35, null, null, true);
            });
            overlay.querySelector('#lb-zoom-fit')?.addEventListener('click', (e) => {
                e.stopPropagation();
                setZoomAt(1, null, null, true);
            });
            zoomPctEl?.addEventListener('click', (e) => {
                e.stopPropagation();
                setZoomAt(scale > 1.05 ? 1 : 2.2, null, null, true);
            });

            // Smooth mouse wheel zoom toward cursor
            const onWheel = (e) => {
                e.preventDefault();
                const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
                setZoomAt(scale * factor, e.clientX, e.clientY, false);
            };
            stageEl.addEventListener('wheel', onWheel, { passive: false });

            // Pointer drag-to-pan + 2-finger pinch-to-zoom + double-tap
            const onPointerDown = (e) => {
                if (e.target.closest('button')) return;
                activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
                try { stageEl.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }

                if (activePointers.size === 2) {
                    const pts = [...activePointers.values()];
                    pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
                    pinchStartScale = scale;
                    isDragging = false;
                    didDrag = true;
                    return;
                }

                if (activePointers.size === 1) {
                    isDragging = scale > 1;
                    didDrag = false;
                    dragStartX = e.clientX;
                    dragStartY = e.clientY;
                    panStartX = panX;
                    panStartY = panY;
                    if (isDragging) updateTransform(false);
                }
            };

            const onPointerMove = (e) => {
                if (!activePointers.has(e.pointerId)) return;
                activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

                if (activePointers.size === 2) {
                    const pts = [...activePointers.values()];
                    const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
                    const midX = (pts[0].x + pts[1].x) / 2;
                    const midY = (pts[0].y + pts[1].y) / 2;
                    const nextScale = pinchStartScale * (dist / pinchStartDist);
                    setZoomAt(nextScale, midX, midY, false);
                    didDrag = true;
                    return;
                }

                if (isDragging && scale > 1) {
                    const dx = e.clientX - dragStartX;
                    const dy = e.clientY - dragStartY;
                    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) didDrag = true;
                    panX = panStartX + dx;
                    panY = panStartY + dy;
                    updateTransform(false);
                }
            };

            const onPointerUp = (e) => {
                activePointers.delete(e.pointerId);
                try { stageEl.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }

                if (activePointers.size === 1 && scale > 1) {
                    const [rem] = [...activePointers.values()];
                    isDragging = true;
                    dragStartX = rem.x;
                    dragStartY = rem.y;
                    panStartX = panX;
                    panStartY = panY;
                    return;
                }

                const wasDragging = isDragging;
                isDragging = false;
                if (wasDragging) updateTransform(false);

                // Double-tap / double-click to toggle Fit <-> 2.5x zoomed toward tap
                if (!didDrag && e.pointerType === 'touch') {
                    const now = Date.now();
                    if (now - lastTapTime < 300) {
                        setZoomAt(scale > 1.1 ? 1 : 2.5, e.clientX, e.clientY, true);
                        lastTapTime = 0;
                    } else {
                        lastTapTime = now;
                    }
                }
            };

            const onDblClick = (e) => {
                if (e.target.closest('button')) return;
                e.preventDefault();
                setZoomAt(scale > 1.1 ? 1 : 2.5, e.clientX, e.clientY, true);
            };

            const onImgClick = (e) => {
                if (didDrag) { didDrag = false; return; }
                // Single click at 1x zooms in to 2.2x at clicked spot; at >1x let user drag freely (double-click or Fit resets)
                if (scale <= 1.01) {
                    setZoomAt(2.2, e.clientX, e.clientY, true);
                }
            };

            const onResize = () => updateTransform(false);

            stageEl.addEventListener('pointerdown', onPointerDown);
            stageEl.addEventListener('pointermove', onPointerMove);
            stageEl.addEventListener('pointerup', onPointerUp);
            stageEl.addEventListener('pointercancel', onPointerUp);
            stageEl.addEventListener('dblclick', onDblClick);
            imgEl.addEventListener('click', onImgClick);
            imgEl.addEventListener('load', onResize);
            window.addEventListener('resize', onResize);
            updateTransform(false);

            stageCleanup = () => {
                stageEl.removeEventListener('wheel', onWheel);
                stageEl.removeEventListener('pointerdown', onPointerDown);
                stageEl.removeEventListener('pointermove', onPointerMove);
                stageEl.removeEventListener('pointerup', onPointerUp);
                stageEl.removeEventListener('pointercancel', onPointerUp);
                stageEl.removeEventListener('dblclick', onDblClick);
                imgEl.removeEventListener('click', onImgClick);
                imgEl.removeEventListener('load', onResize);
                window.removeEventListener('resize', onResize);
            };
        }
        overlay.querySelector('#lb-compare-range')?.addEventListener('input', (e) => {
            compareSplit = Number(e.target.value);
            const beforeEl = overlay.querySelector('#lb-compare-before');
            const divEl = overlay.querySelector('#lb-compare-divider');
            if (beforeEl) beforeEl.style.clipPath = `inset(0 ${100 - compareSplit}% 0 0)`;
            if (divEl) divEl.style.left = `${compareSplit}%`;
        });

        // Touch swipe left / right on mobile media stage
        const mediaWrap = overlay.querySelector('#lb-media-wrap');
        if (mediaWrap) {
            let touchStartX = 0;
            let touchStartY = 0;
            mediaWrap.addEventListener('touchstart', (e) => {
                if (zoomed || compareMode || e.touches.length !== 1) return;
                touchStartX = e.touches[0].clientX;
                touchStartY = e.touches[0].clientY;
            }, { passive: true });
            mediaWrap.addEventListener('touchend', (e) => {
                if (zoomed || compareMode || !touchStartX || e.changedTouches.length !== 1) return;
                const dx = e.changedTouches[0].clientX - touchStartX;
                const dy = e.changedTouches[0].clientY - touchStartY;
                touchStartX = 0;
                if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                    if (dx < 0 && currentIndex < items.length - 1) {
                        currentIndex++;
                        render();
                    } else if (dx > 0 && currentIndex > 0) {
                        currentIndex--;
                        render();
                    }
                }
            }, { passive: true });
        }

        overlay.querySelector('#lb-copy-prompt')?.addEventListener('click', (e) => {
            navigator.clipboard?.writeText(item.prompt || '');
            e.target.textContent = 'Copied!';
            setTimeout(() => { e.target.textContent = 'Copy'; }, 1200);
        });

        overlay.querySelector('#lb-fav')?.addEventListener('click', async () => {
            item.favorite = !item.favorite;
            await onToggleFavorite?.(item);
            render();
        });

        overlay.querySelector('#lb-reveal')?.addEventListener('click', () => {
            window.dreamfield?.storage?.revealFile(item.localPath);
        });

        overlay.querySelector('#lb-cloud-upload')?.addEventListener('click', async (e) => {
            const btn = e.target;
            btn.textContent = 'Uploading...';
            btn.disabled = true;
            try {
                const res = await manualCloudUpload(item);
                if (res?.ok) {
                    item.cloudUrl = res.cloudUrl || '';
                    item.cloudProvider = res.provider || 'cloud';
                    await onItemUpdated?.(item);
                    render();
                } else {
                    btn.textContent = res?.reason || 'Configure Cloud in Settings';
                }
            } catch (err) {
                alert(`Cloud upload failed: ${err.message}`);
                btn.textContent = '☁ Upload Now';
                btn.disabled = false;
            }
        });

        overlay.querySelector('#lb-reuse-all')?.addEventListener('click', () => {
            onReuseAll?.(item);
            close();
        });

        overlay.querySelector('#lb-animate')?.addEventListener('click', () => {
            close();
            requestAnimateInVideoStudio(item);
        });

        overlay.querySelector('#lb-reuse-prompt')?.addEventListener('click', () => {
            onReusePromptOnly?.(item);
            close();
        });

        overlay.querySelector('#lb-use-ref')?.addEventListener('click', () => {
            onUseAsReference?.(item);
            close();
        });

        overlay.querySelector('#lb-variant')?.addEventListener('click', () => {
            onRegenerateVariant?.(item);
            close();
        });

        overlay.querySelector('#lb-share')?.addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            const prev = btn.textContent;
            btn.textContent = 'Sharing...';
            const ext = isVideo ? 'mp4' : 'png';
            const ok = await shareMediaNatively({
                url: mediaSrc,
                filename: `dreamfield-${item.id || 'media'}.${ext}`,
                prompt: item.prompt || '',
                mediaType: item.mediaType || 'image',
            });
            btn.textContent = prev;
            if (!ok) {
                downloadImage(mediaSrc, `dreamfield-${item.id || 'media'}.${ext}`);
            }
        });

        overlay.querySelector('#lb-download')?.addEventListener('click', () => {
            const ext = isVideo ? 'mp4' : 'png';
            downloadImage(mediaSrc, `dreamfield-${item.id || 'media'}.${ext}`);
        });

        overlay.querySelector('#lb-delete')?.addEventListener('click', async () => {
            await onDelete?.(item);
            items.splice(currentIndex, 1);
            if (items.length === 0) close();
            else {
                currentIndex = Math.min(currentIndex, items.length - 1);
                render();
            }
        });
    };

    render();
    document.body.appendChild(overlay);
    return overlay;
}
