import { NavLink } from "react-router-dom";
import { api } from "../platform/apiClient.js";
import { Badge, FormField, SelectInput, TextArea, TextInput } from "../platform/ui/index.jsx";
import { MirrorButton } from "../mirror/ui.jsx";
import { Trash2, Plus } from "lucide-react";
import { API, BASE, MATERIAL_UNITS, PO_STATUS_LABEL, PO_STATUS_TONE, REQUEST_STATUS_LABEL, REQUEST_STATUS_TONE, dateLabel, milestoneProgress, rupees } from "./logic.js";

export { rupees, dateLabel };

export const get = (path, signal, query) => api.get(`${API}${path}`, { signal, query });
export const post = (path, body) => api.post(`${API}${path}`, body);
export const put = (path, body) => api.put(`${API}${path}`, body);
export const patch = (path, body) => api.patch(`${API}${path}`, body);
export const del = (path) => api.delete(`${API}${path}`);

export const asItems = (d) => (Array.isArray(d) ? d : Array.isArray(d?.items) ? d.items : []);
export const idOf = (x) => x?._id ?? x?.id;

export function OrderStatus({ status }) {
  return <Badge tone={PO_STATUS_TONE[status] || "neutral"}>{PO_STATUS_LABEL[status] || status}</Badge>;
}
export function RequestStatus({ status }) {
  return <Badge tone={REQUEST_STATUS_TONE[status] || "neutral"}>{REQUEST_STATUS_LABEL[status] || status}</Badge>;
}

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300";

