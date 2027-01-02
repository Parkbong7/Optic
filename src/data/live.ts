// Firebase side of the data layer (live mode only; loaded on demand by store.ts).
// Phase 1: sign-in through Cloud Functions, and live copies of settings, masters, roles,
// users, devices and the audit log. Customers, stock, bills and expenses move here in
// phases 2 to 4; until then they stay in this browser (see store.ts).

import { initializeApp } from 'firebase/app';
import { ReCaptchaEnterpriseProvider, initializeAppCheck } from 'firebase/app-check';
import {
  browserLocalPersistence,
  connectAuthEmulator,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signOut,
  type User as AuthUser,
} from 'firebase/auth';
import {
  addDoc,
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { APP_CHECK_SITE_KEY, FUNCTIONS_REGION, USE_EMULATORS, firebaseConfig } from '../lib/firebase';
import {
  MODULE_KEYS,
  type AuditEntry,
  type CardMachineSettings,
  type UpiQrSettings,
  type Cart,
  type Company,
  type DbState,
  type Exam,
  type Level,
  type MachinePay,
  type Masters,
  type Msg,
  type Role,
  type User,
  type WaSettings,
} from '../types';
import type { LoginResult } from './store';
import type { NewItem } from '../lib/itemImport';
import { examOrder } from '../lib/domain';
import { planOf, usageOf } from '../lib/plan';
import { today as localToday } from '../lib/format';

const app = initializeApp(firebaseConfig);
if (APP_CHECK_SITE_KEY && !USE_EMULATORS) {
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(APP_CHECK_SITE_KEY), isTokenAutoRefreshEnabled: true });
}
// The sign-in is kept until the user signs out. Opening the app always starts at the PIN screen.
// initializeAuth leaves out the pop-up sign-in code of getAuth, which this app does not use.
const auth = initializeAuth(app, { persistence: [browserLocalPersistence, indexedDBLocalPersistence] });
const db = getFirestore(app);
const functions = getFunctions(app, FUNCTIONS_REGION);
if (USE_EMULATORS) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}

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

/** "Windows · Chrome", shown to the super admin who approves the device. */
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

const AUTH_ERRORS: Record<string, string> = {
  'auth/invalid-credential': 'Wrong email or password.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/user-disabled': 'This account is switched off. Contact your software provider.',
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
  'auth/network-request-failed': 'No connection to the server. Check the internet and try again.',
  'auth/operation-not-allowed': 'Email sign-in is not switched on yet (Firebase console, Authentication, Sign-in method).',
};

