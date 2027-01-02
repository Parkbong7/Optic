// Bulk upload of stock items: the Excel template, and the checks on each row of an uploaded file.

import type { Category, Product } from '../types';
import { writeXlsx, type Rows } from './sheet';

/** One item to add. The server checks these again (functions/src/itemImport.ts). */
export interface NewItem {
  name: string;
  cat: string;
  brand: string;
  price: number;
  gst: number;
  hsn: string;
  min: number;
  /** Opening stock; always 0 for services. */
  opening: number;
}

export interface ItemRow {
  /** Row number in the file, as Excel shows it. */
  line: number;
  item: NewItem;
  error: string | null;
}

export const GST_RATES = [0, 5, 18, 40];
export const MAX_ITEMS = 2000;

type Key = 'name' | 'cat' | 'brand' | 'price' | 'gst' | 'hsn' | 'min' | 'opening';
/** Columns of the template. `is` finds the column by its heading, so the order and small wording changes do not matter. */
const COLUMNS: { key: Key; head: string; is: RegExp; width: number; help: string; example: string }[] = [
  { key: 'name', head: 'Item name *', is: /^(item|item name|name|product|product name)$/, width: 34, help: 'Needed. Each item once.', example: 'Full rim matte black' },
  { key: 'cat', head: 'Category *', is: /^category$/, width: 24, help: 'Needed. Choose from the drop-down list.', example: 'Frames' },
  { key: 'brand', head: 'Brand', is: /^brand$/, width: 18, help: 'Choose from the list, type a new one, or leave empty.', example: 'Vista' },
  { key: 'price', head: 'Selling price before GST *', is: /price/, width: 26, help: 'Needed. Rupees, without GST.', example: '1250' },
  { key: 'gst', head: 'GST %', is: /^gst/, width: 9, help: 'Empty = the usual rate of the category.', example: '5' },
  { key: 'hsn', head: 'HSN code', is: /^(hsn|sac)/, width: 12, help: 'Empty = the usual code of the category.', example: '9003' },
  { key: 'min', head: 'Minimum stock', is: /^min/, width: 15, help: 'Low stock shows at or below this. Empty = 5.', example: '5' },
  { key: 'opening', head: 'Opening stock', is: /^(opening|stock|quantity|qty)/, width: 15, help: 'Pieces in the shop today. Empty = 0. Not used for services.', example: '20' },
];

/** The Excel file staff fill in: an empty item sheet with drop-down lists, and a sheet that explains the columns. */
export function itemTemplate(cats: Category[], brands: string[]): Uint8Array {
  const at = (k: Key) => COLUMNS.findIndex((c) => c.key === k);
  return writeXlsx([
    {
      name: 'Items',
      rows: [COLUMNS.map((c) => c.head)],
      widths: COLUMNS.map((c) => c.width),
      text: [at('hsn')],
      lists: [
        { col: at('cat'), from: `Lists!$A$2:$A$${cats.length + 1}`, strict: true },
        ...(brands.length ? [{ col: at('brand'), from: `Lists!$D$2:$D$${brands.length + 1}`, strict: false }] : []),
        { col: at('gst'), from: GST_RATES.join(','), strict: true },
      ],
    },
    {
      name: 'How to fill',
      rows: [['Column', 'What to write', 'Example'], ...COLUMNS.map((c) => [c.head, c.help, c.example]), ['', 'Type the items on the "Items" sheet, one per row. Examples here are not uploaded.', '']],
      widths: [28, 70, 24],
    },
    {
      name: 'Lists',
      rows: [
        ['Category', 'Usual GST %', 'Usual HSN code', 'Brand'],
        ...Array.from({ length: Math.max(cats.length, brands.length) }, (_, i) => [cats[i]?.name ?? '', cats[i]?.gst ?? '', cats[i]?.hsn ?? '', brands[i] ?? '']),
      ],
      widths: [26, 13, 16, 20],
    },
  ]);
}

