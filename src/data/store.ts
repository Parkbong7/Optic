// Frontend data layer. Everything the UI reads or changes goes through this file.
//
// Two modes (src/lib/firebase.ts):
// DEMO (no Firebase settings): all state lives in this browser (localStorage).
// LIVE (Firebase settings present): everything comes from Firebase (src/data/live.ts).
// Plain records (customers, checkups, visits, items, settings, expenses): each action checks and
// updates the screen here first, then writes the same record to Firestore, and the server's copy
// flows back in. Server work (bills, payments, cancellations, stock moves, PINs, WhatsApp): the
// action calls a Cloud Function and the result arrives through the live copy. Only the billing
// cart stays in this browser.

import { useSyncExternalStore } from 'react';
import type { NewItem } from '../lib/itemImport';
import { sharePdf } from '../lib/print';
import { balanceMsgType, balanceText, billedTo, deleteBlock, latestExam, remindedToday } from '../lib/domain';
import { balance, calc, discountOf, isLensProduct, nextBillNumber, nextReceiptNumber, paid, splitPays, stockAt } from '../lib/billing';
import { logoDataUrl, pictureDataUrl } from '../lib/image';
import { addDays, digits, fmtDate, r2, today } from '../lib/format';
import { LIVE } from '../lib/firebase';
import { newRequestId } from '../lib/requestId';
import { whatsappOff } from '../lib/plan';
import { ROLE_IDS, seedState } from './seed';
import {
  MODULE_KEYS,
  type ApptStatus,
  type CardMachineSettings,
  type UpiQrSettings,
  type Pay,
  type Cart,
  Category,
  Customer,
  DbState,
  Exam,
  Invoice,
  Level,
  LensOrder,
  MachinePay,
  Masters,
  ModuleKey,
  OrderStatus,
  Product,
  Role,
  Stage,
  User,
} from '../types';
import type { ReportPdfInput } from '../lib/reportPdf';

const DB_KEY = LIVE ? 'optical-crm-live-local-v1' : 'optical-crm-demo-v1';
const DEVICE_KEY = 'optical-crm-device-id';
const SESSION_KEY = 'optical-crm-session-user';
export const PIN_MAX_FAILS = 5;
export const PIN_LOCK_MINUTES = 15;
export const ORDER_FLOW: OrderStatus[] = ['Ordered', 'In lab', 'Fitting', 'Ready', 'Delivered'];
export const APPT_STATUSES: ApptStatus[] = ['Booked', 'Confirmed', 'Arrived', 'In checkup', 'Completed', 'No-show', 'Cancelled'];

// ---------- low-level state handling ----------

const listeners = new Set<() => void>();
let state: DbState = load();

function device(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = 'dev-' + Math.random().toString(36).slice(2, 10);
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return 'dev-memory';
  }
}
export const currentDeviceId = device();

/** Live mode: sample settings and masters as defaults, no sample people, customers or bills. */
function liveStart(): DbState {
  const s = seedState(device(), 'This browser');
  return {
    ...s,
    company: { ...s.company, name: '', logo: '', gstin: '', phone: '', email: '', address: '' },
    roles: [],
    users: [],
    devices: [],
    suppliers: [],
    customers: [],
    exams: [],
    appts: [],
    products: [],
    moves: [],
    invoices: [],
    orders: [],
    expenses: [],
    msgs: [],
    audit: [],
    cart: null,
  };
}

function load(): DbState {
  if (LIVE) {
    try {
      const raw = localStorage.getItem(DB_KEY);
      // Only the browser-only slices are kept; phase 1 data always comes fresh from the server.
      if (raw) return { ...liveStart(), ...pickLocal(JSON.parse(raw) as DbState) };
    } catch {
      /* start empty */
    }
    return liveStart();
  }
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DbState;
      if (parsed?.customers && parsed?.roles) {
        // Saved before the pickup and bill templates existed: fill in the new settings.
        const seed = seedState(device(), 'This browser');
        parsed.wa = { ...seed.wa, ...parsed.wa };
        // Saved before the Super admin role existed: add the role and its sample person.
        if (!parsed.roles.some((r) => r.id === ROLE_IDS.superAdmin)) {
          parsed.roles.unshift(...seed.roles.filter((r) => r.id === ROLE_IDS.superAdmin));
          parsed.users.push(...seed.users.filter((u) => u.role === ROLE_IDS.superAdmin).map((u) => ({ ...u, id: 'u-super' })));
        }
        return parsed;
      }
    }
  } catch {
    /* fall through to fresh demo data */
  }
  return seedState(device(), 'This browser');
}

/** What stays in this browser in live mode: the billing cart being built. */
function pickLocal(s: DbState): Partial<DbState> {
  const LOCAL_KEYS = ['cart'] as const;
  return Object.fromEntries(LOCAL_KEYS.filter((k) => s[k] !== undefined).map((k) => [k, s[k]])) as Partial<DbState>;
}

function persist(): void {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(LIVE ? pickLocal(state) : state));
  } catch {
    /* storage full or blocked: the demo keeps working in memory */
  }
}

