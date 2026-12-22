// PIN sign-in (PDF p.3): pick a name, enter a 4-digit PIN. Five wrong PINs lock the name for 15 minutes.
// Also shows the device gate: a shop device must be approved once by an admin.

import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { Button } from '../components/ui/primitives';
import { initials } from '../lib/format';
import { firstAllowed } from '../lib/permissions';
import { approveThisDeviceDemo, currentDevice, currentUser, login, useDb } from '../data/store';
import { PIN_LOCK_MINUTES } from '../data/store';
import { useToast } from '../components/ui/forms';

const KEYS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 'Clear', 0, 'Back'] as const;

export function LoginPage() {
  const s = useDb();
  const navigate = useNavigate();
  const toast = useToast();
  const activeUsers = s.users.filter((u) => u.active);
  const [who, setWho] = useState(activeUsers[0]?.id ?? '');
  const [pin, setPin] = useState('');
  const [notice, setNotice] = useState('');
  const device = currentDevice(s);
  const selected = s.users.find((u) => u.id === who) ?? activeUsers[0];

  const press = (k: (typeof KEYS)[number]) => {
    if (k === 'Clear') return setPin('');
    if (k === 'Back') return setPin((p) => p.slice(0, -1));
    setPin((p) => (p.length < 4 ? p + String(k) : p));
  };

  useEffect(() => {
    if (pin.length !== 4 || !selected) return;
    const result = login(selected.id, pin);
    setPin('');
    if (result.ok) {
      const role = s.roles.find((r) => r.id === selected.role);
      const landing = firstAllowed(role)?.path ?? '/login';
      navigate(landing, { replace: true });
      return;
    }
    if (result.reason === 'wrong') {
      setNotice(`Wrong PIN. ${result.attemptsLeft} ${result.attemptsLeft === 1 ? 'try' : 'tries'} left before the name is locked.`);
      toast.show('Wrong PIN. Try again.');
    } else if (result.reason === 'locked') {
      setNotice(`Too many wrong PINs. ${selected.name} is locked for ${result.minutes || PIN_LOCK_MINUTES} minutes.`);
    } else {
      setNotice('This device is waiting for approval.');
    }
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

  if (currentUser(s)) return <Navigate to="/dashboard" replace />;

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
        <h1 className="mb-1.5 text-[34px]">{s.company.name}</h1>
        {!device?.approved ? (
          <div className="mt-6 rounded-2xl border border-line bg-wash p-5">
            <h2 className="mb-2">This device is waiting for approval</h2>
            <p className="text-mute">
              Ask an admin to approve this device in Settings, then sign in. Each shop computer or phone is approved once.
            </p>
            <div className="mt-4 rounded-[9px] border border-dashed border-[#c3cfe4] bg-white p-3 text-sm text-mute">
              Demo only: the button below approves this browser so you can try the app. In the real system the server
              checks the device.
            </div>
            <div className="mt-4">
              <Button variant="primary" onClick={() => approveThisDeviceDemo()}>
                Approve this device (demo)
              </Button>
            </div>
          </div>
        ) : (
          <>
            <p className="text-mute">Choose your name and enter your PIN.</p>

            <div role="radiogroup" aria-label="Your name" className="my-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {activeUsers.map((u) => {
                const role = s.roles.find((r) => r.id === u.role);
                const locked = !!u.lockedUntil && u.lockedUntil > Date.now();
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
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-blue2 text-sm font-bold text-blue">
                      {initials(u.name)}
                    </span>
                    <span>
                      {u.name}
                      <small className="block text-[13px] font-normal text-mute">
                        {role?.name}
                        {locked ? ' · locked' : ''}
                      </small>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mx-auto w-fit">
            {selected && <p className="text-center font-semibold">PIN for {selected.name}</p>}
            <div className="my-3.5 flex justify-center gap-3.5" role="img" aria-label={`${pin.length} of 4 digits entered`}>
              {[0, 1, 2, 3].map((i) => (
                <i key={i} className={`size-4 rounded-full border-2 border-blue ${i < pin.length ? 'bg-blue' : ''}`} />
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
                  onClick={() => press(k)}
                  className={`h-[54px] w-[84px] rounded-xl border border-line bg-white font-semibold hover:bg-blue2 ${
                    typeof k === 'number' ? 'text-xl' : 'text-[15px]'
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>
            </div>

            <p className="mt-6 text-[13px] text-mute">
              Demo with sample people. The PIN is 1234 for everyone. Sign in with different names to see how roles change the
              menu. Five wrong PINs lock a name for 15 minutes.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
