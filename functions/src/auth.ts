// Sign-in and users:
// 0. The super admin (the software owner) alone manages users, roles and devices. The shop's Admin asks them.
// 1. The super admin approves each shop computer or phone once.
// 2. Staff sign in with email and password (Firebase Authentication keeps the password hash).
// 3. A personal PIN, set by the super admin, then unlocks the app. The unlock is recorded on the server for that sign-in,
//    and the database rules refuse everything until it is there. Five wrong PINs lock for 15 minutes.
// PIN hashes live in `pins`, which the browser can never read (see firestore.rules).
// Users made before email sign-in use name and PIN once, only to add their email and password.

import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireAccess, requireSignedIn, requireSuperAdmin } from './access.js';
import { BRANCH, COL, PIN_PEPPER, REGION, SETUP_CODE, db } from './config.js';
import { audit } from './messages.js';
import { shopPlan } from './plan.js';
import { staffBlock } from './planRules.js';
import { ADMIN_ROLE, DEFAULT_ROLES, SUPER_ROLE, attempt, deviceCode, hashPin, isDeviceId, isPin, pinMatches, type PinRecord } from './pin.js';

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

/** An unlocked app stays unlocked this long at most. */
const SESSION_HOURS = 12;
const emailOf = (v: unknown): string => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) || s.length > 120) throw new HttpsError('invalid-argument', 'Enter a valid email address.');
  return s;
};

const passwordOf = (v: unknown): string => {
  if (typeof v !== 'string' || v.length < 8 || v.length > 100) throw new HttpsError('invalid-argument', 'The password needs at least 8 characters.');
  return v;
};

const newPin = (v: unknown): string => {
  if (!isPin(v)) throw new HttpsError('invalid-argument', 'The PIN must be 4 or 6 digits.');
  return v;
};

/** Creates or updates the Firebase Authentication account that has the same ID as the user. */
async function setAccount(uid: string, account: { email: string; password?: string }) {
  const auth = getAuth();
  try {
    const exists = await auth.getUser(uid).then(() => true, (e: { code?: string }) => {
      if (e.code === 'auth/user-not-found') return false;
      throw e;
    });
    if (exists) await auth.updateUser(uid, account);
    else await auth.createUser({ uid, ...account });
  } catch (e) {
    if ((e as { code?: string }).code === 'auth/email-already-exists') throw new HttpsError('already-exists', 'Another user has this email.');
    throw e;
  }
}

/** Adds an unknown device to the waiting list. */
async function device(deviceId: string, deviceName: unknown) {
  const ref = devices().doc(deviceId);
  const dev = await ref.get();
  if (!dev.exists) {
    const waiting = await devices().where('approved', '==', false).count().get();
    if (waiting.data().count >= MAX_PENDING_DEVICES) {
      throw new HttpsError('resource-exhausted', 'Too many devices are waiting. Contact your software provider.');
    }
    const name = typeof deviceName === 'string' ? deviceName.slice(0, 60) : 'New device';
    await ref.create({ name, approved: false, code: deviceCode(deviceId), requestedAt: Timestamp.now(), branchId: BRANCH });
  }
  return { approved: dev.get('approved') === true, name: deviceLabel(dev, deviceId) };
}

const approvedDevice = async (deviceId: unknown) => {
  if (!isDeviceId(deviceId)) throw new HttpsError('invalid-argument', 'This browser has no device ID. Reload the page.');
  const dev = await devices().doc(deviceId).get();
  return dev.get('approved') === true ? { ref: dev.ref, name: deviceLabel(dev, deviceId) } : null;
};

/** Checks a PIN and counts the attempt. */
async function checkPin(uid: string, pin: string) {
  const ref = pins().doc(uid);
  return db.runTransaction(async (tx) => {
    const rec = (await tx.get(ref)).data() as PinRecord | undefined;
    if (!rec) return { ok: false as const, reason: 'wrong' as const, attemptsLeft: 0 };
    const a = attempt(rec, () => pinMatches(pin, rec, PIN_PEPPER.value()), Date.now());
    if (a.next) tx.update(ref, a.next);
    if (a.ok) return { ok: true as const };
    return a.reason === 'locked' ? { ok: false as const, reason: 'locked' as const, minutes: a.minutes } : { ok: false as const, reason: 'wrong' as const, attemptsLeft: a.attemptsLeft };
  });
}

/** No more than this many devices may wait for approval, so the list cannot be flooded. */
const MAX_PENDING_DEVICES = 20;


