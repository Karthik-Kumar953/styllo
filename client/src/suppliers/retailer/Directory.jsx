import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { useApi, useDebounced } from "../../platform/useApi.js";
import { Badge, DemoBadge, EmptyState, ErrorState, Modal, Pagination, PageHeader, SelectInput, SkeletonCards, TextInput } from "../../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../../mirror/ui.jsx";
import { Field, SelfDeclared, asItems, get, rupees } from "../common.jsx";
import { BASE, SUPPLIER_TYPES, kindLabel, typeLabel } from "../logic.js";

function CatalogPreview({ supplier, onClose }) {
  const kind = supplier?.kind === "garment" ? "garments" : "materials";
  const q = useApi((signal) => get(`/catalog/${kind}`, signal, { supplierId: supplier._id, pageSize: 50 }), [supplier._id, kind]);
  const items = asItems(q.data);
  return (
    <Modal open onClose={onClose} title={`${supplier.name}: ${kindLabel(supplier.kind)}`} size="lg" footer={<MirrorButton variant="ghost" onClick={onClose}>Close</MirrorButton>}>
      {q.error ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : q.loading ? (
        <SkeletonCards count={3} label="Loading catalog" />
      ) : items.length === 0 ? (
        <EmptyState title="Nothing listed yet" description="This supplier has not published catalog items." />
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((it) => (
            <li key={it._id} className="glass rounded-xl px-3 py-2 text-sm">
              <p className="font-medium text-white">{it.name} {it.demo && <DemoBadge className="ml-1" />}</p>
              <p className="text-xs text-zinc-400">
                Minimum order {it.moq} {it.unit} · lead time {it.leadTimeDays} days
                {it.unitPricePaise != null ? ` · indicative ${rupees(it.unitPricePaise)} / ${it.unit}` : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

export default function Directory() {
  const navigate = useNavigate();
  const [f, setF] = useState({ q: "", type: "", city: "", capability: "", certification: "", maxMoq: "", maxLeadDays: "", respondingOnly: false });
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState({});
  const [view, setView] = useState(null);
  const dq = useDebounced(f.q, 300);
  const dcity = useDebounced(f.city, 300);
  const dcap = useDebounced(f.capability, 300);
  const dcert = useDebounced(f.certification, 300);
  const q = useApi(
    (signal) => get("/directory", signal, { q: dq, type: f.type, city: dcity, capability: dcap, certification: dcert, maxMoq: f.maxMoq, maxLeadDays: f.maxLeadDays, respondingOnly: f.respondingOnly ? "1" : "", page, pageSize: 12 }),
    [dq, f.type, dcity, dcap, dcert, f.maxMoq, f.maxLeadDays, f.respondingOnly, page],
  );
  const items = asItems(q.data);
  const set = (k) => (e) => {
    setPage(1);
    setF({ ...f, [k]: e.target.value });
  };
  const chosen = Object.values(selected);
  const kinds = new Set(chosen.map((s) => s.kind));

  function toggle(s) {
    setSelected((cur) => {
      const next = { ...cur };
      if (next[s._id]) delete next[s._id];
      else next[s._id] = s;
      return next;
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Suppliers" title="Find manufacturers and suppliers" description="Garment makers and tailoring units supply finished garments; fabric, raw material and accessories suppliers supply materials. Certifications are self-declared." />
      <form role="search" aria-label="Filter suppliers" className="glass grid gap-3 rounded-2xl p-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => e.preventDefault()}>
        <Field label="Search"><TextInput value={f.q} onChange={set("q")} placeholder="name, capability, city" /></Field>
        <Field label="Type">
          <SelectInput value={f.type} onChange={set("type")}>
            <option value="">All types</option>
            {SUPPLIER_TYPES.map((t) => (<option key={t.value} value={t.value}>{t.label}</option>))}
          </SelectInput>
        </Field>
        <Field label="City"><TextInput value={f.city} onChange={set("city")} /></Field>
        <Field label="Capability"><TextInput value={f.capability} onChange={set("capability")} placeholder="e.g. cotton" /></Field>
        <Field label="Certification"><TextInput value={f.certification} onChange={set("certification")} placeholder="e.g. GOTS" /></Field>
        <Field label="Minimum order up to"><TextInput inputMode="numeric" value={f.maxMoq} onChange={set("maxMoq")} /></Field>
        <Field label="Lead time up to (days)"><TextInput inputMode="numeric" value={f.maxLeadDays} onChange={set("maxLeadDays")} /></Field>
        <label className="flex min-h-11 items-end gap-2 pb-2 text-sm text-zinc-300">
          <input type="checkbox" className="mb-1 h-4 w-4" checked={f.respondingOnly} onChange={(e) => { setPage(1); setF({ ...f, respondingOnly: e.target.checked }); }} />
          Only suppliers that can receive requests
        </label>
      </form>

      {chosen.length > 0 && (
        <div className="glass sticky top-16 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3">
          <p className="text-sm text-zinc-200">{chosen.length} selected{kinds.size > 1 ? ": pick suppliers of one kind (garments or materials) per request" : ""}</p>
          <MirrorButton variant="primary" disabled={kinds.size !== 1} onClick={() => navigate(`${BASE}/rfqs/new?kind=${[...kinds][0]}&suppliers=${chosen.map((s) => s._id).join(",")}`)}>
            Request a quotation
          </MirrorButton>
        </div>
      )}

      {q.error ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : q.loading && !q.data ? (
        <SkeletonCards count={6} label="Loading suppliers" />
      ) : items.length === 0 ? (
        <EmptyState icon={Search} title="No suppliers match" description="Try fewer filters. Suppliers appear here once they join and choose to be listed." />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((s) => (
            <li key={s._id} className="glass flex flex-col gap-3 rounded-2xl p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-display text-lg font-bold text-white">{s.name}</h2>
                  <p className="text-xs text-zinc-400">{typeLabel(s.type)} · {[s.location?.city, s.location?.state].filter(Boolean).join(", ") || "Location not given"}</p>
                </div>
                <span className="flex gap-1.5">{s.demo && <DemoBadge />}<Badge tone="info">{s.kind === "garment" ? "Garments" : "Materials"}</Badge></span>
              </div>
              {s.description && <p className="text-sm text-zinc-300">{s.description}</p>}
              {s.capabilities?.length > 0 && <p className="text-xs text-zinc-400">Capabilities: {s.capabilities.join(", ")}</p>}
              <SelfDeclared certifications={s.certifications} />
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <div><dt className="text-xs text-zinc-500">Typical minimum order</dt><dd>{s.moq ?? "Not stated"}</dd></div>
                <div><dt className="text-xs text-zinc-500">Typical lead time</dt><dd>{s.leadTimeDays != null ? `${s.leadTimeDays} days` : "Not stated"}</dd></div>
              </dl>
              <div className="mt-auto flex flex-wrap items-center gap-2">
                <MirrorButton variant="secondary" onClick={() => setView(s)}>View catalog</MirrorButton>
                {s.canRespond ? (
                  <label className="flex min-h-11 items-center gap-2 text-sm text-zinc-200">
                    <input type="checkbox" className="h-4 w-4" checked={Boolean(selected[s._id])} onChange={() => toggle(s)} />
                    Select for a request
                  </label>
                ) : (
                  <span className="text-xs text-zinc-500">Demo listing: no account, cannot receive requests</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pagination page={q.data?.page || 1} pageSize={q.data?.pageSize || 12} total={q.data?.total || 0} onChange={setPage} />
      {view && <CatalogPreview supplier={view} onClose={() => setView(null)} />}
      <Notice>Nothing is ordered from this page. A request for quotation only asks suppliers for a price.</Notice>
    </div>
  );
}
