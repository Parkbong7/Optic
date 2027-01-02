// Six-month checkup reminder (PDF p.3): a daily job that finds customers whose next checkup
// date has arrived, skips anyone opted out, already reminded or with a visit booked, sends the
// approved template, and re-tries yesterday's failures.

import { Timestamp } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { runBalanceReminders, type BalanceSummary } from './balance.js';
import { COL, REGION, TIME_ZONE, WHATSAPP_TOKEN, company, db, waSettings, type WaSettings } from './config.js';
import { PlanBlocked, createAndSend, deliver, markSkipped, messagesCol, type MessageDoc } from './messages.js';
import { shopPlan } from './plan.js';
import { featureOn, stopReason } from './planRules.js';
import {
  OPEN_APPT_STATUSES,
  istParts,
  lastCheckupQueryLimit,
  reminderId,
  reminderSkip,
  shouldRunToday,
  waPhone,
  type ReminderCustomer,
  type Skip,
} from './rules.js';
import { reminderParams, type Shop } from './templates.js';

export interface RunSummary {
  date: string;
  sent: number;
  failed: number;
  skipped: Partial<Record<Skip, number>>;
  retried: number;
}

/** Open appointments for a customer from today on. */
async function openVisitDates(custId: string, today: string): Promise<string[]> {
  const snap = await db.collection(COL.appointments).where('cust', '==', custId).where('date', '>=', today).get();
  return snap.docs.filter((d) => OPEN_APPT_STATUSES.includes(String(d.get('status')))).map((d) => String(d.get('date')));
}

/** Checks one customer and sends a reminder if it is due. */
export async function remindCustomer(
  custId: string,
  c: ReminderCustomer & { name?: string },
  wa: WaSettings,
  shop: Shop,
  today: string,
  by: string,
): Promise<'sent' | 'failed' | Skip> {
  const id = c.lastCheckup ? reminderId(custId, c.lastCheckup) : '';
  const reminded = id ? (await messagesCol().doc(id).get()).exists : false;
  const skip = reminderSkip({
    customer: c,
    months: wa.months,
    today,
    reminded,
    openVisitDates: reminded ? [] : await openVisitDates(custId, today),
  });
  if (skip) return skip;
  let result: Awaited<ReturnType<typeof createAndSend>>;
  try {
    result = await createAndSend(
    id,
    {
      cust: custId,
      kind: 'reminder',
      type: 'Checkup reminder',
      to: waPhone(c.phone) as string,
      template: wa.template,
      params: reminderParams(c.name ?? '', c.lastCheckup as string, shop),
      ref: c.lastCheckup as string,
      by,
    },
    wa,
  );
  } catch (e) {
    if (e instanceof PlanBlocked) return 'plan limit';
    throw e;
  }
  return result === 'exists' ? 'already reminded' : result;
}

/** Re-sends messages whose retry date has come, after checking they still make sense. */
async function retryFailed(wa: WaSettings, today: string): Promise<number> {
  const [failed, stuck] = await Promise.all([
    messagesCol().where('nextRetry', '<=', today).get(),
    // Left Queued by a run that stopped between saving and sending.
    messagesCol().where('status', '==', 'Queued').get(),
  ]);
  let n = 0;
  for (const doc of [...failed.docs, ...stuck.docs]) {
    const m = doc.data() as MessageDoc;
    // Typed replies are never re-sent by themselves: staff type them again if needed.
    if (m.kind === 'chat') continue;
    if (m.status === 'Queued' && Date.now() - m.createdAt.toMillis() < 10 * 60 * 1000) continue;
    // Nor are balance reminders: by now the customer may have paid. Staff send a new one from the bill.
    if (m.kind === 'balance') {
      if (m.status === 'Queued') await markSkipped(doc.ref, 'Not sent in time. Send it again from the bill.');
      else await doc.ref.update({ nextRetry: null });
      continue;
    }
    const cust = (await db.collection(COL.customers).doc(m.cust).get()).data() as (ReminderCustomer & { name?: string }) | undefined;
    if (!cust?.optIn) {
      await markSkipped(doc.ref, 'Customer opted out');
      continue;
    }
    if (m.kind === 'reminder') {
      if (cust.lastCheckup !== m.ref) {
        await markSkipped(doc.ref, 'A newer checkup was saved');
        continue;
      }
      const skip = reminderSkip({ customer: cust, months: wa.months, today, reminded: false, openVisitDates: await openVisitDates(m.cust, today) });
      if (skip) {
        await markSkipped(doc.ref, `Not sent: ${skip}`);
        continue;
      }
    }
    await deliver(doc.ref, wa);
    n++;
  }
  return n;
}

