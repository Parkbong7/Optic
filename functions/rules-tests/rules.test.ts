// Security rule tests (PDF p.6, phase 1: "users, roles and database rules, with rule tests").
// Run with `npm run test:rules`, which starts the Firestore and Storage emulators.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
let env: RulesTestEnvironment;

const ALL = (v: number) =>
  Object.fromEntries(
    ['dashboard', 'customers', 'appointments', 'billing', 'invoices', 'orders', 'inventory', 'expenses', 'whatsapp', 'reports', 'setup'].map((k) => [k, v]),
  );

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-optics-rules',
    firestore: { rules: readFileSync(resolve(ROOT, 'firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 },
    storage: { rules: readFileSync(resolve(ROOT, 'storage.rules'), 'utf8'), host: '127.0.0.1', port: 9199 },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'roles/r0'), { name: 'Super admin', perms: ALL(2) });
    await setDoc(doc(db, 'users/super'), { name: 'Software owner', role: 'r0', active: true });
    await setDoc(doc(db, 'roles/r1'), { name: 'Admin', perms: ALL(2) });
    await setDoc(doc(db, 'roles/r3'), { name: 'Billing staff', perms: { ...ALL(0), dashboard: 1, customers: 2, billing: 2, invoices: 2, whatsapp: 1 } });
    await setDoc(doc(db, 'roles/r5'), { name: 'Viewer', perms: { ...ALL(0), setup: 1, whatsapp: 2 } });
    await setDoc(doc(db, 'users/admin'), { name: 'Owner', role: 'r1', active: true });
    await setDoc(doc(db, 'users/staff'), { name: 'Ravi', role: 'r3', active: true });
    await setDoc(doc(db, 'users/viewer'), { name: 'Viewer', role: 'r5', active: true });
    await setDoc(doc(db, 'roles/r4'), { name: 'Accountant', perms: { ...ALL(0), dashboard: 1, invoices: 1, expenses: 2, reports: 2 } });
    await setDoc(doc(db, 'users/accountant'), { name: 'Kala', role: 'r4', active: true });
    await setDoc(doc(db, 'customers/c1'), { name: 'Asha', phone: '9876543210', optIn: true });
    await setDoc(doc(db, 'eyeExams/e1'), { cust: 'c1', date: '2027-01-01' });
    await setDoc(doc(db, 'products/p1'), { name: 'Frame', price: 1499, cost: 600, qty: 3 });
    await setDoc(doc(db, 'invoices/i1'), { no: 'INV/26-27/0001', total: 1499 });
    await setDoc(doc(db, 'lensOrders/o1'), { cust: 'c1', status: 'Ordered', lab: 'Lab' });
    await setDoc(doc(db, 'users/gone'), { name: 'Old staff', role: 'r1', active: false });
    await setDoc(doc(db, 'pins/admin'), { hash: 'x', salt: 'y', failed: 0, lockedUntil: null });
    await setDoc(doc(db, 'devices/d1'), { name: 'Counter PC', approved: false });
    await setDoc(doc(db, 'settings/company'), { name: 'Demo Opticals' });
    await setDoc(doc(db, 'settings/whatsapp'), { on: false, months: 6, lastRunDate: '2027-01-01' });
    await setDoc(doc(db, 'masters/lists'), { brands: ['Ray-Ban'] });
    const until = new Date(Date.now() + 3600_000);
    for (const id of ['super', 'admin', 'staff', 'viewer', 'accountant', 'gone']) {
      await setDoc(doc(db, `users/${id}`), { sessions: { [AUTH_TIME]: until } }, { merge: true });
    }
    await setDoc(doc(db, 'messages/m1'), { cust: 'c1', status: 'Sent' });
    await setDoc(doc(db, 'auditLog/a1'), { user: 'Owner', action: 'Signed in', record: '', at: new Date() });
  });
});

