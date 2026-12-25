import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
    sanitizeSegment,
    buildOutputFilePath,
    saveMediaToDisk,
} = require('../electron/lib/storageManager.js');
const { signS3Request } = require('../electron/lib/cloudStorage.js');
import { extractImagesFromTextOrJson } from '../src/lib/providers/customApiClient.js';
import { aspectRatioToWavespeedSize } from '../src/lib/providers/wavespeedClient.js';
import { getDefaultSafetyChecker, exportSettingsBackup } from '../src/lib/providers/providerStore.js';
import { GenerationQueue } from '../src/lib/generationQueue.js';

test('storageManager sanitizes Windows-invalid filename characters and builds organized paths', () => {
    assert.equal(sanitizeSegment('hello:world/test*?"<>|'), 'hello_world_test');

    const date = new Date(2026, 11, 13, 14, 5, 9);
    const outPath = buildOutputFilePath({
        baseDir: '/tmp/outputs',
        organizeBy: 'date',
        model: 'bytedance/seedream-5.5-t2i-spicy',
        prompt: 'Cyberpunk neon alley: rain!',
        id: 'abc123',
        ext: 'png',
        date,
    });
    assert.ok(outPath.includes(path.join('2026-12-13', '20261213_140509_seedream-5.5-t2i-spicy_')));
    assert.ok(outPath.endsWith('.png'));
});

test('storageManager saves data URL media, JSON sidecar, and mirror copy to disk', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dreamfield-storage-'));
    const outDir = path.join(tmpRoot, 'out');
    const mirrorDir = path.join(tmpRoot, 'mirror');

    // 1x1 transparent PNG
    const tinyPngDataUrl =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

    try {
        const res = await saveMediaToDisk({
            url: tinyPngDataUrl,
            mediaType: 'image',
            metadata: { id: 'test01', model: 'z-image-turbo', prompt: 'sunset over ocean', provider: 'siray' },
            config: {
                outputDir: outDir,
                organizeBy: 'model',
                saveMetadataJson: true,
                mirrorEnabled: true,
                mirrorDir,
            },
        });

        assert.equal(res.ok, true);
        assert.ok(res.localPath.endsWith('.png'));
        assert.ok(res.metadataPath.endsWith('.json'));
        assert.ok(res.mirroredPath.startsWith(mirrorDir));

        const stat = await fs.stat(res.localPath);
        assert.ok(stat.size > 20);
        const sidecar = JSON.parse(await fs.readFile(res.metadataPath, 'utf8'));
        assert.equal(sidecar.app, 'Dreamfield-Studio');
        assert.equal(sidecar.prompt, 'sunset over ocean');

        const mirrorStat = await fs.stat(res.mirroredPath);
        assert.equal(mirrorStat.size, stat.size);
    } finally {
        await fs.rm(tmpRoot, { recursive: true, force: true });
    }
});

test('cloudStorage signS3Request produces valid AWS4-HMAC-SHA256 signature headers', () => {
    const { url, headers } = signS3Request({
        method: 'PUT',
        endpoint: 'https://example.r2.cloudflarestorage.com',
        region: 'auto',
        bucket: 'dreamfield-bucket',
        objectKey: 'renders/test image.png',
        accessKeyId: 'AKIAEXAMPLE',
        secretAccessKey: 'SECRETEXAMPLE',
        body: Buffer.from('hello'),
        contentType: 'image/png',
        forcePathStyle: true,
        date: new Date('2026-12-13T00:00:00.000Z'),
    });

    assert.equal(url, 'https://example.r2.cloudflarestorage.com/dreamfield-bucket/renders/test%20image.png');
    assert.ok(headers.Authorization.startsWith('AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20261213/auto/s3/aws4_request'));
    assert.equal(headers['x-amz-date'], '20261213T000000Z');
    assert.ok(headers['x-amz-content-sha256'].length === 64);
});

test('customApiClient extracts images from OpenAI JSON, b64_json, and Streamable HTTP SSE chunks', () => {
    // OpenAI Images API b64_json
    const fromB64 = extractImagesFromTextOrJson({ data: [{ b64_json: 'QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE=' }] });
    assert.equal(fromB64.length, 1);
    assert.ok(fromB64[0].startsWith('data:image/png;base64,'));

    // Streamable HTTP SSE chat completion returning markdown image
    const sse = [
        'data: {"choices":[{"delta":{"content":"Here is your image: ![art](https://cdn.example.com/gen_01.png)"}}]}',
        '',
        'data: [DONE]',
    ].join('\n');
    const fromSse = extractImagesFromTextOrJson(sse);
    assert.deepEqual(fromSse, ['https://cdn.example.com/gen_01.png']);

    // OpenRouter / Gemini multimodal delta.images
    const sseMulti = 'data: {"choices":[{"delta":{"images":[{"image_url":{"url":"https://cdn.example.com/multi.webp"}}]}}]}\n';
    assert.deepEqual(extractImagesFromTextOrJson(sseMulti), ['https://cdn.example.com/multi.webp']);
});

test('wavespeedClient maps aspect ratios and resolutions accurately', () => {
    assert.equal(aspectRatioToWavespeedSize('16:9', '1k'), '1280*720');
    assert.equal(aspectRatioToWavespeedSize('1:1', '2k'), '2048*2048');
    assert.equal(aspectRatioToWavespeedSize('1:1', '', 768, 1024), '768*1024');
});

test('GenerationQueue runs concurrent batches without blocking and increments fixed seeds', async () => {
    const saved = [];
    const seedsSeen = [];
    let maxConcurrent = 0;
    let currentRunning = 0;

    const queue = new GenerationQueue('image', {
        executor: async (params) => {
            currentRunning++;
            maxConcurrent = Math.max(maxConcurrent, currentRunning);
            seedsSeen.push(params.seed);
            await new Promise((r) => setTimeout(r, 35));
            currentRunning--;
            return { id: `res_${params.seed}`, url: `https://example.com/${params.seed}.png`, seed: params.seed };
        },
        onItemSaved: (item) => saved.push(item),
    });

    queue.enqueueBatch({ provider: 'siray', model: 'z-image', prompt: 'test', seed: 100 }, 3);

    await new Promise((r) => setTimeout(r, 200));
    assert.equal(saved.length, 3);
    assert.deepEqual(seedsSeen.sort((a, b) => a - b), [100, 101, 102]);
    assert.ok(maxConcurrent >= 2, `Expected concurrent execution, got maxConcurrent=${maxConcurrent}`);
});

