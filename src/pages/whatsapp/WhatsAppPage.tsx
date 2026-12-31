// WhatsApp (PDF p.3, p.6–7): six-month checkup reminder, message log, opt-out list, pickup and bill messages.
// Demo only: nothing is sent. The real job runs on the server at 10:00 and calls the Meta Cloud API.

import { useMemo, useState } from 'react';
import { AsyncButton, Button, Card, Pill, PageHeader, Status, Tabs, TextButton } from '../../components/ui/primitives';
import { Table, useToast } from '../../components/ui/forms';
import { CustomerLink } from '../../components/CustomerLink';
import { isLive, optOut, runRemindersNow, sendBalanceReminder, sendReminderNow, setWaOn, useDb } from '../../data/store';
import { useAccess } from '../../hooks/useAccess';
import { balance } from '../../lib/billing';
import { addDays, fmtDate, inr, time12, today } from '../../lib/format';
import { dueList, findCustomer, lastBalanceReminder, latestExam, nextDue, owedBills, remindedToday, renderTemplate } from '../../lib/domain';
import { Chats } from './Chats';
import { featureOn } from '../../lib/plan';
import { PlanLocked } from '../../components/PlanNotice';

const TABS = ['Due now', 'Upcoming', 'Balance due', 'Chats', 'Message log', 'Opted out'] as const;
type TabName = (typeof TABS)[number];

