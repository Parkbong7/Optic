// Bulk upload of stock items (Inventory, Bulk upload). Each call saves up to 200 items, with their opening
// stock, all together or not at all. The document IDs come from the request ID, so a repeated call adds nothing.

import { Timestamp } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireAccess } from './access.js';
import { moveOf, r2 } from './billing.js';
import { BRANCH, COL, REGION, db } from './config.js';
import { audit } from './messages.js';
import { istParts } from './rules.js';
import { requestId } from './sales.js';

export const MAX_BATCH = 200;
const GST = [0, 5, 18, 40];

/** Checks one item sent by the app. The app shows friendlier messages; these only stop bad data. */
function itemOf(v: unknown, i: number) {
  const d = (v ?? {}) as Record<string, unknown>;
  const bad = (what: string) => new HttpsError('invalid-argument', `Item ${i + 1}: check the ${what}.`);
  const text = (k: string, max: number, needed = false) => {
    const t = typeof d[k] === 'string' ? (d[k] as string).trim() : '';
    if (t.length > max || (needed && !t)) throw bad(k);
    return t;
  };
  const number = (k: string, max: number, whole: boolean) => {
    const n = d[k];
    if (typeof n !== 'number' || !(n >= 0 && n <= max) || (whole && !Number.isInteger(n))) throw bad(k);
    return n;
  };
  const cat = text('cat', 60, true);
  const gst = number('gst', 40, true);
  if (!GST.includes(gst)) throw bad('gst');
  const service = cat === 'Services';
  return {
    opening: service ? 0 : number('opening', 100_000, true),
    item: {
      sku: '', name: text('name', 120, true), cat, brand: text('brand', 60), cost: 0, price: r2(number('price', 1e7, false)),
      min: number('min', 100_000, true), hsn: text('hsn', 20), gst, expiry: '', service,
    },
  };
}

export const importItems = onCall({ region: REGION, enforceAppCheck: process.env.ENFORCE_APP_CHECK === 'true' }, async (req): Promise<{ added: number }> => {
  const caller = await requireAccess(req, 'inventory', 2);
  const id = requestId(req.data?.requestId);
  const list: unknown = req.data?.items;
  if (!Array.isArray(list) || !list.length || list.length > MAX_BATCH) throw new HttpsError('invalid-argument', `Send 1 to ${MAX_BATCH} items at a time.`);
  const items = list.map(itemOf);
  const at = Timestamp.now();
  const date = istParts(new Date()).date;
  const product = (i: number) => db.collection(COL.products).doc(`${id}_${i}`);
  const fresh = await db.runTransaction(async (tx) => {
    if ((await tx.get(product(0))).exists) return false;
    items.forEach(({ item, opening }, i) => {
      tx.create(product(i), { ...item, ...(item.service ? {} : { qty: opening }), branchId: BRANCH });
      if (!opening) return;
      tx.create(db.collection(COL.stockMoves).doc(`${id}_${i}`), { date, p: product(i).id, ...moveOf('Opening', opening), cost: 0, ref: 'Opening stock', at, by: caller.name, branchId: BRANCH });
    });
    return true;
  });
  if (fresh) await audit(caller.name, 'Items uploaded', `${items.length} items`);
  return { added: items.length };
});
