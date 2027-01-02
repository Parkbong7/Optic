// Billing (PDF p.3): pick a customer (power shown), add items, discount, full or advance payment,
// then Finish bill opens the GST popup. The bill saves in one step: number, stock, payment, lens orders.

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Button, Card, Chips, Empty, Pill, PageHeader, SearchBox, STATUS_TONE, TextButton } from '../../components/ui/primitives';
import { Field, Input, Modal, Pager, Select, usePages, useToast } from '../../components/ui/forms';
import { MachineModal } from '../../components/CardMachine';
import { UpiQrModal, type QrJob } from '../../components/UpiQr';
import { CustomerFormModal } from '../customers/CustomerForm';
import { CheckupFormModal } from '../customers/CheckupForm';
import { DeleteCheckupModal } from '../customers/DeleteCheckup';
import { InvoiceModal } from '../invoices/InvoiceModal';
import { addToCart, autoSendBill, billMachineJob, billPayments, changeCartQty, checkCart, clearCart, createInvoice, newCart, prepareBillSend, setCartPrice, updateCart, useDb, usesMachine, usesUpiQr, type MachineJob } from '../../data/store';
import { useAccess } from '../../hooks/useAccess';
import { useMedia } from '../../hooks/useMedia';
import { calc, discountOf, isLensProduct, splitPays, stockAt } from '../../lib/billing';
import { latestExam, stockStatus } from '../../lib/domain';
import { inr, pw, today } from '../../lib/format';
import { newRequestId } from '../../lib/requestId';
import type { Cart, CartLine, Exam, Product } from '../../types';

/** Item tiles on a page: fills whole rows of 2, 3 or 4 tiles. */
const TILES = 12;

