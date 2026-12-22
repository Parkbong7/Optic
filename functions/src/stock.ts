// Stock in, damage and counts (PDF p.5: "quantity changes only through stock moves").
// Each move is a stockMoves document, and the item's quantity changes in the same transaction.
// Sales and returns come from the bill functions in sales.ts.

import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireAccess } from './access.js';
import { BRANCH, COL, REGION, db } from './config.js';
import { audit } from './messages.js';
import { istParts } from './rules.js';
import { moveOf, r2, type StockInType } from './billing.js';
import { requestId } from './sales.js';

const TYPES: StockInType[] = ['Opening', 'Purchase', 'Damage', 'Count'];

export const stockMove = onCall({ region: REGION, enforceAppCheck: process.env.ENFORCE_APP_CHECK === 'true' }, async (req) => {
  const caller = await requireAccess(req, 'inventory', 2);
  const d = req.data ?? {};
  const id = requestId(d.requestId);
  const type = d.type as StockInType;
  if (!TYPES.includes(type)) throw new HttpsError('invalid-argument', 'Choose stock in, damage or count.');
  const qty = Number(d.qty);
  if (!Number.isInteger(qty) || qty < 1 || qty > 100000) throw new HttpsError('invalid-argument', 'Enter a whole quantity above zero.');
  const cost = Number(d.cost ?? 0);
  if (!Number.isFinite(cost) || cost < 0 || cost > 1e7) throw new HttpsError('invalid-argument', 'Check the cost.');
  if (typeof d.productId !== 'string' || !d.productId) throw new HttpsError('invalid-argument', 'Item not found.');
  const note = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 80) : '');
  const reason = [note(d.sup), note(d.ref), type === 'Damage' ? 'Damaged or lost' : type === 'Count' ? 'Stock count' : type === 'Opening' ? 'Opening stock' : '']
    .filter(Boolean)
    .join(', ');

  const pref = db.collection(COL.products).doc(d.productId);
  const mref = db.collection(COL.stockMoves).doc(id);
  const name = await db.runTransaction(async (tx) => {
    const [p, existing] = await Promise.all([tx.get(pref), tx.get(mref)]);
    if (existing.exists) return String(p.get('name') ?? '');
    if (!p.exists) throw new HttpsError('not-found', 'Item not found.');
    if (p.get('service') === true) throw new HttpsError('failed-precondition', 'Services have no stock.');
    const have = Number(p.get('qty') ?? 0);
    if (type === 'Damage' && qty > have) throw new HttpsError('failed-precondition', `Only ${have} in stock.`);
    const m = moveOf(type, qty);
    const unitCost = r2(cost || Number(p.get('cost') ?? 0));
    tx.create(mref, { date: istParts(new Date()).date, p: pref.id, ...m, cost: unitCost, ref: reason, at: Timestamp.now(), by: caller.name, branchId: BRANCH });
    tx.update(pref, { qty: FieldValue.increment(m.qty), ...(type === 'Purchase' && cost ? { cost: unitCost } : {}) });
    return String(p.get('name') ?? '');
  });
  await audit(caller.name, 'Stock updated', `${name}: ${type} ${qty}`);
  return { ok: true };
});
