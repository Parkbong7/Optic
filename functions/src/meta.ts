// Meta WhatsApp Cloud API client: approved templates and document upload.
// https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages

import { logger } from 'firebase-functions';
import { createHash } from 'node:crypto';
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

export type TemplateHeader = { type: 'document'; mediaId: string; filename: string } | { type: 'image'; mediaId: string };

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
      parameters: [
        m.header.type === 'image'
          ? { type: 'image', image: { id: m.header.mediaId } }
          : { type: 'document', document: { id: m.header.mediaId, filename: m.header.filename } },
      ],
    });
  }
  if (m.params.length) {
    components.push({ type: 'body', parameters: m.params.map((text) => ({ type: 'text', text: cleanParam(text) })) });
  }
  const body = await call<{ messages?: { id: string; message_status?: string }[] }>(`${m.phoneId}/messages`, {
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
  // "accepted", or "held_for_quality_assessment" when Meta keeps the message back for a while.
  logger.info('Meta answer', { metaId: id, template: m.template, messageStatus: body.messages?.[0]?.message_status ?? null });
  return id;
}

/** Uploads a PDF to Meta's media store (kept by Meta for 30 days) and returns its media ID. */
export const uploadPdf = (phoneId: string, bytes: Uint8Array, filename: string): Promise<string> =>
  uploadMedia(phoneId, bytes, 'application/pdf', filename);

async function uploadMedia(phoneId: string, bytes: Uint8Array, type: string, filename: string): Promise<string> {
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', type);
  form.append('file', new Blob([bytes], { type }), filename);
  const body = await call<{ id?: string }>(`${phoneId}/media`, { method: 'POST', body: form });
  if (!body.id) throw new MetaError('Meta did not return a media ID', null, 200);
  return body.id;
}

const IMAGE_REUSE_MS = 24 * 60 * 60 * 1000;
let lastImage: { key: string; mediaId: string; at: number } | null = null;

/** Uploads a picture kept as a data URL and returns its media ID. The same picture is uploaded once, not for every customer. */
export async function uploadImage(phoneId: string, dataUrl: string): Promise<string> {
  const m = /^data:(image\/(?:jpeg|png));base64,(.+)$/.exec(dataUrl);
  if (!m) throw new Error('The reminder picture could not be read. Choose it again in Settings, WhatsApp.');
  const key = createHash('sha256').update(`${phoneId} ${dataUrl}`).digest('hex');
  if (lastImage?.key === key && Date.now() - lastImage.at < IMAGE_REUSE_MS) return lastImage.mediaId;
  const mediaId = await uploadMedia(phoneId, Buffer.from(m[2]!, 'base64'), m[1]!, m[1] === 'image/png' ? 'reminder.png' : 'reminder.jpg');
  lastImage = { key, mediaId, at: Date.now() };
  return mediaId;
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
