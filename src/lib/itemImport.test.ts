import { describe, expect, it } from 'vitest';
import { checkItems, itemTemplate } from './itemImport';
import { parseCsv, readSheet } from './sheet';

const cats = [{ name: 'Frames', hsn: '9003', gst: 5 }, { name: 'Lens & care', hsn: '3307', gst: 18 }, { name: 'Services', hsn: '9993', gst: 0 }];
const brands = ['Vista'];
const have = [{ name: 'Half rim steel', brand: 'Vista' }];
const HEAD = 'Item name *,Category *,Brand,Selling price before GST *,GST %,HSN code,Minimum stock,Opening stock';
const check = (...lines: string[]) => checkItems(parseCsv([HEAD, ...lines].join('\n')), cats, brands, have);

describe('item template', () => {
  it('reads back as an item sheet with the headings and no items', async () => {
    const bytes = itemTemplate(cats, brands);
    const rows = await readSheet({ name: 'inventory-template.xlsx', arrayBuffer: async () => bytes.slice().buffer });
    expect(rows).toEqual([HEAD.split(',')]);
    expect(checkItems(rows, cats, brands, []).error).toContain('no items yet');
  });
});

describe('checking an uploaded file', () => {
  it('fills in the usual GST, HSN code and minimum, and finds the category and brand in any case', () => {
    expect(check('Rimless,frames,VISTA,"₹1,250.50",,,,12').rows).toEqual([
      { line: 2, error: null, item: { name: 'Rimless', cat: 'Frames', brand: 'Vista', price: 1250.5, gst: 5, hsn: '9003', min: 5, opening: 12 } },
    ]);
  });
  it('reads GST written as 18%, 18 or as an Excel percentage', () => {
    expect(check('A,Frames,,1,18%,,,', 'B,Frames,,1,18,,,', 'C,Frames,,1,0.18,,,', 'D,Frames,,1,0,,,').rows.map((r) => r.item.gst)).toEqual([18, 18, 18, 0]);
  });
  it('gives services no stock', () => {
    expect(check('Eye test,Services,,200,,,,9').rows[0]).toMatchObject({ error: null, item: { opening: 0, min: 0, gst: 0 } });
  });
  it('says what is wrong with a row, by its row number in the file', () => {
    const r = check(',Frames,,10,,,,', 'A,Shoes,,10,,,,', '', 'B,Frames,,,,,,', 'C,Frames,,abc,,,,', 'D,Frames,,10,12,,,', 'E,Frames,,10,,,,2.5', 'F,Frames,,-5,,,,', 'half rim  STEEL,Frames,vista,10,,,,', 'G,Frames,,10,,,,', 'g,Frames,,11,,,,');
    expect(r.rows.map((x) => [x.line, x.error])).toEqual([
      [2, 'Item name is missing.'],
      [3, '"Shoes" is not one of your categories.'],
      [5, 'Selling price is missing.'],
      [6, '"abc" is not a price.'],
      [7, 'GST must be 0, 5, 18, 40.'],
      [8, 'Opening stock must be a whole number, 0 or more.'],
      [9, '"-5" is not a price.'],
      [10, 'Already in your stock list. Skipped.'],
      [11, null],
      [12, 'Same item as row 11.'],
    ]);
  });
  it('refuses a file without the needed columns, or with nothing in it', () => {
    expect(checkItems(parseCsv('name,city\nAsha,Chennai'), cats, brands, []).error).toContain('Category, Selling price before GST');
    expect(checkItems(parseCsv(''), cats, brands, []).error).toBe('The file is empty.');
  });
  it('reads semicolons, quotes and a byte order mark', () => {
    expect(parseCsv('\uFEFFa;b\r\n"x; ""y""";2')).toEqual([['a', 'b'], ['x; "y"', '2']]);
  });
  it('refuses old Excel files with a clear message', async () => {
    await expect(readSheet({ name: 'old.xls', arrayBuffer: async () => new Uint8Array([0xd0, 0xcf]).buffer })).rejects.toThrow('old type');
  });
});
