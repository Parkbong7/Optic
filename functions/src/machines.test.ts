import { createDecipheriv, createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { askStatus, cancelSale, paytmChecksum, sendSale, type Link, type Post, type Sale } from './machines';

const paytm: Link = { machine: { id: 'a', name: 'C1', provider: 'paytm', code: '12345678' }, merchant: 'MID1', secret: 'k'.repeat(16), baseUrl: 'https://p' };
const pine: Link = { machine: { id: 'b', name: 'C2', provider: 'pinelabs', code: '7', store: '9' }, merchant: '55', secret: 'tok', baseUrl: 'https://q' };
const sale: Sale = { id: 'abcdef123456', paise: 157550, method: 'card', sentAt: '2027-01-08 10:20:30', ref: '501' };
const answer = (r: unknown): Post => async () => r as Record<string, any>;
const broken: Post = async () => { throw new Error('timeout'); };

describe('paytm checksum', () => {
  it('is the salted SHA-256 of the values in key order, encrypted with the merchant key', () => {
    const sum = paytmChecksum({ b: '2', a: '1' }, paytm.secret, 'SALT');
    const d = createDecipheriv('aes-128-cbc', paytm.secret, '@@@@&&&&####$$$$');
    expect(d.update(sum, 'base64', 'latin1') + d.final('latin1')).toBe(createHash('sha256').update('1|2|SALT').digest('hex') + 'SALT');
    expect(sum).toHaveLength(108);
  });
  it('refuses a key of the wrong length', () => expect(() => paytmChecksum({}, 'short')).toThrow());
});

describe('sending', () => {
  it('sends paise to the right terminal', async () => {
    const seen: any[] = [];
    await sendSale(paytm, sale, async (url, body) => (seen.push([url, body]), { body: { resultInfo: { resultStatus: 'A', resultCodeId: '0009' } } }));
    await sendSale(pine, { ...sale, method: 'upi' }, async (url, body) => (seen.push([url, body]), { ResponseCode: 0, PlutusTransactionReferenceID: 501 }));
    expect(seen[0][0]).toBe('https://p/ecr/payment/request');
    expect(seen[0][1].body).toMatchObject({ transactionAmount: '157550', paytmTid: '12345678', merchantTransactionId: sale.id });
    expect(seen[1][1]).toMatchObject({ Amount: 157550, AllowedPaymentMode: '10', ClientId: 7, StoreId: 9, MerchantID: 55 });
  });
  it('tells a refusal from no clear answer', async () => {
    expect(await sendSale(pine, sale, answer({ ResponseCode: 1, ResponseMessage: 'INVALID INPUT' }))).toMatchObject({ state: 'refused' });
    expect(await sendSale(paytm, sale, answer({ body: { resultInfo: { resultStatus: 'F', resultCodeId: '0007', resultMsg: 'x' } } }))).toMatchObject({ state: 'refused' });
    expect(await sendSale(paytm, sale, answer({ body: { resultInfo: { resultStatus: 'F', resultCodeId: '0012' } } }))).toMatchObject({ state: 'unknown' });
    for (const l of [paytm, pine]) {
      expect(await sendSale(l, sale, broken)).toMatchObject({ state: 'unknown' });
      expect(await sendSale(l, sale, answer({}))).toMatchObject({ state: 'unknown' });
    }
  });
});

describe('status', () => {
  const paytmSays = (code: string, more = {}) => askStatus(paytm, sale, sale.sentAt, answer({ body: { resultInfo: { resultCodeId: code }, ...more } }));
  it('paytm: paid, failed, and everything else is waiting', async () => {
    expect(await paytmSays('0000', { transactionAmount: '157550', payMethod: 'UPI', retrievalReferenceNo: 'R1' })).toEqual({ state: 'paid', info: { paise: 157550, method: 'upi', rrn: 'R1', auth: '' } });
    expect(await paytmSays('0011')).toMatchObject({ state: 'failed' });
    for (const c of ['0010', '0030', '0012', '0330', '0404', '', '9999']) expect(await paytmSays(c)).toMatchObject({ state: 'waiting' });
  });
  it('pine labs: codes it does not document are waiting, never failed', async () => {
    const says = (r: unknown) => askStatus(pine, sale, '', answer(r));
    expect(await says({ ResponseCode: 0, ResponseMessage: 'TXN APPROVED', TransactionData: [{ Tag: 'AmountInPaisa', Value: '157550' }, { Tag: 'RRN', Value: '77' }] })).toMatchObject({ state: 'paid', info: { paise: 157550, rrn: '77' } });
    expect(await says({ ResponseCode: 1008, ResponseMessage: 'TXN VOIDED' })).toMatchObject({ state: 'failed' });
    for (const r of [{ ResponseCode: 1001, ResponseMessage: 'TXN UPLOADED' }, { ResponseCode: 1, ResponseMessage: 'X' }, {}, { ResponseCode: null }]) expect(await says(r)).toMatchObject({ state: 'waiting' });
  });
  it('a lost connection is waiting', async () => {
    for (const l of [paytm, pine]) expect(await askStatus(l, sale, sale.sentAt, broken)).toMatchObject({ state: 'waiting' });
  });
});

it('cancel counts only when Pine Labs confirms it', async () => {
  expect(await cancelSale(pine, sale, answer({ ResponseCode: 0 }))).toBe(true);
  expect(await cancelSale(pine, sale, answer({ ResponseCode: 1 }))).toBe(false);
  expect(await cancelSale(pine, sale, broken)).toBe(false);
  expect(await cancelSale(paytm, sale, answer({ ResponseCode: 0 }))).toBe(false);
});
