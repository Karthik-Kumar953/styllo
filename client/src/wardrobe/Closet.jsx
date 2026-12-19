import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Search, Shirt } from "lucide-react";
import { Button, EmptyState, ErrorState, Pagination, SelectInput, SkeletonCards, TextInput, PageHeader } from "../platform/ui/index.jsx";
import { Notice } from "../mirror/ui.jsx";
import { useApi, useDebounced } from "../platform/useApi.js";
import { wardrobeApi } from "./api.js";
import { BASE, CATEGORIES, COLOR_FILTERS, OCCASIONS, PATTERNS, SEASONS, SORTS, label } from "./constants.js";
import { Chip, ItemCard } from "./common.jsx";

const PAGE_SIZE = 24;

export default function Closet() {
  const [q, setQ] = useState("");
  const [f, setF] = useState({ category: "", color: "", pattern: "", occasion: "", season: "", collection: "", sort: "newest", favorite: false, unworn: false });
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState(null);
  const [toast, setToast] = useState(null);
  const dq = useDebounced(q, 250);
  const set = (k, v) => {
    setF((s) => ({ ...s, [k]: v }));
    setPage(1);
  };

  const cols = useApi((signal) => wardrobeApi.collections(signal), []);
  const items = useApi(
    (signal) =>
      wardrobeApi.listItems(
        { q: dq, category: f.category, color: f.color, pattern: f.pattern, occasion: f.occasion, season: f.season, collection: f.collection, sort: f.sort, favorite: f.favorite ? 1 : "", unworn: f.unworn ? 1 : "", page, pageSize: PAGE_SIZE },
        signal,
      ),
    [dq, f, page],
  );
  useEffect(() => setPage(1), [dq]);

  const act = useCallback(
    async (item, fn, okMsg) => {
      setBusyId(item.id);
      try {
        await fn();
        setToast({ tone: "success", text: okMsg });
        items.reload();
      } catch (err) {
        setToast({ tone: "error", text: err.message });
      } finally {
        setBusyId(null);
      }
    },
    [items],
  );

  const data = items.data;
  const filtered = Boolean(dq || f.category || f.color || f.pattern || f.occasion || f.season || f.collection || f.favorite || f.unworn);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Digital wardrobe"
        title="Your closet"
        description="Only you can see these items. Photos are resized on your device before they're saved."
        actions={
          <Link to={`${BASE}/add`}>
            <Button variant="primary" icon={Plus} tabIndex={-1}>
              Add an item
            </Button>
          </Link>
        }
      />

      <form role="search" aria-label="Search your closet" onSubmit={(e) => e.preventDefault()} className="glass flex flex-col gap-3 rounded-2xl p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
          <TextInput type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, brand, colour, fabric…" aria-label="Search your closet" className="pl-9" />
        </div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-7">
          <SelectInput aria-label="Category" value={f.category} onChange={(e) => set("category", e.target.value)}>
            <option value="">All categories</option>
            {Object.entries(CATEGORIES).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </SelectInput>
          <SelectInput aria-label="Colour" value={f.color} onChange={(e) => set("color", e.target.value)}>
            <option value="">Any colour</option>
            {COLOR_FILTERS.map((c) => (
              <option key={c} value={c}>
                {label(c)}
              </option>
            ))}
          </SelectInput>
          <SelectInput aria-label="Pattern" value={f.pattern} onChange={(e) => set("pattern", e.target.value)}>
            <option value="">Any pattern</option>
            {PATTERNS.map((p) => (
              <option key={p} value={p}>
                {label(p)}
              </option>
            ))}
          </SelectInput>
          <SelectInput aria-label="Occasion" value={f.occasion} onChange={(e) => set("occasion", e.target.value)}>
            <option value="">Any occasion</option>
            {OCCASIONS.map((o) => (
              <option key={o} value={o}>
                {label(o)}
              </option>
            ))}
          </SelectInput>
          <SelectInput aria-label="Season" value={f.season} onChange={(e) => set("season", e.target.value)}>
            <option value="">Any season</option>
            {SEASONS.map((s) => (
              <option key={s} value={s}>
                {label(s)}
              </option>
            ))}
          </SelectInput>
          <SelectInput aria-label="Collection" value={f.collection} onChange={(e) => set("collection", e.target.value)}>
            <option value="">All collections</option>
            {(cols.data?.items || []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectInput>
          <SelectInput aria-label="Sort by" value={f.sort} onChange={(e) => set("sort", e.target.value)}>
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </SelectInput>
        </div>
        <div className="flex flex-wrap gap-2">
          <Chip active={f.favorite} onClick={() => set("favorite", !f.favorite)}>
            Favourites
          </Chip>
          <Chip active={f.unworn} onClick={() => set("unworn", !f.unworn)}>
            Never worn
          </Chip>
        </div>
      </form>

      {toast && (
        <div role="status" aria-live="polite">
          <Notice tone={toast.tone}>{toast.text}</Notice>
        </div>
      )}

      {items.loading && !data ? (
        <SkeletonCards count={8} label="Loading your closet" />
      ) : items.error ? (
        <ErrorState error={items.error} onRetry={items.reload} title="Couldn't load your closet" />
      ) : data && data.total === 0 ? (
        <EmptyState
          icon={Shirt}
          title={filtered ? "Nothing matches those filters" : "Your closet is empty"}
          description={filtered ? "Try removing a filter or searching for something else." : "Add a photo of a piece you own. Colour is picked automatically; you confirm the rest."}
          action={
            !filtered && (
              <Link to={`${BASE}/add`}>
                <Button variant="primary" icon={Plus} tabIndex={-1}>
                  Add your first item
                </Button>
              </Link>
            )
          }
        />
      ) : (
        <>
          <p className="text-xs text-zinc-500" aria-live="polite">
            {data.total} {data.total === 1 ? "item" : "items"}
          </p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {data.items.map((it) => (
              <ItemCard
                key={it.id}
                item={it}
                busy={busyId === it.id}
                onFavorite={(i) => act(i, () => wardrobeApi.updateItem(i.id, { favorite: !i.favorite }), i.favorite ? "Removed from favourites." : "Added to favourites.")}
                onWorn={(i) => act(i, () => wardrobeApi.logWear(i.id), `Logged a wear for ${i.name}.`)}
              />
            ))}
          </ul>
          <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} />
        </>
      )}
    </div>
  );
}
