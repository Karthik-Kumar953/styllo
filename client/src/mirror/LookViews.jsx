import { useEffect, useState } from "react";
import { ArrowLeft, Download, Eye, Images, Info, Loader2, LogOut, Shirt, Trash2 } from "lucide-react";
import FitBox from "./FitBox.jsx";
import { useObjectUrl } from "./useObjectUrl.js";
import { exportLabelledPreview } from "./imageUtils.js";
import { MAX_LOOKS } from "./mirrorReducer.js";
import { MirrorButton, Notice, PanelCard, PrivacyNote, ReferenceThumb, StudioLayout } from "./ui.jsx";
import { useFidelity } from "./fidelity/useFidelity.js";
import FidelityPanel, { downloadJson } from "./fidelity/FidelityPanel.jsx";
import RegionInspector from "./fidelity/RegionInspector.jsx";
import { BeforeAfterSlider, SideBySide } from "./fidelity/BeforeAfter.jsx";
import { exportReports } from "./fidelity/report.js";

const lookLabel = (look, adjusted = false) =>
  look.sample ? "Sample · not AI" : adjusted ? "AI preview · face detail restored" : "AI preview · Styllo";

/** Download only the chosen look: a fresh JPEG with no metadata and a visible label. */
function useDownload(announce) {
  const [busyId, setBusyId] = useState(null);
  /** which: "original" (default) or "adjusted" (the face-detail copy, labelled as such). */
  const download = async (look, index, which = "original") => {
    const adjusted = which === "adjusted" && Boolean(look.adjustedBlob);
    setBusyId(look.id);
    try {
      const blob = await exportLabelledPreview(adjusted ? look.adjustedBlob : look.blob, lookLabel(look, adjusted));
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `styllo-${look.sample ? "sample" : adjusted ? "ai-preview-face-restored" : "ai-preview"}-${index + 1}.jpg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      announce("Preview downloaded.");
    } catch {
      announce("The preview couldn't be prepared for download.");
    } finally {
      setBusyId(null);
    }
  };
  return { busyId, download };
}

function Badge({ look, adjusted }) {
  return (
    <span
      className={`pointer-events-none absolute left-3 top-3 rounded-full px-2.5 py-1 text-[11px] font-bold tracking-wide ${
        look.sample ? "bg-amber-500/90 text-black" : "bg-black/65 text-white"
      }`}
    >
      {look.sample ? "SAMPLE · NOT AI" : adjusted ? "AI PREVIEW · FACE DETAIL RESTORED" : "AI PREVIEW"}
    </span>
  );
}

function LookImage({ look, inset, blob = look.blob, adjusted = false }) {
  const url = useObjectUrl(blob);
  return (
    <FitBox width={look.width} height={look.height} inset={inset}>
      {url && (
        <img
          src={url}
          alt={look.sample ? "Sample preview (your own photo, no AI)" : "AI preview of you wearing the shirt"}
          className="absolute inset-0 h-full w-full object-contain"
        />
      )}
      <Badge look={look} adjusted={adjusted} />
    </FitBox>
  );
}

export function LookResult({ state, actions, headingRef }) {
  const index = state.looks.findIndex((l) => l.id === state.lookId);
  const look = state.looks[index];
  const { busyId, download } = useDownload(actions.announce);
  const personCurrent = Boolean(
    look && state.person && look.personRef && look.personRef.id === state.person.id && look.personRef.version === state.person.version,
  );
  const fid = useFidelity({ look, personBlob: state.person?.blob, personCurrent, actions });
  const hasAdjusted = Boolean(fid.adjustedBlob);
  // "original" | "adjusted" | "slider" | "side" | "inspect"
  const [view, setView] = useState("original");
  useEffect(() => setView(hasAdjusted ? "slider" : "original"), [hasAdjusted, look?.id]);
  if (!look) return null;
  const canAddMore = state.looks.length < MAX_LOOKS;
  const shown = !hasAdjusted && ["adjusted", "slider", "side"].includes(view) ? "original" : view;
  // The look as the rest of the screen sees it: the adjusted copy rides along for download.
  const lookWithAdjusted = hasAdjusted ? { ...look, adjustedBlob: fid.adjustedBlob } : look;
  const VIEWS = [
    ["original", "Original"],
    ["adjusted", "Adjusted"],
    ["slider", "Slider"],
    ["side", "Side by side"],
  ];

  const panel = (
    <>
      <PanelCard
        ref={headingRef}
        eyebrow={`Look ${index + 1} of ${state.looks.length}`}
        title={look.sample ? "Sample preview" : "You in this shirt"}
      >
        <Notice icon={Info}>
          {look.sample
            ? "Sample mode: this is your own photo, not an AI result. It's here to test the flow."
            : "An AI-generated preview of appearance only. It can't show size, fit or fabric, and details may differ from the real shirt."}
        </Notice>

        <div>
          <h3 className="mb-2 text-xs font-bold uppercase tracking-[0.14em] text-zinc-500">Made from</h3>
          <div className="flex gap-3">
            <ReferenceThumb reference={state.person} label="You" kind="person" />
            <ReferenceThumb reference={{ blob: look.garmentBlob }} label="Shirt" kind="garment" />
          </div>
        </div>
        {!look.sample && (
          <p className="text-xs text-zinc-500">
            {look.model} · {(look.durationMs / 1000).toFixed(1)} s
          </p>
        )}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          <MirrorButton
            variant="primary"
            icon={Shirt}
            onClick={() => actions.replace("garment")}
            disabled={!canAddMore}
            title={canAddMore ? undefined : `Remove a look first (max ${MAX_LOOKS})`}
          >
            Try another shirt
          </MirrorButton>
          <MirrorButton icon={busyId === look.id ? Loader2 : Download} onClick={() => download(lookWithAdjusted, index)} disabled={busyId === look.id}>
            {hasAdjusted ? "Download original" : "Download"}
          </MirrorButton>
          {hasAdjusted && (
            <MirrorButton icon={busyId === look.id ? Loader2 : Download} onClick={() => download(lookWithAdjusted, index, "adjusted")} disabled={busyId === look.id}>
              Download adjusted
            </MirrorButton>
          )}
        </div>
        {hasAdjusted && (
          <div role="group" aria-label="Compare original and adjusted image" className="flex flex-wrap gap-1.5">
            {VIEWS.map(([key, label]) => (
              <MirrorButton
                key={key}
                variant={shown === key ? "primary" : "secondary"}
                aria-pressed={shown === key}
                className="!min-h-9 !px-3 !py-1.5"
                onClick={() => setView(key)}
              >
                {label}
              </MirrorButton>
            ))}
          </div>
        )}
        {shown === "inspect" && (
          <MirrorButton variant="secondary" onClick={() => setView(hasAdjusted ? "slider" : "original")}>
            Back to the image
          </MirrorButton>
        )}
        {!look.sample && (
          <FidelityPanel
            fid={fid}
            look={look}
            looks={state.looks}
            faceAvailable={personCurrent}
            hasAdjusted={hasAdjusted}
            onRevert={fid.revert}
            onInspect={() => setView("inspect")}
            onExport={() => downloadJson(exportReports(fid.collectReports(state.looks)))}
          />
        )}
        {state.looks.length > 1 && (
          <MirrorButton icon={Images} onClick={() => actions.view("compare")}>
            Compare looks ({state.looks.length})
          </MirrorButton>
        )}
        <div className="grid grid-cols-2 gap-2">
          <MirrorButton variant="ghost" icon={ArrowLeft} onClick={() => actions.view("pair")}>
            Back to photos
          </MirrorButton>
          <MirrorButton variant="ghost" icon={Trash2} onClick={() => actions.discardLook(look.id)}>
            Discard look
          </MirrorButton>
        </div>
        <MirrorButton variant="danger" icon={LogOut} onClick={actions.endSession}>
          End session
        </MirrorButton>
      </PanelCard>
      <PrivacyNote />
    </>
  );

  let stage = <LookImage look={look} />;
  if (shown === "adjusted") stage = <LookImage look={look} blob={fid.adjustedBlob} adjusted />;
  else if (shown === "slider") stage = <BeforeAfterSlider look={look} adjustedBlob={fid.adjustedBlob} />;
  else if (shown === "side") stage = <SideBySide look={look} adjustedBlob={fid.adjustedBlob} />;
  else if (shown === "inspect") stage = <RegionInspector crops={fid.crops} verdict={fid.inspection.verdict} onVerdict={fid.setVerdict} />;

  return <StudioLayout stageLabel="Generated preview" stage={stage} panel={panel} />;
}

function CompareCard({ look, index, person, actions, busy, onDownload }) {
  const shirtUrl = useObjectUrl(look.garmentBlob);
  return (
    <figure className="flex min-h-0 min-w-0 flex-col gap-2">
      <div className="relative min-h-0 flex-1">
        <LookImage look={look} inset="inset-0" />
        {shirtUrl && (
          <img
            src={shirtUrl}
            alt={`Source shirt for look ${index + 1}`}
            className="absolute bottom-2 right-2 h-16 w-16 rounded-lg border border-white/20 bg-black object-contain sm:h-20 sm:w-20"
          />
        )}
      </div>
      <figcaption className="flex flex-wrap items-center justify-center gap-1.5">
        <span className="mr-1 text-sm font-medium text-zinc-300">Look {index + 1}</span>
        <MirrorButton variant="ghost" icon={Eye} className="!min-h-9 !px-2.5 !py-1.5" onClick={() => actions.view("result", look.id)} aria-label={`View look ${index + 1}`}>
          View
        </MirrorButton>
        <MirrorButton variant="ghost" icon={busy ? Loader2 : Download} className="!min-h-9 !px-2.5 !py-1.5" onClick={onDownload} disabled={busy} aria-label={`Download look ${index + 1}`}>
          Save
        </MirrorButton>
        <MirrorButton variant="ghost" icon={Trash2} className="!min-h-9 !px-2.5 !py-1.5" onClick={() => actions.discardLook(look.id)} aria-label={`Remove look ${index + 1}`}>
          Remove
        </MirrorButton>
      </figcaption>
    </figure>
  );
}

export function CompareLooks({ state, actions, headingRef }) {
  const { busyId, download } = useDownload(actions.announce);
  const n = state.looks.length;
  const cols = n === 1 ? "grid-cols-1" : "grid-cols-2";
  const rows = n > 2 ? "grid-rows-2" : "grid-rows-1";

  const stage = (
    <div className={`absolute inset-0 grid gap-3 p-3 sm:gap-4 sm:p-4 ${cols} ${rows}`}>
      {state.looks.map((look, i) => (
        <CompareCard
          key={look.id}
          look={look}
          index={i}
          person={state.person}
          actions={actions}
          busy={busyId === look.id}
          onDownload={() => download(look, i)}
        />
      ))}
    </div>
  );

  const panel = (
    <>
      <PanelCard ref={headingRef} eyebrow="Review · Compare" title={`Compare ${n} ${n === 1 ? "look" : "looks"}`}>
        <p className="text-sm leading-relaxed text-zinc-300">
          Each look stays paired with the shirt it was made from (shown in the corner). You don't have to choose any.
        </p>
        {n >= MAX_LOOKS && <Notice icon={Info}>That's the maximum of {MAX_LOOKS}. Remove one to try another shirt.</Notice>}
        <MirrorButton variant="primary" icon={Shirt} onClick={() => actions.replace("garment")} disabled={n >= MAX_LOOKS}>
          Try another shirt
        </MirrorButton>
        <div className="grid grid-cols-2 gap-2">
          <MirrorButton variant="ghost" icon={ArrowLeft} onClick={() => actions.view("pair")}>
            Back to photos
          </MirrorButton>
          <MirrorButton variant="danger" icon={LogOut} onClick={actions.endSession}>
            End session
          </MirrorButton>
        </div>
      </PanelCard>
      <PrivacyNote />
    </>
  );

  return <StudioLayout stageLabel="Generated looks side by side" stage={stage} panel={panel} />;
}
