// Shared helpers for the shop scripts (create-tenant, link-tenant, deploy-all).
// They run on the Optimize owner's PC with the owner's own Google login:
//   firebase login                              (Firebase CLI)
//   gcloud auth login                           (Google Cloud CLI)
//   gcloud auth application-default login      (lets these scripts read and update the admin panel's shops)

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

export const ADMIN_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** The shop app (repo root): its firebase.json deploys rules, functions and hosting to a shop project. */
export const SHOP_DIR = resolve(ADMIN_DIR, '..');
export const REGION = 'asia-south1';

export function loadEnv() {
  const file = join(ADMIN_DIR, '.env.local');
  if (!existsSync(file)) throw new Error('admin/.env.local is missing. Copy admin/.env.example and fill it in.');
  const env = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

const quote = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `"${String(a).replace(/"/g, '\\"')}"`);

/**
 * Runs a command and returns its output. Throws with the command's error text when it fails,
 * unless `ok` lists text that means "already done" (then returns null).
 */
export function run(cmd, args, { cwd = SHOP_DIR, env, quiet = false, ok = [], input } = {}) {
  const line = [cmd, ...args].map(quote).join(' ');
  if (!quiet) console.log(`\n> ${line}`);
  const r = spawnSync(line, { cwd, shell: true, encoding: 'utf8', env: { ...process.env, ...env }, input, maxBuffer: 64 * 1024 * 1024 });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  if (r.status !== 0) {
    if (ok.some((t) => out.includes(t))) {
      if (!quiet) console.log('  (already done)');
      return null;
    }
    throw new Error(`Failed: ${line}\n${out.trim().slice(-3000)}`);
  }
  if (!quiet && r.stdout?.trim()) console.log(r.stdout.trim().slice(-1500));
  return r.stdout ?? '';
}

/** Runs a firebase CLI command with --json and returns its `result`. */
export function firebaseJson(args, opts = {}) {
  const out = run('firebase', [...args, '--json'], { quiet: true, ...opts });
  if (out === null) return null;
  const start = out.indexOf('{');
  const parsed = JSON.parse(out.slice(start));
  if (parsed.status && parsed.status !== 'success') throw new Error(parsed.error ?? out);
  return parsed.result;
}

