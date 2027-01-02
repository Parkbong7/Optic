// Firestore triggers that feed WhatsApp:
// - a saved checkup sets the customer's last and next checkup dates (PDF p.3, step 1), and a
//   corrected or deleted one works them out again;
// - a customer's phone is kept in WhatsApp form so a STOP reply can find them;
// - a lens order moving to Ready sends the pickup message (PDF p.2).

import { FieldValue } from 'firebase-admin/firestore';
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

/** A checkup was corrected or deleted: the dates follow the newest checkup that is left. */
export const onEyeExamChanged = onDocumentWritten({ document: `${COL.eyeExams}/{id}`, region: REGION }, async (event) => {
  const before = event.data?.before.data();
  const after = event.data?.after.data();
  // New checkups are handled by onEyeExamCreated.
  if (!before?.cust || before.date === after?.date) return;
  const wa = await waSettings();
  const ref = db.collection(COL.customers).doc(String(before.cust));
  await db.runTransaction(async (tx) => {
    const c = await tx.get(ref);
    if (!c.exists) return; // the whole customer was deleted
    const left = await tx.get(db.collection(COL.eyeExams).where('cust', '==', ref.id));
    const last = left.docs.map((d) => String(d.get('date') ?? '')).sort().at(-1);
    tx.update(ref, last ? { lastCheckup: last, nextCheckup: addMonths(last, wa.months) } : { lastCheckup: FieldValue.delete(), nextCheckup: FieldValue.delete() });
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
