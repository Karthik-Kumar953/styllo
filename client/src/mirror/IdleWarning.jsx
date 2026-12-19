import { useEffect, useId, useRef } from "react";
import { Hourglass } from "lucide-react";
import { MirrorButton } from "./ui.jsx";

/** Shared-screen idle warning (MIR-09). Keeps keyboard focus inside while open. */
export default function IdleWarning({ seconds, onContinue, onEnd }) {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef(null);
  const continueRef = useRef(null);

  useEffect(() => {
    const previous = document.activeElement;
    continueRef.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && document.contains(previous)) previous.focus();
    };
  }, []);

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onContinue();
      return;
    }
    if (e.key !== "Tab") return;
    const focusable = dialogRef.current?.querySelectorAll("button");
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-surface-950/80 p-4 backdrop-blur-sm">
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onKeyDown={onKeyDown}
        className="glass w-full max-w-sm rounded-2xl border border-white/10 bg-surface-900/90 p-6 shadow-2xl"
      >
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/15">
          <Hourglass className="h-5 w-5 text-amber-300" aria-hidden="true" />
        </div>
        <h2 id={titleId} className="font-display text-xl font-bold text-white">
          Still there?
        </h2>
        <p id={descId} className="mt-2 text-sm leading-relaxed text-zinc-300">
          To protect your photos on a shared screen, this session clears in{" "}
          <strong className="text-white tabular-nums">{seconds}</strong>{" "}
          {seconds === 1 ? "second" : "seconds"}.
        </p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <MirrorButton ref={continueRef} variant="primary" onClick={onContinue}>
            Continue
          </MirrorButton>
          <MirrorButton variant="danger" onClick={onEnd}>
            End now
          </MirrorButton>
        </div>
      </div>
    </div>
  );
}
