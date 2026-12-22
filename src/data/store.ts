// Frontend data layer. Everything the UI reads or changes goes through this file.
//
// TODAY: state lives in this browser (localStorage), so the demo runs with no backend.
// LATER: each exported action keeps its signature; its body is replaced by a call to the
// Cloud Function or Firestore write named in the Plan PDF (p.4). Bill numbers, stock moves,
// PIN checks and WhatsApp sends belong on the server (PDF p.4), so their demo versions here
// are UI simulations only and are labelled as such in the interface.

import { useSyncExternalStore } from 'react';
import { calc, discountOf, isLensProduct, nextBillNumber, stockAt } from '../lib/billing';
import { addDays, digits, today } from '../lib/format';
import { ROLE_IDS, seedState } from './seed';
import {
  MODULE_KEYS,
  type ApptStatus,
  type Cart,
  Category,
  Customer,
  DbState,
  Exam,
  Invoice,
  Level,
  LensOrder,
  Masters,
  ModuleKey,
  OrderStatus,
  Product,
  Role,
  Stage,
  User,
} from '../types';

const DB_KEY = 'optical-crm-demo-v1';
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

function load(): DbState {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DbState;
      if (parsed?.customers && parsed?.roles) return parsed;
    }
  } catch {
    /* fall through to fresh demo data */
  }
  return seedState(device(), 'This browser');
}

function persist(): void {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(state));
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
  if (audit) {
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

const nid = (draft: DbState, prefix: string) => prefix + ++draft.id;

// ---------- session and access ----------

export function session(): string | null {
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

export function logout(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
  // A new object identity tells useSyncExternalStore that the session changed.
  state = { ...state };
  listeners.forEach((fn) => fn());
}

/** Demo only: approves this browser. In the real app an admin approves it on the server. */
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

export function setDeviceApproved(deviceId: string, approved: boolean): void {
  commit(
    (d) => {
      const x = d.devices.find((y) => y.id === deviceId);
      if (x) x.approved = approved;
    },
    { action: approved ? 'Device approved' : 'Device access removed', record: state.devices.find((x) => x.id === deviceId)?.name ?? deviceId },
  );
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
  commit(
    (d) => {
      const e: Exam = { id: nid(d, 'e'), cust: custId, ...input };
      d.exams.push(e);
    },
    { action: 'Checkup saved', record: findName(custId) },
  );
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
  commit(
    (d) => {
      if (id) {
        const a = d.appts.find((x) => x.id === id);
        if (a) Object.assign(a, input);
      } else {
        d.appts.push({ id: nid(d, 'a'), status: 'Booked', ...input });
      }
    },
    { action: id ? 'Visit changed' : 'Visit booked', record: findName(input.cust) },
  );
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
  return { ok: true };
}

/**
 * Saves the bill. The GST choice is the last step (PDF p.3). One step: number, stock, payment,
 * and a lens order for each lens item if the lab box is ticked. Returns the new invoice id or an error.
 */
export function createInvoice(gst: boolean): { id: string } | { error: string } {
  const cart = state.cart;
  const check = checkCart(cart);
  if (!check.ok || !cart) return { error: check.message ?? 'Add an item first.' };
  const disc = discountOf(cart.lines, cart.disc, cart.dt);
  const t = calc(cart.lines, disc, gst, state.products);
  const amt = cart.pay === 'Full' ? t.total : Number(cart.adv);
  if (amt > t.total) return { error: `The advance is more than the bill total of ${t.total.toLocaleString('en-IN')}.` };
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
        pays: [{ date, amt, mode: c.mode }],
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

export function collectPayment(invoiceId: string, amt: number, mode: string): void {
  commit(
    (d) => {
      const i = d.invoices.find((x) => x.id === invoiceId);
      if (i) i.pays.push({ date: today(), amt, mode });
    },
    { action: 'Payment collected', record: state.invoices.find((x) => x.id === invoiceId)?.no ?? '' },
  );
}

/** Cancel with a reason. The bill is kept, stock returns, the bill leaves sales reports (PDF p.2–3). */
export function cancelInvoice(invoiceId: string, reason: string): void {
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
}

/** Queues a bill for WhatsApp. Nothing is sent in the demo. */
export function queueInvoiceMessage(invoiceId: string): void {
  commit(
    (d) => {
      const i = d.invoices.find((x) => x.id === invoiceId);
      if (i) d.msgs.push({ id: nid(d, 'm'), cust: i.cust, date: today(), type: 'Bill ' + i.no, status: 'Queued' });
    },
    { action: 'Bill queued for WhatsApp', record: state.invoices.find((x) => x.id === invoiceId)?.no ?? '' },
  );
}

// ---------- lens orders ----------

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
      if (x.status === 'Ready' && d.wa.ready && c?.optIn) {
        d.msgs.push({ id: nid(d, 'm'), cust: x.cust, date: today(), type: 'Order ready for pickup', status: 'Queued' });
      }
    },
    { action: 'Lens order moved', record: `${o.item}: ${next}` },
  );
  return next;
}

// ---------- inventory ----------

