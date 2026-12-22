// Minimal text PDF writer (no dependency). A4 portrait, Courier text so table columns line up.
// Output is plain ASCII: the ₹ sign becomes "Rs." and other non-ASCII characters become "?".

export interface PdfLine {
  text: string;
  size?: number;
  bold?: boolean;
  gapBefore?: number;
}

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 40;
const CHAR_W = 0.6; // Courier advance width in em

function clean(text: string): string {
  return text.replace(/₹/g, 'Rs. ').replace(/\u00a0/g, ' ').replace(/[^\x20-\x7e]/g, '?');
}

function escapePdf(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/** Pads cells into aligned columns, right-aligning numbers, and fits them to the printable width. */
export function tableLines(heads: string[], rows: string[][], size = 8): PdfLine[] {
  const maxChars = Math.floor((PAGE_W - 2 * MARGIN) / (CHAR_W * size));
  const cols = heads.length;
  const widths = heads.map((h, i) => Math.max(h.length, ...rows.map((r) => clean(r[i] ?? '').length)));
  const gap = 2;
  const total = () => widths.reduce((t, w) => t + w, 0) + gap * (cols - 1);
  while (total() > maxChars) {
    const widest = widths.indexOf(Math.max(...widths));
    if ((widths[widest] ?? 0) <= 6) break;
    widths[widest] = (widths[widest] ?? 0) - 1;
  }
  const isNumber = (v: string) => /^-?[\d.,]+%?$/.test(v.trim());
  const fmt = (cells: string[], header = false): string =>
    cells
      .map((raw, i) => {
        const v = clean(raw ?? '');
        const w = widths[i] ?? 0;
        const cut = v.length > w ? v.slice(0, Math.max(0, w - 1)) + (w > 1 ? '.' : '') : v;
        return !header && isNumber(v) ? cut.padStart(w) : cut.padEnd(w);
      })
      .join(' '.repeat(gap))
      .replace(/\s+$/, '');
  return [
    { text: fmt(heads, true), size, bold: true, gapBefore: 4 },
    ...rows.map((r) => ({ text: fmt(r), size })),
  ];
}

/** Returns the PDF file as bytes. */
export function buildPdf(lines: PdfLine[]): Uint8Array {
  // Lay lines out on pages.
  interface Placed { text: string; size: number; bold: boolean; y: number }
  const pages: Placed[][] = [[]];
  let y = PAGE_H - MARGIN;
  for (const line of lines) {
    const size = line.size ?? 9;
    const lead = size * 1.45;
    y -= line.gapBefore ?? 0;
    if (y - lead < MARGIN) {
      pages.push([]);
      y = PAGE_H - MARGIN;
    }
    y -= lead;
    pages[pages.length - 1]!.push({ text: clean(line.text), size, bold: !!line.bold, y });
  }

  // Objects: 1 catalog, 2 pages, 3 regular font, 4 bold font, then (page, content) pairs.
  const objects: string[] = [];
  const pageIds: number[] = [];
  const add = (body: string): number => {
    objects.push(body);
    return objects.length;
  };
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(''); // placeholder for Pages, filled after pages exist
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>');

  for (const page of pages) {
    const content = page
      .map((l) => {
        return `BT /${l.bold ? 'F2' : 'F1'} ${l.size} Tf ${MARGIN} ${l.y.toFixed(2)} Td (${escapePdf(l.text)}) Tj ET`;
      })
      .join('\n');
    const streamId = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    const pageId = add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamId} 0 R >>`,
    );
    pageIds.push(pageId);
  }
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
