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