/** The name the admin gave the device ("Counter PC"), else what the browser reported ("Windows · Chrome"). */
const deviceLabel = (dev: { get: (f: string) => unknown }, id: string): string =>
  String(dev.get('label') || dev.get('name') || id);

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
  const [anyUser, companyDoc] = await Promise.all([users().limit(1).get(), db.collection(COL.settings).doc('company').get()]);
  if (anyUser.empty) return { status: 'setup' };

  const company = companyDoc.data() ?? {};
  const shop = String(company.name ?? '');
  if (!(await device(deviceId, req.data?.deviceName)).approved) return { status: 'pending', code: deviceCode(deviceId), shop };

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
      .filter((u) => !u.get('email'))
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
  // Once a user has an email, name and PIN alone no longer sign them in.
  if (!user?.active || user.email) return { ok: false, reason: 'wrong', attemptsLeft: 0 };

  const result = await checkPin(userId, pin);

  const name = String(user.name ?? userId);
  const where = deviceLabel(dev, deviceId);
  if (!result.ok) {
    if (result.reason === 'locked') await audit(name, 'Name locked after wrong PINs', where);
    return result;
  }
  await devices().doc(deviceId).update({ lastUsedAt: Timestamp.now(), lastUser: name });
  await audit(name, 'Signed in', where);
  const token = await getAuth().createCustomToken(userId, { role: String(user.role), branchId: BRANCH });
  return { ok: true, token };
});

export interface SessionInfo {
  shop: string;
  logo: string;
  name: string;
  email: string;
  needsEmail: boolean;
  hasPin: boolean;
  pinLength: number;
  device: 'approved' | 'pending';
  code: string;
}

/** What the lock screen shows for the signed-in user. */
export const sessionInfo = onCall(opts, async (req): Promise<SessionInfo> => {
  const s = await requireSignedIn(req);
  const deviceId = req.data?.deviceId;
  if (!isDeviceId(deviceId)) throw new HttpsError('invalid-argument', 'This browser has no device ID. Reload the page.');
  const [dev, pin, company] = await Promise.all([device(deviceId, req.data?.deviceName), pins().doc(s.uid).get(), db.collection(COL.settings).doc('company').get()]);
  return {
    shop: String(company.get('name') ?? ''),
    logo: String(company.get('logo') ?? ''),
    name: String(s.user.name ?? ''),
    email: String(s.user.email ?? ''),
    needsEmail: !s.user.email,
    hasPin: pin.exists,
    pinLength: Number(pin.get('len') ?? 4),
    device: dev.approved ? 'approved' : 'pending',
    code: deviceCode(deviceId),
  };
});

export type UnlockResult =
  | { ok: true; until: number }
  | { ok: false; reason: 'wrong'; attemptsLeft: number }
  | { ok: false; reason: 'locked'; minutes: number }
  | { ok: false; reason: 'device' };

/** Unlocks this sign-in, and only this user's: the PIN is checked against the caller's own record. */
export const unlock = onCall({ ...opts, secrets: [PIN_PEPPER] }, async (req): Promise<UnlockResult> => {
  const s = await requireSignedIn(req);
  if (!s.user.email) throw new HttpsError('failed-precondition', 'Add your email and password first.');
  const dev = await approvedDevice(req.data?.deviceId);
  if (!dev) return { ok: false, reason: 'device' };
  const pin = newPin(req.data?.pin);
  const name = String(s.user.name ?? s.uid);
  const result = await checkPin(s.uid, pin);
  if (!result.ok) {
    if (result.reason === 'locked') await audit(name, 'Name locked after wrong PINs', dev.name);
    return result;
  }

  const until = Date.now() + SESSION_HOURS * 3600_000;
  const ref = users().doc(s.uid);
  await db.runTransaction(async (tx) => {
    const old = ((await tx.get(ref)).get('sessions') ?? {}) as Record<string, Timestamp>;
    const live = Object.fromEntries(Object.entries(old).filter(([, t]) => t.toMillis() > Date.now()));
    tx.update(ref, { sessions: { ...live, [String(s.authTime)]: Timestamp.fromMillis(until) } });
  });
  await Promise.all([dev.ref.update({ lastUsedAt: Timestamp.now(), lastUser: name }), audit(name, 'Signed in', dev.name)]);
  return { ok: true, until };
});

