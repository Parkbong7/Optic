// The WhatsApp message templates every shop needs approved in Meta, as the panel shows them.
// The wording is kept in the shop app's functions/README.md; templates.test.ts checks they match.

export interface MetaTemplate {
  /** The name to enter in Meta, and the default in the shop's Settings, WhatsApp. */
  name: string;
  title: string;
  /** When the shop app sends it. */
  when: string;
  category: 'Utility';
  /** The bill is attached as a PDF, so its template needs a Document header. */
  header: 'None' | 'Document';
  body: string;
  /** What each {{n}} stands for, and the sample value Meta asks for. */
  vars: { what: string; sample: string }[];
  note?: string;
}

export const META_TEMPLATES: MetaTemplate[] = [
  {
    name: 'eye_checkup_reminder',
    title: 'Checkup reminder',
    when: 'Sent once when the next eye checkup is due. The shop turns it on from its WhatsApp page.',
    category: 'Utility',
    header: 'None',
    body: 'Hello {{1}}, your last eye checkup at {{2}} was on {{3}}. It is time to check your eyes again. Call {{4}} to book a visit. Reply STOP to stop these messages.',
    vars: [
      { what: 'Customer first name', sample: 'Priya' },
      { what: 'Shop name', sample: 'Clear View Opticals' },
      { what: 'Last checkup date', sample: '8 Jul 2026' },
      { what: 'Shop phone', sample: '+91 90000 55500' },
    ],
    note: 'Meta may move this one to Marketing.',
  },
  {
    name: 'glasses_ready',
    title: 'Glasses ready',
    when: 'Sent once when a lens order moves to Ready.',
    category: 'Utility',
    header: 'None',
    body: 'Hello {{1}}, your {{2}} is ready for pickup at {{3}}. Call {{4}} if you have any questions.',
    vars: [
      { what: 'Customer first name', sample: 'Priya' },
      { what: 'Item', sample: 'Progressive lenses' },
      { what: 'Shop name', sample: 'Clear View Opticals' },
      { what: 'Shop phone', sample: '+91 90000 55500' },
    ],
  },
  {
    name: 'bill_copy',
    title: 'Bill copy',
    when: 'Sent with the bill PDF when a bill is saved, or from the bill.',
    category: 'Utility',
    header: 'Document',
    body: 'Hello {{1}}, here is your bill {{2}} for {{3}} from {{4}}. Thank you for your visit.',
    vars: [
      { what: 'Customer first name', sample: 'Priya' },
      { what: 'Bill number', sample: 'GST-0012' },
      { what: 'Bill total', sample: 'Rs. 2,400' },
      { what: 'Shop name', sample: 'Clear View Opticals' },
    ],
    note: 'Choose the Document header and upload any PDF as the sample.',
  },
  {
    name: 'balance_reminder',
    title: 'Balance reminder',
    when: 'Sent from an unpaid bill, or by itself every 3 days until it is paid when the shop turns that on.',
    category: 'Utility',
    header: 'None',
    body: 'Hello {{1}}, a balance of {{2}} is due on your bill {{3}} from {{4}}. Please pay at the shop, or call {{5}} if you have any questions. If you have already paid, please ignore this message. Reply STOP to stop these messages.',
    vars: [
      { what: 'Customer first name', sample: 'Priya' },
      { what: 'Balance due', sample: 'Rs. 1,200' },
      { what: 'Bill number', sample: 'INV/2026-27/0012' },
      { what: 'Shop name', sample: 'Clear View Opticals' },
      { what: 'Shop phone', sample: '+91 90000 55500' },
    ],
  },
];

/** The message as the customer sees it, with the sample values filled in. */
export const templatePreview = (t: MetaTemplate): string => t.body.replace(/\{\{(\d)\}\}/g, (all, n: string) => t.vars[Number(n) - 1]?.sample ?? all);
