import { describe, expect, it } from 'vitest';
import { seedState } from '../data/seed';
import { reportCells, reportPdf, type ReportTable } from './reportPdf';

const company = { ...seedState('dev-test', 'Test device').company, name: 'City Lens' };
const raw = (b: Uint8Array) => Buffer.from(b).toString('latin1');
const input = (table: ReportTable) => ({ title: 'Payments report', period: '1 Jan 2027 to 31 Jan 2027', printed: '31 Jan 2027', by: 'Meera', kpis: [{ label: 'Cash', value: '₹1,500' }], table });

describe('report PDF', () => {
  it('writes rupees with commas and leaves counts and text alone', () => {
    const t = { title: 'x', heads: ['Item', 'Sold', 'Sales', 'Margin'], money: ['Sales', 'Margin'], rows: [['9876543210', 1200, 123456, 10.5], ['b', 0, 0, -1500]] };
    expect(reportCells(t)).toEqual([['9876543210', '1200', '1,23,456', '10.50'], ['b', '0', '-', '-1,500.00']]);
  });

  it("carries the shop's own name, and repeats the table head on every page", () => {
    const rows = Array.from({ length: 100 }, (_, i): (string | number)[] => [`Day ${i}`, i + 1]);
    const s = raw(reportPdf(input({ title: 'By day', heads: ['Date', 'Total'], money: ['Total'], rows }), company));
    const pages = s.match(/\/Type \/Page /g)!.length;
    expect(pages).toBeGreaterThan(2);
    expect(s.match(/\(Date\) Tj/g)).toHaveLength(pages);
    expect(s).toContain('(City Lens) Tj');
    expect(s).toContain('(Rs. 1,500) Tj');
    for (const i of [0, 50, 99]) expect(s).toContain(`(Day ${i}) Tj`);
  });

  it('says so when there is nothing in the period', () => {
    expect(raw(reportPdf(input({ title: 'By day', heads: ['Date', 'Total'], rows: [] }), company))).toContain('(Nothing in this period.) Tj');
  });
});
