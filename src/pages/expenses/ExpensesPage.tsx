// Expenses (PDF p.2, p.6): rent, salary, EB bill, bank loan EMI and other costs by month, with due and overdue status.

import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button, Card, KpiStrip, PageHeader, Status, TextButton } from '../../components/ui/primitives';
import { Check, Field, FieldGrid, FormModal, Input, Select, Table, useToast } from '../../components/ui/forms';
import { HBars } from '../../components/charts/Charts';
import { markExpensePaid, saveExpense, useDb } from '../../data/store';
import { useAccess } from '../../hooks/useAccess';
import { fmtDate, inr, today } from '../../lib/format';
import { groupSum, sumBy } from '../../lib/util';

const schema = z.object({
  cat: z.string().min(1, 'Choose a type.'),
  amt: z.string().refine((v) => Number(v) > 0, 'Enter an amount above zero.'),
  date: z.string().min(1, 'Choose a date.'),
  status: z.enum(['Paid', 'Due']),
  mode: z.string().min(1),
  note: z.string(),
  repeat: z.boolean(),
});
type Values = z.infer<typeof schema>;

export function ExpensesPage() {
  const s = useDb();
  const { can } = useAccess();
  const toast = useToast();
  const [month, setMonth] = useState(today().slice(0, 7));
  const [adding, setAdding] = useState(false);
  const now = today();

  const list = useMemo(
    () => s.expenses.filter((e) => e.date.startsWith(month)).sort((a, b) => (a.date < b.date ? 1 : -1)),
    [s.expenses, month],
  );
  const paidList = list.filter((e) => e.status === 'Paid');
  const dueList = list.filter((e) => e.status !== 'Paid');
  const late = dueList.filter((e) => e.date < now);

  return (
    <>
      <PageHeader
        title="Office expenses"
        sub="Rent, salary, EB, bank loans and daily costs"
        actions={
          <>
            <label className="block text-sm font-semibold">
              <span className="block text-[13px] max-md:sr-only">Month</span>
              <Input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="w-[170px] max-md:w-full" />
            </label>
            {can('expenses', 2) && <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Add expense</Button>}
          </>
        }
      />
      <KpiStrip
        items={[
          { label: 'Total this month', value: inr(sumBy(list, (e) => e.amt)) },
          { label: 'Paid', value: inr(sumBy(paidList, (e) => e.amt)), note: `${paidList.length} entries` },
          {
            label: 'Still to pay',
            value: inr(sumBy(dueList, (e) => e.amt)),
            note: `${dueList.length} entries${late.length ? `, ${late.length} overdue` : ''}`,
          },
        ]}
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        <Card>
          <Table
            key={month}
            heads={[{ label: 'Date', phone: 'sub' }, { label: 'Type', phone: 'title' }, { label: 'Note', phone: 'sub' }, 'Status', { label: 'Amount', right: true }, '']}
            rows={list.map((e) => {
              const overdue = e.status !== 'Paid' && e.date < now;
              return [
                fmtDate(e.date),
                <b>{e.cat}</b>,
                e.note,
                <Status label={e.status === 'Paid' ? 'Paid' : overdue ? 'Overdue' : 'Due'} />,
                <span className="num">{inr(e.amt)}</span>,
                e.status === 'Paid' ? '' : can('expenses', 2) ? <TextButton onClick={() => { markExpensePaid(e.id); toast.show('Marked as paid'); }}>Mark paid</TextButton> : '',
              ];
            })}
            empty="No expenses in this month."
          />
        </Card>
        <Card title="Where the money goes">
          <HBars rows={groupSum(list, (e) => e.cat, (e) => e.amt)} format={inr} empty="No expenses in this month." />
        </Card>
      </div>
      <ExpenseFormModal open={adding} onClose={() => setAdding(false)} onSaved={(m) => setMonth(m)} />
    </>
  );
}

function ExpenseFormModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (month: string) => void }) {
  const s = useDb();
  const toast = useToast();
  const [serverError, setServerError] = useState<string | null>(null);
  const defaults: Values = { cat: s.masters.expenses[0] ?? '', amt: '', date: today(), status: 'Paid', mode: s.masters.modes[0] ?? '', note: '', repeat: false };
  const { register, handleSubmit, reset, formState: { errors } } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: defaults });
  useEffect(() => {
    if (open) {
      reset(defaults);
      setServerError(null);
    }
  }, [open]);
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title="Add expense"
      submitLabel="Save expense"
      error={serverError ?? Object.values(errors).find((e) => e?.message)?.message ?? null}
      onSubmit={() =>
        handleSubmit((v) => {
          const err = saveExpense({ ...v, amt: Number(v.amt) });
          if (err) return setServerError(err);
          toast.show('Expense saved');
          onSaved(v.date.slice(0, 7));
          onClose();
        })()
      }
    >
      <FieldGrid>
        <Field label="Type" error={errors.cat?.message}>
          <Select {...register('cat')}>
            {s.masters.expenses.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </Select>
        </Field>
        <Field label="Amount (₹)" error={errors.amt?.message}><Input type="number" min={1} {...register('amt')} /></Field>
        <Field label="Date" error={errors.date?.message}><Input type="date" {...register('date')} /></Field>
        <Field label="Status">
          <Select {...register('status')}>
            <option>Paid</option>
            <option>Due</option>
          </Select>
        </Field>
        <Field label="Paid by">
          <Select {...register('mode')}>
            {s.masters.modes.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </Select>
        </Field>
        <Field label="Note"><Input {...register('note')} /></Field>
        <div className="sm:col-span-2">
          <Check label="Repeat every month (added as Due on the 1st, for rent, salary or loan EMI)" {...register('repeat')} />
        </div>
      </FieldGrid>
    </FormModal>
  );
}
