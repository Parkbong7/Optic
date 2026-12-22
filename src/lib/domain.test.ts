import { describe, expect, it } from 'vitest';
import { seedState } from '../data/seed';
import { checkupStatus, dueList, latestExam, nextDue, stockStatus } from './domain';
import type { Product } from '../types';

const s = seedState('dev-test', 'Test device');

describe('checkup reminders', () => {
  it('a customer with an exam has a next due date after the last exam', () => {
    const c = s.customers.find((x) => latestExam(s, x.id));
    expect(c).toBeDefined();
    const last = latestExam(s, c!.id)!;
    expect(nextDue(s, c!.id) > last.date).toBe(true);
  });

  it('due list only has customers whose checkup is due', () => {
    for (const c of dueList(s, '2027-06-01')) {
      expect(checkupStatus(s, c.id, '2027-06-01')).toBe('Checkup due');
    }
  });

  it('a customer with no exam is reported as no checkup yet', () => {
    const plain = { ...s, exams: [] };
    expect(checkupStatus(plain, s.customers[0]!.id, '2027-01-01')).toBe('No checkup yet');
  });
});

describe('stock status', () => {
  const p = { min: 3 } as Product;
  it('is out at zero, low at or below minimum, and in stock above it', () => {
    expect(stockStatus(p, 0)).toBe('Out of stock');
    expect(stockStatus(p, 3)).toBe('Low stock');
    expect(stockStatus(p, 4)).toBe('In stock');
  });
});
