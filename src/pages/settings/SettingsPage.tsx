// Settings (PDF p.1–3, p.5): company, logo, GSTIN, bill prefixes, WhatsApp options, masters,
// users, roles with view or edit access per module, devices, and a read-only audit log.

import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Glasses } from '../../components/ui/Glasses';
import { Button, Card, Chips, PageHeader, Pill, Status, SubmitButton, Tabs, TextButton } from '../../components/ui/primitives';
import { Check, Field, FieldGrid, FormModal, Input, Modal, Select, Table, Textarea, useToast } from '../../components/ui/forms';
import {
  addMaster,
  removeMaster,
  isLive,
  removeDevice,
  resetDemo,
  saveBilling,
  saveCategory,
  saveCompany,
  uploadCompanyLogo,
  saveRole,
  saveUser,
  saveReminderImage,
  saveWa,
  deviceTitle,
  claimSuperAdmin,
  isFixedRole,
  renameDevice,
  setDeviceApproved,
  setRolePerm,
  useDb,
} from '../../data/store';
import { CardMachineTab } from './CardMachineTab';
import { UpiQrTab } from './UpiQrTab';
import { useAccess } from '../../hooks/useAccess';
import { LEVEL_LABELS, MODULES } from '../../lib/permissions';
import { ROLE_IDS } from '../../data/seed';
import { fmtDate, time12 } from '../../lib/format';
import type { DbState, Device, Level, ModuleKey } from '../../types';

const TABS = ['Company', 'GST and billing', 'UPI QR', 'Card machine', 'WhatsApp', 'Masters', 'Users', 'Roles', 'Devices', 'Audit log'] as const;
type TabName = (typeof TABS)[number];

/** Only the software owner sees these. The shop's Admin asks them for new users and device approval. */
const SUPER_TABS: readonly TabName[] = ['Users', 'Roles', 'Devices'];

export function SettingsPage() {
  const { can, superAdmin } = useAccess();
  const [tab, setTab] = useState<TabName>('Company');
  const admin = can('setup', 2);
  const visible = TABS.filter((t) => (SUPER_TABS.includes(t) ? superAdmin : t === 'Audit log' ? admin : t === 'Card machine' ? isLive : true));
  const current: TabName = visible.includes(tab) ? tab : 'Company';

  return (
    <>
      <PageHeader
        title="Settings"
        sub={superAdmin ? 'Company, masters, users, roles and devices' : 'Company, billing, WhatsApp and masters'}
        actions={
          admin && !isLive && <ResetButton />
        }
      />
      <Tabs value={current} options={visible} onChange={setTab} label="Settings sections" />
      {current === 'Company' && <CompanyTab />}
      {current === 'GST and billing' && <BillingTab />}
      {current === 'UPI QR' && <UpiQrTab />}
      {current === 'Card machine' && <CardMachineTab />}
      {current === 'WhatsApp' && <WhatsAppTab />}
      {current === 'Masters' && <MastersTab />}
      {current === 'Users' && <UsersTab />}
      {current === 'Roles' && <RolesTab />}
      {current === 'Devices' && <DevicesTab />}
      {current === 'Audit log' && <AuditTab />}
      {!superAdmin && <p className="mt-4 text-sm text-mute">To add a user, change access or approve a device, contact your software provider.</p>}
      {!superAdmin && <ClaimSuperAdmin />}
    </>
  );
}

/** Shown once, to the Admin of a shop set up before the Super admin role existed. */
function ClaimSuperAdmin() {
  const { s, user } = useAccess();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!isLive || user?.role !== ROLE_IDS.admin || s.roles.some((r) => r.id === ROLE_IDS.superAdmin)) return null;
  return (
    <>
      <TextButton className="mt-1 text-sm" onClick={() => { setCode(''); setError(''); setOpen(true); }}>Software owner? Become Super admin</TextButton>
      <FormModal
        open={open}
        onClose={() => setOpen(false)}
        title="Become Super admin"
        submitLabel={busy ? 'Checking…' : 'Become Super admin'}
        error={error}
        onSubmit={() => {
          if (busy) return;
          if (!code.trim()) return setError('Enter the setup code.');
          setBusy(true);
          void claimSuperAdmin(code.trim()).then((err) => {
            setBusy(false);
            if (err) return setError(err);
            setOpen(false);
            toast.show('You are now the Super admin');
          });
        }}
      >
        <p className="mb-3 text-mute">
          For the software owner only. Your account becomes the Super admin, the only one who manages users, roles and devices.
        </p>
        <Field label="Setup code" hint="The code chosen when the server was installed.">
          <Input type="password" autoComplete="off" value={code} onChange={(e) => { setCode(e.target.value); setError(''); }} />
        </Field>
      </FormModal>
    </>
  );
}

