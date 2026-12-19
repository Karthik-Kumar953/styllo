import { useState } from "react";
import { Link } from "react-router-dom";
import { FolderPlus, Trash2 } from "lucide-react";
import { Button, ConfirmDialog, EmptyState, ErrorState, FormField, PageHeader, SkeletonRows, TextInput } from "../platform/ui/index.jsx";
import { Notice } from "../mirror/ui.jsx";
import { useApi } from "../platform/useApi.js";
import { fetchAllItems, wardrobeApi } from "./api.js";
import { BASE } from "./constants.js";
import { FOCUS, ItemChip, indexById } from "./common.jsx";

export default function Collections() {
  const cols = useApi((signal) => wardrobeApi.collections(signal), []);
  const all = useApi((signal) => fetchAllItems(signal), []);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState(null);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const byId = indexById(all.data || []);

  const run = async (fn) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      cols.reload();
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow="Digital wardrobe" title="Collections" description="Group items however you like: work week, wedding season, travel capsule." />
      <form
        className="glass flex flex-wrap items-end gap-2 rounded-2xl p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          run(async () => {
            await wardrobeApi.createCollection({ name: name.trim() });
            setName("");
          });
        }}
      >
        <FormField label="New collection" className="min-w-52 flex-1">
          <TextInput value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Office favourites" />
        </FormField>
        <Button type="submit" variant="primary" icon={FolderPlus} disabled={busy || !name.trim()}>Create</Button>
      </form>
      {msg && <Notice tone={msg.tone} role="alert">{msg.text}</Notice>}

      {cols.loading && !cols.data ? <SkeletonRows rows={3} label="Loading collections" /> : cols.error ? <ErrorState error={cols.error} onRetry={cols.reload} /> : cols.data.items.length === 0 ? (
        <EmptyState title="No collections yet" description="Create one above, then add items from an item's page." />
      ) : (
        <ul className="flex flex-col gap-3">
          {cols.data.items.map((c) => {
            const members = c.itemIds.map((id) => byId.get(id)).filter(Boolean);
            return (
              <li key={c.id} className="glass rounded-2xl p-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-semibold text-white">{c.name} <span className="text-xs font-normal text-zinc-500">· {c.count} {c.count === 1 ? "item" : "items"}</span></h2>
                  <button type="button" onClick={() => setDel(c)} aria-label={`Delete collection ${c.name}`} className={`flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-zinc-400 hover:bg-white/[0.06] hover:text-red-300 ${FOCUS}`}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                {members.length > 0 ? (
                  <ul className="mt-3 flex flex-wrap gap-2">
                    {members.map((m) => <ItemChip key={m.id} item={m} onRemove={() => run(() => wardrobeApi.updateCollection(c.id, { itemIds: c.itemIds.filter((x) => x !== m.id) }))} />)}
                  </ul>
                ) : (
                  <p className="mt-2 text-sm text-zinc-500">Empty. Open an item and use “Add to collection”, or <Link to={BASE} className={`underline ${FOCUS}`}>browse your closet</Link>.</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={Boolean(del)}
        title="Delete this collection?"
        message={`The collection “${del?.name}” will be removed. The items in it stay in your closet.`}
        confirmLabel="Delete collection"
        danger
        busy={busy}
        onCancel={() => setDel(null)}
        onConfirm={() => run(() => wardrobeApi.deleteCollection(del.id)).then(() => setDel(null))}
      />
    </div>
  );
}
