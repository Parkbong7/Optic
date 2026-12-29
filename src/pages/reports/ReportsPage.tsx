// Reports (PDF p.2, p.6–7): finance, payments by mode, sales, stock, GST and customers for any period, profit and loss,
// CSV download. Cancelled bills are left out of every total (PDF p.3).

import { useMemo, useState, type ReactNode } from 'react';
import { Button, Card, Chips, KpiStrip, PageHeader, Status, Tabs } from '../../components/ui/primitives';
import { Field, Input, Table } from '../../components/ui/forms';
import { TrendChart, HBars } from '../../components/charts/Charts';
import { CustomerLink } from '../../components/CustomerLink';
import { useDb } from '../../data/store';
import { buildPdf, tableLines, type PdfLine } from '../../lib/pdf';
import { useAccess } from '../../hooks/useAccess';
import { balance, modeTotals, stockAt } from '../../lib/billing';
import { goods, stockStatus } from '../../lib/domain';
import { addDays, addMonths, financialYear, fmtDate, fmtShort, inr, MONTHS, parseIso, r2, shortInr, today } from '../../lib/format';
import { groupSum, sumBy } from '../../lib/util';
import type { DbState, Invoice } from '../../types';

const PERIODS = ['Today', 'Last 7 days', 'This month', 'Last month', 'Last 3 months', 'Financial year', 'Custom'] as const;
type Period = (typeof PERIODS)[number];
const TABS = ['Finance', 'Payments', 'Sales', 'Stock', 'GST', 'Customers'] as const;
type TabName = (typeof TABS)[number];

interface Range {
  from: string;
  to: string;
}

function periodRange(p: Period, custom: Range): Range {
  const T = today();
  const m = T.slice(0, 8) + '01';
  switch (p) {
    case 'Today':
      return { from: T, to: T };
    case 'Last 7 days':
      return { from: addDays(T, -6), to: T };
    case 'This month':
      return { from: m, to: T };
    case 'Last month':
      return { from: addMonths(m, -1), to: addDays(m, -1) };
    case 'Last 3 months':
      return { from: addDays(addMonths(T, -3), 1), to: T };
    case 'Financial year': {
      const y = 2000 + Number(financialYear(T).slice(0, 2));
      return { from: `${y}-04-01`, to: T };
    }
    default:
      return { from: custom.from || m, to: custom.to || T };
  }
}

/** Buckets for charts: days up to 31, weeks up to 100 days, otherwise months. */
function buckets(r: Range): { label: string; from: string; to: string }[] {
  const days = Math.round((parseIso(r.to).getTime() - parseIso(r.from).getTime()) / 864e5) + 1;
  if (days <= 31) return Array.from({ length: days }, (_, i) => ({ label: fmtShort(addDays(r.from, i)), from: addDays(r.from, i), to: addDays(r.from, i) }));
  if (days <= 100) {
    const n = Math.ceil(days / 7);
    return Array.from({ length: n }, (_, i) => {
      const from = addDays(r.from, i * 7);
      const to = addDays(from, 6);
      return { label: fmtShort(from), from, to: to < r.to ? to : r.to };
    });
  }
  const out: { label: string; from: string; to: string }[] = [];
  for (let d = r.from.slice(0, 8) + '01'; d <= r.to; d = addMonths(d, 1)) {
    const dt = parseIso(d);
    out.push({ label: `${MONTHS[dt.getMonth()]} ${String(dt.getFullYear()).slice(2)}`, from: d, to: addDays(addMonths(d, 1), -1) });
  }
  return out;
}

