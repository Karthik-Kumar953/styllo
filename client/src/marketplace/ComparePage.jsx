import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Scale, X } from "lucide-react";
import { api, isAbortError } from "../platform/apiClient.js";
import { DemoBadge, EmptyState, ErrorState, Skeleton, formatMoney } from "../platform/ui/index.jsx";
import { MirrorButton } from "../mirror/ui.jsx";
import { ProductImage, SHOP_BASE } from "./parts.jsx";
import { normalizeProduct, priceBounds, totalAvailable } from "./shopModel.js";
import { MIN_COMPARE } from "./wishlist.js";
import { useCompare } from "./useShopState.js";

/** Side-by-side comparison of 2-4 products. Shows only what the API returned. */
export default function ComparePage() {
  const compare = useCompare();
  const [state, setState] = useState({ loading: true, items: [], error: null });
  const key = compare.ids.join(",");

  useEffect(() => {
    if (compare.ids.length < MIN_COMPARE) {
      setState({ loading: false, items: [], error: null });
      return undefined;
    }
    const controller = new AbortController();
    setState((s) => ({ ...s, loading: true, error: null }));
    Promise.allSettled(compare.ids.map((id) => api.get(`/api/marketplace/products/${id}`, { signal: controller.signal }))).then((results) => {
      if (controller.signal.aborted) return;
      const items = results.map((r, i) => ({ id: compare.ids[i], product: r.status === "fulfilled" ? normalizeProduct(r.value) : null, error: r.status === "rejected" && !isAbortError(r.reason) ? r.reason : null }));
      setState({ loading: false, items, error: null });
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const rows = useMemo(() => {
    const val = (fn) => state.items.map(({ product }) => (product ? fn(product) : null));
    return [
      { label: "Brand", values: val((p) => p.brand || "—") },
      { label: "Category", values: val((p) => p.category || "—") },
      {
        label: "Price",
        values: val((p) => {
          const b = priceBounds(p.variants);
          const c = p.variants[0]?.currency;
          return !b ? "Not listed" : b.min === b.max ? formatMoney(b.min, c) : `${formatMoney(b.min, c)} – ${formatMoney(b.max, c)}`;
        }),
      },
      { label: "Colours", values: val((p) => p.colors.join(", ") || "—") },
      { label: "Fabric", values: val((p) => p.fabric || "—") },
      { label: "Pattern", values: val((p) => p.pattern || "—") },
      { label: "Sizes", values: val((p) => [...new Set(p.variants.map((v) => v.size).filter(Boolean))].join(", ") || "—") },
      {
        label: "Stores with stock",
        values: val((p) => {
          const ids = new Set();
          let known = false;
          for (const v of p.variants) for (const s of v.stores) if (s.available !== null) { known = true; if (s.available > 0) ids.add(s.storeId); }
          return known ? String(ids.size) : "Not listed";
        }),
      },
      {
        label: "Units available",
        values: val((p) => {
          const totals = p.variants.map(totalAvailable).filter((t) => t !== null);
          return totals.length ? String(totals.reduce((a, b) => a + b, 0)) : "Not listed";
        }),
      },
    ];
  }, [state.items]);

  return (
    <div className="flex flex-col gap-6">
      <Link to={SHOP_BASE} className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm text-zinc-400 hover:text-white focus-visible:outline-2 focus-visible:outline-primary-300">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to shop
      </Link>
      <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Compare</h1>

      {compare.ids.length < MIN_COMPARE ? (
        <EmptyState
          icon={Scale}
          title="Pick at least two products"
          description="Tick “Compare” on 2 to 4 products in the shop, then come back here."
          action={<Link to={SHOP_BASE}><MirrorButton variant="primary" tabIndex={-1}>Browse products</MirrorButton></Link>}
        />
      ) : state.loading ? (
        <Skeleton className="h-96 w-full" />
      ) : state.error ? (
        <ErrorState error={state.error} />
      ) : (
        <div tabIndex={0} role="region" aria-label="Product comparison" className="glass overflow-x-auto rounded-2xl focus-visible:outline-2 focus-visible:outline-primary-300">
          <table className="w-full min-w-[40rem] table-fixed border-collapse text-left text-sm">
            <caption className="sr-only">Side-by-side comparison of selected products</caption>
            <thead>
              <tr>
                <td className="w-32 p-3" />
                {state.items.map(({ id, product, error }) => (
                  <th key={id} scope="col" className="p-3 align-top font-normal">
                    {product ? (
                      <div className="flex flex-col gap-2">
                        <ProductImage src={product.images[0]} alt="" className="aspect-[4/5] w-full rounded-xl" />
                        <Link to={`${SHOP_BASE}/product/${id}`} className="font-display font-semibold text-white hover:underline focus-visible:outline-2 focus-visible:outline-primary-300">
                          {product.name}
                        </Link>
                        {product.demo && <DemoBadge className="self-start" />}
                      </div>
                    ) : (
                      <p className="text-sm text-red-300">{error?.message ?? "This product is no longer available."}</p>
                    )}
                    <button
                      type="button"
                      onClick={() => compare.toggle(id)}
                      className="mt-2 inline-flex min-h-11 cursor-pointer items-center gap-1 text-xs text-zinc-400 hover:text-white focus-visible:outline-2 focus-visible:outline-primary-300"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" /> Remove{product ? <span className="sr-only"> {product.name}</span> : null}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className="border-t border-white/[0.06]">
                  <th scope="row" className="p-3 text-xs font-semibold uppercase tracking-wider text-zinc-500">{r.label}</th>
                  {r.values.map((v, i) => (
                    <td key={i} className="p-3 align-top text-zinc-200">{v ?? "—"}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {compare.ids.length >= MIN_COMPARE && (
        <div>
          <MirrorButton variant="ghost" onClick={compare.clear}>Clear comparison</MirrorButton>
        </div>
      )}
    </div>
  );
}
