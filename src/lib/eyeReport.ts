// The figures of a customer's eye report, ready to show. Used by the screen, the print and the PDF.
// The staff's own note on the checkup is left out on purpose: this paper goes to the customer.

import type { DbState, EyeSide, Stage } from '../types';
import { findCustomer, latestExam, nextDue } from './domain';
import { fmtDate, pw, today } from './format';

export interface EyeRow { name: string; sph: string; cyl: string; axis: string; add: string; va: string }

export interface EyeReportView {
  customer: { name: string; phone: string; city: string; age: string };
  date: string;
  by: string;
  next: string;
  eyes: EyeRow[];
  /** Pupil distance and eye pressure; only what was measured. */
  measures: { label: string; value: string }[];
  conds: { name: string; eye: string; stage: Stage }[];
  advice: string;
  fileName: string;
}

const SIDE: Record<EyeSide, string> = { Both: 'Both eyes', Right: 'Right eye', Left: 'Left eye' };

/** The report of the last checkup, or null when the customer has none. */
export function eyeReportView(s: DbState, custId: string, now = today()): EyeReportView | null {
  const c = findCustomer(s, custId);
  const e = latestExam(s, custId);
  if (!c || !e) return null;
  const measures: EyeReportView['measures'] = [];
  if (e.pd !== '') measures.push({ label: 'Pupil distance', value: `${e.pd} mm` });
  if (e.iop[0] !== '') measures.push({ label: 'Eye pressure, right', value: `${e.iop[0]} mmHg` });
  if (e.iop[1] !== '') measures.push({ label: 'Eye pressure, left', value: `${e.iop[1]} mmHg` });
  return {
    customer: { name: c.name, phone: c.phone, city: c.city, age: c.born ? String(Number(now.slice(0, 4)) - c.born) : '' },
    date: fmtDate(e.date),
    by: e.by,
    next: fmtDate(nextDue(s, custId)),
    eyes: ([['Right eye', e.R], ['Left eye', e.L]] as const).map(([name, x]) => ({
      name,
      sph: pw(x.sph),
      cyl: x.cyl ? pw(x.cyl) : '-',
      axis: x.cyl ? `${x.axis}°` : '-',
      add: x.add ? pw(x.add) : '-',
      va: x.va || '-',
    })),
    measures,
    conds: e.conds.filter((k) => k.stage !== 'Clear').map((k) => ({ name: k.name, eye: SIDE[k.eye], stage: k.stage })),
    advice: e.advice.trim(),
    fileName: `Eye-report-${c.name.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '')}-${e.date}.pdf`,
  };
}

export const POWER_HELP = 'SPH, CYL and Axis are the power for distance. ADD is the extra power for reading.';
