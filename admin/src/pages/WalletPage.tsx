// WhatsApp money: for every shop, what was added, what its messages used and what is left.

import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { AsyncButton, Card, Field, PageHeader, Pill, Stat, Table } from '../components/ui';
import { WhatsappSwitch } from '../components/WhatsappSwitch';
import { Loading } from '../components/Glasses';
import {
  WALLET_KINDS,
  WALLET_KIND_LABEL,
  balanceOf,
  fmtDate,
  fmtWhen,
  istDate,
  messagesLeft,
  money,
  priceWithGst,
  recordWallet,
  saveRates,
  sharesNumber,
  useRates,
  useTenants,
  useWalletEntries,
  useWallets,
  type Rates,
  type Tenant,
  type Wallet,
  type WalletEntryType,
} from '../lib/data';

/** The WhatsApp number a shop sends from, as Meta's ID, with a warning when another shop uses it too. */
function NumberId({ t, all }: { t: Tenant; all: Tenant[] }) {
  const shared = sharesNumber(t, all);
  if (!t.stats?.phoneId) return t.stats?.phoneIdSet ? <span className="text-mute">Press Refresh on Shops</span> : <Pill tone="warn">Not connected</Pill>;
  return (
    <span>
      <span className="tabular-nums">{t.stats.phoneId}</span>
      {shared.length > 0 && <span className="block text-[13px] text-bad">Also used by {shared.join(', ')}. Both spend the same Meta balance.</span>}
    </span>
  );
}

export function BalancePill({ w, rates }: { w: Wallet; rates: Rates }) {
  const left = balanceOf(w);
  return left <= 0 ? <Pill tone="bad">Used up</Pill> : left < rates.lowAt ? <Pill tone="warn">Low</Pill> : <Pill tone="ok">OK</Pill>;
}

export function WalletPage() {
  const tenants = useTenants();
  const wallets = useWallets();
  const rates = useRates();
  const today = istDate();
  const month = today.slice(0, 7);
  const shops = tenants.data.filter((t) => t.status !== 'cancelled' && t.status !== 'setting-up');
  const rows = shops.map((t) => ({ t, w: wallets.data.find((w) => w.id === t.id) }));
  const tracked = rows.flatMap((r) => (r.w ? [r.w] : []));
  const sum = (f: (w: Wallet) => number) => tracked.reduce((n, w) => n + f(w), 0);
  const low = tracked.filter((w) => balanceOf(w) < rates.data.lowAt).length;
  const error = tenants.error ?? wallets.error ?? rates.error;

  if (error) return <p className="text-bad">Could not load the balances: {error}</p>;
  if (tenants.loading || wallets.loading || rates.loading) return <Loading />;
  return (
    <>
      <PageHeader title="WhatsApp money" sub="Added, used and left for each shop" />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Balance, all shops" value={money(sum(balanceOf))} note={`${tracked.length} of ${shops.length} shops tracked`} />
        <Stat label="Used this month" value={money(sum((w) => w.months[month] ?? 0))} note="estimate, with GST" />
        <Stat label="Used today" value={money(sum((w) => (w.day === today ? w.daySpent : 0)))} note="estimate, with GST" />
        <Stat label="Low or used up" value={low} note={`below ${money(rates.data.lowAt)}`} />
      </div>
      <div className="grid gap-4">
        <Card title="Shops">
          <Table
            heads={['Shop', 'WhatsApp number ID', 'Messages', 'Added', 'Used in total', 'Used this month', 'Balance', 'Bills left (about)', 'Status', 'Updated']}
            rows={rows.map(({ t, w }) => {
              const name = (
                <Link to={`/shops/${t.id}?tab=balance`} className="font-semibold text-blue hover:underline">
                  {t.name}
                </Link>
              );
              if (!w) return [name, <NumberId t={t} all={shops} />, <WhatsappSwitch t={t} />, '-', '-', '-', '-', '-', <Pill>Not started</Pill>, '-'];
              return [
                name,
                <NumberId t={t} all={shops} />,
                <WhatsappSwitch t={t} />,
                money(w.added),
                money(w.spent),
                money(w.months[month] ?? 0),
                <b>{money(balanceOf(w))}</b>,
                messagesLeft(w, rates.data)?.toLocaleString('en-IN') ?? '-',
                <BalancePill w={w} rates={rates.data} />,
                w.error ? <span className="text-bad">Cannot read shop</span> : fmtWhen(w.updatedAt),
              ];
            })}
            empty="No live shops yet."
          />
          <p className="mt-3 text-[13px] text-mute">
            Open a shop to enter its starting balance or money added. Amounts used are worked out from delivered messages every 30
            minutes; Meta's own billing page has the exact figure.
          </p>
        </Card>
        <RatesCard rates={rates.data} />
      </div>
    </>
  );
}

