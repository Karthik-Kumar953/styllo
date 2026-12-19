import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { useApi } from "../../platform/useApi.js";
import { Badge, DataTable, EmptyState, ErrorState, PageHeader, SelectInput, TextArea, TextInput } from "../../platform/ui/index.jsx";
import { MirrorButton, Notice, PanelCard } from "../../mirror/ui.jsx";
import { Field, ItemsEditor, asItems, dateLabel, get, post } from "../common.jsx";
import { BASE, itemsToPayload, kindLabel, todayPlus } from "../logic.js";

export function RfqList() {
  const q = useApi((signal) => get("/rfqs", signal), []);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Sourcing"
        title="Requests for quotation"
        description="Ask suppliers for prices, then compare what comes back."
        actions={<Link to={`${BASE}/rfqs/new`}><MirrorButton variant="primary" icon={Plus} tabIndex={-1}>New request</MirrorButton></Link>}
      />
      {q.error ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : (
        <DataTable
          caption="Requests for quotation"
          loading={q.loading && !q.data}
          rows={asItems(q.data)}
          empty={<EmptyState title="No requests yet" description="Pick suppliers in the directory and ask them for a quotation." action={<Link to={`${BASE}/directory`}><MirrorButton variant="primary" tabIndex={-1}>Find suppliers</MirrorButton></Link>} />}
          columns={[
            { key: "title", header: "Request", render: (r) => <Link className="font-medium text-primary-300 underline-offset-2 hover:underline" to={`${BASE}/rfqs/${r._id}`}>{r.title}</Link> },
            { key: "kind", header: "For", render: (r) => kindLabel(r.catalogType) },
            { key: "suppliers", header: "Sent to", align: "right", render: (r) => r.suppliers.length },
            { key: "quotes", header: "Quotations", align: "right", render: (r) => r.quoteCount },
            { key: "target", header: "Needed by", render: (r) => dateLabel(r.targetDate) },
            { key: "status", header: "Status", render: (r) => <Badge tone={r.status === "open" ? "info" : r.status === "awarded" ? "success" : "neutral"}>{r.status}</Badge> },
          ]}
        />
      )}
    </div>
  );
}

export function RfqNew() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [kind, setKind] = useState(params.get("kind") === "material" ? "material" : "garment");
  const [picked, setPicked] = useState(() => new Set((params.get("suppliers") || "").split(",").filter(Boolean)));
  const [rows, setRows] = useState([{ description: "", qty: "", unit: "", specs: "" }]);
  const [title, setTitle] = useState("");
  const [targetDate, setTargetDate] = useState(todayPlus(30));
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState({ items: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const sup = useApi((signal) => get("/directory", signal, { kind, respondingOnly: "1", pageSize: 50 }), [kind]);
  const suppliers = useMemo(() => asItems(sup.data), [sup.data]);
  useEffect(() => {
    // Drop selections that do not belong to the chosen kind.
    if (!sup.data) return;
    setPicked((cur) => new Set([...cur].filter((id) => suppliers.some((s) => s._id === id))));
  }, [sup.data, suppliers]);

  function toggle(id) {
    setPicked((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else if (n.size < 10) n.add(id);
      return n;
    });
  }

  async function submit(e) {
    e.preventDefault();
    const errs = { items: [] };
    if (title.trim().length < 3) errs.title = "Give the request a short title.";
    if (picked.size === 0) errs.suppliers = "Choose at least one supplier.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate) || targetDate < todayPlus(0)) errs.targetDate = "Choose a date from today on.";
    const it = itemsToPayload(rows, kind);
    if (!it.ok) errs.items = it.errors.length ? it.errors : [{ description: "Add at least one item." }];
    setErrors(errs);
    if (errs.title || errs.suppliers || errs.targetDate || errs.items.some(Boolean) || !it.ok) return;
    setBusy(true);
    setError(null);
    try {
      const rfq = await post("/rfqs", { title: title.trim(), catalogType: kind, supplierIds: [...picked], targetDate, notes: notes.trim() || undefined, items: it.items });
      navigate(`${BASE}/rfqs/${rfq._id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex max-w-4xl flex-col gap-6">
      <PageHeader eyebrow="Sourcing" title="Request a quotation" description="Suppliers answer with unit prices by quantity, minimum order, lead time and validity." />
      <PanelCard eyebrow="1" title="What do you need?">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Request for">
            <SelectInput value={kind} onChange={(e) => { setKind(e.target.value); setRows([{ description: "", qty: "", unit: "", specs: "" }]); }}>
              <option value="garment">Finished garments</option>
              <option value="material">Raw materials and fabrics</option>
            </SelectInput>
          </Field>
          <Field label="Title" required error={errors.title}><TextInput value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} placeholder="e.g. Spring shirts, batch 1" /></Field>
          <Field label="Needed by" required error={errors.targetDate}><TextInput type="date" value={targetDate} min={todayPlus(0)} onChange={(e) => setTargetDate(e.target.value)} /></Field>
          <Field label="Notes for suppliers" className="sm:col-span-2"><TextArea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} /></Field>
        </div>
        <ItemsEditor rows={rows} onChange={setRows} catalogType={kind} errors={errors.items} />
      </PanelCard>
      <PanelCard eyebrow="2" title="Who should quote?">
        {sup.error ? (
          <ErrorState error={sup.error} onRetry={sup.reload} />
        ) : suppliers.length === 0 && !sup.loading ? (
          <EmptyState title="No suppliers can receive requests yet" description="Only suppliers with an account can quote. Demo directory listings cannot." />
        ) : (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-xs text-zinc-400">Up to 10 suppliers of {kind === "garment" ? "finished garments" : "raw materials"}</legend>
            {suppliers.map((s) => (
              <label key={s._id} className="glass flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm">
                <input type="checkbox" className="h-4 w-4" checked={picked.has(s._id)} onChange={() => toggle(s._id)} />
                <span className="font-medium text-white">{s.name}</span>
                <span className="text-xs text-zinc-400">{[s.location?.city, s.location?.state].filter(Boolean).join(", ")}</span>
              </label>
            ))}
          </fieldset>
        )}
        {errors.suppliers && <p role="alert" className="text-xs text-red-300">{errors.suppliers}</p>}
      </PanelCard>
      {error && <Notice tone="error" role="alert">{error}</Notice>}
      <div className="flex gap-2">
        <MirrorButton type="submit" variant="primary" disabled={busy}>{busy ? "Sending…" : "Send request"}</MirrorButton>
        <Link to={`${BASE}/rfqs`}><MirrorButton variant="ghost" tabIndex={-1}>Cancel</MirrorButton></Link>
      </div>
    </form>
  );
}
