import { describe, expect, it } from 'vitest';
import { NO_USAGE, autoBalanceRoom, blockReason, featureOn, planOf, staffBlock, usageKey, usageOf, type ShopPlan } from './planRules.js';

const basic: ShopPlan = {
  plan: 'basic',
  name: 'Basic',
  status: 'active',
  msgsPerDay: 100,
  remindersPerMonth: 0,
  staff: 2,
  features: { reminders: false, chats: false, inventory: false },
};
const standard: ShopPlan = { ...basic, plan: 'standard', name: 'Standard', msgsPerDay: 250, remindersPerMonth: 500, staff: 5, features: {} };
const used = (n: Partial<typeof NO_USAGE>) => ({ ...NO_USAGE, ...n });

describe('blockReason', () => {
  it('allows everything when the shop has no plan', () => {
    expect(blockReason(null, 'reminder', used({ reminder: 99999 }), used({ reminder: 99999 }))).toBeNull();
    expect(blockReason(null, 'bill', used({ bill: 99999 }), NO_USAGE)).toBeNull();
  });

  it('stops bills and glasses-ready messages at the daily limit, counting both together', () => {
    expect(blockReason(basic, 'bill', used({ bill: 60, pickup: 39 }), NO_USAGE)).toBeNull();
    expect(blockReason(basic, 'pickup', used({ bill: 60, pickup: 40 }), NO_USAGE)).toMatch(/100 WhatsApp messages are used up/);
  });

  it('counts balance reminders as bill messages, in every plan', () => {
    expect(usageKey('balance')).toBe('bill');
    expect(usageKey('report')).toBe('bill');
    expect(usageKey('reminder')).toBe('reminder');
    expect(blockReason(basic, 'balance', used({ bill: 99 }), NO_USAGE)).toBeNull();
    expect(blockReason(basic, 'balance', used({ bill: 60, pickup: 40 }), NO_USAGE)).toMatch(/100 WhatsApp messages are used up/);
  });

  it('automatic balance reminders leave half the daily limit for bills', () => {
    expect(autoBalanceRoom(basic, NO_USAGE)).toBe(50);
    expect(autoBalanceRoom(basic, used({ bill: 30, pickup: 5 }))).toBe(15);
    expect(autoBalanceRoom(basic, used({ bill: 80 }))).toBe(0);
    expect(autoBalanceRoom(null, used({ bill: 900 }))).toBe(Infinity);
  });

  it('does not count reminders, chats or replies against the daily limit', () => {
    expect(blockReason(standard, 'bill', used({ reminder: 400, chat: 300, reply: 300 }), NO_USAGE)).toBeNull();
  });

  it('refuses reminders and chats when the plan does not have them', () => {
    expect(blockReason(basic, 'reminder', NO_USAGE, NO_USAGE)).toMatch(/not in the Basic plan/);
    expect(blockReason(basic, 'chat', NO_USAGE, NO_USAGE)).toMatch(/Chats are not in the Basic plan/);
    expect(blockReason(standard, 'chat', NO_USAGE, NO_USAGE)).toBeNull();
  });

  it('stops reminders at the monthly limit', () => {
    expect(blockReason(standard, 'reminder', NO_USAGE, used({ reminder: 499 }))).toBeNull();
    expect(blockReason(standard, 'reminder', NO_USAGE, used({ reminder: 500 }))).toMatch(/500 reminders are used up/);
  });

  it('treats null limits as no limit', () => {
    const pro = { ...standard, msgsPerDay: null, remindersPerMonth: null };
    expect(blockReason(pro, 'bill', used({ bill: 5000 }), NO_USAGE)).toBeNull();
    expect(blockReason(pro, 'reminder', NO_USAGE, used({ reminder: 5000 }))).toBeNull();
  });

  it('stops every message while the subscription is paused', () => {
    for (const status of ['suspended', 'cancelled'] as const) {
      const p = { ...standard, status };
      for (const kind of ['bill', 'pickup', 'reminder', 'chat'] as const) expect(blockReason(p, kind, NO_USAGE, NO_USAGE)).toMatch(/paused/);
    }
  });
});

describe('WhatsApp switch', () => {
  const kinds = ['bill', 'balance', 'pickup', 'reminder', 'chat'] as const;
  it('stops every message when Optimize switches WhatsApp off', () => {
    for (const kind of kinds) expect(blockReason({ ...standard, whatsapp: false }, kind, NO_USAGE, NO_USAGE)).toMatch(/switched off/);
  });
  it('is on when the plan does not say', () => {
    expect(planOf({ plan: 'standard' })?.whatsapp).toBe(true);
    expect(planOf({ plan: 'standard', whatsapp: false })?.whatsapp).toBe(false);
    for (const kind of kinds) expect(blockReason(standard, kind, NO_USAGE, NO_USAGE)).toBeNull();
  });
});

describe('planOf', () => {
  it('returns null without a document', () => expect(planOf(undefined)).toBeNull());

  it('reads limits and features, and ignores bad values', () => {
    const p = planOf({ plan: 'basic', name: 'Basic', status: 'odd', msgsPerDay: 100, remindersPerMonth: 'x', staff: -1, features: { chats: false, inventory: 'no' } });
    expect(p).toEqual({ plan: 'basic', name: 'Basic', status: 'active', whatsapp: true, msgsPerDay: 100, remindersPerMonth: null, staff: null, features: { chats: false } });
  });
});

describe('featureOn and staffBlock', () => {
  it('treats a missing feature as on', () => {
    expect(featureOn(basic, 'appointments')).toBe(true);
    expect(featureOn(basic, 'inventory')).toBe(false);
    expect(featureOn(null, 'inventory')).toBe(true);
  });

  it('allows staff up to the limit', () => {
    expect(staffBlock(basic, 2)).toBeNull();
    expect(staffBlock(basic, 3)).toMatch(/allows 2 staff logins/);
    expect(staffBlock({ ...basic, staff: null }, 50)).toBeNull();
  });

  it('reads usage counters with missing fields as zero', () => {
    expect(usageOf({ bill: 3, date: '2026-12-27' })).toEqual({ ...NO_USAGE, bill: 3 });
  });
});
