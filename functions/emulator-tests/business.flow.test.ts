// End-to-end checks of phases 2 to 4 on the emulators: a checkup sets the next checkup date,
// stock comes in, a bill takes stock, numbers itself and makes a lens order, a balance is
// collected, a cancelled bill returns its stock, and daily totals add up.
// Run with `npm run test:flow`.

import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { addDoc, collection, connectFirestoreEmulator, deleteDoc, doc, getDoc, getDocs, getFirestore, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const PROJECT = 'demo-optics-flow';
const device = 'c'.repeat(32);
let app: FirebaseApp;
const fs = () => getFirestore(app);
const fn = <O = any>(name: string) => (data: unknown) => httpsCallable<unknown, O>(getFunctions(app, 'asia-south1'), name)(data).then((r) => r.data);
const errCode = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string }) => e.code);
const rid = () => Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
const todayIst = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

async function waitFor<T>(read: () => Promise<T>, ok: (v: T) => boolean, ms = 15000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await read();
    if (ok(v) || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 300));
  }
}

beforeAll(async () => {
  await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
  app = initializeApp({ apiKey: 'fake-key', projectId: PROJECT, authDomain: `${PROJECT}.firebaseapp.com` }, 'business');
  connectAuthEmulator(getAuth(app), 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(fs(), '127.0.0.1', 8080);
  connectFunctionsEmulator(getFunctions(app, 'asia-south1'), '127.0.0.1', 5001);
  await fn('setupShop')({ setupCode: 'emulator-setup', deviceId: device, shopName: 'Clear View', adminName: 'Meera', email: 'meera@example.com', password: 'meera-pass-1', pin: '2468' });
  await signInWithEmailAndPassword(getAuth(app), 'meera@example.com', 'meera-pass-1');
  await fn('unlock')({ deviceId: device, pin: '2468' });
  await setDoc(doc(fs(), 'settings/company'), { name: 'Clear View', gstPrefix: 'INV', billPrefix: 'BIL' }, { merge: true });
  await setDoc(doc(fs(), 'settings/whatsapp'), { months: 6 }, { merge: true });
  await setDoc(doc(fs(), 'suppliers/s1'), { name: 'Vision Lab', items: 'Lenses', phone: '' });
});

afterAll(async () => {
  if (app) await deleteApp(app);
});

describe('customers and checkups (phase 2)', () => {
  it('a saved checkup sets the next checkup six months later, and the WhatsApp phone', async () => {
    await setDoc(doc(fs(), 'customers/c1'), { name: 'Asha Rao', phone: '+91 98765 43210', born: 1988, city: 'Chennai', optIn: true, since: '2026-01-01', note: '', branchId: 'main' });
    await setDoc(doc(fs(), 'eyeExams/e1'), { cust: 'c1', date: '2026-07-08', R: { sph: -1 }, L: { sph: -1.25 } });
    const c = await waitFor(() => getDoc(doc(fs(), 'customers/c1')), (d) => !!d.get('nextCheckup') && !!d.get('waPhone'));
    expect(c.get('lastCheckup')).toBe('2026-07-08');
    expect(c.get('nextCheckup')).toBe('2027-01-08');
    expect(c.get('waPhone')).toBe('919876543210');
  });

  it('gives old checkups their time of saving once, and leaves newer ones alone', async () => {
    const { stampOldExams } = await import('../src/jobs.js');
    const kept = new Date('2026-07-09T10:00:00Z');
    await setDoc(doc(fs(), 'eyeExams/e0'), { cust: 'c1', date: '2026-07-08', R: { sph: -2 }, L: { sph: -2 } });
    await setDoc(doc(fs(), 'eyeExams/e2'), { cust: 'c1', date: '2026-07-08', R: { sph: -2 }, L: { sph: -2 }, createdAt: kept });
    expect(await stampOldExams()).toBe(2);
    const at = async (id: string) => (await getDoc(doc(fs(), `eyeExams/${id}`))).get('createdAt').toMillis() as number;
    expect(await at('e1')).toBeLessThan(await at('e0')); // e1 was saved first
    expect(await at('e2')).toBe(kept.getTime());
    expect(await stampOldExams()).toBe(0);
  });

  it('works the next checkup out again when a checkup is corrected or deleted', async () => {
    const dates = async (want: string | undefined) => {
      const d = await waitFor(() => getDoc(doc(fs(), 'customers/x1')), (v) => v.get('lastCheckup') === want);
      return [d.get('lastCheckup'), d.get('nextCheckup')];
    };
    await setDoc(doc(fs(), 'customers/x1'), { name: 'Xavier', phone: '+91 98765 43277', optIn: true, branchId: 'main' });
    await setDoc(doc(fs(), 'eyeExams/x1a'), { cust: 'x1', date: '2026-02-10', R: { sph: -1 }, L: { sph: -1 } });
    await setDoc(doc(fs(), 'eyeExams/x1b'), { cust: 'x1', date: '2026-08-10', R: { sph: -1 }, L: { sph: -1 } });
    expect(await dates('2026-08-10')).toEqual(['2026-08-10', '2027-02-10']);
    await updateDoc(doc(fs(), 'eyeExams/x1b'), { date: '2026-07-10' });
    expect(await dates('2026-07-10')).toEqual(['2026-07-10', '2027-01-10']);
    await deleteDoc(doc(fs(), 'eyeExams/x1b'));
    expect(await dates('2026-02-10')).toEqual(['2026-02-10', '2026-08-10']);
    await deleteDoc(doc(fs(), 'eyeExams/x1a'));
    expect(await dates(undefined)).toEqual([undefined, undefined]);
  });
});

describe('stock and bills (phase 3)', () => {
  it('stock comes in only through the server, which keeps the quantity', async () => {
    await setDoc(doc(fs(), 'products/frame'), { sku: 'F1', name: 'Frame A', cat: 'Frames', brand: '', cost: 600, price: 1500, min: 1, hsn: '9003', gst: 5, expiry: '' });
    await setDoc(doc(fs(), 'products/lens'), { sku: 'L1', name: 'Blue-cut lens', cat: 'Single vision lenses', brand: '', cost: 400, price: 1000, min: 2, hsn: '9001', gst: 5, expiry: '' });
    await fn('stockMove')({ requestId: rid(), productId: 'frame', type: 'Opening', qty: 3, cost: 600 });
    await fn('stockMove')({ requestId: rid(), productId: 'lens', type: 'Purchase', qty: 10, cost: 420, sup: 'Vision Lab' });
    expect((await getDoc(doc(fs(), 'products/frame'))).get('qty')).toBe(3);
    const lens = await getDoc(doc(fs(), 'products/lens'));
    expect(lens.get('qty')).toBe(10);
    expect(lens.get('cost')).toBe(420);
    expect(await errCode(fn('stockMove')({ requestId: rid(), productId: 'frame', type: 'Damage', qty: 4 }))).toBe('functions/failed-precondition');
  });

  let billId = '';
  it('a bill gets the next number, takes stock, records the advance and makes lens orders', async () => {
    const requestId = rid();
    const cart = { cust: 'c1', lines: [{ p: 'frame', qty: 1, price: 1500 }, { p: 'lens', qty: 2, price: 1000 }], disc: '100', dt: '₹', pay: 'Advance', adv: '1000', mode: 'UPI', lab: true, due: '' };
    const r = await fn<{ id: string; no: string }>('createInvoice')({ requestId, gst: true, ...cart });
    billId = r.id;
    expect(r.no).toMatch(/^INV\/\d\d-\d\d\/0001$/);
    // The same request sent again (a dropped connection) does not make a second bill.
    expect(await fn('createInvoice')({ requestId, gst: true, ...cart })).toEqual(r);
    const inv = (await getDoc(doc(fs(), `invoices/${r.id}`))).data()!;
    // 3500 - 100 discount = 3400 taxable, 5% GST = 170, total 3570.
    expect(inv).toMatchObject({ taxable: 3400, tax: 170, total: 3570, gst: true, cancelled: false, by: 'Meera' });
    expect(inv.pays).toEqual([{ date: todayIst(), amt: 1000, mode: 'UPI' }]);
    expect((await getDoc(doc(fs(), 'products/frame'))).get('qty')).toBe(2);
    expect((await getDoc(doc(fs(), 'products/lens'))).get('qty')).toBe(8);
    const orders = await getDocs(query(collection(fs(), 'lensOrders'), where('invoiceId', '==', r.id)));
    expect(orders.size).toBe(2);
    expect(orders.docs[0]?.data()).toMatchObject({ cust: 'c1', status: 'Ordered', lab: 'Vision Lab', item: 'Blue-cut lens' });
  });

  it('bills without GST use their own number series', async () => {
    const r = await fn<{ no: string }>('createInvoice')({ requestId: rid(), gst: false, cust: '', lines: [{ p: 'frame', qty: 1, price: 1500 }], disc: '', dt: '₹', pay: 'Full', adv: '', mode: 'Cash', lab: false, due: '' });
    expect(r.no).toMatch(/^BIL\/\d\d-\d\d\/0001$/);
  });

  it('a bill paid part by UPI and the rest in cash records both', async () => {
    const cart = { gst: false, cust: '', lines: [{ p: 'lens', qty: 1, price: 1000 }], disc: '', dt: '₹', pay: 'Full', adv: '', mode: 'Cash', mode2: 'UPI', lab: false, due: '' };
    expect(await errCode(fn('createInvoice')({ requestId: rid(), ...cart, amt2: '1000' }))).toBe('functions/invalid-argument');
    const r = await fn<{ id: string }>('createInvoice')({ requestId: rid(), ...cart, amt2: '600' });
    const inv = (await getDoc(doc(fs(), `invoices/${r.id}`))).data()!;
    expect(inv.pays).toEqual([{ date: todayIst(), amt: 400, mode: 'Cash' }, { date: todayIst(), amt: 600, mode: 'UPI' }]);
  });

  it('refuses to sell more than is in stock', async () => {
    const r = fn('createInvoice')({ requestId: rid(), gst: true, cust: '', lines: [{ p: 'frame', qty: 5, price: 1500 }], disc: '', dt: '₹', pay: 'Full', adv: '', mode: 'Cash', lab: false, due: '' });
    expect(await errCode(r)).toBe('functions/failed-precondition');
  });

  it('collects the balance, but not more than is due', async () => {
    expect(await errCode(fn('collectPayment')({ invoiceId: billId, amt: 5000, mode: 'Cash' }))).toBe('functions/invalid-argument');
    // Each balance payment is its own receipt, numbered in its own series; the same tap sent twice saves once.
    const first = { invoiceId: billId, amt: 570, mode: 'UPI', requestId: 'receipt-tap-0001' };
    const r1 = await fn('collectPayment')(first);
    expect(r1).toMatchObject({ balance: 2000, created: true });
    expect((r1 as { receipt: string }).receipt).toMatch(/^RCP\/\d{2}-\d{2}\/0001$/);
    expect(await fn('collectPayment')(first)).toMatchObject({ balance: 2000, receipt: (r1 as { receipt: string }).receipt, created: false });
    const r2 = await fn('collectPayment')({ invoiceId: billId, amt: 2000, mode: 'Cash', requestId: 'receipt-tap-0002' });
    expect(r2).toMatchObject({ balance: 0, created: true });
    expect((r2 as { receipt: string }).receipt).toMatch(/\/0002$/);
    const pays = (await getDoc(doc(fs(), `invoices/${billId}`))).get('pays') as { no?: string; before?: number; date: string }[];
    expect(pays.filter((p) => p.no).map((p) => p.before)).toEqual([2570, 2000]);
    expect(pays.at(-1)?.date).toBe(todayIst());
  });

  it('a lens order moves one step at a time; the browser cannot skip steps', async () => {
    const o = (await getDocs(query(collection(fs(), 'lensOrders'), where('invoiceId', '==', billId)))).docs[0]!;
    await updateDoc(o.ref, { status: 'In lab' });
    expect(await errCode(updateDoc(o.ref, { status: 'Delivered' }))).toBe('permission-denied');
  });

  it('a cancelled bill keeps its number and returns its stock', async () => {
    expect(await errCode(fn('cancelInvoice')({ invoiceId: billId, reason: '' }))).toBe('functions/invalid-argument');
    await fn('cancelInvoice')({ invoiceId: billId, reason: 'Customer changed mind' });
    const inv = (await getDoc(doc(fs(), `invoices/${billId}`))).data()!;
    expect(inv).toMatchObject({ cancelled: true, why: 'Customer changed mind' });
    expect((await getDoc(doc(fs(), 'products/frame'))).get('qty')).toBe(2); // 3 - 1 - 1 (cash bill) + 1 back
    expect((await getDoc(doc(fs(), 'products/lens'))).get('qty')).toBe(9); // 10 - 2 - 1 (split bill) + 2 back
    expect(await errCode(fn('cancelInvoice')({ invoiceId: billId, reason: 'again' }))).toBe('functions/failed-precondition');
  });
});

describe('expenses and daily totals (phase 4)', () => {
  it("today's totals leave the cancelled bill out and count the cash and split bills", async () => {
    await addDoc(collection(fs(), 'expenses'), { cat: 'Tea', amt: 120, date: todayIst(), status: 'Paid', mode: 'Cash', note: '', repeat: false, branchId: 'main' });
    await fn('rebuildTotals')({ from: todayIst(), to: todayIst() });
    const t = (await getDoc(doc(fs(), `dailyTotals/${todayIst()}`))).data()!;
    // Left: the cash bill (1500) and the split bill (400 cash + 600 UPI), both without GST. Cancelled: the GST bill, and its payments.
    expect(t).toMatchObject({ bills: 2, gstBills: 0, cancelled: 1, sales: 2500, cogs: 1020, grossProfit: 1480, collected: 2500, expensesPaid: 120 });
    expect(t.byMode).toEqual({ Cash: 1900, UPI: 600 });
  });
});

describe('WhatsApp reply box', () => {
  // Customer messages come from the webhook, which the browser cannot write; seed them as the server would.
  const seedReply = (id: string, cust: string, hoursAgo: number) =>
    fetch(`http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents/messages/${id}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          cust: { stringValue: cust },
          kind: { stringValue: 'reply' },
          type: { stringValue: 'Customer reply' },
          text: { stringValue: 'Are my glasses ready?' },
          to: { stringValue: '919876543210' },
          status: { stringValue: 'Received' },
          metaId: { stringValue: `wamid.${id}` },
          date: { stringValue: todayIst() },
          createdAt: { timestampValue: new Date(Date.now() - hoursAgo * 3600e3).toISOString() },
        },
      }),
    }).then((r) => expect(r.ok).toBe(true));
  const reply = fn<{ result: string; error?: string }>('sendReply');

  beforeAll(async () => {
    await setDoc(doc(fs(), 'settings/whatsapp'), { phoneId: '1234567890' }, { merge: true });
    await setDoc(doc(fs(), 'customers/w1'), { name: 'Nila K', phone: '+91 98765 43210', optIn: true, branchId: 'main' });
    await setDoc(doc(fs(), 'customers/w2'), { name: 'Ravi S', phone: '+91 98765 43211', optIn: true, branchId: 'main' });
  });

  it('refuses a typed reply when the customer has not written', async () => {
    expect(await errCode(reply({ customerId: 'w1', requestId: rid(), text: 'Hello' }))).toBe('functions/failed-precondition');
  });

  it('refuses a typed reply when the customer wrote more than 24 hours ago', async () => {
    await seedReply('reply_old_w2', 'w2', 25);
    expect(await errCode(reply({ customerId: 'w2', requestId: rid(), text: 'Hello' }))).toBe('functions/failed-precondition');
  });

  it('refuses an empty reply', async () => {
    await seedReply('reply_new_w1', 'w1', 1);
    expect(await errCode(reply({ customerId: 'w1', requestId: rid(), text: '   ' }))).toBe('functions/invalid-argument');
  });

  it('within 24 hours, sends once and logs the reply in the chat', async () => {
    const requestId = rid();
    // The emulator has no real Meta token, so Meta refuses it: the reply is saved as not delivered.
    const r = await reply({ customerId: 'w1', requestId, text: 'Yes, they are ready. Come any time after 11.' });
    expect(['sent', 'failed']).toContain(r.result);
    const m = await getDoc(doc(fs(), `messages/chat_${requestId}`));
    expect(m.get('kind')).toBe('chat');
    expect(m.get('text')).toBe('Yes, they are ready. Come any time after 11.');
    expect(m.get('to')).toBe('919876543210');
    expect(m.get('nextRetry')).toBeNull();
    // A double tap does not send it twice.
    expect((await reply({ customerId: 'w1', requestId, text: 'Yes, they are ready. Come any time after 11.' })).result).toBe('exists');
  });
});

describe('balance reminder', () => {
  const remind = fn<{ result: string }>('sendBalanceReminder');
  const cart = { gst: false, lines: [{ p: 'lens', qty: 1, price: 1000 }], disc: '', dt: '₹', pay: 'Advance', adv: '400', mode: 'Cash', lab: false, due: '' };

  it('sends the balance now due, once a day, and only while money is due', async () => {
    const { id, no } = await fn<{ id: string; no: string }>('createInvoice')({ requestId: rid(), cust: 'w1', ...cart });
    // The emulator has no real Meta token, so Meta refuses it: the message is saved as failed.
    expect(['sent', 'failed']).toContain((await remind({ invoiceId: id })).result);
    const ref = doc(fs(), `messages/balance_${id}_${todayIst()}`);
    const m = await getDoc(ref);
    expect(m.data()).toMatchObject({ kind: 'balance', cust: 'w1', type: `Balance reminder ${no}`, to: '919876543210', template: 'balance_reminder' });
    expect(m.get('params').slice(0, 4)).toEqual(['Nila', 'Rs. 600', no, 'Clear View']);

    // A failed one can be sent again, with the balance as it is now. It stays one log entry.
    await fn('collectPayment')({ invoiceId: id, amt: 100, mode: 'Cash', requestId: 'balance-tap-0001' });
    if (m.get('status') === 'Failed') {
      await remind({ invoiceId: id });
      const again = await getDoc(ref);
      expect(again.get('attempts')).toBe(2);
      expect(again.get('params')[1]).toBe('Rs. 500');
      expect(again.get('text')).toContain('a balance of Rs. 500 is due');
    }
    await fn('collectPayment')({ invoiceId: id, amt: 500, mode: 'Cash', requestId: 'balance-tap-0002' });
    expect(await errCode(remind({ invoiceId: id }))).toBe('functions/failed-precondition');
  });

  it('goes out by itself 3 days after the bill, and stops when it is paid', async () => {
    // The scheduled job's own code, on the emulator (emulators:exec sets the addresses).
    const { runBalanceReminders } = await import('../src/balance.js');
    const { id } = await fn<{ id: string }>('createInvoice')({ requestId: rid(), cust: 'w1', ...cart });
    const at = (days: number) => new Date(Date.now() + days * 86400e3);
    const ref = doc(fs(), `messages/balance_${id}_${todayIst()}`);
    await runBalanceReminders(at(3));
    expect((await getDoc(ref)).exists()).toBe(false); // switched off in Settings
    await setDoc(doc(fs(), 'settings/whatsapp'), { autoBalance: true }, { merge: true });
    await runBalanceReminders(at(2));
    expect((await getDoc(ref)).exists()).toBe(false); // too early
    const first = await runBalanceReminders(at(3));
    expect(first.sent + first.failed).toBe(1);
    expect((await getDoc(ref)).data()).toMatchObject({ kind: 'balance', by: 'system' });
    expect(await runBalanceReminders(at(2))).toEqual({ sent: 0, failed: 0, waiting: 0 });
    await fn('collectPayment')({ invoiceId: id, amt: 600, mode: 'Cash', requestId: 'balance-tap-0003' });
    expect(await runBalanceReminders(at(6))).toEqual({ sent: 0, failed: 0, waiting: 0 });
  });

  it('refuses a customer who has not agreed to WhatsApp', async () => {
    await setDoc(doc(fs(), 'customers/w3'), { name: 'Uma P', phone: '+91 98765 43212', optIn: false, branchId: 'main' });
    const { id } = await fn<{ id: string }>('createInvoice')({ requestId: rid(), cust: 'w3', ...cart });
    expect(await errCode(remind({ invoiceId: id }))).toBe('functions/failed-precondition');
  });
});

describe('bulk upload of items', () => {
  const send = fn<{ added: number }>('importItems');
  const item = { name: 'Bulk frame', cat: 'Frames', brand: 'Vista', price: 1250.5, gst: 5, hsn: '9003', min: 5, opening: 12 };

  it('adds the items and their opening stock once, even when the call is repeated', async () => {
    const requestId = rid();
    const items = [item, { ...item, name: 'Eye test', cat: 'Services', opening: 4 }, { ...item, name: 'No stock', opening: 0 }];
    expect(await send({ requestId, items })).toEqual({ added: 3 });
    expect(await send({ requestId, items })).toEqual({ added: 3 });
    expect((await getDoc(doc(fs(), `products/${requestId}_0`))).data()).toMatchObject({ name: 'Bulk frame', price: 1250.5, cost: 0, qty: 12, service: false, branchId: 'main' });
    expect((await getDoc(doc(fs(), `products/${requestId}_1`))).data()).toMatchObject({ service: true });
    expect((await getDoc(doc(fs(), `products/${requestId}_2`))).get('qty')).toBe(0);
    for (const [i, n] of [[0, 1], [1, 0], [2, 0]] as const) {
      const moves = await getDocs(query(collection(fs(), 'stockMoves'), where('p', '==', `${requestId}_${i}`)));
      expect(moves.size).toBe(n);
      if (n) expect(moves.docs[0]!.data()).toMatchObject({ type: 'Opening', qty: 12, ref: 'Opening stock' });
    }
  });

  it('saves a full batch of 200', async () => {
    const requestId = rid();
    expect(await send({ requestId, items: Array.from({ length: 200 }, (_, i) => ({ ...item, name: `Item ${i}` })) })).toEqual({ added: 200 });
    expect((await getDoc(doc(fs(), `products/${requestId}_199`))).get('qty')).toBe(12);
  });

  it('saves nothing when one item is wrong, or there are too many', async () => {
    const requestId = rid();
    for (const wrong of [{ price: -1 }, { gst: 12 }, { opening: 1.5 }, { name: ' ' }]) expect(await errCode(send({ requestId, items: [item, { ...item, ...wrong }] }))).toBe('functions/invalid-argument');
    expect(await errCode(send({ requestId, items: Array(201).fill(item) }))).toBe('functions/invalid-argument');
    expect((await getDocs(query(collection(fs(), 'products'), where('__name__', '==', `${requestId}_0`)))).size).toBe(0);
  });
});

describe('eye report on WhatsApp', () => {
  const send = fn('sendEyeReport');
  const pdf = btoa('%PDF-1.4 test');

  it('refuses another customer\'s checkup, a file that is not a PDF, and a customer who has not agreed', async () => {
    for (const [e, cust] of [['ew1', 'w1'], ['ew3', 'w3']] as const) await setDoc(doc(fs(), `eyeExams/${e}`), { cust, date: '2026-07-08', R: { sph: -1 }, L: { sph: -1 } });
    expect(await errCode(send({ customerId: 'w2', examId: 'ew1', pdf }))).toBe('functions/not-found');
    expect(await errCode(send({ customerId: 'w1', examId: 'ew1', pdf: btoa('hello') }))).toBe('functions/invalid-argument');
    expect(await errCode(send({ customerId: 'w3', examId: 'ew3', pdf }))).toBe('functions/failed-precondition');
  });

  it('gets as far as Meta for the right customer', async () => {
    // The emulator has no real Meta token, so Meta refuses the PDF.
    expect(await errCode(send({ customerId: 'w1', examId: 'ew1', pdf }))).toBe('functions/unavailable');
  });
});

describe('deleting a customer', () => {
  const del = fn<{ ok: boolean }>('deleteCustomer');
  const cart = { gst: false, cust: 'd1', lines: [{ p: 'lens', qty: 1, price: 1000 }], disc: '', dt: '₹', mode: 'Cash', due: '' };
  const count = async (col: string) => (await getDocs(query(collection(fs(), col), where('cust', '==', 'd1')))).size;

  it('waits for the balance and the lens order, then removes the records but keeps the bill', async () => {
    await setDoc(doc(fs(), 'customers/d1'), { name: 'Devi R', phone: '+91 98765 43299', city: 'Salem', optIn: true, branchId: 'main' });
    await setDoc(doc(fs(), 'eyeExams/d1e'), { cust: 'd1', date: '2026-07-08', R: { sph: -1 }, L: { sph: -1 } });
    await setDoc(doc(fs(), 'appointments/d1a'), { cust: 'd1', date: todayIst(), time: '11:00', status: 'Booked', purpose: 'Checkup', note: '' });
    const { id } = await fn<{ id: string }>('createInvoice')({ requestId: rid(), ...cart, pay: 'Advance', adv: '400', lab: true });
    expect(await errCode(del({ customerId: 'd1' }))).toBe('functions/failed-precondition');

    await fn('collectPayment')({ invoiceId: id, amt: 600, mode: 'Cash', requestId: 'delete-tap-0001' });
    expect(await errCode(del({ customerId: 'd1' }))).toBe('functions/failed-precondition'); // the lens is not delivered
    const order = (await getDocs(query(collection(fs(), 'lensOrders'), where('invoiceId', '==', id)))).docs[0]!;
    for (const status of ['In lab', 'Fitting', 'Ready', 'Delivered']) await updateDoc(order.ref, { status });

    expect(await del({ customerId: 'd1' })).toEqual({ ok: true });
    expect((await getDoc(doc(fs(), 'customers/d1'))).exists()).toBe(false);
    expect([await count('eyeExams'), await count('appointments')]).toEqual([0, 0]);
    const buyer = { name: 'Devi R', phone: '+91 98765 43299', city: 'Salem' };
    expect((await getDoc(doc(fs(), `invoices/${id}`))).data()).toMatchObject({ cust: 'd1', total: 1000, buyer });
    expect((await getDoc(order.ref)).get('buyer')).toEqual(buyer);

    expect(await errCode(del({ customerId: 'd1' }))).toBe('functions/not-found');
    expect(await errCode(fn('createInvoice')({ requestId: rid(), ...cart, pay: 'Full', adv: '', lab: false }))).toBe('functions/not-found');
  });
});
