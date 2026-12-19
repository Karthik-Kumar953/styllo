import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { DoorOpen, MonitorPlay } from "lucide-react";
import { api } from "../../platform/apiClient.js";
import { useApi } from "../../platform/useApi.js";
import { Badge, DataTable, EmptyState, ErrorState, PageHeader, SelectInput } from "../../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../../mirror/ui.jsx";
import { asItems, formatDateTime } from "../common.jsx";
import { FILTERS, newPendingIds, nextTrialActions, waitingMinutes } from "./trialFlow.js";

const POLL_MS = 10_000;
const TONE = { pending: "warning", ready: "success", collected: "neutral", unavailable: "danger", cancelled: "neutral" };

/**
 * Staff view of shoppers' trial-room requests from the store kiosks. A request is
 * only a product, size and a short code: there is no shopper identity and no
 * photo anywhere in this feature. Refreshes every 10 seconds while visible.
 */
export default function TrialRequests() {
  const [filter, setFilter] = useState("active");
  const [storeId, setStoreId] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [message, setMessage] = useState(null);
  const [announce, setAnnounce] = useState("");
  const seen = useRef(null);
  const statuses = FILTERS.find((f) => f.id === filter)?.statuses;

  const stores = useApi((signal) => api.get("/api/merchant/stores", { signal }), []);
  const q = useApi((signal) => api.get("/api/kiosk/staff/trial-requests", { query: { status: statuses, storeId: storeId || undefined }, signal }), [statuses, storeId]);

  // Poll while the tab is visible.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") q.reload();
    };
    const id = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const items = useMemo(() => asItems(q.data), [q.data]);

  // Announce new pending requests to screen readers (no sound, no browser notification).
  useEffect(() => {
    if (!q.data) return;
    if (seen.current === null) {
      seen.current = new Set(items.map((r) => r._id));
      return;
    }
    const fresh = newPendingIds(items, seen.current);
    items.forEach((r) => seen.current.add(r._id));
    if (fresh.length) setAnnounce(`${fresh.length} new trial-room ${fresh.length === 1 ? "request" : "requests"}.`);
  }, [items, q.data]);

  async function act(row, status) {
    setBusyId(row._id);
    setMessage(null);
    try {
      await api.patch(`/api/kiosk/staff/trial-requests/${row._id}`, { status });
      setMessage({ tone: "success", text: `Request ${row.ticket} marked ${status}.` });
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
    } finally {
      setBusyId(null);
      q.reload();
    }
  }

  const storeList = asItems(stores.data, "stores");
  const now = Date.now();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Fitting rooms"
        title="Trial requests"
        description="Sizes shoppers asked for at the store kiosk. Bring the piece to a fitting room, mark it ready, then collected. Requests carry no shopper details or photos."
        actions={
          <Link to="/kiosk" tabIndex={-1}>
            <MirrorButton variant="secondary" icon={MonitorPlay}>Start a kiosk</MirrorButton>
          </Link>
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Filter requests" className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={`min-h-11 cursor-pointer rounded-xl px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300 ${
                filter === f.id ? "bg-primary-600/25 text-white ring-1 ring-primary-400/40" : "text-zinc-400 hover:bg-white/[0.05]"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        {storeList.length > 1 && (
          <SelectInput aria-label="Store" value={storeId} onChange={(e) => setStoreId(e.target.value)} className="max-w-56">
            <option value="">All stores</option>
            {storeList.map((s) => (
              <option key={s._id ?? s.id} value={s._id ?? s.id}>
                {s.name}
              </option>
            ))}
          </SelectInput>
        )}
        <span className="text-xs text-zinc-500">Updates every 10 seconds</span>
      </div>
      <div className="sr-only" role="status" aria-live="polite">{announce}</div>
      <div aria-live="polite">{message && <Notice tone={message.tone} role={message.tone === "error" ? "alert" : "status"}>{message.text}</Notice>}</div>

      {q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : (
        <DataTable
          caption="Trial-room requests"
          loading={q.loading && !q.data}
          rows={items}
          columns={[
            { key: "ticket", header: "Code", render: (r) => <span className="font-mono text-base font-bold text-white">{r.ticket}</span> },
            {
              key: "item",
              header: "Item",
              render: (r) => (
                <div>
                  <p className="font-medium text-white">{r.productName}</p>
                  <p className="text-xs text-zinc-500">{[r.sku, r.color].filter(Boolean).join(" · ")}</p>
                </div>
              ),
            },
            { key: "size", header: "Size", render: (r) => <span className="text-base font-semibold text-white">{r.size || "—"}</span> },
            { key: "store", header: "Store", render: (r) => r.storeName || "—" },
            {
              key: "waiting",
              header: "Waiting",
              render: (r) => {
                const m = ["pending", "ready"].includes(r.status) ? waitingMinutes(r.createdAt, now) : null;
                return m === null ? formatDateTime(r.updatedAt) : `${m} min`;
              },
            },
            { key: "status", header: "Status", render: (r) => <Badge tone={TONE[r.status] || "neutral"}>{r.status}</Badge> },
            {
              key: "actions",
              header: <span className="sr-only">Actions</span>,
              render: (r) => (
                <div className="flex flex-wrap justify-end gap-1">
                  {nextTrialActions(r.status).map((a) => (
                    <MirrorButton key={a.status} variant={a.variant} disabled={busyId === r._id} onClick={() => act(r, a.status)} className={a.status === "cancelled" ? "text-red-300" : ""}>
                      {a.label}
                    </MirrorButton>
                  ))}
                </div>
              ),
            },
          ]}
          empty={<EmptyState icon={DoorOpen} title={filter === "active" ? "No open requests" : "Nothing here"} description="When a shopper asks for a size at a kiosk, it appears here within about 10 seconds." />}
        />
      )}
    </div>
  );
}
