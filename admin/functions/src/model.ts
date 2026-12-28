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
  /** Meta's phone number ID the shop sends WhatsApp from. Missing on numbers saved before it was read. */
  phoneId?: string;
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
  /** true: this shop's outgoing WhatsApp messages are switched off. Missing = on. */
  whatsappOff?: boolean;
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

export const whatsappOn = (t: Pick<Tenant, 'whatsappOff'>): boolean => t.whatsappOff !== true;

/** What settings/plan in the shop project should hold for this shop. */
export function shopPlanDoc(t: Pick<Tenant, 'plan' | 'status' | 'limits' | 'whatsappOff'>, p: PlanTemplate) {
  const pick = (k: keyof LimitOverrides) => (t.limits && k in t.limits && t.limits[k] !== undefined ? (t.limits[k] as number | null) : p[k]);
  const status = t.status === 'setting-up' ? 'trial' : t.status;
  return {
    plan: p.id,
    name: p.name,
    status,
    msgsPerDay: pick('msgsPerDay'),
    remindersPerMonth: pick('remindersPerMonth'),
    staff: pick('staff'),
    whatsapp: whatsappOn(t),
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

// ---------- WhatsApp money ----------
// Meta has no documented way to read a prepaid balance, so the panel keeps its own: the money the owner
// enters, less each delivered message at the price on the WhatsApp money screen. An estimate;
// "Set the balance to what Meta shows" brings it back in line.

/** Messages the shop sends. Customers' own messages cost nothing. */
export type WalletKind = 'bill' | 'pickup' | 'reminder' | 'chat';
export const WALLET_KINDS: WalletKind[] = ['bill', 'pickup', 'reminder', 'chat'];
export const WALLET_KIND_LABEL: Record<WalletKind, string> = { bill: 'Bills', pickup: 'Glasses ready', reminder: 'Checkup reminders', chat: 'Chat replies' };
export type KindCounts = Record<WalletKind, number>;
const zero = (): KindCounts => ({ bill: 0, pickup: 0, reminder: 0, chat: 0 });

/** Rupees per delivered message before GST, the GST percent, and the balance that counts as low. */
export type Rates = KindCounts & { gst: number; lowAt: number };
/** Published India prices for utility messages in 2026. Chat replies are taken as free. Edited in the panel. */
export const DEFAULT_RATES: Rates = { bill: 0.115, pickup: 0.115, reminder: 0.115, chat: 0, gst: 18, lowAt: 50 };

export function ratesOf(d: Record<string, unknown> | undefined | null): Rates {
  const out = { ...DEFAULT_RATES };
  for (const k of Object.keys(out) as (keyof Rates)[]) {
    const v = d?.[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = v;
  }
  return out;
}

/** Rupees to 4 decimals: a message costs a fraction of a rupee, and long sums must not drift. */
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
export const priceWithGst = (r: Rates, k: WalletKind): number => r4(r[k] * (1 + r.gst / 100));

export interface Wallet {
  /** The shop's ID. */
  id: string;
  /** Starting balance + money added + corrections. */
  added: number;
  spent: number;
  /** Delivered messages in the shop when last read. Only messages above this are charged next time. */
  seen: KindCounts;
  /** Delivered messages and rupees since tracking started. */
  sent: KindCounts;
  used: KindCounts;
  /** Rupees used per month, YYYY-MM. */
  months: Record<string, number>;
  /** The India day `daySpent` belongs to. */
  day: string;
  daySpent: number;
  startedOn: string;
  /** ISO time. */
  updatedAt: string;
  error: string | null;
}

/** start and correct give the exact balance; add gives the amount put in. */
export type WalletEntryType = 'start' | 'add' | 'correct';
export interface WalletEntry {
  id: string;
  tenantId: string;
  type: WalletEntryType;
  /** Change to the balance; a correction can be negative. */
  amount: number;
  /** Balance right after the entry. */
  balance: number;
  date: string;
  note: string;
  by: string;
  createdAt: string;
}

/** Other shops that send from the same WhatsApp number, so they share one Meta balance. */
export const sharesNumber = (t: Pick<Tenant, 'id' | 'stats'>, all: Pick<Tenant, 'id' | 'name' | 'status' | 'stats'>[]): string[] =>
  t.stats?.phoneId ? all.filter((o) => o.id !== t.id && o.status !== 'cancelled' && o.stats?.phoneId === t.stats?.phoneId).map((o) => o.name) : [];

export const balanceOf = (w: Pick<Wallet, 'added' | 'spent'>): number => r4(w.added - w.spent);

/** About how many more bills the balance pays for. null when bills are free. */
export function messagesLeft(w: Pick<Wallet, 'added' | 'spent'>, r: Rates): number | null {
  const price = priceWithGst(r, 'bill');
  return price > 0 ? Math.max(0, Math.floor(balanceOf(w) / price)) : null;
}

/** Tracking starts from the messages already delivered, which the starting balance has paid for. */
export const newWallet = (id: string, seen: KindCounts, today: string, now: string): Wallet => ({
  id, added: 0, spent: 0, seen, sent: zero(), used: zero(), months: {}, day: today, daySpent: 0, startedOn: today, updatedAt: now, error: null,
});

/** Charges the messages delivered since the last read. */
export function charge(w: Wallet, counts: KindCounts, rates: Rates, today: string, now: string): Wallet {
  const next: Wallet = { ...w, seen: { ...w.seen }, sent: { ...w.sent }, used: { ...w.used }, months: { ...w.months }, updatedAt: now, error: null };
  let cost = 0;
  for (const k of WALLET_KINDS) {
    // An older read that finishes late has lower counts; it must not charge again or go back.
    const n = Math.max(0, counts[k] - w.seen[k]);
    const c = r4(n * priceWithGst(rates, k));
    next.seen[k] = w.seen[k] + n;
    next.sent[k] = w.sent[k] + n;
    next.used[k] = r4(w.used[k] + c);
    cost += c;
  }
  const month = today.slice(0, 7);
  next.spent = r4(w.spent + cost);
  next.months[month] = r4((w.months[month] ?? 0) + cost);
  next.daySpent = r4((w.day === today ? w.daySpent : 0) + cost);
  next.day = today;
  return next;
}

/** Applies an entry. Returns the wallet and the change to its balance. */
export function applyEntry(w: Wallet, type: WalletEntryType, amount: number): { wallet: Wallet; change: number } {
  const change = r4(type === 'add' ? amount : amount - balanceOf(w));
  return { wallet: { ...w, added: r4(w.added + change) }, change };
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
