// Optimize CRM admin: shops (tenants), plans and payments. Pure: no Firebase imports, so the
// admin panel (admin/src) and the admin functions share it, and it is unit tested.
//
// Each shop runs in its own Firebase project. The admin panel turns a shop's plan, status and
// limit changes into the shop project's settings/plan document, which the shop app reads
// (see functions/src/planRules.ts and src/lib/plan.ts in the shop app; keep the fields in step).

export type PlanFeature = 'reminders' | 'chats' | 'appointments' | 'inventory' | 'expenses' | 'reports' | 'history';
export const PLAN_FEATURES: PlanFeature[] = ['reminders', 'chats', 'appointments', 'history', 'inventory', 'expenses', 'reports'];
export const FEATURE_LABEL: Record<PlanFeature, string> = {
  reminders: 'Checkup reminders',
  chats: 'Chats inbox',
  appointments: 'Appointments',
  history: 'Power change chart',
  inventory: 'Inventory',
  expenses: 'Expenses',
  reports: 'Reports',
};

export interface PlanTemplate {
  id: string;
  name: string;
  /** Rupees a month, before GST. */
  price: number;
  /** Bill and glasses-ready messages a day. null = no limit. */
  msgsPerDay: number | null;
  /** Checkup reminders and offers a month. null = no limit. */
  remindersPerMonth: number | null;
  /** Staff logins, not counting the software owner. null = no limit. */
  staff: number | null;
  features: Record<PlanFeature, boolean>;
  order: number;
}

const all = (on: boolean): Record<PlanFeature, boolean> =>
  Object.fromEntries(PLAN_FEATURES.map((f) => [f, on])) as Record<PlanFeature, boolean>;

/** The plans in Optimize-CRM-Plans.pdf. Written to the plans collection on first use; edit them on the Plans screen. */
export const DEFAULT_PLANS: PlanTemplate[] = [
  { id: 'basic', name: 'Basic', price: 4999, msgsPerDay: 100, remindersPerMonth: 0, staff: 2, features: all(false), order: 1 },
  { id: 'standard', name: 'Standard', price: 5999, msgsPerDay: 250, remindersPerMonth: 500, staff: 5, features: all(true), order: 2 },
  { id: 'pro', name: 'Pro', price: 7999, msgsPerDay: 400, remindersPerMonth: 1500, staff: null, features: all(true), order: 3 },
  { id: 'enterprise', name: 'Enterprise', price: 14999, msgsPerDay: 1000, remindersPerMonth: 5000, staff: null, features: all(true), order: 4 },
];

/** setting-up: record made, project not created yet. The rest are the subscription states. */
export type TenantStatus = 'setting-up' | 'trial' | 'active' | 'suspended' | 'cancelled';
export const TENANT_STATUSES: TenantStatus[] = ['setting-up', 'trial', 'active', 'suspended', 'cancelled'];
export const STATUS_LABEL: Record<TenantStatus, string> = {
  'setting-up': 'Setting up',
  trial: 'Trial',
  active: 'Active',
  suspended: 'Suspended',
  cancelled: 'Cancelled',
};

/** Per-shop changes to the plan's limits. A missing field uses the plan; null means no limit. */
export interface LimitOverrides {
  msgsPerDay?: number | null;
  remindersPerMonth?: number | null;
  staff?: number | null;
}

export interface Usage {
  bill: number;
  pickup: number;
  reminder: number;
  chat: number;
  reply: number;
}
export const NO_USAGE: Usage = { bill: 0, pickup: 0, reminder: 0, chat: 0, reply: 0 };

export function usageOf(d: Record<string, unknown> | undefined | null): Usage {
  const n = (k: keyof Usage) => (typeof d?.[k] === 'number' ? (d[k] as number) : 0);
  return { bill: n('bill'), pickup: n('pickup'), reminder: n('reminder'), chat: n('chat'), reply: n('reply') };
}

/** Saved on the tenant by the admin functions every 30 minutes and on Refresh. */
export interface TenantStats {
  today: Usage;
  month: Usage;
  customers: number;
  /** Active staff logins, not counting the software owner. */
  staff: number;
  billsThisMonth: number;
  /** ISO time of the shop's latest audit log entry. */
  lastActive: string | null;
  phoneIdSet: boolean;
  remindersOn: boolean;
  /** ISO time. */
  checkedAt: string;
  error: string | null;
}

