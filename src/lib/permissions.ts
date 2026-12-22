import type { IconName } from '../components/ui/Icon';
import { MODULE_KEYS, type Level, type ModuleKey, type Role } from '../types';

export interface ModuleDef {
  key: ModuleKey;
  label: string;
  icon: IconName;
  path: string;
}

/** The 11 menu items from PDF p.1, in menu order. */
export const MODULES: ModuleDef[] = [
  { key: 'dashboard', label: 'Dashboard', icon: 'home', path: '/dashboard' },
  { key: 'customers', label: 'Customers', icon: 'user', path: '/customers' },
  { key: 'appointments', label: 'Appointments', icon: 'cal', path: '/appointments' },
  { key: 'billing', label: 'Billing', icon: 'pos', path: '/billing' },
  { key: 'invoices', label: 'Invoices', icon: 'inv', path: '/invoices' },
  { key: 'orders', label: 'Lens orders', icon: 'lens', path: '/lens-orders' },
  { key: 'inventory', label: 'Inventory', icon: 'box', path: '/inventory' },
  { key: 'expenses', label: 'Expenses', icon: 'exp', path: '/expenses' },
  { key: 'whatsapp', label: 'WhatsApp', icon: 'wa', path: '/whatsapp' },
  { key: 'reports', label: 'Reports', icon: 'rep', path: '/reports' },
  { key: 'setup', label: 'Settings', icon: 'set', path: '/settings' },
];

export const LEVEL_LABELS = ['No access', 'View', 'View and edit'] as const;

export const allLevels = (level: Level): Record<ModuleKey, Level> =>
  Object.fromEntries(MODULE_KEYS.map((k) => [k, level])) as Record<ModuleKey, Level>;

/** True when the role reaches at least `level` on the module. Admin role has all 2s. */
export function hasAccess(role: Role | undefined, module: ModuleKey, level: Level = 1): boolean {
  return (role?.perms[module] ?? 0) >= level;
}

/** First module the role may view, used as the landing page after sign-in. */
export function firstAllowed(role: Role | undefined): ModuleDef | undefined {
  return MODULES.find((m) => hasAccess(role, m.key, 1));
}
