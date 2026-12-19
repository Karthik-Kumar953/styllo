import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Images, Loader2, RotateCcw, Undo2, X } from "lucide-react";
import FitBox from "../FitBox.jsx";
import { MirrorButton, Notice, PanelCard, PrivacyNote, StudioLayout } from "../ui.jsx";
import { captureFrameCrop, createReferenceId, toMirrorError } from "../imageUtils.js";
import { clampEdit, manualDefaultCrops, validateCrops } from "./deriveCrops.js";

const PROBLEM_TEXT = {
  person_invalid: "The photo-of-you crop is invalid.",
  garment_invalid: "The shirt crop is invalid.",
  person_outside: "The photo-of-you crop goes outside the picture.",
  garment_outside: "The shirt crop goes outside the picture.",
  person_too_small: "Make the photo-of-you crop larger.",
  garment_too_small: "Make the shirt crop larger.",
  crops_overlap: "The two crops overlap. Separate them.",
  garment_on_body: "The shirt crop covers your body. Move it onto the shirt only.",
  person_cuts_head: "The photo-of-you crop cuts off your head.",
};

const COLORS = { person: "#c084fc", garment: "#f472b6" };
const LABEL = { person: "You", garment: "Shirt" };

function initialCrops(draft) {
  const c = draft.analysis?.crops;
  if (!draft.manual && c?.status === "accept") return { person: c.person, garment: c.garment };
  const regions = draft.analysis?.decision?.regions;
  const personSide = regions ? (regions.centerX < draft.width / 2 ? "left" : "right") : "left";
  return manualDefaultCrops(draft.width, draft.height, personSide);
}

/** Small live preview of one crop, drawn from the original frozen pixels. */
function CropPreview({ snapshot, rect, label }) {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !rect.w || !rect.h) return;
    const scale = Math.min(1, 240 / Math.max(rect.w, rect.h));
    c.width = Math.max(1, Math.round(rect.w * scale));
    c.height = Math.max(1, Math.round(rect.h * scale));
    c.getContext("2d").drawImage(snapshot, rect.x, rect.y, rect.w, rect.h, 0, 0, c.width, c.height);
  }, [snapshot, rect.x, rect.y, rect.w, rect.h]);
  return (
    <figure className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
      <div className="flex aspect-[4/5] w-full items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black">
        <canvas ref={ref} className="max-h-full max-w-full" role="img" aria-label={`${label} crop preview`} />
      </div>
      <figcaption className="text-xs text-zinc-400">{label}</figcaption>
    </figure>
  );
}

