/** Local wishlist and compare list. sessionStorage only, product ids only. */
const WISH_KEY = "styllo.wishlist";
const COMPARE_KEY = "styllo.compare";
export const MAX_COMPARE = 4;
export const MIN_COMPARE = 2;

function read(storage, key) {
  try {
    const v = JSON.parse(storage.getItem(key) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function write(storage, key, ids) {
  try {
    storage.setItem(key, JSON.stringify(ids));
  } catch {
    /* ignore */
  }
}
const ss = () => (typeof sessionStorage !== "undefined" ? sessionStorage : { getItem: () => null, setItem: () => {} });

export const getWishlist = (storage = ss()) => read(storage, WISH_KEY);
export function toggleWishlist(id, storage = ss()) {
  const list = read(storage, WISH_KEY);
  const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  write(storage, WISH_KEY, next);
  return next;
}
export const getCompare = (storage = ss()) => read(storage, COMPARE_KEY);
/** Returns { ids, full } — `full` is true when the add was refused. */
export function toggleCompare(id, storage = ss()) {
  const list = read(storage, COMPARE_KEY);
  if (list.includes(id)) {
    const ids = list.filter((x) => x !== id);
    write(storage, COMPARE_KEY, ids);
    return { ids, full: false };
  }
  if (list.length >= MAX_COMPARE) return { ids: list, full: true };
  const ids = [...list, id];
  write(storage, COMPARE_KEY, ids);
  return { ids, full: false };
}
export const clearCompare = (storage = ss()) => write(storage, COMPARE_KEY, []);
