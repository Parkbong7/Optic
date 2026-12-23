// WhatsApp chats: every message the shop sent a customer and every reply they wrote, shown as a
// conversation. Read-only: the shop's messages are the approved templates the system sends.

import { useEffect, useMemo, useRef, useState } from 'react';
import { CustomerLink } from '../../components/CustomerLink';
import { Empty, Pill, SearchBox } from '../../components/ui/primitives';
import { findCustomer, renderTemplate } from '../../lib/domain';
import { fmtDate } from '../../lib/format';
import type { DbState, Msg } from '../../types';

const incoming = (m: Msg) => m.status === 'Received';
const order = (a: Msg, b: Msg) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : (a.at ?? '') < (b.at ?? '') ? -1 : (a.at ?? '') > (b.at ?? '') ? 1 : 0);

/** The words shown in a bubble. Demo and older messages have no saved text, so show what they were. */
function words(s: DbState, m: Msg): string {
  if (m.text) return m.text;
  if (m.type === 'Checkup reminder') return renderTemplate(s, m.cust);
  return m.type;
}

const when = (m: Msg) =>
  m.at
    ? new Date(m.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    : fmtDate(m.date);

/** WhatsApp-style ticks under the shop's messages. */
function Ticks({ m }: { m: Msg }) {
  if (m.status === 'Failed') return <span className="font-semibold text-bad">Not delivered{m.error ? `: ${m.error}` : ''}</span>;
  if (m.status === 'Skipped') return <span>Not sent{m.error ? `: ${m.error}` : ''}</span>;
  if (m.status === 'Queued') return <span>Waiting to send</span>;
  const label = m.status === 'Sent' ? '✓ Sent' : m.status === 'Delivered' ? '✓✓ Delivered' : '✓✓ Read';
  return <span className={m.status === 'Read' ? 'font-semibold text-blue' : ''}>{label}</span>;
}

export function Chats({ s, selected, onSelect }: { s: DbState; selected: string | null; onSelect: (cust: string) => void }) {
  const [q, setQ] = useState('');
  const threads = useMemo(() => {
    const byCust = new Map<string, Msg[]>();
    for (const m of s.msgs) {
      if (!m.cust) continue;
      const list = byCust.get(m.cust);
      if (list) list.push(m);
      else byCust.set(m.cust, [m]);
    }
    return [...byCust.entries()]
      .map(([cust, ms]) => {
        const sorted = [...ms].sort(order);
        return { cust, msgs: sorted, last: sorted[sorted.length - 1]!, name: findCustomer(s, cust)?.name ?? 'Unknown customer' };
      })
      .sort((a, b) => order(b.last, a.last));
  }, [s]);

  const needle = q.trim().toLowerCase();
  const shown = needle
    ? threads.filter((t) => t.name.toLowerCase().includes(needle) || (findCustomer(s, t.cust)?.phone ?? '').includes(needle))
    : threads;
  const open = threads.find((t) => t.cust === selected) ?? null;

  const end = useRef<HTMLDivElement>(null);
  useEffect(() => end.current?.scrollIntoView({ block: 'end' }), [open?.cust, open?.msgs.length]);

  if (!threads.length) return <Empty>No WhatsApp messages yet. Chats appear here after the first message is sent.</Empty>;

  const c = open ? findCustomer(s, open.cust) : undefined;
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(230px,300px)_1fr]">
      <div className={open ? 'hidden md:block' : ''}>
        <SearchBox value={q} onChange={setQ} placeholder="Find a chat by name or phone" />
        <ul className="mt-3 max-h-[60vh] overflow-y-auto rounded-xl border border-line" aria-label="Chats">
          {shown.map((t) => (
            <li key={t.cust} className="border-b border-line2 last:border-b-0">
              <button
                type="button"
                onClick={() => onSelect(t.cust)}
                aria-current={t.cust === selected ? 'true' : undefined}
                className={`block w-full px-3 py-2.5 text-left hover:bg-wash ${t.cust === selected ? 'bg-blue2' : ''}`}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate font-semibold">{t.name}</span>
                  <span className="shrink-0 text-xs text-mute">{fmtDate(t.last.date)}</span>
                </span>
                <span className="mt-0.5 block truncate text-[13px] text-mute">
                  {incoming(t.last) ? '' : 'You: '}
                  {words(s, t.last).replace(/\s+/g, ' ')}
                </span>
              </button>
            </li>
          ))}
          {!shown.length && <li className="px-3 py-4 text-mute">No chat matches.</li>}
        </ul>
      </div>

      {open ? (
        <section aria-label={`Chat with ${open.name}`} className="flex min-w-0 flex-col rounded-xl border border-line">
          <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-3">
            <button type="button" className="text-sm font-semibold text-blue md:hidden" onClick={() => onSelect('')}>← All chats</button>
            <span className="font-semibold"><CustomerLink id={open.cust} /></span>
            {c && <span className="text-sm text-mute">{c.phone}</span>}
            {c && <Pill tone={c.optIn ? 'ok' : 'grey'}>{c.optIn ? 'WhatsApp consent' : 'Opted out'}</Pill>}
          </header>
          <div className="max-h-[60vh] min-h-[240px] space-y-2.5 overflow-y-auto bg-[#eef3fb] p-4">
            {open.msgs.map((m) => (
              <div key={m.id} className={`flex ${incoming(m) ? 'justify-start' : 'justify-end'}`}>
                <div
                  className={`max-w-[85%] rounded-xl px-3.5 py-2.5 shadow-[0_1px_1px_#0a1d4722] sm:max-w-[70%] ${
                    incoming(m) ? 'rounded-tl-sm bg-white' : 'rounded-tr-sm bg-[#d9fdd3]'
                  }`}
                >
                  {!incoming(m) && <p className="mb-1 text-xs font-semibold text-mute">{m.type}</p>}
                  <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{words(s, m)}</p>
                  <p className="mt-1.5 flex flex-wrap justify-end gap-x-2 text-xs text-mute">
                    <span>{when(m)}</span>
                    {!incoming(m) && <Ticks m={m} />}
                  </p>
                </div>
              </div>
            ))}
            <div ref={end} />
          </div>
          <p className="border-t border-line px-4 py-2.5 text-[13px] text-mute">
            The shop's messages here are the approved reminder, pickup and bill messages. Writing a reply from this screen is not available yet.
          </p>
        </section>
      ) : (
        <div className="hidden items-center justify-center rounded-xl border border-dashed border-line p-6 text-mute md:flex">
          Choose a chat to read it.
        </div>
      )}
    </div>
  );
}
