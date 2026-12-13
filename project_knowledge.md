# Dreamfield-Studio: Technical Documentation & Context

This document describes the architecture, key components, multi-provider API clients, storage/cloud sync pipeline, and packaging setup for **Dreamfield-Studio** (forked and refined from `Anil-matcha/Open-Generative-AI`).

## 1. Project Vision & Overview

**Dreamfield-Studio** is a desktop-first AI image and video creation studio packaged with Electron (`npm run electron:build:win` for Windows `.exe` installer and portable builds).

- **Stack:** Electron 33, Vite 5, Vanilla JavaScript, Tailwind CSS, IndexedDB, Node.js native IPC (`storageManager`, `cloudStorage`, `httpProxy`).
- **Repository:** `https://github.com/YukihimeX/Dreamfield-Studio`

## 2. Core Architecture

```tree
electron/
├── main.js                      # Electron window & IPC registration
├── preload.js                   # Exposes window.localAI & window.dreamfield bridges
└── lib/
    ├── storageManager.js        # Auto-save to local PC folder, metadata JSON sidecar, cloud mirror folder
    ├── cloudStorage.js          # Google Drive OAuth2/API v3, AWS S3/R2/B2/MinIO SigV4, WebDAV
    ├── httpProxy.js             # CORS-free HTTP & Streamable HTTP (SSE) IPC proxy
    ├── localInference*.js       # sd.cpp local image engine
    └── wan2gp*.js               # Wan2GP local/MCP video engine

src/
├── components/
│   ├── Header.js                # Dreamfield-Studio brand bar, live queue pill, Outputs shortcut
│   ├── ImageStudio.js           # Higgsfield-style Gallery + Docked Non-Blocking Composer
│   ├── VideoStudio.js           # Multi-provider Video Gallery + Docked Composer
│   ├── GalleryLightbox.js       # Fullscreen split-view inspector (metadata, Reuse, Ref, Cloud upload)
│   └── SettingsModal.js         # API Providers, Custom OpenAI/Streamable HTTP, Storage, Cloud Sync, Local Models
└── lib/
    ├── providers/
    │   ├── httpClient.js        # Electron IPC HTTP/SSE proxy with browser fetch fallback
    │   ├── providerStore.js     # API keys, unlimited custom providers, synced catalogs, favorites, concurrency
    │   ├── wavespeedClient.js   # WaveSpeedAI v3 API + live model sync + signed media uploads
    │   ├── sirayClient.js       # Siray.ai v1 API + live model sync + base64 data-URL I2I
    │   ├── customApiClient.js   # OpenAI Images, Streamable HTTP SSE Chat, Async-Poll REST
    │   └── index.js             # Unified multi-provider catalog & generation facade
    ├── galleryStore.js          # IndexedDB gallery history + legacy migration + persistent composer drafts
    ├── generationQueue.js       # Concurrent batch job queue (cancel, retry, live progress, auto-save)
    └── autoSaveService.js       # Triggers local disk save + background cloud sync on completion
```

## 3. Packaging & Verification

- Unit tests: `npm test`
- Frontend bundle: `npm run vite:build`
- Windows `.exe` installer & portable: `npm run electron:build:win` (or `npm run electron:build:win:portable`)
- Desktop dev mode: `npm run electron:dev`
