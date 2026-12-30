// App frame: navy side menu on desktop. Phones get a title bar, a bottom tab bar for the main screens
// and a "More" sheet with everything else.

import { InstallApp } from '../InstallApp';
import { MachineWatch } from '../CardMachine';
import { Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { Icon, type IconName } from '../ui/Icon';
import { Modal } from '../ui/forms';
import { Loading } from '../ui/Glasses';
import { initials } from '../../lib/format';
import { MODULES, hasAccess, type ModuleDef } from '../../lib/permissions';
import { currentRole, currentUser, isLive, lockApp, logout, useDb } from '../../data/store';
import { dueList } from '../../lib/domain';
import type { DbState, ModuleKey } from '../../types';
import { moduleOn } from '../../lib/plan';
import { PlanBanner, PlanTag } from '../PlanNotice';

function Logo({ s, className }: { s: DbState; className: string }) {
  return s.company.logo ? (
    <img src={s.company.logo} alt="" className={`shrink-0 rounded-[10px] bg-white object-contain ${className}`} />
  ) : (
    <span className={`grid shrink-0 place-items-center rounded-[10px] bg-white text-blue ${className}`}>
      <Icon name="lens" />
    </span>
  );
}

function Brand({ s }: { s: DbState }) {
  return (
    <div className="flex items-center gap-2.5 px-2 pb-4.5 text-base leading-tight font-bold text-white">
      <Logo s={s} className="size-[38px]" />
      <span className="min-w-0 break-words">{s.company.name}</span>
    </div>
  );
}

const menuOf = (s: DbState) => MODULES.filter((m) => hasAccess(currentRole(s), m.key, 1));

const badgesOf = (s: DbState): Partial<Record<ModuleKey, number>> => ({
  whatsapp: dueList(s).length,
  orders: s.orders.filter((o) => o.status === 'Ready').length,
});

function Nav({ s }: { s: DbState }) {
  const badges = badgesOf(s);
  return (
    <nav aria-label="Main" className="grid gap-0.5">
      {menuOf(s).map((m) => (
        <NavLink
          key={m.key}
          to={m.path}
          className={({ isActive }) =>
            `flex min-h-11 items-center gap-3 rounded-[9px] px-3 font-medium ${
              isActive ? 'bg-white font-bold text-navy' : 'text-[#c9d6f2] hover:bg-navy2 hover:text-white'
            }`
          }
        >
          <Icon name={m.icon} />
          <span className="flex-1">{m.label}</span>
          {!moduleOn(s.plan, m.key) && <PlanTag />}
          {badges[m.key] ? (
            <b className="rounded-full bg-blue px-2 text-[13px] font-bold text-white">{badges[m.key]}</b>
          ) : null}
        </NavLink>
      ))}
    </nav>
  );
}

function useSignOut() {
  const navigate = useNavigate();
  return () => {
    logout();
    navigate('/login', { replace: true });
  };
}

function UserFooter({ s }: { s: DbState }) {
  const user = currentUser(s);
  const role = currentRole(s);
  const signOut = useSignOut();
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
        <button type="button" aria-label="Sign out" title="Sign out" onClick={signOut} className={action}>
          <Icon name="out" />
        </button>
      </div>
    </div>
  );
}

// ---------- phones ----------

/** Screens people open most, best first. The first four the role may open become tabs. */
const TAB_ORDER: ModuleKey[] = ['dashboard', 'customers', 'billing', 'invoices', 'appointments', 'orders', 'inventory', 'expenses', 'reports', 'whatsapp'];
const SHORT_LABEL: Partial<Record<ModuleKey, string>> = { dashboard: 'Home', appointments: 'Visits', orders: 'Orders', inventory: 'Stock' };

function TopBar({ s, current, onAccount }: { s: DbState; current?: ModuleDef; onAccount: () => void }) {
  const { pathname } = useLocation();
  const user = currentUser(s);
  // A screen inside a module, e.g. one customer: offer the way back.
  const inner = !!current && pathname !== current.path;
  const home = !current || current.key === 'dashboard';
  return (
    <header className="sticky top-0 z-10 bg-navy px-4 pt-[env(safe-area-inset-top)] text-white md:hidden">
      <div className="flex h-14 items-center gap-2.5">
        {inner ? (
          <Link to={current.path} aria-label={`Back to ${current.label.toLowerCase()}`} className="-ml-3 grid size-11 place-items-center">
            <Icon name="back" className="size-6" />
          </Link>
        ) : (
          home && <Logo s={s} className="size-8" />
        )}
        <span className="min-w-0 flex-1 truncate text-lg font-bold tracking-tight">{home ? s.company.name : current.label}</span>
        {user && (
          <button type="button" onClick={onAccount} aria-label="Account and all screens" className="-mr-1.5 grid size-11 place-items-center">
            <span className="grid size-8 place-items-center rounded-full bg-navy2 text-[13px] font-bold ring-1 ring-white/25">{initials(user.name)}</span>
          </button>
        )}
      </div>
    </header>
  );
}

