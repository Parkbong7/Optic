// Domain types. Mirrors the collections in the Plan PDF (p.5) and the reference demo.

import type { ShopPlan, Usage } from './lib/plan';

export const MODULE_KEYS = [
  'dashboard',
  'customers',
  'appointments',
  'billing',
  'invoices',
  'orders',
  'inventory',
  'expenses',
  'whatsapp',
  'reports',
  'setup',
] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

/** 0 = no access, 1 = view, 2 = view and edit (PDF p.2, Settings). */
export type Level = 0 | 1 | 2;

export type Stage = 'Clear' | 'Mild' | 'Moderate' | 'Severe';
export type EyeSide = 'Both' | 'Right' | 'Left';
export type PayMode = string;

export interface Role {
  id: string;
  name: string;
  perms: Record<ModuleKey, Level>;
}

export interface User {
  id: string;
  name: string;
  role: string;
  pin: string;
  /** Live mode: the sign-in email. Users without one still use name and PIN once. */
  email?: string;
  active: boolean;
  /** Consecutive wrong PINs. Locks at 5 (PDF p.3). */
  failed: number;
  /** Epoch ms until which the name is locked. */
  lockedUntil: number | null;
}

export interface Device {
  id: string;
  name: string;
  approved: boolean;
  /** Short code shown on the waiting device (live mode), so the admin approves the right one. */
  code?: string;
  /** The name the admin gave it, such as "Counter PC". `name` keeps what the browser reported. */
  label?: string;
}

export interface Company {
  name: string;
  tag: string;
  logo: string;
  gstin: string;
  phone: string;
  email: string;
  address: string;
  gstPrefix: string;
  billPrefix: string;
  terms: string;
}

export interface WaSettings {
  on: boolean;
  months: number;
  time: string;
  phoneId: string;
  /** Approved Meta template names: checkup reminder, glasses ready, bill copy. */
  template: string;
  pickupTemplate: string;
  billTemplate: string;
  /** Approved Meta template for a balance still due on a bill. */
  balanceTemplate: string;
  /** Approved Meta template, with a document header, for the eye report. */
  reportTemplate: string;
  /** Template language code exactly as approved in Meta, e.g. en or en_US. */
  lang: string;
  text: string;
  ready: boolean;
  /** Send the bill on WhatsApp by itself when it is saved (customer agreed to WhatsApp). Missing = on. */
  autoBill?: boolean;
  /** Picture for a checkup template with an image header, as a JPG data URL. Missing or empty = none. */
  reminderImage?: string;
  /** Remind customers of a balance every 3 days until the bill is paid. Missing = off. */
  autoBalance?: boolean;
}

export interface CardMachine {
  id: string;
  /** What staff call it, such as "Counter 1". */
  name: string;
  provider: 'paytm' | 'pinelabs';
  /** Paytm: terminal ID (TID). Pine Labs: Client ID. */
  code: string;
  /** Pine Labs: Store ID. */
  store: string;
}

/** settings/cardMachine. The secret keys are on the server only. */
export interface CardMachineSettings {
  on: boolean;
  /** Test mode uses the makers' test servers: no real money moves. */
  test: boolean;
  /** The payment modes that go to the machine. */
  card: string;
  upi: string;
  paytmMid: string;
  pineMerchantId: string;
  machines: CardMachine[];
}

/** settings/upiQr: the shop's own UPI QR code, shown when a customer pays by `mode`. Empty vpa = off. */
export interface UpiQrSettings {
  /** The shop's UPI ID, such as shop@okhdfcbank. */
  vpa: string;
  /** The payee name in the QR code. */
  name: string;
  mode: string;
}

/** A payment sent to a card machine (see functions/src/machinePay.ts for what each status means). */
export interface MachinePay {
  id: string;
  kind: 'bill' | 'receipt';
  status: 'waiting' | 'saved' | 'failed' | 'stopped' | 'check' | 'refunded';
  note: string;
  amt: number;
  mode: string;
  machine: string;
  provider: string;
  test: boolean;
  invoiceId: string;
  /** Bill or receipt number, once saved. */
  no: string;
  /** Stopping needs a person to look at the machine first. */
  confirm?: boolean;
}

export interface Category {
  name: string;
  hsn: string;
  gst: number;
}

export interface Masters {
  categories: Category[];
  brands: string[];
  conditions: string[];
  expenses: string[];
  modes: string[];
  purposes: string[];
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  born: number;
  city: string;
  optIn: boolean;
  since: string;
  note: string;
}

export interface Eye {
  sph: number;
  cyl: number;
  axis: number;
  add: number;
  va: string;
}

export interface Cond {
  name: string;
  eye: EyeSide;
  stage: Stage;
}

export interface Exam {
  id: string;
  cust: string;
  date: string;
  by: string;
  R: Eye;
  L: Eye;
  pd: number | '';
  iop: [number | '', number | ''];
  conds: Cond[];
  advice: string;
  note: string;
  /** When it was saved, in ms. Puts two checkups of one day in order. */
  createdAt?: number;
}

