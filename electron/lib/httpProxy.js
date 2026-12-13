const activeStreams = new Map();

/**
 * Registers CORS-free HTTP request & Streamable HTTP (SSE) IPC handlers in Electron.
 * Allows custom OpenAI-compatible endpoints, WaveSpeed, Siray, and self-hosted proxies
 * to work cleanly from the desktop app while keeping BrowserWindow webSecurity: true.
 */
function register() {
    const { ipcMain } = require('electron');

    ipcMain.handle('dreamfield:http-request', async (_, opts = {}) => {
        const {
            url,
            method = 'GET',
            headers = {},
            body = undefined,
            bodyEncoding = 'utf8', // 'utf8' | 'base64'
            timeoutMs = 120_000,
        } = opts;

        if (!url || !/^https?:\/\//i.test(url)) {
            throw new Error(`Invalid HTTP URL: ${url}`);
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
            let fetchBody = undefined;
            if (body !== undefined && body !== null && method !== 'GET' && method !== 'HEAD') {
                fetchBody = bodyEncoding === 'base64' ? Buffer.from(body, 'base64') : body;
            }

            const resp = await fetch(url, {
                method,
                headers,
                body: fetchBody,
                signal: controller.signal,
            });

            const respHeaders = {};
            resp.headers.forEach((value, key) => {
                respHeaders[key.toLowerCase()] = value;
            });

            const text = await resp.text();
            return {
                ok: resp.ok,
                status: resp.status,
                statusText: resp.statusText,
                headers: respHeaders,
                body: text,
            };
        } finally {
            clearTimeout(timer);
        }
    });

    ipcMain.handle('dreamfield:http-stream-start', async (event, opts = {}) => {
        const {
            streamId,
            url,
            method = 'POST',
            headers = {},
            body = undefined,
            timeoutMs = 300_000,
        } = opts;

        if (!streamId || !url || !/^https?:\/\//i.test(url)) {
            throw new Error('Invalid stream request parameters');
        }

        const controller = new AbortController();
        activeStreams.set(streamId, controller);
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
            const resp = await fetch(url, {
                method,
                headers,
                body,
                signal: controller.signal,
            });

            const respHeaders = {};
            resp.headers.forEach((value, key) => {
                respHeaders[key.toLowerCase()] = value;
            });

            if (!resp.ok) {
                const errText = await resp.text().catch(() => '');
                return {
                    ok: false,
                    status: resp.status,
                    statusText: resp.statusText,
                    headers: respHeaders,
                    body: errText,
                };
            }

            if (!resp.body) {
                const text = await resp.text();
                return { ok: true, status: resp.status, headers: respHeaders, body: text, streamed: false };
            }

            const reader = resp.body.getReader();
            const decoder = new TextDecoder('utf-8');
            let fullText = '';

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                const chunk = decoder.decode(value, { stream: true });
                fullText += chunk;
                if (!event.sender.isDestroyed()) {
                    event.sender.send('dreamfield:http-stream-chunk', { streamId, chunk });
                }
            }
            const tail = decoder.decode();
            if (tail) {
                fullText += tail;
                if (!event.sender.isDestroyed()) {
                    event.sender.send('dreamfield:http-stream-chunk', { streamId, chunk: tail });
                }
            }

            return {
                ok: true,
                status: resp.status,
                statusText: resp.statusText,
                headers: respHeaders,
                body: fullText,
                streamed: true,
            };
        } finally {
            clearTimeout(timer);
            activeStreams.delete(streamId);
        }
    });

    ipcMain.handle('dreamfield:http-stream-abort', (_, streamId) => {
        const controller = activeStreams.get(streamId);
        if (controller) {
            controller.abort();
            activeStreams.delete(streamId);
            return true;
        }
        return false;
    });
}

module.exports = { register };
