// New or edit customer (PDF p.2–3: name, phone, age, WhatsApp consent). Duplicate phone check.
// The age is saved as a birth year, so it goes up by itself every year.

import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { FieldGrid, Check, Field, FormModal, Input, Textarea } from '../../components/ui/forms';
import { digits } from '../../lib/format';
import { saveCustomer } from '../../data/store';
import type { Customer } from '../../types';

const MAX_AGE = 120;
const thisYear = () => new Date().getFullYear();

const schema = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(60, 'Keep the name under 60 characters.'),
  phone: z
    .string()
    .refine((v) => digits(v).length >= 10, 'Enter a phone number with at least 10 digits.'),
  age: z
    .string()
    .trim()
    .refine((v) => v === '' || (/^\d{1,3}$/.test(v) && Number(v) <= MAX_AGE), `Enter an age from 0 to ${MAX_AGE}.`),
  city: z.string(),
  note: z.string(),
  optIn: z.boolean(),
});
type Values = z.infer<typeof schema>;

export function CustomerFormModal({ open, onClose, customer, onSaved }: {
  open: boolean;
  onClose: () => void;
  customer?: Customer;
  onSaved?: (id: string) => void;
}) {
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, reset, formState: { errors } } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: values(customer),
  });

  useEffect(() => {
    if (open) {
      reset(values(customer));
      setServerError(null);
    }
    // reset only when the dialog opens or the customer changes
  }, [open, customer?.id]);

  const onValid = (v: Values) => {
    const result = saveCustomer(
      {
        name: v.name,
        phone: v.phone,
        born: v.age === '' ? 0 : thisYear() - Number(v.age),
        city: v.city,
        note: v.note,
        optIn: v.optIn,
      },
      customer?.id,
    );
    if ('error' in result) return setServerError(result.error);
    onClose();
    onSaved?.(result.id);
  };

  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={customer ? 'Edit customer' : 'New customer'}
      submitLabel="Save customer"
      error={serverError ?? firstError(errors)}
      onSubmit={() => handleSubmit(onValid)()}
    >
      <FieldGrid>
        <Field label="Full name" error={errors.name?.message}>
          <Input {...register('name')} maxLength={60} autoComplete="off" aria-invalid={!!errors.name} />
        </Field>
        <Field label="WhatsApp number" error={errors.phone?.message}>
          <Input {...register('phone')} inputMode="tel" aria-invalid={!!errors.phone} />
        </Field>
        <Field label="Age" error={errors.age?.message}>
          <Input {...register('age')} inputMode="numeric" maxLength={3} placeholder="e.g. 42" aria-invalid={!!errors.age} />
        </Field>
        <Field label="Area or city">
          <Input {...register('city')} />
        </Field>
        <Field label="Notes" className="sm:col-span-2">
          <Textarea {...register('note')} />
        </Field>
        <div className="sm:col-span-2">
          <Check label="Customer agrees to get WhatsApp reminders" {...register('optIn')} />
        </div>
      </FieldGrid>
    </FormModal>
  );
}

function values(c?: Customer): Values {
  return {
    name: c?.name ?? '',
    phone: c?.phone ?? '+91 ',
    age: c?.born ? String(thisYear() - c.born) : '',
    city: c?.city ?? '',
    note: c?.note ?? '',
    optIn: c ? c.optIn : true,
  };
}

function firstError(errors: Partial<Record<keyof Values, { message?: string }>>): string | null {
  const first = Object.values(errors).find((e) => e?.message);
  return first?.message ?? null;
}
