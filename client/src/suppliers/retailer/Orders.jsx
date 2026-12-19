import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../../platform/apiClient.js";
import { useAuth } from "../../platform/auth.jsx";
import { useApi } from "../../platform/useApi.js";
import { DataTable, DemoBadge, EmptyState, ErrorState, Modal, PageHeader, SelectInput, Skeleton, TextArea, TextInput } from "../../platform/ui/index.jsx";
import { MirrorButton, Notice, PanelCard } from "../../mirror/ui.jsx";
import { useStores } from "../../merchant/common.jsx";
import OrderActions from "../OrderActions.jsx";
import { Field, History, Milestones, OrderLines, OrderStatus, ShipmentInfo, asItems, dateLabel, get, post, rupees } from "../common.jsx";
import { BASE, PO_STATUS_LABEL, STOCK_IN_LABEL, kindLabel } from "../logic.js";

const FILTERS = ["all", "draft", "sent", "accepted", "in_production", "shipped", "delivered", "cancelled"];

export function OrdersList() {
  const [status, setStatus] = useState("all");
  const q = useApi((signal) => get("/orders", signal, { status: status === "all" ? "" : status }), [status]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Procurement" title="Purchase orders" description="Every status change is an explicit action by you or the supplier. Nothing is ordered automatically." />
      <div role="group" aria-label="Filter orders" className="flex flex-wrap gap-1">
        {FILTERS.map((f) => (
          <button key={f} aria-pressed={status === f} onClick={() => setStatus(f)} className={`min-h-11 cursor-pointer rounded-xl px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300 ${status === f ? "bg-primary-600/25 text-white ring-1 ring-primary-400/40" : "text-zinc-400 hover:bg-white/[0.05]"}`}>
            {f === "all" ? "All" : PO_STATUS_LABEL[f]}
          </button>
        ))}
      </div>
      {q.error ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : (
        <DataTable
          caption="Purchase orders"
          loading={q.loading && !q.data}
          rows={asItems(q.data)}
          empty={<EmptyState title="No purchase orders" description="Orders are created from approved purchase requests." action={<Link to={`${BASE}/requests`}><MirrorButton variant="primary" tabIndex={-1}>Purchase requests</MirrorButton></Link>} />}
          columns={[
            { key: "po", header: "Order", render: (o) => <Link className="font-medium text-primary-300 underline-offset-2 hover:underline" to={`${BASE}/orders/${o._id}`}>{o.poNumber}</Link> },
            { key: "supplier", header: "Supplier", render: (o) => <span>{o.supplierName} {o.supplierDemo && <DemoBadge />}</span> },
            { key: "kind", header: "For", render: (o) => kindLabel(o.catalogType) },
            { key: "status", header: "Status", render: (o) => <OrderStatus status={o.status} /> },
            { key: "total", header: "Landed total", align: "right", render: (o) => rupees(o.totals.landedTotalPaise) },
            { key: "exp", header: "Expected", render: (o) => dateLabel(o.expectedDate) },
          ]}
        />
      )}
    </div>
  );
}

function useVariants() {
  const q = useApi((signal) => api.get("/api/merchant/products", { signal, query: { pageSize: 50 } }), []);
  return useMemo(() => {
    const out = [];
    for (const p of asItems(q.data)) for (const v of p.variants || []) out.push({ id: v._id, label: `${p.name} / ${[v.size, v.color].filter(Boolean).join(" / ")} (${v.sku})` });
    return out;
  }, [q.data]);
}

