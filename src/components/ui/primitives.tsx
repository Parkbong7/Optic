// Shared visual building blocks. Every screen uses these so spacing, colour and states match.

import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

// ---------- Button ----------

type Variant = 'default' | 'primary' | 'subtle' | 'danger';

const VARIANT: Record<Variant, string> = {
  default: 'border-line bg-white text-ink hover:border-blue hover:text-blue',
  primary: 'border-blue bg-blue text-white hover:bg-blue-hover hover:text-white',
  subtle: 'border-line bg-white text-ink hover:border-blue hover:text-blue',
  danger: 'border-line bg-white text-bad hover:border-bad',
};

export function Button({
  variant = 'default',
  small,
  icon,
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean; icon?: IconName }) {
  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[9px] border font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
        small ? 'min-h-9 px-3 text-sm' : 'min-h-11 px-4'
      } ${VARIANT[variant]} ${className}`}
    >
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

/** Submit button for forms. Same look as Button. */
export function SubmitButton({ children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="submit"
      {...rest}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-[9px] border border-blue bg-blue px-4 font-semibold text-white hover:bg-blue-hover disabled:opacity-45 ${className}`}
    >
      {children}
    </button>
  );
}

/** Link-styled button for inline actions such as Remove or Clear. */
export function TextButton({ className = '', children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      className={`py-1 text-left font-semibold text-blue hover:underline disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
    >
      {children}
    </button>
  );
}

// ---------- Pill (status) ----------

export type Tone = 'ok' | 'warn' | 'bad' | 'blue' | 'vio' | 'teal' | 'grey';

const TONE_CLASS: Record<Tone, string> = {
  ok: 'bg-okb text-ok',
  warn: 'bg-warnb text-warn',
  bad: 'bg-badb text-bad',
  blue: 'bg-blue2 text-blue',
  vio: 'bg-viob text-vio',
  teal: 'bg-tealb text-teal',
  grey: 'bg-greyb text-[#3c4a66]',
};

/** One colour map for every status in the app (appointments, bills, stock, messages). */
export const STATUS_TONE: Record<string, Tone> = {
  Paid: 'ok',
  'Part paid': 'warn',
  Unpaid: 'bad',
  Cancelled: 'grey',
  Booked: 'blue',
  Confirmed: 'teal',
  Arrived: 'vio',
  'In checkup': 'warn',
  Completed: 'ok',
  'No-show': 'bad',
  'In stock': 'ok',
  'Low stock': 'warn',
  'Out of stock': 'bad',
  Due: 'warn',
  Overdue: 'bad',
  Queued: 'grey',
  Sent: 'blue',
  Delivered: 'teal',
  Read: 'ok',
  Failed: 'bad',
  Received: 'vio',
  Skipped: 'grey',
  'Up to date': 'ok',
  'Checkup due': 'warn',
  'No checkup yet': 'grey',
  New: 'blue',
  Worse: 'bad',
  Improving: 'teal',
  Stable: 'vio',
  Resolved: 'ok',
  Mild: 'blue',
  Moderate: 'warn',
  Severe: 'bad',
  Clear: 'ok',
  Active: 'ok',
  Inactive: 'grey',
  'With GST': 'blue',
  'Without GST': 'vio',
  Ordered: 'blue',
  'In lab': 'vio',
  Fitting: 'warn',
  Ready: 'ok',
  'Opted out': 'bad',
  Service: 'grey',
  Late: 'bad',
  Pending: 'warn',
  Approved: 'ok',
  Covered: 'ok',
  Missing: 'warn',
  Purchase: 'ok',
  Sale: 'blue',
  Return: 'vio',
  Adjustment: 'warn',
  Opening: 'grey',
};

export function Pill({ tone = 'grey', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-semibold ${TONE_CLASS[tone]}`}
    >
      <span aria-hidden="true" className="size-[7px] rounded-full bg-current" />
      {children}
    </span>
  );
}

/** Status pill: picks the colour from the label. */
export function Status({ label, tone }: { label: string; tone?: Tone }) {
  return <Pill tone={tone ?? STATUS_TONE[label] ?? 'grey'}>{label}</Pill>;
}

// ---------- Card ----------

