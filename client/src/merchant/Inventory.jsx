import { useMemo, useState } from "react";
import { PackageSearch } from "lucide-react";
import { api, makeIdempotencyKey } from "../platform/apiClient.js";
import { useApi } from "../platform/useApi.js";
import { Badge, DataTable, EmptyState, ErrorState, FormField, Modal, PageHeader, SelectInput, TextArea, TextInput } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { asItems, formatDateTime, idOf, useStores } from "./common.jsx";
import { REASONS, buildDelta } from "./inventoryMath.js";

const TABS = [
  ["stock", "Stock"],
  ["movements", "Movement history"],
  ["reorder", "Reorder suggestions"],
];

export default function Inventory() {
  const [tab, setTab] = useState("stock");
  const stores = useStores();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Stock" title="Inventory" description="Stock is tracked per store. Every change is recorded with a reason." />
      <div role="tablist" aria-label="Inventory views" className="flex flex-wrap gap-1">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            role="tab"
            id={`inv-tab-${key}`}
            aria-selected={tab === key}
            aria-controls={`inv-panel-${key}`}
            onClick={() => setTab(key)}
            className={`min-h-11 cursor-pointer rounded-xl px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300 ${
              tab === key ? "bg-primary-600/25 text-white ring-1 ring-primary-400/40" : "text-zinc-400 hover:bg-white/[0.05]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`inv-panel-${tab}`} aria-labelledby={`inv-tab-${tab}`}>
        {tab === "stock" && <StockTab stores={stores} />}
        {tab === "movements" && <MovementsTab stores={stores} />}
        {tab === "reorder" && <ReorderTab stores={stores} />}
      </div>
    </div>
  );
}

function StockTab({ stores }) {
  const [storeId, setStoreId] = useState("");
  const [low, setLow] = useState(false);
  const [search, setSearch] = useState("");
  const [adjust, setAdjust] = useState(null);
  const [toast, setToast] = useState(null);
  const q = useApi(
    (signal) => api.get("/api/merchant/inventory", { signal, query: { storeId, lowStock: low ? 1 : undefined } }),
    [storeId, low],
  );
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return asItems(q.data, "rows").filter(
      (r) =>
        (!storeId || r.storeId === storeId) &&
        (!low || (typeof r.lowStockThreshold === "number" && r.available <= r.lowStockThreshold)) &&
        (!needle || [r.sku, r.productName, r.size, r.color].some((t) => (t || "").toLowerCase().includes(needle))),
    );
  }, [q.data, storeId, low, search]);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-[14rem_minmax(0,1fr)_auto] sm:items-center">
        <SelectInput aria-label="Store" value={storeId} onChange={(e) => setStoreId(e.target.value)}>
          <option value="">All stores</option>
          {stores.stores.map((s) => (
            <option key={idOf(s)} value={idOf(s)}>
              {s.name}
            </option>
          ))}
        </SelectInput>
        <TextInput type="search" aria-label="Search stock" placeholder="Search SKU or product" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-zinc-300">
          <input type="checkbox" checked={low} onChange={(e) => setLow(e.target.checked)} className="h-4 w-4 accent-primary-500" />
          Low stock only
        </label>
      </div>
      <div aria-live="polite">{toast && <Notice tone={toast.tone}>{toast.text}</Notice>}</div>
      {q.error ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : (
        <DataTable
          caption="Stock by variant and store"
          loading={q.loading && !q.data}
          rows={rows}
          rowKey={(r) => `${r.variantId}:${r.storeId}`}
          columns={[
            { key: "productName", header: "Product", render: (r) => <span className="font-medium text-white">{r.productName}</span> },
            { key: "sku", header: "SKU", render: (r) => <span className="font-mono text-xs">{r.sku}</span> },
            { key: "variant", header: "Variant", render: (r) => [r.size, r.color].filter(Boolean).join(" · ") || "—" },
            { key: "store", header: "Store", render: (r) => stores.nameOf(r.storeId) },
            { key: "onHand", header: "On hand", align: "right" },
            { key: "reserved", header: "Reserved", align: "right" },
            {
              key: "available",
              header: "Available",
              align: "right",
              render: (r) => (
                <span className="inline-flex items-center justify-end gap-2">
                  {typeof r.lowStockThreshold === "number" && r.available <= r.lowStockThreshold && <Badge tone="warning">Low</Badge>}
                  {r.available}
                </span>
              ),
            },
            {
              key: "adjust",
              header: <span className="sr-only">Adjust</span>,
              render: (r) => (
                <MirrorButton variant="secondary" onClick={() => setAdjust(r)}>
                  Adjust<span className="sr-only"> stock for {r.sku}</span>
                </MirrorButton>
              ),
            },
          ]}
          empty={
            <EmptyState
              icon={PackageSearch}
              title={low ? "No low-stock items" : "No stock records yet"}
              description={low ? "Nothing is at or below its low-stock threshold." : "Create products and stores, then record opening stock with Adjust."}
            />
          }
        />
      )}
      {adjust && (
        <AdjustModal
          row={adjust}
          storeName={stores.nameOf(adjust.storeId)}
          onClose={() => setAdjust(null)}
          onDone={(text) => {
            setAdjust(null);
            setToast({ tone: "success", text });
            q.reload();
          }}
        />
      )}
    </div>
  );
}

function AdjustModal({ row, storeName, onClose, onDone }) {
  const [reason, setReason] = useState("stock_in");
  const [direction, setDirection] = useState("up");
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // One key per attempt: a retry after a network failure can't double-apply.
  const [key] = useState(() => makeIdempotencyKey("adj"));

  async function submit(e) {
    e.preventDefault();
    const built = buildDelta({ reason, direction, qty, onHand: row.onHand, reserved: row.reserved });
    if (built.error) {
      setError(built.error);
      return;
    }
    if (reason === "adjustment" && !note.trim()) {
      setError("Add a short note explaining the adjustment.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.post("/api/merchant/inventory/adjust", {
        variantId: row.variantId,
        storeId: row.storeId,
        delta: built.delta,
        reason,
        ...(note.trim() ? { note: note.trim() } : {}),
        idempotencyKey: key,
      });
      onDone(`${row.sku}: stock ${built.delta > 0 ? "increased" : "reduced"} by ${Math.abs(built.delta)}.`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Adjust stock · ${row.sku}`}
      size="sm"
      footer={
        <>
          <MirrorButton variant="ghost" onClick={onClose} disabled={busy}>Cancel</MirrorButton>
          <MirrorButton variant="primary" type="submit" form="adjust-form" disabled={busy}>
            {busy ? "Saving…" : "Apply"}
          </MirrorButton>
        </>
      }
    >
      <form id="adjust-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <p className="text-sm text-zinc-400">
          {row.productName} · {[row.size, row.color].filter(Boolean).join(" · ")} at {storeName}. On hand {row.onHand}, reserved {row.reserved}.
        </p>
        <FormField label="Reason" required>
          <SelectInput value={reason} onChange={(e) => setReason(e.target.value)}>
            {REASONS.map((r) => (
              <option key={r.value} value={r.value}>{r.label}</option>
            ))}
          </SelectInput>
        </FormField>
        {reason === "adjustment" && (
          <fieldset className="flex gap-4">
            <legend className="mb-1 text-xs font-semibold text-zinc-300">Direction</legend>
            {[["up", "Add stock"], ["down", "Remove stock"]].map(([v, l]) => (
              <label key={v} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-zinc-200">
                <input type="radio" name="dir" checked={direction === v} onChange={() => setDirection(v)} className="accent-primary-500" />
                {l}
              </label>
            ))}
          </fieldset>
        )}
        <FormField label="Quantity" required>
          <TextInput inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus />
        </FormField>
        <FormField label="Note" required={reason === "adjustment"} hint="Optional except for manual adjustments.">
          <TextArea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
        </FormField>
        {error && <Notice tone="error" role="alert">{error}</Notice>}
      </form>
    </Modal>
  );
}

