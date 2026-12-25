// Who is calling and what their role allows. Rights are read from the user's current role
// document on every call, so a change in Settings, or switching a user off, applies at once.

import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import { COL, db } from './config.js';
import { SUPER_ROLE } from './pin.js';

export type Module =
  | 'dashboard'
  | 'customers'
  | 'appointments'
  | 'billing'
  | 'invoices'
  | 'orders'
  | 'inventory'
  | 'expenses'
  | 'whatsapp'
  | 'reports'
  | 'setup';

export interface Caller {
  uid: string;
  name: string;
  role: string;
}

export interface Session {
  uid: string;
  /** When this sign-in happened (seconds). It identifies the session on this device. */
  authTime: number;
  /** "password" after email sign-in, "custom" after the one-time name and PIN sign-in. */
  provider: string;
  user: FirebaseFirestore.DocumentData;
}

/** A signed-in, active user. The app may still be locked. */
export async function requireSignedIn(req: CallableRequest): Promise<Session> {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Please sign in again.');
  const user = (await db.collection(COL.users).doc(uid).get()).data();
  if (!user?.active) throw new HttpsError('unauthenticated', 'This user is switched off. Contact your software provider.');
  const token = req.auth!.token;
  return { uid, authTime: token.auth_time, provider: String(token.firebase?.sign_in_provider ?? ''), user };
}

/** True once the PIN was accepted for this session and it has not been locked or expired. */
export const isUnlocked = (user: FirebaseFirestore.DocumentData, authTime: number, now = Date.now()): boolean =>
  (user.sessions?.[String(authTime)]?.toMillis() ?? 0) > now;

export async function requireAccess(req: CallableRequest, module: Module, level: 1 | 2): Promise<Caller> {
  const { uid, authTime, user } = await requireSignedIn(req);
  if (!isUnlocked(user, authTime)) throw new HttpsError('unauthenticated', 'The app is locked. Enter your PIN.');
  const perms = (await db.collection(COL.roles).doc(String(user.role)).get()).get('perms') as Record<string, number> | undefined;
  if ((perms?.[module] ?? 0) < level) throw new HttpsError('permission-denied', 'Your role cannot do this.');
  return { uid, name: String(user.name ?? uid), role: String(user.role) };
}

/** Users and devices belong to the software owner, whatever a role's Settings access says. */
export async function requireSuperAdmin(req: CallableRequest): Promise<Caller> {
  const caller = await requireAccess(req, 'setup', 2);
  if (caller.role !== SUPER_ROLE) throw new HttpsError('permission-denied', 'Only the Super admin can do this. Contact your software provider.');
  return caller;
}
