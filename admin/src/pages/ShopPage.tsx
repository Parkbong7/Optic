// One shop: overview, usage, staff and roles, plan and payments.

import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { WalletTab } from './WalletPage';
import { AsyncButton, Button, Card, Field, Meter, PageHeader, Pill, Stat, StatusPill, Table, Tabs } from '../components/ui';
import { WhatsappSwitch } from '../components/WhatsappSwitch';
import { DeleteShop } from '../components/DeleteShop';
import { Loading } from '../components/Glasses';
import {
  FEATURE_LABEL,
  PLAN_FEATURES,
  fmtDate,
  fmtWhen,
  inr,
  istDate,
  limitOf,
  limitText,
  recordPayment,
  resendPlan,
  setLimits,
  setStaffActive,
  setStatus,
  shopDetails,
  updateShop,
  usePayments,
  usePlans,
  useTenant,
  type LimitOverrides,
  type PlanTemplate,
  type ShopDetails,
  type Tenant,
} from '../lib/data';

const TABS = ['Overview', 'Usage', 'WhatsApp balance', 'Staff and roles', 'Plan', 'Payments'] as const;
type Tab = (typeof TABS)[number];

export function ShopPage() {
  const { id = '' } = useParams();
  const shop = useTenant(id);
  const plans = usePlans();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<Tab>(params.get('tab') === 'balance' ? 'WhatsApp balance' : 'Overview');
  const [details, setDetails] = useState<ShopDetails | null>(null);
  const [detailsError, setDetailsError] = useState('');
  const t = shop.data;
  const live = !!t && t.status !== 'setting-up';

  const load = useCallback(async () => {
    setDetailsError('');
    try {
      setDetails(await shopDetails({ tenantId: id }));
    } catch (e) {
      setDetailsError(e instanceof Error ? e.message : String(e));
    }
  }, [id]);
  useEffect(() => {
    if (live && (tab === 'Usage' || tab === 'Staff and roles') && !details) void load();
  }, [live, tab, details, load]);

  if (shop.loading) return <Loading />;
  if (!t) return <p>Shop not found. <Link to="/shops" className="text-blue underline">Back to shops</Link></p>;
  const plan = plans.data.find((p) => p.id === t.plan);

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {t.name} <StatusPill status={t.status} />
          </span>
        }
        sub={[plan?.name ? `${plan.name} plan` : t.plan, t.city, t.projectId].filter(Boolean).join(' · ')}
        action={
          t.appUrl ? (
            <a href={t.appUrl} target="_blank" rel="noreferrer">
              <Button>Open shop app</Button>
            </a>
          ) : undefined
        }
      />
      {t.pushError && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-[#f3c2bd] bg-badb px-4 py-3 text-bad">
          <span>
            <b>The plan could not be sent to the shop.</b> {t.pushError}
          </span>
          <AsyncButton small busyText="Sending…" onClick={() => resendPlan({ tenantId: t.id })}>
            Send plan again
          </AsyncButton>
        </div>
      )}
      <Tabs value={tab} options={TABS} onChange={setTab} />
      {tab === 'Overview' && <Overview t={t} plan={plan} />}
      {tab === 'Usage' && <UsageTab t={t} plan={plan} details={details} error={detailsError} reload={load} />}
      {tab === 'WhatsApp balance' && (live ? <WalletTab t={t} /> : <NotLive t={t} />)}
      {tab === 'Staff and roles' && <StaffTab t={t} details={details} error={detailsError} reload={load} />}
      {tab === 'Plan' && <PlanTab t={t} plans={plans.data} />}
      {tab === 'Payments' && <PaymentsTab t={t} />}
    </>
  );
}

function NotLive({ t }: { t: Tenant }) {
  return (
    <Card>
      <p>
        The Firebase project for this shop is not created yet. In the admin folder on your PC, run{' '}
        <code className="rounded bg-wash px-1.5 py-0.5">npm run tenant:create -- {t.id}</code>
      </p>
    </Card>
  );
}

// ---------- overview ----------

