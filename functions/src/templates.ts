// Body parameters for the five approved templates. The order must match the {{n}} placeholders
// in the text submitted to Meta (see functions/README.md, "Templates to submit").

import { displayDate } from './rules.js';

export interface Shop {
  name: string;
  phone: string;
}

/** eye_checkup_reminder: {{1}} name, {{2}} shop, {{3}} last checkup date, {{4}} shop phone. */
export const reminderParams = (name: string, lastCheckup: string, shop: Shop): string[] => [
  firstName(name),
  shop.name,
  displayDate(lastCheckup),
  shop.phone,
];

/** glasses_ready: {{1}} name, {{2}} item, {{3}} shop, {{4}} shop phone. */
export const pickupParams = (name: string, item: string, shop: Shop): string[] => [firstName(name), item, shop.name, shop.phone];

/** bill_copy (PDF header): {{1}} name, {{2}} bill number, {{3}} amount, {{4}} shop. */
export const billParams = (name: string, billNo: string, total: number, shop: Shop): string[] => [
  firstName(name),
  billNo,
  rupees(total),
  shop.name,
];

/** eye_report (PDF header): {{1}} name, {{2}} checkup date, {{3}} shop, {{4}} shop phone. */
export const reportParams = (name: string, checkup: string, shop: Shop): string[] => [firstName(name), displayDate(checkup), shop.name, shop.phone];

/** balance_reminder: {{1}} name, {{2}} balance, {{3}} bill number, {{4}} shop, {{5}} shop phone. */
export const balanceParams = (name: string, left: number, billNo: string, shop: Shop): string[] => [
  firstName(name),
  rupees(left),
  billNo,
  shop.name,
  shop.phone,
];

/** Greets by first name, skipping titles like Mr or Dr. */
export function firstName(full: string): string {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  const titles = /^(mr|mrs|ms|miss|dr|shri|smt|sri)\.?$/i;
  return parts.find((p) => !titles.test(p)) ?? (full.trim() || 'Customer');
}

/** Rs. 1,23,456.50 (Indian grouping; template text should not rely on the ₹ glyph rendering). */
export function rupees(n: number): string {
  const v = Math.round(n * 100) / 100;
  const s = v.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
  return `Rs. ${s}`;
}

/** File name shown on the customer's phone for the bill PDF. */
export const billFileName = (billNo: string): string => `Bill-${billNo.replace(/[^\w-]+/g, '-')}.pdf`;

/** File name shown on the customer's phone for the eye report PDF. */
export const reportFileName = (checkup: string): string => `Eye-report-${checkup}.pdf`;

/**
 * The text the customer sees, kept on the message so the chat view can show it.
 * Must match the template wording submitted to Meta (functions/README.md).
 */
export function messageText(kind: string, p: string[]): string | null {
  const [a = '', b = '', c = '', d = '', e = ''] = p;
  if (kind === 'reminder') {
    return `Hello ${a}, your last eye checkup at ${b} was on ${c}. It is time to check your eyes again. Call ${d} to book a visit. Reply STOP to stop these messages.`;
  }
  if (kind === 'pickup') return `Hello ${a}, your ${b} is ready for pickup at ${c}. Call ${d} if you have any questions.`;
  if (kind === 'bill') return `[Bill PDF attached]\nHello ${a}, here is your bill ${b} for ${c} from ${d}. Thank you for your visit.`;
  if (kind === 'report') return `[Eye report PDF attached]\nHello ${a}, here is your eye report from your checkup on ${b} at ${c}. Call ${d} if you have any questions.`;
  if (kind === 'balance') return `Hello ${a}, a balance of ${b} is due on your bill ${c} from ${d}. Please pay at the shop, or call ${e} if you have any questions. If you have already paid, please ignore this message. Reply STOP to stop these messages.`;
  return null;
}
