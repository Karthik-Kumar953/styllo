import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Heart } from "lucide-react";
import { api, isAbortError } from "../platform/apiClient.js";
import { EmptyState, SkeletonCards } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { ProductCard, SHOP_BASE } from "./parts.jsx";
import { normalizeProduct, priceBounds, totalAvailable } from "./shopModel.js";
import { useWishlist } from "./useShopState.js";

/** Wishlist is stored in this tab only (sessionStorage); details are fetched fresh. */
export default function WishlistPage() {
  const wish = useWishlist();
  const key = wish.ids.join(",");
  const [state, setState] = useState({ loading: true, items: [], missing: [] });

  useEffect(() => {
    if (!wish.ids.length) {
      setState({ loading: false, items: [], missing: [] });
      return undefined;
    }
    const controller = new AbortController();
    setState((s) => ({ ...s, loading: true }));
    Promise.allSettled(wish.ids.map((id) => api.get(`/api/marketplace/products/${id}`, { signal: controller.signal }))).then((results) => {
      if (controller.signal.aborted) return;
      const items = [];
      const missing = [];
      results.forEach((r, i) => {
        const id = wish.ids[i];
        if (r.status === "rejected") {
          if (!isAbortError(r.reason) && r.reason?.status === 404) missing.push(id);
          else if (!isAbortError(r.reason)) missing.push(id);
          return;
        }
        const p = normalizeProduct(r.value);
        const b = priceBounds(p.variants);
        const stocks = p.variants.map(totalAvailable).filter((t) => t !== null);
        items.push({
          id,
          name: p.name,
          brand: p.brand,
          category: p.category,
          colors: p.colors,
          priceFrom: b?.min ?? null,
          currency: p.variants[0]?.currency ?? "INR",
          image: p.images[0] ?? null,
          demo: p.demo,
          storeCount: stocks.length ? new Set(p.variants.flatMap((v) => v.stores.filter((s) => s.available > 0).map((s) => s.storeId))).size : null,
          nearest: null,
        });
      });
      setState({ loading: false, items, missing });
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return (
    <div className="flex flex-col gap-6">
      <Link to={SHOP_BASE} className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm text-zinc-400 hover:text-white focus-visible:outline-2 focus-visible:outline-primary-300">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to shop
      </Link>
      <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Wishlist</h1>
      <p className="-mt-3 text-sm text-zinc-500">Saved in this browser tab only. It clears when you close the tab.</p>

      {state.loading && wish.ids.length > 0 && <SkeletonCards count={4} label="Loading wishlist" />}
      {!state.loading && wish.ids.length === 0 && (
        <EmptyState
          icon={Heart}
          title="Nothing saved yet"
          description="Tap the heart on a product to keep it here."
          action={<Link to={SHOP_BASE}><MirrorButton variant="primary" tabIndex={-1}>Browse products</MirrorButton></Link>}
        />
      )}
      {state.missing.length > 0 && (
        <Notice tone="warning">
          {state.missing.length} saved item{state.missing.length === 1 ? " is" : "s are"} no longer available.{" "}
          <button type="button" className="cursor-pointer font-semibold underline" onClick={() => state.missing.forEach((id) => wish.toggle(id))}>
            Remove {state.missing.length === 1 ? "it" : "them"}
          </button>
        </Notice>
      )}
      {state.items.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {state.items.map((item) => (
            <li key={item.id} className="contents">
              <ProductCard item={item} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
