// App frame: navy side menu on desktop, a slide-in drawer on phones and tablets (reference: responsive shell).

import { InstallApp } from '../InstallApp';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { Icon } from '../ui/Icon';
import { initials } from '../../lib/format';
import { MODULES, hasAccess } from '../../lib/permissions';
import { currentRole, currentUser, isLive, lockApp, logout, useDb } from '../../data/store';
import { dueList } from '../../lib/domain';
import type { DbState } from '../../types';

function Brand({ s }: { s: DbState }) {
  return (
    <div className="flex items-center gap-2.5 px-2 pb-4.5 text-base leading-tight font-bold text-white">
      {s.company.logo ? (
        <img src={s.company.logo} alt="" className="size-[38px] shrink-0 rounded-[10px] bg-white object-contain" />
      ) : (
        <span className="grid size-[38px] shrink-0 place-items-center rounded-[10px] bg-white text-blue">
          <Icon name="lens" />
        </span>
      )}
      <span className="min-w-0 break-words">{s.company.name}</span>
    </div>
  );
}

function Nav({ s, onNavigate }: { s: DbState; onNavigate?: () => void }) {
  const role = currentRole(s);
  const badges: Record<string, number> = {
    whatsapp: dueList(s).length,
    orders: s.orders.filter((o) => o.status === 'Ready').length,
  };
  return (
    <nav aria-label="Main" className="grid gap-0.5">
      {MODULES.filter((m) => hasAccess(role, m.key, 1)).map((m) => (
        <NavLink
          key={m.key}
          to={m.path}
          onClick={onNavigate}
          className={({ isActive }) =>
            `flex min-h-11 items-center gap-3 rounded-[9px] px-3 font-medium ${
              isActive ? 'bg-white font-bold text-navy' : 'text-[#c9d6f2] hover:bg-navy2 hover:text-white'
            }`
          }
        >
          <Icon name={m.icon} />
          <span className="flex-1">{m.label}</span>
          {badges[m.key] ? (
            <b className="rounded-full bg-blue px-2 text-[13px] font-bold text-white">{badges[m.key]}</b>
          ) : null}
        </NavLink>
      ))}
    </nav>
  );
}

function UserFooter({ s }: { s: DbState }) {
  const user = currentUser(s);
  const role = currentRole(s);
  const navigate = useNavigate();
  if (!user) return null;
  const action = "grid size-11 shrink-0 place-items-center rounded-[9px] text-[#c9d6f2] hover:bg-navy2";
  return (
    <div className="mt-auto pt-4">
      <InstallApp variant="menu" />
      {isLive && (
        <div className="mb-1 flex justify-end">
          <button type="button" aria-label="Lock the app" title="Lock the app" onClick={lockApp} className={action}>
            <Icon name="lock" />
          </button>
        </div>
      )}
    <div className="flex items-center gap-2.5 px-2 text-white">
      <div className="grid size-9 shrink-0 place-items-center rounded-full bg-blue2 text-sm font-bold text-blue">
        {initials(user.name)}
      </div>
      <div className="min-w-0 flex-1">
        <div className="font-semibold leading-tight">{user.name}</div>
        <span className="block text-[13px] text-[#a9bbe2]">{role?.name}</span>
      </div>
      <button
        type="button"
        aria-label="Sign out"
        title="Sign out"
        onClick={() => {
          logout();
          navigate('/login', { replace: true });
        }}
        className="grid size-11 place-items-center rounded-[9px] text-[#c9d6f2] hover:bg-navy2"
      >
        <Icon name="out" />
      </button>
    </div>
    </div>
  );
}

export function AppShell() {
  const s = useDb();
  const [open, setOpen] = useState(false);
  const location = useLocation();

  useEffect(() => setOpen(false), [location.pathname]);

  return (
    <div className="grid min-h-full md:grid-cols-[212px_minmax(0,1fr)]">
      {/* Desktop side menu */}
      <aside className="sticky top-0 hidden h-dvh flex-col overflow-y-auto bg-navy px-3 py-4.5 text-[#c9d6f2] md:flex">
        <Brand s={s} />
        <Nav s={s} />
        <UserFooter s={s} />
      </aside>

      {/* Phone and tablet drawer */}
      {open && <button type="button" aria-label="Close menu" className="fixed inset-0 z-20 bg-[#0a1d4799] md:hidden" onClick={() => setOpen(false)} />}
      <aside
        id="mobile-menu"
        className={`fixed inset-y-0 left-0 z-30 flex w-[250px] flex-col overflow-y-auto bg-navy px-3 py-4.5 text-[#c9d6f2] transition-transform duration-200 md:hidden ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-hidden={!open}
      >
        <Brand s={s} />
        <Nav s={s} onNavigate={() => setOpen(false)} />
        <UserFooter s={s} />
      </aside>

      <div className="min-w-0">
        <div className="sticky top-0 z-10 flex items-center gap-2.5 bg-navy px-3 pt-[max(0.375rem,env(safe-area-inset-top))] pb-1.5 font-bold text-white md:hidden">
          <button
            type="button"
            aria-label="Open menu"
            aria-expanded={open}
            aria-controls="mobile-menu"
            onClick={() => setOpen(true)}
            className="grid size-11 place-items-center"
          >
            <Icon name="menu" />
          </button>
          <span className="truncate">{s.company.name}</span>
        </div>
        <main className="mx-auto max-w-[1440px] px-4 pt-6 pb-16 sm:px-6 lg:px-9">
          <Outlet />
          <p className="mt-7 text-[13px] text-mute">
            {isLive
              ? `${s.company.name || 'Shop'} · Saved on the server and shared by every approved device.`
              : 'Demo with sample customers and figures. Changes stay in this browser only.'}
          </p>
        </main>
      </div>
    </div>
  );
}