/** Plain words for a failed call: the function's own message, or a network hint. */
export function errorText(e: unknown): string {
  const err = e as { code?: string; message?: string };
  const signIn = AUTH_ERRORS[err?.code ?? ''];
  if (signIn) return signIn;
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

// ---------- sign-in, lock and unlock ----------

/** 'locked': signed in, but the PIN is needed before any data can be read. */
export type AuthStage = 'out' | 'checking' | 'locked' | 'loading' | 'ready';

export interface SessionInfo {
  shop: string;
  logo: string;
  name: string;
  email: string;
  needsEmail: boolean;
  hasPin: boolean;
  pinLength: number;
  device: 'approved' | 'pending';
  code: string;
}

export type PinResult =
  | { ok: true }
  | { ok: false; reason: 'wrong'; attemptsLeft: number }
  | { ok: false; reason: 'locked'; minutes: number }
  | { ok: false; reason: 'device' };

let hooks: Hooks | null = null;
let startData: () => void = () => undefined;
let stopData: () => void = () => undefined;

// ---------- keeping the busy server functions awake ----------
// Google stops a server function after about 15 minutes without use, and the next click then
// waits a few seconds while it starts again. While the app is open and on screen, a tiny request
// every 10 minutes keeps the ones used at the counter running, and so does coming back to the app. The request carries no data and
// does nothing on the server (it is refused before any code of ours runs); it only starts the
// function. Free for a shop: a few thousand calls a month against Google's 2 million free.
const WARM = ['createInvoice', 'createLensOrder', 'collectPayment', 'stockMove', 'sendBill', 'sendEyeReport'];
let warmTimer = 0;
let warmedAt = 0;
function wake(names: string[]) {
  if (USE_EMULATORS) return;
  for (const name of names) {
    void fetch(`https://${FUNCTIONS_REGION}-${firebaseConfig.projectId}.cloudfunctions.net/${name}`, { mode: 'no-cors', keepalive: true }).catch(() => undefined);
  }
}
/** Called often (screen shown again, Finish bill pressed), so at most once a minute. */
export function warmUp() {
  if (document.visibilityState !== 'visible' || Date.now() - warmedAt < 60_000) return;
  warmedAt = Date.now();
  wake(WARM);
}
function startWarm() {
  if (USE_EMULATORS || warmTimer) return;
  warmUp();
  warmTimer = window.setInterval(warmUp, 10 * 60 * 1000);
  document.addEventListener('visibilitychange', warmUp);
}
function stopWarm() {
  window.clearInterval(warmTimer);
  document.removeEventListener('visibilitychange', warmUp);
  warmTimer = 0;
}
let stage: AuthStage = 'checking';
let info: SessionInfo | null = null;
/** True during first-time setup, so the screen does not change half way through. */
let holding = false;
let expiry = 0;

function show(next: AuthStage, message = '') {
  stage = next;
  if (!holding) hooks?.session(auth.currentUser?.uid ?? null, next, info, message);
}

const lockOnServer = () => call('lockApp')({}).catch(() => undefined);

/**
 * Fetches what the lock screen shows. A switched-off user is signed out.
 * `locking` is a lock still on its way to the server. Both run at the same time, but the PIN pad
 * waits for the lock too: a lock that arrived after the PIN would close the app again.
 */
async function locked(locking: Promise<unknown> = Promise.resolve()): Promise<void> {
  const asked = call<unknown, SessionInfo>('sessionInfo')({ deviceId: deviceId(), deviceName: deviceName() });
  await Promise.allSettled([asked, locking]);
  try {
    info = (await asked).data;
    show('locked');
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === 'functions/unauthenticated') {
      hooks?.error(errorText(e));
      await signOut(auth);
      return;
    }
    info = null;
    show('locked', errorText(e));
  }
}

let checking: { uid: string; done: Promise<void> } | null = null;
/** A new or restored sign-in always starts locked, on the server too. Runs once per sign-in. */
function check(user: AuthUser): Promise<void> {
  if (checking?.uid !== user.uid) {
    info = null;
    show('checking');
    checking = { uid: user.uid, done: locked(lockOnServer()) };
  }
  return checking.done;
}

export const retrySession = () => locked();

/** Locks the app without signing out. */
export async function lock(): Promise<void> {
  if (stage !== 'ready' && stage !== 'loading') return;
  show('checking');
  stopData();
  await locked(lockOnServer());
}

export async function logout(): Promise<void> {
  await lockOnServer();
  await signOut(auth);
}

export async function emailLogin(email: string, password: string): Promise<void> {
  const r = await signInWithEmailAndPassword(auth, email.trim(), password);
  await check(r.user);
}

