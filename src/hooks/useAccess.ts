// Role checks for screens. Menu and route guards use the same rule (PDF p.3, step 4).

import { ROLE_IDS } from '../data/seed';
import { hasAccess } from '../lib/permissions';
import { currentRole, currentUser, useDb } from '../data/store';
import type { DbState, Level, ModuleKey } from '../types';

export function useAccess() {
  const s: DbState = useDb();
  const role = currentRole(s);
  return {
    s,
    user: currentUser(s),
    roleName: role?.name ?? '',
    /** The software owner: the only one who manages users, roles and devices. */
    superAdmin: role?.id === ROLE_IDS.superAdmin,
    can: (module: ModuleKey, level: Level = 1) => hasAccess(role, module, level),
  };
}
