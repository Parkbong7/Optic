// Bills (PDF p.3, "Billing and the GST popup"): the server gives the next number, reduces stock and
// records the payment in one step; a lens in the bill creates a lens order for the lab. A saved
// bill is never deleted, only cancelled with a reason, and its stock comes back.

import { FieldValue, Timestamp, type DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireAccess, type Caller } from './access.js';
import { BRANCH, COL, REGION, db } from './config.js';
import { audit } from './messages.js';
import { billSeries, calc, discountOf, isLensProduct, r2, splitPays, type CartLine, type ProductRow } from './billing.js';
import { istParts } from './rules.js';

const opts = { region: REGION, enforceAppCheck: process.env.ENFORCE_APP_CHECK === 'true' };

export interface Pay {
  date: string;
  amt: number;
  mode: string;
  /** Taken on a card machine: which one, and the bank's numbers, for matching with the settlement report. */
  via?: string;
  rrn?: string;
  auth?: string;
}

/** A payment the card machine approved, to be saved with the bill or receipt it was for. */
export interface MachinePaid {
  /** The mode chosen on the screen, and the mode to save (the customer may have paid by UPI instead of card). */
  mode: string;
  saveAs: string;
  amt: number;
  via: string;
  rrn: string;
  auth: string;
}

/** Marks the machine's part of the payment. Refuses if the amount is no longer what the machine took. */
function withMachine(pays: Pay[], m: MachinePaid): Pay[] {
  const i = pays.findIndex((p) => p.mode === m.mode && p.amt === m.amt);
  if (i < 0) throw new HttpsError('failed-precondition', `The bill amount changed after ${m.amt} was paid on the machine.`);
  return pays.map((p, k) => (k === i ? { ...p, mode: m.saveAs, via: m.via, rrn: m.rrn, auth: m.auth } : p));
}

/** A client-made random ID: the same request sent twice (a retry after a dropped connection) saves once. */
export const requestId = (v: unknown): string => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{12,40}$/.test(v)) throw new HttpsError('invalid-argument', 'Missing request ID. Reload the page.');
  return v;
};

const money = (v: unknown, what: string): number => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1e8) throw new HttpsError('invalid-argument', `Check the ${what}.`);
  return r2(n);
};

const mode = (v: unknown): string => {
  if (typeof v !== 'string' || !v.trim() || v.length > 40) throw new HttpsError('invalid-argument', 'Choose a payment mode.');
  return v.trim();
};

function cartLines(v: unknown): CartLine[] {
  if (!Array.isArray(v) || !v.length) throw new HttpsError('invalid-argument', 'Add an item first.');
  if (v.length > 100) throw new HttpsError('invalid-argument', 'A bill can have at most 100 lines.');
  const seen = new Set<string>();
  return v.map((l: { p?: unknown; qty?: unknown; price?: unknown }) => {
    const qty = Number(l?.qty);
    if (typeof l?.p !== 'string' || !l.p || seen.has(l.p)) throw new HttpsError('invalid-argument', 'The bill has an unknown or repeated item.');
    if (!Number.isInteger(qty) || qty < 1 || qty > 999) throw new HttpsError('invalid-argument', 'Each quantity must be 1 to 999.');
    seen.add(l.p);
    return { p: l.p, qty, price: money(l.price, 'item price') };
  });
}

export interface CreateInvoiceInput {
  requestId: string;
  cust: string;
  lines: CartLine[];
  disc: string;
  dt: string;
  gst: boolean;
  pay: 'Full' | 'Advance';
  adv: string;
  mode: string;
  /** Split payment: the second mode and its amount. `mode` takes the rest. */
  mode2?: string | null;
  amt2?: string | null;
  lab: boolean;
  due: string;
}

export const createInvoice = onCall(opts, async (req): Promise<{ id: string; no: string }> => {
  const caller = await requireAccess(req, 'billing', 2);
  const { id, no } = await saveInvoice(caller, (req.data ?? {}) as Partial<CreateInvoiceInput>);
  return { id, no };
});

type Who = Pick<Caller, 'uid' | 'name'>;

