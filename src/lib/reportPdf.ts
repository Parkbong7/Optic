// A report as an A4 PDF, in the same design as the bill (lib/invoicePdf.ts): shop and logo on top,
// key figures in boxes, then the table. Money is in rupees; PDF fonts have no ₹ sign.

import type { Company } from '../types';
import { inr } from './format';
import { PAGE, PdfPages, textWidth, wrap, type Jpeg, type Rgb } from './pdfPage';

const NAVY: Rgb = [10, 29, 71];
const MUTE: Rgb = [84, 98, 126];
const LINE: Rgb = [205, 215, 232];
const WASH: Rgb = [243, 246, 252];
const WHITE: Rgb = [255, 255, 255];
const L = 36;
const R = PAGE.w - 36;
const BOTTOM = PAGE.h - 44;
const PAD = 10;

export interface ReportTable {
  title: string;
  heads: string[];
  /** Numbers stand on the right; text on the left. */
  rows: (string | number)[][];
  /** Heads of the columns that hold rupees. */
  money?: string[];
  /** Rows to print in bold on a tint, such as a total. */
  strong?: number[];
  note?: string;
}

export interface ReportPdfInput {
  title: string;
  period: string;
  printed: string;
  by: string;
  kpis: { label: string; value: string; note?: string }[];
  table: ReportTable;
}

/** Table cells as printed: rupees with Indian commas, the same decimals all the way down a column. */
export function reportCells(t: ReportTable): string[][] {
  const digits = t.heads.map((_, i) => (t.rows.some((r) => typeof r[i] === 'number' && Math.round(r[i] * 100) % 100 !== 0) ? 2 : 0));
  return t.rows.map((r) =>
    r.map((v, i) => {
      if (typeof v === 'string') return v;
      if (!t.money?.includes(t.heads[i] ?? '')) return String(v);
      return v ? inr(v, digits[i]).replace('₹', '') : '-';
    }),
  );
}

