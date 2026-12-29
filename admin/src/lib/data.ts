// Live data of the admin panel (tenants, plans, payments) and the actions the screens use.

import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, orderBy, query, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';
import { call, db } from '../firebase';
import {
  DEFAULT_PLANS,
  DEFAULT_RATES,
  addDays,
  istDate,
  newProjectId,
  ratesOf,
  renewAfterPayment,
  slug,
  type LimitOverrides,
  type Payment,
  type PlanTemplate,
  type Rates,
  type Tenant,
  type TenantStats,
  type TenantStatus,
  type Usage,
  type Wallet,
  type WalletEntry,
  type WalletEntryType,
} from '../../functions/src/model';

export * from '../../functions/src/model';

type State<T> = { data: T; loading: boolean; error: string | null };

function useLive<T>(subscribe: (set: (s: State<T>) => void) => () => void, initial: T, deps: unknown[]): State<T> {
  const [state, setState] = useState<State<T>>({ data: initial, loading: true, error: null });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => subscribe(setState), deps);
  return state;
}

export function useTenants(): State<Tenant[]> {
  return useLive<Tenant[]>(
    (set) =>
      onSnapshot(
        query(collection(db, 'tenants'), orderBy('name')),
        (s) => set({ data: s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Tenant, 'id'>) })), loading: false, error: null }),
        (e) => set({ data: [], loading: false, error: e.message }),
      ),
    [],
    [],
  );
}

export function useTenant(id: string): State<Tenant | null> {
  return useLive<Tenant | null>(
    (set) =>
      onSnapshot(
        doc(db, 'tenants', id),
        (s) => set({ data: s.exists() ? { id: s.id, ...(s.data() as Omit<Tenant, 'id'>) } : null, loading: false, error: null }),
        (e) => set({ data: null, loading: false, error: e.message }),
      ),
    null,
    [id],
  );
}

/** Plans from the database, or the defaults until they are saved there. */
export function usePlans(): State<PlanTemplate[]> & { saved: boolean } {
  const [saved, setSaved] = useState(false);
  const s = useLive<PlanTemplate[]>(
    (set) =>
      onSnapshot(
        collection(db, 'plans'),
        (snap) => {
          setSaved(!snap.empty);
          const list = snap.empty ? DEFAULT_PLANS : snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PlanTemplate, 'id'>) }));
          set({ data: [...list].sort((a, b) => a.order - b.order), loading: false, error: null });
        },
        (e) => set({ data: DEFAULT_PLANS, loading: false, error: e.message }),
      ),
    DEFAULT_PLANS,
    [],
  );
  return { ...s, saved };
}

export function usePayments(tenantId?: string): State<Payment[]> {
  return useLive<Payment[]>(
    (set) =>
      onSnapshot(
        tenantId
          ? query(collection(db, 'payments'), where('tenantId', '==', tenantId), orderBy('date', 'desc'))
          : query(collection(db, 'payments'), orderBy('date', 'desc')),
        (s) => set({ data: s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Payment, 'id'>) })), loading: false, error: null }),
        (e) => set({ data: [], loading: false, error: e.message }),
      ),
    [],
    [tenantId],
  );
}

export function useWallets(): State<Wallet[]> {
  return useLive<Wallet[]>(
    (set) =>
      onSnapshot(
        collection(db, 'wallets'),
        (s) => set({ data: s.docs.map((d) => ({ ...(d.data() as Wallet), id: d.id })), loading: false, error: null }),
        (e) => set({ data: [], loading: false, error: e.message }),
      ),
    [],
    [],
  );
}