function ResetButton() {
  const [open, setOpen] = useState(false);
  const toast = useToast();
  return (
    <>
      <Button onClick={() => setOpen(true)}>Reset demo data</Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Reset demo data?"
        role="alertdialog"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Go back</Button>
            <Button
              variant="danger"
              onClick={() => {
                resetDemo();
                setOpen(false);
                toast.show('Demo data is back');
              }}
            >
              Reset
            </Button>
          </>
        }
      >
        <p>Everything you added in this demo is removed and the sample data comes back.</p>
      </Modal>
    </>
  );
}

// ---------- Company ----------

const companySchema = z.object({
  name: z.string().trim().min(1, 'Enter the company name.'),
  tag: z.string(),
  phone: z.string(),
  email: z.string().refine((v) => v === '' || /^\S+@\S+\.\S+$/.test(v), 'Enter a valid email.'),
  address: z.string(),
});
type CompanyValues = z.infer<typeof companySchema>;

function CompanyTab() {
  const s = useDb();
  const { can } = useAccess();
  const toast = useToast();
  const edit = can('setup', 2);
  const { register, handleSubmit, reset, formState: { errors } } = useForm<CompanyValues>({
    resolver: zodResolver(companySchema),
    defaultValues: { name: s.company.name, tag: s.company.tag, phone: s.company.phone, email: s.company.email, address: s.company.address },
  });
  useEffect(() => reset({ name: s.company.name, tag: s.company.tag, phone: s.company.phone, email: s.company.email, address: s.company.address }), [s.company.name, s.company.tag, s.company.phone, s.company.email, s.company.address, reset]);

  const [logoBusy, setLogoBusy] = useState(false);
  const [logoError, setLogoError] = useState('');
  const onLogo = async (file: File | undefined) => {
    if (!file) return;
    setLogoError('');
    setLogoBusy(true);
    const err = await uploadCompanyLogo(file);
    setLogoBusy(false);
    setLogoError(err ?? '');
    if (!err) toast.show('Logo updated');
  };

  return (
    <Card>
      <form
        noValidate
        onSubmit={handleSubmit((v) => {
          saveCompany(v);
          toast.show('Company details saved');
        })}
      >
        <FieldGrid>
          <Field label="Company name" error={errors.name?.message}><Input disabled={!edit} {...register('name')} /></Field>
          <Field label="Tagline"><Input disabled={!edit} {...register('tag')} /></Field>
          <Field label="Phone"><Input disabled={!edit} {...register('phone')} /></Field>
          <Field label="Email" error={errors.email?.message}><Input type="email" disabled={!edit} {...register('email')} /></Field>
          <Field label="Address" className="sm:col-span-2"><Textarea disabled={!edit} {...register('address')} /></Field>
          <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
            {s.company.logo && <img src={s.company.logo} alt="Current logo" className="h-16 max-w-[180px] rounded-[10px] border border-line object-contain p-1.5" />}
            <Field label="Logo (PNG or JPG, under 5 MB). Saved as soon as you choose it." error={logoError}>
              <input type="file" accept="image/png,image/jpeg,image/webp" disabled={!edit || logoBusy} onChange={(e) => void onLogo(e.target.files?.[0])} className="mt-1 block min-h-11 w-full text-sm" />
            </Field>
            {logoBusy && <p role="status" className="flex items-center gap-2 text-sm text-mute"><Glasses className="size-5 text-blue" /> Saving logo…</p>}
          </div>
        </FieldGrid>
        <div className="mt-4">
          <SubmitButton disabled={!edit}>Save company details</SubmitButton>
        </div>
        {!edit && <p className="mt-2 text-sm text-mute">Only an admin can change these details.</p>}
      </form>
    </Card>
  );
}

// ---------- GST and billing ----------

