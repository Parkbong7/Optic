// Meta webhook (PDF p.3, steps 5 and 6): delivery status for every message we sent, and
// customer replies. Every reply is kept for the chat view; a reply of STOP opts the customer out at once.
// Register https://<region>-<project>.cloudfunctions.net/whatsappWebhook in the Meta app,
// subscribed to the "messages" field.

import { Timestamp } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { onRequest } from 'firebase-functions/v2/https';
import { COL, REGION, WHATSAPP_APP_SECRET, WHATSAPP_COPY_URL, WHATSAPP_VERIFY_TOKEN, db } from './config.js';
import { audit, messagesCol, type MessageDoc } from './messages.js';
import { countUsage } from './plan.js';
import { META_STATUS, istParts, isStopReply, nextStatus, retryDate, validSignature, type MsgStatus } from './rules.js';

interface MetaStatus {
  id: string;
  status: string;
  /** When it happened at Meta, in seconds. */
  timestamp?: string;
  recipient_id?: string;
  pricing?: { category?: string; type?: string };
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
}
interface MetaInbound {
  from: string;
  id: string;
  type: string;
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
}
interface MetaPayload {
  object?: string;
  entry?: { changes?: { field?: string; value?: { statuses?: MetaStatus[]; messages?: MetaInbound[] } }[] }[];
}

export const whatsappWebhook = onRequest(
  { region: REGION, secrets: [WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN], maxInstances: 5 },
  async (req, res) => {
    // Meta checks the URL once when the webhook is registered.
    if (req.method === 'GET') {
      const ok = req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === WHATSAPP_VERIFY_TOKEN.value();
      if (ok) res.status(200).send(String(req.query['hub.challenge'] ?? ''));
      else res.sendStatus(403);
      return;
    }
    if (req.method !== 'POST') {
      res.sendStatus(405);
      return;
    }
    if (!validSignature(req.rawBody, req.get('x-hub-signature-256'), WHATSAPP_APP_SECRET.value())) {
      logger.warn('Webhook call with a bad signature was refused');
      res.sendStatus(401);
      return;
    }
    try {
      await Promise.all([handle(req.body as MetaPayload), passOn(req.rawBody, req.get('x-hub-signature-256')!)]);
      res.sendStatus(200);
    } catch (e) {
      // A non-200 makes Meta send the same event again later, which the handlers tolerate.
      logger.error('Webhook error', { error: String(e) });
      res.sendStatus(500);
    }
  },
);

/**
 * Sends the same report, with Meta's signature, to the other site that uses this number. That site ignores
 * messages it did not send. Never throws: a fault there must not make Meta repeat the report here.
 */
async function passOn(rawBody: Buffer, signature: string) {
  const url = WHATSAPP_COPY_URL.value();
  if (!url) return;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature },
      body: new Uint8Array(rawBody),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) logger.warn('The copy of a WhatsApp report was refused', { status: res.status });
  } catch (e) {
    logger.warn('The copy of a WhatsApp report was not delivered', { error: String(e) });
  }
}

async function handle(p: MetaPayload) {
  if (p.object !== 'whatsapp_business_account') return;
  for (const entry of p.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== 'messages' || !change.value) continue;
      for (const s of change.value.statuses ?? []) await onStatus(s);
      for (const m of change.value.messages ?? []) await onInbound(m);
    }
  }
}

async function onStatus(s: MetaStatus) {
  // Shows whether a slow message waited at Meta (late `at`) or only its report came late.
  logger.info('Meta status', { metaId: s.id, status: s.status, at: s.timestamp ? new Date(Number(s.timestamp) * 1000).toISOString() : null, category: s.pricing?.category ?? null, pricing: s.pricing?.type ?? null, code: s.errors?.[0]?.code ?? null });
  const incoming = META_STATUS[s.status];
  if (!incoming) return;
  const snap = await messagesCol().where('metaId', '==', s.id).limit(1).get();
  const doc = snap.docs[0];
  if (!doc) return; // A message not sent by this system, e.g. from the WhatsApp Business app.
  await db.runTransaction(async (tx) => {
    const m = (await tx.get(doc.ref)).data() as MessageDoc;
    const status = nextStatus(m.status, incoming);
    if (status === m.status && incoming !== 'Failed') return;
    const patch: Record<string, unknown> = { status, updatedAt: Timestamp.now() };
    if (status === 'Failed') {
      const e = s.errors?.[0];
      const code = e?.code ?? null;
      patch.error = [e?.title ?? e?.message ?? 'Failed', e?.error_data?.details].filter(Boolean).join(': ');
      patch.errorCode = code;
      patch.nextRetry = m.kind === 'chat' ? null : retryDate(m.attempts, code, istParts(new Date()).date);
    }
    tx.update(doc.ref, patch);
  });
}

/** The words of a reply; other kinds (photo, voice note, location) show as [image], [audio] and so on. */
function inboundText(m: MetaInbound): string {
  const t = m.text?.body ?? m.button?.text ?? m.button?.payload ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title;
  return t ? t.slice(0, 2000) : `[${m.type || 'message'}]`;
}

/** Every reply is kept for the chat view; STOP also opts the customer out. */
async function onInbound(m: MetaInbound) {
  const text = inboundText(m);
  const stop = isStopReply(text);
  const custs = await db.collection(COL.customers).where('waPhone', '==', m.from).get();
  const date = istParts(new Date()).date;
  for (const c of custs.docs) {
    // The reply's own ID makes the log entry and the opt-out happen once even if Meta repeats the event.
    const logRef = messagesCol().doc(`reply_${m.id}_${c.id}`);
    const fresh = await db.runTransaction(async (tx) => {
      if ((await tx.get(logRef)).exists) return false;
      const now = Timestamp.now();
      if (stop) tx.update(c.ref, { optIn: false, optOutAt: now, optOutSource: 'WhatsApp STOP reply' });
      const log: Partial<MessageDoc> = {
        cust: c.id,
        kind: 'reply',
        type: stop ? 'Replied STOP: opted out' : 'Customer reply',
        text,
        date,
        to: m.from,
        ref: m.id,
        status: 'Received' as MsgStatus,
        metaId: m.id,
        attempts: 0,
        nextRetry: null,
        error: null,
        createdAt: now,
        updatedAt: now,
        by: 'customer',
      };
      tx.create(logRef, log);
      countUsage(tx, 'reply', date);
      return true;
    });
    if (fresh && stop) await audit('WhatsApp', 'Customer opted out by STOP reply', String(c.get('name') ?? c.id));
  }
  if (!custs.size) logger.info('WhatsApp message from a number with no customer record', { from: m.from });
}
