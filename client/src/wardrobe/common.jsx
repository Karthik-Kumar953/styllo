import { Link } from "react-router-dom";
import { Heart, Shirt } from "lucide-react";
import { Badge } from "../platform/ui/index.jsx";
import { BASE, label } from "./constants.js";
import { costPerWearText } from "./wardrobeMath.js";

export const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300";

export function Swatch({ hex, name, size = "h-4 w-4" }) {
  return <span role="img" aria-label={name || hex} title={name || hex} className={`inline-block ${size} shrink-0 rounded-full border border-white/20`} style={{ backgroundColor: hex }} />;
}

export function Thumb({ item, className = "" }) {
  return item.thumb ? (
    <img src={item.thumb} alt="" loading="lazy" className={`object-cover ${className}`} />
  ) : (
    <span className={`flex items-center justify-center bg-white/[0.04] text-zinc-600 ${className}`} aria-hidden="true">
      <Shirt className="h-6 w-6" />
    </span>
  );
}

/** One closet tile. The whole card links to the item; actions sit outside the link. */
export function ItemCard({ item, onFavorite, onWorn, busy }) {
  const color = item.colors?.[0];
  return (
    <li className="glass relative flex flex-col overflow-hidden rounded-2xl">
      <Link to={`${BASE}/items/${item.id}`} className={`flex flex-col ${FOCUS}`} aria-label={`${item.name}, ${label(item.subtype || item.category)}`}>
        <Thumb item={item} className="aspect-[4/5] w-full" />
        <div className="flex flex-col gap-1 p-3">
          <p className="truncate text-sm font-semibold text-white">{item.name}</p>
          <p className="flex items-center gap-1.5 truncate text-xs text-zinc-400">
            {color && <Swatch hex={color.hex} name={color.name} size="h-3 w-3" />}
            {label(item.subtype || item.category)}
            {item.pattern !== "unknown" && item.pattern !== "solid" ? ` · ${item.pattern}` : ""}
          </p>
          <p className="truncate text-[11px] text-zinc-500">{costPerWearText(item)}</p>
        </div>
      </Link>
      <div className="flex items-center justify-between gap-2 px-3 pb-3">
        <button
          type="button"
          onClick={() => onFavorite?.(item)}
          disabled={busy}
          aria-pressed={item.favorite}
          aria-label={item.favorite ? `Remove ${item.name} from favourites` : `Add ${item.name} to favourites`}
          className={`flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-zinc-400 hover:bg-white/[0.06] hover:text-rose-300 disabled:opacity-40 ${FOCUS}`}
        >
          <Heart className={`h-4 w-4 ${item.favorite ? "fill-rose-400 text-rose-400" : ""}`} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onWorn?.(item)}
          disabled={busy}
          className={`min-h-11 cursor-pointer rounded-xl px-3 text-xs font-semibold text-zinc-200 hover:bg-white/[0.06] disabled:opacity-40 ${FOCUS}`}
        >
          Worn today
        </button>
      </div>
    </li>
  );
}

export function Chip({ active, onClick, children, ...rest }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`min-h-11 cursor-pointer rounded-full border px-3.5 text-xs font-semibold transition motion-reduce:transition-none ${FOCUS} ${
        active ? "border-primary-400/60 bg-primary-600/25 text-white" : "border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]"
      }`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function ItemChip({ item, onRemove }) {
  return (
    <li className="flex items-center gap-2 rounded-xl bg-white/[0.04] py-1 pl-1 pr-2">
      <Thumb item={item} className="h-9 w-9 rounded-lg" />
      <span className="max-w-32 truncate text-xs text-zinc-200">{item.name}</span>
      {onRemove && (
        <button type="button" onClick={() => onRemove(item)} aria-label={`Remove ${item.name}`} className={`flex h-11 w-8 cursor-pointer items-center justify-center text-zinc-400 hover:text-white ${FOCUS}`}>
          ×
        </button>
      )}
    </li>
  );
}

export { Badge };

export function SectionTitle({ children, hint }) {
  return (
    <div className="mb-3">
      <h2 className="font-display text-lg font-semibold text-white">{children}</h2>
      {hint && <p className="mt-0.5 text-xs text-zinc-500">{hint}</p>}
    </div>
  );
}

/** Map id -> item for rendering lists of ids from the server. */
export const indexById = (items) => new Map(items.map((i) => [i.id, i]));
