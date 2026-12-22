import { describe, expect, it } from 'vitest';
import { calc, nextBillNumber, paid, balance } from './billing';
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
