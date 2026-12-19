import { useState } from "react";
import { Plus, QrCode, Trash2 } from "lucide-react";
import { FormField, Modal, SelectInput, SuggestedBadge, TextArea, TextInput } from "../platform/ui/index.jsx";
import { MirrorButton } from "../mirror/ui.jsx";
import { emptyVariant } from "./productForm.js";
import { VariantLabel } from "./LabelParts.jsx";

/**
 * Controlled product / draft form.
 * - suggested: Set of field names to flag with a "Suggested" badge.
 * - confirm: when given ({ checked, toggle }) renders "I've checked this" boxes
 *   next to the fields that must be confirmed before publishing a draft.
 * - showStock: adds an opening-stock column (digitised drafts).
 */
export const CONFIRM_ITEMS = [
  ["brand", "Brand is correct"],
  ["fabric", "Fabric is correct"],
  ["sku", "SKUs are correct"],
  ["price", "Prices are correct"],
  ["sizes", "Sizes are correct"],
  ["stock", "Opening stock is correct"],
];

export default function ProductForm({ form, setForm, errors = {}, suggested = new Set(), confirm, showStock = false, productId }) {
  const [labelFor, setLabelFor] = useState(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setVariant = (i, k, v) =>
    setForm((f) => ({ ...f, variants: f.variants.map((row, idx) => (idx === i ? { ...row, [k]: v } : row)) }));
  const vErr = errors.variants || {};

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 md:grid-cols-2">
        <FormField label="Name" required error={errors.name} suggested={suggested.has("name")}>
          <TextInput value={form.name} onChange={set("name")} />
        </FormField>
        <div className="flex flex-col gap-1">
          <FormField label="Brand" required={Boolean(confirm)} error={errors.brand} suggested={suggested.has("brand")}>
            <TextInput value={form.brand} onChange={set("brand")} />
          </FormField>
        </div>
        <FormField label="Category" required error={errors.category} suggested={suggested.has("category")} hint="For example shirt, dress, trousers.">
          <TextInput value={form.category} onChange={set("category")} />
        </FormField>
        <FormField label="Colours" suggested={suggested.has("colors")} hint="Separate with commas.">
          <TextInput value={form.colors} onChange={set("colors")} />
        </FormField>
        <FormField label="Pattern" suggested={suggested.has("pattern")} hint="solid, striped, checked…">
          <TextInput value={form.pattern} onChange={set("pattern")} />
        </FormField>
        <div className="flex flex-col gap-1">
          <FormField label="Fabric" required={Boolean(confirm)} error={errors.fabric} suggested={suggested.has("fabric")}>
            <TextInput value={form.fabric} onChange={set("fabric")} />
          </FormField>
        </div>
      </div>
      <FormField label="Description" suggested={suggested.has("description")}>
        <TextArea value={form.description} onChange={set("description")} rows={3} />
      </FormField>
      <div className="grid gap-4 md:grid-cols-2">
        <FormField label="Tags" suggested={suggested.has("tags")} hint="Separate with commas.">
          <TextInput value={form.tags} onChange={set("tags")} />
        </FormField>
        <FormField label="Image URLs" hint="One per line.">
          <TextArea value={form.images} onChange={set("images")} rows={2} />
        </FormField>
      </div>

      <section aria-labelledby="variants-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="variants-h" className="font-display text-base font-semibold text-white">
            Variants
          </h3>
          <MirrorButton variant="secondary" icon={Plus} onClick={() => setForm((f) => ({ ...f, variants: [...f.variants, emptyVariant()] }))}>
            Add variant
          </MirrorButton>
        </div>
        {errors.variantsEmpty && (
          <p role="alert" className="text-xs text-red-300">
            {errors.variantsEmpty}
          </p>
        )}
        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <caption className="sr-only">Product variants</caption>
            <thead>
              <tr className="text-xs uppercase tracking-wider text-zinc-500">
                <th scope="col" className="px-3 py-2">SKU {suggested.has("sku") && <SuggestedBadge />}</th>
                <th scope="col" className="px-3 py-2">Size</th>
                <th scope="col" className="px-3 py-2">Colour</th>
                <th scope="col" className="px-3 py-2">Price</th>
                {showStock && <th scope="col" className="px-3 py-2">Opening stock</th>}
                <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {form.variants.map((v, i) => {
                const e = vErr[i] || {};
                const cell = (field, props = {}) => (
                  <div className="flex flex-col gap-1">
                    <TextInput
                      aria-label={`${field} for variant ${i + 1}`}
                      aria-invalid={e[field] ? true : undefined}
                      value={v[field]}
                      onChange={(ev) => setVariant(i, field, ev.target.value)}
                      {...props}
                    />
                    {e[field] && (
                      <span role="alert" className="text-xs text-red-300">
                        {e[field]}
                      </span>
                    )}
                  </div>
                );
                return (
                  <tr key={v._key ?? v._id ?? i} className="border-t border-white/[0.06] align-top">
                    <td className="px-3 py-2">{cell("sku")}</td>
                    <td className="px-3 py-2">{cell("size", { className: "w-24" })}</td>
                    <td className="px-3 py-2">{cell("color")}</td>
                    <td className="px-3 py-2">{cell("price", { inputMode: "decimal", className: "w-28" })}</td>
                    {showStock && <td className="px-3 py-2">{cell("stock", { inputMode: "numeric", className: "w-28" })}</td>}
                    <td className="px-3 py-2">
                      <div className="flex gap-1">
                        {v.sku.trim() && productId && v._id && (
                          <button
                            type="button"
                            onClick={() => setLabelFor(v)}
                            aria-label={`Barcode and QR for ${v.sku}`}
                            className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-zinc-400 hover:bg-white/[0.06] hover:text-white focus-visible:outline-2 focus-visible:outline-primary-300"
                          >
                            <QrCode className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={form.variants.length === 1}
                          onClick={() => setForm((f) => ({ ...f, variants: f.variants.filter((_, idx) => idx !== i) }))}
                          aria-label={`Remove variant ${i + 1}`}
                          className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-zinc-400 hover:bg-red-500/10 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-primary-300"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      {confirm && (
        <fieldset className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] p-4">
          <legend className="px-1 text-sm font-semibold text-amber-100">Confirm before publishing</legend>
          <p className="mb-3 text-xs text-zinc-400">
            Styllo can suggest details from a photo, but it can't know your SKUs, prices, sizes, stock, fabric or brand. Check each one and tick it.
          </p>
          <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
            {CONFIRM_ITEMS.map(([key, label]) => (
              <label key={key} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-zinc-200">
                <input
                  type="checkbox"
                  checked={Boolean(confirm.checked[key])}
                  onChange={() => confirm.toggle(key)}
                  className="h-4 w-4 accent-primary-500"
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {labelFor && (
        <Modal open onClose={() => setLabelFor(null)} title={`Label for ${labelFor.sku}`} size="sm">
          <div className="flex justify-center">
            <VariantLabel productId={productId} productName={form.name || "Product"} variant={labelFor} />
          </div>
        </Modal>
      )}
    </div>
  );
}

export function StatusSelect({ value, onChange }) {
  return (
    <SelectInput value={value} onChange={onChange} aria-label="Status">
      <option value="draft">Draft (hidden from shoppers)</option>
      <option value="published">Published</option>
    </SelectInput>
  );
}
