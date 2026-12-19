import { useState } from "react";
import { Plus } from "lucide-react";
import { useApi } from "../../platform/useApi.js";
import { ConfirmDialog, DataTable, EmptyState, ErrorState, Modal, PageHeader, SelectInput, TextArea, TextInput } from "../../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../../mirror/ui.jsx";
import { Field, asItems, del, get, post, put, rupees } from "../common.jsx";
import { MATERIAL_KINDS, MATERIAL_UNITS, splitList } from "../logic.js";

const EMPTY = {
  garment: { name: "", category: "", fabric: "", sizes: "", colors: "", moq: "", leadTimeDays: "", unitPrice: "", description: "", status: "published" },
  material: { name: "", materialKind: "fabric", composition: "", widthCm: "", gsm: "", unit: "meter", colors: "", moq: "", leadTimeDays: "", unitPrice: "", description: "", status: "published" },
};

function toBody(kind, f) {
  const b = { name: f.name, moq: Number(f.moq), leadTimeDays: Number(f.leadTimeDays), description: f.description || undefined, colors: splitList(f.colors), status: f.status };
  if (f.unitPrice !== "") b.unitPrice = Number(f.unitPrice);
  if (kind === "garment") Object.assign(b, { category: f.category, fabric: f.fabric || undefined, sizes: splitList(f.sizes) });
  else Object.assign(b, { materialKind: f.materialKind, unit: f.unit, composition: f.composition || undefined, widthCm: f.widthCm === "" ? undefined : Number(f.widthCm), gsm: f.gsm === "" ? undefined : Number(f.gsm) });
  return b;
}

function fromItem(kind, it) {
  const base = { ...EMPTY[kind], ...it, unitPrice: it.unitPricePaise != null ? String(it.unitPricePaise / 100) : "", colors: (it.colors || []).join(", "), moq: String(it.moq ?? ""), leadTimeDays: String(it.leadTimeDays ?? "") };
  if (kind === "garment") base.sizes = (it.sizes || []).join(", ");
  for (const k of ["widthCm", "gsm"]) if (base[k] === undefined || base[k] === null) base[k] = "";
  return base;
}

