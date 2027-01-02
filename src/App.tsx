// Routes and access guards. The menu and the guards use the same permission rule (hasAccess).
// Screens load on first visit so the first page the shop opens stays small.

import { lazy, Suspense, useEffect, type ComponentType, type ReactNode } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router';
import { AppShell } from './components/layout/AppShell';
import { ToastProvider, useToast } from './components/ui/forms';
import { Loading } from './components/ui/Glasses';
import { loadTrendChart } from './components/charts/Charts';
import { Button } from './components/ui/primitives';
import { useAccess } from './hooks/useAccess';
import { currentUser, onDataError, preloadPdfs, sessionStatus, useDb } from './data/store';
import { firstAllowed } from './lib/permissions';
import { MODULE_FEATURE, featureOn } from './lib/plan';
import { PlanLocked } from './components/PlanNotice';
import type { Level, ModuleKey } from './types';

const screenLoaders: (() => Promise<unknown>)[] = [];

/** Lazy-load one named export of a module. */
function screen<T extends object>(load: () => Promise<T>, name: keyof T) {
  screenLoaders.push(load);
  return lazy(async () => ({ default: (await load())[name] as ComponentType }));
}

const LoginPage = screen(() => import('./pages/LoginPage'), 'LoginPage');
const DashboardPage = screen(() => import('./pages/DashboardPage'), 'DashboardPage');
const CustomersPage = screen(() => import('./pages/customers/CustomersPage'), 'CustomersPage');
const CustomerProfile = screen(() => import('./pages/customers/CustomerProfile'), 'CustomerProfile');
const ImportPage = screen(() => import('./pages/customers/ImportPage'), 'ImportPage');
const AppointmentsPage = screen(() => import('./pages/appointments/AppointmentsPage'), 'AppointmentsPage');
const BillingPage = screen(() => import('./pages/billing/BillingPage'), 'BillingPage');
const InvoicesPage = screen(() => import('./pages/invoices/InvoicesPage'), 'InvoicesPage');
const LensOrdersPage = screen(() => import('./pages/orders/LensOrdersPage'), 'LensOrdersPage');
const InventoryPage = screen(() => import('./pages/inventory/InventoryPage'), 'InventoryPage');
const ItemImportPage = screen(() => import('./pages/inventory/ItemImportPage'), 'ItemImportPage');
const ExpensesPage = screen(() => import('./pages/expenses/ExpensesPage'), 'ExpensesPage');
const WhatsAppPage = screen(() => import('./pages/whatsapp/WhatsAppPage'), 'WhatsAppPage');
const ReportsPage = screen(() => import('./pages/reports/ReportsPage'), 'ReportsPage');
const SettingsPage = screen(() => import('./pages/settings/SettingsPage'), 'SettingsPage');

/**
 * Fetches the other screens one by one while the browser is idle (for example while the PIN is being
 * typed), so opening them later does not wait. Skipped when the device asks to save data.
 */
export function preloadScreens(): void {
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const queue = [...screenLoaders, preloadPdfs, loadTrendChart];
  const next = () => {
    const load = queue.shift();
    // A failed fetch is not reported here: the screen is fetched again when it is opened.
    if (load) void load().catch(() => undefined).then(whenIdle);
  };
  const whenIdle = () => {
    if ('requestIdleCallback' in window) window.requestIdleCallback(next, { timeout: 2000 });
    else setTimeout(next, 100);
  };
  whenIdle();
}

/** Signed-in users only. Everyone else is sent to the PIN screen. */
function SignedIn({ children }: { children: ReactNode }) {
  const s = useDb();
  const location = useLocation();
  // Live mode: wait while Firebase restores the session after a reload, or loads the user's data.
  if (sessionStatus() !== 'ready') return <Loading className="min-h-dvh" />;
  if (!currentUser(s)) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}

/** Shows a screen only when the role reaches `level` on `module`. */
function Guard({ module, level = 1, children }: { module: ModuleKey; level?: Level; children: ReactNode }) {
  const { s, can } = useAccess();
  if (!can(module, level)) {
    const role = s.roles.find((r) => r.id === currentUser(s)?.role);
    const first = firstAllowed(role);
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="mb-2">You don't have access to this screen</h1>
        <p className="mb-5 text-mute">Contact your software provider to change your access.</p>
        {first && (
          <Link to={first.path}>
            <Button variant="primary">Go to {first.label}</Button>
          </Link>
        )}
      </div>
    );
  }
  // Not in the shop's Optimize CRM plan: the screen stays in the menu but shows how to upgrade.
  const feature = MODULE_FEATURE[module];
  if (feature && !featureOn(s.plan, feature)) return <PlanLocked s={s} feature={feature} />;
  return <>{children}</>;
}

function NotFound() {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <h1 className="mb-2">Page not found</h1>
      <p className="mb-5 text-mute">The link may be old, or the page was moved.</p>
      <Link to="/dashboard">
        <Button variant="primary">Back to dashboard</Button>
      </Link>
    </div>
  );
}

/** Shows server errors that arrive after an action already returned (live mode). */
function DataErrors() {
  const toast = useToast();
  useEffect(() => onDataError((msg) => toast.show(msg)), [toast]);
  return null;
}

export function App() {
  return (
    <ToastProvider>
      <DataErrors />
      <BrowserRouter>
        <Suspense fallback={<Loading className="min-h-dvh" />}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route
              element={
                <SignedIn>
                  <AppShell />
                </SignedIn>
              }
            >
              <Route index element={<Navigate to="/dashboard" replace />} />
              <Route path="/dashboard" element={<Guard module="dashboard"><DashboardPage /></Guard>} />
              <Route path="/customers" element={<Guard module="customers"><CustomersPage /></Guard>} />
              <Route path="/customers/import" element={<Guard module="customers" level={2}><ImportPage /></Guard>} />
              <Route path="/customers/:id" element={<Guard module="customers"><CustomerProfile /></Guard>} />
              <Route path="/appointments" element={<Guard module="appointments"><AppointmentsPage /></Guard>} />
              <Route path="/billing" element={<Guard module="billing"><BillingPage /></Guard>} />
              <Route path="/invoices" element={<Guard module="invoices"><InvoicesPage /></Guard>} />
              <Route path="/lens-orders" element={<Guard module="orders"><LensOrdersPage /></Guard>} />
              <Route path="/inventory" element={<Guard module="inventory"><InventoryPage /></Guard>} />
              <Route path="/inventory/import" element={<Guard module="inventory" level={2}><ItemImportPage /></Guard>} />
              <Route path="/expenses" element={<Guard module="expenses"><ExpensesPage /></Guard>} />
              <Route path="/whatsapp" element={<Guard module="whatsapp"><WhatsAppPage /></Guard>} />
              <Route path="/reports" element={<Guard module="reports"><ReportsPage /></Guard>} />
              <Route path="/settings" element={<Guard module="setup"><SettingsPage /></Guard>} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ToastProvider>
  );
}
