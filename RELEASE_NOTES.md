# Dreamfield-Studio Release Notes

## v2.3.12

### ⚡ fal.ai Queue API Compatibility & 45s / Custom Video Duration
- **`fal.ai` Custom API Integration (`src/lib/providers/customApiClient.js`, `src/components/SettingsModal.js`)**:
  - Added `Authorization: Key <key> (fal.ai)` option to the Custom API Provider **Auth Header** dropdown (`authType: 'key'`).
  - Added 1-click **⚡ fal.ai Preset** (`https://queue.fal.run`, `Async Submit + Poll REST`, `Authorization: Key`) and **⚡ Kinovi Preset** buttons to the Custom API form.
  - Added live model syncing against `https://api.fal.ai/v1/models` with `next_cursor` / `has_more` pagination and `endpoint_id` / `metadata.display_name` / `metadata.category` parsing.
  - Updated `generateCustomImage()` and `generateCustomVideo()` to follow fal.ai's queue lifecycle (`POST https://queue.fal.run/{endpoint_id}` → poll `status_url` until `COMPLETED` → `GET response_url` for final media).
- **Extended & Custom Video Durations up to 45s (`src/components/VideoStudio.js`, `src/lib/providers/index.js`)**:
  - Expanded Video Studio duration presets up to `45s` (`5s`, `10s`, `15s`, `20s`, `30s`, `45s`) and added a **Custom (1–45s)...** input so models like Kling 4.5 are no longer capped at `15s`.

---

## v2.3.11

### 🔌 Custom API Live Sync (Kinovi) & Video Studio Support
- **Fixed `Synced 0 models` for Kinovi & Custom APIs (`src/lib/providers/customApiClient.js`)**:
  - Updated `normalizeCustomModelEntry()` and `extractModelsListFromResponse()` to parse `modelId`, `label`, `mediaType`, `category`, top-level arrays, and nested `{ data / models / items / results / list }` responses.
  - Added automatic `hasMore` pagination (`limit=200`), fallback probing of `/v1/models` and `/api/v1/models`, and merging with any manually added comma-separated model IDs.
