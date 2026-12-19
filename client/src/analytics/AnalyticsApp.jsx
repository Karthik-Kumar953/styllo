import { lazy, Suspense } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import AppShell from "../platform/AppShell.jsx";
import RequireRole from "../platform/RequireRole.jsx";
import { Skeleton } from "../platform/ui/index.jsx";
import { useAuth } from "../platform/auth.jsx";

const MerchantDashboard = lazy(() => import("./MerchantDashboard.jsx"));
const PlatformDashboard = lazy(() => import("./PlatformDashboard.jsx"));

export const ANALYTICS_BASE = "/analytics";
const MERCHANT_ROLES = ["merchant_owner", "merchant_staff"];

const TABS = [
  { to: "merchant", label: "My business" },
  { to: "platform", label: "Platform (admin)" },
];

function Fallback() {
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">Loading…</span>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

function TabNav() {
  return (
    <nav aria-label="Analytics sections" className="mb-6 print:hidden">
      <ul className="flex gap-1 border-b border-white/[0.06] pb-2">
        {TABS.map((t) => (
          <li key={t.to}>
            <NavLink
              to={`${ANALYTICS_BASE}/${t.to}`}
              className={({ isActive }) =>
                `flex min-h-11 items-center rounded-xl px-3.5 text-sm font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300 ${
                  isActive ? "bg-primary-600/25 text-white ring-1 ring-primary-400/40" : "text-zinc-400 hover:bg-white/[0.05] hover:text-white"
                }`
              }
            >
              {t.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Landing() {
  const { role, loading } = useAuth();
  if (loading) return <Fallback />;
  // Merchants land on their own numbers; everyone else on the admin view (token gated).
  return <Navigate to={`${ANALYTICS_BASE}/${MERCHANT_ROLES.includes(role) ? "merchant" : "platform"}`} replace />;
}

/**
 * Analytics (M8). Mount at `/analytics/*`.
 *   /analytics/merchant  merchant sign-in, tenant-scoped
 *   /analytics/platform  admin token (same sessionStorage key as the admin panel)
 */
export default function AnalyticsApp() {
  return (
    <AppShell wide>
      <TabNav />
      <Suspense fallback={<Fallback />}>
        <Routes>
          <Route index element={<Landing />} />
          <Route
            path="merchant"
            element={
              <RequireRole roles={MERCHANT_ROLES}>
                <MerchantDashboard />
              </RequireRole>
            }
          />
          <Route path="platform" element={<PlatformDashboard />} />
          <Route path="*" element={<Navigate to={ANALYTICS_BASE} replace />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}
