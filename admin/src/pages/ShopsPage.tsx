// All shops: plan, status, renewal and today's WhatsApp use against the limit.

import { useState } from 'react';
import { Link } from 'react-router';
import { AsyncButton, Button, Card, PageHeader, StatusPill, Table } from '../components/ui';
import { WhatsappSwitch } from '../components/WhatsappSwitch';
import { Loading } from '../components/Glasses';
import { STATUS_LABEL, TENANT_STATUSES, fmtDate, fmtWhen, limitOf, refreshShop, usePlans, useTenants, type TenantStatus } from '../lib/data';

export function ShopsPage() {
  const tenants = useTenants();
  const plans = usePlans();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<TenantStatus | ''>('');
  const list = tenants.data.filter(
    (t) =>
      (!status || t.status === status) &&
      (!q || [t.name, t.owner, t.city, t.phone, t.projectId].some((v) => v?.toLowerCase().includes(q.toLowerCase()))),
  );

  return (
    <>
      <PageHeader
        title="Shops"
        sub={`${tenants.data.length} shops`}
        action={
          <Link to="/new">
            <Button variant="primary">New shop</Button>
          </Link>
        }
      />
      <Card>
        <div className="mb-3 flex flex-wrap gap-2">
          <input className="max-w-xs" placeholder="Search name, owner, city, phone" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="max-w-[180px]" value={status} onChange={(e) => setStatus(e.target.value as TenantStatus | '')}>
            <option value="">All statuses</option>
            {TENANT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
        <Table
          heads={['Shop', 'Plan', 'Status', 'WhatsApp', 'Renews / trial ends', 'Messages today', 'Reminders this month', 'Staff', 'Last active', '']}
          rows={list.map((t) => {
            const p = plans.data.find((x) => x.id === t.plan);
            const s = t.stats;
            const daily = limitOf(t, p, 'msgsPerDay');
            const rem = limitOf(t, p, 'remindersPerMonth');
            const staff = limitOf(t, p, 'staff');
            return [
              <div>
                <Link to={`/shops/${t.id}`} className="font-semibold text-blue hover:underline">
                  {t.name}
                </Link>
                <div className="text-[13px] text-mute">{[t.owner, t.city].filter(Boolean).join(' · ')}</div>
              </div>,
              p?.name ?? t.plan,
              <StatusPill status={t.status} />,
              <WhatsappSwitch t={t} />,
              t.status === 'trial' ? `Trial to ${fmtDate(t.trialEnds)}` : fmtDate(t.renewsOn),
              s ? `${s.today.bill + s.today.pickup} / ${daily ?? '∞'}` : '-',
              s ? `${s.month.reminder} / ${rem ?? '∞'}` : '-',
              s ? `${s.staff} / ${staff ?? '∞'}` : '-',
              s?.error ? <span className="text-bad">Cannot read</span> : fmtWhen(s?.lastActive),
              t.status === 'setting-up' ? (
                ''
              ) : (
                <AsyncButton small busyText="…" onClick={() => refreshShop({ tenantId: t.id })}>
                  Refresh
                </AsyncButton>
              ),
            ];
          })}
          empty={tenants.loading ? <Loading className="" /> : 'No shops yet. Add the first one with New shop.'}
        />
        <p className="mt-3 text-[13px] text-mute">Numbers refresh every 30 minutes, or with Refresh.</p>
      </Card>
    </>
  );
}
