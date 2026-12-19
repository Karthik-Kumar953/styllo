import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useApi } from "../../platform/useApi.js";
import { Badge, DataTable, EmptyState, ErrorState, PageHeader, Skeleton, TextArea, TextInput } from "../../platform/ui/index.jsx";
import { MirrorButton, Notice, PanelCard } from "../../mirror/ui.jsx";
import { Field, asItems, dateLabel, get, post, put, rupees } from "../common.jsx";
import { BASE, previewQuote, quoteFormToPayload, todayPlus } from "../logic.js";

export function InboxList() {
  const q = useApi((signal) => get("/me/rfqs", signal), []);
  const items = asItems(q.data);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Requests" title="Quotation requests" description="Retailers who asked you for a price. You only see requests addressed to you." />
      {q.error ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : (
        <DataTable
          caption="Quotation requests"
          loading={q.loading && !q.data}
          rows={items}
          empty={<EmptyState title="No requests yet" description="When a retailer sends you a request for quotation it will show up here." />}
          columns={[
            { key: "title", header: "Request", render: (r) => <Link className="font-medium text-primary-300 underline-offset-2 hover:underline" to={`${BASE}/inbox/${r._id}`}>{r.title}</Link> },
            { key: "merchant", header: "From", render: (r) => r.merchantName },
            { key: "items", header: "Items", align: "right", render: (r) => r.items.length },
            { key: "target", header: "Needed by", render: (r) => dateLabel(r.targetDate) },
            { key: "status", header: "Request", render: (r) => <Badge tone={r.status === "open" ? "info" : "neutral"}>{r.status}</Badge> },
            { key: "quote", header: "Your quotation", render: (r) => (r.myQuote ? <Badge tone={r.myQuote.status === "accepted" ? "success" : r.myQuote.status === "rejected" ? "danger" : "neutral"}>{r.myQuote.status}</Badge> : <span className="text-zinc-500">Not quoted</span>) },
          ]}
        />
      )}
    </div>
  );
}

function blankForm(rfq) {
  return { lines: rfq.items.map((i) => ({ itemId: i._id, moq: "", tiers: [{ minQty: "1", unitPrice: "" }] })), shipping: "", taxPercent: "", leadTimeDays: "", validUntil: todayPlus(14), notes: "" };
}

function formFromQuote(rfq, quote) {
  return {
    lines: rfq.items.map((i) => {
      const l = quote.lines.find((x) => x.itemId === i._id);
      return { itemId: i._id, moq: l ? String(l.moq) : "", tiers: l ? l.tiers.map((t) => ({ minQty: String(t.minQty), unitPrice: String(t.unitPricePaise / 100) })) : [{ minQty: "1", unitPrice: "" }] };
    }),
    shipping: String((quote.shippingPaise || 0) / 100),
    taxPercent: String(quote.taxPercent ?? ""),
    leadTimeDays: String(quote.leadTimeDays ?? ""),
    validUntil: String(quote.validUntil).slice(0, 10),
    notes: quote.notes || "",
  };
}

