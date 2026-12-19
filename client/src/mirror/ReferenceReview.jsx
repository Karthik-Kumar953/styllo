import { useEffect, useRef, useState } from "react";
import { Check, CheckCircle2, Pause, RotateCcw, Timer, X } from "lucide-react";
import FitBox from "./FitBox.jsx";
import { useObjectUrl } from "./useObjectUrl.js";
import { STEP_GARMENT } from "./mirrorReducer.js";
import { STEP_COPY } from "./CaptureStage.jsx";
import { MirrorButton, Notice, PanelCard, PrivacyNote, ReferenceTray, StudioLayout } from "./ui.jsx";

const TYPE_LABEL = { "image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WebP" };

/** Checks Mirror actually performed on this draft (not guidance). */
function performedChecks(draft) {
  const checks = [];
  if (draft.source === "camera") {
    checks.push(`Captured from the camera at ${draft.originalWidth} × ${draft.originalHeight} px`);
    checks.push("Saved unmirrored, so text on clothing reads normally");
  } else {
    checks.push(`${TYPE_LABEL[draft.originalType] || "Image"} file contents verified and decoded`);
    if (draft.originalWidth !== draft.width || draft.originalHeight !== draft.height) {
      checks.push(
        `Resized from ${draft.originalWidth} × ${draft.originalHeight} to ${draft.width} × ${draft.height} px`,
      );
    } else {
      checks.push(`${draft.width} × ${draft.height} px`);
    }
  }
  checks.push("Saved as a new JPEG with location and camera metadata removed");
  return checks;
}

const UNDO_WINDOW_MS = 3000;

/**
 * Hands-free sessions only: the auto-captured photo is used after a short
 * undo window. Undo retakes; Pause (or Escape) leaves the normal review.
 */
function AutoConfirm({ draftId, onConfirm, onUndo, announce }) {
  const [paused, setPaused] = useState(false);
  const [left, setLeft] = useState(UNDO_WINDOW_MS / 1000);
  const doneRef = useRef(false);

  useEffect(() => {
    if (paused) return undefined;
    doneRef.current = false;
    const endsAt = performance.now() + UNDO_WINDOW_MS;
    announce("Photo captured. Using it in 3 seconds unless you press Undo.");
    const id = setInterval(() => {
      const remaining = Math.ceil((endsAt - performance.now()) / 1000);
      if (remaining <= 0) {
        clearInterval(id);
        if (!doneRef.current) {
          doneRef.current = true;
          onConfirm();
        }
      } else {
        setLeft(remaining);
      }
    }, 150);
    return () => clearInterval(id);
  }, [paused, draftId, onConfirm, announce]);

  useEffect(() => {
    if (paused) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") setPaused(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paused]);

  if (paused) {
    return <Notice icon={Pause}>Auto-continue paused. Use the photo or retake it below.</Notice>;
  }
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-primary-400/30 bg-primary-600/10 p-3.5" role="status">
      <p className="flex items-center gap-2 text-sm text-zinc-100">
        <Timer className="h-4 w-4 text-primary-300" aria-hidden="true" />
        Using this photo in <strong className="tabular-nums">{left}</strong> s
      </p>
      <div className="grid grid-cols-2 gap-2">
        <MirrorButton variant="primary" icon={RotateCcw} onClick={onUndo}>
          Undo
        </MirrorButton>
        <MirrorButton icon={Pause} onClick={() => setPaused(true)}>
          Pause
        </MirrorButton>
      </div>
    </div>
  );
}

export default function ReferenceReview({ state, actions, headingRef }) {
  const { draft } = state;
  const url = useObjectUrl(draft?.blob);
  if (!draft) return null;

  const copy = STEP_COPY[draft.kind];
  const isGarment = draft.kind === STEP_GARMENT;
  const replacingNoun = isGarment ? "shirt" : "photo of you";
  const title = isGarment ? "Check the shirt photo" : "Check your photo";

  const stage = (
    <>
      <FitBox width={draft.width} height={draft.height}>
        {url && (
          <img
            src={url}
            alt={isGarment ? "Shirt photo to review" : "Photo of you to review"}
            className="absolute inset-0 h-full w-full object-contain"
          />
        )}
      </FitBox>
      <p className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/60 px-3 py-1 text-xs text-zinc-200">
        Shown as saved, not mirrored
      </p>
    </>
  );

  const panel = (
    <>
      <PanelCard
        ref={headingRef}
        eyebrow={state.replacing ? `Replacing ${replacingNoun}` : copy.eyebrow}
        title={title}
      >
        <p className="text-sm leading-relaxed text-zinc-300">
          This is exactly the {copy.noun} Mirror will use, shown the way the camera sees it.
          {isGarment
            ? " Check that the collar, sleeves and hem are visible and any print or logo reads correctly."
            : " Check that your head and waist are both in the frame."}
        </p>

        {draft.auto && state.autoMode && (
          <AutoConfirm draftId={draft.id} onConfirm={actions.confirm} onUndo={actions.retake} announce={actions.announce} />
        )}

        <div>
          <h3 className="mb-2 text-xs font-bold uppercase tracking-[0.14em] text-zinc-500">
            Checked by Mirror
          </h3>
          <ul className="flex flex-col gap-1.5 text-sm text-zinc-300">
            {performedChecks(draft).map((item) => (
              <li key={item} className="flex gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          <MirrorButton variant="primary" icon={Check} onClick={actions.confirm}>
            Use this photo
          </MirrorButton>
          <MirrorButton icon={RotateCcw} onClick={actions.retake}>
            {draft.source === "camera" ? "Retake" : "Choose another"}
          </MirrorButton>
        </div>
        <p className="text-xs text-zinc-500">
          {draft.source === "camera" ? "Retake" : "Choose another"} discards only this draft. Confirmed
          photos stay as they are.
        </p>

        {state.replacing && (
          <MirrorButton variant="ghost" icon={X} onClick={actions.cancelReplace}>
            Cancel and keep current {replacingNoun}
          </MirrorButton>
        )}
      </PanelCard>
      <ReferenceTray person={state.person} garment={state.garment} garmentSource={state.garmentSource} />
      <PrivacyNote />
    </>
  );

  return <StudioLayout stageLabel={title} stage={stage} panel={panel} />;
}
