// Bill as a PDF, for sending on WhatsApp (PDF p.7, bill sharing). Plain A4 text layout.

import type { Company, Invoice } from '../types';
import { paid } from './billing';
import { fmtDate, inr } from './format';
import { buildPdf, tableLines, type PdfLine } from './pdf';

export function invoicePdf(inv: Invoice, company: Company, customer: { name: string; phone: string } | undefined): Uint8Array {
  const rs = (n: number) => `Rs. ${inr(n, 2)}`;
  const lines: PdfLine[] = [
    { text: company.name, size: 16, bold: true },
    ...(company.address ? [{ text: company.address, size: 9 }] : []),
    { text: [company.phone, company.email].filter(Boolean).join('   '), size: 9 },
    ...(inv.gst && company.gstin ? [{ text: `GSTIN ${company.gstin}`, size: 9 }] : []),
    { text: inv.gst ? 'TAX INVOICE' : 'BILL', size: 12, bold: true, gapBefore: 10 },
    { text: `Bill ${inv.no}    Date ${fmtDate(inv.date).replace(/ /g, ' ')}`, size: 10 },
    ...(customer ? [{ text: `To ${customer.name}, ${customer.phone}`, size: 10 }] : []),
    ...(inv.cancelled ? [{ text: `CANCELLED: ${inv.why ?? ''}`, size: 11, bold: true }] : []),
    { text: '', gapBefore: 4 },
    ...tableLines(
      inv.gst ? ['Item', 'HSN', 'Qty', 'Rate', 'Taxable', 'GST %', 'GST'] : ['Item', 'Qty', 'Rate', 'Amount'],
      inv.lines.map((l) =>
        inv.gst
          ? [l.name, l.hsn, String(l.qty), inr(l.price, 2), inr(l.taxable, 2), String(l.rate), inr(l.tax, 2)]
          : [l.name, String(l.qty), inr(l.price, 2), inr(l.taxable, 2)],
      ),
      9,
    ),
    { text: `Discount ${rs(inv.disc)}`, size: 10, gapBefore: 8 },
    ...(inv.gst ? [{ text: `Taxable ${rs(inv.taxable)}   GST ${rs(inv.tax)}`, size: 10 }] : []),
    { text: `Total ${rs(inv.total)}`, size: 12, bold: true },
    { text: `Paid ${rs(paid(inv))}   Balance ${rs(Math.max(0, inv.total - paid(inv)))}`, size: 10 },
    ...(company.terms ? [{ text: company.terms, size: 8, gapBefore: 12 }] : []),
  ];
  return buildPdf(lines);
}
