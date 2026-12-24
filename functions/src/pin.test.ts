import { describe, expect, it } from 'vitest';
import { ADMIN_ROLE, DEFAULT_ROLES, PIN_LOCK_MINUTES, attempt, deviceCode, hashPin, isDeviceId, isPin, pinMatches } from './pin';

describe('PIN hashing', () => {
  const rec = hashPin('1234', 'pepper');
  it('matches the right PIN only', () => {
    expect(pinMatches('1234', rec, 'pepper')).toBe(true);
    expect(pinMatches('1235', rec, 'pepper')).toBe(false);
  });
  it('needs the pepper: a leaked hash is useless without it', () => {
    expect(pinMatches('1234', rec, 'other')).toBe(false);
  });
  it('salts every hash', () => {
    expect(hashPin('1234', 'pepper').hash).not.toBe(rec.hash);
  });
  it('accepts exactly 4 digits', () => {
    expect(isPin('0007')).toBe(true);
    expect(isPin('000007')).toBe(true);
    for (const v of ['123', '12345', '1234567', 'abcd', 1234, null]) expect(isPin(v)).toBe(false);
  });
});

describe('lockout (PDF p.3)', () => {
  const now = 1_800_000_000_000;
  const wrong = () => false;
  const right = () => true;

  it('counts down the tries left', () => {
    expect(attempt({ failed: 0, lockedUntil: null }, wrong, now)).toMatchObject({ ok: false, reason: 'wrong', attemptsLeft: 4 });
    expect(attempt({ failed: 3, lockedUntil: null }, wrong, now)).toMatchObject({ reason: 'wrong', attemptsLeft: 1 });
  });
  it('locks the name for 15 minutes on the fifth wrong PIN', () => {
    const a = attempt({ failed: 4, lockedUntil: null }, wrong, now);
    expect(a).toMatchObject({ ok: false, reason: 'locked', minutes: PIN_LOCK_MINUTES });
    expect(a.next).toEqual({ failed: 0, lockedUntil: now + 15 * 60000 });
  });
  it('refuses even the right PIN while locked, without checking it', () => {
    let checked = false;
    const a = attempt({ failed: 0, lockedUntil: now + 60000 }, () => (checked = true), now);
    expect(a).toMatchObject({ ok: false, reason: 'locked', minutes: 1, next: null });
    expect(checked).toBe(false);
  });
  it('opens again after the lock and resets the count on success', () => {
    expect(attempt({ failed: 0, lockedUntil: now - 1 }, right, now)).toEqual({ ok: true, next: { failed: 0, lockedUntil: null } });
    expect(attempt({ failed: 0, lockedUntil: now - 1 }, wrong, now)).toMatchObject({ attemptsLeft: 4 });
  });
});

describe('devices and roles', () => {
  it('only takes random 32-character device IDs', () => {
    expect(isDeviceId('0123456789abcdef0123456789abcdef')).toBe(true);
    expect(isDeviceId('dev-abc')).toBe(false);
    expect(deviceCode('0123456789abcdef0123456789abcdef')).toBe('0123-4567');
  });
  it('starts with an admin role that has full access', () => {
    const admin = DEFAULT_ROLES.find((r) => r.id === ADMIN_ROLE);
    expect(Object.values(admin?.perms ?? {}).every((v) => v === 2)).toBe(true);
    expect(DEFAULT_ROLES).toHaveLength(4);
  });
});
