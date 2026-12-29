// Bill arithmetic and bill numbering. Ported from the reference demo (see reference/optical-crm-demo.html).
// Note: the PDF does not say whether prices are GST-inclusive. The demo treats prices as
// GST-exclusive ("Selling price before GST"), and so does this UI. Flagged in the pending list.

import type { CartLine, Invoice, InvoiceLine, Pay, Product, DbState } from '../types';
import { financialYear, r2 } from './format';

export interface Totals {
  lines: InvoiceLine[];
  gross: number;
  disc: number;
  taxable: number;
  tax: number;
  round: number;
  total: number;
}

/**
 * Totals for a set of lines. A discount is spread across lines pro rata.
 * With GST: tax = taxable × product GST rate. Without GST: no tax lines, total = taxable (rounded).
 */
export function calc(lines: CartLine[], disc: number, gst: boolean, products: Product[]): Totals {
  const gross = lines.reduce((t, l) => t + l.qty * l.price, 0);
  const d = Math.min(Math.max(0, disc || 0), gross);
  const k = gross ? (gross - d) / gross : 0;
  const out: InvoiceLine[] = lines.map((l) => {
    const p = products.find((x) => x.id === l.p);
    const taxable = r2(l.qty * l.price * k);
    const rate = gst && p ? p.gst : 0;
    return {
      p: l.p,
      name: p?.name ?? '',
      sku: p?.sku ?? '',
      cat: p?.cat ?? '',
      hsn: p?.hsn ?? '',
      cost: p?.cost ?? 0,
      price: l.price,
      qty: l.qty,
      rate,
      taxable,
      tax: gst ? r2((taxable * rate) / 100) : 0,
    };
  });
  const taxable = r2(out.reduce((t, l) => t + l.taxable, 0));
  const tax = r2(out.reduce((t, l) => t + l.tax, 0));
  const total = Math.round(taxable + tax);
  return { lines: out, gross: r2(gross), disc: r2(d), taxable, tax, round: r2(total - taxable - tax), total };
}

/** Next bill number from the series for this bill type. Series key includes the financial year. */
export function nextBillNumber(
  seq: Record<string, number>,
  prefixes: { gstPrefix: string; billPrefix: string },
  date: string,
  gst: boolean,
): { no: string; seq: Record<string, number> } {
  const pre = gst ? prefixes.gstPrefix : prefixes.billPrefix;
  const fy = financialYear(date);
  const key = pre + fy;
  const n = (seq[key] ?? 0) + 1;
  return {
    no: `${pre}/${fy}/${String(n).padStart(4, '0')}`,
    seq: { ...seq, [key]: n },
  };
}

/** Balance payments made after the bill get their own receipt number (the RCP series). */
export const RECEIPT_PREFIX = 'RCP';

export function nextReceiptNumber(seq: Record<string, number>, date: string): { no: string; seq: Record<string, number> } {
  const fy = financialYear(date);
  const key = RECEIPT_PREFIX + fy;
  const n = (seq[key] ?? 0) + 1;
  return { no: `${RECEIPT_PREFIX}/${fy}/${String(n).padStart(4, '0')}`, seq: { ...seq, [key]: n } };
}

/** Payments taken with the bill itself: what the printed bill shows. */
export const billPays = (i: Invoice): Pay[] => i.pays.filter((p) => !p.no);
/** Balance payments taken later, each with its own receipt. */
export const receiptsOf = (i: Invoice): Pay[] => i.pays.filter((p) => !!p.no);

export const paid = (i: Invoice): number => i.pays.reduce((t, p) => t + p.amt, 0);
export const balance = (i: Invoice): number => (i.cancelled ? 0 : i.total - paid(i));

export type InvoiceStatus = 'Paid' | 'Part paid' | 'Unpaid' | 'Cancelled';
export const invoiceStatus = (i: Invoice): InvoiceStatus =>
  i.cancelled
    ? 'Cancelled'
    : balance(i) <= 0
      ? 'Paid'
      : paid(i) > 0
        ? 'Part paid'
        : 'Unpaid';

/** Stock on hand for every product, optionally as of a date (inclusive). */
export function stockAt(moves: DbState['moves'], date = '9999-12-31'): Record<string, number> {
  const m: Record<string, number> = {};
  for (const x of moves) if (x.date <= date) m[x.p] = (m[x.p] ?? 0) + x.qty;
  return m;
}

export const discountOf = (lines: CartLine[], disc: string, dt: '₹' | '%'): number =>
  dt === '%'
    ? r2((lines.reduce((t, l) => t + l.qty * l.price, 0) * Math.min(100, Number(disc) || 0)) / 100)
    : Number(disc) || 0;

export const isLensProduct = (p: Product | undefined): boolean =>
  !!p && /lenses$/.test(p.cat) && p.cat !== 'Contact lenses';

export const sumPayments = (pays: Pay[]): number => pays.reduce((t, p) => t + p.amt, 0);

/**
 * The money taken with a bill, as one payment or split over two modes (part UPI, the rest cash).
 * The second mode's amount is typed in; the first mode takes the rest, so the two always add up.
 * Returns an error text when the split does not fit the amount.
 */
export function splitPays(date: string, amt: number, mode: string, mode2?: string | null, amt2?: string | number | null): Pay[] | string {
  if (!mode2) return [{ date, amt, mode }];
  const second = r2(Number(amt2));
  if (mode2 === mode) return 'Choose two different payment modes.';
  if (!(second > 0)) return `Enter the amount paid by ${mode2}.`;
  if (!(second < amt)) return `The ${mode2} amount must be less than the ${amt} being paid. If it is all ${mode2}, remove the split.`;
  return [{ date, amt: r2(amt - second), mode }, { date, amt: second, mode: mode2 }];
}

export interface ModeTotals {
  /** Every mode to show: the shop's own list first, then old modes that still have money in them. */
  modes: string[];
  total: number;
  byMode: Record<string, number>;
  /** Number of payments in each mode. */
  counts: Record<string, number>;
  /** Days with money received, newest first. */
  days: { date: string; total: number; byMode: Record<string, number> }[];
}

/**
 * Money received from `from` to `to` by payment mode, in total and for each day. Counted on the day
 * it was paid, so balances on older bills are in; cancelled bills are out.
 */
export function modeTotals(invoices: Invoice[], from: string, to: string, shopModes: string[]): ModeTotals {
  const byMode: Record<string, number> = {};
  const counts: Record<string, number> = {};
  const days = new Map<string, ModeTotals['days'][number]>();
  for (const p of invoices.filter((i) => !i.cancelled).flatMap((i) => i.pays)) {
    if (p.date < from || p.date > to || !p.amt) continue;
    byMode[p.mode] = r2((byMode[p.mode] ?? 0) + p.amt);
    counts[p.mode] = (counts[p.mode] ?? 0) + 1;
    const d = days.get(p.date) ?? { date: p.date, total: 0, byMode: {} };
    d.total = r2(d.total + p.amt);
    d.byMode[p.mode] = r2((d.byMode[p.mode] ?? 0) + p.amt);
    days.set(p.date, d);
  }
  return {
    modes: [...new Set([...shopModes, ...Object.keys(byMode)])],
    total: r2(Object.values(byMode).reduce((t, v) => t + v, 0)),
    byMode,
    counts,
    days: [...days.values()].sort((a, b) => (a.date < b.date ? 1 : -1)),
  };
}
