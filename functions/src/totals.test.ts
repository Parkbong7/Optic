import { describe, expect, it } from 'vitest';
import { dayTotals, previousMonth, repeatDate, type InvoiceForTotals } from './totals';
import { moveOf } from './billing';

const bill = (o: Partial<InvoiceForTotals>): InvoiceForTotals => ({
  date: '2027-01-08',
  gst: true,
  cancelled: false,
  total: 0,
  taxable: 0,
  tax: 0,
  disc: 0,
  lines: [],
  pays: [],
  ...o,
});

describe('daily totals (PDF p.6: one month profit must match a hand calculation)', () => {
  const a = bill({ total: 2100, taxable: 2000, tax: 100, disc: 100, lines: [{ qty: 1, cost: 1200 }], pays: [{ date: '2027-01-08', amt: 1000, mode: 'UPI' }] });
  const b = bill({ gst: false, total: 500, taxable: 500, lines: [{ qty: 2, cost: 100 }], pays: [{ date: '2027-01-08', amt: 500, mode: 'Cash' }] });
  const cancelled = bill({ cancelled: true, total: 9999, taxable: 9999, lines: [{ qty: 1, cost: 5000 }], pays: [{ date: '2027-01-08', amt: 9999, mode: 'Cash' }] });
  const older = bill({ date: '2027-01-02', total: 3000, taxable: 3000, pays: [{ date: '2027-01-02', amt: 1000, mode: 'UPI' }, { date: '2027-01-08', amt: 2000, mode: 'UPI' }] });
  const t = dayTotals('2027-01-08', [a, b, cancelled], [a, b, cancelled, older], [
    { date: '2027-01-08', amt: 15000, status: 'Paid' },
    { date: '2027-01-08', amt: 900, status: 'Due' },
  ]);

  it('counts both bill types and leaves cancelled bills out of sales', () => {
    expect(t).toMatchObject({ bills: 2, gstBills: 1, cancelled: 1, sales: 2600, taxable: 2500, tax: 100, discount: 100 });
  });
  it('works out cost of goods and gross profit', () => {
    expect(t.cogs).toBe(1400);
    expect(t.grossProfit).toBe(1100);
  });
  it('counts money received that day, including a balance on an older bill', () => {
    expect(t.byMode).toEqual({ UPI: 3000, Cash: 500 });
    expect(t.collected).toBe(3500);
  });
  it('splits paid and due expenses', () => {
    expect(t.expensesPaid).toBe(15000);
    expect(t.expensesDue).toBe(900);
  });
});

describe('monthly repeat', () => {
  it('finds last month', () => {
    expect(previousMonth('2027-03-01')).toEqual({ from: '2027-02-01', to: '2027-02-28', key: '2027-02' });
    expect(previousMonth('2027-01-01')).toEqual({ from: '2026-12-01', to: '2026-12-31', key: '2026-12' });
  });
  it('keeps the day of the month, clamped to short months', () => {
    expect(repeatDate('2027-01-05', '2027-02-01')).toBe('2027-02-05');
    expect(repeatDate('2027-01-31', '2027-02-01')).toBe('2027-02-28');
  });
});

describe('stock moves', () => {
  it('records damage as a negative adjustment and purchases as stock in', () => {
    expect(moveOf('Damage', 2)).toEqual({ type: 'Adjustment', qty: -2 });
    expect(moveOf('Purchase', 5)).toEqual({ type: 'Purchase', qty: 5 });
    expect(moveOf('Count', 3)).toEqual({ type: 'Adjustment', qty: 3 });
  });
});
