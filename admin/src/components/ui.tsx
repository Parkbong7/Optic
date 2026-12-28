// Small building blocks in the shop app's style.

import { useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { TenantStatus } from '../lib/data';
import { STATUS_LABEL } from '../lib/data';

export function Button({
  variant = 'plain',
  small,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'plain' | 'primary' | 'danger'; small?: boolean }) {
  const look = {
    plain: 'border border-line bg-white text-ink hover:bg-wash',
    primary: 'bg-blue text-white hover:bg-blue-hover',
    danger: 'border border-[#f3c2bd] bg-white text-bad hover:bg-badb',
  }[variant];
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-2 rounded-[9px] font-semibold disabled:opacity-50 ${small ? 'min-h-9 px-3 text-sm' : 'min-h-11 px-4'} ${look} ${className}`}
      {...rest}
    />
  );
}

/** A button that shows its own busy state and error while the action runs. */
export function AsyncButton({
  onClick,
  busyText = 'Working…',
  children,
  ...rest
}: Omit<Parameters<typeof Button>[0], 'onClick'> & { onClick: () => Promise<unknown>; busyText?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        {...rest}
        disabled={busy || rest.disabled}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            await onClick();
          } catch (e) {
            setError(e instanceof Error ? e.message.replace(/^Firebase(Error)?:\s*/, '') : String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? busyText : children}
      </Button>
      {error && <span className="max-w-xs text-[13px] text-bad">{error}</span>}
    </span>
  );
}

export function Card({ title, action, children, className = '' }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-line bg-white p-5 ${className}`}>
      {(title || action) && (
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          {title && <h2>{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

type Tone = 'ok' | 'warn' | 'bad' | 'blue' | 'grey' | 'vio';
const TONE: Record<Tone, string> = {
  ok: 'bg-okb text-ok',
  warn: 'bg-warnb text-warn',
  bad: 'bg-badb text-bad',
  blue: 'bg-blue2 text-blue',
  grey: 'bg-greyb text-mute',
  vio: 'bg-viob text-vio',
};

export function Pill({ tone = 'grey', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-[13px] font-bold whitespace-nowrap ${TONE[tone]}`}>{children}</span>;
}

const STATUS_TONE: Record<TenantStatus, Tone> = { 'setting-up': 'vio', trial: 'blue', active: 'ok', suspended: 'bad', cancelled: 'grey' };
export const StatusPill = ({ status }: { status: TenantStatus }) => <Pill tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Pill>;

export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-white px-4 py-3.5">
      <div className="text-sm text-mute">{label}</div>
      <div className="text-2xl font-bold tabular-nums">{value}</div>
      {note && <div className="text-[13px] text-mute">{note}</div>}
    </div>
  );
}

/** Usage against a limit, as a bar. */
export function Meter({ used, limit, label }: { used: number; limit: number | null; label: string }) {
  const pct = limit ? Math.min(100, (used / limit) * 100) : 0;
  const tone = !limit ? 'bg-sky-400' : pct >= 100 ? 'bg-bad' : pct >= 80 ? 'bg-[#d68a00]' : 'bg-blue';
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm">
        <span>{label}</span>
        <span className="tabular-nums text-mute">
          {used.toLocaleString('en-IN')} / {limit === null ? 'no limit' : limit.toLocaleString('en-IN')}
        </span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-greyb">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${limit ? pct : 100}%`, opacity: limit ? 1 : 0.35 }} />
      </div>
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5">
      <span className="text-sm font-semibold text-mute">{label}</span>
      {children}
      {hint && <span className="text-[13px] text-mute">{hint}</span>}
    </label>
  );
}

export function Table({ heads, rows, empty }: { heads: ReactNode[]; rows: ReactNode[][]; empty: ReactNode }) {
  if (!rows.length) return <div className="py-6 text-center text-mute">{empty}</div>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-line text-sm text-mute">
            {heads.map((h, i) => (
              <th key={i} className="px-2.5 py-2 font-semibold whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-line2 last:border-0">
              {r.map((c, j) => (
                <td key={j} className="px-2.5 py-2.5 align-middle">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PageHeader({ title, sub, action }: { title: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1>{title}</h1>
        {sub && <p className="mt-1 text-mute">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: readonly T[]; onChange: (v: T) => void }) {
  return (
    <div role="tablist" className="mb-4 flex flex-wrap gap-1.5 border-b border-line">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          role="tab"
          aria-selected={o === value}
          onClick={() => onChange(o)}
          className={`-mb-px border-b-2 px-3.5 py-2.5 font-semibold ${o === value ? 'border-blue text-blue' : 'border-transparent text-mute hover:text-ink'}`}
        >
          {o}
        </button>
      ))}
    </div>
  );
}
