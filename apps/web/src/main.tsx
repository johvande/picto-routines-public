import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import { BrowserRouter } from 'react-router';
import { AppRoutes } from './App';
import './styles/tokens.css';
import './app.css';
import { I18nProvider } from './I18nProvider';
import { registerServiceWorker } from './pwa/register';

const root = document.getElementById('root');
if (!root) {
  throw new Error('Root element #root not found');
}

// A mailed login link carries its token in the fragment. Read it once, then drop it from
// the address bar and history (the finish page keeps it in memory only).
const hash = window.location.hash;
if (window.location.pathname.startsWith('/login/finish') && hash !== '') {
  window.history.replaceState(null, '', window.location.pathname);
}

// The app shell and the PDFs saved on this device work offline (S-25, OFF-01).
void registerServiceWorker('serviceWorker' in navigator ? navigator.serviceWorker : undefined);

createRoot(root).render(
  <StrictMode>
    <I18nProvider>
      <BrowserRouter>
        <AppRoutes hash={hash} />
      </BrowserRouter>
    </I18nProvider>
  </StrictMode>,
);
