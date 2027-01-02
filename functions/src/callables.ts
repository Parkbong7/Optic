// Functions the app calls from its buttons. Each one checks the caller's role first,
// because the browser cannot be trusted to hide a button (PDF p.4).

import { Timestamp } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { logger } from 'firebase-functions';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireAccess } from './access.js';
import { BalanceBlocked, remindBalance } from './balance.js';
import { COL, REGION, WHATSAPP_TOKEN, company, db, waSettings } from './config.js';
import { PlanBlocked, audit, createAndSend, deliver, messagesCol, type MessageDoc } from './messages.js';
import { assertCanSend, countUsageNow, shopPlan } from './plan.js';
import { stopReason } from './planRules.js';
import { MetaError, sendText, uploadPdf } from './meta.js';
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
  await assertCanSend('reminder');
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
  await assertCanSend('reminder');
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
  if (m.kind === 'chat') throw new HttpsError('failed-precondition', 'Type the reply again in the chat.');
  if (m.kind === 'balance') throw new HttpsError('failed-precondition', 'Send the balance reminder again from the bill.');
  const c = (await db.collection(COL.customers).doc(m.cust).get()).data();
  if (!c?.optIn) throw new HttpsError('failed-precondition', 'This customer has opted out.');
  const stop = stopReason(await shopPlan());
  if (stop) throw new HttpsError('resource-exhausted', stop);
  const result = await deliver(ref, await waSettings());
  await audit(who, 'Message tried again', m.type);
  return { result };
});

/**
 * "Send on WhatsApp" on a bill (PDF p.7, bill sharing). The app sends the bill PDF with the call; this
 * function keeps a copy in Storage at bills/{invoiceId}.pdf, uploads it to Meta and sends the bill template
 * with the PDF attached. A bill can be sent again; each send is its own log entry.
 */
/** A PDF sent with the call, as base64. At most 2 MB, and it must be a PDF. */
export function pdfBytes(b64: string, what = 'bill'): Buffer {
  if (b64.length > 2.8 * 1024 * 1024) throw new HttpsError('invalid-argument', `The ${what} PDF is too large.`);
  const bytes = Buffer.from(b64, 'base64');
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new HttpsError('invalid-argument', `The ${what} PDF could not be read. Try again.`);
  return bytes;
}

export const sendBill = onCall(opts, async (req) => {
  // The customer is waiting at the counter: steps that do not need each other run together.
  const started = Date.now();
  const { uid, name: who } = await requireAccess(req, 'invoices', 2);
  const invoiceId = str(req.data?.invoiceId, 'bill');
  const [invSnap, wa, shop] = await Promise.all([db.collection(COL.invoices).doc(invoiceId).get(), waSettings(), company(), assertCanSend('bill')]);
  const inv = invSnap.data();
  if (!inv) throw new HttpsError('not-found', 'Bill not found.');
  if (inv.cancelled) throw new HttpsError('failed-precondition', 'This bill is cancelled.');
  const c = inv.cust ? (await db.collection(COL.customers).doc(String(inv.cust)).get()).data() : undefined;
  if (!c) throw new HttpsError('failed-precondition', 'This bill has no customer.');
  if (!c.optIn) throw new HttpsError('failed-precondition', 'This customer has not agreed to WhatsApp messages.');
  const to = waPhone(c.phone as string | undefined);
  if (!to) throw new HttpsError('failed-precondition', "The customer's phone number is not a valid mobile number.");

  if (!wa.phoneId) throw new HttpsError('failed-precondition', 'The Meta phone number ID is not set in Settings, WhatsApp.');
  const checked = Date.now();
  const file = getStorage().bucket().file(String(inv.pdfPath ?? `bills/${invoiceId}.pdf`));
  let bytes: Buffer;
  let copy: Promise<unknown> = Promise.resolve();
  if (typeof req.data?.pdf === 'string') {
    // The app sends the PDF with the call; the server keeps a copy. No browser upload, so no Storage rules involved.
    bytes = pdfBytes(req.data.pdf);
    copy = file.save(bytes, { contentType: 'application/pdf', resumable: false });
  } else {
    // Older app versions upload the PDF to Storage first.
    const [exists] = await file.exists();
    if (!exists) throw new HttpsError('failed-precondition', 'The bill PDF has not been saved yet.');
    [bytes] = await file.download();
  }
  const no = String(inv.no ?? invoiceId);
  const filename = billFileName(no);
  const [mediaId] = await Promise.all([
    uploadPdf(wa.phoneId, bytes, filename).catch((e: Error) => {
      throw new HttpsError('unavailable', `WhatsApp did not accept the PDF: ${e.message}`);
    }),
    copy,
  ]);
  const uploaded = Date.now();

  const result = await createAndSend(
    `bill_${invoiceId}_${Date.now()}`,
    {
      cust: String(inv.cust),
      kind: 'bill',
      type: `Bill ${no}`,
      to,
      template: wa.billTemplate,
      params: billParams(String(c.name ?? ''), no, Number(inv.total ?? 0), shop),
      header: { type: 'document', mediaId, filename },
      ref: invoiceId,
      by: uid,
    },
    wa,
  ).catch((e) => {
    throw e instanceof PlanBlocked ? new HttpsError('resource-exhausted', e.message) : e;
  });
  const done = Date.now();
  logger.info('Bill send time', { invoiceId, result, totalMs: done - started, checksMs: checked - started, pdfMs: uploaded - checked, sendMs: done - uploaded });
  await audit(who, result === 'sent' ? 'Bill sent on WhatsApp' : 'Bill WhatsApp send failed', no);
  return { result };
});