/** Checks a bill completely without saving it. Returns the payments it would record. */
export const checkInvoice = async (caller: Who, d: Partial<CreateInvoiceInput>): Promise<Pay[]> => (await saveInvoice(caller, d, null, true)).pays;

export async function saveInvoice(caller: Who, d: Partial<CreateInvoiceInput>, machine: MachinePaid | null = null, checkOnly = false): Promise<{ id: string; no: string; pays: Pay[] }> {
  const id = requestId(d.requestId);
  const lines = cartLines(d.lines);
  const gst = d.gst === true;
  const cust = typeof d.cust === 'string' ? d.cust : '';
  const payMode = mode(d.mode);
  const payMode2 = d.mode2 ? mode(d.mode2) : null;
  const advance = d.pay === 'Advance';
  if (advance && !cust) throw new HttpsError('invalid-argument', 'Choose a customer, so the balance can be collected later.');
  const date = istParts(new Date()).date;
  const due = typeof d.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.due) ? d.due : date;

  const invRef = db.collection(COL.invoices).doc(id);
  const productRefs = lines.map((l) => db.collection(COL.products).doc(l.p));
  // The lab for new lens orders: the first supplier by name, as in the demo.
  const lab = String((await db.collection(COL.suppliers).orderBy('name').limit(1).get()).docs[0]?.get('name') ?? '');

  const result = await db.runTransaction(async (tx) => {
    const existing = await tx.get(invRef);
    if (existing.exists) return { id, no: String(existing.get('no')), pays: (existing.get('pays') ?? []) as Pay[] };

    const [company, custDoc, ...pdocs] = await Promise.all([
      tx.get(db.collection(COL.settings).doc('company')),
      cust ? tx.get(db.collection(COL.customers).doc(cust)) : Promise.resolve(null),
      ...productRefs.map((r) => tx.get(r)),
    ]);
    if (cust && !custDoc?.exists) throw new HttpsError('not-found', 'Customer not found.');

    const products: (ProductRow & { qty: number })[] = pdocs.map((p, i) => {
      if (!p.exists) throw new HttpsError('not-found', `An item on the bill no longer exists (line ${i + 1}).`);
      const x = p.data() ?? {};
      return {
        id: p.id,
        name: String(x.name ?? ''),
        sku: String(x.sku ?? ''),
        cat: String(x.cat ?? ''),
        hsn: String(x.hsn ?? ''),
        cost: Number(x.cost ?? 0),
        gst: Number(x.gst ?? 0),
        service: x.service === true,
        qty: Number(x.qty ?? 0),
      };
    });
    for (const l of lines) {
      const p = products.find((x) => x.id === l.p);
      if (p && !p.service && l.qty > p.qty) throw new HttpsError('failed-precondition', `Only ${p.qty} of ${p.name} in stock.`);
    }

    const gross = lines.reduce((t, l) => t + l.qty * l.price, 0);
    const disc = discountOf(lines, d.disc ?? '', d.dt ?? '₹');
    if (disc > gross) throw new HttpsError('invalid-argument', 'The discount is more than the bill.');
    const t = calc(lines, disc, gst, products);
    const amt = advance ? money(d.adv, 'advance') : t.total;
    if (advance && !(amt > 0)) throw new HttpsError('invalid-argument', 'Enter the advance amount first.');
    if (amt > t.total) throw new HttpsError('invalid-argument', `The advance is more than the bill total of ${t.total}.`);

    const split: Pay[] | string = amt > 0 || payMode2 ? splitPays(date, amt, payMode, payMode2, d.amt2) : [];
    if (typeof split === 'string') throw new HttpsError('invalid-argument', split);
    if (checkOnly) return { id, no: '', pays: split };
    const pays = machine ? withMachine(split, machine) : split;

    const prefix = String(company.get(gst ? 'gstPrefix' : 'billPrefix') ?? (gst ? 'INV' : 'BIL'));
    const series = billSeries(prefix, date);
    const counterRef = db.collection(COL.counters).doc(series.key);
    const counter = await tx.get(counterRef);
    const n = Number(counter.get('n') ?? 0) + 1;
    const no = series.format(n);
    const now = Timestamp.now();

    tx.set(counterRef, { n, prefix, updatedAt: now });
    tx.create(invRef, {
      no,
      date,
      cust,
      gst,
      by: caller.name,
      byUid: caller.uid,
      ...t,
      pays,
      payDates: [...new Set(pays.map((p) => p.date))],
      cancelled: false,
      createdAt: now,
      branchId: BRANCH,
    });
    for (const l of t.lines) {
      const p = products.find((x) => x.id === l.p);
      if (!p || p.service) continue;
      tx.create(db.collection(COL.stockMoves).doc(), { date, p: l.p, type: 'Sale', qty: -l.qty, cost: p.cost, ref: no, invoice: id, at: now, by: caller.name, branchId: BRANCH });
      tx.update(db.collection(COL.products).doc(l.p), { qty: FieldValue.increment(-l.qty) });
    }
    if (cust && d.lab === true) {
      for (const l of t.lines) {
        if (!isLensProduct(products.find((x) => x.id === l.p))) continue;
        for (let k = 0; k < l.qty; k++) {
          tx.create(db.collection(COL.lensOrders).doc(), { cust, item: l.name, status: 'Ordered', date, due, lab, inv: no, invoiceId: id, createdAt: now, branchId: BRANCH });
        }
      }
    }
    return { id, no, pays };
  });
  if (!checkOnly) await audit(caller.name, gst ? 'Bill saved (with GST)' : 'Bill saved (without GST)', result.no);
  return result;
}

