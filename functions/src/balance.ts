// Balance reminders: a WhatsApp message about money still due on a bill. Staff can send one by
// hand (callables.ts, sendBalanceReminder), and when Settings, WhatsApp says so the daily job
// sends one every 3 days until the bill is paid.

import { logger } from 'firebase-functions';
import { COL, company, db, waSettings, type WaSettings } from './config.js';
import { PlanBlocked, createAndSend, deliver, messagesCol } from './messages.js';
import { shopPlan, usageIn } from './plan.js';
import { autoBalanceRoom, stopReason } from './planRules.js';
import { balanceReminderOn, istParts, waPhone } from './rules.js';
import { balanceOf } from './sales.js';
import { balanceParams, messageText, type Shop } from './templates.js';

/** Why a balance reminder cannot go out for this bill. The text is shown to staff. */
export class BalanceBlocked extends Error {}

/**
 * Sends one reminder for a bill. The bill and the customer are read again here, so a payment or a
 * STOP reply just before counts. At most one a day per bill (the document ID); one that failed
 * today is sent again under the same ID. Throws BalanceBlocked or PlanBlocked.
 */
export async function remindBalance(invoiceId: string, wa: WaSettings, shop: Shop, by: string): Promise<{ result: 'sent' | 'failed' | 'exists'; no: string }> {
  const inv = (await db.collection(COL.invoices).doc(invoiceId).get()).data();
  if (!inv) throw new BalanceBlocked('Bill not found.');
  if (inv.cancelled) throw new BalanceBlocked('This bill is cancelled.');
  const left = balanceOf(Number(inv.total ?? 0), inv.pays ?? []);
  if (!(left > 0)) throw new BalanceBlocked('This bill is fully paid.');
  const c = inv.cust ? (await db.collection(COL.customers).doc(String(inv.cust)).get()).data() : undefined;
  if (!c) throw new BalanceBlocked('This bill has no customer.');
  if (!c.optIn) throw new BalanceBlocked('This customer has not agreed to WhatsApp messages.');
  const to = waPhone(c.phone as string | undefined);
  if (!to) throw new BalanceBlocked("The customer's phone number is not a valid mobile number.");
  if (!wa.phoneId) throw new BalanceBlocked('The Meta phone number ID is not set in Settings, WhatsApp.');

  const no = String(inv.no ?? invoiceId);
  const params = balanceParams(String(c.name ?? ''), left, no, shop);
  const id = `balance_${invoiceId}_${istParts(new Date()).date}`;
  const ref = messagesCol().doc(id);
  if ((await ref.get()).get('status') === 'Failed') {
    // Already counted against the plan. The number, balance or template name may have changed since.
    const stop = stopReason(await shopPlan());
    if (stop) throw new PlanBlocked(stop);
    await ref.update({ to, params, text: messageText('balance', params), template: wa.balanceTemplate, lang: wa.lang });
    return { result: await deliver(ref, wa), no };
  }
  const result = await createAndSend(
    id,
    { cust: String(inv.cust), kind: 'balance', type: `Balance reminder ${no}`, to, template: wa.balanceTemplate, params, ref: invoiceId, by },
    wa,
  );
  return { result, no };
}

export interface BalanceSummary {
  sent: number;
  failed: number;
  /** Due today but left for tomorrow, so bills still have room in the day's message limit. */
  waiting: number;
}

/** The automatic run, once a day from the reminder job: every bill whose reminder date has come. */
export async function runBalanceReminders(now = new Date()): Promise<BalanceSummary> {
  const summary: BalanceSummary = { sent: 0, failed: 0, waiting: 0 };
  const wa = await waSettings();
  if (!wa.autoBalance || !wa.phoneId) return summary;
  const plan = await shopPlan();
  if (stopReason(plan)) return summary;
  const { date: today } = istParts(now);

  // The balance is not a stored field, so the unpaid bills are picked out here.
  const bills = await db.collection(COL.invoices).select('date', 'cust', 'total', 'pays', 'cancelled').get();
  const due: { id: string; on: string }[] = [];
  const agreed = new Map<string, boolean>();
  for (const b of bills.docs) {
    const cust = String(b.get('cust') ?? '');
    if (!cust || b.get('cancelled') || !(balanceOf(Number(b.get('total') ?? 0), b.get('pays') ?? []) > 0)) continue;
    if (!agreed.has(cust)) agreed.set(cust, (await db.collection(COL.customers).doc(cust).get()).get('optIn') === true);
    if (!agreed.get(cust)) continue;
    // Reminders sent by hand count too. A failed one is tried again after the same 3 days.
    const before = await messagesCol().where('ref', '==', b.id).get();
    const dates = before.docs.filter((m) => m.get('kind') === 'balance').map((m) => String(m.get('date')));
    const on = balanceReminderOn(String(b.get('date')), dates);
    if (on <= today) due.push({ id: b.id, on });
  }
  // Longest waiting first, so nobody is left out when the day's room is used up.
  due.sort((a, b) => a.on.localeCompare(b.on));

  const { day } = await db.runTransaction((tx) => usageIn(tx, today));
  const room = autoBalanceRoom(plan, day);
  const shop = await company();
  for (const [i, b] of due.entries()) {
    if (summary.sent + summary.failed >= room) {
      summary.waiting = due.length - i;
      break;
    }
    try {
      const { result } = await remindBalance(b.id, wa, shop, 'system');
      if (result !== 'exists') summary[result]++;
    } catch (e) {
      // Paid, cancelled or opted out a moment ago, or no valid mobile number: nothing to send.
      if (e instanceof BalanceBlocked) continue;
      if (e instanceof PlanBlocked) {
        summary.waiting = due.length - i;
        break;
      }
      summary.failed++;
      logger.error('Balance reminder error', { invoice: b.id, error: String(e) });
    }
  }
  return summary;
}
