import { useMemo, useState } from "react";
import { Briefcase, CloudSun, Layers } from "lucide-react";
import { Button, FormField, PageHeader, SelectInput, TextInput } from "../platform/ui/index.jsx";
import { Notice } from "../mirror/ui.jsx";
import { useApi } from "../platform/useApi.js";
import { fetchAllItems, wardrobeApi } from "./api.js";
import { OCCASIONS, SEASONS, WEATHER_CONDITIONS, label } from "./constants.js";
import { Chip, ItemChip, SectionTitle, indexById } from "./common.jsx";
import { toggleIn } from "./wardrobeMath.js";

function Ids({ ids, byId }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {ids.map((id) => (byId.get(id) ? <ItemChip key={id} item={byId.get(id)} /> : null))}
    </ul>
  );
}

export default function Travel() {
  const items = useApi((s) => fetchAllItems(s), []);
  const byId = useMemo(() => indexById(items.data || []), [items.data]);
  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow="Digital wardrobe" title="Capsule, packing and weather" description="All suggestions use only items in your closet and only the conditions you type in. No weather service is contacted." />
      <Packing byId={byId} />
      <Capsule byId={byId} />
      <Weather byId={byId} />
    </div>
  );
}

function useSubmit(fn) {
  const [state, setState] = useState({ res: null, err: null, busy: false });
  return [
    state,
    async () => {
      setState((s) => ({ ...s, busy: true, err: null }));
      try {
        setState({ res: await fn(), err: null, busy: false });
      } catch (e) {
        setState({ res: null, err: e.message, busy: false });
      }
    },
  ];
}

function Packing({ byId }) {
  const [f, setF] = useState({ days: 5, maxItems: 10, laundry: false, tempC: "", rain: false, occasions: [] });
  const [{ res, err, busy }, submit] = useSubmit(() => wardrobeApi.packing({ days: Number(f.days), maxItems: Number(f.maxItems), laundry: f.laundry, rain: f.rain, occasions: f.occasions, tempC: f.tempC === "" ? undefined : Number(f.tempC) }));
  return (
    <section aria-label="Travel packing" className="glass flex flex-col gap-4 rounded-2xl p-5">
      <SectionTitle hint="Respects your item limit, the number of days and whether you can wash clothes.">
        <span className="inline-flex items-center gap-2"><Briefcase className="h-4 w-4" aria-hidden="true" /> Travel packing</span>
      </SectionTitle>
      <form className="grid grid-cols-2 items-end gap-3 md:grid-cols-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <FormField label="Days"><TextInput type="number" min="1" max="30" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></FormField>
        <FormField label="Item limit"><TextInput type="number" min="1" max="40" value={f.maxItems} onChange={(e) => setF({ ...f, maxItems: e.target.value })} /></FormField>
        <FormField label="Expected temperature (°C)" hint="Optional, you enter it."><TextInput type="number" value={f.tempC} onChange={(e) => setF({ ...f, tempC: e.target.value })} /></FormField>
        <div className="flex flex-col gap-1">
          <label className="flex min-h-11 items-center gap-2 text-sm text-zinc-300"><input type="checkbox" className="h-4 w-4 accent-primary-500" checked={f.laundry} onChange={(e) => setF({ ...f, laundry: e.target.checked })} /> I can do laundry</label>
          <label className="flex min-h-11 items-center gap-2 text-sm text-zinc-300"><input type="checkbox" className="h-4 w-4 accent-primary-500" checked={f.rain} onChange={(e) => setF({ ...f, rain: e.target.checked })} /> Rain expected</label>
        </div>
        <fieldset className="col-span-2 md:col-span-3">
          <legend className="mb-1.5 text-xs font-semibold text-zinc-300">Occasions (optional)</legend>
          <div className="flex flex-wrap gap-2">{OCCASIONS.map((o) => <Chip key={o} active={f.occasions.includes(o)} onClick={() => setF({ ...f, occasions: toggleIn(f.occasions, o) })}>{label(o)}</Chip>)}</div>
        </fieldset>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "Planning…" : "Plan my packing"}</Button>
      </form>
      {err && <Notice tone="error" role="alert">{err}</Notice>}
      {res && (
        <div className="flex flex-col gap-3" aria-live="polite">
          <p className="text-sm text-zinc-300">Pack <strong>{res.itemIds.length}</strong> of your items (limit {res.maxItems}) for {res.days} days. {res.outfitsPlanned} of {res.outfitsNeeded} fresh outfits planned.</p>
          {res.warnings.map((w) => <Notice key={w} tone="warning">{w}</Notice>)}
          {res.itemIds.length > 0 && <Ids ids={res.itemIds} byId={byId} />}
          {res.outfits.length > 0 && (
            <ol className="flex flex-col gap-1.5 text-sm text-zinc-300">
              {res.outfits.map((o, i) => <li key={i} className="rounded-xl bg-white/[0.03] px-3 py-2">Outfit {i + 1}: {o.itemIds.map((id) => byId.get(id)?.name || "Item").join(" + ")}</li>)}
            </ol>
          )}
          <details className="text-xs text-zinc-500"><summary className="cursor-pointer">Assumptions</summary><ul className="mt-1 list-disc pl-5">{res.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></details>
        </div>
      )}
    </section>
  );
}