const billingSchema = z.object({
  gstin: z.string(),
  gstPrefix: z.string().trim().min(1, 'Enter a prefix.').max(4, 'Up to 4 characters.'),
  billPrefix: z.string().trim().min(1, 'Enter a prefix.').max(4, 'Up to 4 characters.'),
  terms: z.string(),
});
type BillingValues = z.infer<typeof billingSchema>;

function BillingTab() {
  const s = useDb();
  const { can } = useAccess();
  const toast = useToast();
  const [serverError, setServerError] = useState<string | null>(null);
  const edit = can('setup', 2);
  const { register, handleSubmit, formState: { errors } } = useForm<BillingValues>({
    resolver: zodResolver(billingSchema),
    defaultValues: { gstin: s.company.gstin, gstPrefix: s.company.gstPrefix, billPrefix: s.company.billPrefix, terms: s.company.terms },
  });
  return (
    <Card>
      <form
        noValidate
        onSubmit={handleSubmit((v) => {
          const err = saveBilling(v);
          if (err) return setServerError(err);
          setServerError(null);
          toast.show('Settings saved');
        })}
      >
        <FieldGrid cols="sm:grid-cols-3">
          <Field label="GSTIN"><Input className="uppercase" maxLength={15} disabled={!edit} {...register('gstin')} /></Field>
          <Field label="GST bill prefix" error={errors.gstPrefix?.message}><Input maxLength={4} disabled={!edit} {...register('gstPrefix')} /></Field>
          <Field label="Without GST bill prefix" error={errors.billPrefix?.message}><Input maxLength={4} disabled={!edit} {...register('billPrefix')} /></Field>
          <Field label="Terms printed on the bill" className="sm:col-span-3"><Textarea disabled={!edit} {...register('terms')} /></Field>
        </FieldGrid>
        {serverError && <p role="alert" className="mt-3 font-semibold text-bad">{serverError}</p>}
        <p className="mt-3 text-sm text-mute">
          Each bill type has its own number series. Accountant to confirm when “Without GST” may be used (PDF p.8).
        </p>
        <div className="mt-4"><SubmitButton disabled={!edit}>Save billing settings</SubmitButton></div>
      </form>
    </Card>
  );
}

// ---------- WhatsApp ----------

const waSchema = z.object({
  months: z.string().refine((v) => Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 24, 'Enter 1 to 24 months.'),
  time: z.string().regex(/^\d{2}:\d{2}$/, 'Choose a time.'),
  phoneId: z.string(),
  template: z.string().min(1, 'Enter the approved template name.'),
  pickupTemplate: z.string().min(1, 'Enter the approved template name.'),
  billTemplate: z.string().min(1, 'Enter the approved template name.'),
  balanceTemplate: z.string().min(1, 'Enter the approved template name.'),
  reportTemplate: z.string().min(1, 'Enter the approved template name.'),
  lang: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, 'Use the code shown in Meta, such as en or en_US.'),
  text: z.string().min(1, 'Enter the message text.'),
  ready: z.boolean(),
  autoBill: z.boolean(),
  autoBalance: z.boolean(),
});
type WaValues = z.infer<typeof waSchema>;

