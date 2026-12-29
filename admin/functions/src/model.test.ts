import { describe, expect, it } from 'vitest';
import { DEFAULT_PLANS, DEFAULT_RATES, applyEntry, attention, balanceOf, charge, messagesLeft, newProjectId, newWallet, priceWithGst, ratesOf, renewAfterPayment, sharesNumber, shopPlanDoc, slug, type Tenant } from './model.js';

const basic = DEFAULT_PLANS[0]!;
const standard = DEFAULT_PLANS[1]!;

const shop = (over: Partial<Tenant> = {}): Tenant => ({
  id: 't1',
  name: 'City Lens',
  owner: 'Owner',
  phone: '',
  email: '',
  city: '',
  plan: 'standard',
  status: 'active',
  projectId: 'opt-city-lens-ab12',
  appUrl: '',
  price: 5999,
  startedOn: '2026-12-01',
  trialEnds: null,
  renewsOn: '2027-01-01',
  limits: {},
  notes: '',
  ...over,
});

describe('shopPlanDoc', () => {
  it('copies the plan limits and features', () => {
    expect(shopPlanDoc(shop({ plan: 'basic' }), basic)).toEqual({
      plan: 'basic',
      name: 'Basic',
      status: 'active',
      msgsPerDay: 100,
      remindersPerMonth: 0,
      staff: 2,
      whatsapp: true,
      features: basic.features,
    });
    expect(shopPlanDoc(shop({ whatsappOff: true }), standard).whatsapp).toBe(false);
    expect(shopPlanDoc(shop(), standard).features.reminders).toBe(true);
    expect(basic.features.reminders).toBe(false);
  });

  it('applies per-shop limits, where null means no limit', () => {
    const d = shopPlanDoc(shop({ limits: { msgsPerDay: 300, staff: null } }), standard);
    expect(d.msgsPerDay).toBe(300);
    expect(d.staff).toBeNull();
    expect(d.remindersPerMonth).toBe(500);
  });

  it('sends a shop still being set up as a trial', () => {
    expect(shopPlanDoc(shop({ status: 'setting-up' }), standard).status).toBe('trial');
    expect(shopPlanDoc(shop({ status: 'suspended' }), standard).status).toBe('suspended');
  });
});

describe('ids', () => {
  it('makes a valid Firebase project ID', () => {
    const id = newProjectId('Shifa Opticals & Eye Care, Main Road', 'a1b2');
    expect(id).toMatch(/^[a-z][a-z0-9-]{5,29}$/);
    expect(id.length).toBeLessThanOrEqual(30);
    expect(id.startsWith('opt-shifa-opticals')).toBe(true);
    expect(newProjectId('!!!', 'zz99')).toBe('opt-shop-zz99');
  });
  it('slugs names', () => expect(slug('  City Lens (Main) ')).toBe('city-lens-main'));
});

describe('renewAfterPayment', () => {
  it('extends from the current renewal date when it is still ahead', () => {
    expect(renewAfterPayment('2027-01-15', '2027-01-10', 1)).toBe('2027-02-15');
  });
  it('starts from the payment date when the renewal is overdue or unset', () => {
    expect(renewAfterPayment('2027-01-01', '2027-01-10', 12)).toBe('2028-01-10');
    expect(renewAfterPayment(null, '2027-01-31', 1)).toBe('2027-02-28');
  });
});

describe('attention', () => {
  const today = '2027-01-10';
  it('flags overdue payments, ended trials and shops near the daily limit', () => {
    expect(attention(shop({ renewsOn: '2027-01-09' }), standard, today)).toContain('Payment overdue');
    expect(attention(shop({ renewsOn: '2027-01-15' }), standard, today)).toContain('Renewal this week');
    expect(attention(shop({ status: 'trial', trialEnds: '2027-01-09' }), standard, today)).toContain('Trial ended');
    const busy = shop({
      stats: {
        today: { bill: 150, pickup: 60, reminder: 0, chat: 0, reply: 0 },
        month: { bill: 0, pickup: 0, reminder: 0, chat: 0, reply: 0 },
        customers: 1,
        staff: 1,
        billsThisMonth: 1,
        lastActive: null,
        phoneIdSet: true,
        remindersOn: true,
        checkedAt: '',
        error: null,
      },
    });
    expect(attention(busy, standard, today)).toContain('Near daily message limit');
    expect(attention(shop({ renewsOn: '2027-03-01' }), standard, today)).toEqual([]);
  });
});

