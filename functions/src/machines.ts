// Talking to the card machines on the counter, through the maker's cloud: Paytm (wireless ECR API)
// and Pine Labs (Plutus cloud API). Pure apart from `post`: no Firebase imports, so it is unit tested.
//
// The rule that matters: only a clear answer ends a payment. Anything else (no answer, an error, a code the
// maker does not document) is "waiting". Reading it as "failed" could charge a customer twice.

import { createCipheriv, createHash, randomBytes } from 'node:crypto';

export type Provider = 'paytm' | 'pinelabs';
export type Method = 'card' | 'upi';

export interface Machine {
  id: string;
  name: string;
  provider: Provider;
  /** Paytm: the terminal ID (TID). Pine Labs: the Client ID of the machine. */
  code: string;
  /** Pine Labs only: the Store ID. */
  store?: string;
}

/** What one call needs to know. `merchant` is the Paytm MID or the Pine Labs Merchant ID. */
export interface Link {
  machine: Machine;
  merchant: string;
  /** Paytm merchant key, or Pine Labs security token. */
  secret: string;
  baseUrl: string;
}

export interface Sale {
  /** Our ID for this attempt: letters and digits, 12 to 32. Never reused for a second attempt. */
  id: string;
  paise: number;
  method: Method;
  /** India time, yyyy-MM-dd HH:mm:ss. Paytm wants the same value again when asked for the status. */
  sentAt: string;
  /** Pine Labs' own number for the payment, known once it accepts the request. */
  ref?: string | null;
}

export type SendResult = { state: 'sent'; ref: string | null } | { state: 'refused'; note: string } | { state: 'unknown'; note: string };

export interface PaidInfo {
  paise: number | null;
  /** How the customer really paid, when the machine says so. */
  method: Method | null;
  rrn: string;
  auth: string;
}
export type StatusResult = { state: 'paid'; info: PaidInfo } | { state: 'failed'; note: string } | { state: 'waiting'; note: string };

export type Post = (url: string, body: unknown) => Promise<Record<string, any>>;

const PLUTUS = '/API/CloudBasedIntegration/V1';

/** Minutes before Pine Labs drops a request nobody paid. Paytm drops it by itself after about 5. */
export const PINE_AUTO_CANCEL = 5;

/** Paytm's signature: values sorted by key and joined with |, SHA-256 with a 4-character salt, then AES-128-CBC. */
export function paytmChecksum(body: Record<string, string>, key: string, salt = randomBytes(3).toString('base64')): string {
  if (Buffer.byteLength(key) !== 16) throw new Error('The Paytm merchant key must be 16 characters.');
  const joined = Object.keys(body).sort().map((k) => body[k]).join('|');
  const hash = createHash('sha256').update(`${joined}|${salt}`).digest('hex') + salt;
  const c = createCipheriv('aes-128-cbc', key, '@@@@&&&&####$$$$');
  return c.update(hash, 'latin1', 'base64') + c.final('base64');
}

const paytmRequest = (body: Record<string, string>, l: Link, now: string) => ({
  head: { requestTimeStamp: now, channelId: 'EDC', checksum: paytmChecksum(body, l.secret), version: '3.1' },
  body,
});

const pineIds = (l: Link) => ({ MerchantID: Number(l.merchant), SecurityToken: l.secret });

const said = (v: unknown) => String(v ?? '').trim().slice(0, 160);

