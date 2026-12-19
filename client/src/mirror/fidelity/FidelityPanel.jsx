import { FileJson, FlaskConical, Loader2, ScanSearch, Undo2 } from "lucide-react";
import { MirrorButton, Notice } from "../ui.jsx";
import { BAND_LABELS, labToRgb } from "./color.js";

const PATTERN_LABELS = {
  both_plain: "Both look plain",
  similar: "Looks similar",
  different: "Looks different",
  inconclusive: "Can't tell",
};
const BAND_TONE = { very_close: "text-emerald-300", noticeable: "text-amber-200", different: "text-red-300" };

function Swatch({ lab, label }) {
  const [r, g, b] = labToRgb(...lab);
  return (
    <span className="flex items-center gap-1.5 text-xs text-zinc-400">
      <span className="h-5 w-5 rounded-md border border-white/20" style={{ background: `rgb(${r} ${g} ${b})` }} aria-hidden="true" />
      {label}
    </span>
  );
}

export function downloadJson(text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "styllo-fidelity-report.json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const seconds = (ms) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)} s` : null);

/** Fidelity check, face restore and report export for one look. */
export default function FidelityPanel({ fid, look, looks, faceAvailable, hasAdjusted, onRevert, onExport, onInspect }) {
  const check = fid.inspection.check;
  const colour = check?.colour?.status === "ok" ? check.colour : null;
  const pattern = check?.pattern?.status === "ok" ? check.pattern : null;
  const face = check?.face;
  const t = check?.timings || {};
  const running = fid.busy !== null;

  return (
    <section aria-label="Fidelity check" className="glass flex flex-col gap-3 rounded-2xl p-5">
      <div>
        <h3 className="text-sm font-semibold text-white">Check fidelity</h3>
        <p className="text-xs text-zinc-500">Compares this preview with your shirt photo. Runs on this device; nothing is uploaded.</p>
      </div>

      <MirrorButton icon={fid.busy === "check" ? Loader2 : ScanSearch} onClick={fid.runCheck} disabled={running || look.sample}>
        {check ? "Run the check again" : "Check shirt colour and pattern"}
      </MirrorButton>

      {check && (
        <div className="flex flex-col gap-3 text-sm" aria-live="polite">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-[0.12em] text-zinc-500">Shirt colour</h4>
            {colour ? (
              <>
                <p className={`mt-1 font-semibold ${BAND_TONE[colour.band]}`}>
                  {BAND_LABELS[colour.band]} <span className="font-normal text-zinc-400">(ΔE {colour.deltaE.toFixed(1)})</span>
                </p>
                <div className="mt-1.5 flex flex-wrap gap-4">
                  <Swatch lab={colour.referenceLab} label="Your shirt photo" />
                  <Swatch lab={colour.generatedLab} label="Generated" />
                </div>
                <p className="mt-1.5 text-xs text-zinc-500">
                  CIEDE2000 colour difference: under 3 is very close, 3 to 6 is noticeable, over 6 looks different. Lighting in the preview can shift colour.
                </p>
              </>
            ) : (
              <p className="mt-1 text-zinc-400">{check.colour?.reason || "Not measured."}</p>
            )}
          </div>

          <div>
            <h4 className="text-xs font-bold uppercase tracking-[0.12em] text-zinc-500">Pattern (heuristic)</h4>
            {pattern ? (
              <>
                <p className="mt-1 font-semibold text-zinc-100">{PATTERN_LABELS[pattern.verdict]}</p>
                <p className="text-xs text-zinc-400">{pattern.summary}</p>
              </>
            ) : (
              <p className="mt-1 text-zinc-400">{check.pattern?.reason || "Not checked."}</p>
            )}
            <p className="mt-1 text-xs text-zinc-500">A rough screen of stripe direction and spacing. It can't judge logos, embroidery or fabric type, so use the region view below.</p>
          </div>
        </div>
      )}

      {fid.crops && (
        <MirrorButton variant="secondary" onClick={onInspect} icon={ScanSearch}>
          Inspect shirt details side by side
        </MirrorButton>
      )}

      <div className="border-t border-white/10 pt-3">
        <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.12em] text-zinc-500">
          <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" /> Face detail (experimental)
        </h4>
        <p className="mt-1 text-xs text-zinc-400">
          Blends your original face over the generated one on a copy, only when the two photos line up closely. It refuses otherwise. Never runs automatically.
        </p>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          <MirrorButton
            icon={fid.busy === "face" ? Loader2 : FlaskConical}
            onClick={fid.restoreFace}
            disabled={running || look.sample || !faceAvailable}
            title={faceAvailable ? undefined : "Your photo was replaced after this look was made."}
          >
            Restore face detail
          </MirrorButton>
          {hasAdjusted && (
            <MirrorButton variant="ghost" icon={Undo2} onClick={onRevert} disabled={running}>
              Revert to original
            </MirrorButton>
          )}
        </div>
        {!faceAvailable && <p className="mt-1.5 text-xs text-zinc-500">Your photo was replaced after this look was made, so the match can't be checked.</p>}
        {fid.notice && (
          <div className="mt-2">
            <Notice tone={fid.notice.tone} role="status">
              {fid.notice.text}
            </Notice>
          </div>
        )}
        {face && face.status === "rejected" && !fid.notice && <p className="mt-2 text-xs text-amber-200">Last attempt not applied: {face.reason}</p>}
      </div>

      {check && (
        <details className="text-xs text-zinc-400">
          <summary className="cursor-pointer text-zinc-300">Timings</summary>
          <p className="mt-1">
            {[["Locate shirt", t.poseMs], ["Colour", t.colourMs], ["Pattern", t.patternMs], ["Face model", t.faceModelMs], ["Face", t.faceMs], ["Total check", t.totalMs]]
              .filter(([, v]) => Number.isFinite(v))
              .map(([k, v]) => `${k} ${seconds(v)}`)
              .join(" · ")}
          </p>
        </details>
      )}

      <MirrorButton variant="ghost" icon={FileJson} onClick={onExport} disabled={!fid.collectReports(looks).length}>
        Export report (JSON)
      </MirrorButton>
    </section>
  );
}
