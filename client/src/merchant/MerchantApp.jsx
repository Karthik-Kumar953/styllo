import { lazy, Suspense } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import AppShell from "../platform/AppShell.jsx";
import RequireRole from "../platform/RequireRole.jsx";
import { Skeleton } from "../platform/ui/index.jsx";
import { useAuth } from "../platform/auth.jsx";
import { MERCHANT_BASE } from "./common.jsx";

import Overview from "./Overview.jsx";

const BusinessProfile = lazy(() => import("./BusinessProfile.jsx"));
const Stores = lazy(() => import("./Stores.jsx"));
const Staff = lazy(() => import("./Staff.jsx"));
const Products = lazy(() => import("./Products.jsx"));
const ProductEditor = lazy(() => import("./ProductEditor.jsx"));
const Digitize = lazy(() => import("./Digitize.jsx"));
const ImportExport = lazy(() => import("./ImportExport.jsx"));
const Inventory = lazy(() => import("./Inventory.jsx"));
const Reservations = lazy(() => import("./Reservations.jsx"));
const Labels = lazy(() => import("./Labels.jsx"));
const TrialRequests = lazy(() => import("./kiosk/TrialRequests.jsx"));

const MERCHANT_ROLES = ["merchant_owner", "merchant_staff"];

const TABS = [
  { to: "", label: "Overview", end: true },
  { to: "products", label: "Products" },
  { to: "add", label: "Add from photo" },
  { to: "import", label: "Import / export" },
  { to: "inventory", label: "Inventory" },
  { to: "reservations", label: "Reservations" },
  { to: "trial-requests", label: "Trial requests" },
  { to: "labels", label: "Labels" },
  { to: "stores", label: "Stores" },
  { to: "staff", label: "Staff", ownerOnly: true },
  { to: "profile", label: "Business" },
  // Other merchant modules live on their own routes (absolute links).
  { abs: "/analytics/merchant", label: "Analytics" },
  { abs: "/merchant-store", label: "Online store" },
  { abs: "/kiosk", label: "Kiosk" },
  { abs: "/suppliers", label: "Suppliers" },
  { abs: "/developers", label: "Developers", ownerOnly: true },
];

function TabNav() {
  const { role } = useAuth();
  return (
    <nav aria-label="Merchant sections" className="-mx-4 mb-6 overflow-x-auto px-4 print:hidden scrollbar-none">
      <ul className="flex min-w-max gap-1 border-b border-white/[0.06] pb-2">
        {TABS.filter((t) => !t.ownerOnly || role === "merchant_owner").map((t) => (
          <li key={t.abs || t.to || "overview"}>
            <NavLink
              to={t.abs || `${MERCHANT_BASE}${t.to ? `/${t.to}` : ""}`}
              end={t.end}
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

function PageFallback() {
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">Loading…</span>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

/**
 * Merchant console. Mount at `/merchant/*` — links assume that base.
 * Nested routes are relative to the mount point.
 */
export default function MerchantApp() {
  return (
    <AppShell wide>
      <RequireRole roles={MERCHANT_ROLES}>
        <TabNav />
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route index element={<Overview />} />
            <Route path="profile" element={<BusinessProfile />} />
            <Route path="stores" element={<Stores />} />
            <Route
              path="staff"
              element={
                <RequireRole roles={["merchant_owner"]}>
                  <Staff />
                </RequireRole>
              }
            />
            <Route path="products" element={<Products />} />
            <Route path="products/new" element={<ProductEditor />} />
            <Route path="products/:id" element={<ProductEditor />} />
            <Route path="add" element={<Digitize />} />
            <Route path="import" element={<ImportExport />} />
            <Route path="inventory" element={<Inventory />} />
            <Route path="reservations" element={<Reservations />} />
            <Route path="trial-requests" element={<TrialRequests />} />
            <Route path="labels" element={<Labels />} />
            <Route path="*" element={<Navigate to={MERCHANT_BASE} replace />} />
          </Routes>
        </Suspense>
      </RequireRole>
    </AppShell>
  );
}
