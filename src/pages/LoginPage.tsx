// PIN sign-in (PDF p.3): pick a name, enter a 4-digit PIN. Five wrong PINs lock the name for 15 minutes.
// A shop device must be approved once by an admin. In live mode the server checks the device and
// the PIN, and a brand-new project shows the first-time setup form instead.

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button, SubmitButton } from '../components/ui/primitives';
import { Field, Input, useToast } from '../components/ui/forms';
import { initials } from '../lib/format';
import { firstAllowed } from '../lib/permissions';
import {
  PIN_LOCK_MINUTES,
  approveThisDeviceDemo,
  currentDevice,
  currentRole,
  currentUser,
  getState,
  isLive,
  loginOptions,
  setupShop,
  signIn,
  useDb,
} from '../data/store';

const KEYS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 'Clear', 0, 'Back'] as const;

interface SignInName {
  id: string;
  name: string;
  role: string;
  locked: boolean;
}

export function LoginPage() {
  const s = useDb();
  const user = currentUser(s);
  if (user) return <Navigate to={firstAllowed(currentRole(s))?.path ?? '/dashboard'} replace />;
  return isLive ? <LiveSignIn /> : <DemoSignIn />;
}

function Layout({ shop, logo, children }: { shop: string; logo?: string; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh bg-white md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <div aria-hidden="true" className="hidden flex-col items-center justify-center gap-1 overflow-hidden bg-navy px-6 py-10 text-center font-extrabold text-white md:flex">
        {[['E', 96], ['FP', 56], ['TOZ', 40], ['LPED', 30], ['PECFD', 22], ['EDFCZP', 16], ['FELOPZD', 12]].map(([t, z]) => (
          <div key={String(t)} className="tracking-[0.32em]" style={{ fontSize: Number(z) }}>
            {t}
          </div>
        ))}
        <p className="mt-6 max-w-[34ch] text-base font-medium text-[#b9c9ec]">
          Customers, eye records, billing and stock for your optical shop, in one place.
        </p>
      </div>
      <div className="mx-auto w-full max-w-[560px] self-center px-6 py-10 sm:px-12">
        <div className="mb-1.5 flex items-center gap-3">
          {logo && <img src={logo} alt="" className="size-12 rounded-[10px] border border-line object-contain p-1" />}
          <h1 className="text-[34px]">{shop || 'Optical CRM'}</h1>
        </div>
        {children}
      </div>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-6 rounded-2xl border border-line bg-wash p-5">
      <h2 className="mb-2">{title}</h2>
      {children}
    </div>
  );
}

// ---------- demo ----------

function DemoSignIn() {
  const s = useDb();
  const device = currentDevice(s);
  const now = Date.now();
  const names: SignInName[] = s.users
    .filter((u) => u.active)
    .map((u) => ({ id: u.id, name: u.name, role: s.roles.find((r) => r.id === u.role)?.name ?? '', locked: !!u.lockedUntil && u.lockedUntil > now }));
  return (
    <Layout shop={s.company.name} logo={s.company.logo}>
      {!device?.approved ? (
        <Panel title="This device is waiting for approval">
          <p className="text-mute">Ask an admin to approve this device in Settings, then sign in. Each shop computer or phone is approved once.</p>
          <div className="mt-4 rounded-[9px] border border-dashed border-[#c3cfe4] bg-white p-3 text-sm text-mute">
            Demo only: the button below approves this browser so you can try the app. In the real system the server checks the device.
          </div>
          <div className="mt-4">
            <Button variant="primary" onClick={() => approveThisDeviceDemo()}>Approve this device (demo)</Button>
          </div>
        </Panel>
      ) : (
        <>
          <PinSignIn names={names} />
          <p className="mt-6 text-[13px] text-mute">
            Demo with sample people. The PIN is 1234 for everyone. Sign in with different names to see how roles change the
            menu. Five wrong PINs lock a name for 15 minutes.
          </p>
        </>
      )}
    </Layout>
  );
}

// ---------- live ----------

type Options = Awaited<ReturnType<typeof loginOptions>>;

