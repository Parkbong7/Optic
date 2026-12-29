// End-to-end checks of phases 2 to 4 on the emulators: a checkup sets the next checkup date,
// stock comes in, a bill takes stock, numbers itself and makes a lens order, a balance is
// collected, a cancelled bill returns its stock, and daily totals add up.
// Run with `npm run test:flow`.

import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { addDoc, collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, query, setDoc, updateDoc, where } from 'firebase/firestore';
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
