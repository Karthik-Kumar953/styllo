import { useCallback, useSyncExternalStore } from "react";
import { clearCompare, getCompare, getWishlist, toggleCompare, toggleWishlist } from "./wishlist.js";
import { isValidLatLng } from "./geo.js";

/* Tiny external store so every component sees wishlist / compare / location changes. */
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

// useSyncExternalStore needs stable snapshots: cache by serialised value.
function cached(read) {
  let last = null;
  let lastKey = "";
  return () => {
    const v = read();
    const key = JSON.stringify(v);
    if (key !== lastKey) {
      lastKey = key;
      last = v;
    }
    return last;
  };
}
const wishSnap = cached(() => getWishlist());
const compareSnap = cached(() => getCompare());

export function useWishlist() {
  const ids = useSyncExternalStore(subscribe, wishSnap, () => []);
  const toggle = useCallback((id) => {
    const next = toggleWishlist(id);
    emit();
    return next.includes(id);
  }, []);
  return { ids, has: (id) => ids.includes(id), toggle };
}

export function useCompare() {
  const ids = useSyncExternalStore(subscribe, compareSnap, () => []);
  const toggle = useCallback((id) => {
    const r = toggleCompare(id);
    emit();
    return r;
  }, []);
  const clear = useCallback(() => {
    clearCompare();
    emit();
  }, []);
  return { ids, has: (id) => ids.includes(id), toggle, clear };
}

/* Location: chosen explicitly by the shopper (button or city), kept for this tab only. */
const LOC_KEY = "styllo.shop.location";
function readLoc() {
  try {
    const v = JSON.parse(sessionStorage.getItem(LOC_KEY) || "null");
    return v && isValidLatLng(v.lat, v.lng) ? { lat: v.lat, lng: v.lng, label: String(v.label || "Your location") } : null;
  } catch {
    return null;
  }
}
const locSnap = cached(readLoc);

export function useShopLocation() {
  const location = useSyncExternalStore(subscribe, locSnap, () => null);
  const setLocation = useCallback((loc) => {
    try {
      if (loc) sessionStorage.setItem(LOC_KEY, JSON.stringify(loc));
      else sessionStorage.removeItem(LOC_KEY);
    } catch {
      /* ignore */
    }
    emit();
  }, []);
  return { location, setLocation };
}
