import { useApi } from "../platform/useApi.js";
import { kioskApi } from "./kioskApi.js";

/** Fresh details (variants, live availability at this store) for a few product ids. */
export function useKioskProducts(ids) {
  const key = ids.join(",");
  const q = useApi((signal) => (ids.length ? kioskApi.catalog({ ids: key }, signal) : Promise.resolve({ items: [] })), [key]);
  const byId = new Map((q.data?.items || []).map((p) => [p.productId, p]));
  return { ...q, byId, products: ids.map((id) => byId.get(id)).filter(Boolean) };
}
