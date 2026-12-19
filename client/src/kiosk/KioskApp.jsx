import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { Skeleton } from "../platform/ui/index.jsx";
import { KIOSK_BASE } from "./constants.js";

const KioskSetup = lazy(() => import("./KioskSetup.jsx"));
const KioskRun = lazy(() => import("./KioskRun.jsx"));
const HandoffPage = lazy(() => import("./HandoffPage.jsx"));

function Fallback() {
  return (
    <div role="status" className="mx-auto flex max-w-2xl flex-col gap-3 p-6">
      <span className="sr-only">Loading…</span>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

/**
 * M5B store kiosk. Mount at `/kiosk/*`:
 *   /kiosk                 staff set-up (merchant sign-in, "start kiosk for store X")
 *   /kiosk/run             the shopper kiosk (device holds only a store-scoped token)
 *   /kiosk/handoff/:token  phone page that redeems a single-use shortlist code
 */
export default function KioskApp() {
  return (
    <Suspense fallback={<Fallback />}>
      <Routes>
        <Route index element={<KioskSetup />} />
        <Route path="run" element={<KioskRun />} />
        <Route path="handoff/:token" element={<HandoffPage />} />
        <Route path="*" element={<Navigate to={KIOSK_BASE} replace />} />
      </Routes>
    </Suspense>
  );
}