test('Enable Safety Checker defaults to false and settings backup exports cleanly', () => {
    assert.equal(getDefaultSafetyChecker(), false);
    const json = JSON.parse(exportSettingsBackup({ includeKeys: false }));
    assert.equal(json.app, 'Dreamfield-Studio');
    assert.equal(json.enableSafetyChecker, false);
    assert.equal(json.keys, undefined);
});

test('Mobile Web Crypto signS3RequestWeb matches Desktop Node signS3Request byte-for-byte', async () => {
    const { signS3RequestWeb } = await import('../src/lib/mobileCloudSync.js');
    const fixedDate = new Date('2026-04-15T12:00:00.000Z');
    const payload = new TextEncoder().encode('hello-dreamfield-mobile');

    const nodeSigned = signS3Request({
        method: 'PUT',
        endpoint: 'https://account123.r2.cloudflarestorage.com',
        region: 'auto',
        bucket: 'dreamfield-media',
        objectKey: 'dreamfield/mobile-test.png',
        accessKeyId: 'AKIAEXAMPLE',
        secretAccessKey: 'SECRETEXAMPLEKEY',
        body: Buffer.from(payload),
        contentType: 'image/png',
        forcePathStyle: true,
        date: fixedDate,
    });

    const webSigned = await signS3RequestWeb({
        method: 'PUT',
        endpoint: 'https://account123.r2.cloudflarestorage.com',
        region: 'auto',
        bucket: 'dreamfield-media',
        objectKey: 'dreamfield/mobile-test.png',
        accessKeyId: 'AKIAEXAMPLE',
        secretAccessKey: 'SECRETEXAMPLEKEY',
        bodyBytes: payload,
        contentType: 'image/png',
        forcePathStyle: true,
        date: fixedDate,
    });

    assert.equal(webSigned.url, nodeSigned.url);
    assert.equal(webSigned.headers['x-amz-date'], nodeSigned.headers['x-amz-date']);
    assert.equal(webSigned.headers['x-amz-content-sha256'], nodeSigned.headers['x-amz-content-sha256']);
    assert.equal(webSigned.headers.Authorization, nodeSigned.headers.Authorization);
});

test('imageMerger preserves original sizes when similar, averages sizes when disparate, and caps at 5000x5000', async () => {
    const { computeSmartMergeLayout } = await import('../src/lib/imageMerger.js');

    // 1. Similar sizes -> retain exact original pixel dimensions (zero crop)
    const similar = computeSmartMergeLayout([
        { width: 1024, height: 1024 },
        { width: 1200, height: 900 },
    ]);
    assert.equal(similar.normalized, false);
    assert.equal(similar.capped, false);
    assert.equal(similar.placements[0].width, 1024);
    assert.equal(similar.placements[0].height, 1024);
    assert.equal(similar.placements[1].width, 1200);
    assert.equal(similar.placements[1].height, 900);

    // 2. Widely differing sizes -> largest scales DOWN, smallest scales UP toward average, aspect ratio intact
    const disparate = computeSmartMergeLayout([
        { width: 300, height: 400 },
        { width: 2400, height: 1200 },
    ]);
    assert.equal(disparate.normalized, true);
    assert.ok(disparate.placements[0].width > 300, 'Smallest image should scale UP toward average');
    assert.ok(disparate.placements[1].width < 2400, 'Largest image should scale DOWN toward average');
    const origRatio1 = 2400 / 1200;
    const newRatio1 = disparate.placements[1].width / disparate.placements[1].height;
    assert.ok(Math.abs(origRatio1 - newRatio1) < 0.05, 'Aspect ratio must be preserved with zero crop');

    // 3. Exceeding 5000x5000 -> hard-capped to <= 5000 on both axes
    const huge = computeSmartMergeLayout([
        { width: 3500, height: 3500 },
        { width: 3500, height: 3500 },
        { width: 3500, height: 3500 },
        { width: 3500, height: 3500 },
    ]);
    assert.equal(huge.capped, true);
    assert.ok(huge.canvasWidth <= 5000);
    assert.ok(huge.canvasHeight <= 5000);
});

test('elementsStore resolves @Handle tokens into trigger prompts, reference images, and LoRA', async () => {
    const { resolveElementsInPrompt, sanitizeElementHandle } = await import('../src/lib/elementsStore.js');
    assert.equal(sanitizeElementHandle('@Akira Cyber!'), 'Akira_Cyber');

    const mockElements = [
        {
            id: 'el_1',
            handle: 'Akira',
            name: 'Akira',
            triggerPrompt: 'young woman with silver bob hair and glowing cybernetic visor',
            lora: 'https://example.com/akira.safetensors',
            loraWeight: 0.85,
            images: [{ url: 'https://cdn.example.com/akira.jpg', thumbnail: 'https://cdn.example.com/akira.jpg', name: 'akira' }],
        },
    ];
    const resolved = resolveElementsInPrompt('cinematic close-up of @akira standing in Tokyo rain', mockElements);
    assert.ok(resolved.expandedPrompt.includes('silver bob hair'));
    assert.equal(resolved.elementImages.length, 1);
    assert.equal(resolved.lora, 'https://example.com/akira.safetensors');
    assert.equal(resolved.loraWeight, 0.85);
});

test('promptMatrix expands brace wildcards and builds shared-seed A-B compare jobs', async () => {
    const { expandPromptMatrix, buildCompareJobs } = await import('../src/lib/promptMatrix.js');
    const prompts = expandPromptMatrix('a {cyberpunk|watercolor} samurai in {rain|snow}');
    assert.equal(prompts.length, 4);
    assert.ok(prompts.includes('a cyberpunk samurai in rain'));
    assert.ok(prompts.includes('a watercolor samurai in snow'));

    const jobs = buildCompareJobs({
        baseParams: { aspect_ratio: '16:9' },
        models: [
            { provider: 'siray', id: 'bytedance/seedream-5.5-t2i-spicy', name: 'Seedream 5.5' },
            { provider: 'wavespeed', id: 'wavespeed-ai/z-image/turbo', name: 'Z-Image Turbo' },
        ],
        prompts,
        sharedSeed: 12345,
    });
    assert.equal(jobs.length, 8);
    assert.ok(jobs.every((j) => j.seed === 12345));
});

