import { useMemo } from "react";
import { api } from "../platform/apiClient.js";
import { useApi } from "../platform/useApi.js";
import { Badge } from "../platform/ui/index.jsx";

export const MERCHANT_BASE = "/merchant";

/** List endpoints return {items,...}; tolerate bare arrays and named keys too. */
export function asItems(data, ...keys) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  for (const k of ["items", ...keys]) if (Array.isArray(data[k])) return data[k];
  return [];
}

export function useStores() {
  const q = useApi((signal) => api.get("/api/merchant/stores", { signal }), []);
  const stores = useMemo(() => asItems(q.data, "stores"), [q.data]);
  const nameOf = (id) => stores.find((s) => (s._id ?? s.id) === id)?.name || "Unknown store";
  return { ...q, stores, nameOf };
}

export const idOf = (x) => x?._id ?? x?.id;

const RES_TONE = { collected: "success", ready: "info", confirmed: "info", cancelled: "danger", expired: "neutral" };
export function ReservationStatus({ status }) {
  return <Badge tone={RES_TONE[status] || "warning"}>{status || "unknown"}</Badge>;
}

export function priceRange(variants, fmt) {
  const prices = (variants || []).map((v) => v.price).filter((p) => typeof p === "number");
  if (!prices.length) return "—";
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  return lo === hi ? fmt(lo) : `${fmt(lo)} – ${fmt(hi)}`;
}

export function formatDateTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
