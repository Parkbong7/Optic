// WATI webhook: delivery status for every message we sent, and customer replies. Every reply is
// kept for the chat view; a reply of STOP opts the customer out at once.
// WATI does not sign its calls, so the URL registered in WATI carries a secret:
// https://<region>-<project>.cloudfunctions.net/whatsappWebhook?key=<WATI_WEBHOOK_KEY>

import { Timestamp } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { onRequest } from 'firebase-functions/v2/https';
import { COL, REGION, WATI_WEBHOOK_KEY, db } from './config.js';
import { audit, messagesCol, type MessageDoc } from './messages.js';
import { WATI_STATUS, istParts, isStopReply, nextStatus, retryDate, validKey, type MsgStatus } from './rules.js';

interface WatiEvent {
  eventType?: string;
  id?: string;
  localMessageId?: string;
  whatsappMessageId?: string;
  waId?: string;
  type?: string;
  text?: string;
  owner?: boolean;
  failedCode?: string | number;
  failedDetail?: string;
  buttonReply?: { text?: string };
  interactiveButtonReply?: { title?: string };
  listReply?: { title?: string };
}

export const whatsappWebhook = onRequest(
  { region: REGION, secrets: [WATI_WEBHOOK_KEY], maxInstances: 5 },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.sendStatus(405);
      return;
    }
    if (!validKey(String(req.query['key'] ?? ''), WATI_WEBHOOK_KEY.value())) {
      logger.warn('Webhook call with a bad key was refused');
      res.sendStatus(401);
      return;
    }
    try {
      const e = (req.body ?? {}) as WatiEvent;
      if (e.eventType === 'message' && !e.owner) await onInbound(e);
      else await onStatus(e);
      res.sendStatus(200);
    } catch (err) {
      // The handlers tolerate the same event arriving again.
      logger.error('Webhook error', { error: String(err) });
      res.sendStatus(500);
    }
  },
);

/** The message this event is about: by our own ID, or else by WhatsApp's. */
async function findMessage(e: WatiEvent) {
  if (e.localMessageId && !e.localMessageId.includes('/')) {
    const snap = await messagesCol().doc(e.localMessageId).get();
    if (snap.exists) return snap.ref;
  }
  if (!e.whatsappMessageId) return null;
  const snap = await messagesCol().where('metaId', '==', e.whatsappMessageId).limit(1).get();
  return snap.docs[0]?.ref ?? null;
}

async function onStatus(e: WatiEvent) {
  const incoming = WATI_STATUS[e.eventType ?? ''];
  if (!incoming) return;
  const ref = await findMessage(e);
  if (!ref) return; // A message not sent by this system, e.g. from the WATI inbox.
  await db.runTransaction(async (tx) => {
    const m = (await tx.get(ref)).data() as MessageDoc;
    const status = nextStatus(m.status, incoming);
    const patch: Record<string, unknown> = { status, updatedAt: Timestamp.now() };
    if (e.whatsappMessageId) patch.metaId = e.whatsappMessageId;
    if (status === 'Failed') {
      const code = Number(e.failedCode) || null;
      patch.error = e.failedDetail || 'Failed';
      patch.errorCode = code;
      patch.nextRetry = retryDate(m.attempts, code, istParts(new Date()).date);
    }
    tx.update(ref, patch);
  });
}

/** Every reply is kept for the chat view; STOP also opts the customer out. */
async function onInbound(e: WatiEvent) {
  const from = String(e.waId ?? '');
  const eventId = e.whatsappMessageId || e.id;
  if (!from || !eventId) return;
  const words = e.text || e.buttonReply?.text || e.interactiveButtonReply?.title || e.listReply?.title;
  const text = words ? words.slice(0, 2000) : `[${e.type || 'message'}]`;
  const stop = isStopReply(text);
  const custs = await db.collection(COL.customers).where('waPhone', '==', from).get();
  const date = istParts(new Date()).date;
  for (const c of custs.docs) {
    // The reply's own ID makes the log entry and the opt-out happen once even if the event repeats.
    const logRef = messagesCol().doc(`reply_${eventId.replace(/\//g, '_')}_${c.id}`);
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
        to: from,
        ref: eventId,
        status: 'Received' as MsgStatus,
        metaId: eventId,
        attempts: 0,
        nextRetry: null,
        error: null,
        createdAt: now,
        updatedAt: now,
        by: 'customer',
      };
      tx.create(logRef, log);
      return true;
    });
    if (fresh && stop) await audit('WhatsApp', 'Customer opted out by STOP reply', String(c.get('name') ?? c.id));
  }
  if (!custs.size) logger.info('WhatsApp message from a number with no customer record', { from });
}
