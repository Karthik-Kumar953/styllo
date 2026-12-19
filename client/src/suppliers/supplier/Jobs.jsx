import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useApi } from "../../platform/useApi.js";
import { DataTable, EmptyState, ErrorState, PageHeader, Skeleton } from "../../platform/ui/index.jsx";
import { Notice, PanelCard } from "../../mirror/ui.jsx";
import OrderActions from "../OrderActions.jsx";
import { History, Milestones, OrderLines, OrderStatus, ShipmentInfo, asItems, dateLabel, get, patch, rupees } from "../common.jsx";
import { BASE } from "../logic.js";

export function JobsList() {
  const q = useApi((signal) => get("/me/orders", signal), []);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Orders" title="Purchase orders" description="Orders retailers have sent you. Drafts stay private to the retailer until they send them." />
      {q.error ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : (
        <DataTable
          caption="Purchase orders"
          loading={q.loading && !q.data}
          rows={asItems(q.data)}
          empty={<EmptyState title="No orders yet" description="Orders appear once a retailer sends you a purchase order." />}
          columns={[
            { key: "po", header: "Order", render: (o) => <Link className="font-medium text-primary-300 underline-offset-2 hover:underline" to={`${BASE}/orders/${o._id}`}>{o.poNumber}</Link> },
            { key: "from", header: "From", render: (o) => o.merchantName },
            { key: "status", header: "Status", render: (o) => <OrderStatus status={o.status} /> },
            { key: "total", header: "Total", align: "right", render: (o) => rupees(o.totals.landedTotalPaise) },
            { key: "exp", header: "Expected", render: (o) => dateLabel(o.expectedDate) },
          ]}
        />
      )}
    </div>
  );
}

export function JobDetail() {
  const { id } = useParams();
  const q = useApi((signal) => get(`/me/orders/${id}`, signal), [id]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const o = q.data;
  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} />;
  if (!o) return <Skeleton className="h-64 w-full" />;

  async function updateMilestone(m, status) {
    setBusy(true);
    setMsg(null);
    try {
      await patch(`/me/orders/${o._id}/milestones/${m.key}`, { status, note: m.note });
      q.reload();
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }
  const canMilestone = ["accepted", "in_production"].includes(o.status);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={`From ${o.merchantName}`} title={o.poNumber} description={`Expected ${dateLabel(o.expectedDate)}${o.note ? ` · ${o.note}` : ""}`} actions={<span className="flex items-center gap-3"><OrderStatus status={o.status} /><Link to={`${BASE}/orders`} className="text-sm text-primary-300 underline-offset-2 hover:underline">All orders</Link></span>} />
      <OrderActions order={o} role="supplier" path="/me/orders" onDone={() => q.reload()} />
      {msg && <Notice tone={msg.tone} role="alert">{msg.text}</Notice>}
      <PanelCard eyebrow="Order" title="Items and price"><OrderLines lines={o.lines} totals={o.totals} /></PanelCard>
      {o.milestones?.length > 0 && (
        <PanelCard eyebrow="Production" title="Milestones">
          <Milestones milestones={o.milestones} onUpdate={canMilestone ? updateMilestone : undefined} busy={busy} />
          {!canMilestone && <p className="text-xs text-zinc-500">Milestones can be updated while the order is accepted or in production.</p>}
        </PanelCard>
      )}
      {o.shipment && <PanelCard eyebrow="Shipment" title="Shipment details"><ShipmentInfo shipment={o.shipment} /></PanelCard>}
      {o.cancellation && <Notice tone="warning">Cancelled by the {o.cancellation.by}: {o.cancellation.reason}</Notice>}
      <PanelCard eyebrow="Trail" title="History"><History entries={o.statusHistory} /></PanelCard>
    </div>
  );
}