test('balanceAndCost estimates Seedream 5.5 per-input-image savings when Auto-Merge collapses 4->1', async () => {
    const { estimateGenerationCost } = await import('../src/lib/balanceAndCost.js');
    const unmerged = estimateGenerationCost({
        provider: 'siray',
        modelId: 'bytedance/seedream-5.5-i2i-spicy',
        batchCount: 2,
        inputImageCount: 4,
        mergedInput: false,
    });
    const merged = estimateGenerationCost({
        provider: 'siray',
        modelId: 'bytedance/seedream-5.5-i2i-spicy',
        batchCount: 2,
        inputImageCount: 4,
        mergedInput: true,
    });
    assert.ok(merged.totalCost < unmerged.totalCost);
    assert.ok(merged.savedCost > 0.04, `Expected noticeable savings, got ${merged.savedCost}`);
});

test('cloudStorage mergeGalleryIndexArrays deduplicates by id and preserves cloudUrl/favorite', () => {
    const { mergeGalleryIndexArrays } = require('../electron/lib/cloudStorage.js');
    const merged = mergeGalleryIndexArrays(
        [{ id: 'a1', url: 'https://img/1.png', favorite: true, timestamp: '2026-12-10T10:00:00Z' }],
        [
            { id: 'a1', url: 'https://img/1.png', cloudUrl: 'https://drive.google.com/file/d/abc/view', favorite: false, timestamp: '2026-12-10T10:00:00Z' },
            { id: 'b2', url: 'https://img/2.png', cloudUrl: 'https://drive.google.com/file/d/def/view', timestamp: '2026-12-11T10:00:00Z' },
        ]
    );
    assert.equal(merged.length, 2);
    assert.equal(merged[0].id, 'b2'); // newest first
    assert.equal(merged[1].id, 'a1');
    assert.equal(merged[1].favorite, true);
    assert.equal(merged[1].cloudUrl, 'https://drive.google.com/file/d/abc/view');
});

test('Muapi normalizeMuapiModel classifies image, i2v, ref2v, lipsync, and voice/TTS models accurately', async () => {
    const { normalizeMuapiModel, applyMuapiAudioParam } = await import('../src/lib/muapi.js');

    const ref2v = normalizeMuapiModel({
        name: 'seedance-2-mini-omni-reference',
        category: 'Image to Video',
        group_of: 'video',
        cost: 0.35,
        is_enabled: 1,
        is_coming_soon: false,
        input_fields: ['prompt', 'images_list', 'videos_list', 'audios_list', 'generate_audio'],
    });
    assert.equal(ref2v.mode, 'ref2v');
    assert.equal(ref2v.mediaCategory, 'video');
    assert.equal(ref2v.supportsAudio, true);
    assert.equal(ref2v.supportsMultiRef, true);
    assert.equal(ref2v.price, 0.35);

    const voice = normalizeMuapiModel({
        name: 'elevenlabs-v4',
        category: 'Text to Audio',
        group_of: 'audio',
        cost: 0.08,
        is_enabled: 1,
        input_fields: ['prompt', 'voice_id'],
    });
    assert.equal(voice.mode, 'voice');
    assert.equal(voice.mediaCategory, 'voice');

    const lipsync = normalizeMuapiModel({
        name: 'omnihuman-2-0',
        category: 'Audio to Video',
        group_of: 'avatar',
        cost: 0.4,
        is_enabled: 1,
        input_fields: ['image_url', 'audio_url'],
    });
    assert.equal(lipsync.mode, 'lipsync');
    assert.equal(lipsync.lipsyncInputType, 'image');

    const comingSoon = normalizeMuapiModel({ name: 'future-model', category: 'Text to Image', is_coming_soon: true });
    assert.equal(comingSoon, null);

    // Verify applyMuapiAudioParam maps to each model's exact audio field
    const p1 = {};
    applyMuapiAudioParam(p1, true, { inputFields: ['generate_audio_switch'] });
    assert.equal(p1.generate_audio_switch, true);

    const p2 = {};
    applyMuapiAudioParam(p2, false, { inputFields: ['sound'] });
    assert.equal(p2.sound, 'off');

    const p3 = {};
    applyMuapiAudioParam(p3, true, { inputFields: ['enable_audio'] });
    assert.equal(p3.enable_audio, true);
});

test('aspectRatioIcons renders proportional square, landscape, portrait, and auto icons', async () => {
    const { parseAspectRatioDimensions, renderAspectRatioIcon, getAspectRatioSymbol } = await import('../src/lib/aspectRatioIcons.js');

    const sq = parseAspectRatioDimensions('1:1');
    assert.equal(sq.kind, 'square');
    assert.equal(sq.width, sq.height);
    assert.equal(getAspectRatioSymbol('1:1'), '◻');

    const wide = parseAspectRatioDimensions('16:9');
    assert.equal(wide.kind, 'landscape');
    assert.ok(wide.width > wide.height);
    assert.equal(getAspectRatioSymbol('16:9'), '▭');

    const tall = parseAspectRatioDimensions('9:16');
    assert.equal(tall.kind, 'portrait');
    assert.ok(tall.height > tall.width);
    assert.equal(getAspectRatioSymbol('9:16'), '▯');

    const svg = renderAspectRatioIcon('16:9', { size: 14 });
    assert.ok(svg.includes('<svg') && svg.includes('<rect'));
});

test('Unified video models include ref2v and voice providers expose Voice & LipSync services', async () => {
    const { getUnifiedVideoModels, getVoiceAndLipSyncProviders } = await import('../src/lib/providers/index.js');
    const videos = getUnifiedVideoModels();
    assert.ok(videos.some((m) => m.mode === 't2v'), 'Should include T2V models');
    assert.ok(videos.some((m) => m.mode === 'i2v'), 'Should include I2V models');
    assert.ok(videos.some((m) => m.mode === 'ref2v'), 'Should include Ref2V multi-media models');

    const voiceProvs = getVoiceAndLipSyncProviders();
    const ids = voiceProvs.map((p) => p.id);
    assert.ok(ids.includes('muapi'), 'Muapi should appear as a Voice & LipSync provider');
    assert.ok(ids.includes('wavespeed'), 'WaveSpeed should appear as a Voice & LipSync provider');
    assert.ok(voiceProvs.every((p) => p.hasVoice || p.hasLipSync));
});