export const balanceOf = (total: number, pays: Pay[]) => r2(total - pays.reduce((t, p) => t + p.amt, 0));

/** Receipt numbers for balance payments: their own series, like RCP/2026-27/0001. */
export const RECEIPT_PREFIX = 'RCP';

/** A balance payment as stored in the bill's pays list. `no` is its receipt number. */
export interface ReceiptPay extends Pay {
  no: string;
  rid: string;
  by: string;
  /** Balance on the bill just before this payment. */
  before: number;
}

/**
 * Balance collection on a bill paid in part (advance). Each payment gets its own receipt with its own
 * number and today's date, so it counts in today's money received; the bill itself keeps its own date.
 * The same requestId sent twice saves one receipt.
 */
export const collectPayment = onCall(opts, async (req): Promise<{ balance: number; receipt: string; created: boolean }> => {
  const caller = await requireAccess(req, 'invoices', 2);
  return saveReceipt(caller, (req.data ?? {}) as ReceiptInput);
});

export interface ReceiptInput {
  invoiceId?: unknown;
  requestId?: unknown;
  amt?: unknown;
  mode?: unknown;
}

export async function saveReceipt(caller: Who, d: ReceiptInput, machine: MachinePaid | null = null, checkOnly = false): Promise<{ balance: number; receipt: string; created: boolean }> {
  const ref = invoiceRef(d.invoiceId);
  // Older app versions send no request ID: they still work, without the double-tap guard.
  const rid = d.requestId == null ? db.collection(COL.invoices).doc().id : requestId(d.requestId);
  const amt = money(d.amt, 'amount');
  if (!(amt > 0)) throw new HttpsError('invalid-argument', 'Enter an amount above zero.');
  const payMode = mode(d.mode);
  const date = istParts(new Date()).date;
  const series = billSeries(RECEIPT_PREFIX, date);
  const counterRef = db.collection(COL.counters).doc(series.key);
  const r = await db.runTransaction(async (tx) => {
    const inv = (await tx.get(ref)).data();
    if (!inv) throw new HttpsError('not-found', 'Bill not found.');
    const pays = (inv.pays ?? []) as (Pay & Partial<ReceiptPay>)[];
    const same = pays.find((p) => p.rid === rid);
    if (same) return { bill: String(inv.no), receipt: String(same.no), balance: balanceOf(Number(inv.total), pays), created: false };
    if (inv.cancelled) throw new HttpsError('failed-precondition', 'This bill is cancelled.');
    const left = balanceOf(Number(inv.total), pays);
    if (amt > left) throw new HttpsError('invalid-argument', `Only ${left} is due on this bill.`);
    if (checkOnly) return { bill: '', receipt: '', balance: left, created: false };
    const n = Number((await tx.get(counterRef)).get('n') ?? 0) + 1;
    const receipt = series.format(n);
    const [paid] = machine ? withMachine([{ date, amt, mode: payMode }], machine) : [{ date, amt, mode: payMode }];
    const pay: ReceiptPay = { ...paid!, no: receipt, rid, by: caller.name, before: left };
    tx.set(counterRef, { n, prefix: RECEIPT_PREFIX, updatedAt: Timestamp.now() });
    tx.update(ref, { pays: [...pays, pay], payDates: FieldValue.arrayUnion(date) });
    return { bill: String(inv.no), receipt, balance: r2(left - amt), created: true };
  });
  if (r.created) await audit(caller.name, 'Payment collected', `${r.receipt} for ${r.bill}: ${amt}`);
  return { balance: r.balance, receipt: r.receipt, created: r.created };
}

