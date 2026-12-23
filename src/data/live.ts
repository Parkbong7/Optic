// Firebase side of the data layer (live mode only; loaded on demand by store.ts).
// Phase 1: sign-in through Cloud Functions, and live copies of settings, masters, roles,
// users, devices and the audit log. Customers, stock, bills and expenses move here in
// phases 2 to 4; until then they stay in this browser (see store.ts).

import { initializeApp } from 'firebase/app';
import { ReCaptchaEnterpriseProvider, initializeAppCheck } from 'firebase/app-check';
import {
  browserSessionPersistence,
  connectAuthEmulator,
  getAuth,
  onAuthStateChanged,
  setPersistence,
  signInWithCustomToken,
  signOut,
} from 'firebase/auth';
import {
  addDoc,
  collection,
  connectFirestoreEmulator,
  doc,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { connectStorageEmulator, getDownloadURL, getStorage, ref, uploadBytes } from 'firebase/storage';
import { APP_CHECK_SITE_KEY, FUNCTIONS_REGION, USE_EMULATORS, firebaseConfig } from '../lib/firebase';
import {
  MODULE_KEYS,
  type AuditEntry,
  type Cart,
  type Company,
  type DbState,
  type Level,
  type Masters,
  type Msg,
  type Role,
  type User,
  type WaSettings,
} from '../types';
import type { LoginResult } from './store';

const app = initializeApp(firebaseConfig);
if (APP_CHECK_SITE_KEY && !USE_EMULATORS) {
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(APP_CHECK_SITE_KEY), isTokenAutoRefreshEnabled: true });
}
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);
const functions = getFunctions(app, FUNCTIONS_REGION);
if (USE_EMULATORS) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectStorageEmulator(storage, '127.0.0.1', 9199);
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}
// Like the demo: closing the browser tab signs the user out (shared shop computers).
const persistence = setPersistence(auth, browserSessionPersistence);

// ---------- device identity ----------

const DEVICE_KEY = 'optical-crm-device-key';

