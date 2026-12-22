// Role checks for screens. Menu and route guards use the same rule (PDF p.3, step 4).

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
    can: (module: ModuleKey, level: Level = 1) => hasAccess(role, module, level),
  };
}
