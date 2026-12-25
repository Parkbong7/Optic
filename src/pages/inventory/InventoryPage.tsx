// Inventory (PDF p.2, p.5–6): stock, cost, price, minimum level, expiry, stock in and damage, recommended
// groups, suppliers and a movement log. Quantity changes only through stock moves (PDF p.5).

import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button, Card, KpiStrip, Meter, PageHeader, SearchBox, Status, Tabs } from '../../components/ui/primitives';
import { Field, FieldGrid, FormModal, Input, Select, Table, useToast } from '../../components/ui/forms';
import { addStock, saveProduct, saveSupplier, useDb } from '../../data/store';
import { useAccess } from '../../hooks/useAccess';
import { stockAt } from '../../lib/billing';
import { goods, stockStatus } from '../../lib/domain';
import { addDays, fmtDate, inr, today } from '../../lib/format';
import { sumBy } from '../../lib/util';
import type { Product, Category } from '../../types';

export const RECOMMENDED: [string, string][] = [
  ['Frames', 'Full rim, half rim and rimless frames; kids frames'],
  ['Single vision lenses', 'Uncoated, anti-glare and blue-cut lenses'],
  ['Bifocal lenses', 'Kryptok and D-bifocal lenses'],
  ['Progressive lenses', 'Standard and premium corridor lenses'],
  ['Contact lenses', 'Daily, monthly, toric and coloured; track batch and expiry'],
  ['Sunglasses', 'Polarised and UV400; charged at a different GST rate'],
  ['Reading glasses', 'Ready power from +1.00 to +3.00'],
  ['Lens care', 'Contact lens solution, lens spray; track expiry'],
  ['Accessories', 'Cases, cloths, chains and sports bands'],
  ['Repair parts', 'Nose pads, screws, temple tips and hinges'],
  ['Services', 'Eye testing, fitting and repair charges'],
];

const TABS = ['Stock', 'Recommended items', 'Stock movement', 'Suppliers'] as const;
type TabName = (typeof TABS)[number];