function Overview({ t, plan }: { t: Tenant; plan: PlanTemplate | undefined }) {
  const [f, setF] = useState({ name: t.name, owner: t.owner, phone: t.phone, email: t.email, city: t.city, notes: t.notes, appUrl: t.appUrl });
  const [msg, setMsg] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const s = t.stats;
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <Card title="Shop details">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Shop name"><input value={f.name} onChange={set('name')} /></Field>
          <Field label="Owner"><input value={f.owner} onChange={set('owner')} /></Field>
          <Field label="Phone"><input value={f.phone} onChange={set('phone')} /></Field>
          <Field label="Email"><input value={f.email} onChange={set('email')} /></Field>
          <Field label="City or area"><input value={f.city} onChange={set('city')} /></Field>
          <Field label="Shop app address"><input value={f.appUrl} onChange={set('appUrl')} /></Field>
          <div className="sm:col-span-2">
            <Field label="Notes"><textarea rows={3} value={f.notes} onChange={set('notes')} /></Field>
          </div>
        </div>
        <div className="mt-4 flex items-center gap-3">
          <AsyncButton
            variant="primary"
            busyText="Saving…"
            onClick={async () => {
              await updateShop(t.id, { ...f, name: f.name.trim() || t.name });
              setMsg('Saved.');
            }}
          >
            Save details
          </AsyncButton>
          {msg && <span className="text-ok">{msg}</span>}
        </div>
      </Card>
      <div className="grid content-start gap-4">
        <Card title="Subscription">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <dt className="text-mute">Plan</dt>
            <dd>{plan?.name ?? t.plan} · {inr(t.price)} / month</dd>
            <dt className="text-mute">Started</dt>
            <dd>{fmtDate(t.startedOn)}</dd>
            {t.status === 'trial' && (
              <>
                <dt className="text-mute">Trial ends</dt>
                <dd>{fmtDate(t.trialEnds)}</dd>
              </>
            )}
            <dt className="text-mute">Renews on</dt>
            <dd>{fmtDate(t.renewsOn)}</dd>
            <dt className="text-mute">Plan sent to shop</dt>
            <dd>{t.pushError ? <span className="text-bad">Failed</span> : fmtWhen(t.pushedAt)}</dd>
          </dl>
          <StatusActions t={t} />
        </Card>
        <Card title="Shop app">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <dt className="text-mute">Firebase project</dt>
            <dd className="break-all">{t.projectId || '-'}</dd>
            <dt className="text-mute">WhatsApp messages</dt>
            <dd><WhatsappSwitch t={t} /></dd>
            <dt className="text-mute">WhatsApp number</dt>
            <dd>{!s ? '-' : s.phoneIdSet ? <Pill tone="ok">Connected</Pill> : <Pill tone="warn">Phone ID not set</Pill>}</dd>
            <dt className="text-mute">Checkup reminders</dt>
            <dd>{!s ? '-' : s.remindersOn ? 'On' : 'Off'}</dd>
            <dt className="text-mute">Last active</dt>
            <dd>{fmtWhen(s?.lastActive)}</dd>
            <dt className="text-mute">Checked</dt>
            <dd>{s?.error ? <span className="text-bad">{s.error}</span> : fmtWhen(s?.checkedAt)}</dd>
          </dl>
        </Card>
        <DeleteShop t={t} />
      </div>
    </div>
  );
}

function StatusActions({ t }: { t: Tenant }) {
  if (t.status === 'setting-up') return <p className="mt-3 text-[13px] text-mute">Run the create script to finish setting up this shop.</p>;
  const act = (label: string, status: Tenant['status'], variant: 'plain' | 'primary' | 'danger', confirmText?: string) => (
    <AsyncButton
      small
      variant={variant}
      onClick={async () => {
        if (confirmText && !window.confirm(confirmText)) return;
        await setStatus(t.id, status);
      }}
    >
      {label}
    </AsyncButton>
  );
  return (
    <div className="mt-4 flex flex-wrap gap-2">
      {(t.status === 'trial' || t.status === 'suspended' || t.status === 'cancelled') && act('Mark active', 'active', 'primary')}
      {(t.status === 'active' || t.status === 'trial') &&
        act('Suspend', 'suspended', 'danger', `Suspend ${t.name}? WhatsApp messages stop and the shop sees "Subscription paused". Their records stay.`)}
      {t.status !== 'cancelled' && act('Cancel subscription', 'cancelled', 'danger', `Cancel ${t.name}'s subscription? WhatsApp messages stop. The project and records are kept.`)}
    </div>
  );
}

