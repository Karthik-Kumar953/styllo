import { useEffect, useState } from "react";
import { api } from "../platform/apiClient.js";
import { entryKey } from "./entry.js";
import { normalizeImageFile, createReferenceId } from "./imageUtils.js";
import { loadProductPhoto, productReference, resolveSessionProduct } from "./productPreload.js";

const API_BASE = (typeof import.meta !== "undefined" && import.meta.env && import.meta.env.VITE_API_URL) || "";
const IDLE = { key: "", phase: "idle", note: null, candidate: null };

/**
 * Fetch the product's photo for the current Mirror visit, once per
 * (product, Mirror session). Aborts on product change, session change and
 * unmount. Failure is never an error screen: `note` says why and normal
 * garment capture simply carries on.
 */
export function useProductPreload(entry, sessionId) {
  const key = entryKey(entry);
  const [status, setStatus] = useState(IDLE);
  const { session, productId, variantId } = entry;

  useEffect(() => {
    if (!key) {
      setStatus(IDLE);
      return undefined;
    }
    const ctrl = new AbortController();
    const { signal } = ctrl;
    setStatus({ key, phase: "loading", note: null, candidate: null });
    (async () => {
      try {
        const getJson = (path, opts) => api.get(path, opts);
        const target = session
          ? await resolveSessionProduct(session, { getJson, signal })
          : { productId, variantId, shop: "" };
        const { out, meta } = await loadProductPhoto(target, {
          getJson,
          fetchImpl: (path, opts) => fetch(`${API_BASE}${path}`, { ...opts, credentials: "omit" }),
          normalize: normalizeImageFile,
          signal,
        });
        if (signal.aborted) return;
        setStatus({ key, phase: "ready", note: null, candidate: { sessionId, ref: productReference(out, createReferenceId), meta } });
      } catch (err) {
        if (signal.aborted || (err && (err.aborted || err.name === "AbortError"))) return;
        setStatus({ key, phase: "failed", note: err && err.code ? { code: err.code, message: err.message } : { code: "network", message: err?.message || "" }, candidate: null });
      }
    })();
    return () => ctrl.abort();
  }, [key, sessionId, session, productId, variantId]);

  return {
    phase: status.key === key ? status.phase : key ? "loading" : "idle",
    note: status.key === key ? status.note : null,
    candidate: status.key === key ? status.candidate : null,
  };
}
