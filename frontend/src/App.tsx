import { Suspense, lazy, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { useAuth } from "./hooks/useAuth";
import AppLayout from "./layouts/AppLayout";

const AssetDetailPage = lazy(() => import("./pages/AssetDetailPage"));
const AssetsPage = lazy(() => import("./pages/AssetsPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const LoginPage = lazy(() => import("./pages/LoginPage"));
const NetworkPage = lazy(() => import("./pages/NetworkPage"));
const ReportsPage = lazy(() => import("./pages/ReportsPage"));
const RisksPage = lazy(() => import("./pages/RisksPage"));
const SensorsPage = lazy(() => import("./pages/SensorsPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));

function PageLoader() {
  return (
    <div className="flex min-h-[45vh] items-center justify-center">
      <div className="flex items-center gap-2.5 rounded-md border border-zinc-200 bg-white px-4 py-2.5 text-xs font-medium text-zinc-600 dark:border-white/[0.08] dark:bg-[#111113] dark:text-zinc-300">
        <span className="h-2 w-2 animate-pulse rounded-full bg-blue-500" />
        <span className="font-mono tracking-wide uppercase">FactoryGuard OT · Loading…</span>
      </div>
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  if (status === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 text-xs font-medium text-zinc-500 dark:bg-[#09090B] dark:text-zinc-400">
        Oturum doğrulanıyor…
      </div>
    );
  }
  if (status === "anonymous") return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            element={
              <RequireAuth>
                <AppLayout />
              </RequireAuth>
            }
          >
            <Route index element={<DashboardPage />} />
            <Route path="assets" element={<AssetsPage />} />
            <Route path="assets/:id" element={<AssetDetailPage />} />
            <Route path="network" element={<NetworkPage />} />
            <Route path="risks" element={<RisksPage />} />
            <Route path="sensors" element={<SensorsPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
