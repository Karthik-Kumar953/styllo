import { lazy, Suspense } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import AppShell from "../platform/AppShell.jsx";
import RequireRole from "../platform/RequireRole.jsx";
import { Skeleton } from "../platform/ui/index.jsx";
import { BASE } from "./constants.js";
import Closet from "./Closet.jsx";

const ItemForm = lazy(() => import("./ItemForm.jsx"));
const ItemPage = lazy(() => import("./ItemPage.jsx"));
const Collections = lazy(() => import("./Collections.jsx"));
const Outfits = lazy(() => import("./Outfits.jsx"));
const Planner = lazy(() => import("./Planner.jsx"));
const Insights = lazy(() => import("./Insights.jsx"));
const Travel = lazy(() => import("./Travel.jsx"));
const Privacy = lazy(() => import("./Privacy.jsx"));

const TABS = [
  { to: "", label: "Closet", end: true },
  { to: "add", label: "Add item" },
  { to: "collections", label: "Collections" },
  { to: "outfits", label: "Outfits" },
  { to: "planner", label: "Planner" },
  { to: "insights", label: "Insights" },
  { to: "travel", label: "Travel & weather" },
  { to: "privacy", label: "Your data" },
];

function TabNav() {
  return (
    <nav aria-label="Wardrobe sections" className="-mx-4 mb-6 overflow-x-auto px-4 print:hidden scrollbar-none">
      <ul className="flex min-w-max gap-1 border-b border-white/[0.06] pb-2">
        {TABS.map((t) => (
          <li key={t.to || "closet"}>
            <NavLink
              to={`${BASE}${t.to ? `/${t.to}` : ""}`}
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
 * Digital wardrobe. Mount at `/wardrobe/*`; nested routes are relative.
 * Any signed-in user may keep a wardrobe.
 */
export default function WardrobeApp() {
  return (
    <AppShell wide>
      <RequireRole>
        <TabNav />
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route index element={<Closet />} />
            <Route path="add" element={<ItemForm />} />
            <Route path="items/:id" element={<ItemPage />} />
            <Route path="collections" element={<Collections />} />
            <Route path="outfits" element={<Outfits />} />
            <Route path="planner" element={<Planner />} />
            <Route path="insights" element={<Insights />} />
            <Route path="travel" element={<Travel />} />
            <Route path="privacy" element={<Privacy />} />
            <Route path="*" element={<Closet />} />
          </Routes>
        </Suspense>
      </RequireRole>
    </AppShell>
  );
}
