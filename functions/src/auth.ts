// Sign-in and users (PDF p.3, "Sign-in and roles"):
// 1. An admin approves each shop computer or phone once.
// 2. Staff pick their name and enter a 4-digit PIN. Five wrong PINs lock the name for 15 minutes.
// 3. The server checks the PIN and signs the user in with a Firebase custom token carrying the role.
// PIN hashes live in `pins`, which the browser can never read (see firestore.rules).

import { getAuth } from 'firebase-admin/auth';
import { Timestamp } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireAccess } from './access.js';
import { BRANCH, COL, PIN_PEPPER, REGION, SETUP_CODE, db } from './config.js';
import { audit } from './messages.js';
import { ADMIN_ROLE, DEFAULT_ROLES, attempt, deviceCode, hashPin, isDeviceId, isPin, pinMatches, type PinRecord } from './pin.js';

const appCheck = process.env.ENFORCE_APP_CHECK === 'true';
const opts = { region: REGION, enforceAppCheck: appCheck, maxInstances: 10 };

const text = (v: unknown, name: string, max = 60): string => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw new HttpsError('invalid-argument', `Enter ${name}.`);
  if (s.length > max) throw new HttpsError('invalid-argument', `${name[0]?.toUpperCase()}${name.slice(1)} is too long.`);
  return s;
};

const users = () => db.collection(COL.users);
const devices = () => db.collection(COL.devices);
const pins = () => db.collection(COL.pins);

/** No more than this many devices may wait for approval, so the list cannot be flooded. */
const MAX_PENDING_DEVICES = 20;

export type LoginOptions =
  | { status: 'setup' }
  | { status: 'pending'; code: string; shop: string }
  | { status: 'approved'; shop: string; logo: string; users: { id: string; name: string; role: string; locked: boolean }[] };

/**
 * What the sign-in screen shows. Needs no sign-in: it registers an unknown device as waiting,
 * and lists names only for an approved device.
 */
