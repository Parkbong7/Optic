// Bill view (PDF p.2, p.6): items, tax, payments, balance, print (A4 and thermal), collect balance,
// cancel with a reason, and queue for WhatsApp. Shared by Billing, Invoices and customer profiles.

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { MachineModal } from '../../components/CardMachine';
import { UpiQrModal, type QrJob } from '../../components/UpiQr';
import { InvoiceA4, InvoiceReceipt } from '../../components/InvoiceDocument';
import { AsyncButton, Button, Chips, TextButton } from '../../components/ui/primitives';
import { Field, FieldGrid, FormModal, Input, Modal, Select, Textarea, useToast } from '../../components/ui/forms';
import { cancelInvoice, collectPayment, downloadInvoicePdf, queueInvoiceMessage, sendBalanceReminder, useDb, usesMachine, usesUpiQr, type MachineJob } from '../../data/store';
import { useAccess } from '../../hooks/useAccess';
import { usePhone } from '../../hooks/useMedia';
import { balance } from '../../lib/billing';
import { billedTo, remindedToday } from '../../lib/domain';
import { inr, r2 } from '../../lib/format';
import { invoiceView } from '../../lib/invoiceView';
import { printsByShare } from '../../lib/print';
import { newRequestId } from '../../lib/requestId';
import type { Pay } from '../../types';

type Layout = 'A4' | 'Thermal';

