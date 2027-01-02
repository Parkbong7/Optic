// Dashboard (PDF p.1): today's sales, visits, balances, low stock and reminders due; 14-day sales chart.

import { useState } from 'react';
import { Link } from 'react-router';
import { Button, Card, Empty, PageHeader, KpiStrip, Status } from '../components/ui/primitives';
import { TrendChart } from '../components/charts/Charts';
import { CustomerLink } from '../components/CustomerLink';
import { CustomerFormModal } from './customers/CustomerForm';
import { useAccess } from '../hooks/useAccess';
import { addDays, fmtDate, fmtShort, greeting, inr, shortInr, time12, today } from '../lib/format';
import { balance, stockAt } from '../lib/billing';
import { dueList, goods, latestExam, stockStatus } from '../lib/domain';
import { sumBy } from '../lib/util';

export function DashboardPage() {
  const { s, can, user } = useAccess();
  const [adding, setAdding] = useState(false);
  const T = today();
  const st = stockAt(s.moves);
  const live = s.invoices.filter((i) => !i.cancelled);
  const todayBills = live.filter((i) => i.date === T);
  // Money in today counts every payment dated today: advances and full payments on today's bills,
  // and balances paid today on older bills.
  const paysToday = live.flatMap((i) => i.pays.filter((p) => p.date === T));
  const balancesToday = paysToday.filter((p) => p.no);
  const low = goods(s).filter((p) => (st[p.id] ?? 0) <= p.min);
  const appts = s.appts.filter((a) => a.date === T).sort((a, b) => (a.time < b.time ? -1 : 1));
  const due = dueList(s);
  const owed = live.filter((i) => balance(i) > 0);
  const ready = s.orders.filter((o) => o.status === 'Ready');
  const days = Array.from({ length: 14 }, (_, i) => addDays(T, i - 13));
  const chart = days.map((d) => ({ label: fmtShort(d), sales: sumBy(live.filter((i) => i.date === d), (i) => i.total) }));

  const kpis = [
    ...(can('invoices')
      ? [
          { label: "Today's sales", value: inr(sumBy(todayBills, (i) => i.total)), note: `${todayBills.length} bills`, to: '/invoices' },
          {
            label: 'Money received today',
            value: inr(sumBy(paysToday, (p) => p.amt)),
            note: balancesToday.length ? `incl. ${inr(sumBy(balancesToday, (p) => p.amt))} from ${balancesToday.length} balance payment${balancesToday.length > 1 ? 's' : ''}` : 'bills and balances',
            to: '/invoices',
          },
          { label: 'Balance to collect', value: inr(sumBy(owed, balance)), note: `${owed.length} bills`, to: '/invoices' },
        ]
      : []),
    ...(can('appointments')
      ? [{ label: 'Appointments today', value: appts.length, note: `${appts.filter((a) => a.status === 'Completed').length} completed`, to: '/appointments' }]
      : []),
    ...(can('inventory')
      ? [{ label: 'Low or out of stock', value: low.length, note: 'items to reorder', to: '/inventory' }]
      : []),
    ...(can('whatsapp')
      ? [{ label: 'Checkup reminders due', value: due.length, note: s.wa.on ? 'sends automatically' : 'automation is off', to: '/whatsapp' }]
      : []),
  ];

  return (
    <>
      <PageHeader
        ownTitle
        title={`Good ${greeting(new Date().getHours())}, ${user?.name ?? ''}`}
        sub={fmtDate(T)}
        actions={
          <>
            {can('customers', 2) && (
              <Button icon="plus" onClick={() => setAdding(true)}>
                New customer
              </Button>
            )}
            {can('billing', 2) && (
              <Link to="/billing" className="inline-flex min-h-11 items-center gap-2 rounded-[9px] border border-blue bg-blue px-4 font-semibold text-white hover:bg-blue-hover hover:text-white">
                New bill
              </Link>
            )}
          </>
        }
      />

      {kpis.length > 0 && <KpiStrip items={kpis} />}

      <div className="mb-4 grid gap-4 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        {can('invoices') && (
          <Card title="Sales in the last 14 days">
            <TrendChart kind="bar" label="Daily sales for the last 14 days" data={chart} series={[{ key: 'sales', name: 'Sales', color: '#1d4ed8' }]} format={inr} axisFormat={shortInr} tickStep={5000} />
          </Card>
        )}
        {can('appointments') && (
          <Card title="Today's visits" action={<Link to="/appointments" className="font-semibold text-blue hover:underline">Open day</Link>}>
            {appts.length ? (
              <ul className="grid">
                {appts.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 border-b border-line2 py-2.5 last:border-0">
                    <b className="num w-[74px]">{time12(a.time)}</b>
                    <span className="flex-1">
                      <CustomerLink id={a.cust} />
                      <br />
                      <span className="text-[13px] text-mute">{a.purpose}</span>
                    </span>
                    <Status label={a.status} />
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>No visits booked today.</Empty>
            )}
          </Card>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(can('whatsapp') || can('customers')) && (
          <Card title="Due for an eye checkup">
            {due.length ? (
              <ul className="grid">
                {due.slice(0, 5).map((c) => (
                  <li key={c.id} className="flex items-center gap-3 border-b border-line2 py-2.5 last:border-0">
                    <span className="flex-1">
                      <CustomerLink id={c.id} />
                      <br />
                      <span className="text-[13px] text-mute">Last checked {fmtDate(latestExam(s, c.id)?.date ?? '')}</span>
                    </span>
                    <Status label="Checkup due" />
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>Nobody is waiting for a reminder.</Empty>
            )}
          </Card>
        )}
        {can('orders') && (
          <Card title="Ready for pickup">
            {ready.length ? (
              <ul className="grid">
                {ready.map((o) => (
                  <li key={o.id} className="flex items-center gap-3 border-b border-line2 py-2.5 last:border-0">
                    <span className="flex-1">
                      <CustomerLink id={o.cust} />
                      <br />
                      <span className="text-[13px] text-mute">{o.item}</span>
                    </span>
                    <Status label="Ready" />
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>No orders waiting.</Empty>
            )}
          </Card>
        )}
        {can('inventory') && (
          <Card title="Reorder soon">
            {low.length ? (
              <ul className="grid">
                {low.slice(0, 5).map((p) => (
                  <li key={p.id} className="flex items-center gap-3 border-b border-line2 py-2.5 last:border-0">
                    <span className="flex-1">
                      <b>{p.name}</b>
                      <br />
                      <span className="text-[13px] text-mute">
                        {st[p.id] ?? 0} left, reorder at {p.min}
                      </span>
                    </span>
                    <Status label={stockStatus(p, st[p.id] ?? 0)} />
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>Stock is healthy.</Empty>
            )}
          </Card>
        )}
      </div>

      <CustomerFormModal open={adding} onClose={() => setAdding(false)} />
    </>
  );
}