// Every test sign-in happened at AUTH_TIME; beforeEach unlocks that session for each user.
const AUTH_TIME = 1000;
const signedIn = (uid: string, authTime = AUTH_TIME) => env.authenticatedContext(uid, { auth_time: authTime });
const as = (uid: string) => signedIn(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();

describe('signed out', () => {
  it('cannot read anything', async () => {
    await assertFails(getDoc(doc(anon(), 'settings/company')));
    await assertFails(getDocs(collection(anon(), 'users')));
    await assertFails(getDoc(doc(anon(), 'roles/r1')));
  });
});

describe('locked app', () => {
  it('a signed-in user whose PIN was not accepted reads and writes nothing', async () => {
    const other = signedIn('admin', 2000);
    await assertFails(getDoc(doc(other.firestore(), 'settings/company')));
    await assertFails(getDocs(collection(other.firestore(), 'customers')));
    await assertFails(uploadBytes(ref(other.storage(), 'branding/logo'), new Uint8Array([1]), { contentType: 'image/png' }));
  });
  it('an unlock that has expired no longer counts', async () => {
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'users/admin'), { sessions: { [AUTH_TIME]: new Date(Date.now() - 1000) } }));
    await assertFails(getDoc(doc(as('admin'), 'settings/company')));
  });
  it('nobody can unlock themselves from the browser', async () => {
    await assertFails(updateDoc(doc(signedIn('admin', 2000).firestore(), 'users/admin'), { sessions: { 2000: new Date(Date.now() + 3600_000) } }));
  });
});

describe('switched-off users', () => {
  it('lose all access at once, even with a valid sign-in', async () => {
    await assertFails(getDoc(doc(as('gone'), 'settings/company')));
    await assertFails(setDoc(doc(as('gone'), 'settings/company'), { name: 'Hacked' }));
  });
  it('a sign-in with no user document gets nothing', async () => {
    await assertFails(getDoc(doc(as('stranger'), 'settings/company')));
  });
});

describe('PINs', () => {
  it('are never readable or writable from a browser, even by the admin', async () => {
    await assertFails(getDoc(doc(as('admin'), 'pins/admin')));
    await assertFails(setDoc(doc(as('admin'), 'pins/staff'), { hash: 'mine' }));
  });
});

describe('users', () => {
  it('can be listed by staff (names on screens) but only changed through the server', async () => {
    await assertSucceeds(getDocs(collection(as('staff'), 'users')));
    await assertFails(updateDoc(doc(as('admin'), 'users/staff'), { role: 'r1' }));
    await assertFails(updateDoc(doc(as('staff'), 'users/staff'), { role: 'r1' }));
  });
});

describe('roles', () => {
  it('only the super admin can add a role and change its access', async () => {
    await assertSucceeds(setDoc(doc(as('super'), 'roles/r9'), { name: 'Helper', perms: ALL(0) }));
    await assertSucceeds(updateDoc(doc(as('super'), 'roles/r3'), { 'perms.reports': 1 }));
    await assertFails(setDoc(doc(as('admin'), 'roles/r8'), { name: 'Helper', perms: ALL(0) }));
    await assertFails(updateDoc(doc(as('admin'), 'roles/r3'), { 'perms.reports': 1 }));
  });
  it('nobody can weaken the Super admin or Admin role or delete a role', async () => {
    await assertFails(updateDoc(doc(as('super'), 'roles/r0'), { 'perms.setup': 0 }));
    await assertFails(updateDoc(doc(as('super'), 'roles/r1'), { 'perms.setup': 0 }));
    await assertFails(updateDoc(doc(as('admin'), 'roles/r0'), { 'perms.setup': 0 }));
    await assertFails(deleteDoc(doc(as('super'), 'roles/r3')));
  });
  it('an admin cannot create the Super admin role or take it', async () => {
    await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), 'roles/r0')));
    await assertFails(setDoc(doc(as('admin'), 'roles/r0'), { name: 'Super admin', perms: ALL(2) }));
    await assertFails(updateDoc(doc(as('admin'), 'users/admin'), { role: 'r0' }));
  });
  it('staff cannot give themselves more access', async () => {
    await assertFails(updateDoc(doc(as('staff'), 'roles/r3'), { 'perms.setup': 2 }));
  });
});

