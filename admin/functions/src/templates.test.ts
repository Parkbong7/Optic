import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { META_TEMPLATES, templatePreview } from './templates.js';

// What the panel shows must be what the shop app sends: both follow the shop functions' README.
const readme = readFileSync(new URL('../../../functions/README.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const section = readme.slice(readme.indexOf('## Templates to submit'), readme.indexOf('## Secrets'));

describe('Meta templates', () => {
  it('lists every template in the README, and no others', () => {
    expect(META_TEMPLATES.map((t) => t.name)).toEqual([...section.matchAll(/^\*\*`(\w+)`\*\*/gm)].map((m) => m[1]));
  });

  it.each(META_TEMPLATES)('$name has the README wording and samples', (t) => {
    const part = section.slice(section.indexOf(`**\`${t.name}\`**`));
    expect(t.body).toBe(/^> (.+)$/m.exec(part)?.[1]);
    expect(t.vars.map((v) => `\`${v.sample}\``).join(', ')).toBe(/^Samples: (.+)$/m.exec(part)?.[1]);
    expect(part.split('\n')[0]!.includes('**Document**')).toBe(t.header === 'Document');
    expect(templatePreview(t)).not.toContain('{{');
  });
});
