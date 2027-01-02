// Sign-in screens. Live mode: the super admin approves the device, staff sign in with email and password,
// then unlock with the PIN they were given. While they stay signed in, opening or locking the app only asks
// for the PIN. The demo keeps the name and 4-digit PIN screen.

import shifaLogo from '../assets/shifa-opticals-logo.svg';
import { InstallApp, InstallTip } from '../components/InstallApp';
import { useInstall } from '../lib/install';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Glasses, Loading } from '../components/ui/Glasses';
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
  emailLogin,
  forgotPassword,
  getState,
  isLive,
  linkEmail,
  lockedSession,
  loginOptions,
  logout,
  retrySession,
  sessionStatus,
  setupShop,
  signIn,
  unlock,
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
  const location = useLocation();
  const user = currentUser(s);
  if (user) {
    // Back to the screen that was open when the app locked, else the role's first screen.
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from ?? firstAllowed(currentRole(s))?.path ?? '/dashboard'} replace />;
  }
  if (!isLive) return <DemoSignIn />;
  const locked = lockedSession();
  if (locked) return <LockScreen session={locked} />;
  if (sessionStatus() !== 'ready') return <Loading className="min-h-dvh" />;
  return <LiveSignIn />;
}

/** Left side of the sign-in screen: shop logo and tagline. Decorative, hidden on phones. */
function BrandPanel() {
  return (
    <div aria-hidden="true" className="hidden bg-navy md:block">
      {/* Stays in view while a long form (first setup) scrolls. */}
      <div className="sticky top-0 flex h-dvh flex-col items-center justify-center gap-[5vh] px-8 py-8 text-center">
        <img src={shifaLogo} alt="" width={1128} height={1330} className="h-auto max-h-[54vh] w-auto max-w-full" />
        <p className="text-2xl font-bold leading-snug text-balance text-white lg:text-3xl">See clearly. Look your best.</p>
      </div>
    </div>
  );
}

function Layout({ shop, logo, children }: { shop: string; logo?: string; children: ReactNode }) {
  const ios = useInstall().state === 'ios';
  return (
    <div className="grid min-h-dvh bg-white md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <BrandPanel />
      <div className="mx-auto w-full max-w-[560px] self-center px-6 py-10 max-sm:px-5 max-sm:pt-8 max-sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-12">
        {/* Phones do not show the brand panel, so the logo sits above the form. */}
        <img src={shifaLogo} alt="" width={1128} height={1330} className="mx-auto mb-5 h-28 w-auto md:hidden" />
        <div className="mb-1.5 flex items-center gap-3 max-md:justify-center max-md:text-center">
          {logo && <img src={logo} alt="" className="size-12 rounded-[10px] border border-line object-contain p-1" />}
          <h1 className="text-[34px] max-md:text-2xl">{shop || 'Optical CRM'}</h1>
        </div>
        {/* On phones the button goes above the form: below the PIN keypad it is off the screen. */}
        {!ios && (
          <div className="mb-5 text-center empty:hidden md:hidden">
            <InstallApp variant="light" />
          </div>
        )}
        {children}
        <div className={ios ? undefined : 'max-md:hidden'}>
          <InstallApp variant="light" />
        </div>
      </div>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-6 rounded-2xl border border-line bg-wash p-5 max-sm:p-4">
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
          <p className="text-mute">Contact your software provider to approve this device, then sign in. Each shop computer or phone is approved once.</p>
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
      {!error && !opts && <Loading />}
      {!error && opts?.status === 'setup' && <SetupForm onAlreadySetUp={() => void refresh()} />}
      {!error && opts?.status === 'pending' && (
        <Panel title="This device is waiting for approval">
          <p className="text-mute">
            Contact your software provider and give them this code. Each shop computer or phone is approved once, and this screen
            opens by itself after that.
          </p>
          <p className="my-4 text-center font-mono text-3xl font-bold tracking-widest text-navy" aria-label={`Device code ${opts.code}`}>{opts.code}</p>
          <Button disabled={checking} onClick={() => void refresh()}>{checking ? <><Glasses /> Checking…</> : 'Check again'}</Button>
          <InstallTip />
        </Panel>
      )}
      {!error && opts?.status === 'approved' && <EmailSignIn legacy={opts.users} onLocked={() => void refresh()} />}
    </Layout>
  );
}