export function WhatsAppPage() {
  const s = useDb();
  const { can } = useAccess();
  const toast = useToast();
  // Optimize CRM plan: reminders and Chats come with Standard and Pro.
  const remindersOn = featureOn(s.plan, 'reminders');
  const chatsOn = featureOn(s.plan, 'chats');
  const [tab, setTab] = useState<TabName>(remindersOn ? 'Due now' : 'Message log');
  const [chatWith, setChatWith] = useState<string | null>(null);
  const openChat = (cust: string) => {
    setChatWith(cust);
    setTab('Chats');
  };
  const T = today();
  const due = dueList(s);
  const upcoming = useMemo(
    () =>
      s.customers
        .filter((c) => c.optIn && nextDue(s, c.id) > T && nextDue(s, c.id) <= addDays(T, 45))
        .sort((a, b) => (nextDue(s, a.id) < nextDue(s, b.id) ? -1 : 1)),
    [s, T],
  );
  const optedOut = s.customers.filter((c) => !c.optIn);
  const log = [...s.msgs].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const example = due[0] ?? upcoming[0] ?? s.customers[0];
  const canEdit = can('whatsapp', 2);
  const canRemindBalance = can('invoices', 2);
  const tabs = can('invoices') ? TABS : TABS.filter((t) => t !== 'Balance due');

  return (
    <>
      <PageHeader title="WhatsApp" sub="Checkup reminders go out by themselves through the Meta WhatsApp API" />

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card
          title={`${s.wa.months}-month checkup reminder`}
          action={<Pill tone={s.wa.on ? 'ok' : 'grey'}>{s.wa.on ? 'Active' : 'Inactive'}</Pill>}
        >
          <p>
            Every day at {time12(s.wa.time)} the system finds customers whose last checkup was {s.wa.months} months ago and sends
            this message once. A new checkup starts the count again.
          </p>
          {!remindersOn && (
            <p className="mt-3 font-semibold text-blue">Checkup reminders come with the Standard and Pro plans. Contact Optimize to upgrade.</p>
          )}
          <div className="mt-3.5 flex flex-wrap gap-2 max-sm:[&>*]:grow">
            <Button disabled={!canEdit || !remindersOn} onClick={() => setWaOn(!s.wa.on)}>{s.wa.on ? 'Turn off' : 'Turn on'}</Button>
            <AsyncButton
              variant="primary"
              disabled={!canEdit || !remindersOn}
              busyText="Sending reminders…"
              onClick={() => {
                if (!s.wa.on) return toast.show('Turn the reminder on first.');
                return runRemindersNow(due.map((c) => c.id)).then((msg) => {
                  setTab('Message log');
                  toast.show(msg);
                });
              }}
            >
              Run today's reminders ({due.length})
            </AsyncButton>
          </div>
          <p className="mt-3 text-[13px] text-mute">
            {isLive
              ? 'Messages go out through the Meta WhatsApp API. Meta must approve the templates and the phone number ID must be set in Settings first.'
              : 'Demo only. The buttons show what will happen, and no real message is sent. Meta must approve the template before live sending (PDF p.6).'}
          </p>
        </Card>
        <section aria-label="Message preview" className="rounded-2xl bg-[#dfe9fb] p-4.5">
          <p className="mb-2 text-sm font-semibold text-mute">Message preview{example ? ` for ${example.name}` : ''}</p>
          <div className="max-w-[420px] rounded-[4px_14px_14px_14px] bg-white px-3.5 py-3 whitespace-pre-wrap shadow-[0_1px_1px_#0a1d4722] [overflow-wrap:anywhere]">
            {renderTemplate(s, example?.id)}
          </div>
        </section>
      </div>

      <Tabs value={tab} options={tabs} onChange={setTab} label="WhatsApp sections" />
      <Card>
        {!remindersOn && (tab === 'Due now' || tab === 'Upcoming') && <PlanLocked s={s} feature="reminders" />}
        {!chatsOn && tab === 'Chats' && <PlanLocked s={s} feature="chats" />}
        {remindersOn && tab === 'Due now' && (
          <Table
            heads={['Customer', 'Last checkup', 'Due since', '']}
            rows={due.map((c) => [
              <CustomerLink id={c.id} />,
              fmtDate(latestExam(s, c.id)?.date ?? ''),
              fmtDate(nextDue(s, c.id)),
              canEdit ? (
                <AsyncButton small busyText="Sending…" onClick={() => sendReminderNow(c.id).then((msg) => toast.show(msg))}>Send now</AsyncButton>
              ) : (
                ''
              ),
            ])}
            empty="Everyone due has a reminder."
          />
        )}
        {remindersOn && tab === 'Upcoming' && (
          <Table
            heads={['Customer', 'Last checkup', 'Reminder goes on']}
            rows={upcoming.map((c) => [<CustomerLink id={c.id} />, fmtDate(latestExam(s, c.id)?.date ?? ''), fmtDate(nextDue(s, c.id))])}
            empty="No reminders in the next 45 days."
          />
        )}
        {tab === 'Balance due' && (
          <p className="mb-3 text-sm text-mute">
            {s.wa.autoBalance
              ? `Reminders go out by themselves at ${time12(s.wa.time)}, 3 days after the bill and then every 3 days until it is paid.`
              : 'Automatic reminders are off. Turn them on in Settings, WhatsApp, after Meta approves the balance reminder template.'}
          </p>
        )}
        {tab === 'Balance due' && (
          <Table
            heads={[{ label: 'Customer', phone: 'title' }, { label: 'Bill', phone: 'sub' }, { label: 'Bill date', phone: 'sub' }, { label: 'Balance', right: true, phone: 'end' }, 'Last reminder', '']}
            rows={owedBills(s).map((i) => {
              const last = lastBalanceReminder(s, i);
              const sent = remindedToday(s, i);
              return [
                <CustomerLink id={i.cust} />,
                <span className="num">{i.no}</span>,
                fmtDate(i.date),
                <span className="num">{inr(balance(i))}</span>,
                last ? `${fmtDate(last.date)}${last.status === 'Failed' ? ' (failed)' : ''}` : '-',
                !canRemindBalance ? (
                  ''
                ) : !findCustomer(s, i.cust)?.optIn ? (
                  <span className="text-[13px] text-mute">No WhatsApp consent</span>
                ) : (
                  <AsyncButton small busyText="Sending…" disabled={sent} onClick={() => sendBalanceReminder(i.id).then((msg) => toast.show(msg))}>
                    {sent ? 'Reminded today' : 'Send reminder'}
                  </AsyncButton>
                ),
              ];
            })}
            empty="No bill has a balance."
          />
        )}
        {chatsOn && tab === 'Chats' && <Chats s={s} selected={chatWith} onSelect={(c) => setChatWith(c || null)} canReply={canEdit} />}
        {tab === 'Message log' && (
          <Table
            heads={[{ label: 'Date', phone: 'sub' }, { label: 'Customer', phone: 'title' }, { label: 'Message', phone: 'sub' }, 'Status', { label: 'Note', phone: 'sub' }, '']}
            rows={log.map((m) => [
              fmtDate(m.date),
              <CustomerLink id={m.cust} />,
              m.type,
              <Status label={m.status} />,
              <span className="text-[13px] text-mute">
                {[m.error, (m.attempts ?? 0) > 1 ? `Tried ${m.attempts} times` : ''].filter(Boolean).join('. ')}
              </span>,
              <TextButton onClick={() => openChat(m.cust)}>Open chat</TextButton>,
            ])}
            empty="No messages yet."
          />
        )}
        {tab === 'Opted out' && (
          <Table
            heads={['Customer', { label: 'Phone', phone: 'sub' }, '']}
            rows={optedOut.map((c) => [
              <CustomerLink id={c.id} />,
              c.phone,
              canEdit ? (
                <TextButton onClick={() => { optOut(c.id, true); toast.show('Consent recorded again'); }}>Record consent again</TextButton>
              ) : (
                ''
              ),
            ])}
            empty="Nobody has opted out."
          />
        )}
      </Card>
    </>
  );
}