test('balanceAndCost accounts for video audioEnabled and voice/lipsync pricing', async () => {
    const { estimateGenerationCost } = await import('../src/lib/balanceAndCost.js');
    const noAudio = estimateGenerationCost({ provider: 'siray', modelId: 'bytedance/seedance-2.5-t2v', mediaType: 'video', duration: 5, resolution: '720p', audioEnabled: false });
    const withAudio = estimateGenerationCost({ provider: 'siray', modelId: 'bytedance/seedance-2.5-t2v', mediaType: 'video', duration: 5, resolution: '720p', audioEnabled: true });
    assert.ok(withAudio.totalCost > noAudio.totalCost, 'Enabling native audio should increase estimated video cost');

    const voiceCost = estimateGenerationCost({ provider: 'muapi', modelId: 'elevenlabs-v4', modelObj: { id: 'elevenlabs-v4', price: 0.08 }, mediaType: 'voice' });
    assert.equal(voiceCost.totalCost, 0.08);
});

test('accountAuth supports Google/X/Facebook/Apple and AES-256-GCM vault encryption roundtrip', async () => {
    const { OAUTH_PROVIDERS, encryptVaultPayload, decryptVaultPayload } = await import('../src/lib/accountAuth.js');
    const providerIds = OAUTH_PROVIDERS.map((p) => p.id);
    assert.deepEqual(providerIds, ['google', 'twitter', 'facebook', 'apple']);

    const samplePayload = JSON.stringify({ keys: { muapi: 'mk_test_123', siray: 'sk_test_456' }, favoriteModels: ['muapi::nano-banana-pro'] });
    const encrypted = await encryptVaultPayload(samplePayload, 'super-secret-passphrase');
    assert.equal(encrypted.alg, 'PBKDF2-SHA256-AES256GCM');
    assert.ok(!encrypted.ct.includes('mk_test_123'));

    const decrypted = await decryptVaultPayload(encrypted, 'super-secret-passphrase');
    assert.equal(decrypted, samplePayload);

    await assert.rejects(
        () => decryptVaultPayload(encrypted, 'wrong-passphrase'),
        /Could not decrypt synced vault/
    );
});

test('accountAuth resolveSupabaseOAuthProvider prefers x, falls back to twitter, and catches disabled providers', async () => {
    const { OAUTH_PROVIDERS, resolveSupabaseOAuthProvider } = await import('../src/lib/accountAuth.js');
    const xProv = OAUTH_PROVIDERS.find((p) => p.id === 'twitter');
    const gProv = OAUTH_PROVIDERS.find((p) => p.id === 'google');
    const cfg = { supabaseUrl: 'https://demo.supabase.co', supabaseAnonKey: 'sb_publishable_demo' };

    assert.equal(xProv.supabaseProvider, 'x');
    assert.equal(await resolveSupabaseOAuthProvider(xProv, cfg, { external: { x: true, twitter: false } }), 'x');
    assert.equal(await resolveSupabaseOAuthProvider(xProv, cfg, { external: { x: false, twitter: true } }), 'twitter');
    assert.equal(await resolveSupabaseOAuthProvider(xProv, cfg, null), 'x');

    await assert.rejects(
        () => resolveSupabaseOAuthProvider(gProv, cfg, { external: { google: false } }),
        (err) => err.code === 'PROVIDER_NOT_ENABLED' && err.message.includes('Authentication → Sign In / Providers')
    );
});

test('GalleryLightbox clampPicasaPan keeps zoomed photo draggable strictly inside window bounds', async () => {
    const { clampPicasaPan } = await import('../src/components/GalleryLightbox.js');

    // At 1x fit, pan always locks to center (0, 0)
    assert.deepEqual(clampPicasaPan({ tx: 120, ty: -90, scale: 1, imgWidth: 800, imgHeight: 600, stageWidth: 1000, stageHeight: 800 }), { tx: 0, ty: 0 });

    // At 2x zoom on 800x600 image inside 1000x800 stage:
    // scaled = 1600x1200 -> maxX = (1600-1000)/2 = 300, maxY = (1200-800)/2 = 200
    assert.deepEqual(clampPicasaPan({ tx: 500, ty: -400, scale: 2, imgWidth: 800, imgHeight: 600, stageWidth: 1000, stageHeight: 800 }), { tx: 300, ty: -200 });
    assert.deepEqual(clampPicasaPan({ tx: 150, ty: -75, scale: 2, imgWidth: 800, imgHeight: 600, stageWidth: 1000, stageHeight: 800 }), { tx: 150, ty: -75 });
});

test('cameraPresets includes pro magazine & latest smartphone cameras, lenses, apertures, and deduplicates prompt suffixes', async () => {
    const {
        PRO_CAMERAS,
        PRO_LENSES,
        PRO_APERTURES,
        QUICK_CAMERA_KITS,
        buildCameraPromptSuffix,
        appendCameraToPrompt,
        getCameraShortSummary,
    } = await import('../src/lib/cameraPresets.js');

    assert.ok(PRO_CAMERAS.some((c) => c.group === 'editorial' && c.id === 'hasselblad_x2d_100c'));
    assert.ok(PRO_CAMERAS.some((c) => c.group === 'smartphone' && c.id === 'iphone_17_pro_max'));
    assert.ok(PRO_LENSES.some((l) => l.group === 'pro' && l.id === '85mm_1_2'));
    assert.ok(PRO_LENSES.some((l) => l.group === 'smartphone' && l.id === 'selfie_23mm'));
    assert.ok(PRO_APERTURES.some((a) => a.id === 'f/1.2') && PRO_APERTURES.some((a) => a.id === 'f/16'));
    assert.ok(QUICK_CAMERA_KITS.length >= 6);

    assert.equal(buildCameraPromptSuffix({ enabled: false, cameraId: 'hasselblad_x2d_100c', lensId: '85mm_1_2', apertureId: 'f/1.4' }), '');
    const suffix = buildCameraPromptSuffix({ enabled: true, cameraId: 'iphone_17_pro_max', lensId: 'selfie_23mm', apertureId: 'f/1.8' });
    assert.ok(suffix.includes('iPhone 17 Pro Max'));
    assert.ok(suffix.includes('23mm front-facing smartphone selfie camera'));
    assert.ok(suffix.includes('f/1.8'));

    const combined = appendCameraToPrompt('portrait in sunlit cafe', { enabled: true, cameraId: 'iphone_17_pro_max', lensId: 'selfie_23mm', apertureId: 'f/1.8' });
    const deduped = appendCameraToPrompt(combined, { enabled: true, cameraId: 'iphone_17_pro_max', lensId: 'selfie_23mm', apertureId: 'f/1.8' });
    assert.equal(deduped, combined, 'Should not append identical camera suffix twice');

    assert.equal(getCameraShortSummary({ enabled: true, cameraId: 'hasselblad_x2d_100c', apertureId: 'f/2.8' }), 'Hasselblad X2D 100C · f/2.8');
});

