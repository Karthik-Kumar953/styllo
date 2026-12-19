import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Heart, Pencil, Trash2, Wand2 } from "lucide-react";
import { Badge, Button, ConfirmDialog, ErrorState, FormField, SelectInput, Skeleton, TextInput } from "../platform/ui/index.jsx";
import { Notice, PanelCard } from "../mirror/ui.jsx";
import { useApi } from "../platform/useApi.js";
import { wardrobeApi } from "./api.js";
import { BASE, label } from "./constants.js";
import { FOCUS, SectionTitle, Swatch, Thumb } from "./common.jsx";
import { costPerWearText, dayLabel, todayIso } from "./wardrobeMath.js";
import ItemForm from "./ItemForm.jsx";
import Matches from "./Matches.jsx";

export default function ItemPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const item = useApi((signal) => wardrobeApi.getItem(id, signal), [id]);
  const cols = useApi((signal) => wardrobeApi.collections(signal), []);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [date, setDate] = useState(todayIso());
  const [matches, setMatches] = useState(null);
  const [matching, setMatching] = useState(false);

  const run = async (fn, ok) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      if (ok) setMsg({ tone: "success", text: ok });
      item.reload();
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  };

  if (item.loading && !item.data) {
    return (
      <div role="status" className="grid gap-4 md:grid-cols-2">
        <span className="sr-only">Loading item…</span>
        <Skeleton className="aspect-[4/5] w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (item.error) return <ErrorState error={item.error} onRetry={item.reload} title={item.error.status === 404 ? "That item isn't in your closet" : "Couldn't load the item"} />;
  const it = item.data;

  if (editing) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="font-display text-2xl font-bold text-white">Edit {it.name}</h1>
        <ItemForm
          item={it}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            item.reload();
          }}
        />
      </div>
    );
  }

  const memberOf = (cols.data?.items || []).filter((c) => c.itemIds.includes(it.id));
  const addable = (cols.data?.items || []).filter((c) => !c.itemIds.includes(it.id));

  async function findMatches() {
    setMatching(true);
    try {
      setMatches(await wardrobeApi.compatibility({ itemId: it.id }));
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    } finally {
      setMatching(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <Link to={BASE} className={`inline-flex min-h-11 w-fit items-center gap-1.5 rounded-lg text-sm text-zinc-400 hover:text-white ${FOCUS}`}>
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to closet
      </Link>
      <div className="grid gap-5 md:grid-cols-[minmax(0,360px)_1fr]">
        <div className="glass overflow-hidden rounded-2xl">{it.image ? <img src={it.image} alt={it.name} className="w-full object-cover" /> : <Thumb item={it} className="aspect-[4/5] w-full" />}</div>
        <div className="flex flex-col gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-white">{it.name}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-zinc-400">
              {label(it.subtype || it.category)}
              {it.categorySource === "suggested" && <Badge tone="info">Type suggested by detector</Badge>}
              {it.favorite && <Badge tone="warning">Favourite</Badge>}
            </p>
          </div>
          <dl className="glass grid grid-cols-2 gap-x-4 gap-y-3 rounded-2xl p-5 text-sm">
            <Row k="Colours">
              <span className="flex flex-wrap items-center gap-2">
                {it.colors.length ? it.colors.map((c) => <span key={c.hex} className="flex items-center gap-1.5"><Swatch hex={c.hex} name={c.name} /> {label(c.name)}</span>) : "Not recorded"}
              </span>
            </Row>
            <Row k="Pattern">
              {label(it.pattern)} {it.patternSource === "suggested" && <Badge tone="info">Suggested</Badge>}
            </Row>
            <Row k="Fabric">{label(it.fabric)}</Row>
            <Row k="Brand">{it.brand || "—"}</Row>
            <Row k="Occasions">{it.occasions.length ? it.occasions.map(label).join(", ") : "Any"}</Row>
            <Row k="Seasons">{it.seasons.length ? it.seasons.map(label).join(", ") : "Year-round"}</Row>
            <Row k="Cost per wear" wide>{costPerWearText(it)}</Row>
            {it.notes && <Row k="Notes" wide>{it.notes}</Row>}
          </dl>

          {msg && <Notice tone={msg.tone} role="status">{msg.text}</Notice>}

          <div className="flex flex-wrap gap-2">
            <Button icon={Pencil} onClick={() => setEditing(true)}>Edit</Button>
            <Button icon={Heart} disabled={busy} aria-pressed={it.favorite} onClick={() => run(() => wardrobeApi.updateItem(it.id, { favorite: !it.favorite }))}>
              {it.favorite ? "Unfavourite" : "Favourite"}
            </Button>
            <Button icon={Wand2} onClick={findMatches} disabled={matching}>{matching ? "Looking…" : "What goes with this?"}</Button>
            <Button variant="danger" icon={Trash2} onClick={() => setConfirmDelete(true)}>Delete</Button>
          </div>
        </div>
      </div>

      <PanelCard eyebrow="Wear log" title={`${it.wears} ${it.wears === 1 ? "wear" : "wears"} recorded`}>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => wardrobeApi.logWear(it.id, date), "Wear logged.");
          }}
        >
          <FormField label="Date worn">
            <TextInput type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} />
          </FormField>
          <Button type="submit" variant="primary" disabled={busy || !date}>Log wear</Button>
        </form>
        {it.wearLog.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Logged wears">
            {[...it.wearLog].reverse().slice(0, 30).map((d) => (
              <li key={d} className="flex items-center gap-1 rounded-full bg-white/[0.05] py-0.5 pl-3 text-xs text-zinc-300">
                {dayLabel(d)}
                <button type="button" onClick={() => run(() => wardrobeApi.unlogWear(it.id, d), "Wear removed.")} aria-label={`Remove wear on ${dayLabel(d)}`} className={`flex h-11 w-9 cursor-pointer items-center justify-center text-zinc-500 hover:text-white ${FOCUS}`}>×</button>
              </li>
            ))}
          </ul>
        )}
      </PanelCard>

      <div className="glass rounded-2xl p-5">
        <SectionTitle>Collections</SectionTitle>
        <div className="flex flex-wrap items-center gap-2">
          {memberOf.length === 0 && <p className="text-sm text-zinc-500">Not in any collection.</p>}
          {memberOf.map((c) => (
            <Badge key={c.id}>
              {c.name}
              <button type="button" aria-label={`Remove from ${c.name}`} className={`ml-1 min-h-6 cursor-pointer px-1 ${FOCUS}`} onClick={() => run(() => wardrobeApi.updateCollection(c.id, { itemIds: c.itemIds.filter((x) => x !== it.id) }).then(cols.reload))}>×</button>
            </Badge>
          ))}
          {addable.length > 0 && (
            <SelectInput aria-label="Add to a collection" className="w-auto" value="" onChange={(e) => { const c = addable.find((x) => x.id === e.target.value); if (c) run(() => wardrobeApi.updateCollection(c.id, { itemIds: [...c.itemIds, it.id] }).then(cols.reload), `Added to ${c.name}.`); }}>
              <option value="">Add to collection…</option>
              {addable.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </SelectInput>
          )}
        </div>
      </div>

      {matches && <Matches result={matches} title={`Goes with ${it.name}`} />}

      <ConfirmDialog
        open={confirmDelete}
        title="Delete this item?"
        message="This removes the item, its photo and its wear log from your closet. Saved outfits that used it will show it as missing."
        confirmLabel="Delete item"
        danger
        busy={busy}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          setBusy(true);
          try {
            await wardrobeApi.deleteItem(it.id);
            navigate(BASE);
          } catch (err) {
            setMsg({ tone: "error", text: err.message });
            setConfirmDelete(false);
            setBusy(false);
          }
        }}
      />
    </div>
  );
}

function Row({ k, children, wide }) {
  return (
    <div className={wide ? "col-span-2" : ""}>
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{k}</dt>
      <dd className="mt-0.5 text-zinc-200">{children}</dd>
    </div>
  );
}
