// Firebase settings from the environment (.env.local). With no settings the app runs as the
// browser-only demo; with them it runs on Firebase ("live"). The Firebase SDK itself is loaded
// only in live mode (src/data/live.ts), so the demo stays small.

const env = import.meta.env;

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY ?? '',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN ?? '',
  projectId: env.VITE_FIREBASE_PROJECT_ID ?? '',
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET ?? '',
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? '',
  appId: env.VITE_FIREBASE_APP_ID ?? '',
};

/** True when the app talks to Firebase instead of keeping everything in this browser. */
export const LIVE = !!(firebaseConfig.apiKey && firebaseConfig.projectId);

/** Region of the Cloud Functions (functions/src/config.ts). */
export const FUNCTIONS_REGION = 'asia-south1';

/** Use the local emulators (npm run emulators) instead of the real project. */
export const USE_EMULATORS = env.VITE_USE_EMULATORS === 'true';

/** reCAPTCHA Enterprise site key for App Check. Empty = App Check off. */
export const APP_CHECK_SITE_KEY = env.VITE_APP_CHECK_SITE_KEY ?? '';