export function ReportsPage() {
  const s = useDb();
  const { can } = useAccess();
  const [period, setPeriod] = useState<Period>('This month');
  const [custom, setCustom] = useState<Range>({ from: '', to: '' });
  const [tab, setTab] = useState<TabName>('Finance');
  const range = periodRange(period, custom);
  const valid = range.from <= range.to;

  const report = useMemo(() => (valid ? buildReport(s, tab, range) : null), [s, tab, range.from, range.to, valid]);

  const downloadPdf = () => {
    if (!report) return;
    const lines: PdfLine[] = [
      { text: `${tab} report`, size: 15, bold: true },
      { text: `Period: ${fmtDate(range.from)} to ${fmtDate(range.to)}`, size: 9 },
      { text: `Demo Opticals, printed ${fmtDate(today())}`, size: 9 },
      ...report.kpis.map((k): PdfLine => ({ text: `${k.label}: ${k.value}`, size: 9, gapBefore: 0 })),
      ...tableLines(report.csv.heads, report.csv.rows, 8).map((l, i) => (i === 0 ? { ...l, gapBefore: 12 } : l)),
    ];
    const bytes = buildPdf(lines);
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${tab.toLowerCase()}-${range.from}-to-${range.to}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  };


  return (
    <>
      <PageHeader
        title="Reports"
        sub={valid ? `${fmtDate(range.from)} to ${fmtDate(range.to)}` : 'Check the dates'}
        actions={<Button onClick={downloadPdf} disabled={!report}>Download PDF</Button>}
      />
      <div className="mb-3.5">
        <Chips value={period} options={PERIODS} onChange={setPeriod} label="Period" />
      </div>
      {period === 'Custom' && (
        <div className="mb-3.5 grid max-w-xl grid-cols-2 gap-3">
          <Field label="From"><Input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></Field>
          <Field label="To"><Input type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></Field>
        </div>
      )}
      {!valid ? (
        <Card><p className="py-7 text-center text-bad">The From date is after the To date. Change one of them.</p></Card>
      ) : (
        <>
          <Tabs value={tab} options={TABS} onChange={setTab} label="Report sections" />
          {report && (
            <>
              {report.kpis.length > 0 && <KpiStrip items={report.kpis} />}
              {report.body}
            </>
          )}
        </>
      )}
      {!can('reports') && <p className="mt-4 text-sm text-mute">Your role cannot see reports.</p>}
    </>
  );
}

interface Report {
  kpis: { label: string; value: string; note?: string }[];
  body: ReactNode;
  csv: { heads: string[]; rows: string[][] };
}

const plain = (n: number) => String(r2(n));

