import { beforeEach, expect, it, vi } from 'vitest';

const docs: Record<string, Record<string, unknown> | undefined> = {};
const snap = (path: string) => ({ data: () => docs[path], get: (k: string) => docs[path]?.[k] });
const db = { collection: (c: string) => ({ doc: (d: string) => ({ get: async () => snap(`${c}/${d}`) }) }) };
const createAndSend = vi.fn();
const uploadPdf = vi.fn();
const requireAccess = vi.fn();
const assertCanSend = vi.fn();
vi.mock('firebase-functions/v2/https', () => ({
  onCall: (_: unknown, run: unknown) => run,
  HttpsError: class extends Error { constructor(readonly code: string, m: string) { super(m); } },
}));
vi.mock('./access.js', () => ({ requireAccess }));
vi.mock('./callables.js', () => ({ pdfBytes: (b: string) => Buffer.from(b, 'base64') }));
vi.mock('./config.js', () => ({
  COL: { eyeExams: 'eyeExams', customers: 'customers' }, REGION: 'x', WHATSAPP_TOKEN: {}, db,
  company: async () => ({ name: 'Clear View', phone: '+91 90000 55500' }),
  waSettings: async () => ({ phoneId: '1', lang: 'en', reportTemplate: 'eye_report' }),
}));
vi.mock('./messages.js', () => ({ PlanBlocked: class extends Error {}, audit: vi.fn(), createAndSend, messagesCol: () => ({ doc: () => ({ get: async () => snap('messages/last') }) }) }));
vi.mock('./meta.js', () => ({ uploadPdf }));
vi.mock('./plan.js', () => ({ assertCanSend }));
const { sendEyeReport } = await import('./eyeReport.js');
const send = (data: object) => (sendEyeReport as unknown as (r: object) => Promise<unknown>)({ data: { customerId: 'c1', examId: 'e1', pdf: 'JVBERi0=', ...data } });

beforeEach(() => {
  for (const k of Object.keys(docs)) delete docs[k];
  docs['customers/c1'] = { name: 'Mrs Asha Rao', phone: '+91 98765 43210', optIn: true };
  docs['customers/c2'] = { name: 'Ravi', phone: '+91 98765 43211', optIn: true };
  docs['eyeExams/e1'] = { cust: 'c1', date: '2026-07-08' };
  requireAccess.mockReset().mockResolvedValue({ uid: 'u1', name: 'Meera' });
  assertCanSend.mockReset().mockResolvedValue(undefined);
  uploadPdf.mockReset().mockResolvedValue('media1');
  createAndSend.mockReset().mockResolvedValue('sent');
});

it('sends the PDF to the customer with the eye report template', async () => {
  expect(await send({})).toEqual({ result: 'sent' });
  expect(requireAccess).toHaveBeenCalledWith(expect.anything(), 'customers', 2);
  expect(assertCanSend).toHaveBeenCalledWith('report');
  expect(createAndSend.mock.calls[0]![1]).toEqual({
    cust: 'c1', kind: 'report', type: 'Eye report', to: '919876543210', template: 'eye_report',
    params: ['Asha', '8 Jul 2026', 'Clear View', '+91 90000 55500'],
    header: { type: 'document', mediaId: 'media1', filename: 'Eye-report-2026-07-08.pdf' }, ref: 'e1', by: 'u1',
  });
});
it("never sends one customer's report to another", async () => {
  await expect(send({ customerId: 'c2' })).rejects.toMatchObject({ code: 'not-found' });
  expect(uploadPdf).not.toHaveBeenCalled();
});
it('sends nothing without agreement, a valid number or the right role', async () => {
  docs['customers/c1']!.optIn = false;
  await expect(send({})).rejects.toMatchObject({ code: 'failed-precondition' });
  docs['customers/c1'] = { name: 'Asha', phone: '12', optIn: true };
  await expect(send({})).rejects.toMatchObject({ code: 'failed-precondition' });
  requireAccess.mockRejectedValue(new Error('no'));
  await expect(send({})).rejects.toThrow('no');
  expect(uploadPdf).not.toHaveBeenCalled();
});
it('says when Meta has no approved template yet', async () => {
  createAndSend.mockResolvedValue('failed');
  docs['messages/last'] = { errorCode: 132001 };
  expect(await send({})).toEqual({ result: 'failed', noTemplate: true });
});