test('galleryStore listGalleryPage returns only 20 latest items per page and supports filtering', async () => {
    const prevLS = globalThis.localStorage;
    const store = new Map();
    globalThis.localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
    };
    try {
        const { GALLERY_PAGE_SIZE, listGalleryPage } = await import('../src/lib/galleryStore.js');
        assert.equal(GALLERY_PAGE_SIZE, 20);

        const items = Array.from({ length: 45 }, (_, i) => ({
            id: `img_${i}`,
            mediaType: 'image',
            url: `https://example.com/${i}.png`,
            prompt: i % 5 === 0 ? `magazine portrait ${i}` : `landscape ${i}`,
            provider: i % 2 === 0 ? 'wavespeed' : 'muapi',
            favorite: i < 10,
            timestamp: new Date(Date.UTC(2026, 11, 1, 0, i, 0)).toISOString(),
        }));
        globalThis.localStorage.setItem('dreamfield_gallery_fallback', JSON.stringify(items));

        const p1 = await listGalleryPage({ mediaType: 'image', offset: 0, limit: 20 });
        assert.equal(p1.items.length, 20);
        assert.equal(p1.total, 45);
        assert.equal(p1.hasMore, true);
        assert.equal(p1.items[0].id, 'img_44');

        const p2 = await listGalleryPage({ mediaType: 'image', offset: 20, limit: 20 });
        assert.equal(p2.items.length, 20);
        assert.equal(p2.hasMore, true);
        assert.equal(p2.items[0].id, 'img_24');

        const p3 = await listGalleryPage({ mediaType: 'image', offset: 40, limit: 20 });
        assert.equal(p3.items.length, 5);
        assert.equal(p3.hasMore, false);

        const favs = await listGalleryPage({ mediaType: 'image', offset: 0, limit: 20, onlyFavorites: true });
        assert.equal(favs.total, 10);
        assert.equal(favs.hasMore, false);

        const searched = await listGalleryPage({ mediaType: 'image', offset: 0, limit: 20, searchQuery: 'magazine' });
        assert.equal(searched.total, 9);
    } finally {
        if (prevLS === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prevLS;
    }
});

test('autoSaveService sanitizes custom local folder paths and falls back to default', async () => {
    const { getCustomLocalFolder, setCustomLocalFolder } = await import('../src/lib/autoSaveService.js');
    const prevLS = globalThis.localStorage;
    const store = new Map();
    globalThis.localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
    };
    try {
        assert.equal(getCustomLocalFolder(), 'Pictures/Dreamfield-Studio');
        assert.equal(setCustomLocalFolder('/../Download\\MyShots///'), '/Download/MyShots'.replace(/^\/+/, ''));
        assert.equal(getCustomLocalFolder(), 'Download/MyShots');
        assert.equal(setCustomLocalFolder('   '), 'Pictures/Dreamfield-Studio');
    } finally {
        if (prevLS === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prevLS;
    }
});

test('pickWebDirectory handles AbortError cleanly on desktop and explains Android block', async () => {
    const { pickWebDirectory } = await import('../src/lib/autoSaveService.js');
    const prevWin = globalThis.window;
    const prevNav = globalThis.navigator;
    try {
        // Desktop abort returns { cancelled: true, name: '' }
        const abortErr = Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' });
        globalThis.window = {
            showDirectoryPicker: async () => { throw abortErr; },
        };
        Object.defineProperty(globalThis, 'navigator', {
            value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
            configurable: true,
        });
        const desktopRes = await pickWebDirectory();
        assert.deepEqual(desktopRes, { cancelled: true, name: '' });

        // Mobile abort throws actionable Custom Local Folder error
        Object.defineProperty(globalThis, 'navigator', {
            value: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
            configurable: true,
        });
        await assert.rejects(() => pickWebDirectory(), /Custom Local Folder/i);
    } finally {
        if (prevWin === undefined) delete globalThis.window;
        else globalThis.window = prevWin;
        if (prevNav === undefined) delete globalThis.navigator;
        else Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true });
    }
});

test('syncMuapiModels surfaces actionable CORS error instead of raw Failed to fetch in browser', async () => {
    const prevFetch = globalThis.fetch;
    const prevLS = globalThis.localStorage;
    const store = new Map([['muapi_key', 'test-key']]);
    globalThis.localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
    };
    globalThis.fetch = async () => {
        throw new TypeError('Failed to fetch');
    };
    try {
        const { syncMuapiModels } = await import('../src/lib/muapi.js');
        await assert.rejects(
            () => syncMuapiModels(),
            /CORS policy.*api\.muapi\.ai\/api\/v1\/models/i
        );
    } finally {
        globalThis.fetch = prevFetch;
        if (prevLS === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prevLS;
    }
});

