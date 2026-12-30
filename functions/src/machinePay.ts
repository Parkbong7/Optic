// Taking a payment on a card machine (Paytm or Pine Labs).
//
// The bill is saved only after the machine approves. The whole bill is kept in machinePays/{id} first, so
// the server can save it by itself if the browser closes or the internet drops after the customer paid.
// {id} is also the bill's ID (or the receipt's request ID), so one payment can never make two bills.
//
//   waiting   sent to the machine, no final answer yet
//   saved     paid, and the bill or receipt is saved
//   failed    the machine or its maker refused it; nothing was taken
//   stopped   staff said it was not paid; still checked for a day in case the money did come
//   check     money came but no bill could be saved: staff must decide (machineResolve)
//   refunded  a "check" payment that staff gave back
//
// open = shown to staff; watch = machineSweep still asks the maker about it.

import { Timestamp } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { requireAccess, type Caller } from './access.js';
import { COL, MACHINE_URLS, PAYTM_KEY, PINELABS_TOKEN, REGION, TIME_ZONE, db } from './config.js';
import { askStatus, cancelSale, httpPost, sendSale, type Link, type Machine, type Method, type PaidInfo, type Sale } from './machines.js';
import { audit } from './messages.js';
import { istParts } from './rules.js';
import { checkInvoice, saveInvoice, saveReceipt, type CreateInvoiceInput, type MachinePaid, type Pay, type ReceiptInput } from './sales.js';

const opts = { region: REGION, secrets: [PAYTM_KEY, PINELABS_TOKEN], enforceAppCheck: process.env.ENFORCE_APP_CHECK === 'true' };
const WATCH_MS = 24 * 3600_000;

type State = 'waiting' | 'saved' | 'failed' | 'stopped' | 'check' | 'refunded';

/** settings/cardMachine. Names match the app's CardMachineSettings. */
interface MachineSettings {
  on: boolean;
  test: boolean;
  /** Payment modes (from Masters) that go to the machine. */
  card: string;
  upi: string;
  paytmMid: string;
  pineMerchantId: string;
  machines: Machine[];
}

interface MachinePay {
  kind: 'bill' | 'receipt';
  input: Record<string, unknown>;
  uid: string;
  by: string;
  machine: Machine;
  merchant: string;
  test: boolean;
  mode: string;
  /** Mode names for card and UPI when it was sent. */
  modes: Record<Method, string>;
  method: Method;
  amt: number;
  sentAt: string;
  ref: string | null;
  paid: PaidInfo | null;
  status: State;
  open: boolean;
  watch: boolean;
  note: string;
  /** Bill number or receipt number, once saved. */
  no: string;
  createdAt: Timestamp;
}

export interface MachineView {
  id: string;
  kind: 'bill' | 'receipt';
  status: State;
  note: string;
  amt: number;
  mode: string;
  machine: string;
  provider: string;
  test: boolean;
  invoiceId: string;
  no: string;
  /** machineStop only: the maker could not confirm the cancel, so staff must look at the machine. */
  confirm?: boolean;
}

const refOf = (id: string) => db.collection(COL.machinePays).doc(id);

const view = (id: string, p: MachinePay): MachineView => ({
  id,
  kind: p.kind,
  status: p.status,
  note: p.note,
  amt: p.amt,
  mode: p.mode,
  machine: p.machine.name,
  provider: p.machine.provider,
  test: p.test,
  invoiceId: p.kind === 'bill' ? id : String(p.input.invoiceId ?? ''),
  no: p.no,
});

const secondsIst = (d = new Date()) => `${istParts(d).date} ${new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(11, 19)}`;