- **Custom API Providers in Video Studio (`src/lib/providers/index.js`, `src/components/VideoStudio.js`)**:
  - Removed the `!p.isCustom` filter so custom providers like **Kinovi** appear in **Video Studio** provider tabs and work with **↻ Sync**.
  - Added custom provider video models to `getUnifiedVideoModels()` and wired `generateCustomVideo()` (supporting Kinovi's `/jobs/createTask` & `/jobs/recordInfo`, generic `async-poll`, and `/videos/generations`).

---

## v2.3.10

### 🖼️ Fixed Browser/PWA Binary Ref Uploads & Full-Res Variant / Reuse Identity Lock
- **Fixed WaveSpeed Binary Upload in Browser / Mobile PWA (`src/lib/providers/httpClient.js`)**:
  - Browser `fetch()` now decodes `bodyEncoding: 'base64'` into raw `Uint8Array` binary bytes before PUTting to signed upload URLs, fixing failed/corrupted WaveSpeed uploads in Web & PWA so real, full-resolution `https://` reference URLs are returned and persisted.
- **Preserved Full-Resolution Reference Images on Variant & Reuse (`src/lib/referenceUtils.js`)**:
  - Raised the inline IndexedDB fallback cap from `200 KB` to `6 MB` when no hosted URL exists, preventing full-resolution original and combined multi-image merged references from being silently downgraded to tiny thumbnails.
- **Accurate Mobile PWA Storage UI (`src/components/SettingsModal.js`)**:
  - Hid desktop-only `Choose Folder` / `Choose Merged Folder` buttons and `Pictures/` presets on Mobile PWA, clearly showing `Download/` filename prefixing instead.

---

## v2.3.9

### 🐛 Blank Image Studio Fix, Identity-Locked Variants, Paginated Recent Prompts & Merged Auto-Save
- **Fixed Blank Image Studio Tab (`src/components/ImageStudio.js`)**:
  - Restored missing `DEFAULT_VISIBLE_PROMPTS`, `getRecentPromptsPage`, and `isDataUrl` imports that caused a `ReferenceError` when mounting the Image Studio tab.
- **Full-Resolution Reference Identity Lock on Variant & Reuse (`src/components/ImageStudio.js`, `src/lib/referenceUtils.js`)**:
  - Automatically uploads full-resolution `data:` reference images to hosted server URLs before generating on Muapi / WaveSpeed so both the API request and saved gallery metadata preserve full character identity.
  - Explicitly flags legacy thumbnail-only references with `isLowResThumb` and an amber `⚠` warning badge instead of silently sending blurry thumbnails.
  - Preserves `lora` and `loraWeight` on **⚡ Variant**.
- **Recent Prompts (`🕘 Recent Prompt`) with Lazy `Load more` & Backup Sync (`src/lib/recentPrompts.js`, `src/lib/providers/providerStore.js`)**:
  - Added **🕘 Recent Prompt** next to **@ Elements**, displaying the last 3 unique prompts lazily on click with a **Load more** button (stores up to 50 unique prompts).
  - Included `recentPrompts` in **Export / Import Settings Backup JSON**.
- **Auto-Save Combined Multi-Image Merged JPG Locally (`src/lib/autoSaveService.js`, `src/components/SettingsModal.js`)**:
  - Automatically saves combined multi-image merged JPEGs to local storage with configurable folder/prefix controls in **Settings → Local Storage**, and prefixes Mobile PWA downloads with the chosen folder label.

---

## v2.3.8

### 🔗 Hosted Reference Image URLs & Exact Variant / Reuse Parity
- **URL Input for Reference Images (`src/lib/referenceUtils.js`, `ImageStudio.js`, `VideoStudio.js`)**:
  - Added a **🔗 URL** button and inline URL bar in **Image Studio** (and **🔗 URL** button in **Video Studio**) so you can paste one or more `https://` reference image URLs directly without uploading local files or consuming extra RAM.
  - Added a subtle `🔗` badge on reference chips backed by hosted server URLs.
- **RAM-Safe Persistence of Exact Server Reference URLs (`src/lib/generationQueue.js`)**:
  - Persists hosted `imagesList` URLs and lightweight `referenceImages` on every gallery item, preferring server URLs over duplicate base64 thumbnails.
- **Exact Restoration on ⚡ Variant & Reuse Prompt & All Settings**:
  - **Reuse Prompt & All Settings** now restores the exact prompt, settings, and exact reference image URL(s) that generated that image (clearing stale unrelated references).
  - **⚡ Variant** now sends the exact original reference image URL(s) saved with that gallery item instead of substituting unrelated images from the composer.

---

## v2.3.7

### 🎨 Light (White) & System Themes + Variant Fix
- **Theme Selection (`Settings → 🎨 Appearance`, `src/lib/themeService.js`, `src/styles/theme-light.css`)**:
  - Choose between **🌙 Dark Studio**, **☀️ Light (White)**, and **💻 System (Auto)** (live-syncs with OS `prefers-color-scheme`).
  - Engineered a high-contrast Light theme using crisp `#f1f5f9` / `#ffffff` surfaces, `#cbd5e1` borders, `#0f172a` / `#334155` slate typography, and accessible `#0891b2` ocean-cyan accents — while keeping media lightbox darkrooms and photo hover overlays clearly legible.
- **Fixed ⚡ Variant Missing `images` Error (`src/components/ImageStudio.js`, `src/lib/generationQueue.js`)**:
  - Resolved `Invalid request body: field "images" is required` when clicking **Variant** on image-to-image / edit models (e.g. Seedream 5.5 Edit).
  - Updated `triggerGenerate` to ignore empty `referenceImages: []` arrays, fall back to active composer references, and fall back to the source gallery image URL when needed.
  - Preserved reference thumbnail fallbacks in `generationQueue.js` when oversized inline base64 data URLs are stripped for mobile RAM savings.

---

## v2.3.6

### 📲 Mobile Auto-Download Fix & Scrollable Create Box
- **Fixed Mobile APK Automatic Download (`src/lib/autoSaveService.js`)**:
  - Switched Capacitor native auto-saving to check/request `publicStorage` permissions and prefer native **`Filesystem.downloadFile()`** (zero WebView CORS errors, zero base64 RAM overhead for large images and videos).
  - Mapped `Download/` and `Pictures/` folders to **`EXTERNAL_STORAGE`** first, with automatic fallback to **`DOCUMENTS`** and **`DATA`** when Android Scoped Storage restricts direct writes.
  - Added **`CapacitorHttp`** fallback before WebView `fetch` for `writeFile()`, plus explicit `saveError` reporting instead of silently swallowing failures.
- **Scrollable Create Box & Reference Trays (`src/components/ImageStudio.js`, `src/components/VideoStudio.js`)**:
  - Added bounded vertical scrolling (`max-h-[48dvh] md:max-h-[60dvh]`) to the composer cards and `max-h-28` scrolling to reference image/media trays so the **Generate** button never gets pushed below the bottom navigation tabs.
- **Dedicated Mobile Release Pipeline (`.github/workflows/release-mobile.yml`)**:
  - Bundles `@capacitor/filesystem@6` into both Android `.apk` and iOS `.ipa` builds and always builds after `Mobile` is merged and pushed.

---

## v2.3.5

### 🧩 Multi-Image Merge Toggle (`≤5000×5000px`) & Mobile Fixes
- **Explicit Multi-Image Merge Checkbox (`Merge N→1 JPG (≤5000px)`)**:
  - **Video Studio (`Ref2V`)**: Added a persistent **Merge N→1 JPG (≤5000px)** checkbox toggle in the Ref2V multi-media tray and wired `mergeReferenceImagesToJpeg(..., { maxDimension: 5000, quality: 0.9 })` into `triggerGenerate` (with automatic provider upload for Muapi & WaveSpeedAI) to combine 2+ reference images into a single zero-crop JPEG strictly capped at **5000 × 5000 px**.
  - **Image Studio**: Upgraded the multi-image Auto-Merge pill into an explicit checkbox toggle clearly indicating the `≤5000px` dimension cap.
- **Android APK / Mobile Custom Local Folder (`src/lib/autoSaveService.js`, `src/components/SettingsModal.js`)**:
  - Added a **📁 Custom Local Folder** section with `Pictures`, `Download`, and `Documents` presets, path sanitization, and Capacitor native Filesystem saving (`Documents/<folder>/`).
  - Replaced raw WebView `AbortError` popups with clean desktop cancel handling and inline mobile guidance.
- **Muapi.ai Live Sync CORS & Proxy Fix (`src/lib/muapi.js`)**:
  - Routed `MuapiClient._postJson()` through `httpRequest(...)` so Electron IPC, Capacitor native HTTP, and configured Mobile CORS Proxy URLs apply uniformly.
  - Updated `syncMuapiModels()` to retry as a simple headerless GET, check for an optional same-origin `./muapi-models.json` snapshot, and display an actionable CORS message instead of raw `Failed to fetch`.
- **Mobile-Responsive Cinema Studio (`src/components/CinemaStudio.js`)**:
  - Converted the fixed `HISTORY` sidebar into a collapsible mobile drawer (`🕒 History` / `✕ Close`) while keeping it docked on desktop.
  - Stacked the floating prompt bar vertically on mobile, wrapped toolbar controls, clamped AR/Resolution dropdowns inside `window.innerWidth`, and updated hero/canvas spacing to use `dvh`.

---

## v2.3.4

### ⚡ Mobile RAM Optimization & Pro Camera Presets
- **Pinterest-Style Dynamic Gallery Loading (20 at a time)**:
  - Both **Image Studio** and **Video Studio** now load only the **20 most recent items** via an IndexedDB descending `timestamp` cursor (`listGalleryPage`) instead of loading the entire gallery into RAM at startup — preventing mobile PWA crashes with 100+ generations.
  - Scrolling near the bottom automatically appends the next 20 items via `IntersectionObserver` without clearing or re-decoding existing cards (plus a manual **Load 20 more** button).
  - Added `decoding="async"`, `fetchpriority="low"`, `content-visibility: auto` (`.gallery-card-cv`), and `preload="metadata"` on gallery videos so off-screen media consumes minimal RAM.
  - Upgraded `updateGalleryItem()` to direct O(1) IndexedDB key lookup (`store.get(id)`) instead of reading the entire gallery table, and stripped huge inline base64 blobs from persisted `referenceImages` history metadata.
- **Pro Magazine & Latest Smartphone Camera, Lens & Aperture Presets (`src/lib/cameraPresets.js`)**:
  - Added a collapsible **📷 Camera** drawer in **Image Studio** with an **Include in Prompt** toggle, live prompt suffix preview, and 1-click kits (*Vogue Cover*, *Beauty Studio*, *Creamy Bokeh*, *Portra Film*, *iPhone Selfie*, *Pixel Candid*, *Zeiss Mobile*).
  - **Magazine & Portrait Cameras**: Hasselblad X2D 100C, Hasselblad H6D-100c, Phase One IQ4 150MP, Fujifilm GFX 100 II, Leica M11, Leica SL3, Canon EOS R5 Mark II, Sony A7R V, Nikon Z8, Mamiya RZ67 Pro II (6×7 film), Contax G2, ARRI Alexa 35.
  - **Latest Smartphone Cameras**: iPhone 17 Pro Max, iPhone 16 Pro Max, Samsung Galaxy S25 Ultra, Google Pixel 10 Pro, Xiaomi 15 Ultra, Vivo X200 Ultra.
  - **Lenses & Apertures**: 85mm f/1.2, 105mm f/1.4, 135mm f/1.8, 110mm f/2 MF, 80mm f/1.9 MF, 50mm f/1.2, 35mm f/1.4, 24mm f/1.4, 70-200mm f/2.8, Front Selfie 23mm, Smartphone 24mm & 3×–5× Tele, plus apertures `f/1.2` through `f/16`.
  - Automatically appends the chosen suffix before sending to the API, deduplicates repeated appends, and restores camera settings on **↻ Reuse**.

---

## v2.3.3

### ✨ Viewer & Mobile Fixes
- **Full Picasa Photo Viewer (Zoom + Bounded Drag-Pan)**: Upgraded `GalleryLightbox.js` with smooth mouse-wheel zoom toward the cursor, `+` / `−` / `Fit` zoom controls (`100%–600%`), double-click / double-tap zoom, two-finger mobile pinch-to-zoom, and smooth click-and-drag / touch-drag panning clamped cleanly within the app window bounds.
- **Solid Opaque Mobile Settings Popup**: Fixed the transparent Settings quick-menu popup on mobile (caused by Tailwind v3 ignoring invalid `/98` opacity modifiers) by applying a solid `#0e0e16` background, high `z-index`, and a tap-outside dismiss backdrop — plus fixed `/98` opacity classes across `@ Elements` and mobile bottom-sheet pickers.
- **Fixed Mobile Batch Auto-Redirect & Queue Loss**:
  - Replaced raw cross-origin `<a download>` auto-download clicks in `autoSaveService.js` (which mobile browsers ignored `download` on, navigating the tab to the full image URL and wiping active queues) with safe same-origin `Blob` downloads that never navigate away from the app.
  - Updated `GenerationQueue` to persist finished media to the Gallery **before** running background auto-save/cloud-sync, persist active/queued jobs in `localStorage` across mobile tab reloads (auto-resuming unstarted queued jobs and preserving interrupted jobs for 1-click Retry), and guard active batches with `beforeunload`.

---

## v2.3.2

### 🛠 OAuth Sign-In & Mobile UI Fixes
- **Supabase X (Twitter) OAuth 2.0 Fix**: Updated `accountAuth.js` to use Supabase's modern OAuth 2.0 provider slug (`x`) with automatic fallback to legacy `twitter` (OAuth 1.0a) based on the project's live `/auth/v1/settings`.
- **Supabase Provider Pre-Check & Setup Guide**: Added an automatic `/auth/v1/settings` pre-check before OAuth redirects so disabled providers display a clear in-app setup checklist (exact OAuth Callback URL and Supabase Redirect URLs) instead of redirecting to a raw JSON `400` error page.
- **Publishable Key Label**: Updated the Account & Sync panel to explicitly label the field **Supabase Publishable / Anon Key** (`sb_publishable_...` or `eyJ...`).
- **Mobile Vertical Header & Viewport Fix**:
  - Shrunk the brand logo to a compact icon and folded wide `Funds` / `Language` / `Account` controls into a single compact `⚙` gear menu on narrow mobile portrait screens (`< 768px`), keeping **Image**, **Video**, **Lip Sync / Audio**, and **Cinema** tabs unobstructed and always accessible.
  - Switched `#app` viewport height to `100dvh` so mobile browser address bars never push the bottom navigation bar off-screen, and added **Audio / Lip Sync** directly to the Mobile bottom navigation bar.

---

## v2.3.1

### ✨ New Features
- **Muapi.ai "Sync Live Models"**: Added live model catalog sync (`GET /api/v1/models`) for **Muapi.ai** in **Settings → API Providers** as well as inside the Image, Video, and Lip Sync model pickers — automatically normalizing active `T2I`, `I2I`, `T2V`, `I2V`, `Ref2V`, `Lip Sync`, and `Voice / Audio` models with live USD pricing and input field schemas.
- **Video Studio: Audio Enable Toggle**: Added a persistent **🔊 Audio On / 🔇 Audio Off** toggle in the Video Studio composer, automatically mapping to each provider/model's exact audio field (`generate_audio`, `enable_audio`, `generate_audio_switch`, `sound`) across Muapi.ai, WaveSpeedAI, and Siray.ai, and factoring audio into live cost estimates.
- **Video Studio: `I2V` & `Ref2V` Multi-Media Reference Mode**: Added dedicated `Text → Video (T2V)`, `I2V (Start / End)`, and `Ref2V (Multi-Media)` mode tabs and model filters so you are no longer limited to Start Frame and End Frame — attach up to 9 reference images (`@image1..9`), reference video clips (`@video1..3`), and reference audio clips (`@audio1..3`) with drag-and-drop support across Muapi Omni Reference, Siray Ref2V (HappyWan / Seedance 2.5 / Kling 4.0 / Wan 3.0 / Vidu Q4), and WaveSpeed Ref2V models.
- **Proportional Square & Rectangle Aspect Ratio Icons**: Upgraded aspect ratio buttons and pickers in both **Image Studio** and **Video Studio** with crisp proportional square (`1:1`), horizontal rectangle (`16:9`, `21:9`, `4:3`, `3:2`), vertical rectangle (`9:16`, `3:4`, `2:3`), and `auto` SVG symbols.
- **Account Sign-In (Google / X / Facebook / Apple) & Cross-Device Encrypted Sync**:
  - Added **👤 Sign In** in the Header and a new **👤 Account & Sync** tab in Settings supporting **Google**, **X (Twitter)**, **Facebook**, and **Apple** OAuth sign-in.
  - End-to-end encrypts your API keys (`Muapi`, `WaveSpeed`, `Siray`, Custom APIs), favorite models, `@ Elements`, and studio preferences with **PBKDF2 + AES-256-GCM** so logging in on another device immediately restores your workspace (via Supabase Auth, connected Google Drive / S3 / WebDAV Cloud Vault, or copyable `DFSYNC:` codes).
- **Refresh Gallery + Live Balance & Cost Right Below "Generate"**:
  - Added **↻ Refresh** gallery buttons and active-provider **💰 Balance** pills to both **Image Studio** and **Video Studio**.
  - Moved the live cost & balance readout (`Est. Cost: ~$... · Bal: $...`) directly underneath the **Generate** button in Image, Video, and Lip Sync / Voice studios.
- **Lip Sync & Higgsfield-Style Voice / Audio Studio**:
  - Upgraded the **Lip Sync** tab into a dual-section **🎙 Lip Sync** + **🔊 Voice & Audio** studio that dynamically surfaces every API provider offering Voice/Audio or Lip Sync services (Muapi ElevenLabs v4, Seed TTS 3.0, Fish S2.1 Pro, MiniMax Speech 2.6 / Voice Clone, Suno Speech / Music, MMAudio v2, OmniHuman, Kling Avatar; WaveSpeed MiniMax Speech, Dia TTS, MMAudio, OmniHuman, InfiniteTalk, LatentSync; plus synced Siray / Custom voice models).
  - Added a 1-click **🎙 Use in Lip Sync →** bridge to load generated voice audio directly into Lip Sync.

### 🛠 Bug Fixes & Optimizations
- **Fixed Google Drive Cloud Gallery Sync Crash**: Replaced undefined `ensureGDriveAccessToken` with `refreshGDriveTokenIfNeeded` and corrected the swapped parameter order in `ensureGDriveFolder` inside `electron/lib/cloudStorage.js`.
- **Eliminated 1-Second Gallery DOM Thrashing**: Updated `ImageStudio.js` so running-job elapsed timers update `.job-elapsed` text nodes in-place instead of clearing and re-rendering the entire gallery grid every second.
- **Fixed Header Queue Counter Clobbering**: Aggregated active and queued counts across both Image and Video queues in `Header.js` so concurrent jobs never hide each other's live status pill.
- **Fixed Video Studio Live Sync & Duplicate Handlers**: Removed duplicate `onchange` assignments and added listeners for `dreamfield:providers-updated`, `dreamfield:balances-updated`, and `dreamfield:gallery-synced`.
- **Electron CORS Proxy for Muapi & Accurate Spend Tracking**: Routed Muapi JSON requests through Electron's main-process HTTP proxy when available and forwarded `audioEnabled` + live model pricing into daily spend tracking.
- **CI & Automated Release Notes**: Added `.github/workflows/ci.yml` for continuous testing/build validation and enhanced `.github/workflows/release.yml` to inject versioned release notes from `RELEASE_NOTES.md` directly into published GitHub Releases.

---

## v2.3.0

- **Smart Zero-Crop Multi-Image Auto-Merger (`🧩 Merge N→1`)**: Combines multiple reference images into a single `≤5000×5000px` JPEG to save multi-image API fees, with live `👁 Preview Merge`.
- **`@ Elements` / Soul ID Presets**: Reusable characters, styles, products, and scenes with `@` live prompt autocomplete and up to 6 reference photos + optional LoRA.
- **Live API Funds / Credits Box & Cost Estimator**: Real-time balances for Muapi, WaveSpeedAI, and Siray + Today's Estimated Spend.
- **`⚖ A-B Model Compare & Prompt Variable Matrix`**: Side-by-side multi-model comparison with locked seed and `{a|b|c}` wildcard expansion.
- **1-Click `🎬 Animate in Video Studio`**: Send generated images straight to Video Studio as Start Frame.
- **Bidirectional Cloud Gallery Sync & Automated PC + Mobile Multi-OS Releases**.
