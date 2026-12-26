// Everything printed on a bill, worked out once. The A4 bill, the thermal receipt and the PDF all use this,
// so they can never show different figures.

import type { Company, Customer, Invoice, LensOrder } from '../types';
import { billPays, type InvoiceStatus } from './billing';
import { fmtDate, r2 } from './format';
import { sumBy } from './util';

/** GST state codes: the first two digits of a GSTIN. */
const STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana',
  '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland',
  '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand',
  '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
};

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
  'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function words(n: number): string {
  if (n < 20) return ONES[n] ?? '';
  if (n < 100) return [TENS[Math.floor(n / 10)], ONES[n % 10]].filter(Boolean).join(' ');
  for (const [size, name] of [[1e7, 'Crore'], [1e5, 'Lakh'], [1e3, 'Thousand'], [100, 'Hundred']] as const) {
    if (n >= size) return [words(Math.floor(n / size)), name, words(n % size)].filter(Boolean).join(' ');
  }
  return '';
}

/** 1250 → "Rupees One Thousand Two Hundred Fifty Only". Bill totals are whole rupees. */
export const amountInWords = (n: number): string => `Rupees ${words(Math.round(Math.abs(n))) || 'Zero'} Only`;

export interface TaxRow {
  hsn: string;
  rate: number;
  taxable: number;
  cgst: number;
  sgst: number;
}

export interface InvoiceView {
  title: 'TAX INVOICE' | 'BILL';
  gst: boolean;
  no: string;
  date: string;
  status: InvoiceStatus;
  why: string;
  billedBy: string;
  /** Expected delivery of the lenses on this bill, if any. */
  delivery: string;
  state: string;
  customer: { name: string; phone: string; city: string };
  lines: { name: string; sku: string; hsn: string; qty: number; price: number; disc: number; taxable: number; rate: number; tax: number; amount: number }[];
  qty: number;
  hasDiscount: boolean;
  taxRows: TaxRow[];
  /** Subtotal, discount, tax and round off, above the grand total. */
  sums: { label: string; value: number }[];
  total: number;
  words: string;
  pays: { date: string; mode: string; amt: number }[];
  paid: number;
  balance: number;
}

