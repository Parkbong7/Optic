// Home: income, shops by plan and status, and what needs attention today.

import { Link } from 'react-router';
import { Card, PageHeader, Pill, Stat, StatusPill, Table } from '../components/ui';
import { Loading } from '../components/Glasses';
import { attention, balanceOf, inr, istDate, usePayments, usePlans, useRates, useTenants, useWallets } from '../lib/data';

export function HomePage() {
  const tenants = useTenants();
  const plans = usePlans();
  const payments = usePayments();
  const wallets = useWallets();
  const rates = useRates();
  const today = istDate();
  const month = today.slice(0, 7);
  const shops = tenants.data;
  const paying = shops.filter((t) => t.status === 'active');
  const planOf = (id: string) => plans.data.find((p) => p.id === id);
  const moneyWarning = (id: string): string[] => {
    const w = wallets.data.find((x) => x.id === id);
    if (!w || rates.loading) return [];
    const left = balanceOf(w);
    return left <= 0 ? ['WhatsApp money ended'] : left < rates.data.lowAt ? ['WhatsApp money low'] : [];
  };
  const flagged = shops
    .filter((t) => t.status !== 'cancelled')
    .map((t) => ({ t, why: [...attention(t, planOf(t.plan), today), ...moneyWarning(t.id)] }))
    .filter((x) => x.why.length);
  const received = payments.data.filter((p) => p.date.startsWith(month)).reduce((n, p) => n + p.amount, 0);
  const msgsToday = shops.reduce((n, t) => n + (t.stats ? t.stats.today.bill + t.stats.today.pickup + t.stats.today.reminder + t.stats.today.chat : 0), 0);

  if (tenants.error) return <p className="text-bad">Could not load shops: {tenants.error}</p>;

  return (
    <>
      <PageHeader title="Home" sub="All Optimize CRM shops at a glance" />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Monthly income (active shops)" value={inr(paying.reduce((n, t) => n + (t.price || 0), 0))} note="before GST" />
        <Stat label="Received this month" value={inr(received)} note={`${payments.data.filter((p) => p.date.startsWith(month)).length} payments`} />
        <Stat label="Shops" value={shops.filter((t) => t.status !== 'cancelled').length} note={`${paying.length} active, ${shops.filter((t) => t.status === 'trial').length} on trial`} />
        <Stat label="WhatsApp messages today" value={msgsToday.toLocaleString('en-IN')} note="all shops" />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card title="Needs attention">
          <Table
            heads={['Shop', 'Status', 'Why']}
            rows={flagged.map(({ t, why }) => [
              <Link to={`/shops/${t.id}`} className="font-semibold text-blue hover:underline">
                {t.name}
              </Link>,
              <StatusPill status={t.status} />,
              <div className="flex flex-wrap gap-1.5">
                {why.map((w) => (
                  <Pill key={w} tone={/overdue|ended|Cannot|not sent/.test(w) ? 'bad' : 'warn'}>
                    {w}
                  </Pill>
                ))}
              </div>,
            ])}
            empty={tenants.loading ? <Loading className="" /> : 'Nothing needs attention.'}
          />
        </Card>
        <Card title="Shops by plan">
          <Table
            heads={['Plan', 'Shops', 'Income / month']}
            rows={plans.data.map((p) => {
              const on = shops.filter((t) => t.plan === p.id && t.status !== 'cancelled');
              return [
                <b>{p.name}</b>,
                on.length,
                inr(on.filter((t) => t.status === 'active').reduce((n, t) => n + (t.price || 0), 0)),
              ];
            })}
            empty="No plans."
          />
        </Card>
      </div>
    </>
  );
}