/** The supplier's own catalog. Garment suppliers manage finished garments; material suppliers manage raw materials. */
export default function Catalog({ kind }) {
  const path = kind === "garment" ? "/me/garments" : "/me/materials";
  const q = useApi((signal) => get(path, signal), [path]);
  const [edit, setEdit] = useState(null); // { id?, form }
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const items = asItems(q.data);
  const noun = kind === "garment" ? "garment" : "material";

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = toBody(kind, edit.form);
      if (edit.id) await put(`${path}/${edit.id}`, body);
      else await post(path, body);
      setEdit(null);
      q.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await del(`${path}/${removing._id}`);
      setRemoving(null);
      q.reload();
    } catch (err) {
      setError(err.message);
      setRemoving(null);
    } finally {
      setBusy(false);
    }
  }

  const f = edit?.form;
  const set = (k) => (e) => setEdit({ ...edit, form: { ...f, [k]: e.target.value } });

  const columns =
    kind === "garment"
      ? [
          { key: "name", header: "Garment", render: (r) => <span className="font-medium text-white">{r.name}</span> },
          { key: "category", header: "Category" },
          { key: "moq", header: "Min order", align: "right", render: (r) => `${r.moq} pcs` },
          { key: "lead", header: "Lead time", align: "right", render: (r) => `${r.leadTimeDays} days` },
          { key: "price", header: "Indicative price", align: "right", render: (r) => rupees(r.unitPricePaise) },
        ]
      : [
          { key: "name", header: "Material", render: (r) => <span className="font-medium text-white">{r.name}</span> },
          { key: "materialKind", header: "Type" },
          { key: "moq", header: "Min order", align: "right", render: (r) => `${r.moq} ${r.unit}` },
          { key: "lead", header: "Lead time", align: "right", render: (r) => `${r.leadTimeDays} days` },
          { key: "price", header: "Indicative price", align: "right", render: (r) => `${rupees(r.unitPricePaise)} / ${r.unit}` },
        ];
  columns.push(
    { key: "status", header: "Status" },
    {
      key: "actions",
      header: <span className="sr-only">Actions</span>,
      render: (r) => (
        <span className="flex gap-1">
          <MirrorButton variant="ghost" onClick={() => setEdit({ id: r._id, form: fromItem(kind, r) })}>Edit</MirrorButton>
          <MirrorButton variant="ghost" onClick={() => setRemoving(r)}>Remove</MirrorButton>
        </span>
      ),
    },
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Catalog"
        title={kind === "garment" ? "Finished garments" : "Raw materials and fabrics"}
        description={kind === "garment" ? "What you manufacture. Prices here are indicative; binding prices are the ones you put in a quotation." : "Fabrics, yarn and trims you sell by the meter, kilo or piece. Binding prices are the ones you put in a quotation."}
        actions={<MirrorButton variant="primary" icon={Plus} onClick={() => { setError(null); setEdit({ form: { ...EMPTY[kind] } }); }}>Add {noun}</MirrorButton>}
      />
      {q.error ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : (
        <DataTable caption="Catalog" loading={q.loading && !q.data} rows={items} columns={columns} empty={<EmptyState title={`No ${noun}s yet`} description="Add what you supply so retailers know what to ask you for." />} />
      )}
      {error && !edit && <Notice tone="error" role="alert">{error}</Notice>}
      <Modal
        open={Boolean(edit)}
        onClose={() => !busy && setEdit(null)}
        title={edit?.id ? `Edit ${noun}` : `Add ${noun}`}
        size="lg"
        footer={
          <>
            <MirrorButton variant="ghost" onClick={() => setEdit(null)} disabled={busy}>Cancel</MirrorButton>
            <MirrorButton variant="primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</MirrorButton>
          </>
        }
      >
        {f && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" required className="sm:col-span-2"><TextInput value={f.name} onChange={set("name")} maxLength={140} /></Field>
            {kind === "garment" ? (
              <>
                <Field label="Category" required><TextInput value={f.category} onChange={set("category")} placeholder="shirt, kurta…" /></Field>
                <Field label="Fabric"><TextInput value={f.fabric} onChange={set("fabric")} /></Field>
                <Field label="Sizes" hint="Comma separated"><TextInput value={f.sizes} onChange={set("sizes")} /></Field>
              </>
            ) : (
              <>
                <Field label="Type" required>
                  <SelectInput value={f.materialKind} onChange={set("materialKind")}>{MATERIAL_KINDS.map((k) => (<option key={k} value={k}>{k}</option>))}</SelectInput>
                </Field>
                <Field label="Sold per" required>
                  <SelectInput value={f.unit} onChange={set("unit")}>{MATERIAL_UNITS.map((u) => (<option key={u} value={u}>{u}</option>))}</SelectInput>
                </Field>
                <Field label="Composition"><TextInput value={f.composition} onChange={set("composition")} placeholder="100% cotton" /></Field>
                <Field label="Width (cm)"><TextInput inputMode="decimal" value={f.widthCm} onChange={set("widthCm")} /></Field>
                <Field label="Weight (GSM)"><TextInput inputMode="decimal" value={f.gsm} onChange={set("gsm")} /></Field>
              </>
            )}
            <Field label="Colors" hint="Comma separated"><TextInput value={f.colors} onChange={set("colors")} /></Field>
            <Field label={`Minimum order${kind === "material" ? ` (${f.unit})` : " (pcs)"}`} required><TextInput inputMode="numeric" value={f.moq} onChange={set("moq")} /></Field>
            <Field label="Lead time (days)" required><TextInput inputMode="numeric" value={f.leadTimeDays} onChange={set("leadTimeDays")} /></Field>
            <Field label="Indicative price (₹)" hint="Optional. Not a binding quotation."><TextInput inputMode="decimal" value={f.unitPrice} onChange={set("unitPrice")} /></Field>
            <Field label="Visibility">
              <SelectInput value={f.status} onChange={set("status")}><option value="published">Visible to retailers</option><option value="draft">Draft (hidden)</option></SelectInput>
            </Field>
            <Field label="Description" className="sm:col-span-2"><TextArea rows={2} value={f.description} onChange={set("description")} maxLength={800} /></Field>
            {error && <div className="sm:col-span-2"><Notice tone="error" role="alert">{error}</Notice></div>}
          </div>
        )}
      </Modal>
      <ConfirmDialog open={Boolean(removing)} title={`Remove ${noun}`} message={`Remove "${removing?.name}" from your catalog? Past quotations and orders are not affected.`} confirmLabel="Remove" danger busy={busy} onConfirm={remove} onCancel={() => setRemoving(null)} />
    </div>
  );
}