const PIN_RE = /^(\d{4}|\d{6})$/;

const setupSchema = z
  .object({
    setupCode: z.string().trim().min(1, 'Enter the setup code.'),
    shopName: z.string().trim().min(1, 'Enter the shop name.'),
    adminName: z.string().trim().min(1, 'Enter your name.'),
    email: z.string().trim().email('Enter a valid email address.'),
    password: z.string().min(8, 'The password needs at least 8 characters.'),
    pin: z.string().regex(PIN_RE, 'The PIN must be 4 or 6 digits.'),
    pin2: z.string(),
  })
  .refine((v) => v.pin === v.pin2, { message: 'The two PINs are different.', path: ['pin2'] });
type SetupValues = z.infer<typeof setupSchema>;

/** First run on a new Firebase project: creates the super admin and approves this device. */
function SetupForm({ onAlreadySetUp }: { onAlreadySetUp: () => void }) {
  const navigate = useNavigate();
  const [serverError, setServerError] = useState('');
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<SetupValues>({
    resolver: zodResolver(setupSchema),
    defaultValues: { setupCode: '', shopName: '', adminName: '', email: '', password: '', pin: '', pin2: '' },
  });
  return (
    <Panel title="Set up your shop">
      <p className="mb-4 text-mute">
        This is a new system. Enter the setup code you chose when the server was installed, and create the Super admin
        account, which manages users, roles and devices. Add the shop's Admin afterwards in Settings → Users. This device is approved at the same time.
      </p>
      <form
        noValidate
        className="grid gap-3"
        onSubmit={handleSubmit(async (v) => {
          setServerError('');
          const err = await setupShop({ setupCode: v.setupCode, shopName: v.shopName, adminName: v.adminName, email: v.email, password: v.password, pin: v.pin });
          // Someone finished the setup meanwhile (another tab or device): show the sign-in instead.
          if (err && /already set up/i.test(err)) return onAlreadySetUp();
          if (err) return setServerError(err);
          navigate('/settings', { replace: true });
        })}
      >
        <Field label="Setup code" error={errors.setupCode?.message}><Input type="password" autoComplete="off" {...register('setupCode')} /></Field>
        <Field label="Shop name" error={errors.shopName?.message}><Input {...register('shopName')} /></Field>
        <Field label="Your name" error={errors.adminName?.message}><Input autoComplete="name" {...register('adminName')} /></Field>
        <Field label="Your email" error={errors.email?.message}><Input type="email" autoComplete="username" {...register('email')} /></Field>
        <Field label="Password (at least 8 characters)" error={errors.password?.message}><Input type="password" autoComplete="new-password" {...register('password')} /></Field>
        <Field label="Your PIN (4 or 6 digits)" error={errors.pin?.message}><Input type="password" inputMode="numeric" maxLength={6} autoComplete="new-password" {...register('pin')} /></Field>
        <Field label="PIN again" error={errors.pin2?.message}><Input type="password" inputMode="numeric" maxLength={6} autoComplete="new-password" {...register('pin2')} /></Field>
        {serverError && <p role="alert" className="rounded-[9px] bg-badb px-3 py-2 font-semibold text-bad">{serverError}</p>}
        <div><SubmitButton disabled={isSubmitting}>{isSubmitting ? <><Glasses /> Setting up…</> : 'Set up and sign in'}</SubmitButton></div>
      </form>
    </Panel>
  );
}

// ---------- email and password ----------

const Alert = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="rounded-[9px] bg-badb px-3 py-2 font-semibold text-bad">{children}</p>
);
const linkClass = 'font-semibold text-blue underline underline-offset-2';

