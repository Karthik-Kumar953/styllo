import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { storeApi } from "./api.js";
import { getCartId, setCartId } from "./storage.js";

const Ctx = createContext(null);

export function useStore() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useStore must be used inside <StoreProvider>");
  return v;
}

export const storePath = (slug, sub = "") => `/store/${slug}${sub}`;

const EMPTY = { cartId: null, lines: [], itemCount: 0, subtotalPaise: 0, shippingPaise: 0, totalPaise: 0, gstPaise: 0, issues: [], canCheckout: false };

/** Tenant config plus the shopper's server-side cart. Prices always come from the server response. */
export function StoreProvider({ slug, config, children }) {
  const [cart, setCart] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [cartError, setCartError] = useState(null);
  const slugRef = useRef(slug);
  slugRef.current = slug;

  const apply = useCallback((data) => {
    if (slugRef.current !== slug) return data;
    if (data.cartId) setCartId(slug, data.cartId);
    setCart(data);
    return data;
  }, [slug]);

  useEffect(() => {
    setCart(EMPTY);
    const id = getCartId(slug);
    if (!id) return undefined;
    const c = new AbortController();
    storeApi.cart(slug, id, c.signal).then(apply, () => {});
    return () => c.abort();
  }, [slug, apply]);

  const run = useCallback(async (fn) => {
    setBusy(true);
    setCartError(null);
    try {
      return { ok: true, cart: apply(await fn()) };
    } catch (err) {
      if (err?.status === 404 && err.code === "not_found") setCartId(slug, null);
      setCartError(err?.message || "Couldn't update your cart.");
      return { ok: false, error: err };
    } finally {
      setBusy(false);
    }
  }, [apply, slug]);

  const value = useMemo(() => ({
    slug,
    config,
    cart,
    busy,
    cartError,
    clearCartError: () => setCartError(null),
    addItem: (variantId, qty = 1) => run(() => storeApi.addItem(slug, getCartId(slug), variantId, qty)),
    setQty: (variantId, qty) => run(() => storeApi.setQty(slug, getCartId(slug), variantId, qty)),
    removeItem: (variantId) => run(() => storeApi.removeItem(slug, getCartId(slug), variantId)),
    refreshCart: () => run(() => storeApi.cart(slug, getCartId(slug))),
    resetCart: () => {
      setCartId(slug, null);
      setCart(EMPTY);
    },
  }), [slug, config, cart, busy, cartError, run]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
