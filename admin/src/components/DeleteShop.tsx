// Deletes a shop from the admin panel. The admin types the shop's name first, because this cannot be undone here.

import { useState } from 'react';
import { useNavigate } from 'react-router';
import { deleteShop, type Tenant } from '../lib/data';
import { AsyncButton, Button, Card, Field } from './ui';

export function DeleteShop({ t }: { t: Tenant }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [failed, setFailed] = useState(false);
  const isLive = t.status !== 'setting-up';
  const matches = name.trim() === t.name.trim();

  const remove = async (force: boolean) => {
    try {
      await deleteShop({ tenantId: t.id, confirmName: name.trim(), force });
    } catch (e) {
      setFailed((e as { code?: string }).code === 'functions/unavailable');
      throw e;
    }
    navigate('/shops', { replace: true });
  };

  if (!open) {
    return (
      <Card title="Delete shop">
        <p className="mb-3 text-mute">Removes {t.name} from this admin panel.</p>
        <Button small variant="danger" onClick={() => setOpen(true)}>Delete shop</Button>
      </Card>
    );
  }
  return (
    <Card title={`Delete ${t.name}?`} className="border-[#f3c2bd]">
      <ul className="mb-4 grid list-disc gap-1.5 pl-5">
        <li>The shop leaves this panel. You cannot undo this here.</li>
        {isLive && <li>Its app shows "Subscription paused" and its WhatsApp messages stop.</li>}
        {isLive && <li>Its customers, bills and checkups are not deleted. They stay in its Firebase project.</li>}
        <li>Payments you recorded are kept for your accounts.</li>
      </ul>
      <Field label={`Type the shop name to confirm: ${t.name}`}>
        <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" autoFocus />
      </Field>
      <div className="mt-4 flex flex-wrap items-start gap-2">
        <AsyncButton small variant="danger" busyText="Deleting…" disabled={!matches} onClick={() => remove(false)}>Delete shop</AsyncButton>
        <Button small onClick={() => { setOpen(false); setName(''); setFailed(false); }}>Keep shop</Button>
      </div>
      {failed && (
        <div className="mt-4 border-t border-line pt-3">
          <p className="mb-2 text-[13px] text-mute">Is its Firebase project already gone? Then delete it anyway. If the project still exists, its app will keep running.</p>
          <AsyncButton small variant="danger" busyText="Deleting…" disabled={!matches} onClick={() => remove(true)}>Delete anyway</AsyncButton>
        </div>
      )}
    </Card>
  );
}
