// Settings, UPI QR: the shop's UPI ID, for the QR code shown when a customer pays by UPI.

import { useState } from 'react';
import { Button, Card } from '../../components/ui/primitives';
import { Field, FieldGrid, Input, Select, useToast } from '../../components/ui/forms';
import { UpiQrCode } from '../../components/UpiQr';
import { saveUpiQr, useDb } from '../../data/store';
import { useAccess } from '../../hooks/useAccess';
import { isUpiId, upiLink } from '../../lib/upi';
import type { UpiQrSettings } from '../../types';

export function UpiQrTab() {
  const s = useDb();
  const { can } = useAccess();
  const toast = useToast();
  const edit = can('setup', 2);
  const modes = s.masters.modes;
  const [q, setQ] = useState<UpiQrSettings>(() => s.upiQr ?? { vpa: '', name: s.company.name, mode: modes.includes('UPI') ? 'UPI' : (modes[0] ?? '') });
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<UpiQrSettings>) => setQ((x) => ({ ...x, ...patch }));
  const clean = { ...q, vpa: q.vpa.trim(), name: q.name.trim() };

  return (
    <Card>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const err = !clean.vpa ? null : !isUpiId(clean.vpa) ? 'Enter the UPI ID as your UPI app shows it, such as shopname@okhdfcbank.' : !clean.name ? 'Enter the shop name.' : null;
          setError(err);
          if (err) return;
          setQ(clean);
          saveUpiQr(clean);
          toast.show('Settings saved');
        }}
      >
        <FieldGrid>
          <Field label="Shop’s UPI ID" hint="Leave empty to stop showing the QR code.">
            <Input placeholder="shopname@okhdfcbank" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={q.vpa} disabled={!edit} onChange={(e) => set({ vpa: e.target.value })} />
          </Field>
          <Field label="Name shown to the customer"><Input value={q.name} disabled={!edit} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label="Show the QR code for this payment mode">
            <Select value={q.mode} disabled={!edit} onChange={(e) => set({ mode: e.target.value })}>
              {modes.map((m) => <option key={m}>{m}</option>)}
            </Select>
          </Field>
        </FieldGrid>
        {isUpiId(clean.vpa) && (
          <div className="mt-4 flex flex-wrap items-center gap-4">
            <UpiQrCode link={upiLink(clean)} label={`UPI QR code for ${clean.vpa}`} className="w-44" />
            <p className="min-w-[200px] flex-1 text-sm">
              <b>Check it before you save.</b> Scan this with a UPI app and pay ₹1. It must reach the shop’s bank account. If the UPI ID is
              wrong, customers will pay someone else.
            </p>
          </div>
        )}
        {error && <p role="alert" className="mt-3 font-semibold text-bad">{error}</p>}
        <div className="mt-4"><Button type="submit" variant="primary" disabled={!edit}>Save UPI QR settings</Button></div>
      </form>
    </Card>
  );
}
