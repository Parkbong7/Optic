// Appointments (PDF p.2, p.5–6): week and day view, booking, seven coloured statuses, double-booking check.

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button, Card, Empty, PageHeader, Status } from '../../components/ui/primitives';
import { Field, FieldGrid, FormModal, Input, Pager, Select, usePages, useToast } from '../../components/ui/forms';
import { CustomerLink } from '../../components/CustomerLink';
import { APPT_STATUSES, saveAppt, setApptStatus, useDb } from '../../data/store';
import { useAccess } from '../../hooks/useAccess';
import { addDays, fmtDate, parseIso, time12, today } from '../../lib/format';
import { customerName } from '../../lib/domain';
import type { Appt } from '../../types';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const mondayIndex = (iso: string) => (parseIso(iso).getDay() + 6) % 7;

const schema = z.object({
  cust: z.string().min(1, 'Choose a customer.'),
  date: z.string().min(1, 'Choose a date.'),
  time: z.string().regex(/^\d{2}:\d{2}$/, 'Choose a time.'),
  purpose: z.string().min(1, 'Choose a purpose.'),
  note: z.string(),
});
type Values = z.infer<typeof schema>;

export function AppointmentsPage() {
  const s = useDb();
  const { can } = useAccess();
  const [params, setParams] = useSearchParams();
  const [day, setDay] = useState(today());
  const [editing, setEditing] = useState<Appt | null>(null);
  const [booking, setBooking] = useState<{ cust?: string } | null>(null);

  // Opened from a customer profile: ?new=<customerId>
  useEffect(() => {
    const cust = params.get('new');
    if (cust) {
      setBooking({ cust });
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  const start = addDays(day, -mondayIndex(day));
  const week = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const list = useMemo(
    () => s.appts.filter((a) => a.date === day).sort((a, b) => (a.time < b.time ? -1 : 1)),
    [s.appts, day],
  );
  const { rows: visits, ...pager } = usePages(list);
  useEffect(() => pager.setPage(0), [day]);

  return (
    <>
      <PageHeader
        title="Appointments"
        sub={fmtDate(day)}
        actions={
          <>
            <Button icon="back" aria-label="Previous week" onClick={() => setDay(addDays(day, -7))} />
            <Button onClick={() => setDay(today())}>Today</Button>
            <Button icon="fwd" aria-label="Next week" onClick={() => setDay(addDays(day, 7))} />
            {can('appointments', 2) && (
              <Button variant="primary" icon="plus" onClick={() => setBooking({})}>
                Book visit
              </Button>
            )}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-7 gap-1.5">
        {week.map((x) => {
          const n = s.appts.filter((a) => a.date === x && a.status !== 'Cancelled').length;
          const on = x === day;
          return (
            <button
              key={x}
              type="button"
              aria-pressed={on}
              onClick={() => setDay(x)}
              className={`rounded-xl border px-1 py-2 text-lg leading-tight font-bold ${
                on ? 'border-navy bg-navy text-white' : 'border-line bg-white'
              }`}
            >
              <small className={`block text-[13px] font-medium ${on ? 'text-[#c9d6f2]' : 'text-mute'}`}>{DAYS[mondayIndex(x)]}</small>
              {parseIso(x).getDate()}
              <small className={`block text-[13px] font-medium ${on ? 'text-[#c9d6f2]' : 'text-mute'}`}>{n || '-'}</small>
            </button>
          );
        })}
      </div>

      <Card>
        {list.length ? (
          <>
          <Pager {...pager} />
          <ul className="grid">
            {visits.map((a) => (
              <li key={a.id} className="grid grid-cols-[76px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 border-b sm:grid-cols-[78px_minmax(0,1fr)_auto] border-line2 py-3 last:border-0">
                <time className="num font-bold whitespace-nowrap">{time12(a.time)}</time>
                <div className="min-w-0">
                  <CustomerLink id={a.cust} />{' '}
                  <span className="text-[13px] text-mute">{s.customers.find((c) => c.id === a.cust)?.phone}</span>
                  <br />
                  <span className="text-mute">
                    {a.purpose}
                    {a.note ? `: ${a.note}` : ''}
                  </span>
                </div>
                <div className="col-span-2 flex flex-wrap items-center gap-2 sm:col-span-1 sm:flex-nowrap sm:justify-end">
                  <span className="max-sm:hidden"><Status label={a.status} /></span>
                  <Select
                    aria-label={`Status for ${customerName(s, a.cust)}`}
                    value={a.status}
                    disabled={!can('appointments', 2)}
                    onChange={(e) => setApptStatus(a.id, e.target.value as Appt['status'])}
                    className="min-w-0 flex-1 sm:w-[138px] sm:flex-none sm:shrink-0"
                  >
                    {APPT_STATUSES.map((st) => (
                      <option key={st}>{st}</option>
                    ))}
                  </Select>
                  {can('appointments', 2) && (
                    <Button small onClick={() => setEditing(a)}>
                      Move
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          </>
        ) : (
          <Empty>No visits on this day.</Empty>
        )}
      </Card>

      <ApptFormModal
        open={!!booking || !!editing}
        appt={editing ?? undefined}
        defaultCust={booking?.cust}
        defaultDate={day}
        onClose={() => {
          setBooking(null);
          setEditing(null);
        }}
        onSaved={(d) => setDay(d)}
      />
    </>
  );
}

function ApptFormModal({ open, appt, defaultCust, defaultDate, onClose, onSaved }: {
  open: boolean;
  appt?: Appt;
  defaultCust?: string;
  defaultDate: string;
  onClose: () => void;
  onSaved: (date: string) => void;
}) {
  const s = useDb();
  const toast = useToast();
  const [serverError, setServerError] = useState<string | null>(null);
  const defaults: Values = {
    cust: appt?.cust ?? defaultCust ?? s.customers[0]?.id ?? '',
    date: appt?.date ?? (defaultDate < today() ? today() : defaultDate),
    time: appt?.time ?? '11:00',
    purpose: appt?.purpose ?? s.masters.purposes[0] ?? '',
    note: appt?.note ?? '',
  };
  const { register, handleSubmit, reset, formState: { errors } } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: defaults });

  useEffect(() => {
    if (open) {
      reset(defaults);
      setServerError(null);
    }
  }, [open, appt?.id, defaultCust]);

  const onValid = (v: Values) => {
    const err = saveAppt(v, appt?.id);
    if (err) return setServerError(err);
    toast.show('Visit saved');
    onSaved(v.date);
    onClose();
  };

  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={appt ? 'Move or edit visit' : 'Book visit'}
      submitLabel="Save visit"
      error={serverError ?? firstMessage(errors)}
      onSubmit={() => handleSubmit(onValid)()}
    >
      <FieldGrid>
        <Field label="Customer" error={errors.cust?.message} className="sm:col-span-2">
          <Select {...register('cust')}>
            {s.customers.map((c) => (
              <option key={c.id} value={c.id}>{`${c.name}, ${c.phone.slice(-5)}`}</option>
            ))}
          </Select>
        </Field>
        <Field label="Date" error={errors.date?.message}>
          <Input type="date" {...register('date')} />
        </Field>
        <Field label="Time" error={errors.time?.message}>
          <Input type="time" step={900} {...register('time')} />
        </Field>
        <Field label="Purpose" error={errors.purpose?.message}>
          <Select {...register('purpose')}>
            {s.masters.purposes.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </Select>
        </Field>
        <Field label="Note">
          <Input {...register('note')} />
        </Field>
      </FieldGrid>
      <p className="mt-3 text-[13px] text-mute">Two visits cannot share the same date and time. Cancelled and no-show visits do not count.</p>
    </FormModal>
  );
}

function firstMessage(errors: Record<string, { message?: string } | undefined>): string | null {
  return Object.values(errors).find((e) => e?.message)?.message ?? null;
}
