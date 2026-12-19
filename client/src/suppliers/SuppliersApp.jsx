import { lazy, Suspense } from "react";
import { Link, Navigate, Route, Routes } from "react-router-dom";
import AppShell from "../platform/AppShell.jsx";
import RequireRole from "../platform/RequireRole.jsx";
import { useAuth } from "../platform/auth.jsx";
import { useApi } from "../platform/useApi.js";
import { ErrorState, PageHeader, Skeleton } from "../platform/ui/index.jsx";
import { MirrorButton, Notice, PanelCard } from "../mirror/ui.jsx";
import { TabNav, get } from "./common.jsx";
import { BASE } from "./logic.js";

const Join = lazy(() => import("./Join.jsx"));
const Profile = lazy(() => import("./supplier/Profile.jsx"));
const Catalog = lazy(() => import("./supplier/Catalog.jsx"));
const InboxList = lazy(() => import("./supplier/Inbox.jsx").then((m) => ({ default: m.InboxList })));
const InboxDetail = lazy(() => import("./supplier/Inbox.jsx").then((m) => ({ default: m.InboxDetail })));
const JobsList = lazy(() => import("./supplier/Jobs.jsx").then((m) => ({ default: m.JobsList })));
const JobDetail = lazy(() => import("./supplier/Jobs.jsx").then((m) => ({ default: m.JobDetail })));
const Directory = lazy(() => import("./retailer/Directory.jsx"));
const RfqList = lazy(() => import("./retailer/Rfqs.jsx").then((m) => ({ default: m.RfqList })));
const RfqNew = lazy(() => import("./retailer/Rfqs.jsx").then((m) => ({ default: m.RfqNew })));
const RfqCompare = lazy(() => import("./retailer/RfqCompare.jsx"));
const Requests = lazy(() => import("./retailer/Requests.jsx"));
const OrdersList = lazy(() => import("./retailer/Orders.jsx").then((m) => ({ default: m.OrdersList })));
const OrderDetail = lazy(() => import("./retailer/Orders.jsx").then((m) => ({ default: m.OrderDetail })));
const History = lazy(() => import("./retailer/History.jsx"));

const MERCHANT_ROLES = ["merchant_owner", "merchant_staff"];
const ALL_ROLES = ["supplier", ...MERCHANT_ROLES];

const RETAILER_TABS = [
  { to: "directory", label: "Find suppliers" },
  { to: "rfqs", label: "Quotation requests" },
  { to: "requests", label: "Purchase requests" },
  { to: "orders", label: "Purchase orders" },
  { to: "history", label: "History" },
];
const SUPPLIER_TABS = [
  { to: "orders", label: "Orders" },
  { to: "inbox", label: "Quotation requests" },
  { to: "catalog", label: "Catalog" },
  { to: "profile", label: "Profile" },
];

function PageFallback() {
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">Loading…</span>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

function Landing() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <PageHeader eyebrow="Supplier network" title="Source from manufacturers and suppliers" description="Retailers find garment makers, tailoring units and fabric suppliers, ask for quotations, compare real landed costs and track purchase orders from production to delivery." />
      <div className="grid gap-4 sm:grid-cols-2">
        <PanelCard eyebrow="Retailers" title="Sign in to source">
          <p className="text-sm text-zinc-300">Use your merchant account to find suppliers and raise quotation requests.</p>
          <Link to={`/login?next=${BASE}`}><MirrorButton variant="primary" tabIndex={-1}>Sign in</MirrorButton></Link>
        </PanelCard>
        <PanelCard eyebrow="Manufacturers and suppliers" title="Get requests from retailers">
          <p className="text-sm text-zinc-300">Create a supplier account, list your catalog, answer quotation requests and update production milestones.</p>
          <Link to={`${BASE}/join`}><MirrorButton variant="secondary" tabIndex={-1}>Join as a supplier</MirrorButton></Link>
        </PanelCard>
      </div>
      <Notice>Certifications are declared by suppliers and are not verified by Styllo. Styllo does not contact carriers: shipment details are entered by hand.</Notice>
    </div>
  );
}

function SupplierPortal() {
  const profile = useApi((signal) => get("/me", signal), []);
  if (profile.error) return <ErrorState error={profile.error} onRetry={profile.reload} />;
  if (!profile.data) return <PageFallback />;
  return (
    <>
      <TabNav tabs={SUPPLIER_TABS} label="Supplier sections" />
      <Routes>
        <Route index element={<Navigate to={`${BASE}/orders`} replace />} />
        <Route path="orders" element={<JobsList />} />
        <Route path="orders/:id" element={<JobDetail />} />
        <Route path="inbox" element={<InboxList />} />
        <Route path="inbox/:id" element={<InboxDetail />} />
        <Route path="catalog" element={<Catalog kind={profile.data.kind} />} />
        <Route path="profile" element={<Profile />} />
        <Route path="*" element={<Navigate to={`${BASE}/orders`} replace />} />
      </Routes>
    </>
  );
}

function RetailerPortal() {
  return (
    <>
      <TabNav tabs={RETAILER_TABS} label="Sourcing sections" />
      <Routes>
        <Route index element={<Navigate to={`${BASE}/directory`} replace />} />
        <Route path="directory" element={<Directory />} />
        <Route path="rfqs" element={<RfqList />} />
        <Route path="rfqs/new" element={<RfqNew />} />
        <Route path="rfqs/:id" element={<RfqCompare />} />
        <Route path="requests" element={<Requests />} />
        <Route path="orders" element={<OrdersList />} />
        <Route path="orders/:id" element={<OrderDetail />} />
        <Route path="history" element={<History />} />
        <Route path="*" element={<Navigate to={`${BASE}/directory`} replace />} />
      </Routes>
    </>
  );
}

function Portal() {
  const { role } = useAuth();
  return role === "supplier" ? <SupplierPortal /> : <RetailerPortal />;
}

function Inner() {
  const auth = useAuth();
  return (
    <Suspense fallback={<PageFallback />}>
      <Routes>
        <Route path="join" element={<Join />} />
        <Route index element={auth.status === "anonymous" ? <Landing /> : <RequireRole roles={ALL_ROLES}><Portal /></RequireRole>} />
        <Route path="*" element={<RequireRole roles={ALL_ROLES}><Portal /></RequireRole>} />
      </Routes>
    </Suspense>
  );
}

/**
 * Supplier and manufacturer network (M7). Mount at `/suppliers/*`.
 * Suppliers (role supplier) manage a profile, a catalog and answer quotation
 * requests and purchase orders. Merchant owners and staff discover suppliers,
 * request and compare quotations, raise purchase requests (owner approves),
 * and follow purchase orders to delivery.
 */
export default function SuppliersApp() {
  return (
    <AppShell wide>
      <Inner />
    </AppShell>
  );
}