function RatesCard({ rates }: { rates: Rates }) {
  const toForm = (r: Rates) => ({ bill: String(r.bill), pickup: String(r.pickup), reminder: String(r.reminder), chat: String(r.chat), gst: String(r.gst), lowAt: String(r.lowAt) });
  const [f, setF] = useState(toForm(rates));
  const [msg, setMsg] = useState('');
  const saved = JSON.stringify(rates);
  useEffect(() => setF(toForm(JSON.parse(saved) as Rates)), [saved]);
  const field = (k: keyof Rates, label: string, hint?: string) => (
    <Field label={label} {...(hint ? { hint } : {})}>
      <input
        inputMode="decimal"
        value={f[k]}
        onChange={(e) => {
          setMsg('');
          setF({ ...f, [k]: e.target.value });
        }}
      />
    </Field>
  );
  return (
    <Card title="Price of one delivered message (₹, before GST)">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {WALLET_KINDS.map((k) => (
          <div key={k}>{field(k, WALLET_KIND_LABEL[k])}</div>
        ))}
        {field('gst', 'GST (%)')}
        {field('lowAt', 'Warn when balance is below (₹)')}
      </div>
      <p className="mt-3 text-[13px] text-mute">
        Check these against Meta's rate card for India. If Meta lists your reminder template as Marketing, its price is much higher. A
        new price counts from now on; money already used does not change.
      </p>
      <div className="mt-4 flex items-center gap-3">
        <AsyncButton
          variant="primary"
          busyText="Saving…"
          onClick={async () => {
            const n = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() === '' ? NaN : Number(v)])) as unknown as Rates;
            if (Object.values(n).some((v) => !Number.isFinite(v) || v < 0)) throw new Error('Enter a number of 0 or more in every box.');
            await saveRates(n);
            setMsg('Saved.');
          }}
        >
          Save prices
        </AsyncButton>
        {msg && <span className="text-ok">{msg}</span>}
      </div>
    </Card>
  );
}

// ---------- one shop (tab on the shop page) ----------

const TYPE_LABEL: Record<WalletEntryType, string> = { start: 'Starting balance', add: 'Money added', correct: 'Corrected to match Meta' };