function LiveSignIn() {
  const [opts, setOpts] = useState<Options | null>(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  const refresh = useCallback(async () => {
    setChecking(true);
    try {
      setOpts(await loginOptions());
      setError('');
    } catch (e) {
      setError((e as Error).message || 'No connection to the server. Check the internet and try again.');
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => void refresh(), [refresh]);
  // A waiting device checks again every 15 seconds, so it opens by itself once approved.
  useEffect(() => {
    if (opts?.status !== 'pending') return;
    const t = window.setInterval(() => void refresh(), 15000);
    return () => window.clearInterval(t);
  }, [opts?.status, refresh]);

  const shop = opts && opts.status !== 'setup' ? opts.shop : '';
  return (
    <Layout shop={shop} logo={opts?.status === 'approved' ? opts.logo : ''}>
      {error && (
        <Panel title="Cannot reach the server">
          <p className="text-mute">{error}</p>
          <div className="mt-4"><Button variant="primary" disabled={checking} onClick={() => void refresh()}>Try again</Button></div>
        </Panel>
      )}
      {!error && !opts && <p className="mt-6 text-mute">Loading…</p>}
      {!error && opts?.status === 'setup' && <SetupForm onAlreadySetUp={() => void refresh()} />}
      {!error && opts?.status === 'pending' && (
        <Panel title="This device is waiting for approval">
          <p className="text-mute">
            Ask an admin to open Settings → Devices on an approved device and approve the one with this code. Each shop computer or
            phone is approved once.
          </p>
          <p className="my-4 text-center font-mono text-3xl font-bold tracking-widest text-navy" aria-label={`Device code ${opts.code}`}>{opts.code}</p>
          <Button disabled={checking} onClick={() => void refresh()}>{checking ? 'Checking…' : 'Check again'}</Button>
        </Panel>
      )}
      {!error && opts?.status === 'approved' && (
        opts.users.length ? <PinSignIn names={opts.users} onLocked={() => void refresh()} /> : <p className="mt-6 text-mute">No active users. Ask an admin.</p>
      )}
    </Layout>
  );
}

const setupSchema = z
  .object({
    setupCode: z.string().trim().min(1, 'Enter the setup code.'),
    shopName: z.string().trim().min(1, 'Enter the shop name.'),
    adminName: z.string().trim().min(1, 'Enter your name.'),
    pin: z.string().regex(/^\d{4}$/, 'The PIN must be exactly 4 digits.'),
    pin2: z.string(),
  })
  .refine((v) => v.pin === v.pin2, { message: 'The two PINs are different.', path: ['pin2'] });
type SetupValues = z.infer<typeof setupSchema>;

/** First run on a new Firebase project: creates the admin and approves this device. */
function SetupForm({ onAlreadySetUp }: { onAlreadySetUp: () => void }) {
  const navigate = useNavigate();
  const [serverError, setServerError] = useState('');
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<SetupValues>({
    resolver: zodResolver(setupSchema),
    defaultValues: { setupCode: '', shopName: '', adminName: '', pin: '', pin2: '' },
  });
  return (
    <Panel title="Set up your shop">
      <p className="mb-4 text-mute">
        This is a new system. Enter the setup code you chose when the server was installed, and create the first admin. This
        device is approved at the same time.
      </p>
      <form
        noValidate
        className="grid gap-3"
        onSubmit={handleSubmit(async (v) => {
          setServerError('');
          const err = await setupShop({ setupCode: v.setupCode, shopName: v.shopName, adminName: v.adminName, pin: v.pin });
          // Someone finished the setup meanwhile (another tab or device): show the sign-in instead.
          if (err && /already set up/i.test(err)) return onAlreadySetUp();
          if (err) return setServerError(err);
          navigate('/settings', { replace: true });
        })}
      >
        <Field label="Setup code" error={errors.setupCode?.message}><Input type="password" autoComplete="off" {...register('setupCode')} /></Field>
        <Field label="Shop name" error={errors.shopName?.message}><Input {...register('shopName')} /></Field>
        <Field label="Your name" error={errors.adminName?.message}><Input autoComplete="name" {...register('adminName')} /></Field>
        <Field label="Your 4-digit PIN" error={errors.pin?.message}><Input type="password" inputMode="numeric" maxLength={4} autoComplete="new-password" {...register('pin')} /></Field>
        <Field label="PIN again" error={errors.pin2?.message}><Input type="password" inputMode="numeric" maxLength={4} autoComplete="new-password" {...register('pin2')} /></Field>
        {serverError && <p role="alert" className="rounded-[9px] bg-badb px-3 py-2 font-semibold text-bad">{serverError}</p>}
        <div><SubmitButton disabled={isSubmitting}>{isSubmitting ? 'Setting up…' : 'Set up and sign in'}</SubmitButton></div>
      </form>
    </Panel>
  );
}

// ---------- name and PIN pad (both modes) ----------

function PinSignIn({ names, onLocked }: { names: SignInName[]; onLocked?: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [who, setWho] = useState(names[0]?.id ?? '');
  const [pin, setPin] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const selected = names.find((u) => u.id === who) ?? names[0];

  const press = (k: (typeof KEYS)[number]) => {
    if (busy) return;
    if (k === 'Clear') return setPin('');
    if (k === 'Back') return setPin((p) => p.slice(0, -1));
    setPin((p) => (p.length < 4 ? p + String(k) : p));
  };

  useEffect(() => {
    if (pin.length !== 4 || !selected) return;
    setBusy(true);
    signIn(selected.id, pin)
      .then((result) => {
        if (result.ok) {
          navigate(firstAllowed(currentRole(getState()))?.path ?? '/login', { replace: true });
          return;
        }
        if (result.reason === 'wrong') {
          setNotice(`Wrong PIN. ${result.attemptsLeft} ${result.attemptsLeft === 1 ? 'try' : 'tries'} left before the name is locked.`);
          toast.show('Wrong PIN. Try again.');
        } else if (result.reason === 'locked') {
          setNotice(`Too many wrong PINs. ${selected.name} is locked for ${result.minutes || PIN_LOCK_MINUTES} minutes.`);
          onLocked?.();
        } else {
          setNotice('This device is waiting for approval.');
        }
      })
      .catch((e: Error) => setNotice(e.message || 'No connection to the server. Try again.'))
      .finally(() => {
        setPin('');
        setBusy(false);
      });
  }, [pin]);

  // Keyboard: digits, Backspace and Escape work without clicking the pad.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(Number(e.key) as (typeof KEYS)[number]);
      else if (e.key === 'Backspace') press('Back');
      else if (e.key === 'Escape') press('Clear');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <>
      <p className="text-mute">Choose your name and enter your PIN.</p>

      <div role="radiogroup" aria-label="Your name" className="my-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {names.map((u) => {
          const checked = u.id === selected?.id;
          return (
            <button
              key={u.id}
              type="button"
              role="radio"
              aria-checked={checked}
              onClick={() => {
                setWho(u.id);
                setPin('');
                setNotice('');
              }}
              className={`flex min-h-[60px] items-center gap-2.5 rounded-xl border p-2.5 text-left font-semibold leading-tight ${
                checked ? 'border-blue bg-blue2 shadow-[inset_0_0_0_1px_#1d4ed8]' : 'border-line bg-white'
              }`}
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-blue2 text-sm font-bold text-blue">{initials(u.name)}</span>
              <span>
                {u.name}
                <small className="block text-[13px] font-normal text-mute">
                  {u.role}
                  {u.locked ? ' · locked' : ''}
                </small>
              </span>
            </button>
          );
        })}
      </div>

      <div className="mx-auto w-fit">
        {selected && <p className="text-center font-semibold">PIN for {selected.name}</p>}
        <div className="my-3.5 flex justify-center gap-3.5" role="img" aria-label={busy ? 'Checking PIN' : `${pin.length} of 4 digits entered`}>
          {[0, 1, 2, 3].map((i) => (
            <i key={i} className={`size-4 rounded-full border-2 border-blue ${busy || i < pin.length ? 'bg-blue' : ''} ${busy ? 'animate-pulse' : ''}`} />
          ))}
        </div>

        {notice && (
          <p role="alert" className="mb-3 rounded-[9px] bg-badb px-3 py-2 font-semibold text-bad">
            {notice}
          </p>
        )}

        <div className="grid w-fit grid-cols-3 gap-2" role="group" aria-label="PIN pad">
          {KEYS.map((k) => (
            <button
              key={String(k)}
              type="button"
              disabled={busy}
              onClick={() => press(k)}
              className={`h-[54px] w-[84px] rounded-xl border border-line bg-white font-semibold hover:bg-blue2 disabled:opacity-60 ${
                typeof k === 'number' ? 'text-xl' : 'text-[15px]'
              }`}
            >
              {k}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