export function InvoiceModal({ invoiceId, onClose }: { invoiceId: string | null; onClose: () => void }) {
  const s = useDb();
  const { can } = useAccess();
  const toast = useToast();
  const [layout, setLayout] = useState<Layout>('A4');
  // Phones: the A4 page is shrunk to the screen width; a tap switches to full size.
  const phone = usePhone();
  const [actual, setActual] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const inv = s.invoices.find((x) => x.id === invoiceId) ?? null;
  const cust = inv ? s.customers.find((c) => c.id === inv.cust) : undefined;

  useEffect(() => {
    if (!invoiceId) {
      setActual(false);
      setCollecting(false);
      setCancelling(false);
    }
  }, [invoiceId]);

  if (!inv) return <Modal open={false} onClose={onClose} title="Bill">{null}</Modal>;

  const b = balance(inv);
  const v = invoiceView(inv, s.company, billedTo(s, inv), s.orders);
  // Phones print the A4 PDF from their share menu; the thermal slip has no PDF, so it prints from the page.
  const print = async () => {
    if (layout !== 'A4' || !printsByShare()) return window.print();
    toast.show("Choose Print, or your printer's app");
    const err = await downloadInvoicePdf(inv.id, true);
    if (err) toast.show(err);
  };
  const fit = phone && layout === 'A4' && !actual;
  const bill = layout === 'Thermal' ? <InvoiceReceipt v={v} company={s.company} /> : <InvoiceA4 v={v} company={s.company} />;

  return (
    <>
      <Modal
        open={!!invoiceId}
        onClose={onClose}
        wide
        title={`${inv.gst ? 'Tax invoice' : 'Bill'} ${inv.no}`}
        footer={
          <>
            <div className="mr-auto flex items-center gap-2 max-sm:w-full">
              <span className="text-sm whitespace-nowrap text-mute">Print as</span>
              <Chips value={layout} options={['A4', 'Thermal'] as const} onChange={setLayout} label="Print layout" />
              {phone && layout === 'A4' && (
                <TextButton className="ml-auto text-sm" onClick={() => setActual((x) => !x)}>{actual ? 'Fit to screen' : 'Full size'}</TextButton>
              )}
            </div>
            {!inv.cancelled && can('invoices', 2) && (
              <Button variant="danger" onClick={() => setCancelling(true)}>Cancel bill</Button>
            )}
            {b > 0 && can('invoices', 2) && (
              <Button onClick={() => setCollecting(true)}>Collect balance</Button>
            )}
            {b > 0 && cust?.optIn && can('invoices', 2) && (
              <AsyncButton icon="wa" busyText="Sending…" disabled={remindedToday(s, inv)} onClick={() => sendBalanceReminder(inv.id).then((msg) => toast.show(msg))}>
                {remindedToday(s, inv) ? 'Reminded today' : 'Send balance reminder'}
              </AsyncButton>
            )}
            {!inv.cancelled && cust?.optIn && can('invoices', 2) && (
              <AsyncButton icon="wa" busyText="Sending…" onClick={() => queueInvoiceMessage(inv.id).then((msg) => toast.show(msg))}>
                Send on WhatsApp
              </AsyncButton>
            )}
            <AsyncButton busyText="Preparing…" onClick={() => downloadInvoicePdf(inv.id).then((err) => err && toast.show(err))}>Download PDF</AsyncButton>
            <AsyncButton busyText="Preparing…" onClick={print}>Print</AsyncButton>
            {!phone && <Button variant="primary" onClick={onClose}>Done</Button>}
          </>
        }
      >
        <div className="-m-5 overflow-x-auto bg-wash p-4 max-sm:-m-4 max-sm:p-3">
          <div className={`mx-auto shadow-[0_2px_16px_#0a1d4722] ${layout === 'Thermal' ? 'w-[300px]' : 'min-w-[720px]'}`} style={fit ? { zoom: (window.innerWidth - 24) / 720 } : undefined}>{bill}</div>
        </div>
      </Modal>

      {/* The printed copy sits outside the app, so long bills flow over pages and nothing else prints. */}
      {createPortal(<div className="print-root" data-layout={layout === 'Thermal' ? 'thermal' : 'a4'}>{bill}</div>, document.body)}

      <CollectModal
        open={collecting}
        balanceDue={b}
        invoiceNo={inv.no}
        onClose={() => setCollecting(false)}
        onSaved={(amt) => {
          const left = r2(b - amt);
          const paise = (n: number) => inr(n, n % 1 ? 2 : 0);
          toast.show(`${paise(amt)} added to the bill. ${left > 0 ? `Balance now ${paise(left)}` : 'Fully paid'}`);
        }}
        invoiceId={inv.id}
      />
      <CancelModal open={cancelling} invoiceNo={inv.no} onClose={() => setCancelling(false)} invoiceId={inv.id} onDone={onClose} onMachine={inv.pays.filter((p) => p.via)} />
    </>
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
  onSaved: (amt: number) => void;
}) {
  const s = useDb();
  // One ID per opening of the form: a second tap, or a retry after a slow answer, saves one payment.
  const reqId = useRef(newRequestId());
  const schema = collectSchema(balanceDue);
  type V = z.infer<typeof schema>;
  const [serverError, setServerError] = useState<string | null>(null);
  const [job, setJob] = useState<MachineJob | null>(null);
  const [qr, setQr] = useState<{ job: QrJob; mode: string } | null>(null);
  const toMachine = (amt: number, mode: string) => setJob({ id: newRequestId(), kind: 'receipt', amt, mode, input: { invoiceId, amt, mode } });
  const save = async (amt: number, mode: string, id: string) => {
    const err = await collectPayment(invoiceId, amt, mode, id);
    if (err) return setServerError(err);
    setJob(null);
    onClose();
    onSaved(amt);
  };
  const { register, handleSubmit, reset, formState: { errors } } = useForm<V>({
    resolver: zodResolver(schema),
    defaultValues: { amt: String(balanceDue), mode: s.masters.modes[0] ?? 'Cash' },
  });
  useEffect(() => {
    if (open) {
      reset({ amt: String(balanceDue), mode: s.masters.modes[0] ?? 'Cash' });
      setServerError(null);
      reqId.current = newRequestId();
    }
  }, [open]);
  return (
    <>
    <FormModal
      open={open}
      onClose={onClose}
      title={`Collect balance for ${invoiceNo}`}
      submitLabel="Save payment"
      error={serverError ?? errors.amt?.message ?? null}
      onSubmit={() =>
        handleSubmit(async (v) => {
          setServerError(null);
          const amt = Number(v.amt);
          if (usesUpiQr(v.mode)) return setQr({ job: { id: newRequestId(), amt, note: invoiceNo }, mode: v.mode });
          if (usesMachine(v.mode)) return toMachine(amt, v.mode);
          return save(amt, v.mode, reqId.current);
        }, () => setServerError(null))()
      }
    >
      <p className="mb-3 text-sm text-mute">This payment is added to the bill with today's date. The bill then shows every payment and what is still due.</p>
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
    <UpiQrModal
      job={qr?.job ?? null}
      onClose={() => setQr(null)}
      onReceived={async (id) => {
        const err = await collectPayment(invoiceId, qr!.job.amt, qr!.mode, id);
        if (err) return err;
        setQr(null);
        onClose();
        onSaved(qr!.job.amt);
        return null;
      }}
      onMachine={
        qr && usesMachine(qr.mode)
          ? () => {
              toMachine(qr.job.amt, qr.mode);
              setQr(null);
            }
          : undefined
      }
    />
    <MachineModal
      job={job}
      onClose={() => setJob(null)}
      onSaved={(p) => {
        setJob(null);
        onClose();
        onSaved(p.amt);
      }}
      onManual={(id) => save(job!.amt, job!.mode, id)}
    />
    </>
  );
}

const cancelSchema = z.object({ why: z.string().trim().min(3, 'Enter a reason, at least 3 characters.') });

function CancelModal({ open, invoiceNo, invoiceId, onClose, onDone, onMachine }: {
  /** Payments taken on a card machine: cancelling the bill does not give that money back. */
  onMachine: Pay[];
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
        handleSubmit(async (v) => {
          const err = await cancelInvoice(invoiceId, v.why);
          if (err) return toast.show(err);
          toast.show('Bill cancelled and stock returned');
          onClose();
          onDone();
        })()
      }
    >
      <p className="mb-3">The bill number is kept, the items return to stock, and the bill leaves the sales reports.</p>
      {onMachine.length > 0 && (
        <p className="mb-3 font-semibold text-bad">
          {onMachine.map((p) => `${inr(p.amt)} was paid on the ${p.via} machine`).join(', ')}. Cancelling does not return it: refund it on the machine.
        </p>
      )}
      <Field label="Reason" error={errors.why?.message}>
        <Textarea {...register('why')} />
      </Field>
    </FormModal>
  );
}
