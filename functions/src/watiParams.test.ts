import { describe, expect, it } from 'vitest';
import { buildParams } from './watiParams.js';

const bill = { name: 'bill_copy', body_original: 'Hello {{name}}, bill {{bill_no}}.', header: { type: 'document', link: '{{pdf_url}}' } };

describe('WATI template variables', () => {
  it('names the values in the order the body uses them', () => {
    expect(buildParams(bill, ['Priya', 'GST-0012'], 'https://x/b.pdf')).toEqual([
      { name: 'name', value: 'Priya' },
      { name: 'bill_no', value: 'GST-0012' },
      { name: 'pdf_url', value: 'https://x/b.pdf' },
    ]);
  });
  it('refuses a template with a different number of variables', () => {
    expect(() => buildParams(bill, ['Priya'])).toThrow('has 2 variables');
  });
  it('refuses to drop the PDF', () => {
    expect(() => buildParams({ ...bill, header: { type: 'none' } }, ['a', 'b'], 'https://x')).toThrow('Document header');
  });
});
