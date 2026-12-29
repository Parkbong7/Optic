import { describe, expect, it } from 'vitest';
import * as app from '../../src/lib/billing';
import { financialYear as appFy } from '../../src/lib/format';
import { billSeries, calc, discountOf, financialYear, isLensProduct, splitPays, type ProductRow } from './billing';

const products: ProductRow[] = [
  { id: 'p1', name: 'Frame A', sku: 'F1', cat: 'Frames', hsn: '9003', cost: 600, gst: 5 },
  { id: 'p2', name: 'Blue-cut lens', sku: 'L1', cat: 'Single vision lenses', hsn: '9001', cost: 400, gst: 5 },
  { id: 'p3', name: 'Sunglasses', sku: 'S1', cat: 'Sunglasses', hsn: '9004', cost: 900, gst: 18 },
  { id: 'p4', name: 'Eye test', sku: 'T1', cat: 'Services', hsn: '9993', cost: 0, gst: 18, service: true },
];
const asApp = products.map((p) => ({ ...p, brand: '', price: 0, min: 0, expiry: '' }));

describe('server bill maths matches the app', () => {
  const carts = [
    { lines: [{ p: 'p1', qty: 1, price: 1499 }], disc: 0 },
    { lines: [{ p: 'p1', qty: 1, price: 1499 }, { p: 'p2', qty: 2, price: 1250.5 }], disc: 333 },
    { lines: [{ p: 'p3', qty: 3, price: 2999 }, { p: 'p4', qty: 1, price: 200 }], disc: 10000 },
    { lines: [{ p: 'p2', qty: 1, price: 0.99 }, { p: 'p3', qty: 7, price: 101.37 }], disc: 0.5 },
  ];
  for (const [i, c] of carts.entries()) {
    for (const gst of [true, false]) {
      it(`cart ${i + 1}, ${gst ? 'with' : 'without'} GST`, () => {
        expect(calc(c.lines, c.disc, gst, products)).toEqual(app.calc(c.lines, c.disc, gst, asApp));
      });
    }
  }

  it('discounts in % and ₹ agree', () => {
    const lines = [{ p: 'p1', qty: 2, price: 999 }];
    expect(discountOf(lines, '12.5', '%')).toBe(app.discountOf(lines, '12.5', '%'));
    expect(discountOf(lines, '300', '₹')).toBe(app.discountOf(lines, '300', '₹'));
  });

  it('financial years and bill numbers agree', () => {
    for (const d of ['2026-03-31', '2026-04-01', '2026-12-23', '2027-01-15']) expect(financialYear(d)).toBe(appFy(d));
    const s = billSeries('INV', '2026-12-23');
    expect(s.key).toBe('INV26-27');
    expect(s.format(12)).toBe(app.nextBillNumber({ 'INV26-27': 11 }, { gstPrefix: 'INV', billPrefix: 'BIL' }, '2026-12-23', true).no);
  });

  it('only spectacle lenses go to the lab', () => {
    expect(isLensProduct({ cat: 'Single vision lenses' })).toBe(true);
    expect(isLensProduct({ cat: 'Contact lenses' })).toBe(false);
    expect(isLensProduct({ cat: 'Frames' })).toBe(false);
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