describe('WhatsApp money', () => {
  const none = { bill: 0, pickup: 0, reminder: 0, chat: 0 };
  const start = (seen = none) => applyEntry(newWallet('t1', seen, '2026-12-28', 'now'), 'start', 100).wallet;

  it('starts at the entered balance and does not charge earlier messages', () => {
    const w = charge(start({ ...none, bill: 40 }), { ...none, bill: 40 }, DEFAULT_RATES, '2026-12-28', 'now');
    expect(balanceOf(w)).toBe(100);
    expect(w.spent).toBe(0);
  });

  it('charges only new delivered messages, with GST, by kind, month and day', () => {
    let w = charge(start(), { ...none, bill: 100 }, DEFAULT_RATES, '2026-12-31', 'now');
    expect(priceWithGst(DEFAULT_RATES, 'bill')).toBe(0.1357);
    expect(w.spent).toBe(13.57);
    w = charge(w, { ...none, bill: 100, pickup: 10 }, DEFAULT_RATES, '2027-01-01', 'now');
    expect(w.spent).toBe(14.927);
    expect(w.months).toEqual({ '2026-12': 13.57, '2027-01': 1.357 });
    expect(w.daySpent).toBe(1.357);
    expect(w.sent).toEqual({ ...none, bill: 100, pickup: 10 });
    expect(balanceOf(w)).toBe(85.073);
  });

  it('never charges twice when an older read arrives late', () => {
    const w = charge(start(), { ...none, bill: 10 }, DEFAULT_RATES, '2026-12-28', 'now');
    const late = charge(w, { ...none, bill: 7 }, DEFAULT_RATES, '2026-12-28', 'now');
    expect(late.spent).toBe(w.spent);
    expect(late.seen.bill).toBe(10);
  });

  it('a new price does not change money already used', () => {
    const w = charge(start(), { ...none, bill: 100 }, DEFAULT_RATES, '2026-12-28', 'now');
    expect(charge(w, { ...none, bill: 100 }, { ...DEFAULT_RATES, bill: 5 }, '2026-12-28', 'now').spent).toBe(w.spent);
  });

  it('adds money, and corrects up or down to what Meta shows', () => {
    const w = charge(start(), { ...none, bill: 100 }, DEFAULT_RATES, '2026-12-28', 'now');
    const more = applyEntry(w, 'add', 500);
    expect(more.change).toBe(500);
    const fixed = applyEntry(more.wallet, 'correct', 580);
    expect(fixed.change).toBe(-6.43);
    expect(balanceOf(fixed.wallet)).toBe(580);
  });

  it('finds shops that send from the same number', () => {
    const at = (id: string, phoneId: string, status: Tenant['status'] = 'active') => shop({ id, name: id, status, stats: { phoneId } as Tenant['stats'] });
    const all = [at('a', '1'), at('b', '1'), at('c', '2'), at('d', '1', 'cancelled'), at('e', '')];
    expect(sharesNumber(all[0]!, all)).toEqual(['b']);
    expect(sharesNumber(all[4]!, all)).toEqual([]);
  });

  it('matches what Meta took for two bills (0.28) to the paisa or so', () => {
    const w = charge(start(), { ...none, bill: 2 }, DEFAULT_RATES, '2026-12-28', 'now');
    expect(Math.abs(balanceOf(w) - 99.72)).toBeLessThan(0.015);
  });

  it('works out messages left and ignores bad prices', () => {
    expect(messagesLeft({ added: 100, spent: 0 }, DEFAULT_RATES)).toBe(736);
    expect(messagesLeft({ added: 0, spent: 5 }, DEFAULT_RATES)).toBe(0);
    expect(ratesOf({ bill: -1, gst: 'x', chat: 0.2 })).toEqual({ ...DEFAULT_RATES, chat: 0.2 });
  });
});
