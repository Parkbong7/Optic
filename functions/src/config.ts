// Shared setup: Firebase Admin, secrets and the settings documents the functions read.

import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { defineSecret, defineString } from 'firebase-functions/params';

if (!getApps().length) initializeApp();

export const db = getFirestore();

/** Mumbai, closest region to the shop. */
export const REGION = 'asia-south1';
export const TIME_ZONE = 'Asia/Kolkata';

/** Permanent access token of the Meta system user. Lives in Secret Manager, never in Firestore (PDF p.4). */
export const WHATSAPP_TOKEN = defineSecret('WHATSAPP_TOKEN');
/** Meta app secret, used to check that webhook calls really come from Meta. */
export const WHATSAPP_APP_SECRET = defineSecret('WHATSAPP_APP_SECRET');
/** Any random string; typed again in the Meta app dashboard when the webhook is registered. */
export const WHATSAPP_VERIFY_TOKEN = defineSecret('WHATSAPP_VERIFY_TOKEN');

/** Mixed into every PIN hash, so leaked hashes cannot be tried offline (see pin.ts). */
export const PIN_PEPPER = defineSecret('PIN_PEPPER');
/** One-time code typed on the first-time setup screen. Delete it after setup if you like. */
export const SETUP_CODE = defineSecret('SETUP_CODE');

/** Paytm merchant key and Pine Labs security token, for the card machines (machinePay.ts). "not-set-yet" until the shop has them. */
export const PAYTM_KEY = defineSecret('PAYTM_KEY');
export const PINELABS_TOKEN = defineSecret('PINELABS_TOKEN');
/** The makers' addresses. Change them in functions/.env if Paytm or Pine Labs gives the shop another one. */
export const MACHINE_URLS = {
  paytm: {
    live: defineString('PAYTM_LIVE_URL', { default: 'https://securegw-edc.paytm.in' }),
    test: defineString('PAYTM_TEST_URL', { default: 'https://securegw-stage.paytmpayments.in' }),
  },
  pinelabs: {
    live: defineString('PINELABS_LIVE_URL', { default: 'https://www.plutuscloudservice.in:8201' }),
    test: defineString('PINELABS_TEST_URL', { default: 'https://www.plutuscloudserviceuat.in:8201' }),
  },
};

/** Every record carries a branch ID so more shops can be added later (PDF p.1). */
export const BRANCH = 'main';

export const GRAPH_VERSION = defineString('WHATSAPP_GRAPH_VERSION', { default: 'v23.0' });
/**
 * Meta reports to one address per WhatsApp number. When the test site uses the same number, the live
 * site passes a copy of every report on to this address. Empty: no copy. Set in functions/.env.<project>.
 */
export const WHATSAPP_COPY_URL = defineString('WHATSAPP_COPY_URL', { default: '' });

export const COL = {
  settings: 'settings',
  customers: 'customers',
  eyeExams: 'eyeExams',
  appointments: 'appointments',
  lensOrders: 'lensOrders',
  invoices: 'invoices',
  messages: 'messages',
  roles: 'roles',
  users: 'users',
  pins: 'pins',
  devices: 'devices',
  masters: 'masters',
  products: 'products',
  stockMoves: 'stockMoves',
  suppliers: 'suppliers',
  expenses: 'expenses',
  counters: 'counters',
  dailyTotals: 'dailyTotals',
  auditLog: 'auditLog',
  machinePays: 'machinePays',
} as const;

/** settings/whatsapp (PDF p.4: "WhatsApp options"). Names match the frontend's WaSettings. */
export interface WaSettings {
  on: boolean;
  months: number;
  /** HH:MM, India time. */
  time: string;
  /** Phone number ID from the Meta app dashboard (not the phone number itself). */
  phoneId: string;
  /** Approved template names. */
  template: string;
  pickupTemplate: string;
  billTemplate: string;
  balanceTemplate: string;
  reportTemplate: string;
  /** Template language code exactly as approved in Meta, e.g. en or en_US. */
  lang: string;
  /** Send the pickup message when a lens order becomes Ready. */
  ready: boolean;
  /** Remind customers of a balance every 3 days until the bill is paid. Missing = off. */
  autoBalance?: boolean;
  /** Picture for a checkup template with an image header, as a JPG data URL. Missing or empty = the template has none. */
  reminderImage?: string;
  /** Set by the reminder job; the date of the last daily run. */
  lastRunDate?: string | null;
}

export const WA_DEFAULTS: WaSettings = {
  on: false,
  months: 6,
  time: '10:00',
  phoneId: '',
  template: 'eye_checkup_reminder',
  pickupTemplate: 'glasses_ready',
  billTemplate: 'bill_copy',
  balanceTemplate: 'balance_reminder',
  reportTemplate: 'eye_report',
  lang: 'en',
  ready: true,
};

export interface Company {
  name: string;
  phone: string;
}

export async function waSettings(): Promise<WaSettings> {
  const snap = await db.collection(COL.settings).doc('whatsapp').get();
  return { ...WA_DEFAULTS, ...(snap.data() as Partial<WaSettings> | undefined) };
}

export async function company(): Promise<Company> {
  const snap = await db.collection(COL.settings).doc('company').get();
  const d = snap.data() ?? {};
  return { name: String(d.name ?? ''), phone: String(d.phone ?? '') };
}
