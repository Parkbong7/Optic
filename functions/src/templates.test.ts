import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { messageText } from './templates.js';

// The chat view shows messageText(); it must say exactly what the template submitted to Meta says.
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const submitted = (name: string) => {
  const at = readme.indexOf(`**\`${name}\`**`);
  const line = readme.slice(at).split('\n').find((l) => l.startsWith('> '));
  return line!.slice(2).trim();
};
const fill = (t: string, p: string[]) => t.replace(/\{\{(\d)\}\}/g, (_, n: string) => p[Number(n) - 1]);
const P = ['Priya', 'Shifa Opticals', '8 Jul 2026', '+91 90000 55500'];

describe('messageText', () => {
  it('matches the reminder template', () => expect(messageText('reminder', P)).toBe(fill(submitted('eye_checkup_reminder'), P)));
  it('matches the pickup template', () => expect(messageText('pickup', P)).toBe(fill(submitted('glasses_ready'), P)));
  it('matches the bill template after the attachment line', () =>
    expect(messageText('bill', P)).toBe(`[Bill PDF attached]\n${fill(submitted('bill_copy'), P)}`));
  it('has no text for other kinds', () => expect(messageText('reply', P)).toBeNull());
});
