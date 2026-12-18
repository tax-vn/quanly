import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { initEarlyPWAInstallListener } from './hooks/usePWAInstall.ts';
import './index.css';

initEarlyPWAInstallListener();

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let hasReloadedForUpdate = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || hasReloadedForUpdate) return;
    hasReloadedForUpdate = true;
    window.location.reload();
  });
}

registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    if (!registration || !import.meta.env.PROD) return;

    let lastCheck = Date.now();
    const checkForUpdate = () => {
      const now = Date.now();
      if (now - lastCheck < 30_000) return;
      lastCheck = now;
      registration.update().catch(() => {});
    };

    // Check immediately once page finishes loading
    registration.update().catch(() => {});

    // Check when user returns to the tab or focuses the window
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkForUpdate();
      }
    });
    window.addEventListener('focus', checkForUpdate);

    // Periodic check every 5 minutes for long-running office tabs
    window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        checkForUpdate();
      }
    }, 5 * 60 * 1000);
  },
});

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
