import { describe, expect, it } from 'vitest';
import { seedState } from '../data/seed';
import { balanceMsgType, checkupStatus, dueList, examsOf, lastBalanceReminder, latestExam, nextDue, owedBills, remindedToday, stockStatus } from './domain';
import { balance } from './billing';
import type { DbState, Msg, Product } from '../types';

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

describe('visits in order', () => {
  it('keeps checkups of one day in the order they were saved, whatever their IDs', () => {
    const e = s.exams[0]!;
    const visit = (id: string, date: string, createdAt?: number) => ({ ...e, id, cust: 'x', date, createdAt });
    const exams = [visit('a', '2027-01-02', 300), visit('b', '2027-01-02', 100), visit('c', '2027-01-02', 200), visit('d', '2026-07-01', 400), visit('e', '2027-01-02')];
    expect(examsOf({ ...s, exams }, 'x').map((x) => x.id)).toEqual(['d', 'e', 'b', 'c', 'a']);
    expect(latestExam({ ...s, exams }, 'x')?.id).toBe('a');
  });
});

describe('balance reminders', () => {
  const T = '2027-06-01';
  const bill = owedBills(s)[0]!;
  const msg = (date: string, status: Msg['status']): Msg => ({ id: date + status, cust: bill.cust, date, type: balanceMsgType(bill), status });
  const sent = (...msgs: Msg[]): DbState => ({ ...s, msgs });

  it('lists only bills with a customer and money still due, oldest first', () => {
    const list = owedBills(s);
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((i) => i.cust && !i.cancelled && balance(i) > 0)).toBe(true);
    expect(list.map((i) => i.date)).toEqual(list.map((i) => i.date).sort());
    expect(owedBills({ ...s, invoices: [{ ...bill, cancelled: true }] })).toEqual([]);
  });

  it('allows one reminder a day per bill, and another when it failed', () => {
    expect(remindedToday(sent(), bill, T)).toBe(false);
    expect(remindedToday(sent(msg(T, 'Sent')), bill, T)).toBe(true);
    expect(remindedToday(sent(msg('2027-05-31', 'Read')), bill, T)).toBe(false);
    expect(remindedToday(sent(msg(T, 'Failed')), bill, T)).toBe(false);
    expect(remindedToday(sent({ ...msg(T, 'Sent'), type: 'Balance reminder OTHER' }), bill, T)).toBe(false);
    expect(lastBalanceReminder(sent(msg('2027-05-01', 'Read'), msg('2027-05-20', 'Read')), bill)?.date).toBe('2027-05-20');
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