/** One shop's entries, newest first. Sorted here, so no database index is needed. */
export function useWalletEntries(tenantId: string): State<WalletEntry[]> {
  return useLive<WalletEntry[]>(
    (set) =>
      onSnapshot(
        query(collection(db, 'walletEntries'), where('tenantId', '==', tenantId)),
        (s) =>
          set({
            data: s.docs.map((d) => ({ ...(d.data() as WalletEntry), id: d.id })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
            loading: false,
            error: null,
          }),
        (e) => set({ data: [], loading: false, error: e.message }),
      ),
    [],
    [tenantId],
  );
}

/** Message prices, or the defaults until they are saved. */
export function useRates(): State<Rates> {
  return useLive<Rates>(
    (set) =>
      onSnapshot(
        doc(db, 'settings', 'whatsappRates'),
        (s) => set({ data: ratesOf(s.data()), loading: false, error: null }),
        (e) => set({ data: DEFAULT_RATES, loading: false, error: e.message }),
      ),
    DEFAULT_RATES,
    [],
  );
}

// ---------- actions ----------

export const saveRates = (r: Rates) => setDoc(doc(db, 'settings', 'whatsappRates'), r);

export async function savePlans(plans: PlanTemplate[]) {
  const b = writeBatch(db);
  for (const { id, ...p } of plans) b.set(doc(db, 'plans', id), p);
  await b.commit();
}

const rand4 = () => Math.random().toString(36).slice(2, 6).padEnd(4, '0');

export interface NewShopInput {
  name: string;
  owner: string;
  phone: string;
  email: string;
  city: string;
  plan: string;
  price: number;
  trialDays: number;
  notes: string;
  /** Set when the shop already has a Firebase project (e.g. shifa-live). */
  existingProjectId: string;
}

/** Saves a new shop. A new project is made by the create script; an existing one is joined by the link script. */
export async function createShop(i: NewShopInput): Promise<Tenant> {
  const r = rand4();
  const id = `${slug(i.name) || 'shop'}-${r}`;
  const today = istDate();
  const existing = i.existingProjectId.trim();
  const startAs = i.trialDays > 0 ? 'trial' : 'active';
  const t: Tenant = {
    id,
    name: i.name.trim(),
    owner: i.owner.trim(),
    phone: i.phone.trim(),
    email: i.email.trim(),
    city: i.city.trim(),
    plan: i.plan,
    status: existing ? startAs : 'setting-up',
    startAs,
    projectId: existing || newProjectId(i.name, r),
    appUrl: existing ? `https://${existing}.web.app` : '',
    price: i.price,
    startedOn: today,
    trialEnds: i.trialDays > 0 ? addDays(today, i.trialDays) : null,
    renewsOn: i.trialDays > 0 ? null : today,
    limits: {},
    notes: i.notes.trim(),
    webConfig: null,
    stats: null,
    pushedAt: null,
    pushError: null,
    linkedAt: null,
  };
  const { id: _id, ...data } = t;
  await setDoc(doc(db, 'tenants', id), data);
  return t;
}

export const updateShop = (id: string, patch: Partial<Omit<Tenant, 'id'>>) => updateDoc(doc(db, 'tenants', id), patch);

export const setStatus = (id: string, status: TenantStatus) => updateShop(id, { status });

export const setWhatsapp = (id: string, on: boolean) => updateShop(id, { whatsappOff: !on });

export const setLimits = (id: string, limits: LimitOverrides) => updateShop(id, { limits });

export interface PaymentInput {
  amount: number;
  date: string;
  mode: string;
  ref: string;
  invoiceNo: string;
  months: number;
  note: string;
}

/** Records a payment and moves the renewal date on. A trial or suspended shop becomes active. */
export async function recordPayment(t: Tenant, p: PaymentInput) {
  const b = writeBatch(db);
  b.set(doc(collection(db, 'payments')), { tenantId: t.id, ...p, createdAt: new Date().toISOString() });
  b.update(doc(db, 'tenants', t.id), {
    renewsOn: renewAfterPayment(t.renewsOn, p.date, p.months),
    ...(t.status === 'trial' || t.status === 'suspended' ? { status: 'active', trialEnds: null } : {}),
  });
  await b.commit();
}

// ---------- functions ----------

export interface ShopDetails {
  stats: TenantStats;
  days: (Usage & { date: string })[];
  users: { id: string; name: string; role: string; email: string; active: boolean }[];
  roles: { id: string; name: string; perms: Record<string, number> }[];
  devices: { id: string; name: string; approved: boolean }[];
}

export const claimAdmin = call<Record<string, never>, { ok: boolean }>('claimAdmin');
export const shopDetails = call<{ tenantId: string }, ShopDetails>('shopDetails');
export const refreshShop = call<{ tenantId: string }, { stats: TenantStats }>('refreshShop');
export const resendPlan = call<{ tenantId: string }, { ok: boolean }>('resendPlan');
export const setStaffActive = call<{ tenantId: string; userId: string; active: boolean }, { ok: boolean }>('setStaffActive');
export const deleteShop = call<{ tenantId: string; confirmName: string; force?: boolean }, { ok: boolean }>('deleteShop');

export const recordWallet = call<
  { tenantId: string; type: WalletEntryType; amount: number; date: string; note: string; requestId: string },
  { ok: boolean }
>('recordWallet');

// ---------- formatting ----------

/** Rupees with paise, for message costs. */
export const money = (n: number) => `${n < 0 ? '-' : ''}₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export function fmtDate(s: string | null | undefined): string {
  if (!s) return '-';
  const d = new Date(s.length === 10 ? `${s}T00:00:00` : s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function fmtWhen(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`;
  return fmtDate(iso);
}

export const limitText = (n: number | null | undefined) => (n === null || n === undefined ? 'No limit' : n.toLocaleString('en-IN'));