/** Receiving form: record what arrived and, if wanted, add it to a store's stock. */
function DeliverDialog({ order, onClose, onDone }) {
  const garment = order.catalogType === "garment";
  const { stores } = useStores();
  const variants = useVariants();
  const [rows, setRows] = useState(() => order.lines.map((l) => ({ lineId: l._id, receivedQty: String(l.qty), storeId: "", variantId: l.variantId || "" })));
  const [postStock, setPostStock] = useState(garment);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (i, patch) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function submit() {
    setError(null);
    const receipts = [];
    for (const [i, r] of rows.entries()) {
      const n = Number(r.receivedQty);
      if (!Number.isInteger(n) || n < 0 || n > order.lines[i].qty) return setError(`Received quantity for "${order.lines[i].description}" must be a whole number from 0 to ${order.lines[i].qty}.`);
      const rec = { lineId: r.lineId, receivedQty: n };
      if (garment && postStock && n > 0) {
        if (r.storeId) rec.storeId = r.storeId;
        if (r.variantId) rec.variantId = r.variantId;
      }
      receipts.push(rec);
    }
    setBusy(true);
    try {
      const res = await post(`/orders/${order._id}/deliver`, { receipts, postStock: garment && postStock, note: note.trim() || undefined });
      onDone(res);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={() => !busy && onClose()} title="Confirm delivery" size="lg"
      footer={<><MirrorButton variant="ghost" onClick={onClose} disabled={busy}>Back</MirrorButton><MirrorButton variant="primary" onClick={submit} disabled={busy}>{busy ? "Saving…" : "Confirm delivery"}</MirrorButton></>}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-zinc-300">Record what actually arrived. Confirming cannot be undone.</p>
        {order.lines.map((l, i) => (
          <fieldset key={l._id} className="glass grid gap-3 rounded-xl p-3 sm:grid-cols-3">
            <legend className="sr-only">{l.description}</legend>
            <p className="text-sm font-medium text-white sm:col-span-3">{l.description} <span className="text-xs font-normal text-zinc-400">ordered {l.qty} {l.unit}</span></p>
            <Field label={`Received (${l.unit})`}><TextInput inputMode="numeric" value={rows[i].receivedQty} onChange={(e) => set(i, { receivedQty: e.target.value })} /></Field>
            {garment && postStock && (
              <>
                <Field label="Add to store"><SelectInput value={rows[i].storeId} onChange={(e) => set(i, { storeId: e.target.value })}><option value="">Decide later</option>{stores.map((s) => (<option key={s._id} value={s._id}>{s.name}</option>))}</SelectInput></Field>
                {!l.variantId && <Field label="Product variant"><SelectInput value={rows[i].variantId} onChange={(e) => set(i, { variantId: e.target.value })}><option value="">Decide later</option>{variants.map((v) => (<option key={v.id} value={v.id}>{v.label}</option>))}</SelectInput></Field>}
              </>
            )}
          </fieldset>
        ))}
        {garment ? (
          <label className="flex min-h-11 items-start gap-2 text-sm text-zinc-300">
            <input type="checkbox" className="mt-1 h-4 w-4" checked={postStock} onChange={(e) => setPostStock(e.target.checked)} />
            <span>Add the received quantities to inventory (a stock-in). If a store or variant is missing the stock-in stays pending and you can confirm it later. It is posted at most once per line.</span>
          </label>
        ) : (
          <Notice>Raw materials are not added to sellable inventory.</Notice>
        )}
        <Field label="Note (optional)"><TextArea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
        {error && <Notice tone="error" role="alert">{error}</Notice>}
      </div>
    </Modal>
  );
}

function StockInPanel({ order, onChanged }) {
  const { stores } = useStores();
  const variants = useVariants();
  const open = order.lines.filter((l) => ["pending", "not_requested"].includes(l.stockIn?.state) && l.receivedQty > 0);
  const [pick, setPick] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (order.catalogType !== "garment") return null;
  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const lines = open.map((l) => ({ lineId: l._id, storeId: pick[l._id]?.storeId || undefined, variantId: pick[l._id]?.variantId || undefined }));
      await post(`/orders/${order._id}/stock-in`, { lines });
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <PanelCard eyebrow="Inventory" title="Stock-in">
      <p className="text-sm text-zinc-300">{STOCK_IN_LABEL[order.stockInState] || "—"}</p>
      <ul className="flex flex-col gap-2 text-sm">
        {order.lines.map((l) => (
          <li key={l._id} className="glass rounded-xl px-3 py-2">
            <p className="text-white">{l.description}: {l.receivedQty} received</p>
            <p className="text-xs text-zinc-400">{STOCK_IN_LABEL[l.stockIn?.state] || l.stockIn?.state}{l.stockIn?.reason ? `. ${l.stockIn.reason}` : ""}</p>
            {open.includes(l) && (
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <Field label="Store"><SelectInput value={pick[l._id]?.storeId ?? l.stockIn?.storeId ?? ""} onChange={(e) => setPick({ ...pick, [l._id]: { ...pick[l._id], storeId: e.target.value } })}><option value="">Choose…</option>{stores.map((s) => (<option key={s._id} value={s._id}>{s.name}</option>))}</SelectInput></Field>
                <Field label="Product variant"><SelectInput value={pick[l._id]?.variantId ?? l.stockIn?.variantId ?? l.variantId ?? ""} onChange={(e) => setPick({ ...pick, [l._id]: { ...pick[l._id], variantId: e.target.value } })}><option value="">Choose…</option>{variants.map((v) => (<option key={v.id} value={v.id}>{v.label}</option>))}</SelectInput></Field>
              </div>
            )}
          </li>
        ))}
      </ul>
      {error && <Notice tone="error" role="alert">{error}</Notice>}
      {open.length > 0 && <div><MirrorButton variant="primary" onClick={confirm} disabled={busy}>{busy ? "Posting…" : "Add received stock to inventory"}</MirrorButton></div>}
    </PanelCard>
  );
}