function WhatsAppTab() {
  const s = useDb();
  const { can } = useAccess();
  const toast = useToast();
  const edit = can('setup', 2);
  const { register, handleSubmit, formState: { errors } } = useForm<WaValues>({
    resolver: zodResolver(waSchema),
    defaultValues: { months: String(s.wa.months), time: s.wa.time, phoneId: s.wa.phoneId, template: s.wa.template, pickupTemplate: s.wa.pickupTemplate, billTemplate: s.wa.billTemplate, balanceTemplate: s.wa.balanceTemplate, reportTemplate: s.wa.reportTemplate, lang: s.wa.lang, text: s.wa.text, ready: s.wa.ready, autoBill: s.wa.autoBill !== false, autoBalance: s.wa.autoBalance === true },
  });
  const [picBusy, setPicBusy] = useState(false);
  const [picError, setPicError] = useState('');
  const onPicture = async (file: File | null | undefined) => {
    if (file === undefined) return;
    setPicError('');
    setPicBusy(true);
    const err = await saveReminderImage(file);
    setPicBusy(false);
    setPicError(err ?? '');
    if (!err) toast.show(file ? 'Reminder picture saved' : 'Reminder picture removed');
  };
  return (
    <Card>
      <form
        noValidate
        onSubmit={handleSubmit((v) => {
          saveWa({ ...v, months: Number(v.months) });
          toast.show('Settings saved');
        })}
      >
        <FieldGrid>
          <Field label="Send reminder after (months)" error={errors.months?.message}><Input type="number" min={1} max={24} disabled={!edit} {...register('months')} /></Field>
          <Field label="Send time (India time)" hint="Checked every 15 minutes, so messages can go out up to 15 minutes after this time." error={errors.time?.message}><Input type="time" disabled={!edit} {...register('time')} /></Field>
          <Field label="Phone number ID from Meta" hint="Added when the shop goes live (PDF p.1)."><Input placeholder="Added when we go live" disabled={!edit} {...register('phoneId')} /></Field>
          <Field label="Reminder template name" error={errors.template?.message}><Input disabled={!edit} {...register('template')} /></Field>
          <Field label="Template language code" hint="As shown in Meta, such as en or en_US." error={errors.lang?.message}><Input disabled={!edit} {...register('lang')} /></Field>
          <Field label="Glasses ready template name" error={errors.pickupTemplate?.message}><Input disabled={!edit} {...register('pickupTemplate')} /></Field>
          <Field label="Bill copy template name" error={errors.billTemplate?.message}><Input disabled={!edit} {...register('billTemplate')} /></Field>
          <Field label="Balance reminder template name" error={errors.balanceTemplate?.message}><Input disabled={!edit} {...register('balanceTemplate')} /></Field>
          <Field label="Eye report template name" hint="Needs a document header in Meta." error={errors.reportTemplate?.message}><Input disabled={!edit} {...register('reportTemplate')} /></Field>
          <Field label="Reminder message text" error={errors.text?.message} className="sm:col-span-2"><Textarea className="min-h-[120px]" disabled={!edit} {...register('text')} /></Field>
          <p className="text-sm text-mute sm:col-span-2">
            {'{{1}}'} customer name, {'{{2}}'} shop name, {'{{3}}'} last checkup date, {'{{4}}'} shop phone. Meta must approve any change to the text. The access token is kept on the server, never on this screen.
          </p>
          <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
            {s.wa.reminderImage && <img src={s.wa.reminderImage} alt="Current reminder picture" className="h-24 max-w-[220px] rounded-[10px] border border-line object-contain p-1.5" />}
            <Field label="Reminder picture (PNG or JPG, under 5 MB). Saved as soon as you choose it." hint="Needed when the reminder template in Meta has an image header. Leave it empty when it has none." error={picError}>
              <input type="file" accept="image/png,image/jpeg,image/webp" disabled={!edit || picBusy} onChange={(e) => void onPicture(e.target.files?.[0])} className="mt-1 block min-h-11 w-full text-sm" />
            </Field>
            {s.wa.reminderImage && edit && !picBusy && <TextButton onClick={() => void onPicture(null)}>Remove picture</TextButton>}
            {picBusy && <p role="status" className="flex items-center gap-2 text-sm text-mute"><Glasses className="size-5 text-blue" /> Saving picture…</p>}
          </div>
          <div className="sm:col-span-2"><Check label="Also tell customers when glasses are ready" disabled={!edit} {...register('ready')} /></div>
          <div className="sm:col-span-2"><Check label="Send the bill on WhatsApp automatically when it is saved" disabled={!edit} {...register('autoBill')} /></div>
          <div className="sm:col-span-2"><Check label="Remind customers of a balance every 3 days until the bill is paid" disabled={!edit} {...register('autoBalance')} /></div>
        </FieldGrid>
        <div className="mt-4"><SubmitButton disabled={!edit}>Save WhatsApp settings</SubmitButton></div>
      </form>
    </Card>
  );
}

// ---------- Masters ----------

const LIST_LABEL: Record<ListKey, string> = {
  conditions: 'Eye conditions',
  expenses: 'Expense types',
  brands: 'Brands',
  modes: 'Payment modes',
  purposes: 'Visit purposes',
};
type ListKey = 'conditions' | 'expenses' | 'brands' | 'modes' | 'purposes';
const LIST_NOUN: Record<ListKey, string> = {
  conditions: 'eye condition',
  expenses: 'expense type',
  brands: 'brand',
  modes: 'payment mode',
  purposes: 'visit purpose',
};

