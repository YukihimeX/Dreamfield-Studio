const http = require('http');

/**
 * Generic Electron loopback OAuth2 callback server for Google, X (Twitter),
 * Facebook, and Apple sign-in via system browser.
 * Handles both authorization code (?code=...) and implicit hash (#access_token=...).
 */
function startOAuthFlow({ provider = 'google', authorizeBaseUrl, extraParams = {}, shell }) {
    if (!authorizeBaseUrl) {
        throw new Error('OAuth authorize URL is required.');
    }

    return new Promise((resolve, reject) => {
        const server = http.createServer();
        let settled = false;

        const cleanup = () => {
            if (!settled) {
                settled = true;
                try { server.close(); } catch (_) { /* ignore */ }
            }
        };

        const timeout = setTimeout(() => {
            cleanup();
            reject(new Error(`${provider} sign-in timed out after 3 minutes.`));
        }, 180_000);

        server.on('request', (req, res) => {
            try {
                const reqUrl = new URL(req.url, 'http://127.0.0.1');

                if (reqUrl.pathname === '/token') {
                    const accessToken = reqUrl.searchParams.get('access_token') || '';
                    const refreshToken = reqUrl.searchParams.get('refresh_token') || '';
                    const expiresIn = reqUrl.searchParams.get('expires_in') || '3600';
                    const error = reqUrl.searchParams.get('error') || reqUrl.searchParams.get('error_description') || '';

                    res.writeHead(200, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ ok: !error }));
                    clearTimeout(timeout);
                    cleanup();
                    if (error) reject(new Error(error));
                    else resolve({ accessToken, refreshToken, expiresIn: Number(expiresIn) || 3600 });
                    return;
                }

                if (reqUrl.pathname !== '/callback') {
                    res.writeHead(404);
                    res.end('Not found');
                    return;
                }

                const code = reqUrl.searchParams.get('code');
                const error = reqUrl.searchParams.get('error') || reqUrl.searchParams.get('error_description');

                if (error) {
                    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                    res.end(`<body style="font-family:system-ui;background:#0a0a0f;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center"><h2 style="color:#f87171">Sign-in Cancelled</h2><p style="opacity:.7">You can close this tab and return to Dreamfield-Studio.</p></div></body>`);
                    clearTimeout(timeout);
                    cleanup();
                    reject(new Error(`OAuth sign-in failed: ${error}`));
                    return;
                }

                if (code) {
                    const port = server.address().port;
                    const redirectUri = `http://127.0.0.1:${port}/callback`;
                    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                    res.end(`<body style="font-family:system-ui;background:#0a0a0f;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center"><h2 style="color:#22d3ee">Signed in to Dreamfield-Studio ✓</h2><p style="opacity:.7">Your encrypted API keys & settings are syncing. You can close this tab.</p></div></body>`);
                    clearTimeout(timeout);
                    cleanup();
                    resolve({ code, redirectUri });
                    return;
                }

                // Implicit flow fallback: forward URL fragment (#access_token=...) to /token
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                res.end(`<!doctype html><html><body style="font-family:system-ui;background:#0a0a0f;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center"><h2 id="msg" style="color:#22d3ee">Completing Dreamfield-Studio sign-in...</h2><p style="opacity:.7">You can close this tab once finished.</p></div><script>
                    const h = new URLSearchParams(location.hash.slice(1));
                    fetch('/token?' + h.toString()).then(() => {
                        document.getElementById('msg').textContent = 'Signed in to Dreamfield-Studio ✓';
                    });
                </script></body></html>`);
            } catch (err) {
                clearTimeout(timeout);
                cleanup();
                reject(err);
            }
        });

        server.listen(0, '127.0.0.1', () => {
            const port = server.address().port;
            const redirectUri = `http://127.0.0.1:${port}/callback`;
            const authUrl = new URL(authorizeBaseUrl);
            authUrl.searchParams.set('redirect_to', redirectUri);
            authUrl.searchParams.set('redirect_uri', redirectUri);
            for (const [k, v] of Object.entries(extraParams || {})) {
                if (v !== undefined && v !== null && v !== '') {
                    authUrl.searchParams.set(k, String(v));
                }
            }
            shell.openExternal(authUrl.toString());
        });
    });
}

function register() {
    const { ipcMain, shell } = require('electron');
    ipcMain.handle('auth:start-oauth', async (_, opts = {}) => {
        return startOAuthFlow({ ...opts, shell });
    });
}

module.exports = { register, startOAuthFlow };