test('autoSaveService resolves Capacitor EXTERNAL_STORAGE/DOCUMENTS targets and downloads natively', async () => {
    const { resolveCapacitorSaveTargets, autoSaveAndSync } = await import('../src/lib/autoSaveService.js');
    const picTargets = resolveCapacitorSaveTargets('Pictures/Dreamfield-Studio', 'test.png');
    assert.equal(picTargets[0].directory, 'EXTERNAL_STORAGE');
    assert.equal(picTargets[0].path, 'Pictures/Dreamfield-Studio/test.png');
    assert.equal(picTargets[1].directory, 'DOCUMENTS');
    assert.equal(picTargets[1].path, 'Pictures/Dreamfield-Studio/test.png');
    assert.equal(picTargets[2].directory, 'DATA');

    const docTargets = resolveCapacitorSaveTargets('Documents/MyArt', 'shot.png');
    assert.equal(docTargets[0].directory, 'DOCUMENTS');
    assert.equal(docTargets[0].path, 'MyArt/shot.png');

    const prevWin = globalThis.window;
    const prevLS = globalThis.localStorage;
    const store = new Map([
        ['dreamfield_web_auto_download', 'true'],
        ['dreamfield_custom_local_folder', 'Download/Dreamfield-Studio'],
    ]);
    const calls = [];
    globalThis.localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
    };
    globalThis.window = {
        Capacitor: {
            isNativePlatform: () => true,
            Plugins: {
                Filesystem: {
                    checkPermissions: async () => ({ publicStorage: 'granted' }),
                    downloadFile: async (opts) => {
                        calls.push(opts);
                        if (opts.directory === 'EXTERNAL_STORAGE') {
                            throw new Error('EACCES: scoped storage');
                        }
                        return { path: `/storage/emulated/0/Documents/${opts.path}` };
                    },
                },
            },
        },
    };
    try {
        const res = await autoSaveAndSync({
            url: 'https://cdn.example.com/out.png',
            mediaType: 'image',
            metadata: { id: 'abc12345' },
        });
        assert.equal(calls.length, 2);
        assert.equal(calls[0].directory, 'EXTERNAL_STORAGE');
        assert.equal(calls[1].directory, 'DOCUMENTS');
        assert.match(res.localPath, /^Documents\/Download\/Dreamfield-Studio\//);
        assert.equal(res.saveError, '');
    } finally {
        if (prevWin === undefined) delete globalThis.window;
        else globalThis.window = prevWin;
        if (prevLS === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prevLS;
    }
});

test('themeService resolves dark, light, and system themes and persists preference', async () => {
    const {
        getThemePreference,
        setThemePreference,
        resolveEffectiveTheme,
    } = await import('../src/lib/themeService.js');
    const prevLS = globalThis.localStorage;
    const store = new Map();
    globalThis.localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
    };
    try {
        assert.equal(getThemePreference(), 'dark');
        assert.equal(resolveEffectiveTheme('dark', true), 'dark');
        assert.equal(resolveEffectiveTheme('light', false), 'light');
        assert.equal(resolveEffectiveTheme('system', true), 'light');
        assert.equal(resolveEffectiveTheme('system', false), 'dark');

        setThemePreference('light');
        assert.equal(getThemePreference(), 'light');
        setThemePreference('system');
        assert.equal(getThemePreference(), 'system');
        setThemePreference('invalid-theme');
        assert.equal(getThemePreference(), 'dark');
    } finally {
        if (prevLS === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prevLS;
    }
});

test('referenceUtils parses URLs, prefers hosted URLs over base64 for persistence, and extracts exact refs', async () => {
    const {
        isHttpUrl,
        parseReferenceUrls,
        buildPersistedReferenceImages,
        extractExactReferenceImages,
    } = await import('../src/lib/referenceUtils.js');

    assert.equal(isHttpUrl('https://cdn.example.com/a.png'), true);
    assert.equal(isHttpUrl('data:image/png;base64,abc'), false);

    const parsed = parseReferenceUrls('https://cdn.example.com/1.png, https://cdn.example.com/2.jpg\nhttps://cdn.example.com/1.png not-a-url');
    assert.deepEqual(parsed, ['https://cdn.example.com/1.png', 'https://cdn.example.com/2.jpg']);

    const hugeDataUrl = `data:image/png;base64,${'A'.repeat(250_000)}`;
    const persisted = buildPersistedReferenceImages(
        [
            { url: hugeDataUrl, thumbnail: 'data:image/jpeg;base64,small', name: 'first.png' },
            { url: 'https://cdn.example.com/ref2.jpg', thumbnail: 'data:image/jpeg;base64,dup', name: 'second.jpg' },
        ],
        [
            'https://cdn.example.com/uploaded1.png',
            'https://cdn.example.com/ref2.jpg',
        ]
    );
    assert.equal(persisted.length, 2);
    assert.equal(persisted[0].url, 'https://cdn.example.com/uploaded1.png');
    assert.equal(persisted[0].thumbnail, 'https://cdn.example.com/uploaded1.png');
    assert.equal(persisted[1].url, 'https://cdn.example.com/ref2.jpg');
    assert.equal(persisted[1].thumbnail, 'https://cdn.example.com/ref2.jpg');

    const extracted = extractExactReferenceImages({
        referenceImages: [],
        imagesList: ['https://cdn.example.com/uploaded1.png', 'https://cdn.example.com/ref2.jpg'],
    });
    assert.equal(extracted.length, 2);
    assert.equal(extracted[0].url, 'https://cdn.example.com/uploaded1.png');
    assert.equal(extracted[1].url, 'https://cdn.example.com/ref2.jpg');
});

test('recentPrompts saves up to 50 unique prompts, paginates 3 at a time, and exports/imports with backup', async () => {
    const {
        getRecentPrompts,
        getRecentPromptsPage,
        saveRecentPrompt,
        mergeRecentPrompts,
        clearRecentPrompts,
    } = await import('../src/lib/recentPrompts.js');
    const { exportSettingsBackup, importSettingsBackup } = await import('../src/lib/providers/providerStore.js');
    const prevLS = globalThis.localStorage;
    const store = new Map();
    globalThis.localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
    };
    try {
        assert.deepEqual(getRecentPrompts(), []);
        saveRecentPrompt('First prompt');
        saveRecentPrompt('Second prompt');
        saveRecentPrompt('Third prompt');
        saveRecentPrompt('second PROMPT'); // case-insensitive duplicate moves to front
        assert.deepEqual(getRecentPrompts(3), ['second PROMPT', 'Third prompt', 'First prompt']);

        saveRecentPrompt('Fourth prompt'); // keeps older prompts for Load more
        const p1 = getRecentPromptsPage({ offset: 0, limit: 3 });
        assert.deepEqual(p1.items, ['Fourth prompt', 'second PROMPT', 'Third prompt']);
        assert.equal(p1.total, 4);
        assert.equal(p1.hasMore, true);

        const p2 = getRecentPromptsPage({ offset: 3, limit: 3 });
        assert.deepEqual(p2.items, ['First prompt']);
        assert.equal(p2.hasMore, false);

        // Export alongside API settings backup
        const backupJson = exportSettingsBackup({ includeKeys: false });
        const parsedBackup = JSON.parse(backupJson);
        assert.deepEqual(parsedBackup.recentPrompts, ['Fourth prompt', 'second PROMPT', 'Third prompt', 'First prompt']);

        // Clear and re-import via importSettingsBackup
        clearRecentPrompts();
        saveRecentPrompt('Local new prompt');
        importSettingsBackup(backupJson);
        assert.deepEqual(
            getRecentPrompts(10),
            ['Fourth prompt', 'second PROMPT', 'Third prompt', 'First prompt', 'Local new prompt']
        );

        // Merge helper deduplicates cleanly
        mergeRecentPrompts(['Imported prompt', 'THIRD prompt']);
        assert.equal(getRecentPrompts(10)[0], 'Imported prompt');
    } finally {
        if (prevLS === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prevLS;
    }
});

test('referenceUtils preserves full-res data URLs up to 6MB and only flags >6MB fallbacks as isLowResThumb', async () => {
    const { buildPersistedReferenceImages } = await import('../src/lib/referenceUtils.js');
    const fullResDataUrl = `data:image/png;base64,${'A'.repeat(250_000)}`;
    const kept = buildPersistedReferenceImages(
        [{ url: fullResDataUrl, thumbnail: 'data:image/jpeg;base64,tinythumb', name: 'portrait.png' }],
        []
    );
    assert.equal(kept.length, 1);
    assert.equal(kept[0].url, fullResDataUrl);
    assert.equal(kept[0].isLowResThumb, undefined);

    const oversizedDataUrl = `data:image/png;base64,${'B'.repeat(6_100_000)}`;
    const fallback = buildPersistedReferenceImages(
        [{ url: oversizedDataUrl, thumbnail: 'data:image/jpeg;base64,tinythumb', name: 'huge.png' }],
        []
    );
    assert.equal(fallback.length, 1);
    assert.equal(fallback[0].url, 'data:image/jpeg;base64,tinythumb');
    assert.equal(fallback[0].isLowResThumb, true);
});

test('httpRequest decodes bodyEncoding=base64 into Uint8Array bytes for browser fetch PUT uploads', async () => {
    const { httpRequest } = await import('../src/lib/providers/httpClient.js');
    const prevFetch = globalThis.fetch;
    let capturedBody = null;
    globalThis.fetch = async (_url, opts) => {
        capturedBody = opts.body;
        return {
            ok: true,
            status: 200,
            statusText: 'OK',
            headers: new Map(),
            text: async () => '',
        };
    };
    try {
        const b64 = Buffer.from([137, 80, 78, 71]).toString('base64'); // PNG magic header
        const resp = await httpRequest({
            url: 'https://upload.example.com/signed-put',
            method: 'PUT',
            headers: { 'Content-Type': 'image/png' },
            body: b64,
            bodyEncoding: 'base64',
        });
        assert.equal(resp.ok, true);
        assert.ok(capturedBody instanceof Uint8Array);
        assert.deepEqual(Array.from(capturedBody), [137, 80, 78, 71]);
    } finally {
        globalThis.fetch = prevFetch;
    }
});

test('autoSaveService persists merged-image auto-save settings and builds safe filename prefixes', async () => {
    const {
        getMergedAutoSave,
        setMergedAutoSave,
        getMergedLocalFolder,
        setMergedLocalFolder,
        buildFolderFilenamePrefix,
    } = await import('../src/lib/autoSaveService.js');
    const prevLS = globalThis.localStorage;
    const store = new Map();
    globalThis.localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
    };
    try {
        assert.equal(getMergedAutoSave(), true);
        setMergedAutoSave(false);
        assert.equal(getMergedAutoSave(), false);
        setMergedAutoSave(true);
        assert.equal(getMergedAutoSave(), true);

        assert.equal(getMergedLocalFolder(), 'Pictures/Dreamfield-Studio/Merged');
        assert.equal(setMergedLocalFolder('/../Download\\My Merged///'), 'Download/My Merged');
        assert.equal(buildFolderFilenamePrefix('Pictures/Dreamfield-Studio/My Merged!'), 'My_Merged_');
    } finally {
        if (prevLS === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prevLS;
    }
});

test('Core UI studio components link cleanly via ESM without missing imports', async () => {
    const [img, vid, settings, cinema] = await Promise.all([
        import('../src/components/ImageStudio.js'),
        import('../src/components/VideoStudio.js'),
        import('../src/components/SettingsModal.js'),
        import('../src/components/CinemaStudio.js'),
    ]);
    assert.equal(typeof img.ImageStudio, 'function');
    assert.equal(typeof vid.VideoStudio, 'function');
    assert.equal(typeof settings.SettingsModal, 'function');
    assert.equal(typeof cinema.CinemaStudio, 'function');
});

test('customApiClient parses Kinovi modelId/label/mediaType responses and exposes video models in Video Studio', async () => {
    const {
        extractModelsListFromResponse,
        normalizeCustomModelEntry,
        syncCustomProviderModels,
    } = await import('../src/lib/providers/customApiClient.js');
    const { saveCustomProvider } = await import('../src/lib/providers/providerStore.js');
    const { getUnifiedImageModels, getUnifiedVideoModels } = await import('../src/lib/providers/index.js');

    const kinoviSample = {
        models: [
            { modelId: 'seedance2-5', label: 'Seedance 2.5', mediaType: 'video', category: 'reference-to-video' },
            { modelId: 'seedream-5.0-pro', label: 'Seedream 5.0 Pro', mediaType: 'image', category: 'text-to-image' },
        ],
        total: 2,
        limit: 200,
        offset: 0,
        hasMore: false,
    };

    const raw = extractModelsListFromResponse(kinoviSample);
    assert.equal(raw.length, 2);
    const normVid = normalizeCustomModelEntry(raw[0]);
    assert.equal(normVid.id, 'seedance2-5');
    assert.equal(normVid.name, 'Seedance 2.5');
    assert.equal(normVid.mediaType, 'video');
    assert.equal(normVid.mode, 'ref2v');

    const prevLS = globalThis.localStorage;
    const prevFetch = globalThis.fetch;
    const store = new Map();
    globalThis.localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
    };
    globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Map(),
        text: async () => JSON.stringify(kinoviSample),
    });
    try {
        const saved = saveCustomProvider({
            id: 'custom_kinovi_test',
            name: 'Kinovi',
            baseUrl: 'https://kinovi.ai/api/v1',
            apiKey: 'test-key',
            protocol: 'async-poll',
            models: [],
        });
        const synced = await syncCustomProviderModels(saved.id);
        assert.equal(synced.length, 2);

        const vidModels = getUnifiedVideoModels({ providerFilter: saved.id });
        assert.equal(vidModels.length, 1);
        assert.equal(vidModels[0].id, 'seedance2-5');
        assert.equal(vidModels[0].providerName, 'Kinovi');

        const imgModels = getUnifiedImageModels({ providerFilter: saved.id });
        assert.equal(imgModels.length, 1);
        assert.equal(imgModels[0].id, 'seedream-5.0-pro');
    } finally {
        globalThis.fetch = prevFetch;
        if (prevLS === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prevLS;
    }
});

