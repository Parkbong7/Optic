// Draws on A4 PDF pages: Helvetica text, boxes, lines and one JPG picture. No dependency.
// Positions are in points from the top left of the page. The built-in PDF fonts have no ₹ sign.

export const PAGE = { w: 595, h: 842 };
export type Rgb = readonly [number, number, number];
export interface Jpeg { bytes: Uint8Array; width: number; height: number }

// Letter widths of the standard Helvetica fonts for characters 32 to 126, in 1/1000 of the size.
const REGULAR = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];

/** Keeps characters the built-in fonts can draw; anything else becomes "?". */
const clean = (s: string): string =>
  s.replace(/₹/g, 'Rs. ').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-')
    .replace(/[\s\u00a0]+/g, ' ').replace(/[^\x20-\x7e\u00a1-\u00ff]/g, '?');

export const textWidth = (s: string, size: number, bold = false): number =>
  [...clean(s)].reduce((t, c) => t + ((bold ? BOLD : REGULAR)[c.charCodeAt(0) - 32] ?? 600), 0) * (size / 1000);

/** Breaks text into lines that fit the width. A single word that is too long is cut. */
export function wrap(s: string, width: number, size: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of s.split(/\r?\n/)) {
    let line = '';
    for (let word of para.split(/\s+/).filter(Boolean)) {
      while (textWidth(word, size, bold) > width) {
        if (line) out.push(line);
        line = '';
        let n = word.length;
        while (n > 1 && textWidth(word.slice(0, n), size, bold) > width) n--;
        out.push(word.slice(0, n));
        word = word.slice(n);
      }
      const next = line ? `${line} ${word}` : word;
      if (textWidth(next, size, bold) > width) {
        out.push(line);
        line = word;
      } else line = next;
    }
    if (line) out.push(line);
  }
  return out;
}

export interface TextStyle { size?: number; bold?: boolean; color?: Rgb; align?: 'left' | 'right' | 'center'; spacing?: number }

export class PdfPages {
  private pages: string[][] = [[]];
  private current = 0;
  constructor(private picture: Jpeg | null = null) {}

  get count() { return this.pages.length; }
  addPage() { this.current = this.pages.push([]) - 1; }
  goTo(page: number) { this.current = page; }
  private op(s: string) { this.pages[this.current]!.push(s); }
  private static rgb = (c: Rgb) => c.map((v) => (v / 255).toFixed(3)).join(' ');

  /** x is the left edge, right edge or middle of the text, following `align`; y is its baseline. */
  text(x: number, y: number, s: string, { size = 9, bold = false, color = [15, 28, 54], align = 'left', spacing = 0 }: TextStyle = {}) {
    const t = clean(s);
    if (!t) return;
    const w = textWidth(t, size, bold) + spacing * (t.length - 1);
    const left = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    this.op(`BT ${PdfPages.rgb(color)} rg ${spacing} Tc /${bold ? 'F2' : 'F1'} ${size} Tf ${left.toFixed(2)} ${(PAGE.h - y).toFixed(2)} Td (${t.replace(/[\\()]/g, '\\$&')}) Tj ET`);
  }
  box(x: number, y: number, w: number, h: number, fill: Rgb) {
    this.op(`${PdfPages.rgb(fill)} rg ${x} ${(PAGE.h - y - h).toFixed(2)} ${w} ${h.toFixed(2)} re f`);
  }
  frame(x: number, y: number, w: number, h: number, color: Rgb, width = 0.7) {
    this.op(`${PdfPages.rgb(color)} RG ${width} w ${x} ${(PAGE.h - y - h).toFixed(2)} ${w} ${h.toFixed(2)} re S`);
  }
  line(x1: number, y1: number, x2: number, y2: number, color: Rgb, width = 0.7) {
    this.op(`${PdfPages.rgb(color)} RG ${width} w ${x1} ${(PAGE.h - y1).toFixed(2)} m ${x2} ${(PAGE.h - y2).toFixed(2)} l S`);
  }
  /** Large slanted word across the page, such as CANCELLED. */
  stamp(s: string, color: Rgb, size = 84) {
    const w = textWidth(s, size, true);
    const c = Math.cos(Math.PI / 5);
    const n = Math.sin(Math.PI / 5);
    const x = PAGE.w / 2 - (w / 2) * c;
    const y = PAGE.h / 2 - (w / 2) * n;
    this.op(`BT ${PdfPages.rgb(color)} rg 0 Tc /F2 ${size} Tf ${c.toFixed(4)} ${n.toFixed(4)} ${(-n).toFixed(4)} ${c.toFixed(4)} ${x.toFixed(2)} ${y.toFixed(2)} Tm (${s}) Tj ET`);
  }
  /** Draws the picture inside the box, keeping its shape. Returns the width used. */
  image(x: number, y: number, maxW: number, maxH: number): number {
    if (!this.picture) return 0;
    const k = Math.min(maxW / this.picture.width, maxH / this.picture.height);
    const w = this.picture.width * k;
    const h = this.picture.height * k;
    this.op(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x} ${(PAGE.h - y - (maxH + h) / 2).toFixed(2)} cm /Im1 Do Q`);
    return w;
  }

  /** The PDF file. Built as one character per byte, so the picture passes through unchanged. */
  bytes(): Uint8Array {
    const objects: string[] = ['<< /Type /Catalog /Pages 2 0 R >>', ''];
    const add = (body: string) => objects.push(body);
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    let resources = '/Font << /F1 3 0 R /F2 4 0 R >>';
    if (this.picture) {
      const p = this.picture;
      let data = '';
      for (let i = 0; i < p.bytes.length; i += 8192) data += String.fromCharCode(...p.bytes.subarray(i, i + 8192));
      const id = add(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${data.length} >>\nstream\n${data}\nendstream`);
      resources += ` /XObject << /Im1 ${id} 0 R >>`;
    }
    const kids = this.pages.map((ops) => {
      const content = ops.join('\n');
      const stream = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Resources << ${resources} >> /Contents ${stream} 0 R >>`);
    });
    objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

    let out = '%PDF-1.4\n';
    const offsets = objects.map((body, i) => {
      const at = out.length;
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
      return at;
    });
    const xref = out.length;
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Uint8Array.from(out, (c) => c.charCodeAt(0));
  }
}
