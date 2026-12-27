// Subscription plan rules (Optimize CRM plans). Pure: no Firebase imports, so it is unit tested.
// The plan lives in settings/plan and is written only by the Optimize admin panel.
// No plan document means no limits, so a shop set up before plans existed works as before.

export type PlanFeature = 'reminders' | 'chats' | 'appointments' | 'inventory' | 'expenses' | 'reports' | 'history';

export type PlanStatus = 'trial' | 'active' | 'suspended' | 'cancelled';

export interface ShopPlan {
  /** basic, standard, pro or enterprise. */
  plan: string;
  /** Name shown to the shop, e.g. "Standard". */
  name: string;
  status: PlanStatus;
  /** Bill and glasses-ready messages a day, India time. null = no limit. */
  msgsPerDay: number | null;
  /** Checkup reminders and offers a calendar month. null = no limit. */
  remindersPerMonth: number | null;
  /** Active staff logins, not counting the software owner's login. null = no limit. */
  staff: number | null;
  /** A feature missing from the map is on. */
  features: Partial<Record<PlanFeature, boolean>>;
}

/** Message kinds as in messages.ts. */
type Kind = 'reminder' | 'pickup' | 'bill' | 'reply' | 'chat';

/** Counters kept per India day (usage/YYYY-MM-DD) and per month (usage/YYYY-MM). */
export interface UsageCounts {
  bill: number;
  pickup: number;
  reminder: number;
  chat: number;
  reply: number;
}

export const NO_USAGE: UsageCounts = { bill: 0, pickup: 0, reminder: 0, chat: 0, reply: 0 };

export function usageOf(d: Record<string, unknown> | undefined): UsageCounts {
  const n = (k: keyof UsageCounts) => (typeof d?.[k] === 'number' ? (d[k] as number) : 0);
  return { bill: n('bill'), pickup: n('pickup'), reminder: n('reminder'), chat: n('chat'), reply: n('reply') };
}

/** Bills and glasses-ready messages share the daily limit. */
export const dailyUsed = (u: UsageCounts): number => u.bill + u.pickup;

export const paused = (p: ShopPlan | null): boolean => !!p && (p.status === 'suspended' || p.status === 'cancelled');

export const featureOn = (p: ShopPlan | null, f: PlanFeature): boolean => !p || p.features?.[f] !== false;

export const PAUSED_TEXT = 'Your Optimize CRM subscription is paused, so WhatsApp messages are not sent. Contact Optimize to restart it.';

/**
 * Why a new message of this kind may not be sent now, or null when it may.
 * `day` and `month` are the counters before this message.
 */
export function blockReason(p: ShopPlan | null, kind: Kind, day: UsageCounts, month: UsageCounts): string | null {
  if (!p) return null;
  if (paused(p)) return PAUSED_TEXT;
  if (kind === 'reminder') {
    if (!featureOn(p, 'reminders')) return `Checkup reminders are not in the ${p.name} plan. Contact Optimize to upgrade.`;
    if (p.remindersPerMonth !== null && month.reminder >= p.remindersPerMonth) {
      return `This month's ${p.remindersPerMonth} reminders are used up. Contact Optimize for a top-up.`;
    }
    return null;
  }
  if (kind === 'chat') {
    return featureOn(p, 'chats') ? null : `Chats are not in the ${p.name} plan. Contact Optimize to upgrade.`;
  }
  if (kind === 'bill' || kind === 'pickup') {
    if (p.msgsPerDay !== null && dailyUsed(day) >= p.msgsPerDay) {
      return `Today's ${p.msgsPerDay} WhatsApp messages are used up. More can be sent tomorrow, or contact Optimize for a top-up.`;
    }
  }
  return null;
}

/** Reads settings/plan data defensively; anything malformed falls back to "no limit" for that field. */
export function planOf(d: Record<string, unknown> | undefined): ShopPlan | null {
  if (!d) return null;
  const lim = (v: unknown) => (typeof v === 'number' && v >= 0 ? v : null);
  const status = ['trial', 'active', 'suspended', 'cancelled'].includes(String(d.status)) ? (d.status as PlanStatus) : 'active';
  const f = (d.features ?? {}) as Record<string, unknown>;
  const features: Partial<Record<PlanFeature, boolean>> = {};
  for (const k of ['reminders', 'chats', 'appointments', 'inventory', 'expenses', 'reports', 'history'] as PlanFeature[]) {
    if (typeof f[k] === 'boolean') features[k] = f[k] as boolean;
  }
  return {
    plan: String(d.plan ?? ''),
    name: String(d.name ?? d.plan ?? 'current'),
    status,
    msgsPerDay: lim(d.msgsPerDay),
    remindersPerMonth: lim(d.remindersPerMonth),
    staff: lim(d.staff),
    features,
  };
}

/** Staff limit check for adding or switching on a login. `activeStaff` excludes the software owner. */
export function staffBlock(p: ShopPlan | null, activeStaff: number): string | null {
  if (!p || p.staff === null || activeStaff <= p.staff) return null;
  return `The ${p.name} plan allows ${p.staff} staff logins. Switch another login off, or contact Optimize to upgrade.`;
}