function MovementsTab({ stores }) {
  const q = useApi((signal) => api.get("/api/merchant/inventory/movements", { signal }), []);
  const rows = asItems(q.data, "movements");
  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} />;
  return (
    <DataTable
      caption="Stock movements"
      loading={q.loading}
      rows={rows}
      columns={[
        { key: "createdAt", header: "When", render: (r) => formatDateTime(r.createdAt ?? r.at) },
        { key: "sku", header: "SKU", render: (r) => <span className="font-mono text-xs">{r.sku ?? "—"}</span> },
        { key: "productName", header: "Product", render: (r) => r.productName ?? "—" },
        { key: "store", header: "Store", render: (r) => (r.storeId ? stores.nameOf(r.storeId) : "—") },
        {
          key: "delta",
          header: "Change",
          align: "right",
          render: (r) => (
            <span className={r.delta > 0 ? "text-emerald-300" : "text-red-300"}>{r.delta > 0 ? `+${r.delta}` : r.delta}</span>
          ),
        },
        { key: "reason", header: "Reason", render: (r) => REASONS.find((x) => x.value === r.reason)?.label ?? r.reason ?? "—" },
        { key: "note", header: "Note", render: (r) => r.note || "—" },
      ]}
      empty={<EmptyState title="No movements yet" description="Stock changes appear here once you adjust stock or reservations are collected." />}
    />
  );
}

function ReorderTab({ stores }) {
  const q = useApi((signal) => api.get("/api/merchant/reorder-suggestions", { signal }), []);
  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} />;
  const rows = asItems(q.data, "suggestions");
  const overall = q.data && !Array.isArray(q.data) && q.data.insufficientData;
  return (
    <div className="flex flex-col gap-4">
      <Notice tone="info">
        Suggestions use recorded stock movements only. Where there isn't enough history we say so instead of guessing.
      </Notice>
      {overall && <Notice tone="warning">Insufficient data: not enough recorded sales or movements to suggest reorder quantities yet.</Notice>}
      <DataTable
        caption="Reorder suggestions"
        loading={q.loading}
        rows={rows}
        rowKey={(r) => `${r.variantId}:${r.storeId}`}
        columns={[
          { key: "productName", header: "Product", render: (r) => r.productName ?? "—" },
          { key: "sku", header: "SKU", render: (r) => <span className="font-mono text-xs">{r.sku ?? "—"}</span> },
          { key: "store", header: "Store", render: (r) => (r.storeId ? stores.nameOf(r.storeId) : "—") },
          { key: "onHand", header: "On hand", align: "right", render: (r) => r.onHand ?? "—" },
          {
            key: "suggestedQty",
            header: "Suggested order",
            align: "right",
            render: (r) =>
              r.insufficientData || typeof r.suggestedQty !== "number" ? <Badge tone="neutral">Insufficient data</Badge> : r.suggestedQty,
          },
          { key: "reason", header: "Why", render: (r) => r.reason ?? "—" },
        ]}
        empty={!overall && <EmptyState title="Nothing to reorder" description="No variants need restocking based on recorded data." />}
      />
    </div>
  );
}
