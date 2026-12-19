import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, ScanFace, ShoppingBag } from "lucide-react";
import { api, makeIdempotencyKey } from "../platform/apiClient.js";
import { useApi } from "../platform/useApi.js";
import { useAuth } from "../platform/auth.jsx";
import { PATHS } from "../platform/paths.js";
import { Badge, DemoBadge, ErrorState, FormField, Skeleton, TextInput, formatMoney } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { CompareToggle, ProductImage, SHOP_BASE, WishlistButton } from "./parts.jsx";
import { normalizeProduct, priceBounds, totalAvailable } from "./shopModel.js";
import { formatDistance } from "./geo.js";

function track(type, productId) {
  // Analytics only: failures must never get in the shopper's way.
  api.post("/api/marketplace/events", { type, productId }).catch(() => {});
}

export default function ProductDetail() {
  const { id } = useParams();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const here = useLocation();
  const q = useApi((signal) => api.get(`/api/marketplace/products/${id}`, { signal }), [id]);
  const product = useMemo(() => (q.data ? normalizeProduct(q.data) : null), [q.data]);
  const [imgIdx, setImgIdx] = useState(0);
  const viewed = useRef(null);

  useEffect(() => {
    if (product && viewed.current !== id) {
      viewed.current = id;
      track("view", id);
    }
  }, [product, id]);
  useEffect(() => setImgIdx(0), [id]);

  if (q.loading && !product) return <DetailSkeleton />;
  if (q.error)
    return q.error.status === 404 ? (
      <ErrorState title="Product not found" error={{ message: "It may have been unpublished by the store." }} />
    ) : (
      <ErrorState error={q.error} onRetry={q.reload} title="Couldn't load this product" />
    );
  if (!product) return null;

  const bounds = priceBounds(product.variants);
  const image = product.images[imgIdx] ?? product.images[0] ?? null;
  const tryOn = () => {
    track("try_on", id);
    // Router state only: Mirror re-validates all of it. The variant is the one named in ?variant=, if it exists.
    const wanted = search.get("variant");
    const variantId = wanted && product.variants.some((v) => v.id === wanted) ? wanted : undefined;
    navigate(PATHS.mirror, { state: { productId: id, variantId, image: product.images[0] ?? null, returnTo: here.pathname } });
  };

  return (
    <div className="flex flex-col gap-6">
      <Link to={SHOP_BASE} className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm text-zinc-400 hover:text-white focus-visible:outline-2 focus-visible:outline-primary-300">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to shop
      </Link>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_26rem]">
        <div className="flex flex-col gap-3">
          <div className="glass relative overflow-hidden rounded-2xl">
            <ProductImage src={image} alt={product.name} className="aspect-[4/5] max-h-[70vh] w-full" />
            {product.demo && <DemoBadge className="absolute left-3 top-3" />}
          </div>
          {product.images.length > 1 && (
            <ul className="flex gap-2 overflow-x-auto" aria-label="Product photos">
              {product.images.map((src, i) => (
                <li key={src + i}>
                  <button
                    type="button"
                    onClick={() => setImgIdx(i)}
                    aria-label={`Photo ${i + 1}`}
                    aria-current={i === imgIdx}
                    className={`block h-16 w-14 cursor-pointer overflow-hidden rounded-lg border focus-visible:outline-2 focus-visible:outline-primary-300 ${i === imgIdx ? "border-primary-400" : "border-white/10"}`}
                  >
                    <ProductImage src={src} alt="" className="h-full w-full" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-5">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-primary-300">{[product.brand, product.category].filter(Boolean).join(" · ")}</p>
            <h1 className="mt-1 font-display text-2xl font-bold text-white sm:text-3xl">{product.name}</h1>
            <p className="mt-2 text-lg font-semibold text-zinc-100">
              {!bounds ? "Price not listed" : bounds.min === bounds.max ? formatMoney(bounds.min, product.variants[0]?.currency) : `${formatMoney(bounds.min, product.variants[0]?.currency)} – ${formatMoney(bounds.max, product.variants[0]?.currency)}`}
            </p>
          </div>
          {product.description && <p className="text-sm leading-relaxed text-zinc-300">{product.description}</p>}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            {[["Fabric", product.fabric], ["Pattern", product.pattern], ["Colours", product.colors.join(", ")]]
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k}>
                  <dt className="text-xs text-zinc-500">{k}</dt>
                  <dd className="text-zinc-200">{v}</dd>
                </div>
              ))}
          </dl>

          <div className="flex flex-wrap items-center gap-2">
            <MirrorButton variant="primary" icon={ScanFace} onClick={tryOn}>
              Try on in Mirror
            </MirrorButton>
            <WishlistButton productId={id} name={product.name} className="glass" />
            <CompareToggle productId={id} name={product.name} />
          </div>

          <ReservePanel product={product} initialVariant={search.get("variant")} onChanged={q.reload} />
        </div>
      </div>
    </div>
  );
}

function ReservePanel({ product, initialVariant, onChanged }) {
  const auth = useAuth();
  const navigate = useNavigate();
  const loc = useLocation();
  const [variantId, setVariantId] = useState(null);
  const [storeId, setStoreId] = useState(null);
  const [qty, setQty] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const keyRef = useRef({ sig: "", key: "" });

  const variants = product.variants;
  const variant = variants.find((v) => v.id === variantId) ?? null;
  const stores = variant?.stores ?? [];
  const store = stores.find((s) => s.storeId === storeId) ?? null;
  const maxQty = store?.available ?? 0;

  useEffect(() => {
    if (variantId || !variants.length) return;
    const match = initialVariant && variants.find((v) => v.id === initialVariant);
    if (match) setVariantId(match.id);
    else if (variants.length === 1) setVariantId(variants[0].id);
  }, [variants, variantId, initialVariant]);

  const qtyNum = Number(qty);
  const qtyValid = Number.isInteger(qtyNum) && qtyNum >= 1 && qtyNum <= maxQty;
  const isCustomer = auth.isAuthenticated && auth.role === "customer";

  async function reserve() {
    if (!variant || !store || !qtyValid) return;
    const sig = `${variant.id}|${store.storeId}|${qtyNum}`;
    // Same choice = same key, so a retry after a dropped connection can't double-reserve.
    if (keyRef.current.sig !== sig) keyRef.current = { sig, key: makeIdempotencyKey("res") };
    setBusy(true);
    setError(null);
    try {
      const data = await api.post("/api/marketplace/reservations", {
        variantId: variant.id,
        storeId: store.storeId,
        qty: qtyNum,
        idempotencyKey: keyRef.current.key,
      });
      const reservation = data.reservation ?? data;
      keyRef.current = { sig: "", key: "" };
      navigate(`${SHOP_BASE}/reservations/${reservation._id ?? reservation.id}`, {
        state: { reservation, productName: product.name, variant: { size: variant.size, color: variant.color, sku: variant.sku }, storeName: store.storeName },
      });
    } catch (err) {
      setError(err.message);
      setBusy(false);
      onChanged?.(); // stock may have changed; refresh what we show
    }
  }

  if (!variants.length) {
    return <Notice tone="info">This product has no variants listed yet, so it can't be reserved.</Notice>;
  }

  return (
    <section aria-labelledby="reserve-h" className="glass flex flex-col gap-4 rounded-2xl p-4">
      <div>
        <h2 id="reserve-h" className="font-display text-lg font-semibold text-white">Reserve and collect</h2>
        <p className="text-xs text-zinc-500">We hold it for you at the store for 24 hours. You pay in store.</p>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-xs font-semibold text-zinc-300">1. Choose a size and colour</legend>
        <div role="radiogroup" aria-label="Variants" className="flex flex-wrap gap-2">
          {variants.map((v) => {
            const total = totalAvailable(v);
            const out = total === 0;
            const selected = v.id === variantId;
            return (
              <label
                key={v.id}
                className={`flex min-h-11 cursor-pointer flex-col justify-center rounded-xl border px-3 py-1 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary-300 ${
                  selected ? "border-primary-400/70 bg-primary-600/20 text-white" : "border-white/10 text-zinc-300 hover:bg-white/[0.04]"
                } ${out ? "opacity-50" : ""}`}
              >
                <input
                  type="radio"
                  name="variant"
                  className="sr-only"
                  checked={selected}
                  onChange={() => {
                    setVariantId(v.id);
                    setStoreId(null);
                    setQty("1");
                  }}
                />
                <span className="font-semibold">{[v.size, v.color].filter(Boolean).join(" · ") || v.sku}</span>
                <span className="text-xs text-zinc-400">
                  {v.price === null ? "Price not listed" : formatMoney(v.price, v.currency)}
                  {out ? " · out of stock" : ""}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {variant && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-xs font-semibold text-zinc-300">2. Choose a store</legend>
          {stores.length === 0 ? (
            <Notice tone="info">Store availability for this variant isn't listed, so it can't be reserved.</Notice>
          ) : (
            <div role="radiogroup" aria-label="Stores" className="flex flex-col gap-2">
              {stores.map((s) => {
                const out = !s.available;
                return (
                  <label
                    key={s.storeId}
                    className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary-300 ${
                      s.storeId === storeId ? "border-primary-400/70 bg-primary-600/20" : "border-white/10 hover:bg-white/[0.04]"
                    } ${out ? "cursor-not-allowed opacity-50" : ""}`}
                  >
                    <span className="flex items-center gap-3">
                      <input
                        type="radio"
                        name="store"
                        disabled={out}
                        checked={s.storeId === storeId}
                        onChange={() => {
                          setStoreId(s.storeId);
                          setQty("1");
                        }}
                        className="accent-primary-500"
                      />
                      <span>
                        <span className="block text-zinc-100">{s.storeName}</span>
                        {s.distanceKm !== null && <span className="block text-xs text-zinc-500">{formatDistance(s.distanceKm)} away</span>}
                      </span>
                    </span>
                    <Badge tone={out ? "neutral" : "success"}>{out ? "Out of stock" : `${s.available} available`}</Badge>
                  </label>
                );
              })}
            </div>
          )}
        </fieldset>
      )}

      {store && (
        <FormField label="3. Quantity" hint={`Up to ${maxQty} at this store.`} error={qty !== "" && !qtyValid ? `Choose 1 to ${maxQty}.` : undefined}>
          <TextInput inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d]/g, ""))} className="w-28" />
        </FormField>
      )}

      {error && (
        <Notice tone="error" role="alert">
          {error}
        </Notice>
      )}

      {auth.loading ? null : isCustomer ? (
        <MirrorButton variant="primary" icon={ShoppingBag} onClick={reserve} disabled={busy || !variant || !store || !qtyValid}>
          {busy ? "Reserving…" : "Reserve for collection"}
        </MirrorButton>
      ) : auth.isAuthenticated ? (
        <Notice tone="info">You're signed in as {auth.role}. Reserving needs a shopper account.</Notice>
      ) : (
        <div className="flex flex-col gap-2">
          <Link to={`${PATHS.login}?next=${encodeURIComponent(loc.pathname + loc.search)}`}>
            <MirrorButton variant="primary" className="w-full" tabIndex={-1}>
              Sign in to reserve
            </MirrorButton>
          </Link>
          <p className="text-center text-xs text-zinc-500">
            New here? <Link to={`${PATHS.register}&next=${encodeURIComponent(loc.pathname + loc.search)}`} className="text-primary-300 underline-offset-2 hover:underline">Create a shopper account</Link>
          </p>
        </div>
      )}
    </section>
  );
}

function DetailSkeleton() {
  return (
    <div role="status" className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_26rem]">
      <span className="sr-only">Loading product…</span>
      <Skeleton className="aspect-[4/5] w-full" />
      <div className="flex flex-col gap-3">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-9 w-3/4" />
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-40 w-full" />
      </div>
    </div>
  );
}
