// Cloud Functions of the Optimize CRM admin panel (project optimize-admin).
//
// Each shop runs in its own Firebase project. These functions reach a shop project with this
// project's own service account, which the create/link scripts give the role "Cloud Datastore User"
// in the shop project. No keys are copied anywhere.

import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore, type DocumentData, type Firestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { defineString } from 'firebase-functions/params';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import {
  DEFAULT_PLANS,
  WALLET_KINDS,
  addDays,
  applyEntry,
  balanceOf,
  charge,
  istDate,
  newWallet,
  ratesOf,
  shopPlanDoc,
  usageOf,
  type KindCounts,
  type PlanTemplate,
  type Tenant,
  type TenantStats,
  type Wallet,
  type WalletEntryType,
} from './model.js';

if (!getApps().length) initializeApp();
const db = getFirestore();

const REGION = 'asia-south1';
/** Google accounts allowed into the admin panel, comma-separated. Set in functions/.env.optimize-admin (not committed). */
const ADMIN_EMAILS = defineString('ADMIN_EMAILS');
/** The software owner's role in the shop app; not counted as staff. */
const OWNER_ROLE = 'r0';

// ---------- access ----------

function requireAdmin(req: CallableRequest): string {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (req.auth.token.admin !== true) throw new HttpsError('permission-denied', 'Only Optimize admins can do this.');
  return String(req.auth.token.email ?? req.auth.uid);
}

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v || v.length > 200) throw new HttpsError('invalid-argument', `Missing ${name}.`);
  return v;
};

/** Gives the signed-in Google account the admin claim if it is in ADMIN_EMAILS. */
export const claimAdmin = onCall({ region: REGION }, async (req) => {
  const t = req.auth?.token;
  if (!req.auth || !t) throw new HttpsError('unauthenticated', 'Sign in first.');
  const allowed = ADMIN_EMAILS.value()
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const email = String(t.email ?? '').toLowerCase();
  if (!email || t.email_verified !== true || !allowed.includes(email)) {
    throw new HttpsError('permission-denied', 'This Google account is not an Optimize admin.');
  }
  if (t.admin !== true) await getAuth().setCustomUserClaims(req.auth.uid, { admin: true });
  return { ok: true };
});

// ---------- shop projects ----------

const shopApps = new Map<string, App>();

/** Firestore of a shop project, reached with this project's service account. */
function shopDb(projectId: string): Firestore {
  if (!/^[a-z][a-z0-9-]{4,29}$/.test(projectId)) throw new HttpsError('invalid-argument', 'Bad project ID.');
  let app = shopApps.get(projectId);
  if (!app) {
    app = initializeApp({ projectId }, `shop-${projectId}`);
    shopApps.set(projectId, app);
  }
  return getFirestore(app);
}

async function tenantOf(id: string): Promise<Tenant> {
  const snap = await db.collection('tenants').doc(id).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Shop not found.');
  return { id: snap.id, ...(snap.data() as Omit<Tenant, 'id'>) };
}

async function planTemplate(id: string): Promise<PlanTemplate> {
  const snap = await db.collection('plans').doc(id).get();
  if (snap.exists) return { id, ...(snap.data() as Omit<PlanTemplate, 'id'>) };
  const def = DEFAULT_PLANS.find((p) => p.id === id);
  if (!def) throw new Error(`Unknown plan ${id}`);
  return def;
}

const live = (t: Pick<Tenant, 'projectId' | 'status'>) => !!t.projectId && t.status !== 'setting-up';

/** Writes the shop's plan into its project (settings/plan) and notes the result on the tenant. */
async function pushPlan(id: string, t: Tenant, by: string) {
  const ref = db.collection('tenants').doc(id);
  try {
    const p = await planTemplate(t.plan);
    await shopDb(t.projectId)
      .collection('settings')
      .doc('plan')
      .set({ ...shopPlanDoc(t, p), updatedAt: Timestamp.now(), by });
    await ref.update({ pushedAt: new Date().toISOString(), pushError: null });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logger.error('Plan push failed', { id, project: t.projectId, msg });
    await ref.update({ pushError: msg.slice(0, 300) });
  }
}

/** A change of plan, status, limits or the WhatsApp switch on a shop goes to the shop's project within seconds. */
export const onTenantWritten = onDocumentWritten({ document: 'tenants/{id}', region: REGION }, async (e) => {
  const after = e.data?.after.data() as Tenant | undefined;
  if (!after || !live(after)) return;
  const before = e.data?.before.data() as Tenant | undefined;
  // linkedAt changes when the link script (re)connects the project, so the plan is sent again.
  const key = (t: Tenant | undefined) => JSON.stringify([t?.plan, t?.status, t?.limits ?? {}, t?.projectId, t?.linkedAt ?? null, t?.whatsappOff === true]);
  if (before && live(before) && key(before) === key(after)) return;
  await pushPlan(e.params.id, { ...after, id: e.params.id }, 'Optimize admin');
});