/** Locks this sign-in. The user stays signed in; the PIN opens it again. */
export const lockApp = onCall(opts, async (req) => {
  const s = await requireSignedIn(req);
  await users().doc(s.uid).update({ [`sessions.${s.authTime}`]: FieldValue.delete() });
  return { ok: true };
});

/** A user from before email sign-in adds an email and password, right after name and PIN. */
export const linkEmail = onCall(opts, async (req) => {
  const s = await requireSignedIn(req);
  if (s.user.email || s.provider !== 'custom') throw new HttpsError('failed-precondition', 'This user already has an email. Contact your software provider to change it.');
  const email = emailOf(req.data?.email);
  const password = passwordOf(req.data?.password);
  await setAccount(s.uid, { email, password });
  await users().doc(s.uid).update({ email });
  await audit(String(s.user.name ?? s.uid), 'Email sign-in set up', email);
  return { ok: true };
});

/**
 * First-time setup, allowed only while there are no users. Needs the SETUP_CODE secret, so a
 * stranger who finds the address first cannot claim the shop. Creates the starting roles, the
 * super admin, and approves the device it is run on. The super admin then adds the shop's Admin.
 */
export const setupShop = onCall({ ...opts, secrets: [PIN_PEPPER, SETUP_CODE] }, async (req): Promise<{ ok: true }> => {
  const d = req.data ?? {};
  if (typeof d.setupCode !== 'string' || d.setupCode !== SETUP_CODE.value()) {
    throw new HttpsError('permission-denied', 'The setup code is wrong.');
  }
  if (!isDeviceId(d.deviceId)) throw new HttpsError('invalid-argument', 'This browser has no device ID. Reload the page.');
  const shop = text(d.shopName, 'the shop name', 80);
  const adminName = text(d.adminName, 'your name');
  const email = emailOf(d.email);
  const password = passwordOf(d.password);
  const pin = newPin(d.pin);
  const deviceName = typeof d.deviceName === 'string' && d.deviceName.trim() ? d.deviceName.trim().slice(0, 60) : 'First device';
  const taken = () => new HttpsError('already-exists', 'This shop is already set up. Sign in instead.');
  if (!(await users().limit(1).get()).empty) throw taken();

  const adminRef = users().doc();
  await setAccount(adminRef.id, { email, password });
  try {
    await db.runTransaction(async (tx) => {
      if (!(await tx.get(users().limit(1))).empty) throw taken();
      const now = Timestamp.now();
      for (const r of DEFAULT_ROLES) tx.set(db.collection(COL.roles).doc(r.id), { name: r.name, perms: r.perms, branchId: BRANCH });
      tx.set(adminRef, { name: adminName, email, role: SUPER_ROLE, active: true, branchId: BRANCH, createdAt: now });
      tx.set(pins().doc(adminRef.id), { ...hashPin(pin, PIN_PEPPER.value()), failed: 0, lockedUntil: null });
      tx.set(devices().doc(d.deviceId), { name: deviceName, approved: true, code: deviceCode(d.deviceId), requestedAt: now, approvedBy: adminName, branchId: BRANCH });
      tx.set(db.collection(COL.settings).doc('company'), { name: shop, branchId: BRANCH }, { merge: true });
    });
  } catch (e) {
    await getAuth().deleteUser(adminRef.id).catch(() => undefined);
    throw e;
  }
  await audit(adminName, 'Shop set up', shop);
  logger.info('Shop set up', { shop });
  return { ok: true };
});

/**
 * For shops set up before the Super admin role existed: turns the calling Admin into the super
 * admin. Needs the SETUP_CODE secret, and works only while there is no super admin.
 */
export const claimSuperAdmin = onCall({ ...opts, secrets: [SETUP_CODE] }, async (req): Promise<{ ok: true }> => {
  const caller = await requireAccess(req, 'setup', 2);
  if (caller.role !== ADMIN_ROLE) throw new HttpsError('permission-denied', 'Your role cannot do this.');
  if (typeof req.data?.setupCode !== 'string' || req.data.setupCode !== SETUP_CODE.value()) {
    await audit(caller.name, 'Wrong setup code for Super admin', '');
    throw new HttpsError('permission-denied', 'The setup code is wrong.');
  }
  await db.runTransaction(async (tx) => {
    if (!(await tx.get(users().where('role', '==', SUPER_ROLE).limit(1))).empty) throw new HttpsError('already-exists', 'There is already a Super admin.');
    const r = DEFAULT_ROLES.find((x) => x.id === SUPER_ROLE)!;
    tx.set(db.collection(COL.roles).doc(SUPER_ROLE), { name: r.name, perms: r.perms, branchId: BRANCH });
    tx.update(users().doc(caller.uid), { role: SUPER_ROLE, updatedAt: Timestamp.now() });
  });
  await audit(caller.name, 'Became Super admin', '');
  return { ok: true };
});

