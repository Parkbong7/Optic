import { describe, expect, it } from 'vitest';
import { firstAllowed, hasAccess } from './permissions';
import type { Role } from '../types';
import { seedState } from '../data/seed';

const roles = seedState('dev-test', 'Test device').roles;
const admin = roles.find((r) => r.name === 'Admin') as Role;

describe('access levels', () => {
  it('admin reaches every module at edit level', () => {
    expect(hasAccess(admin, 'setup', 2)).toBe(true);
    expect(hasAccess(admin, 'reports', 2)).toBe(true);
  });

  it('a role with no access to a module is refused even for view', () => {
    const none: Role = { ...admin, perms: { ...admin.perms, reports: 0 } };
    expect(hasAccess(none, 'reports', 1)).toBe(false);
  });

  it('landing page is the first module the role can view', () => {
    const noDash: Role = { ...admin, perms: { ...admin.perms, dashboard: 0 } };
    expect(firstAllowed(noDash)?.path).toBe('/customers');
  });
});
