import { createHmac } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';

let copyUrl = '';
const update = vi.fn();
const found = vi.fn();
const ref = {};
vi.mock('firebase-functions/v2/https', () => ({ onRequest: (_: unknown, run: unknown) => run }));
vi.mock('firebase-functions', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('./config.js', () => ({
  COL: { customers: 'customers' }, REGION: 'x',
  WHATSAPP_APP_SECRET: { value: () => 'secret' }, WHATSAPP_VERIFY_TOKEN: { value: () => 'v' }, WHATSAPP_COPY_URL: { value: () => copyUrl },
  db: { runTransaction: (run: (tx: object) => unknown) => run({ get: async () => ({ data: () => ({ status: 'Sent' }) }), update }) },
}));
vi.mock('./messages.js', () => ({ audit: vi.fn(), messagesCol: () => ({ where: () => ({ limit: () => ({ get: found }) }) }) }));
vi.mock('./plan.js', () => ({ countUsage: vi.fn() }));
const { whatsappWebhook } = await import('./webhook.js');

const body = { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { statuses: [{ id: 'wamid.1', status: 'delivered' }] } }] }] };
const raw = Buffer.from(JSON.stringify(body));
const good = `sha256=${createHmac('sha256', 'secret').update(raw).digest('hex')}`;
const post = async (signature = good) => {
  let code = 0;
  const res = { sendStatus: (c: number) => { code = c; } };
  await (whatsappWebhook as unknown as (a: object, b: object) => Promise<void>)({ method: 'POST', body, rawBody: raw, get: () => signature }, res);
  return code;
};
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

beforeEach(() => {
  copyUrl = 'https://test.example/hook';
  update.mockReset();
  found.mockReset().mockResolvedValue({ docs: [{ ref }] });
  fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200 });
});

it('updates its own message and passes the same bytes and signature on', async () => {
  expect(await post()).toBe(200);
  expect(update).toHaveBeenCalledWith(ref, expect.objectContaining({ status: 'Delivered' }));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe('https://test.example/hook');
  expect(Buffer.from(init.body).equals(raw)).toBe(true);
  expect(init.headers['X-Hub-Signature-256']).toBe(good);
});

it('passes on reports for messages it did not send itself', async () => {
  found.mockResolvedValue({ docs: [] });
  expect(await post()).toBe(200);
  expect(update).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('still works when the other site is down or refuses', async () => {
  fetchMock.mockRejectedValueOnce(new Error('down'));
  expect(await post()).toBe(200);
  fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
  expect(await post()).toBe(200);
  expect(update).toHaveBeenCalledTimes(2);
});

it('sends no copy without an address, and none for a call that is not from Meta', async () => {
  expect(await post('sha256=00')).toBe(401);
  copyUrl = '';
  expect(await post()).toBe(200);
  expect(fetchMock).not.toHaveBeenCalled();
});