function Capsule({ byId }) {
  const [f, setF] = useState({ maxItems: 12, occasion: "", season: "" });
  const [{ res, err, busy }, submit] = useSubmit(() => wardrobeApi.capsule({ maxItems: Number(f.maxItems), occasion: f.occasion || undefined, season: f.season || undefined }));
  return (
    <section aria-label="Capsule wardrobe" className="glass flex flex-col gap-4 rounded-2xl p-5">
      <SectionTitle hint="The smallest set of your own pieces that mixes into the most valid outfits.">
        <span className="inline-flex items-center gap-2"><Layers className="h-4 w-4" aria-hidden="true" /> Capsule wardrobe</span>
      </SectionTitle>
      <form className="grid grid-cols-2 items-end gap-3 md:grid-cols-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <FormField label="Number of items"><TextInput type="number" min="2" max="40" value={f.maxItems} onChange={(e) => setF({ ...f, maxItems: e.target.value })} /></FormField>
        <FormField label="Occasion"><SelectInput value={f.occasion} onChange={(e) => setF({ ...f, occasion: e.target.value })}><option value="">Any</option>{OCCASIONS.map((o) => <option key={o} value={o}>{label(o)}</option>)}</SelectInput></FormField>
        <FormField label="Season"><SelectInput value={f.season} onChange={(e) => setF({ ...f, season: e.target.value })}><option value="">Any</option>{SEASONS.map((s) => <option key={s} value={s}>{label(s)}</option>)}</SelectInput></FormField>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "Building…" : "Build capsule"}</Button>
      </form>
      {err && <Notice tone="error" role="alert">{err}</Notice>}
      {res && (
        <div className="flex flex-col gap-3" aria-live="polite">
          {res.itemIds.length === 0 ? <Notice tone="info">Not enough matching items yet{res.gaps.length ? `: you need ${res.gaps.join(" and ")}` : ""}.</Notice> : (
            <>
              <p className="text-sm text-zinc-300"><strong>{res.itemIds.length}</strong> pieces make <strong>{res.outfits.topBottomCombos}</strong> top-and-bottom outfits{res.outfits.counts.footwear ? ` (${res.outfits.withFootwearCombos} with footwear)` : ""}.</p>
              <ul className="flex flex-col gap-1.5 text-sm">
                {res.items.map((i) => <li key={i.id} className="flex justify-between gap-3 rounded-xl bg-white/[0.03] px-3 py-2"><span className="text-zinc-200">{byId.get(i.id)?.name || i.name}</span><span className="text-xs text-zinc-500">{i.reason}</span></li>)}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function Weather({ byId }) {
  const [f, setF] = useState({ tempC: "", conditions: [] });
  const [{ res, err, busy }, submit] = useSubmit(() => wardrobeApi.weather({ tempC: f.tempC === "" ? undefined : Number(f.tempC), conditions: f.conditions }));
  return (
    <section aria-label="Weather-aware tips" className="glass flex flex-col gap-4 rounded-2xl p-5">
      <SectionTitle hint="Type in today's conditions; tips and item suggestions follow from rules, not from a forecast.">
        <span className="inline-flex items-center gap-2"><CloudSun className="h-4 w-4" aria-hidden="true" /> Weather-aware tips</span>
      </SectionTitle>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <FormField label="Temperature (°C)" className="max-w-48"><TextInput type="number" value={f.tempC} onChange={(e) => setF({ ...f, tempC: e.target.value })} /></FormField>
        <fieldset>
          <legend className="mb-1.5 text-xs font-semibold text-zinc-300">Conditions</legend>
          <div className="flex flex-wrap gap-2">{WEATHER_CONDITIONS.map((c) => <Chip key={c} active={f.conditions.includes(c)} onClick={() => setF({ ...f, conditions: toggleIn(f.conditions, c) })}>{label(c)}</Chip>)}</div>
        </fieldset>
        <div><Button type="submit" variant="primary" disabled={busy}>{busy ? "Checking…" : "Get tips"}</Button></div>
      </form>
      {err && <Notice tone="error" role="alert">{err}</Notice>}
      {res && (
        <div className="flex flex-col gap-3" aria-live="polite">
          <p className="text-xs text-zinc-500">{res.message}</p>
          {res.tips.map((t) => (
            <div key={t.id} className="rounded-xl bg-white/[0.03] p-3">
              <p className="text-sm text-zinc-200">{t.text} <span className="text-xs text-zinc-500">{t.basis}</span></p>
              {t.itemIds.length > 0 && <div className="mt-2"><Ids ids={t.itemIds} byId={byId} /></div>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