describe('settings and masters', () => {
  it('everyone signed in reads them; only setup editors change them', async () => {
    await assertSucceeds(getDoc(doc(as('staff'), 'settings/company')));
    await assertFails(updateDoc(doc(as('staff'), 'settings/company'), { name: 'X' }));
    await assertSucceeds(updateDoc(doc(as('admin'), 'settings/company'), { name: 'Clear View' }));
    await assertFails(updateDoc(doc(as('staff'), 'masters/lists'), { brands: [] }));
    await assertSucceeds(updateDoc(doc(as('admin'), 'masters/lists'), { brands: ['Titan'] }));
  });
  it("the reminder job's bookkeeping cannot be changed from a browser", async () => {
    await assertFails(updateDoc(doc(as('admin'), 'settings/whatsapp'), { lastRunDate: '2030-01-01' }));
    await assertSucceeds(updateDoc(doc(as('admin'), 'settings/whatsapp'), { months: 5 }));
  });
  it('WhatsApp editors can only flip the reminder switch', async () => {
    await assertSucceeds(updateDoc(doc(as('viewer'), 'settings/whatsapp'), { on: true }));
    await assertFails(updateDoc(doc(as('viewer'), 'settings/whatsapp'), { months: 1 }));
  });
  it('settings cannot be deleted', async () => {
    await assertFails(deleteDoc(doc(as('admin'), 'settings/company')));
  });
  it('the subscription plan is read by the shop but changed only by the Optimize admin panel', async () => {
    await assertSucceeds(getDoc(doc(as('staff'), 'settings/plan')));
    await assertFails(setDoc(doc(as('super'), 'settings/plan'), { plan: 'pro', msgsPerDay: null }));
    await assertFails(setDoc(doc(as('admin'), 'settings/plan'), { plan: 'pro' }));
  });
  it('usage counters are read-only', async () => {
    await assertSucceeds(getDoc(doc(as('staff'), 'usage/2026-12-27')));
    await assertFails(setDoc(doc(as('super'), 'usage/2026-12-27'), { bill: 0 }));
    await assertFails(getDoc(doc(anon(), 'usage/2026-12-27')));
  });
});

describe('devices', () => {
  it('only the super admin sees and approves them; the shop admin cannot', async () => {
    await assertSucceeds(getDocs(collection(as('super'), 'devices')));
    await assertSucceeds(updateDoc(doc(as('super'), 'devices/d1'), { approved: true, approvedBy: 'Software owner' }));
    await assertFails(getDoc(doc(as('admin'), 'devices/d1')));
    await assertFails(updateDoc(doc(as('admin'), 'devices/d1'), { approved: false }));
    await assertFails(getDoc(doc(as('viewer'), 'devices/d1')));
    await assertFails(updateDoc(doc(as('viewer'), 'devices/d1'), { approved: true }));
    await assertFails(getDoc(doc(as('staff'), 'devices/d1')));
  });
  it('a browser cannot register itself as approved', async () => {
    await assertFails(setDoc(doc(as('super'), 'devices/d2'), { name: 'Mine', approved: true }));
  });
  it('super admin names a device; the name is short text; others cannot rename', async () => {
    await assertSucceeds(updateDoc(doc(as('super'), 'devices/d1'), { label: 'Counter PC' }));
    await assertFails(updateDoc(doc(as('admin'), 'devices/d1'), { label: 'Mine' }));
    await assertSucceeds(updateDoc(doc(as('super'), 'devices/d1'), { approved: true, label: 'Billing desk', approvedBy: 'Owner' }));
    await assertFails(updateDoc(doc(as('super'), 'devices/d1'), { label: 'x'.repeat(41) }));
    await assertFails(updateDoc(doc(as('super'), 'devices/d1'), { label: 5 }));
    await assertFails(updateDoc(doc(as('viewer'), 'devices/d1'), { label: 'Mine' }));
  });
});