function MastersTab() {
  const s = useDb();
  const { can } = useAccess();
  const edit = can('setup', 2);
  const [catModal, setCatModal] = useState<{ open: boolean; name?: string }>({ open: false });
  const [listAdd, setListAdd] = useState<ListKey | null>(null);
  return (
    <>
      <Card
        title="Item categories, HSN and GST"
        action={edit && <Button small icon="plus" onClick={() => setCatModal({ open: true })}>Add</Button>}
        className="mb-4"
      >
        <Table
          heads={['Category', 'HSN or SAC', 'GST', '']}
          rows={s.masters.categories.map((c) => [
            <b>{c.name}</b>,
            c.hsn,
            `${c.gst}%`,
            edit ? <Button small onClick={() => setCatModal({ open: true, name: c.name })}>Edit</Button> : '',
          ])}
        />
        <p className="mt-2 text-[13px] text-mute">Products in a category take the category's HSN code and rate. Old bills keep the rate they were saved with (PDF p.5).</p>
      </Card>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(Object.keys(LIST_LABEL) as ListKey[]).map((key) => (
          <Card key={key} title={LIST_LABEL[key]} action={edit && <Button small icon="plus" onClick={() => setListAdd(key)}>Add</Button>}>
            <ul className="grid">
              {s.masters[key].map((x, i) => (
                <li key={x} className="flex items-center gap-3 border-b border-line2 py-2.5 last:border-0">
                  <span className="flex-1">{x}</span>
                  {edit && (
                    <TextButton
                      aria-label={`Remove ${x}`}
                      onClick={() => {
                        const err = removeMaster(key, i);
                        if (err) alert(err);
                      }}
                    >
                      Remove
                    </TextButton>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
      <CategoryModal open={catModal.open} name={catModal.name} onClose={() => setCatModal({ open: false })} />
      <ListAddModal listKey={listAdd} onClose={() => setListAdd(null)} />
    </>
  );
}

const catSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name.'),
  hsn: z.string().trim(),
  gst: z.enum(['0', '5', '18', '40']),
});
type CatValues = z.infer<typeof catSchema>;

function CategoryModal({ open, name, onClose }: { open: boolean; name?: string; onClose: () => void }) {
  const s = useDb();
  const toast = useToast();
  const [serverError, setServerError] = useState<string | null>(null);
  const existing = s.masters.categories.find((c) => c.name === name);
  const defaults: CatValues = { name: existing?.name ?? '', hsn: existing?.hsn ?? '', gst: String(existing?.gst ?? 5) as CatValues['gst'] };
  const { register, handleSubmit, reset, formState: { errors } } = useForm<CatValues>({ resolver: zodResolver(catSchema), defaultValues: defaults });
  useEffect(() => {
    if (open) {
      reset(defaults);
      setServerError(null);
    }
  }, [open, name]);
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={existing ? 'Edit category' : 'Add category'}
      submitLabel="Save category"
      error={serverError ?? errors.name?.message ?? null}
      onSubmit={() =>
        handleSubmit((v) => {
          const err = saveCategory({ name: v.name, hsn: v.hsn, gst: Number(v.gst) }, existing?.name);
          if (err) return setServerError(err);
          toast.show('Category saved');
          onClose();
        })()
      }
    >
      <FieldGrid>
        <Field label="Name"><Input readOnly={!!existing} {...register('name')} /></Field>
        <Field label="HSN or SAC code"><Input {...register('hsn')} /></Field>
        <Field label="GST %">
          <Select {...register('gst')}>
            {['0', '5', '18', '40'].map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </Select>
        </Field>
      </FieldGrid>
      {existing && <p className="mt-3 text-sm text-mute">Items in this category take the new code and rate. Old bills do not change.</p>}
    </FormModal>
  );
}

const listSchema = z.object({ name: z.string().trim().min(1, 'Enter a name.') });

function ListAddModal({ listKey, onClose }: { listKey: ListKey | null; onClose: () => void }) {
  const toast = useToast();
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, reset, formState: { errors } } = useForm<{ name: string }>({ resolver: zodResolver(listSchema), defaultValues: { name: '' } });
  useEffect(() => {
    if (listKey) {
      reset({ name: '' });
      setServerError(null);
    }
  }, [listKey, reset]);
  return (
    <FormModal
      open={!!listKey}
      onClose={onClose}
      title={`Add ${listKey ? LIST_NOUN[listKey] : ''}`}
      submitLabel="Add"
      error={serverError ?? errors.name?.message ?? null}
      onSubmit={() =>
        handleSubmit((v) => {
          if (!listKey) return;
          const err = addMaster(listKey, v.name);
          if (err) return setServerError(err);
          toast.show('Added');
          onClose();
        })()
      }
    >
      <Field label="Name"><Input {...register('name')} /></Field>
    </FormModal>
  );
}

// ---------- Users ----------

// Live: email and password (the store and server check them). Demo: the 4-digit PIN.
const userSchema = (isNew: boolean) =>
  z.object({
    name: z.string().trim().min(1, 'Enter a name.'),
    role: z.string().min(1, 'Choose a role.'),
    pin: isLive
      ? z.string()
      : isNew
        ? z.string().regex(/^\d{4}$/, 'The PIN must be exactly 4 digits.')
        : z.string().refine((v) => v === '' || /^\d{4}$/.test(v), 'The PIN must be exactly 4 digits.'),
    email: z.string(),
    password: z.string(),
    active: z.boolean(),
  });

function UsersTab() {
  const s = useDb();
  const { can } = useAccess();
  const edit = can('setup', 2);
  const [modal, setModal] = useState<{ open: boolean; id?: string }>({ open: false });
  return (
    <Card
      title="Users"
      action={edit && <Button small variant="primary" icon="plus" onClick={() => setModal({ open: true })}>Add user</Button>}
    >
      <p className="mb-2 text-mute">
        {isLive
          ? 'Staff sign in once with email and password, then unlock with their PIN. Only you, the Super admin, set these.'
          : 'Staff sign in with their name and a 4-digit PIN. No email or password is needed.'}
      </p>
      <Table
        heads={['Name', { label: 'Role', phone: 'sub' }, 'Status', '']}
        rows={s.users.map((u) => [
          <b>{u.name}</b>,
          s.roles.find((r) => r.id === u.role)?.name ?? '',
          <Status label={u.active ? 'Active' : 'Inactive'} />,
          edit ? <Button small onClick={() => setModal({ open: true, id: u.id })}>Edit</Button> : '',
        ])}
      />
      <UserFormModal open={modal.open} userId={modal.id} onClose={() => setModal({ open: false })} />
    </Card>
  );
}

type UserValues = { name: string; role: string; pin: string; email: string; password: string; active: boolean };

function UserFormModal({ open, userId, onClose }: { open: boolean; userId?: string; onClose: () => void }) {
  const s = useDb();
  const toast = useToast();
  const [serverError, setServerError] = useState<string | null>(null);
  const u = s.users.find((x) => x.id === userId);
  const schema = userSchema(!u);
  const defaults: UserValues = { name: u?.name ?? '', role: u?.role ?? ROLE_IDS.billing, pin: '', email: u?.email ?? '', password: '', active: u ? u.active : true };
  const { register, handleSubmit, reset, formState: { errors } } = useForm<UserValues>({ resolver: zodResolver(schema), defaultValues: defaults });
  useEffect(() => {
    if (open) {
      reset(defaults);
      setServerError(null);
    }
  }, [open, userId]);
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={u ? 'Edit user' : 'Add user'}
      submitLabel="Save user"
      error={serverError ?? Object.values(errors).find((e) => e?.message)?.message ?? null}
      onSubmit={() =>
        handleSubmit(async (v) => {
          const err = await saveUser(v, u?.id);
          if (err) return setServerError(err);
          toast.show('User saved');
          onClose();
        })()
      }
    >
      <FieldGrid>
        <Field label="Name"><Input {...register('name')} /></Field>
        <Field label="Role">
          <Select {...register('role')}>
            {s.roles.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </Select>
        </Field>
        {isLive ? (
          <>
            <Field label="Email"><Input type="email" autoComplete="off" {...register('email')} /></Field>
            <Field label={u?.email ? 'New password (leave empty to keep)' : 'Password (at least 8 characters)'}>
              <Input type="password" autoComplete="new-password" {...register('password')} />
            </Field>
            <Field label={u ? 'New PIN (leave empty to keep)' : 'PIN (4 or 6 digits)'}>
              <Input type="password" inputMode="numeric" maxLength={6} autoComplete="new-password" {...register('pin')} />
            </Field>
          </>
        ) : (
          <Field label={u ? 'New PIN (leave empty to keep)' : '4-digit PIN'} error={errors.pin?.message}>
            <Input type="password" inputMode="numeric" maxLength={4} autoComplete="new-password" {...register('pin')} />
          </Field>
        )}
        <div className="flex items-end">
          <Check label="Can sign in" {...register('active')} />
        </div>
      </FieldGrid>
    </FormModal>
  );
}

// ---------- Roles ----------

const LEVELS: Level[] = [0, 1, 2];

function RolesTab() {
  const s = useDb();
  const { can } = useAccess();
  const toast = useToast();
  const edit = can('setup', 2);
  const [roleId, setRoleId] = useState<string>(ROLE_IDS.billing);
  const [adding, setAdding] = useState(false);
  const role = s.roles.find((r) => r.id === roleId) ?? s.roles[0];
  const fixed = isFixedRole(role?.id);
  return (
    <Card
      title="What each role can do"
      action={edit && <Button small variant="primary" icon="plus" onClick={() => setAdding(true)}>Add role</Button>}
    >
      <div className="mb-3">
        <Chips value={role?.id ?? ''} options={s.roles.map((r) => r.id)} names={(id) => s.roles.find((r) => r.id === id)?.name || id} onChange={setRoleId} label="Role" />
      </div>
      <p className="mb-3 text-mute">
        {role ? s.roles.find((r) => r.id === role.id)?.name : ''}
        {role?.id === ROLE_IDS.superAdmin ? ' always has full access, and alone manages users, roles and devices.' : fixed ? ' always has full access, except users, roles and devices.' : ''}
      </p>
      <Table
        heads={['Module', { label: 'Access', phone: 'action' }]}
        rows={MODULES.map((m) => [
          <b>{m.label}</b>,
          <Select
            aria-label={`${m.label} access`}
            className="max-w-[200px]"
            disabled={fixed || !edit}
            value={role?.perms[m.key] ?? 0}
            onChange={(e) => {
              setRolePerm(role!.id, m.key as ModuleKey, Number(e.target.value) as Level);
              toast.show('Access updated');
            }}
          >
            {LEVELS.map((lv) => (
              <option key={lv} value={lv}>{LEVEL_LABELS[lv]}</option>
            ))}
          </Select>,
        ])}
      />
      <RoleAddModal open={adding} onClose={() => setAdding(false)} onSaved={(id) => setRoleId(id)} />
    </Card>
  );
}

function RoleAddModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (id: string) => void }) {
  const toast = useToast();
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, reset, formState: { errors } } = useForm<{ name: string }>({ resolver: zodResolver(listSchema), defaultValues: { name: '' } });
  useEffect(() => {
    if (open) {
      reset({ name: '' });
      setServerError(null);
    }
  }, [open, reset]);
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title="Add role"
      submitLabel="Add role"
      error={serverError ?? errors.name?.message ?? null}
      onSubmit={() =>
        handleSubmit((v) => {
          const r = saveRole(v.name);
          if ('error' in r) return setServerError(r.error);
          onSaved(r.id);
          toast.show('Role added. Choose its access below.');
          onClose();
        })()
      }
    >
      <Field label="Role name"><Input {...register('name')} /></Field>
    </FormModal>
  );
}

