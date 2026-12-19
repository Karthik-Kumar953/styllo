import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Loader2, Tag } from "lucide-react";
import { api } from "../platform/apiClient.js";
import { safeReturnPath } from "./entry.js";

// Re-exported for existing importers; the implementation lives in entry.js.
export { safeReturnPath };

const API_BASE = (typeof import.meta !== "undefined" && import.meta.env && import.meta.env.VITE_API_URL) || "";

/** Product images may be served by the API ("/api/marketplace/products/:id/image/0"). */
export function resolveImage(src) {
  if (typeof src !== "string" || !src) return null;
  if (src.startsWith("/api/")) return `${API_BASE}${src}`;
  return /^https:\/\//.test(src) ? src : null;
}

/**
 * Product context for a try-on started elsewhere: the stylist, kiosk or shop "Try on" button
 * (router state) or the developer SDK (?session=ts_...). It shows WHICH product the shopper is
 * trying on, where its photo is used, and a way back. It carries no customer data. The product's
 * photo may be used as the shirt photo (see productPreload.js), but previews still need consent
 * and a press of Generate.
 *
 * `entry` comes from parseMirrorEntry (validated); `preload` is the useProductPreload status.
 */
export default function TryOnContext({ entry, preload, garmentSource, onDropProduct, canDropProduct }) {
  const { session, productId, returnTo } = entry;
  const [loaded, setLoaded] = useState({ key: "", product: null, failure: null });
  const key = session ? `s:${session}` : productId ? `p:${productId}` : "";

  useEffect(() => {
    if (!key) return undefined;
    const ctrl = new AbortController();
    const path = session ? `/api/v1/tryon-sessions/${encodeURIComponent(session)}/context` : `/api/marketplace/products/${encodeURIComponent(productId)}`;
    api
      .get(path, { signal: ctrl.signal, auth: false })
      .then((data) => {
        const p = data && data.product ? data.product : data;
        if (!p || !p.name) throw new Error("no product");
        setLoaded({
          key,
          failure: null,
          product: {
            name: String(p.name),
            brand: p.brand ? String(p.brand) : "",
            merchant: (data && data.merchantName) || p.merchantName || "",
            image: resolveImage(p.image || (Array.isArray(p.images) ? p.images[0] : null)),
            demo: Boolean(p.demo),
          },
        });
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        setLoaded({ key, product: null, failure: err && err.status === 410 ? "expired" : "unavailable" });
      });
    return () => ctrl.abort();
  }, [key, session, productId]);

  // A different product (or link) never shows the previous one's details while loading.
  const current = loaded.key === key ? loaded : { product: null, failure: null };
  const product = current.product;
  const expired = current.failure === "expired" || preload?.note?.code === "expired";

  if (!key && !returnTo) return null;

  const usingProduct = Boolean(garmentSource);
  const shop = garmentSource ? garmentSource.shop || garmentSource.label || product?.merchant || "the store" : "";
  const loading = preload?.phase === "loading";
  const failedNote = preload?.phase === "failed" && !expired ? preload.note?.message : null;

  return (
    <div className="relative z-10 mx-auto w-full max-w-[1600px] px-4 pt-3 sm:px-6">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm">
        {product?.image ? (
          <img src={product.image} alt="" className="h-12 w-12 flex-none rounded-lg object-cover" />
        ) : (
          <Tag className="h-5 w-5 flex-none text-cyan-300" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          {expired ? (
            <p className="text-amber-200" role="status">
              This try-on link has expired. You can still try on any garment you photograph.
            </p>
          ) : product ? (
            <>
              <p className="font-medium text-white">
                Trying on: {product.name}
                {product.brand ? <span className="text-white/60"> · {product.brand}</span> : null}
                {product.demo ? <span className="ml-2 rounded bg-amber-400/15 px-1.5 py-0.5 text-xs text-amber-200">Demo product</span> : null}
              </p>
              <p className="text-white/60" role="status">
                {product.merchant ? `From ${product.merchant}. ` : ""}
                {usingProduct
                  ? `Product photo from ${shop} is being used as your shirt photo. The preview is an AI concept, not a guarantee of fit.`
                  : loading
                    ? "Loading product photo…"
                    : failedNote || "Photograph this garment as your garment photo. The preview is an AI concept, not a guarantee of fit."}
              </p>
            </>
          ) : (
            <p className="text-white/60" role="status">
              {loading ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" /> Loading product photo…
                </span>
              ) : failedNote ? (
                failedNote
              ) : (
                <>
                  {current.failure ? "Product details are unavailable. " : ""}You can still try on any garment you photograph.
                </>
              )}
            </p>
          )}
          {usingProduct && canDropProduct && onDropProduct ? (
            <button
              type="button"
              onClick={onDropProduct}
              className="mt-1 min-h-11 cursor-pointer text-white/80 underline hover:text-white focus-visible:outline-2 focus-visible:outline-primary-300"
            >
              Use my own shirt photo instead
            </button>
          ) : null}
        </div>
        {returnTo ? (
          <Link to={returnTo} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/15 px-3 text-white/80 hover:text-white">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back
          </Link>
        ) : null}
      </div>
    </div>
  );
}