function TabBar({ s, tabs, current, moreOpen, onMore }: {
  s: DbState;
  tabs: ModuleDef[];
  current?: ModuleDef;
  moreOpen: boolean;
  onMore: () => void;
}) {
  const badges = badgesOf(s);
  const inMore = menuOf(s).filter((m) => !tabs.includes(m));
  const waiting = inMore.some((m) => badges[m.key]);
  const inTabs = !!current && tabs.includes(current);
  const cell = (on: boolean) => `relative flex h-15 min-w-0 flex-col items-center justify-center gap-0.5 text-xs ${on ? 'font-bold text-blue' : 'font-medium text-mute'}`;
  const face = (icon: IconName, label: string, on: boolean, dot: boolean) => (
    <>
      <span className={`relative grid h-7 w-14 place-items-center rounded-full transition-colors ${on ? 'bg-blue2' : ''}`}>
        <Icon name={icon} className="size-[22px]" />
        {dot && <span className="absolute top-0.5 right-3 size-2 rounded-full bg-[#d92d20] ring-2 ring-white" />}
      </span>
      <span className="max-w-full truncate">{label}</span>
    </>
  );
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
      <div className="grid auto-cols-fr grid-flow-col px-1">
        {tabs.map((m) => (
          <Link key={m.key} to={m.path} aria-current={current === m ? 'page' : undefined} className={cell(current === m)}>
            {face(m.icon, SHORT_LABEL[m.key] ?? m.label, current === m, !!badges[m.key])}
          </Link>
        ))}
        <button type="button" onClick={onMore} aria-haspopup="dialog" aria-expanded={moreOpen} className={cell(!inTabs)}>
          {face('menu', 'More', !inTabs, waiting)}
        </button>
      </div>
    </nav>
  );
}

function MoreSheet({ s, open, onClose, current }: { s: DbState; open: boolean; onClose: () => void; current?: ModuleDef }) {
  const user = currentUser(s);
  const badges = badgesOf(s);
  const signOut = useSignOut();
  const row = 'flex min-h-12 w-full items-center gap-3 px-4 text-left font-semibold';
  return (
    <Modal open={open} onClose={onClose} title="All screens">
      <nav aria-label="All screens" className="grid grid-cols-3 gap-2.5">
        {menuOf(s).map((m) => (
          <Link
            key={m.key}
            to={m.path}
            onClick={onClose}
            aria-current={current === m ? 'page' : undefined}
            className={`relative flex min-h-[84px] flex-col items-center justify-center gap-2 rounded-xl border px-1 text-center text-[13px] leading-tight font-semibold ${
              current === m ? 'border-blue bg-blue2 text-blue' : 'border-line bg-white'
            }`}
          >
            <Icon name={m.icon} className="size-6 text-blue" />
            {m.label}
            {badges[m.key] ? (
              <b className="absolute top-2 right-2 min-w-5 rounded-full bg-blue px-1.5 text-center text-xs leading-5 text-white">{badges[m.key]}</b>
            ) : null}
          </Link>
        ))}
      </nav>
      {user && (
        <div className="mt-4 divide-y divide-line2 overflow-hidden rounded-xl border border-line">
          <div className="flex items-center gap-3 px-4 py-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-blue2 text-sm font-bold text-blue">{initials(user.name)}</span>
            <span className="min-w-0">
              <b className="block truncate leading-tight">{user.name}</b>
              <span className="text-[13px] text-mute">{currentRole(s)?.name}</span>
            </span>
          </div>
          {isLive && (
            <button type="button" className={row} onClick={() => { onClose(); lockApp(); }}>
              <Icon name="lock" className="text-mute" /> Lock the app
            </button>
          )}
          <button type="button" className={`${row} text-bad`} onClick={signOut}>
            <Icon name="out" /> Sign out
          </button>
        </div>
      )}
      <InstallApp variant="sheet" />
    </Modal>
  );
}

export function AppShell() {
  const s = useDb();
  const [more, setMore] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {
    setMore(false);
    window.scrollTo(0, 0);
  }, [pathname]);

  const menu = menuOf(s);
  const current = menu.find((m) => pathname === m.path || pathname.startsWith(`${m.path}/`));
  const tabs = TAB_ORDER.map((k) => menu.find((m) => m.key === k)).filter((m) => m !== undefined).slice(0, 4);

  return (
    <div className="grid min-h-full max-md:grid-rows-[auto_1fr] md:grid-cols-[212px_minmax(0,1fr)]">
      {/* Desktop side menu */}
      <aside className="sticky top-0 hidden h-dvh flex-col overflow-y-auto bg-navy px-3 py-4.5 text-[#c9d6f2] md:flex">
        <Brand s={s} />
        <Nav s={s} />
        <UserFooter s={s} />
      </aside>

      <TopBar s={s} current={current} onAccount={() => setMore(true)} />

      <div className="min-w-0">
        <main className="mx-auto max-w-[1440px] px-4 pt-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:px-6 md:pt-6 md:pb-16 lg:px-9">
          <PlanBanner s={s} />
          {isLive && (hasAccess(currentRole(s), 'billing', 2) || hasAccess(currentRole(s), 'invoices', 2)) && <MachineWatch />}
          {/* The menu stays in place while a screen loads. */}
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
          <p className="mt-7 text-[13px] text-mute max-md:text-center max-md:text-xs">
            {isLive
              ? `${s.company.name || 'Shop'} · Saved on the server and shared by every approved device.`
              : 'Demo with sample customers and figures. Changes stay in this browser only.'}
          </p>
        </main>
      </div>

      <TabBar s={s} tabs={tabs} current={current} moreOpen={more} onMore={() => setMore(true)} />
      <MoreSheet s={s} open={more} onClose={() => setMore(false)} current={current} />
    </div>
  );
}
