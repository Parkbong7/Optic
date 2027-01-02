// Pure WhatsApp rules: dates in India time, phone numbers, reminder eligibility, status order,
// STOP replies and the webhook signature. No Firebase imports, so everything here is unit tested.

import { createHmac, timingSafeEqual } from 'node:crypto';

// ---------- dates (all stored as YYYY-MM-DD in India time, like the frontend) ----------

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Date and time of day in India for a given instant. */
export function istParts(now: Date): { date: string; time: string } {
  const d = new Date(now.getTime() + IST_OFFSET_MS);
  const date = d.toISOString().slice(0, 10);
  const time = d.toISOString().slice(11, 16);
  return { date, time };
}

const parse = (s: string): Date => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
};
const fmt = (d: Date): string => d.toISOString().slice(0, 10);

export function addDays(s: string, n: number): string {
  const d = parse(s);
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
}

/** Adds months and clamps the day to the end of the target month (same rule as the frontend). */
export function addMonths(s: string, n: number): string {
  const d = parse(s);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return fmt(d);
}

/** 8 Jan 2027, as the shop sees dates on screen. */
export function displayDate(s: string): string {
  const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const d = parse(s);
  return `${d.getUTCDate()} ${M[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * The scheduler fires every 15 minutes; the reminder run happens once a day, at the first
 * firing at or after the send time set in Settings (PDF p.1: the time is changeable).
 * When the time is moved to later than today's run, it runs again then; nobody is reminded twice
 * because each message has a fixed ID.
 */
export function shouldRunToday(nowTime: string, sendTime: string, todayDate: string, lastRunDate: string | null, lastRunTime: string | null = null): boolean {
  if (nowTime < sendTime) return false;
  return lastRunDate !== todayDate || (lastRunTime !== null && lastRunTime < sendTime);
}

// ---------- phone numbers ----------

/**
 * Turns a phone number as typed in the shop into the digits WhatsApp uses (country code, no +).
 * A 10-digit Indian mobile gets 91 in front. Returns null when the number cannot be a mobile.
 */
export function waPhone(raw: string | undefined | null): string | null {
  if (!raw) return null;
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) return /^[6-9]/.test(d) ? '91' + d : null;
  if (d.length === 12 && d.startsWith('91')) return /^91[6-9]/.test(d) ? d : null;
  if (raw.trim().startsWith('+') && d.length >= 8 && d.length <= 15) return d;
  return null;
}

// ---------- reminder eligibility (PDF p.3, steps 1 to 3) ----------

export interface ReminderCustomer {
  optIn?: boolean;
  phone?: string;
  lastCheckup?: string | null;
}

export type Skip = 'opted out' | 'no checkup' | 'not due' | 'no valid phone' | 'visit booked' | 'already reminded' | 'plan limit';

export interface ReminderCheck {
  customer: ReminderCustomer;
  months: number;
  today: string;
  /** Dates of the customer's appointments from today on that are still open. */
  openVisitDates: string[];
  /** A reminder for this checkup already exists. */
  reminded: boolean;
}

/** Why a customer is skipped today, or null when a reminder should go out. */
export function reminderSkip(c: ReminderCheck): Skip | null {
  if (!c.customer.optIn) return 'opted out';
  if (!c.customer.lastCheckup) return 'no checkup';
  if (addMonths(c.customer.lastCheckup, c.months) > c.today) return 'not due';
  if (!waPhone(c.customer.phone)) return 'no valid phone';
  if (c.openVisitDates.some((d) => d >= c.today)) return 'visit booked';
  if (c.reminded) return 'already reminded';
  return null;
}

/** Appointment statuses that mean the customer is still coming in. */
export const OPEN_APPT_STATUSES = ['Booked', 'Confirmed', 'Arrived', 'In checkup'];

/**
 * Upper bound for the lastCheckup query. A few days of slack covers month-end clamping
 * (31 Aug + 6 months = 28 Feb); reminderSkip then applies the exact rule.
 */
export const lastCheckupQueryLimit = (today: string, months: number): string => addDays(addMonths(today, -months), 3);

/** One reminder per checkup: the document id is the duplicate guard (PDF p.5, messages). */
export const reminderId = (custId: string, lastCheckup: string): string => `reminder_${custId}_${lastCheckup}`;

// ---------- balance reminders ----------

/** Days from the bill, and then from each reminder, to the next automatic one. */
export const BALANCE_EVERY_DAYS = 3;

/** The date the next automatic reminder is due. `reminded`: dates of the bill's earlier reminders. */
export const balanceReminderOn = (billDate: string, reminded: string[]): string =>
  addDays([billDate, ...reminded].sort().at(-1)!, BALANCE_EVERY_DAYS);

// ---------- message status (PDF p.3, step 5) ----------

export type MsgStatus = 'Queued' | 'Sent' | 'Delivered' | 'Read' | 'Failed' | 'Received' | 'Skipped';

const RANK: Record<string, number> = { Queued: 0, Failed: 0, Sent: 1, Delivered: 2, Read: 3 };

/**
 * Meta's status callbacks can arrive out of order. A status only moves forward, and a late
 * "failed" never overrides a message that was already delivered or read.
 */
export function nextStatus(current: MsgStatus, incoming: MsgStatus): MsgStatus {
  if (incoming === 'Failed') return (RANK[current] ?? 0) >= 2 ? current : 'Failed';
  if (current === 'Failed') return incoming;
  return (RANK[incoming] ?? 0) > (RANK[current] ?? 0) ? incoming : current;
}

export const META_STATUS: Record<string, MsgStatus> = {
  sent: 'Sent',
  delivered: 'Delivered',
  read: 'Read',
  failed: 'Failed',
};

/** A failed message is retried on the next day's run, up to three times (PDF p.3, step 5). */
export const MAX_RETRIES = 3;

/**
 * Meta error codes where trying again cannot help: the number is not on WhatsApp (131026),
 * the person has stopped marketing messages from businesses (131050), or the number is invalid (131030 in test mode).
 */
const PERMANENT_ERRORS = new Set([131026, 131050, 131030]);

/** The date of the next retry, or null when the message will not be tried again. */
export function retryDate(attempts: number, errorCode: number | null, today: string): string | null {
  if (errorCode !== null && PERMANENT_ERRORS.has(errorCode)) return null;
  if (attempts > MAX_RETRIES) return null;
  return addDays(today, 1);
}

// ---------- replies (PDF p.3, step 6) ----------

const STOP_WORDS = new Set(['stop', 'unsubscribe', 'stop all', 'stopall', 'cancel', 'opt out', 'optout', 'end', 'quit']);

/** A customer reply that asks to stop messages. Matches the whole message, so "don't stop" does not count. */
export function isStopReply(text: string | undefined | null): boolean {
  if (!text) return false;
  const t = text.trim().toLowerCase().replace(/[.!\s]+$/g, '').replace(/\s+/g, ' ');
  return STOP_WORDS.has(t);
}

// ---------- webhook signature ----------

/** Checks Meta's X-Hub-Signature-256 header against the raw request body and the app secret. */
export function validSignature(rawBody: Buffer, header: string | undefined, appSecret: string): boolean {
  if (!header?.startsWith('sha256=') || !appSecret) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  let given: Buffer;
  try {
    given = Buffer.from(header.slice(7), 'hex');
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}
