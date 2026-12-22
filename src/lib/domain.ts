// Customer, checkup, reminder and stock rules. Reads the database state; never mutates it.

import type { DbState, Exam, Product, Stage } from '../types';
import { addMonths, fmtDate, today } from './format';

export const STAGE_LEVEL: Record<Stage, number> = { Clear: 0, Mild: 1, Moderate: 2, Severe: 3 };

export const examsOf = (s: DbState, custId: string): Exam[] =>
  s.exams
    .filter((e) => e.cust === custId)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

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
export const customerName = (s: DbState, id: string): string => findCustomer(s, id)?.name ?? 'Walk-in customer';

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
