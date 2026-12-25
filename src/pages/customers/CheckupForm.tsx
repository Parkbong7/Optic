// Checkup form (PDF p.2, p.6): SPH, CYL, axis and ADD for both eyes, vision, pupil distance,
// eye pressure, conditions by eye and stage, advice. Each visit is saved as a new record.

import { useEffect, useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Field, FieldGrid, FormModal, Input, Select, Textarea, useToast } from '../../components/ui/forms';
import { Button } from '../../components/ui/primitives';
import { getState, saveExam, useDb } from '../../data/store';
import { ROLE_IDS } from '../../data/seed';
import { examsOf, latestExam, nextDue } from '../../lib/domain';
import { fmtDate, today } from '../../lib/format';
import { useAccess } from '../../hooks/useAccess';
import type { Cond, Eye, EyeSide, Stage } from '../../types';

const VISION = ['6/6', '6/9', '6/12', '6/18', '6/24', '6/36', '6/60'] as const;
const STAGES: Stage[] = ['Mild', 'Moderate', 'Severe'];
const EYES: EyeSide[] = ['Both', 'Right', 'Left'];

const range = (min: number, max: number, label: string) =>
  z
    .string()
    .refine((v) => v.trim() !== '' && !Number.isNaN(Number(v)) && Number(v) >= min && Number(v) <= max, `${label}: enter a number from ${min} to ${max}.`);

const eyeSchema = z.object({
  sph: range(-25, 25, 'SPH'),
  cyl: range(-10, 10, 'CYL'),
  axis: range(0, 180, 'Axis'),
  add: range(0, 4, 'ADD'),
  va: z.enum(VISION),
});

const optionalRange = (min: number, max: number, label: string) =>
  z.string().refine((v) => v === '' || (!Number.isNaN(Number(v)) && Number(v) >= min && Number(v) <= max), `${label}: enter a number from ${min} to ${max}.`);

const schema = z
  .object({
    date: z.string().min(1, 'Enter the checkup date.'),
    by: z.string().min(1, 'Choose who checked the eyes.'),
    R: eyeSchema,
    L: eyeSchema,
    pd: optionalRange(40, 80, 'Pupil distance'),
    irR: optionalRange(0, 80, 'Eye pressure right'),
    irL: optionalRange(0, 80, 'Eye pressure left'),
    advice: z.string(),
    note: z.string(),
    conds: z.array(z.object({ name: z.string(), eye: z.enum(EYES), stage: z.enum(STAGES) })),
  })
  .superRefine((v, ctx) => {
    if (v.date > today()) ctx.addIssue({ code: 'custom', path: ['date'], message: 'The checkup date cannot be in the future.' });
    for (const k of ['R', 'L'] as const) {
      if (Number(v[k].cyl) !== 0 && Number(v[k].axis) === 0) {
        ctx.addIssue({ code: 'custom', path: [k, 'axis'], message: `Enter the axis for the ${k === 'R' ? 'right' : 'left'} eye, because it has a CYL value.` });
      }
    }
    const seen = new Set<string>();
    v.conds.forEach((c, i) => {
      if (!c.name) return;
      const key = c.name + c.eye;
      if (seen.has(key)) ctx.addIssue({ code: 'custom', path: ['conds', i, 'name'], message: 'The same condition is entered twice for one eye.' });
      seen.add(key);
    });
  });
type Values = z.infer<typeof schema>;

