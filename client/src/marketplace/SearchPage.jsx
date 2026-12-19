import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Heart, Scale, Search, SearchX } from "lucide-react";
import { api } from "../platform/apiClient.js";
import { useApi, useDebounced } from "../platform/useApi.js";
import { EmptyState, ErrorState, FormField, PageHeader, Pagination, SelectInput, SkeletonCards, TextInput } from "../platform/ui/index.jsx";
import { MirrorButton } from "../mirror/ui.jsx";
import { LocationPicker, ProductCard, SHOP_BASE } from "./parts.jsx";
import { normalizeListItem, sortItems } from "./shopModel.js";
import { useCompare, useShopLocation, useWishlist } from "./useShopState.js";

const SIZES = ["XS", "S", "M", "L", "XL", "XXL"];
const CATEGORIES = ["shirt", "t-shirt", "dress", "kurta", "trousers", "jeans", "skirt", "jacket", "saree", "shoes"];
const COLORS = ["black", "white", "grey", "red", "blue", "navy", "green", "yellow", "pink", "brown", "beige"];

export default function SearchPage() {
  const [params, setParams] = useSearchParams();
  const { location } = useShopLocation();
  const compare = useCompare();
  const wish = useWishlist();
  const get = (k) => params.get(k) ?? "";
  const [qText, setQText] = useState(get("q"));
  const dq = useDebounced(qText, 350);

  const setParam = (patch) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === "" || v === null || v === undefined) p.delete(k);
      else p.set(k, v);
    }
    if (!("page" in patch)) p.delete("page");
    setParams(p, { replace: true });
  };

  // Keep the URL in step with the debounced search box.
  const urlQ = get("q");
  useEffect(() => {
    if (dq !== (params.get("q") ?? "")) setParam({ q: dq });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dq]);

  const query = {
    q: urlQ,
    category: get("category"),
    color: get("color"),
    size: get("size"),
    minPrice: get("minPrice"),
    maxPrice: get("maxPrice"),
    storeId: get("storeId"),
    page: get("page") || 1,
    lat: location?.lat,
    lng: location?.lng,
  };
  const res = useApi((signal) => api.get("/api/marketplace/products", { signal, query }), [JSON.stringify(query)]);

  const sort = get("sort") === "distance" && !location ? "" : get("sort");
  const items = useMemo(() => sortItems((res.data?.items ?? []).map(normalizeListItem), sort), [res.data, sort]);
  const filtered = Boolean(urlQ || query.category || query.color || query.size || query.minPrice || query.maxPrice || query.storeId);
  const page = Number(res.data?.page) || 1;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Shop"
        title="Find clothes in stores near you"
        description="Search real stock from local stores. Reserve online and collect in store."
        actions={
          <>
            <Link to={`${SHOP_BASE}/stores`}>
              <MirrorButton variant="secondary" tabIndex={-1}>Stores</MirrorButton>
            </Link>
            <Link to={`${SHOP_BASE}/wishlist`}>
              <MirrorButton variant="secondary" icon={Heart} tabIndex={-1}>
                Wishlist{wish.ids.length ? ` (${wish.ids.length})` : ""}
              </MirrorButton>
            </Link>
            <Link to={`${SHOP_BASE}/reservations`}>
              <MirrorButton variant="secondary" tabIndex={-1}>My reservations</MirrorButton>
            </Link>
          </>
        }
      />

      <section aria-label="Location" className="glass rounded-2xl p-4">
        <LocationPicker />
      </section>

      <form role="search" onSubmit={(e) => e.preventDefault()} className="glass grid gap-3 rounded-2xl p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative sm:col-span-2 lg:col-span-4">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
          <TextInput type="search" aria-label="Search products" placeholder="Search shirts, dresses, brands…" value={qText} onChange={(e) => setQText(e.target.value)} className="pl-9" />
        </div>
        <FormField label="Category">
          <TextInput list="shop-categories" value={query.category} onChange={(e) => setParam({ category: e.target.value })} />
        </FormField>
        <FormField label="Colour">
          <TextInput list="shop-colors" value={query.color} onChange={(e) => setParam({ color: e.target.value })} />
        </FormField>
        <FormField label="Size">
          <SelectInput value={query.size} onChange={(e) => setParam({ size: e.target.value })}>
            <option value="">Any size</option>
            {SIZES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </SelectInput>
        </FormField>
        <div className="grid grid-cols-2 gap-2">
          <FormField label="Min price">
            <TextInput inputMode="numeric" value={query.minPrice} onChange={(e) => setParam({ minPrice: e.target.value.replace(/[^\d]/g, "") })} />
          </FormField>
          <FormField label="Max price">
            <TextInput inputMode="numeric" value={query.maxPrice} onChange={(e) => setParam({ maxPrice: e.target.value.replace(/[^\d]/g, "") })} />
          </FormField>
        </div>
        <FormField label="Sort">
          <SelectInput value={sort} onChange={(e) => setParam({ sort: e.target.value })}>
            <option value="">Best match</option>
            <option value="price_asc">Price: low to high</option>
            <option value="price_desc">Price: high to low</option>
            <option value="distance" disabled={!location}>
              {location ? "Nearest store" : "Nearest store (set a location)"}
            </option>
          </SelectInput>
        </FormField>
        {filtered && (
          <div className="flex items-end">
            <MirrorButton variant="ghost" onClick={() => { setQText(""); setParams({}, { replace: true }); }}>
              Clear filters
            </MirrorButton>
          </div>
        )}
        <datalist id="shop-categories">{CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
        <datalist id="shop-colors">{COLORS.map((c) => <option key={c} value={c} />)}</datalist>
      </form>

      {compare.ids.length > 0 && (
        <div className="glass sticky bottom-20 z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2 md:bottom-4">
          <p className="flex items-center gap-2 text-sm text-zinc-200">
            <Scale className="h-4 w-4 text-primary-300" aria-hidden="true" />
            {compare.ids.length} selected to compare
            {compare.ids.length < 2 && <span className="text-zinc-500">· pick at least 2</span>}
          </p>
          <div className="flex gap-2">
            <MirrorButton variant="ghost" onClick={compare.clear}>Clear</MirrorButton>
            {compare.ids.length >= 2 && (
              <Link to={`${SHOP_BASE}/compare`}>
                <MirrorButton variant="primary" tabIndex={-1}>Compare now</MirrorButton>
              </Link>
            )}
          </div>
        </div>
      )}

      <div aria-live="polite">
        {res.loading && !res.data && <SkeletonCards label="Searching products" />}
        {res.error && <ErrorState error={res.error} onRetry={res.reload} title="Couldn't load products" />}
        {res.data && items.length === 0 && (
          <EmptyState
            icon={SearchX}
            title={filtered ? "Nothing matches those filters" : "No products listed yet"}
            description={filtered ? "Try fewer filters or a different colour or size." : "Stores haven't published products yet. Check back soon."}
            action={filtered ? <MirrorButton variant="secondary" onClick={() => { setQText(""); setParams({}, { replace: true }); }}>Clear filters</MirrorButton> : null}
          />
        )}
        {items.length > 0 && (
          <>
            <p className="mb-3 text-sm text-zinc-400">
              {res.data.total ?? items.length} result{(res.data.total ?? items.length) === 1 ? "" : "s"}
              {sort && " · sorted within this page"}
            </p>
            <ul className={`grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 ${res.loading ? "opacity-60" : ""}`}>
              {items.map((item) => (
                <li key={item.id} className="contents">
                  <ProductCard item={item} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <Pagination page={page} pageSize={res.data?.pageSize || 20} total={res.data?.total || 0} onChange={(p) => setParam({ page: String(p) })} />
    </div>
  );
}
