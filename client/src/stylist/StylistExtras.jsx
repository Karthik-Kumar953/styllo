import { MirrorButton } from "../mirror/ui.jsx";
import { comparisonView, fill, proposalStatusText, proposalView } from "./stylistView.js";

/** Typed pending-question choices as accessible buttons (>= 44px). Tapping answers the question. */
export function ChoiceChips({ question, ui, disabled, onChoose }) {
  return (
    <div role="group" aria-label={ui.choicesLabel} className="flex flex-wrap gap-2">
      {question.choices.map((c) => (
        <MirrorButton key={c.id} variant="secondary" disabled={disabled} aria-label={fill(ui.choiceAria, { label: c.label })} onClick={() => onChoose(question, c.id)}>
          {c.label}
        </MirrorButton>
      ))}
    </div>
  );
}

/** "Remember ivory?" card for a preference proposal: the shopper's own word, plus the honest scope note. */
export function ProposalCard({ proposal, question, ui, disabled, onChoose }) {
  const view = proposalView(proposal, ui);
  const titleId = `proposal-${view.id}`;
  return (
    <section aria-labelledby={titleId} className="glass flex max-w-[92%] flex-col gap-2 rounded-2xl border border-primary-400/25 p-3">
      <h3 id={titleId} className="text-sm font-semibold text-white">
        {view.title}
      </h3>
      <p className="text-xs text-zinc-400">{ui.proposalNote}</p>
      <ChoiceChips question={question} ui={ui} disabled={disabled} onChoose={onChoose} />
    </section>
  );
}

/** Status lines for proposals that were applied / dismissed by the last answer. */
export function ProposalStatus({ proposals, ui }) {
  const lines = proposals.map((p) => ({ id: p.id, text: proposalStatusText(p, ui) })).filter((l) => l.text);
  if (!lines.length) return null;
  return (
    <ul role="status" className="flex flex-col gap-1 text-xs text-emerald-200">
      {lines.map((l) => (
        <li key={l.id}>{l.text}</li>
      ))}
    </ul>
  );
}

const DELTA_TONE = { up: "text-amber-300", down: "text-emerald-300", same: "text-zinc-300" };

/** Compact text-only before/after panel for a revised look. */
export function ComparisonPanel({ comparison, ui }) {
  const view = comparisonView(comparison, ui);
  if (!view) return null;
  const Side = ({ label, side }) => (
    <div className="min-w-0 flex-1">
      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-zinc-400">
        {label} {side.version != null && <span className="normal-case">v{side.version}</span>}
      </p>
      <p className="text-sm font-semibold text-white">{side.total}</p>
      {side.items.length > 0 && <p className="text-xs text-zinc-300">{side.items.join(", ")}</p>}
    </div>
  );
  return (
    <section aria-label={view.title} className="glass flex max-w-[92%] flex-col gap-2 rounded-2xl p-3 text-sm">
      <h3 className="text-xs font-semibold text-zinc-200">{view.title}</h3>
      <div className="flex flex-wrap gap-4">
        <Side label={ui.cmpBefore} side={view.from} />
        <Side label={ui.cmpAfter} side={view.to} />
      </div>
      <dl className="flex flex-col gap-1 text-xs">
        {view.added.length > 0 && (
          <div className="flex gap-2">
            <dt className="text-emerald-300">+ {ui.cmpAdded}</dt>
            <dd className="text-zinc-200">{view.added.join(", ")}</dd>
          </div>
        )}
        {view.removed.length > 0 && (
          <div className="flex gap-2">
            <dt className="text-rose-300">− {ui.cmpRemoved}</dt>
            <dd className="text-zinc-200">{view.removed.join(", ")}</dd>
          </div>
        )}
        {view.delta && (
          <div className="flex gap-2">
            <dt className="text-zinc-400">{ui.cmpPrice}</dt>
            <dd className={`font-semibold ${DELTA_TONE[view.delta.direction]}`}>{view.delta.text}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}