export function CheckupFormModal({ open, onClose, customerId }: { open: boolean; onClose: () => void; customerId: string }) {
  const s = useDb();
  const { user } = useAccess();
  const toast = useToast();
  const [serverError, setServerError] = useState<string | null>(null);
  const last = useMemo(() => latestExam(s, customerId), [s, customerId]);
  const count = examsOf(s, customerId).length;

  const defaults = useMemo<Values>(
    () => valuesFrom(last, user?.name ?? s.users.find((u) => u.active)?.name ?? ''),
    [last, user?.name, s.users],
  );
  const { register, control, handleSubmit, reset, formState: { errors } } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: defaults,
  });
  const conds = useFieldArray({ control, name: 'conds' });

  useEffect(() => {
    if (open) {
      reset(defaults);
      setServerError(null);
    }
  }, [open]);

  const onValid = (v: Values) => {
    const eye = (e: Values['R']): Eye => ({ sph: Number(e.sph), cyl: Number(e.cyl), axis: Number(e.axis), add: Number(e.add), va: e.va });
    saveExam(customerId, {
      date: v.date,
      by: v.by,
      R: eye(v.R),
      L: eye(v.L),
      pd: v.pd === '' ? '' : Number(v.pd),
      iop: [v.irR === '' ? '' : Number(v.irR), v.irL === '' ? '' : Number(v.irL)],
      conds: v.conds.filter((c) => c.name) as Cond[],
      advice: v.advice,
      note: v.note,
    });
    const next = nextDue(getState(), customerId);
    toast.show(`Checkup saved. Next reminder: ${fmtDate(next)}`);
    onClose();
  };

  const firstErr = errorText(errors);

  return (
    <FormModal
      open={open}
      onClose={onClose}
      wide
      title={`Checkup ${count + 1} for ${s.customers.find((c) => c.id === customerId)?.name ?? ''}`}
      submitLabel="Save checkup"
      error={serverError ?? firstErr}
      onSubmit={() => void handleSubmit(onValid)()}
    >
      {last && (
        <p className="mb-3 text-mute">
          Filled with the power from {fmtDate(last.date)}. Change what is different today.
        </p>
      )}
      <FieldGrid cols="sm:grid-cols-3">
        <Field label="Checkup date" error={errors.date?.message}>
          <Input type="date" max={today()} {...register('date')} aria-invalid={!!errors.date} />
        </Field>
        <Field label="Checked by" error={errors.by?.message}>
          <Select {...register('by')}>
            {s.users.filter((u) => u.active && (u.role !== ROLE_IDS.superAdmin || u.id === user?.id)).map((u) => (
              <option key={u.id} value={u.name}>{u.name}</option>
            ))}
          </Select>
        </Field>
      </FieldGrid>

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        {(['R', 'L'] as const).map((k) => (
          <fieldset key={k} className="rounded-xl border border-line p-3">
            <legend className="px-1 font-bold">{k === 'R' ? 'Right eye' : 'Left eye'}</legend>
            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-5">
              <Field label="SPH" error={errors[k]?.sph?.message}>
                <Input type="number" step="0.25" min={-25} max={25} {...register(`${k}.sph`)} aria-invalid={!!errors[k]?.sph} />
              </Field>
              <Field label="CYL" error={errors[k]?.cyl?.message}>
                <Input type="number" step="0.25" min={-10} max={10} {...register(`${k}.cyl`)} aria-invalid={!!errors[k]?.cyl} />
              </Field>
              <Field label="Axis" error={errors[k]?.axis?.message}>
                <Input type="number" min={0} max={180} {...register(`${k}.axis`)} aria-invalid={!!errors[k]?.axis} />
              </Field>
              <Field label="ADD" error={errors[k]?.add?.message}>
                <Input type="number" step="0.25" min={0} max={4} {...register(`${k}.add`)} aria-invalid={!!errors[k]?.add} />
              </Field>
              <Field label="Vision">
                <Select {...register(`${k}.va`)}>
                  {VISION.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </Select>
              </Field>
            </div>
          </fieldset>
        ))}
      </div>

      <FieldGrid cols="sm:grid-cols-3">
        <Field label="Pupil distance (mm)" error={errors.pd?.message}>
          <Input type="number" min={40} max={80} step="0.5" {...register('pd')} />
        </Field>
        <Field label="Eye pressure right (mmHg)" error={errors.irR?.message}>
          <Input type="number" min={0} max={80} {...register('irR')} />
        </Field>
        <Field label="Eye pressure left (mmHg)" error={errors.irL?.message}>
          <Input type="number" min={0} max={80} {...register('irL')} />
        </Field>
      </FieldGrid>

      <fieldset className="mt-4">
        <legend className="font-bold">Eye conditions found today</legend>
        <div className="mt-2 grid gap-2">
          {conds.fields.map((f, i) => (
            <div key={f.id} className="grid gap-2 max-sm:grid-cols-2 max-sm:border-b max-sm:border-line2 max-sm:pb-3 max-sm:[&>:first-child]:col-span-2 sm:grid-cols-[2fr_1fr_1fr]">
              <Select aria-label="Condition" {...register(`conds.${i}.name`)} aria-invalid={!!errors.conds?.[i]?.name}>
                <option value="">No condition</option>
                {s.masters.conditions.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </Select>
              <Select aria-label="Eye" {...register(`conds.${i}.eye`)}>
                {EYES.map((e) => (
                  <option key={e} value={e}>{e}</option>
                ))}
              </Select>
              <Select aria-label="Stage" {...register(`conds.${i}.stage`)}>
                {STAGES.map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </Select>
            </div>
          ))}
        </div>
        <div className="mt-2">
          <Button small icon="plus" onClick={() => conds.append({ name: '', eye: 'Both', stage: 'Mild' })}>Add condition row</Button>
        </div>
      </fieldset>

      <FieldGrid cols="sm:grid-cols-2">
        <div className="mt-4 sm:col-span-2">
          <Field label="Lens advice">
            <Input {...register('advice')} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Notes">
            <Textarea {...register('note')} />
          </Field>
        </div>
      </FieldGrid>
    </FormModal>
  );
}

function valuesFrom(last: ReturnType<typeof latestExam>, by: string): Values {
  const eye = (e?: Eye) => ({
    sph: String(e?.sph ?? 0),
    cyl: String(e?.cyl ?? 0),
    axis: String(e?.axis ?? 0),
    add: String(e?.add ?? 0),
    va: (VISION as readonly string[]).includes(e?.va ?? '') ? (e?.va as (typeof VISION)[number]) : '6/6',
  });
  const existing = last?.conds ?? [];
  const rowCount = Math.max(3, existing.length + 1);
  const rows = Array.from({ length: rowCount }, (_, i) => existing[i] ?? { name: '', eye: 'Both' as EyeSide, stage: 'Mild' as Stage });
  return {
    date: today(),
    by,
    R: eye(last?.R),
    L: eye(last?.L),
    pd: last?.pd === undefined || last?.pd === '' ? '' : String(last.pd),
    irR: last?.iop[0] === undefined || last?.iop[0] === '' ? '' : String(last.iop[0]),
    irL: last?.iop[1] === undefined || last?.iop[1] === '' ? '' : String(last.iop[1]),
    advice: last?.advice ?? '',
    note: '',
    conds: rows,
  };
}

function errorText(errors: Record<string, unknown>): string | null {
  const walk = (o: unknown): string | null => {
    if (!o || typeof o !== 'object') return null;
    const rec = o as Record<string, unknown>;
    if (typeof rec.message === 'string') return rec.message;
    for (const v of Object.values(rec)) {
      const m = walk(v);
      if (m) return m;
    }
    return null;
  };
  return walk(errors);
}