export async function forgotPassword(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

/** Checks the PIN on the server, then loads the data. */
export async function unlock(pin: string): Promise<PinResult> {
  const r = (await call<unknown, PinResult & { until?: number }>('unlock')({ deviceId: deviceId(), pin })).data;
  if (!r.ok) return r;
  window.clearTimeout(expiry);
  expiry = window.setTimeout(() => void lock(), (r.until ?? 0) - Date.now());
  show('loading');
  startData();
  await whenReady();
  return { ok: true };
}

/** One time only, for users made before email sign-in: name and PIN, then add an email. */
export async function pinLogin(userId: string, pin: string): Promise<LoginResult> {
  const r = (await call<unknown, LoginResult | { ok: true; token: string }>('pinLogin')({ deviceId: deviceId(), userId, pin })).data;
  if (!r.ok) return r;
  const c = await signInWithCustomToken(auth, (r as { token: string }).token);
  await check(c.user);
  return { ok: true };
}

export async function linkEmail(email: string, password: string): Promise<void> {
  await call('linkEmail')({ email, password });
  await signOut(auth);
  await emailLogin(email, password);
}

export interface SetupInput {
  setupCode: string;
  shopName: string;
  adminName: string;
  email: string;
  password: string;
  pin: string;
}

/**
 * First-time setup: the server creates roles, the admin and approves this device; then this
 * browser, signed in and unlocked as admin, writes the starting settings and masters.
 */
export async function setupShop(input: SetupInput, defaults: Pick<DbState, 'company' | 'wa' | 'masters'>): Promise<void> {
  await call('setupShop')({ ...input, deviceId: deviceId(), deviceName: deviceName() });
  holding = true;
  try {
    await emailLogin(input.email, input.password);
    await unlock(input.pin);
    const b = writeBatch(db);
    b.set(doc(db, 'settings/company'), { ...defaults.company, name: input.shopName.trim(), logo: '' }, { merge: true });
    b.set(doc(db, 'settings/whatsapp'), { ...defaults.wa, on: false, phoneId: '' }, { merge: true });
    b.set(doc(db, 'masters/lists'), defaults.masters);
    await b.commit();
  } finally {
    holding = false;
    show(stage);
  }
}

export async function saveUser(input: { name: string; role: string; active: boolean; email?: string; password?: string; pin?: string }, id?: string): Promise<void> {
  const { name, role, active, email, password, pin } = input;
  await call('saveUser')({ name, role, active, email, password: password || null, pin: pin || null, id: id ?? null });
}

/** Turns the signed-in Admin into the super admin, then reloads the data that role may see. */
export async function claimSuperAdmin(setupCode: string): Promise<void> {
  await call('claimSuperAdmin')({ setupCode });
  startData();
}

export async function removeDevice(id: string): Promise<void> {
  await call('removeDevice')({ deviceId: id });
}

// ---------- writes the rules allow from the browser ----------

const strip = <T extends object>(o: T) => JSON.parse(JSON.stringify(o)) as DocumentData;

export const saveCompany = (c: Company) => setDoc(doc(db, 'settings/company'), strip(c), { merge: true });
export const saveWa = (w: WaSettings) => setDoc(doc(db, 'settings/whatsapp'), strip(w), { merge: true });
export const saveCardMachine = (c: CardMachineSettings) => setDoc(doc(db, 'settings/cardMachine'), strip(c));
export const saveUpiQr = (q: UpiQrSettings) => setDoc(doc(db, 'settings/upiQr'), strip(q));
export const setWaOn = (on: boolean) => updateDoc(doc(db, 'settings/whatsapp'), { on });
export const saveMasters = (m: Masters) => setDoc(doc(db, 'masters/lists'), strip(m));
export const saveRole = (r: Role) => setDoc(doc(db, `roles/${r.id}`), { name: r.name, perms: r.perms });
export const setRolePerms = (r: Role) => updateDoc(doc(db, `roles/${r.id}`), { perms: r.perms });
export const setDeviceApproved = (id: string, approved: boolean, by: string, label?: string) =>
  updateDoc(doc(db, `devices/${id}`), { approved, approvedBy: by, approvedAt: serverTimestamp(), ...(label === undefined ? {} : { label }) });
export const renameDevice = (id: string, label: string) => updateDoc(doc(db, `devices/${id}`), { label });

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
  // `put` only ever adds checkups (updateExam changes them), so this is the time it was made.
  if (col === 'eyeExams') out.createdAt = serverTimestamp();
  return out;
};

/** Creates or updates a plain record. */
export const put = (col: Plain, rec: { id: string }) => setDoc(doc(db, `${col}/${rec.id}`), body(col, rec), { merge: true });

/** Corrects a checkup. The customer and the time it was first saved stay as they are. */
export function updateExam(id: string, input: object) {
  const { cust: _cust, createdAt: _at, branchId: _branch, ...fields } = body('eyeExams', input);
  return updateDoc(doc(db, `eyeExams/${id}`), fields);
}
export const deleteExam = (id: string) => deleteDoc(doc(db, `eyeExams/${id}`));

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

export async function createInvoice(cart: Cart, gst: boolean, reqId = requestId()): Promise<{ id: string; no: string }> {
  const r = await call<unknown, { id: string; no: string }>('createInvoice')({ requestId: reqId, ...cart, gst });
  return r.data;
}
export async function collectPayment(invoiceId: string, amt: number, mode: string, reqId: string): Promise<string> {
  const r = await call<unknown, { receipt: string }>('collectPayment')({ requestId: reqId, invoiceId, amt, mode });
  return r.data.receipt;
}
// Card machines: every call returns how the payment stands now.
export const machineCall = async (name: 'machineStart' | 'machineStatus' | 'machineStop' | 'machineResolve', input: Record<string, unknown>) =>
  (await call<unknown, MachinePay>(name)(input)).data;
