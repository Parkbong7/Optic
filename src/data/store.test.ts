import { beforeAll, describe, expect, it } from 'vitest';
import type * as StoreModule from './store';

// The store reads localStorage when it loads, so stub the browser storage first.
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => void m.delete(k),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
  } as Storage;
}

let store: typeof StoreModule;

beforeAll(async () => {
  (globalThis as { localStorage?: Storage }).localStorage = memoryStorage();
  (globalThis as { sessionStorage?: Storage }).sessionStorage = memoryStorage();
  store = await import('./store');
});

describe('PIN sign-in', () => {
  it('signs in with the right PIN', () => {
    const owner = store.getState().users.find((u) => u.name === 'Shop Owner');
    expect(owner).toBeDefined();
    expect(store.login(owner!.id, '1234')).toEqual({ ok: true });
  });

  it('locks the name after five wrong PINs and says for how long', () => {
    const now = Date.now();
    const karthik = store.getState().users.find((u) => u.name === 'Karthik')!;
    for (let i = 1; i <= 4; i++) {
      expect(store.login(karthik.id, '0000', now)).toEqual({ ok: false, reason: 'wrong', attemptsLeft: 5 - i });
    }
    expect(store.login(karthik.id, '0000', now)).toEqual({ ok: false, reason: 'locked', minutes: store.PIN_LOCK_MINUTES });
    // Even the right PIN is refused during the lock.
    expect(store.login(karthik.id, '1234', now + 60_000)).toMatchObject({ ok: false, reason: 'locked' });
  });
});

describe('customer import', () => {
  it('reads name, phone and birth year columns and flags bad rows', () => {
    const rows = store.parseCustomerCsv('name,phone,birth year\nAsha Rao,9876543210,1988\n,12,1800');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.error).toBeNull();
    expect(rows[0]?.born).toBe(1988);
    expect(rows[1]?.error).toBe('Name is missing.');
  });
});

describe('split payment on a bill', () => {
  it('saves the UPI part and the rest in cash, for full and advance payments', async () => {
    const p = store.getState().products.find((x) => x.service)!;
    const cust = store.getState().customers[0]!.id;
    const bill = async (patch: object) => {
      store.clearCart();
      expect(store.addToCart(p.id)).toBeNull();
      store.updateCart({ cust, mode: 'Cash', mode2: 'UPI', ...patch });
      const r = await store.createInvoice(false);
      return 'error' in r ? r.error : store.getState().invoices.find((i) => i.id === r.id)!;
    };
    const full = await bill({ amt2: '10' });
    expect(full).toMatchObject({ pays: [{ mode: 'Cash', amt: p.price - 10 }, { mode: 'UPI', amt: 10 }] });
    expect(await bill({ pay: 'Advance', adv: '50', amt2: '20' })).toMatchObject({ pays: [{ mode: 'Cash', amt: 30 }, { mode: 'UPI', amt: 20 }] });
    expect(await bill({ amt2: String(p.price) })).toContain('must be less than');
    expect(await bill({ amt2: '' })).toBe('Enter the amount paid by UPI.');
    store.clearCart();
  });
});

describe('price on the bill', () => {
  it('changes this bill only, and ignores an empty or wrong price', async () => {
    const p = store.getState().products.find((x) => x.service)!;
    store.clearCart();
    store.addToCart(p.id);
    expect(store.setCartPrice(p.id, '123.456')).toBe(true);
    for (const wrong of ['', ' ', '-5', 'abc']) expect(store.setCartPrice(p.id, wrong)).toBe(false);
    store.addToCart(p.id); // one more of it keeps the changed price
    expect(store.getState().cart!.lines).toEqual([{ p: p.id, qty: 2, price: 123.46 }]);
    const r = await store.createInvoice(false);
    if ('error' in r) throw new Error(r.error);
    expect(store.getState().invoices.find((i) => i.id === r.id)).toMatchObject({ gross: 246.92, total: 247, lines: [{ price: 123.46 }] });
    expect(store.getState().products.find((x) => x.id === p.id)!.price).toBe(p.price);
  });
});

