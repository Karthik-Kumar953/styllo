import { lazy, Suspense } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import AppShell from "../platform/AppShell.jsx";
import RequireRole from "../platform/RequireRole.jsx";
import { Skeleton } from "../platform/ui/index.jsx";
import { DEV_BASE } from "./common.jsx";
import Docs from "./Docs.jsx";

const Keys = lazy(() => import("./Keys.jsx"));
const Webhooks = lazy(() => import("./Webhooks.jsx"));
const Usage = lazy(() => import("./Usage.jsx"));
const Tester = lazy(() => import("./Tester.jsx"));

const TABS = [
  { to: "docs", label: "Docs" },
  { to: "keys", label: "API keys" },
  { to: "webhooks", label: "Webhooks" },
  { to: "usage", label: "Usage" },
  { to: "tester", label: "API tester" },
];

function Fallback() {
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">Loading...</span>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

const ownerOnly = (el) => <RequireRole roles={["merchant_owner"]}>{el}</RequireRole>;

/**
 * Developer portal. Mount at `/developers/*`.
 * Docs and the API tester are public; key, webhook and usage management need a merchant owner.
 */
export default function DevelopersApp() {
  return (
    <AppShell wide>
      <nav aria-label="Developer sections" className="-mx-4 mb-6 overflow-x-auto px-4 scrollbar-none">
        <ul className="flex min-w-max gap-1 border-b border-white/[0.06] pb-2">
          {TABS.map((t) => (
            <li key={t.to}>
              <NavLink
                to={`${DEV_BASE}/${t.to}`}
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
      <Suspense fallback={<Fallback />}>
        <Routes>
          <Route index element={<Navigate to={`${DEV_BASE}/docs/quickstart`} replace />} />
          <Route path="docs" element={<Navigate to={`${DEV_BASE}/docs/quickstart`} replace />} />
          <Route path="docs/:page" element={<Docs />} />
          <Route path="keys" element={ownerOnly(<Keys />)} />
          <Route path="webhooks" element={ownerOnly(<Webhooks />)} />
          <Route path="usage" element={ownerOnly(<Usage />)} />
          <Route path="tester" element={<Tester />} />
          <Route path="*" element={<Navigate to={`${DEV_BASE}/docs/quickstart`} replace />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}
