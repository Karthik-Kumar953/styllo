import { useEffect } from "react";
import { Heart, Scale, Smartphone, Trash2, X } from "lucide-react";
import { EmptyState, Badge } from "../platform/ui/index.jsx";
import { ProductImage } from "../marketplace/parts.jsx";
import { kioskApi } from "./kioskApi.js";
import { dispatchKiosk } from "./kioskStore.js";
import { canCompare } from "./kioskSession.js";
import { COMPARE_MAX, COMPARE_MIN, MAX_SHORTLIST, POLL_MS } from "./constants.js";
import { BigButton, FOCUS, money, statusLabel } from "./ui.jsx";

const STATUS_TONE = { pending: "warning", ready: "success", collected: "neutral", unavailable: "danger", cancelled: "neutral" };

/** Polls this session's own requests every 10 s while the shopper has any open. */
export function useRequestPolling(session) {
  const open = session.requests.some((r) => ["pending", "ready"].includes(r.status));
  useEffect(() => {
    if (!open || session.phase !== "active") return undefined;
    let cancelled = false;
    const tick = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const list = await kioskApi.listRequests();
        if (!cancelled) dispatchKiosk({ type: "REQUESTS_REFRESH", requests: list.items });
      } catch {
        /* keep the last known status; the next poll retries */
      }
    };
    const id = setInterval(tick, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [open, session.phase]);
}

export default function ShortlistScreen({ session, onOpen, onShare, onCompare }) {
  const { shortlist, compare, requests } = session;

  async function cancel(id) {
    try {
      const r = await kioskApi.cancelRequest(id);
      dispatchKiosk({ type: "REQUEST_ADD", request: r });
    } catch {
      /* refreshed by the next poll */
    }
  }

  if (!shortlist.length && !requests.length) {
    return (
      <EmptyState
        icon={Heart}
        title="Your shortlist is empty"
        description={`Add up to ${MAX_SHORTLIST} pieces from the catalogue or by scanning a tag. You can compare 2 to 4 of them.`}
        action={<BigButton variant="primary" onClick={() => dispatchKiosk({ type: "GO", screen: "browse" })}>Browse the store</BigButton>}
      />
    );
  }

  return (
    <section aria-label="Your shortlist" className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex flex-col gap-3">
        <h2 className="font-display text-2xl font-bold text-white">
          Shortlist <span className="text-zinc-500">({shortlist.length}/{MAX_SHORTLIST})</span>
        </h2>
        <ul className="flex flex-col gap-3">
          {shortlist.map((item) => {
            const picked = compare.includes(item.productId);
            return (
              <li key={item.productId} className="glass flex items-center gap-4 rounded-2xl p-3">
                <button type="button" onClick={() => onOpen(item.productId, item.variantId)} className={`flex min-w-0 flex-1 items-center gap-4 rounded-xl text-left ${FOCUS}`} aria-label={`${item.name}, details`}>
                  <ProductImage src={item.image} alt="" className="h-24 w-20 shrink-0 rounded-xl" />
                  <span className="min-w-0">
                    <span className="block truncate font-display text-lg font-semibold text-white">{item.name}</span>
                    <span className="block text-base text-zinc-300">{item.priceFrom != null ? `From ${money(item.priceFrom, item.currency)}` : ""}</span>
                  </span>
                </button>
                <label className="flex min-h-14 cursor-pointer items-center gap-2 rounded-xl border border-white/10 px-3 text-base text-zinc-200">
                  <input type="checkbox" className="h-6 w-6 accent-primary-500" checked={picked} onChange={() => dispatchKiosk({ type: "COMPARE_TOGGLE", productId: item.productId })} />
                  Compare
                </label>
                <button
                  type="button"
                  aria-label={`Remove ${item.name} from shortlist`}
                  onClick={() => dispatchKiosk({ type: "SHORTLIST_REMOVE", productId: item.productId })}
                  className={`flex h-14 w-14 cursor-pointer items-center justify-center rounded-xl text-zinc-400 hover:bg-white/[0.07] hover:text-white ${FOCUS}`}
                >
                  <Trash2 className="h-5 w-5" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <aside className="flex flex-col gap-4">
        <div className="glass flex flex-col gap-3 rounded-2xl p-4">
          <BigButton variant="primary" icon={Scale} disabled={!canCompare(session)} onClick={onCompare}>
            Compare {compare.length ? `(${compare.length})` : ""}
          </BigButton>
          <p className="text-xs text-zinc-400">Tick {COMPARE_MIN} to {COMPARE_MAX} pieces to compare them side by side.</p>
          <BigButton variant="secondary" icon={Smartphone} disabled={!shortlist.length} onClick={onShare}>
            Send to my phone
          </BigButton>
        </div>

        {requests.length > 0 && (
          <div className="glass flex flex-col gap-3 rounded-2xl p-4">
            <h3 className="font-display text-lg font-semibold text-white">Trial-room requests</h3>
            <ul className="flex flex-col gap-2" aria-live="polite">
              {requests.map((r) => (
                <li key={r._id} className="flex items-center gap-3 rounded-xl bg-white/[0.04] p-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-semibold text-white">{r.productName}</p>
                    <p className="text-sm text-zinc-400">
                      Size {r.size || "—"} · code <span className="font-mono text-zinc-200">{r.ticket}</span>
                    </p>
                    <Badge tone={STATUS_TONE[r.status] || "neutral"} className="mt-1">{statusLabel(r.status)}</Badge>
                    {r.note && <p className="mt-1 text-sm text-zinc-300">{r.note}</p>}
                  </div>
                  {["pending", "ready"].includes(r.status) && (
                    <button type="button" aria-label={`Cancel request for ${r.productName}`} onClick={() => cancel(r._id)} className={`flex h-12 w-12 cursor-pointer items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.07] hover:text-white ${FOCUS}`}>
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <p className="text-xs text-zinc-500">Staff update these as they set up your room. This list is cleared with your session.</p>
          </div>
        )}
      </aside>
    </section>
  );
}
