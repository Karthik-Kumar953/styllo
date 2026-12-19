import { useState } from "react";
import { FileText } from "lucide-react";
import { useApi } from "../../platform/useApi.js";
import { Badge, Button, DataTable, EmptyState, ErrorState, FormField, Modal, Notice, PageHeader, Pagination, SelectInput, TextInput } from "../../platform/ui/index.jsx";
import { adminApi, makeIdempotencyKey, openHtmlInNewTab } from "../api.js";
import { formatDate, formatPaise, STATUS_LABEL } from "../format.js";
import { SaveStatus, SandboxNote, useSave } from "./common.jsx";

const TONE = { pending_payment: "warning", paid: "info", packed: "info", shipped: "info", delivered: "success", cancelled: "neutral", refunded: "neutral" };
const NEXT = { paid: "packed", packed: "shipped", shipped: "delivered" };
const NEXT_LABEL = { packed: "Mark packed", shipped: "Mark shipped", delivered: "Mark delivered" };
const REFUNDABLE = ["paid", "packed", "shipped", "delivered"];

function OrderDetail({ order, onChanged }) {
  const { saving, error, saved, save } = useSave();
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [refundAmount, setRefundAmount] = useState("");
  const [reason, setReason] = useState("");
  const [refundKey] = useState(() => makeIdempotencyKey("refund"));
  const next = NEXT[order.status];
  const remaining = order.pricing.totalPaise - order.refundedPaise;

  return (
    <div className="flex flex-col gap-4 text-sm">
      <SandboxNote />
      <div className="flex flex-wrap items-center gap-2"><Badge tone={TONE[order.status]}>{STATUS_LABEL[order.status]}</Badge><span className="text-zinc-400">Placed {formatDate(order.createdAt)}</span></div>
      <section aria-label="Customer"><h3 className="font-semibold text-white">{order.customer.name}</h3><p className="text-zinc-400">{order.customer.email}{order.customer.phone ? ` · ${order.customer.phone}` : ""}</p><p className="text-zinc-400">{[order.shipping.line1, order.shipping.line2, order.shipping.city, order.shipping.state, order.shipping.pincode].filter(Boolean).join(", ")}</p></section>
      <ul className="flex flex-col gap-1">{order.lines.map((l) => <li key={l.variantId} className="flex justify-between gap-3"><span>{l.qty} × {l.name} <span className="text-zinc-500">{[l.size, l.color, l.sku].filter(Boolean).join(" · ")}</span></span><span className="tabular-nums">{formatPaise(l.linePaise)}</span></li>)}</ul>
      <dl className="grid gap-1 border-t border-white/10 pt-2">
        <div className="flex justify-between"><dt>Shipping</dt><dd>{formatPaise(order.pricing.shippingPaise)}</dd></div>
        <div className="flex justify-between"><dt>GST included</dt><dd>{formatPaise(order.pricing.gstPaise)}</dd></div>
        <div className="flex justify-between font-semibold text-white"><dt>Total</dt><dd>{formatPaise(order.pricing.totalPaise)}</dd></div>
        {order.refundedPaise > 0 && <div className="flex justify-between"><dt>Refunded (sandbox)</dt><dd>{formatPaise(order.refundedPaise)}</dd></div>}
      </dl>
      <ol className="flex flex-col gap-0.5 text-xs text-zinc-400" aria-label="Timeline">{order.timeline.map((t, i) => <li key={i}>{formatDate(t.at)} — {STATUS_LABEL[t.status] || t.status}{t.note ? ` (${t.note})` : ""}</li>)}</ol>

      {next && (
        <div className="flex flex-wrap items-end gap-2">
          {next === "shipped" && (<><FormField label="Carrier"><TextInput value={carrier} onChange={(e) => setCarrier(e.target.value)} maxLength={60} /></FormField><FormField label="Tracking number"><TextInput value={tracking} onChange={(e) => setTracking(e.target.value)} maxLength={60} /></FormField></>)}
          <Button variant="primary" disabled={saving} onClick={() => save(async () => { await adminApi.setStatus(order._id, { status: next, ...(next === "shipped" ? { carrier, trackingNumber: tracking } : {}) }); onChanged(); })}>{NEXT_LABEL[next]}</Button>
        </div>
      )}
      {order.status === "pending_payment" && <Button variant="danger" disabled={saving} onClick={() => save(async () => { await adminApi.setStatus(order._id, { status: "cancelled" }); onChanged(); })}>Cancel unpaid order</Button>}

      {order.invoice && <div><Button icon={FileText} onClick={() => save(async () => openHtmlInNewTab(await adminApi.invoice(order._id)))}>Open invoice {order.invoice.number}</Button></div>}

      {REFUNDABLE.includes(order.status) && remaining > 0 && (
        <form className="grid gap-3 rounded-xl border border-white/10 p-3" onSubmit={(e) => { e.preventDefault(); save(async () => { await adminApi.refund(order._id, { idempotencyKey: refundKey, reason, ...(refundAmount ? { amountPaise: Math.round(Number(refundAmount) * 100) } : {}) }); onChanged(); }); }}>
          <h3 className="font-semibold text-white">Sandbox refund</h3>
          <Notice tone="warning" role="note">No real money moves. Leave the amount empty to refund the remaining {formatPaise(remaining)}. A full refund before shipping also puts the items back in stock.</Notice>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Amount (₹)" hint={`Up to ${formatPaise(remaining)}`}><TextInput inputMode="decimal" value={refundAmount} onChange={(e) => setRefundAmount(e.target.value.replace(/[^0-9.]/g, ""))} /></FormField>
            <FormField label="Reason"><TextInput value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></FormField>
          </div>
          <div><Button type="submit" variant="danger" disabled={saving}>Refund (sandbox)</Button></div>
        </form>
      )}
      <SaveStatus saved={saved} error={error} />
    </div>
  );
}