export function InboxDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const q = useApi((signal) => get(`/me/rfqs/${id}`, signal), [id]);
  const rfq = q.data;
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    if (rfq) setForm(rfq.myQuote ? formFromQuote(rfq, rfq.myQuote) : blankForm(rfq));
  }, [rfq]);

  const preview = useMemo(() => (rfq && form ? previewQuote(rfq, form) : null), [rfq, form]);
  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} />;
  if (!rfq || !form) return <Skeleton className="h-64 w-full" />;

  const mine = rfq.myQuote;
  const editable = rfq.status === "open" && (!mine || mine.status === "submitted");
  const setLine = (i, patch) => setForm({ ...form, lines: form.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const setTier = (i, t, patch) => setLine(i, { tiers: form.lines[i].tiers.map((x, k) => (k === t ? { ...x, ...patch } : x)) });

  async function submit(e) {
    e.preventDefault();
    const r = quoteFormToPayload(rfq, form);
    setErrors(r.errors || {});
    if (r.errors) return;
    setBusy(true);
    setMsg(null);
    try {
      if (mine) await put(`/me/quotes/${mine._id}`, r.body);
      else await post(`/me/rfqs/${rfq._id}/quote`, r.body);
      setMsg({ tone: "success", text: mine ? "Quotation updated." : "Quotation sent to the retailer." });
      q.reload();
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function withdraw() {
    setBusy(true);
    try {
      await post(`/me/quotes/${mine._id}/withdraw`, {});
      navigate(`${BASE}/inbox`);
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={`From ${rfq.merchantName}`} title={rfq.title} description={`Needed by ${dateLabel(rfq.targetDate)}. Request is ${rfq.status}.`} actions={<Link to={`${BASE}/inbox`} className="text-sm text-primary-300 underline-offset-2 hover:underline">All requests</Link>} />
      {rfq.notes && <Notice>{rfq.notes}</Notice>}
      {mine && <Notice tone={mine.status === "accepted" ? "success" : "info"}>Your quotation is {mine.status}.{mine.status === "accepted" ? " The retailer chose it; a purchase order will follow." : ""}</Notice>}
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        {rfq.items.map((item, i) => {
          const line = form.lines[i];
          return (
            <PanelCard key={item._id} eyebrow={`Item ${i + 1}`} title={`${item.description}`}>
              <p className="text-sm text-zinc-400">Quantity wanted: <strong className="text-white">{item.qty} {item.unit}</strong>{item.specs ? ` · ${item.specs}` : ""}</p>
              <fieldset disabled={!editable} className="flex flex-col gap-3">
                <legend className="text-xs font-semibold text-zinc-300">Unit price by quantity (₹ per {item.unit})</legend>
                {line.tiers.map((t, k) => (
                  <div key={k} className="grid grid-cols-[1fr_1fr_auto] items-end gap-3">
                    <Field label="From quantity"><TextInput inputMode="numeric" value={t.minQty} onChange={(e) => setTier(i, k, { minQty: e.target.value })} /></Field>
                    <Field label="Unit price (₹)"><TextInput inputMode="decimal" value={t.unitPrice} onChange={(e) => setTier(i, k, { unitPrice: e.target.value })} /></Field>
                    <MirrorButton variant="ghost" onClick={() => setLine(i, { tiers: line.tiers.filter((_, j) => j !== k) })} disabled={line.tiers.length === 1} aria-label={`Remove tier ${k + 1}`}>Remove</MirrorButton>
                  </div>
                ))}
                <div><MirrorButton variant="secondary" onClick={() => setLine(i, { tiers: [...line.tiers, { minQty: "", unitPrice: "" }] })} disabled={line.tiers.length >= 8}>Add price tier</MirrorButton></div>
                <Field label="Minimum order quantity" hint="Leave empty to use your first tier's quantity." error={errors[`line-${item._id}`]}>
                  <TextInput inputMode="numeric" value={line.moq} onChange={(e) => setLine(i, { moq: e.target.value })} />
                </Field>
              </fieldset>
              {preview.lines[i].lineTotalPaise !== null ? (
                <p className="text-sm text-zinc-300">At {item.qty} {item.unit}: {rupees(preview.lines[i].unitPricePaise)} each = <strong className="text-white">{rupees(preview.lines[i].lineTotalPaise)}</strong></p>
              ) : (
                <p className="text-sm text-amber-200">No price tier covers {item.qty} {item.unit} yet.</p>
              )}
              {preview.lines[i].issues.includes("below_moq") && <Notice tone="warning">The quantity wanted is below your minimum order. The retailer will see this quotation but it will not be ranked.</Notice>}
            </PanelCard>
          );
        })}
        <PanelCard eyebrow="Terms" title="Delivery, tax and validity">
          <fieldset disabled={!editable} className="grid gap-4 sm:grid-cols-2">
            <Field label="Shipping (₹)" error={errors.shipping}><TextInput inputMode="decimal" value={form.shipping} onChange={(e) => setForm({ ...form, shipping: e.target.value })} /></Field>
            <Field label="Tax rate you charge (%)" hint="Applied to goods plus shipping." error={errors.taxPercent}><TextInput inputMode="decimal" value={form.taxPercent} onChange={(e) => setForm({ ...form, taxPercent: e.target.value })} /></Field>
            <Field label="Lead time (days)" required error={errors.leadTimeDays}><TextInput inputMode="numeric" value={form.leadTimeDays} onChange={(e) => setForm({ ...form, leadTimeDays: e.target.value })} /></Field>
            <Field label="Valid until" required error={errors.validUntil}><TextInput type="date" value={form.validUntil} onChange={(e) => setForm({ ...form, validUntil: e.target.value })} /></Field>
            <Field label="Notes for the retailer" className="sm:col-span-2"><TextArea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} maxLength={1000} /></Field>
          </fieldset>
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm" aria-live="polite">
            <p className="text-zinc-400">What the retailer will compare (computed from the prices above):</p>
            <p className="mt-1 text-lg font-semibold text-white">{preview.complete ? rupees(preview.landedTotalPaise) : "Price every item to see a total"}</p>
            {preview.complete && <p className="text-xs text-zinc-500">Goods {rupees(preview.subtotalPaise)} + shipping {rupees(preview.shippingPaise)} + tax {rupees(preview.taxPaise)}</p>}
          </div>
          {errors.lines && <Notice tone="error" role="alert">{errors.lines}</Notice>}
          {msg && <Notice tone={msg.tone} role={msg.tone === "error" ? "alert" : "status"}>{msg.text}</Notice>}
          {editable ? (
            <div className="flex flex-wrap gap-2">
              <MirrorButton type="submit" variant="primary" disabled={busy}>{busy ? "Sending…" : mine ? "Update quotation" : "Send quotation"}</MirrorButton>
              {mine && <MirrorButton variant="danger" onClick={withdraw} disabled={busy}>Withdraw quotation</MirrorButton>}
            </div>
          ) : (
            <p className="text-sm text-zinc-400">{rfq.status !== "open" ? "This request is no longer accepting quotations." : "This quotation can no longer be changed."}</p>
          )}
        </PanelCard>
      </form>
    </div>
  );
}