/** A random 32-character ID made once per browser. It cannot be guessed, so it identifies an approved device. */
export function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id || !/^[0-9a-f]{32}$/.test(id)) {
    id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

/** "Windows · Chrome", shown to the admin who approves the device. */
export function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone or iPad' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Device';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${os} · ${br}`;
}

// ---------- calls to Cloud Functions ----------

export type LoginOptions =
  | { status: 'setup' }
  | { status: 'pending'; code: string; shop: string }
  | { status: 'approved'; shop: string; logo: string; users: { id: string; name: string; role: string; locked: boolean }[] };

const call = <I, O>(name: string) => httpsCallable<I, O>(functions, name);

/** Plain words for a failed call: the function's own message, or a network hint. */
export function errorText(e: unknown): string {
  const err = e as { code?: string; message?: string };
  if (err?.code === 'functions/unavailable' || err?.code === 'unavailable') return 'No connection to the server. Check the internet and try again.';
  if (err?.code === 'permission-denied' || err?.code === 'firestore/permission-denied') return 'Your role cannot do this.';
  // A function that is missing (not deployed) or blocked reaches the browser as a bare "internal".
  if (err?.code === 'functions/internal' && /^internal$/i.test(err.message ?? '')) {
    return 'The server is not answering. Either the server functions are not deployed to this project yet, or the internet is down.';
  }
  return err?.message?.replace(/^Firebase: /, '') || 'Something went wrong. Try again.';
}

export async function loginOptions(): Promise<LoginOptions> {
  try {
    return (await call<{ deviceId: string; deviceName: string }, LoginOptions>('loginOptions')({ deviceId: deviceId(), deviceName: deviceName() })).data;
  } catch (e) {
    throw new Error(errorText(e));
  }
}

/** Checks the PIN on the server, then signs in and waits until the user's data has arrived. */
export async function pinLogin(userId: string, pin: string): Promise<LoginResult> {
  const r = (await call<unknown, LoginResult | { ok: true; token: string }>('pinLogin')({ deviceId: deviceId(), userId, pin })).data;
  if (!r.ok) return r;
  await persistence;
  await signInWithCustomToken(auth, (r as { token: string }).token);
  await whenReady();
  return { ok: true };
}

export interface SetupInput {
  setupCode: string;
  shopName: string;
  adminName: string;
  pin: string;
}

/**
 * First-time setup: the server creates roles, the admin and approves this device; then this
 * browser, now signed in as admin, writes the starting settings and masters.
 */
export async function setupShop(input: SetupInput, defaults: Pick<DbState, 'company' | 'wa' | 'masters'>): Promise<void> {
  const r = await call<unknown, { token: string }>('setupShop')({ ...input, deviceId: deviceId(), deviceName: deviceName() });
  await persistence;
  await signInWithCustomToken(auth, r.data.token);
  await whenReady();
  const b = writeBatch(db);
  b.set(doc(db, 'settings/company'), { ...defaults.company, name: input.shopName.trim(), logo: '' }, { merge: true });
  b.set(doc(db, 'settings/whatsapp'), { ...defaults.wa, on: false, phoneId: '' }, { merge: true });
  b.set(doc(db, 'masters/lists'), defaults.masters);
  await b.commit();
}

export async function logout(): Promise<void> {
  await signOut(auth);
}

export async function saveUser(input: { name: string; role: string; active: boolean; pin: string }, id?: string): Promise<void> {
  await call('saveUser')({ ...input, id: id ?? null, pin: input.pin || null });
}

export async function removeDevice(id: string): Promise<void> {
  await call('removeDevice')({ deviceId: id });
}

// ---------- writes the rules allow from the browser ----------

const strip = <T extends object>(o: T) => JSON.parse(JSON.stringify(o)) as DocumentData;

export const saveCompany = (c: Company) => setDoc(doc(db, 'settings/company'), strip(c), { merge: true });
export const saveWa = (w: WaSettings) => setDoc(doc(db, 'settings/whatsapp'), strip(w), { merge: true });
export const setWaOn = (on: boolean) => updateDoc(doc(db, 'settings/whatsapp'), { on });
export const saveMasters = (m: Masters) => setDoc(doc(db, 'masters/lists'), strip(m));
export const saveRole = (r: Role) => setDoc(doc(db, `roles/${r.id}`), { name: r.name, perms: r.perms });
export const setRolePerms = (r: Role) => updateDoc(doc(db, `roles/${r.id}`), { perms: r.perms });
export const setDeviceApproved = (id: string, approved: boolean, by: string) =>
  updateDoc(doc(db, `devices/${id}`), { approved, approvedBy: by, approvedAt: serverTimestamp() });

/** Uploads the logo to Storage and returns its download address. */
export async function uploadLogo(file: File): Promise<string> {
  const r = ref(storage, `branding/logo-${Date.now()}`);
  await uploadBytes(r, file, { contentType: file.type });
  return getDownloadURL(r);
}

/** Audit entries carry the signed-in user and the server's time; the rules check both. */
export function audit(user: string, action: string, record: string) {
  const uid = auth.currentUser?.uid;
  if (!uid) return Promise.resolve();
  return addDoc(collection(db, 'auditLog'), { uid, user, action: action.slice(0, 120), record: record.slice(0, 200), at: serverTimestamp() });
}

// ---------- records the browser writes (rules check them) ----------

/** Every record carries a branch ID (PDF p.1); the ID itself is the document name. */
const BRANCH = 'main';

type Plain = 'customers' | 'eyeExams' | 'appointments' | 'products' | 'suppliers' | 'expenses';

/**
 * The fields the app owns in each collection. Fields the server keeps (a customer's checkup
 * dates, an item's quantity) are never sent back, so the rules accept the write.
 */
const OWN: Record<Plain, string[]> = {
  customers: ['name', 'phone', 'born', 'city', 'optIn', 'since', 'note'],
  eyeExams: ['cust', 'date', 'by', 'R', 'L', 'pd', 'iop', 'conds', 'advice', 'note'],
  appointments: ['date', 'time', 'cust', 'purpose', 'status', 'note'],
  products: ['sku', 'name', 'cat', 'brand', 'cost', 'price', 'min', 'hsn', 'gst', 'expiry', 'service'],
  suppliers: ['name', 'items', 'phone'],
  expenses: ['cat', 'amt', 'date', 'status', 'mode', 'note', 'repeat'],
};
const body = (col: Plain, rec: object) => {
  const all = strip(rec);
  const out: DocumentData = { branchId: BRANCH };
  for (const k of OWN[col]) if (all[k] !== undefined) out[k] = all[k];
  return out;
};

/** Creates or updates a plain record. */
export const put = (col: Plain, rec: { id: string }) => setDoc(doc(db, `${col}/${rec.id}`), body(col, rec), { merge: true });

/** Many records at once (customer import), in batches of 400. */
export async function putMany(col: Plain, recs: { id: string }[]) {
  for (let i = 0; i < recs.length; i += 400) {
    const b = writeBatch(db);
    for (const r of recs.slice(i, i + 400)) b.set(doc(db, `${col}/${r.id}`), body(col, r), { merge: true });
    await b.commit();
  }
}

export const setOptIn = (custId: string, optIn: boolean) => updateDoc(doc(db, `customers/${custId}`), { optIn });
export const setOrderStatus = (orderId: string, status: string) => updateDoc(doc(db, `lensOrders/${orderId}`), { status });

// ---------- bills, stock and WhatsApp through Cloud Functions ----------

/** A random ID per request, so a call repeated after a dropped connection saves once. */
export const requestId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function createInvoice(cart: Cart, gst: boolean): Promise<{ id: string; no: string }> {
  const r = await call<unknown, { id: string; no: string }>('createInvoice')({ requestId: requestId(), ...cart, gst });
  return r.data;
}
export const collectPayment = (invoiceId: string, amt: number, mode: string) => call('collectPayment')({ invoiceId, amt, mode });
export const cancelInvoice = (invoiceId: string, reason: string) => call('cancelInvoice')({ invoiceId, reason });
export const stockMove = (input: { productId: string; type: 'Opening' | 'Purchase' | 'Damage' | 'Count'; qty: number; cost: number; sup?: string; ref?: string }) =>
  call('stockMove')({ requestId: requestId(), ...input });

export interface RunSummary {
  sent: number;
  failed: number;
  skipped: Record<string, number>;
  retried: number;
}
export const runRemindersNow = async () => (await call<unknown, RunSummary>('runRemindersNow')({})).data;
export const sendReminderNow = async (customerId: string) => (await call<unknown, { result: string }>('sendReminderNow')({ customerId })).data.result;
export const retryMessage = (messageId: string) => call('retryMessage')({ messageId });

/** Saves the bill PDF where the sendBill function reads it, then sends it on WhatsApp. */
export async function sendBill(invoiceId: string, pdf: Uint8Array): Promise<string> {
  await uploadBytes(ref(storage, `bills/${invoiceId}.pdf`), pdf, { contentType: 'application/pdf' });
  return (await call<unknown, { result: string }>('sendBill')({ invoiceId })).data.result;
}

export const rebuildTotals = (from: string, to: string) => call('rebuildTotals')({ from, to });

// ---------- live copies of the data ----------

export interface Hooks {
  /** Replaces parts of the app state with what the server holds. */
  apply(patch: Partial<DbState>): void;
  /** The signed-in user's ID, or null when signed out; `ready` once their users and roles have arrived. */
  session(uid: string | null, ready: boolean): void;
  error(message: string): void;
}

let readyWaiters: (() => void)[] = [];
let isReady = false;
function whenReady(): Promise<void> {
  return isReady ? Promise.resolve() : new Promise((res) => readyWaiters.push(res));
}

const perms = (p: Record<string, number> | undefined) =>
  Object.fromEntries(MODULE_KEYS.map((k) => [k, (p?.[k] ?? 0) as Level])) as Role['perms'];

const WA_KEYS = ['on', 'months', 'time', 'phoneId', 'template', 'pickupTemplate', 'billTemplate', 'lang', 'text', 'ready'] as const;

export function start(h: Hooks, defaults: Pick<DbState, 'company' | 'wa' | 'masters'>): void {
  let subs: Unsubscribe[] = [];
  onAuthStateChanged(auth, (user) => {
    subs.forEach((u) => u());
    subs = [];
    isReady = false;
    if (!user) {
      h.apply({ users: [], roles: [], devices: [], audit: [], ...EMPTY_RECORDS });
      h.session(null, false);
      return;
    }
    h.session(user.uid, false);
    const loaded = new Set<string>();
    const arrived = (what: string) => {
      loaded.add(what);
      if (!isReady && loaded.has('users') && loaded.has('roles')) {
        isReady = true;
        h.session(user.uid, true);
        readyWaiters.forEach((f) => f());
        readyWaiters = [];
      }
    };
    // Users and roles decide everything else; losing them (user switched off) signs out.
    const core = (e: Error) => {
      h.error(errorText(e));
      void signOut(auth);
    };
    // Devices and the audit log are admin-only; a refusal for other roles is expected.
    const quiet = () => undefined;

    subs.push(
      onSnapshot(
        collection(db, 'users'),
        (s) => {
          const users: User[] = s.docs.map((d) => ({
            id: d.id,
            name: String(d.get('name') ?? ''),
            role: String(d.get('role') ?? ''),
            active: d.get('active') === true,
            pin: '',
            failed: 0,
            lockedUntil: null,
          }));
          h.apply({ users: users.sort((a, b) => a.name.localeCompare(b.name)) });
          arrived('users');
        },
        core,
      ),
      onSnapshot(
        collection(db, 'roles'),
        (s) => {
          const roles: Role[] = s.docs.map((d) => ({ id: d.id, name: String(d.get('name') ?? ''), perms: perms(d.get('perms')) }));
          h.apply({ roles: roles.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })) });
          arrived('roles');
        },
        core,
      ),
      onSnapshot(
        doc(db, 'settings/company'),
        (s) => h.apply({ company: { ...defaults.company, ...(s.data() as Partial<Company>) } }),
        (e) => h.error(errorText(e)),
      ),
      onSnapshot(
        doc(db, 'settings/whatsapp'),
        (s) => {
          const d = s.data() ?? {};
          const wa = { ...defaults.wa };
          for (const k of WA_KEYS) if (d[k] !== undefined) (wa as Record<string, unknown>)[k] = d[k];
          h.apply({ wa });
        },
        quiet,
      ),
      onSnapshot(
        doc(db, 'masters/lists'),
        (s) => h.apply({ masters: { ...defaults.masters, ...(s.data() as Partial<Masters>) } }),
        (e) => h.error(errorText(e)),
      ),
      onSnapshot(
        collection(db, 'devices'),
        (s) => h.apply({ devices: s.docs.map((d) => ({ id: d.id, name: String(d.get('name') ?? d.id), approved: d.get('approved') === true, code: String(d.get('code') ?? '') })) }),
        quiet,
      ),
      onSnapshot(
        query(collection(db, 'auditLog'), orderBy('at', 'desc'), limit(300)),
        (s) => {
          const audit: AuditEntry[] = s.docs.map((d) => {
            const at = d.get('at') as { toDate?: () => Date } | null;
            return {
              id: d.id,
              at: (at?.toDate?.() ?? new Date()).toISOString(),
              user: String(d.get('user') ?? ''),
              action: String(d.get('action') ?? ''),
              record: String(d.get('record') ?? ''),
            };
          });
          h.apply({ audit });
        },
        quiet,
      ),
      // Phases 2 to 5. A role that may not read a collection gets a refusal, which leaves it empty.
      ...RECORD_FEEDS.map((f) =>
        onSnapshot(
          collection(db, f.col),
          (s) => h.apply({ [f.slice]: f.sort(s.docs.map((d) => f.map(d.id, d.data()))) } as Partial<DbState>),
          quiet,
        ),
      ),
    );
  });
}

const EMPTY_RECORDS: Partial<DbState> = {
  customers: [],
  exams: [],
  appts: [],
  products: [],
  moves: [],
  suppliers: [],
  invoices: [],
  orders: [],
  expenses: [],
  msgs: [],
};

const by = <T,>(...keys: ((x: T) => string | number)[]) => (xs: T[]) =>
  xs.sort((a, b) => {
    for (const k of keys) {
      const x = k(a);
      const y = k(b);
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  });
const plain = <T,>(id: string, d: DocumentData) => ({ ...d, id }) as T;
const millis = (v: unknown) => (v as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;

interface Feed {
  col: string;
  slice: keyof DbState;
  map: (id: string, d: DocumentData) => unknown;
  sort: (xs: any[]) => unknown[];
}

const RECORD_FEEDS: Feed[] = [
  { col: 'customers', slice: 'customers', map: plain, sort: by<{ name: string }>((c) => c.name.toLowerCase()) },
  { col: 'eyeExams', slice: 'exams', map: plain, sort: by<{ date: string; id: string }>((e) => e.date, (e) => e.id) },
  { col: 'appointments', slice: 'appts', map: plain, sort: by<{ date: string; time: string }>((a) => a.date, (a) => a.time) },
  { col: 'products', slice: 'products', map: plain, sort: by<{ name: string }>((p) => p.name.toLowerCase()) },
  {
    col: 'stockMoves',
    slice: 'moves',
    map: (_id, d) => ({ date: d.date, p: d.p, type: d.type, qty: Number(d.qty), cost: Number(d.cost ?? 0), ref: String(d.ref ?? ''), at: millis(d.at) }),
    sort: by<{ date: string; at: number }>((m) => m.date, (m) => m.at),
  },
  { col: 'suppliers', slice: 'suppliers', map: plain, sort: by<{ name: string }>((x) => x.name.toLowerCase()) },
  {
    col: 'invoices',
    slice: 'invoices',
    map: (id, d) => ({ ...d, id, createdAt: millis(d.createdAt), cancelledAt: undefined }),
    sort: by<{ date: string; createdAt: number }>((i) => i.date, (i) => i.createdAt),
  },
  { col: 'lensOrders', slice: 'orders', map: (id, d) => ({ ...d, id, createdAt: millis(d.createdAt) }), sort: by<{ date: string; createdAt: number }>((o) => o.date, (o) => o.createdAt) },
  { col: 'expenses', slice: 'expenses', map: (id, d) => ({ ...d, id, createdAt: undefined }), sort: by<{ date: string }>((e) => e.date) },
  {
    col: 'messages',
    slice: 'msgs',
    map: (id, d): Msg => ({
      id,
      cust: String(d.cust ?? ''),
      date: String(d.date ?? ''),
      type: String(d.type ?? ''),
      status: d.status as Msg['status'],
      error: (d.error as string | null) ?? null,
      attempts: Number(d.attempts ?? 0),
      text: typeof d.text === 'string' ? d.text : null,
      at: millis(d.createdAt) ? new Date(millis(d.createdAt)).toISOString() : undefined,
    }),
    sort: by<Msg>((m) => m.date, (m) => m.at ?? '', (m) => m.id),
  },
];
