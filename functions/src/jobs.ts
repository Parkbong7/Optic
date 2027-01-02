// The nightly job (00:30 India time). One scheduled job does several things, because the first
// three scheduled jobs per billing account are free (PDF p.7) and the reminder job is another.
// 1. Daily totals for yesterday and the day before (late cancellations and balances included).
// 2. On the 1st of the month: copies of repeating expenses, marked Due (PDF p.6, phase 4).
// 3. Once: the time of saving on checkups from before the app kept it.
// 4. A Firestore export to the backup bucket (PDF p.7, phase 6), when BACKUP_BUCKET is set.

// The Firestore admin client is a CommonJS package: take v1 from its default export.
import firestoreAdmin from '@google-cloud/firestore';
import { Timestamp } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { defineString } from 'firebase-functions/params';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { requireAccess } from './access.js';
import { BRANCH, COL, REGION, TIME_ZONE, db } from './config.js';
import { addDays, istParts } from './rules.js';
import { dayTotals, previousMonth, repeatDate, type ExpenseForTotals, type InvoiceForTotals } from './totals.js';

/** gs:// bucket for daily backups, e.g. gs://shifa-live-backups. Empty = no backup. */
export const BACKUP_BUCKET = defineString('BACKUP_BUCKET', { default: '' });

export async function buildTotals(date: string) {
  const [day, paid, ex] = await Promise.all([
    db.collection(COL.invoices).where('date', '==', date).get(),
    db.collection(COL.invoices).where('payDates', 'array-contains', date).get(),
    db.collection(COL.expenses).where('date', '==', date).get(),
  ]);
  const t = dayTotals(
    date,
    day.docs.map((d) => d.data() as InvoiceForTotals),
    paid.docs.map((d) => d.data() as InvoiceForTotals),
    ex.docs.map((d) => d.data() as ExpenseForTotals),
  );
  await db.collection(COL.dailyTotals).doc(date).set({ ...t, updatedAt: Timestamp.now(), branchId: BRANCH });
  return t;
}

export async function repeatExpenses(today: string): Promise<number> {
  const prev = previousMonth(today);
  const snap = await db.collection(COL.expenses).where('repeat', '==', true).where('date', '>=', prev.from).where('date', '<=', prev.to).get();
  let n = 0;
  for (const doc of snap.docs) {
    const e = doc.data();
    // The copy's ID is fixed per source and month, so running twice makes no second copy.
    const ref = db.collection(COL.expenses).doc(`${doc.id}_${today.slice(0, 7)}`);
    try {
      await ref.create({
        cat: e.cat,
        amt: e.amt,
        date: repeatDate(String(e.date), today),
        status: 'Due',
        mode: e.mode ?? '',
        note: e.note ?? '',
        repeat: true,
        repeatOf: doc.id,
        branchId: BRANCH,
        createdAt: Timestamp.now(),
      });
      n++;
    } catch (err) {
      if ((err as { code?: number }).code !== 6) throw err;
    }
  }
  return n;
}

/**
 * Checkups saved by older app versions have no createdAt, so two of one day showed in random order.
 * Firestore knows when each was made. Runs once per shop; settings/upkeep remembers that it is done.
 */
export async function stampOldExams(): Promise<number> {
  const done = db.collection(COL.settings).doc('upkeep');
  if ((await done.get()).get('examTimes')) return 0;
  const snap = await db.collection(COL.eyeExams).select('createdAt').get();
  const old = snap.docs.filter((d) => !d.get('createdAt'));
  for (let i = 0; i < old.length; i += 400) {
    const b = db.batch();
    for (const d of old.slice(i, i + 400)) b.update(d.ref, { createdAt: d.createTime });
    await b.commit();
  }
  await done.set({ examTimes: Timestamp.now() }, { merge: true });
  return old.length;
}

async function backup(today: string): Promise<string | null> {
  const bucket = BACKUP_BUCKET.value();
  if (!bucket) return null;
  const project = process.env.GCLOUD_PROJECT ?? process.env.GCP_PROJECT ?? '';
  const client = new firestoreAdmin.v1.FirestoreAdminClient();
  const [op] = await client.exportDocuments({
    name: client.databasePath(project, '(default)'),
    outputUriPrefix: `${bucket.replace(/\/$/, '')}/${today}`,
    collectionIds: [],
  });
  return op.name ?? 'started';
}

export const nightly = onSchedule(
  { schedule: '30 0 * * *', timeZone: TIME_ZONE, region: REGION, timeoutSeconds: 540, retryCount: 1 },
  async () => {
    const today = istParts(new Date()).date;
    for (const d of [addDays(today, -1), addDays(today, -2)]) await buildTotals(d);
    if (today.endsWith('-01')) logger.info('Repeating expenses added', { count: await repeatExpenses(today) });
    try {
      const count = await stampOldExams();
      if (count) logger.info('Old checkups given their time of saving', { count });
    } catch (e) {
      logger.error('Old checkups not updated; tried again tomorrow', { error: String(e) });
    }
    try {
      logger.info('Backup', { operation: await backup(today) });
    } catch (e) {
      // A failed backup must not hide the totals; it shows in the logs and Cloud Monitoring.
      logger.error('Backup failed', { error: String(e) });
    }
  },
);

/** Reports, "Rebuild totals": recompute a period, e.g. after importing old bills. At most 366 days. */
export const rebuildTotals = onCall({ region: REGION, timeoutSeconds: 540 }, async (req) => {
  await requireAccess(req, 'reports', 2);
  const { from, to } = req.data ?? {};
  const ok = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (!ok(from) || !ok(to) || from > to) throw new HttpsError('invalid-argument', 'Choose a valid period.');
  let n = 0;
  for (let d = from; d <= to && n < 366; d = addDays(d, 1), n++) await buildTotals(d);
  return { days: n };
});
