// Bill view (PDF p.2, p.6): items, tax, payments, balance, print (A4 and thermal), collect balance,
// cancel with a reason, and queue for WhatsApp. Shared by Billing, Invoices and customer profiles.

import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button, Chips, Status } from '../../components/ui/primitives';
import { Field, FieldGrid, FormModal, Input, Modal, Select, Table, Textarea, useToast } from '../../components/ui/forms';
import { cancelInvoice, collectPayment, queueInvoiceMessage, useDb } from '../../data/store';
import { useAccess } from '../../hooks/useAccess';
import { balance, invoiceStatus, paid } from '../../lib/billing';
import { fmtDate, inr } from '../../lib/format';
import { groupSum } from '../../lib/util';

type Layout = 'A4' | 'Thermal';

export function InvoiceModal({ invoiceId, onClose }: { invoiceId: string | null; onClose: () => void }) {
  const s = useDb();
  const { can } = useAccess();
  const toast = useToast();
  const [layout, setLayout] = useState<Layout>('A4');
  const [collecting, setCollecting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const inv = s.invoices.find((x) => x.id === invoiceId) ?? null;
  const cust = inv ? s.customers.find((c) => c.id === inv.cust) : undefined;

  useEffect(() => {
    if (!invoiceId) {
      setCollecting(false);
      setCancelling(false);
    }
  }, [invoiceId]);

  if (!inv) return <Modal open={false} onClose={onClose} title="Bill">{null}</Modal>;

  const rates = groupSum(
    inv.lines.filter((l) => l.tax),
    (l) => String(l.rate),
    (l) => l.tax,
  ).sort((a, b) => Number(a[0]) - Number(b[0]));
  const b = balance(inv);
  const status = invoiceStatus(inv);

  return (
    <>
      <Modal
        open={!!invoiceId}
        onClose={onClose}
        wide
        title={`${inv.gst ? 'Tax invoice' : 'Bill'} ${inv.no}`}
        footer={
          <>
            <div className="no-print mr-auto flex items-center gap-2">
              <span className="text-sm text-mute">Print as</span>
              <Chips value={layout} options={['A4', 'Thermal'] as const} onChange={setLayout} label="Print layout" />
            </div>
            {!inv.cancelled && can('invoices', 2) && (
              <Button variant="danger" onClick={() => setCancelling(true)}>Cancel bill</Button>
            )}
            {b > 0 && can('invoices', 2) && (
              <Button onClick={() => setCollecting(true)}>Collect balance</Button>
            )}
            {!inv.cancelled && cust?.optIn && can('invoices', 2) && (
              <Button
                icon="wa"
                onClick={() => {
                  toast.show('Sending…');
                  void queueInvoiceMessage(inv.id).then((msg) => toast.show(msg));
                }}
              >
                Send on WhatsApp
              </Button>
            )}
            <Button onClick={() => window.print()}>Print</Button>
            <Button variant="primary" onClick={onClose}>Done</Button>
          </>
        }
      >
        <div className={`print-area mx-auto ${layout === 'Thermal' ? 'max-w-[300px]' : ''}`} data-layout={layout === 'Thermal' ? 'thermal' : 'a4'}>
          <div className="mb-3.5 flex flex-wrap justify-between gap-3.5">
            <div>
              {s.company.logo && <img src={s.company.logo} alt="" className="mb-1.5 h-[46px] object-contain" />}
              <h2 className="text-lg">{s.company.name}</h2>
              <p className="text-sm text-mute">
                {s.company.address}
                <br />
                {s.company.phone}
                {inv.gst && (
                  <>
                    <br />GSTIN {s.company.gstin}
                  </>
                )}
              </p>
            </div>
            <div className="text-sm">
              <p>
                <b>{inv.gst ? 'Tax invoice' : 'Bill without GST'}</b>
                <br />
                <span className="num">{inv.no}</span>
                <br />
                {fmtDate(inv.date)}
                <br />
                <Status label={status} />
                {inv.cancelled && inv.why && <><br /><span className="text-bad">Reason: {inv.why}</span></>}
              </p>
            </div>
          </div>
          <p className="mb-2.5 text-sm">
            <b>Bill to:</b> {cust?.name ?? 'Walk-in customer'}
            {cust ? `, ${cust.phone}` : ''}
          </p>

          <Table
            heads={['Item', ...(inv.gst ? ['HSN'] : []), { label: 'Qty', right: true }, { label: 'Price', right: true }, ...(inv.gst ? [{ label: 'Taxable', right: true }, { label: 'GST', right: true }] : []), { label: 'Amount', right: true }]}
            rows={inv.lines.map((l) => [
              l.name,
              ...(inv.gst ? [l.hsn] : []),
              l.qty,
              inr(l.price, 2),
              ...(inv.gst ? [inr(l.taxable, 2), `${l.rate}%`] : []),
              inr(l.taxable + l.tax, 2),
            ])}
          />

          <div className="num ml-auto mt-3 grid max-w-[320px] gap-1 text-sm">
            {inv.disc > 0 && <Row label="Discount (included above)" value={inr(inv.disc, 2)} />}
            {inv.gst && <Row label="Taxable value" value={inr(inv.taxable, 2)} />}
            {rates.map(([r, t]) => (
              <span key={r} className="contents">
                <Row label={`CGST ${Number(r) / 2}%`} value={inr(t / 2, 2)} />
                <Row label={`SGST ${Number(r) / 2}%`} value={inr(t / 2, 2)} />
              </span>
            ))}
            {inv.round !== 0 && <Row label="Round off" value={inr(inv.round, 2)} />}
            <div className="flex justify-between border-t border-line pt-2 text-lg font-bold"><span>Total</span><span>{inr(inv.total)}</span></div>
            <Row label="Paid" value={inr(paid(inv))} />
            {b > 0 && <Row label="Balance" value={inr(b)} strong />}
          </div>
          <p className="mt-4 text-sm text-mute">{s.company.terms}</p>
        </div>
      </Modal>

      <CollectModal open={collecting} balanceDue={b} invoiceNo={inv.no} onClose={() => setCollecting(false)} onSaved={() => toast.show('Payment saved')} invoiceId={inv.id} />
      <CancelModal open={cancelling} invoiceNo={inv.no} onClose={() => setCancelling(false)} invoiceId={inv.id} onDone={onClose} />
    </>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-2.5 ${strong ? 'font-bold' : ''}`}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

const collectSchema = (max: number) =>
  z.object({
    amt: z
      .string()
      .refine((v) => Number(v) > 0 && Number(v) <= max, `Enter an amount from 1 to ${max}.`),
    mode: z.string().min(1),
  });

function CollectModal({ open, balanceDue, invoiceNo, invoiceId, onClose, onSaved }: {
  open: boolean;
  balanceDue: number;
  invoiceNo: string;
  invoiceId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const s = useDb();
  const schema = collectSchema(balanceDue);
  type V = z.infer<typeof schema>;
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, reset, formState: { errors } } = useForm<V>({
    resolver: zodResolver(schema),
    defaultValues: { amt: String(balanceDue), mode: s.masters.modes[0] ?? 'Cash' },
  });
  useEffect(() => {
    if (open) {
      reset({ amt: String(balanceDue), mode: s.masters.modes[0] ?? 'Cash' });
      setServerError(null);
    }
  }, [open]);
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={`Collect balance for ${invoiceNo}`}
      submitLabel="Save payment"
      error={serverError ?? errors.amt?.message ?? null}
      onSubmit={() =>
        void handleSubmit(async (v) => {
          const err = await collectPayment(invoiceId, Number(v.amt), v.mode);
          if (err) return setServerError(err);
          onSaved();
          onClose();
        }, () => setServerError(null))()
      }
    >
      <FieldGrid>
        <Field label="Amount (₹)" error={errors.amt?.message}>
          <Input type="number" min={1} max={balanceDue} {...register('amt')} />
        </Field>
        <Field label="Mode">
          <Select {...register('mode')}>
            {s.masters.modes.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </Select>
        </Field>
      </FieldGrid>
    </FormModal>
  );
}

const cancelSchema = z.object({ why: z.string().trim().min(3, 'Enter a reason, at least 3 characters.') });

function CancelModal({ open, invoiceNo, invoiceId, onClose, onDone }: {
  open: boolean;
  invoiceNo: string;
  invoiceId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const { register, handleSubmit, reset, formState: { errors } } = useForm<z.infer<typeof cancelSchema>>({
    resolver: zodResolver(cancelSchema),
    defaultValues: { why: '' },
  });
  useEffect(() => {
    if (open) reset({ why: '' });
  }, [open, reset]);
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={`Cancel ${invoiceNo}?`}
      submitLabel="Cancel this bill"
      error={errors.why?.message ?? null}
      onSubmit={() =>
        void handleSubmit(async (v) => {
          const err = await cancelInvoice(invoiceId, v.why);
          if (err) return toast.show(err);
          toast.show('Bill cancelled and stock returned');
          onClose();
          onDone();
        })()
      }
    >
      <p className="mb-3">The bill number is kept, the items return to stock, and the bill leaves the sales reports.</p>
      <Field label="Reason" error={errors.why?.message}>
        <Textarea {...register('why')} />
      </Field>
    </FormModal>
  );
}
