import { ArrowLeftRight, Loader2, Pause, Play, ScanFace } from "lucide-react";
import { MirrorButton, Notice } from "../ui.jsx";

const STATUS_TEXT = {
  loading: "Loading Auto (runs on this device)…",
  searching: null, // the live hint is shown instead
  stabilizing: "Hold still…",
  countdown: "Capturing soon. Press Esc to cancel.",
  captured: "Captured.",
  paused: "Auto is paused.",
};

/** Manual / Auto switch and hands-free status for the capture panel. */
export function ModeSwitch({ mode, onChange, disabled, showAuto = true, showOneShot = false }) {
  const option = (value, label) => {
    const selected = mode === value;
    return (
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        disabled={disabled}
        onClick={() => onChange(value)}
        className={`min-h-10 flex-1 cursor-pointer rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300 motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-40 ${
          selected ? "bg-primary-600/30 text-white ring-1 ring-primary-400/50" : "text-zinc-400 hover:text-white"
        }`}
      >
        {label}
      </button>
    );
  };
  return (
    <div role="radiogroup" aria-label="Capture mode" className="flex gap-1 rounded-xl border border-white/10 bg-white/[0.03] p-1">
      {option("manual", "Manual")}
      {showAuto && option("auto", "Auto")}
      {showOneShot && option("oneShot", "One Shot (beta)")}
    </div>
  );
}

export function AutoStatus({ auto, stage, guideSide, onToggleSide }) {
  if (auto.status === "unavailable") {
    return (
      <Notice tone="warning" icon={ScanFace} role="status">
        {auto.reason} Manual capture and file upload still work.
      </Notice>
    );
  }
  const text = STATUS_TEXT[auto.status] ?? null;
  return (
    <div className="flex flex-col gap-2.5">
      <p className="flex items-start gap-2 text-sm text-zinc-200" aria-hidden="true">
        {auto.status === "loading" ? (
          <Loader2 className="mt-0.5 h-4 w-4 shrink-0 text-primary-300 motion-safe:animate-spin" />
        ) : (
          <ScanFace className="mt-0.5 h-4 w-4 shrink-0 text-primary-300" />
        )}
        <span>{text ?? auto.hint ?? "Looking…"}</span>
      </p>
      {auto.longLoad && (
        <p className="text-xs text-amber-200">Still loading. You can keep using Manual capture meanwhile.</p>
      )}
      <div className="flex flex-wrap gap-2">
        {auto.status === "paused" ? (
          <MirrorButton variant="primary" icon={Play} onClick={auto.resume} className="flex-1">
            Resume Auto
          </MirrorButton>
        ) : (
          (auto.status === "searching" || auto.status === "stabilizing" || auto.status === "countdown") && (
            <MirrorButton icon={Pause} onClick={auto.pause} className="flex-1">
              Pause Auto
            </MirrorButton>
          )
        )}
        {stage === "garment" && (
          <MirrorButton variant="ghost" icon={ArrowLeftRight} onClick={onToggleSide} className="flex-1">
            Guide on {guideSide === "right" ? "left" : "right"}
          </MirrorButton>
        )}
      </div>
      <p className="text-xs text-zinc-500">
        {stage === "garment"
          ? "Lower your arms first, then hold one shirt inside the guide, away from your body. The shirt you're wearing is ignored."
          : "Stand so your head and shoulders are in view. Detection runs on this device; nothing is sent."}
      </p>
    </div>
  );
}
