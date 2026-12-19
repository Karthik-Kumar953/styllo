import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Plus, Sparkles } from "lucide-react";
import { useAuth } from "../../platform/auth.jsx";
import { useApi } from "../../platform/useApi.js";
import { ConfirmDialog, DataTable, EmptyState, ErrorState, Modal, PageHeader, SelectInput, TextArea, TextInput } from "../../platform/ui/index.jsx";
import { MirrorButton, Notice, PanelCard } from "../../mirror/ui.jsx";
import { Field, ItemsEditor, RequestStatus, asItems, dateLabel, get, post, rupees } from "../common.jsx";
import { BASE, canApproveRequests, canCreateOrders, itemsToPayload, kindLabel, parseRupees } from "../logic.js";

function NewRequest({ onCreated, onClose }) {
  const [kind, setKind] = useState("garment");
  const [rows, setRows] = useState([{ description: "", qty: "", unit: "", specs: "" }]);
  const [supplierId, setSupplierId] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [suggested, setSuggested] = useState(null);
  const sup = useApi((signal) => get("/directory", signal, { kind, respondingOnly: "1", pageSize: 50 }), [kind]);

  async function prefill() {
    setError(null);
    try {
      const r = await get("/requests/prefill");
      if (!r.items.length) {
        setError("The reorder suggestions do not call for any purchase right now. They need at least 5 recorded sales over 7 or more days.");
        return;
      }
      setKind("garment");
      setRows(r.items.map((i) => ({ description: i.description, qty: String(i.qty), unit: "pcs", specs: "", variantId: i.variantId })));
      setSuggested(r);
    } catch (err) {
      setError(err.message);
    }
  }

  async function submit(e) {
    e.preventDefault();
    const it = itemsToPayload(rows, kind);
    setErrors(it.errors);
    if (!it.ok) return;
    setBusy(true);
    setError(null);
    try {
      await post("/requests", { catalogType: kind, items: it.items, supplierId: supplierId || undefined, note: note.trim() || undefined, source: suggested ? "reorder_suggestion" : undefined });
      onCreated();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={() => !busy && onClose()} title="New purchase request" size="lg"
      footer={<><MirrorButton variant="ghost" onClick={onClose} disabled={busy}>Cancel</MirrorButton><MirrorButton variant="primary" onClick={submit} disabled={busy}>{busy ? "Submitting…" : "Submit for approval"}</MirrorButton></>}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Buying">
            <SelectInput value={kind} onChange={(e) => { setKind(e.target.value); setSupplierId(""); setSuggested(null); setRows([{ description: "", qty: "", unit: "", specs: "" }]); }}>
              <option value="garment">Finished garments</option>
              <option value="material">Raw materials and fabrics</option>
            </SelectInput>
          </Field>
          <Field label="Supplier (optional)" hint="You can choose or change it when the order is created.">
            <SelectInput value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">Decide later</option>
              {asItems(sup.data).map((s) => (<option key={s._id} value={s._id}>{s.name}</option>))}
            </SelectInput>
          </Field>
        </div>
        {kind === "garment" && (
          <div>
            <MirrorButton variant="secondary" icon={Sparkles} onClick={prefill}>Prefill from reorder suggestions</MirrorButton>
            {suggested && <p className="mt-2 text-xs text-zinc-400">Prefilled {suggested.items.length} item(s) from your sales over the last {suggested.windowDays} days with a {suggested.leadTimeDays}-day lead time. Edit freely before submitting.</p>}
          </div>
        )}
        <ItemsEditor rows={rows} onChange={setRows} catalogType={kind} errors={errors} />
        <Field label="Note for the owner"><TextArea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
        {error && <Notice tone="error" role="alert">{error}</Notice>}
      </form>
    </Modal>
  );
}

function CreateOrder({ request, onClose, onCreated }) {
  const navigate = useNavigate();
  const quoted = Boolean(request.quoteId);
  const sup = useApi((signal) => get("/directory", signal, { kind: request.catalogType, respondingOnly: "1", pageSize: 50 }), [request.catalogType], { enabled: !quoted });
  const [supplierId, setSupplierId] = useState(request.supplierId || "");
  const [prices, setPrices] = useState({});
  const [shipping, setShipping] = useState("");
  const [tax, setTax] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function create() {
    setError(null);
    const body = { requestId: request._id };
    if (!quoted) {
      if (!supplierId) return setError("Choose the supplier.");
      body.supplierId = supplierId;
      body.prices = [];
      for (const it of request.items) {
        const p = parseRupees(prices[it._id]);
        if (p === null || p <= 0) return setError(`Enter the agreed price for "${it.description}".`);
        body.prices.push({ itemId: it._id, unitPrice: p });
      }
      if (shipping !== "") {
        const s = parseRupees(shipping);
        if (s === null) return setError("Shipping must be a rupee amount.");
        body.shipping = s;
      }
      if (tax !== "") body.taxPercent = Number(tax);
    }
    setBusy(true);
    try {
      const o = await post("/orders", body);
      onCreated?.();
      navigate(`${BASE}/orders/${o._id}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={() => !busy && onClose()} title="Create purchase order" size="lg"
      footer={<><MirrorButton variant="ghost" onClick={onClose} disabled={busy}>Cancel</MirrorButton><MirrorButton variant="primary" onClick={create} disabled={busy}>{busy ? "Creating…" : "Create draft order"}</MirrorButton></>}>
      <div className="flex flex-col gap-4">
        <Notice>This creates a draft. The supplier sees nothing until you send it from the order page.</Notice>
        {quoted ? (
          <p className="text-sm text-zinc-300">Prices come from the chosen quotation ({rupees(request.quoteSnapshot?.landedTotalPaise)} landed). If it has expired since, creating the order will be refused.</p>
        ) : (
          <>
            <Field label="Supplier" required>
              <SelectInput value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">Choose…</option>
                {asItems(sup.data).map((s) => (<option key={s._id} value={s._id}>{s.name}</option>))}
              </SelectInput>
            </Field>
            <p className="text-xs text-zinc-400">No quotation is attached, so enter the unit prices you agreed with the supplier.</p>
            {request.items.map((it) => (
              <Field key={it._id} label={`${it.description}: ${it.qty} ${it.unit}. Agreed unit price (₹)`} required>
                <TextInput inputMode="decimal" value={prices[it._id] || ""} onChange={(e) => setPrices({ ...prices, [it._id]: e.target.value })} />
              </Field>
            ))}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Shipping (₹)"><TextInput inputMode="decimal" value={shipping} onChange={(e) => setShipping(e.target.value)} /></Field>
              <Field label="Tax rate (%)"><TextInput inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value)} /></Field>
            </div>
          </>
        )}
        {error && <Notice tone="error" role="alert">{error}</Notice>}
      </div>
    </Modal>
  );
}

export default function Requests() {
  const { role } = useAuth();
  const q = useApi((signal) => get("/requests", signal), []);
  const [creating, setCreating] = useState(false);
  const [ordering, setOrdering] = useState(null);
  const [rejecting, setRejecting] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const owner = canApproveRequests(role);

  async function act(fn, ok) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: "success", text: ok });
      q.reload();
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
      setRejecting(null);
      setCancelling(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Procurement"
        title="Purchase requests"
        description={owner ? "Team members raise requests; you approve or reject them. Only approved requests can become purchase orders." : "Raise a request when you need stock. The owner approves it before anything is ordered."}
        actions={<MirrorButton variant="primary" icon={Plus} onClick={() => setCreating(true)}>New request</MirrorButton>}
      />
      <div aria-live="polite">{msg && <Notice tone={msg.tone} role={msg.tone === "error" ? "alert" : "status"}>{msg.text}</Notice>}</div>
      {q.error ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : (
        <DataTable
          caption="Purchase requests"
          loading={q.loading && !q.data}
          rows={asItems(q.data)}
          empty={<EmptyState title="No purchase requests" description="Create one yourself, prefill it from reorder suggestions, or turn a supplier quotation into a request." />}
          columns={[
            { key: "items", header: "Items", render: (r) => (<div className="max-w-xs"><p className="text-xs text-zinc-500">{kindLabel(r.catalogType)} · {r.source.replace("_", " ")}</p><ul>{r.items.slice(0, 3).map((i) => (<li key={i._id} className="truncate">{i.qty} {i.unit} · {i.description}</li>))}</ul>{r.items.length > 3 && <p className="text-xs text-zinc-500">+{r.items.length - 3} more</p>}</div>) },
            { key: "supplier", header: "Supplier", render: (r) => r.supplierName || <span className="text-zinc-500">Not chosen</span> },
            { key: "total", header: "Quoted total", align: "right", render: (r) => rupees(r.quoteSnapshot?.landedTotalPaise) },
            { key: "by", header: "Raised", render: (r) => `${dateLabel(r.createdAt)} (${r.requestedByRole === "merchant_owner" ? "owner" : "staff"})` },
            { key: "status", header: "Status", render: (r) => (<div><RequestStatus status={r.status} />{r.decisionNote && <p className="mt-1 text-xs text-zinc-400">“{r.decisionNote}”</p>}{r.orderId && <Link className="mt-1 block text-xs text-primary-300 underline-offset-2 hover:underline" to={`${BASE}/orders/${r.orderId}`}>View order</Link>}</div>) },
            {
              key: "actions",
              header: <span className="sr-only">Actions</span>,
              render: (r) => (
                <span className="flex flex-wrap gap-1">
                  {owner && r.status === "pending_approval" && <MirrorButton variant="primary" disabled={busy} onClick={() => act(() => post(`/requests/${r._id}/approve`, {}), "Request approved.")}>Approve</MirrorButton>}
                  {owner && r.status === "pending_approval" && <MirrorButton variant="danger" disabled={busy} onClick={() => { setReason(""); setRejecting(r); }}>Reject</MirrorButton>}
                  {canCreateOrders(role) && r.status === "approved" && <MirrorButton variant="primary" onClick={() => setOrdering(r)}>Create purchase order</MirrorButton>}
                  {["pending_approval", "approved"].includes(r.status) && <MirrorButton variant="ghost" disabled={busy} onClick={() => setCancelling(r)}>Cancel</MirrorButton>}
                </span>
              ),
            },
          ]}
        />
      )}
      {creating && <NewRequest onClose={() => setCreating(false)} onCreated={() => { setCreating(false); q.reload(); setMsg({ tone: "success", text: "Request submitted. It now waits for the owner." }); }} />}
      {ordering && <CreateOrder request={ordering} onClose={() => setOrdering(null)} onCreated={() => q.reload()} />}
      <Modal open={Boolean(rejecting)} onClose={() => setRejecting(null)} title="Reject request" size="sm"
        footer={<><MirrorButton variant="ghost" onClick={() => setRejecting(null)}>Back</MirrorButton><MirrorButton variant="danger" disabled={busy || reason.trim().length < 2} onClick={() => act(() => post(`/requests/${rejecting._id}/reject`, { note: reason.trim() }), "Request rejected.")}>Reject</MirrorButton></>}>
        <Field label="Reason" required hint="The requester will see this."><TextArea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} /></Field>
      </Modal>
      <ConfirmDialog open={Boolean(cancelling)} title="Cancel request" message="Cancel this purchase request? No order exists yet, so nothing is sent to a supplier." confirmLabel="Cancel request" danger busy={busy} onConfirm={() => act(() => post(`/requests/${cancelling._id}/cancel`, {}), "Request cancelled.")} onCancel={() => setCancelling(null)} />
    </div>
  );
}
