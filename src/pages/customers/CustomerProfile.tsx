// Customer profile (PDF p.1–2): both-eye power, visit-by-visit history, power change chart,
// condition tracker, pupil distance, eye pressure, bills and messages.

import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Button, Card, Empty, KPI_CELL, PageHeader, Pill, STATUS_TONE, Status, Tabs, TextButton } from '../../components/ui/primitives';
import { Table } from '../../components/ui/forms';
import { orderNo } from '../../data/store';
import { TrendChart } from '../../components/charts/Charts';
import { featureOn } from '../../lib/plan';
import { EyeCard } from '../../components/eye/EyeCard';
import { InvoiceModal } from '../invoices/InvoiceModal';
import { CustomerFormModal } from './CustomerForm';
import { CheckupFormModal } from './CheckupForm';
import { DeleteCheckupModal } from './DeleteCheckup';
import { DeleteCustomerModal } from './DeleteCustomer';
import { EyeReportModal } from './EyeReportModal';
import { useAccess } from '../../hooks/useAccess';
import { balance, invoiceStatus } from '../../lib/billing';
import { checkupStatus, examsOf, nextDue, trackConditions } from '../../lib/domain';
import { fmtDate, inr, pw, today } from '../../lib/format';
import type { Eye, Exam } from '../../types';

const TABS = ['Overview', 'Checkup history', 'Conditions', 'Bills', 'Lens orders', 'Messages'] as const;
type TabName = (typeof TABS)[number];

const sphEq = (e: Eye) => e.sph + e.cyl / 2;

function diffText(a: Eye, b: Eye | undefined): string {
  if (!b) return 'First record';
  const d = Math.abs(sphEq(a)) - Math.abs(sphEq(b));
  if (Math.abs(d) < 1e-9) return 'No change';
  return `${d > 0 ? 'Up' : 'Down'} by ${Math.abs(d).toFixed(2)}`;
}

