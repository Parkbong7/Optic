// End-to-end check of phase 1 ("done when an admin can sign in, create a user and see a
// different menu per role") against the Auth, Firestore and Functions emulators.
// Run with `npm run test:flow` (builds the functions first). Uses functions/.secret.local.

import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithCustomToken, signOut } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, updateDoc } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const PROJECT = 'demo-optics-flow';
const SETUP_CODE = 'emulator-setup'; // functions/.secret.local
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

describe('first-time setup', () => {
  it('a new project asks for setup', async () => {
    expect(await fn('loginOptions')({ deviceId: counter })).toEqual({ status: 'setup' });
  });

  it('refuses a wrong setup code', async () => {
    expect(await errCode(fn('setupShop')({ setupCode: 'guess', deviceId: counter, shopName: 'X', adminName: 'Y', pin: '1234' }))).toBe('functions/permission-denied');
  });

  it('creates the admin, the roles and approves this device', async () => {
    const r = await fn<{ token: string }>('setupShop')({ setupCode: SETUP_CODE, deviceId: counter, deviceName: 'Counter PC', shopName: 'Clear View Opticals', adminName: 'Meera', pin: '2468' });
    expect(r.token).toBeTruthy();
    const opts = await fn('loginOptions')({ deviceId: counter });
    expect(opts).toMatchObject({ status: 'approved', shop: 'Clear View Opticals', users: [{ name: 'Meera', role: 'Admin', locked: false }] });
  });

  it('cannot be run a second time', async () => {
    expect(await errCode(fn('setupShop')({ setupCode: SETUP_CODE, deviceId: counter, shopName: 'Taken', adminName: 'Z', pin: '1111' }))).toBe('functions/already-exists');
  });
});

describe('devices and PIN sign-in', () => {
  let adminId = '';

  it('a new device waits for approval and sees no names', async () => {
    const opts = await fn('loginOptions')({ deviceId: phone, deviceName: 'Android · Chrome' });
    expect(opts).toEqual({ status: 'pending', code: 'BBBB-BBBB', shop: 'Clear View Opticals' });
    adminId = ((await fn<any>('loginOptions')({ deviceId: counter })).users[0].id) as string;
    expect(await fn('pinLogin')({ deviceId: phone, userId: adminId, pin: '2468' })).toEqual({ ok: false, reason: 'device' });
  });

  it('the admin signs in with the PIN and approves the device', async () => {
    const r = await fn<{ ok: boolean; token: string }>('pinLogin')({ deviceId: counter, userId: adminId, pin: '2468' });
    expect(r.ok).toBe(true);
    await signInWithCustomToken(getAuth(app), r.token);
    await updateDoc(doc(getFirestore(app), `devices/${phone}`), { approved: true, approvedBy: 'Meera' });
    expect((await fn<any>('loginOptions')({ deviceId: phone })).status).toBe('approved');
  });

  it('the admin creates a billing user; the server keeps only a hash of the PIN', async () => {
    const { id } = await fn<{ id: string }>('saveUser')({ name: 'Ravi', role: 'r3', active: true, pin: '1357' });
    const u = await getDoc(doc(getFirestore(app), `users/${id}`));
    expect(u.data()).toMatchObject({ name: 'Ravi', role: 'r3', active: true });
    expect(JSON.stringify(u.data())).not.toContain('1357');
    expect(await errCode(getDoc(doc(getFirestore(app), `pins/${id}`)))).toBe('permission-denied');
    expect(await errCode(fn('saveUser')({ name: 'ravi', role: 'r3', active: true, pin: '1111' }))).toBe('functions/already-exists');
    expect(await errCode(fn('saveUser')({ id: adminId, name: 'Meera', role: 'r3', active: true }))).toBe('functions/failed-precondition');
    await signOut(getAuth(app));
  });

  it('five wrong PINs lock the name, and even the right PIN is refused', async () => {
    const ravi = ((await fn<any>('loginOptions')({ deviceId: phone })).users as { id: string; name: string }[]).find((u) => u.name === 'Ravi')!;
    for (let left = 4; left >= 1; left--) {
      expect(await fn('pinLogin')({ deviceId: phone, userId: ravi.id, pin: '0000' })).toEqual({ ok: false, reason: 'wrong', attemptsLeft: left });
    }
    expect(await fn('pinLogin')({ deviceId: phone, userId: ravi.id, pin: '0000' })).toEqual({ ok: false, reason: 'locked', minutes: 15 });
    expect(await fn('pinLogin')({ deviceId: phone, userId: ravi.id, pin: '1357' })).toMatchObject({ ok: false, reason: 'locked' });
    const opts = await fn<any>('loginOptions')({ deviceId: phone });
    expect(opts.users.find((u: { name: string }) => u.name === 'Ravi').locked).toBe(true);
  });

  it('a billing user cannot create users or change settings', async () => {
    // The admin re-sets Ravi's PIN, which also clears the lock.
    const admin = await fn<{ token: string }>('pinLogin')({ deviceId: counter, userId: adminId, pin: '2468' });
    await signInWithCustomToken(getAuth(app), admin.token);
    const raviId = ((await fn<any>('loginOptions')({ deviceId: phone })).users as { id: string; name: string }[]).find((u) => u.name === 'Ravi')!.id;
    await fn('saveUser')({ id: raviId, name: 'Ravi', role: 'r3', active: true, pin: '1357' });
    await signOut(getAuth(app));

    const r = await fn<{ ok: boolean; token: string }>('pinLogin')({ deviceId: phone, userId: raviId, pin: '1357' });
    expect(r.ok).toBe(true);
    await signInWithCustomToken(getAuth(app), r.token);
    expect(await errCode(fn('saveUser')({ name: 'Intruder', role: 'r1', active: true, pin: '9999' }))).toBe('functions/permission-denied');
    expect(await errCode(updateDoc(doc(getFirestore(app), 'roles/r3'), { 'perms.setup': 2 }))).toBe('permission-denied');
    expect((await getDoc(doc(getFirestore(app), 'roles/r3'))).get('perms.setup')).toBe(0);
    await signOut(getAuth(app));
  });

  it('a switched-off user can no longer sign in', async () => {
    const admin = await fn<{ token: string }>('pinLogin')({ deviceId: counter, userId: adminId, pin: '2468' });
    await signInWithCustomToken(getAuth(app), admin.token);
    const raviId = ((await fn<any>('loginOptions')({ deviceId: counter })).users as { id: string; name: string }[]).find((u) => u.name === 'Ravi')!.id;
    await fn('saveUser')({ id: raviId, name: 'Ravi', role: 'r3', active: false });
    await signOut(getAuth(app));
    expect(await fn('pinLogin')({ deviceId: phone, userId: raviId, pin: '1357' })).toMatchObject({ ok: false, reason: 'wrong' });
    const names = (await fn<any>('loginOptions')({ deviceId: phone })).users.map((u: { name: string }) => u.name);
    expect(names).toEqual(['Meera']);
  });
});
