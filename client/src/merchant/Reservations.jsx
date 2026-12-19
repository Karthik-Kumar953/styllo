import { useMemo, useState } from "react";
import { CalendarClock } from "lucide-react";
import { api } from "../platform/apiClient.js";
import { useApi } from "../platform/useApi.js";
import { ConfirmDialog, DataTable, EmptyState, ErrorState, PageHeader } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { ReservationStatus, asItems, formatDateTime, idOf, useStores } from "./common.jsx";
import { nextActions } from "./reservationFlow.js";

const FILTERS = ["all", "active", "collected", "cancelled"];

export default function Reservations() {
  const q = useApi((signal) => api.get("/api/merchant/reservations", { signal }), []);
  const stores = useStores();
  const [filter, setFilter] = useState("active");
  const [pending, setPending] = useState(null); // { reservation, status }
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const all = asItems(q.data, "reservations");
  const rows = useMemo(
    () =>
      all.filter((r) =>
        filter === "all" ? true : filter === "active" ? !["collected", "cancelled", "expired"].includes(r.status) : r.status === filter,
      ),
    [all, filter],
  );

  async function apply() {
    const { reservation, status } = pending;
    setBusy(true);
    setMessage(null);
    try {
      await api.patch(`/api/merchant/reservations/${idOf(reservation)}`, { status });
      setMessage({ tone: "success", text: `Reservation marked ${status}.` });
      setPending(null);
      q.reload();
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
      setPending(null);
    } finally {
      setBusy(false);
    }
  }

  const confirmCopy = {
    collected: "Mark as collected? This records the sale as picked up and can't be undone.",
    cancelled: "Cancel this reservation? The held stock is released back to the store.",
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Orders" title="Reservations" description="Shoppers reserve online and collect in store. Move each one through confirmed, ready and collected." />
      <div role="group" aria-label="Filter reservations" className="flex flex-wrap gap-1">
        {FILTERS.map((f) => (
          <button
            key={f}
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={`min-h-11 cursor-pointer rounded-xl px-4 text-sm font-semibold capitalize focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300 ${
              filter === f ? "bg-primary-600/25 text-white ring-1 ring-primary-400/40" : "text-zinc-400 hover:bg-white/[0.05]"
            }`}
          >
            {f}
          </button>
        ))}
      </div>
      <div aria-live="polite">{message && <Notice tone={message.tone} role={message.tone === "error" ? "alert" : "status"}>{message.text}</Notice>}</div>
      {q.error ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : (
        <DataTable
          caption="Reservations"
          loading={q.loading && !q.data}
          rows={rows}
          columns={[
            { key: "id", header: "Reservation", render: (r) => <span className="font-mono text-xs">{String(idOf(r) ?? "").slice(-8) || "—"}</span> },
            { key: "item", header: "Item", render: (r) => (
              <div>
                <p className="font-medium text-white">{r.productName || r.product?.name || "Item no longer listed"}</p>
                <p className="text-xs text-zinc-500">{[r.variant?.sku ?? r.sku, r.variant?.size ?? r.size, r.variant?.color ?? r.color].filter(Boolean).join(" · ")}</p>
                {r.itemListed === false && <p className="text-xs text-amber-300">No longer listed</p>}
              </div>
            ) },
            { key: "qty", header: "Qty", align: "right", render: (r) => r.qty ?? r.quantity ?? "—" },
            { key: "store", header: "Store", render: (r) => r.storeName || stores.nameOf(r.storeId) },
            { key: "customer", header: "Customer", render: (r) => r.customerName || r.customer?.name || "Customer" },
            { key: "expiresAt", header: "Hold expires", render: (r) => formatDateTime(r.expiresAt) },
            { key: "status", header: "Status", render: (r) => <ReservationStatus status={r.status} /> },
            {
              key: "actions",
              header: <span className="sr-only">Actions</span>,
              render: (r) => (
                <div className="flex flex-wrap justify-end gap-1">
                  {nextActions(r.status).map((a) => (
                    <MirrorButton
                      key={a.status}
                      variant={a.status === "cancelled" ? "ghost" : "secondary"}
                      className={a.status === "cancelled" ? "text-red-300" : ""}
                      onClick={() => (confirmCopy[a.status] ? setPending({ reservation: r, status: a.status }) : setPending({ reservation: r, status: a.status, direct: true }))}
                    >
                      {a.label}
                    </MirrorButton>
                  ))}
                </div>
              ),
            },
          ]}
          empty={
            <EmptyState
              icon={CalendarClock}
              title={filter === "active" ? "No active reservations" : `No ${filter} reservations`}
              description="When shoppers reserve your products they appear here."
            />
          }
        />
      )}
      <ConfirmDialog
        open={Boolean(pending)}
        danger={pending?.status === "cancelled"}
        title={pending ? `Mark ${pending.status}?` : ""}
        message={pending ? confirmCopy[pending.status] ?? `Move this reservation to ${pending.status}.` : ""}
        confirmLabel={pending ? `Mark ${pending.status}` : "Confirm"}
        busy={busy}
        onConfirm={apply}
        onCancel={() => setPending(null)}
      />
    </div>
  );
}