export function reportPdf(v: ReportPdfInput, company: Company, logo: Jpeg | null = null): Uint8Array {
  const p = new PdfPages(logo);
  let y = 0;
  const startPage = () => {
    p.box(0, 0, PAGE.w, 9, NAVY);
    y = 32;
  };
  const room = (h: number) => {
    if (y + h <= BOTTOM) return false;
    p.addPage();
    startPage();
    p.text(L, y + 6, `${v.title}, ${v.period} (continued)`, { size: 9, bold: true, color: MUTE });
    y += 20;
    return true;
  };

  // ---- shop and report title
  startPage();
  const used = p.image(L, y, 92, 74);
  const x0 = L + (used ? used + 14 : 0);
  let ly = y + 16;
  for (const t of wrap(company.name, 290 - used, 18, true)) { p.text(x0, ly, t, { size: 18, bold: true, color: NAVY }); ly += 20; }
  ly -= 5;
  for (const t of [company.tag, company.address, [company.phone, company.email].filter(Boolean).join('  |  '), company.gstin && `GSTIN: ${company.gstin}`]) {
    for (const s of wrap(t ?? '', 290 - used, 9)) { p.text(x0, ly, s, { size: 9, color: MUTE }); ly += 12; }
  }
  p.text(R, y + 18, v.title.toUpperCase(), { size: 18, bold: true, color: NAVY, align: 'right', spacing: 0.8 });
  y = Math.max(ly, y + (used ? 78 : 44)) + 2;
  p.line(L, y, R, y, NAVY, 1.6);
  y += 12;

  // ---- period and who printed it
  p.box(L, y, R - L, 44, WASH);
  p.text(L + 11, y + 15, 'PERIOD', { size: 7.5, bold: true, color: MUTE, spacing: 0.8 });
  p.text(L + 11, y + 32, v.period, { size: 12, bold: true, color: NAVY });
  p.text(R - 11, y + 17, `Printed on ${v.printed}`, { size: 9, color: MUTE, align: 'right' });
  if (v.by) p.text(R - 11, y + 31, `by ${v.by}`, { size: 9, color: MUTE, align: 'right' });
  y += 44 + 10;

  // ---- key figures
  const perRow = v.kpis.length <= 5 ? v.kpis.length : 4;
  for (let i = 0; i < v.kpis.length; i += perRow) {
    const gap = 8;
    const w = (R - L - gap * (perRow - 1)) / perRow;
    room(54);
    v.kpis.slice(i, i + perRow).forEach((k, n) => {
      const x = L + n * (w + gap);
      let size = 13;
      while (size > 7 && textWidth(k.value, size, true) > w - 18) size -= 0.5;
      p.frame(x, y, w, 54, LINE);
      p.text(x + 9, y + 15, wrap(k.label, w - 18, 8.5)[0] ?? '', { size: 8.5, color: MUTE });
      p.text(x + 9, y + 32, k.value, { size, bold: true, color: NAVY });
      if (k.note) p.text(x + 9, y + 46, wrap(k.note, w - 18, 7.5)[0] ?? '', { size: 7.5, color: MUTE });
    });
    y += 54 + 8;
  }
  y += 12;

  // ---- table: the head is repeated when the rows run on to another page
  const { heads, rows, money, strong = [], note } = v.table;
  const cells = reportCells(v.table);
  const right = heads.map((_, i) => rows.length > 0 && rows.every((r) => typeof r[i] === 'number'));
  const longestWord = (h: string, size: number) => Math.max(...h.split(' ').map((s) => textWidth(s, size, true)));
  // Number columns never wrap, so the letters get smaller until they fit beside at least 70 points of each text column.
  let size = 9;
  let ws: number[] = [];
  const total = () => ws.reduce((t, w) => t + w, 0);
  for (; size >= 5.5; size -= 0.5) {
    const width = (i: number) => Math.max(longestWord(heads[i]!, size), ...cells.map((c, n) => textWidth(c[i] ?? '', size, strong.includes(n)))) + PAD;
    ws = heads.map((_, i) => (right[i] ? width(i) : Math.min(width(i), 240)));
    const over = total() - (R - L);
    if (over <= 0) break;
    const give = ws.map((w, i) => (right[i] ? 0 : Math.max(0, w - 70)));
    const all = give.reduce((t, g) => t + g, 0);
    if (all >= over) { ws = ws.map((w, i) => w - (over * give[i]!) / all); break; }
  }
  const spare = Math.max(0, R - L - total()) / heads.length;
  ws = ws.map((w) => w + spare);
  const xs = ws.map((_, i) => L + ws.slice(0, i).reduce((t, w) => t + w, 0));
  const put = (i: number, at: number, s: string, st: object) => p.text(right[i] ? xs[i]! + ws[i]! - PAD / 2 : xs[i]! + PAD / 2, at, s, { size, align: right[i] ? 'right' : 'left', ...st });
  const headLines = heads.map((h, i) => wrap(h, ws[i]! - PAD + 0.1, size, true));
  const headH = Math.max(...headLines.map((h) => h.length)) * 11 + 9;
  const head = () => {
    p.box(L, y, R - L, headH, NAVY);
    headLines.forEach((h, i) => h.forEach((s, k) => put(i, y + 13 + k * 11, s, { bold: true, color: WHITE })));
    y += headH;
  };

  room(headH + 50);
  p.text(L, y, v.table.title.toUpperCase(), { size: 7.5, bold: true, color: MUTE, spacing: 0.8 });
  if (money?.length) p.text(R, y, 'Amounts in rupees', { size: 7.5, color: MUTE, align: 'right' });
  y += 7;
  if (rows.length) {
    head();
    cells.forEach((r, n) => {
      const bold = strong.includes(n);
      const lines = r.map((c, i) => (right[i] ? [c] : wrap(c, ws[i]! - PAD + 0.1, size, bold)));
      const h = Math.max(1, ...lines.map((c) => c.length)) * 11 + 9;
      if (room(h)) head();
      if (bold) p.box(L, y, R - L, h, WASH);
      lines.forEach((c, i) => c.forEach((s, k) => put(i, y + 13 + k * 11, s, bold ? { bold, color: NAVY } : {})));
      y += h;
      p.line(L, y, R, y, LINE, 0.6);
    });
  } else {
    p.box(L, y, R - L, 36, WASH);
    p.text(PAGE.w / 2, y + 22, 'Nothing in this period.', { size: 10, color: MUTE, align: 'center' });
    y += 36;
  }
  if (note) {
    y += 8;
    for (const s of wrap(note, R - L, 8.5)) { room(12); p.text(L, y + 8, s, { size: 8.5, color: MUTE }); y += 12; }
  }

  for (let i = 0; i < p.count; i++) {
    p.goTo(i);
    p.line(L, PAGE.h - 34, R, PAGE.h - 34, LINE, 0.6);
    p.text(L, PAGE.h - 21, company.name, { size: 8.5, bold: true, color: NAVY });
    p.text(R, PAGE.h - 21, `Page ${i + 1} of ${p.count}`, { size: 8, color: MUTE, align: 'right' });
  }
  return p.bytes();
}