export function TabNav({ tabs, label }) {
  return (
    <nav aria-label={label} className="-mx-4 mb-6 overflow-x-auto px-4 scrollbar-none">
      <ul className="flex min-w-max gap-1 border-b border-white/[0.06] pb-2">
        {tabs.map((t) => (
          <li key={t.to}>
            <NavLink
              to={`${BASE}/${t.to}`}
              className={({ isActive }) =>
                `flex min-h-11 items-center rounded-xl px-3.5 text-sm font-semibold whitespace-nowrap ${FOCUS} ${
                  isActive ? "bg-primary-600/25 text-white ring-1 ring-primary-400/40" : "text-zinc-400 hover:bg-white/[0.05] hover:text-white"
                }`
              }
            >
              {t.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function SelfDeclared({ certifications }) {
  if (!certifications?.length) return <span className="text-xs text-zinc-500">No certifications declared</span>;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {certifications.map((c) => (
        <Badge key={c.name} tone="neutral">
          {c.name}
        </Badge>
      ))}
      <span className="text-[11px] text-zinc-500">self-declared, not verified by Styllo</span>
    </span>
  );
}

export function Field({ label, children, ...rest }) {
  return (
    <FormField label={label} {...rest}>
      {children}
    </FormField>
  );
}

/** Editable list of procurement items for RFQs and purchase requests. */
export function ItemsEditor({ rows, onChange, catalogType, errors = [] }) {
  const set = (i, patchObj) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patchObj } : r)));
  return (
    <div className="flex flex-col gap-3">
      {rows.map((r, i) => (
        <fieldset key={i} className="glass grid gap-3 rounded-xl p-3 sm:grid-cols-[1fr_7rem_8rem]">
          <legend className="sr-only">Item {i + 1}</legend>
          <Field label="Item" error={errors[i]?.description}>
            <TextInput value={r.description} onChange={(e) => set(i, { description: e.target.value })} placeholder={catalogType === "material" ? "e.g. Cotton poplin, white" : "e.g. Oxford shirt, white, size M"} maxLength={200} />
          </Field>
          <Field label="Quantity" error={errors[i]?.qty}>
            <TextInput inputMode="numeric" value={r.qty} onChange={(e) => set(i, { qty: e.target.value })} />
          </Field>
          {catalogType === "material" ? (
            <Field label="Unit" error={errors[i]?.unit}>
              <SelectInput value={r.unit || ""} onChange={(e) => set(i, { unit: e.target.value })}>
                <option value="">Choose…</option>
                {MATERIAL_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </SelectInput>
            </Field>
          ) : (
            <Field label="Unit">
              <TextInput value="pcs" readOnly aria-readonly="true" />
            </Field>
          )}
          <Field label="Specifications (optional)" className="sm:col-span-2">
            <TextArea rows={2} value={r.specs || ""} onChange={(e) => set(i, { specs: e.target.value })} maxLength={500} />
          </Field>
          <div className="flex items-end justify-end">
            <MirrorButton variant="ghost" icon={Trash2} onClick={() => onChange(rows.filter((_, j) => j !== i))} disabled={rows.length === 1} aria-label={`Remove item ${i + 1}`}>
              Remove
            </MirrorButton>
          </div>
        </fieldset>
      ))}
      <div>
        <MirrorButton variant="secondary" icon={Plus} onClick={() => onChange([...rows, { description: "", qty: "", unit: "", specs: "" }])} disabled={rows.length >= 30}>
          Add item
        </MirrorButton>
      </div>
    </div>
  );
}

export function OrderLines({ lines, totals }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-max border-collapse text-left text-sm">
        <caption className="sr-only">Order lines</caption>
        <thead>
          <tr className="border-b border-white/10 text-xs uppercase tracking-wider text-zinc-500">
            <th scope="col" className="py-2 pr-4 font-semibold">Item</th>
            <th scope="col" className="py-2 pr-4 text-right font-semibold">Qty</th>
            <th scope="col" className="py-2 pr-4 text-right font-semibold">Unit price</th>
            <th scope="col" className="py-2 text-right font-semibold">Line total</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l._id} className="border-b border-white/[0.05]">
              <td className="py-2 pr-4 text-zinc-200">
                {l.description}
                {l.specs ? <span className="block text-xs text-zinc-500">{l.specs}</span> : null}
              </td>
              <td className="py-2 pr-4 text-right tabular-nums">
                {l.qty} {l.unit}
                {typeof l.receivedQty === "number" ? <span className="block text-xs text-zinc-500">received {l.receivedQty}</span> : null}
              </td>
              <td className="py-2 pr-4 text-right tabular-nums">{rupees(l.unitPricePaise)}</td>
              <td className="py-2 text-right tabular-nums">{rupees(l.lineTotalPaise)}</td>
            </tr>
          ))}
        </tbody>
        {totals ? (
          <tfoot className="text-sm">
            <tr><td colSpan={3} className="pt-3 text-right text-zinc-400">Subtotal</td><td className="pt-3 text-right tabular-nums">{rupees(totals.subtotalPaise)}</td></tr>
            <tr><td colSpan={3} className="text-right text-zinc-400">Shipping</td><td className="text-right tabular-nums">{rupees(totals.shippingPaise)}</td></tr>
            <tr><td colSpan={3} className="text-right text-zinc-400">Tax ({totals.taxPercent}%)</td><td className="text-right tabular-nums">{rupees(totals.taxPaise)}</td></tr>
            <tr><th scope="row" colSpan={3} className="pt-1 text-right font-semibold text-white">Landed total</th><td className="pt-1 text-right font-semibold tabular-nums text-white">{rupees(totals.landedTotalPaise)}</td></tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

export function Milestones({ milestones, onUpdate, busy }) {
  const prog = milestoneProgress(milestones);
  return (
    <div>
      <p className="mb-2 text-xs text-zinc-400" aria-live="polite">{prog.label}</p>
      <ol className="flex flex-col gap-2">
        {(milestones || []).map((m) => (
          <li key={m.key} className="glass flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2">
            <div className="min-w-0">
              <p className="text-sm font-medium text-white">{m.label}</p>
              {m.note ? <p className="text-xs text-zinc-400">{m.note}</p> : null}
              {m.updatedAt ? <p className="text-[11px] text-zinc-500">Updated {dateLabel(m.updatedAt)}</p> : null}
            </div>
            {onUpdate ? (
              <SelectInput aria-label={`Status of ${m.label}`} className="w-40" value={m.status} disabled={busy} onChange={(e) => onUpdate(m, e.target.value)}>
                <option value="pending">Pending</option>
                <option value="in_progress">In progress</option>
                <option value="done">Done</option>
              </SelectInput>
            ) : (
              <Badge tone={m.status === "done" ? "success" : m.status === "in_progress" ? "warning" : "neutral"}>{m.status.replace("_", " ")}</Badge>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function History({ entries }) {
  return (
    <ol className="flex flex-col gap-1.5 text-sm">
      {(entries || []).map((h, i) => (
        <li key={i} className="flex flex-wrap items-baseline gap-x-2 text-zinc-300">
          <span className="text-xs text-zinc-500">{dateLabel(h.at)}</span>
          <span>{h.from ? `${PO_STATUS_LABEL[h.from]} → ${PO_STATUS_LABEL[h.to]}` : `Created as ${PO_STATUS_LABEL[h.to]}`}</span>
          <span className="text-xs text-zinc-500">by {h.role}</span>
          {h.note ? <span className="text-xs text-zinc-400">“{h.note}”</span> : null}
        </li>
      ))}
    </ol>
  );
}

export function ShipmentInfo({ shipment }) {
  if (!shipment) return null;
  return (
    <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
      <div><dt className="text-xs text-zinc-500">Carrier</dt><dd>{shipment.carrier}</dd></div>
      <div><dt className="text-xs text-zinc-500">Reference</dt><dd>{shipment.reference || "—"}</dd></div>
      <div><dt className="text-xs text-zinc-500">Shipped</dt><dd>{dateLabel(shipment.shippedAt)}</dd></div>
      <div><dt className="text-xs text-zinc-500">Expected</dt><dd>{dateLabel(shipment.expectedDeliveryDate)}</dd></div>
      <p className="text-xs text-zinc-500 sm:col-span-2">Entered by hand by the supplier. Styllo does not check it with the carrier.</p>
    </dl>
  );
}
