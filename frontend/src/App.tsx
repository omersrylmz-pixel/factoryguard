import { Suspense, lazy, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { LoadingSkeleton } from "./components/foundation";
import { useAuth } from "./hooks/useAuth";
import { useLang } from "./i18n";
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
  const { t } = useLang();
  return (
    <div className="flex min-h-[45vh] items-center justify-center">
      <div className="w-64"><LoadingSkeleton label={t("Yükleniyor…", "Loading…")} /></div>
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const { t } = useLang();
  if (status === "loading") {
    return (
      <div className="grid min-h-dvh place-items-center bg-fg-bg">
        <div className="w-64"><LoadingSkeleton label={t("Oturum doğrulanıyor…", "Checking session…")} /></div>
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