test('customApiClient supports fal.ai Authorization: Key header, model catalog sync, and queue status_url -> response_url polling', async () => {
    const {
        buildCustomHeaders,
        normalizeCustomModelEntry,
        syncCustomProviderModels,
        generateCustomImage,
        generateCustomVideo,
    } = await import('../src/lib/providers/customApiClient.js');
    const { saveCustomProvider } = await import('../src/lib/providers/providerStore.js');

    // 1. Auth header: Authorization: Key <apiKey>
    const headers = buildCustomHeaders({ authType: 'key', apiKey: 'fal-secret-key' });
    assert.equal(headers.Authorization, 'Key fal-secret-key');

    // 2. Model normalization from fal.ai /v1/models format
    const normImg = normalizeCustomModelEntry({
        endpoint_id: 'fal-ai/flux/dev',
        metadata: { display_name: 'FLUX.1 [dev]', category: 'text-to-image' },
    });
    assert.equal(normImg.id, 'fal-ai/flux/dev');
    assert.equal(normImg.name, 'FLUX.1 [dev]');
    assert.equal(normImg.mediaType, 'image');
    assert.equal(normImg.mode, 't2i');

    const normVid = normalizeCustomModelEntry({
        endpoint_id: 'fal-ai/kling-video/v2/master/text-to-video',
        metadata: { display_name: 'Kling 2 Master T2V', category: 'text-to-video' },
    });
    assert.equal(normVid.id, 'fal-ai/kling-video/v2/master/text-to-video');
    assert.equal(normVid.mediaType, 'video');
    assert.equal(normVid.mode, 't2v');

    // 3. End-to-end mock: sync from api.fal.ai/v1/models + image/video queue submit -> status_url -> response_url
    const prevLS = globalThis.localStorage;
    const prevFetch = globalThis.fetch;
    const store = new Map();
    const seenRequests = [];
    globalThis.localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
    };
    globalThis.fetch = async (url, opts = {}) => {
        seenRequests.push({ url, method: opts.method || 'GET', auth: opts.headers?.Authorization, body: opts.body });
        if (url.startsWith('https://api.fal.ai/v1/models')) {
            return {
                ok: true,
                status: 200,
                statusText: 'OK',
                headers: new Map(),
                text: async () => JSON.stringify({
                    models: [
                        { endpoint_id: 'fal-ai/flux/dev', metadata: { display_name: 'FLUX.1 [dev]', category: 'text-to-image' } },
                        { endpoint_id: 'fal-ai/kling-video/v2/master/text-to-video', metadata: { display_name: 'Kling 2 Master', category: 'text-to-video' } },
                    ],
                    has_more: false,
                    next_cursor: null,
                }),
            };
        }
        if (url === 'https://queue.fal.run/fal-ai/flux/dev') {
            return {
                ok: true,
                status: 200,
                statusText: 'OK',
                headers: new Map(),
                text: async () => JSON.stringify({
                    request_id: 'req-img-1',
                    status: 'IN_QUEUE',
                    status_url: 'https://queue.fal.run/fal-ai/flux/requests/req-img-1/status',
                    response_url: 'https://queue.fal.run/fal-ai/flux/requests/req-img-1',
                }),
            };
        }
        if (url === 'https://queue.fal.run/fal-ai/flux/requests/req-img-1/status') {
            return {
                ok: true,
                status: 200,
                statusText: 'OK',
                headers: new Map(),
                text: async () => JSON.stringify({ status: 'COMPLETED' }),
            };
        }
        if (url === 'https://queue.fal.run/fal-ai/flux/requests/req-img-1') {
            return {
                ok: true,
                status: 200,
                statusText: 'OK',
                headers: new Map(),
                text: async () => JSON.stringify({
                    images: [{ url: 'https://v3.fal.media/files/output-img.png' }],
                }),
            };
        }
        if (url === 'https://queue.fal.run/fal-ai/kling-video/v2/master/text-to-video') {
            return {
                ok: true,
                status: 200,
                statusText: 'OK',
                headers: new Map(),
                text: async () => JSON.stringify({
                    request_id: 'req-vid-1',
                    status: 'IN_QUEUE',
                    status_url: 'https://queue.fal.run/fal-ai/kling-video/requests/req-vid-1/status',
                    response_url: 'https://queue.fal.run/fal-ai/kling-video/requests/req-vid-1',
                }),
            };
        }
        if (url === 'https://queue.fal.run/fal-ai/kling-video/requests/req-vid-1/status') {
            return {
                ok: true,
                status: 200,
                statusText: 'OK',
                headers: new Map(),
                text: async () => JSON.stringify({ status: 'COMPLETED' }),
            };
        }
        if (url === 'https://queue.fal.run/fal-ai/kling-video/requests/req-vid-1') {
            return {
                ok: true,
                status: 200,
                statusText: 'OK',
                headers: new Map(),
                text: async () => JSON.stringify({
                    video: { url: 'https://v3.fal.media/files/output-vid.mp4' },
                }),
            };
        }
        return { ok: false, status: 404, statusText: 'Not Found', headers: new Map(), text: async () => 'not found' };
    };
    try {
        const saved = saveCustomProvider({
            id: 'custom_fal_test',
            name: 'fal.ai',
            baseUrl: 'https://queue.fal.run',
            apiKey: 'fal-secret-key',
            protocol: 'async-poll',
            authType: 'key',
            models: [],
        });

        const synced = await syncCustomProviderModels(saved.id);
        assert.equal(synced.length, 2);

        const imgRes = await generateCustomImage(saved.id, {
            model: 'fal-ai/flux/dev',
            prompt: 'cyberpunk portrait',
        });
        assert.deepEqual(imgRes.outputs, ['https://v3.fal.media/files/output-img.png']);

        const vidRes = await generateCustomVideo(saved.id, {
            model: 'fal-ai/kling-video/v2/master/text-to-video',
            prompt: 'cinematic drone shot',
            duration: 30,
        });
        assert.equal(vidRes.url, 'https://v3.fal.media/files/output-vid.mp4');

        // Verify Authorization: Key was used on queue requests and duration was sent
        const vidSubmit = seenRequests.find((r) => r.url === 'https://queue.fal.run/fal-ai/kling-video/v2/master/text-to-video');
        assert.equal(vidSubmit.auth, 'Key fal-secret-key');
        assert.equal(JSON.parse(vidSubmit.body).duration, '30');
    } finally {
        globalThis.fetch = prevFetch;
        if (prevLS === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prevLS;
    }
});
