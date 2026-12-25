// The bill as an A4 PDF, for WhatsApp and for download. Same design and figures as the printed bill
// (components/InvoiceDocument.tsx); money is shown as "Rs." because PDF fonts have no ₹ sign.

import type { Company, Customer, Invoice, LensOrder } from '../types';
import { inr } from './format';
import { invoiceView } from './invoiceView';
import { PAGE, PdfPages, wrap, type Jpeg, type Rgb } from './pdfPage';

const NAVY: Rgb = [10, 29, 71];
const MUTE: Rgb = [84, 98, 126];
const LINE: Rgb = [205, 215, 232];
const WASH: Rgb = [243, 246, 252];
const WHITE: Rgb = [255, 255, 255];
const RED: Rgb = [180, 35, 24];
const L = 36;
const R = PAGE.w - 36;
const BOTTOM = PAGE.h - 44;

const num = (n: number) => inr(n, 2).replace('₹', '');
const rs = (n: number) => `${n < 0 ? '- ' : ''}Rs. ${num(Math.abs(n))}`;

interface Col<T> { head: string; w: number; right?: boolean; cell: (x: T, i: number) => string }

export function invoicePdf(inv: Invoice, company: Company, customer: (Pick<Customer, 'name' | 'phone'> & { city?: string }) | undefined, orders: LensOrder[] = [], logo: Jpeg | null = null): Uint8Array {
  const v = invoiceView(inv, company, customer, orders);
  const p = new PdfPages(logo);
  let y = 0;
  const startPage = () => {
    if (v.status === 'Cancelled') p.stamp('CANCELLED', [250, 224, 221]);
    p.box(0, 0, PAGE.w, 9, NAVY);
    y = 32;
  };
  const room = (h: number) => {
    if (y + h <= BOTTOM) return false;
    p.addPage();
    startPage();
    p.text(L, y + 6, `${v.title} ${v.no} (continued)`, { size: 9, bold: true, color: MUTE });
    y += 20;
    return true;
  };

  // ---- shop and bill title
  startPage();
  const used = p.image(L, y, 92, 74);
  const x0 = L + (used ? used + 14 : 0);
  let ly = y + 16;
  for (const t of wrap(company.name, 330 - used, 18, true)) { p.text(x0, ly, t, { size: 18, bold: true, color: NAVY }); ly += 20; }
  ly -= 5;
  const small = (t: string, bold = false) => { for (const s of wrap(t, 320 - used, 9, bold)) { p.text(x0, ly, s, { size: 9, bold, color: bold ? NAVY : MUTE }); ly += 12; } };
  if (company.tag) small(company.tag);
  if (company.address) small(company.address);
  small([company.phone, company.email].filter(Boolean).join('  |  '));
  if (v.gst && company.gstin) small(`GSTIN: ${company.gstin}`, true);
  p.text(R, y + 18, v.title, { size: 20, bold: true, color: NAVY, align: 'right', spacing: 1 });
  p.text(R, y + 34, v.gst ? 'Original for recipient' : 'Customer copy', { size: 8.5, color: MUTE, align: 'right' });
  p.text(R, y + 54, v.status.toUpperCase(), { size: 11, bold: true, color: v.status === 'Paid' ? [15, 122, 77] : v.status === 'Part paid' ? [143, 82, 0] : RED, align: 'right' });
  y = Math.max(ly, y + 78) + 2;
  p.line(L, y, R, y, NAVY, 1.6);
  y += 12;

  // ---- customer and bill details
  const facts = [
    [v.gst ? 'Invoice no.' : 'Bill no.', v.no], ['Date', v.date],
    ...(v.delivery ? [['Expected delivery', v.delivery]] : []),
    ...(v.state ? [['Place of supply', v.state]] : []),
    ...(v.billedBy ? [['Billed by', v.billedBy]] : []),
  ] as [string, string][];
  const mid = 318;
  const names = wrap(v.customer.name, mid - L - 30, 12, true);
  const h = Math.max(facts.length * 14 + 14, 30 + names.length * 15 + 26);
  p.box(L, y, mid - L - 8, h, WASH);
  p.box(mid, y, R - mid, h, WASH);
  p.text(L + 11, y + 15, 'BILL TO', { size: 7.5, bold: true, color: MUTE, spacing: 0.8 });
  names.forEach((n, i) => p.text(L + 11, y + 31 + i * 15, n, { size: 12, bold: true, color: NAVY }));
  [v.customer.phone, v.customer.city].filter(Boolean).forEach((t, i) => p.text(L + 11, y + 31 + names.length * 15 + i * 12, t, { size: 9, color: MUTE }));
  facts.forEach(([k, t], i) => {
    p.text(mid + 11, y + 17 + i * 14, k, { size: 9, color: MUTE });
    p.text(R - 11, y + 17 + i * 14, t, { size: 9, bold: true, align: 'right' });
  });
  y += h + 14;
  if (v.why) { p.text(L, y, `Cancelled: ${v.why}`, { size: 9, bold: true, color: RED }); y += 14; }

  // ---- tables: the head is repeated when the rows run on to another page
  const table = <T,>(cols: Col<T>[], rows: T[], sub?: (x: T) => string, size = 8.5) => {
    const xs = cols.map((_, i) => L + cols.slice(0, i).reduce((t, c) => t + c.w, 0));
    const put = (i: number, at: number, s: string, st: object) => p.text(cols[i]!.right ? xs[i]! + cols[i]!.w - 5 : xs[i]! + 5, at, s, { size, align: cols[i]!.right ? 'right' : 'left', ...st });
    const head = () => {
      p.box(L, y, R - L, 20, NAVY);
      cols.forEach((c, i) => put(i, y + 13, c.head, { bold: true, color: WHITE }));
      y += 20;
    };
    room(60);
    head();
    rows.forEach((r, n) => {
      const cells = cols.map((c) => (c.right ? [c.cell(r, n)] : wrap(c.cell(r, n), c.w - 10, size)));
      const extra = sub?.(r);
      const rowH = Math.max(...cells.map((c) => c.length)) * 11 + (extra ? 10 : 0) + 9;
      if (room(rowH)) head();
      cells.forEach((c, i) => c.forEach((s, k) => put(i, y + 13 + k * 11, s, {})));
      if (extra) put(1, y + 13 + cells[1]!.length * 11 - 1, extra, { size: 7.5, color: MUTE });
      y += rowH;
      p.line(L, y, R, y, LINE, 0.6);
    });
  };
  type Line = (typeof v.lines)[number];
  const rest: Col<Line>[] = [
    ...(v.gst ? [{ head: 'HSN', w: 40, cell: (l: Line) => l.hsn }] : []),
    { head: 'Qty', w: 30, right: true, cell: (l) => String(l.qty) },
    { head: 'Rate', w: 58, right: true, cell: (l) => num(l.price) },
    ...(v.hasDiscount ? [{ head: 'Discount', w: 52, right: true, cell: (l: Line) => num(l.disc) }] : []),
    ...(v.gst
      ? [{ head: 'Taxable', w: 58, right: true, cell: (l: Line) => num(l.taxable) }, { head: 'GST %', w: 36, right: true, cell: (l: Line) => `${l.rate}%` }, { head: 'GST', w: 48, right: true, cell: (l: Line) => num(l.tax) }]
      : []),
    { head: 'Amount', w: 64, right: true, cell: (l) => num(l.amount) },
  ];
  const item = R - L - 22 - rest.reduce((t, c) => t + c.w, 0);
  table<Line>([{ head: '#', w: 22, cell: (_, i) => String(i + 1) }, { head: 'Item', w: item, cell: (l) => l.name }, ...rest], v.lines, (l) => l.sku);
  y += 14;

  // ---- totals on the right; words and payments on the left
  const sx = 350;
  const sumsH = v.sums.length * 15 + 28 + 36;
  room(Math.max(sumsH, 62 + v.pays.length * 13));
  const top = y;
  v.sums.forEach((r, i) => {
    p.text(sx, top + 9 + i * 15, r.label, { size: 9.5, color: MUTE });
    p.text(R - 9, top + 9 + i * 15, rs(r.value), { size: 9.5, align: 'right' });
  });
  let ty = top + v.sums.length * 15 + 2;
  p.box(sx - 9, ty, R - sx + 9, 28, NAVY);
  p.text(sx, ty + 18, 'GRAND TOTAL', { size: 11, bold: true, color: WHITE });
  p.text(R - 9, ty + 18.5, rs(v.total), { size: 13, bold: true, color: WHITE, align: 'right' });
  ty += 43;
  p.text(sx, ty, 'Paid', { size: 9.5, color: MUTE });
  p.text(R - 9, ty, rs(v.paid), { size: 9.5, align: 'right' });
  if (v.balance > 0) {
    ty += 15;
    p.text(sx, ty, 'Balance due', { size: 10.5, bold: true, color: RED });
    p.text(R - 9, ty, rs(v.balance), { size: 10.5, bold: true, color: RED, align: 'right' });
  }
  let wy = top + 8;
  p.text(L, wy, 'AMOUNT IN WORDS', { size: 7.5, bold: true, color: MUTE, spacing: 0.8 });
  for (const s of wrap(v.words, sx - L - 40, 10, true)) { wy += 14; p.text(L, wy, s, { size: 10, bold: true, color: NAVY }); }
  if (v.pays.length) {
    wy += 22;
    p.text(L, wy, 'PAYMENTS RECEIVED', { size: 7.5, bold: true, color: MUTE, spacing: 0.8 });
    for (const x of v.pays) {
      wy += 13;
      p.text(L, wy, x.date, { size: 9 });
      p.text(L + 75, wy, x.mode, { size: 9 });
      p.text(sx - 45, wy, rs(x.amt), { size: 9, align: 'right' });
    }
  }
  y = Math.max(ty, wy) + 20;

  if (v.taxRows.length) {
    type Tax = (typeof v.taxRows)[number];
    room(16 + 20 + v.taxRows.length * 20);
    p.text(L, y + 2, 'TAX SUMMARY', { size: 7.5, bold: true, color: MUTE, spacing: 0.8 });
    y += 9;
    table<Tax>([
      { head: 'HSN', w: 90, cell: (t) => t.hsn },
      { head: 'Taxable value', w: 98, right: true, cell: (t) => num(t.taxable) },
      { head: 'CGST %', w: 55, right: true, cell: (t) => `${t.rate / 2}%` },
      { head: 'CGST', w: 75, right: true, cell: (t) => num(t.cgst) },
      { head: 'SGST %', w: 55, right: true, cell: (t) => `${t.rate / 2}%` },
      { head: 'SGST', w: 75, right: true, cell: (t) => num(t.sgst) },
      { head: 'Total tax', w: 75, right: true, cell: (t) => num(t.cgst + t.sgst) },
    ], v.taxRows);
    y += 16;
  }

  // ---- terms and signature
  const terms = wrap(company.terms, 280, 8.5);
  room(Math.max(78, 20 + terms.length * 11));
  if (terms.length) {
    p.text(L, y + 6, 'TERMS AND CONDITIONS', { size: 7.5, bold: true, color: MUTE, spacing: 0.8 });
    terms.forEach((t, i) => p.text(L, y + 19 + i * 11, t, { size: 8.5, color: MUTE }));
  }
  p.text(R, y + 6, `For ${company.name}`, { size: 9.5, bold: true, color: NAVY, align: 'right' });
  p.line(R - 150, y + 54, R, y + 54, LINE, 0.8);
  p.text(R, y + 66, 'Authorised signatory', { size: 8.5, color: MUTE, align: 'right' });

  for (let i = 0; i < p.count; i++) {
    p.goTo(i);
    p.line(L, PAGE.h - 34, R, PAGE.h - 34, LINE, 0.6);
    p.text(L, PAGE.h - 21, `Thank you for choosing ${company.name}.`, { size: 8.5, bold: true, color: NAVY });
    p.text(R, PAGE.h - 21, `Page ${i + 1} of ${p.count}`, { size: 8, color: MUTE, align: 'right' });
  }
  return p.bytes();
}
