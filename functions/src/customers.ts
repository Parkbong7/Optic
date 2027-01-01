// Deleting a customer for good. Their eye records, visits and WhatsApp messages go with them.
// Bills are never deleted (sales.ts), so bills and finished lens orders stay and keep a copy of
// the buyer's name, phone and city.

import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireAccess } from './access.js';
import { COL, REGION, db } from './config.js';
import { audit } from './messages.js';
import { balanceOf, type Pay } from './sales.js';

const opts = { region: REGION, enforceAppCheck: process.env.ENFORCE_APP_CHECK === 'true' };

/** Settings rights are needed (the Admin), because eye records cannot be brought back. */
export const deleteCustomer = onCall(opts, async (req): Promise<{ ok: true }> => {
  const caller = await requireAccess(req, 'setup', 2);
  const id = req.data?.customerId;
  if (typeof id !== 'string' || !id || id.length > 60 || id.includes('/')) throw new HttpsError('invalid-argument', 'Customer not found.');
  const ref = db.collection(COL.customers).doc(id);
  const of = (col: string, field = 'cust') => db.collection(col).where(field, '==', id);

  // One transaction: a bill or payment saved at the same moment is either seen here or refused there.
  const name = await db.runTransaction(async (tx) => {
    const [cust, bills, orders, exams, visits, messages, machine] = await Promise.all([
      tx.get(ref),
      tx.get(of(COL.invoices)),
      tx.get(of(COL.lensOrders)),
      tx.get(of(COL.eyeExams)),
      tx.get(of(COL.appointments)),
      tx.get(of(COL.messages)),
      tx.get(of(COL.machinePays, 'input.cust')),
    ]);
    const c = cust.data();
    if (!c) throw new HttpsError('not-found', 'Customer not found.');

    const owing = bills.docs.find((b) => b.get('cancelled') !== true && balanceOf(Number(b.get('total') ?? 0), (b.get('pays') ?? []) as Pay[]) > 0);
    if (owing) throw new HttpsError('failed-precondition', `Bill ${owing.get('no')} still has a balance. Collect it or cancel the bill first.`);
    const cancelled = new Set(bills.docs.filter((b) => b.get('cancelled') === true).map((b) => String(b.get('no'))));
    if (orders.docs.some((o) => o.get('status') !== 'Delivered' && !cancelled.has(String(o.get('inv') ?? '')))) {
      throw new HttpsError('failed-precondition', 'A lens order is not delivered yet. Finish it first.');
    }
    if (machine.docs.some((m) => m.get('open') === true || m.get('watch') === true)) {
      throw new HttpsError('failed-precondition', 'A card machine payment for this customer is not finished yet.');
    }

    const buyer = { name: String(c.name ?? ''), phone: String(c.phone ?? ''), city: String(c.city ?? '') };
    for (const d of [...bills.docs, ...orders.docs]) tx.update(d.ref, { buyer });
    for (const d of [...exams.docs, ...visits.docs, ...messages.docs]) tx.delete(d.ref);
    tx.delete(ref);
    return buyer.name;
  });
  await audit(caller.name, 'Customer deleted', name);
  return { ok: true };
});
