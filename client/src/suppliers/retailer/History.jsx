import { useState } from "react";
import { Link } from "react-router-dom";
import { useApi } from "../../platform/useApi.js";
import { DataTable, EmptyState, ErrorState, PageHeader, SelectInput, TextInput } from "../../platform/ui/index.jsx";
import { Notice } from "../../mirror/ui.jsx";
import { Field, OrderStatus, asItems, dateLabel, get, rupees } from "../common.jsx";
import { BASE, PO_STATUS_LABEL } from "../logic.js";

/** Procurement history: totals are summed from recorded orders only. */
export default function History() {
  const [f, setF] = useState({ status: "", supplierId: "", from: "", to: "" });
  const q = useApi((signal) => get("/history", signal, f), [f.status, f.supplierId, f.from, f.to]);
  const s = q.data?.summary;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Procurement" title="History" description="What you bought, from whom, and what it cost." />
      <form className="glass grid gap-3 rounded-2xl p-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => e.preventDefault()} aria-label="Filter history">
        <Field label="Status"><SelectInput value={f.status} onChange={set("status")}><option value="">All</option>{Object.entries(PO_STATUS_LABEL).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}</SelectInput></Field>
        <Field label="Supplier"><SelectInput value={f.supplierId} onChange={set("supplierId")}><option value="">All</option>{(s?.suppliers || []).map((x) => (<option key={x.supplierId} value={x.supplierId}>{x.supplierName}</option>))}</SelectInput></Field>
        <Field label="From"><TextInput type="date" value={f.from} onChange={set("from")} /></Field>
        <Field label="To"><TextInput type="date" value={f.to} onChange={set("to")} /></Field>
      </form>
      {q.error ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : (
        <>
          {s && (
            <dl className="grid gap-3 sm:grid-cols-3">
              <div className="glass rounded-2xl p-4"><dt className="text-xs text-zinc-500">Orders</dt><dd className="text-2xl font-bold text-white">{s.orders}</dd></div>
              <div className="glass rounded-2xl p-4"><dt className="text-xs text-zinc-500">Delivered spend</dt><dd className="text-2xl font-bold text-white">{rupees(s.deliveredSpendPaise)}</dd></div>
              <div className="glass rounded-2xl p-4"><dt className="text-xs text-zinc-500">In flight (sent to shipped)</dt><dd className="text-2xl font-bold text-white">{rupees(s.inFlightPaise)}</dd></div>
            </dl>
          )}
          {s && s.suppliers.length > 0 && (
            <DataTable
              caption="By supplier"
              rows={s.suppliers}
              rowKey={(r) => r.supplierId}
              columns={[
                { key: "n", header: "Supplier", render: (r) => r.supplierName },
                { key: "o", header: "Orders", align: "right", render: (r) => r.orders },
                { key: "d", header: "Delivered", align: "right", render: (r) => r.delivered },
                { key: "s", header: "Delivered spend", align: "right", render: (r) => rupees(r.deliveredSpendPaise) },
              ]}
            />
          )}
          <DataTable
            caption="Orders"
            loading={q.loading && !q.data}
            rows={asItems(q.data)}
            empty={<EmptyState title="Nothing here yet" description="Purchase orders you create will be listed here." />}
            columns={[
              { key: "po", header: "Order", render: (o) => <Link className="font-medium text-primary-300 underline-offset-2 hover:underline" to={`${BASE}/orders/${o._id}`}>{o.poNumber}</Link> },
              { key: "supplier", header: "Supplier", render: (o) => o.supplierName },
              { key: "status", header: "Status", render: (o) => <OrderStatus status={o.status} /> },
              { key: "created", header: "Created", render: (o) => dateLabel(o.createdAt) },
              { key: "total", header: "Landed total", align: "right", render: (o) => rupees(o.totals.landedTotalPaise) },
            ]}
          />
          {s && <Notice>{s.basis}</Notice>}
        </>
      )}
    </div>
  );
}
