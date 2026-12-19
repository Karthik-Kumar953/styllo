import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import AppShell from "../platform/AppShell.jsx";
import { Skeleton } from "../platform/ui/index.jsx";
import { SHOP_BASE } from "./parts.jsx";
import SearchPage from "./SearchPage.jsx";

const ProductDetail = lazy(() => import("./ProductDetail.jsx"));
const ComparePage = lazy(() => import("./ComparePage.jsx"));
const WishlistPage = lazy(() => import("./WishlistPage.jsx"));
const StoreList = lazy(() => import("./StorePages.jsx").then((m) => ({ default: m.StoreList })));
const StoreProfile = lazy(() => import("./StorePages.jsx").then((m) => ({ default: m.StoreProfile })));
const MyReservations = lazy(() => import("./Reservations.jsx").then((m) => ({ default: m.MyReservations })));
const ReservationConfirmation = lazy(() => import("./Reservations.jsx").then((m) => ({ default: m.ReservationConfirmation })));

function PageFallback() {
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">Loading…</span>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

/**
 * Customer marketplace. Mount at `/shop/*`; links assume that base.
 * Browsing is public; reserving needs a signed-in shopper.
 */
export default function MarketplaceApp() {
  return (
    <AppShell>
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route index element={<SearchPage />} />
          <Route path="product/:id" element={<ProductDetail />} />
          <Route path="stores" element={<StoreList />} />
          <Route path="stores/:id" element={<StoreProfile />} />
          <Route path="compare" element={<ComparePage />} />
          <Route path="wishlist" element={<WishlistPage />} />
          <Route path="reservations" element={<MyReservations />} />
          <Route path="reservations/:id" element={<ReservationConfirmation />} />
          <Route path="*" element={<Navigate to={SHOP_BASE} replace />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}
