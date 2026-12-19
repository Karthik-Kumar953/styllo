import { Link, NavLink, useNavigate } from "react-router-dom";
import { BarChart3, Factory, Layers, LogIn, LogOut, MessageSquare, ScanFace, Shirt, Store } from "lucide-react";
import { AuthProvider, MERCHANT_ROLES, useAuth } from "./auth.jsx";
import { PATHS } from "./paths.js";

const NAV = [
  { to: PATHS.shop, label: "Shop", icon: Shirt },
  { to: PATHS.stylist, label: "Stylist", icon: MessageSquare },
  { to: PATHS.mirror, label: "Mirror", icon: ScanFace },
  { to: "/wardrobe", label: "Wardrobe", icon: Layers },
  { to: PATHS.merchant, label: "Merchant", icon: Store, merchantOnly: true },
  { to: "/suppliers", label: "Suppliers", icon: Factory, supplierOnly: true },
  { to: "/analytics/platform", label: "Platform", icon: BarChart3, adminOnly: true },
];

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300";

export function navItemsFor(role, isAuthenticated) {
  return NAV.filter((n) => {
    // Guests still see Merchant so they can sign in as a business.
    if (n.merchantOnly) return !isAuthenticated || MERCHANT_ROLES.includes(role);
    // Admins have no merchant console (the server blocks it); they get the platform dashboard instead.
    if (n.adminOnly) return isAuthenticated && role === "admin";
    if (n.supplierOnly) return isAuthenticated && role === "supplier";
    return true;
  });
}

function useNavItems() {
  const { role, isAuthenticated } = useAuth();
  return navItemsFor(role, isAuthenticated);
}

/**
 * Consistent frame for the platform areas. Mobile-first: compact top bar plus
 * a bottom tab bar on small screens (safe-area aware); top nav from md up.
 */
export default function AppShell({ children, wide = false }) {
  return (
    <AuthProvider>
      <ShellInner wide={wide}>{children}</ShellInner>
    </AuthProvider>
  );
}

function ShellInner({ children, wide }) {
  const navigate = useNavigate();
  const auth = useAuth();
  const items = useNavItems();

  const linkClass = ({ isActive }) =>
    `flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-semibold transition motion-reduce:transition-none ${FOCUS} ${
      isActive ? "bg-primary-600/25 text-white ring-1 ring-primary-400/40" : "text-zinc-400 hover:bg-white/[0.05] hover:text-white"
    }`;

  return (
    <div className="flex min-h-dvh flex-col bg-surface-950 text-zinc-200">
      <a
        href="#platform-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-primary-600 focus:px-4 focus:py-2 focus:text-white"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 print:hidden border-b border-white/[0.06] bg-surface-950/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className={`mx-auto flex h-14 w-full items-center justify-between gap-3 px-4 ${wide ? "max-w-7xl" : "max-w-6xl"}`}>
          <Link to="/" className={`rounded-lg font-display text-xl font-extrabold tracking-tight ${FOCUS}`} aria-label="Styllo home">
            <span className="gradient-text">Styllo</span>
          </Link>
          <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
            {items.map(({ to, label, icon: Icon }) => (
              <NavLink key={to} to={to} className={linkClass}>
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            {auth.isAuthenticated ? (
              <>
                <span className="hidden max-w-40 truncate text-xs text-zinc-400 sm:inline" title={auth.user?.email}>
                  {auth.user?.name || auth.user?.email}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    auth.logout();
                    navigate(PATHS.shop);
                  }}
                  className={`flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-zinc-300 hover:bg-white/[0.06] hover:text-white ${FOCUS}`}
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Sign out
                </button>
              </>
            ) : (
              <Link
                to={PATHS.login}
                className={`glass flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-zinc-100 hover:bg-white/[0.07] ${FOCUS}`}
              >
                <LogIn className="h-4 w-4" aria-hidden="true" />
                Sign in
              </Link>
            )}
          </div>
        </div>
      </header>

      <main
        id="platform-main"
        tabIndex={-1}
        className={`mx-auto w-full flex-1 px-4 py-6 pb-28 outline-none md:pb-10 ${wide ? "max-w-7xl" : "max-w-6xl"}`}
      >
        {children}
      </main>

      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-30 print:hidden border-t border-white/[0.08] bg-surface-900/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden"
      >
        <ul className="mx-auto flex max-w-lg items-stretch justify-around">
          {items.map(({ to, label, icon: Icon }) => (
            <li key={to} className="flex-1">
              <NavLink
                to={to}
                className={({ isActive }) =>
                  `flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${FOCUS} ${isActive ? "text-primary-300" : "text-zinc-500"}`
                }
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
