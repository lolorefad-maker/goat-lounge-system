import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Direction } from 'radix-ui';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { Toaster } from 'sonner';
import { AppShell } from './components/shell/AppShell';
import { ApprovalDialog } from './components/ui/feedback';
import { LoginPage } from './features/auth/LoginPage';
import { applyDocumentPrefs, usePrefs } from './i18n';
import { ApiError } from './lib/api';
import { can, useAuth } from './lib/auth';

// Each page is its own file, loaded when it is opened: an old device starts with the floor only.
const loadFloor = () => import('./features/floor/FloorPage');
const CafePage = lazy(() => import('./features/cafe/CafePage').then((m) => ({ default: m.CafePage })));
const ControllersPage = lazy(() => import('./features/controllers/ControllersPage').then((m) => ({ default: m.ControllersPage })));
const DisplayPage = lazy(() => import('./features/display/DisplayPage').then((m) => ({ default: m.DisplayPage })));
const FloorPage = lazy(() => loadFloor().then((m) => ({ default: m.FloorPage })));
const ReportsPage = lazy(() => import('./features/reports/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const ReservationsPage = lazy(() => import('./features/reservations/ReservationsPage').then((m) => ({ default: m.ReservationsPage })));
const SettingsPage = lazy(() => import('./features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const RewardsPage = lazy(() => import('./features/rewards/RewardsPage').then((m) => ({ default: m.RewardsPage })));
const CustomersPage = lazy(() => import('./features/customers/CustomersPage').then((m) => ({ default: m.CustomersPage })));
const StockPage = lazy(() => import('./features/stock/StockPage').then((m) => ({ default: m.StockPage })));
// Someone is signed in, or about to be: the floor comes next.
if (useAuth.getState().user) void loadFloor().catch(() => undefined);
else setTimeout(() => void loadFloor().catch(() => undefined), 1500);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 2_000,
      retry: (count, err) => {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) return false;
        return count < 3;
      },
    },
  },
});

function RequireAuth({ children, allow }: { children: ReactNode; allow?: (role?: import('./lib/auth').Role) => boolean }) {
  const user = useAuth((s) => s.user);
  if (!user) return <Navigate to="/login" replace />;
  if (allow && !allow(user.role)) return <Navigate to="/floor" replace />;
  return <>{children}</>;
}

export function App() {
  const lang = usePrefs((s) => s.lang);
  const theme = usePrefs((s) => s.theme);
  useEffect(() => applyDocumentPrefs(lang, theme), [lang, theme]);

  return (
    <QueryClientProvider client={queryClient}>
      <Direction.Provider dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route
              path="/display/:stationId"
              element={
                <RequireAuth>
                  <Suspense fallback={null}>
                    <DisplayPage />
                  </Suspense>
                </RequireAuth>
              }
            />
            <Route
              element={
                <RequireAuth>
                  <AppShell />
                </RequireAuth>
              }
            >
              <Route index element={<Navigate to="/floor" replace />} />
              <Route path="/floor" element={<FloorPage />} />
              <Route path="/controllers" element={<ControllersPage />} />
              <Route
                path="/reservations"
                element={
                  <RequireAuth allow={can.reservations}>
                    <ReservationsPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/reports"
                element={
                  <RequireAuth allow={can.reports}>
                    <ReportsPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/cafe"
                element={
                  <RequireAuth allow={can.checkout}>
                    <CafePage />
                  </RequireAuth>
                }
              />
              <Route
                path="/customers"
                element={
                  <RequireAuth allow={can.checkout}>
                    <CustomersPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/rewards"
                element={
                  <RequireAuth allow={can.checkout}>
                    <RewardsPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/stock"
                element={
                  <RequireAuth allow={can.stock}>
                    <StockPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/settings/*"
                element={
                  <RequireAuth allow={can.settings}>
                    <SettingsPage />
                  </RequireAuth>
                }
              />
            </Route>
            <Route path="*" element={<Navigate to="/floor" replace />} />
          </Routes>
        </BrowserRouter>
        <Toaster
          // Inline-start: the device sheet docks at inline-end, toasts must never cover its buttons.
          position={lang === 'ar' ? 'bottom-right' : 'bottom-left'}
          dir={lang === 'ar' ? 'rtl' : 'ltr'}
          theme={theme}
          richColors
          closeButton
          toastOptions={{ style: { fontFamily: 'var(--font-sans)' } }}
        />
        <ApprovalDialog />
      </Direction.Provider>
    </QueryClientProvider>
  );
}
