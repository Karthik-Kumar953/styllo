import { ScanFace, ShoppingBag, Shirt } from "lucide-react";
import { MirrorButton } from "../mirror/ui.jsx";
import { money, versionBadge } from "./stylistView.js";

export { money };

/** Where an item comes from: real catalog row, the shopper's own wardrobe, an idea, or sample data. */
export function itemBadge(item, ui) {
  if (item.source === "wardrobe") return { label: ui.badge.wardrobe, tone: "bg-sky-500/15 text-sky-200 ring-sky-400/30" };
  if (item.source === "suggestion") return { label: ui.badge.suggestion, tone: "bg-white/10 text-zinc-300 ring-white/15" };
  if (item.demo) return { label: ui.badge.demo, tone: "bg-amber-500/15 text-amber-200 ring-amber-400/30" };
  return { label: ui.badge.catalog, tone: "bg-emerald-500/15 text-emerald-200 ring-emerald-400/30" };
}

export default function OutfitCard({ outfit, index, selected, actions, ui, onTryOn, onReserve }) {
  const tryOn = actions.find((a) => a.type === "try_on");
  const reserves = actions.filter((a) => a.type === "reserve");
  const headingId = `look-${index}-${outfit.title.length}`;
  const version = versionBadge(outfit, ui);

  return (
    <article
      aria-labelledby={headingId}
      className={`glass flex flex-col gap-3 rounded-2xl p-4 ${selected ? "ring-2 ring-primary-400/60" : ""}`}
    >
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-primary-300">
            {ui.look} {index + 1}
            {selected && <span className="ml-2 text-emerald-300">· {ui.selected}</span>}
            {version && (
              <span role="img" aria-label={version.label} title={version.label} className="ml-2 rounded-full bg-primary-500/20 px-1.5 py-0.5 text-[10px] font-bold normal-case tracking-normal text-primary-200 ring-1 ring-primary-400/30">
                {version.text}
              </span>
            )}
          </p>
          <h3 id={headingId} className="text-sm font-semibold leading-snug text-white">
            {outfit.title}
          </h3>
        </div>
        <p className="shrink-0 text-right text-sm font-bold text-white">
          <span className="block text-[11px] font-medium text-zinc-400">{ui.total}</span>
          {outfit.total != null ? money(outfit.total) : <span className="text-xs font-semibold text-sky-200">{ui.nothingToBuy}</span>}
        </p>
      </header>

      <ul className="flex flex-col gap-2">
        {outfit.items.map((item, i) => {
          const badge = itemBadge(item, ui);
          return (
            <li key={`${item.productId || item.wardrobeId || item.name}-${i}`} className="flex items-center gap-3 rounded-xl bg-white/[0.03] px-3 py-2">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-900/80">
                {item.image ? <img src={item.image} alt="" className="h-full w-full object-cover" loading="lazy" /> : <Shirt className="h-4 w-4 text-zinc-600" aria-hidden="true" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-zinc-100">{item.name}</span>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-400">
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${badge.tone}`}>{badge.label}</span>
                  {item.source === "catalog" && !item.demo && item.available === true && <span className="text-emerald-300">{ui.inStock}</span>}
                  {item.storeName && !item.fallback && <span className="truncate">{item.storeName}</span>}
                  {item.optional && <span className="text-zinc-500">{ui.optional}</span>}
                  {outfit.elsewhere?.includes(item.name) && <span className="text-amber-300">{ui.cityElsewhere}</span>}
                </span>
              </span>
              {item.price != null && <span className="shrink-0 text-sm font-semibold text-zinc-200">{money(item.price)}</span>}
            </li>
          );
        })}
      </ul>

      {(tryOn || reserves.length > 0) && (
        <div className="flex flex-wrap gap-2">
          {tryOn && (
            <MirrorButton variant="primary" icon={ScanFace} className="min-h-11 flex-1" onClick={() => onTryOn(tryOn)}>
              {ui.tryOn}
            </MirrorButton>
          )}
          {reserves.slice(0, 1).map((r) => (
            <MirrorButton key={r.productId} icon={ShoppingBag} className="min-h-11 flex-1" onClick={() => onReserve(r)} aria-label={`${ui.reserve}: ${r.label}`}>
              {ui.reserve}
            </MirrorButton>
          ))}
        </div>
      )}
      {reserves.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {reserves.slice(1).map((r) => (
            <MirrorButton key={r.productId} variant="ghost" icon={ShoppingBag} className="min-h-11 text-xs" onClick={() => onReserve(r)} aria-label={`${ui.reserve}: ${r.label}`}>
              {r.label}
            </MirrorButton>
          ))}
        </div>
      )}
    </article>
  );
}