/** Cancel with a reason. The bill stays, leaves the sales figures, and its stock returns. */
export const cancelInvoice = onCall(opts, async (req): Promise<{ ok: true }> => {
  const caller = await requireAccess(req, 'invoices', 2);
  const ref = invoiceRef(req.data?.invoiceId);
  const why = typeof req.data?.reason === 'string' ? req.data.reason.trim().slice(0, 200) : '';
  if (!why) throw new HttpsError('invalid-argument', 'Enter the reason for cancelling.');
  const date = istParts(new Date()).date;
  const no = await db.runTransaction(async (tx) => {
    const inv = (await tx.get(ref)).data();
    if (!inv) throw new HttpsError('not-found', 'Bill not found.');
    if (inv.cancelled) throw new HttpsError('failed-precondition', 'This bill is already cancelled.');
    const lines = (inv.lines ?? []) as { p: string; qty: number; cost: number }[];
    const pdocs = await Promise.all(lines.map((l) => tx.get(db.collection(COL.products).doc(l.p))));
    const now = Timestamp.now();
    tx.update(ref, { cancelled: true, why, cancelledAt: now, cancelledBy: caller.name });
    lines.forEach((l, i) => {
      const p = pdocs[i];
      if (!p?.exists || p.get('service') === true) return;
      tx.create(db.collection(COL.stockMoves).doc(), { date, p: l.p, type: 'Return', qty: l.qty, cost: l.cost, ref: String(inv.no), invoice: ref.id, at: now, by: caller.name, branchId: BRANCH });
      tx.update(p.ref, { qty: FieldValue.increment(l.qty) });
    });
    return String(inv.no);
  });
  await audit(caller.name, 'Bill cancelled', `${no}: ${why}`);
  return { ok: true };
});

function invoiceRef(v: unknown): DocumentReference {
  if (typeof v !== 'string' || !v || v.length > 60) throw new HttpsError('invalid-argument', 'Bill not found.');
  return db.collection(COL.invoices).doc(v);
}

const text = (v: unknown, missing: string): string => {
  if (typeof v !== 'string' || !v.trim() || v.length > 200) throw new HttpsError('invalid-argument', missing);
  return v.trim();
};

/** A lens order made by hand, not from a bill. It starts in "Ordered". */
export const createLensOrder = onCall(opts, async (req): Promise<{ id: string }> => {
  const caller = await requireAccess(req, 'orders', 2);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const id = requestId(d.requestId);
  const cust = text(d.cust, 'Choose a customer.');
  const item = text(d.item, 'Enter the lens details.');
  const lab = text(d.lab, 'Enter the lab.');
  const due = text(d.due, 'Enter the delivery date.');
  const date = istParts(new Date()).date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || due < date) throw new HttpsError('invalid-argument', 'The delivery date cannot be in the past.');
  if (cust.includes('/') || !(await db.collection(COL.customers).doc(cust).get()).exists) throw new HttpsError('not-found', 'Customer not found.');

  const ref = db.collection(COL.lensOrders).doc(id);
  const created = await db.runTransaction(async (tx) => {
    if ((await tx.get(ref)).exists) return false;
    tx.create(ref, { cust, item, lab, due, status: 'Ordered', date, inv: '', createdAt: Timestamp.now(), branchId: BRANCH });
    return true;
  });
  if (created) await audit(caller.name, 'Lens order created', item);
  return { id };
});