export function invoiceView(inv: Invoice, company: Company, customer?: Pick<Customer, 'name' | 'phone'> & { city?: string }, orders: LensOrder[] = []): InvoiceView {
  const byTax = new Map<string, TaxRow>();
  if (inv.gst) {
    for (const l of inv.lines) {
      const key = `${l.hsn}|${l.rate}`;
      const row = byTax.get(key) ?? { hsn: l.hsn, rate: l.rate, taxable: 0, cgst: 0, sgst: 0 };
      row.taxable += l.taxable;
      row.cgst += l.tax; // whole tax for now, split below
      byTax.set(key, row);
    }
  }
  // CGST and SGST are half each. A row with an odd paisa cannot split evenly, so the spare paisa goes to CGST
  // and SGST in turn: the totals for a rate then match, or differ by one paisa when the total itself is odd.
  const running = new Map<number, number>();
  const taxRows = [...byTax.values()]
    .sort((a, b) => a.rate - b.rate || a.hsn.localeCompare(b.hsn))
    .map((r) => {
      const before = running.get(r.rate) ?? 0;
      const tax = Math.round(r.cgst * 100);
      running.set(r.rate, before + tax);
      const cgst = Math.ceil((before + tax) / 2) - Math.ceil(before / 2);
      return { ...r, taxable: r2(r.taxable), cgst: cgst / 100, sgst: (tax - cgst) / 100 };
    });
  const rates = [...new Set(taxRows.filter((r) => r.rate > 0).map((r) => r.rate))];
  const due = orders.filter((o) => o.inv === inv.no && o.due).map((o) => o.due).sort().at(-1);
  const code = company.gstin.slice(0, 2);
  const issued = billPays(inv);
  const issuedPaid = r2(sumBy(issued, (p) => p.amt));
  return {
    title: inv.gst ? 'TAX INVOICE' : 'BILL',
    gst: inv.gst,
    no: inv.no,
    date: fmtDate(inv.date),
    status: issuedStatus(inv, issuedPaid),
    why: inv.cancelled ? (inv.why ?? '') : '',
    billedBy: inv.by,
    delivery: due && !inv.cancelled ? fmtDate(due) : '',
    state: inv.gst && STATES[code] ? `${STATES[code]} (${code})` : '',
    customer: { name: customer?.name ?? 'Walk-in customer', phone: customer?.phone ?? '', city: customer?.city ?? '' },
    lines: inv.lines.map((l) => ({
      name: l.name, sku: l.sku, hsn: l.hsn, qty: l.qty, price: l.price, taxable: l.taxable, rate: l.rate, tax: l.tax,
      disc: Math.max(0, r2(l.qty * l.price - l.taxable)),
      amount: r2(l.taxable + l.tax),
    })),
    qty: sumBy(inv.lines, (l) => l.qty),
    hasDiscount: inv.disc > 0,
    taxRows,
    sums: [
      { label: 'Subtotal', value: inv.gross },
      ...(inv.disc > 0 ? [{ label: 'Discount', value: -inv.disc }] : []),
      ...(inv.gst && inv.disc > 0 ? [{ label: 'Taxable value', value: inv.taxable }] : []),
      ...rates.flatMap((rate) => {
        const rows = taxRows.filter((r) => r.rate === rate);
        return [
          { label: `CGST ${rate / 2}%`, value: r2(sumBy(rows, (r) => r.cgst)) },
          { label: `SGST ${rate / 2}%`, value: r2(sumBy(rows, (r) => r.sgst)) },
        ];
      }),
      ...(inv.round !== 0 ? [{ label: 'Round off', value: inv.round }] : []),
    ],
    total: inv.total,
    words: amountInWords(inv.total),
    pays: issued.map((p) => ({ date: fmtDate(p.date), mode: p.mode, amt: p.amt })),
    paid: issuedPaid,
    balance: inv.cancelled ? 0 : Math.max(0, r2(inv.total - issuedPaid)),
  };
}

/** The printed bill shows the bill as issued: balances paid later are on their own receipts, not on it. */
function issuedStatus(inv: Invoice, issuedPaid: number): InvoiceStatus {
  if (inv.cancelled) return 'Cancelled';
  if (inv.total - issuedPaid <= 0) return 'Paid';
  return issuedPaid > 0 ? 'Part paid' : 'Unpaid';
}

export interface ReceiptView {
  no: string;
  date: string;
  mode: string;
  amt: number;
  words: string;
  by: string;
  bill: { no: string; date: string; total: number; gst: boolean };
  /** Balance before and after this payment. */
  before: number;
  after: number;
  cancelled: boolean;
  customer: { name: string; phone: string; city: string };
}

/** A balance receipt: the payment with its own number, and the bill it was for. */
export function receiptView(inv: Invoice, receiptNo: string, customer?: Pick<Customer, 'name' | 'phone'> & { city?: string }): ReceiptView | null {
  const at = inv.pays.findIndex((p) => p.no === receiptNo);
  const p = inv.pays[at];
  if (!p) return null;
  const before = p.before ?? r2(inv.total - sumBy(inv.pays.slice(0, at), (x) => x.amt));
  return {
    no: receiptNo,
    date: fmtDate(p.date),
    mode: p.mode,
    amt: p.amt,
    words: amountInWords(p.amt),
    by: p.by ?? '',
    bill: { no: inv.no, date: fmtDate(inv.date), total: inv.total, gst: inv.gst },
    before,
    after: Math.max(0, r2(before - p.amt)),
    cancelled: inv.cancelled,
    customer: { name: customer?.name ?? 'Walk-in customer', phone: customer?.phone ?? '', city: customer?.city ?? '' },
  };
}
