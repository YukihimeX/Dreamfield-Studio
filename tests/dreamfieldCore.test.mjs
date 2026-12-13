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
