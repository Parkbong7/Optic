// A balance receipt: money paid later on a bill, with its own number and date. Same look as the
// bill (InvoiceDocument.tsx): a full A4 page or a narrow thermal slip.

import type { ReactNode } from 'react';
import { inr } from '../lib/format';
import type { ReceiptView } from '../lib/invoiceView';
import type { Company } from '../types';

const money = (n: number) => inr(n, 2);

const Label = ({ children }: { children: ReactNode }) => (
  <p className="text-[10.5px] font-bold tracking-[0.12em] text-mute uppercase">{children}</p>
);

export function ReceiptA4({ v, company }: { v: ReceiptView; company: Company }) {
  const fact = (k: string, t: string) => t && (
    <div className="flex justify-between gap-4"><dt className="text-mute">{k}</dt><dd className="text-right font-semibold">{t}</dd></div>
  );
  const sum = (k: string, n: number, cls = '') => (
    <p className={`flex justify-between px-3 py-0.5 ${cls}`}><span className="text-mute">{k}</span><span>{money(n)}</span></p>
  );
  return (
    <article className="invoice relative overflow-hidden bg-white text-[13px] leading-snug text-ink">
      <div className="h-2.5 bg-navy" />
      {v.cancelled && (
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
            </div>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[25px] leading-tight font-extrabold tracking-wide text-navy">RECEIPT</p>
            <p className="text-[12px] text-mute">Balance payment</p>
            <p className={`mt-3 inline-block rounded border-2 px-3 py-0.5 text-[14px] font-extrabold tracking-widest uppercase ${v.after > 0 ? 'border-warn text-warn' : 'border-ok text-ok'}`}>
              {v.after > 0 ? 'Part paid' : 'Fully paid'}
            </p>
          </div>
        </header>

        <section className="mt-4 grid grid-cols-2 gap-3">
          <div className="rounded-lg bg-wash p-3.5">
            <Label>Received from</Label>
            <p className="mt-1 text-[16px] font-bold text-navy">{v.customer.name}</p>
            {v.customer.phone && <p className="text-mute">{v.customer.phone}</p>}
            {v.customer.city && <p className="text-mute">{v.customer.city}</p>}
          </div>
          <dl className="grid content-start gap-1 rounded-lg bg-wash p-3.5">
            {fact('Receipt no.', v.no)}
            {fact('Date', v.date)}
            {fact(v.bill.gst ? 'Against invoice' : 'Against bill', v.bill.no)}
            {fact('Bill date', v.bill.date)}
            {fact('Received by', v.by)}
          </dl>
        </section>

        <section className="num keep mt-5 grid grid-cols-[1fr_290px] gap-8">
          <div>
            <Label>Amount in words</Label>
            <p className="mt-0.5 font-bold text-navy">{v.words}</p>
            <p className="mt-4"><span className="text-mute">Paid by </span><span className="font-semibold">{v.mode}</span></p>
          </div>
          <div>
            {sum('Bill total', v.bill.total)}
            {sum('Balance before this payment', v.before)}
            <p className="mt-1.5 flex items-center justify-between rounded-md bg-navy px-3 py-2 text-white"><span className="font-bold tracking-wide">AMOUNT RECEIVED</span><span className="text-[19px] font-extrabold">{money(v.amt)}</span></p>
            {v.after > 0 ? sum('Balance still due', v.after, 'mt-1.5 text-[15px] font-bold text-bad') : <p className="mt-1.5 px-3 font-bold text-ok">Bill fully paid</p>}
          </div>
        </section>

        <section className="keep mt-10 flex justify-end">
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
export function ReceiptSlip({ v, company }: { v: ReceiptView; company: Company }) {
  const row = (k: string, t: string, cls = '') => <p key={k} className={`flex justify-between gap-2 ${cls}`}><span>{k}</span><span className="text-right">{t}</span></p>;
  const rule = <div className="my-1.5 border-t border-dashed border-black" />;
  return (
    <article className="invoice num bg-white p-2 text-[12px] leading-snug text-black">
      <div className="text-center">
        {company.logo && <img src={company.logo} alt="" className="mx-auto mb-1 h-16 object-contain grayscale" />}
        <p className="text-[17px] leading-tight font-extrabold">{company.name}</p>
        <p className="whitespace-pre-line">{company.address}</p>
        <p>{company.phone}</p>
        <p className="mt-1.5 border-y border-black py-0.5 font-extrabold tracking-widest">RECEIPT</p>
      </div>
      <div className="mt-1.5">
        {row('No.', v.no, 'font-bold')}
        {row('Date', v.date)}
        {row('Customer', v.customer.name)}
        {v.customer.phone && row('Phone', v.customer.phone)}
        {row(v.bill.gst ? 'Invoice' : 'Bill', `${v.bill.no} (${v.bill.date})`)}
        {v.cancelled && <p className="mt-1 text-center font-extrabold">BILL CANCELLED</p>}
      </div>
      {rule}
      {row('Bill total', money(v.bill.total))}
      {row('Balance before', money(v.before))}
      <div className="my-1 border-y-2 border-black py-1">{row(`PAID (${v.mode})`, money(v.amt), 'text-[16px] font-extrabold')}</div>
      {v.after > 0 ? row('BALANCE DUE', money(v.after), 'text-[14px] font-extrabold') : row('Status', 'FULLY PAID', 'font-bold')}
      {rule}
      <p className="text-center font-bold">Thank you. Visit again.</p>
    </article>
  );
}
