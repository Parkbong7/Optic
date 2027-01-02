// Optimize CRM admin panel: Google sign-in for Optimize admins only, then the shops, plans and payments.

import { useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Navigate, Route, Routes } from 'react-router';
import { onIdTokenChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, errorText, google } from './firebase';
import { claimAdmin } from './lib/data';
import { Button } from './components/ui';
import { Loading } from './components/Glasses';
import { HomePage } from './pages/HomePage';
import { ShopsPage } from './pages/ShopsPage';
import { ShopPage } from './pages/ShopPage';
import { NewShopPage } from './pages/NewShopPage';
import { PlansPage } from './pages/PlansPage';
import { WalletPage } from './pages/WalletPage';
import { TemplatesPage } from './pages/TemplatesPage';

type Session = { state: 'loading' } | { state: 'out'; error?: string } | { state: 'in'; user: User };

function useSession(): Session {
  const [s, set] = useState<Session>({ state: 'loading' });
  useEffect(
    () =>
      onIdTokenChanged(auth, async (user) => {
        if (!user) return set((prev) => ({ state: 'out', ...(prev.state === 'out' && prev.error ? { error: prev.error } : {}) }));
        const token = await user.getIdTokenResult();
        if (token.claims.admin === true) return set({ state: 'in', user });
        try {
          // First sign-in of an allowed account: the function adds the admin claim, then the token is refreshed.
          await claimAdmin({});
          await user.getIdToken(true);
        } catch (e) {
          await signOut(auth);
          set({ state: 'out', error: errorText(e) });
        }
      }),
    [],
  );
  return s;
}

function Login({ error }: { error?: string | undefined }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(error ?? '');
  return (
    <div className="grid min-h-full place-items-center bg-navy p-6">
      <div className="w-full max-w-sm rounded-2xl bg-white p-7 text-center">
        <img src="/icon.png" alt="" className="mx-auto mb-3 size-16 rounded-2xl" />
        <h1 className="mb-1">Optimize CRM admin</h1>
        <p className="mb-6 text-mute">Shops, plans and payments. For Optimize staff only.</p>
        <Button
          variant="primary"
          className="w-full"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setErr('');
            try {
              await signInWithPopup(auth, google);
            } catch (e) {
              setErr(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Signing in…' : 'Sign in with Google'}
        </Button>
        {(err || error) && <p className="mt-4 text-sm text-bad">{err || error}</p>}
      </div>
    </div>
  );
}

const NAV = [
  { to: '/', label: 'Home', end: true },
  { to: '/shops', label: 'Shops', end: false },
  { to: '/money', label: 'WhatsApp money', end: false },
  { to: '/templates', label: 'WhatsApp templates', end: false },
  { to: '/new', label: 'New shop', end: false },
  { to: '/plans', label: 'Plans', end: false },
];

function Shell({ user }: { user: User }) {
  return (
    <div className="grid min-h-full md:grid-cols-[220px_minmax(0,1fr)]">
      <aside className="flex flex-col bg-navy px-3 py-4.5 text-[#c9d6f2] md:sticky md:top-0 md:h-dvh">
        <div className="flex items-center gap-2.5 px-2 pb-5 font-bold text-white">
          <img src="/icon.png" alt="" className="size-9 rounded-[10px]" />
          <span className="leading-tight">
            Optimize CRM
            <span className="block text-[13px] font-medium text-[#c9d6f2]">Admin</span>
          </span>
        </div>
        <nav aria-label="Main" className="flex gap-1 max-md:overflow-x-auto md:grid">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                `rounded-[9px] px-3 py-2.5 font-medium whitespace-nowrap ${isActive ? 'bg-white font-bold text-navy' : 'hover:bg-navy2 hover:text-white'}`
              }
            >
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto hidden border-t border-white/15 px-2 pt-4 text-[13px] md:block">
          <div className="truncate text-white">{user.email}</div>
          <button type="button" className="mt-1 underline" onClick={() => signOut(auth)}>
            Sign out
          </button>
        </div>
      </aside>
      <main className="min-w-0 px-4 py-6 sm:px-8">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/shops" element={<ShopsPage />} />
          <Route path="/shops/:id" element={<ShopPage />} />
          <Route path="/money" element={<WalletPage />} />
          <Route path="/templates" element={<TemplatesPage />} />
          <Route path="/new" element={<NewShopPage />} />
          <Route path="/plans" element={<PlansPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}

export function App() {
  const s = useSession();
  if (s.state === 'loading') return <Loading className="min-h-dvh" />;
  if (s.state === 'out') return <Login error={s.error} />;
  return (
    <BrowserRouter>
      <Shell user={s.user} />
    </BrowserRouter>
  );
}
