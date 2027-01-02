// Reads the shop's plan (settings/plan) and keeps the WhatsApp usage counters the plan limits
// and the Optimize admin panel read: usage/YYYY-MM-DD and usage/YYYY-MM, India time.

import { FieldValue, Timestamp, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { COL, db } from './config.js';
import { blockReason, planOf, usageOf, type ShopPlan, type UsageCounts } from './planRules.js';
import { istParts } from './rules.js';

export const USAGE = 'usage';

export async function shopPlan(): Promise<ShopPlan | null> {
  const snap = await db.collection(COL.settings).doc('plan').get();
  return planOf(snap.data());
}

const dayRef = (date: string) => db.collection(USAGE).doc(date);
const monthRef = (date: string) => db.collection(USAGE).doc(date.slice(0, 7));

/** Today's and this month's counters, read inside a transaction. */
export async function usageIn(tx: Transaction, date: string): Promise<{ day: UsageCounts; month: UsageCounts }> {
  const [d, m] = await Promise.all([tx.get(dayRef(date)), tx.get(monthRef(date))]);
  return { day: usageOf(d.data()), month: usageOf(m.data()) };
}

/** Adds one message of this kind to today's and this month's counters. */
export function countUsage(tx: Transaction, kind: keyof UsageCounts, date: string) {
  const add = { [kind]: FieldValue.increment(1), updatedAt: Timestamp.now() };
  tx.set(dayRef(date), { date, month: date.slice(0, 7), ...add }, { merge: true });
  tx.set(monthRef(date), { month: date.slice(0, 7), ...add }, { merge: true });
}

/** Same as countUsage, outside a transaction (incoming replies). */
export async function countUsageNow(kind: keyof UsageCounts, date: string) {
  await db.runTransaction(async (tx) => countUsage(tx, kind, date));
}

/**
 * For buttons: stops early with a clear message when the plan would refuse the message,
 * before any work such as uploading a PDF. The send itself checks again in a transaction.
 */
export async function assertCanSend(kind: 'reminder' | 'pickup' | 'bill' | 'report' | 'balance' | 'chat') {
  const plan = await shopPlan();
  if (!plan) return;
  const date = istParts(new Date()).date;
  const [d, m] = await Promise.all([dayRef(date).get(), monthRef(date).get()]);
  const reason = blockReason(plan, kind, usageOf(d.data()), usageOf(m.data()));
  if (reason) throw new HttpsError('resource-exhausted', reason);
}
