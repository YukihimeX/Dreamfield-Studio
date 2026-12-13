import { downloadImage } from '../../packages/studio/src/utils/downloadImage.js';
import { getProviderMeta } from '../lib/providers/index.js';
import { isElectronStorageAvailable, isAnyCloudAvailable, manualCloudUpload } from '../lib/autoSaveService.js';
import { shareMediaNatively } from '../lib/mobileCloudSync.js';
import { requestAnimateInVideoStudio } from '../lib/galleryStore.js';

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Higgsfield-style split-view Lightbox Inspector for generated images & videos.
 * Mobile-enhanced with touch swipe left/right navigation, native iOS/Android Share Sheet,
 * 1-click Reuse Settings, Use as Reference, Before/After Compare, and direct Cloud Upload.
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
    let zoomed = false;
    let compareMode = false;
    let compareSplit = 50;

    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 z-[150] bg-black/95 backdrop-blur-xl flex items-center justify-center p-0 sm:p-3 md:p-6 animate-fade-in';

    const close = () => {
        document.removeEventListener('keydown', onKeyDown);
        if (overlay.parentNode) overlay.remove();
    };

    const onKeyDown = (e) => {
        if (e.key === 'Escape') close();
        else if (e.key === 'ArrowLeft' && currentIndex > 0) {
            currentIndex--;
            zoomed = false;
            compareMode = false;
            render();
        } else if (e.key === 'ArrowRight' && currentIndex < items.length - 1) {
            currentIndex++;
            zoomed = false;
            compareMode = false;
            render();
        }
    };
    document.addEventListener('keydown', onKeyDown);

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) close();
    });

    const render = () => {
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
                <!-- Left: Media Preview Stage -->
                <div class="flex-1 bg-[#050508] relative flex items-center justify-center overflow-hidden min-h-[38dvh] select-none">
                    ${currentIndex > 0 ? `
                        <button id="lb-prev" type="button" class="absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-black/70 hover:bg-white/15 border border-white/15 text-white flex items-center justify-center transition-all" title="Previous (←)">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M15 18l-6-6 6-6"/></svg>
                        </button>
                    ` : ''}
                    ${currentIndex < items.length - 1 ? `
                        <button id="lb-next" type="button" class="absolute right-2.5 sm:right-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-black/70 hover:bg-white/15 border border-white/15 text-white flex items-center justify-center transition-all" title="Next (→)">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 18l6-6-6-6"/></svg>
                        </button>
                    ` : ''}

                    ${firstRefUrl ? `
                        <button id="lb-compare-toggle" type="button" class="absolute top-3 left-3 z-20 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all ${
                            compareMode
                                ? 'bg-primary text-black border-primary'
                                : 'bg-black/75 border-white/15 text-white/85 hover:bg-white/15'
                        }">
                            ${compareMode ? '✓ Comparing Before / After' : '⇆ Compare Before / After'}
                        </button>
                    ` : ''}

                    <div id="lb-media-wrap" class="w-full h-full flex items-center justify-center p-3 sm:p-4 ${zoomed && !compareMode ? 'overflow-auto cursor-zoom-out' : 'overflow-hidden'}">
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
                                : `<img id="lb-img" src="${escapeHtml(mediaSrc)}" alt="${escapeHtml(item.prompt)}" class="${zoomed ? 'max-w-none max-h-none cursor-zoom-out' : 'max-h-full max-w-full object-contain cursor-zoom-in'} rounded-2xl shadow-2xl transition-all">`
                            )
                        }
                    </div>

                    <div class="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/70 border border-white/10 text-[11px] font-bold text-white/60">
                        ${currentIndex + 1} / ${items.length}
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
        overlay.querySelector('#lb-prev')?.addEventListener('click', () => { currentIndex--; zoomed = false; compareMode = false; render(); });
        overlay.querySelector('#lb-next')?.addEventListener('click', () => { currentIndex++; zoomed = false; compareMode = false; render(); });
        overlay.querySelector('#lb-img')?.addEventListener('click', () => { zoomed = !zoomed; render(); });
        overlay.querySelector('#lb-compare-toggle')?.addEventListener('click', () => { compareMode = !compareMode; render(); });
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
