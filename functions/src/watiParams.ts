// WATI passes template variables by name, while the app builds them by position.

export interface WatiTemplate {
  name: string;
  body?: string;
  body_original?: string;
  header?: { type?: string; link?: string; header_original?: string };
}

const variables = (text: string): string[] => [...new Set([...text.matchAll(/\{\{\s*([\w-]+)\s*\}\}/g)].map((m) => m[1]!))];

/** Values may not contain new lines, tabs or more than four spaces in a row. */
const clean = (s: string) => s.replace(/[\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim() || '-';

export function buildParams(t: WatiTemplate, values: string[], documentUrl?: string): { name: string; value: string }[] {
  const names = variables(t.body_original || t.body || '');
  if (names.length !== values.length) {
    throw new Error(`Template "${t.name}" has ${names.length} variables, but this message needs ${values.length}.`);
  }
  const out = names.map((name, i) => ({ name, value: clean(values[i]!) }));
  const isDocument = t.header?.type?.toLowerCase() === 'document';
  if (documentUrl) {
    const slot = isDocument ? variables(`${t.header?.link ?? ''} ${t.header?.header_original ?? ''}`)[0] : undefined;
    if (!slot) throw new Error(`Template "${t.name}" needs a Document header with a variable link, such as {{pdf_url}}.`);
    out.push({ name: slot, value: documentUrl });
  }
  return out;
}
