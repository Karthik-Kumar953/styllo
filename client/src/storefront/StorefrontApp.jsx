import { lazy, Suspense } from "react";
import { Link, NavLink, Route, Routes, useParams } from "react-router-dom";
import { ShoppingBag } from "lucide-react";
import { useApi } from "../platform/useApi.js";
import { storeApi } from "./api.js";
import { StoreProvider, storePath, useStore } from "./StoreContext.jsx";
import { SandboxBanner, SfLinkButton, Spinner } from "./ui.jsx";
import { themeVars } from "./theme.js";
import HomePage from "./HomePage.jsx";

const ProductsPage = lazy(() => import("./ProductsPage.jsx"));
const ProductPage = lazy(() => import("./ProductPage.jsx"));
const CartPage = lazy(() => import("./CartPage.jsx"));
const CheckoutPage = lazy(() => import("./CheckoutPage.jsx"));
const OrderPage = lazy(() => import("./OrderPage.jsx"));

function NotFoundStore() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 p-6 text-center">
      <SandboxBanner />
      <h1 className="text-2xl font-bold">This store isn't available</h1>
      <p className="text-sm opacity-80">The address may be wrong, or the store has not been published yet.</p>
      <Link to="/" className="underline">Back to Styllo</Link>
    </div>
  );
}

function Header() {
  const { slug, config, cart } = useStore();
  const link = ({ isActive }) => `rounded-lg px-3 py-2 text-sm font-semibold no-underline ${isActive ? "underline underline-offset-4" : "opacity-85 hover:opacity-100"}`;
  return (
    <header className="sticky top-0 z-20" style={{ background: "var(--sf-bg)", borderBottom: "1px solid color-mix(in srgb, var(--sf-text) 15%, transparent)" }}>
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4">
        <Link to={storePath(slug)} className="flex items-center gap-2 no-underline" aria-label={`${config.name} home`}>
          {config.logo ? <img src={config.logo} alt="" className="h-9 max-w-40 object-contain" /> : null}
          <span className="text-lg font-extrabold" style={{ color: "var(--sf-text)" }}>{config.name}</span>
        </Link>
        <nav aria-label="Store" className="flex items-center gap-1">
          <NavLink to={storePath(slug)} end className={link} style={{ color: "var(--sf-text)" }}>Home</NavLink>
          <NavLink to={storePath(slug, "/products")} className={link} style={{ color: "var(--sf-text)" }}>Shop</NavLink>
          <NavLink to={storePath(slug, "/cart")} className={link} style={{ color: "var(--sf-text)" }} aria-label={`Cart, ${cart.itemCount} items`}>
            <span className="inline-flex items-center gap-1.5">
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
              <span>{cart.itemCount}</span>
            </span>
          </NavLink>
        </nav>
      </div>
    </header>
  );
}

function Footer() {
  const { config } = useStore();
  return (
    <footer className="mt-12 px-4 py-8 text-center text-xs" style={{ background: "var(--sf-surface)", color: "var(--sf-text)" }}>
      <p className="font-semibold">{config.name}</p>
      <p className="mt-1 opacity-80">Sandbox — no real payments. Orders and invoices here are test records.</p>
      {config.showBranding && <p className="mt-2 opacity-80">Powered by Styllo</p>}
    </footer>
  );
}

function Fallback() {
  return <Spinner />;
}

function Layout() {
  const { config } = useStore();
  return (
    <div className="sf-root flex min-h-dvh flex-col" style={themeVars(config.theme)}>
      <style>{`.sf-root a{color:inherit}.sf-root :focus-visible{outline:2px solid var(--sf-accent);outline-offset:2px}`}</style>
      <a href="#sf-main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:px-4 focus:py-2" style={{ background: "var(--sf-primary)", color: "var(--sf-on-primary)" }}>
        Skip to content
      </a>
      <SandboxBanner />
      <Header />
      <main id="sf-main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Suspense fallback={<Fallback />}>
          <Routes>
            <Route index element={<HomePage />} />
            <Route path="products" element={<ProductsPage />} />
            <Route path="product/:id" element={<ProductPage />} />
            <Route path="cart" element={<CartPage />} />
            <Route path="checkout" element={<CheckoutPage />} />
            <Route path="order/:orderId" element={<OrderPage />} />
            <Route path="*" element={<div className="py-16 text-center"><p className="mb-4 text-lg font-semibold">Page not found</p><SfLinkButton to={storePath(config.slug)}>Back to the store</SfLinkButton></div>} />
          </Routes>
        </Suspense>
      </main>
      <Footer />
    </div>
  );
}

/**
 * Public white-label storefront. Mount at `/store/:slug/*`; the tenant is the
 * `slug` route param. Guests can browse, fill a server-side cart and check out
 * with sandbox test cards only.
 */
export default function StorefrontApp() {
  const { slug } = useParams();
  const res = useApi((signal) => storeApi.config(slug, signal), [slug], { enabled: Boolean(slug) });
  if (res.loading) return <div className="min-h-dvh bg-white text-zinc-900"><Spinner label="Loading store" /></div>;
  if (res.error || !res.data) return <div className="min-h-dvh bg-white text-zinc-900"><NotFoundStore /></div>;
  return (
    <StoreProvider slug={slug} config={res.data}>
      <Layout />
    </StoreProvider>
  );
}
