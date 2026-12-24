// WATI API v3 client: approved templates only.
// https://docs.wati.io/reference/messagetemplate_sendtemplatemessages

import { WATI_BASE_URL, WATI_TOKEN } from './config.js';
import { buildParams, type WatiTemplate } from './watiParams.js';

export class WatiError extends Error {
  constructor(
    message: string,
    readonly code: number | null,
    readonly status: number,
  ) {
    super(message);
    this.name = 'WatiError';
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${WATI_BASE_URL.value()}/api/ext/v3/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${WATI_TOKEN.value()}`, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string } & T;
  if (!res.ok) throw new WatiError(body.message ?? body.error ?? `WATI answered HTTP ${res.status}`, null, res.status);
  return body;
}

async function findTemplate(name: string): Promise<WatiTemplate> {
  for (let page = 1; page <= 10; page++) {
    const r = await call<{ templates?: WatiTemplate[] }>(`messageTemplates?page_number=${page}&page_size=100`);
    const list = r.templates ?? [];
    const found = list.find((t) => t.name === name);
    if (found) return found;
    if (list.length < 100) break;
  }
  throw new WatiError(`Template "${name}" does not exist in WATI.`, null, 404);
}

export interface TemplateMessage {
  /** Digits with country code, no plus sign. */
  to: string;
  template: string;
  /** Values for the body variables, in the order they appear. */
  params: string[];
  /** Download link of the PDF, for a template with a document header. */
  documentUrl?: string;
  /** Our message ID; WATI repeats it in its delivery events. */
  localId: string;
}

interface SendResult {
  success?: boolean;
  error?: string | null;
  recipients?: { errors?: string[] }[];
}

/** Sends an approved template. WATI can refuse with HTTP 200, so the body is checked too. */
export async function sendTemplate(m: TemplateMessage): Promise<void> {
  const template = await findTemplate(m.template);
  let custom_params: { name: string; value: string }[];
  try {
    custom_params = buildParams(template, m.params, m.documentUrl);
  } catch (e) {
    throw new WatiError((e as Error).message, null, 400);
  }
  const r = await call<SendResult>('messageTemplates/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      template_name: m.template,
      broadcast_name: m.localId,
      recipients: [{ phone_number: m.to, local_message_id: m.localId, custom_params }],
    }),
  });
  const errors = (r.recipients ?? []).flatMap((x) => x.errors ?? []);
  if (!r.success || errors.length) throw new WatiError(errors.join('; ') || r.error || 'WATI did not accept the message.', null, 200);
}
