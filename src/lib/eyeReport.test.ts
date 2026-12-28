import { describe, expect, it } from 'vitest';
import { seedState } from '../data/seed';
import type { Exam } from '../types';
import { examsOf } from './domain';
import { eyeReportView } from './eyeReport';
import { eyeReportPdf } from './eyeReportPdf';

const base = seedState('dev-test', 'Test device');
const cust = base.customers.find((c) => examsOf(base, c.id).length > 1)!;
/** The sample data with one more, newest checkup for the customer. */
const withExam = (x: Partial<Exam>) => ({
  ...base,
  exams: [...base.exams, {
    id: 'new', cust: cust.id, date: '2099-01-31', by: 'Dr. Test',
    R: { sph: -1.75, cyl: -0.5, axis: 90, add: 1.5, va: '6/6' }, L: { sph: 0, cyl: 0, axis: 45, add: 0, va: '6/9' },
    pd: 63, iop: [15, 16], conds: [], advice: '', note: '', ...x,
  } as Exam],
});
const raw = (b: Uint8Array) => Buffer.from(b).toString('latin1');

describe('eye report', () => {
  it('shows the newest checkup, right eye first', () => {
    const v = eyeReportView(withExam({}), cust.id)!;
    expect(v.by).toBe('Dr. Test');
    expect(v.eyes).toEqual([
      { name: 'Right eye', sph: '-1.75', cyl: '-0.50', axis: '90°', add: '+1.50', va: '6/6' },
      { name: 'Left eye', sph: '0.00', cyl: '-', axis: '-', add: '-', va: '6/9' },
    ]);
    expect(v.measures.map((m) => m.value)).toEqual(['63 mm', '15 mmHg', '16 mmHg']);
  });

  it('lists only conditions the eye has now', () => {
    const v = eyeReportView(withExam({ conds: [{ name: 'Cataract', eye: 'Left', stage: 'Severe' }, { name: 'Dry eye', eye: 'Both', stage: 'Clear' }] }), cust.id)!;
    expect(v.conds).toEqual([{ name: 'Cataract', eye: 'Left eye', stage: 'Severe' }]);
  });

  it('leaves out what was not measured, and the staff note', () => {
    const s = withExam({ pd: '', iop: ['', 17], note: 'private words' });
    const v = eyeReportView(s, cust.id)!;
    expect(v.measures).toEqual([{ label: 'Eye pressure, left', value: '17 mmHg' }]);
    expect(JSON.stringify(v)).not.toContain('private words');
  });

  it('is null without a checkup', () => {
    expect(eyeReportView({ ...base, exams: [] }, cust.id)).toBeNull();
  });

  it('makes a one-page PDF for every sample customer', () => {
    let n = 0;
    for (const c of base.customers) {
      const v = eyeReportView(base, c.id);
      if (!v) continue;
      n++;
      const pdf = raw(eyeReportPdf(v, base.company));
      expect(pdf.startsWith('%PDF')).toBe(true);
      expect(pdf).toContain('Page 1 of 1');
      for (const e of v.eyes) expect(pdf).toContain(`(${e.sph})`);
      for (const k of v.conds) expect(pdf).toContain(`(${k.stage})`);
    }
    expect(n).toBeGreaterThan(5);
  });

  it('runs on to a second page when there is a lot to say', () => {
    const v = eyeReportView(withExam({ advice: 'Rest the eyes often. '.repeat(400) }), cust.id)!;
    expect(raw(eyeReportPdf(v, base.company))).toContain('Page 2 of');
  });
});