describe('audit log', () => {
  it('users add their own entries, stamped by the server', async () => {
    await assertSucceeds(addDoc(collection(as('staff'), 'auditLog'), { uid: 'staff', user: 'Ravi', action: 'Bill printed', record: 'INV-1', at: serverTimestamp() }));
  });
  it('nobody can write in another name, back-date, edit or delete', async () => {
    await assertFails(addDoc(collection(as('staff'), 'auditLog'), { uid: 'admin', user: 'Owner', action: 'x', record: '', at: serverTimestamp() }));
    await assertFails(addDoc(collection(as('staff'), 'auditLog'), { uid: 'staff', user: 'Ravi', action: 'x', record: '', at: new Date(2020, 1, 1) }));
    await assertFails(updateDoc(doc(as('admin'), 'auditLog/a1'), { action: 'nothing' }));
    await assertFails(deleteDoc(doc(as('admin'), 'auditLog/a1')));
  });
  it('only admins read it', async () => {
    await assertSucceeds(getDoc(doc(as('admin'), 'auditLog/a1')));
    await assertFails(getDoc(doc(as('staff'), 'auditLog/a1')));
  });
});

describe('WhatsApp messages', () => {
  it('can be read with WhatsApp access but never written from a browser', async () => {
    await assertSucceeds(getDoc(doc(as('staff'), 'messages/m1')));
    await assertFails(updateDoc(doc(as('admin'), 'messages/m1'), { status: 'Read' }));
  });
});

describe('customers and eye records (phase 2)', () => {
  const cust = { name: 'Asha', phone: '9876543210', born: 1988, city: '', optIn: true, since: '2027-01-08', note: '', branchId: 'main' };
  it('billing staff with customer rights add and edit customers', async () => {
    await assertSucceeds(setDoc(doc(as('admin'), 'customers/c2'), cust));
    await assertSucceeds(updateDoc(doc(as('admin'), 'customers/c1'), { city: 'Chennai' }));
  });
  it('the server-kept checkup dates cannot be set from a browser', async () => {
    await assertFails(updateDoc(doc(as('admin'), 'customers/c1'), { lastCheckup: '2020-01-01' }));
    await assertFails(setDoc(doc(as('admin'), 'customers/c3'), { ...cust, nextCheckup: '2020-01-01' }));
  });
  it('a WhatsApp editor may only record consent', async () => {
    await assertSucceeds(updateDoc(doc(as('viewer'), 'customers/c1'), { optIn: false }));
    await assertFails(updateDoc(doc(as('viewer'), 'customers/c1'), { name: 'X' }));
  });
  it('rejects a customer without a proper phone', async () => {
    await assertFails(setDoc(doc(as('admin'), 'customers/c4'), { ...cust, phone: '123' }));
  });
  it('checkups are added and corrected by staff, and deleted only with settings rights', async () => {
    await assertSucceeds(setDoc(doc(as('admin'), 'eyeExams/e2'), { cust: 'c1', date: '2027-01-08', R: {}, L: {} }));
    await assertFails(setDoc(doc(as('admin'), 'eyeExams/e3'), { cust: 'nobody', date: '2027-01-08' }));
    await assertSucceeds(updateDoc(doc(as('staff'), 'eyeExams/e1'), { advice: 'changed', date: '2027-01-02' }));
    for (const wrong of [{ cust: 'c2' }, { createdAt: 1 }, { date: 'soon' }]) await assertFails(updateDoc(doc(as('admin'), 'eyeExams/e1'), wrong));
    for (const who of ['viewer', 'accountant']) await assertFails(updateDoc(doc(as(who), 'eyeExams/e1'), { advice: 'x' }));
    for (const who of ['staff', 'viewer', 'accountant']) await assertFails(deleteDoc(doc(as(who), 'eyeExams/e1')));
    await assertSucceeds(deleteDoc(doc(as('admin'), 'eyeExams/e1')));
  });
  it('eye records stay hidden from roles without customer or billing access', async () => {
    await assertFails(getDoc(doc(as('accountant'), 'eyeExams/e1')));
    await assertSucceeds(getDoc(doc(as('staff'), 'eyeExams/e1')));
  });
});

