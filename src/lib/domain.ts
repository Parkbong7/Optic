// Customer, checkup, reminder and stock rules. Reads the database state; never mutates it.

import type { Buyer, Customer, DbState, Exam, Invoice, Msg, Product, Stage } from '../types';
import { balance } from './billing';
import { addMonths, fmtDate, inr, today } from './format';

export const STAGE_LEVEL: Record<Stage, number> = { Clear: 0, Mild: 1, Moderate: 2, Severe: 3 };

/** Oldest first; checkups of the same day in the order they were saved. */
export const examOrder = (a: Exam, b: Exam): number =>
  a.date !== b.date ? (a.date < b.date ? -1 : 1) : (a.createdAt ?? 0) - (b.createdAt ?? 0);

export const examsOf = (s: DbState, custId: string): Exam[] => s.exams.filter((e) => e.cust === custId).sort(examOrder);

export const latestExam = (s: DbState, custId: string): Exam | undefined => examsOf(s, custId).at(-1);

/** Next checkup = last checkup + reminder months (PDF p.3, step 1). */
export const nextDue = (s: DbState, custId: string): string => {
  const e = latestExam(s, custId);
  return e ? addMonths(e.date, s.wa.months) : '';
};

/** A reminder already went out after the last checkup. */
export const alreadyReminded = (s: DbState, custId: string): boolean => {
  const e = latestExam(s, custId);
  return !!e && s.msgs.some((m) => m.cust === custId && m.type === 'Checkup reminder' && m.date >= e.date);
};

export type CheckupStatus = 'Up to date' | 'Checkup due' | 'No checkup yet';
export const checkupStatus = (s: DbState, custId: string, now = today()): CheckupStatus => {
  const d = nextDue(s, custId);
  return !d ? 'No checkup yet' : d <= now ? 'Checkup due' : 'Up to date';
};

/** Customers who should get a reminder today (PDF p.3, step 3 skip rules). */
export const dueList = (s: DbState, now = today()) =>
  s.customers.filter((c) => c.optIn && checkupStatus(s, c.id, now) === 'Checkup due' && !alreadyReminded(s, c.id));

export type ConditionStatus = 'New' | 'Worse' | 'Improving' | 'Stable' | 'Resolved';

export interface ConditionRow {
  name: string;
  /** Stage per visit, oldest first. '' = not seen at that visit. */
  st: string[];
  status: ConditionStatus;
}

/** Condition tracker: every condition across every visit (PDF p.2, p.6). */
export function trackConditions(s: DbState, custId: string): { ex: Exam[]; rows: ConditionRow[] } {
  const ex = examsOf(s, custId);
  const m = new Map<string, string[]>();
  ex.forEach((e, i) =>
    e.conds.forEach((c) => {
      const k = `${c.name}, ${c.eye.toLowerCase()}${c.eye === 'Both' ? ' eyes' : ' eye'}`;
      if (!m.has(k)) m.set(k, Array<string>(ex.length).fill(''));
      const arr = m.get(k);
      if (arr) arr[i] = c.stage;
    }),
  );
  const rows = [...m].map(([name, raw]) => {
    const first = raw.findIndex(Boolean);
    const st = raw.map((x, i) => x || (i > first ? 'Clear' : ''));
    const a = STAGE_LEVEL[(st.at(-2) ?? 'Clear') as Stage] ?? 0;
    const b = STAGE_LEVEL[(st.at(-1) ?? 'Clear') as Stage] ?? 0;
    const status: ConditionStatus =
      b === 0 ? 'Resolved' : first === st.length - 1 ? 'New' : b > a ? 'Worse' : b < a ? 'Improving' : 'Stable';
    return { name, st, status };
  });
  return { ex, rows };
}

export type StockStatus = 'In stock' | 'Low stock' | 'Out of stock';
export const stockStatus = (p: Product, qty: number): StockStatus =>
  qty <= 0 ? 'Out of stock' : qty <= p.min ? 'Low stock' : 'In stock';

export const goods = (s: DbState): Product[] => s.products.filter((p) => !p.service);

export const findCustomer = (s: DbState, id: string) => s.customers.find((c) => c.id === id);
/** The customer's name. A deleted customer's name is read from their bills and lens orders. */
export const customerName = (s: DbState, id: string): string => {
  if (!id) return 'Walk-in customer';
  const kept = (x: { cust: string; buyer?: Buyer }) => x.cust === id && !!x.buyer;
  return findCustomer(s, id)?.name ?? (s.invoices.find(kept) ?? s.orders.find(kept))?.buyer?.name ?? 'Walk-in customer';
};

/** Who a bill is made out to: the customer, or the copy kept on the bill once they are deleted. */
export const billedTo = (s: DbState, i: Invoice): Customer | Buyer | undefined => findCustomer(s, i.cust) ?? i.buyer;

/** Why this customer cannot be deleted now, or null. The server checks the same (functions/src/customers.ts). */
export function deleteBlock(s: DbState, custId: string): string | null {
  const bills = s.invoices.filter((i) => i.cust === custId);
  const owing = bills.find((i) => balance(i) > 0);
  if (owing) return `Bill ${owing.no} still has a balance. Collect it or cancel the bill first.`;
  const cancelled = new Set(bills.filter((i) => i.cancelled).map((i) => i.no));
  if (s.orders.some((o) => o.cust === custId && o.status !== 'Delivered' && !cancelled.has(o.inv))) return 'A lens order is not delivered yet. Finish it first.';
  return null;
}

/** The label of a bill's balance reminders in the message log. Same as the server (functions/src/callables.ts). */
export const balanceMsgType = (i: Pick<Invoice, 'no'>): string => `Balance reminder ${i.no}`;

/** The newest balance reminder for a bill. */
export const lastBalanceReminder = (s: DbState, i: Invoice): Msg | undefined =>
  s.msgs.filter((m) => m.cust === i.cust && m.type === balanceMsgType(i)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))[0];

/** A bill is reminded at most once a day. One that failed can be sent again. */
export function remindedToday(s: DbState, i: Invoice, now = today()): boolean {
  const m = lastBalanceReminder(s, i);
  return !!m && m.date === now && m.status !== 'Failed';
}

/** Bills with money still due, oldest first. */
export const owedBills = (s: DbState): Invoice[] =>
  s.invoices.filter((i) => i.cust && balance(i) > 0).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

/** Demo: the balance reminder as the customer would see it. Live messages carry the server's text. */
export const balanceText = (s: DbState, i: Invoice): string =>
  `Hello ${customerName(s, i.cust)}, a balance of ${inr(balance(i))} is due on your bill ${i.no} from ${s.company.name}. Please pay at the shop, or call ${s.company.phone} if you have any questions. If you have already paid, please ignore this message. Reply STOP to stop these messages.`;

/** WhatsApp template preview, filling {{1}}..{{4}} (PDF p.7, reference settings). */
export function renderTemplate(s: DbState, custId: string | undefined): string {
  const c = custId ? findCustomer(s, custId) : undefined;
  const e = c ? latestExam(s, c.id) : undefined;
  const lastDate = fmtDate(e ? e.date : addMonths(today(), -s.wa.months));
  return s.wa.text
    .replace(/\{\{1\}\}/g, c?.name ?? 'Customer')
    .replace(/\{\{2\}\}/g, s.company.name)
    .replace(/\{\{3\}\}/g, lastDate)
    .replace(/\{\{4\}\}/g, s.company.phone);
}