// ---------- Devices ----------

function DevicesTab() {
  const s = useDb();
  const toast = useToast();
  const [naming, setNaming] = useState<{ device: Device; mode: 'approve' | 'rename' } | null>(null);
  return (
    <Card title="Devices">
      <p className="mb-2 text-mute">Each shop computer or phone is approved once by you, the Super admin. Staff can sign in only on approved devices (PDF p.3).</p>
      {isLive && <p className="mb-2 text-mute">A waiting device shows a code on its sign-in screen. Approve only the device whose code you can see.</p>}
      <p className="mb-3 rounded-[9px] bg-blue2 px-3 py-2 text-sm text-ink">
        <b>Tip:</b> install the app on each computer and phone (<b>Install app</b> on the sign-in screen or in the menu) and always open
        it from there. A website cannot recognise the computer itself, so another browser or a private window on the same computer
        asks for approval again.
      </p>
      <Table
        heads={isLive ? ['Device', 'Code', 'Status', ''] : ['Device', 'Status', '']}
        rows={[...s.devices].sort((a, b) => Number(a.approved) - Number(b.approved)).map((d) => [
          <span>
            <b className="block">{deviceTitle(d)}</b>
            {d.label && d.label !== d.name && <span className="text-[13px] text-mute">{d.name}</span>}
          </span>,
          ...(isLive ? [<span className="font-mono">{d.code ?? ''}</span>] : []),
          <Pill tone={d.approved ? 'ok' : 'warn'}>{d.approved ? 'Approved' : 'Waiting'}</Pill>,
          <span className="flex flex-wrap gap-3">
            {d.approved ? (
              <>
                <TextButton onClick={() => setNaming({ device: d, mode: 'rename' })}>Rename</TextButton>
                <TextButton className="text-bad" onClick={() => { setDeviceApproved(d.id, false); toast.show('Device access removed'); }}>Remove access</TextButton>
              </>
            ) : (
              <Button small onClick={() => setNaming({ device: d, mode: 'approve' })}>Approve</Button>
            )}
            {isLive && !d.approved && (
              <TextButton onClick={() => void removeDevice(d.id).then((err) => toast.show(err ?? 'Device removed from the list'))}>Remove from list</TextButton>
            )}
          </span>,
        ])}
        empty="No devices yet."
      />
      <DeviceNameModal
        key={naming ? `${naming.device.id}-${naming.mode}` : 'none'}
        naming={naming}
        onClose={() => setNaming(null)}
        onDone={(msg) => { setNaming(null); toast.show(msg); }}
      />
    </Card>
  );
}

