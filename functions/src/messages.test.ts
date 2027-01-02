import { beforeEach, describe, expect, it, vi } from 'vitest';

// A small in-memory Firestore: enough for one document written in a transaction and then updated.
const docs = new Map<string, Record<string, unknown>>();
let transactions = 0;
const ref = (id: string) => ({
  id,
  get: async () => ({ exists: docs.has(id), data: () => docs.get(id) }),
  update: async (d: object) => void docs.set(id, { ...docs.get(id), ...d }),
});
type Ref = ReturnType<typeof ref>;
const db = {
  collection: () => ({ doc: ref }),
  runTransaction: async (run: (tx: unknown) => unknown) => {
    transactions++;
    return run({ get: (r: Ref) => r.get(), create: (r: Ref, d: Record<string, unknown>) => docs.set(r.id, d), update: (r: Ref, d: object) => r.update(d) });
  },
};
const sendTemplate = vi.fn();
let blocked = false;
vi.mock('firebase-functions', () => ({ logger: { info: vi.fn(), warn: vi.fn() } }));
vi.mock('./config.js', () => ({ COL: { messages: 'messages' }, db }));
vi.mock('./meta.js', () => ({ MetaError: class extends Error { code = null; }, sendTemplate, uploadImage: vi.fn() }));
vi.mock('./plan.js', () => ({ shopPlan: async () => null, usageIn: async () => ({ day: {}, month: {} }), countUsage: vi.fn() }));
vi.mock('./planRules.js', () => ({ blockReason: () => (blocked ? 'Limit used up' : null), stopReason: () => null, usageKey: (k: string) => k }));
const { PlanBlocked, createAndSend, deliver } = await import('./messages.js');

const wa = { phoneId: '1', lang: 'en' } as never;
const bill = { cust: 'c1', kind: 'bill', type: 'Bill 1', to: '919000055501', template: 'bill_copy', params: ['Asha', '1', 'Rs. 10', 'Shop'], ref: 'i1', by: 'u1' } as const;

beforeEach(() => {
  docs.clear();
  transactions = 0;
  blocked = false;
  sendTemplate.mockReset().mockResolvedValue('wamid.1');
});

describe('createAndSend', () => {
  it('sends with one transaction and records it as the first attempt', async () => {
    expect(await createAndSend('m1', { ...bill }, wa)).toBe('sent');
    expect(transactions).toBe(1);
    expect(docs.get('m1')).toMatchObject({ status: 'Sent', metaId: 'wamid.1', attempts: 1, claimedAt: null });
  });
  it('does not send the same message twice', async () => {
    await createAndSend('m1', { ...bill }, wa);
    expect(await createAndSend('m1', { ...bill }, wa)).toBe('exists');
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });
  it('is claimed while it is being sent, so another run cannot send it too', async () => {
    sendTemplate.mockImplementationOnce(async () => {
      expect(await deliver(ref('m1') as never, wa)).toBe('exists');
      return 'wamid.1';
    });
    expect(await createAndSend('m1', { ...bill }, wa)).toBe('sent');
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });
  it('a failed send is logged and can be tried again', async () => {
    sendTemplate.mockRejectedValueOnce(new Error('down'));
    expect(await createAndSend('m1', { ...bill }, wa)).toBe('failed');
    expect(docs.get('m1')).toMatchObject({ status: 'Failed', error: 'down', claimedAt: null });
    expect(await deliver(ref('m1') as never, wa)).toBe('sent');
  });
  it('creates and sends nothing when the plan refuses', async () => {
    blocked = true;
    await expect(createAndSend('m1', { ...bill }, wa)).rejects.toThrow(PlanBlocked);
    expect(docs.size).toBe(0);
    expect(sendTemplate).not.toHaveBeenCalled();
  });
});
