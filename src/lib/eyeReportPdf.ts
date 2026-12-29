// The eye report as an A4 PDF. Same design and figures as the printed report
// (components/EyeReportDocument.tsx); change both together.

import type { Company } from '../types';
import { POWER_HELP, type EyeReportView } from './eyeReport';
import { PAGE, PdfPages, wrap, type Jpeg, type Rgb } from './pdfPage';

const NAVY: Rgb = [10, 29, 71];
const MUTE: Rgb = [84, 98, 126];
const LINE: Rgb = [205, 215, 232];
const WASH: Rgb = [243, 246, 252];
const WHITE: Rgb = [255, 255, 255];
const STAGE: Record<string, Rgb> = { Moderate: [143, 82, 0], Severe: [180, 35, 24] };
const L = 36;
const R = PAGE.w - 36;
const BOTTOM = PAGE.h - 44;

export function eyeReportPdf(v: EyeReportView, company: Company, logo: Jpeg | null = null): Uint8Array {
  const p = new PdfPages(logo);
  let y = 0;
  const startPage = () => {
    p.box(0, 0, PAGE.w, 9, NAVY);
    y = 32;
  };
  const room = (h: number) => {
    if (y + h <= BOTTOM) return;
    p.addPage();
    startPage();
    p.text(L, y + 6, `Eye report, ${v.customer.name} (continued)`, { size: 9, bold: true, color: MUTE });
    y += 24;
  };
  const label = (t: string) => {
    p.text(L, y, t.toUpperCase(), { size: 8, bold: true, color: MUTE, spacing: 0.8 });
    y += 8;
  };

  // ---- shop and title
  startPage();
  const used = p.image(L, y, 92, 74);
  const x0 = L + (used ? used + 14 : 0);
  let ly = y + 16;
  for (const t of wrap(company.name, 330 - used, 18, true)) { p.text(x0, ly, t, { size: 18, bold: true, color: NAVY }); ly += 20; }
  ly -= 5;
  for (const t of [company.tag, company.address, [company.phone, company.email].filter(Boolean).join('  |  ')]) {
    for (const s of wrap(t, 320 - used, 9)) { p.text(x0, ly, s, { size: 9, color: MUTE }); ly += 12; }
  }
  p.text(R, y + 18, 'EYE REPORT', { size: 20, bold: true, color: NAVY, align: 'right', spacing: 1 });
  p.text(R, y + 34, 'Customer copy', { size: 8.5, color: MUTE, align: 'right' });
  y = Math.max(ly, y + 78) + 2;
  p.line(L, y, R, y, NAVY, 1.6);
  y += 12;

  // ---- customer and checkup
  const facts = ([['Checkup date', v.date], ['Checked by', v.by], ['Next checkup', v.next]] as const).filter(([, t]) => t);
  const mid = 318;
  const names = wrap(v.customer.name, mid - L - 30, 12, true);
  const lines = [v.customer.age && `Age ${v.customer.age}`, v.customer.phone, v.customer.city].filter(Boolean);
  const h = Math.max(facts.length * 14 + 14, 30 + names.length * 15 + lines.length * 12);
  p.box(L, y, mid - L - 8, h, WASH);
  p.box(mid, y, R - mid, h, WASH);
  p.text(L + 11, y + 15, 'CUSTOMER', { size: 7.5, bold: true, color: MUTE, spacing: 0.8 });
  names.forEach((n, i) => p.text(L + 11, y + 31 + i * 15, n, { size: 12, bold: true, color: NAVY }));
  lines.forEach((t, i) => p.text(L + 11, y + 31 + names.length * 15 + i * 12, t, { size: 9, color: MUTE }));
  facts.forEach(([k, t], i) => {
    p.text(mid + 11, y + 17 + i * 14, k, { size: 9, color: MUTE });
    p.text(R - 11, y + 17 + i * 14, wrap(t, 150, 9, true)[0] ?? '', { size: 9, bold: true, align: 'right' });
  });
  y += h + 26;

  // ---- power of both eyes
  label('Current eye power');
  const heads = ['Eye', 'SPH', 'CYL', 'Axis', 'ADD', 'Vision'];
  const first = 123;
  const w = (R - L - first) / 5;
  const row = (cells: string[], at: number, st: object) =>
    cells.forEach((t, i) => p.text(i ? L + first + w * (i - 0.5) : L + 10, at, t, { ...st, align: i ? 'center' : 'left', bold: true }));
  p.box(L, y, R - L, 22, NAVY);
  row(heads, y + 14.5, { size: 9.5, color: WHITE });
  y += 22;
  for (const e of v.eyes) {
    row([e.name, e.sph, e.cyl, e.axis, e.add, e.va], y + 21, { size: 13, color: NAVY });
    y += 33;
    p.line(L, y, R, y, LINE, 0.6);
  }
  y += 13;
  p.text(L, y, POWER_HELP, { size: 8.5, color: MUTE });
  y += 16;

  if (v.measures.length) {
    const gap = 10;
    const bw = (R - L - gap * 2) / 3;
    v.measures.forEach((m, i) => {
      const x = L + i * (bw + gap);
      p.box(x, y, bw, 42, WASH);
      p.text(x + 11, y + 16, m.label, { size: 9, color: MUTE });
      p.text(x + 11, y + 33, m.value, { size: 12.5, bold: true, color: NAVY });
    });
    y += 42;
  }
  y += 26;

  // ---- eye conditions
  room(60);
  label('Current eye conditions');
  if (v.conds.length) {
    const cols = [L + 10, L + 290, L + 410];
    p.box(L, y, R - L, 20, NAVY);
    ['Condition', 'Eye', 'Stage'].forEach((t, i) => p.text(cols[i]!, y + 13.5, t, { size: 9, bold: true, color: WHITE }));
    y += 20;
    for (const c of v.conds) {
      const name = wrap(c.name, 265, 10.5, true);
      const rh = name.length * 13 + 11;
      room(rh);
      name.forEach((t, i) => p.text(cols[0]!, y + 15.5 + i * 13, t, { size: 10.5, bold: true }));
      p.text(cols[1]!, y + 15.5, c.eye, { size: 10.5 });
      p.text(cols[2]!, y + 15.5, c.stage, { size: 10.5, bold: true, color: STAGE[c.stage] });
      y += rh;
      p.line(L, y, R, y, LINE, 0.6);
    }
    y += 26;
  } else {
    p.text(L, y + 9, 'No eye condition found at this checkup.', { size: 10.5, bold: true });
    y += 35;
  }

  if (v.advice) {
    const advice = wrap(v.advice, R - L, 10.5);
    room(24);
    label('Advice');
    for (const t of advice) { room(14); p.text(L, y + 8, t, { size: 10.5 }); y += 14; }
    y += 20;
  }

  // ---- signature
  room(74);
  p.text(R, y + 6, `For ${company.name}`, { size: 9.5, bold: true, color: NAVY, align: 'right' });
  p.line(R - 150, y + 54, R, y + 54, LINE, 0.8);
  p.text(R, y + 66, 'Signature', { size: 8.5, color: MUTE, align: 'right' });

  for (let i = 0; i < p.count; i++) {
    p.goTo(i);
    p.line(L, PAGE.h - 34, R, PAGE.h - 34, LINE, 0.6);
    p.text(L, PAGE.h - 21, `Thank you for choosing ${company.name}.`, { size: 8.5, bold: true, color: NAVY });
    p.text(R, PAGE.h - 21, `Page ${i + 1} of ${p.count}`, { size: 8, color: MUTE, align: 'right' });
  }
  return p.bytes();
}