function buildReport(s: DbState, tab: TabName, r: Range): Report {
  const IN = (d: string) => d >= r.from && d <= r.to;
  const live: Invoice[] = s.invoices.filter((i) => !i.cancelled && IN(i.date));
  const exp = s.expenses.filter((e) => IN(e.date));
  const lines = live.flatMap((i) => i.lines);
  const sales = r2(sumBy(live, (i) => i.taxable + i.round));
  const tax = r2(sumBy(live, (i) => i.tax));
  const cogs = sumBy(lines, (l) => l.qty * l.cost);
  const ex = sumBy(exp, (e) => e.amt);
  const bk = buckets(r);

  if (tab === 'Finance') {
    const net = sales - cogs - ex;
    const pays = s.invoices.filter((i) => !i.cancelled).flatMap((i) => i.pays).filter((p) => IN(p.date));
    const chartData = bk.map((b) => ({
      label: b.label,
      sales: r2(sumBy(live.filter((x) => x.date >= b.from && x.date <= b.to), (x) => x.taxable + x.round)),
      expenses: r2(sumBy(exp.filter((x) => x.date >= b.from && x.date <= b.to), (x) => x.amt)),
    }));
    const pl: [string, string][] = [
      ['Sales before GST', inr(sales)],
      ['Less cost of goods sold', inr(-cogs)],
      ['Gross profit', inr(sales - cogs)],
      ...groupSum(exp, (e) => e.cat, (e) => e.amt).map(([k, v]): [string, string] => ['Less ' + k, inr(-v)]),
      [net < 0 ? 'Net loss' : 'Net profit', inr(net)],
    ];
    return {
      kpis: [
        { label: 'Sales before GST', value: inr(sales), note: `${live.length} bills` },
        { label: 'Gross profit', value: inr(sales - cogs), note: 'after cost of goods' },
        { label: 'Office expenses', value: inr(ex), note: `${exp.length} entries` },
        { label: net < 0 ? 'Net loss' : 'Net profit', value: inr(Math.abs(net)), note: sales ? `${((net / sales) * 100).toFixed(1)}% of sales` : '' },
      ],
      body: (
        <div className="grid gap-4">
          <Card title="Sales and expenses">
            <TrendChart kind="bar" label="Sales and expenses over the period" data={chartData} series={[{ key: 'sales', name: 'Sales before GST', color: '#1d4ed8' }, { key: 'expenses', name: 'Expenses', color: '#7dabf8' }]} format={inr} axisFormat={shortInr} />
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Profit and loss">
              <Table heads={['Line', { label: 'Amount', right: true }]} rows={pl.map(([a, b]) => [a, <span className="num">{b}</span>])} />
            </Card>
            <Card title="Money received">
              <HBars rows={groupSum(pays, (p) => p.mode, (p) => p.amt)} format={inr} />
              <p className="mt-2.5 text-sm text-mute">Payments taken in this period, including GST and old balances.</p>
            </Card>
          </div>
        </div>
      ),
      csv: { heads: ['Line', 'Amount'], rows: pl.map(([a, b]) => [a.replace(/<[^>]+>/g, ''), b.replace(/[₹,]/g, '')]) },
    };
  }

  if (tab === 'Payments') {
    const t = modeTotals(s.invoices, r.from, r.to, s.masters.modes);
    const rs = (n: number) => inr(n, n % 1 ? 2 : 0);
    return {
      kpis: [
        { label: 'Total received', value: rs(t.total) },
        ...t.modes.map((m) => ({ label: m, value: rs(t.byMode[m] ?? 0), note: `${t.counts[m] ?? 0} payment${t.counts[m] === 1 ? '' : 's'}` })),
      ],
      body: (
        <Card title="Received each day">
          <Table
            heads={['Date', ...t.modes.map((m) => ({ label: m, right: true })), { label: 'Total', right: true }]}
            rows={t.days.map((d) => [fmtDate(d.date), ...t.modes.map((m) => <span className="num">{d.byMode[m] ? rs(d.byMode[m]) : '-'}</span>), <b className="num">{rs(d.total)}</b>])}
            empty="No money received in this period."
          />
          <p className="mt-2.5 text-sm text-mute">Counted on the day the money was paid, including GST and balances on older bills. Cancelled bills are left out, and expenses are not subtracted.</p>
        </Card>
      ),
      csv: {
        heads: ['Date', ...t.modes, 'Total'],
        rows: [
          ...t.days.map((d) => [fmtDate(d.date), ...t.modes.map((m) => plain(d.byMode[m] ?? 0)), plain(d.total)]),
          ['Total', ...t.modes.map((m) => plain(t.byMode[m] ?? 0)), plain(t.total)],
        ],
      },
    };
  }

  if (tab === 'Sales') {
    const m = new Map<string, { qty: number; taxable: number; margin: number }>();
    for (const l of lines) {
      const x = m.get(l.name) ?? { qty: 0, taxable: 0, margin: 0 };
      x.qty += l.qty;
      x.taxable += l.taxable;
      x.margin += l.taxable - l.qty * l.cost;
      m.set(l.name, x);
    }
    const rows = [...m].sort((p, q) => q[1].taxable - p[1].taxable);
    return {
      kpis: [],
      body: (
        <div className="grid gap-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Sales by category"><HBars rows={groupSum(lines, (l) => l.cat, (l) => l.taxable)} format={inr} /></Card>
            <Card title="Bills by type and staff">
              <HBars rows={groupSum(live, (i) => (i.gst ? 'With GST' : 'Without GST'), (i) => i.total)} format={inr} />
              <h3 className="mt-4 mb-1 font-bold">By staff</h3>
              <HBars rows={groupSum(live, (i) => i.by, (i) => i.total)} format={inr} />
            </Card>
          </div>
          <Card title="Sales by item">
            <Table
              heads={['Item', { label: 'Sold', right: true }, { label: 'Sales before GST', right: true }, { label: 'Margin', right: true }]}
              rows={rows.map(([k, x]) => [k, <span className="num">{x.qty}</span>, <span className="num">{inr(x.taxable)}</span>, <span className="num">{inr(x.margin)}</span>])}
              empty="Nothing in this period."
            />
          </Card>
        </div>
      ),
      csv: {
        heads: ['Item', 'Sold', 'Sales before GST', 'Margin'],
        rows: rows.map(([k, x]) => [k, String(x.qty), plain(x.taxable), plain(x.margin)]),
      },
    };
  }

  if (tab === 'Stock') {
    const open = stockAt(s.moves, addDays(r.from, -1));
    const close = stockAt(s.moves, r.to);
    const mv = s.moves.filter((x) => IN(x.date));
    const G = goods(s);
    const f = (id: string, types: string[]) => sumBy(mv.filter((m) => m.p === id && types.includes(m.type)), (m) => m.qty);
    const value = (q: Record<string, number>) => sumBy(G, (p) => (q[p.id] ?? 0) * p.cost);
    const rows = G.map((p): [string, number, number, number, number, number, number, string] => [
      p.name,
      open[p.id] ?? 0,
      f(p.id, ['Purchase', 'Opening']),
      -f(p.id, ['Sale', 'Return']),
      f(p.id, ['Adjustment']),
      close[p.id] ?? 0,
      r2((close[p.id] ?? 0) * p.cost),
      stockStatus(p, close[p.id] ?? 0),
    ]);
    return {
      kpis: [
        { label: 'Opening stock value', value: inr(value(open)) },
        { label: 'Purchased', value: inr(sumBy(mv.filter((m) => m.type === 'Purchase'), (m) => m.qty * m.cost)) },
        { label: 'Closing stock value', value: inr(value(close)), note: 'at current cost' },
        { label: 'Did not sell', value: String(G.filter((p) => !f(p.id, ['Sale']) && (close[p.id] ?? 0) > 0).length), note: 'items in this period' },
      ],
      body: (
        <Card title="Stock by item">
          <Table
            phoneCols={5}
            heads={['Item', { label: 'Opening', right: true }, { label: 'Added', right: true }, { label: 'Sold', right: true }, { label: 'Adjusted', right: true }, { label: 'Closing', right: true }, { label: 'Value', right: true }, 'Status']}
            rows={rows.map((x) => [x[0], <span className="num">{x[1]}</span>, <span className="num">{x[2]}</span>, <span className="num">{x[3]}</span>, <span className="num">{x[4]}</span>, <span className="num">{x[5]}</span>, <span className="num">{inr(Number(x[6]))}</span>, <Status label={x[7]} />])}
          />
        </Card>
      ),
      csv: { heads: ['Item', 'Opening', 'Added', 'Sold', 'Adjusted', 'Closing', 'Value'], rows: rows.map((x) => x.slice(0, 7).map(String)) },
    };
  }

  if (tab === 'GST') {
    const g = live.filter((i) => i.gst);
    const gl = g.flatMap((i) => i.lines);
    const m = new Map<string, { qty: number; taxable: number; tax: number; hsn: string; rate: number }>();
    for (const l of gl) {
      const k = `${l.hsn}|${l.rate}`;
      const x = m.get(k) ?? { qty: 0, taxable: 0, tax: 0, hsn: l.hsn, rate: l.rate };
      x.qty += l.qty;
      x.taxable += l.taxable;
      x.tax += l.tax;
      m.set(k, x);
    }
    const rows = [...m.values()].sort((p, q) => q.taxable - p.taxable);
    return {
      kpis: [
        { label: 'Taxable value', value: inr(sumBy(gl, (l) => l.taxable)) },
        { label: 'CGST', value: inr(tax / 2) },
        { label: 'SGST', value: inr(tax / 2) },
        { label: 'Billed without GST', value: inr(sumBy(live.filter((i) => !i.gst), (i) => i.total)), note: `${live.length - g.length} bills` },
      ],
      body: (
        <Card title="GST by HSN code and rate">
          <Table
            phoneCols={3}
            heads={['HSN', { label: 'Rate' }, { label: 'Qty', right: true }, { label: 'Taxable', right: true }, { label: 'CGST', right: true }, { label: 'SGST', right: true }, { label: 'Total GST', right: true }]}
            rows={rows.map((x) => [x.hsn, `${x.rate}%`, <span className="num">{x.qty}</span>, <span className="num">{inr(x.taxable, 2)}</span>, <span className="num">{inr(x.tax / 2, 2)}</span>, <span className="num">{inr(x.tax / 2, 2)}</span>, <span className="num">{inr(x.tax, 2)}</span>])}
            empty="Nothing in this period."
          />
        </Card>
      ),
      csv: {
        heads: ['HSN', 'Rate', 'Qty', 'Taxable', 'CGST', 'SGST', 'Total GST'],
        rows: rows.map((x) => [x.hsn, String(x.rate), String(x.qty), plain(x.taxable), plain(x.tax / 2), plain(x.tax / 2), plain(x.tax)]),
      },
    };
  }

  // Customers
  const eXams = s.exams.filter((x) => IN(x.date));
  const newCust = s.customers.filter((c) => IN(c.since));
  const owed = s.customers
    .map((c) => ({ c, v: sumBy(s.invoices.filter((i) => i.cust === c.id), balance) }))
    .filter((x) => x.v > 0)
    .sort((p, q) => q.v - p.v);
  return {
    kpis: [
      { label: 'New customers', value: String(newCust.length) },
      { label: 'Eye checkups', value: String(eXams.length) },
      { label: 'Reminders sent', value: String(s.msgs.filter((m) => m.type === 'Checkup reminder' && IN(m.date)).length) },
      { label: 'Balance to collect', value: inr(sumBy(owed, (x) => x.v)), note: 'all dates' },
    ],
    body: (
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Eye conditions seen">
          <HBars rows={groupSum(eXams.flatMap((x) => x.conds), (c) => c.name, () => 1)} format={(v) => String(v)} />
        </Card>
        <Card title="Customers with a balance">
          <Table
            heads={['Customer', { label: 'Phone', phone: 'sub' }, { label: 'Balance', right: true }]}
            rows={owed.map((x) => [<CustomerLink id={x.c.id} />, x.c.phone, <span className="num">{inr(x.v)}</span>])}
            empty="Nothing in this period."
          />
        </Card>
      </div>
    ),
    csv: { heads: ['Customer', 'Phone', 'Balance'], rows: owed.map((x) => [x.c.name, x.c.phone, plain(x.v)]) },
  };
}
