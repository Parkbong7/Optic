// Firestore triggers that feed WhatsApp:
// - a saved checkup sets the customer's last and next checkup dates (PDF p.3, step 1);
// - a customer's phone is kept in WhatsApp form so a STOP reply can find them;
// - a lens order moving to Ready sends the pickup message (PDF p.2).

import { logger } from 'firebase-functions';
import { onDocumentCreated, onDocumentUpdated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { COL, REGION, WHATSAPP_TOKEN, company, db, waSettings } from './config.js';
import { PlanBlocked, audit, createAndSend } from './messages.js';
import { addMonths, waPhone } from './rules.js';
import { pickupParams } from './templates.js';

export const onEyeExamCreated = onDocumentCreated({ document: `${COL.eyeExams}/{id}`, region: REGION }, async (event) => {
  const exam = event.data?.data();
  const custId = exam?.cust as string | undefined;
  const date = exam?.date as string | undefined;
  if (!custId || !date) return;
  const wa = await waSettings();
  const ref = db.collection(COL.customers).doc(custId);
  await db.runTransaction(async (tx) => {
    const c = await tx.get(ref);
    if (!c.exists) return;
    const last = c.get('lastCheckup') as string | undefined;
    // An older visit typed in late must not pull the dates back.
    if (last && last >= date) return;
    tx.update(ref, { lastCheckup: date, nextCheckup: addMonths(date, wa.months) });
  });
});

export const onCustomerWritten = onDocumentWritten({ document: `${COL.customers}/{id}`, region: REGION }, async (event) => {
  const after = event.data?.after;
  if (!after?.exists) return;
  const want = waPhone(after.get('phone') as string | undefined);
  if ((after.get('waPhone') ?? null) !== want) await after.ref.update({ waPhone: want });
});

export const onLensOrderReady = onDocumentUpdated(
  { document: `${COL.lensOrders}/{id}`, region: REGION, secrets: [WHATSAPP_TOKEN] },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!after || before?.status === 'Ready' || after.status !== 'Ready') return;
    const wa = await waSettings();
    if (!wa.ready) return;
    const custId = String(after.cust ?? '');
    const c = custId ? (await db.collection(COL.customers).doc(custId).get()).data() : undefined;
    const to = waPhone(c?.phone as string | undefined);
    if (!c?.optIn || !to) return;
    const result = await createAndSend(
      `pickup_${event.params.id}`,
      {
        cust: custId,
        kind: 'pickup',
        type: 'Order ready for pickup',
        to,
        template: wa.pickupTemplate,
        params: pickupParams(String(c.name ?? ''), String(after.item ?? 'Your glasses'), await company()),
        ref: event.params.id,
        by: 'system',
      },
      wa,
    ).catch(async (e) => {
      if (!(e instanceof PlanBlocked)) throw e;
      await audit('WhatsApp', `Glasses-ready message not sent: ${e.message}`, String(c.name ?? custId));
      return 'blocked' as const;
    });
    logger.info('Pickup message', { order: event.params.id, result });
  },
);
