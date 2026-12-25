// End-to-end check of phase 1 ("done when an admin can sign in, create a user and see a
// different menu per role") against the Auth, Firestore and Functions emulators.
// Run with `npm run test:flow` (builds the functions first). Uses functions/.secret.local.

import { readFileSync } from 'node:fs';
import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithCustomToken, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, updateDoc } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const PROJECT = 'demo-optics-flow';
const SETUP_CODE = 'emulator-setup'; // functions/.secret.local
const pepper = readFileSync(new URL('../.secret.local', import.meta.url), 'utf8').match(/^PIN_PEPPER=(.*)$/m)![1]!.trim();
const counter = 'a'.repeat(32); // first device: the shop counter
const phone = 'b'.repeat(32); // second device, waiting for approval

let app: FirebaseApp;
const fn = <O = any>(name: string) => (data: unknown) => httpsCallable<unknown, O>(getFunctions(app, 'asia-south1'), name)(data).then((r) => r.data);
const errCode = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string }) => e.code);

beforeAll(async () => {
  // Start from an empty project.
  await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
  app = initializeApp({ apiKey: 'fake-key', projectId: PROJECT, authDomain: `${PROJECT}.firebaseapp.com` });
  connectAuthEmulator(getAuth(app), 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(getFirestore(app), '127.0.0.1', 8080);
  connectFunctionsEmulator(getFunctions(app, 'asia-south1'), '127.0.0.1', 5001);
});

afterAll(async () => {
  if (app) await deleteApp(app);
});

const ADMIN = { email: 'meera@example.com', password: 'meera-pass-1' };
const RAVI = { email: 'ravi@example.com', password: 'ravi-pass-12' };
const signIn = (who: { email: string; password: string }) => signInWithEmailAndPassword(getAuth(app), who.email, who.password);
/** A new sign-in gets a new auth_time (whole seconds), so it is a different session. */
const nextSecond = () => new Promise((r) => setTimeout(r, 1100));
const read = (path: string) => errCode(getDoc(doc(getFirestore(app), path)));
const setup = (extra: object) => fn('setupShop')({ setupCode: SETUP_CODE, deviceId: counter, deviceName: 'Counter PC', shopName: 'Clear View Opticals', adminName: 'Meera', ...ADMIN, pin: '2468', ...extra });
let raviId = '';

describe('first-time setup', () => {
  it('a new project asks for setup', async () => {
    expect(await fn('loginOptions')({ deviceId: counter })).toEqual({ status: 'setup' });
  });

  it('refuses a wrong setup code, then creates the admin once', async () => {
    expect(await errCode(setup({ setupCode: 'guess' }))).toBe('functions/permission-denied');
    expect(await setup({})).toEqual({ ok: true });
    expect(await errCode(setup({ email: 'other@example.com' }))).toBe('functions/already-exists');
    // Nobody is listed for name and PIN: the admin has an email.
    expect(await fn('loginOptions')({ deviceId: counter })).toMatchObject({ status: 'approved', users: [] });
  });
});

describe('password, then PIN', () => {
  it('the password alone opens nothing', async () => {
    await signIn(ADMIN);
    expect(await fn('sessionInfo')({ deviceId: counter })).toMatchObject({ name: 'Meera', hasPin: true, pinLength: 4, needsEmail: false, device: 'approved' });
    expect(await read('settings/company')).toBe('permission-denied');
    expect(await errCode(fn('saveUser')({ name: 'X', role: 'r3', active: true, ...RAVI }))).toBe('functions/unauthenticated');
  });

  it('the PIN unlocks, lock closes it again', async () => {
    expect(await fn('unlock')({ deviceId: counter, pin: '0000' })).toEqual({ ok: false, reason: 'wrong', attemptsLeft: 4 });
    expect(await fn('unlock')({ deviceId: counter, pin: '2468' })).toMatchObject({ ok: true });
    expect(await read('settings/company')).toBe('ok');
    await fn('lockApp')({});
    expect(await errCode(fn('saveUser')({ name: 'X', role: 'r3', active: true, ...RAVI }))).toBe('functions/unauthenticated');
    await fn('unlock')({ deviceId: counter, pin: '2468' });
  });

  it('the admin adds a user with a unique email, password and PIN', async () => {
    expect(await errCode(fn('saveUser')({ name: 'Ravi', role: 'r3', active: true, email: ADMIN.email, password: 'whatever-1' }))).toBe('functions/already-exists');
    expect(await errCode(fn('saveUser')({ name: 'Ravi', role: 'r3', active: true, ...RAVI }))).toBe('functions/invalid-argument');
    raviId = (await fn<{ id: string }>('saveUser')({ name: 'Ravi', role: 'r3', active: true, ...RAVI, pin: '135790' })).id;
    const u = await getDoc(doc(getFirestore(app), `users/${raviId}`));
    expect(JSON.stringify(u.data())).not.toContain(RAVI.password);
    await updateDoc(doc(getFirestore(app), `devices/${phone}`), { approved: true }).catch(() => undefined);
    await fn('loginOptions')({ deviceId: phone });
    await updateDoc(doc(getFirestore(app), `devices/${phone}`), { approved: true, approvedBy: 'Meera' });
    await signOut(getAuth(app));

    await signIn(RAVI);
    expect(await fn('sessionInfo')({ deviceId: phone })).toMatchObject({ hasPin: true, pinLength: 6 });
    expect(await fn('unlock')({ deviceId: phone, pin: '135790' })).toMatchObject({ ok: true });
    expect(await read(`pins/${raviId}`)).toBe('permission-denied');
  });

  it('one user\'s PIN never unlocks another, and five wrong ones lock', async () => {
    await fn('lockApp')({});
    for (let left = 4; left >= 1; left--) {
      expect(await fn('unlock')({ deviceId: phone, pin: '2468' })).toEqual({ ok: false, reason: 'wrong', attemptsLeft: left });
    }
    expect(await fn('unlock')({ deviceId: phone, pin: '2468' })).toEqual({ ok: false, reason: 'locked', minutes: 15 });
    expect(await fn('unlock')({ deviceId: phone, pin: '135790' })).toMatchObject({ ok: false, reason: 'locked' });
  });

  it('only an admin can change a PIN, which also clears the lock', async () => {
    expect(await errCode(fn('saveUser')({ id: raviId, name: 'Ravi', role: 'r3', active: true, email: RAVI.email, pin: '1357' }))).toBe('functions/unauthenticated');
    await signOut(getAuth(app));
    await signIn(ADMIN);
    await fn('unlock')({ deviceId: counter, pin: '2468' });
    await fn('saveUser')({ id: raviId, name: 'Ravi', role: 'r3', active: true, email: RAVI.email, pin: '1357' });
    await signOut(getAuth(app));
    await signIn(RAVI);
    expect(await fn('unlock')({ deviceId: phone, pin: '1357' })).toMatchObject({ ok: true });
    expect(await errCode(fn('saveUser')({ name: 'Intruder', role: 'r1', active: true, email: 'i@example.com', password: 'intruder-1', pin: '9999' }))).toBe('functions/permission-denied');
    await signOut(getAuth(app));
  });

  it('a switched-off user can do nothing', async () => {
    await signIn(ADMIN);
    await fn('unlock')({ deviceId: counter, pin: '2468' });
    await fn('saveUser')({ id: raviId, name: 'Ravi', role: 'r3', active: false, email: RAVI.email });
    await signOut(getAuth(app));
    await signIn(RAVI);
    expect(await errCode(fn('unlock')({ deviceId: phone, pin: '1357' }))).toBe('functions/unauthenticated');
    await signOut(getAuth(app));
  });
});

describe('super admin and shop admin', () => {
  const BUYER = { email: 'buyer@example.com', password: 'buyer-pass-1' };
  const base = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
  const headers = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
  const setRole = (id: string, role: string) =>
    fetch(`${base}/users/${id}?updateMask.fieldPaths=role`, { method: 'PATCH', headers, body: JSON.stringify({ fields: { role: { stringValue: role } } }) });

  it('the shop admin has Settings but not users, roles or devices', async () => {
    await signIn(ADMIN);
    await fn('unlock')({ deviceId: counter, pin: '2468' });
    await fn('saveUser')({ name: 'Buyer', role: 'r1', active: true, ...BUYER, pin: '5555' });
    const me = getAuth(app).currentUser!.uid;
    // The last super admin cannot be demoted or switched off.
    expect(await errCode(fn('saveUser')({ id: me, name: 'Meera', role: 'r1', active: true, email: ADMIN.email }))).toBe('functions/failed-precondition');
    await signOut(getAuth(app));

    await signIn(BUYER);
    await fn('unlock')({ deviceId: counter, pin: '5555' });
    expect(await errCode(updateDoc(doc(getFirestore(app), 'settings/company'), { phone: '1' }))).toBe('ok');
    expect(await errCode(fn('saveUser')({ name: 'X', role: 'r3', active: true, email: 'x@example.com', password: 'xxxxxxxx1', pin: '1234' }))).toBe('functions/permission-denied');
    expect(await errCode(fn('removeDevice')({ deviceId: phone }))).toBe('functions/permission-denied');
    expect(await read(`devices/${phone}`)).toBe('permission-denied');
    expect(await errCode(fn('claimSuperAdmin')({ setupCode: SETUP_CODE }))).toBe('functions/already-exists');
    await signOut(getAuth(app));
  });

  it('in a shop from before, an admin with the setup code becomes super admin, once', async () => {
    await signIn(ADMIN);
    const me = getAuth(app).currentUser!.uid;
    await setRole(me, 'r1');
    await fetch(`${base}/roles/r0`, { method: 'DELETE', headers });
    await fn('unlock')({ deviceId: counter, pin: '2468' });
    expect(await errCode(fn('claimSuperAdmin')({ setupCode: 'guess' }))).toBe('functions/permission-denied');
    expect(await fn('claimSuperAdmin')({ setupCode: SETUP_CODE })).toEqual({ ok: true });
    expect(await read(`devices/${phone}`)).toBe('ok');
    await signOut(getAuth(app));
  });
});

describe('users from before email sign-in', () => {
  it('use name and PIN once to add an email, and then not again', async () => {
    await signIn(ADMIN);
    await fn('unlock')({ deviceId: counter, pin: '2468' });
    raviId = (await fn<{ id: string }>('saveUser')({ name: 'Old Timer', role: 'r3', active: true, email: 'tmp@example.com', password: 'tmp-pass-12', pin: '1111' })).id;
    await signOut(getAuth(app));
    // Make it look like a user from before: no email, a 4-digit PIN.
    const base = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
    const headers = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
    await fetch(`${base}/users/${raviId}?updateMask.fieldPaths=email`, { method: 'PATCH', headers, body: '{"fields":{}}' });
    const { hashPin } = await import('../src/pin');
    const rec = hashPin('4321', pepper);
    await fetch(`${base}/pins/${raviId}`, { method: 'PATCH', headers, body: JSON.stringify({ fields: { hash: { stringValue: rec.hash }, salt: { stringValue: rec.salt }, failed: { integerValue: '0' } } }) });

    const r = await fn<{ ok: boolean; token: string }>('pinLogin')({ deviceId: counter, userId: raviId, pin: '4321' });
    expect(r.ok).toBe(true);
    await signInWithCustomToken(getAuth(app), r.token);
    expect(await fn('sessionInfo')({ deviceId: counter })).toMatchObject({ needsEmail: true });
    expect(await errCode(fn('unlock')({ deviceId: counter, pin: '4321' }))).toBe('functions/failed-precondition');
    expect(await read('settings/company')).toBe('permission-denied');
    await fn('linkEmail')({ email: 'old@example.com', password: 'old-pass-123' });
    await signOut(getAuth(app));
    expect(await fn('pinLogin')({ deviceId: counter, userId: raviId, pin: '4321' })).toMatchObject({ ok: false });
    await signIn({ email: 'old@example.com', password: 'old-pass-123' });
    expect(await fn('unlock')({ deviceId: counter, pin: '4321' })).toMatchObject({ ok: true });
  });
});