export interface ProductInput {
  name: string;
  sku: string;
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
  const dup = state.products.some((x) => x.id !== id && x.sku.toLowerCase() === input.sku.trim().toLowerCase());
  if (dup) return 'This SKU is already used.';
  if (!input.name.trim()) return 'Enter an item name.';
  const service = input.cat === 'Services';
  commit(
    (d) => {
      const data = {
        name: input.name.trim(),
        sku: input.sku.trim(),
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
        const p: Product = { id: nid(d, 'p'), ...data };
        d.products.push(p);
        if (input.opening > 0 && !service) {
          d.moves.push({ date: today(), p: p.id, type: 'Opening', qty: input.opening, cost: input.cost, ref: 'Opening stock' });
        }
      }
    },
    { action: id ? 'Item edited' : 'Item added', record: input.name.trim() },
  );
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
export function addStock(productId: string, input: StockInput): string | null {
  const p = state.products.find((x) => x.id === productId);
  if (!p) return 'Item not found.';
  const have = stockAt(state.moves)[productId] ?? 0;
  if (input.type === 'Damage' && input.qty > have) return `Only ${have} in stock.`;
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
  commit(
    (d) => {
      d.suppliers.push({ id: nid(d, 's'), name: input.name.trim(), items: input.items, phone: input.phone });
    },
    { action: 'Supplier added', record: input.name.trim() },
  );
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
}

export function saveExpense(input: ExpenseInput): string | null {
  if (!(input.amt > 0)) return 'Enter an amount above zero.';
  commit(
    (d) => {
      d.expenses.push({ id: nid(d, 'x'), ...input });
    },
    { action: 'Expense saved', record: input.cat },
  );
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
}

// ---------- WhatsApp ----------

export function queueReminder(custId: string, status: 'Sent' | 'Queued' = 'Sent'): void {
  commit((d) => {
    d.msgs.push({ id: nid(d, 'm'), cust: custId, date: today(), type: 'Checkup reminder', status });
  });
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
}

export function optOut(custId: string, optIn: boolean): void {
  commit((d) => {
    const c = d.customers.find((x) => x.id === custId);
    if (c) c.optIn = optIn;
  });
}

// ---------- settings and masters ----------

export function saveCompany(input: Omit<DbState['company'], 'logo' | 'gstPrefix' | 'billPrefix' | 'gstin' | 'terms'>): void {
  commit((d) => Object.assign(d.company, input), { action: 'Company details saved', record: input.name });
}

export function saveCompanyLogo(dataUrl: string): void {
  commit((d) => (d.company.logo = dataUrl), { action: 'Logo changed', record: 'Company' });
}

export function saveBilling(input: { gstin: string; gstPrefix: string; billPrefix: string; terms: string }): string | null {
  const g = input.gstin.trim().toUpperCase();
  if (g && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(g)) return 'This GSTIN is not in the right format. It has 15 characters.';
  if (!input.gstPrefix || !input.billPrefix) return 'Enter both bill prefixes.';
  if (input.gstPrefix === input.billPrefix) return 'Use two different prefixes.';
  commit((d) => Object.assign(d.company, { ...input, gstin: g }), { action: 'Billing settings saved', record: 'GST and billing' });
  return null;
}

export function saveWa(input: { months: number; time: string; phoneId: string; template: string; text: string; ready: boolean }): void {
  commit((d) => Object.assign(d.wa, input), { action: 'WhatsApp settings saved', record: 'WhatsApp' });
}

export function addMaster(key: keyof Omit<Masters, 'categories'>, name: string): string | null {
  const n = name.trim();
  if (!n) return 'Enter a name.';
  if (state.masters[key].some((x) => x.toLowerCase() === n.toLowerCase())) return 'This name is already in the list.';
  commit((d) => d.masters[key].push(n), { action: 'List item added', record: n });
  return null;
}

export function removeMaster(key: keyof Omit<Masters, 'categories'>, index: number): string | null {
  if (state.masters[key].length < 2) return 'Keep at least one entry.';
  commit((d) => d.masters[key].splice(index, 1), { action: 'List item removed', record: key });
  return null;
}

// ---------- users and roles ----------

export interface UserInput {
  name: string;
  role: string;
  active: boolean;
  pin: string;
}

export function saveUser(input: UserInput, id?: string): string | null {
  const name = input.name.trim();
  if (!name) return 'Enter a name.';
  const activeAdmins = state.users.filter((x) => x.id !== id && x.active && x.role === ROLE_IDS.admin).length + (input.active && input.role === ROLE_IDS.admin ? 1 : 0);
  if (activeAdmins === 0) return 'Keep at least one active Admin.';
  if (state.users.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) return 'Another user has this name.';
  if (!id && !/^\d{4}$/.test(input.pin)) return 'The PIN must be exactly 4 digits.';
  if (id && input.pin && !/^\d{4}$/.test(input.pin)) return 'The PIN must be exactly 4 digits.';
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
      id = nid(d, 'r');
      const perms = Object.fromEntries(MODULE_KEYS.map((k) => [k, 0])) as Record<ModuleKey, Level>;
      perms.dashboard = 1;
      d.roles.push({ id, name: n, perms });
    },
    { action: 'Role added', record: n },
  );
  return { id };
}

export function setRolePerm(roleId: string, module: ModuleKey, level: Level): void {
  commit(
    (d) => {
      const r = d.roles.find((x) => x.id === roleId);
      if (r && r.id !== ROLE_IDS.admin) r.perms[module] = level;
    },
    { action: 'Access changed', record: `${state.roles.find((r) => r.id === roleId)?.name ?? ''}: ${module}` },
  );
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
  return ok.length;
}
