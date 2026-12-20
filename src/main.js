import './style.css';
import { Header } from './components/Header.js';
import { MobileNavBar } from './components/MobileNavBar.js';
import { ImageStudio } from './components/ImageStudio.js';
import { VideoStudio } from './components/VideoStudio.js';
import { SettingsModal } from './components/SettingsModal.js';
import { captureGDriveOAuthCallbackFromHash } from './lib/mobileCloudSync.js';
import { handleWebOAuthRedirect } from './lib/accountAuth.js';
import { initTheme } from './lib/themeService.js';

initTheme();

// Capture Google Drive OAuth2 redirect token on mobile PWA return
const capturedDriveToken = captureGDriveOAuthCallbackFromHash();

// Register PWA Service Worker for Android & iOS installable app support
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && window.location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

const app = document.querySelector('#app');
let contentArea;

// Keep all mounted page nodes so async generation survives tab switches
const mountedPages = {};

// Router — show/hide instead of destroy
function navigate(page) {
  if (!contentArea) return;

  // Hide all existing pages
  Object.values(mountedPages).forEach(node => { node.style.display = 'none'; });

  if (mountedPages[page]) {
    // Already mounted — just show it again
    mountedPages[page].style.display = '';
  } else {
    // First visit — create a wrapper and mount the studio into it
    const wrapper = document.createElement('div');
    wrapper.style.cssText = 'width:100%;height:100%;display:flex;flex-direction:column;';
    contentArea.appendChild(wrapper);
    mountedPages[page] = wrapper;

    if (page === 'image') {
      wrapper.appendChild(ImageStudio());
    } else if (page === 'video') {
      wrapper.appendChild(VideoStudio());
    } else if (page === 'cinema') {
      import('./components/CinemaStudio.js').then(({ CinemaStudio }) => {
        wrapper.appendChild(CinemaStudio());
      });
    } else if (page === 'lipsync') {
      import('./components/LipSyncStudio.js').then(({ LipSyncStudio }) => {
        wrapper.appendChild(LipSyncStudio());
      });
    } else if (page === 'workflows') {
      import('./components/WorkflowStudio.js').then(({ WorkflowStudio }) => {
        wrapper.appendChild(WorkflowStudio());
      });
    } else if (page === 'agents') {
      import('./components/AgentStudio.js').then(({ AgentStudio }) => {
        wrapper.appendChild(AgentStudio());
      });
    } else if (page === 'mcp-cli') {
      import('./components/McpCliStudio.js').then(({ McpCliStudio }) => {
        wrapper.appendChild(McpCliStudio());
      });
    }
  }
}

app.innerHTML = '';
// Pass navigate to Header so links work
app.appendChild(Header(navigate));

contentArea = document.createElement('main');
contentArea.id = 'content-area';
contentArea.className = 'flex-1 relative w-full overflow-hidden flex flex-col bg-app-bg min-h-0';
app.appendChild(contentArea);

// Mobile bottom navigation bar (Android & iOS)
app.appendChild(MobileNavBar(navigate));

// Initial Route
navigate('image');

if (capturedDriveToken) {
  setTimeout(() => document.body.appendChild(SettingsModal(null, 'cloud')), 250);
}
// Complete any returning Google/X/Facebook/Apple web OAuth redirect
handleWebOAuthRedirect().catch(() => {});

// Event Listener for Navigation
window.addEventListener('navigate', (e) => {
  if (e.detail.page === 'settings') {
    document.body.appendChild(SettingsModal());
  } else {
    navigate(e.detail.page);
  }
});