export type ApptStatus =
  | 'Booked'
  | 'Confirmed'
  | 'Arrived'
  | 'In checkup'
  | 'Completed'
  | 'No-show'
  | 'Cancelled';

export interface Appt {
  id: string;
  date: string;
  time: string;
  cust: string;
  purpose: string;
  status: ApptStatus;
  note: string;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  cat: string;
  brand: string;
  cost: number;
  price: number;
  min: number;
  hsn: string;
  gst: number;
  expiry: string;
  service?: boolean;
}

export type MoveType = 'Opening' | 'Purchase' | 'Sale' | 'Return' | 'Adjustment';

export interface Move {
  date: string;
  p: string;
  type: MoveType;
  qty: number;
  cost: number;
  ref: string;
}

export interface Pay {
  date: string;
  amt: number;
  mode: PayMode;
  /** Taken on a card machine: which maker's, and the bank's reference number. */
  via?: string;
  rrn?: string;
  /** Set on a balance paid after the bill: its own receipt number, like RCP/2026-27/0001. */
  no?: string;
  /** Who took it (receipts only). */
  by?: string;
  /** Balance on the bill just before this payment (receipts only). */
  before?: number;
  /** The request it came from, so a repeated tap saves once (receipts only). */
  rid?: string;
}

export interface InvoiceLine {
  p: string;
  name: string;
  sku: string;
  cat: string;
  hsn: string;
  cost: number;
  price: number;
  qty: number;
  rate: number;
  taxable: number;
  tax: number;
}

/** Kept on the bills and lens orders of a customer who was deleted. */
export interface Buyer {
  name: string;
  phone: string;
  city: string;
}

export interface Invoice {
  id: string;
  no: string;
  date: string;
  cust: string;
  gst: boolean;
  by: string;
  lines: InvoiceLine[];
  gross: number;
  disc: number;
  taxable: number;
  tax: number;
  round: number;
  total: number;
  pays: Pay[];
  cancelled: boolean;
  why?: string;
  buyer?: Buyer;
}

export type OrderStatus = 'Ordered' | 'In lab' | 'Fitting' | 'Ready' | 'Delivered';

export interface LensOrder {
  id: string;
  /** Order number shown on screens, like LO-0007. Older orders have none; see orderNo(). */
  no?: string;
  cust: string;
  item: string;
  status: OrderStatus;
  date: string;
  due: string;
  lab: string;
  inv: string;
  buyer?: Buyer;
}

export type ExpenseStatus = 'Paid' | 'Due';

export interface Expense {
  id: string;
  date: string;
  cat: string;
  amt: number;
  note: string;
  status: ExpenseStatus;
  mode: PayMode;
  /** Copied as Due on the 1st of every month by the server's nightly job. */
  repeat?: boolean;
}

export interface Msg {
  id: string;
  cust: string;
  date: string;
  type: string;
  /** Received = a customer reply (STOP); Skipped = a retry dropped because it no longer applied. */
  status: 'Queued' | 'Sent' | 'Delivered' | 'Read' | 'Failed' | 'Received' | 'Skipped';
  /** Meta's reason when a message failed or was skipped. */
  error?: string | null;
  attempts?: number;
  /** What the customer saw, or what they wrote back (status Received). Missing on old and demo messages. */
  text?: string | null;
  /** When it was created, as an ISO time. Missing on demo messages. */
  at?: string;
}

export interface Supplier {
  id: string;
  name: string;
  items: string;
  phone: string;
}

export interface AuditEntry {
  id: string;
  at: string;
  user: string;
  action: string;
  record: string;
}

export interface CartLine {
  p: string;
  qty: number;
  price: number;
}

export interface Cart {
  cust: string;
  lines: CartLine[];
  disc: string;
  dt: '₹' | '%';
  pay: 'Full' | 'Advance';
  adv: string;
  mode: PayMode;
  /** Split payment: the second mode and its amount. `mode` takes the rest. Unset = one mode. */
  mode2?: PayMode;
  amt2?: string;
  lab: boolean;
  due: string;
}

export interface DbState {
  id: number;
  seq: Record<string, number>;
  company: Company;
  wa: WaSettings;
  masters: Masters;
  roles: Role[];
  users: User[];
  devices: Device[];
  suppliers: Supplier[];
  customers: Customer[];
  exams: Exam[];
  appts: Appt[];
  products: Product[];
  moves: Move[];
  invoices: Invoice[];
  orders: LensOrder[];
  expenses: Expense[];
  msgs: Msg[];
  audit: AuditEntry[];
  cart: Cart | null;
  /** Optimize CRM subscription (settings/plan). Missing = no plan limits (demo, older shops). */
  plan?: ShopPlan | null;
  /** Card machines (live mode only). Missing = never set up. */
  cardMachine?: CardMachineSettings | null;
  /** The shop's UPI QR code. Missing = never set up. */
  upiQr?: UpiQrSettings | null;
  /** Payments that came on a machine but have no bill: staff must decide. */
  machinePays?: MachinePay[];
  /** Today's WhatsApp counters (usage/YYYY-MM-DD). */
  usage?: Usage | null;
}