// ---------- usage ----------

function Loader({ error, reload }: { error: string; reload: () => Promise<void> }) {
  return error ? (
    <Card>
      <p className="mb-3 text-bad">Could not read the shop: {error}</p>
      <AsyncButton onClick={reload}>Try again</AsyncButton>
    </Card>
  ) : (
    <p className="text-mute">Reading the shop…</p>
  );
}

function UsageTab({ t, plan, details, error, reload }: { t: Tenant; plan: PlanTemplate | undefined; details: ShopDetails | null; error: string; reload: () => Promise<void> }) {
  if (t.status === 'setting-up') return <NotLive t={t} />;
  if (!details) return <Loader error={error} reload={reload} />;
  const s = details.stats;
  if (s.error) return <Loader error={s.error} reload={reload} />;
  const max = Math.max(1, ...details.days.map((d) => d.bill + d.pickup + d.reminder + d.chat));
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Customers" value={s.customers.toLocaleString('en-IN')} />
        <Stat label="Bills this month" value={s.billsThisMonth.toLocaleString('en-IN')} />
        <Stat label="Messages this month" value={(s.month.bill + s.month.pickup + s.month.reminder + s.month.chat).toLocaleString('en-IN')} note={`${s.month.reply} replies from customers`} />
        <Stat label="Last active" value={fmtWhen(s.lastActive)} />
      </div>
      <Card title="Limits" action={<AsyncButton small busyText="Refreshing…" onClick={reload}>Refresh</AsyncButton>}>
        <div className="grid gap-4 md:grid-cols-3">
          <Meter label="Bill and glasses-ready messages today" used={s.today.bill + s.today.pickup} limit={limitOf(t, plan, 'msgsPerDay')} />
          <Meter label="Reminders this month" used={s.month.reminder} limit={limitOf(t, plan, 'remindersPerMonth')} />
          <Meter label="Staff logins" used={s.staff} limit={limitOf(t, plan, 'staff')} />
        </div>
        <p className="mt-3 text-[13px] text-mute">Checked {fmtWhen(s.checkedAt)}.</p>
      </Card>
      <Card title="WhatsApp messages, last 30 days">
        <Table
          heads={['Date', 'Bills', 'Glasses ready', 'Reminders', 'Chat replies', 'From customers', '']}
          rows={[...details.days].reverse().map((d) => {
            const sent = d.bill + d.pickup + d.reminder + d.chat;
            return [
              fmtDate(d.date),
              d.bill,
              d.pickup,
              d.reminder,
              d.chat,
              d.reply,
              <div className="h-2.5 w-40 overflow-hidden rounded-full bg-greyb">
                <div className="h-full rounded-full bg-blue" style={{ width: `${(sent / max) * 100}%` }} />
              </div>,
            ];
          })}
          empty="No messages in the last 30 days."
        />
      </Card>
    </div>
  );
}

// ---------- staff and roles ----------

const MODULE_NAMES: Record<string, string> = {
  dashboard: 'Dashboard',
  customers: 'Customers',
  appointments: 'Appointments',
  billing: 'Billing',
  invoices: 'Invoices',
  orders: 'Lens orders',
  inventory: 'Inventory',
  expenses: 'Expenses',
  whatsapp: 'WhatsApp',
  reports: 'Reports',
  setup: 'Settings',
};
const LEVEL = ['-', 'View', 'Edit'];

