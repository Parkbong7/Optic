// "Send on WhatsApp" on a customer's eye report. The app sends the PDF with the call; it goes to Meta
// with the eye report template. No copy is kept in Storage, because it holds health details.

import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireAccess } from './access.js';
import { pdfBytes } from './callables.js';
import { COL, REGION, WHATSAPP_TOKEN, company, db, waSettings } from './config.js';
import { PlanBlocked, audit, createAndSend, messagesCol } from './messages.js';
import { uploadPdf } from './meta.js';
import { assertCanSend } from './plan.js';
import { waPhone } from './rules.js';
import { reportFileName, reportParams } from './templates.js';

const opts = { region: REGION, secrets: [WHATSAPP_TOKEN], enforceAppCheck: process.env.ENFORCE_APP_CHECK === 'true' };

/** Meta: no approved template with this name and language. */
const NO_TEMPLATE = 132001;

const id = (v: unknown): string => {
  if (typeof v !== 'string' || !v || v.length > 60 || v.includes('/')) throw new HttpsError('invalid-argument', 'Checkup not found.');
  return v;
};

export const sendEyeReport = onCall(opts, async (req): Promise<{ result: 'sent' | 'failed' | 'exists'; noTemplate?: boolean }> => {
  const { uid, name: who } = await requireAccess(req, 'customers', 2);
  const examId = id(req.data?.examId);
  const custId = id(req.data?.customerId);
  const [examSnap, custSnap, wa, shop] = await Promise.all([
    db.collection(COL.eyeExams).doc(examId).get(),
    db.collection(COL.customers).doc(custId).get(),
    waSettings(),
    company(),
    assertCanSend('report'),
  ]);
  const exam = examSnap.data();
  const c = custSnap.data();
  // An eye report must never reach another customer.
  if (!exam || !c || exam.cust !== custId) throw new HttpsError('not-found', 'Checkup not found.');
  if (!c.optIn) throw new HttpsError('failed-precondition', 'This customer has not agreed to WhatsApp messages.');
  const to = waPhone(c.phone as string | undefined);
  if (!to) throw new HttpsError('failed-precondition', "The customer's phone number is not a valid mobile number.");
  if (!wa.phoneId) throw new HttpsError('failed-precondition', 'The Meta phone number ID is not set in Settings, WhatsApp.');

  const date = String(exam.date ?? '');
  const filename = reportFileName(date);
  const bytes = pdfBytes(typeof req.data?.pdf === 'string' ? req.data.pdf : '', 'eye report');
  const mediaId = await uploadPdf(wa.phoneId, bytes, filename).catch((e: Error) => {
    throw new HttpsError('unavailable', `WhatsApp did not accept the PDF: ${e.message}`);
  });
  const messageId = `report_${examId}_${Date.now()}`;
  const result = await createAndSend(
    messageId,
    {
      cust: custId,
      kind: 'report',
      type: 'Eye report',
      to,
      template: wa.reportTemplate,
      params: reportParams(String(c.name ?? ''), date, shop),
      header: { type: 'document', mediaId, filename },
      ref: examId,
      by: uid,
    },
    wa,
  ).catch((e) => {
    throw e instanceof PlanBlocked ? new HttpsError('resource-exhausted', e.message) : e;
  });
  await audit(who, result === 'sent' ? 'Eye report sent on WhatsApp' : 'Eye report WhatsApp send failed', String(c.name ?? custId));
  if (result !== 'failed') return { result };
  return { result, noTemplate: (await messagesCol().doc(messageId).get()).get('errorCode') === NO_TEMPLATE };
});
