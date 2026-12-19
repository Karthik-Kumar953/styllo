import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useApi } from "../../platform/useApi.js";
import { Badge, DemoBadge, ErrorState, PageHeader, Skeleton } from "../../platform/ui/index.jsx";
import { MirrorButton, Notice, PanelCard } from "../../mirror/ui.jsx";
import { dateLabel, get, post, rupees } from "../common.jsx";
import { BASE, QUOTE_ISSUE_LABEL, kindLabel } from "../logic.js";

/** Quotation comparison. Every number is computed by the server from the quotations; nothing is estimated. */
export default function RfqCompare() {
  const { id } = useParams();
  const navigate = useNavigate();
  const cmp = useApi((signal) => get(`/rfqs/${id}/comparison`, signal), [id]);
  const rfqQ = useApi((signal) => get(`/rfqs/${id}`, signal), [id]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  if (cmp.error) return <ErrorState error={cmp.error} onRetry={cmp.reload} />;
  if (!cmp.data || !rfqQ.data) return <Skeleton className="h-64 w-full" />;
  const { rfq, rows, basis } = cmp.data;
  const waiting = rfqQ.data.suppliers.filter((s) => !s.quoted);

  async function toRequest(row) {
    setBusy(true);
    setMsg(null);
    try {
      await post("/requests", { rfqId: rfq._id, quoteId: row.quoteId, note: `Quotation from ${row.supplierName}` });
      navigate(`${BASE}/requests`);
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
      setBusy(false);
    }
  }

  async function setStatus(action) {
    setBusy(true);
    try {
      await post(`/rfqs/${rfq._id}/${action}`, {});
      cmp.reload();
      rfqQ.reload();
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={kindLabel(rfq.catalogType)}
        title={rfq.title}
        description={`Needed by ${dateLabel(rfq.targetDate)} · ${rfq.status}`}
        actions={
          <span className="flex flex-wrap items-center gap-2">
            {rfq.status === "open" && <MirrorButton variant="secondary" onClick={() => setStatus("close")} disabled={busy}>Stop accepting quotations</MirrorButton>}
            {rfq.status === "open" && <MirrorButton variant="danger" onClick={() => setStatus("cancel")} disabled={busy}>Cancel request</MirrorButton>}
            <Link to={`${BASE}/rfqs`} className="text-sm text-primary-300 underline-offset-2 hover:underline">All requests</Link>
          </span>
        }
      />
      <PanelCard eyebrow="Items" title="What you asked for">
        <ul className="text-sm text-zinc-300">{rfq.items.map((i) => (<li key={i._id}>{i.qty} {i.unit} · {i.description}{i.specs ? ` (${i.specs})` : ""}</li>))}</ul>
        {waiting.length > 0 && <p className="text-xs text-zinc-500">Waiting for: {waiting.map((s) => s.name).join(", ")}</p>}
      </PanelCard>
      {msg && <Notice tone={msg.tone} role="alert">{msg.text}</Notice>}
      {rows.length === 0 ? (
        <Notice>No quotations yet. They appear here as suppliers respond.</Notice>
      ) : (
        <div tabIndex={0} role="region" aria-label="Quotation comparison" className="glass overflow-x-auto rounded-2xl focus-visible:outline-2 focus-visible:outline-primary-300">
          <table className="w-full min-w-max border-collapse text-left text-sm">
            <caption className="sr-only">Quotations ranked by landed cost</caption>
            <thead>
              <tr className="border-b border-white/10 text-xs uppercase tracking-wider text-zinc-500">
                {["Rank", "Supplier", "Goods", "Shipping", "Tax", "Landed total", "Vs best", "Lead time", "Valid until", ""].map((h, i) => (<th key={i} scope="col" className="px-4 py-3 font-semibold">{h || <span className="sr-only">Action</span>}</th>))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.quoteId} className={`border-b border-white/[0.05] align-top ${r.eligible ? "" : "opacity-70"}`}>
                  <td className="px-4 py-3 tabular-nums">{r.rank ?? "—"}</td>
                  <td className="px-4 py-3">
                    <p className="font-medium text-white">{r.supplierName} {r.supplierDemo && <DemoBadge />}</p>
                    <span className="mt-1 flex flex-wrap gap-1">
                      {r.lowestCost && <Badge tone="success">Lowest landed cost</Badge>}
                      {r.fastest && <Badge tone="info">Fastest</Badge>}
                      {r.status === "accepted" && <Badge tone="success">Chosen</Badge>}
                    </span>
                    {r.issues.length > 0 && (
                      <ul className="mt-1 text-xs text-amber-200">{r.issues.map((x) => (<li key={x}>{QUOTE_ISSUE_LABEL[x] || x}</li>))}</ul>
                    )}
                    {r.lines.some((l) => l.issues.includes("no_tier")) && <p className="mt-1 text-xs text-amber-200">A price tier does not reach the quantity wanted.</p>}
                    {r.notes && <p className="mt-1 max-w-xs text-xs text-zinc-400">“{r.notes}”</p>}
                  </td>
                  <td className="px-4 py-3 tabular-nums">{rupees(r.subtotalPaise)}</td>
                  <td className="px-4 py-3 tabular-nums">{rupees(r.shippingPaise)}</td>
                  <td className="px-4 py-3 tabular-nums">{rupees(r.taxPaise)} <span className="text-xs text-zinc-500">({r.taxPercent}%)</span></td>
                  <td className="px-4 py-3 font-semibold tabular-nums text-white">{rupees(r.landedTotalPaise)}</td>
                  <td className="px-4 py-3 tabular-nums">{r.deltaVsBestPaise === null ? "—" : r.deltaVsBestPaise === 0 ? "Best" : `+${rupees(r.deltaVsBestPaise)} (${r.deltaVsBestPct}%)`}</td>
                  <td className="px-4 py-3 tabular-nums">{r.leadTimeDays} days</td>
                  <td className="px-4 py-3">{dateLabel(r.validUntil)}</td>
                  <td className="px-4 py-3">
                    {r.eligible && r.status === "submitted" && rfq.status !== "cancelled" && (
                      <MirrorButton variant="secondary" disabled={busy} onClick={() => toRequest(r)}>Create purchase request</MirrorButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Notice>{basis} A purchase request still needs the owner's approval, and no order is placed until the owner sends a purchase order.</Notice>
    </div>
  );
}