function EmailSignIn({ legacy, onLocked }: { legacy: SignInName[]; onLocked: () => void }) {
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [old, setOld] = useState(false);

  if (old) {
    return (
      <>
        <p className="mb-2 mt-4 text-mute">Used a name and PIN before? Sign in that way once, then add your email and password.</p>
        <PinSignIn names={legacy} onLocked={onLocked} />
        <button type="button" className={`mt-5 ${linkClass}`} onClick={() => setOld(false)}>Back to email sign-in</button>
      </>
    );
  }
  return (
    <form
      noValidate
      className="mt-6 grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!email.trim() || !password) return setError('Enter your email and password.');
        setBusy(true);
        setError('');
        const err = await emailLogin(email, password);
        if (err) {
          setError(err);
          setBusy(false);
        }
      }}
    >
      <p className="text-mute max-md:text-center">Sign in with your email and password.</p>
      <Field label="Email"><Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      {error && <Alert>{error}</Alert>}
      <div><SubmitButton disabled={busy}>{busy ? <><Glasses /> Signing in…</> : 'Sign in'}</SubmitButton></div>
      <button
        type="button"
        className={`w-fit ${linkClass}`}
        onClick={async () => {
          if (!email.trim()) return setError('Enter your email first.');
          setError((await forgotPassword(email)) ?? '');
          toast.show('If that email has an account, a reset link is on its way.');
        }}
      >
        Forgot password?
      </button>
      {legacy.length > 0 && (
        <button type="button" className={`w-fit ${linkClass}`} onClick={() => setOld(true)}>No email yet? Sign in with name and PIN</button>
      )}
    </form>
  );
}

// ---------- locked: signed in, PIN needed ----------

type Locked = NonNullable<ReturnType<typeof lockedSession>>;

const signOut = () => logout();

function LockScreen({ session: { info, message } }: { session: Locked }) {
  const body = () => {
    if (!info) {
      return (
        <Panel title="Cannot reach the server">
          <p className="text-mute">{message}</p>
          <div className="mt-4"><Button variant="primary" onClick={() => void retrySession()}>Try again</Button></div>
        </Panel>
      );
    }
    if (info.device !== 'approved') {
      return (
        <Panel title="This device is waiting for approval">
          <p className="text-mute">Contact your software provider and give them this code to approve the device.</p>
          <p className="my-4 text-center font-mono text-3xl font-bold tracking-widest text-navy">{info.code}</p>
          <Button onClick={() => void retrySession()}>Check again</Button>
          <InstallTip />
        </Panel>
      );
    }
    if (info.needsEmail) return <AddEmail name={info.name} />;
    if (!info.hasPin) {
      return (
        <Panel title="No PIN yet">
          <p className="mb-4 text-mute">Contact your software provider to set your PIN, then check again.</p>
          <Button variant="primary" onClick={() => void retrySession()}>Check again</Button>
        </Panel>
      );
    }
    return <UnlockPad name={info.name} length={info.pinLength} />;
  };
  return (
    <Layout shop={info?.shop ?? ''} logo={info?.logo}>
      {body()}
      <div className="mt-6 flex flex-wrap justify-center gap-x-6 gap-y-2">
        <button type="button" className={linkClass} onClick={signOut}>Sign out</button>
      </div>
    </Layout>
  );
}

function UnlockPad({ name, length }: { name: string; length: number }) {
  const [notice, setNotice] = useState('');
  return (
    <>
      <p className="mt-4 text-center text-mute">The app is locked.</p>
      <PinPad
        label={`PIN for ${name}`}
        length={length}
        notice={notice}
        onComplete={async (pin) => {
          try {
            const r = await unlock(pin);
            if (r.ok) return;
            if (r.reason === 'wrong') setNotice(`Wrong PIN. ${r.attemptsLeft} ${r.attemptsLeft === 1 ? 'try' : 'tries'} left.`);
            else if (r.reason === 'locked') setNotice(`Too many wrong PINs. Try again in ${r.minutes || PIN_LOCK_MINUTES} minutes.`);
            else setNotice('This device is waiting for approval.');
          } catch (e) {
            setNotice((e as Error).message);
          }
        }}
      />
    </>
  );
}