export const cancelInvoice = (invoiceId: string, reason: string) => call('cancelInvoice')({ invoiceId, reason });
export const deleteCustomer = (customerId: string) => call('deleteCustomer')({ customerId });
export const createLensOrder = (input: { cust: string; item: string; lab: string; due: string }, reqId?: string) =>
  call('createLensOrder')({ requestId: reqId ?? requestId(), ...input });
export const stockMove = (input: { productId: string; type: 'Opening' | 'Purchase' | 'Damage' | 'Count'; qty: number; cost: number; sup?: string; ref?: string }) =>
  call('stockMove')({ requestId: requestId(), ...input });
/** Adds new items with their opening stock, at most 200 a call. The same request ID never adds them twice. */
export const importItems = (items: NewItem[], reqId: string) => call('importItems')({ requestId: reqId, items });

export interface RunSummary {
  sent: number;
  failed: number;
  skipped: Record<string, number>;
  retried: number;
}
export const runRemindersNow = async () => (await call<unknown, RunSummary>('runRemindersNow')({})).data;
export const sendReminderNow = async (customerId: string) => (await call<unknown, { result: string }>('sendReminderNow')({ customerId })).data.result;
export const retryMessage = (messageId: string) => call('retryMessage')({ messageId });
/** The reply box in Chats. One request ID per typed message, so a double tap sends once. */
export const sendReply = async (customerId: string, text: string, reqId: string) =>
  (await call<unknown, { result: 'sent' | 'failed' | 'exists'; error?: string }>('sendReply')({ customerId, text, requestId: reqId })).data;

