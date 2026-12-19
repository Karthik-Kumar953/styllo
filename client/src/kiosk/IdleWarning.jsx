import { useEffect, useId, useRef } from "react";
import { Hourglass } from "lucide-react";
import { BigButton } from "./ui.jsx";

/**
 * Kiosk idle warning. A native modal <dialog> so it always sits above any other
 * open sheet (the top layer stacks in opening order), traps focus, and treats
 * Escape as "keep going".
 */
export default function KioskIdleWarning({ seconds, onContinue, onEnd }) {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef(null);
  const continueRef = useRef(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    const previous = document.activeElement;
    if (dlg && !dlg.open) dlg.showModal();
    continueRef.current?.focus();
    return () => {
      if (dlg?.open) dlg.close();
      if (previous instanceof HTMLElement && document.contains(previous)) previous.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descId}
      role="alertdialog"
      onCancel={(e) => {
        e.preventDefault();
        onContinue();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-3xl border border-white/10 bg-surface-900 p-8 text-center text-zinc-100 shadow-2xl backdrop:bg-black/80 backdrop:backdrop-blur-sm"
    >
      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/15">
        <Hourglass className="h-7 w-7 text-amber-300" aria-hidden="true" />
      </div>
      <h2 id={titleId} className="font-display text-3xl font-bold text-white">
        Still there?
      </h2>
      <p id={descId} className="mt-3 text-lg text-zinc-300">
        This screen is shared, so your shortlist and scans will be cleared in <strong className="tabular-nums text-white">{seconds}</strong> {seconds === 1 ? "second" : "seconds"}.
      </p>
      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        <BigButton ref={continueRef} variant="primary" onClick={onContinue}>
          Keep going
        </BigButton>
        <BigButton variant="danger" onClick={onEnd}>
          Clear it now
        </BigButton>
      </div>
    </dialog>
  );
}
