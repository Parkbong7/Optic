// Bill view (PDF p.2, p.6): items, tax, payments, balance, print (A4 and thermal), collect balance,
// cancel with a reason, and queue for WhatsApp. Shared by Billing, Invoices and customer profiles.

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { InvoiceA4, InvoiceReceipt } from '../../components/InvoiceDocument';
import { AsyncButton, Button, Chips, TextButton } from '../../components/ui/primitives';
import { Field, FieldGrid, FormModal, Input, Modal, Select, Textarea, useToast } from '../../components/ui/forms';
import { cancelInvoice, collectPayment, downloadInvoicePdf, queueInvoiceMessage, useDb } from '../../data/store';
import { useAccess } from '../../hooks/useAccess';
import { usePhone } from '../../hooks/useMedia';
import { balance, receiptsOf } from '../../lib/billing';
import { fmtDate, inr } from '../../lib/format';
import { invoiceView } from '../../lib/invoiceView';
import { newRequestId } from '../../lib/requestId';
import { ReceiptModal, type ReceiptRef } from './ReceiptModal';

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
  const [receipt, setReceipt] = useState<ReceiptRef | null>(null);
  const inv = s.invoices.find((x) => x.id === invoiceId) ?? null;
  const cust = inv ? s.customers.find((c) => c.id === inv.cust) : undefined;

  useEffect(() => {
    if (!invoiceId) {
      setActual(false);
      setCollecting(false);
      setCancelling(false);
      setReceipt(null);
    }
  }, [invoiceId]);

  if (!inv) return <Modal open={false} onClose={onClose} title="Bill">{null}</Modal>;

  const b = balance(inv);
  const v = invoiceView(inv, s.company, cust, s.orders);
  const fit = phone && layout === 'A4' && !actual;
  const later = receiptsOf(inv);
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
            {!inv.cancelled && cust?.optIn && can('invoices', 2) && (
              <AsyncButton icon="wa" busyText="Sending…" onClick={() => queueInvoiceMessage(inv.id).then((msg) => toast.show(msg))}>
                Send on WhatsApp
              </AsyncButton>
            )}
            <AsyncButton busyText="Preparing…" onClick={() => downloadInvoicePdf(inv.id).then((err) => err && toast.show(err))}>Download PDF</AsyncButton>
            <Button onClick={() => window.print()}>Print</Button>
            {!phone && <Button variant="primary" onClick={onClose}>Done</Button>}
          </>
        }
      >
        {later.length > 0 && (
          <div className="mb-4 rounded-lg border border-line p-3">
            <p className="text-sm font-semibold">Balance paid later, on separate receipts</p>
            <ul className="mt-1.5 grid gap-1">
              {later.map((p) => (
                <li key={p.no} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
                  <TextButton className="num" onClick={() => setReceipt({ invoiceId: inv.id, no: p.no! })}>{p.no}</TextButton>
                  <span className="text-mute">{fmtDate(p.date)} · {p.mode}</span>
                  <span className="num ml-auto font-semibold">{inr(p.amt)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 border-t border-line pt-2 text-sm">{b > 0 ? <>Balance now: <b className="num text-bad">{inr(b)}</b></> : <b className="text-ok">Fully paid</b>}</p>
          </div>
        )}
        <div className="-m-5 overflow-x-auto bg-wash p-4 max-sm:-m-4 max-sm:p-3">
          <div className={`mx-auto shadow-[0_2px_16px_#0a1d4722] ${layout === 'Thermal' ? 'w-[300px]' : 'min-w-[720px]'}`} style={fit ? { zoom: (window.innerWidth - 24) / 720 } : undefined}>{bill}</div>
        </div>
      </Modal>

      {/* The printed copy sits outside the app, so long bills flow over pages and nothing else prints. */}
      {/* While a receipt is open, only the receipt prints. */}
      {!receipt && createPortal(<div className="print-root" data-layout={layout === 'Thermal' ? 'thermal' : 'a4'}>{bill}</div>, document.body)}

      <CollectModal
        open={collecting}
        balanceDue={b}
        invoiceNo={inv.no}
        onClose={() => setCollecting(false)}
        onSaved={(no) => {
          toast.show(`Payment saved on receipt ${no}`);
          setReceipt({ invoiceId: inv.id, no });
        }}
        invoiceId={inv.id}
      />
      <ReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />
      <CancelModal open={cancelling} invoiceNo={inv.no} onClose={() => setCancelling(false)} invoiceId={inv.id} onDone={onClose} />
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
  onSaved: (receiptNo: string) => void;
}) {
  const s = useDb();
  // One ID per opening of the form: a second tap, or a retry after a slow answer, saves one receipt.
  const reqId = useRef(newRequestId());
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
      reqId.current = newRequestId();
    }
  }, [open]);
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={`Collect balance for ${invoiceNo}`}
      submitLabel="Save and make receipt"
      error={serverError ?? errors.amt?.message ?? null}
      onSubmit={() =>
        handleSubmit(async (v) => {
          const r = await collectPayment(invoiceId, Number(v.amt), v.mode, reqId.current);
          if ('error' in r) return setServerError(r.error);
          onClose();
          onSaved(r.receipt);
        }, () => setServerError(null))()
      }
    >
      <p className="mb-3 text-sm text-mute">A new receipt with its own number is made for this payment, dated today. The bill itself is not changed.</p>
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
      <Field label="Reason" error={errors.why?.message}>
        <Textarea {...register('why')} />
      </Field>
    </FormModal>
  );
}
