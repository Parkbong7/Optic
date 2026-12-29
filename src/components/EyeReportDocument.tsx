// The eye report the customer takes home: a full A4 page, or a narrow slip for a thermal printer.
// The PDF (lib/eyeReportPdf.ts) follows the same design; change both together.

import type { ReactNode } from 'react';
import { POWER_HELP, type EyeReportView } from '../lib/eyeReport';
import type { Company } from '../types';

const STAGE: Record<string, string> = { Moderate: 'text-warn', Severe: 'text-bad' };

const Label = ({ children }: { children: ReactNode }) => (
  <p className="text-[10.5px] font-bold tracking-[0.12em] text-mute uppercase">{children}</p>
);

export function EyeReportA4({ v, company }: { v: EyeReportView; company: Company }) {
  const fact = (k: string, t: string) => t && (
    <div className="flex justify-between gap-4"><dt className="text-mute">{k}</dt><dd className="text-right font-semibold">{t}</dd></div>
  );
  return (
    <article className="invoice relative overflow-hidden bg-white text-[13px] leading-snug text-ink">
      <div className="h-2.5 bg-navy" />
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
            <p className="text-[25px] leading-tight font-extrabold tracking-wide text-navy">EYE REPORT</p>
            <p className="text-[12px] text-mute">Customer copy</p>
          </div>
        </header>

        <section className="mt-4 grid grid-cols-2 gap-3">
          <div className="rounded-lg bg-wash p-3.5">
            <Label>Customer</Label>
            <p className="mt-1 text-[16px] font-bold text-navy">{v.customer.name}</p>
            {v.customer.age && <p className="text-mute">Age {v.customer.age}</p>}
            {v.customer.phone && <p className="text-mute">{v.customer.phone}</p>}
            {v.customer.city && <p className="text-mute">{v.customer.city}</p>}
          </div>
          <dl className="grid content-start gap-1 rounded-lg bg-wash p-3.5">
            {fact('Checkup date', v.date)}
            {fact('Checked by', v.by)}
            {fact('Next checkup', v.next)}
          </dl>
        </section>

        <section className="keep mt-6">
          <Label>Current eye power</Label>
          <table className="num mt-1.5 w-full table-fixed border-collapse text-center">
            <thead>
              <tr className="bg-navy text-white">
                <th className="w-[24%] px-3 py-2 text-left font-semibold">Eye</th>
                {['SPH', 'CYL', 'Axis', 'ADD', 'Vision'].map((h) => <th key={h} className="px-2 py-2 font-semibold">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {v.eyes.map((e) => (
                <tr key={e.name} className="border-b border-line text-[18px] font-bold text-navy">
                  <td className="px-3 py-3 text-left text-[15px]">{e.name}</td>
                  {[e.sph, e.cyl, e.axis, e.add, e.va].map((t, i) => <td key={i} className="px-2 py-3">{t}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[12px] text-mute">{POWER_HELP}</p>
          {v.measures.length > 0 && (
            <dl className="num mt-3 grid grid-cols-3 gap-3">
              {v.measures.map((m) => (
                <div key={m.label} className="rounded-lg bg-wash px-3.5 py-2.5">
                  <dt className="text-mute">{m.label}</dt>
                  <dd className="text-[17px] font-bold text-navy">{m.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <section className="mt-6">
          <Label>Current eye conditions</Label>
          {v.conds.length ? (
            <table className="mt-1.5 w-full border-collapse text-left text-[14px]">
              <thead>
                <tr className="bg-navy text-[13px] text-white">
                  {['Condition', 'Eye', 'Stage'].map((h) => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {v.conds.map((c) => (
                  <tr key={c.name + c.eye} className="border-b border-line">
                    <td className="px-3 py-2 font-bold">{c.name}</td>
                    <td className="px-3 py-2">{c.eye}</td>
                    <td className={`px-3 py-2 font-bold ${STAGE[c.stage] ?? ''}`}>{c.stage}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="mt-1.5 text-[14px] font-semibold">No eye condition found at this checkup.</p>
          )}
        </section>

        {v.advice && (
          <section className="keep mt-6">
            <Label>Advice</Label>
            <p className="mt-1 text-[14px] whitespace-pre-line">{v.advice}</p>
          </section>
        )}

        <section className="keep mt-8 flex justify-end">
          <div className="min-w-[200px] text-right">
            <p className="font-bold text-navy">For {company.name}</p>
            <p className="mt-12 border-t border-line pt-1 text-[12px] text-mute">Signature</p>
          </div>
        </section>
        <p className="mt-5 border-t border-line pt-2.5 text-center font-semibold text-navy">Thank you for choosing {company.name}.</p>
      </div>
    </article>
  );
}

/** Black only: thermal printers have no colour or grey. */
export function EyeReportSlip({ v, company }: { v: EyeReportView; company: Company }) {
  const [right, left] = v.eyes;
  const row = (k: string, t: string, cls = '') => t && <p key={k} className={`flex justify-between gap-2 ${cls}`}><span>{k}</span><span className="text-right">{t}</span></p>;
  const rule = <div className="my-1.5 border-t border-dashed border-black" />;
  return (
    <article className="invoice num bg-white p-2 text-[12px] leading-snug text-black">
      <div className="text-center">
        {company.logo && <img src={company.logo} alt="" className="mx-auto mb-1 h-16 object-contain grayscale" />}
        <p className="text-[17px] leading-tight font-extrabold">{company.name}</p>
        <p className="whitespace-pre-line">{company.address}</p>
        <p>{company.phone}</p>
        <p className="mt-1.5 border-y border-black py-0.5 font-extrabold tracking-widest">EYE REPORT</p>
      </div>
      <div className="mt-1.5">
        {row('Customer', v.customer.name, 'font-bold')}
        {row('Age', v.customer.age)}
        {row('Phone', v.customer.phone)}
        {row('Checkup', v.date)}
        {row('Checked by', v.by)}
      </div>
      {rule}
      <table className="w-full border-collapse text-right">
        <thead>
          <tr className="border-b border-black"><th className="py-0.5 text-left">Power</th><th>Right</th><th>Left</th></tr>
        </thead>
        <tbody className="text-[13px] font-bold">
          {([['SPH', 'sph'], ['CYL', 'cyl'], ['Axis', 'axis'], ['ADD', 'add'], ['Vision', 'va']] as const).map(([k, f]) => (
            <tr key={k}><td className="py-0.5 text-left font-normal">{k}</td><td>{right?.[f]}</td><td>{left?.[f]}</td></tr>
          ))}
        </tbody>
      </table>
      {v.measures.length > 0 && rule}
      {v.measures.map((m) => row(m.label, m.value))}
      {rule}
      <p className="font-extrabold">Eye conditions</p>
      {v.conds.length ? v.conds.map((c) => row(`${c.name}, ${c.eye.toLowerCase()}`, c.stage)) : <p>None found at this checkup</p>}
      {v.advice && <>{rule}<p className="font-extrabold">Advice</p><p className="whitespace-pre-line">{v.advice}</p></>}
      {rule}
      {row('Next checkup', v.next, 'font-bold')}
      <p className="mt-1.5 text-center font-bold">Thank you. Visit again.</p>
    </article>
  );
}