function base64(pdf: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < pdf.length; i += 0x8000) bin += String.fromCharCode(...pdf.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Sends the bill on WhatsApp. The PDF goes with the call; the server keeps a copy in Storage. */
export const sendBill = async (invoiceId: string, pdf: Uint8Array): Promise<string> =>
  (await call<unknown, { result: string }>('sendBill')({ invoiceId, pdf: base64(pdf) })).data.result;

/** Sends the eye report of a checkup on WhatsApp. The PDF goes with the call; no copy is kept. */
export const sendEyeReport = async (customerId: string, examId: string, pdf: Uint8Array) =>
  (await call<unknown, { result: string; noTemplate?: boolean }>('sendEyeReport')({ customerId, examId, pdf: base64(pdf) })).data;

/** Reminds the customer of the balance on a bill. 'exists' = already reminded today. */
export const sendBalanceReminder = async (invoiceId: string) =>
  (await call<unknown, { result: 'sent' | 'failed' | 'exists' }>('sendBalanceReminder')({ invoiceId })).data.result;

export const rebuildTotals = (from: string, to: string) => call('rebuildTotals')({ from, to });

// ---------- live copies of the data ----------

export interface Hooks {
  /** Replaces parts of the app state with what the server holds. */
  apply(patch: Partial<DbState>): void;
  /** Who is signed in and how far they are; `message` explains a lock screen that could not load. */
  session(uid: string | null, stage: AuthStage, info: SessionInfo | null, message: string): void;
  error(message: string): void;
}

let readyWaiters: (() => void)[] = [];
let isReady = false;
function whenReady(): Promise<void> {
  return isReady ? Promise.resolve() : new Promise((res) => readyWaiters.push(res));
}

const perms = (p: Record<string, number> | undefined) =>
  Object.fromEntries(MODULE_KEYS.map((k) => [k, (p?.[k] ?? 0) as Level])) as Role['perms'];

const WA_KEYS = ['on', 'months', 'time', 'phoneId', 'template', 'pickupTemplate', 'billTemplate', 'balanceTemplate', 'reportTemplate', 'lang', 'text', 'ready', 'autoBill', 'autoBalance', 'reminderImage'] as const;

export function start(h: Hooks, defaults: Pick<DbState, 'company' | 'wa' | 'masters'>): void {
  hooks = h;
  // Every opening needs the PIN, so its server function starts now, not after the PIN is typed.
  wake(['unlock']);
  let subs: Unsubscribe[] = [];
  stopData = () => {
    stopWarm();
    subs.forEach((u) => u());
    subs = [];
    isReady = false;
    window.clearTimeout(expiry);
    h.apply({ users: [], roles: [], devices: [], audit: [], ...EMPTY_RECORDS });
  };
  onAuthStateChanged(auth, (user) => {
    stopData();
    if (!user) {
      checking = null;
      info = null;
      show('out');
      return;
    }
    void check(user);
  });
  startData = () => {
    const user = auth.currentUser;
    if (!user) return;
    subs.forEach((u) => u());
    subs = [];
    isReady = false;
    startWarm();
    let authTime = '';
    void user.getIdTokenResult().then((t) => (authTime = String(t.claims.auth_time)));
    const loaded = new Set<string>();
    const arrived = (what: string) => {
      loaded.add(what);
      if (!isReady && loaded.has('users') && loaded.has('roles')) {
        isReady = true;
        show('ready');
        readyWaiters.forEach((f) => f());
        readyWaiters = [];
      }
    };
    // Users and roles decide everything else. Losing them means the app was locked (perhaps in
    // another tab) or the user was switched off; lock() finds out which.
    const core = () => void lock();
    // Devices are for the super admin and the audit log for admins; a refusal for other roles is expected.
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
            email: String(d.get('email') ?? ''),
            pin: '',
            failed: 0,
            lockedUntil: null,
          }));
          h.apply({ users: users.sort((a, b) => a.name.localeCompare(b.name)) });
          // Locked from another tab: this sign-in is no longer in the unlocked list.
          const own = s.docs.find((d) => d.id === user.uid);
          if (!s.metadata.fromCache && authTime && own && !own.get('sessions')?.[authTime]) return void lock();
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
        doc(db, 'settings/cardMachine'),
        (s) => h.apply({ cardMachine: (s.data() as CardMachineSettings | undefined) ?? null }),
        quiet,
      ),
      onSnapshot(
        doc(db, 'settings/upiQr'),
        (s) => h.apply({ upiQr: (s.data() as UpiQrSettings | undefined) ?? null }),
        quiet,
      ),
      onSnapshot(
        query(collection(db, 'machinePays'), where('open', '==', true)),
        (s) =>
          h.apply({
            machinePays: s.docs
              .map((d) => ({ ...d.data(), id: d.id, machine: String(d.get('machine')?.name ?? ''), provider: String(d.get('machine')?.provider ?? '') }) as MachinePay)
              .filter((p) => p.status === 'check'),
          }),
        quiet,
      ),
      // Optimize CRM subscription and today's WhatsApp counters (written by the admin panel and the server).
      onSnapshot(
        doc(db, 'settings/plan'),
        (s) => h.apply({ plan: planOf(s.data()) }),
        quiet,
      ),
      onSnapshot(
        doc(db, 'usage', localToday()),
        (s) => h.apply({ usage: usageOf(s.data()) }),
        quiet,
      ),
      onSnapshot(
        doc(db, 'masters/lists'),
        (s) => h.apply({ masters: { ...defaults.masters, ...(s.data() as Partial<Masters>) } }),
        (e) => h.error(errorText(e)),
      ),
      onSnapshot(
        collection(db, 'devices'),
        (s) => h.apply({ devices: s.docs.map((d) => ({ id: d.id, name: String(d.get('name') ?? d.id), approved: d.get('approved') === true, code: String(d.get('code') ?? ''), label: String(d.get('label') ?? '') })) }),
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
          (s) => h.apply({ [f.slice]: f.sort(s.docs.map((d) => f.map(d.id, d.data({ serverTimestamps: 'estimate' })))) } as Partial<DbState>),
          quiet,
        ),
      ),
    );
  };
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
  machinePays: [],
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
  // IDs are random, so only the time of saving can order two checkups of one day.
  { col: 'eyeExams', slice: 'exams', map: (id, d) => ({ ...d, id, createdAt: millis(d.createdAt) }), sort: (xs: Exam[]) => xs.sort(examOrder) },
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