export function InventoryPage() {
  const s = useDb();
  const { can } = useAccess();
  const [tab, setTab] = useState<TabName>('Stock');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('All');
  const [editing, setEditing] = useState<Product | null>(null);
  const [adding, setAdding] = useState<{ open: boolean; cat?: string }>({ open: false });
  const [stockFor, setStockFor] = useState<Product | null>(null);
  const [supplierOpen, setSupplierOpen] = useState(false);

  const T = today();
  const st = useMemo(() => stockAt(s.moves), [s.moves]);
  const G = goods(s);
  const value = sumBy(G, (p) => (st[p.id] ?? 0) * p.cost);
  const count = (x: string) => G.filter((p) => stockStatus(p, st[p.id] ?? 0) === x).length;
  const expiring = G.filter((p) => p.expiry && p.expiry <= addDays(T, 90));

  const rows = G.filter(
    (p) => (cat === 'All' || p.cat === cat) && `${p.name} ${p.sku} ${p.brand}`.toLowerCase().includes(q.trim().toLowerCase()),
  );

  return (
    <>
      <PageHeader
        title="Inventory"
        sub={`${G.length} items`}
        actions={can('inventory', 2) && <Button variant="primary" icon="plus" onClick={() => setAdding({ open: true })}>Add item</Button>}
      />
      <KpiStrip
        items={[
          { label: 'Stock value at cost', value: inr(value) },
          { label: 'Low stock', value: count('Low stock'), note: 'at or below the minimum' },
          { label: 'Out of stock', value: count('Out of stock') },
          { label: 'Expiring in 90 days', value: expiring.length, note: 'lenses and solutions' },
        ]}
      />
      <Tabs value={tab} options={TABS} onChange={setTab} label="Inventory sections" />

      {tab === 'Stock' && (
        <>
          <div className="mb-3.5 flex flex-wrap items-center gap-2">
            <SearchBox value={q} onChange={setQ} placeholder="Search item, brand or SKU" />
            <Select aria-label="Category" value={cat} onChange={(e) => setCat(e.target.value)} className="w-auto max-w-[230px] max-sm:w-[120px]">
              <option value="All">All</option>
              {s.masters.categories.filter((c) => c.name !== 'Services').map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
            </Select>
          </div>
          <Card>
            <Table
              phoneCols={3}
              heads={['Item', { label: 'Category', phone: 'sub' }, 'Status', { label: 'In stock', right: true }, { label: 'Cost', right: true }, { label: 'Price', right: true, phone: 'end' }, 'GST', 'Expiry', '']}
              rows={rows.map((p) => {
                const n = st[p.id] ?? 0;
                const s2 = stockStatus(p, n);
                const soon = p.expiry && p.expiry <= addDays(T, 90);
                return [
                  <>
                    <b>{p.name}</b>
                    <br />
                    <span className="text-[13px] text-mute">
                      {p.sku}
                      {p.brand ? `, ${p.brand}` : ''}
                    </span>
                  </>,
                  p.cat,
                  <>
                    <Status label={s2} />
                    <Meter value={n} max={Math.max(1, p.min * 4)} tone={s2 === 'In stock' ? 'ok' : s2 === 'Low stock' ? 'warn' : 'bad'} />
                  </>,
                  <span className="num">
                    <b>{n}</b> <span className="text-[13px] text-mute">/ min {p.min}</span>
                  </span>,
                  <span className="num">{inr(p.cost)}</span>,
                  <span className="num">{inr(p.price)}</span>,
                  `${p.gst}%`,
                  p.expiry ? (
                    soon ? (
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[13px] font-semibold ${p.expiry <= T ? 'bg-badb text-bad' : 'bg-warnb text-warn'}`}>{fmtDate(p.expiry)}</span>
                    ) : (
                      fmtDate(p.expiry)
                    )
                  ) : (
                    ''
                  ),
                  can('inventory', 2) ? (
                    <div className="flex flex-nowrap gap-2 max-sm:[&>*]:flex-1">
                      <Button small onClick={() => setStockFor(p)}>Add stock</Button>
                      <Button small onClick={() => setEditing(p)}>Edit</Button>
                    </div>
                  ) : (
                    ''
                  ),
                ];
              })}
              empty="No item matches."
            />
          </Card>
        </>
      )}

      {tab === 'Recommended items' && (
        <Card>
          <p className="mb-2 text-mute">What an optical shop usually stocks, checked against your list.</p>
          <Table
            heads={['Group', { label: 'What to keep', phone: 'sub' }, 'Your items', 'Status', '']}
            rows={RECOMMENDED.map(([c, t]) => {
              const n = s.products.filter((p) => p.cat === c).length;
              return [
                <b>{c}</b>,
                t,
                n,
                <Status label={n ? 'Covered' : 'Missing'} />,
                can('inventory', 2) ? <Button small onClick={() => setAdding({ open: true, cat: c })}>Add item</Button> : '',
              ];
            })}
          />
        </Card>
      )}

      {tab === 'Stock movement' && (
        <Card>
          <Table
            heads={[{ label: 'Date', phone: 'sub' }, { label: 'Item', phone: 'title' }, { label: 'Type', phone: 'tag' }, { label: 'Reference', phone: 'sub' }, { label: 'Change', right: true }]}
            rows={s.moves
              .map((m, i) => ({ m, i }))
              .sort((a, b) => (a.m.date !== b.m.date ? (a.m.date < b.m.date ? 1 : -1) : b.i - a.i))
              .slice(0, 60)
              .map(({ m }) => [
                fmtDate(m.date),
                s.products.find((p) => p.id === m.p)?.name ?? '',
                <Status label={m.type} />,
                m.ref,
                <span className="num">{m.qty > 0 ? `+${m.qty}` : m.qty}</span>,
              ])}
          />
          <p className="mt-2 text-[13px] text-mute">Latest 60 movements. Use Reports for any period.</p>
        </Card>
      )}

      {tab === 'Suppliers' && (
        <Card
          title="Suppliers"
          action={can('inventory', 2) && <Button small onClick={() => setSupplierOpen(true)}>Add supplier</Button>}
        >
          <Table
            heads={['Name', { label: 'Supplies', phone: 'sub' }, { label: 'Phone', phone: 'sub' }]}
            rows={s.suppliers.map((x) => [<b>{x.name}</b>, x.items, x.phone])}
          />
        </Card>
      )}

      <ProductFormModal
        open={adding.open || !!editing}
        product={editing ?? undefined}
        defaultCat={adding.cat}
        onClose={() => {
          setAdding({ open: false });
          setEditing(null);
        }}
      />
      <StockInModal product={stockFor} onClose={() => setStockFor(null)} />
      <SupplierModal open={supplierOpen} onClose={() => setSupplierOpen(false)} />
    </>
  );
}

// ---------- product form ----------

const productSchema = z.object({
  name: z.string().trim().min(1, 'Enter an item name.'),
  sku: z.string().trim().min(1, 'Enter a SKU or barcode.'),
  cat: z.string().min(1),
  brand: z.string(),
  cost: z.string().refine((v) => v !== '' && Number(v) >= 0, 'Enter a cost, 0 or more.'),
  price: z.string().refine((v) => v !== '' && Number(v) >= 0, 'Enter a selling price, 0 or more.'),
  hsn: z.string(),
  gst: z.enum(['0', '5', '18', '40']),
  min: z.string().refine((v) => v !== '' && Number(v) >= 0, 'Enter a minimum stock, 0 or more.'),
  opening: z.string().refine((v) => v === '' || Number(v) >= 0, 'Opening stock cannot be negative.'),
  expiry: z.string(),
});
type ProductValues = z.infer<typeof productSchema>;

function ProductFormModal({ open, product, defaultCat, onClose }: {
  open: boolean;
  product?: Product;
  defaultCat?: string;
  onClose: () => void;
}) {
  const s = useDb();
  const toast = useToast();
  const [serverError, setServerError] = useState<string | null>(null);
  const cats: Category[] = s.masters.categories;
  const base = cats.find((c) => c.name === (product?.cat ?? defaultCat)) ?? cats[0];
  const defaults: ProductValues = {
    name: product?.name ?? '',
    sku: product?.sku ?? '',
    cat: base?.name ?? '',
    brand: product?.brand ?? '',
    cost: String(product?.cost ?? ''),
    price: String(product?.price ?? ''),
    hsn: product?.hsn ?? base?.hsn ?? '',
    gst: String(product?.gst ?? base?.gst ?? 5) as ProductValues['gst'],
    min: String(product?.min ?? 5),
    opening: '0',
    expiry: product?.expiry ?? '',
  };
  const { register, handleSubmit, reset, setValue, formState: { errors } } = useForm<ProductValues>({
    resolver: zodResolver(productSchema),
    defaultValues: defaults,
  });
  useEffect(() => {
    if (open) {
      reset(defaults);
      setServerError(null);
    }
  }, [open, product?.id, defaultCat]);

  const catField = register('cat');
  const onValid = (v: ProductValues) => {
    const err = saveProduct(
      {
        name: v.name,
        sku: v.sku,
        cat: v.cat,
        brand: v.brand,
        cost: Number(v.cost),
        price: Number(v.price),
        hsn: v.hsn,
        gst: Number(v.gst),
        min: Number(v.min),
        expiry: v.expiry,
        opening: Number(v.opening) || 0,
      },
      product?.id,
    );
    if (err) return setServerError(err);
    toast.show('Item saved');
    onClose();
  };

  return (
    <FormModal
      open={open}
      onClose={onClose}
      wide
      title={product ? 'Edit item' : 'Add item'}
      submitLabel="Save item"
      error={serverError ?? Object.values(errors).find((e) => e?.message)?.message ?? null}
      onSubmit={() => void handleSubmit(onValid)()}
    >
      <FieldGrid cols="sm:grid-cols-3">
        <Field label="Item name" error={errors.name?.message}><Input {...register('name')} /></Field>
        <Field label="SKU or barcode" error={errors.sku?.message}><Input {...register('sku')} /></Field>
        <Field label="Category">
          <Select
            {...catField}
            onChange={(e) => {
              void catField.onChange(e);
              const c = cats.find((x) => x.name === e.target.value);
              if (c) {
                setValue('hsn', c.hsn);
                setValue('gst', String(c.gst) as ProductValues['gst']);
              }
            }}
          >
            {cats.map((c) => (
              <option key={c.name}>{c.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Brand">
          <Select {...register('brand')}>
            <option value="">None</option>
            {s.masters.brands.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </Select>
        </Field>
        <Field label="Cost price (₹)" error={errors.cost?.message}><Input type="number" min={0} step="0.01" {...register('cost')} /></Field>
        <Field label="Selling price before GST (₹)" error={errors.price?.message}><Input type="number" min={0} step="0.01" {...register('price')} /></Field>
        <Field label="HSN or SAC code"><Input {...register('hsn')} /></Field>
        <Field label="GST %">
          <Select {...register('gst')}>
            {['0', '5', '18', '40'].map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </Select>
        </Field>
        <Field label="Minimum stock" error={errors.min?.message}><Input type="number" min={0} {...register('min')} /></Field>
        {!product && (
          <Field label="Opening stock" error={errors.opening?.message}><Input type="number" min={0} {...register('opening')} /></Field>
        )}
        <Field label="Expiry date"><Input type="date" {...register('expiry')} /></Field>
      </FieldGrid>
    </FormModal>
  );
}

// ---------- stock in ----------

const stockSchema = z.object({
  type: z.enum(['Purchase', 'Damage', 'Count']),
  qty: z.string().refine((v) => Number.isInteger(Number(v)) && Number(v) >= 1, 'Enter a whole number, 1 or more.'),
  cost: z.string().refine((v) => v === '' || Number(v) >= 0, 'Cost cannot be negative.'),
  sup: z.string(),
  ref: z.string(),
});
type StockValues = z.infer<typeof stockSchema>;

function StockInModal({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const s = useDb();
  const toast = useToast();
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, reset, formState: { errors } } = useForm<StockValues>({
    resolver: zodResolver(stockSchema),
    defaultValues: { type: 'Purchase', qty: '', cost: String(product?.cost ?? ''), sup: '', ref: '' },
  });
  useEffect(() => {
    if (product) {
      reset({ type: 'Purchase', qty: '', cost: String(product.cost), sup: '', ref: '' });
      setServerError(null);
    }
  }, [product?.id]);
  return (
    <FormModal
      open={!!product}
      onClose={onClose}
      title={`Stock for ${product?.name ?? ''}`}
      submitLabel="Update stock"
      error={serverError ?? errors.qty?.message ?? errors.cost?.message ?? null}
      onSubmit={() =>
        void handleSubmit(async (v) => {
          if (!product) return;
          const err = await addStock(product.id, { type: v.type, qty: Number(v.qty), cost: Number(v.cost) || 0, sup: v.sup, ref: v.ref });
          if (err) return setServerError(err);
          toast.show('Stock updated');
          onClose();
        })()
      }
    >
      <FieldGrid>
        <Field label="Reason" className="sm:col-span-2">
          <Select {...register('type')}>
            <option value="Purchase">Purchase from supplier</option>
            <option value="Damage">Damaged or lost</option>
            <option value="Count">Stock count found extra</option>
          </Select>
        </Field>
        <Field label="Quantity" error={errors.qty?.message}><Input type="number" min={1} step={1} {...register('qty')} /></Field>
        <Field label="Cost each (₹)" error={errors.cost?.message}><Input type="number" min={0} step="0.01" {...register('cost')} /></Field>
        <Field label="Supplier">
          <Select {...register('sup')}>
            <option value="">None</option>
            {s.suppliers.map((x) => (
              <option key={x.id}>{x.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Supplier bill number"><Input {...register('ref')} /></Field>
      </FieldGrid>
    </FormModal>
  );
}

// ---------- supplier ----------

const supplierSchema = z.object({ name: z.string().trim().min(1, 'Enter a name.'), items: z.string(), phone: z.string() });
type SupplierValues = z.infer<typeof supplierSchema>;

function SupplierModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, reset, formState: { errors } } = useForm<SupplierValues>({
    resolver: zodResolver(supplierSchema),
    defaultValues: { name: '', items: '', phone: '' },
  });
  useEffect(() => {
    if (open) {
      reset({ name: '', items: '', phone: '' });
      setServerError(null);
    }
  }, [open, reset]);
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title="Add supplier"
      submitLabel="Save supplier"
      error={serverError ?? errors.name?.message ?? null}
      onSubmit={() =>
        void handleSubmit((v) => {
          const err = saveSupplier(v);
          if (err) return setServerError(err);
          toast.show('Supplier saved');
          onClose();
        })()
      }
    >
      <FieldGrid>
        <Field label="Name" error={errors.name?.message}><Input {...register('name')} /></Field>
        <Field label="Supplies"><Input {...register('items')} /></Field>
        <Field label="Phone"><Input {...register('phone')} /></Field>
      </FieldGrid>
    </FormModal>
  );
}