export default function OrdersTab() {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState(null);
  const res = useApi((signal) => adminApi.orders({ status: status || undefined, page, pageSize: 20 }, signal), [status, page]);
  const items = res.data?.items || [];
  const open = items.find((o) => o._id === openId);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow="Store" title="Online orders" description="Orders placed on your storefront. Stock is reserved at checkout and sold when payment succeeds." />
      <SandboxNote />
      <FormField label="Status" className="max-w-xs">
        <SelectInput value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All orders</option>
          {Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </SelectInput>
      </FormField>
      {res.error ? <ErrorState error={res.error} onRetry={res.reload} title="Couldn't load orders" /> : (
        <DataTable
          caption="Online orders"
          loading={res.loading && !res.data}
          rows={items}
          onRowClick={(o) => setOpenId(o._id)}
          empty={<EmptyState title="No orders yet" description="When shoppers check out on your storefront, their sandbox orders appear here." />}
          columns={[
            { key: "orderNo", header: "Order", render: (o) => <button type="button" className="font-semibold text-primary-300 underline" onClick={(e) => { e.stopPropagation(); setOpenId(o._id); }}>{o.orderNo}</button> },
            { key: "createdAt", header: "Placed", render: (o) => formatDate(o.createdAt) },
            { key: "customer", header: "Customer", render: (o) => o.customer.name },
            { key: "status", header: "Status", render: (o) => <Badge tone={TONE[o.status]}>{STATUS_LABEL[o.status]}</Badge> },
            { key: "total", header: "Total", align: "right", render: (o) => formatPaise(o.pricing.totalPaise) },
          ]}
        />
      )}
      {res.data && <Pagination page={page} pageSize={20} total={res.data.total} onChange={setPage} />}
      <Modal open={Boolean(open)} onClose={() => setOpenId(null)} title={open ? `Order ${open.orderNo}` : ""} size="lg">
        {open && <OrderDetail key={`${open._id}-${open.status}-${open.refundedPaise}`} order={open} onChanged={res.reload} />}
      </Modal>
    </div>
  );
}
