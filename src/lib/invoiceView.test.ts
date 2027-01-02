import { describe, expect, it } from 'vitest';
import { seedState } from '../data/seed';
import { invoicePdf } from './invoicePdf';
import { amountInWords, invoiceView } from './invoiceView';
import { textWidth, wrap } from './pdfPage';
import { r2 } from './format';

const s = seedState('dev-test', 'Test device');

describe('amount in words', () => {
  it('uses lakh and crore', () => {
    expect(amountInWords(0)).toBe('Rupees Zero Only');
    expect(amountInWords(1250)).toBe('Rupees One Thousand Two Hundred Fifty Only');
    expect(amountInWords(100000)).toBe('Rupees One Lakh Only');
    expect(amountInWords(12345678)).toBe('Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Only');
    expect(amountInWords(919)).toBe('Rupees Nine Hundred Nineteen Only');
  });
});

describe('bill figures', () => {
  it('every sample bill adds up to its total, line by line and tax by tax', () => {
    expect(s.invoices.length).toBeGreaterThan(20);
    for (const inv of s.invoices) {
      const v = invoiceView(inv, s.company);
      const taxable = v.sums.find((x) => x.label === 'Taxable value');
      expect(r2(v.sums.filter((x) => x !== taxable).reduce((t, x) => t + x.value, 0))).toBeCloseTo(inv.total, 1);
      expect(r2(v.taxRows.reduce((t, x) => t + x.cgst + x.sgst, 0))).toBe(inv.tax);
      for (const c of v.sums.filter((x) => x.label.startsWith('CGST'))) {
        const sgst = v.sums.find((x) => x.label === c.label.replace('CGST', 'SGST'))!;
        expect(Math.round((c.value - sgst.value) * 100)).toBeOneOf([0, 1]);
      }
      expect(r2(v.lines.reduce((t, l) => t + l.amount, 0) + inv.round)).toBeCloseTo(inv.total, 2);
    }
  });
  it('a bill without GST shows no tax, GSTIN state or HSN summary', () => {
    const inv = s.invoices.find((i) => !i.gst)!;
    expect(invoiceView(inv, s.company)).toMatchObject({ title: 'BILL', taxRows: [], state: '' });
    expect(invoiceView(s.invoices.find((i) => i.gst)!, s.company)).toMatchObject({ title: 'TAX INVOICE', state: 'Tamil Nadu (33)' });
  });
});

describe('a balance collected later', () => {
  const base = s.invoices.find((i) => !i.cancelled)!;
  const advance = { date: '2099-01-01', amt: 400, mode: 'Cash' };
  const later = (amt: number, n: number) => ({ date: '2099-01-0' + n, amt, mode: 'UPI', no: `RCP/98-99/000${n}`, by: 'Karthik' });
  it('is added to the bill, which is paid once nothing is left', () => {
    const part = { ...base, total: 1000, pays: [advance, later(250.5, 2)] };
    expect(invoiceView(part, s.company)).toMatchObject({ status: 'Part paid', paid: 650.5, balance: 349.5 });
    const full = { ...part, pays: [...part.pays, later(349.5, 3)] };
    expect(invoiceView(full, s.company)).toMatchObject({
      status: 'Paid', paid: 1000, balance: 0, total: 1000,
      pays: [{ mode: 'Cash', amt: 400 }, { date: '2\u00a0Jan\u00a02099', mode: 'UPI', amt: 250.5 }, { date: '3\u00a0Jan\u00a02099', mode: 'UPI', amt: 349.5 }],
    });
    const pdf = Array.from(invoicePdf(full, s.company, undefined), (c) => String.fromCharCode(c)).join('');
    expect(pdf).toContain('349.50');
    expect(pdf).toContain('(PAID)');
    expect(pdf).not.toContain('RCP');
  });
});

describe('bill PDF', () => {
  const text = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');
  it('is a valid file whose index points at its objects', () => {
    const out = text(invoicePdf(s.invoices[0]!, s.company, { name: 'Asha (test)', phone: '98765' }));
    const xref = Number(out.match(/startxref\n(\d+)/)![1]);
    expect(out.slice(xref, xref + 4)).toBe('xref');
    [...out.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)].forEach((m, i) => expect(out.slice(Number(m[1]))).toMatch(new RegExp(`^${i + 1} 0 obj`)));
    expect(out).toContain('Asha \\(test\\)');
  });
  it('a long bill runs on to more pages', () => {
    const inv = s.invoices[0]!;
    const long = { ...inv, lines: Array.from({ length: 60 }, () => inv.lines[0]!) };
    expect(Number(text(invoicePdf(long, s.company, undefined)).match(/\/Count (\d+)/)![1])).toBeGreaterThan(1);
  });
  it('wraps text to the width, even one long word', () => {
    for (const l of wrap(`${'W'.repeat(80)} some more words here`, 100, 9)) expect(textWidth(l, 9)).toBeLessThanOrEqual(100);
  });
});
