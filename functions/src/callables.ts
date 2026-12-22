// Functions the app calls from its buttons. Each one checks the caller's role first,
// because the browser cannot be trusted to hide a button (PDF p.4).

import { getStorage } from 'firebase-admin/storage';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireAccess } from './access.js';
import { COL, REGION, WHATSAPP_TOKEN, company, db, waSettings } from './config.js';
import { audit, createAndSend, deliver, messagesCol, type MessageDoc } from './messages.js';
import { uploadPdf } from './meta.js';
import { runReminders, remindCustomer } from './reminders.js';
import { istParts, waPhone } from './rules.js';
import { billFileName, billParams } from './templates.js';

const opts = { region: REGION, secrets: [WHATSAPP_TOKEN], enforceAppCheck: process.env.ENFORCE_APP_CHECK === 'true' };

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v || v.length > 200) throw new HttpsError('invalid-argument', `Missing ${name}.`);
  return v;
};

/** "Run today's reminders" on the WhatsApp page. Same rules as the 10:00 job; never sends twice. */
export const runRemindersNow = onCall({ ...opts, timeoutSeconds: 540 }, async (req) => {
  const { uid, name: who } = await requireAccess(req, 'whatsapp', 2);
  const wa = await waSettings();
  if (!wa.on) throw new HttpsError('failed-precondition', 'Turn the reminder on first.');
  const summary = await runReminders(uid);
  await audit(who, 'Reminders run by hand', `${summary.sent} sent, ${summary.failed} failed`);
  return summary;
});

/** "Send now" for one customer in the Due now list. */
export const sendReminderNow = onCall(opts, async (req) => {
  const { uid, name: who } = await requireAccess(req, 'whatsapp', 2);
  const custId = str(req.data?.customerId, 'customer');
  const snap = await db.collection(COL.customers).doc(custId).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Customer not found.');
  const result = await remindCustomer(custId, snap.data() ?? {}, await waSettings(), await company(), istParts(new Date()).date, uid);
  if (result === 'sent' || result === 'failed') await audit(who, `Reminder ${result}`, String(snap.get('name') ?? custId));
  return { result };
});

/** "Try again" on a failed message in the log. */
export const retryMessage = onCall(opts, async (req) => {
  const { name: who } = await requireAccess(req, 'whatsapp', 2);
  const ref = messagesCol().doc(str(req.data?.messageId, 'message'));
  const m = (await ref.get()).data() as MessageDoc | undefined;
  if (!m) throw new HttpsError('not-found', 'Message not found.');
  if (m.status !== 'Failed') throw new HttpsError('failed-precondition', 'Only a failed message can be tried again.');
  const c = (await db.collection(COL.customers).doc(m.cust).get()).data();
  if (!c?.optIn) throw new HttpsError('failed-precondition', 'This customer has opted out.');
  const result = await deliver(ref, await waSettings());
  await audit(who, 'Message tried again', m.type);
  return { result };
});

/**
 * "Send on WhatsApp" on a bill (PDF p.7, bill sharing). The app first saves the bill PDF to
 * Storage at bills/{invoiceId}.pdf; this function uploads it to Meta and sends the bill template
 * with the PDF attached. A bill can be sent again; each send is its own log entry.
 */
export const sendBill = onCall(opts, async (req) => {
  const { uid, name: who } = await requireAccess(req, 'invoices', 2);
  const invoiceId = str(req.data?.invoiceId, 'bill');
  const inv = (await db.collection(COL.invoices).doc(invoiceId).get()).data();
  if (!inv) throw new HttpsError('not-found', 'Bill not found.');
  if (inv.cancelled) throw new HttpsError('failed-precondition', 'This bill is cancelled.');
  const c = inv.cust ? (await db.collection(COL.customers).doc(String(inv.cust)).get()).data() : undefined;
  if (!c) throw new HttpsError('failed-precondition', 'This bill has no customer.');
  if (!c.optIn) throw new HttpsError('failed-precondition', 'This customer has not agreed to WhatsApp messages.');
  const to = waPhone(c.phone as string | undefined);
  if (!to) throw new HttpsError('failed-precondition', "The customer's phone number is not a valid mobile number.");

  const wa = await waSettings();
  if (!wa.phoneId) throw new HttpsError('failed-precondition', 'The Meta phone number ID is not set in Settings, WhatsApp.');
  const file = getStorage().bucket().file(String(inv.pdfPath ?? `bills/${invoiceId}.pdf`));
  const [exists] = await file.exists();
  if (!exists) throw new HttpsError('failed-precondition', 'The bill PDF has not been saved yet.');
  const [bytes] = await file.download();
  const no = String(inv.no ?? invoiceId);
  const filename = billFileName(no);
  const mediaId = await uploadPdf(wa.phoneId, bytes, filename).catch((e: Error) => {
    throw new HttpsError('unavailable', `WhatsApp did not accept the PDF: ${e.message}`);
  });

  const result = await createAndSend(
    `bill_${invoiceId}_${Date.now()}`,
    {
      cust: String(inv.cust),
      kind: 'bill',
      type: `Bill ${no}`,
      to,
      template: wa.billTemplate,
      params: billParams(String(c.name ?? ''), no, Number(inv.total ?? 0), await company()),
      header: { type: 'document', mediaId, filename },
      ref: invoiceId,
      by: uid,
    },
    wa,
  );
  await audit(who, result === 'sent' ? 'Bill sent on WhatsApp' : 'Bill WhatsApp send failed', no);
  return { result };
});
