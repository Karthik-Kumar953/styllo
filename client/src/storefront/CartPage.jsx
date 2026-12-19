import { Link } from "react-router-dom";
import { Trash2 } from "lucide-react";
import { formatPaise } from "./format.js";
import { storePath, useStore } from "./StoreContext.jsx";
import { SfButton, SfCard, SfLinkButton, SfNotice, SfSelect } from "./ui.jsx";
import { ProductImage } from "./ProductCard.jsx";
import { useDocumentMeta } from "./useDocumentMeta.js";

export function Totals({ cart }) {
  return (
    <dl className="flex flex-col gap-1.5 text-sm">
      <div className="flex justify-between"><dt>Subtotal</dt><dd>{formatPaise(cart.subtotalPaise)}</dd></div>
      <div className="flex justify-between"><dt>Shipping</dt><dd>{cart.shippingPaise ? formatPaise(cart.shippingPaise) : "Free"}</dd></div>
      <div className="flex justify-between text-xs opacity-80"><dt>GST included ({cart.ratePercent}%)</dt><dd>{formatPaise(cart.gstPaise)}</dd></div>
      <div className="mt-1 flex justify-between border-t pt-2 text-base font-extrabold" style={{ borderColor: "color-mix(in srgb, var(--sf-text) 20%, transparent)" }}>
        <dt>Total</dt><dd>{formatPaise(cart.totalPaise)}</dd>
      </div>
    </dl>
  );
}

export default function CartPage() {
  const { slug, config, cart, busy, cartError, setQty, removeItem } = useStore();
  const seo = config.seo?.cart || {};
  useDocumentMeta(seo.title || `Your cart — ${config.name}`, seo.description || null);

  if (!cart.lines.length) {
    return (
      <div className="flex flex-col items-center gap-4 py-16 text-center">
        <h1 className="text-2xl font-bold">Your cart is empty</h1>
        <SfLinkButton to={storePath(slug, "/products")}>Start shopping</SfLinkButton>
      </div>
    );
  }
  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_22rem]">
      <section aria-labelledby="cart-h">
        <h1 id="cart-h" className="mb-4 text-3xl font-bold">Your cart</h1>
        {cartError && <div className="mb-3"><SfNotice tone="error" role="alert">{cartError}</SfNotice></div>}
        {cart.issues.length > 0 && (
          <div className="mb-3"><SfNotice tone="warning" role="alert">Some items need attention before you can check out: {cart.issues.map((i) => i.message).join(" ")}</SfNotice></div>
        )}
        <ul className="flex flex-col gap-3">
          {cart.lines.map((l) => (
            <li key={l.variantId}>
              <SfCard className="flex gap-3">
                <div className="h-24 w-20 shrink-0 overflow-hidden rounded-lg"><ProductImage src={l.image} alt="" /></div>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="truncate font-semibold">{l.unavailable ? "Item no longer available" : <Link to={storePath(slug, `/product/${l.productId}`)}>{l.name}</Link>}</p>
                  {!l.unavailable && <p className="text-xs opacity-80">{[l.size, l.color].filter(Boolean).join(" / ")} · {formatPaise(l.unitPricePaise)} each</p>}
                  {l.insufficientStock && <p className="text-xs font-semibold" style={{ color: "#b91c1c" }}>{l.available ? `Only ${l.available} left.` : "Out of stock."}</p>}
                  <div className="mt-auto flex flex-wrap items-center gap-2">
                    {!l.unavailable && (
                      <label className="flex items-center gap-2 text-sm">
                        <span className="sr-only">Quantity for {l.name}</span>
                        <SfSelect value={l.qty} disabled={busy} onChange={(e) => setQty(l.variantId, Number(e.target.value))} className="!w-20">
                          {Array.from({ length: Math.max(l.qty, Math.min(l.available || 1, 10)) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                        </SfSelect>
                      </label>
                    )}
                    <SfButton variant="secondary" disabled={busy} onClick={() => removeItem(l.variantId)} aria-label={`Remove ${l.name}`}><Trash2 className="h-4 w-4" aria-hidden="true" />Remove</SfButton>
                    <span className="ml-auto font-bold">{formatPaise(l.linePaise)}</span>
                  </div>
                </div>
              </SfCard>
            </li>
          ))}
        </ul>
      </section>
      <aside aria-label="Order summary" className="h-fit lg:sticky lg:top-24">
        <SfCard className="flex flex-col gap-4">
          <h2 className="text-lg font-bold">Summary</h2>
          <Totals cart={cart} />
          <p className="text-xs opacity-75">Prices are checked again by the store at checkout. Sandbox — no real payments.</p>
          <SfLinkButton to={storePath(slug, "/checkout")} aria-disabled={!cart.canCheckout} className={cart.canCheckout ? "" : "pointer-events-none opacity-50"} tabIndex={cart.canCheckout ? undefined : -1}>
            Checkout
          </SfLinkButton>
        </SfCard>
      </aside>
    </div>
  );
}
