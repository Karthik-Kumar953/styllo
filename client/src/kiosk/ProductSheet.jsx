import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, DoorOpen, Heart, ScanFace } from "lucide-react";
import { DemoBadge, ErrorState, Modal, Skeleton } from "../platform/ui/index.jsx";
import { ProductImage } from "../marketplace/parts.jsx";
import { Notice } from "../mirror/ui.jsx";
import { kioskApi } from "./kioskApi.js";
import { dispatchKiosk } from "./kioskStore.js";
import { isShortlisted, shortlistFull } from "./kioskSession.js";
import { useKioskProducts } from "./useKioskProducts.js";
import { BigButton, FOCUS, money, noticeText, toShortlistItem } from "./ui.jsx";
import { KIOSK_RUN } from "./constants.js";

/**
 * Product detail for the kiosk: sizes with live availability at THIS store,
 * shortlist, "Try on in Mirror" and a trial-room request for a chosen size.
 */
export default function ProductSheet({ productId, session, highlightVariantId, onClose }) {
  const ids = useMemo(() => (productId ? [productId] : []), [productId]);
  const { products, loading, error, reload } = useKioskProducts(ids);
  const product = products[0];
  const navigate = useNavigate();
  const [variantId, setVariantId] = useState(null);
  const [imgIdx, setImgIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const listed = session.shortlist.find((i) => i.productId === productId);
  useEffect(() => {
    setVariantId(highlightVariantId || listed?.variantId || null);
    setImgIdx(0);
    setMessage(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, highlightVariantId]);

  const chosen = product?.variants.find((v) => v.variantId === variantId) || null;
  const inList = productId ? isShortlisted(session, productId) : false;
  const myRequest = chosen && session.requests.find((r) => r.variantId === chosen.variantId && ["pending", "ready"].includes(r.status));

  function toggleShortlist() {
    if (!product) return;
    if (inList) {
      dispatchKiosk({ type: "SHORTLIST_REMOVE", productId });
      return;
    }
    if (shortlistFull(session)) {
      dispatchKiosk({ type: "SHORTLIST_ADD", item: toShortlistItem(product, variantId) }); // sets the "full" notice
      setMessage({ tone: "warning", text: noticeText({ kind: "shortlist_full" }) });
      return;
    }
    dispatchKiosk({ type: "SHORTLIST_ADD", item: toShortlistItem(product, variantId) });
    kioskApi.event("shortlist", productId).catch(() => {});
  }

  function pickVariant(id) {
    setVariantId(id);
    if (inList) dispatchKiosk({ type: "SHORTLIST_VARIANT", productId, variantId: id });
  }

  function tryOn() {
    kioskApi.event("try_on", productId).catch(() => {});
    onClose();
    navigate("/mirror", { state: { kiosk: true, productId, variantId: variantId || undefined, image: product.image, storeId: product.storeId, returnTo: KIOSK_RUN } });
  }

  async function requestTrial() {
    if (!chosen) return;
    setBusy(true);
    setMessage(null);
    try {
      const request = await kioskApi.createRequest(productId, chosen.variantId);
      dispatchKiosk({ type: "REQUEST_ADD", request });
      setMessage({ tone: "success", text: `Request sent. Show code ${request.ticket} to a staff member. We will mark it ready when your room is set up.` });
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
      reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={product?.name || "Product"} size="lg">
      {loading && !product ? (
        <div role="status" className="flex flex-col gap-3">
          <span className="sr-only">Loading</span>
          <Skeleton className="h-64 w-full" />
        </div>
      ) : error ? (
        <ErrorState error={error} onRetry={reload} title="Couldn't load this item" />
      ) : !product ? (
        <Notice tone="warning">This item is no longer listed at this store.</Notice>
      ) : (
        <div className="grid gap-5 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
          <div className="flex flex-col gap-2">
            <div className="glass relative overflow-hidden rounded-2xl">
              <ProductImage src={product.images[imgIdx] || product.image} alt={product.name} className="aspect-[4/5] w-full" />
              {product.demo && <DemoBadge className="absolute left-2 top-2" />}
            </div>
            {product.images.length > 1 && (
              <ul className="flex gap-2 overflow-x-auto" aria-label="Photos">
                {product.images.slice(0, 5).map((src, i) => (
                  <li key={src + i}>
                    <button type="button" aria-label={`Photo ${i + 1}`} aria-current={i === imgIdx} onClick={() => setImgIdx(i)} className={`block h-14 w-12 cursor-pointer overflow-hidden rounded-lg border ${FOCUS} ${i === imgIdx ? "border-primary-400" : "border-white/10"}`}>
                      <ProductImage src={src} alt="" className="h-full w-full" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            <div>
              <p className="text-sm text-zinc-400">{[product.brand, product.category, product.fabric, product.pattern].filter(Boolean).join(" · ")}</p>
              <p className="mt-1 font-display text-2xl font-bold text-white">{chosen ? money(chosen.price, chosen.currency) : <>From {money(product.priceFrom, product.currency)}</>}</p>
              {product.description && <p className="mt-2 text-base text-zinc-300">{product.description}</p>}
            </div>

            <fieldset>
              <legend className="mb-2 text-sm font-semibold text-zinc-200">Size at this store</legend>
              <div className="flex flex-wrap gap-2">
                {product.variants.map((v) => {
                  const selected = v.variantId === variantId;
                  return (
                    <button
                      key={v.variantId}
                      type="button"
                      aria-pressed={selected}
                      disabled={!v.inStock}
                      onClick={() => pickVariant(v.variantId)}
                      className={`flex min-h-14 min-w-20 cursor-pointer flex-col items-center justify-center rounded-xl border px-4 py-2 text-base font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS} ${
                        selected ? "border-primary-400 bg-primary-600/25 text-white" : "border-white/15 bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
                      }`}
                    >
                      <span>{v.size || v.color || v.sku}</span>
                      <span className="text-xs font-normal text-zinc-400">{v.inStock ? `${v.available} in stock` : "Out of stock"}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <div aria-live="polite">{message && <Notice tone={message.tone} role={message.tone === "error" ? "alert" : "status"}>{message.text}</Notice>}</div>

            <div className="grid gap-3 sm:grid-cols-2">
              <BigButton variant={inList ? "secondary" : "primary"} icon={inList ? Check : Heart} onClick={toggleShortlist} aria-pressed={inList}>
                {inList ? "On your shortlist" : "Add to shortlist"}
              </BigButton>
              <BigButton variant="secondary" icon={ScanFace} onClick={tryOn} disabled={!product.inStock && !inList}>
                Try on in Mirror
              </BigButton>
              <BigButton
                variant="secondary"
                icon={DoorOpen}
                onClick={requestTrial}
                disabled={busy || !chosen || !chosen.inStock || Boolean(myRequest)}
                className="sm:col-span-2"
              >
                {myRequest ? `Trial room requested · code ${myRequest.ticket}` : busy ? "Sending…" : chosen ? `Ask for a trial room in size ${chosen.size || "this"}` : "Pick a size to ask for a trial room"}
              </BigButton>
            </div>
            <p className="text-xs text-zinc-500">A trial-room request does not hold stock. It tells staff which size to bring to a fitting room.</p>
          </div>
        </div>
      )}
    </Modal>
  );
}
