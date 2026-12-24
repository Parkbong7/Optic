// Meta WhatsApp Cloud API client: approved templates and document upload.
// https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages

import { GRAPH_VERSION, WHATSAPP_TOKEN } from './config.js';

export class MetaError extends Error {
  constructor(
    message: string,
    readonly code: number | null,
    readonly status: number,
  ) {
    super(message);
    this.name = 'MetaError';
  }
}

const base = () => `https://graph.facebook.com/${GRAPH_VERSION.value()}`;

async function call<T>(path: string, init: RequestInit): Promise<T> {
  const res = await fetch(`${base()}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${WHATSAPP_TOKEN.value()}`, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number; error_data?: { details?: string } } } & T;
  if (!res.ok || body.error) {
    const e = body.error;
    const detail = e?.error_data?.details ? `: ${e.error_data.details}` : '';
    throw new MetaError(`${e?.message ?? `HTTP ${res.status}`}${detail}`, e?.code ?? null, res.status);
  }
  return body;
}

export type TemplateHeader = { type: 'document'; mediaId: string; filename: string };

export interface TemplateMessage {
  phoneId: string;
  /** Digits with country code, no plus sign. */
  to: string;
  template: string;
  lang: string;
  /** Values for {{1}}, {{2}}, ... in the template body, in order. */
  params: string[];
  header?: TemplateHeader;
}

/** Template parameters may not contain new lines, tabs or more than four spaces in a row. */
const cleanParam = (s: string) => s.replace(/[\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim() || '-';

/** Sends an approved template. Returns Meta's message ID (wamid...). */
export async function sendTemplate(m: TemplateMessage): Promise<string> {
  const components: unknown[] = [];
  if (m.header) {
    components.push({
      type: 'header',
      parameters: [{ type: 'document', document: { id: m.header.mediaId, filename: m.header.filename } }],
    });
  }
  if (m.params.length) {
    components.push({ type: 'body', parameters: m.params.map((text) => ({ type: 'text', text: cleanParam(text) })) });
  }
  const body = await call<{ messages?: { id: string }[] }>(`${m.phoneId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: m.to,
      type: 'template',
      template: { name: m.template, language: { code: m.lang }, components },
    }),
  });
  const id = body.messages?.[0]?.id;
  if (!id) throw new MetaError('Meta did not return a message ID', null, 200);
  return id;
}

/** Uploads a PDF to Meta's media store (kept by Meta for 30 days) and returns its media ID. */
export async function uploadPdf(phoneId: string, bytes: Uint8Array, filename: string): Promise<string> {
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', 'application/pdf');
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), filename);
  const body = await call<{ id?: string }>(`${phoneId}/media`, { method: 'POST', body: form });
  if (!body.id) throw new MetaError('Meta did not return a media ID', null, 200);
  return body.id;
}

/**
 * Sends a typed text message. WhatsApp accepts this only within 24 hours of the customer's last
 * message to the shop; outside that window Meta refuses it (error 131047) and a template is needed.
 */
export async function sendText(phoneId: string, to: string, text: string): Promise<string> {
  const body = await call<{ messages?: { id: string }[] }>(`${phoneId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { preview_url: false, body: text } }),
  });
  const id = body.messages?.[0]?.id;
  if (!id) throw new MetaError('Meta did not return a message ID', null, 200);
  return id;
}