export function Card({ title, action, children, className = '', id }: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={`rounded-2xl border border-line bg-white p-4 sm:p-[18px] ${className}`}>
      {(title || action) && (
        <header className="mb-3 flex flex-wrap items-center gap-2">
          {title && <h2 className="flex-1">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

// ---------- Page header ----------

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3">
      <div className="min-w-[220px] flex-1">
        <h1>{title}</h1>
        {sub && <p className="text-mute">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

// ---------- KPI strip ----------

export function KpiStrip({ items }: { items: { label: string; value: ReactNode; note?: ReactNode; to?: string }[] }) {
  return (
    <div className="mb-4 grid grid-cols-2 overflow-hidden rounded-2xl border border-line bg-white md:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
      {items.map((k) => {
        const inner = (
          <>
            <span className="block text-sm text-mute">{k.label}</span>
            <strong className="num block text-[25px] font-bold leading-tight max-sm:text-[21px]">{k.value}</strong>
            {k.note && <em className="block text-[13px] not-italic text-mute">{k.note}</em>}
          </>
        );
        return k.to ? (
          <a
            key={k.label}
            href={k.to}
            className="block border-line px-4 py-4 hover:bg-blue2 md:px-[18px] [&:not(:nth-child(2n+1))]:border-l max-md:border-b max-md:[&:last-child:nth-child(odd)]:col-span-2 md:[&:not(:first-child)]:border-l"
          >
            {inner}
          </a>
        ) : (
          <div key={k.label} className="border-line px-4 py-4 md:px-[18px] [&:not(:nth-child(2n+1))]:border-l max-md:border-b max-md:[&:last-child:nth-child(odd)]:col-span-2 md:[&:not(:first-child)]:border-l">
            {inner}
          </div>
        );
      })}
    </div>
  );
}

// ---------- Tabs and chips ----------

export function Tabs<T extends string>({ value, options, onChange, label }: {
  value: T;
  options: readonly T[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="mb-4 flex gap-1 border-b border-line max-sm:flex-wrap max-sm:gap-2 max-sm:border-b-0 sm:overflow-x-auto">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          role="tab"
          aria-selected={value === o}
          onClick={() => onChange(o)}
          className={`min-h-11 shrink-0 border-b-[3px] px-3.5 font-semibold max-sm:min-h-10 max-sm:rounded-full max-sm:border ${
            value === o
              ? 'border-blue text-blue max-sm:bg-blue max-sm:text-white'
              : 'border-transparent text-mute hover:text-ink max-sm:border-line max-sm:bg-white'
          }`}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

export function Chips<T extends string>({ value, options, onChange, label, names }: {
  value: T;
  options: readonly T[];
  onChange: (v: T) => void;
  label: string;
  /** What to show for each option, when the value is an ID. */
  names?: (o: T) => string;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={value === o}
          onClick={() => onChange(o)}
          className={`min-h-10 rounded-full border px-3.5 text-sm font-semibold ${
            value === o ? 'border-navy bg-navy text-white' : 'border-line bg-white hover:border-blue'
          }`}
        >
          {names ? names(o) : o}
        </button>
      ))}
    </div>
  );
}

// ---------- Search ----------

export function SearchBox({ value, onChange, placeholder }: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative min-w-[230px] flex-1">
      <Icon name="find" className="pointer-events-none absolute top-3 left-3 text-mute" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        autoComplete="off"
        className="min-h-11 w-full rounded-[9px] border border-[#c3cfe4] bg-white py-2 pr-3 pl-10 text-base"
      />
    </div>
  );
}

// ---------- Empty state ----------

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-3 py-7 text-center text-mute">{children}</p>;
}

// ---------- Meter (stock level bar) ----------

export function Meter({ value, max, tone }: { value: number; max: number; tone: Tone }) {
  const pct = Math.max(0, Math.min(100, (value / Math.max(1, max)) * 100));
  const bar = { ok: 'bg-ok', warn: 'bg-warn', bad: 'bg-bad', blue: 'bg-blue', vio: 'bg-vio', teal: 'bg-teal', grey: 'bg-mute' }[tone];
  return (
    <div className="mt-1 h-1.5 max-w-[110px] rounded bg-[#e4eaf6]" role="presentation">
      <div className={`h-full rounded ${bar}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

// ---------- Key-value text helpers ----------

export function Mute({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`text-sm text-mute ${className}`}>{children}</span>;
}
