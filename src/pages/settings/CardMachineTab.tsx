// Settings, Card machine: the shop's Paytm and Pine Labs machines. The secret keys are not here: they are set
// on the server (functions/README.md, "Card machines").

import { useState } from 'react';
import { Button, Card, TextButton } from '../../components/ui/primitives';
import { Check, Field, FieldGrid, Input, Select, useToast } from '../../components/ui/forms';
import { saveCardMachine, useDb } from '../../data/store';
import { useAccess } from '../../hooks/useAccess';
import { newRequestId } from '../../lib/requestId';
import type { CardMachine, CardMachineSettings } from '../../types';

/** The first thing wrong with the settings, or null. An unfinished setup can be saved while it is switched off. */
export function machineSettingsError(c: CardMachineSettings): string | null {
  if (!c.on) return null;
  if (!c.machines.length) return 'Add a machine first.';
  if (c.card === c.upi) return 'Choose two different payment modes for card and UPI.';
  for (const m of c.machines) {
    if (!m.name) return 'Give every machine a name.';
    if (m.provider === 'paytm' && (!c.paytmMid || !m.code)) return 'Enter the Paytm MID and the terminal ID (TID) of each Paytm machine.';
    if (m.provider === 'pinelabs' && ![c.pineMerchantId, m.code, m.store].every((v) => /^\d+$/.test(v))) {
      return 'Enter the Pine Labs Merchant ID, and the Client ID and Store ID of each Pine Labs machine. All are numbers.';
    }
  }
  return null;
}

export function CardMachineTab() {
  const s = useDb();
  const { can } = useAccess();
  const toast = useToast();
  const edit = can('setup', 2);
  const modes = s.masters.modes;
  const [c, setC] = useState<CardMachineSettings>(
    () =>
      s.cardMachine ?? {
        on: false,
        test: true,
        card: modes.includes('Card') ? 'Card' : (modes[0] ?? ''),
        upi: modes.includes('UPI') ? 'UPI' : (modes[1] ?? ''),
        paytmMid: '',
        pineMerchantId: '',
        machines: [],
      },
  );
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<CardMachineSettings>) => setC((x) => ({ ...x, ...patch }));
  const setMachine = (id: string, patch: Partial<CardMachine>) => set({ machines: c.machines.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
  const has = (p: CardMachine['provider']) => c.machines.some((m) => m.provider === p);

  return (
    <Card>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const clean: CardMachineSettings = {
            ...c,
            paytmMid: c.paytmMid.trim(),
            pineMerchantId: c.pineMerchantId.trim(),
            machines: c.machines.map((m) => ({ ...m, name: m.name.trim(), code: m.code.trim(), store: m.store.trim() })),
          };
          const err = machineSettingsError(clean);
          setError(err);
          if (err) return;
          setC(clean);
          saveCardMachine(clean);
          toast.show('Settings saved');
        }}
      >
        <div className="grid gap-1">
          <Check label="Send card and UPI payments to the card machine" checked={c.on} disabled={!edit} onChange={(e) => set({ on: e.target.checked })} />
          <Check label="Test mode (no real money)" checked={c.test} disabled={!edit} onChange={(e) => set({ test: e.target.checked })} />
        </div>
        <FieldGrid>
          <Field label="Card payments are saved as">
            <Select value={c.card} disabled={!edit} onChange={(e) => set({ card: e.target.value })}>
              {modes.map((m) => <option key={m}>{m}</option>)}
            </Select>
          </Field>
          <Field label="UPI payments are saved as">
            <Select value={c.upi} disabled={!edit} onChange={(e) => set({ upi: e.target.value })}>
              {modes.map((m) => <option key={m}>{m}</option>)}
            </Select>
          </Field>
          {has('paytm') && (
            <Field label="Paytm merchant ID (MID)"><Input value={c.paytmMid} disabled={!edit} onChange={(e) => set({ paytmMid: e.target.value })} /></Field>
          )}
          {has('pinelabs') && (
            <Field label="Pine Labs Merchant ID"><Input inputMode="numeric" value={c.pineMerchantId} disabled={!edit} onChange={(e) => set({ pineMerchantId: e.target.value })} /></Field>
          )}
        </FieldGrid>

        {c.machines.map((m, i) => (
          <fieldset key={m.id} className="mt-4 rounded-xl border border-line p-3.5">
            <legend className="px-1.5 font-semibold">Machine {i + 1}</legend>
            <FieldGrid>
              <Field label="Name"><Input placeholder="Counter 1" value={m.name} disabled={!edit} onChange={(e) => setMachine(m.id, { name: e.target.value })} /></Field>
              <Field label="Company">
                <Select value={m.provider} disabled={!edit} onChange={(e) => setMachine(m.id, { provider: e.target.value as CardMachine['provider'] })}>
                  <option value="paytm">Paytm</option>
                  <option value="pinelabs">Pine Labs</option>
                </Select>
              </Field>
              <Field label={m.provider === 'paytm' ? 'Terminal ID (TID)' : 'Client ID'}><Input value={m.code} disabled={!edit} onChange={(e) => setMachine(m.id, { code: e.target.value })} /></Field>
              {m.provider === 'pinelabs' && (
                <Field label="Store ID"><Input inputMode="numeric" value={m.store} disabled={!edit} onChange={(e) => setMachine(m.id, { store: e.target.value })} /></Field>
              )}
            </FieldGrid>
            {edit && <div className="mt-2 text-sm"><TextButton onClick={() => set({ machines: c.machines.filter((x) => x.id !== m.id) })}>Remove this machine</TextButton></div>}
          </fieldset>
        ))}
        {edit && (
          <div className="mt-4">
            <Button icon="plus" onClick={() => set({ machines: [...c.machines, { id: newRequestId(), name: '', provider: 'paytm', code: '', store: '' }] })}>Add a machine</Button>
          </div>
        )}
        <p className="mt-4 text-sm text-mute">
          Paytm or Pine Labs gives you these IDs when they switch on billing integration for your machine. They also give a secret key. Never
          type it here: your software provider sets it on the server.
        </p>
        {error && <p role="alert" className="mt-3 font-semibold text-bad">{error}</p>}
        <div className="mt-4"><Button type="submit" variant="primary" disabled={!edit}>Save card machine settings</Button></div>
      </form>
    </Card>
  );
}
