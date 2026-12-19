import { CheckCircle2, LogOut, Shirt, User } from "lucide-react";
import FitBox from "./FitBox.jsx";
import GeneratePanel from "./GeneratePanel.jsx";
import { useObjectUrl } from "./useObjectUrl.js";
import { MirrorButton, Notice, PanelCard, PrivacyNote, StudioLayout } from "./ui.jsx";
import { pairLabel } from "./studio/categories.js";
import { useStudio } from "./studio/useStudio.js";

function PairImage({ reference, label }) {
  const url = useObjectUrl(reference.blob);
  return (
    <figure className="flex min-h-0 min-w-0 flex-col gap-2">
      <div className="relative min-h-0 flex-1">
        <FitBox width={reference.width} height={reference.height} inset="inset-0">
          {url && (
            <img src={url} alt={`${label} photo, confirmed`} className="absolute inset-0 h-full w-full object-contain" />
          )}
        </FitBox>
      </div>
      <figcaption className="text-center text-sm font-medium text-zinc-300">{label}</figcaption>
    </figure>
  );
}

export default function PairReview({ state, actions, headingRef, service }) {
  const { person, garment } = state;
  const studio = useStudio();
  if (!person || !garment) return null;
  const fromProduct = state.garmentSource;
  const typeLabel = pairLabel(studio.category); // "Shirt" unless the garment type was changed
  const garmentLabel = fromProduct ? `Product photo${fromProduct.shop ? ` from ${fromProduct.shop}` : ""}` : typeLabel;
  const sending = state.generation?.status === "sending";

  const stage = (
    <div className="absolute inset-0 grid grid-cols-2 gap-3 p-3 sm:gap-4 sm:p-4">
      <PairImage reference={person} label="You" />
      <PairImage reference={garment} label={garmentLabel} />
    </div>
  );

  const panel = (
    <>
      <PanelCard ref={headingRef} eyebrow="Step 3 of 3 · Review" title="Your two photos">
        <Notice tone="success" icon={CheckCircle2} role="status">
          {sending ? "Both photos are being used for a preview." : "Both photos are ready. Nothing has been sent."}
        </Notice>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          <MirrorButton icon={User} onClick={() => actions.replace("person")}>
            Replace person
          </MirrorButton>
          <MirrorButton icon={Shirt} onClick={() => actions.replace("garment")}>
            {fromProduct ? "Use my own shirt photo" : `Replace ${typeLabel.toLowerCase().replace(" (not sent)", "")}`}
          </MirrorButton>
        </div>
        <MirrorButton variant="danger" icon={LogOut} onClick={actions.endSession}>
          End session
        </MirrorButton>
        <p className="text-xs text-zinc-500">Ending clears both photos and any previews from this tab.</p>
      </PanelCard>

      <GeneratePanel state={state} service={service} actions={actions} />
      <PrivacyNote />
    </>
  );

  return <StudioLayout stageLabel="Your confirmed photos" stage={stage} panel={panel} />;
}