/** Editing a plan on the Plans screen updates every shop on it. */
export const onPlanWritten = onDocumentWritten({ document: 'plans/{id}', region: REGION }, async (e) => {
  if (!e.data?.after.exists) return;
  const shops = await db.collection('tenants').where('plan', '==', e.params.id).get();
  for (const d of shops.docs) {
    const t = { id: d.id, ...(d.data() as Omit<Tenant, 'id'>) };
    if (live(t)) await pushPlan(d.id, t, 'Optimize admin (plan edited)');
  }
});

// ---------- usage and shop details ----------

async function collectStats(projectId: string): Promise<TenantStats> {
  const s = shopDb(projectId);
  const today = istDate();
  const month = today.slice(0, 7);
  const [day, mon, customers, users, bills, last, wa] = await Promise.all([
    s.collection('usage').doc(today).get(),
    s.collection('usage').doc(month).get(),
    s.collection('customers').count().get(),
    s.collection('users').get(),
    s.collection('invoices').where('date', '>=', `${month}-01`).count().get(),
    s.collection('auditLog').orderBy('at', 'desc').limit(1).get(),
    s.collection('settings').doc('whatsapp').get(),
  ]);
  const at = last.docs[0]?.get('at') as Timestamp | undefined;
  return {
    today: usageOf(day.data()),
    month: usageOf(mon.data()),
    customers: customers.data().count,
    staff: users.docs.filter((u) => u.get('active') === true && u.get('role') !== OWNER_ROLE).length,
    billsThisMonth: bills.data().count,
    lastActive: at ? at.toDate().toISOString() : null,
    phoneIdSet: !!wa.get('phoneId'),
    phoneId: String(wa.get('phoneId') ?? ''),
    remindersOn: wa.get('on') === true,
    checkedAt: new Date().toISOString(),
    error: null,
  };
}

async function refreshStats(t: Tenant): Promise<TenantStats> {
  let stats: TenantStats;
  try {
    stats = await collectStats(t.projectId);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logger.warn('Stats failed', { id: t.id, msg });
    stats = { ...(t.stats ?? emptyStats()), checkedAt: new Date().toISOString(), error: msg.slice(0, 300) };
  }
  await db.collection('tenants').doc(t.id).update({ stats });
  await refreshWallet(t);
  return stats;
}

// ---------- WhatsApp money ----------

const walletRef = (id: string) => db.collection('wallets').doc(id);
const ratesRef = () => db.collection('settings').doc('whatsappRates');

/** Delivered messages of each kind in the shop, all time. Equality filters only, so the shop needs no extra index. */
async function deliveredCounts(projectId: string): Promise<KindCounts> {
  const col = shopDb(projectId).collection('messages');
  const counts = await Promise.all(
    WALLET_KINDS.map(async (k) => [k, (await col.where('kind', '==', k).where('status', 'in', ['Delivered', 'Read']).count().get()).data().count] as const),
  );
  return Object.fromEntries(counts) as KindCounts;
}

