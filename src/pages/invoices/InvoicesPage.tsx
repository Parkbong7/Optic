// Invoices (PDF p.2): search, view, print, collect balance. Cancelled bills stay listed with their reason.

import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Card, Chips, PageHeader, SearchBox, Status, TextButton } from '../../components/ui/primitives';
import { Table } from '../../components/ui/forms';
import { CustomerLink } from '../../components/CustomerLink';
import { InvoiceModal } from './InvoiceModal';
import { ReceiptModal, type ReceiptRef } from './ReceiptModal';
import { useAccess } from '../../hooks/useAccess';
import { balance, invoiceStatus, receiptsOf } from '../../lib/billing';
import { customerName } from '../../lib/domain';
import { fmtDate, inr } from '../../lib/format';
import { sumBy } from '../../lib/util';

const FILTERS = ['All', 'With GST', 'Without GST', 'Balance due', 'Cancelled', 'Balance receipts'] as const;
type Filter = (typeof FILTERS)[number];
const PAGE = 40;

export function InvoicesPage() {
  const { s, can } = useAccess();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('All');
  const [shown, setShown] = useState(PAGE);
  const [openId, setOpenId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReceiptRef | null>(null);
  const showReceipts = filter === 'Balance receipts';

  // Balance payments made after the bill, each on its own receipt, newest first.
  const receipts = useMemo(() => {
    if (!showReceipts) return [];
    const needle = q.trim().toLowerCase();
    return s.invoices
      .flatMap((i) => receiptsOf(i).map((p) => ({ p, i })))
      .filter(({ p, i }) => (p.no! + i.no + customerName(s, i.cust)).toLowerCase().includes(needle))
      .sort((a, b) => (a.p.date === b.p.date ? b.p.no!.localeCompare(a.p.no!) : a.p.date < b.p.date ? 1 : -1));
  }, [s, q, showReceipts]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return s.invoices
      .filter((i) => (i.no + customerName(s, i.cust)).toLowerCase().includes(needle))
      .filter((i) => {
        switch (filter) {
          case 'Balance due':
            return balance(i) > 0;
          case 'Cancelled':
            return i.cancelled;
          case 'With GST':
            return i.gst;
          case 'Without GST':
            return !i.gst;
          default:
            return true;
        }
      })
      .reverse();
  }, [s, q, filter]);

  const live = list.filter((i) => !i.cancelled);

  return (
    <>
      <PageHeader
        title="Invoices"
        sub={showReceipts
          ? `${receipts.length} receipts, ${inr(sumBy(receipts.filter((r) => !r.i.cancelled), (r) => r.p.amt))} received`
          : `${list.length} bills, ${inr(sumBy(live, (i) => i.total))} billed, ${inr(sumBy(live, balance))} to collect`}
        actions={can('billing', 2) && <Button variant="primary" icon="plus" onClick={() => navigate('/billing')}>New bill</Button>}
      />
      <div className="mb-3.5 flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={(v) => { setQ(v); setShown(PAGE); }} placeholder={showReceipts ? 'Search receipt, bill or customer' : 'Search bill number or customer'} />
        <Chips value={filter} options={FILTERS} onChange={(v) => { setFilter(v); setShown(PAGE); }} label="Filter bills" />
      </div>
      {showReceipts ? (
        <Card>
          <Table
            heads={['Receipt', { label: 'Date', phone: 'sub' }, { label: 'Customer', phone: 'sub' }, { label: 'Bill', phone: 'sub' }, { label: 'Mode', phone: 'tag' }, { label: 'Amount', right: true, phone: 'end' }]}
            rows={receipts.slice(0, shown).map(({ p, i }) => [
              <TextButton onClick={() => setReceipt({ invoiceId: i.id, no: p.no! })} className="num">{p.no}</TextButton>,
              fmtDate(p.date),
              <CustomerLink id={i.cust} />,
              <TextButton onClick={() => setOpenId(i.id)} className="num">{i.no}{i.cancelled ? ' (cancelled)' : ''}</TextButton>,
              <Status label={p.mode} />,
              <span className="num">{inr(p.amt)}</span>,
            ])}
            empty="No balance receipts yet. They are made when a balance is collected on a bill."
          />
        </Card>
      ) : (
      <Card>
        <Table
          heads={['Bill', { label: 'Date', phone: 'sub' }, { label: 'Customer', phone: 'sub' }, { label: 'Type', phone: 'tag' }, 'Status', { label: 'Total', right: true, phone: 'end' }, { label: 'Balance', right: true }]}
          rows={list.slice(0, shown).map((i) => [
            <TextButton onClick={() => setOpenId(i.id)} className="num">{i.no}</TextButton>,
            fmtDate(i.date),
            <CustomerLink id={i.cust} />,
            <Status label={i.gst ? 'With GST' : 'Without GST'} />,
            <Status label={invoiceStatus(i)} />,
            <span className="num">{inr(i.total)}</span>,
            <span className="num">{balance(i) ? inr(balance(i)) : '-'}</span>,
          ])}
          empty="No bill matches this filter."
        />
      </Card>
      )}
      {(showReceipts ? receipts.length : list.length) > shown && (
        <div className="mt-3">
          <Button onClick={() => setShown((n) => n + PAGE)}>
            Show {Math.min(PAGE, (showReceipts ? receipts.length : list.length) - shown)} more of {(showReceipts ? receipts.length : list.length) - shown}
          </Button>
        </div>
      )}
      <InvoiceModal invoiceId={openId} onClose={() => setOpenId(null)} />
      <ReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />
    </>
  );
}
