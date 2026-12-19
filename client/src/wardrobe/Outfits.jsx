import { useMemo, useState } from "react";
import { Save, Trash2 } from "lucide-react";
import { Button, EmptyState, ErrorState, FormField, PageHeader, SelectInput, SkeletonRows, TextInput } from "../platform/ui/index.jsx";
import { Notice } from "../mirror/ui.jsx";
import { useApi } from "../platform/useApi.js";
import { fetchAllItems, wardrobeApi } from "./api.js";
import { CATEGORIES, OCCASIONS, label } from "./constants.js";
import { FOCUS, ItemChip, SectionTitle, Thumb, indexById } from "./common.jsx";
import { dayLabel, todayIso } from "./wardrobeMath.js";
import Matches from "./Matches.jsx";

/** Build an outfit only from items you own; see rule-based suggestions for the first piece you pick. */
export default function Outfits() {
  const items = useApi((signal) => fetchAllItems(signal), []);
  const outfits = useApi((signal) => wardrobeApi.outfits(signal), []);
  const history = useApi((signal) => wardrobeApi.outfitHistory(signal), []);
  const [picked, setPicked] = useState([]);
  const [name, setName] = useState("");
  const [occasion, setOccasion] = useState("");
  const [filter, setFilter] = useState("");
  const [matches, setMatches] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const byId = useMemo(() => indexById(items.data || []), [items.data]);

  const chosen = picked.map((id) => byId.get(id)).filter(Boolean);
  const visible = (items.data || []).filter((i) => !picked.includes(i.id) && (!filter || i.category === filter));

  async function add(id) {
    const next = [...picked, id];
    setPicked(next);
    if (next.length === 1) {
      try {
        setMatches(await wardrobeApi.compatibility({ itemId: id }));
      } catch {
        setMatches(null);
      }
    }
  }
  const remove = (id) => {
    const next = picked.filter((x) => x !== id);
    setPicked(next);
    if (!next.length) setMatches(null);
  };

  const run = async (fn, ok) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      if (ok) setMsg({ tone: "success", text: ok });
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    run(async () => {
      await wardrobeApi.createOutfit({ name: name.trim(), itemIds: picked, occasion });
      setPicked([]);
      setName("");
      setOccasion("");
      setMatches(null);
      outfits.reload();
    }, "Outfit saved.");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Digital wardrobe" title="Outfits" description="Combine pieces you own. Suggestions come from simple colour rules, not from a prediction of taste." />

      <section className="grid gap-4 lg:grid-cols-2" aria-label="Outfit builder">
        <div className="glass flex flex-col gap-3 rounded-2xl p-5">
          <SectionTitle>Pick pieces</SectionTitle>
          <SelectInput aria-label="Show category" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All categories</option>
            {Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </SelectInput>
          {items.loading && !items.data ? <SkeletonRows rows={4} label="Loading your closet" /> : items.error ? <ErrorState error={items.error} onRetry={items.reload} /> : visible.length === 0 ? (
            <p className="text-sm text-zinc-500">{items.data?.length ? "Nothing left in this category." : "Add items to your closet first."}</p>
          ) : (
            <ul className="grid max-h-96 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
              {visible.map((i) => (
                <li key={i.id}>
                  <button type="button" onClick={() => add(i.id)} aria-label={`Add ${i.name} to the outfit`} className={`flex w-full cursor-pointer flex-col overflow-hidden rounded-xl bg-white/[0.03] text-left hover:bg-white/[0.07] ${FOCUS}`}>
                    <Thumb item={i} className="aspect-square w-full" />
                    <span className="truncate px-2 py-1.5 text-[11px] text-zinc-300">{i.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-3">
          <div className="glass flex flex-col gap-3 rounded-2xl p-5">
            <SectionTitle>This outfit</SectionTitle>
            {chosen.length === 0 ? <p className="text-sm text-zinc-500">Pick at least one piece.</p> : (
              <ul className="flex flex-wrap gap-2" aria-label="Pieces in this outfit">
                {chosen.map((i) => <ItemChip key={i.id} item={i} onRemove={() => remove(i.id)} />)}
              </ul>
            )}
            <FormField label="Outfit name">
              <TextInput value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Monday client meeting" />
            </FormField>
            <FormField label="Occasion">
              <SelectInput value={occasion} onChange={(e) => setOccasion(e.target.value)}>
                <option value="">Not specified</option>
                {OCCASIONS.map((o) => <option key={o} value={o}>{label(o)}</option>)}
              </SelectInput>
            </FormField>
            <Button variant="primary" icon={Save} disabled={busy || !name.trim() || !picked.length} onClick={save}>Save outfit</Button>
            {msg && <Notice tone={msg.tone} role="status">{msg.text}</Notice>}
          </div>
          {matches && <Matches result={matches} title="Suggested with your first piece" onPick={(m) => !picked.includes(m.id) && add(m.id)} />}
        </div>
      </section>

      <section aria-label="Saved outfits">
        <SectionTitle>Saved outfits</SectionTitle>
        {outfits.loading && !outfits.data ? <SkeletonRows rows={2} label="Loading outfits" /> : outfits.error ? <ErrorState error={outfits.error} onRetry={outfits.reload} /> : outfits.data.items.length === 0 ? (
          <EmptyState title="No saved outfits yet" description="Build one above and save it to wear, plan or repeat." />
        ) : (
          <ul className="flex flex-col gap-3">
            {outfits.data.items.map((o) => (
              <li key={o.id} className="glass rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-semibold text-white">{o.name}</h3>
                    <p className="text-xs text-zinc-500">{o.occasion ? `${label(o.occasion)} · ` : ""}Worn {o.timesWorn} {o.timesWorn === 1 ? "time" : "times"}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button disabled={busy} onClick={() => run(async () => { await wardrobeApi.wearOutfit(o.id); outfits.reload(); history.reload(); items.reload(); }, `Logged “${o.name}” as worn today.`)}>Worn today</Button>
                    <button type="button" aria-label={`Delete outfit ${o.name}`} onClick={() => run(async () => { await wardrobeApi.deleteOutfit(o.id); outfits.reload(); history.reload(); }, "Outfit deleted.")} className={`flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-zinc-400 hover:bg-white/[0.06] hover:text-red-300 ${FOCUS}`}>
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {o.itemIds.map((id) => (byId.get(id) ? <ItemChip key={id} item={byId.get(id)} /> : <li key={id} className="rounded-xl bg-white/[0.03] px-3 py-2 text-xs text-zinc-500">Item no longer in your closet</li>))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Outfit history">
        <SectionTitle hint={`Today is ${dayLabel(todayIso())}.`}>Outfit history</SectionTitle>
        {history.data?.items?.length ? (
          <ol className="flex flex-col gap-1.5 text-sm">
            {history.data.items.slice(0, 20).map((h) => (
              <li key={`${h.date}-${h.outfitId}`} className="flex justify-between rounded-xl bg-white/[0.03] px-3 py-2">
                <span className="text-zinc-200">{h.name}</span>
                <span className="text-zinc-500">{dayLabel(h.date)}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-zinc-500">Nothing logged yet. Use “Worn today” on a saved outfit.</p>
        )}
      </section>
    </div>
  );
}