export function WalletTab({ t }: { t: Tenant }) {
  const tenants = useTenants();
  const wallets = useWallets();
  const rates = useRates();
  const entries = useWalletEntries(t.id);
  const today = istDate();
  const w = wallets.data.find((x) => x.id === t.id);
  if (wallets.loading || rates.loading) return <Loading />;
  if (wallets.error) return <p className="text-bad">Could not load the balance: {wallets.error}</p>;
  return (
    <div className="grid gap-4">
      <Card title="Connected WhatsApp number">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <NumberId t={t} all={tenants.data} />
          <WhatsappSwitch t={t} />
        </div>
        <p className="mt-2 text-[13px] text-mute">Meta's phone number ID. It is the same as in WhatsApp Manager → Phone numbers. The balance below is for this number's Meta account.</p>
      </Card>
      {w && (
        <>
          {w.error && <p className="text-bad">The shop could not be read, so the amount used may be old: {w.error}</p>}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Balance" value={money(balanceOf(w))} note={<BalancePill w={w} rates={rates.data} />} />
            <Stat label="Added in total" value={money(w.added)} note={`since ${fmtDate(w.startedOn)}`} />
            <Stat label="Used in total" value={money(w.spent)} note="estimate, with GST" />
            <Stat label="Used this month" value={money(w.months[today.slice(0, 7)] ?? 0)} note={`${money(w.day === today ? w.daySpent : 0)} today`} />
          </div>
        </>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <EntryForm key={w ? 'open' : 'start'} t={t} started={!!w} />
        <Card title="Where the money went">
          <Table
            heads={['Message', 'Delivered', 'Price now, with GST', 'Used']}
            rows={
              w
                ? WALLET_KINDS.map((k) => [WALLET_KIND_LABEL[k], w.sent[k].toLocaleString('en-IN'), `₹${priceWithGst(rates.data, k).toFixed(4)}`, money(w.used[k])])
                : []
            }
            empty="Enter the starting balance to begin."
          />
          {w && <p className="mt-3 text-[13px] text-mute">Counted from the starting balance. Updated {fmtWhen(w.updatedAt)}.</p>}
        </Card>
      </div>
      <Card title="Money added and corrections">
        <Table
          heads={['Date', 'What', 'Amount', 'Balance after', 'Note', 'By']}
          rows={entries.data.map((e) => [fmtDate(e.date), TYPE_LABEL[e.type], <b>{e.amount < 0 ? `-${money(-e.amount)}` : money(e.amount)}</b>, money(e.balance), e.note || '-', e.by])}
          empty={entries.loading ? <Loading className="" /> : entries.error ? `Could not load: ${entries.error}` : 'Nothing entered yet.'}
        />
      </Card>
    </div>
  );
}

const newId = () => crypto.randomUUID();

function EntryForm({ t, started }: { t: Tenant; started: boolean }) {
  const [type, setType] = useState<WalletEntryType>(started ? 'add' : 'start');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(istDate());
  const [note, setNote] = useState('');
  // Kept until the save succeeds, so pressing Save again after a lost connection adds the money once.
  const [requestId, setRequestId] = useState(newId);
  const [msg, setMsg] = useState('');
  const exact = type !== 'add';
  return (
    <Card title={started ? 'Add money or correct' : 'Start tracking'}>
      <div className="grid gap-3">
        {started && (
          <Field label="What happened">
            <select
              value={type}
              onChange={(e) => {
                setType(e.target.value as WalletEntryType);
                setRequestId(newId());
              }}
            >
              <option value="add">Money was added on Meta</option>
              <option value="correct">Set the balance to what Meta shows</option>
            </select>
          </Field>
        )}
        <Field
          label={exact ? 'Available funds on Meta now (₹)' : 'Amount added (₹)'}
          hint={exact ? "Meta Business → Billing & payments → the shop's account → Available funds." : 'The amount that reached Available funds. This only records it; it does not pay Meta.'}
        >
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => {
              setMsg('');
              setAmount(e.target.value);
              setRequestId(newId());
            }}
          />
        </Field>
        <Field label="Date">
          <input type="date" max={istDate()} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Note or payment reference">
          <input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="flex items-center gap-3">
          <AsyncButton
            variant="primary"
            busyText="Saving…"
            onClick={async () => {
              const n = Number(amount);
              if (!amount.trim() || !Number.isFinite(n) || n < 0 || (!exact && n === 0)) throw new Error('Enter the amount.');
              await recordWallet({ tenantId: t.id, type, amount: n, date, note: note.trim(), requestId });
              setMsg('Saved.');
              setAmount('');
              setNote('');
              setRequestId(newId());
            }}
          >
            Save
          </AsyncButton>
          {msg && <span className="text-ok">{msg}</span>}
        </div>
      </div>
    </Card>
  );
}