function StaffTab({ t, details, error, reload }: { t: Tenant; details: ShopDetails | null; error: string; reload: () => Promise<void> }) {
  if (t.status === 'setting-up') return <NotLive t={t} />;
  if (!details) return <Loader error={error} reload={reload} />;
  if (details.stats.error) return <Loader error={details.stats.error} reload={reload} />;
  const roleName =(id: string) => details.roles.find((r) => r.id === id)?.name ?? id;
  const modules = Object.keys(MODULE_NAMES);
  return (
    <div className="grid gap-4">
      <Card title="Staff logins" action={<AsyncButton small busyText="Refreshing…" onClick={reload}>Refresh</AsyncButton>}>
        <Table
          heads={['Name', 'Role', 'Email', 'Status', '']}
          rows={details.users.map((u) => [
            <b>{u.name}</b>,
            roleName(u.role),
            u.email || '-',
            u.active ? <Pill tone="ok">On</Pill> : <Pill>Off</Pill>,
            <AsyncButton
              small
              variant={u.active ? 'danger' : 'plain'}
              busyText="…"
              onClick={async () => {
                if (u.active && !window.confirm(`Switch off ${u.name}? They are signed out at once.`)) return;
                await setStaffActive({ tenantId: t.id, userId: u.id, active: !u.active });
                await reload();
              }}
            >
              {u.active ? 'Switch off' : 'Switch on'}
            </AsyncButton>,
          ])}
          empty="No staff logins yet. The shop owner adds them in the shop app, Settings."
        />
        <p className="mt-3 text-[13px] text-mute">New logins, PINs and role changes are made in the shop app by the Super admin, so the shop's own rules apply.</p>
      </Card>
      <Card title="Roles">
        <Table
          heads={['Screen', ...details.roles.map((r) => r.name)]}
          rows={modules.map((m) => [MODULE_NAMES[m], ...details.roles.map((r) => LEVEL[r.perms[m] ?? 0] ?? '-')])}
          empty="No roles."
        />
      </Card>
      <Card title="Devices">
        <Table
          heads={['Device', 'Status']}
          rows={details.devices.map((d) => [d.name, d.approved ? <Pill tone="ok">Approved</Pill> : <Pill tone="warn">Waiting</Pill>])}
          empty="No devices yet."
        />
      </Card>
    </div>
  );
}

// ---------- plan ----------

type Mode = 'plan' | 'custom' | 'none';
const modeOf = (l: LimitOverrides, k: keyof LimitOverrides): Mode => (!(k in l) || l[k] === undefined ? 'plan' : l[k] === null ? 'none' : 'custom');

