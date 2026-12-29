// Customer list (PDF p.6, phase 2): search by name or phone, filters, duplicate phone check on create.

import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Button, Card, Chips, PageHeader, SearchBox, Status } from '../../components/ui/primitives';
import { Table } from '../../components/ui/forms';
import { CustomerFormModal } from './CustomerForm';
import { useAccess } from '../../hooks/useAccess';
import { balance } from '../../lib/billing';
import { checkupStatus, latestExam, trackConditions } from '../../lib/domain';
import { fmtDate, initials, inr } from '../../lib/format';
import { powerText } from '../../components/eye/EyeCard';
import { STAGE_LEVEL } from '../../lib/domain';
import { sumBy } from '../../lib/util';

const FILTERS = ['All', 'Checkup due', 'Condition to watch', 'Balance due'] as const;
type Filter = (typeof FILTERS)[number];

export function CustomersPage() {
  const { s, can } = useAccess();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('All');
  const [adding, setAdding] = useState(false);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return s.customers
      .filter((c) => (c.name + c.phone).toLowerCase().includes(needle))
      .filter((c) => {
        if (filter === 'All') return true;
        if (filter === 'Checkup due') return checkupStatus(s, c.id) === 'Checkup due';
        if (filter === 'Balance due') return s.invoices.some((i) => i.cust === c.id && balance(i) > 0);
        return trackConditions(s, c.id).rows.some(
          (r) => r.status === 'Worse' || (STAGE_LEVEL[(r.st.at(-1) ?? 'Clear') as keyof typeof STAGE_LEVEL] ?? 0) >= 2,
        );
      });
  }, [s, q, filter]);

  return (
    <>
      <PageHeader
        title="Customers"
        sub={`${s.customers.length} customers with eye records`}
        actions={
          can('customers', 2) && (
            <>
              <Link to="/customers/import" className="inline-flex min-h-11 items-center rounded-[9px] border border-line bg-white px-4 font-semibold hover:border-blue hover:text-blue">
                Import<span className="max-md:hidden">&nbsp;from file</span>
              </Link>
              <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
                New customer
              </Button>
            </>
          )
        }
      />
      <div className="mb-3.5 flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder="Search name or phone" />
        <Chips value={filter} options={FILTERS} onChange={setFilter} label="Filter customers" />
      </div>
      <Card>
        <Table
          key={`${filter}|${q}`}
          lead={(i) => (
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-blue2 text-sm font-bold text-blue">{initials(rows[i]?.name ?? '')}</span>
          )}
          heads={['Customer', 'Last checkup', { label: 'Right eye' }, { label: 'Left eye' }, 'Main condition', { label: 'Checkup', phone: 'tag' }, { label: 'Balance', right: true }]}
          rows={rows.map((c) => {
            const e = latestExam(s, c.id);
            const t = trackConditions(s, c.id).rows
              .filter((r) => r.status !== 'Resolved')
              .sort((a, b) => (STAGE_LEVEL[(b.st.at(-1) ?? 'Clear') as keyof typeof STAGE_LEVEL] ?? 0) - (STAGE_LEVEL[(a.st.at(-1) ?? 'Clear') as keyof typeof STAGE_LEVEL] ?? 0))[0];
            const bal = sumBy(s.invoices.filter((i) => i.cust === c.id), balance);
            return [
              <>
                <Link to={`/customers/${c.id}`} className="font-semibold text-blue hover:underline">
                  {c.name}
                </Link>
                <br />
                <span className="text-[13px] text-mute">{c.phone}</span>
              </>,
              e ? fmtDate(e.date) : '-',
              <span className="num">{powerText(e?.R)}</span>,
              <span className="num">{powerText(e?.L)}</span>,
              t ? (
                <>
                  {t.name.split(',')[0]} <Status label={t.st.at(-1) ?? ''} />
                </>
              ) : (
                '-'
              ),
              <Status label={checkupStatus(s, c.id)} />,
              bal ? <span className="num">{inr(bal)}<span className="text-sm font-normal text-mute sm:hidden"> due</span></span> : '-',
            ];
          })}
          empty="No customer matches. Clear the search or add a new customer."
        />
      </Card>
      <CustomerFormModal open={adding} onClose={() => setAdding(false)} />
    </>
  );
}