describe('stock and bills (phase 3)', () => {
  it('nobody sets an item quantity or writes a stock move from a browser', async () => {
    await assertFails(updateDoc(doc(as('admin'), 'products/p1'), { qty: 100 }));
    await assertSucceeds(updateDoc(doc(as('admin'), 'products/p1'), { price: 1599 }));
    await assertFails(setDoc(doc(as('admin'), 'products/p2'), { name: 'X', price: 1, cost: 1, qty: 50 }));
    await assertFails(addDoc(collection(as('admin'), 'stockMoves'), { p: 'p1', qty: 10 }));
  });
  it('bills and bill numbers are written only by the server', async () => {
    await assertFails(setDoc(doc(as('admin'), 'invoices/i2'), { total: 1 }));
    await assertFails(updateDoc(doc(as('admin'), 'invoices/i1'), { cancelled: true }));
    await assertFails(updateDoc(doc(as('admin'), 'counters/INV26-27'), { n: 1 }));
    await assertSucceeds(getDoc(doc(as('staff'), 'invoices/i1')));
  });
  it('card machine payments are written only by the server', async () => {
    await assertFails(setDoc(doc(as('admin'), 'machinePays/x'), { status: 'saved' }));
    await assertSucceeds(getDoc(doc(as('staff'), 'machinePays/x')));
    await assertFails(getDoc(doc(as('viewer'), 'machinePays/x')));
  });
  it('lens orders move one step at a time', async () => {
    await assertSucceeds(updateDoc(doc(as('admin'), 'lensOrders/o1'), { status: 'In lab' }));
    await assertFails(updateDoc(doc(as('admin'), 'lensOrders/o1'), { status: 'Delivered' }));
    await assertFails(updateDoc(doc(as('admin'), 'lensOrders/o1'), { lab: 'Elsewhere' }));
  });
});

describe('expenses and totals (phase 4)', () => {
  it('the accountant records expenses; billing staff cannot see them', async () => {
    await assertSucceeds(addDoc(collection(as('accountant'), 'expenses'), { cat: 'Rent', amt: 15000, date: '2027-01-05', status: 'Due', mode: 'UPI', note: '', repeat: true }));
    await assertFails(addDoc(collection(as('accountant'), 'expenses'), { cat: 'Rent', amt: -5, date: '2027-01-05', status: 'Due' }));
    await assertFails(getDocs(collection(as('staff'), 'expenses')));
  });
  it('daily totals are read-only', async () => {
    await assertSucceeds(getDoc(doc(as('accountant'), 'dailyTotals/2027-01-08')));
    await assertFails(setDoc(doc(as('admin'), 'dailyTotals/2027-01-08'), { sales: 1 }));
  });
});

describe('logo upload', () => {
  const png = new Uint8Array([137, 80, 78, 71]);
  it('admin can upload a small image', async () => {
    const st = signedIn('admin').storage();
    await assertSucceeds(uploadBytes(ref(st, 'branding/logo'), png, { contentType: 'image/png' }));
  });
  it('staff cannot, and nobody can upload a non-image', async () => {
    await assertFails(uploadBytes(ref(signedIn('staff').storage(), 'branding/logo'), png, { contentType: 'image/png' }));
    await assertFails(uploadBytes(ref(signedIn('admin').storage(), 'branding/logo'), png, { contentType: 'text/html' }));
  });
});
