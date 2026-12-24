// Billing (PDF p.3): pick a customer (power shown), add items, discount, full or advance payment,
// then Finish bill opens the GST popup. The bill saves in one step: number, stock, payment, lens orders.

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { Button, Card, Chips, Empty, Pill, PageHeader, SearchBox, STATUS_TONE, TextButton } from '../../components/ui/primitives';
import { Field, Input, Modal, Select, useToast } from '../../components/ui/forms';
import { CustomerFormModal } from '../customers/CustomerForm';
import { InvoiceModal } from '../invoices/InvoiceModal';
import { addToCart, changeCartQty, checkCart, clearCart, createInvoice, newCart, updateCart, useDb } from '../../data/store';
import { useAccess } from '../../hooks/useAccess';
import { calc, discountOf, isLensProduct, stockAt } from '../../lib/billing';
import { latestExam, stockStatus } from '../../lib/domain';
import { inr, pw, today } from '../../lib/format';
import type { Product } from '../../types';

export function BillingPage() {
  const s = useDb();
  const { can } = useAccess();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [sku, setSku] = useState('');
  const [cat, setCat] = useState('All');
  const [gstOpen, setGstOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [invoiceId, setInvoiceId] = useState<string | null>(null);

  const cart = s.cart ?? newCart();
  const editable = can('billing', 2);
  const stock = useMemo(() => stockAt(s.moves), [s.moves]);
  const products = s.products.filter(
    (p) =>
      (cat === 'All' || p.cat === cat) &&
      `${p.name} ${p.sku} ${p.brand}`.toLowerCase().includes(q.trim().toLowerCase()),
  );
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

  const onSku = (e: FormEvent) => {
    e.preventDefault();
    const hit = s.products.find((p) => p.sku.toLowerCase() === sku.trim().toLowerCase());
    if (!hit) return toast.show(`No item with SKU "${sku.trim()}".`);
    addItem(hit.id);
    setSku('');
  };

  const finish = () => {
    const check = checkCart(s.cart);
    if (!check.ok) return toast.show(check.message ?? 'Check the bill.');
    setGstOpen(true);
  };

  return (
    <>
      <PageHeader title="Billing" sub="Tap items to add them, then finish the bill." />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(330px,400px)]">
        <div className="min-w-0">
          <div className="mb-3 grid gap-2 sm:flex sm:flex-wrap">
            <SearchBox value={q} onChange={setQ} placeholder="Search item, brand or SKU" />
            <form onSubmit={onSku} className="flex gap-2 sm:w-[260px]">
              <Input
                aria-label="Scan or type SKU"
                placeholder="Scan or type SKU, then Enter"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                disabled={!editable}
                className="min-h-11"
              />
              <Button type="submit" disabled={!editable || !sku.trim()}>Add</Button>
            </form>
          </div>
          <div className="mb-3.5">
            <Chips value={cat} options={['All', ...s.masters.categories.map((c) => c.name)]} onChange={setCat} label="Category" />
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(158px,1fr))] gap-2.5">
            {products.map((p) => {
              const have = (stock[p.id] ?? 0) - (cart.lines.find((l) => l.p === p.id)?.qty ?? 0);
              const blocked = !editable || (!p.service && have <= 0);
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={blocked}
                  onClick={() => addItem(p.id)}
                  aria-label={`Add ${p.name}, ${inr(p.price)}`}
                  className="flex min-h-32 flex-col gap-0.5 rounded-xl border border-line bg-white p-3 text-left hover:border-blue hover:shadow-[inset_0_0_0_1px_#1d4ed8] disabled:opacity-50"
                >
                  <b className="leading-tight">{p.name}</b>
                  <span className="text-[13px] text-mute">
                    {p.sku}
                    {p.brand ? `, ${p.brand}` : ''}
                  </span>
                  <span className="mt-auto flex items-end justify-between gap-1.5 pt-2 font-bold">
                    <span className="num">{inr(p.price)}</span>
                    {p.service ? <Pill tone="grey">Service</Pill> : <Pill tone={STATUS_TONE[stockStatus(p, have)]}>{have > 0 ? `${have} left` : 'Out'}</Pill>}
                  </span>
                </button>
              );
            })}
            {!products.length && <div className="col-span-full"><Empty>No item matches.</Empty></div>}
          </div>
        </div>

        <Card id="current-bill" className="h-fit scroll-mt-16 xl:sticky xl:top-4" title="Current bill" action={cart.lines.length > 0 && editable ? <TextButton onClick={() => clearCart()}>Clear</TextButton> : null}>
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
              <b>Power on {power.date}</b>
              <br />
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
                      <b className="num text-right">{inr(l.qty * l.price)}</b>
                      <span className="text-[13px] text-mute">
                        {inr(l.price)} each, GST {p?.gst ?? 0}%
                      </span>
                      <div className="flex items-center gap-1">
                        <Button small aria-label={`One less ${p?.name}`} disabled={!editable} onClick={() => changeCartQty(l.p, -1)}>-</Button>
                        <span className="num min-w-[26px] text-center font-semibold">{l.qty}</span>
                        <Button small aria-label={`One more ${p?.name}`} disabled={!editable || maxed} onClick={() => addItem(l.p)}>+</Button>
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
                <Field label="Mode">
                  <Select value={cart.mode} disabled={!editable} onChange={(e) => updateCart({ mode: e.target.value })}>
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
                <div className="flex justify-between"><span>Items</span><span className="num">{inr(totals.gross)}</span></div>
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
        </Card>
      </div>

      <GstChoiceModal
        open={gstOpen}
        onClose={() => setGstOpen(false)}
        lines={cart.lines}
        discount={discount}
        products={s.products}
        customerName={cart.cust ? s.customers.find((c) => c.id === cart.cust)?.name ?? '' : 'Walk-in customer'}
        onChoose={async (gst) => {
          const r = await createInvoice(gst);
          setGstOpen(false);
          if ('error' in r) return toast.show(r.error);
          toast.show('Bill saved');
          setInvoiceId(r.id);
        }}
      />

      <CustomerFormModal open={adding} onClose={() => setAdding(false)} onSaved={(id) => updateCart({ cust: id })} />
      <InvoiceModal invoiceId={invoiceId} onClose={() => setInvoiceId(null)} />

      {/* Phones and tablets: the bill sits below the items, so keep a way to reach it in view. */}
      {cart.lines.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-white/95 px-4 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] shadow-[0_-4px_14px_#0a1d4714] backdrop-blur md:left-[212px] xl:hidden">
          <button
            type="button"
            onClick={() => document.getElementById('current-bill')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl bg-blue px-4 font-semibold text-white hover:bg-blue-hover"
          >
            <span>View bill · {cart.lines.reduce((n, l) => n + l.qty, 0)} {cart.lines.reduce((n, l) => n + l.qty, 0) === 1 ? 'item' : 'items'}</span>
            <span className="num">{inr(totals.total)} before GST</span>
          </button>
        </div>
      )}
      {cart.lines.length > 0 && <div className="h-20 xl:hidden" aria-hidden="true" />}
    </>
  );
}

