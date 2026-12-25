// PIN rules (PDF p.3): 4 or 6 digits, five wrong PINs lock the name for 15 minutes.
// A 4-digit PIN has only 10,000 values, so a hash alone would not protect it if the database
// leaked. The secret pepper (Secret Manager) means the hashes are useless without it.

import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const PIN_MAX_FAILS = 5;
export const PIN_LOCK_MINUTES = 15;

export const isPin = (v: unknown): v is string => typeof v === 'string' && /^(\d{4}|\d{6})$/.test(v);

export interface PinRecord {
  hash: string;
  salt: string;
  failed: number;
  /** Number of digits, so the lock screen knows when the PIN is complete. Older records have none: 4. */
  len?: number;
  /** Epoch ms until which the name is locked, or null. */
  lockedUntil: number | null;
}

export function hashPin(pin: string, pepper: string, salt = randomBytes(16).toString('hex')): Pick<PinRecord, 'hash' | 'salt' | 'len'> {
  const hash = scryptSync(pin, salt + pepper, 32).toString('hex');
  return { hash, salt, len: pin.length };
}

export function pinMatches(pin: string, rec: Pick<PinRecord, 'hash' | 'salt'>, pepper: string): boolean {
  const given = scryptSync(pin, rec.salt + pepper, 32);
  const stored = Buffer.from(rec.hash, 'hex');
  return stored.length === given.length && timingSafeEqual(stored, given);
}

export type Attempt =
  | { ok: true; next: Pick<PinRecord, 'failed' | 'lockedUntil'> }
  | { ok: false; reason: 'locked'; minutes: number; next: null }
  | { ok: false; reason: 'wrong'; attemptsLeft: number; next: Pick<PinRecord, 'failed' | 'lockedUntil'> }
  | { ok: false; reason: 'locked'; minutes: number; next: Pick<PinRecord, 'failed' | 'lockedUntil'> };

/** What a sign-in attempt does to the counter. `matches` is only called when the name is not locked. */
export function attempt(rec: Pick<PinRecord, 'failed' | 'lockedUntil'>, matches: () => boolean, now: number): Attempt {
  if (rec.lockedUntil && rec.lockedUntil > now) {
    return { ok: false, reason: 'locked', minutes: Math.ceil((rec.lockedUntil - now) / 60000), next: null };
  }
  if (matches()) return { ok: true, next: { failed: 0, lockedUntil: null } };
  const failed = (rec.lockedUntil ? 0 : rec.failed) + 1;
  if (failed >= PIN_MAX_FAILS) {
    return { ok: false, reason: 'locked', minutes: PIN_LOCK_MINUTES, next: { failed: 0, lockedUntil: now + PIN_LOCK_MINUTES * 60000 } };
  }
  return { ok: false, reason: 'wrong', attemptsLeft: PIN_MAX_FAILS - failed, next: { failed, lockedUntil: null } };
}

/** Device IDs are random 32-character hex strings made by the browser, so they cannot be guessed. */
export const isDeviceId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);

/** Short code shown on a waiting device, so the super admin can tell which one to approve. */
export const deviceCode = (id: string): string => id.slice(0, 4).toUpperCase() + '-' + id.slice(4, 8).toUpperCase();

/** The software owner's role: the only one that manages users, roles and devices. firestore.rules uses the same ID. */
export const SUPER_ROLE = 'r0';
/** The shop owner's role. It always keeps full access to every module. */
export const ADMIN_ROLE = 'r1';

const MODULES = ['dashboard', 'customers', 'appointments', 'billing', 'invoices', 'orders', 'inventory', 'expenses', 'whatsapp', 'reports', 'setup'] as const;
type Perms = Record<(typeof MODULES)[number], 0 | 1 | 2>;
const all = (v: 0 | 1 | 2) => Object.fromEntries(MODULES.map((m) => [m, v])) as Perms;

/** Starting roles, the same as the demo (PDF p.2: view or edit access per module). */
export const DEFAULT_ROLES: { id: string; name: string; perms: Perms }[] = [
  { id: SUPER_ROLE, name: 'Super admin', perms: all(2) },
  { id: ADMIN_ROLE, name: 'Admin', perms: all(2) },
  { id: 'r2', name: 'Optometrist', perms: { ...all(0), dashboard: 1, customers: 2, appointments: 2, orders: 1 } },
  {
    id: 'r3',
    name: 'Billing staff',
    perms: { ...all(0), dashboard: 1, customers: 2, appointments: 2, billing: 2, invoices: 2, orders: 2, inventory: 1, whatsapp: 1 },
  },
  { id: 'r4', name: 'Accountant', perms: { ...all(0), dashboard: 1, invoices: 1, inventory: 1, expenses: 2, reports: 2 } },
];