export function getState(): DbState {
  return state;
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Subscribes a component to the whole database. Re-renders on every change. */
export function useDb(): DbState {
  return useSyncExternalStore(subscribe, getState, getState);
}

/** Applies a change to a copy of the state, saves it, and notifies listeners. */
function commit(change: (draft: DbState) => void, audit?: { action: string; record: string }): void {
  const next = structuredClone(state);
  change(next);
  if (audit && LIVE) {
    const name = currentUser(next)?.name ?? '';
    toLive((m) => m.audit(name, audit.action, audit.record));
  } else if (audit) {
    const user = next.users.find((u) => u.id === session());
    next.audit.unshift({
      id: 'l' + ++next.id,
      at: new Date().toISOString(),
      user: user?.name ?? 'Unknown',
      action: audit.action,
      record: audit.record,
    });
    next.audit = next.audit.slice(0, 300);
  }
  state = next;
  persist();
  listeners.forEach((fn) => fn());
}

/** New record IDs. Live: random, so two shop devices adding records at once never clash. */
const nid = (draft: DbState, prefix: string) =>
  LIVE ? prefix + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('') : prefix + ++draft.id;

// ---------- live mode plumbing ----------

type LiveModule = typeof import('./live');
type AuthStage = import('./live').AuthStage;
type SessionInfo = import('./live').SessionInfo;
type PinResult = import('./live').PinResult;
/** The Firebase module, loaded only in live mode. */
const liveModule: Promise<LiveModule> | null = LIVE ? import('./live') : null;

/** Session in live mode: who Firebase says is signed in, and whether the app is locked or loading. */
let liveSession: { uid: string | null; stage: AuthStage; info: SessionInfo | null; message: string } = { uid: null, stage: 'checking', info: null, message: '' };

const errorListeners = new Set<(message: string) => void>();
/** Server errors that happen after an action returned (a refused write, a lost connection). */
export function onDataError(fn: (message: string) => void): () => void {
  errorListeners.add(fn);
  return () => errorListeners.delete(fn);
}
function reportError(e: unknown): void {
  void liveModule?.then((m) => errorListeners.forEach((fn) => fn(m.errorText(e))));
}

/** Sends a change to Firebase after the screen has been updated. Errors reach onDataError. */
function toLive(write: (m: LiveModule) => Promise<unknown>): void {
  if (!liveModule) return;
  liveModule.then(write).catch(reportError);
}

type Plain = Parameters<LiveModule['put']>[0];
type SliceOf = { customers: 'customers'; eyeExams: 'exams'; appointments: 'appts'; products: 'products'; suppliers: 'suppliers'; expenses: 'expenses' };
const SLICE: SliceOf = { customers: 'customers', eyeExams: 'exams', appointments: 'appts', products: 'products', suppliers: 'suppliers', expenses: 'expenses' };

/** Live: writes the record with this ID, as it now is on screen, to Firestore. */
function putLive(col: Plain, id: string): void {
  if (!LIVE) return;
  const rec = (state[SLICE[col]] as { id: string }[]).find((x) => x.id === id);
  if (rec) toLive((m) => m.put(col, rec));
}

/** Live: runs a Cloud Function; returns its error in plain words, or null. */
async function callLive(fn: (m: LiveModule) => Promise<unknown>): Promise<string | null> {
  const m = await (liveModule as Promise<LiveModule>);
  try {
    await fn(m);
    return null;
  } catch (e) {
    return m.errorText(e);
  }
}

/** Replaces state from the server without saving it in this browser. */
function applyRemote(patch: Partial<DbState>): void {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

if (liveModule) {
  liveModule
    .then((m) =>
      m.start(
        {
          apply: applyRemote,
          session: (uid, stage, info, message) => {
            liveSession = { uid, stage, info, message };
            applyRemote({});
          },
          error: (msg) => errorListeners.forEach((fn) => fn(msg)),
        },
        { company: liveStart().company, wa: state.wa, masters: state.masters },
      ),
    )
    .catch(reportError);
}

/**
 * Live mode: 'starting' until Firebase has said whether someone is signed in (a page reload),
 * 'loading' while an unlocked user's data arrives. The demo is always 'ready'.
 */
export function sessionStatus(): 'starting' | 'loading' | 'ready' {
  if (!LIVE) return 'ready';
  if (liveSession.stage === 'checking') return 'starting';
  return liveSession.stage === 'loading' ? 'loading' : 'ready';
}

/** The lock screen's data while someone is signed in but locked (live mode). */
export function lockedSession() {
  return LIVE && liveSession.stage === 'locked' ? liveSession : null;
}

export const isLive = LIVE;

// ---------- session and access ----------

export function session(): string | null {
  if (LIVE) return liveSession.stage === 'ready' ? liveSession.uid : null;
  try {
    return sessionStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

export function currentUser(s: DbState = state): User | undefined {
  const id = session();
  return s.users.find((u) => u.id === id && u.active);
}

export function currentRole(s: DbState = state): Role | undefined {
  const u = currentUser(s);
  return s.roles.find((r) => r.id === u?.role);
}

export function currentDevice(s: DbState = state) {
  return s.devices.find((d) => d.id === currentDeviceId);
}

export type LoginResult =
  | { ok: true }
  | { ok: false; reason: 'wrong'; attemptsLeft: number }
  | { ok: false; reason: 'locked'; minutes: number }
  | { ok: false; reason: 'device' };

export function login(userId: string, pin: string, now = Date.now()): LoginResult {
  if (!currentDevice()?.approved) return { ok: false, reason: 'device' };
  const u = state.users.find((x) => x.id === userId && x.active);
  if (!u) return { ok: false, reason: 'wrong', attemptsLeft: PIN_MAX_FAILS };
  if (u.lockedUntil && u.lockedUntil > now) {
    return { ok: false, reason: 'locked', minutes: Math.ceil((u.lockedUntil - now) / 60000) };
  }
  if (u.pin !== pin) {
    commit((d) => {
      const x = d.users.find((y) => y.id === userId);
      if (!x) return;
      x.failed += 1;
      if (x.failed >= PIN_MAX_FAILS) {
        x.failed = 0;
        x.lockedUntil = now + PIN_LOCK_MINUTES * 60000;
      }
    });
    const after = state.users.find((x) => x.id === userId);
    if (after?.lockedUntil && after.lockedUntil > now) return { ok: false, reason: 'locked', minutes: PIN_LOCK_MINUTES };
    return { ok: false, reason: 'wrong', attemptsLeft: PIN_MAX_FAILS - (after?.failed ?? 0) };
  }
  commit((d) => {
    const x = d.users.find((y) => y.id === userId);
    if (x) {
      x.failed = 0;
      x.lockedUntil = null;
    }
  });
  try {
    sessionStorage.setItem(SESSION_KEY, userId);
  } catch {
    /* session lasts only for this page */
  }
  return { ok: true };
}

/** Sign-in used by the PIN screen: the server checks the PIN in live mode. */
export async function signIn(userId: string, pin: string): Promise<LoginResult> {
  if (liveModule) return (await liveModule).pinLogin(userId, pin);
  return login(userId, pin);
}

export function logout(): void {
  if (LIVE) {
    toLive((m) => m.logout());
    return;
  }
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
  // A new object identity tells useSyncExternalStore that the session changed.
  state = { ...state };
  listeners.forEach((fn) => fn());
}

/** Demo only: approves this browser. In the real app the super admin approves it on the server. */
export function approveThisDeviceDemo(): void {
  commit(
    (d) => {
      const x = d.devices.find((y) => y.id === currentDeviceId);
      if (x) x.approved = true;
      else d.devices.push({ id: currentDeviceId, name: 'This browser', approved: true });
    },
    { action: 'Device approved (demo)', record: 'This browser' },
  );
}

/** The name to show for a device: the admin's label, else what the browser reported. */
export const deviceTitle = (d: { name: string; label?: string }): string => d.label?.trim() || d.name;

/**
 * Approves a device or takes its access away. When approving, `label` is the name the admin
 * gives it ("Counter PC"), so the list shows which shop computer or phone it is.
 */
export function setDeviceApproved(deviceId: string, approved: boolean, label?: string): void {
  const clean = label === undefined ? undefined : label.trim().slice(0, 40);
  const before = state.devices.find((x) => x.id === deviceId);
  const record = clean || (before ? deviceTitle(before) : deviceId);
  commit(
    (d) => {
      const x = d.devices.find((y) => y.id === deviceId);
      if (!x) return;
      x.approved = approved;
      if (clean !== undefined) x.label = clean;
    },
    { action: approved ? 'Device approved' : 'Device access removed', record },
  );
  if (LIVE) {
    const by = currentUser()?.name ?? '';
    toLive((m) => m.setDeviceApproved(deviceId, approved, by, clean));
  }
}

/** Renames an approved device in the list. */
export function renameDevice(deviceId: string, label: string): void {
  const clean = label.trim().slice(0, 40);
  commit(
    (d) => {
      const x = d.devices.find((y) => y.id === deviceId);
      if (x) x.label = clean;
    },
    { action: 'Device renamed', record: clean || deviceId },
  );
  if (LIVE) toLive((m) => m.renameDevice(deviceId, clean));
}

// ---------- customers and checkups ----------

export interface CustomerInput {
  name: string;
  phone: string;
  born: number;
  city: string;
  note: string;
  optIn: boolean;
}

export type SaveResult = { id: string } | { error: string };

export function saveCustomer(input: CustomerInput, id?: string): SaveResult {
  const digitsIn = digits(input.phone);
  if (digitsIn.length < 10) return { error: 'Enter a phone number with at least 10 digits.' };
  if (!input.name.trim()) return { error: 'Enter a name.' };
  const last10 = digitsIn.slice(-10);
  if (state.customers.some((c) => c.id !== id && digits(c.phone).slice(-10) === last10)) {
    return { error: 'This phone number belongs to another customer.' };
  }
  let savedId = id ?? '';
  commit(
    (d) => {
      if (id) {
        const c = d.customers.find((x) => x.id === id);
        if (c) Object.assign(c, { ...input, name: input.name.trim(), phone: input.phone.trim() });
      } else {
        savedId = nid(d, 'c');
        const c: Customer = { ...input, id: savedId, name: input.name.trim(), phone: input.phone.trim(), since: today() };
        d.customers.push(c);
      }
    },
    { action: id ? 'Customer edited' : 'Customer added', record: input.name.trim() },
  );
  putLive('customers', savedId);
  return { id: savedId };
}

export interface ExamInput {
  date: string;
  by: string;
  R: { sph: number; cyl: number; axis: number; add: number; va: string };
  L: { sph: number; cyl: number; axis: number; add: number; va: string };
  pd: number | '';
  iop: [number | '', number | ''];
  conds: { name: string; eye: 'Both' | 'Right' | 'Left'; stage: Stage }[];
  advice: string;
  note: string;
}

export function saveExam(custId: string, input: ExamInput): void {
  let id = '';
  commit(
    (d) => {
      const e: Exam = { id: nid(d, 'e'), cust: custId, ...input, createdAt: Date.now() };
      id = e.id;
      d.exams.push(e);
    },
    { action: 'Checkup saved', record: findName(custId) },
  );
  // The server then sets the customer's next checkup date (functions/src/triggers.ts).
  putLive('eyeExams', id);
}

/** Corrects a saved checkup. It keeps its place among the checkups of the same day. */
export function editExam(id: string, input: ExamInput): void {
  const old = state.exams.find((x) => x.id === id);
  if (!old) return;
  commit(
    (d) => {
      const e = d.exams.find((x) => x.id === id);
      if (e) Object.assign(e, input);
    },
    { action: 'Checkup edited', record: `${findName(old.cust)}, ${input.date}` },
  );
  if (LIVE) toLive((m) => m.updateExam(id, input));
}

/** Deletes one checkup for good. Bills and lens orders are not touched. */
export function deleteExam(id: string): void {
  const old = state.exams.find((x) => x.id === id);
  if (!old) return;
  commit((d) => (d.exams = d.exams.filter((x) => x.id !== id)), { action: 'Checkup deleted', record: `${findName(old.cust)}, ${old.date}` });
  if (LIVE) toLive((m) => m.deleteExam(id));
}

/**
 * Deletes a customer with their checkups, visits and messages. Bills and lens orders stay and keep the
 * name and phone. Returns an error message, or null when deleted.
 */
export async function deleteCustomer(id: string): Promise<string | null> {
  const c = state.customers.find((x) => x.id === id);
  if (!c) return 'Customer not found.';
  const why = deleteBlock(state, id);
  if (why) return why;
  if (LIVE) {
    const err = await callLive((m) => m.deleteCustomer(id));
    if (err) return err;
  } else {
    commit(
      (d) => {
        const buyer = { name: c.name, phone: c.phone, city: c.city };
        for (const x of [...d.invoices, ...d.orders]) if (x.cust === id) x.buyer = buyer;
        d.exams = d.exams.filter((x) => x.cust !== id);
        d.appts = d.appts.filter((x) => x.cust !== id);
        d.msgs = d.msgs.filter((x) => x.cust !== id);
        d.customers = d.customers.filter((x) => x.id !== id);
      },
      { action: 'Customer deleted', record: c.name },
    );
  }
  if (state.cart?.cust === id) updateCart({ cust: '' });
  return null;
}

export const findName = (id: string) => state.customers.find((c) => c.id === id)?.name ?? id;

// ---------- appointments ----------

export interface ApptInput {
  cust: string;
  date: string;
  time: string;
  purpose: string;
  note: string;
}

/** Returns an error message, or null. Double-booking check: same date and time (PDF p.2). */
export function saveAppt(input: ApptInput, id?: string): string | null {
  const clash = state.appts.some(
    (x) => x.id !== id && x.date === input.date && x.time === input.time && !['Cancelled', 'No-show'].includes(x.status),
  );
  if (clash) return 'Another visit is booked at this time. Choose a different time.';
  let savedId = id ?? '';
  commit(
    (d) => {
      if (id) {
        const a = d.appts.find((x) => x.id === id);
        if (a) Object.assign(a, input);
      } else {
        savedId = nid(d, 'a');
        d.appts.push({ id: savedId, status: 'Booked', ...input });
      }
    },
    { action: id ? 'Visit changed' : 'Visit booked', record: findName(input.cust) },
  );
  putLive('appointments', savedId);
  return null;
}

export function setApptStatus(id: string, status: ApptStatus): void {
  commit(
    (d) => {
      const a = d.appts.find((x) => x.id === id);
      if (a) a.status = status;
    },
    { action: 'Visit status changed', record: status },
  );
  putLive('appointments', id);
}

// ---------- billing cart and invoices ----------

export function newCart(cust = ''): Cart {
  return {
    cust,
    lines: [],
    disc: '',
    dt: '₹',
    pay: 'Full',
    adv: '',
    mode: state.masters.modes[0] ?? 'Cash',
    lab: true,
    due: addDays(today(), 5),
  };
}

export function updateCart(patch: Partial<Cart>): void {
  commit((d) => {
    d.cart = { ...(d.cart ?? newCart()), ...patch };
  });
}

/** Adds one unit, enforcing stock on hand (services are unlimited). Returns an error or null. */
export function addToCart(productId: string): string | null {
  const p = state.products.find((x) => x.id === productId);
  if (!p) return 'Item not found.';
  const cart = state.cart ?? newCart();
  const line = cart.lines.find((l) => l.p === productId);
  const have = stockAt(state.moves)[productId] ?? 0;
  if (!p.service && (line?.qty ?? 0) >= have) return 'No more stock of this item.';
  commit((d) => {
    const c = d.cart ?? newCart();
    const l = c.lines.find((x) => x.p === productId);
    if (l) l.qty += 1;
    else c.lines.push({ p: productId, qty: 1, price: p.price });
    d.cart = c;
  });
  return null;
}

export function changeCartQty(productId: string, delta: number): void {
  commit((d) => {
    const c = d.cart ?? newCart();
    const l = c.lines.find((x) => x.p === productId);
    if (!l) return;
    l.qty += delta;
    c.lines = c.lines.filter((x) => x.qty >= 1);
    d.cart = c;
  });
}

/** Changes an item's price on this bill only; Inventory keeps its own price. False if it is not a usable price. */
export function setCartPrice(productId: string, value: string): boolean {
  const price = r2(Number(value));
  if (!value.trim() || !Number.isFinite(price) || price < 0 || price > 1e8) return false;
  commit((d) => {
    const l = d.cart?.lines.find((x) => x.p === productId);
    if (l) l.price = price;
  });
  return true;
}

export function clearCart(): void {
  commit((d) => {
    d.cart = newCart();
  });
}

export interface BillCheck {
  ok: boolean;
  message?: string;
}

/** Checks the cart before the GST choice opens. */
export function checkCart(cart: Cart | null): BillCheck {
  if (!cart || !cart.lines.length) return { ok: false, message: 'Add an item first.' };
  const gross = cart.lines.reduce((t, l) => t + l.qty * l.price, 0);
  const disc = discountOf(cart.lines, cart.disc, cart.dt);
  if (disc > gross) return { ok: false, message: 'The discount is more than the bill.' };
  if (cart.pay === 'Advance' && !(Number(cart.adv) > 0)) return { ok: false, message: 'Enter the advance amount first.' };
  if (cart.pay === 'Advance' && !cart.cust) return { ok: false, message: 'Choose a customer, so the balance can be collected later.' };
  if (cart.mode2) {
    // A full payment's total is known only after the GST choice; createInvoice checks the split against it.
    const split = splitPays('', cart.pay === 'Advance' ? Number(cart.adv) : Infinity, cart.mode, cart.mode2, cart.amt2);
    if (typeof split === 'string') return { ok: false, message: split };
  }
  return { ok: true };
}

/**
 * Saves the bill. The GST choice is the last step (PDF p.3). One step: number, stock, payment,
 * and a lens order for each lens item if the lab box is ticked. Returns the new invoice id or an error.
 */
let savingBill = false;

export async function createInvoice(gst: boolean, reqId?: string): Promise<{ id: string } | { error: string }> {
  const cart = state.cart;
  const check = checkCart(cart);
  if (!check.ok || !cart) return { error: check.message ?? 'Add an item first.' };
  const disc = discountOf(cart.lines, cart.disc, cart.dt);
  const t = calc(cart.lines, disc, gst, state.products);
  const amt = cart.pay === 'Full' ? t.total : Number(cart.adv);
  if (amt > t.total) return { error: `The advance is more than the bill total of ${t.total.toLocaleString('en-IN')}.` };
  const pays = splitPays(today(), amt, cart.mode, cart.mode2, cart.amt2);
  if (typeof pays === 'string') return { error: pays };
  if (liveModule) {
    // The server numbers the bill, takes the stock and records the payment in one step (PDF p.3).
    // A second tap while the first is saving is refused, so one cart makes one bill.
    if (savingBill) return { error: 'The bill is being saved. Please wait.' };
    savingBill = true;
    const m = await liveModule;
    try {
      const r = await m.createInvoice(cart, gst, reqId);
      commit((d) => (d.cart = null));
      return { id: r.id };
    } catch (e) {
      return { error: m.errorText(e) };
    } finally {
      savingBill = false;
    }
  }
  let invId = '';
  const date = today();
  commit(
    (d) => {
      const c = d.cart;
      if (!c) return;
      const nb = nextBillNumber(d.seq, d.company, date, gst);
      d.seq = nb.seq;
      const tt = calc(c.lines, disc, gst, d.products);
      const inv: Invoice = {
        id: nid(d, 'i'),
        no: nb.no,
        date,
        cust: c.cust,
        gst,
        by: currentUser(d)?.name ?? '',
        ...tt,
        pays,
        cancelled: false,
      };
      invId = inv.id;
      d.invoices.push(inv);
      for (const l of inv.lines) {
        const p = d.products.find((x) => x.id === l.p);
        if (p && !p.service) d.moves.push({ date, p: l.p, type: 'Sale', qty: -l.qty, cost: p.cost, ref: inv.no });
      }
      if (c.cust && c.lab) {
        for (const l of inv.lines) {
          const p = d.products.find((x) => x.id === l.p);
          if (!isLensProduct(p)) continue;
          for (let k = 0; k < l.qty; k++) {
            const o: LensOrder = {
              id: nid(d, 'o'),
              cust: c.cust,
              item: l.name,
              status: 'Ordered',
              date,
              due: c.due || date,
              lab: d.suppliers[0]?.name ?? '',
              inv: inv.no,
              no: nextOrderNo(d.orders),
            };
            d.orders.push(o);
          }
        }
      }
      d.cart = null;
    },
    { action: gst ? 'Bill saved (with GST)' : 'Bill saved (without GST)', record: findName(cart.cust) },
  );
  return { id: invId };
}

// ---------- card machines (live mode): the server sends the amount and saves the bill when it is approved ----------

/** One payment to take on a machine. `id` is also the ID of the bill or receipt it makes. */
export interface MachineJob {
  id: string;
  kind: 'bill' | 'receipt';
  amt: number;
  mode: string;
  input: Record<string, unknown>;
}

/** The payment this browser is waiting for, kept so a reload or a crash finds it again. */
const MACHINE_KEY = 'optical-crm-machine-payment';
export function pendingMachine(): { id: string; kind: MachineJob['kind'] } | null {
  try {
    return JSON.parse(localStorage.getItem(MACHINE_KEY) ?? 'null');
  } catch {
    return null;
  }
}
export const forgetMachine = () => localStorage.removeItem(MACHINE_KEY);

export function usesMachine(mode: string): boolean {
  const c = state.cardMachine;
  return LIVE && !!c?.on && c.machines.length > 0 && (mode === c.card || mode === c.upi);
}

export const usesUpiQr = (mode: string): boolean => !!state.upiQr?.vpa && mode === state.upiQr.mode;

/** The payments the current bill would be saved with, for this GST choice. */
export function billPayments(gst: boolean): Pay[] | { error: string } {
  const cart = state.cart;
  const check = checkCart(cart);
  if (!check.ok || !cart) return { error: check.message ?? 'Add an item first.' };
  const t = calc(cart.lines, discountOf(cart.lines, cart.disc, cart.dt), gst, state.products);
  const amt = cart.pay === 'Full' ? t.total : Number(cart.adv);
  if (amt > t.total) return { error: `The advance is more than the bill total of ${t.total.toLocaleString('en-IN')}.` };
  const pays = splitPays(today(), amt, cart.mode, cart.mode2, cart.amt2);
  return typeof pays === 'string' ? { error: pays } : pays;
}

/**
 * The part of the current bill to take on the machine; null when none of it goes there.
 * `received` is a mode whose money has already come, by the UPI QR code.
 */
export function billMachineJob(gst: boolean, received?: string): MachineJob | null | { error: string } {
  const pays = billPayments(gst);
  if ('error' in pays) return pays;
  const parts = pays.filter((p) => p.amt > 0 && p.mode !== received && usesMachine(p.mode));
  if (parts.length > 1) return { error: 'Only one part can go to the card machine. Take the first part as an advance, then use Collect balance for the rest.' };
  const part = parts[0];
  return part ? { id: newRequestId(), kind: 'bill', amt: part.amt, mode: part.mode, input: { ...state.cart, gst, ...(received ? { received } : {}) } } : null;
}

export async function machineAction(
  name: 'machineStart' | 'machineStatus' | 'machineStop' | 'machineResolve',
  input: Record<string, unknown> & { id: string; kind?: MachineJob['kind'] },
): Promise<MachinePay | { error: string; code: string }> {
  const m = await (liveModule as Promise<LiveModule>);
  if (name === 'machineStart') localStorage.setItem(MACHINE_KEY, JSON.stringify({ id: input.id, kind: input.kind }));
  try {
    const p = await m.machineCall(name, input);
    if (p.status !== 'waiting' && pendingMachine()?.id === p.id) {
      forgetMachine();
      // The cart became this bill.
      if (p.kind === 'bill' && p.status === 'saved') commit((d) => (d.cart = null));
    }
    return p;
  } catch (e) {
    // The caller decides whether this means the payment never started.
    const code = String((e as { code?: string })?.code ?? '');
    return { error: m.errorText(e), code };
  }
}

export function saveCardMachine(c: CardMachineSettings): void {
  commit((d) => (d.cardMachine = c), { action: 'Card machine settings saved', record: c.on ? 'On' : 'Off' });
  toLive((m) => m.saveCardMachine(c));
}

export function saveUpiQr(q: UpiQrSettings): void {
  // The UPI ID goes in the audit log: changing it changes where the shop's money goes.
  commit((d) => (d.upiQr = q), { action: 'UPI QR settings saved', record: q.vpa || 'Off' });
  toLive((m) => m.saveUpiQr(q));
}

/**
 * A balance paid later on a bill. It gets its own receipt number and today's date, so it counts in
 * today's money received; the bill keeps its own date and prints as it was issued. The same reqId
 * sent twice (a double tap or a retry) saves one receipt. Returns the receipt number or an error.
 */
export async function collectPayment(invoiceId: string, amt: number, mode: string, reqId: string): Promise<{ receipt: string } | { error: string }> {
  if (liveModule) {
    const m = await liveModule;
    try {
      return { receipt: await m.collectPayment(invoiceId, amt, mode, reqId) };
    } catch (e) {
      return { error: m.errorText(e) };
    }
  }
  const inv = state.invoices.find((x) => x.id === invoiceId);
  if (!inv) return { error: 'Bill not found.' };
  const same = inv.pays.find((p) => p.rid === reqId);
  if (same?.no) return { receipt: same.no };
  if (inv.cancelled) return { error: 'This bill is cancelled.' };
  const before = Math.round((inv.total - paid(inv)) * 100) / 100;
  if (amt > before) return { error: `Only ${before} is due on this bill.` };
  let receipt = '';
  commit(
    (d) => {
      const i = d.invoices.find((x) => x.id === invoiceId);
      if (!i) return;
      const date = today();
      const nr = nextReceiptNumber(d.seq, date);
      d.seq = nr.seq;
      receipt = nr.no;
      i.pays.push({ date, amt, mode, no: nr.no, rid: reqId, by: currentUser(d)?.name ?? '', before });
    },
    { action: 'Payment collected', record: inv.no },
  );
  return { receipt };
}

/** Cancel with a reason. The bill is kept, stock returns, the bill leaves sales reports (PDF p.2–3). */
export async function cancelInvoice(invoiceId: string, reason: string): Promise<string | null> {
  if (LIVE) return callLive((m) => m.cancelInvoice(invoiceId, reason));
  commit(
    (d) => {
      const i = d.invoices.find((x) => x.id === invoiceId);
      if (!i || i.cancelled) return;
      i.cancelled = true;
      i.why = reason;
      for (const l of i.lines) {
        const p = d.products.find((x) => x.id === l.p);
        if (p && !p.service) d.moves.push({ date: today(), p: l.p, type: 'Return', qty: l.qty, cost: p.cost, ref: i.no });
      }
    },
    { action: 'Bill cancelled', record: state.invoices.find((x) => x.id === invoiceId)?.no ?? '' },
  );
  return null;
}

/**
 * Called when "Finish bill" is pressed: while the GST choice is on screen, the server functions wake up
 * and the PDF code loads, so the bill reaches WhatsApp within seconds of being saved.
 */
export function prepareBillSend() {
  if (!liveModule) return;
  void liveModule.then((m) => m.warmUp());
  void Promise.all([import('../lib/invoicePdf'), import('../lib/image')]).catch(() => undefined);
}

/**
 * Loads the PDF code while the app is idle. After an update the site no longer has the files of the version
 * that is open, so code not loaded by then cannot be fetched and bills could not be downloaded or sent.
 */
export const preloadPdfs = () =>
  Promise.all([import('../lib/invoicePdf'), import('../lib/eyeReport'), import('../lib/eyeReportPdf'), import('../lib/reportPdf'), import('../lib/image')]);

/** A message when part of the app itself could not be loaded (each browser words it differently), or null for other errors. */
export const loadError = (e: unknown): string | null =>
  /dynamically imported module|importing a module script failed|unable to preload/i.test(String(e))
    ? 'Part of the app could not be loaded. Check the internet, then close the app fully, open it again and try once more.'
    : null;

async function billPdf(inv: Invoice): Promise<Uint8Array> {
  const [{ invoicePdf }, { logoJpeg }] = await Promise.all([import('../lib/invoicePdf'), import('../lib/image')]);
  return invoicePdf(inv, state.company, billedTo(state, inv), state.orders, await logoJpeg(state.company.logo));
}

const savePdf = (bytes: Uint8Array, name: string) => saveFile(bytes, name, 'application/pdf');

/** Downloads a file made in the browser. */
export function saveFile(bytes: Uint8Array, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The eye report of the customer's last checkup as a PDF, or null when there is no checkup. */
async function eyeReport(custId: string): Promise<{ bytes: Uint8Array; name: string } | null> {
  const [{ eyeReportView }, { eyeReportPdf }, { logoJpeg }] = await Promise.all([import('../lib/eyeReport'), import('../lib/eyeReportPdf'), import('../lib/image')]);
  const v = eyeReportView(state, custId);
  return v && { bytes: eyeReportPdf(v, state.company, await logoJpeg(state.company.logo)), name: v.fileName };
}

/** Saves the customer's eye report (last checkup) as a PDF file on this device, or opens the phone's share menu to print it. Returns an error message, or null. */
export async function downloadEyeReport(custId: string, print = false): Promise<string | null> {
  try {
    const r = await eyeReport(custId);
    if (!r) return 'No checkup yet.';
    if (print) await sharePdf(r.bytes, r.name);
    else savePdf(r.bytes, r.name);
    return null;
  } catch (e) {
    return loadError(e) ?? 'The PDF could not be made. Try again.';
  }
}

/** Sends the customer's eye report (last checkup) on WhatsApp. Demo: only logged. Returns a message for the screen. */
export async function sendEyeReport(custId: string): Promise<string> {
  const exam = latestExam(state, custId);
  if (!exam) return 'No checkup yet.';
  if (liveModule) {
    const m = await liveModule;
    try {
      const pdf = await eyeReport(custId);
      if (!pdf) return 'No checkup yet.';
      const r = await m.sendEyeReport(custId, exam.id, pdf.bytes);
      if (r.result === 'sent') return 'Eye report sent on WhatsApp.';
      if (r.noTemplate) return `Not sent: the "${state.wa.reportTemplate}" template is not approved in WhatsApp Manager yet.`;
      return 'WhatsApp did not accept the eye report. See the message log.';
    } catch (e) {
      return loadError(e) ?? m.errorText(e);
    }
  }
  commit((d) => d.msgs.push({ id: nid(d, 'm'), cust: custId, date: today(), type: 'Eye report', status: 'Queued' }), {
    action: 'Eye report queued for WhatsApp',
    record: state.customers.find((c) => c.id === custId)?.name ?? '',
  });
  return 'Added to the WhatsApp queue (demo, nothing is sent).';
}

/** Saves a report as a PDF file on this device, in the bill's design. Returns an error message, or null. */
export async function downloadReportPdf(report: Omit<ReportPdfInput, 'printed' | 'by'>, fileName: string): Promise<string | null> {
  try {
    const [{ reportPdf }, { logoJpeg }] = await Promise.all([import('../lib/reportPdf'), import('../lib/image')]);
    savePdf(reportPdf({ ...report, printed: fmtDate(today()), by: currentUser(state)?.name ?? '' }, state.company, await logoJpeg(state.company.logo)), fileName);
    return null;
  } catch (e) {
    return loadError(e) ?? 'The PDF could not be made. Try again.';
  }
}

/** Saves the bill as a PDF file on this device, or opens the phone's share menu to print it. Returns an error message, or null. */
export async function downloadInvoicePdf(invoiceId: string, print = false): Promise<string | null> {
  const inv = state.invoices.find((x) => x.id === invoiceId);
  if (!inv) return 'Bill not found.';
  try {
    const name = `${inv.no.replace(/[^\w-]+/g, '-')}.pdf`;
    if (print) await sharePdf(await billPdf(inv), name);
    else savePdf(await billPdf(inv), name);
    return null;
  } catch (e) {
    return loadError(e) ?? 'The PDF could not be made. Try again.';
  }
}

/** Sends a bill on WhatsApp. Live: as a PDF through the server. Demo: only logged. Returns a message for the screen. */
export async function queueInvoiceMessage(invoiceId: string): Promise<string> {
  if (liveModule) {
    const inv = state.invoices.find((x) => x.id === invoiceId);
    if (!inv) return 'Bill not found.';
    const m = await liveModule;
    try {
      const result = await m.sendBill(invoiceId, await billPdf(inv));
      return result === 'sent' ? 'Bill sent on WhatsApp.' : 'WhatsApp did not accept the bill. See the message log.';
    } catch (e) {
      return loadError(e) ?? m.errorText(e);
    }
  }
  commit(
    (d) => {
      const i = d.invoices.find((x) => x.id === invoiceId);
      if (i) d.msgs.push({ id: nid(d, 'm'), cust: i.cust, date: today(), type: 'Bill ' + i.no, status: 'Queued' });
    },
    { action: 'Bill queued for WhatsApp', record: state.invoices.find((x) => x.id === invoiceId)?.no ?? '' },
  );
  return 'Added to the WhatsApp queue (demo, nothing is sent).';
}

/** Reminds the customer of the balance on a bill, once a day per bill. Demo: only logged. Returns a message for the screen. */
export async function sendBalanceReminder(invoiceId: string): Promise<string> {
  if (liveModule) {
    const m = await liveModule;
    try {
      const r = await m.sendBalanceReminder(invoiceId);
      return r === 'sent' ? 'Balance reminder sent.' : r === 'failed' ? 'WhatsApp did not accept it. See the message log.' : 'A reminder for this bill already went out today.';
    } catch (e) {
      return m.errorText(e);
    }
  }
  const inv = state.invoices.find((x) => x.id === invoiceId);
  if (!inv || balance(inv) <= 0) return 'This bill has no balance.';
  if (remindedToday(state, inv)) return 'A reminder for this bill already went out today.';
  commit(
    (d) => {
      d.msgs.push({ id: nid(d, 'm'), cust: inv.cust, date: today(), type: balanceMsgType(inv), status: 'Sent', text: balanceText(d, inv), at: new Date().toISOString() });
    },
    { action: 'Balance reminder sent (demo)', record: inv.no },
  );
  return 'Balance reminder marked as sent (demo)';
}

/** Waits until a just-saved bill has arrived from the server (live) or is in the state (demo). */
function whenInvoice(id: string, ms = 15_000): Promise<boolean> {
  if (state.invoices.some((x) => x.id === id)) return Promise.resolve(true);
  return new Promise((res) => {
    const stop = subscribe(() => {
      if (!state.invoices.some((x) => x.id === id)) return;
      stop();
      window.clearTimeout(timer);
      res(true);
    });
    const timer = window.setTimeout(() => {
      stop();
      res(false);
    }, ms);
  });
}

/**
 * After a bill is saved: sends it on WhatsApp by itself when the setting is on, the bill has a
 * customer who agreed to WhatsApp, and this user may send bills. Returns a message for the screen,
 * or null when nothing was sent (no message needed).
 */
export async function autoSendBill(invoiceId: string, canSend: boolean): Promise<string | null> {
  // Switched off by Optimize: the banner on every screen already says so.
  if (state.wa.autoBill === false || !canSend || whatsappOff(state.plan)) return null;
  if (!(await whenInvoice(invoiceId))) return null;
  const inv = state.invoices.find((x) => x.id === invoiceId);
  const cust = inv?.cust ? state.customers.find((c) => c.id === inv.cust) : undefined;
  if (!inv || inv.cancelled || !cust?.optIn || !cust.phone) return null;
  if (LIVE && !state.wa.phoneId) return 'Bill not sent on WhatsApp: the Meta phone number ID is not set in Settings.';
  const msg = await queueInvoiceMessage(invoiceId);
  return msg === 'Bill sent on WhatsApp.' ? `Bill sent to ${cust.name} on WhatsApp.` : `WhatsApp: ${msg}`;
}

// ---------- lens orders ----------

/** The order number shown on screens. Orders made before numbers existed are numbered 1, 2, 3... in the order they were made. */
export const orderNo = (o: Pick<LensOrder, 'id' | 'no'>): string => {
  if (o.no) return o.no;
  const old = state.orders.filter((x) => !x.no).sort((x, y) => (x.date === y.date ? x.id.localeCompare(y.id, undefined, { numeric: true }) : x.date < y.date ? -1 : 1));
  const rank = old.findIndex((x) => x.id === o.id) + 1;
  return 'LO-' + String(rank || 0).padStart(4, '0');
};

/** The next free order number: one above the highest in use. */
function nextOrderNo(orders: LensOrder[]): string {
  const top = orders.reduce((m, o) => Math.max(m, Number(/^LO-(\d+)$/.exec(orderNo(o))?.[1] ?? 0)), 0);
  return 'LO-' + String(top + 1).padStart(4, '0');
}

export interface LensOrderInput {
  cust: string;
  item: string;
  lab: string;
  due: string;
}

/** A lens order made by hand (not from a bill). It starts in "Ordered" and shows on every screen that lists orders. */
/** `reqId` is one per opening of the form, so a second click or a retry does not make a second order. */
export async function saveLensOrder(input: LensOrderInput, reqId?: string): Promise<string | null> {
  const item = input.item.trim();
  const lab = input.lab.trim();
  if (!input.cust || !state.customers.some((c) => c.id === input.cust)) return 'Choose a customer.';
  if (!item) return 'Enter the lens details.';
  if (!lab) return 'Enter the lab.';
  if (!input.due || input.due < today()) return 'The delivery date cannot be in the past.';
  const rec = { cust: input.cust, item, lab, due: input.due, status: 'Ordered' as OrderStatus, date: today(), inv: '' };
  if (LIVE) {
    const m = (await liveModule)!;
    try {
      await m.createLensOrder({ cust: input.cust, item, lab, due: input.due }, reqId);
      return null;
    } catch (e) {
      return m.errorText(e);
    }
  }
  commit(
    (d) => {
      d.orders.push({ id: nid(d, 'o'), no: nextOrderNo(d.orders), ...rec });
    },
    { action: 'Lens order created', record: item },
  );
  return null;
}

export function advanceOrder(orderId: string): OrderStatus | null {
  let next: OrderStatus | null = null;
  const o = state.orders.find((x) => x.id === orderId);
  if (!o) return null;
  const idx = ORDER_FLOW.indexOf(o.status);
  next = ORDER_FLOW[idx + 1] ?? null;
  if (!next) return null;
  commit(
    (d) => {
      const x = d.orders.find((y) => y.id === orderId);
      if (!x) return;
      x.status = next as OrderStatus;
      const c = d.customers.find((y) => y.id === x.cust);
      // Live: the server sends the pickup message itself (functions/src/triggers.ts).
      if (!LIVE && x.status === 'Ready' && d.wa.ready && c?.optIn) {
        d.msgs.push({ id: nid(d, 'm'), cust: x.cust, date: today(), type: 'Order ready for pickup', status: 'Queued' });
      }
    },
    { action: 'Lens order moved', record: `${o.item}: ${next}` },
  );
  const status = next;
  toLive((m) => m.setOrderStatus(orderId, status));
  return next;
}

// ---------- inventory ----------

export interface ProductInput {
  name: string;
  cat: string;
  brand: string;
  cost: number;
  price: number;
  hsn: string;
  gst: number;
  min: number;
  expiry: string;
  opening: number;
}

export function saveProduct(input: ProductInput, id?: string): string | null {
  if (!input.name.trim()) return 'Enter an item name.';
  const service = input.cat === 'Services';
  let savedId = id ?? '';
  commit(
    (d) => {
      const data = {
        name: input.name.trim(),
        cat: input.cat,
        brand: input.brand,
        cost: input.cost,
        price: input.price,
        hsn: input.hsn,
        gst: input.gst,
        min: input.min,
        expiry: input.expiry,
        service,
      };
      if (id) {
        const p = d.products.find((x) => x.id === id);
        if (p) Object.assign(p, data);
      } else {
        const p: Product = { id: nid(d, 'p'), sku: '', ...data };
        savedId = p.id;
        d.products.push(p);
        if (!LIVE && input.opening > 0 && !service) {
          d.moves.push({ date: today(), p: p.id, type: 'Opening', qty: input.opening, cost: input.cost, ref: 'Opening stock' });
        }
      }
    },
    { action: id ? 'Item edited' : 'Item added', record: input.name.trim() },
  );
  if (liveModule) {
    const rec = state.products.find((x) => x.id === savedId);
    const opening = !id && input.opening > 0 && !service ? input.opening : 0;
    // The item must exist before the server can add its opening stock.
    if (rec) toLive(async (m) => {
      await m.put('products', rec);
      if (opening) await m.stockMove({ productId: savedId, type: 'Opening', qty: opening, cost: input.cost });
    });
  }
  return null;
}

export interface StockInput {
  type: 'Purchase' | 'Damage' | 'Count';
  qty: number;
  cost: number;
  sup: string;
  ref: string;
}

/** Stock in, damage or count. Quantity changes only through stock moves (PDF p.5). */
export async function addStock(productId: string, input: StockInput): Promise<string | null> {
  const p = state.products.find((x) => x.id === productId);
  if (!p) return 'Item not found.';
  const have = stockAt(state.moves)[productId] ?? 0;
  if (input.type === 'Damage' && input.qty > have) return `Only ${have} in stock.`;
  if (LIVE) return callLive((m) => m.stockMove({ productId, ...input }));
  commit(
    (d) => {
      const item = d.products.find((x) => x.id === productId);
      if (!item) return;
      const reason = [input.sup, input.ref, input.type === 'Damage' ? 'Damaged or lost' : input.type === 'Count' ? 'Stock count' : '']
        .filter(Boolean)
        .join(', ');
      d.moves.push({
        date: today(),
        p: productId,
        type: input.type === 'Purchase' ? 'Purchase' : 'Adjustment',
        qty: input.type === 'Damage' ? -input.qty : input.qty,
        cost: input.cost || item.cost,
        ref: reason,
      });
      if (input.type === 'Purchase' && input.cost) item.cost = input.cost;
    },
    { action: 'Stock updated', record: p.name },
  );
  return null;
}

export function saveSupplier(input: { name: string; items: string; phone: string }): string | null {
  if (!input.name.trim()) return 'Enter a name.';
  let id = '';
  commit(
    (d) => {
      id = nid(d, 's');
      d.suppliers.push({ id, name: input.name.trim(), items: input.items, phone: input.phone });
    },
    { action: 'Supplier added', record: input.name.trim() },
  );
  putLive('suppliers', id);
  return null;
}

export function saveCategory(input: { name: string; hsn: string; gst: number }, original?: string): string | null {
  if (original) {
    commit(
      (d) => {
        const c = d.masters.categories.find((x) => x.name === original);
        if (c) {
          c.hsn = input.hsn;
          c.gst = input.gst;
        }
        d.products.filter((p) => p.cat === original).forEach((p) => {
          p.hsn = input.hsn;
          p.gst = input.gst;
        });
      },
      { action: 'Category changed', record: original },
    );
    toLive((m) => m.saveMasters(state.masters));
    // Items in the category take its new HSN code and rate.
    state.products.filter((p) => p.cat === original).forEach((p) => putLive('products', p.id));
    return null;
  }
  if (!input.name.trim()) return 'Enter a name.';
  if (state.masters.categories.some((x) => x.name === input.name.trim())) return 'This category exists.';
  commit(
    (d) => {
      const c: Category = { name: input.name.trim(), hsn: input.hsn, gst: input.gst };
      d.masters.categories.push(c);
    },
    { action: 'Category added', record: input.name.trim() },
  );
  toLive((m) => m.saveMasters(state.masters));
  return null;
}

// ---------- expenses ----------

export interface ExpenseInput {
  cat: string;
  amt: number;
  date: string;
  status: 'Paid' | 'Due';
  mode: string;
  note: string;
  /** Copy it as Due on the 1st of every month (the server's nightly job). */
  repeat?: boolean;
}

export function saveExpense(input: ExpenseInput): string | null {
  if (!(input.amt > 0)) return 'Enter an amount above zero.';
  let id = '';
  commit(
    (d) => {
      id = nid(d, 'x');
      d.expenses.push({ id, ...input, repeat: !!input.repeat });
    },
    { action: 'Expense saved', record: input.cat },
  );
  putLive('expenses', id);
  return null;
}

export function markExpensePaid(id: string): void {
  commit(
    (d) => {
      const e = d.expenses.find((x) => x.id === id);
      if (e) e.status = 'Paid';
    },
    { action: 'Expense marked paid', record: state.expenses.find((x) => x.id === id)?.cat ?? '' },
  );
  putLive('expenses', id);
}

// ---------- WhatsApp ----------

/** "Send now" for one customer. Live: the server sends it. Returns a message for the screen. */
export async function sendReminderNow(custId: string): Promise<string> {
  if (liveModule) {
    const m = await liveModule;
    try {
      const r = await m.sendReminderNow(custId);
      return r === 'sent' ? 'Reminder sent.' : r === 'failed' ? 'WhatsApp did not accept it. See the message log.' : `Not sent: ${r}.`;
    } catch (e) {
      return m.errorText(e);
    }
  }
  queueReminder(custId, 'Sent');
  return 'Reminder marked as sent (demo)';
}

/** "Run today's reminders". Live: the same run as the 10:00 job. Returns a message for the screen. */
export async function runRemindersNow(dueIds: string[]): Promise<string> {
  if (liveModule) {
    const m = await liveModule;
    try {
      const r = await m.runRemindersNow();
      const skipped = Object.values(r.skipped).reduce((t, n) => t + n, 0);
      return `${r.sent} sent, ${r.failed} failed, ${skipped} skipped${r.retried ? `, ${r.retried} tried again` : ''}.`;
    } catch (e) {
      return m.errorText(e);
    }
  }
  runDueReminders(dueIds);
  return dueIds.length ? `${dueIds.length} reminders marked as sent (demo)` : 'Nobody is due today.';
}

export function queueReminder(custId: string, status: 'Sent' | 'Queued' = 'Sent'): void {
  commit((d) => {
    d.msgs.push({ id: nid(d, 'm'), cust: custId, date: today(), type: 'Checkup reminder', status });
  });
}

/** WhatsApp allows a typed reply only this long after the customer's last message. */
export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * The reply box in WhatsApp, Chats. Live: the server sends it through Meta and checks the 24-hour
 * window again. Returns null when sent, or a message to show.
 */
export async function sendChatReply(custId: string, text: string, reqId: string): Promise<string | null> {
  const body = text.trim();
  if (!body) return 'Type a message first.';
  if (liveModule) {
    const m = await liveModule;
    try {
      const r = await m.sendReply(custId, body, reqId);
      return r.result === 'failed' ? `WhatsApp did not accept it: ${r.error ?? 'unknown reason'}` : null;
    } catch (e) {
      return m.errorText(e);
    }
  }
  commit((d) => {
    d.msgs.push({ id: nid(d, 'm'), cust: custId, date: today(), type: 'Reply', status: 'Sent', text: body, at: new Date().toISOString() });
  });
  return null;
}

/** Demo: marks reminders as sent in the log. The real job runs on the server at 10:00 (PDF p.3). */
export function runDueReminders(dueIds: string[]): void {
  commit(
    (d) => {
      for (const id of dueIds) d.msgs.push({ id: nid(d, 'm'), cust: id, date: today(), type: 'Checkup reminder', status: 'Sent' });
    },
    { action: 'Reminders run (demo)', record: `${dueIds.length} customers` },
  );
}

export function setWaOn(on: boolean): void {
  commit((d) => (d.wa.on = on), { action: on ? 'Reminders turned on' : 'Reminders turned off', record: 'WhatsApp' });
  toLive((m) => m.setWaOn(on));
}

export function optOut(custId: string, optIn: boolean): void {
  commit((d) => {
    const c = d.customers.find((x) => x.id === custId);
    if (c) c.optIn = optIn;
  });
  toLive((m) => m.setOptIn(custId, optIn));
}

// ---------- settings and masters ----------

export function saveCompany(input: Omit<DbState['company'], 'logo' | 'gstPrefix' | 'billPrefix' | 'gstin' | 'terms'>): void {
  commit((d) => Object.assign(d.company, input), { action: 'Company details saved', record: input.name });
  toLive((m) => m.saveCompany(state.company));
}

/** Saves the logo, made small, inside the company settings. Returns an error message, or null when saved. */
export async function uploadCompanyLogo(file: File): Promise<string | null> {
  if (file.size > 5e6 || !/^image\/(png|jpeg|webp)$/.test(file.type)) return 'Choose a PNG or JPG under 5 MB.';
  let logo: string;
  try {
    logo = await logoDataUrl(file);
  } catch {
    return 'This picture could not be opened. Choose another PNG or JPG.';
  }
  if (liveModule) {
    const m = await liveModule;
    try {
      // Wait for the server, so "Logo updated" is only shown once it is really saved.
      await m.saveCompany({ ...state.company, logo });
    } catch (e) {
      return m.errorText(e);
    }
  }
  commit((d) => (d.company.logo = logo), { action: 'Logo changed', record: 'Company' });
  return null;
}

export function saveBilling(input: { gstin: string; gstPrefix: string; billPrefix: string; terms: string }): string | null {
  const g = input.gstin.trim().toUpperCase();
  if (g && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(g)) return 'This GSTIN is not in the right format. It has 15 characters.';
  if (!input.gstPrefix || !input.billPrefix) return 'Enter both bill prefixes.';
  if (input.gstPrefix === input.billPrefix) return 'Use two different prefixes.';
  commit((d) => Object.assign(d.company, { ...input, gstin: g }), { action: 'Billing settings saved', record: 'GST and billing' });
  toLive((m) => m.saveCompany(state.company));
  return null;
}

/** Saves the picture sent with checkup reminders; null removes it. Returns an error message, or null when saved. */
export async function saveReminderImage(file: File | null): Promise<string | null> {
  let reminderImage = '';
  if (file) {
    if (file.size > 5e6 || !/^image\/(png|jpeg|webp)$/.test(file.type)) return 'Choose a PNG or JPG under 5 MB.';
    try {
      reminderImage = await pictureDataUrl(file);
    } catch {
      return 'This picture could not be used. Try another one.';
    }
  }
  if (isLive) {
    try {
      const m = await import('./live');
      // Wait for the server, so "saved" is only shown once it is really saved.
      await m.saveWa({ ...state.wa, reminderImage });
    } catch {
      return 'The picture could not be saved. Check the internet and try again.';
    }
  }
  commit((d) => (d.wa.reminderImage = reminderImage), { action: file ? 'Reminder picture changed' : 'Reminder picture removed', record: 'WhatsApp' });
  return null;
}

export function saveWa(input: Omit<DbState['wa'], 'on'>): void {
  commit((d) => Object.assign(d.wa, input), { action: 'WhatsApp settings saved', record: 'WhatsApp' });
  toLive((m) => m.saveWa(state.wa));
}

export function addMaster(key: keyof Omit<Masters, 'categories'>, name: string): string | null {
  const n = name.trim();
  if (!n) return 'Enter a name.';
  if (state.masters[key].some((x) => x.toLowerCase() === n.toLowerCase())) return 'This name is already in the list.';
  commit((d) => d.masters[key].push(n), { action: 'List item added', record: n });
  toLive((m) => m.saveMasters(state.masters));
  return null;
}

export function removeMaster(key: keyof Omit<Masters, 'categories'>, index: number): string | null {
  if (state.masters[key].length < 2) return 'Keep at least one entry.';
  commit((d) => d.masters[key].splice(index, 1), { action: 'List item removed', record: key });
  toLive((m) => m.saveMasters(state.masters));
  return null;
}

// ---------- users and roles ----------

export interface UserInput {
  name: string;
  role: string;
  active: boolean;
  pin: string;
  /** Live mode only. */
  email?: string;
  password?: string;
}

/** Adds or edits a user. In live mode the server hashes the PIN and re-checks every rule. */
export async function saveUser(input: UserInput, id?: string): Promise<string | null> {
  const err = checkUser(input, id);
  if (err || !liveModule) return err ?? saveUserLocal(input, id);
  const m = await liveModule;
  try {
    await m.saveUser(input, id);
    return null;
  } catch (e) {
    return m.errorText(e);
  }
}

function checkUser(input: UserInput, id?: string): string | null {
  const name = input.name.trim();
  if (!name) return 'Enter a name.';
  const supers = state.users.filter((x) => x.id !== id && x.active && x.role === ROLE_IDS.superAdmin).length + (input.active && input.role === ROLE_IDS.superAdmin ? 1 : 0);
  if (supers === 0) return 'Keep at least one active Super admin.';
  if (state.users.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) return 'Another user has this name.';
  if (LIVE) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email?.trim() ?? '')) return 'Enter a valid email address.';
    const hasEmail = !!state.users.find((x) => x.id === id)?.email;
    if ((!hasEmail || input.password) && (input.password?.length ?? 0) < 8) return 'The password needs at least 8 characters.';
    if (!id && !input.pin) return 'Enter a PIN.';
    if (input.pin && !/^(\d{4}|\d{6})$/.test(input.pin)) return 'The PIN must be 4 or 6 digits.';
    return null;
  }
  if (!id && !/^\d{4}$/.test(input.pin)) return 'The PIN must be exactly 4 digits.';
  if (id && input.pin && !/^\d{4}$/.test(input.pin)) return 'The PIN must be exactly 4 digits.';
  return null;
}

function saveUserLocal(input: UserInput, id?: string): string | null {
  const name = input.name.trim();
  commit(
    (d) => {
      if (id) {
        const u = d.users.find((x) => x.id === id);
        if (u) {
          u.name = name;
          u.role = input.role;
          u.active = input.active;
          if (input.pin) {
            u.pin = input.pin;
            u.failed = 0;
            u.lockedUntil = null;
          }
        }
      } else {
        d.users.push({ id: nid(d, 'u'), name, role: input.role, active: input.active, pin: input.pin, failed: 0, lockedUntil: null });
      }
    },
    { action: id ? 'User edited' : 'User added', record: name },
  );
  return null;
}

export function saveRole(name: string): SaveResult {
  const n = name.trim();
  if (!n) return { error: 'Enter a role name.' };
  if (state.roles.some((r) => r.name.toLowerCase() === n.toLowerCase())) return { error: 'This role exists.' };
  let id = '';
  commit(
    (d) => {
      // Live: a random ID, so two devices adding roles at once cannot clash.
      id = LIVE ? 'r' + crypto.getRandomValues(new Uint32Array(2)).join('').slice(0, 12) : nid(d, 'r');
      const perms = Object.fromEntries(MODULE_KEYS.map((k) => [k, 0])) as Record<ModuleKey, Level>;
      perms.dashboard = 1;
      d.roles.push({ id, name: n, perms });
    },
    { action: 'Role added', record: n },
  );
  const added = state.roles.find((r) => r.id === id);
  if (added) toLive((m) => m.saveRole(added));
  return { id };
}

/** Super admin and Admin always have full access. */
export const isFixedRole = (id: string | undefined): boolean => id === ROLE_IDS.superAdmin || id === ROLE_IDS.admin;

export function setRolePerm(roleId: string, module: ModuleKey, level: Level): void {
  commit(
    (d) => {
      const r = d.roles.find((x) => x.id === roleId);
      if (r && !isFixedRole(r.id)) r.perms[module] = level;
    },
    { action: 'Access changed', record: `${state.roles.find((r) => r.id === roleId)?.name ?? ''}: ${module}` },
  );
  const changed = state.roles.find((r) => r.id === roleId);
  if (changed && !isFixedRole(changed.id)) toLive((m) => m.setRolePerms(changed));
}

/** First-time setup of a new shop (live mode only). */
export async function setupShop(input: { setupCode: string; shopName: string; adminName: string; email: string; password: string; pin: string }): Promise<string | null> {
  if (!liveModule) return 'Setup is only needed when the app runs on Firebase.';
  const m = await liveModule;
  try {
    const seed = seedState(device(), 'This browser');
    await m.setupShop(input, { company: seed.company, wa: seed.wa, masters: seed.masters });
    return null;
  } catch (e) {
    return m.errorText(e);
  }
}

/** For a shop set up before the Super admin role: the software owner, signed in as Admin, takes the role. */
export const claimSuperAdmin = (setupCode: string) => step((m) => m.claimSuperAdmin(setupCode));

/** Sign-in screen data from the server (live mode only). */
export async function loginOptions() {
  if (!liveModule) throw new Error('Not in live mode');
  return (await liveModule).loginOptions();
}

// ---------- email sign-in and lock screen (live mode) ----------

/** Runs a sign-in step; returns its error in plain words, or null. */
const step = (fn: (m: LiveModule) => Promise<unknown>) => callLive(fn);
export const emailLogin = (email: string, password: string) => step((m) => m.emailLogin(email, password));
export const forgotPassword = (email: string) => step((m) => m.forgotPassword(email));
export const linkEmail = (email: string, password: string) => step((m) => m.linkEmail(email, password));
export const retrySession = () => step((m) => m.retrySession());
export const lockApp = () => toLive((m) => m.lock());

/** Checks the signed-in user's PIN. */
export async function unlock(pin: string): Promise<PinResult> {
  const m = await (liveModule as Promise<LiveModule>);
  return m.unlock(pin).catch((e) => Promise.reject(new Error(m.errorText(e))));
}
/** Removes a waiting or old device from the list (live mode only). */
export async function removeDevice(id: string): Promise<string | null> {
  if (!liveModule) return null;
  const m = await liveModule;
  try {
    await m.removeDevice(id);
    return null;
  } catch (e) {
    return m.errorText(e);
  }
}

/** Admin-only: resets to the sample data. Keeps this browser's approval. */
export function resetDemo(): void {
  state = seedState(currentDeviceId, 'This browser');
  try {
    sessionStorage.setItem(SESSION_KEY, state.users[0]?.id ?? '');
  } catch {
    /* ignore */
  }
  persist();
  listeners.forEach((fn) => fn());
}

// ---------- item import ----------

/**
 * Adds many new items with their opening stock, 200 at a time. Stops at the first batch that fails;
 * `added` tells how many were saved by then.
 */
export async function importItems(items: NewItem[], onProgress: (done: number) => void = () => undefined): Promise<{ added: number; error: string | null }> {
  if (liveModule) {
    const m = await liveModule;
    let added = 0;
    for (let i = 0; i < items.length; i += 200) {
      const part = items.slice(i, i + 200);
      const id = m.requestId();
      // One more try after a dropped connection: the same ID cannot add the items twice.
      const err = (await callLive(() => m.importItems(part, id))) && (await callLive(() => m.importItems(part, id)));
      if (err) return { added, error: err };
      added += part.length;
      onProgress(added);
    }
    return { added, error: null };
  }
  commit(
    (d) => {
      for (const { opening, ...x } of items) {
        const p: Product = { id: nid(d, 'p'), sku: '', ...x, cost: 0, expiry: '', service: x.cat === 'Services' };
        d.products.push(p);
        if (opening > 0 && !p.service) d.moves.push({ date: today(), p: p.id, type: 'Opening', qty: opening, cost: 0, ref: 'Opening stock' });
      }
    },
    { action: 'Items uploaded', record: `${items.length} items` },
  );
  return { added: items.length, error: null };
}

// ---------- customer import ----------

export interface ImportRow {
  line: number;
  name: string;
  phone: string;
  born: number;
  city: string;
  error: string | null;
}

/** Parses CSV text with a header row: name, phone, birth year, city. Excel (.xlsx) is not supported yet. */
export function parseCustomerCsv(text: string): ImportRow[] {
  const rows = text
    .split(/\r?\n/)
    .map((r) => r.trim())
    .filter(Boolean);
  if (!rows.length) return [];
  const header = (rows[0] ?? '').toLowerCase().split(',').map((h) => h.trim());
  const col = (name: string) => header.indexOf(name);
  const iName = col('name');
  const iPhone = col('phone');
  const iBorn = col('birth year');
  const iCity = col('city');
  const body = iName >= 0 && iPhone >= 0 ? rows.slice(1) : rows;
  return body.map((r, i) => {
    const cells = r.split(',').map((c) => c.trim());
    const name = iName >= 0 ? (cells[iName] ?? '') : (cells[0] ?? '');
    const phone = iPhone >= 0 ? (cells[iPhone] ?? '') : (cells[1] ?? '');
    const born = Number(iBorn >= 0 ? cells[iBorn] : cells[2]) || 0;
    const city = (iCity >= 0 ? cells[iCity] : cells[3]) ?? '';
    const existing = state.customers.some((c) => digits(c.phone).slice(-10) === digits(phone).slice(-10) && digits(phone).length >= 10);
    let error: string | null = null;
    if (!name) error = 'Name is missing.';
    else if (digits(phone).length < 10) error = 'Phone needs 10 digits.';
    else if (existing) error = 'Phone already exists. Skipped.';
    return { line: i + 1, name, phone, born, city, error };
  });
}

export function importCustomers(rows: ImportRow[]): number {
  const ok = rows.filter((r) => !r.error);
  if (!ok.length) return 0;
  commit(
    (d) => {
      for (const r of ok) {
        d.customers.push({
          id: nid(d, 'c'),
          name: r.name,
          phone: r.phone,
          born: r.born,
          city: r.city,
          optIn: false,
          since: today(),
          note: 'Imported. Consent not yet recorded.',
        });
      }
    },
    { action: 'Customers imported', record: `${ok.length} rows` },
  );
  if (liveModule) {
    const added = state.customers.slice(-ok.length);
    toLive((m) => m.putMany('customers', added));
  }
  return ok.length;
}
