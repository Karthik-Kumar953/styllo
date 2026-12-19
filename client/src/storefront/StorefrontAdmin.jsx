import { lazy, Suspense } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import AppShell from "../platform/AppShell.jsx";
import RequireRole from "../platform/RequireRole.jsx";
import { Skeleton } from "../platform/ui/index.jsx";
import { ADMIN_BASE } from "./admin/common.jsx";

const SetupTab = lazy(() => import("./admin/SetupTab.jsx"));
const OrdersTab = lazy(() => import("./admin/OrdersTab.jsx"));
const PlanTab = lazy(() => import("./admin/PlanTab.jsx"));

const MERCHANT_ROLES = ["merchant_owner", "merchant_staff"];
const TABS = [
  { to: "", label: "Storefront", end: true },
  { to: "orders", label: "Orders" },
  { to: "plan", label: "Plan and usage" },
];

function TabNav() {
  return (
    <nav aria-label="Storefront sections" className="-mx-4 mb-6 overflow-x-auto px-4 print:hidden">
      <ul className="flex min-w-max gap-1 border-b border-white/[0.06] pb-2">
        {TABS.map((t) => (
          <li key={t.to || "setup"}>
            <NavLink
              to={`${ADMIN_BASE}${t.to ? `/${t.to}` : ""}`}
              end={t.end}
              className={({ isActive }) => `flex min-h-11 items-center rounded-xl px-3.5 text-sm font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300 ${isActive ? "bg-primary-600/25 text-white ring-1 ring-primary-400/40" : "text-zinc-400 hover:bg-white/[0.05] hover:text-white"}`}
            >
              {t.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * Merchant console for the white-label storefront. Mount at `/merchant-store/*`.
 * Owners edit branding, plan and domain; staff can work orders. The server enforces the same split.
 */
export default function StorefrontAdmin() {
  return (
    <AppShell wide>
      <RequireRole roles={MERCHANT_ROLES}>
        <TabNav />
        <Suspense fallback={<div role="status" className="flex flex-col gap-3"><span className="sr-only">Loading…</span><Skeleton className="h-8 w-56" /><Skeleton className="h-48 w-full" /></div>}>
          <Routes>
            <Route index element={<SetupTab />} />
            <Route path="orders" element={<OrdersTab />} />
            <Route path="plan" element={<PlanTab />} />
            <Route path="*" element={<Navigate to={ADMIN_BASE} replace />} />
          </Routes>
        </Suspense>
      </RequireRole>
    </AppShell>
  );
}

export { StorefrontAdmin };
