// Card machines end to end on the emulators, against a pretend Paytm and Pine Labs server on port 9797
// (functions/.env.demo-optics-flow points there). Run with `npm run test:flow`.

import { createServer, type Server } from 'node:http';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, setDoc } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { afterAll, beforeAll, expect, it } from 'vitest';

const PROJECT = 'demo-optics-flow';
const device = 'd'.repeat(32);
let app: FirebaseApp;
let server: Server;
const fs = () => getFirestore(app);
const fn = (name: string) => (data: unknown) => httpsCallable<unknown, any>(getFunctions(app, 'asia-south1'), name)(data).then((r) => r.data);
const errCode = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string }) => e.code);
const rid = () => (Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)).padEnd(24, '0').slice(0, 24);

/** What the pretend makers answer, and how often they were asked to take money. */
const say = { paytm: '0010', pine: 1001, cancel: 1, paise: 0, upi: false };
let sales = 0;

const bill = (more = {}) => ({ gst: false, cust: 'c1', lines: [{ p: 'lens', qty: 1, price: 1000 }], disc: '', dt: '₹', pay: 'Full', adv: '', mode: 'Card', lab: false, due: '', ...more });
const start = (id: string, machine: string, input: object, kind = 'bill') => fn('machineStart')({ id, kind, machine, input });
const invoice = async (id: string) => (await getDoc(doc(fs(), `invoices/${id}`))).data();
const lensQty = async () => (await getDoc(doc(fs(), 'products/lens'))).get('qty') as number;

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const b = JSON.parse(raw);
      let out: unknown;
      if (req.url === '/ecr/payment/request') {
        sales++;
        say.paise = Number(b.body.transactionAmount);
        out = { body: { resultInfo: { resultStatus: 'A', resultCodeId: '0009' } } };
      } else if (req.url === '/ecr/V2/payment/status') {
        out = { body: { resultInfo: { resultCodeId: say.paytm, resultMsg: 'msg' }, transactionAmount: String(say.paise), payMethod: say.upi ? 'UPI' : 'CREDIT_CARD', retrievalReferenceNo: 'RRN1' } };
      } else if (req.url?.endsWith('UploadBilledTransaction')) {
        sales++;
        say.paise = b.Amount;
        out = { ResponseCode: 0, ResponseMessage: 'APPROVED', PlutusTransactionReferenceID: 501 };
      } else if (req.url?.endsWith('GetCloudBasedTxnStatus')) {
        out = { ResponseCode: say.pine, ResponseMessage: say.pine ? 'TXN UPLOADED' : 'TXN APPROVED', TransactionData: [{ Tag: 'AmountInPaisa', Value: String(say.paise) }] };
      } else out = { ResponseCode: say.cancel, ResponseMessage: '' };
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(out));
    });
  });
  await new Promise<void>((r) => server.listen(9797, '127.0.0.1', r));
  await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
  app = initializeApp({ apiKey: 'fake-key', projectId: PROJECT, authDomain: `${PROJECT}.firebaseapp.com` }, 'machine');
  connectAuthEmulator(getAuth(app), 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(fs(), '127.0.0.1', 8080);
  connectFunctionsEmulator(getFunctions(app, 'asia-south1'), '127.0.0.1', 5001);
  await fn('setupShop')({ setupCode: 'emulator-setup', deviceId: device, shopName: 'Clear View', adminName: 'Meera', email: 'meera@example.com', password: 'meera-pass-1', pin: '2468' });
  await signInWithEmailAndPassword(getAuth(app), 'meera@example.com', 'meera-pass-1');
  await fn('unlock')({ deviceId: device, pin: '2468' });
  await setDoc(doc(fs(), 'customers/c1'), { name: 'Asha', phone: '+91 98765 43210', born: 1988, city: '', optIn: false, since: '2026-01-01', note: '', branchId: 'main' });
  await setDoc(doc(fs(), 'products/lens'), { sku: 'L', name: 'Lens', cat: 'Frames', brand: '', cost: 400, price: 1000, min: 0, hsn: '9001', gst: 5, expiry: '' });
  await fn('stockMove')({ requestId: rid(), productId: 'lens', type: 'Opening', qty: 20, cost: 400 });
  await setDoc(doc(fs(), 'settings/cardMachine'), {
    on: true, test: true, card: 'Card', upi: 'UPI', paytmMid: 'MID1', pineMerchantId: '55',
    machines: [{ id: 'pt', name: 'Paytm 1', provider: 'paytm', code: '12345678', store: '' }, { id: 'pl', name: 'Pine 1', provider: 'pinelabs', code: '7', store: '9' }],
  });
});

afterAll(async () => {
  server?.close();
  if (app) await deleteApp(app);
});

it('saves the bill once, only after the machine approves', async () => {
  const id = rid();
  const before = sales;
  say.paytm = '0010';
  expect(await start(id, 'pt', bill())).toMatchObject({ status: 'waiting', amt: 1000 });
  await start(id, 'pt', bill());
  expect(sales - before).toBe(1);
  expect(await fn('machineStatus')({ id })).toMatchObject({ status: 'waiting' });
  expect(await invoice(id)).toBeUndefined();
  say.paytm = '0000';
  const qty = await lensQty();
  const [a, b] = await Promise.all([fn('machineStatus')({ id }), fn('machineStatus')({ id })]);
  expect(a).toMatchObject({ status: 'saved', invoiceId: id });
  expect(b.no).toBe(a.no);
  expect((await invoice(id))!.pays).toMatchObject([{ amt: 1000, mode: 'Card', via: 'Paytm', rrn: 'RRN1' }]);
  expect(await lensQty()).toBe(qty - 1);
});

