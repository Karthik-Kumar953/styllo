import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useApi } from "../platform/useApi.js";
import { storeApi } from "./api.js";
import { storePath, useStore } from "./StoreContext.jsx";
import { SfButton, SfCard, SfField, SfNotice, SfSelect, Spinner } from "./ui.jsx";
import { ProductImage } from "./ProductCard.jsx";
import { useDocumentMeta } from "./useDocumentMeta.js";
import { formatPaise } from "./format.js";

export default function ProductPage() {
  const { id } = useParams();
  const { slug, config, addItem, busy, cartError } = useStore();
  const navigate = useNavigate();
  const res = useApi((signal) => storeApi.product(slug, id, signal), [slug, id]);
  const p = res.data;
  const [variantId, setVariantId] = useState(null);
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [image, setImage] = useState(0);

  const variant = useMemo(() => (p ? p.variants.find((v) => v.variantId === variantId) || p.variants.find((v) => v.inStock) || p.variants[0] : null), [p, variantId]);
  useDocumentMeta(p ? `${p.name} | ${config.name}` : null, p ? (p.description || `${p.name} at ${config.name}`).slice(0, 160) : null);

  if (res.loading) return <Spinner label="Loading product" />;
  if (res.error || !p) {
    return (
      <div className="py-16 text-center">
        <p className="mb-3 text-lg font-semibold">We couldn't find that product.</p>
        <Link to={storePath(slug, "/products")} className="underline">Back to the shop</Link>
      </div>
    );
  }
  const max = Math.max(1, Math.min(variant?.available || 1, 10));

  async function add() {
    if (!variant) return;
    const r = await addItem(variant.variantId, qty);
    if (r.ok) setAdded(true);
  }

  return (
    <article className="grid gap-8 md:grid-cols-2">
      <div>
        <div className="aspect-[4/5] overflow-hidden rounded-xl" style={{ background: "var(--sf-surface)" }}>
          <ProductImage src={p.images[image]} alt={p.name} />
        </div>
        {p.images.length > 1 && (
          <ul className="mt-3 flex gap-2" aria-label="Product photos">
            {p.images.map((src, i) => (
              <li key={src}>
                <button type="button" onClick={() => setImage(i)} aria-label={`Photo ${i + 1}`} aria-current={i === image} className="h-16 w-14 overflow-hidden rounded-lg" style={{ border: i === image ? "2px solid var(--sf-primary)" : "1px solid transparent" }}>
                  <ProductImage src={src} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-col gap-4">
        <div>
          {p.brand && <p className="text-sm font-semibold uppercase tracking-wide opacity-70">{p.brand}</p>}
          <h1 className="text-3xl font-bold">{p.name}</h1>
          {variant && <p className="mt-2 text-2xl font-extrabold">{formatPaise(variant.pricePaise)} <span className="text-xs font-normal opacity-75">incl. GST</span></p>}
        </div>
        {p.description && <p className="leading-relaxed">{p.description}</p>}
        <dl className="grid grid-cols-2 gap-2 text-sm">
          {p.fabric && (<><dt className="opacity-70">Fabric</dt><dd>{p.fabric}</dd></>)}
          {p.pattern && (<><dt className="opacity-70">Pattern</dt><dd>{p.pattern}</dd></>)}
          {p.colors.length > 0 && (<><dt className="opacity-70">Colours</dt><dd>{p.colors.join(", ")}</dd></>)}
        </dl>
        <SfCard className="flex flex-col gap-3">
          <SfField label="Variant">
            <SfSelect value={variant?.variantId || ""} onChange={(e) => { setVariantId(e.target.value); setQty(1); setAdded(false); }}>
              {p.variants.map((v) => (
                <option key={v.variantId} value={v.variantId} disabled={!v.inStock}>
                  {[v.size, v.color].filter(Boolean).join(" / ") || v.sku} — {formatPaise(v.pricePaise)}{v.inStock ? "" : " (out of stock)"}
                </option>
              ))}
            </SfSelect>
          </SfField>
          <SfField label="Quantity">
            <SfSelect value={qty} onChange={(e) => { setQty(Number(e.target.value)); setAdded(false); }} disabled={!variant?.inStock}>
              {Array.from({ length: max }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
            </SfSelect>
          </SfField>
          {variant?.inStock ? <p className="text-xs opacity-80">{variant.available < 10 ? `${variant.available} in stock` : "In stock"}</p> : <SfNotice tone="warning">This variant is out of stock.</SfNotice>}
          <SfButton onClick={add} disabled={busy || !variant?.inStock}>{busy ? "Adding…" : "Add to cart"}</SfButton>
          {cartError && <SfNotice tone="error" role="alert">{cartError}</SfNotice>}
          {added && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>Added to your cart.</span>
              <SfButton variant="secondary" onClick={() => navigate(storePath(slug, "/cart"))}>View cart</SfButton>
            </div>
          )}
        </SfCard>
        <p className="text-xs opacity-75">Prices and stock are confirmed by the store when you check out. Sandbox — no real payments.</p>
      </div>
    </article>
  );
}
