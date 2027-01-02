// Structured sample data for the demo. Ported from reference/optical-crm-demo.html (seed()).
// Everything here is fictional. Dates are relative to today, so the demo always has recent activity.

import { calc, nextBillNumber } from '../lib/billing';
import { addDays, addMonths, parseIso, today } from '../lib/format';
import {
  MODULE_KEYS,
  type Appt,
  type DbState,
  type Exam,
  type Invoice,
  type Level,
  type Msg,
  type Role,
  type Stage,
} from '../types';

const ALL = (v: Level) => Object.fromEntries(MODULE_KEYS.map((k) => [k, v])) as Record<(typeof MODULE_KEYS)[number], Level>;

export const ROLE_IDS = { superAdmin: 'r0', admin: 'r1', optometrist: 'r2', billing: 'r3', accountant: 'r4' } as const;

export function seedState(deviceId: string, deviceName: string): DbState {
  let rngState = 20261;
  const rnd = (): number => {
    rngState |= 0;
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T,>(a: T[]): T => a[Math.floor(rnd() * a.length)] as T;
  const T = today();

  const roles: Role[] = [
    { id: ROLE_IDS.superAdmin, name: 'Super admin', perms: ALL(2) },
    { id: ROLE_IDS.admin, name: 'Admin', perms: ALL(2) },
    {
      id: ROLE_IDS.optometrist,
      name: 'Optometrist',
      perms: { ...ALL(0), dashboard: 1, customers: 2, appointments: 2, orders: 1 },
    },
    {
      id: ROLE_IDS.billing,
      name: 'Billing staff',
      perms: { ...ALL(0), dashboard: 1, customers: 2, appointments: 2, billing: 2, invoices: 2, orders: 2, inventory: 1, whatsapp: 1 },
    },
    {
      id: ROLE_IDS.accountant,
      name: 'Accountant',
      perms: { ...ALL(0), dashboard: 1, invoices: 1, inventory: 1, expenses: 2, reports: 2 },
    },
  ];

  const D: DbState = {
    id: 1000,
    seq: {},
    company: {
      name: 'Demo Opticals',
      tag: 'Eye care and eyewear',
      logo: '',
      gstin: '33ABCDE1234F1Z5',
      phone: '+91 90000 55500',
      email: 'shop@example.com',
      address: '12 Sample Street, Chennai 600001, Tamil Nadu',
      gstPrefix: 'INV',
      billPrefix: 'BIL',
      terms: 'Goods once sold can be exchanged within 7 days with this bill.',
    },
    wa: {
      on: true,
      months: 6,
      time: '10:00',
      phoneId: '',
      template: 'eye_checkup_reminder',
      pickupTemplate: 'glasses_ready',
      billTemplate: 'bill_copy',
      balanceTemplate: 'balance_reminder',
      reportTemplate: 'eye_report',
      lang: 'en',
      text: 'Hello {{1}}, your last eye checkup at {{2}} was on {{3}}. It is time to check your eyes again. Call {{4}} to book a visit. Reply STOP to stop these messages.',
      ready: true,
      autoBill: true,
    },
    masters: {
      categories: [
        ['Frames', '9003', 5],
        ['Single vision lenses', '9001', 5],
        ['Bifocal lenses', '9001', 5],
        ['Progressive lenses', '9001', 5],
        ['Contact lenses', '9001', 5],
        ['Sunglasses', '9004', 18],
        ['Reading glasses', '9004', 5],
        ['Lens care', '3307', 18],
        ['Accessories', '4202', 18],
        ['Repair parts', '9003', 5],
        ['Services', '9993', 0],
      ].map(([name, hsn, gst]) => ({ name: String(name), hsn: String(hsn), gst: Number(gst) })),
      brands: ['House brand', 'ClearLine', 'Vista', 'OptiPure', 'Sunray'],
      conditions: [
        'Myopia', 'Hypermetropia', 'Astigmatism', 'Presbyopia', 'Dry eye', 'Computer eye strain',
        'Cataract', 'Glaucoma suspect', 'Allergic conjunctivitis', 'Diabetic retinopathy',
      ],
      expenses: ['Rent', 'Salary', 'EB bill', 'Bank loan EMI', 'Internet and phone', 'Tea and cleaning', 'Repairs', 'Marketing'],
      modes: ['Cash', 'UPI', 'Card', 'Bank transfer'],
      purposes: ['Eye checkup', 'Frame selection', 'Contact lens trial', 'Delivery', 'Repair'],
    },
    roles,
    users: [
      ['Shop Owner', ROLE_IDS.admin],
      ['Dr. Meera', ROLE_IDS.optometrist],
      ['Karthik', ROLE_IDS.billing],
      ['Priya', ROLE_IDS.accountant],
      ['Software Owner', ROLE_IDS.superAdmin],
    ].map(([name, role], i) => ({ id: 'u' + (i + 1), name: String(name), role: String(role), pin: '1234', active: true, failed: 0, lockedUntil: null })),
    devices: [
      { id: deviceId, name: deviceName, approved: true },
      { id: 'dev-front-tablet', name: 'Front desk tablet (waiting for approval)', approved: false },
    ],
    suppliers: [
      ['Sample Lens Lab', 'Lenses', '+91 90000 55581'],
      ['Sample Frame Traders', 'Frames, sunglasses', '+91 90000 55582'],
      ['Sample Eye Care Supply', 'Contact lenses, solution', '+91 90000 55583'],
    ].map((x, i) => ({ id: 's' + (i + 1), name: x[0] ?? '', items: x[1] ?? '', phone: x[2] ?? '' })),
    customers: [],
    exams: [],
    appts: [],
    products: [],
    moves: [],
    invoices: [],
    orders: [],
    expenses: [],
    msgs: [],
    audit: [],
    cart: null,
  };

  const nid = (p: string) => p + ++D.id;

  // sku, name, category, brand, cost, price, reorder level, opening stock, keep stocked
  const PRODUCTS: [string, string, string, string, number, number, number, number, number][] = [
    ['FR-101', 'Full rim matte black', 'Frames', 'House brand', 420, 1250, 8, 30, 1],
    ['FR-102', 'Half rim steel', 'Frames', 'Vista', 610, 1690, 6, 24, 1],
    ['FR-103', 'Rimless light', 'Frames', 'Vista', 890, 2450, 5, 16, 1],
    ['FR-104', 'Kids flexible', 'Frames', 'House brand', 380, 990, 6, 14, 0],
    ['LN-201', 'Single vision anti-glare', 'Single vision lenses', 'ClearLine', 310, 850, 12, 60, 1],
    ['LN-202', 'Single vision blue-cut', 'Single vision lenses', 'ClearLine', 470, 1290, 12, 60, 1],
    ['LN-301', 'D-bifocal', 'Bifocal lenses', 'ClearLine', 540, 1490, 6, 22, 1],
    ['LN-401', 'Progressive standard', 'Progressive lenses', 'ClearLine', 1450, 3900, 4, 14, 1],
    ['CL-501', 'Monthly lens, box of 6', 'Contact lenses', 'OptiPure', 680, 1150, 8, 26, 1],
    ['CL-502', 'Daily lens, box of 30', 'Contact lenses', 'OptiPure', 980, 1590, 6, 9, 0],
    ['SG-601', 'Polarised aviator', 'Sunglasses', 'Sunray', 760, 1990, 6, 24, 1],
    ['SG-602', 'UV400 square', 'Sunglasses', 'Sunray', 420, 1190, 6, 20, 1],
    ['RG-701', 'Reading glass +1.50', 'Reading glasses', 'House brand', 110, 350, 10, 34, 1],
    ['SO-801', 'Lens solution 360 ml', 'Lens care', 'OptiPure', 240, 390, 10, 30, 1],
    ['SO-802', 'Lens spray 50 ml', 'Lens care', 'House brand', 35, 120, 10, 40, 1],
    ['AC-901', 'Hard case', 'Accessories', 'House brand', 45, 150, 15, 50, 1],
    ['AC-902', 'Microfibre cloth', 'Accessories', 'House brand', 9, 40, 20, 80, 1],
    ['RP-951', 'Nose pad pair', 'Repair parts', 'House brand', 4, 50, 20, 60, 1],
  ];
  for (const p of PRODUCTS) {
    const [sku, name, cat, brand, cost, price, min, opening] = p;
    const c = D.masters.categories.find((x) => x.name === cat);
    const expiry = cat === 'Contact lenses' ? addDays(T, sku === 'CL-502' ? 48 : 420) : sku === 'SO-801' ? addDays(T, 75) : '';
    D.products.push({ id: 'p' + sku, sku, name, cat, brand, cost, price, min, hsn: c?.hsn ?? '', gst: c?.gst ?? 0, expiry });
    D.moves.push({ date: addDays(T, -1000), p: 'p' + sku, type: 'Opening', qty: opening, cost, ref: 'Opening stock' });
  }
  D.products.push(
    { id: 'pSV-001', sku: 'SV-001', name: 'Eye testing', cat: 'Services', brand: '', cost: 0, price: 200, min: 0, hsn: '9993', gst: 0, expiry: '', service: true },
    { id: 'pSV-002', sku: 'SV-002', name: 'Frame repair', cat: 'Services', brand: '', cost: 0, price: 150, min: 0, hsn: '9987', gst: 18, expiry: '', service: true },
  );

  type Eye3 = [number, number, number, number];
  type CondSeed = [string, 'Both' | 'Right' | 'Left', number];
  // name, age, right eye, left eye, conditions (name, eye, level), visits, days since last visit
  const C: [string, number, Eye3, Eye3, CondSeed[], number, number][] = [
    ['Anitha R', 34, [-1.75, -0.5, 90, 0], [-1.5, -0.75, 85, 0], [['Myopia', 'Both', 1], ['Dry eye', 'Both', 2]], 4, 186],
    ['Suresh Kumar', 58, [1.25, -0.5, 100, 2.25], [1.5, -0.25, 80, 2.25], [['Presbyopia', 'Both', 2], ['Cataract', 'Right', 1]], 4, 201],
    ['Fathima N', 27, [-3.25, -0.25, 170, 0], [-3, 0, 0, 0], [['Myopia', 'Both', 2]], 3, 34],
    ['Joseph D', 63, [0.75, -1, 95, 2.5], [0.5, -1.25, 88, 2.5], [['Glaucoma suspect', 'Left', 1], ['Presbyopia', 'Both', 2]], 4, 96],
    ['Lakshmi V', 45, [0.5, 0, 0, 1.25], [0.5, -0.25, 90, 1.25], [['Presbyopia', 'Both', 1]], 2, 183],
    ['Arjun P', 12, [-1, 0, 0, 0], [-1.25, -0.25, 10, 0], [['Myopia', 'Both', 1]], 4, 20],
    ['Divya S', 31, [-2, -0.75, 175, 0], [-2.25, -0.5, 5, 0], [['Computer eye strain', 'Both', 2]], 3, 240],
    ['Mohan B', 52, [1, 0, 0, 2], [1.25, 0, 0, 2], [['Diabetic retinopathy', 'Both', 1]], 3, 150],
    ['Nisha K', 22, [-0.5, 0, 0, 0], [-0.75, 0, 0, 0], [['Allergic conjunctivitis', 'Both', 2]], 2, 12],
    ['Ravi Teja', 39, [0, -1.25, 90, 0], [0, -1, 92, 0], [['Astigmatism', 'Both', 2]], 2, 190],
    ['Geetha M', 68, [1.75, -0.75, 85, 2.75], [2, -0.5, 95, 2.75], [['Cataract', 'Both', 2]], 3, 170],
    ['Imran A', 29, [-4.5, -1, 178, 0], [-4.75, -0.75, 3, 0], [['Myopia', 'Both', 2]], 3, 61],
    ['Swathi J', 36, [-1.25, 0, 0, 0], [-1, 0, 0, 0], [['Dry eye', 'Left', 1]], 1, 8],
    ['Vignesh T', 19, [-2.5, -0.5, 15, 0], [-2.25, -0.5, 165, 0], [['Myopia', 'Both', 1]], 2, 182],
    ['Padma L', 55, [0.75, 0, 0, 2.25], [1, 0, 0, 2.25], [['Presbyopia', 'Both', 2]], 2, 118],
    ['Rahul G', 41, [-0.25, -0.5, 90, 0.75], [-0.5, -0.25, 90, 0.75], [['Computer eye strain', 'Both', 1]], 1, 181],
  ];
  const LV: Stage[] = ['Clear', 'Mild', 'Moderate', 'Severe'];
  C.forEach(([name, age, R, L, cs, n, ago], i) => {
    D.customers.push({
      id: 'c' + (i + 1),
      name,
      phone: '+91 90000 555' + String(i + 1).padStart(2, '0'),
      born: parseIso(T).getFullYear() - age,
      city: 'Chennai',
      optIn: i !== 9,
      since: addDays(T, -ago - (n - 1) * 186),
      note: '',
    });
    for (let v = 0; v < n; v++) {
      const back = n - 1 - v;
      const date = addDays(T, -ago - back * 186);
      const k = R[0] < 0 ? 0.25 : -0.25;
      const eye = (e: Eye3): Exam['R'] => ({
        sph: e[0] + k * back,
        cyl: e[1],
        axis: e[2],
        add: e[3] ? Math.max(0.75, e[3] - 0.25 * Math.floor(back / 2)) : 0,
        va: v === n - 1 ? '6/6' : '6/9',
      });
      const conds = cs.map(([nm, eyeSide, lv]) => {
        const dry = nm === 'Dry eye' || nm.startsWith('Allergic');
        const idx = dry
          ? Math.max(1, Math.min(3, lv + (back > 1 ? 1 : 0) - (back === 0 && n > 2 ? 1 : 0)))
          : Math.max(1, lv - (back > 1 ? 1 : 0));
        return { name: nm, eye: eyeSide, stage: LV[idx] ?? 'Mild' };
      });
      D.exams.push({
        id: nid('e'),
        cust: 'c' + (i + 1),
        date,
        by: 'Dr. Meera',
        R: eye(R),
        L: eye(L),
        pd: 62 + (i % 4),
        iop: [14 + (i % 5), 15 + (i % 4)],
        conds,
        advice: R[3] ? 'Progressive or bifocal lens' : 'Single vision anti-glare',
        note: v ? 'Compared with the last visit and power updated.' : 'First visit.',
      });
    }
  });

  const stock: Record<string, number> = {};
  D.moves.forEach((m) => (stock[m.p] = m.qty));
  const sell = (date: string, cust: string, items: [string, number][], gst: boolean, mode: string, part?: boolean) => {
    const lines = items
      .filter(([id, q]) => {
        const p = D.products.find((x) => x.id === id);
        return p?.service || (stock[id] ?? 0) >= q;
      })
      .map(([id, q]) => ({ p: id, qty: q, price: D.products.find((x) => x.id === id)?.price ?? 0 }));
    if (!lines.length) return;
    const nb = nextBillNumber(D.seq, D.company, date, gst);
    D.seq = nb.seq;
    const t = calc(lines, 0, gst, D.products);
    const inv: Invoice = { id: 'i' + ++D.id, no: nb.no, date, cust, gst, by: 'Karthik', ...t, pays: [], cancelled: false };
    inv.pays = [{ date, amt: part ? Math.round(inv.total / 2) : inv.total, mode }];
    D.invoices.push(inv);
    lines.forEach((l) => {
      const p = D.products.find((x) => x.id === l.p);
      if (!p || p.service) return;
      stock[l.p] = (stock[l.p] ?? 0) - l.qty;
      D.moves.push({ date, p: l.p, type: 'Sale', qty: -l.qty, cost: p.cost, ref: inv.no });
      if ((stock[l.p] ?? 0) <= p.min && !['FR-104', 'CL-502'].includes(p.sku) && date <= addDays(T, -9)) {
        const q = p.min * 3;
        stock[l.p] = (stock[l.p] ?? 0) + q;
        D.moves.push({ date, p: l.p, type: 'Purchase', qty: q, cost: p.cost, ref: 'Supplier bill' });
      }
    });
  };

  // Bill history: one job per checkup, plus walk-in sales on most open days, going back ~9 months.
  const jobs: { date: string; e?: Exam }[] = D.exams.map((e) => ({ date: e.date, e }));
  for (let d = 275; d >= 0; d--) {
    const date = addDays(T, -d);
    if (parseIso(date).getDay() === 0) continue;
    const n = d === 0 ? 3 : 2 + Math.floor(rnd() * 3.2);
    for (let i = 0; i < n; i++) jobs.push({ date });
  }
  jobs
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .forEach((j) => {
      const frame = pick(['pFR-101', 'pFR-101', 'pFR-102', 'pFR-103']);
      const gst = rnd() < 0.82;
      const mode = pick(['Cash', 'UPI', 'UPI', 'Card']);
      if (j.e) {
        const lens = j.e.R.add ? pick(['pLN-301', 'pLN-401']) : pick(['pLN-201', 'pLN-202']);
        const recent = j.date > addDays(T, -40);
        sell(j.date, j.e.cust, [[frame, 1], [lens, 1], ['pSV-001', 1]], gst, mode, recent || j.e.cust === 'c4');
      } else {
        const x = rnd();
        const items: [string, number][] =
          x < 0.36 ? [[frame, 1], [pick(['pLN-201', 'pLN-202', 'pLN-301']), 1]]
          : x < 0.5 ? [[pick(['pSG-601', 'pSG-602']), 1]]
          : x < 0.62 ? [[pick(['pCL-501', 'pCL-502']), 1], ['pSO-801', 1]]
          : x < 0.72 ? [['pFR-104', 1], ['pLN-201', 1]]
          : x < 0.85 ? [['pRG-701', 1], ['pAC-901', 1]]
          : [[pick(['pSO-802', 'pAC-902', 'pRP-951', 'pSV-002']), 1]];
        sell(j.date, '', items, gst, mode);
      }
    });

  const ORDERS: [string, string, 'Ordered' | 'In lab' | 'Fitting' | 'Ready' | 'Delivered', number, number][] = [
    ['c9', 'pLN-201', 'Ordered', -1, 4],
    ['c13', 'pLN-202', 'Ordered', 0, 5],
    ['c6', 'pLN-201', 'In lab', -3, 2],
    ['c12', 'pLN-202', 'Fitting', -5, 1],
    ['c3', 'pLN-202', 'Ready', -6, 0],
    ['c4', 'pLN-301', 'Delivered', -16, -9],
  ];
  for (const [cust, p, status, a, b] of ORDERS) {
    D.orders.push({
      id: nid('o'),
      cust,
      item: D.products.find((x) => x.id === p)?.name ?? '',
      status,
      date: addDays(T, a),
      due: addDays(T, b),
      lab: 'Sample Lens Lab',
      inv: '',
    });
  }

  const APPTS: [number, string, string, string, Appt['status']][] = [
    [0, '10:00', 'c14', 'Eye checkup', 'Completed'],
    [0, '10:45', 'c5', 'Eye checkup', 'In checkup'],
    [0, '11:30', 'c10', 'Eye checkup', 'Arrived'],
    [0, '16:00', 'c3', 'Delivery', 'Confirmed'],
    [0, '17:15', 'c7', 'Eye checkup', 'Booked'],
    [1, '10:30', 'c2', 'Eye checkup', 'Confirmed'],
    [1, '12:00', 'c13', 'Contact lens trial', 'Booked'],
    [2, '11:00', 'c11', 'Eye checkup', 'Booked'],
    [-1, '11:00', 'c16', 'Eye checkup', 'No-show'],
    [-1, '15:30', 'c9', 'Frame selection', 'Completed'],
  ];
  for (const [d, time, cust, purpose, status] of APPTS) {
    D.appts.push({ id: nid('a'), date: addDays(T, d), time, cust, purpose, status, note: '' });
  }
  const exp = (date: string, cat: string, amt: number, note: string, status: 'Paid' | 'Due' = 'Paid') => {
    if (date <= T || status !== 'Paid') D.expenses.push({ id: nid('x'), date, cat, amt, note, status, mode: 'Bank transfer' });
  };
  for (let m = 9; m >= 0; m--) {
    const b = addMonths(T.slice(0, 8) + '01', -m);
    const md = (n: number) => addDays(b, n);
    const st = (d: string): 'Paid' | 'Due' => (d > T ? 'Due' : 'Paid');
    const rows: [number, string, number, string][] = [
      [2, 'Rent', 18000, 'Shop rent'],
      [4, 'Salary', 32000, 'Two staff'],
      [9, 'EB bill', 3600 + Math.round(rnd() * 12) * 100, 'Electricity'],
      [6, 'Bank loan EMI', 9500, 'Equipment loan'],
      [11, 'Internet and phone', 1180, 'Broadband'],
      [14, 'Tea and cleaning', 1500 + Math.round(rnd() * 6) * 100, 'Monthly'],
    ];
    for (const [d, c, a, n] of rows) exp(md(d), c, a, n, st(md(d)));
  }
  exp(addDays(T, 4), 'Repairs', 2400, 'Lens edger service', 'Due');

  const MSGS: [string, number, Msg['status']][] = [
    ['c8', -3, 'Read'],
    ['c15', -1, 'Delivered'],
    ['c4', -2, 'Read'],
  ];
  for (const [cust, d, status] of MSGS) {
    D.msgs.push({ id: nid('m'), cust, date: addDays(T, d), type: 'Order ready for pickup', status });
  }
  D.msgs.push({ id: nid('m'), cust: 'c8', date: T, type: 'Customer reply', status: 'Received', text: 'Thank you. Can I come on Saturday morning?', at: new Date(Date.now() - 2 * 3600e3).toISOString() });

  D.audit.push({ id: nid('l'), at: new Date().toISOString(), user: 'Shop Owner', action: 'Demo data created', record: 'Database' });
  return D;
}
