// Plans: price, limits and features of each plan. Saving updates every shop on the plan.

import { useEffect, useState } from 'react';
import { AsyncButton, Card, PageHeader, Table } from '../components/ui';
import { FEATURE_LABEL, PLAN_FEATURES, savePlans, usePlans, type PlanTemplate } from '../lib/data';

const LIMITS: { key: 'msgsPerDay' | 'remindersPerMonth' | 'staff'; label: string }[] = [
  { key: 'msgsPerDay', label: 'Bill and glasses-ready messages a day' },
  { key: 'remindersPerMonth', label: 'Reminders and offers a month' },
  { key: 'staff', label: 'Staff logins' },
];

export function PlansPage() {
  const plans = usePlans();
  const [draft, setDraft] = useState<PlanTemplate[]>([]);
  const [saved, setSaved] = useState('');
  useEffect(() => setDraft(plans.data.map((p) => ({ ...p, features: { ...p.features } }))), [plans.data]);
  const edit = (i: number, patch: Partial<PlanTemplate>) => setDraft(draft.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const num = (v: string): number | null => (v.trim() === '' ? null : Math.max(0, Math.round(Number(v)) || 0));

  return (
    <>
      <PageHeader
        title="Plans"
        sub={plans.saved ? 'Saving a change updates every shop on that plan within a minute.' : 'These are the starting plans from the price list. Save them once to start.'}
        action={
          <AsyncButton
            variant="primary"
            busyText="Saving…"
            onClick={async () => {
              await savePlans(draft);
              setSaved('Saved. Shops on these plans are being updated.');
            }}
          >
            Save plans
          </AsyncButton>
        }
      />
      {saved && <p className="mb-3 font-semibold text-ok">{saved}</p>}
      <Card>
        <Table
          heads={['', ...draft.map((p) => p.name)]}
          rows={[
            ['Price a month (₹)', ...draft.map((p, i) => <input inputMode="numeric" value={p.price} onChange={(e) => edit(i, { price: Number(e.target.value) || 0 })} />)],
            ...LIMITS.map(({ key, label }) => [
              <span>
                {label}
                <span className="block text-[13px] text-mute">Empty = no limit</span>
              </span>,
              ...draft.map((p, i) => <input inputMode="numeric" value={p[key] ?? ''} placeholder="No limit" onChange={(e) => edit(i, { [key]: num(e.target.value) })} />),
            ]),
            ...PLAN_FEATURES.map((f) => [
              FEATURE_LABEL[f],
              ...draft.map((p, i) => (
                <input
                  type="checkbox"
                  aria-label={`${FEATURE_LABEL[f]} in ${p.name}`}
                  checked={p.features[f]}
                  onChange={(e) => edit(i, { features: { ...p.features, [f]: e.target.checked } })}
                />
              )),
            ]),
          ]}
          empty="No plans."
        />
        <p className="mt-3 text-[13px] text-mute">
          Bills, receipts, lens orders, eye tests, the bill copy and glasses-ready message on WhatsApp are in every plan. A shop can have its own limits on its
          Plan tab.
        </p>
      </Card>
    </>
  );
}