export function CustomerProfile() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { s, can } = useAccess();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [checkup, setCheckup] = useState(false);
  const [editExam, setEditExam] = useState<Exam>();
  const [dropExam, setDropExam] = useState<Exam>();
  const [report, setReport] = useState(false);
  const [invoiceId, setInvoiceId] = useState<string | null>(null);

  const c = s.customers.find((x) => x.id === id);
  const tabParam = params.get('tab') as TabName | null;
  const tab: TabName = tabParam && (TABS as readonly string[]).includes(tabParam) ? tabParam : 'Overview';
  const setTab = (t: TabName) => setParams(t === 'Overview' ? {} : { tab: t }, { replace: true });

  if (!c) {
    return (
      <>
        <Link to="/customers" className="font-semibold text-blue hover:underline">Back to customers</Link>
        <Card className="mt-4">
          <Empty>No customer with this link. They may have been deleted.</Empty>
        </Card>
      </>
    );
  }

  const exams = examsOf(s, c.id);
  const e = exams.at(-1);
  const track = trackConditions(s, c.id);
  const inv = s.invoices.filter((i) => i.cust === c.id).reverse();
  const orders = s.orders.filter((o) => o.cust === c.id).reverse().sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1));
  const msgs = s.msgs.filter((m) => m.cust === c.id).reverse();
  const next = nextDue(s, c.id);
  const age = c.born ? new Date().getFullYear() - c.born : null;

  const conditionsTable = track.rows.length ? (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            <th className="border-b border-line px-2.5 py-2 text-left font-semibold text-mute">Condition</th>
            <th className="border-b border-line px-2.5 py-2 text-left font-semibold text-mute">Now</th>
            {track.ex.map((x, i) => (
              <th key={x.id} className="border-b border-line px-2.5 py-2 text-left font-semibold text-mute whitespace-nowrap">
                Visit {i + 1}
                <br />
                <span className="font-normal">{fmtDate(x.date)}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {track.rows.map((r) => (
            <tr key={r.name} className="border-b border-line2 last:border-0">
              <td className="px-2.5 py-2.5"><b>{r.name}</b></td>
              <td className="px-2.5 py-2.5"><Status label={r.status} /></td>
              {r.st.map((st, i) => (
                <td key={i} className="px-2.5 py-2.5">
                  {st ? <Pill tone={STATUS_TONE[st] ?? 'grey'}>{st}</Pill> : <span className="text-mute">Not seen</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty>No eye condition recorded.</Empty>
  );

  const powerSeries = exams.map((x, i) => ({
    label: exams.length > 1 ? `Visit ${i + 1}` : fmtDate(x.date),
    right: Number(sphEq(x.R).toFixed(2)),
    left: Number(sphEq(x.L).toFixed(2)),
  }));

  return (
    <>
      <Link to="/customers" className="mb-2 inline-block font-semibold text-blue hover:underline max-md:hidden">Back to customers</Link>
      <PageHeader
        ownTitle
        title={c.name}
        sub={
          <>
            {c.phone}
            {age !== null ? `, age ${age}` : ''}
            {c.city ? `, ${c.city}` : ''} <span className="inline-flex gap-2 align-middle"><Status label={checkupStatus(s, c.id)} />{!c.optIn && <Status label="Opted out" />}</span>
          </>
        }
        actions={
          <>
            {can('customers', 2) && <Button icon="user" onClick={() => setEditing(true)}>Edit</Button>}
            {can('setup', 2) && <Button variant="danger" onClick={() => setDeleting(true)}>Delete</Button>}
            {e && <Button icon="inv" onClick={() => setReport(true)}>Eye report</Button>}
            {can('appointments', 2) && (
              <Link to={`/appointments?new=${c.id}`} className="inline-flex min-h-11 items-center gap-2 rounded-[9px] border border-line bg-white px-4 font-semibold hover:border-blue hover:text-blue">
                Book visit
              </Link>
            )}
            {can('billing', 2) && (
              <Link to={`/billing?cust=${c.id}`} className="inline-flex min-h-11 items-center gap-2 rounded-[9px] border border-line bg-white px-4 font-semibold hover:border-blue hover:text-blue">
                New bill
              </Link>
            )}
            {can('customers', 2) && (
              <Button variant="primary" icon="eye" onClick={() => setCheckup(true)}>
                New checkup
              </Button>
            )}
          </>
        }
      />

      <Tabs value={tab} options={TABS} onChange={setTab} label="Customer sections" />

      {tab === 'Overview' &&
        (e ? (
          <>
            <div className="mb-4 grid grid-cols-2 gap-4 max-sm:gap-2.5 sm:max-lg:grid-cols-1">
              <EyeCard name="Right eye" eye={e.R} />
              <EyeCard name="Left eye" eye={e.L} />
            </div>
            <div className="mb-4 grid grid-cols-2 overflow-hidden rounded-2xl border border-line bg-white max-md:gap-px max-md:bg-line md:grid-cols-4">
              <Stat label="Last checkup" value={fmtDate(e.date)} note={`by ${e.by}`} />
              <Stat label="Next checkup" value={fmtDate(next)} note={next <= today() ? 'due now' : 'reminder goes on this day'} />
              <Stat label="Pupil distance" value={e.pd ? `${e.pd} mm` : '-'} />
              <Stat label="Eye pressure R / L" value={e.iop[0] !== '' ? `${e.iop[0]} / ${e.iop[1]}` : '-'} note="mmHg" />
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
              <Card title="Power change by visit">
                {featureOn(s.plan, 'history') ? (
                  <>
                    <TrendChart
                      kind="line"
                      label="Spherical equivalent of both eyes by visit"
                      height={210}
                      data={powerSeries.map((p) => ({ label: p.label, right: p.right, left: p.left }))}
                      series={[
                        { key: 'right', name: 'Right eye', color: '#1d4ed8' },
                        { key: 'left', name: 'Left eye', color: '#0891b2' },
                      ]}
                      format={pw}
                    />
                    <p className="mt-2 text-sm text-mute">Sphere plus half of cylinder, in dioptres.</p>
                  </>
                ) : (
                  <p className="py-6 text-center text-mute">The power change chart comes with the Standard and Pro plans. Contact Optimize to upgrade.</p>
                )}
              </Card>
              <Card title="Eye condition tracker">{conditionsTable}</Card>
            </div>
          </>
        ) : (
          <Card>
            <div className="py-6 text-center">
              <p className="text-mute">No checkup yet. Add the first one to start the eye history.</p>
              {can('customers', 2) && (
                <div className="mt-4">
                  <Button variant="primary" onClick={() => setCheckup(true)}>Add first checkup</Button>
                </div>
              )}
            </div>
          </Card>
        ))}

      {tab === 'Checkup history' &&
        (exams.length ? (
          <ol className="relative">
            {[...exams].reverse().map((x, ri) => {
              const i = exams.length - 1 - ri;
              const prev = exams[i - 1];
              return (
                <li key={x.id} className="relative pb-6 pl-12 before:absolute before:top-9 before:bottom-0 before:left-4 before:w-0.5 before:bg-line max-sm:pb-4 max-sm:pl-0 max-sm:before:hidden last:before:hidden">
                  <span className="absolute top-0 left-0 max-sm:hidden grid size-[34px] place-items-center rounded-full bg-blue font-bold text-white">{i + 1}</span>
                  <Card>
                    <header className="mb-3 flex flex-wrap items-center gap-2">
                      <h2 className="flex-1">Visit {i + 1}: {fmtDate(x.date)}</h2>
                      <span className="text-mute">{x.by}</span>
                      {can('customers', 2) && <Button small aria-label={`Edit visit ${i + 1}`} onClick={() => setEditExam(x)}>Edit</Button>}
                      {can('setup', 2) && <Button small variant="danger" aria-label={`Delete visit ${i + 1}`} onClick={() => setDropExam(x)}>Delete</Button>}
                    </header>
                    <VisitTable exam={x} prev={prev} />
                    <p className="mt-3 flex flex-wrap gap-1.5">
                      {x.conds.length ? x.conds.map((k) => <Pill key={k.name + k.eye} tone={STATUS_TONE[k.stage] ?? 'grey'}>{`${k.name}, ${k.eye.toLowerCase()}: ${k.stage}`}</Pill>) : <Pill tone="ok">No condition found</Pill>}
                    </p>
                    {(x.advice || x.note) && <p className="mt-2.5 text-mute">{[x.advice, x.note].filter(Boolean).join('. ')}</p>}
                  </Card>
                </li>
              );
            })}
          </ol>
        ) : (
          <Card><Empty>No checkup yet.</Empty></Card>
        ))}

      {tab === 'Conditions' && <Card>{conditionsTable}</Card>}

      {tab === 'Bills' && (
        <Card>
          <Table
            heads={['Bill', { label: 'Date', phone: 'sub' }, { label: 'Type', phone: 'tag' }, 'Status', { label: 'Total', right: true, phone: 'end' }, { label: 'Balance', right: true }]}
            rows={inv.map((i) => [
              can('invoices') ? (
                <TextButton onClick={() => setInvoiceId(i.id)} className="num">{i.no}</TextButton>
              ) : (
                <span className="num">{i.no}</span>
              ),
              fmtDate(i.date),
              <Status label={i.gst ? 'With GST' : 'Without GST'} />,
              <Status label={invoiceStatus(i)} />,
              inr(i.total),
              balance(i) ? inr(balance(i)) : '-',
            ])}
            empty="No bills yet."
          />
        </Card>
      )}

      {tab === 'Lens orders' && (
        <Card>
          <Table
            heads={[{ label: 'Order', phone: 'sub' }, 'Ordered', { label: 'Product', phone: 'title' }, { label: 'Lab', phone: 'sub' }, 'Due', 'Status']}
            rows={orders.map((o) => [<span className="num">{orderNo(o)}</span>, fmtDate(o.date), o.item, o.lab, fmtDate(o.due), <Status label={o.status} />])}
            empty="No lens orders yet."
          />
        </Card>
      )}

      {tab === 'Messages' && (
        <Card>
          <Table
            heads={[{ label: 'Date', phone: 'sub' }, { label: 'Message', phone: 'title' }, 'Status']}
            rows={msgs.map((m) => [fmtDate(m.date), m.type, <Status label={m.status} />])}
            empty="No WhatsApp messages yet."
          />
        </Card>
      )}

      <CustomerFormModal open={editing} onClose={() => setEditing(false)} customer={c} />
      <DeleteCustomerModal open={deleting} onClose={() => setDeleting(false)} customer={c} onDeleted={() => navigate('/customers', { replace: true })} />
      <CheckupFormModal open={checkup} onClose={() => setCheckup(false)} customerId={c.id} />
      <CheckupFormModal open={!!editExam} onClose={() => setEditExam(undefined)} customerId={c.id} exam={editExam} />
      <DeleteCheckupModal exam={dropExam} onClose={() => setDropExam(undefined)} />
      <EyeReportModal open={report} onClose={() => setReport(false)} customerId={c.id} />
      <InvoiceModal invoiceId={invoiceId} onClose={() => setInvoiceId(null)} />
    </>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className={KPI_CELL}>
      <span className="block text-sm text-mute">{label}</span>
      <strong className="num block text-[22px] leading-snug font-bold max-sm:text-lg">{value}</strong>
      {note && <em className="block text-[13px] not-italic text-mute">{note}</em>}
    </div>
  );
}

function VisitTable({ exam, prev }: { exam: Exam; prev: Exam | undefined }) {
  const rows: [string, Eye, Eye | undefined][] = [
    ['Right', exam.R, prev?.R],
    ['Left', exam.L, prev?.L],
  ];
  return (
    <Table
      phoneCols={5}
      heads={['Eye', 'SPH', 'CYL', 'Axis', 'ADD', 'Vision', { label: 'Since last visit', phone: 'sub' }]}
      rows={rows.map(([n, e, p]) => [
        <b>{n}</b>,
        <span className="num">{pw(e.sph)}</span>,
        <span className="num">{e.cyl ? pw(e.cyl) : '-'}</span>,
        <span className="num">{e.cyl ? `${e.axis}°` : '-'}</span>,
        <span className="num">{e.add ? pw(e.add) : '-'}</span>,
        e.va,
        diffText(e, p),
      ])}
    />
  );
}