/** The last step: "With GST" or "Without GST", each with its own total (PDF p.3). */
function GstChoiceModal({ open, onClose, lines, discount, products, customerName, onChoose }: {
  open: boolean;
  onClose: () => void;
  lines: { p: string; qty: number; price: number }[];
  discount: number;
  products: Product[];
  customerName: string;
  onChoose: (gst: boolean) => void;
}) {
  const withGst = calc(lines, discount, true, products);
  const withoutGst = calc(lines, discount, false, products);
  const count = lines.reduce((t, l) => t + l.qty, 0);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Bill with GST or without GST?"
      footer={<Button onClick={onClose}>Go back</Button>}
    >
      <p className="mb-4">
        {customerName}, {count} items. This is the last step. The bill is saved when you choose.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => onChoose(true)}
          className="rounded-2xl border-2 border-blue bg-blue p-5 text-left text-white hover:shadow-[0_0_0_4px_#7dabf866]"
        >
          <b className="block text-xl">With GST</b>
          <strong className="num my-2.5 block text-[30px] leading-tight">{inr(withGst.total)}</strong>
          <span className="num text-sm">
            Includes CGST {inr(withGst.tax / 2, 2)} and SGST {inr(withGst.tax / 2, 2)}
          </span>
        </button>
        <button
          type="button"
          onClick={() => onChoose(false)}
          className="rounded-2xl border-2 border-blue bg-white p-5 text-left text-blue hover:shadow-[0_0_0_4px_#7dabf866]"
        >
          <b className="block text-xl">Without GST</b>
          <strong className="num my-2.5 block text-[30px] leading-tight">{inr(withoutGst.total)}</strong>
          <span className="text-sm">No tax lines on the bill</span>
        </button>
      </div>
      <p className="mt-4 text-[13px] text-mute">
        Both choices reduce stock and appear in reports. Each has its own bill number series. Your accountant decides which
        sales may use “Without GST” (PDF p.8).
      </p>
    </Modal>
  );
}
