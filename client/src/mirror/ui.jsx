import { forwardRef } from "react";
import { Check, ShieldCheck, Shirt, User } from "lucide-react";
import { useObjectUrl } from "./useObjectUrl.js";

/* Shared building blocks for the Mirror studio. Visual language follows the
   rest of Styllo: dark surfaces, glass panels, purple→rose primary actions. */

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300";

const BUTTON_VARIANTS = {
  primary:
    "bg-linear-to-r from-primary-600 to-rose-500 text-white shadow-lg shadow-primary-500/20 hover:brightness-110",
  secondary: "glass text-zinc-100 hover:bg-white/[0.07]",
  ghost: "text-zinc-400 hover:text-white hover:bg-white/[0.05]",
  danger: "border border-red-500/25 bg-red-500/10 text-red-200 hover:bg-red-500/20",
};

export const MirrorButton = forwardRef(function MirrorButton(
  { variant = "secondary", icon: Icon, children, className = "", type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={`inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:brightness-100 ${FOCUS_RING} ${BUTTON_VARIANTS[variant]} ${className}`}
      {...props}
    >
      {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
      {children}
    </button>
  );
});

/** Two-column studio: dominant stage on the left, instructions on the right. */
export function StudioLayout({ stage, panel, stageLabel }) {
  return (
    <div className="grid w-full min-h-0 grid-cols-1 gap-4 lg:h-full lg:grid-cols-[minmax(0,1fr)_23rem] lg:gap-6">
      <section
        aria-label={stageLabel}
        className="glass relative h-[min(58vh,34rem)] min-h-64 overflow-hidden rounded-2xl sm:h-[min(62vh,40rem)] lg:h-full"
      >
        {stage}
      </section>
      <div className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto lg:pr-1">{panel}</div>
    </div>
  );
}

export const PanelCard = forwardRef(function PanelCard({ eyebrow, title, children }, headingRef) {
  return (
    <div className="glass flex flex-col gap-4 rounded-2xl p-5">
      <div>
        {eyebrow && (
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-primary-300">
            {eyebrow}
          </p>
        )}
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="font-display text-xl font-bold leading-tight text-white outline-none sm:text-2xl"
        >
          {title}
        </h2>
      </div>
      {children}
    </div>
  );
});

export function Notice({ tone = "info", icon: Icon, children, role }) {
  const tones = {
    info: "border-white/10 bg-white/[0.03] text-zinc-300",
    success: "border-emerald-500/25 bg-emerald-500/10 text-emerald-200",
    warning: "border-amber-500/25 bg-amber-500/10 text-amber-100",
    error: "border-red-500/25 bg-red-500/10 text-red-200",
  };
  return (
    <div role={role} className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm leading-relaxed ${tones[tone]}`}>
      {Icon && <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function PrivacyNote() {
  return (
    <p className="flex items-center gap-2 px-1 text-xs text-zinc-500">
      <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
      Your photos stay in this tab unless you choose to generate a preview.
    </p>
  );
}

export function TipList({ title, tips }) {
  return (
    <div className="glass rounded-2xl p-5">
      <h3 className="text-sm font-semibold text-white">{title}</h3>
      <p className="mb-3 text-xs text-zinc-500">Guidance only. Mirror doesn't check these automatically.</p>
      <ul className="flex flex-col gap-2 text-sm text-zinc-300">
        {tips.map((tip) => (
          <li key={tip} className="flex gap-2">
            <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-primary-400" aria-hidden="true" />
            <span>{tip}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const STEPS = [
  { key: "person", label: "Person" },
  { key: "garment", label: "Shirt" },
  { key: "review", label: "Review" },
];

export function StepIndicator({ status, className = "" }) {
  const done = { person: status.personDone, garment: status.garmentDone, review: false };
  return (
    <ol aria-label="Mirror steps" className={`flex items-center gap-1.5 sm:gap-2 ${className}`}>
      {STEPS.map((step, i) => {
        const current = status.current === step.key;
        const complete = done[step.key] && !current;
        return (
          <li key={step.key} className="flex items-center gap-1.5 sm:gap-2" aria-current={current ? "step" : undefined}>
            {i > 0 && <span className="h-px w-3 bg-white/15 sm:w-5" aria-hidden="true" />}
            <span
              className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                current
                  ? "bg-primary-600/25 text-white ring-1 ring-primary-400/50"
                  : complete
                    ? "text-emerald-300"
                    : "text-zinc-500"
              }`}
            >
              <span
                className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] ${
                  current ? "bg-primary-500 text-white" : complete ? "bg-emerald-500/20" : "bg-white/10"
                }`}
                aria-hidden="true"
              >
                {complete ? <Check className="h-3 w-3" /> : i + 1}
              </span>
              {step.label}
              {complete && <span className="sr-only">(done)</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Small preview of a confirmed reference. Owns its own preview URL. */
export function ReferenceThumb({ reference, label, kind }) {
  const url = useObjectUrl(reference?.blob);
  const Icon = kind === "garment" ? Shirt : User;
  return (
    <figure className="flex min-w-0 flex-1 flex-col gap-1.5">
      <div className="flex aspect-[4/5] items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-surface-900/80">
        {url ? (
          <img src={url} alt={`Confirmed ${label.toLowerCase()} photo`} className="h-full w-full object-contain" />
        ) : (
          <Icon className="h-6 w-6 text-zinc-600" aria-hidden="true" />
        )}
      </div>
      <figcaption className="truncate text-center text-xs text-zinc-400">
        {label}
        {!reference && <span className="text-zinc-600"> · not yet</span>}
      </figcaption>
    </figure>
  );
}

export function ReferenceTray({ person, garment, garmentSource = null }) {
  return (
    <div className="glass rounded-2xl p-4">
      <h3 className="mb-3 text-xs font-bold uppercase tracking-[0.14em] text-zinc-500">Confirmed photos</h3>
      <div className="flex gap-3">
        <ReferenceThumb reference={person} label="You" kind="person" />
        <ReferenceThumb reference={garment} label={garmentSource ? `Product photo${garmentSource.shop ? ` · ${garmentSource.shop}` : ""}` : "Shirt"} kind="garment" />
      </div>
    </div>
  );
}