export function checkTools() {
  for (const [cmd, help] of [
    ['firebase', 'Install with: npm install -g firebase-tools, then run: firebase login'],
    ['gcloud', 'Install the Google Cloud CLI from https://cloud.google.com/sdk/docs/install, then run: gcloud auth login and gcloud auth application-default login'],
  ]) {
    const r = spawnSync(`${cmd} --version`, { shell: true, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`${cmd} was not found. ${help}`);
  }
}

let adminDbCache;
/** The admin panel's database, with the owner's own Google login (application default credentials). */
export function adminDb(env) {
  if (!adminDbCache) {
    initializeApp({ projectId: env.VITE_FIREBASE_PROJECT_ID || 'optimize-admin' });
    adminDbCache = getFirestore();
  }
  return adminDbCache;
}

export async function getTenant(env, id) {
  if (!id) throw new Error('Give the shop ID shown in the admin panel, e.g.: npm run tenant:create -- city-lens-ab12');
  const snap = await adminDb(env).collection('tenants').doc(id).get();
  if (!snap.exists) throw new Error(`No shop with ID ${id} in the admin panel.`);
  return { id: snap.id, ...snap.data() };
}

export const updateTenant = (env, id, patch) => adminDb(env).collection('tenants').doc(id).update(patch);

/** The admin panel's functions run as this account; it needs read and write access to each shop's database. */
export const adminServiceAccount = (env) => `${env.VITE_FIREBASE_MESSAGING_SENDER_ID}-compute@developer.gserviceaccount.com`;

export function grantAdminAccess(env, projectId) {
  run('gcloud', [
    'projects',
    'add-iam-policy-binding',
    projectId,
    `--member=serviceAccount:${adminServiceAccount(env)}`,
    '--role=roles/datastore.user',
    '--condition=None',
    '--quiet',
  ]);
}

/** The shop project's web app config (creates the web app if there is none). */
export function webConfigFor(projectId, displayName) {
  let apps = firebaseJson(['apps:list', 'WEB', '--project', projectId]) ?? [];
  if (!apps.length) {
    firebaseJson(['apps:create', 'WEB', displayName.slice(0, 40) || 'Optimize CRM', '--project', projectId]);
    apps = firebaseJson(['apps:list', 'WEB', '--project', projectId]) ?? [];
  }
  const appId = apps[0]?.appId;
  if (!appId) throw new Error(`No web app in ${projectId}.`);
  const res = firebaseJson(['apps:sdkconfig', 'WEB', appId, '--project', projectId]);
  const c = res?.sdkConfig ?? res;
  return {
    apiKey: c.apiKey,
    authDomain: c.authDomain,
    projectId: c.projectId,
    storageBucket: c.storageBucket ?? '',
    messagingSenderId: c.messagingSenderId,
    appId: c.appId,
  };
}

/** Builds the shop app (repo root) pointed at one shop's project. Values in the environment beat .env files. */
export function buildShopApp(webConfig) {
  run('npx', ['vite', 'build'], {
    env: {
      VITE_FIREBASE_API_KEY: webConfig.apiKey,
      VITE_FIREBASE_AUTH_DOMAIN: webConfig.authDomain,
      VITE_FIREBASE_PROJECT_ID: webConfig.projectId,
      VITE_FIREBASE_STORAGE_BUCKET: webConfig.storageBucket,
      VITE_FIREBASE_MESSAGING_SENDER_ID: webConfig.messagingSenderId,
      VITE_FIREBASE_APP_ID: webConfig.appId,
      VITE_USE_EMULATORS: 'false',
      VITE_APP_CHECK_SITE_KEY: '',
    },
  });
  // A stale build would send one shop's app to another: check the project ID is in the output.
  const assets = join(SHOP_DIR, 'dist', 'assets');
  const found = readdirSync(assets).some((f) => f.endsWith('.js') && readFileSync(join(assets, f), 'utf8').includes(webConfig.projectId));
  if (!found) throw new Error(`The build does not contain ${webConfig.projectId}. Nothing was deployed.`);
}

/** The card machine keys must exist before the functions deploy. Shops without a machine get a placeholder; a real key is never replaced. */
function ensureMachineKeys(projectId) {
  for (const name of ['PAYTM_KEY', 'PINELABS_TOKEN']) {
    const found = run('firebase', ['functions:secrets:get', name, '--project', projectId], { quiet: true, ok: ['not found', 'NOT_FOUND', 'does not exist', 'No secret'] });
    if (found !== null) continue;
    const dir = mkdtempSync(join(tmpdir(), 'opt-'));
    try {
      const file = join(dir, name);
      writeFileSync(file, 'not-set-yet');
      run('firebase', ['functions:secrets:set', name, '--project', projectId, '--data-file', file, '--non-interactive'], { quiet: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

/** Deploys rules, indexes, functions and the built app to one shop project. Retries once (first deploys often wait for Google permissions). */
export async function deployShop(projectId) {
  ensureMachineKeys(projectId);
  const args = ['deploy', '--project', projectId, '--only', 'firestore,storage,functions,hosting', '--force', '--non-interactive'];
  try {
    run('firebase', args);
  } catch (e) {
    console.log('\nDeploy failed once. Waiting 90 seconds (new projects need time for permissions) and trying again…');
    await new Promise((r) => setTimeout(r, 90_000));
    run('firebase', args);
  }
}

export async function accessToken() {
  return run('gcloud', ['auth', 'print-access-token'], { quiet: true }).trim();
}

/** A Google REST call with the owner's gcloud login. */
export async function googleApi(method, url, body, projectId) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json', 'x-goog-user-project': projectId },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : {};
}

export const randomText = (bytes = 24) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString('base64url');
export const randomDigits = (n = 8) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => String(b % 10)).join('');