export function BillingPage() {
  const s = useDb();
  const { can } = useAccess();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('All');
  const [gstOpen, setGstOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editExam, setEditExam] = useState<Exam>();
  const [dropExam, setDropExam] = useState<Exam>();
  const [billOpen, setBillOpen] = useState(false);
  const wide = useMedia('(min-width: 1280px)');
  const [invoiceId, setInvoiceId] = useState<string | null>(null);

  // A card or UPI part being taken on the card machine, with the GST choice it was made for.
  const [machine, setMachine] = useState<{ job: MachineJob; gst: boolean; upiPaid?: number } | null>(null);

  // A UPI part being taken with the QR code. `onMachine`: the card machine could take it instead.
  const [qr, setQr] = useState<{ job: QrJob; gst: boolean; mode: string; onMachine: boolean } | null>(null);

  const cart = s.cart ?? newCart();
  const editable = can('billing', 2);
  const stock = useMemo(() => stockAt(s.moves), [s.moves]);
  const products = s.products.filter(
    (p) =>
      (cat === 'All' || p.cat === cat) &&
      `${p.name} ${p.sku} ${p.brand}`.toLowerCase().includes(q.trim().toLowerCase()),
  );
  const { rows: tiles, ...pager } = usePages(products, TILES);
  useEffect(() => pager.setPage(0), [q, cat]);
  const discount = discountOf(cart.lines, cart.disc, cart.dt);
  const totals = calc(cart.lines, discount, false, s.products);
  const power = cart.cust ? latestExam(s, cart.cust) : undefined;
  const hasLens = cart.lines.some((l) => isLensProduct(s.products.find((p) => p.id === l.p)));
  const productById = (id: string) => s.products.find((p) => p.id === id);

  // Opened from a customer profile: ?cust=<id>
  useEffect(() => {
    const c = params.get('cust');
    if (c) {
      updateCart({ cust: c });
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  const addItem = (id: string) => {
    const err = addToCart(id);
    if (err) toast.show(err);
  };

  const billSaved = (id: string) => {
    setQr(null);
    setMachine(null);
    setBillOpen(false);
    toast.show('Bill saved');
    setInvoiceId(id);
    // The bill goes to the customer's WhatsApp by itself; the screen does not wait for it.
    void autoSendBill(id, can('invoices', 2)).then((msg) => msg && toast.show(msg));
  };

  const finish = () => {
    const check = checkCart(s.cart);
    if (!check.ok) return toast.show(check.message ?? 'Check the bill.');
    prepareBillSend();
    setGstOpen(true);
  };

  // Split payment: the first mode takes the rest, so picking the second mode there swaps the two.
  const otherModes = s.masters.modes.filter((m) => m !== cart.mode);
  const setMode = (mode: string) => updateCart(mode === cart.mode2 ? { mode, mode2: cart.mode } : { mode });

  const count = cart.lines.reduce((n, l) => n + l.qty, 0);
  const customer = cart.cust ? s.customers.find((c) => c.id === cart.cust)?.name ?? '' : 'Walk-in customer';
  const clear = cart.lines.length > 0 && editable ? <TextButton onClick={() => clearCart()}>Clear</TextButton> : null;

  const bill = (
    <>
      <div className="flex items-end gap-2">
        <Field label="Customer" className="flex-1">
          <Select value={cart.cust} onChange={(e) => updateCart({ cust: e.target.value })} disabled={!editable}>
            <option value="">Walk-in customer</option>
            {s.customers.map((c) => (
              <option key={c.id} value={c.id}>{`${c.name}, ${c.phone.slice(-5)}`}</option>
            ))}
          </Select>
        </Field>
        {can('customers', 2) && (
          <Button icon="plus" aria-label="Add new customer" onClick={() => setAdding(true)} />
        )}
      </div>

      {power && (
        <div className="mt-3 rounded-[9px] bg-blue2 px-3 py-2 text-sm">
          <div className="flex items-center gap-4">
            <b className="flex-1">Power on {power.date}</b>
            {can('customers', 2) && <TextButton aria-label="Edit this checkup" onClick={() => setEditExam(power)}>Edit</TextButton>}
            {can('setup', 2) && <TextButton className="text-bad!" aria-label="Delete this checkup" onClick={() => setDropExam(power)}>Delete</TextButton>}
          </div>
          <span className="num">
            R {pw(power.R.sph)}
            {power.R.cyl ? ` / ${pw(power.R.cyl)} × ${power.R.axis}` : ''}
            {power.R.add ? ` ADD ${pw(power.R.add)}` : ''}
            <br />
            L {pw(power.L.sph)}
            {power.L.cyl ? ` / ${pw(power.L.cyl)} × ${power.L.axis}` : ''}
            {power.L.add ? ` ADD ${pw(power.L.add)}` : ''}
          </span>
        </div>
      )}

      {cart.lines.length ? (
        <>
          <ul className="mt-2">
            {cart.lines.map((l) => {
              const p = productById(l.p);
              const maxed = !p?.service && l.qty >= (stock[l.p] ?? 0);
              return (
                <li key={l.p} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 gap-y-1 border-b border-line2 py-2.5">
                  <b>{p?.name}</b>
                  <b className="num text-right">{inr(l.qty * l.price, (l.qty * l.price) % 1 ? 2 : 0)}</b>
                  <LinePrice line={l} product={p} disabled={!editable} />
                  <div className="flex items-center gap-1">
                    <Button small className="max-xl:size-11 max-xl:text-lg" aria-label={`One less ${p?.name}`} disabled={!editable} onClick={() => changeCartQty(l.p, -1)}>-</Button>
                    <span className="num min-w-[26px] text-center font-semibold">{l.qty}</span>
                    <Button small className="max-xl:size-11 max-xl:text-lg" aria-label={`One more ${p?.name}`} disabled={!editable || maxed} onClick={() => addItem(l.p)}>+</Button>
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="mt-3 grid grid-cols-[1fr_84px] gap-2">
            <Field label="Discount">
              <Input type="number" min={0} inputMode="decimal" placeholder="0" value={cart.disc} disabled={!editable} onChange={(e) => updateCart({ disc: e.target.value })} />
            </Field>
            <Field label="In">
              <Select value={cart.dt} disabled={!editable} onChange={(e) => updateCart({ dt: e.target.value as '₹' | '%' })}>
                <option>₹</option>
                <option>%</option>
              </Select>
            </Field>
          </div>

          <div className="mt-2 grid grid-cols-2 gap-2">
            <Field label="Payment">
              <Select value={cart.pay} disabled={!editable} onChange={(e) => updateCart({ pay: e.target.value as 'Full' | 'Advance' })}>
                <option>Full</option>
                <option>Advance</option>
              </Select>
            </Field>
            <Field label={cart.mode2 ? 'Rest paid by' : 'Mode'}>
              <Select value={cart.mode} disabled={!editable} onChange={(e) => setMode(e.target.value)}>
                {s.masters.modes.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </Select>
            </Field>
          </div>
          {cart.pay === 'Advance' && (
            <div className="mt-2">
              <Field label="Advance paid now (₹)">
                <Input type="number" min={0} value={cart.adv} disabled={!editable} onChange={(e) => updateCart({ adv: e.target.value })} />
              </Field>
            </div>
          )}

          {cart.mode2 ? (
            <div className="mt-2">
              <div className="grid grid-cols-2 gap-2">
                <Field label="Part paid by">
                  <Select value={cart.mode2} disabled={!editable} onChange={(e) => updateCart({ mode2: e.target.value })}>
                    {otherModes.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </Select>
                </Field>
                <Field label={`${cart.mode2} amount (₹)`}>
                  <Input type="number" min={0} inputMode="decimal" value={cart.amt2 ?? ''} disabled={!editable} onChange={(e) => updateCart({ amt2: e.target.value })} />
                </Field>
              </div>
              <p className="mt-1.5 text-[13px] text-mute">
                The rest of the {cart.pay === 'Advance' ? 'advance' : 'bill'} is saved as {cart.mode}.{' '}
                {editable && <TextButton onClick={() => updateCart({ mode2: undefined, amt2: undefined })}>Remove split</TextButton>}
              </p>
            </div>
          ) : (
            editable && otherModes.length > 0 && (
              <div className="mt-2 text-sm">
                <TextButton onClick={() => updateCart({ mode2: otherModes.includes('UPI') ? 'UPI' : otherModes[0], amt2: '' })}>Split between two modes</TextButton>
              </div>
            )
          )}

          {cart.cust && hasLens && (
            <div className="mt-3 grid gap-2">
              <label className="flex min-h-11 items-center gap-2.5 font-semibold">
                <Input type="checkbox" checked={cart.lab} disabled={!editable} onChange={(e) => updateCart({ lab: e.target.checked })} />
                Create a lens order for the lab
              </label>
              {cart.lab && (
                <Field label="Delivery date">
                  <Input type="date" min={today()} value={cart.due} disabled={!editable} onChange={(e) => updateCart({ due: e.target.value })} />
                </Field>
              )}
            </div>
          )}

          <div className="mt-3 grid gap-1 text-sm" aria-live="polite">
            <div className="flex justify-between"><span>Items</span><span className="num">{inr(totals.gross, totals.gross % 1 ? 2 : 0)}</span></div>
            {discount > 0 && <div className="flex justify-between"><span>Discount</span><span className="num">-{inr(discount, 2)}</span></div>}
            <div className="flex items-baseline justify-between border-t border-line pt-2 text-xl font-bold">
              <span className="text-base">Total before GST</span>
              <span className="num">{inr(totals.taxable, totals.taxable % 1 ? 2 : 0)}</span>
            </div>
          </div>

          <div className="mt-3">
            <Button variant="primary" className="w-full" onClick={finish} disabled={!editable}>
              Finish bill
            </Button>
          </div>
        </>
      ) : (
        <Empty>No items yet. Tap an item to start.</Empty>
      )}
    </>
  );

  return (
    <>
      <PageHeader title="Billing" sub="Tap items to add them, then finish the bill." />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(330px,400px)]">
        <div className="min-w-0">
          <div className="mb-3 grid gap-2 sm:flex sm:flex-wrap">
            <SearchBox value={q} onChange={setQ} placeholder="Search item or brand" />
          </div>
          <div className="mb-3.5">
            <Chips value={cat} options={['All', ...s.masters.categories.map((c) => c.name)]} onChange={setCat} label="Category" />
          </div>
          <Pager {...pager} />
          <div className="grid grid-cols-[repeat(auto-fill,minmax(158px,1fr))] gap-2.5 max-sm:grid-cols-2">
            {tiles.map((p) => {
              const inBill = cart.lines.find((l) => l.p === p.id)?.qty ?? 0;
              const have = (stock[p.id] ?? 0) - inBill;
              const blocked = !editable || (!p.service && have <= 0);
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={blocked}
                  onClick={() => addItem(p.id)}
                  aria-label={`Add ${p.name}, ${inr(p.price)}`}
                  className={`relative flex min-h-32 flex-col gap-0.5 rounded-xl border bg-white p-3 text-left hover:border-blue hover:shadow-[inset_0_0_0_1px_#1d4ed8] active:bg-blue2 disabled:opacity-50 max-sm:min-h-[116px] ${inBill ? 'border-blue shadow-[inset_0_0_0_1px_#1d4ed8]' : 'border-line'}`}
                >
                  {inBill > 0 && (
                    <span className="num absolute -top-1.5 -right-1.5 grid h-6 min-w-6 place-items-center rounded-full bg-blue px-1.5 text-[13px] font-bold text-white ring-2 ring-wash">{inBill}</span>
                  )}
                  <b className="leading-tight">{p.name}</b>
                  <span className="text-[13px] text-mute">
                    {[p.sku, p.brand].filter(Boolean).join(', ')}
                  </span>
                  <span className="mt-auto flex flex-wrap items-end justify-between gap-x-1.5 gap-y-0.5 pt-2 font-bold">
                    <span className="num">{inr(p.price)}</span>
                    {p.service ? <Pill tone="grey">Service</Pill> : <Pill tone={STATUS_TONE[stockStatus(p, have)]}>{have > 0 ? `${have} left` : 'Out'}</Pill>}
                  </span>
                </button>
              );
            })}
            {!products.length && <div className="col-span-full"><Empty>No item matches.</Empty></div>}
          </div>
        </div>

        {wide && (
          <Card className="h-fit xl:sticky xl:top-4" title="Current bill" action={clear}>
            {bill}
          </Card>
        )}
      </div>

      <Modal
        open={billOpen && !wide}
        onClose={() => setBillOpen(false)}
        title={<span className="flex items-baseline justify-between gap-3">Current bill <span className="text-base">{clear}</span></span>}
      >
        {bill}
      </Modal>

      <GstChoiceModal
        open={gstOpen}
        onClose={() => setGstOpen(false)}
        lines={cart.lines}
        cart={cart}
        discount={discount}
        products={s.products}
        customerName={customer}
        onChoose={async (gst) => {
          const pays = billPayments(gst);
          if ('error' in pays) {
            setGstOpen(false);
            return toast.show(pays.error);
          }
          const upi = pays.find((p) => p.amt > 0 && usesUpiQr(p.mode));
          if (upi) {
            setGstOpen(false);
            // The machine takes one part of a bill, so it is offered only when no other part needs it.
            const onMachine = usesMachine(upi.mode) && !billMachineJob(gst, upi.mode);
            return setQr({ job: { id: newRequestId(), amt: upi.amt }, gst, mode: upi.mode, onMachine });
          }
          const job = billMachineJob(gst);
          if (job) {
            setGstOpen(false);
            if ('error' in job) return toast.show(job.error);
            return setMachine({ job, gst });
          }
          const r = await createInvoice(gst);
          setGstOpen(false);
          if ('error' in r) return toast.show(r.error);
          billSaved(r.id);
        }}
      />
      <UpiQrModal
        job={qr?.job ?? null}
        onClose={() => setQr(null)}
        onReceived={async (id) => {
          // The other part of a split bill may still have to go to the card machine.
          const job = billMachineJob(qr!.gst, qr!.mode);
          if (job && 'error' in job) return job.error;
          if (job) {
            setQr(null);
            setMachine({ job, gst: qr!.gst, upiPaid: qr!.job.amt });
            return null;
          }
          const r = await createInvoice(qr!.gst, id);
          if ('error' in r) return r.error;
          billSaved(r.id);
          return null;
        }}
        onMachine={
          qr?.onMachine
            ? () => {
                const job = billMachineJob(qr.gst);
                setQr(null);
                if (job && 'error' in job) return toast.show(job.error);
                if (job) setMachine({ job, gst: qr.gst });
              }
            : undefined
        }
      />
      <MachineModal
        job={machine?.job ?? null}
        onClose={() => {
          if (machine?.upiPaid) toast.show(`Bill not saved. ${inr(machine.upiPaid, 2)} was already paid by UPI: do not take it again.`);
          setMachine(null);
        }}
        onSaved={(p) => billSaved(p.invoiceId)}
        onManual={async (id) => {
          const r = await createInvoice(machine!.gst, id);
          if ('error' in r) return toast.show(r.error);
          billSaved(r.id);
        }}
      />

      <CustomerFormModal open={adding} onClose={() => setAdding(false)} onSaved={(id) => updateCart({ cust: id })} />
      <CheckupFormModal open={!!editExam} onClose={() => setEditExam(undefined)} customerId={cart.cust} exam={editExam} />
      <DeleteCheckupModal exam={dropExam} onClose={() => setDropExam(undefined)} />
      <InvoiceModal invoiceId={invoiceId} onClose={() => setInvoiceId(null)} />

      {/* Phones and tablets: the bill opens over the items, and this bar keeps the total in view. */}
      {!wide && (
        <>
          <div className="fixed inset-x-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-10 border-t border-line bg-white px-3 py-2.5 shadow-[0_-4px_14px_#0a1d4714] md:bottom-0 md:left-[212px] md:px-4">
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setBillOpen(true)}
              className={`flex min-h-13 w-full items-center gap-3 rounded-xl px-3.5 text-left font-semibold ${count ? 'bg-blue text-white hover:bg-blue-hover' : 'bg-blue2 text-navy'}`}
            >
              <span className={`num grid h-7 min-w-7 place-items-center rounded-lg px-1.5 text-sm font-bold ${count ? 'bg-white text-blue' : 'bg-white text-mute'}`}>{count}</span>
              <span className="min-w-0 flex-1 leading-tight">
                View bill
                <span className={`block truncate text-[13px] font-normal ${count ? 'text-white/85' : 'text-mute'}`}>{customer}</span>
              </span>
              <span className="num text-lg font-bold">{inr(totals.taxable, totals.taxable % 1 ? 2 : 0)}</span>
            </button>
          </div>
          <div className="h-20" aria-hidden="true" />
        </>
      )}
    </>
  );
}

/** The price of one unit on this bill. It can be changed here without changing the item in Inventory. */
function LinePrice({ line, product, disabled }: { line: CartLine; product: Product | undefined; disabled: boolean }) {
  // What is being typed; an empty or wrong entry goes back to the last good price on leaving the box.
  const [typed, setTyped] = useState<string | null>(null);
  const usual = product?.price ?? line.price;
  return (
    <div className="text-[13px] text-mute">
      <div className="flex items-center gap-1.5">
        <span className="w-24 shrink-0">
          <Input
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            className="num"
            aria-label={`Price of one ${product?.name ?? 'item'} in rupees, before GST`}
            value={typed ?? String(line.price)}
            disabled={disabled}
            onChange={(e) => {
              setTyped(e.target.value);
              setCartPrice(line.p, e.target.value);
            }}
            onBlur={() => setTyped(null)}
          />
        </span>
        <span>each, GST {product?.gst ?? 0}%</span>
      </div>
      {line.price !== usual && (
        <span className="mt-1 block">
          Usual price {inr(usual, usual % 1 ? 2 : 0)}.{' '}
          {!disabled && <TextButton onClick={() => setCartPrice(line.p, String(usual))}>Use it</TextButton>}
        </span>
      )}
    </div>
  );
}

/** The last step: "With GST" or "Without GST", each with its own total (PDF p.3). */
function GstChoiceModal({ open, onClose, cart, lines, discount, products, customerName, onChoose }: {
  open: boolean;
  onClose: () => void;
  cart: Cart;
  lines: { p: string; qty: number; price: number }[];
  discount: number;
  products: Product[];
  customerName: string;
  onChoose: (gst: boolean) => void | Promise<unknown>;
}) {
  // Which choice is being saved; both buttons are off until the server answers.
  const [saving, setSaving] = useState<boolean | null>(null);
  const choose = async (gst: boolean) => {
    if (saving !== null) return;
    setSaving(gst);
    try {
      await onChoose(gst);
    } finally {
      setSaving(null);
    }
  };
  const withGst = calc(lines, discount, true, products);
  const withoutGst = calc(lines, discount, false, products);
  // What to take in each mode, for a split payment: it depends on the GST choice.
  const splitText = (total: number) => {
    if (!cart.mode2) return null;
    const pays = splitPays('', cart.pay === 'Advance' ? Number(cart.adv) : total, cart.mode, cart.mode2, cart.amt2);
    if (typeof pays === 'string') return <span className="mt-2 block text-sm font-semibold">{pays}</span>;
    return <span className="num mt-2 block text-sm font-semibold">{[...pays].reverse().map((p) => `${p.mode} ${inr(p.amt, p.amt % 1 ? 2 : 0)}`).join(' + ')}</span>;
  };
  const count = lines.reduce((t, l) => t + l.qty, 0);
  return (
    <Modal
      open={open}
      onClose={() => saving === null && onClose()}
      title="Bill with GST or without GST?"
      footer={<Button disabled={saving !== null} onClick={onClose}>Go back</Button>}
    >
      <p className="mb-4">
        {customerName}, {count} items. {[cart.mode, cart.mode2].some((m) => m && (usesUpiQr(m) || usesMachine(m))) ? 'Choose, then take the payment.' : 'This is the last step. The bill is saved when you choose.'}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => void choose(true)}
          disabled={saving !== null}
          aria-busy={saving === true}
          className="rounded-2xl border-2 border-blue bg-blue p-5 text-left text-white hover:shadow-[0_0_0_4px_#7dabf866] disabled:cursor-wait disabled:opacity-60"
        >
          <b className="block text-xl">{saving === true ? 'Saving bill…' : 'With GST'}</b>
          <strong className="num my-2.5 block text-[30px] leading-tight">{inr(withGst.total)}</strong>
          <span className="num text-sm">
            Includes CGST {inr(withGst.tax / 2, 2)} and SGST {inr(withGst.tax / 2, 2)}
          </span>
          {splitText(withGst.total)}
        </button>
        <button
          type="button"
          onClick={() => void choose(false)}
          disabled={saving !== null}
          aria-busy={saving === false}
          className="rounded-2xl border-2 border-blue bg-white p-5 text-left text-blue hover:shadow-[0_0_0_4px_#7dabf866] disabled:cursor-wait disabled:opacity-60"
        >
          <b className="block text-xl">{saving === false ? 'Saving bill…' : 'Without GST'}</b>
          <strong className="num my-2.5 block text-[30px] leading-tight">{inr(withoutGst.total)}</strong>
          <span className="text-sm">No tax lines on the bill</span>
          {splitText(withoutGst.total)}
        </button>
      </div>
      <p className="mt-4 text-[13px] text-mute">
        Both choices reduce stock and appear in reports. Each has its own bill number series. Your accountant decides which
        sales may use “Without GST” (PDF p.8).
      </p>
    </Modal>
  );
}