/** Add or edit a user (Settings, Users). Only the super admin sets PINs; they are hashed here. */
export const saveUser = onCall({ ...opts, secrets: [PIN_PEPPER] }, async (req): Promise<{ id: string }> => {
  const caller = await requireSuperAdmin(req);
  const d = req.data ?? {};
  const id = typeof d.id === 'string' && d.id ? d.id : null;
  const name = text(d.name, 'a name');
  const role = text(d.role, 'a role', 100);
  const active = d.active !== false;
  const email = emailOf(d.email);
  const password = d.password ? passwordOf(d.password) : null;
  const pin = d.pin ? newPin(d.pin) : null;

  const ref = id ? users().doc(id) : users().doc();
  const plan = await shopPlan();
  const check = async (tx: FirebaseFirestore.Transaction) => {
    const [all, roleDoc, existing, oldPin] = await Promise.all([tx.get(users()), tx.get(db.collection(COL.roles).doc(role)), tx.get(ref), tx.get(pins().doc(ref.id))]);
    if (!roleDoc.exists) throw new HttpsError('invalid-argument', 'This role does not exist.');
    if (id && !existing.exists) throw new HttpsError('not-found', 'User not found.');
    const others = all.docs.filter((u) => u.id !== ref.id);
    if (others.some((u) => String(u.get('name')).toLowerCase() === name.toLowerCase())) throw new HttpsError('already-exists', 'Another user has this name.');
    if (others.some((u) => u.get('email') === email)) throw new HttpsError('already-exists', 'Another user has this email.');
    const supers = others.filter((u) => u.get('active') && u.get('role') === SUPER_ROLE).length + (active && role === SUPER_ROLE ? 1 : 0);
    if (supers === 0) throw new HttpsError('failed-precondition', 'Keep at least one active Super admin.');
    // Plan limit on staff logins. The software owner's own login (Super admin) is not counted.
    const staff = others.filter((u) => u.get('active') && u.get('role') !== SUPER_ROLE).length + (active && role !== SUPER_ROLE ? 1 : 0);
    const wasCounted = existing.exists && existing.get('active') && existing.get('role') !== SUPER_ROLE;
    const over = !wasCounted && staffBlock(plan, staff);
    if (over) throw new HttpsError('resource-exhausted', over);
    if (!oldPin.exists && !pin) throw new HttpsError('invalid-argument', 'Enter a PIN for this user.');
    return String(existing.get('email') ?? '');
  };

  const oldEmail = await db.runTransaction(check);
  if (!oldEmail && !password) throw new HttpsError('invalid-argument', 'Enter a password for this user.');
  const signInChanged = email !== oldEmail || password !== null;
  if (signInChanged) await setAccount(ref.id, { email, ...(password ? { password } : {}) });
  await db.runTransaction(async (tx) => {
    await check(tx);
    const now = Timestamp.now();
    // A new email, password or PIN, or switching off, also ends every unlocked session.
    const end = id && (signInChanged || pin || !active) ? { sessions: FieldValue.delete() } : {};
    tx.set(ref, { name, email, role, active, branchId: BRANCH, updatedAt: now, ...(id ? {} : { createdAt: now }), ...end }, { merge: true });
    // A new PIN also clears a lock from wrong attempts.
    if (pin) tx.set(pins().doc(ref.id), { ...hashPin(pin, PIN_PEPPER.value()), failed: 0, lockedUntil: null });
  });
  if (id && (signInChanged || !active)) await getAuth().revokeRefreshTokens(ref.id).catch(() => undefined);
  await audit(caller.name, id ? 'User edited' : 'User added', name);
  return { id: ref.id };
});

/** Remove a device from the list (Settings, Devices). Approving or blocking is a plain write the rules allow. */
export const removeDevice = onCall(opts, async (req) => {
  const caller = await requireSuperAdmin(req);
  const deviceId = req.data?.deviceId;
  if (!isDeviceId(deviceId)) throw new HttpsError('invalid-argument', 'Unknown device.');
  const ref = devices().doc(deviceId);
  const name = String((await ref.get()).get('name') ?? deviceId);
  await ref.delete();
  await audit(caller.name, 'Device removed', name);
  return { ok: true };
});

