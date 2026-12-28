// Optimize CRM subscription plan, as the shop app sees it (settings/plan, written only by the
// Optimize admin panel). The server enforces the limits (functions/src/planRules.ts); this file
// only decides what the screens show. No plan document = everything on (demo and older shops).

import type { ModuleKey } from '../types';

export type PlanFeature = 'reminders' | 'chats' | 'appointments' | 'inventory' | 'expenses' | 'reports' | 'history';

export interface ShopPlan {
  plan: string;
  name: string;
  status: 'trial' | 'active' | 'suspended' | 'cancelled';
  msgsPerDay: number | null;
  remindersPerMonth: number | null;
  staff: number | null;
  /** false: Optimize has switched this shop's WhatsApp messages off. Missing = on. */
  whatsapp?: boolean;
  features: Partial<Record<PlanFeature, boolean>>;
}

/** Today's WhatsApp counters (usage/YYYY-MM-DD). */
export interface Usage {
  bill: number;
  pickup: number;
  reminder: number;
  chat: number;
  reply: number;
}

const FEATURES: PlanFeature[] = ['reminders', 'chats', 'appointments', 'inventory', 'expenses', 'reports', 'history'];

export function planOf(d: Record<string, unknown> | undefined): ShopPlan | null {
  if (!d) return null;
  const lim = (v: unknown) => (typeof v === 'number' && v >= 0 ? v : null);
  const f = (d.features ?? {}) as Record<string, unknown>;
  const features: ShopPlan['features'] = {};
  for (const k of FEATURES) if (typeof f[k] === 'boolean') features[k] = f[k] as boolean;
  const status = ['trial', 'active', 'suspended', 'cancelled'].includes(String(d.status)) ? (d.status as ShopPlan['status']) : 'active';
  return {
    plan: String(d.plan ?? ''),
    name: String(d.name ?? d.plan ?? ''),
    status,
    msgsPerDay: lim(d.msgsPerDay),
    remindersPerMonth: lim(d.remindersPerMonth),
    staff: lim(d.staff),
    whatsapp: d.whatsapp !== false,
    features,
  };
}

export function usageOf(d: Record<string, unknown> | undefined): Usage {
  const n = (k: keyof Usage) => (typeof d?.[k] === 'number' ? (d[k] as number) : 0);
  return { bill: n('bill'), pickup: n('pickup'), reminder: n('reminder'), chat: n('chat'), reply: n('reply') };
}

export const featureOn = (p: ShopPlan | null | undefined, f: PlanFeature): boolean => !p || p.features[f] !== false;

export const isPaused = (p: ShopPlan | null | undefined): boolean => !!p && (p.status === 'suspended' || p.status === 'cancelled');

export const whatsappOff = (p: ShopPlan | null | undefined): boolean => p?.whatsapp === false;

/** Screens that a plan can switch off as a whole. */
export const MODULE_FEATURE: Partial<Record<ModuleKey, PlanFeature>> = {
  appointments: 'appointments',
  inventory: 'inventory',
  expenses: 'expenses',
  reports: 'reports',
};

export const moduleOn = (p: ShopPlan | null | undefined, m: ModuleKey): boolean => {
  const f = MODULE_FEATURE[m];
  return !f || featureOn(p, f);
};

/** Bill and glasses-ready messages used today against the daily limit, or null with no limit. */
export function dailyMeter(p: ShopPlan | null | undefined, u: Usage | null | undefined): { used: number; limit: number } | null {
  if (!p || p.msgsPerDay === null) return null;
  return { used: (u?.bill ?? 0) + (u?.pickup ?? 0), limit: p.msgsPerDay };
}

export const FEATURE_LABEL: Record<PlanFeature, string> = {
  reminders: 'Checkup reminders',
  chats: 'Chats',
  appointments: 'Appointments',
  inventory: 'Inventory',
  expenses: 'Expenses',
  reports: 'Reports',
  history: 'Power change by visit',
};
