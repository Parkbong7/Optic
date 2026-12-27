import { describe, expect, it } from 'vitest';
import { DEFAULT_PLANS, attention, newProjectId, renewAfterPayment, shopPlanDoc, slug, type Tenant } from './model.js';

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
      features: basic.features,
    });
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
