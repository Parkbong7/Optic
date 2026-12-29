import { describe, expect, it } from 'vitest';
import { calc, nextBillNumber, modeTotals, paid, balance, splitPays } from './billing';
import type { Invoice, Product } from '../types';

const product = (id: string, gst: number): Product => ({
  id, sku: id, name: id, cat: 'Frames', brand: '', cost: 0, price: 0, min: 0, hsn: '9003', gst, expiry: '',
});

describe('calc', () => {
  const products = [product('a', 5), product('b', 18)];

  it('totals without GST are the plain sum', () => {
    const t = calc([{ p: 'a', qty: 2, price: 500 }, { p: 'b', qty: 1, price: 1000 }], 0, false, products);
    expect(t.total).toBe(2000);
  });

  it('a rupee discount is spread across lines', () => {
    const t = calc([{ p: 'a', qty: 1, price: 1000 }, { p: 'a', qty: 1, price: 1000 }], 500, false, products);
    expect(t.total).toBe(1500);
  });

  it('GST is added per product rate when GST is on', () => {
    const t = calc([{ p: 'a', qty: 1, price: 1000 }, { p: 'b', qty: 1, price: 1000 }], 0, true, products);
    expect(t.total).toBe(2230);
  });

  it('discount never exceeds the gross', () => {
    const t = calc([{ p: 'a', qty: 1, price: 100 }], 9999, false, products);
    expect(t.total).toBe(0);
  });
});

describe('nextBillNumber', () => {
  const prefixes = { gstPrefix: 'GST', billPrefix: 'BILL' };

  it('counts up within one series and financial year', () => {
    const first = nextBillNumber({}, prefixes, '2026-12-22', true);
    const second = nextBillNumber(first.seq, prefixes, '2026-12-23', true);
    expect(first.no).not.toBe(second.no);
    expect(second.no.endsWith('2')).toBe(true);
  });

  it('keeps GST and non-GST series apart', () => {
    const g = nextBillNumber({}, prefixes, '2026-12-22', true);
    const n = nextBillNumber(g.seq, prefixes, '2026-12-22', false);
    expect(n.no.startsWith('BILL')).toBe(true);
    expect(n.no.endsWith('1')).toBe(true);
  });
});

describe('payments', () => {
  it('balance is total minus payments, and zero when cancelled', () => {
    const inv = { total: 1000, pays: [{ amt: 400 }], cancelled: false } as unknown as Invoice;
    expect(paid(inv)).toBe(400);
    expect(balance(inv)).toBe(600);
    expect(balance({ ...inv, cancelled: true })).toBe(0);
  });
});

describe('split payment', () => {
  it('gives the rest to the first mode', () => {
    expect(splitPays('2027-01-08', 3570, 'Cash', 'UPI', '2000')).toEqual([
      { date: '2027-01-08', amt: 1570, mode: 'Cash' },
      { date: '2027-01-08', amt: 2000, mode: 'UPI' },
    ]);
    expect(splitPays('d', 100, 'Cash', 'UPI', '33.33')).toMatchObject([{ amt: 66.67 }, { amt: 33.33 }]);
  });
  it('keeps one payment without a second mode', () => {
    expect(splitPays('d', 500, 'Cash')).toEqual([{ date: 'd', amt: 500, mode: 'Cash' }]);
  });
  it('refuses a split that does not fit', () => {
    for (const bad of ['', '0', '-5', 'x', '500', '501']) expect(typeof splitPays('d', 500, 'Cash', 'UPI', bad)).toBe('string');
    expect(typeof splitPays('d', 500, 'UPI', 'UPI', '100')).toBe('string');
  });
});

describe('money received by payment mode', () => {
  const bill = (pays: { date: string; amt: number; mode: string }[], cancelled = false) => ({ pays, cancelled }) as unknown as Invoice;
  it('totals each mode and each day, with split bills and old balances, without cancelled bills', () => {
    const t = modeTotals([
      bill([{ date: '2027-01-08', amt: 400.1, mode: 'Cash' }, { date: '2027-01-08', amt: 600.2, mode: 'UPI' }]),
      bill([{ date: '2026-12-01', amt: 1000, mode: 'Cash' }, { date: '2027-01-09', amt: 500, mode: 'Old wallet' }]),
      bill([{ date: '2027-01-08', amt: 9999, mode: 'Cash' }], true),
    ], '2027-01-01', '2027-01-31', ['Cash', 'UPI', 'Card']);
    expect(t.modes).toEqual(['Cash', 'UPI', 'Card', 'Old wallet']);
    expect(t.byMode).toEqual({ Cash: 400.1, UPI: 600.2, 'Old wallet': 500 });
    expect(t.counts).toEqual({ Cash: 1, UPI: 1, 'Old wallet': 1 });
    expect(t.total).toBe(1500.3);
    expect(t.days).toEqual([
      { date: '2027-01-09', total: 500, byMode: { 'Old wallet': 500 } },
      { date: '2027-01-08', total: 1000.3, byMode: { Cash: 400.1, UPI: 600.2 } },
    ]);
  });
});
