import { useSearchParams } from "react-router-dom";
import { useApi, useDebounced } from "../platform/useApi.js";
import { useEffect, useState } from "react";
import { storeApi } from "./api.js";
import { useStore } from "./StoreContext.jsx";
import { SfButton, SfField, SfInput, SfNotice, SfSelect, Spinner } from "./ui.jsx";
import ProductCard from "./ProductCard.jsx";
import { useDocumentMeta } from "./useDocumentMeta.js";
import { formatPaise } from "./format.js";

const PAGE_SIZE = 24;

export default function ProductsPage() {
  const { slug, config } = useStore();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") || "";
  const [text, setText] = useState(q);
  const debounced = useDebounced(text, 350);
  const filters = {
    q: q || undefined,
    category: params.get("category") || undefined,
    color: params.get("color") || undefined,
    size: params.get("size") || undefined,
    minPrice: params.get("minPrice") || undefined,
    maxPrice: params.get("maxPrice") || undefined,
    sort: params.get("sort") || undefined,
    inStock: params.get("inStock") || undefined,
    page: Number(params.get("page")) || 1,
  };

  const set = (patch) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === "" || v === null) next.delete(k);
      else next.set(k, String(v));
    }
    if (!("page" in patch)) next.delete("page");
    setParams(next, { replace: true });
  };

  useEffect(() => {
    if (debounced !== q) set({ q: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const seo = config.seo?.products || {};
  useDocumentMeta(seo.title || `Shop — ${config.name}`, seo.description || `Browse everything at ${config.name}.`);

  const res = useApi((signal) => storeApi.products(slug, { ...filters, pageSize: PAGE_SIZE }, signal), [slug, params.toString()]);
  const facets = res.data?.facets;
  const total = res.data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const categoryOptions = config.categories.length ? config.categories.map((c) => ({ key: c.key, label: c.label })) : (facets?.categories || []).map((c) => ({ key: c, label: c }));
  const active = ["category", "color", "size", "minPrice", "maxPrice", "inStock", "q"].some((k) => params.get(k));

  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-3xl font-bold">Shop</h1>
      <form role="search" aria-label="Filter products" onSubmit={(e) => e.preventDefault()} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <SfField label="Search" className="col-span-2 lg:col-span-2"><SfInput type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search products" /></SfField>
        <SfField label="Category">
          <SfSelect value={filters.category || ""} onChange={(e) => set({ category: e.target.value })}>
            <option value="">All</option>
            {categoryOptions.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </SfSelect>
        </SfField>
        <SfField label="Size">
          <SfSelect value={filters.size || ""} onChange={(e) => set({ size: e.target.value })}>
            <option value="">Any</option>
            {(facets?.sizes || []).map((s) => <option key={s} value={s}>{s}</option>)}
          </SfSelect>
        </SfField>
        <SfField label="Colour">
          <SfSelect value={filters.color || ""} onChange={(e) => set({ color: e.target.value })}>
            <option value="">Any</option>
            {(facets?.colors || []).map((s) => <option key={s} value={s}>{s}</option>)}
          </SfSelect>
        </SfField>
        <SfField label="Sort">
          <SfSelect value={filters.sort || ""} onChange={(e) => set({ sort: e.target.value })}>
            <option value="">Newest</option>
            <option value="price_asc">Price: low to high</option>
            <option value="price_desc">Price: high to low</option>
            <option value="name">Name</option>
          </SfSelect>
        </SfField>
        <SfField label="Min price (₹)"><SfInput inputMode="decimal" value={filters.minPrice || ""} onChange={(e) => set({ minPrice: e.target.value.replace(/[^0-9.]/g, "") })} placeholder={facets ? String(Math.floor(facets.minPricePaise / 100)) : ""} /></SfField>
        <SfField label="Max price (₹)"><SfInput inputMode="decimal" value={filters.maxPrice || ""} onChange={(e) => set({ maxPrice: e.target.value.replace(/[^0-9.]/g, "") })} placeholder={facets ? String(Math.ceil(facets.maxPricePaise / 100)) : ""} /></SfField>
        <label className="flex min-h-11 items-center gap-2 self-end text-sm font-medium">
          <input type="checkbox" checked={filters.inStock === "1"} onChange={(e) => set({ inStock: e.target.checked ? "1" : "" })} className="h-4 w-4" />
          In stock only
        </label>
        {active && <SfButton variant="secondary" className="self-end" onClick={() => { setText(""); setParams({}, { replace: true }); }}>Clear filters</SfButton>}
      </form>
      {facets && facets.maxPricePaise > 0 && <p className="text-xs opacity-75">Prices from {formatPaise(facets.minPricePaise)} to {formatPaise(facets.maxPricePaise)}, GST included.</p>}
      <div aria-live="polite">
        {res.loading ? <Spinner label="Loading products" /> : res.error ? <SfNotice tone="error" role="alert">{res.error.message}</SfNotice> : total === 0 ? (
          <p className="py-12 text-center">{active ? "Nothing matches those filters." : "No products are listed yet."}</p>
        ) : (
          <>
            <p className="mb-3 text-sm opacity-80">{total} {total === 1 ? "product" : "products"}</p>
            <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {res.data.items.map((i) => <li key={i.productId}><ProductCard item={i} /></li>)}
            </ul>
            {pages > 1 && (
              <nav aria-label="Pages" className="mt-6 flex items-center justify-center gap-3">
                <SfButton variant="secondary" disabled={filters.page <= 1} onClick={() => set({ page: filters.page - 1 })}>Previous</SfButton>
                <span className="text-sm">Page {filters.page} of {pages}</span>
                <SfButton variant="secondary" disabled={filters.page >= pages} onClick={() => set({ page: filters.page + 1 })}>Next</SfButton>
              </nav>
            )}
          </>
        )}
      </div>
    </div>
  );
}
