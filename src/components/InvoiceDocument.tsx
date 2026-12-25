// The bill the customer sees: a full A4 page, or a narrow receipt for a thermal printer.
// The PDF (lib/invoicePdf.ts) follows the same design; change both together.

import type { ReactNode } from 'react';
import type { InvoiceStatus } from '../lib/billing';
import { inr } from '../lib/format';
import type { InvoiceView } from '../lib/invoiceView';
import type { Company } from '../types';

const STAMP: Record<InvoiceStatus, string> = {
  Paid: 'border-ok text-ok',
  'Part paid': 'border-warn text-warn',
  Unpaid: 'border-bad text-bad',
  Cancelled: 'border-bad text-bad',
};
const num = (n: number) => inr(n, 2).replace('₹', '');
const money = (n: number) => inr(n, 2);

const Label = ({ children }: { children: ReactNode }) => (
  <p className="text-[10.5px] font-bold tracking-[0.12em] text-mute uppercase">{children}</p>
);

export function InvoiceA4({ v, company }: { v: InvoiceView; company: Company }) {
  const th = 'px-2 py-2 font-semibold whitespace-nowrap';
  const td = 'px-2 py-2 align-top';
  const fact = (k: string, t: string) => t && (
    <div className="flex justify-between gap-4"><dt className="text-mute">{k}</dt><dd className="text-right font-semibold">{t}</dd></div>
  );
  return (
    <article className="invoice relative overflow-hidden bg-white text-[13px] leading-snug text-ink">
      <div className="h-2.5 bg-navy" />
      {v.status === 'Cancelled' && (
        <p aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 grid -rotate-30 place-items-center text-[96px] font-extrabold tracking-widest text-bad/12">CANCELLED</p>
      )}
      <div className="px-7 pt-6 pb-5">
        <header className="flex items-start justify-between gap-6 border-b-2 border-navy pb-4">
          <div className="flex min-w-0 items-start gap-4">
            {company.logo && <img src={company.logo} alt="" className="h-[100px] max-w-[130px] shrink-0 object-contain" />}
            <div className="min-w-0">
              <p className="text-[25px] leading-tight font-extrabold tracking-tight text-navy">{company.name}</p>
              {company.tag && <p className="text-mute">{company.tag}</p>}
              <p className="mt-1.5 max-w-[42ch] whitespace-pre-line text-mute">{company.address}</p>
              <p className="text-mute">{[company.phone, company.email].filter(Boolean).join('  |  ')}</p>
              {v.gst && company.gstin && <p className="mt-0.5 font-bold text-navy">GSTIN: {company.gstin}</p>}
            </div>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[25px] leading-tight font-extrabold tracking-wide text-navy">{v.title}</p>
            <p className="text-[12px] text-mute">{v.gst ? 'Original for recipient' : 'Customer copy'}</p>
            <p className={`mt-3 inline-block rounded border-2 px-3 py-0.5 text-[14px] font-extrabold tracking-widest uppercase ${STAMP[v.status]}`}>{v.status}</p>
          </div>
        </header>

        <section className="mt-4 grid grid-cols-2 gap-3">
          <div className="rounded-lg bg-wash p-3.5">
            <Label>Bill to</Label>
            <p className="mt-1 text-[16px] font-bold text-navy">{v.customer.name}</p>
            {v.customer.phone && <p className="text-mute">{v.customer.phone}</p>}
            {v.customer.city && <p className="text-mute">{v.customer.city}</p>}
          </div>
          <dl className="grid content-start gap-1 rounded-lg bg-wash p-3.5">
            {fact(v.gst ? 'Invoice no.' : 'Bill no.', v.no)}
            {fact('Date', v.date)}
            {fact('Expected delivery', v.delivery)}
            {fact('Place of supply', v.state)}
            {fact('Billed by', v.billedBy)}
          </dl>
        </section>
        {v.why && <p className="mt-3 font-semibold text-bad">Cancelled: {v.why}</p>}

        <table className="num mt-4 w-full border-collapse">
          <thead>
            <tr className="bg-navy text-left text-[12px] text-white">
              <th className={th}>#</th>
              <th className={`${th} w-full`}>Item</th>
              {v.gst && <th className={th}>HSN</th>}
              <th className={`${th} text-right`}>Qty</th>
              <th className={`${th} text-right`}>Rate</th>
              {v.hasDiscount && <th className={`${th} text-right`}>Discount</th>}
              {v.gst && <><th className={`${th} text-right`}>Taxable</th><th className={`${th} text-right`}>GST %</th><th className={`${th} text-right`}>GST</th></>}
              <th className={`${th} text-right`}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {v.lines.map((l, i) => (
              <tr key={i} className="border-b border-line">
                <td className={`${td} text-mute`}>{i + 1}</td>
                <td className={td}><span className="font-semibold">{l.name}</span>{l.sku && <span className="block text-[11px] text-mute">{l.sku}</span>}</td>
                {v.gst && <td className={td}>{l.hsn}</td>}
                <td className={`${td} text-right`}>{l.qty}</td>
                <td className={`${td} text-right`}>{num(l.price)}</td>
                {v.hasDiscount && <td className={`${td} text-right`}>{num(l.disc)}</td>}
                {v.gst && <><td className={`${td} text-right`}>{num(l.taxable)}</td><td className={`${td} text-right`}>{l.rate}%</td><td className={`${td} text-right`}>{num(l.tax)}</td></>}
                <td className={`${td} text-right font-semibold`}>{num(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <section className="keep mt-4 grid grid-cols-[1fr_290px] gap-8">
          <div>
            <Label>Amount in words</Label>
            <p className="mt-0.5 font-bold text-navy">{v.words}</p>
            {v.pays.length > 0 && (
              <div className="mt-4 max-w-[330px]">
                <Label>Payments received</Label>
                {v.pays.map((p, i) => (
                  <p key={i} className="num mt-1 grid grid-cols-[1fr_1fr_1fr] gap-2"><span>{p.date}</span><span>{p.mode}</span><span className="text-right">{money(p.amt)}</span></p>
                ))}
              </div>
            )}
          </div>
          <div className="num">
            {v.sums.map((r) => (
              <p key={r.label} className="flex justify-between px-3 py-0.5"><span className="text-mute">{r.label}</span><span>{money(r.value)}</span></p>
            ))}
            <p className="mt-1.5 flex items-center justify-between rounded-md bg-navy px-3 py-2 text-white"><span className="font-bold tracking-wide">GRAND TOTAL</span><span className="text-[19px] font-extrabold">{money(v.total)}</span></p>
            <p className="mt-1.5 flex justify-between px-3 py-0.5"><span className="text-mute">Paid</span><span>{money(v.paid)}</span></p>
            {v.balance > 0 && <p className="flex justify-between px-3 py-0.5 text-[15px] font-bold text-bad"><span>Balance due</span><span>{money(v.balance)}</span></p>}
          </div>
        </section>

        {v.taxRows.length > 0 && (
          <section className="keep mt-5">
            <Label>Tax summary</Label>
            <table className="num mt-1 w-full border-collapse text-[12px]">
              <thead>
                <tr className="border-y border-navy bg-wash text-right text-navy">
                  <th className="px-2 py-1.5 text-left">HSN</th><th className="px-2">Taxable value</th><th className="px-2">CGST %</th><th className="px-2">CGST</th><th className="px-2">SGST %</th><th className="px-2">SGST</th><th className="px-2">Total tax</th>
                </tr>
              </thead>
              <tbody>
                {v.taxRows.map((t) => (
                  <tr key={`${t.hsn}-${t.rate}`} className="border-b border-line text-right">
                    <td className="px-2 py-1 text-left">{t.hsn}</td><td className="px-2">{num(t.taxable)}</td><td className="px-2">{t.rate / 2}%</td><td className="px-2">{num(t.cgst)}</td><td className="px-2">{t.rate / 2}%</td><td className="px-2">{num(t.sgst)}</td><td className="px-2">{num(t.cgst + t.sgst)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <section className="keep mt-6 flex justify-between gap-8">
          <div className="max-w-[48ch] text-[12px]">
            {company.terms && <><Label>Terms and conditions</Label><p className="mt-0.5 whitespace-pre-line text-mute">{company.terms}</p></>}
          </div>
          <div className="min-w-[200px] text-right">
            <p className="font-bold text-navy">For {company.name}</p>
            <p className="mt-12 border-t border-line pt-1 text-[12px] text-mute">Authorised signatory</p>
          </div>
        </section>
        <p className="mt-5 border-t border-line pt-2.5 text-center font-semibold text-navy">Thank you for choosing {company.name}.</p>
      </div>
    </article>
  );
}

/** Black only: thermal printers have no colour or grey. */
export function InvoiceReceipt({ v, company }: { v: InvoiceView; company: Company }) {
  const row = (k: string, t: string, cls = '') => <p key={k} className={`flex justify-between gap-2 ${cls}`}><span>{k}</span><span className="text-right">{t}</span></p>;
  const rule = <div className="my-1.5 border-t border-dashed border-black" />;
  return (
    <article className="invoice num bg-white p-2 text-[12px] leading-snug text-black">
      <div className="text-center">
        {company.logo && <img src={company.logo} alt="" className="mx-auto mb-1 h-16 object-contain grayscale" />}
        <p className="text-[17px] leading-tight font-extrabold">{company.name}</p>
        <p className="whitespace-pre-line">{company.address}</p>
        <p>{company.phone}</p>
        {v.gst && company.gstin && <p className="font-semibold">GSTIN: {company.gstin}</p>}
        <p className="mt-1.5 border-y border-black py-0.5 font-extrabold tracking-widest">{v.title}</p>
      </div>
      <div className="mt-1.5">
        {row('No.', v.no, 'font-bold')}
        {row('Date', v.date)}
        {row('Customer', v.customer.name)}
        {v.customer.phone && row('Phone', v.customer.phone)}
        {v.delivery && row('Expected delivery', v.delivery)}
        {v.status === 'Cancelled' && <p className="mt-1 text-center font-extrabold">CANCELLED{v.why && `: ${v.why}`}</p>}
      </div>
      {rule}
      {v.lines.map((l, i) => (
        <div key={i} className="mb-1">
          <p className="font-semibold">{l.name}</p>
          <p className="flex justify-between gap-2"><span>{l.qty} x {num(l.price)}{v.gst && ` + GST ${l.rate}%`}</span><span>{num(v.gst ? l.amount : l.qty * l.price)}</span></p>
          {v.gst && l.disc > 0 && <p>Less discount {num(l.disc)}</p>}
        </div>
      ))}
      {rule}
      {v.sums.map((r) => row(r.label, money(r.value)))}
      <div className="my-1 border-y-2 border-black py-1">{row('TOTAL', money(v.total), 'text-[16px] font-extrabold')}</div>
      {v.pays.map((p, i) => <div key={i}>{row(`${p.date} ${p.mode}`, money(p.amt))}</div>)}
      {v.balance > 0 ? row('BALANCE DUE', money(v.balance), 'text-[14px] font-extrabold') : v.status === 'Paid' && row('Status', 'PAID', 'font-bold')}
      {rule}
      <div className="text-center">
        {company.terms && <p className="whitespace-pre-line text-[11px]">{company.terms}</p>}
        <p className="mt-1.5 font-bold">Thank you. Visit again.</p>
      </div>
    </article>
  );
}