export interface Tenant {
  id: string;
  name: string;
  owner: string;
  phone: string;
  email: string;
  city: string;
  plan: string;
  status: TenantStatus;
  /** The shop's Firebase project ID. */
  projectId: string;
  /** The shop app's address, e.g. https://opt-citylens-4f2a.web.app */
  appUrl: string;
  /** Rupees a month before GST; starts at the plan price and can be changed per shop. */
  price: number;
  /** YYYY-MM-DD */
  startedOn: string;
  trialEnds: string | null;
  renewsOn: string | null;
  limits: LimitOverrides;
  notes: string;
  /** Firebase web config of the shop project, saved by the create and link scripts; used by deploy-all. */
  webConfig?: Record<string, string> | null;
  /** ISO time the create or link script gave the admin panel access to the shop project. */
  linkedAt?: string | null;
  /** For a new shop: the status it gets once the create script has finished. */
  startAs?: 'trial' | 'active';
  stats?: TenantStats | null;
  /** ISO time the plan was last written to the shop project, or the error. */
  pushedAt?: string | null;
  pushError?: string | null;
}

export interface Payment {
  id: string;
  tenantId: string;
  amount: number;
  /** YYYY-MM-DD */
  date: string;
  mode: string;
  /** UPI reference, cheque number and so on. */
  ref: string;
  invoiceNo: string;
  months: number;
  note: string;
}

/** What settings/plan in the shop project should hold for this shop. */
export function shopPlanDoc(t: Pick<Tenant, 'plan' | 'status' | 'limits'>, p: PlanTemplate) {
  const pick = (k: keyof LimitOverrides) => (t.limits && k in t.limits && t.limits[k] !== undefined ? (t.limits[k] as number | null) : p[k]);
  const status = t.status === 'setting-up' ? 'trial' : t.status;
  return {
    plan: p.id,
    name: p.name,
    status,
    msgsPerDay: pick('msgsPerDay'),
    remindersPerMonth: pick('remindersPerMonth'),
    staff: pick('staff'),
    features: { ...p.features },
  };
}

/** Effective limit for display. */
export const limitOf = (t: Pick<Tenant, 'limits'>, p: PlanTemplate | undefined, k: keyof LimitOverrides): number | null =>
  t.limits && k in t.limits && t.limits[k] !== undefined ? (t.limits[k] as number | null) : (p?.[k] ?? null);

// ---------- dates (India) ----------

const IST_MS = 5.5 * 60 * 60 * 1000;
export const istDate = (now = new Date()): string => new Date(now.getTime() + IST_MS).toISOString().slice(0, 10);

export function addMonths(s: string, n: number): string {
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, 1));
  dt.setUTCMonth(dt.getUTCMonth() + n);
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d ?? 1, last));
  return dt.toISOString().slice(0, 10);
}

export function addDays(s: string, n: number): string {
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

/** New renewal date after a payment for `months`: from the current renewal date if still ahead, else from the payment date. */
export const renewAfterPayment = (renewsOn: string | null, payDate: string, months: number): string =>
  addMonths(renewsOn && renewsOn > payDate ? renewsOn : payDate, months);

/** Lower-case letters, digits and dashes, for IDs and project names. */
export const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20)
    .replace(/-+$/g, '');

/**
 * Firebase project ID for a new shop: "opt-" + name + 4 random characters.
 * Google allows 6 to 30 characters: lower-case letters, digits and dashes, starting with a letter.
 */
export function newProjectId(name: string, rand: string): string {
  const base = slug(name) || 'shop';
  return `opt-${base}-${rand}`.slice(0, 30).replace(/-+$/g, '');
}

/** Things on the home screen that need the owner's attention. */
export function attention(t: Tenant, p: PlanTemplate | undefined, today: string): string[] {
  const out: string[] = [];
  if (t.status === 'setting-up') out.push('Project not created yet');
  if (t.status === 'trial' && t.trialEnds && t.trialEnds < today) out.push('Trial ended');
  else if (t.status === 'trial' && t.trialEnds && t.trialEnds <= addDays(today, 3)) out.push('Trial ends soon');
  if (t.status === 'active' && t.renewsOn && t.renewsOn < today) out.push('Payment overdue');
  else if (t.status === 'active' && t.renewsOn && t.renewsOn <= addDays(today, 7)) out.push('Renewal this week');
  const s = t.stats;
  if (s?.error) out.push('Cannot read shop data');
  const daily = limitOf(t, p, 'msgsPerDay');
  if (s && daily && s.today.bill + s.today.pickup >= daily * 0.8) out.push('Near daily message limit');
  if (t.pushError) out.push('Plan not sent to shop');
  return out;
}