function linkOf(machine: Machine, merchant: string, test: boolean): Link {
  const secret = (machine.provider === 'paytm' ? PAYTM_KEY : PINELABS_TOKEN).value().trim();
  const maker = machine.provider === 'paytm' ? 'Paytm' : 'Pine Labs';
  if (!secret || secret === 'not-set-yet') throw new HttpsError('failed-precondition', `The ${maker} key is not set on the server yet. Contact your software provider.`);
  if (machine.provider === 'paytm' && Buffer.byteLength(secret) !== 16) throw new HttpsError('failed-precondition', 'The Paytm merchant key on the server is not 16 characters. Contact your software provider.');
  const bad = !merchant || !machine.code || (machine.provider === 'pinelabs' && ![merchant, machine.code, machine.store].every((v) => /^\d+$/.test(String(v ?? ''))));
  if (bad) throw new HttpsError('failed-precondition', `Check the ${maker} details in Settings, Card machine.`);
  return { machine, merchant, secret, baseUrl: MACHINE_URLS[machine.provider][test ? 'test' : 'live'].value().replace(/\/$/, '') };
}

const saleOf = (id: string, p: MachinePay): Sale => ({ id, paise: Math.round(p.amt * 100), method: p.method, sentAt: p.sentAt, ref: p.ref });

const moduleOf = (kind: unknown) => (kind === 'receipt' ? 'invoices' : 'billing');

const idOf = (v: unknown): string => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9]{12,32}$/.test(v)) throw new HttpsError('invalid-argument', 'Missing request ID. Reload the page.');
  return v;
};

/** The payment asked about, once the caller's role is known to allow it. */
async function load(req: CallableRequest): Promise<{ id: string; p: MachinePay; caller: Caller }> {
  const id = idOf(req.data?.id);
  if (!req.auth) throw new HttpsError('unauthenticated', 'Please sign in again.');
  const p = (await refOf(id).get()).data() as MachinePay | undefined;
  const caller = await requireAccess(req, moduleOf(p?.kind), 2);
  if (!p) throw new HttpsError('not-found', 'Payment not found.');
  return { id, p, caller };
}

export const machineStart = onCall(opts, async (req): Promise<MachineView> => {
  const kind = req.data?.kind === 'receipt' ? 'receipt' : 'bill';
  const caller = await requireAccess(req, moduleOf(kind), 2);
  const id = idOf(req.data?.id);
  const ref = refOf(id);
  const input: Record<string, unknown> = { ...((req.data?.input ?? {}) as Record<string, unknown>), requestId: id };

  const before = (await ref.get()).data() as MachinePay | undefined;
  if (before) return view(id, before);

  const cfg = (await db.collection(COL.settings).doc('cardMachine').get()).data() as MachineSettings | undefined;
  const machine = cfg?.on ? cfg.machines?.find((m) => m.id === req.data?.machine) : undefined;
  if (!cfg || !machine) throw new HttpsError('failed-precondition', 'This card machine is not set up or is switched off. See Settings, Card machine.');
  const merchant = String((machine.provider === 'paytm' ? cfg.paytmMid : cfg.pineMerchantId) ?? '').trim();
  const link = linkOf(machine, merchant, cfg.test === true);

  // The bill is checked fully (stock, discount, amounts) before the customer is asked for money.
  let pays: Pay[];
  if (kind === 'bill') pays = await checkInvoice(caller, input as Partial<CreateInvoiceInput>);
  else {
    await saveReceipt(caller, input as ReceiptInput, null, true);
    pays = [{ date: '', amt: Math.round(Number(input.amt) * 100) / 100, mode: String(input.mode).trim() }];
  }
  // `received`: the mode of a part already paid with the shop's UPI QR code. It is saved, but not asked for again.
  const mine = pays.filter((p) => p.mode !== input.received && (p.mode === cfg.card || p.mode === cfg.upi));
  if (mine.length !== 1) throw new HttpsError('invalid-argument', 'Only one part of the payment can go to the card machine.');
  const part = mine[0]!;

  const doc: MachinePay = {
    kind,
    input: JSON.parse(JSON.stringify(input)) as Record<string, unknown>,
    uid: caller.uid,
    by: caller.name,
    machine: { id: machine.id, name: machine.name, provider: machine.provider, code: machine.code, store: machine.store ?? '' },
    merchant,
    test: cfg.test === true,
    mode: part.mode,
    modes: { card: cfg.card, upi: cfg.upi },
    method: part.mode === cfg.upi ? 'upi' : 'card',
    amt: part.amt,
    sentAt: secondsIst(),
    ref: null,
    paid: null,
    status: 'waiting',
    open: true,
    watch: true,
    note: '',
    no: '',
    createdAt: Timestamp.now(),
  };
  // Written before anything is sent. `create` lets only one of two identical taps through.
  try {
    await ref.create(doc);
  } catch (e) {
    const other = (await ref.get()).data() as MachinePay | undefined;
    if (other) return view(id, other);
    throw e;
  }

  const sent = await sendSale(link, saleOf(id, doc), httpPost);
  let patch: Partial<MachinePay>;
  if (sent.state === 'sent') patch = { ref: sent.ref };
  else if (sent.state === 'refused') patch = { status: 'failed', open: false, watch: false, note: sent.note };
  else {
    logger.warn('Card machine: no clear answer to the request', { id, note: sent.note });
    patch = { note: 'No clear answer from the machine service. Look at the machine before doing anything else.' };
  }
  await ref.update(patch);
  return view(id, { ...doc, ...patch });
});

