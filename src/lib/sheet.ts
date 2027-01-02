// Reads the first sheet of an Excel file (.xlsx) or a CSV file as rows of text, and writes small Excel
// files. An .xlsx file is a zip of XML files; the browser can unpack those itself, so no library is needed.

/** Rows of text; row 1 of the sheet is index 0, and empty rows are kept so row numbers match the file. */
export type Rows = string[][];

const MAX_ROWS = 10_000;

// ---------- reading ----------

export class SheetError extends Error {}

export async function readSheet(file: { name: string; arrayBuffer(): Promise<ArrayBuffer> }): Promise<Rows> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return readXlsx(bytes);
  if (/\.xlsx?$/i.test(file.name) || bytes[0] === 0xd0) throw new SheetError('This Excel file is an old type or has a password. In Excel use Save As, "Excel Workbook (.xlsx)", and choose that file.');
  return parseCsv(new TextDecoder().decode(bytes));
}

/** CSV with quotes. The separator may be a comma, semicolon or tab, whichever the first line has most of. */
export function parseCsv(text: string): Rows {
  const t = text.replace(/^\uFEFF/, '');
  const first = t.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0]!;
  const rows: Rows = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') cell += t[++i];
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && !cell.trim()) {
      quoted = true;
      cell = '';
    } else if (ch === sep || ch === '\n') {
      rows.at(-1)!.push(cell.trim());
      cell = '';
      if (ch === '\n') rows.push([]);
    } else if (ch !== '\r') cell += ch;
  }
  rows.at(-1)!.push(cell.trim());
  return rows;
}

async function unzip(zip: Uint8Array): Promise<(name: string) => Promise<string | null>> {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new SheetError('This Excel file could not be read. Save it again and retry.');
  const found = new Map<string, { at: number; size: number; packed: boolean }>();
  let p = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    const len = v.getUint16(p + 28, true);
    const name = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + len));
    found.set(name, { at: v.getUint32(p + 42, true), size: v.getUint32(p + 20, true), packed: v.getUint16(p + 10, true) === 8 });
    p += 46 + len + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return async (name) => {
    const f = found.get(name);
    if (!f) return null;
    const from = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true);
    const data = zip.slice(from, from + f.size);
    if (!f.packed) return new TextDecoder().decode(data);
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  };
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s: string) =>
  s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : (ENTITY[name] ?? all)));
const attr = (attrs: string, name: string) => unescape(new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)?.[1] ?? '');
/** All text pieces of a cell (bold parts are saved apart), without phonetic hints. */
const textOf = (xml: string) =>
  [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)].map((m) => unescape(m[1] ?? '')).join('');