export const loginOptions = onCall(opts, async (req): Promise<LoginOptions> => {
  const deviceId = req.data?.deviceId;
  if (!isDeviceId(deviceId)) throw new HttpsError('invalid-argument', 'This browser has no device ID. Reload the page.');
  if ((await users().limit(1).get()).empty) return { status: 'setup' };

  const company = (await db.collection(COL.settings).doc('company').get()).data() ?? {};
  const shop = String(company.name ?? '');
  const ref = devices().doc(deviceId);
  const dev = await ref.get();
  if (!dev.exists) {
    const waiting = await devices().where('approved', '==', false).count().get();
    if (waiting.data().count >= MAX_PENDING_DEVICES) {
      throw new HttpsError('resource-exhausted', 'Too many devices are waiting. Ask an admin to clear the list in Settings.');
    }
    const name = typeof req.data?.deviceName === 'string' ? req.data.deviceName.slice(0, 60) : 'New device';
    await ref.create({ name, approved: false, code: deviceCode(deviceId), requestedAt: Timestamp.now(), branchId: BRANCH });
  }
  if (!dev.get('approved')) return { status: 'pending', code: deviceCode(deviceId), shop };

  const [us, roles, locks] = await Promise.all([
    users().where('active', '==', true).get(),
    db.collection(COL.roles).get(),
    pins().where('lockedUntil', '>', Date.now()).get(),
  ]);
  const roleName = new Map(roles.docs.map((r) => [r.id, String(r.get('name') ?? '')]));
  const locked = new Set(locks.docs.map((d) => d.id));
  return {
    status: 'approved',
    shop,
    logo: String(company.logo ?? ''),
    users: us.docs
      .map((u) => ({ id: u.id, name: String(u.get('name')), role: roleName.get(String(u.get('role'))) ?? '', locked: locked.has(u.id) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
});

export type PinLoginResult =
  | { ok: true; token: string }
  | { ok: false; reason: 'wrong'; attemptsLeft: number }
  | { ok: false; reason: 'locked'; minutes: number }
  | { ok: false; reason: 'device' };

export const pinLogin = onCall({ ...opts, secrets: [PIN_PEPPER] }, async (req): Promise<PinLoginResult> => {
  const { deviceId, userId, pin } = req.data ?? {};
  if (!isDeviceId(deviceId) || typeof userId !== 'string' || !userId || !isPin(pin)) {
    throw new HttpsError('invalid-argument', 'Choose your name and enter your 4-digit PIN.');
  }
  const dev = await devices().doc(deviceId).get();
  if (!dev.get('approved')) return { ok: false, reason: 'device' };
  const user = (await users().doc(userId).get()).data();
  if (!user?.active) return { ok: false, reason: 'wrong', attemptsLeft: 0 };

  const pinRef = pins().doc(userId);
  const result = await db.runTransaction(async (tx) => {
    const rec = (await tx.get(pinRef)).data() as PinRecord | undefined;
    if (!rec) return { ok: false as const, reason: 'wrong' as const, attemptsLeft: 0 };
    const a = attempt(rec, () => pinMatches(pin, rec, PIN_PEPPER.value()), Date.now());
    if (a.next) tx.update(pinRef, a.next);
    if (a.ok) return { ok: true as const };
    return a.reason === 'locked' ? { ok: false as const, reason: 'locked' as const, minutes: a.minutes } : { ok: false as const, reason: 'wrong' as const, attemptsLeft: a.attemptsLeft };
  });

  const name = String(user.name ?? userId);
  const where = String(dev.get('name') ?? deviceId);
  if (!result.ok) {
    if (result.reason === 'locked') await audit(name, 'Name locked after wrong PINs', where);
    return result;
  }
  await devices().doc(deviceId).update({ lastUsedAt: Timestamp.now(), lastUser: name });
  await audit(name, 'Signed in', where);
  const token = await getAuth().createCustomToken(userId, { role: String(user.role), branchId: BRANCH });
  return { ok: true, token };
});

/**
 * First-time setup, allowed only while there are no users. Needs the SETUP_CODE secret, so a
 * stranger who finds the address first cannot claim the shop. Creates the starting roles, the
 * admin, and approves the device it is run on.
 */
export const setupShop = onCall({ ...opts, secrets: [PIN_PEPPER, SETUP_CODE] }, async (req): Promise<{ token: string }> => {
  const d = req.data ?? {};
  if (typeof d.setupCode !== 'string' || d.setupCode !== SETUP_CODE.value()) {
    throw new HttpsError('permission-denied', 'The setup code is wrong.');
  }
  if (!isDeviceId(d.deviceId)) throw new HttpsError('invalid-argument', 'This browser has no device ID. Reload the page.');
  const shop = text(d.shopName, 'the shop name', 80);
  const adminName = text(d.adminName, 'your name');
  if (!isPin(d.pin)) throw new HttpsError('invalid-argument', 'The PIN must be exactly 4 digits.');
  const deviceName = typeof d.deviceName === 'string' && d.deviceName.trim() ? d.deviceName.trim().slice(0, 60) : 'First device';

  const adminRef = users().doc();
  await db.runTransaction(async (tx) => {
    if (!(await tx.get(users().limit(1))).empty) throw new HttpsError('already-exists', 'This shop is already set up. Sign in instead.');
    const now = Timestamp.now();
    for (const r of DEFAULT_ROLES) tx.set(db.collection(COL.roles).doc(r.id), { name: r.name, perms: r.perms, branchId: BRANCH });
    tx.set(adminRef, { name: adminName, role: ADMIN_ROLE, active: true, branchId: BRANCH, createdAt: now });
    tx.set(pins().doc(adminRef.id), { ...hashPin(d.pin, PIN_PEPPER.value()), failed: 0, lockedUntil: null });
    tx.set(devices().doc(d.deviceId), { name: deviceName, approved: true, code: deviceCode(d.deviceId), requestedAt: now, approvedBy: adminName, branchId: BRANCH });
    tx.set(db.collection(COL.settings).doc('company'), { name: shop, branchId: BRANCH }, { merge: true });
  });
  await audit(adminName, 'Shop set up', shop);
  logger.info('Shop set up', { shop });
  return { token: await getAuth().createCustomToken(adminRef.id, { role: ADMIN_ROLE, branchId: BRANCH }) };
});

/** Add or edit a user (Settings, Users). PINs are hashed here and never stored in readable form. */
export const saveUser = onCall({ ...opts, secrets: [PIN_PEPPER] }, async (req): Promise<{ id: string }> => {
  const caller = await requireAccess(req, 'setup', 2);
  const d = req.data ?? {};
  const id = typeof d.id === 'string' && d.id ? d.id : null;
  const name = text(d.name, 'a name');
  const role = text(d.role, 'a role', 100);
  const active = d.active !== false;
  const pin = typeof d.pin === 'string' && d.pin ? d.pin : null;
  if (pin !== null && !isPin(pin)) throw new HttpsError('invalid-argument', 'The PIN must be exactly 4 digits.');
  if (!id && pin === null) throw new HttpsError('invalid-argument', 'The PIN must be exactly 4 digits.');

  const ref = id ? users().doc(id) : users().doc();
  await db.runTransaction(async (tx) => {
    const [all, roleDoc, existing] = await Promise.all([tx.get(users()), tx.get(db.collection(COL.roles).doc(role)), id ? tx.get(ref) : null]);
    if (!roleDoc.exists) throw new HttpsError('invalid-argument', 'This role does not exist.');
    if (id && !existing?.exists) throw new HttpsError('not-found', 'User not found.');
    const others = all.docs.filter((u) => u.id !== ref.id);
    if (others.some((u) => String(u.get('name')).toLowerCase() === name.toLowerCase())) {
      throw new HttpsError('already-exists', 'Another user has this name.');
    }
    const admins = others.filter((u) => u.get('active') && u.get('role') === ADMIN_ROLE).length + (active && role === ADMIN_ROLE ? 1 : 0);
    if (admins === 0) throw new HttpsError('failed-precondition', 'Keep at least one active Admin.');
    tx.set(ref, { name, role, active, branchId: BRANCH, updatedAt: Timestamp.now(), ...(id ? {} : { createdAt: Timestamp.now() }) }, { merge: true });
    if (pin) tx.set(pins().doc(ref.id), { ...hashPin(pin, PIN_PEPPER.value()), failed: 0, lockedUntil: null });
  });
  // A user switched off is signed out everywhere within the hour; the rules block them at once.
  if (!active) await getAuth().revokeRefreshTokens(ref.id).catch(() => undefined);
  await audit(caller.name, id ? 'User edited' : 'User added', name);
  return { id: ref.id };
});

/** Remove a device from the list (Settings, Devices). Approving or blocking is a plain write the rules allow. */
export const removeDevice = onCall(opts, async (req) => {
  const caller = await requireAccess(req, 'setup', 2);
  const deviceId = req.data?.deviceId;
  if (!isDeviceId(deviceId)) throw new HttpsError('invalid-argument', 'Unknown device.');
  const ref = devices().doc(deviceId);
  const name = String((await ref.get()).get('name') ?? deviceId);
  await ref.delete();
  await audit(caller.name, 'Device removed', name);
  return { ok: true };
});

