// Daily totals (PDF p.5, counters and dailyTotals: "keeps long reports fast and cheap") and
// the monthly repeat of expenses. Pure functions; the nightly job in jobs.ts stores the results.

import { addMonths } from './rules.js';
import { r2 } from './billing.js';

export interface InvoiceForTotals {
  date: string;
  gst: boolean;
  cancelled: boolean;
  total: number;
  taxable: number;
  tax: number;
  disc: number;
  lines: { qty: number; cost: number }[];
  pays: { date: string; amt: number; mode: string }[];
}

export interface ExpenseForTotals {
  date: string;
  amt: number;
  status: string;
}

export interface DayTotals {
  date: string;
  bills: number;
  gstBills: number;
  cancelled: number;
  sales: number;
  taxable: number;
  tax: number;
  discount: number;
  /** Cost of the goods sold, from the cost copied into each bill line. */
  cogs: number;
  /** Sales before GST minus cost of goods. */
  grossProfit: number;
  /** Money received that day, by payment mode, including balances on older bills. */
  collected: number;
  byMode: Record<string, number>;
  expensesPaid: number;
  expensesDue: number;
}

/**
 * Totals for one day. `billsOfDay` are bills dated that day; `billsPaidThatDay` are any bills
 * with a payment that day (they may be older). Cancelled bills count in neither sales nor money in.
 */
export function dayTotals(date: string, billsOfDay: InvoiceForTotals[], billsPaidThatDay: InvoiceForTotals[], expenses: ExpenseForTotals[]): DayTotals {
  const live = billsOfDay.filter((i) => i.date === date && !i.cancelled);
  const sum = (xs: number[]) => r2(xs.reduce((t, x) => t + x, 0));
  const taxable = sum(live.map((i) => i.taxable));
  const cogs = sum(live.flatMap((i) => i.lines.map((l) => l.qty * l.cost)));
  const byMode: Record<string, number> = {};
  for (const i of billsPaidThatDay) {
    if (i.cancelled) continue;
    for (const p of i.pays) if (p.date === date) byMode[p.mode] = r2((byMode[p.mode] ?? 0) + p.amt);
  }
  const ex = expenses.filter((e) => e.date === date);
  return {
    date,
    bills: live.length,
    gstBills: live.filter((i) => i.gst).length,
    cancelled: billsOfDay.filter((i) => i.date === date && i.cancelled).length,
    sales: sum(live.map((i) => i.total)),
    taxable,
    tax: sum(live.map((i) => i.tax)),
    discount: sum(live.map((i) => i.disc)),
    cogs,
    grossProfit: r2(taxable - cogs),
    collected: sum(Object.values(byMode)),
    byMode,
    expensesPaid: sum(ex.filter((e) => e.status === 'Paid').map((e) => e.amt)),
    expensesDue: sum(ex.filter((e) => e.status !== 'Paid').map((e) => e.amt)),
  };
}

/** First and last day of the month before `date`'s month. */
export function previousMonth(date: string): { from: string; to: string; key: string } {
  const first = `${date.slice(0, 7)}-01`;
  const from = addMonths(first, -1);
  const [y = 1970, m = 1] = from.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from, to: `${from.slice(0, 7)}-${String(last).padStart(2, '0')}`, key: from.slice(0, 7) };
}

/** A repeating expense's copy for the month of `today`: same day of month (clamped), marked Due. */
export function repeatDate(sourceDate: string, today: string): string {
  return addMonths(sourceDate, 1).slice(0, 7) === today.slice(0, 7) ? addMonths(sourceDate, 1) : `${today.slice(0, 7)}-${sourceDate.slice(8, 10)}`;
}
