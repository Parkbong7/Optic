// Lens orders (PDF p.2, p.6): each pair moves through ordered, in lab, fitting, ready, delivered.
// Moving to Ready queues a pickup message when the customer agreed to WhatsApp (PDF p.2).

import { useEffect, useState, useRef } from 'react';
import { newRequestId } from '../../lib/requestId';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { PageHeader, Button, Chips, Status } from '../../components/ui/primitives';
import { Field, FieldGrid, FormModal, Input, Select, useToast } from '../../components/ui/forms';
import { CustomerLink } from '../../components/CustomerLink';
import { ORDER_FLOW, advanceOrder, orderNo, saveCustomer, saveLensOrder, useDb } from '../../data/store';
import { useAccess } from '../../hooks/useAccess';
import { addDays, digits, fmtShort, today } from '../../lib/format';

const NEXT_LABEL = ['Send to lab', 'Start fitting', 'Mark ready', 'Mark delivered'] as const;

export function LensOrdersPage() {
  const s = useDb();
  const { can } = useAccess();
  const toast = useToast();
  const now = today();
  const [adding, setAdding] = useState(false);
  const count = (st: string) => s.orders.filter((o) => o.status === st).length;
  // Phones show one stage at a time, starting with the first that has work in it.
  const [stage, setStage] = useState<(typeof ORDER_FLOW)[number]>(() => ORDER_FLOW.find((st) => count(st) > 0) ?? 'Ordered');

  return (
    <>
      <PageHeader
        title="Lens orders"
        sub="Every pair from the lab order to delivery"
        actions={
          <Button variant="primary" icon="plus" disabled={!can('orders', 2)} onClick={() => setAdding(true)}>
            Create order
          </Button>
        }
      />
      <Chips className="mb-3.5 sm:hidden" value={stage} options={ORDER_FLOW} names={(st) => `${st} ${count(st)}`} onChange={setStage} label="Order stage" />
      <div className="grid gap-3 pb-2 sm:auto-cols-[minmax(200px,1fr)] sm:grid-flow-col sm:overflow-x-auto md:auto-cols-auto md:grid-flow-row md:grid-cols-5">
        {ORDER_FLOW.map((st, k) => {
          const items = s.orders.filter((o) => o.status === st);
          return (
            <section key={st} aria-label={`${st}, ${items.length} pairs`} className={`rounded-2xl bg-col p-2.5 max-sm:bg-transparent max-sm:p-0 ${st === stage ? '' : 'max-sm:hidden'}`}>
              <h2 className="flex items-center justify-between px-1.5 pt-1 pb-2.5 text-[15px] max-sm:hidden">
                <Status label={st} />
                <span className="text-mute">{items.length}</span>
              </h2>
              {items.map((o) => {
                const late = st !== 'Delivered' && o.due < now;
                return (
                  <article key={o.id} className="mb-2 rounded-[10px] border border-line bg-white p-3 max-sm:mb-2.5 max-sm:rounded-2xl max-sm:p-4">
                    <p className="num mb-0.5 text-xs font-semibold text-mute">{orderNo(o)}</p>
                    <CustomerLink id={o.cust} />
                    <p className="mt-0.5">{o.item}</p>
                    <p className="text-[13px] text-mute">{o.lab}</p>
                    <p className="my-1.5 text-[13px]">
                      {late ? (
                        <span className="inline-flex rounded-full bg-badb px-2.5 py-0.5 font-semibold text-bad">Late, due {fmtShort(o.due)}</span>
                      ) : (
                        <span className="text-mute">Due {fmtShort(o.due)}</span>
                      )}
                    </p>
                    {k < 4 && (
                      <Button
                        small
                        className="w-full max-sm:min-h-11"
                        disabled={!can('orders', 2)}
                        onClick={() => {
                          const next = advanceOrder(o.id);
                          if (!next) return;
                          const queued = next === 'Ready' && s.wa.ready && s.customers.find((c) => c.id === o.cust)?.optIn;
                          toast.show(queued ? 'Order is ready. Pickup message queued.' : `Moved to ${next.toLowerCase()}`);
                        }}
                        aria-label={`${NEXT_LABEL[k]}: ${o.item}`}
                      >
                        {NEXT_LABEL[k]}
                      </Button>
                    )}
                  </article>
                );
              })}
              {!items.length && <p className="px-1.5 py-1 text-[13px] text-mute max-sm:rounded-2xl max-sm:border max-sm:border-line max-sm:bg-white max-sm:py-10 max-sm:text-center max-sm:text-sm">No orders<span className="sm:hidden"> at this stage</span></p>}
            </section>
          );
        })}
      </div>
      <OrderFormModal open={adding} onClose={() => setAdding(false)} />
    </>
  );
}