/** Approve a device (or rename an approved one) with a name the shop recognises, like "Counter PC". */
function DeviceNameModal({ naming, onClose, onDone }: {
  naming: { device: Device; mode: 'approve' | 'rename' } | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const d = naming?.device;
  const [label, setLabel] = useState(d?.label || '');
  const [error, setError] = useState('');
  const approving = naming?.mode === 'approve';
  return (
    <FormModal
      open={!!naming}
      onClose={onClose}
      title={approving ? 'Approve this device' : 'Rename device'}
      submitLabel={approving ? 'Approve' : 'Save name'}
      error={error}
      onSubmit={() => {
        if (!d) return;
        const name = label.trim();
        if (!name) return setError('Give the device a name.');
        if (name.length > 40) return setError('Keep the name under 40 letters.');
        if (approving) {
          setDeviceApproved(d.id, true, name);
          onDone(`${name} approved`);
        } else {
          renameDevice(d.id, name);
          onDone('Device renamed');
        }
      }}
    >
      {d && (
        <div className="grid gap-3">
          <p className="text-mute">
            {d.name}
            {d.code ? <> · code <b className="font-mono text-ink">{d.code}</b></> : null}
          </p>
          {approving && d.code && <p className="text-sm text-mute">Check that this code is the one shown on the device you are approving.</p>}
          <Field label="Device name" hint="A name you will recognise, such as Counter PC, Billing desk or Owner's phone.">
            <Input autoFocus maxLength={40} value={label} onChange={(e) => { setLabel(e.target.value); setError(''); }} placeholder="Counter PC" />
          </Field>
        </div>
      )}
    </FormModal>
  );
}

// ---------- Audit log ----------

function AuditTab() {
  const s: DbState = useDb();
  return (
    <Card title="Audit log" action={<span className="text-[13px] text-mute">Read-only</span>}>
      <Table
        heads={[{ label: 'When', phone: 'sub' }, { label: 'User', phone: 'sub' }, { label: 'Action', phone: 'title' }, { label: 'Record', phone: 'sub' }]}
        rows={s.audit.slice(0, 200).map((a) => {
          const d = new Date(a.at);
          const when = `${fmtDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)} ${time12(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)}`;
          return [when, a.user, a.action, a.record];
        })}
        empty="No changes recorded yet."
      />
    </Card>
  );
}
