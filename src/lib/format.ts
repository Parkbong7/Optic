// Formatting and date helpers. Dates are ISO strings (YYYY-MM-DD) in the shop's local time (IST per PDF p.1).

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const inr = (n: number, digits = 0): string =>
  (n < 0 ? '-' : '') +
  '₹' +
  Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Compact money for chart axes, e.g. ₹1.5K, ₹2L. */
export const shortInr = (n: number): string =>
  Math.abs(n) >= 1e5
    ? '₹' + +(n / 1e5).toFixed(1) + 'L'
    : Math.abs(n) >= 1e3
      ? '₹' + +(n / 1e3).toFixed(1) + 'K'
      : '₹' + Math.round(n);

export const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export const iso = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const parseIso = (s: string): Date => {
  const [y = 0, m = 1, d = 1] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const today = (): string => iso(new Date());

export const addDays = (s: string, n: number): string => {
  const d = parseIso(s);
  d.setDate(d.getDate() + n);
  return iso(d);
};

/** Adds months and clamps the day to the end of the target month. */
export const addMonths = (s: string, n: number): string => {
  const d = parseIso(s);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return iso(d);
};

/** 8 Jan 2027 style, as in the reference demo. */
export const fmtDate = (s: string): string => {
  if (!s) return '';
  const d = parseIso(s);
  return `${d.getDate()}\u00a0${MONTHS[d.getMonth()]}\u00a0${d.getFullYear()}`;
};

/** 8 Jan style, for compact labels. */
export const fmtShort = (s: string): string => {
  const d = parseIso(s);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
};

export const time12 = (t: string): string => {
  const [h = 0, m = 0] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

/** Signed dioptre value, e.g. +1.25, -0.50. */
export const pw = (n: number | '' | null | undefined): string =>
  n == null || n === '' ? '-' : (n > 0 ? '+' : '') + Number(n).toFixed(2);

/** Indian financial year label, e.g. 26-27 (April to March). */
export const financialYear = (s: string): string => {
  const d = parseIso(s);
  const y = d.getFullYear() - (d.getMonth() < 3 ? 1 : 0);
  return `${String(y).slice(2)}-${String(y + 1).slice(2)}`;
};

export const initials = (name: string): string =>
  name
    .split(' ')
    .map((w) => w[0] ?? '')
    .slice(0, 2)
    .join('')
    .toUpperCase();

export const digits = (s: string): string => s.replace(/\D/g, '');

export const greeting = (hour: number): string =>
  hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
