// Bill arithmetic on the server. The same rules as the app's src/lib/billing.ts, so the total the
// staff saw on screen is the total saved; billing.test.ts checks the two agree.
// Prices are before GST; a discount is spread across lines in proportion.

export interface ProductRow {
  id: string;
  name: string;
  sku: string;
  cat: string;
  hsn: string;
  cost: number;
  gst: number;
  service?: boolean;
}

export interface CartLine {
  p: string;
  qty: number;
  price: number;
}

export interface InvoiceLine {
  p: string;
  name: string;
  sku: string;
  cat: string;
  hsn: string;
  cost: number;
  price: number;
  qty: number;
  rate: number;
  taxable: number;
  tax: number;
}

export interface Totals {
  lines: InvoiceLine[];
  gross: number;
  disc: number;
  taxable: number;
  tax: number;
  round: number;
  total: number;
}

export const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export function calc(lines: CartLine[], disc: number, gst: boolean, products: ProductRow[]): Totals {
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

/** Indian financial year of a YYYY-MM-DD date: 2026-12-23 → "26-27". */
export function financialYear(date: string): string {
  const [y = 1970, m = 1] = date.split('-').map(Number);
  const start = m < 4 ? y - 1 : y;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

/** Counter document ID and the printed bill number, e.g. "INV26-27" and "INV/26-27/0012". */
export function billSeries(prefix: string, date: string): { key: string; format: (n: number) => string } {
  const fy = financialYear(date);
  return { key: prefix + fy, format: (n) => `${prefix}/${fy}/${String(n).padStart(4, '0')}` };
}

export const discountOf = (lines: CartLine[], disc: string | number, dt: string): number =>
  dt === '%'
    ? r2((lines.reduce((t, l) => t + l.qty * l.price, 0) * Math.min(100, Number(disc) || 0)) / 100)
    : Number(disc) || 0;

/** Spectacle lenses go to the lab; contact lenses do not. */
export const isLensProduct = (p: { cat: string } | undefined): boolean => !!p && /lenses$/.test(p.cat) && p.cat !== 'Contact lenses';

export type StockInType = 'Opening' | 'Purchase' | 'Damage' | 'Count';

/** How a stock entry is recorded: the move type and the signed quantity. Same rules as the demo. */
export function moveOf(type: StockInType, qty: number): { type: 'Opening' | 'Purchase' | 'Adjustment'; qty: number } {
  if (type === 'Opening') return { type: 'Opening', qty };
  if (type === 'Purchase') return { type: 'Purchase', qty };
  return { type: 'Adjustment', qty: type === 'Damage' ? -qty : qty };
}

/**
 * The money taken with a bill, as one payment or split over two modes (part UPI, the rest cash).
 * The second mode's amount is typed in; the first mode takes the rest, so the two always add up.
 * Returns an error text when the split does not fit the amount.
 */
export function splitPays(date: string, amt: number, mode: string, mode2?: string | null, amt2?: string | number | null): { date: string; amt: number; mode: string }[] | string {
  if (!mode2) return [{ date, amt, mode }];
  const second = r2(Number(amt2));
  if (mode2 === mode) return 'Choose two different payment modes.';
  if (!(second > 0)) return `Enter the amount paid by ${mode2}.`;
  if (!(second < amt)) return `The ${mode2} amount must be less than the ${amt} being paid. If it is all ${mode2}, remove the split.`;
  return [{ date, amt: r2(amt - second), mode }, { date, amt: second, mode: mode2 }];
}
