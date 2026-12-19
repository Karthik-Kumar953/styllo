import { useEffect, useState } from "react";
import { Check, Heart, Mic, Search, Shirt } from "lucide-react";
import { useApi, useDebounced } from "../platform/useApi.js";
import { DemoBadge, EmptyState, ErrorState, Pagination, SkeletonCards } from "../platform/ui/index.jsx";
import { ProductImage } from "../marketplace/parts.jsx";
import { useSpeechInput } from "../stylist/voice.js";
import { kioskApi } from "./kioskApi.js";
import { dispatchKiosk } from "./kioskStore.js";
import { isShortlisted } from "./kioskSession.js";
import { BigButton, FOCUS, money, toShortlistItem } from "./ui.jsx";

const PAGE_SIZE = 12;
const VOICE_LANGS = [
  { code: "en", label: "English" },
  { code: "te", label: "తెలుగు" },
  { code: "hi", label: "हिन्दी" },
];

export function ProductTile({ product, session, onOpen }) {
  const listed = isShortlisted(session, product.productId);
  const sizes = product.variants.filter((v) => v.inStock).map((v) => v.size).filter(Boolean);
  return (
    <article className="glass relative flex flex-col overflow-hidden rounded-2xl">
      <button type="button" onClick={() => onOpen(product.productId)} className={`block text-left ${FOCUS}`} aria-label={`${product.name}, details`}>
        <div className="relative">
          <ProductImage src={product.image} alt="" className="aspect-[4/5] w-full" />
          {product.demo && <DemoBadge className="absolute left-2 top-2" />}
        </div>
        <div className="flex flex-col gap-1 p-4">
          <h3 className="font-display text-lg font-semibold leading-tight text-white">{product.name}</h3>
          <p className="text-sm text-zinc-400">{[product.brand, product.category].filter(Boolean).join(" · ")}</p>
          <p className="text-base font-semibold text-zinc-100">From {money(product.priceFrom, product.currency)}</p>
          <p className="text-sm text-emerald-300">{sizes.length ? `In stock here · ${[...new Set(sizes)].join(", ")}` : "In stock here"}</p>
        </div>
      </button>
      <div className="mt-auto border-t border-white/[0.06] p-3">
        <BigButton
          variant={listed ? "secondary" : "primary"}
          icon={listed ? Check : Heart}
          className="w-full"
          aria-pressed={listed}
          onClick={() => dispatchKiosk(listed ? { type: "SHORTLIST_REMOVE", productId: product.productId } : { type: "SHORTLIST_ADD", item: toShortlistItem(product) })}
        >
          {listed ? "On shortlist" : "Add to shortlist"}
        </BigButton>
      </div>
    </article>
  );
}

export default function BrowseScreen({ session, onOpen }) {
  const [text, setText] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const [lang, setLang] = useState("en");
  const q = useDebounced(text.trim(), 350);

  const voice = useSpeechInput({ lang, onTranscript: (t) => setText(t) });

  useEffect(() => setPage(1), [q, category]);
  useEffect(() => () => voice.cancel(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const res = useApi((signal) => kioskApi.catalog({ q: q || undefined, category: category || undefined, page, pageSize: PAGE_SIZE }, signal), [q, category, page]);
  const categories = res.data?.categories || [];

  return (
    <section aria-label="Browse this store" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
          <input
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="Search this store"
            placeholder="Search shirts, colours, brands"
            className="min-h-14 w-full rounded-2xl border border-white/10 bg-white/[0.04] pl-12 pr-4 text-lg text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-primary-400/60 focus-visible:outline-2 focus-visible:outline-primary-300"
          />
        </div>
        {voice.supported && (
          <div className="flex items-center gap-2">
            <label className="sr-only" htmlFor="kiosk-voice-lang">
              Voice language
            </label>
            <select id="kiosk-voice-lang" value={lang} onChange={(e) => setLang(e.target.value)} className="min-h-14 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-base text-zinc-200">
              {VOICE_LANGS.map((l) => (
                <option key={l.code} value={l.code} className="bg-surface-900">
                  {l.label}
                </option>
              ))}
            </select>
            <BigButton
              variant={voice.status === "listening" ? "danger" : "secondary"}
              icon={Mic}
              aria-pressed={voice.status === "listening"}
              onClick={() => (voice.status === "listening" ? voice.stop() : voice.start())}
            >
              {voice.status === "listening" ? "Listening… tap to stop" : "Speak"}
            </BigButton>
          </div>
        )}
      </div>
      {voice.status === "denied" && <p role="status" className="text-sm text-amber-200">Microphone access was declined. You can still type.</p>}
      {voice.status === "error" && <p role="status" className="text-sm text-amber-200">Voice input didn't work. You can still type.</p>}

      {categories.length > 1 && (
        <div role="group" aria-label="Category" className="flex flex-wrap gap-2">
          {["", ...categories].map((c) => (
            <button
              key={c || "all"}
              type="button"
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
              className={`min-h-12 cursor-pointer rounded-xl px-5 text-base font-semibold capitalize ${FOCUS} ${category === c ? "bg-primary-600/30 text-white ring-1 ring-primary-400/50" : "bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]"}`}
            >
              {c || "All"}
            </button>
          ))}
        </div>
      )}

      {res.error ? (
        <ErrorState error={res.error} onRetry={res.reload} title="Couldn't load this store's catalogue" />
      ) : res.loading && !res.data ? (
        <SkeletonCards count={8} label="Loading this store's catalogue" />
      ) : res.data?.items.length ? (
        <>
          <p className="text-sm text-zinc-400" aria-live="polite">
            {res.data.total} {res.data.total === 1 ? "item" : "items"} in stock at this store
          </p>
          <ul className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-4">
            {res.data.items.map((p) => (
              <li key={p.productId} className="flex">
                <div className="flex w-full">
                  <ProductTile product={p} session={session} onOpen={onOpen} />
                </div>
              </li>
            ))}
          </ul>
          <Pagination page={page} pageSize={PAGE_SIZE} total={res.data.total} onChange={setPage} />
        </>
      ) : (
        <EmptyState icon={Shirt} title={q || category ? "Nothing matches that here" : "Nothing in stock to show yet"} description="Try a different word, or scan a tag on the rack." />
      )}
    </section>
  );
}
