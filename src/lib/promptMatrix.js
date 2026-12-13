/**
 * Prompt Variable Matrix & A-B Model Compare Engine.
 *
 * Supports:
 *  - Inline brace wildcards: "a {cyberpunk|watercolor|oil painting} samurai in {rain|snow}"
 *  - Optional extra prompt variant lines
 *  - Multi-model Cartesian comparison (2–4 models side-by-side with shared seed)
 */

export const MAX_MATRIX_PROMPTS = 16;

/**
 * Expands `{a|b|c}` brace wildcard groups into all combinations (safely capped).
 *
 * @param {string} template
 * @param {string[]} [extraVariants]
 * @param {number} [maxPrompts]
 * @returns {string[]}
 */
export function expandPromptMatrix(template, extraVariants = [], maxPrompts = MAX_MATRIX_PROMPTS) {
    const base = String(template || '').trim();
    const seeds = [];

    if (base) {
        let current = [base];
        const braceRegex = /\{([^{}]+)\}/;
        let guard = 0;

        while (guard < 12) {
            guard++;
            let expandedAny = false;
            const next = [];
            for (const text of current) {
                const match = braceRegex.exec(text);
                if (!match || !match[1].includes('|')) {
                    next.push(text);
                    continue;
                }
                expandedAny = true;
                const options = match[1]
                    .split('|')
                    .map((s) => s.trim())
                    .filter(Boolean);
                if (options.length === 0) {
                    next.push(text.replace(match[0], ''));
                } else {
                    for (const opt of options) {
                        next.push(text.slice(0, match.index) + opt + text.slice(match.index + match[0].length));
                        if (next.length >= maxPrompts) break;
                    }
                }
                if (next.length >= maxPrompts) break;
            }
            current = next.slice(0, maxPrompts);
            if (!expandedAny) break;
        }
        seeds.push(...current);
    }

    for (const line of extraVariants || []) {
        const trimmed = String(line || '').trim();
        if (trimmed && !seeds.includes(trimmed)) {
            seeds.push(trimmed);
        }
        if (seeds.length >= maxPrompts) break;
    }

    return seeds
        .map((s) => s.replace(/\s{2,}/g, ' ').trim())
        .filter(Boolean)
        .slice(0, maxPrompts);
}

/**
 * Builds an array of queue job payloads for A-B Model Compare × Prompt Matrix.
 *
 * @param {{
 *   baseParams: object,
 *   models: Array<{ provider: string, providerName?: string, id: string, name?: string, mode?: string }>,
 *   prompts: string[],
 *   sharedSeed?: number
 * }} opts
 */
export function buildCompareJobs({ baseParams, models, prompts, sharedSeed = -1 }) {
    const cleanModels = Array.isArray(models) && models.length > 0 ? models : [];
    const cleanPrompts = Array.isArray(prompts) && prompts.length > 0 ? prompts : [''];
    const seedToUse = Number.isFinite(Number(sharedSeed)) && Number(sharedSeed) >= 0
        ? Number(sharedSeed)
        : Math.floor(Math.random() * 999_999_999);

    const jobs = [];
    for (const prompt of cleanPrompts) {
        for (const m of cleanModels) {
            jobs.push({
                ...baseParams,
                provider: m.provider,
                providerName: m.providerName || m.provider,
                model: m.id,
                modelName: m.name || m.id,
                mode: m.mode || baseParams.mode || 't2i',
                prompt,
                seed: seedToUse,
            });
        }
    }
    return jobs;
}