export async function sendSale(l: Link, s: Sale, post: Post): Promise<SendResult> {
  try {
    if (l.machine.provider === 'paytm') {
      const body = {
        paytmMid: l.merchant,
        paytmTid: l.machine.code,
        transactionDateTime: s.sentAt,
        merchantTransactionId: s.id,
        transactionAmount: String(s.paise),
      };
      const r = (await post(`${l.baseUrl}/ecr/payment/request`, paytmRequest(body, l, s.sentAt)))?.body?.resultInfo;
      if (r?.resultCodeId === '0009' || r?.resultStatus === 'A') return { state: 'sent', ref: null };
      // 0012 is "system error" and 0233 "duplicate order": the request may still be on the machine.
      if (!r?.resultCodeId || r.resultCodeId === '0012' || r.resultCodeId === '0233') return { state: 'unknown', note: said(r?.resultMsg) };
      return { state: 'refused', note: `Paytm: ${said(r.resultMsg) || r.resultCodeId}` };
    }
    const r = await post(`${l.baseUrl}${PLUTUS}/UploadBilledTransaction`, {
      TransactionNumber: s.id,
      SequenceNumber: 1,
      AllowedPaymentMode: s.method === 'upi' ? '10' : '1',
      Amount: s.paise,
      UserID: '',
      ...pineIds(l),
      ClientId: Number(l.machine.code),
      StoreId: Number(l.machine.store),
      AutoCancelDurationInMinutes: PINE_AUTO_CANCEL,
      TotalInvoiceAmount: s.paise,
    });
    if (Number(r?.ResponseCode) === 0 && Number(r?.PlutusTransactionReferenceID) > 0 && r.ResponseCode !== null) {
      return { state: 'sent', ref: String(r.PlutusTransactionReferenceID) };
    }
    if (typeof r?.ResponseCode !== 'number' && typeof r?.ResponseCode !== 'string') return { state: 'unknown', note: '' };
    return { state: 'refused', note: `Pine Labs: ${said(r.ResponseMessage) || r.ResponseCode}` };
  } catch (e) {
    return { state: 'unknown', note: said(e instanceof Error ? e.message : e) };
  }
}

export async function askStatus(l: Link, s: Sale, now: string, post: Post): Promise<StatusResult> {
  try {
    if (l.machine.provider === 'paytm') {
      const body = { paytmMid: l.merchant, paytmTid: l.machine.code, transactionDateTime: s.sentAt, merchantTransactionId: s.id };
      const b = (await post(`${l.baseUrl}/ecr/V2/payment/status`, paytmRequest(body, l, now)))?.body;
      const code = String(b?.resultInfo?.resultCodeId ?? '');
      const note = said(b?.resultInfo?.resultMsg);
      if (code === '0000') {
        const pay = String(b.payMethod ?? '').toUpperCase();
        return {
          state: 'paid',
          info: {
            paise: digits(b.transactionAmount),
            method: pay === 'UPI' ? 'upi' : /CARD|EMI/.test(pay) ? 'card' : null,
            rrn: said(b.retrievalReferenceNo),
            auth: said(b.authCode),
          },
        };
      }
      // 0011 is the only code that says the sale itself failed; the rest are about the question, not the sale.
      return code === '0011' ? { state: 'failed', note: note || 'The payment failed on the machine.' } : { state: 'waiting', note };
    }
    if (!s.ref) return { state: 'waiting', note: '' };
    const r = await post(`${l.baseUrl}${PLUTUS}/GetCloudBasedTxnStatus`, {
      ...pineIds(l),
      ClientID: Number(l.machine.code),
      StoreID: Number(l.machine.store),
      PlutusTransactionReferenceID: Number(s.ref),
    });
    const note = said(r?.ResponseMessage);
    const code = r?.ResponseCode;
    if (String(code) === '1008') return { state: 'failed', note: 'The payment was voided on the machine.' };
    if (String(code) === '0' && /APPROVED/i.test(note)) {
      const tag = (name: string) => (Array.isArray(r.TransactionData) ? r.TransactionData : []).find((t: { Tag?: string }) => t?.Tag === name)?.Value;
      return { state: 'paid', info: { paise: digits(tag('AmountInPaisa')), method: s.method, rrn: said(tag('RRN')), auth: said(tag('ApprovalCode')) } };
    }
    return { state: 'waiting', note };
  } catch (e) {
    return { state: 'waiting', note: said(e instanceof Error ? e.message : e) };
  }
}

/** Takes the request off the machine. True only when the maker confirms. Paytm has no such call: staff cancel on the machine. */
export async function cancelSale(l: Link, s: Sale, post: Post): Promise<boolean> {
  if (l.machine.provider !== 'pinelabs' || !s.ref) return false;
  try {
    const r = await post(`${l.baseUrl}${PLUTUS}/CancelTransaction`, {
      ...pineIds(l),
      ClientID: Number(l.machine.code),
      StoreID: Number(l.machine.store),
      PlutusTransactionReferenceID: Number(s.ref),
      Amount: s.paise,
    });
    return String(r?.ResponseCode) === '0';
  } catch {
    return false;
  }
}

const digits = (v: unknown): number | null => (/^\d+$/.test(String(v ?? '')) ? Number(v) : null);

export const httpPost: Post = async (url, body) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`No clear answer (HTTP ${res.status}).`);
  return (await res.json()) as Record<string, any>;
};