/**
 * "Send balance reminder" on a bill and in WhatsApp, Balance due. The balance is worked out here from
 * the saved bill. One reminder per bill per day (the document ID); one that failed today can be sent again.
 */
export const sendBalanceReminder = onCall(opts, async (req) => {
  const { uid, name: who } = await requireAccess(req, 'invoices', 2);
  const invoiceId = str(req.data?.invoiceId, 'bill');
  const { result, no } = await remindBalance(invoiceId, await waSettings(), await company(), uid).catch((e) => {
    if (e instanceof BalanceBlocked) throw new HttpsError('failed-precondition', e.message);
    throw e instanceof PlanBlocked ? new HttpsError('resource-exhausted', e.message) : e;
  });
  if (result !== 'exists') await audit(who, result === 'sent' ? 'Balance reminder sent' : 'Balance reminder failed', no);
  return { result };
});

/** WhatsApp allows a typed (non-template) message only this long after the customer's last message. */
export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * The reply box in WhatsApp, Chats. Sends what staff typed, as long as the customer wrote to the
 * shop in the last 24 hours. The app's request ID is the document ID, so a double tap sends once.
 */
export const sendReply = onCall(opts, async (req) => {
  const { uid, name: who } = await requireAccess(req, 'whatsapp', 2);
  const custId = str(req.data?.customerId, 'customer');
  const requestId = str(req.data?.requestId, 'request ID');
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) throw new HttpsError('invalid-argument', 'Bad request ID.');
  const text = typeof req.data?.text === 'string' ? req.data.text.trim() : '';
  if (!text) throw new HttpsError('invalid-argument', 'Type a message first.');
  if (text.length > 4000) throw new HttpsError('invalid-argument', 'The message is too long. Keep it under 4,000 characters.');
  await assertCanSend('chat');

  const wa = await waSettings();
  if (!wa.phoneId) throw new HttpsError('failed-precondition', 'The Meta phone number ID is not set in Settings, WhatsApp.');
  const recent = await messagesCol().where('cust', '==', custId).orderBy('createdAt', 'desc').limit(50).get();
  const last = recent.docs.map((d) => d.data() as MessageDoc).find((m) => m.kind === 'reply');
  if (!last || Date.now() - last.createdAt.toMillis() > REPLY_WINDOW_MS) {
    throw new HttpsError(
      'failed-precondition',
      'WhatsApp allows a typed reply only within 24 hours of the customer\'s last message. Wait for the customer to write, or send a reminder instead.',
    );
  }

  const ref = messagesCol().doc(`chat_${requestId}`);
  const now = Timestamp.now();
  const date = istParts(new Date()).date;
  const doc: MessageDoc = {
    cust: custId,
    kind: 'chat',
    type: 'Reply',
    date,
    to: last.to,
    template: '',
    lang: '',
    params: [],
    text,
    header: null,
    ref: last.metaId ?? '',
    status: 'Queued',
    metaId: null,
    attempts: 1,
    lastAttemptDate: date,
    nextRetry: null,
    error: null,
    errorCode: null,
    claimedAt: now,
    createdAt: now,
    updatedAt: now,
    by: uid,
  };
  try {
    await ref.create(doc);
  } catch (e) {
    if ((e as { code?: number }).code === 6 /* ALREADY_EXISTS */) return { result: 'exists' as const };
    throw e;
  }
  await countUsageNow('chat', date);
  const name = String((await db.collection(COL.customers).doc(custId).get()).get('name') ?? custId);
  try {
    const metaId = await sendText(wa.phoneId, last.to, text);
    await ref.update({ status: 'Sent', metaId, claimedAt: null, updatedAt: Timestamp.now() });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await ref.update({ status: 'Failed', error, errorCode: e instanceof MetaError ? e.code : null, claimedAt: null, updatedAt: Timestamp.now() });
    await audit(who, 'WhatsApp reply failed', name);
    return { result: 'failed' as const, error };
  }
  await audit(who, 'WhatsApp reply sent', name);
  return { result: 'sent' as const };
});
