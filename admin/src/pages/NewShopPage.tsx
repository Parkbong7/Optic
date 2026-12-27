// New shop: saves the shop and shows the one command that creates (or connects) its Firebase project.

import { useState } from 'react';
import { Link } from 'react-router';
import { Button, Card, Field, PageHeader } from '../components/ui';
import { createShop, inr, usePlans, type Tenant } from '../lib/data';

export function NewShopPage() {
  const plans = usePlans();
  const [f, setF] = useState({
    name: '',
    owner: '',
    phone: '',
    email: '',
    city: '',
    plan: 'standard',
    price: '',
    trialDays: '14',
    notes: '',
    existing: false,
    existingProjectId: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [made, setMade] = useState<Tenant | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const plan = plans.data.find((p) => p.id === f.plan);

  if (made) {
    const existing = made.status !== 'setting-up';
    const cmd = existing ? `npm run tenant:link -- ${made.id}` : `npm run tenant:create -- ${made.id}`;
    return (
      <>
        <PageHeader title={`${made.name} is saved`} />
        <Card title={existing ? 'Connect the existing project' : 'Create the shop project'} className="max-w-2xl">
          <p className="mb-3">
            {existing
              ? `Run this on your PC, in the admin folder, to give the admin panel access to ${made.projectId} and send it the plan:`
              : `Run this on your PC, in the admin folder. It creates the Firebase project ${made.projectId}, deploys the shop app and gives you the setup code for the owner (about 15 minutes):`}
          </p>
          <pre className="mb-3 overflow-x-auto rounded-xl bg-navy p-4 text-white">
            <code>
              cd admin{'\n'}
              {cmd}
            </code>
          </pre>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => navigator.clipboard.writeText(cmd)}>Copy command</Button>
            <Link to={`/shops/${made.id}`}>
              <Button variant="primary">Open the shop</Button>
            </Link>
          </div>
          <p className="mt-3 text-[13px] text-mute">The shop shows as {existing ? 'connected' : '“Setting up”'} until the script finishes.</p>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="New shop" sub="Add an optical shop that bought Optimize CRM" />
      <Card className="max-w-3xl">
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!f.name.trim()) return setError('Enter the shop name.');
            if (f.existing && !/^[a-z][a-z0-9-]{4,29}$/.test(f.existingProjectId.trim())) return setError('Enter the Firebase project ID, e.g. shifa-live.');
            setBusy(true);
            setError('');
            try {
              setMade(
                await createShop({
                  name: f.name,
                  owner: f.owner,
                  phone: f.phone,
                  email: f.email,
                  city: f.city,
                  plan: f.plan,
                  price: Number(f.price) || plan?.price || 0,
                  trialDays: Math.max(0, Number(f.trialDays) || 0),
                  notes: f.notes,
                  existingProjectId: f.existing ? f.existingProjectId : '',
                }),
              );
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Shop name">
            <input value={f.name} onChange={set('name')} placeholder="City Lens Opticals" autoFocus />
          </Field>
          <Field label="Owner's name">
            <input value={f.owner} onChange={set('owner')} />
          </Field>
          <Field label="Owner's phone">
            <input value={f.phone} onChange={set('phone')} inputMode="tel" />
          </Field>
          <Field label="Owner's email">
            <input value={f.email} onChange={set('email')} type="email" />
          </Field>
          <Field label="City or area">
            <input value={f.city} onChange={set('city')} />
          </Field>
          <Field label="Plan">
            <select value={f.plan} onChange={set('plan')}>
              {plans.data.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({inr(p.price)} / month)
                </option>
              ))}
            </select>
          </Field>
          <Field label="Price a month (₹, before GST)" hint="Leave empty for the plan price.">
            <input value={f.price} onChange={set('price')} inputMode="numeric" placeholder={plan ? String(plan.price) : ''} />
          </Field>
          <Field label="Free trial (days)" hint="0 = paying from today.">
            <input value={f.trialDays} onChange={set('trialDays')} inputMode="numeric" />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Notes">
              <textarea rows={2} value={f.notes} onChange={set('notes')} />
            </Field>
          </div>
          <label className="flex items-center gap-2 sm:col-span-2">
            <input type="checkbox" checked={f.existing} onChange={(e) => setF({ ...f, existing: e.target.checked })} />
            This shop already has its own Firebase project (for example Shifa Opticals on shifa-live)
          </label>
          {f.existing && (
            <Field label="Firebase project ID">
              <input value={f.existingProjectId} onChange={set('existingProjectId')} placeholder="shifa-live" />
            </Field>
          )}
          <div className="flex items-center gap-3 sm:col-span-2">
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save shop'}
            </Button>
            {error && <span className="text-sm text-bad">{error}</span>}
          </div>
        </form>
      </Card>
    </>
  );
}
