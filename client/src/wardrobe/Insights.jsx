import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Button, ErrorState, FormField, PageHeader, SelectInput, SkeletonRows } from "../platform/ui/index.jsx";
import { Notice } from "../mirror/ui.jsx";
import { useApi } from "../platform/useApi.js";
import { fetchAllItems, wardrobeApi } from "./api.js";
import { BASE, CATEGORIES, PATTERNS, label } from "./constants.js";
import { FOCUS, SectionTitle, Swatch, Thumb, indexById } from "./common.jsx";
import { dayLabel, inr } from "./wardrobeMath.js";
import Matches from "./Matches.jsx";

const Card = ({ children, label: aria }) => <section aria-label={aria} className="glass rounded-2xl p-5">{children}</section>;
const Stat = ({ k, v }) => (
  <div className="rounded-xl bg-white/[0.04] px-4 py-3">
    <dt className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{k}</dt>
    <dd className="mt-0.5 font-display text-xl font-bold text-white">{v}</dd>
  </div>
);
const ItemLink = ({ item }) => <Link to={`${BASE}/items/${item.id}`} className={`rounded font-semibold text-white hover:underline ${FOCUS}`}>{item.name}</Link>;

export default function Insights() {
  const summary = useApi((s) => wardrobeApi.summary(s), []);
  const dups = useApi((s) => wardrobeApi.duplicates(s), []);
  const combos = useApi((s) => wardrobeApi.combinations(s), []);
  const ess = useApi((s) => wardrobeApi.essentials(s), []);
  const items = useApi((s) => fetchAllItems(s), []);
  const byId = useMemo(() => indexById(items.data || []), [items.data]);
  const [showCombos, setShowCombos] = useState(false);
  const [msg, setMsg] = useState(null);

  const dismiss = async (p) => {
    try {
      await wardrobeApi.dismissDuplicate(p.a.id, p.b.id);
      dups.reload();
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    }
  };
  const name = (id) => byId.get(id)?.name || "Item";

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow="Digital wardrobe" title="Insights" description="Everything here is computed from what you've recorded. No ratings, no guesses about your taste." />
      {msg && <Notice tone={msg.tone} role="alert">{msg.text}</Notice>}

      <Card label="Summary">
        <SectionTitle>At a glance</SectionTitle>
        {summary.loading && !summary.data ? <SkeletonRows rows={2} label="Loading summary" /> : summary.error ? <ErrorState error={summary.error} onRetry={summary.reload} /> : (
          <>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat k="Items" v={summary.data.totalItems} />
              <Stat k="Wears logged" v={summary.data.sustainability.totalWears} />
              <Stat k="Never worn" v={summary.data.sustainability.itemsNeverWorn} />
              <Stat k="Spend recorded" v={summary.data.cost.itemsWithCost ? inr(summary.data.cost.totalSpendInr) : "—"} />
            </dl>
            <p className="mt-2 text-xs text-zinc-500">{summary.data.sustainability.note} {summary.data.cost.itemsWithoutCost > 0 && `${summary.data.cost.itemsWithoutCost} items have no cost entered.`}</p>
          </>
        )}
      </Card>

      <Card label="Cost per wear">
        <SectionTitle hint="Cost divided by the wears you logged. Items with no wears have no ratio.">Cost per wear</SectionTitle>
        {summary.data && summary.data.cost.rows.length === 0 ? <p className="text-sm text-zinc-500">Add a cost to an item to see this.</p> : (
          <ul className="flex flex-col gap-1.5 text-sm">
            {(summary.data?.cost.rows || []).slice(0, 12).map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.03] px-3 py-2">
                <ItemLink item={r} />
                <span className="shrink-0 text-xs text-zinc-400">{inr(r.costInr)} · {r.wears} {r.wears === 1 ? "wear" : "wears"} · <strong className="text-zinc-200">{r.costPerWear === null ? "no wears yet" : `${inr(r.costPerWear)} per wear`}</strong></span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card label="Possible duplicates">
        <SectionTitle hint={dups.data?.basis}>Possible duplicates</SectionTitle>
        {dups.loading && !dups.data ? <SkeletonRows rows={2} label="Checking for duplicates" /> : dups.error ? <ErrorState error={dups.error} onRetry={dups.reload} /> : dups.data.pairs.length === 0 ? <p className="text-sm text-zinc-500">No near-identical pieces found.</p> : (
          <ul className="flex flex-col gap-3">
            {dups.data.pairs.map((p) => (
              <li key={p.key} className="rounded-xl bg-white/[0.03] p-3">
                <div className="flex items-center gap-3">
                  {[p.a, p.b].map((x) => <Thumb key={x.id} item={byId.get(x.id) || {}} className="h-14 w-12 rounded-lg" />)}
                  <p className="min-w-0 flex-1 text-sm"><ItemLink item={p.a} /> and <ItemLink item={p.b} /></p>
                  <Button variant="ghost" onClick={() => dismiss(p)} aria-label={`Dismiss duplicate warning for ${p.a.name} and ${p.b.name}`}>Dismiss</Button>
                </div>
                <ul className="mt-2 list-disc pl-5 text-xs text-zinc-400">{p.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card label="Outfit combinations">
        <SectionTitle hint={combos.data?.note}>Outfit combinations</SectionTitle>
        {combos.loading && !combos.data ? <SkeletonRows rows={1} label="Counting combinations" /> : combos.error ? <ErrorState error={combos.error} onRetry={combos.reload} /> : (
          <>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat k="Top + bottom" v={combos.data.topBottomCombos} />
              <Stat k="With footwear" v={combos.data.counts.footwear ? combos.data.withFootwearCombos : "—"} />
              <Stat k="Tops / bottoms" v={`${combos.data.counts.tops} / ${combos.data.counts.bottoms}`} />
              <Stat k="Footwear" v={combos.data.counts.footwear} />
            </dl>
            {combos.data.combos.length > 0 && (
              <>
                <Button className="mt-3" variant="secondary" aria-expanded={showCombos} onClick={() => setShowCombos((s) => !s)}>{showCombos ? "Hide the list" : "List every combination"}</Button>
                {showCombos && (
                  <ul className="mt-3 flex max-h-96 flex-col gap-1.5 overflow-y-auto text-sm">
                    {combos.data.combos.slice(0, 300).map((c, i) => (
                      <li key={i} className="rounded-xl bg-white/[0.03] px-3 py-2 text-zinc-300">
                        {c.type === "set" ? name(c.setId) : `${name(c.topId)} + ${name(c.bottomId)}`}
                        {c.footwearIds.length > 0 && <span className="text-zinc-500"> · with {c.footwearIds.map(name).join(" or ")}</span>}
                      </li>
                    ))}
                  </ul>
                )}
                {(combos.data.truncated || combos.data.combos.length > 300) && <p className="mt-1 text-xs text-zinc-500">The counts above are exact; this list shows the first {Math.min(300, combos.data.combos.length)} pairs.</p>}
              </>
            )}
          </>
        )}
      </Card>

      <Card label="Missing essentials">
        <SectionTitle hint="A short rule list of gender-neutral basics. Only items you don't have are shown.">Missing essentials</SectionTitle>
        {ess.loading && !ess.data ? <SkeletonRows rows={2} label="Checking essentials" /> : ess.error ? <ErrorState error={ess.error} onRetry={ess.reload} /> : ess.data.missing.length === 0 ? <p className="text-sm text-zinc-500">Every basic on the list is covered.</p> : (
          <ul className="flex flex-col gap-2">
            {ess.data.missing.map((m) => (
              <li key={m.id} className="rounded-xl bg-white/[0.03] px-3 py-2">
                <p className="text-sm font-semibold text-white">{m.label} {m.optional && <span className="text-xs font-normal text-zinc-500">(optional)</span>}</p>
                <p className="text-xs text-zinc-400">{m.why}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card label="Sustainability">
        <SectionTitle hint={summary.data?.sustainability.definitions.underused}>Wear counts and underused items</SectionTitle>
        {summary.data && (summary.data.sustainability.underused.length === 0 ? <p className="text-sm text-zinc-500">No item meets the underused definition right now.</p> : (
          <ul className="flex flex-col gap-1.5 text-sm">
            {summary.data.sustainability.underused.slice(0, 15).map((u) => (
              <li key={u.id} className="flex justify-between gap-3 rounded-xl bg-white/[0.03] px-3 py-2">
                <ItemLink item={u} />
                <span className="text-xs text-zinc-400">{u.wears} {u.wears === 1 ? "wear" : "wears"} · {u.lastWorn ? `last ${dayLabel(u.lastWorn)}` : "never worn"}</span>
              </li>
            ))}
          </ul>
        ))}
      </Card>

      <NewGarment />
    </div>
  );
}

/** "What goes with this shirt?" for something you're considering. Results are your own items only. */
function NewGarment() {
  const [form, setForm] = useState({ category: "top", subtype: "shirt", color: "#14235a", pattern: "solid" });
  const [res, setRes] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (p) => setForm((f) => ({ ...f, ...p }));
  return (
    <Card label="What goes with a new garment">
      <SectionTitle hint="Thinking of buying something? See which of your actual items it would pair with, and why.">What goes with a new garment?</SectionTitle>
      <form
        className="grid grid-cols-2 items-end gap-3 md:grid-cols-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          try {
            setRes(await wardrobeApi.compatibility({ category: form.category, subtype: form.subtype || undefined, colors: [form.color], pattern: form.pattern }));
          } catch (x) {
            setErr(x.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <FormField label="Category">
          <SelectInput value={form.category} onChange={(e) => set({ category: e.target.value, subtype: "" })}>{Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</SelectInput>
        </FormField>
        <FormField label="Type">
          <SelectInput value={form.subtype} onChange={(e) => set({ subtype: e.target.value })}><option value="">Any</option>{CATEGORIES[form.category].subtypes.map((s) => <option key={s} value={s}>{label(s)}</option>)}</SelectInput>
        </FormField>
        <FormField label="Colour">
          <input type="color" value={form.color} onChange={(e) => set({ color: e.target.value })} className={`h-11 w-full cursor-pointer rounded-xl border border-white/10 bg-transparent ${FOCUS}`} />
        </FormField>
        <FormField label="Pattern">
          <SelectInput value={form.pattern} onChange={(e) => set({ pattern: e.target.value })}>{PATTERNS.map((p) => <option key={p} value={p}>{label(p)}</option>)}</SelectInput>
        </FormField>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "Checking…" : "Check"}</Button>
      </form>
      {err && <div className="mt-3"><Notice tone="error" role="alert">{err}</Notice></div>}
      {res && <div className="mt-4"><Matches result={res} title={`Goes with a new ${label(form.subtype || form.category).toLowerCase()}`} /></div>}
    </Card>
  );
}
