import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installLite } from './lib/lite';
import { installViewportVars } from './lib/viewport';
import './styles/index.css';

// Windows and sheets follow the visible screen (above a phone's keyboard).
installViewportVars();
installLite();

// Ask for the letters now, so the floor is laid out once with them and not again when they arrive.
for (const w of [400, 500, 600, 700]) void document.fonts?.load(`${w} 14px "IBM Plex Sans Arabic"`, 'اa').catch(() => undefined);

// A page file from before an update is gone from the server: load the new version (once).
window.addEventListener('vite:preloadError', (e) => {
  const last = Number(sessionStorage.getItem('lounge-reloaded') ?? 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem('lounge-reloaded', String(Date.now()));
  e.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
