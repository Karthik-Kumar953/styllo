import { Link } from "react-router-dom";
import { Notice } from "../mirror/ui.jsx";
import { BASE, label } from "./constants.js";
import { FOCUS, SectionTitle } from "./common.jsx";

const ROLE_LABEL = { top: "Tops", bottom: "Bottoms", set: "Complete outfits", layer: "Layers", footwear: "Footwear", accessory: "Accessories" };

/** Renders the compatibility response: actual wardrobe items with rule-based reasons. */
export default function Matches({ result, title, onPick }) {
  const roles = Object.keys(result.matches || {});
  return (
    <section aria-label={title} className="glass flex flex-col gap-4 rounded-2xl p-5">
      <SectionTitle hint={result.basis}>{title}</SectionTitle>
      {roles.length === 0 && (
        <Notice tone="info">
          Nothing in your closet pairs well with this yet.
          {result.missingRoles?.length > 0 && ` You don't have any ${result.missingRoles.join(", ")} recorded.`}
        </Notice>
      )}
      {roles.map((r) => (
        <div key={r}>
          <h3 className="mb-2 text-sm font-semibold text-zinc-200">{ROLE_LABEL[r] || label(r)}</h3>
          <ul className="flex flex-col gap-2">
            {result.matches[r].map((m) => (
              <li key={m.id} className="rounded-xl bg-white/[0.03] p-3">
                <div className="flex items-center justify-between gap-2">
                  <Link to={`${BASE}/items/${m.id}`} className={`rounded text-sm font-semibold text-white hover:underline ${FOCUS}`}>{m.name}</Link>
                  {onPick && (
                    <button type="button" onClick={() => onPick(m)} className={`min-h-11 cursor-pointer rounded-lg px-3 text-xs font-semibold text-primary-200 hover:bg-white/[0.06] ${FOCUS}`}>
                      Add to outfit
                    </button>
                  )}
                </div>
                <ul className="mt-1 list-disc pl-4 text-xs text-zinc-400">
                  {m.reasons.map((x) => <li key={x}>{x}</li>)}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {result.avoid?.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold text-zinc-200">Likely to clash</h3>
          <ul className="flex flex-col gap-1 text-xs text-zinc-400">
            {result.avoid.map((a) => (
              <li key={a.id}><strong className="text-zinc-300">{a.name}</strong>: {a.reasons.join(" ")}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