export default function OneShotReview({ state, actions, headingRef }) {
  const draft = state.oneShotDraft;
  const [crops, setCrops] = useState(() => initialCrops(draft));
  const [manual, setManual] = useState(() => draft.manual || draft.analysis?.crops?.status !== "accept");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const displayRef = useRef(null);
  const svgRef = useRef(null);
  const dragRef = useRef(null);
  const committedRef = useRef(false);
  const W = draft.width;
  const H = draft.height;

  // Display copy of the original (bounded size); the original stays untouched for cropping.
  useEffect(() => {
    const c = displayRef.current;
    if (!c) return;
    const scale = Math.min(1, 1600 / Math.max(W, H));
    c.width = Math.round(W * scale);
    c.height = Math.round(H * scale);
    c.getContext("2d").drawImage(draft.snapshot, 0, 0, c.width, c.height);
    return () => {
      c.width = 0;
      c.height = 0;
    };
  }, [draft.snapshot, W, H]);

  const regions = manual ? null : draft.analysis?.decision?.regions ?? null;
  const check = validateCrops(crops, regions, W, H);

  const update = useCallback((key, next) => {
    setManual(true);
    setCrops((prev) => ({ ...prev, [key]: clampEdit(next, W, H) }));
  }, [W, H]);

  const toSource = (e) => {
    const r = svgRef.current.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const startDrag = (key, mode) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = { key, mode, start: toSource(e), rect: crops[key] };
  };
  const onMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    const p = toSource(e);
    const dx = p.x - d.start.x;
    const dy = p.y - d.start.y;
    const r = d.rect;
    if (d.mode === "move") update(d.key, { ...r, x: r.x + dx, y: r.y + dy });
    else if (d.mode === "se") update(d.key, { ...r, w: r.w + dx, h: r.h + dy });
    else update(d.key, { x: r.x + dx, y: r.y + dy, w: r.w - dx, h: r.h - dy });
  };
  const endDrag = () => {
    dragRef.current = null;
  };
  const onKey = (key) => (e) => {
    const r = crops[key];
    const step = (e.altKey ? 0.002 : 0.01) * Math.max(W, H);
    const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const a = arrows[e.key];
    if (!a) return;
    e.preventDefault();
    if (e.shiftKey) update(key, { ...r, w: r.w + a[0], h: r.h + a[1] });
    else update(key, { ...r, x: r.x + a[0], y: r.y + a[1] });
  };

  const useBoth = async () => {
    if (busy || committedRef.current || !check.ok) return; // ignore repeated clicks
    setBusy(true);
    setError(null);
    try {
      // Both crops come from the original frozen pixels; if either fails, neither is used.
      const [p, g] = await Promise.all([captureFrameCrop(draft.snapshot, crops.person), captureFrameCrop(draft.snapshot, crops.garment)]);
      const ref = (out) => ({
        id: createReferenceId(),
        source: draft.origin === "file" ? "file" : "camera",
        blob: out.blob,
        width: out.width,
        height: out.height,
        originalType: draft.origin === "file" ? "image/jpeg" : "camera",
        originalWidth: out.originalWidth,
        originalHeight: out.originalHeight,
        oneShot: true,
        manualCrop: manual,
      });
      committedRef.current = true;
      actions.oneShotCommit(draft.sourceId, ref(p), ref(g));
    } catch (err) {
      setError(toMirrorError(err).message);
      setBusy(false);
    }
  };

  const reset = () => {
    setCrops(initialCrops({ ...draft, manual: draft.manual }));
    setManual(draft.manual || draft.analysis?.crops?.status !== "accept");
  };

  const rectEl = (key) => {
    const r = crops[key];
    const handle = Math.max(14, Math.min(W, H) * 0.025);
    return (
      <g
        key={key}
        tabIndex={0}
        role="group"
        aria-label={`${LABEL[key]} crop, ${Math.round(r.w)} by ${Math.round(r.h)} pixels. Arrow keys move it; Shift and arrow keys resize it.`}
        onKeyDown={onKey(key)}
        className="cursor-move outline-none [&:focus-visible>rect:first-child]:stroke-white"
      >
        <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="rgba(0,0,0,0.001)" stroke={COLORS[key]} strokeWidth={Math.max(3, H * 0.005)} onPointerDown={startDrag(key, "move")} />
        <rect x={r.x} y={r.y} width={Math.max(60, r.w * 0.3)} height={Math.max(28, H * 0.045)} fill={COLORS[key]} pointerEvents="none" />
        <text x={r.x + 10} y={r.y + Math.max(20, H * 0.032)} fill="#0b0712" fontSize={Math.max(16, H * 0.028)} fontWeight="700" pointerEvents="none">{LABEL[key]}</text>
        <rect x={r.x - handle / 2} y={r.y - handle / 2} width={handle} height={handle} fill="white" stroke={COLORS[key]} className="cursor-nwse-resize" onPointerDown={startDrag(key, "nw")} />
        <rect x={r.x + r.w - handle / 2} y={r.y + r.h - handle / 2} width={handle} height={handle} fill="white" stroke={COLORS[key]} className="cursor-nwse-resize" onPointerDown={startDrag(key, "se")} />
      </g>
    );
  };

  const stage = (
    <FitBox width={W} height={H}>
      <canvas ref={displayRef} className="absolute inset-0 h-full w-full" role="img" aria-label="The captured photo, shown as saved (not mirrored)" />
      <svg
        ref={svgRef}
        className="absolute inset-0 h-full w-full touch-none"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        onPointerMove={onMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {rectEl("person")}
        {rectEl("garment")}
      </svg>
    </FitBox>
  );

  const retakeLabel = draft.origin === "file" ? "Choose another photo" : "Retake";

  const panel = (
    <>
      <PanelCard ref={headingRef} eyebrow="One Shot (beta) · Review" title="Check both crops">
        <p className="text-sm leading-relaxed text-zinc-300">
          Drag a box to move it, or a corner to resize. With the keyboard, Tab to a box and use the arrow keys (Shift resizes).
        </p>
        {manual ? (
          <Notice icon={AlertCircle}>Manual crops. Make sure "You" frames your head to waist and "Shirt" holds only the shirt.</Notice>
        ) : (
          <Notice tone="success" icon={Check}>Found you and one separate shirt in this photo. Check the crops before using them.</Notice>
        )}
        {state.person && (
          <Notice icon={Images}>Using these replaces your current photos and starts a new comparison.</Notice>
        )}
        <div className="flex gap-3">
          <CropPreview snapshot={draft.snapshot} rect={crops.person} label="You" />
          <CropPreview snapshot={draft.snapshot} rect={crops.garment} label="Shirt" />
        </div>
        {!check.ok && (
          <Notice tone="warning" icon={AlertCircle} role="status">
            {check.problems.map((p) => PROBLEM_TEXT[p] ?? p).join(" ")}
          </Notice>
        )}
        {error && <Notice tone="error" icon={AlertCircle} role="alert">{error}</Notice>}
        <MirrorButton variant="primary" icon={busy ? Loader2 : Check} onClick={useBoth} disabled={busy || !check.ok}>
          Use both
        </MirrorButton>
        <div className="grid grid-cols-2 gap-2">
          <MirrorButton icon={RotateCcw} onClick={() => actions.oneShotCancel(draft.origin === "camera")} disabled={busy}>
            {retakeLabel}
          </MirrorButton>
          <MirrorButton icon={Undo2} onClick={reset} disabled={busy}>Reset crops</MirrorButton>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <MirrorButton variant="ghost" icon={X} onClick={() => actions.oneShotCancel(false)} disabled={busy}>Cancel</MirrorButton>
          <MirrorButton
            variant="ghost"
            icon={Images}
            onClick={() => {
              actions.oneShotCancel(false);
              actions.setOneShot(false);
            }}
            disabled={busy}
          >
            Two photos instead
          </MirrorButton>
        </div>
        <p className="text-xs text-zinc-500">
          One Shot finds a separate shirt held beside you. It can't recover fabric that's hidden or remove a hand from the shirt.
        </p>
      </PanelCard>
      <PrivacyNote />
    </>
  );

  return <StudioLayout stageLabel="One Shot review" stage={stage} panel={panel} />;
}
