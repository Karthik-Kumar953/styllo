import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button, FormField, PanelCard, SelectInput, TextArea, TextInput } from "../../platform/ui/index.jsx";
import { adminApi } from "../api.js";
import { SaveStatus, useSave } from "./common.jsx";

const TYPES = [
  ["hero", "Hero banner"],
  ["banner", "Promo strip"],
  ["text", "Text block"],
  ["featured", "Featured products"],
  ["categories", "Category tiles"],
];

const newSection = (type) => ({ id: Math.random().toString(36).slice(2, 12), type, title: "", text: "", imageUrl: "", ctaLabel: "", ctaTarget: "products", productIds: [], category: "" });

function move(list, i, d) {
  const j = i + d;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export function SectionsCard({ config, plan, onSaved }) {
  const [sections, setSections] = useState(config.sections || []);
  const { saving, error, saved, save } = useSave();
  const max = plan.features.maxSections;
  const patch = (i, p) => setSections((s) => s.map((x, k) => (k === i ? { ...x, ...p } : x)));

  return (
    <PanelCard eyebrow="Homepage" title="Homepage sections">
      <div className="flex flex-col gap-4">
        <p className="text-sm text-zinc-400">{sections.length} of {max} sections on the {plan.name} plan. Sections appear top to bottom.</p>
        <ol className="flex flex-col gap-3">
          {sections.map((s, i) => (
            <li key={s.id} className="rounded-xl border border-white/10 p-3">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-white">{i + 1}. {TYPES.find((t) => t[0] === s.type)?.[1]}</span>
                <span className="ml-auto flex gap-1">
                  <Button variant="ghost" onClick={() => setSections((x) => move(x, i, -1))} disabled={i === 0} aria-label={`Move section ${i + 1} up`}><ArrowUp className="h-4 w-4" /></Button>
                  <Button variant="ghost" onClick={() => setSections((x) => move(x, i, 1))} disabled={i === sections.length - 1} aria-label={`Move section ${i + 1} down`}><ArrowDown className="h-4 w-4" /></Button>
                  <Button variant="danger" onClick={() => setSections((x) => x.filter((_, k) => k !== i))} aria-label={`Remove section ${i + 1}`}><Trash2 className="h-4 w-4" /></Button>
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Title"><TextInput value={s.title} maxLength={100} onChange={(e) => patch(i, { title: e.target.value })} /></FormField>
                {(s.type === "hero" || s.type === "banner") && <FormField label="Button label"><TextInput value={s.ctaLabel} maxLength={40} onChange={(e) => patch(i, { ctaLabel: e.target.value })} /></FormField>}
                {s.type !== "featured" && s.type !== "categories" && <FormField label="Text" className="sm:col-span-2"><TextArea value={s.text} maxLength={600} onChange={(e) => patch(i, { text: e.target.value })} /></FormField>}
                {s.type === "hero" && <FormField label="Background image URL" hint="https:// address, optional."><TextInput value={s.imageUrl} onChange={(e) => patch(i, { imageUrl: e.target.value })} /></FormField>}
                {(s.type === "hero" || s.type === "banner") && (
                  <FormField label="Button goes to" hint="products, cart or category:<key>"><TextInput value={s.ctaTarget} onChange={(e) => patch(i, { ctaTarget: e.target.value })} /></FormField>
                )}
                {s.type === "featured" && (
                  <FormField label="Only from category (optional)" hint="Category key, e.g. shirts."><TextInput value={s.category || ""} onChange={(e) => patch(i, { category: e.target.value })} /></FormField>
                )}
              </div>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap items-end gap-2">
          <FormField label="Add a section">
            <SelectInput value="" disabled={sections.length >= max} onChange={(e) => e.target.value && setSections((s) => [...s, newSection(e.target.value)])}>
              <option value="">Choose a type…</option>
              {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </SelectInput>
          </FormField>
          <Button variant="primary" icon={Plus} disabled={saving} onClick={() => save(async () => onSaved(await adminApi.update({ sections })))}>{saving ? "Saving…" : "Save sections"}</Button>
        </div>
        {sections.length >= max && <p role="status" className="text-xs text-amber-200">You've reached the {plan.name} plan limit. Upgrade (sandbox) on the Plan tab for more.</p>}
        <SaveStatus saved={saved} error={error} />
      </div>
    </PanelCard>
  );
}

export function CategoriesCard({ config, plan, onSaved }) {
  const [cats, setCats] = useState(config.categories || []);
  const { saving, error, saved, save } = useSave();
  const max = plan.features.maxCategories;
  const patch = (i, p) => setCats((c) => c.map((x, k) => (k === i ? { ...x, ...p } : x)));
  return (
    <PanelCard eyebrow="Catalog" title="Categories">
      <div className="flex flex-col gap-3">
        <p className="text-sm text-zinc-400">Shoppers filter by these. The key must match the category on your products (for example "shirt"). {cats.length} of {max} on the {plan.name} plan.</p>
        {cats.map((c, i) => (
          <div key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_2fr_auto]">
            <FormField label="Name"><TextInput value={c.label} maxLength={60} onChange={(e) => patch(i, { label: e.target.value })} /></FormField>
            <FormField label="Key"><TextInput value={c.key} maxLength={40} onChange={(e) => patch(i, { key: e.target.value.toLowerCase() })} /></FormField>
            <FormField label="Description"><TextInput value={c.description || ""} maxLength={300} onChange={(e) => patch(i, { description: e.target.value })} /></FormField>
            <Button variant="danger" onClick={() => setCats((x) => x.filter((_, k) => k !== i))} aria-label={`Remove category ${c.label || i + 1}`}><Trash2 className="h-4 w-4" /></Button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button icon={Plus} disabled={cats.length >= max} onClick={() => setCats((c) => [...c, { key: "", label: "", description: "" }])}>Add category</Button>
          <Button variant="primary" disabled={saving} onClick={() => save(async () => onSaved(await adminApi.update({ categories: cats.map((c) => ({ ...c, key: c.key || undefined })) })))}>{saving ? "Saving…" : "Save categories"}</Button>
        </div>
        <SaveStatus saved={saved} error={error} />
      </div>
    </PanelCard>
  );
}