/** Charges new messages to a shop whose money is tracked. A failure is shown on the wallet and never stops the other numbers. */
async function refreshWallet(t: Tenant) {
  const ref = walletRef(t.id);
  try {
    if (!(await ref.get()).exists) return;
    const counts = await deliveredCounts(t.projectId);
    await db.runTransaction(async (tx) => {
      const [w, r] = await Promise.all([tx.get(ref), tx.get(ratesRef())]);
      if (w.exists) tx.set(ref, charge(w.data() as Wallet, counts, ratesOf(r.data()), istDate(), new Date().toISOString()));
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logger.warn('Wallet refresh failed', { id: t.id, msg });
    await ref.update({ error: msg.slice(0, 300) }).catch(() => undefined);
  }
}

/** Starting balance, money added, or a correction to what Meta shows. The request ID makes a repeated call count once. */
export const recordWallet = onCall({ region: REGION }, async (req) => {
  const by = requireAdmin(req);
  const t = await tenantOf(str(req.data?.tenantId, 'shop'));
  if (!live(t)) throw new HttpsError('failed-precondition', 'This shop has no Firebase project yet.');
  const requestId = str(req.data?.requestId, 'request ID');
  if (!/^[A-Za-z0-9-]{8,64}$/.test(requestId)) throw new HttpsError('invalid-argument', 'Bad request ID.');
  const type = req.data?.type as WalletEntryType;
  if (!['start', 'add', 'correct'].includes(type)) throw new HttpsError('invalid-argument', 'Choose what happened.');
  const amount = req.data?.amount;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > 10_000_000 || (type === 'add' && amount === 0)) {
    throw new HttpsError('invalid-argument', 'Enter the amount.');
  }
  const date = str(req.data?.date, 'date');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpsError('invalid-argument', 'Enter the date.');
  const note = typeof req.data?.note === 'string' ? req.data.note.slice(0, 200) : '';

  const counts = await deliveredCounts(t.projectId);
  const ref = walletRef(t.id);
  const entry = db.collection('walletEntries').doc(requestId);
  await db.runTransaction(async (tx) => {
    const [w, r, done] = await Promise.all([tx.get(ref), tx.get(ratesRef()), tx.get(entry)]);
    if (done.exists) return;
    if (type === 'start' && w.exists) throw new HttpsError('already-exists', 'Tracking has already started for this shop.');
    if (type !== 'start' && !w.exists) throw new HttpsError('failed-precondition', 'Enter the starting balance first.');
    const now = new Date().toISOString();
    const current = w.exists ? charge(w.data() as Wallet, counts, ratesOf(r.data()), istDate(), now) : newWallet(t.id, counts, istDate(), now);
    const { wallet, change } = applyEntry(current, type, amount);
    tx.set(ref, wallet);
    tx.create(entry, { tenantId: t.id, type, amount: change, balance: balanceOf(wallet), date, note, by, createdAt: now });
  });
  return { ok: true };
});

const emptyStats = (): TenantStats => ({
  today: usageOf(null),
  month: usageOf(null),
  customers: 0,
  staff: 0,
  billsThisMonth: 0,
  lastActive: null,
  phoneIdSet: false,
  remindersOn: false,
  checkedAt: new Date().toISOString(),
  error: null,
});

const plain = (d: DocumentData | undefined) => JSON.parse(JSON.stringify(d ?? {}, (_k, v) => (v instanceof Timestamp ? v.toDate().toISOString() : v)));

/** Shop page: fresh numbers, the last 30 days of WhatsApp use, staff, roles and devices. */
export const shopDetails = onCall({ region: REGION, timeoutSeconds: 60 }, async (req) => {
  requireAdmin(req);
  const t = await tenantOf(str(req.data?.tenantId, 'shop'));
  if (!live(t)) throw new HttpsError('failed-precondition', 'This shop has no Firebase project yet.');
  const stats = await refreshStats(t);
  if (stats.error) return { stats, days: [], users: [], roles: [], devices: [] };
  const s = shopDb(t.projectId);
  const from = addDays(istDate(), -29);
  const [days, users, roles, devices] = await Promise.all([
    s.collection('usage').where('date', '>=', from).get(),
    s.collection('users').get(),
    s.collection('roles').get(),
    s.collection('devices').get(),
  ]);
  return {
    stats,
    days: days.docs.map((d) => ({ date: String(d.get('date')), ...usageOf(d.data()) })).sort((a, b) => a.date.localeCompare(b.date)),
    users: users.docs.map((u) => ({
      id: u.id,
      name: String(u.get('name') ?? ''),
      role: String(u.get('role') ?? ''),
      email: String(u.get('email') ?? ''),
      active: u.get('active') === true,
    })),
    roles: roles.docs.map((r) => ({ id: r.id, name: String(r.get('name') ?? ''), perms: plain(r.get('perms')) as Record<string, number> })),
    devices: devices.docs.map((d) => ({
      id: d.id,
      name: String(d.get('label') || d.get('name') || d.id),
      approved: d.get('approved') === true,
    })),
  };
});

/** Refresh button on the shops list. */
export const refreshShop = onCall({ region: REGION }, async (req) => {
  requireAdmin(req);
  const t = await tenantOf(str(req.data?.tenantId, 'shop'));
  if (!live(t)) throw new HttpsError('failed-precondition', 'This shop has no Firebase project yet.');
  return { stats: await refreshStats(t) };
});

/** Sends the plan to the shop again (after a failed push). */
export const resendPlan = onCall({ region: REGION }, async (req) => {
  const who = requireAdmin(req);
  const t = await tenantOf(str(req.data?.tenantId, 'shop'));
  if (!live(t)) throw new HttpsError('failed-precondition', 'This shop has no Firebase project yet.');
  await pushPlan(t.id, t, who);
  const after = await tenantOf(t.id);
  if (after.pushError) throw new HttpsError('unavailable', after.pushError);
  return { ok: true };
});

/** Switches a shop staff login off or on. Switching off also ends its open sessions. */
export const setStaffActive = onCall({ region: REGION }, async (req) => {
  const who = requireAdmin(req);
  const t = await tenantOf(str(req.data?.tenantId, 'shop'));
  const userId = str(req.data?.userId, 'user');
  const active = req.data?.active === true;
  if (!live(t)) throw new HttpsError('failed-precondition', 'This shop has no Firebase project yet.');
  const s = shopDb(t.projectId);
  const ref = s.collection('users').doc(userId);
  const name = await s.runTransaction(async (tx) => {
    const [u, all] = await Promise.all([tx.get(ref), tx.get(s.collection('users'))]);
    if (!u.exists) throw new HttpsError('not-found', 'Staff login not found.');
    if (!active && u.get('role') === OWNER_ROLE) {
      const owners = all.docs.filter((d) => d.id !== userId && d.get('active') === true && d.get('role') === OWNER_ROLE).length;
      if (!owners) throw new HttpsError('failed-precondition', 'Keep at least one active Super admin login in the shop.');
    }
    tx.update(ref, { active, updatedAt: Timestamp.now(), ...(active ? {} : { sessions: FieldValue.delete() }) });
    return String(u.get('name') ?? userId);
  });
  await s.collection('auditLog').add({
    at: Timestamp.now(),
    user: 'Optimize',
    action: active ? 'User switched on by Optimize' : 'User switched off by Optimize',
    record: name,
  });
  logger.info('Staff login changed', { tenant: t.id, userId, active, by: who });
  return { ok: true };
});

/**
 * Removes a shop from the admin panel. The shop's app is stopped first (as when a subscription is
 * cancelled), so it does not go on for free where nobody sees it. The record and its WhatsApp balance
 * are kept in deletedShops; payments, balance entries and the shop's own Firebase project are not touched.
 */
export const deleteShop = onCall({ region: REGION, timeoutSeconds: 60 }, async (req) => {
  const by = requireAdmin(req);
  const t = await tenantOf(str(req.data?.tenantId, 'shop'));
  if (str(req.data?.confirmName, 'shop name').trim() !== t.name.trim()) {
    throw new HttpsError('invalid-argument', 'The name does not match. Type the shop name exactly.');
  }
  if (live(t)) {
    // The same project can be listed twice by mistake. Deleting one entry must not stop the other.
    const same = await db.collection('tenants').where('projectId', '==', t.projectId).get();
    const usedByAnother = same.docs.some((d) => d.id !== t.id && live(d.data() as Tenant));
    if (!usedByAnother) {
      try {
        await shopDb(t.projectId)
          .collection('settings')
          .doc('plan')
          .set({ ...shopPlanDoc({ ...t, status: 'cancelled' }, await planTemplate(t.plan)), updatedAt: Timestamp.now(), by });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        logger.warn('Shop could not be stopped before delete', { id: t.id, project: t.projectId, msg });
        if (req.data?.force !== true) {
          throw new HttpsError('unavailable', `The shop's app could not be stopped, so nothing was deleted. ${msg.slice(0, 200)}`);
        }
      }
    }
  }
  const ref = db.collection('tenants').doc(t.id);
  await db.runTransaction(async (tx) => {
    const [shop, wallet] = await Promise.all([tx.get(ref), tx.get(walletRef(t.id))]);
    if (!shop.exists) return;
    tx.set(db.collection('deletedShops').doc(t.id), { ...shop.data(), wallet: wallet.data() ?? null, deletedAt: new Date().toISOString(), deletedBy: by });
    tx.delete(ref);
    if (wallet.exists) tx.delete(wallet.ref);
  });
  logger.info('Shop deleted', { tenant: t.id, project: t.projectId, by });
  return { ok: true };
});

/** Every 30 minutes: fresh numbers for the shops list and home screen. */
export const refreshAllShops = onSchedule(
  { schedule: 'every 30 minutes', region: REGION, timeZone: 'Asia/Kolkata', timeoutSeconds: 300 },
  async () => {
    const shops = await db.collection('tenants').get();
    for (const d of shops.docs) {
      const t = { id: d.id, ...(d.data() as Omit<Tenant, 'id'>) };
      // A shop deleted while this runs must not stop the rest.
      if (live(t) && t.status !== 'cancelled') await refreshStats(t).catch((e) => logger.warn('Refresh failed', { id: t.id, msg: String(e) }));
    }
  },
);