const NEW = '__new';

const schema = z
  .object({
    cust: z.string().min(1, 'Choose a customer.'),
    newName: z.string().trim().max(60, 'Keep the name under 60 characters.'),
    newPhone: z.string(),
    item: z.string().trim().min(1, 'Enter the product details.'),
    lab: z.string().trim().min(1, 'Enter the lab.'),
    due: z.string().min(1, 'Choose the delivery date.'),
  })
  .superRefine((v, ctx) => {
    if (v.cust !== NEW) return;
    if (!v.newName) ctx.addIssue({ code: 'custom', path: ['newName'], message: 'Enter the customer name.' });
    if (digits(v.newPhone).length < 10) ctx.addIssue({ code: 'custom', path: ['newPhone'], message: 'Enter a phone number with at least 10 digits.' });
  });
type Values = z.infer<typeof schema>;

function OrderFormModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useDb();
  const toast = useToast();
  const [serverError, setServerError] = useState<string | null>(null);
  // One ID per opening of the form: pressing Create twice, or a retry after a slow reply, saves one order.
  const reqId = useRef(newRequestId());
  const defaults: Values = { cust: '', newName: '', newPhone: '', item: '', lab: s.suppliers[0]?.name ?? '', due: addDays(today(), 3) };
  const { register, handleSubmit, reset, watch, setValue, formState: { errors } } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: defaults });
  useEffect(() => {
    if (open) {
      reset(defaults);
      setServerError(null);
      reqId.current = newRequestId();
    }
  }, [open]);
  const adding = watch('cust') === NEW;
  const lenses = s.products.filter((p) => /lenses$/.test(p.cat) && p.cat !== 'Contact lenses');
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title="Create lens order"
      submitLabel="Create order"
      error={serverError ?? Object.values(errors).find((e) => e?.message)?.message ?? null}
      onSubmit={() =>
        handleSubmit(async (v) => {
          let cust = v.cust;
          if (cust === NEW) {
            // A customer made here has not agreed to WhatsApp messages yet; that is set on their profile.
            const made = saveCustomer({ name: v.newName, phone: v.newPhone, born: 0, city: '', note: '', optIn: false });
            if ('error' in made) return setServerError(made.error);
            cust = made.id;
            // If the order then fails, trying again uses this customer instead of adding them twice.
            setValue('cust', made.id);
          }
          const err = await saveLensOrder({ cust, item: v.item, lab: v.lab, due: v.due }, reqId.current);
          if (err) return setServerError(err);
          toast.show('Lens order created');
          onClose();
        })()
      }
    >
      <FieldGrid>
        <Field label="Customer" error={errors.cust?.message}>
          <Select {...register('cust')}>
            <option value="">Choose a customer</option>
            <option value={NEW}>+ New customer</option>
            {[...s.customers].sort((a, b) => a.name.localeCompare(b.name)).map((c) => (
              <option key={c.id} value={c.id}>{c.name}, {c.phone.slice(-5)}</option>
            ))}
          </Select>
        </Field>
        {adding && (
          <>
            <Field label="Customer name" error={errors.newName?.message}><Input autoComplete="off" {...register('newName')} /></Field>
            <Field label="WhatsApp number" error={errors.newPhone?.message}><Input inputMode="tel" {...register('newPhone')} /></Field>
          </>
        )}
        <Field label="Product details" error={errors.item?.message}>
          <Input list="lens-items" placeholder="e.g. Single vision blue-cut" {...register('item')} />
          <datalist id="lens-items">{lenses.map((p) => <option key={p.id} value={p.name} />)}</datalist>
        </Field>
        <Field label="Lab" error={errors.lab?.message}>
          <Input list="lens-labs" {...register('lab')} />
          <datalist id="lens-labs">{s.suppliers.map((x) => <option key={x.id} value={x.name} />)}</datalist>
        </Field>
        <Field label="Delivery date" error={errors.due?.message}><Input type="date" min={today()} {...register('due')} /></Field>
      </FieldGrid>
    </FormModal>
  );
}
