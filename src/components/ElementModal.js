import { saveElement, deleteElement, sanitizeElementHandle } from '../lib/elementsStore.js';
import { uploadFileForProvider } from '../lib/providers/index.js';
import { generateThumbnail } from '../lib/uploadHistory.js';

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CATEGORIES = [
    { id: 'character', label: '👤 Character / Soul ID' },
    { id: 'style', label: '🎨 Style' },
    { id: 'product', label: '📦 Product' },
    { id: 'scene', label: '🏞 Scene / Location' },
];

/**
 * Modal for creating or editing reusable `@ Elements` / Soul ID presets.
 * Supports attaching 1–6 reference images, trigger prompt text, and optional LoRA weight.
 */
export function openElementModal({ existing = null, seedImages = [], onSaved = null } = {}) {
    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 z-[140] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4';

    const images = existing?.images
        ? existing.images.map((i) => ({ ...i }))
        : (seedImages || []).map((i) => ({ url: i.url || i.thumbnail, thumbnail: i.thumbnail || i.url, name: i.name || 'ref' }));

    const modal = document.createElement('div');
    modal.className = 'bg-[#0e0e15] border-t sm:border border-white/15 rounded-t-3xl sm:rounded-2xl w-full max-w-xl max-h-[92dvh] flex flex-col overflow-hidden shadow-4xl';

    modal.innerHTML = `
        <div class="flex items-center justify-between px-5 py-4 border-b border-white/10 shrink-0">
            <div class="flex items-center gap-2">
                <span class="px-2 py-0.5 rounded-lg bg-primary/20 text-primary font-black text-xs">@</span>
                <h2 class="text-sm sm:text-base font-black text-white m-0">${existing ? `Edit @${escapeHtml(existing.handle)}` : 'Create @ Element / Soul ID'}</h2>
            </div>
            <button id="el-close" type="button" class="w-8 h-8 rounded-lg bg-white/5 hover:bg-white/15 text-white/60 hover:text-white flex items-center justify-center">✕</button>
        </div>

        <div class="flex-1 overflow-y-auto custom-scrollbar p-5 flex flex-col gap-4 text-xs text-white">
            <p class="text-[11px] text-white/50 leading-relaxed m-0">
                Save a Character (Soul ID), Style, Product, or Scene once. Mention <code class="text-primary font-bold">@Handle</code> in any prompt to automatically inject its reference images, description, and LoRA.
            </p>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div class="flex flex-col gap-1">
                    <label class="text-[10px] font-bold uppercase text-white/45">Display Name</label>
                    <input id="el-name" type="text" value="${escapeHtml(existing?.name || '')}" placeholder="e.g. Akira Cyber Samurai" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-primary/60">
                </div>
                <div class="flex flex-col gap-1">
                    <label class="text-[10px] font-bold uppercase text-white/45">@ Handle (type this in prompts)</label>
                    <div class="flex items-center bg-black/40 border border-white/10 focus-within:border-primary/60 rounded-xl px-3 py-2">
                        <span class="text-primary font-black mr-1">@</span>
                        <input id="el-handle" type="text" value="${escapeHtml(existing?.handle || '')}" placeholder="Akira" class="bg-transparent border-none text-white font-mono focus:outline-none w-full">
                    </div>
                </div>
            </div>

            <div class="flex flex-col gap-1.5">
                <label class="text-[10px] font-bold uppercase text-white/45">Category</label>
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    ${CATEGORIES.map((c) => `
                        <button type="button" data-cat="${c.id}" class="el-cat-btn px-2.5 py-2 rounded-xl border text-[11px] font-bold transition-all ${
                            (existing?.category || 'character') === c.id
                                ? 'bg-primary/20 border-primary/50 text-primary'
                                : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
                        }">${c.label}</button>
                    `).join('')}
                </div>
            </div>

            <div class="flex flex-col gap-1">
                <label class="text-[10px] font-bold uppercase text-white/45">Trigger Description / Prompt Snippet (Expanded when @Handle is used)</label>
                <textarea id="el-trigger" rows="2" placeholder="e.g. young woman with silver bob hair, amber eyes, wearing matte black techwear jacket" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-primary/60 resize-none">${escapeHtml(existing?.triggerPrompt || '')}</textarea>
            </div>

            <div class="flex flex-col gap-2">
                <div class="flex items-center justify-between">
                    <label class="text-[10px] font-bold uppercase text-white/45">Reference Photos (up to 6)</label>
                    <button id="el-add-img-btn" type="button" class="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold text-[11px]">+ Add Photo(s)</button>
                    <input id="el-file-input" type="file" accept="image/*" multiple class="hidden">
                </div>
                <div id="el-img-grid" class="flex flex-wrap gap-2 min-h-[56px] p-2.5 rounded-xl bg-black/30 border border-dashed border-white/15"></div>
            </div>

            <div class="grid grid-cols-3 gap-2">
                <div class="col-span-2 flex flex-col gap-1">
                    <label class="text-[10px] font-bold uppercase text-white/45">Optional LoRA URL / Name</label>
                    <input id="el-lora" type="text" value="${escapeHtml(existing?.lora || '')}" placeholder="Optional LoRA trigger / URL" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-primary/60">
                </div>
                <div class="flex flex-col gap-1">
                    <label class="text-[10px] font-bold uppercase text-white/45">LoRA Weight</label>
                    <input id="el-lora-w" type="number" step="0.05" min="0" max="2" value="${existing?.loraWeight ?? 0.85}" class="bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-primary/60">
                </div>
            </div>
        </div>

        <div class="px-5 py-3.5 border-t border-white/10 bg-[#09090e] flex items-center justify-between gap-2 shrink-0">
            ${existing ? `<button id="el-delete" type="button" class="px-3.5 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/30 border border-red-500/30 text-red-300 font-bold text-xs">🗑 Delete</button>` : '<span></span>'}
            <div class="flex items-center gap-2">
                <button id="el-cancel" type="button" class="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/15 text-white/75 font-bold text-xs">Cancel</button>
                <button id="el-save" type="button" class="px-5 py-2 rounded-xl bg-primary text-black font-black text-xs hover:brightness-110">${existing ? 'Save Changes' : 'Save @ Element'}</button>
            </div>
        </div>
    `;

    let selectedCategory = existing?.category || 'character';
    let manualHandleEdited = Boolean(existing?.handle);

    const close = () => {
        document.removeEventListener('keydown', onKey);
        if (overlay.parentNode) overlay.remove();
    };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    modal.querySelector('#el-close').onclick = close;
    modal.querySelector('#el-cancel').onclick = close;

    const nameInput = modal.querySelector('#el-name');
    const handleInput = modal.querySelector('#el-handle');
    nameInput.oninput = () => {
        if (!manualHandleEdited) {
            handleInput.value = sanitizeElementHandle(nameInput.value);
        }
    };
    handleInput.oninput = () => { manualHandleEdited = true; };

    modal.querySelectorAll('.el-cat-btn').forEach((btn) => {
        btn.onclick = () => {
            selectedCategory = btn.dataset.cat;
            modal.querySelectorAll('.el-cat-btn').forEach((b) => {
                const active = b.dataset.cat === selectedCategory;
                b.className = `el-cat-btn px-2.5 py-2 rounded-xl border text-[11px] font-bold transition-all ${
                    active ? 'bg-primary/20 border-primary/50 text-primary' : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
                }`;
            });
        };
    });

    const imgGrid = modal.querySelector('#el-img-grid');
    const renderImgs = () => {
        if (images.length === 0) {
            imgGrid.innerHTML = `<div class="w-full text-center py-3 text-[11px] text-white/35">No reference photos attached yet (optional for text-only styles)</div>`;
            return;
        }
        imgGrid.innerHTML = '';
        images.forEach((img, idx) => {
            const tile = document.createElement('div');
            tile.className = 'relative w-14 h-14 rounded-xl overflow-hidden border border-white/15 group';
            tile.innerHTML = `
                <img src="${escapeHtml(img.thumbnail || img.url)}" class="w-full h-full object-cover">
                <button type="button" class="rm-img absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/80 text-white text-[9px] font-black flex items-center justify-center hover:bg-red-500">✕</button>
            `;
            tile.querySelector('.rm-img').onclick = () => {
                images.splice(idx, 1);
                renderImgs();
            };
            imgGrid.appendChild(tile);
        });
    };
    renderImgs();

    const fileInput = modal.querySelector('#el-file-input');
    modal.querySelector('#el-add-img-btn').onclick = () => fileInput.click();
    fileInput.onchange = async (e) => {
        const files = Array.from(e.target.files || []).filter((f) => f.type?.startsWith('image/'));
        for (const f of files) {
            if (images.length >= 6) break;
            const thumb = await generateThumbnail(f);
            const dataUrl = await uploadFileForProvider('siray', f);
            images.push({ url: dataUrl, thumbnail: thumb, name: f.name });
        }
        fileInput.value = '';
        renderImgs();
    };

    modal.querySelector('#el-delete')?.addEventListener('click', () => {
        if (!confirm(`Delete @${existing.handle}?`)) return;
        deleteElement(existing.id);
        onSaved?.(null);
        close();
    });

    modal.querySelector('#el-save').onclick = () => {
        const name = nameInput.value.trim() || handleInput.value.trim();
        if (!name) {
            nameInput.focus();
            return;
        }
        const saved = saveElement({
            id: existing?.id,
            name,
            handle: sanitizeElementHandle(handleInput.value || name),
            category: selectedCategory,
            triggerPrompt: modal.querySelector('#el-trigger').value.trim(),
            lora: modal.querySelector('#el-lora').value.trim(),
            loraWeight: parseFloat(modal.querySelector('#el-lora-w').value) || 0.85,
            images,
            createdAt: existing?.createdAt,
        });
        onSaved?.(saved);
        close();
    };

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    return overlay;
}