export function OrderDetail() {
  const { id } = useParams();
  const { role } = useAuth();
  const q = useApi((signal) => get(`/orders/${id}`, signal), [id]);
  const [delivering, setDelivering] = useState(false);
  const [msg, setMsg] = useState(null);
  const o = q.data;
  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} />;
  if (!o) return <Skeleton className="h-64 w-full" />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={`${kindLabel(o.catalogType)} · ${o.supplierName}`}
        title={o.poNumber}
        description={`Expected ${dateLabel(o.expectedDate)}${o.note ? ` · ${o.note}` : ""}`}
        actions={<span className="flex items-center gap-3"><OrderStatus status={o.status} /><Link to={`${BASE}/orders`} className="text-sm text-primary-300 underline-offset-2 hover:underline">All orders</Link></span>}
      />
      {o.status === "draft" && <Notice tone="warning">This is a draft. The supplier cannot see it until you send it.</Notice>}
      <OrderActions order={o} role={role} path="/orders" onDone={() => q.reload()} onDeliver={() => setDelivering(true)} />
      {msg && <Notice tone={msg.tone} role="status">{msg.text}</Notice>}
      <PanelCard eyebrow="Order" title="Items and price"><OrderLines lines={o.lines} totals={o.totals} /></PanelCard>
      {o.milestones?.length > 0 && <PanelCard eyebrow="Production" title="Supplier milestones"><Milestones milestones={o.milestones} /></PanelCard>}
      {o.shipment && <PanelCard eyebrow="Shipment" title="Shipment details"><ShipmentInfo shipment={o.shipment} /></PanelCard>}
      {o.status === "delivered" && <StockInPanel order={o} onChanged={() => q.reload()} />}
      {o.cancellation && <Notice tone="warning">Cancelled by the {o.cancellation.by}: {o.cancellation.reason}</Notice>}
      <PanelCard eyebrow="Trail" title="History"><History entries={o.statusHistory} /></PanelCard>
      {delivering && (
        <DeliverDialog order={o} onClose={() => setDelivering(false)} onDone={(res) => { setDelivering(false); setMsg({ tone: "success", text: res.duplicate ? "Delivery was already confirmed; nothing changed." : "Delivery confirmed." }); q.reload(); }} />
      )}
    </div>
  );
}