/** The whole daily run. Also used by the "Run today's reminders" button. */
export async function runReminders(by: string, now = new Date()): Promise<RunSummary> {
  const wa = await waSettings();
  const shop = await company();
  const { date: today } = istParts(now);
  const summary: RunSummary = { date: today, sent: 0, failed: 0, skipped: {}, retried: 0 };
  if (!wa.on) return summary;
  // Not in the plan, the subscription is paused, or WhatsApp is switched off: nothing to send or retry today.
  const plan = await shopPlan();
  if (stopReason(plan) || !featureOn(plan, 'reminders')) return summary;

  summary.retried = await retryFailed(wa, today);

  // Query on lastCheckup rather than nextCheckup so a change of "months" in Settings applies at once.
  const snap = await db
    .collection(COL.customers)
    .where('optIn', '==', true)
    .where('lastCheckup', '<=', lastCheckupQueryLimit(today, wa.months))
    .get();
  for (const doc of snap.docs) {
    try {
      const r = await remindCustomer(doc.id, doc.data() as ReminderCustomer & { name?: string }, wa, shop, today, by);
      if (r === 'sent') summary.sent++;
      else if (r === 'failed') summary.failed++;
      else summary.skipped[r] = (summary.skipped[r] ?? 0) + 1;
      // This month's reminders are used up: the rest wait for next month.
      if (r === 'plan limit') break;
    } catch (e) {
      summary.failed++;
      logger.error('Reminder error', { cust: doc.id, error: String(e) });
    }
  }
  return summary;
}

/**
 * Fires every 15 minutes and runs once a day, at the first firing at or after the send time
 * in Settings (again if that time is moved to later the same day). Claiming the day in a transaction stops two firings from both running.
 */
export const dailyReminders = onSchedule(
  { schedule: '*/15 * * * *', timeZone: TIME_ZONE, region: REGION, secrets: [WHATSAPP_TOKEN], timeoutSeconds: 540, retryCount: 0 },
  async () => {
    const ref = db.collection(COL.settings).doc('whatsapp');
    const { date, time } = istParts(new Date());
    const claimed = await db.runTransaction(async (tx) => {
      const wa = (await tx.get(ref)).data() as (Partial<WaSettings> & { lastRunAt?: Timestamp }) | undefined;
      const lastTime = wa?.lastRunAt ? istParts(wa.lastRunAt.toDate()).time : null;
      if ((!wa?.on && !wa?.autoBalance) || !shouldRunToday(time, wa.time ?? '10:00', date, wa.lastRunDate ?? null, lastTime)) return false;
      tx.update(ref, { lastRunDate: date, lastRunAt: Timestamp.now() });
      return true;
    });
    if (!claimed) return;
    // First, and on its own: a problem here must not stop the checkup reminders.
    let balances: BalanceSummary | null = null;
    try {
      balances = await runBalanceReminders();
      logger.info('Balance reminders done', balances);
    } catch (e) {
      logger.error('Balance reminders failed', { error: String(e) });
    }
    const summary = await runReminders('system');
    await ref.update({ lastRunSummary: { ...summary, balances } });
    logger.info('Daily reminders done', summary);
  },
);
