// Every WhatsApp message is a document in `messages` before it is sent (PDF p.5).
// The document ID is the duplicate guard, the attempt count drives retries, and the webhook
// later finds the document by Meta's message ID to record delivered, read or failed.

import { FieldValue, Timestamp, type DocumentReference } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { COL, db, type WaSettings } from './config.js';
import { MetaError, sendTemplate, uploadImage, type TemplateHeader } from './meta.js';
import { istParts, retryDate, type MsgStatus } from './rules.js';
import { messageText } from './templates.js';
import { countUsage, shopPlan, usageIn } from './plan.js';
import { blockReason, stopReason, usageKey } from './planRules.js';

/** balance: money still due on a bill; report: the eye report PDF; reply: a message the customer wrote; chat: a typed answer from the shop. */
export type MsgKind = 'reminder' | 'pickup' | 'bill' | 'report' | 'balance' | 'reply' | 'chat';

export interface MessageDoc {
  cust: string;
  kind: MsgKind;
  /** Label shown in the message log, matching the frontend demo ("Checkup reminder", "Bill GST-0012", ...). */
  type: string;
  /** India date the message was created. */
  date: string;
  to: string;
  template: string;
  lang: string;
  params: string[];
  /** What the customer sees: the template text with the values filled in, or the reply they sent. */
  text: string | null;
  header?: TemplateHeader | null;
  /** The record the message is about: exam date, lens order ID or invoice ID. */
  ref: string;
  status: MsgStatus;
  metaId: string | null;
  attempts: number;
  lastAttemptDate: string | null;
  /** India date of the next retry; null when none is planned. */
  nextRetry: string | null;
  error: string | null;
  errorCode: number | null;
  claimedAt: Timestamp | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  /** Who asked for it: a user ID, or "system" for the daily job and triggers. */
  by: string;
}

export const messagesCol = () => db.collection(COL.messages);

export type NewMessage = Pick<MessageDoc, 'cust' | 'kind' | 'type' | 'to' | 'template' | 'params' | 'ref' | 'by'> & {
  header?: TemplateHeader | null;
};

/** Not sent because of the shop's plan (limit used up, feature not in the plan, paused, or WhatsApp switched off). */
export class PlanBlocked extends Error {}

/**
 * Creates the message document under a fixed ID and sends it.
 * Returns 'exists' without sending when a message with that ID was already created.
 * Throws PlanBlocked, without creating anything, when the shop's plan does not allow it now,
 * so the same message can still go out once the limit resets.
 */
export async function createAndSend(id: string, m: NewMessage, wa: WaSettings): Promise<'sent' | 'failed' | 'exists'> {
  const ref = messagesCol().doc(id);
  const now = Timestamp.now();
  const today = istParts(new Date()).date;
  // Saved as already claimed for its first attempt, so it goes straight to Meta without a second transaction.
  const doc: MessageDoc = {
    ...m,
    text: messageText(m.kind, m.params),
    header: m.header ?? null,
    lang: wa.lang,
    date: today,
    status: 'Queued',
    metaId: null,
    attempts: 1,
    lastAttemptDate: today,
    nextRetry: null,
    error: null,
    errorCode: null,
    claimedAt: now,
    createdAt: now,
    updatedAt: now,
  };
  const plan = await shopPlan();
  const outcome = await db.runTransaction(async (tx) => {
    const [saved, { day, month }] = await Promise.all([tx.get(ref), usageIn(tx, doc.date)]);
    if (saved.exists) return 'exists' as const;
    const reason = blockReason(plan, m.kind, day, month);
    if (reason) return reason;
    tx.create(ref, doc);
    if (m.kind !== 'reply') countUsage(tx, usageKey(m.kind), doc.date);
    return 'created' as const;
  });
  if (outcome === 'exists') return 'exists';
  if (outcome !== 'created') throw new PlanBlocked(outcome);
  return transmit(ref, doc, wa, today);
}

const CLAIM_MS = 5 * 60 * 1000;

/**
 * Sends (or re-sends) a Queued or Failed message. A short claim stops two runs sending
 * the same document at once.
 */
export async function deliver(ref: DocumentReference, wa: WaSettings): Promise<'sent' | 'failed' | 'exists'> {
  // A paused subscription, or WhatsApp switched off, leaves the message as it is; the daily retry picks it up later.
  if (stopReason(await shopPlan())) return 'exists';
  const today = istParts(new Date()).date;
  const claimed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const d = snap.data() as MessageDoc | undefined;
    if (!d || (d.status !== 'Queued' && d.status !== 'Failed')) return null;
    if (d.claimedAt && Date.now() - d.claimedAt.toMillis() < CLAIM_MS) return null;
    tx.update(ref, {
      claimedAt: Timestamp.now(),
      attempts: FieldValue.increment(1),
      lastAttemptDate: today,
      nextRetry: null,
      updatedAt: Timestamp.now(),
    });
    return { ...d, attempts: d.attempts + 1 };
  });
  if (!claimed) return 'exists';
  return transmit(ref, claimed, wa, today);
}

/** Hands a claimed message to Meta and records the result. */
async function transmit(ref: DocumentReference, claimed: MessageDoc, wa: WaSettings, today: string): Promise<'sent' | 'failed'> {
  if (!wa.phoneId) {
    await markFailed(ref, claimed.attempts, 'The Meta phone number ID is not set in Settings, WhatsApp.', null, today);
    return 'failed';
  }
  try {
    // Added here and not saved on the message, so trying again uses the picture now in Settings.
    const header: TemplateHeader | null =
      claimed.kind === 'reminder' && wa.reminderImage
        ? { type: 'image', mediaId: await uploadImage(wa.phoneId, wa.reminderImage) }
        : (claimed.header ?? null);
    const metaId = await sendTemplate({
      phoneId: wa.phoneId,
      to: claimed.to,
      template: claimed.template,
      lang: claimed.lang || wa.lang,
      params: claimed.params,
      ...(header ? { header } : {}),
    });
    await ref.update({ status: 'Sent', metaId, error: null, errorCode: null, claimedAt: null, updatedAt: Timestamp.now() });
    logger.info('WhatsApp sent', { id: ref.id, metaId });
    return 'sent';
  } catch (e) {
    const code = e instanceof MetaError ? e.code : null;
    const msg = e instanceof Error ? e.message : String(e);
    await markFailed(ref, claimed.attempts, msg, code, today);
    logger.warn('WhatsApp send failed', { id: ref.id, code, msg });
    return 'failed';
  }
}

export async function markFailed(ref: DocumentReference, attempts: number, error: string, code: number | null, today: string) {
  await ref.update({
    status: 'Failed',
    error,
    errorCode: code,
    nextRetry: retryDate(attempts, code, today),
    claimedAt: null,
    updatedAt: Timestamp.now(),
  });
}

/** Ends a message without sending, e.g. a retry for a customer who has since opted out. */
export async function markSkipped(ref: DocumentReference, reason: string) {
  await ref.update({ status: 'Skipped', error: reason, nextRetry: null, claimedAt: null, updatedAt: Timestamp.now() });
}

export async function audit(user: string, action: string, record: string) {
  await db.collection(COL.auditLog).add({ at: Timestamp.now(), user, action, record });
}
