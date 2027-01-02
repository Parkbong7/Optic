import { balanceReminderOn } from './rules.js';
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  addMonths,
  isStopReply,
  istParts,
  lastCheckupQueryLimit,
  nextStatus,
  reminderSkip,
  retryDate,
  shouldRunToday,
  validSignature,
  waPhone,
  type ReminderCheck,
} from './rules';
import { billFileName, billParams, firstName, reminderParams, rupees } from './templates';

describe('India time', () => {
  it('turns UTC into the India date and time', () => {
    expect(istParts(new Date('2027-01-07T20:00:00Z'))).toEqual({ date: '2027-01-08', time: '01:30' });
    expect(istParts(new Date('2027-01-08T04:30:00Z'))).toEqual({ date: '2027-01-08', time: '10:00' });
  });

  it('runs once a day, at or after the send time', () => {
    expect(shouldRunToday('09:45', '10:00', '2027-01-08', '2027-01-07')).toBe(false);
    expect(shouldRunToday('10:00', '10:00', '2027-01-08', '2027-01-07')).toBe(true);
    expect(shouldRunToday('14:15', '10:00', '2027-01-08', null)).toBe(true);
    expect(shouldRunToday('10:15', '10:00', '2027-01-08', '2027-01-08')).toBe(false);
  });

  it('runs again only when the send time is moved to after today\'s run', () => {
    const run = (now: string, send: string, last: string) => shouldRunToday(now, send, '2027-01-08', '2027-01-08', last);
    expect(run('10:15', '10:00', '10:00')).toBe(false);
    expect(run('14:15', '14:20', '10:00')).toBe(false); // not yet
    expect(run('14:30', '14:20', '10:00')).toBe(true);
    expect(run('14:45', '14:20', '14:30')).toBe(false); // done
    expect(run('14:45', '09:00', '10:00')).toBe(false); // moved earlier
  });

  it('clamps month ends like the frontend', () => {
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonths('2026-07-08', 6)).toBe('2027-01-08');
  });
});

describe('phone numbers', () => {
  it('accepts Indian mobiles in the ways the shop types them', () => {
    expect(waPhone('+91 90000 55501')).toBe('919000055501');
    expect(waPhone('9000055501')).toBe('919000055501');
    expect(waPhone('09000055501')).toBe('919000055501');
    expect(waPhone('0091-90000-55501')).toBe('919000055501');
  });
  it('accepts foreign numbers given with a plus sign', () => {
    expect(waPhone('+971 50 123 4567')).toBe('971501234567');
  });
  it('refuses landlines and junk', () => {
    expect(waPhone('044 2434 5678')).toBeNull();
    expect(waPhone('12345')).toBeNull();
    expect(waPhone('')).toBeNull();
    expect(waPhone(undefined)).toBeNull();
  });
});

describe('reminder rules (PDF p.3)', () => {
  const base: ReminderCheck = {
    customer: { optIn: true, phone: '9000055501', lastCheckup: '2026-07-08' },
    months: 6,
    today: '2027-01-08',
    openVisitDates: [],
    reminded: false,
  };
  it('sends on the day six months after the last checkup', () => {
    expect(reminderSkip(base)).toBeNull();
    expect(reminderSkip({ ...base, today: '2027-01-07' })).toBe('not due');
  });
  it('skips opted-out, already reminded, booked and unreachable customers', () => {
    expect(reminderSkip({ ...base, customer: { ...base.customer, optIn: false } })).toBe('opted out');
    expect(reminderSkip({ ...base, reminded: true })).toBe('already reminded');
    expect(reminderSkip({ ...base, openVisitDates: ['2027-01-12'] })).toBe('visit booked');
    expect(reminderSkip({ ...base, customer: { ...base.customer, phone: '12' } })).toBe('no valid phone');
    expect(reminderSkip({ ...base, customer: { ...base.customer, lastCheckup: null } })).toBe('no checkup');
  });
  it('queries far enough back to catch month-end checkups', () => {
    // 31 Aug + 6 months is due on 28 Feb; the query limit must include 31 Aug on that day.
    expect(lastCheckupQueryLimit('2027-02-28', 6) >= '2026-08-31').toBe(true);
    expect(reminderSkip({ ...base, today: '2027-02-28', customer: { ...base.customer, lastCheckup: '2026-08-31' } })).toBeNull();
  });
});

describe('delivery status', () => {
  it('only moves forward', () => {
    expect(nextStatus('Sent', 'Delivered')).toBe('Delivered');
    expect(nextStatus('Read', 'Delivered')).toBe('Read');
    expect(nextStatus('Delivered', 'Sent')).toBe('Delivered');
  });
  it('records a failure unless the message already arrived', () => {
    expect(nextStatus('Sent', 'Failed')).toBe('Failed');
    expect(nextStatus('Delivered', 'Failed')).toBe('Delivered');
  });
  it('retries the next day, three times at most, never for permanent errors', () => {
    expect(retryDate(1, 131000, '2027-01-08')).toBe('2027-01-09');
    expect(retryDate(3, null, '2027-01-08')).toBe('2027-01-09');
    expect(retryDate(4, null, '2027-01-08')).toBeNull();
    expect(retryDate(1, 131026, '2027-01-08')).toBeNull();
  });
});

describe('STOP replies', () => {
  it('recognises a request to stop', () => {
    for (const t of ['STOP', 'stop', ' Stop. ', 'Unsubscribe', 'STOP ALL']) expect(isStopReply(t)).toBe(true);
  });
  it('ignores normal replies', () => {
    for (const t of ['ok', "don't stop", 'stop by tomorrow', '', undefined]) expect(isStopReply(t)).toBe(false);
  });
});

describe('webhook signature', () => {
  const body = Buffer.from('{"object":"whatsapp_business_account"}');
  const sig = 'sha256=' + createHmac('sha256', 'app-secret').update(body).digest('hex');
  it('accepts Meta signed calls', () => expect(validSignature(body, sig, 'app-secret')).toBe(true));
  it('refuses wrong or missing signatures', () => {
    expect(validSignature(body, sig, 'other-secret')).toBe(false);
    expect(validSignature(body, undefined, 'app-secret')).toBe(false);
    expect(validSignature(body, 'sha256=zz', 'app-secret')).toBe(false);
  });
});

describe('template parameters', () => {
  const shop = { name: 'Clear View Opticals', phone: '+91 90000 55500' };
  it('fills the reminder in the order of the approved text', () => {
    expect(reminderParams('Dr. Priya Raman', '2026-07-08', shop)).toEqual(['Priya', 'Clear View Opticals', '8 Jul 2026', '+91 90000 55500']);
  });
  it('fills the bill message', () => {
    expect(billParams('Arun Kumar', 'GST-0012', 123456.5, shop)).toEqual(['Arun', 'GST-0012', 'Rs. 1,23,456.50', 'Clear View Opticals']);
    expect(rupees(2400)).toBe('Rs. 2,400');
    expect(billFileName('GST/0012')).toBe('Bill-GST-0012.pdf');
  });
  it('falls back when the name is empty', () => expect(firstName('')).toBe('Customer'));
});

describe('automatic balance reminders', () => {
  it('starts 3 days after the bill, then 3 days after the newest reminder', () => {
    expect(balanceReminderOn('2026-12-30', [])).toBe('2027-01-02');
    expect(balanceReminderOn('2026-12-01', ['2026-12-10', '2026-12-07'])).toBe('2026-12-13');
  });
});
