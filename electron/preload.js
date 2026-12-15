const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('localAI', {
    isElectron: true,

    // ── sd.cpp engine ──────────────────────────────────────────────────────
    getBinaryStatus: () => ipcRenderer.invoke('local-ai:binary-status'),
    downloadBinary: () => ipcRenderer.invoke('local-ai:download-binary'),

    listModels: () => ipcRenderer.invoke('local-ai:list-models'),
    downloadModel: (modelId) => ipcRenderer.invoke('local-ai:download-model', modelId),
    downloadAuxiliary: (auxKey) => ipcRenderer.invoke('local-ai:download-auxiliary', auxKey),
    deleteModel: (modelId) => ipcRenderer.invoke('local-ai:delete-model', modelId),
    cancelDownload: (modelId) => ipcRenderer.invoke('local-ai:cancel-download', modelId),

    generate: (params) => ipcRenderer.invoke('local-ai:generate', params),
    cancelGeneration: () => ipcRenderer.invoke('local-ai:cancel-generation'),

    // ── Wan2GP engine (local folder or remote MCP server) ──────────────────
    wan2gp: {
        getConfig:  () => ipcRenderer.invoke('wan2gp:get-config'),
        setConfig:  (cfg) => ipcRenderer.invoke('wan2gp:set-config', cfg),
        setUrl:     (url) => ipcRenderer.invoke('wan2gp:set-url', url),
        check:      (cfg) => ipcRenderer.invoke('wan2gp:check', cfg),
        pickFolder: () => ipcRenderer.invoke('wan2gp:pick-folder'),
        probe:      (url) => ipcRenderer.invoke('wan2gp:probe', url),
        listModels: () => ipcRenderer.invoke('wan2gp:list-models'),
        generate:   (params) => ipcRenderer.invoke('wan2gp:generate', params),
        cancelGeneration: () => ipcRenderer.invoke('wan2gp:cancel-generation'),
        uploadFile: (payload) => ipcRenderer.invoke('wan2gp:upload-file', payload),
    },

    // Progress events — both engines emit on local-ai:progress
    onProgress: (callback) => {
        const listener = (_, data) => callback(data);
        ipcRenderer.on('local-ai:progress', listener);
        return () => ipcRenderer.removeListener('local-ai:progress', listener);
    },
    onDownloadProgress: (callback) => {
        const listener = (_, data) => callback(data);
        ipcRenderer.on('local-ai:download-progress', listener);
        return () => ipcRenderer.removeListener('local-ai:download-progress', listener);
    },
});

contextBridge.exposeInMainWorld('dreamfield', {
    isElectron: true,
    storage: {
        getConfig: () => ipcRenderer.invoke('storage:get-config'),
        setConfig: (partial) => ipcRenderer.invoke('storage:set-config', partial),
        pickFolder: (opts) => ipcRenderer.invoke('storage:pick-folder', opts),
        saveMedia: (payload) => ipcRenderer.invoke('storage:save-media', payload),
        openFolder: (dirPath) => ipcRenderer.invoke('storage:open-folder', dirPath),
        revealFile: (filePath) => ipcRenderer.invoke('storage:reveal-file', filePath),
        fileExists: (filePath) => ipcRenderer.invoke('storage:file-exists', filePath),
    },
    cloud: {
        getConfig: () => ipcRenderer.invoke('cloud:get-config'),
        setConfig: (partial) => ipcRenderer.invoke('cloud:set-config', partial),
        startGDriveAuth: (opts) => ipcRenderer.invoke('cloud:gdrive-auth', opts),
        testConnection: (overrideCfg) => ipcRenderer.invoke('cloud:test', overrideCfg),
        upload: (payload) => ipcRenderer.invoke('cloud:upload', payload),
        syncGallery: (payload) => ipcRenderer.invoke('cloud:sync-gallery', payload),
        syncVault: (payload) => ipcRenderer.invoke('cloud:sync-vault', payload),
    },
    auth: {
        startOAuth: (opts) => ipcRenderer.invoke('auth:start-oauth', opts),
    },
    http: {
        request: (opts) => ipcRenderer.invoke('dreamfield:http-request', opts),
        streamStart: (opts) => ipcRenderer.invoke('dreamfield:http-stream-start', opts),
        streamAbort: (streamId) => ipcRenderer.invoke('dreamfield:http-stream-abort', streamId),
        onStreamChunk: (callback) => {
            const listener = (_, data) => callback(data);
            ipcRenderer.on('dreamfield:http-stream-chunk', listener);
            return () => ipcRenderer.removeListener('dreamfield:http-stream-chunk', listener);
        },
    },
});
