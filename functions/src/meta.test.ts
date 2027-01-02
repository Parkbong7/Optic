import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase-functions', () => ({ logger: { info: vi.fn(), warn: vi.fn() } }));
vi.mock('./config.js', () => ({ GRAPH_VERSION: { value: () => 'v1' }, WHATSAPP_TOKEN: { value: () => 'token' } }));
const { sendTemplate, uploadImage } = await import('./meta.js');

const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const msg = { phoneId: '1', to: '919000055501', template: 't', lang: 'en', params: ['Priya'] };
const sentHeader = (f: ReturnType<typeof vi.fn>) =>
  JSON.parse(f.mock.calls[0]![1].body).template.components.find((c: { type: string }) => c.type === 'header');

afterEach(() => vi.unstubAllGlobals());

describe('template header', () => {
  it('sends a picture, a PDF, or no header', async () => {
    const f = vi.fn(async () => answer({ messages: [{ id: 'wamid' }] }));
    vi.stubGlobal('fetch', f);
    await sendTemplate({ ...msg, header: { type: 'image', mediaId: 'm1' } });
    expect(sentHeader(f)).toEqual({ type: 'header', parameters: [{ type: 'image', image: { id: 'm1' } }] });
    f.mockClear();
    await sendTemplate({ ...msg, header: { type: 'document', mediaId: 'm2', filename: 'Bill.pdf' } });
    expect(sentHeader(f)).toEqual({ type: 'header', parameters: [{ type: 'document', document: { id: 'm2', filename: 'Bill.pdf' } }] });
    f.mockClear();
    await sendTemplate(msg);
    expect(sentHeader(f)).toBeUndefined();
  });
});

describe('uploadImage', () => {
  it('uploads the same picture once, and a changed one again', async () => {
    let n = 0;
    const f = vi.fn(async (_url: string, _init: RequestInit) => answer({ id: `media${++n}` }));
    vi.stubGlobal('fetch', f);
    const pic = (s: string) => `data:image/jpeg;base64,${Buffer.from(s).toString('base64')}`;
    expect(await uploadImage('1', pic('one'))).toBe('media1');
    expect(await uploadImage('1', pic('one'))).toBe('media1');
    expect(await uploadImage('1', pic('two'))).toBe('media2');
    const file = (f.mock.calls[0]![1].body as FormData).get('file') as File;
    expect([file.type, await file.text()]).toEqual(['image/jpeg', 'one']);
  });
  it('refuses something that is not a picture', async () => {
    await expect(uploadImage('1', 'https://example.com/a.jpg')).rejects.toThrow('could not be read');
  });
});
