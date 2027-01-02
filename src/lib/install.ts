// Installing the app on a computer or phone (Chrome, Edge, Android, and iPhone via Safari's
// "Add to Home Screen"). The browser's install offer arrives once, early, so it is caught at start-up.

import { useSyncExternalStore } from 'react';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let offer: InstallPromptEvent | null = null;
let justInstalled = false;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

const standalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/** iPhone and iPad have no install button; the user adds the app from Safari's Share menu. */
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Android's Chrome often holds its install offer back (just opened, or turned down before), and some browsers
 *  never send one. The app can still be added from the browser's own menu. */
export const isAndroid = () => /android/i.test(navigator.userAgent);

export function startInstallSupport(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    offer = e as InstallPromptEvent;
    changed();
  });
  window.addEventListener('appinstalled', () => {
    offer = null;
    justInstalled = true;
    changed();
  });
  // The service worker is needed for installing; in development it would only get in the way.
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => undefined));
  }
}

export type InstallState = 'installed' | 'ready' | 'ios' | 'android' | 'unavailable';

function state(): InstallState {
  if (standalone() || justInstalled) return 'installed';
  if (offer) return 'ready';
  if (isIos()) return 'ios';
  if (isAndroid()) return 'android';
  return 'unavailable';
}

export function useInstall(): { state: InstallState; install: () => Promise<void> } {
  const s = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    state,
  );
  return {
    state: s,
    install: async () => {
      if (!offer) return;
      const o = offer;
      offer = null;
      await o.prompt();
      await o.userChoice.catch(() => undefined);
      changed();
    },
  };
}
