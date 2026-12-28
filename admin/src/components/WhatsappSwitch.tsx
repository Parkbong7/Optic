// Turns a shop's outgoing WhatsApp messages on or off. The change reaches the shop within seconds;
// the shop's server functions then refuse to send (functions/src/planRules.ts in the shop app).

import { useState } from 'react';
import { setWhatsapp, whatsappOn, type Tenant } from '../lib/data';
import { Pill } from './ui';

export function WhatsappSwitch({ t }: { t: Tenant }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (t.status === 'setting-up') return <span className="text-mute">-</span>;
  if (t.status === 'suspended' || t.status === 'cancelled') return <Pill>Stopped with subscription</Pill>;
  const on = whatsappOn(t);
  const change = async () => {
    if (on && !window.confirm(`Turn off WhatsApp for ${t.name}?\n\nBills, glasses-ready messages, checkup reminders and chat replies stop. The rest of the shop app keeps working.`)) return;
    setBusy(true);
    setError('');
    try {
      await setWhatsapp(t.id, !on);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={`WhatsApp messages for ${t.name}`}
        disabled={busy}
        onClick={change}
        className="inline-flex min-h-9 items-center gap-2 font-semibold disabled:opacity-50"
      >
        <span className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${on ? 'bg-ok' : 'bg-[#9aa6bd]'}`}>
          <span className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
        </span>
        <span className={on ? 'text-ok' : 'text-mute'}>{on ? 'On' : 'Off'}</span>
      </button>
      {t.pushError && <span className="text-[13px] text-bad">Not sent to the shop. Open the shop and press Send plan again.</span>}
      {error && <span className="max-w-xs text-[13px] text-bad">{error}</span>}
    </span>
  );
}