function AddEmail({ name }: { name: string }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Panel title={`Add your email, ${name}`}>
      <p className="mb-4 text-mute">From now on you sign in with email and password, and unlock with your PIN.</p>
      <form
        noValidate
        className="grid gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (password.length < 8) return setError('The password needs at least 8 characters.');
          if (password !== again) return setError('The two passwords are different.');
          setBusy(true);
          const err = await linkEmail(email, password);
          if (err) {
            setError(err);
            setBusy(false);
          }
        }}
      >
        <Field label="Email"><Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Field label="Password again"><Input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></Field>
        {error && <Alert>{error}</Alert>}
        <div><SubmitButton disabled={busy}>{busy ? <><Glasses /> Saving…</> : 'Save and continue'}</SubmitButton></div>
      </form>
    </Panel>
  );
}

// ---------- name and PIN pad (demo, and the one-time sign-in for users without an email) ----------

function PinSignIn({ names, onLocked }: { names: SignInName[]; onLocked?: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [who, setWho] = useState(names[0]?.id ?? '');
  const [notice, setNotice] = useState('');
  const selected = names.find((u) => u.id === who) ?? names[0];

  const submit = async (pin: string) => {
    if (!selected) return;
    try {
      const result = await signIn(selected.id, pin);
      if (result.ok) {
        // Live: the screen for adding an email takes over.
        if (!isLive) navigate(firstAllowed(currentRole(getState()))?.path ?? '/login', { replace: true });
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
    } catch (e) {
      setNotice((e as Error).message || 'No connection to the server. Try again.');
    }
  };

  return (
    <>
      <p className="text-mute max-md:text-center">Choose your name and enter your PIN.</p>

      <div role="radiogroup" aria-label="Your name" className="my-5 grid grid-cols-2 gap-2 max-sm:my-4">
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
                setNotice('');
              }}
              className={`flex min-h-[60px] items-center gap-2.5 rounded-xl border p-2.5 text-left font-semibold leading-tight ${
                checked ? 'border-blue bg-blue2 shadow-[inset_0_0_0_1px_#1d4ed8]' : 'border-line bg-white'
              }`}
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-blue2 text-sm font-bold text-blue">{initials(u.name)}</span>
              <span className="min-w-0">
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

      {selected && <PinPad key={selected.id} label={`PIN for ${selected.name}`} length={4} notice={notice} onComplete={submit} />}
    </>
  );
}

function PinPad({ label, length, notice, onComplete }: { label: string; length: number; notice: string; onComplete: (pin: string) => unknown }) {
  const [pin, setValue] = useState('');
  const [busy, setBusy] = useState(false);

  const press = (k: (typeof KEYS)[number]) => {
    if (busy) return;
    if (k === 'Clear') return setValue('');
    if (k === 'Back') return setValue((p) => p.slice(0, -1));
    setValue((p) => (p.length < length ? p + String(k) : p));
  };

  useEffect(() => {
    if (pin.length !== length) return;
    setBusy(true);
    void Promise.resolve(onComplete(pin)).finally(() => {
      setValue('');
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
      <div className="mx-auto w-fit max-sm:w-full max-sm:max-w-[320px]">
        <p className="text-center font-semibold">{label}</p>
        <div className="my-2.5 flex h-6 items-center justify-center gap-3.5" role="img" aria-label={busy ? 'Checking PIN' : `${pin.length} of ${length} digits entered`}>
          {busy ? (
            <Glasses className="size-7 text-blue" />
          ) : (
            Array.from({ length }, (_, i) => (
              <i key={i} className={`size-4 rounded-full border-2 border-blue ${i < pin.length ? 'bg-blue' : ''}`} />
            ))
          )}
        </div>

        {notice && (
          <p role="alert" className="mb-3 rounded-[9px] bg-badb px-3 py-2 font-semibold text-bad">
            {notice}
          </p>
        )}

        <div className="grid w-fit grid-cols-3 gap-2 max-sm:w-full max-sm:gap-2.5" role="group" aria-label="PIN pad">
          {KEYS.map((k) => (
            <button
              key={String(k)}
              type="button"
              disabled={busy}
              onClick={() => press(k)}
              className={`h-[54px] w-[84px] rounded-xl border border-line bg-white font-semibold hover:bg-blue2 active:bg-blue2 max-sm:w-full disabled:opacity-60 ${
                typeof k === 'number' ? 'text-xl max-sm:text-2xl' : 'text-[15px]'
              }`}
            >
              {k}
            </button>
          ))}
        </div>
      </div>
  );
}