/** Asks the maker, and saves the bill or receipt once the payment is approved. Safe to call at any time, any number of times. */
async function settle(id: string, p: MachinePay): Promise<MachinePay> {
  if (!p.watch) return p;
  const age = Date.now() - p.createdAt.toMillis();
  const put = async (patch: Partial<MachinePay>): Promise<MachinePay> => {
    // Two callers (the screen and machineSweep) can arrive together: a finished payment is never reopened.
    return db.runTransaction(async (tx) => {
      const now = (await tx.get(refOf(id))).data() as MachinePay;
      if (!now.watch) return now;
      tx.update(refOf(id), patch);
      return { ...now, ...patch };
    });
  };
  const r = p.paid
    ? ({ state: 'paid', info: p.paid } as const)
    : await askStatus(linkOf(p.machine, p.merchant, p.test), saleOf(id, p), secondsIst(), httpPost);

  if (r.state === 'failed') return put({ status: p.status === 'stopped' ? 'stopped' : 'failed', open: false, watch: false, note: r.note });
  if (r.state === 'waiting') {
    if (age > WATCH_MS) return put({ status: 'stopped', open: false, watch: false, note: 'No answer from the machine for a day. Check the settlement report.' });
    return p;
  }

  const paid = r.info;
  const wrong = paid.paise !== null && paid.paise !== Math.round(p.amt * 100);
  if (wrong) return put({ paid, status: 'check', open: true, watch: false, note: `The machine took ${paid.paise! / 100}, not ${p.amt}.` });

  // Stopped by staff, then the money came. If they saved this same bill by hand it is covered; otherwise staff decide.
  if (p.status === 'stopped') {
    const no = await savedByHand(id, p);
    if (no) return put({ paid, status: 'saved', open: false, watch: false, no });
    return put({ paid, status: 'check', open: true, watch: false, note: 'This was stopped, but the customer did pay on the machine.' });
  }
  try {
    const no = await finish(id, { ...p, paid });
    return put({ paid, status: 'saved', open: false, watch: false, note: '', no });
  } catch (e) {
    // A clear refusal (stock sold meanwhile, bill cancelled) needs a person. Anything else is tried again.
    if (!(e instanceof HttpsError)) {
      logger.error('Card machine: paid, but the bill is not saved yet', { id, error: String(e) });
      return put({ paid, note: 'Paid. Saving the bill…' });
    }
    return put({ paid, status: 'check', open: true, watch: false, note: e.message });
  }
}

async function savedByHand(id: string, p: MachinePay): Promise<string | null> {
  const inv = (await db.collection(COL.invoices).doc(p.kind === 'bill' ? id : String(p.input.invoiceId)).get()).data();
  if (!inv) return null;
  if (p.kind === 'bill') return String(inv.no);
  const pay = ((inv.pays ?? []) as { rid?: string; no?: string }[]).find((x) => x.rid === id);
  return pay ? String(pay.no) : null;
}