describe('collecting a balance', () => {
  it('adds the payment to the bill once, and never more than is due', async () => {
    const { balance, invoiceStatus } = await import('../lib/billing');
    const bill = () => store.getState().invoices.find((i) => i.id === owing.id)!;
    const owing = store.getState().invoices.find((i) => i.cust && balance(i) > 10)!;
    const due = balance(owing);
    expect(await store.collectPayment(owing.id, due + 1, 'Cash', 'tap-0')).toContain('is due on this bill');
    expect(await store.collectPayment(owing.id, 10, 'UPI', 'tap-1')).toBeNull();
    expect(await store.collectPayment(owing.id, 10, 'UPI', 'tap-1')).toBeNull();
    expect(bill().pays).toHaveLength(owing.pays.length + 1);
    expect([balance(bill()), invoiceStatus(bill())]).toEqual([due - 10, 'Part paid']);
    expect(await store.collectPayment(owing.id, due - 10, 'Cash', 'tap-2')).toBeNull();
    expect([balance(bill()), invoiceStatus(bill()), bill().total]).toEqual([0, 'Paid', owing.total]);
  });
});

describe('correcting and deleting a checkup', () => {
  it('changes only that checkup, and the next date follows the one that is left', async () => {
    const { examsOf, latestExam, nextDue } = await import('../lib/domain');
    const { addMonths } = await import('../lib/format');
    const cust = store.getState().customers.find((c) => examsOf(store.getState(), c.id).length > 1)!.id;
    const all = examsOf(store.getState(), cust);
    const { id, cust: _c, createdAt, ...fields } = all.at(-1)!;
    store.editExam(id, { ...fields, advice: 'Corrected', R: { ...fields.R, sph: -3.25 } });
    const s = store.getState();
    expect(latestExam(s, cust)).toMatchObject({ id, cust, advice: 'Corrected', R: { sph: -3.25 }, L: fields.L });
    expect(latestExam(s, cust)!.createdAt).toBe(createdAt);
    expect(examsOf(s, cust).slice(0, -1)).toEqual(all.slice(0, -1));

    store.deleteExam(id);
    expect(examsOf(store.getState(), cust)).toEqual(all.slice(0, -1));
    expect(nextDue(store.getState(), cust)).toBe(addMonths(all.at(-2)!.date, store.getState().wa.months));
  });
});

describe('deleting a customer', () => {
  it('is refused while a bill has a balance, and keeps bills with the name after it', async () => {
    const { customerName, billedTo, deleteBlock } = await import('../lib/domain');
    const { balance } = await import('../lib/billing');
    const owing = store.getState().invoices.find((i) => i.cust && balance(i) > 0)!;
    expect(await store.deleteCustomer(owing.cust)).toContain(owing.no);
    expect(store.getState().customers.some((c) => c.id === owing.cust)).toBe(true);

    const s = store.getState();
    const c = s.customers.find((x) => !deleteBlock(s, x.id) && s.invoices.some((i) => i.cust === x.id) && s.exams.some((e) => e.cust === x.id))!;
    const bills = s.invoices.filter((i) => i.cust === c.id).length;
    expect(await store.deleteCustomer(c.id)).toBeNull();
    const after = store.getState();
    for (const xs of [after.exams, after.appts, after.msgs]) expect(xs.some((x) => x.cust === c.id)).toBe(false);
    expect(after.customers.some((x) => x.id === c.id)).toBe(false);
    const kept = after.invoices.filter((i) => i.cust === c.id);
    expect(kept).toHaveLength(bills);
    expect(customerName(after, c.id)).toBe(c.name);
    expect(billedTo(after, kept[0]!)).toMatchObject({ name: c.name, phone: c.phone });
    expect(customerName(after, '')).toBe('Walk-in customer');
  });
});

describe('eye report on WhatsApp', () => {
  it('is logged for a customer with a checkup, and refused without one', async () => {
    const s = store.getState();
    const c = s.customers.find((x) => s.exams.some((e) => e.cust === x.id))!;
    expect(await store.sendEyeReport(c.id)).toContain('WhatsApp queue');
    expect(store.getState().msgs.at(-1)).toMatchObject({ cust: c.id, type: 'Eye report' });
    expect(await store.sendEyeReport('nobody')).toBe('No checkup yet.');
  });
});

describe('bulk upload of items', () => {
  it('adds the items with their opening stock, and services without', async () => {
    const { stockAt } = await import('../lib/billing');
    const x = { brand: '', price: 100, gst: 5, hsn: '9003', min: 5 };
    expect(await store.importItems([{ ...x, name: 'Bulk frame', cat: 'Frames', opening: 7 }, { ...x, name: 'Bulk service', cat: 'Services', opening: 0 }])).toEqual({ added: 2, error: null });
    const s = store.getState();
    const [frame, service] = s.products.slice(-2);
    expect(frame).toMatchObject({ name: 'Bulk frame', cost: 0, expiry: '', service: false });
    expect(service).toMatchObject({ service: true });
    expect(stockAt(s.moves)[frame!.id]).toBe(7);
  });
});