it('takes only the card part of a split bill, and records UPI if that is how it was paid', async () => {
  const id = rid();
  Object.assign(say, { paytm: '0000', upi: true });
  expect(await start(id, 'pt', bill({ mode: 'Cash', mode2: 'Card', amt2: '600' }))).toMatchObject({ amt: 600 });
  await fn('machineStatus')({ id });
  say.upi = false;
  expect((await invoice(id))!.pays).toMatchObject([{ amt: 400, mode: 'Cash' }, { amt: 600, mode: 'UPI', via: 'Paytm' }]);
});

it('sends only the card part when the UPI part was already paid with the QR code', async () => {
  const id = rid();
  say.paytm = '0000';
  expect(await start(id, 'pt', bill({ mode2: 'UPI', amt2: '300', received: 'UPI' }))).toMatchObject({ amt: 700, mode: 'Card' });
  await fn('machineStatus')({ id });
  const pays = (await invoice(id))!.pays;
  expect(pays).toMatchObject([{ amt: 700, mode: 'Card', via: 'Paytm' }, { amt: 300, mode: 'UPI' }]);
  expect(pays[1].via).toBeUndefined();
  // Everything already paid: nothing is left for the machine.
  expect(await errCode(start(rid(), 'pt', bill({ received: 'Card' })))).toBe('functions/invalid-argument');
});

it('refuses before asking for money: no stock, two machine parts, unknown machine', async () => {
  const before = sales;
  expect(await errCode(start(rid(), 'pt', bill({ lines: [{ p: 'lens', qty: 99, price: 1000 }] })))).toBe('functions/failed-precondition');
  expect(await errCode(start(rid(), 'pt', bill({ mode2: 'UPI', amt2: '100' })))).toBe('functions/invalid-argument');
  expect(await errCode(start(rid(), 'nope', bill()))).toBe('functions/failed-precondition');
  expect(sales).toBe(before);
});

it('a failed payment makes no bill', async () => {
  const id = rid();
  say.paytm = '0011';
  await start(id, 'pt', bill());
  expect(await fn('machineStatus')({ id })).toMatchObject({ status: 'failed' });
  expect(await invoice(id)).toBeUndefined();
});

it('pine labs: collects a balance onto one receipt', async () => {
  const billId = rid();
  await fn('createInvoice')({ requestId: billId, ...bill({ pay: 'Advance', adv: '300', mode: 'Cash' }) });
  const id = rid();
  say.pine = 1001;
  expect(await errCode(start(rid(), 'pl', { invoiceId: billId, amt: 701, mode: 'UPI' }, 'receipt'))).toBe('functions/invalid-argument');
  expect(await start(id, 'pl', { invoiceId: billId, amt: 700, mode: 'UPI' }, 'receipt')).toMatchObject({ status: 'waiting' });
  say.pine = 0;
  const r = await fn('machineStatus')({ id });
  expect(r).toMatchObject({ status: 'saved', invoiceId: billId });
  expect(r.no).toMatch(/^RCP\//);
  expect((await invoice(billId))!.pays).toMatchObject([{ amt: 300 }, { amt: 700, mode: 'UPI', via: 'Pine Labs', rid: id }]);
});

it('stopping: confirmed by pine labs, or by staff for paytm', async () => {
  const p1 = rid();
  Object.assign(say, { pine: 1001, cancel: 0, paytm: '0010' });
  await start(p1, 'pl', bill());
  expect(await fn('machineStop')({ id: p1 })).toMatchObject({ status: 'stopped' });
  const p2 = rid();
  await start(p2, 'pt', bill());
  expect(await fn('machineStop')({ id: p2 })).toMatchObject({ status: 'waiting', confirm: true });
  expect(await fn('machineStop')({ id: p2, confirmed: true })).toMatchObject({ status: 'stopped' });

  // The customer had paid after all: no second bill appears by itself, staff are told, and can save it.
  say.paytm = '0000';
  expect(await fn('machineStatus')({ id: p2 })).toMatchObject({ status: 'check' });
  expect(await invoice(p2)).toBeUndefined();
  expect(await fn('machineResolve')({ id: p2, action: 'save' })).toMatchObject({ status: 'saved' });
  expect(await invoice(p2)).toBeDefined();
});

it('a bill saved by hand after a stop covers a late payment', async () => {
  const id = rid();
  say.paytm = '0010';
  await start(id, 'pt', bill());
  await fn('machineStop')({ id, confirmed: true });
  await fn('createInvoice')({ requestId: id, ...bill() });
  const count = (await getDocs(collection(fs(), 'invoices'))).size;
  say.paytm = '0000';
  expect(await fn('machineStatus')({ id })).toMatchObject({ status: 'saved' });
  expect((await getDocs(collection(fs(), 'invoices'))).size).toBe(count);
});

it('a different amount, or stock sold meanwhile, is left for staff', async () => {
  const a = rid();
  say.paytm = '0010';
  await start(a, 'pt', bill());
  say.paise = 500;
  say.paytm = '0000';
  expect(await fn('machineStatus')({ id: a })).toMatchObject({ status: 'check' });
  expect(await errCode(fn('machineResolve')({ id: a, action: 'save' }))).toBe('functions/failed-precondition');
  expect(await fn('machineResolve')({ id: a, action: 'refunded' })).toMatchObject({ status: 'refunded' });

  const b = rid();
  say.paytm = '0010';
  await start(b, 'pt', bill());
  await fn('stockMove')({ requestId: rid(), productId: 'lens', type: 'Damage', qty: await lensQty() });
  say.paytm = '0000';
  expect(await fn('machineStatus')({ id: b })).toMatchObject({ status: 'check' });
  expect(await invoice(b)).toBeUndefined();
});