function PlanTab({ t, plans }: { t: Tenant; plans: PlanTemplate[] }) {
  const [planId, setPlanId] = useState(t.plan);
  const [price, setPrice] = useState(String(t.price));
  const [trialEnds, setTrialEnds] = useState(t.trialEnds ?? '');
  const [renewsOn, setRenewsOn] = useState(t.renewsOn ?? '');
  const [limits, setL] = useState<LimitOverrides>(t.limits ?? {});
  const [msg, setMsg] = useState('');
  const plan = plans.find((p) => p.id === planId);
  const rows: { key: keyof LimitOverrides; label: string }[] = [
    { key: 'msgsPerDay', label: 'Bill and glasses-ready messages a day' },
    { key: 'remindersPerMonth', label: 'Reminders and offers a month' },
    { key: 'staff', label: 'Staff logins' },
  ];
  const setMode = (k: keyof LimitOverrides, m: Mode) => {
    const next = { ...limits };
    if (m === 'plan') delete next[k];
    else next[k] = m === 'none' ? null : (plan?.[k] ?? 0);
    setL(next);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Plan and billing">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Plan">
            <select
              value={planId}
              onChange={(e) => {
                setPlanId(e.target.value);
                const p = plans.find((x) => x.id === e.target.value);
                if (p) setPrice(String(p.price));
              }}
            >
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({inr(p.price)})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Price a month (₹, before GST)">
            <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="numeric" />
          </Field>
          <Field label="Trial ends">
            <input type="date" value={trialEnds} onChange={(e) => setTrialEnds(e.target.value)} />
          </Field>
          <Field label="Renews on">
            <input type="date" value={renewsOn} onChange={(e) => setRenewsOn(e.target.value)} />
          </Field>
        </div>
        <h3 className="mt-5 mb-2 font-bold">Limits for this shop</h3>
        <div className="grid gap-3">
          {rows.map(({ key, label }) => {
            const m = modeOf(limits, key);
            return (
              <div key={key} className="grid items-end gap-2 sm:grid-cols-[1fr_150px_110px]">
                <span className="text-sm">
                  {label}
                  <span className="block text-[13px] text-mute">Plan: {limitText(plan?.[key])}</span>
                </span>
                <select value={m} onChange={(e) => setMode(key, e.target.value as Mode)} aria-label={`${label}: source`}>
                  <option value="plan">Same as plan</option>
                  <option value="custom">Own limit</option>
                  <option value="none">No limit</option>
                </select>
                <input
                  aria-label={label}
                  inputMode="numeric"
                  disabled={m !== 'custom'}
                  value={m === 'custom' ? String(limits[key] ?? 0) : limitText(m === 'none' ? null : plan?.[key])}
                  onChange={(e) => setL({ ...limits, [key]: Math.max(0, Math.round(Number(e.target.value)) || 0) })}
                />
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-[13px] text-mute">Use an own limit for a top-up, e.g. 100 + 35 a day for an extra 1,000 messages in a month.</p>
        <div className="mt-4 flex items-center gap-3">
          <AsyncButton
            variant="primary"
            busyText="Saving…"
            onClick={async () => {
              await updateShop(t.id, { plan: planId, price: Number(price) || 0, trialEnds: trialEnds || null, renewsOn: renewsOn || null });
              await setLimits(t.id, limits);
              setMsg('Saved. The shop gets the change within a minute.');
            }}
          >
            Save plan
          </AsyncButton>
          {msg && <span className="text-ok">{msg}</span>}
        </div>
      </Card>
      <Card title={`What ${plan?.name ?? 'this plan'} includes`}>
        <ul className="grid gap-1.5">
          {PLAN_FEATURES.map((f) => (
            <li key={f} className="flex items-center gap-2">
              {plan?.features[f] ? <Pill tone="ok">Yes</Pill> : <Pill>No</Pill>} {FEATURE_LABEL[f]}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[13px] text-mute">Change what a plan includes on the Plans screen.</p>
      </Card>
    </div>
  );
}

// ---------- payments ----------

function PaymentsTab({ t }: { t: Tenant }) {
  const payments = usePayments(t.id);
  const [f, setF] = useState({ amount: String(Math.round(t.price * 1.18)), date: istDate(), mode: 'UPI', ref: '', invoiceNo: '', months: '1', note: '' });
  const [msg, setMsg] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <Card title="Record a payment">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Amount received (₹)" hint={`Plan price + 18% GST = ${inr(t.price * 1.18)}`}>
            <input value={f.amount} onChange={set('amount')} inputMode="numeric" />
          </Field>
          <Field label="Date">
            <input type="date" value={f.date} onChange={set('date')} />
          </Field>
          <Field label="Paid by">
            <select value={f.mode} onChange={set('mode')}>
              {['UPI', 'Bank transfer', 'Cash', 'Cheque', 'Card'].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </Field>
          <Field label="Months paid for">
            <select value={f.months} onChange={set('months')}>
              {[1, 3, 6, 12].map((m) => (
                <option key={m} value={m}>
                  {m === 12 ? '12 (yearly)' : m}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Reference (UPI ID, cheque no.)">
            <input value={f.ref} onChange={set('ref')} />
          </Field>
          <Field label="Your GST invoice no.">
            <input value={f.invoiceNo} onChange={set('invoiceNo')} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Note">
              <input value={f.note} onChange={set('note')} />
            </Field>
          </div>
        </div>
        <div className="mt-4 flex items-center gap-3">
          <AsyncButton
            variant="primary"
            busyText="Saving…"
            onClick={async () => {
              const amount = Number(f.amount);
              if (!(amount > 0)) throw new Error('Enter the amount.');
              await recordPayment(t, { amount, date: f.date, mode: f.mode, ref: f.ref.trim(), invoiceNo: f.invoiceNo.trim(), months: Number(f.months) || 1, note: f.note.trim() });
              setMsg('Payment saved. The renewal date has moved on.');
              setF({ ...f, ref: '', invoiceNo: '', note: '' });
            }}
          >
            Save payment
          </AsyncButton>
          {msg && <span className="text-ok">{msg}</span>}
        </div>
        <p className="mt-3 text-[13px] text-mute">A shop on trial or suspended becomes Active when a payment is saved.</p>
      </Card>
      <Card title="Payments">
        <Table
          heads={['Date', 'Amount', 'Months', 'Paid by', 'Reference', 'Invoice']}
          rows={payments.data.map((p) => [fmtDate(p.date), <b>{inr(p.amount)}</b>, p.months, p.mode, p.ref || '-', p.invoiceNo || '-'])}
          empty={payments.loading ? <Loading className="" /> : 'No payments yet.'}
        />
      </Card>
    </div>
  );
}
