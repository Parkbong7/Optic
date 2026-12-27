// Firebase of the admin panel itself (project optimize-admin), from admin/.env.local.

import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';

const env = import.meta.env;

export const app = initializeApp({
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
});

export const auth = getAuth(app);
export const google = new GoogleAuthProvider();
google.setCustomParameters({ prompt: 'select_account' });
export const db = getFirestore(app);
const functions = getFunctions(app, 'asia-south1');

export const call = <In, Out>(name: string) => async (data: In): Promise<Out> => (await httpsCallable<In, Out>(functions, name)(data)).data;

/** Readable text from a Firebase error. */
export function errorText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.replace(/^Firebase(Error)?:\s*/, '').replace(/\s*\(([a-z-]+\/[a-z-]+)\)\.?$/, '');
}