const same = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const itemKey = (name: string, brand: string) => `${same(name)}|${same(brand)}`;
/** Reads "1,250", "₹1250" or "Rs. 1250". NaN when it is not a number. */
const num = (s: string) => (/\d/.test(s) ? Number(s.replace(/^(₹|rs\.?|inr)\s*/i, '').replace(/,/g, '')) : NaN);

/** Checks every filled row against the shop's categories and the items already there. Returns an error text when the file itself cannot be used. */
export function checkItems(rows: Rows, cats: Category[], brands: string[], products: Pick<Product, 'name' | 'brand'>[]): { rows: ItemRow[]; error: string | null } {
  const top = rows.findIndex((r) => r.some(Boolean));
  if (top < 0) return { rows: [], error: 'The file is empty.' };
  const heads = rows[top]!.map((h) => same(h.replace(/\*/g, '')));
  const col = Object.fromEntries(COLUMNS.map((c) => [c.key, heads.findIndex((h) => c.is.test(h))])) as Record<Key, number>;
  const missing = COLUMNS.filter((c) => c.head.includes('*') && col[c.key] < 0).map((c) => c.head.replace(' *', ''));
  if (missing.length) return { rows: [], error: `The heading row has no column for: ${missing.join(', ')}. Use the template from this page.` };
  const filled = rows.map((r, i) => ({ r, line: i + 1 })).slice(top + 1).filter((x) => x.r.some(Boolean));
  if (!filled.length) return { rows: [], error: 'The file has headings but no items yet. Type the items under them, save the file and choose it again.' };
  if (filled.length > MAX_ITEMS) return { rows: [], error: `The file has ${filled.length} items. Upload at most ${MAX_ITEMS} at a time.` };

  const have = new Set(products.map((p) => itemKey(p.name, p.brand)));
  const seen = new Map<string, number>();
  return {
    error: null,
    rows: filled.map(({ r, line }) => {
      const t = (k: Key) => (col[k] < 0 ? '' : (r[col[k]] ?? '').trim());
      const cat = cats.find((c) => same(c.name) === same(t('cat')));
      const name = t('name').replace(/\s+/g, ' ');
      const brand = brands.find((b) => same(b) === same(t('brand'))) ?? t('brand').replace(/\s+/g, ' ');
      const service = cat?.name === 'Services';
      const price = num(t('price'));
      let gst = t('gst') ? num(t('gst').replace('%', '')) : (cat?.gst ?? 0);
      // A cell formatted as a percentage holds 0.05 for 5%.
      if (gst > 0 && gst < 1) gst = Math.round(gst * 100);
      const min = t('min') ? num(t('min')) : service ? 0 : 5;
      const opening = service || !t('opening') ? 0 : num(t('opening'));
      const whole = (n: number) => Number.isInteger(n) && n >= 0 && n <= 100_000;
      const key = itemKey(name, brand);
      const before = seen.get(key);
      const error = !name ? 'Item name is missing.'
        : name.length > 120 || brand.length > 60 || t('hsn').length > 20 ? 'The name, brand or HSN code is too long.'
        : !t('cat') ? 'Category is missing.'
        : !cat ? `"${t('cat')}" is not one of your categories.`
        : !t('price') ? 'Selling price is missing.'
        : !(price >= 0 && price <= 1e7) ? `"${t('price')}" is not a price.`
        : !GST_RATES.includes(gst) ? `GST must be ${GST_RATES.join(', ')}.`
        : !whole(min) ? 'Minimum stock must be a whole number, 0 or more.'
        : !whole(opening) ? 'Opening stock must be a whole number, 0 or more.'
        : have.has(key) ? 'Already in your stock list. Skipped.'
        : before ? `Same item as row ${before}.`
        : null;
      if (!error) seen.set(key, line);
      return { line, error, item: { name, cat: cat?.name ?? t('cat'), brand, price: Math.round(price * 100) / 100, gst, hsn: t('hsn') || (cat?.hsn ?? ''), min, opening } };
    }),
  };
}