async function readXlsx(zip: Uint8Array): Promise<Rows> {
  const read = await unzip(zip);
  const book = (await read('xl/workbook.xml')) ?? '';
  const rels = (await read('xl/_rels/workbook.xml.rels')) ?? '';
  const id = attr(/<sheet\b([^>]*)>/.exec(book)?.[1] ?? '', 'r:id');
  const target = [...rels.matchAll(/<Relationship\b([^>]*)>/g)].map((m) => m[1]!).find((a) => attr(a, 'Id') === id);
  const path = target ? attr(target, 'Target') : '';
  const xml = path && (await read(path.startsWith('/') ? path.slice(1) : `xl/${path}`));
  if (!xml) throw new SheetError('This file has no sheet that can be read. Use the template from this page.');
  const shared = [...((await read('xl/sharedStrings.xml')) ?? '').matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => textOf(m[1] ?? ''));

  const rows: Rows = [];
  for (const r of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const at = Number(attr(r[1]!, 'r')) || rows.length + 1;
    const cells: string[] = [];
    for (const c of (r[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const letters = /^[A-Z]+/.exec(attr(c[1]!, 'r'))?.[0];
      const col = letters ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : cells.length;
      if (col > 200) continue;
      const type = attr(c[1]!, 't');
      const value = unescape(/<v\b[^>]*>([\s\S]*?)<\/v>/.exec(c[2] ?? '')?.[1] ?? '');
      cells[col] = (type === 's' ? (shared[Number(value)] ?? '') : type === 'inlineStr' ? textOf(c[2] ?? '') : type === 'e' ? '' : value).trim();
    }
    // Formatting far below the last item makes empty rows; those are not kept.
    if (!cells.some(Boolean)) continue;
    if (at > MAX_ROWS) throw new SheetError(`The sheet has rows below row ${MAX_ROWS}. Split it into smaller files.`);
    while (rows.length < at) rows.push([]);
    rows[at - 1] = Array.from(cells, (x) => x ?? '');
  }
  return rows;
}

// ---------- writing ----------

export interface SheetOut {
  name: string;
  rows: (string | number)[][];
  widths: number[];
  /** Columns (from 0) typed as text, so codes keep their leading zeros. */
  text?: number[];
  /** Drop-down lists on a column, from row 2 down. `from` is a list such as "5,18" or a range on another sheet. */
  lists?: { col: number; from: string; strict: boolean }[];
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
const colName = (i: number): string => (i > 25 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function sheetXml(s: SheetOut): string {
  const cols = s.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${s.text?.includes(i) ? ' style="2"' : ''}/>`).join('');
  const rows = s.rows
    .map((r, y) => {
      const cells = r.map((c, x) => {
        const at = `${colName(x)}${y + 1}`;
        if (typeof c === 'number') return `<c r="${at}"><v>${c}</v></c>`;
        return `<c r="${at}" s="${y === 0 ? 1 : 2}" t="inlineStr"><is><t xml:space="preserve">${esc(c)}</t></is></c>`;
      });
      return `<row r="${y + 1}">${cells.join('')}</row>`;
    })
    .join('');
  const lists = (s.lists ?? []).map((l) => {
    const f = l.from.includes('!') ? esc(l.from) : `"${esc(l.from)}"`;
    return `<dataValidation type="list" allowBlank="1" showErrorMessage="${l.strict ? 1 : 0}" errorTitle="Choose from the list" error="Choose one of the values in the list." sqref="${colName(l.col)}2:${colName(l.col)}5000"><formula1>${f}</formula1></dataValidation>`;
  });
  return `${HEAD}<worksheet xmlns="${NS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${rows}</sheetData>${lists.length ? `<dataValidations count="${lists.length}">${lists.join('')}</dataValidations>` : ''}</worksheet>`;
}

/** An Excel workbook with these sheets. The first row of each is a bold heading that stays in view. */
export function writeXlsx(sheets: SheetOut[]): Uint8Array {
  const n = sheets.map((_, i) => i + 1);
  return zipFiles({
    '[Content_Types].xml': `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${n.map((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${HEAD}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${n.map((i) => `<Relationship Id="rId${i}" Type="${REL}/worksheet" Target="worksheets/sheet${i}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    // Styles: 0 plain, 1 heading, 2 text.
    'xl/styles.xml': `${HEAD}<styleSheet xmlns="${NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0A1D47"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)])),
  });
}

function crc32(b: Uint8Array): number {
  let c = ~0;
  for (const x of b) {
    c ^= x;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return ~c >>> 0;
}

/** A zip without compression. */
function zipFiles(files: Record<string, string>): Uint8Array {
  const parts: Uint8Array[] = [];
  const index: Uint8Array[] = [];
  let at = 0;
  const enc = new TextEncoder();
  for (const [name, text] of Object.entries(files)) {
    const n = enc.encode(name);
    const data = enc.encode(text);
    // From "version needed" to "extra length": the same 26 bytes in both records. 0x5c21 = 1 Jan 2026.
    const common = new DataView(new ArrayBuffer(26));
    common.setUint16(0, 20, true);
    common.setUint16(2, 0x0800, true);
    common.setUint16(8, 0x5c21, true);
    common.setUint32(10, crc32(data), true);
    common.setUint32(14, data.length, true);
    common.setUint32(18, data.length, true);
    common.setUint16(22, n.length, true);
    const local = new Uint8Array(30 + n.length);
    local.set([0x50, 0x4b, 3, 4]);
    local.set(new Uint8Array(common.buffer), 4);
    local.set(n, 30);
    const entry = new Uint8Array(46 + n.length);
    entry.set([0x50, 0x4b, 1, 2, 20, 0]);
    entry.set(new Uint8Array(common.buffer), 6);
    new DataView(entry.buffer).setUint32(42, at, true);
    entry.set(n, 46);
    parts.push(local, data);
    index.push(entry);
    at += local.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, index.length, true);
  end.setUint16(10, index.length, true);
  end.setUint32(12, index.reduce((t, x) => t + x.length, 0), true);
  end.setUint32(16, at, true);
  const all = [...parts, ...index, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((t, x) => t + x.length, 0));
  let p = 0;
  for (const x of all) {
    out.set(x, p);
    p += x.length;
  }
  return out;
}
