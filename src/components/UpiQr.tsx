// The shop's own UPI QR code, with the amount filled in. The app cannot see the money arrive: staff check the
// shop's phone or soundbox, and only then save the bill or receipt.

import { useEffect, useMemo, useState } from 'react';
import { AsyncButton, Button } from './ui/primitives';
import { Modal } from './ui/forms';
import { useDb } from '../data/store';
import { inr } from '../lib/format';
import { qrPath, upiLink } from '../lib/upi';

export function UpiQrCode({ link, label, className = '' }: { link: string; label: string; className?: string }) {
  const { size, d } = useMemo(() => qrPath(link), [link]);
  // Four empty squares on every side: scanners need the white border.
  return (
    <svg role="img" aria-label={label} viewBox={`-4 -4 ${size + 8} ${size + 8}`} shapeRendering="crispEdges" className={`rounded-xl border border-line bg-white ${className}`}>
      <path d={d} fill="#000" />
    </svg>
  );
}

/** One UPI payment to take. `id` becomes the ID of the bill or receipt, so saving twice makes one. */
export interface QrJob {
  id: string;
  amt: number;
  note?: string;
}

export function UpiQrModal({ job, onClose, onReceived, onMachine }: {
  job: QrJob | null;
  onClose: () => void;
  /** Saves the bill or receipt. Returns an error text, which is shown here. */
  onReceived: (id: string) => Promise<string | null>;
  /** Takes this payment on the card machine instead. */
  onMachine?: () => void;
}) {
  const s = useDb();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => setError(null), [job?.id]);
  const q = s.upiQr;
  const amount = job ? inr(job.amt, job.amt % 1 ? 2 : 0) : '';
  return (
    <Modal
      open={!!job && !!q}
      onClose={() => !saving && onClose()}
      title="Pay by UPI"
      footer={
        <>
          <Button disabled={saving} onClick={onClose}>Go back</Button>
          {onMachine && <Button disabled={saving} onClick={onMachine}>Send to machine</Button>}
          <AsyncButton
            variant="primary"
            busyText="Saving…"
            onClick={async () => {
              setError(null);
              setSaving(true);
              try {
                setError(await onReceived(job!.id));
              } finally {
                setSaving(false);
              }
            }}
          >
            Payment received
          </AsyncButton>
        </>
      }
    >
      {job && q && (
        <div className="text-center">
          <strong className="num block text-[34px] leading-tight">{amount}</strong>
          <UpiQrCode
            link={upiLink({ vpa: q.vpa, name: q.name, amt: job.amt, note: job.note })}
            label={`UPI QR code to pay ${amount} to ${q.name}`}
            className="mx-auto my-3 w-full max-w-[280px] max-sm:my-2 max-sm:max-w-[190px]"
          />
          <p className="font-semibold">{q.name}</p>
          <p className="text-sm break-all text-mute">{q.vpa}</p>
          <p className="mt-3 rounded-lg bg-blue2 px-3 py-2 text-sm">
            Check that {amount} has come on the shop’s phone or soundbox, then press <b>Payment received</b>. This screen cannot see the payment.
          </p>
          {error && (
            <p role="alert" className="mt-3 font-semibold text-bad">
              Not saved: {error} If the customer has already paid, do not ask them to pay again.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