/** Saves the bill or receipt with the machine's payment on it. Returns its number. */
async function finish(id: string, p: MachinePay): Promise<string> {
  const who = { uid: p.uid, name: p.by };
  const m: MachinePaid = {
    mode: p.mode,
    saveAs: (p.paid?.method && p.modes[p.paid.method]) || p.mode,
    amt: p.amt,
    via: p.machine.provider === 'paytm' ? 'Paytm' : 'Pine Labs',
    rrn: p.paid?.rrn ?? '',
    auth: p.paid?.auth ?? '',
  };
  const input = { ...p.input, requestId: id };
  if (p.kind === 'bill') return (await saveInvoice(who, input as Partial<CreateInvoiceInput>, m)).no;
  return (await saveReceipt(who, input as ReceiptInput, m)).receipt;
}

export const machineStatus = onCall(opts, async (req): Promise<MachineView> => {
  const { id, p } = await load(req);
  return view(id, await settle(id, p));
});

/**
 * Staff stop waiting. Pine Labs can take the request off the machine and confirm it. Paytm cannot, so the
 * answer is `confirm`: staff look at the machine, then call again with confirmed = true.
 */
export const machineStop = onCall(opts, async (req): Promise<MachineView> => {
  const { id, p, caller } = await load(req);
  const now = await settle(id, p);
  if (now.status !== 'waiting') return view(id, now);
  if (now.paid) return view(id, now);
  const off = await cancelSale(linkOf(now.machine, now.merchant, now.test), saleOf(id, now), httpPost);
  if (!off && req.data?.confirmed !== true) return { ...view(id, now), confirm: true };
  const patch = { status: 'stopped' as const, open: false, note: off ? 'Cancelled on the machine.' : `${caller.name} confirmed it was not paid.` };
  const after = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(refOf(id))).data() as MachinePay;
    if (cur.status !== 'waiting' || cur.paid) return cur;
    tx.update(refOf(id), patch);
    return { ...cur, ...patch };
  });
  if (after.status === 'stopped') await audit(caller.name, 'Card machine payment stopped', `${now.machine.name}: ${now.amt}`);
  return view(id, after);
});

/** A payment that came without a bill: save the bill now, or record that the money was given back. */
export const machineResolve = onCall(opts, async (req): Promise<MachineView> => {
  const { id, p, caller } = await load(req);
  if (p.status !== 'check') return view(id, p);
  if (req.data?.action === 'refunded') {
    const patch = { status: 'refunded' as const, open: false, note: `Refund recorded by ${caller.name}.` };
    await refOf(id).update(patch);
    await audit(caller.name, 'Card machine payment refunded', `${p.machine.name}: ${p.amt}`);
    return view(id, { ...p, ...patch });
  }
  if (p.paid?.paise != null && p.paid.paise !== Math.round(p.amt * 100)) throw new HttpsError('failed-precondition', 'The machine took a different amount. Refund it on the machine, then take the payment again.');
  const no = await finish(id, p);
  const patch = { status: 'saved' as const, open: false, note: '', no };
  await refOf(id).update(patch);
  return view(id, { ...p, ...patch });
});

/** Finishes payments whose screen was closed. Does nothing in a shop with no card machine. */
export const machineSweep = onSchedule({ schedule: '*/5 * * * *', timeZone: TIME_ZONE, region: REGION, secrets: [PAYTM_KEY, PINELABS_TOKEN], retryCount: 0 }, async () => {
  const snap = await db.collection(COL.machinePays).where('watch', '==', true).limit(100).get();
  for (const d of snap.docs) {
    try {
      await settle(d.id, d.data() as MachinePay);
    } catch (e) {
      logger.error('Card machine: check failed', { id: d.id, error: String(e) });
    }
  }
});
