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
