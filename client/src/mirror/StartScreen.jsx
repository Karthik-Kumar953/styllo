import { Camera, Clock, Info, Shirt, Upload, User, Eye } from "lucide-react";
import { MirrorButton, Notice, PanelCard, PrivacyNote, StudioLayout } from "./ui.jsx";
import { ONE_SHOT_FEATURE_ENABLED } from "./auto/modelAssets.js";

const STEPS = [
  { icon: User, title: "Person", text: "A head-to-waist photo of you" },
  { icon: Shirt, title: "Shirt", text: "One shirt, held flat, front facing" },
  { icon: Eye, title: "Review", text: "Check both photos side by side" },
];

export default function StartScreen({ state, actions, headingRef }) {
  const stage = (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-8 p-6 sm:p-10">
      <div className="text-center">
        <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-primary-300">Styllo Mirror</p>
        <p className="mx-auto max-w-md font-display text-2xl font-bold leading-tight text-white sm:text-4xl">
          See a shirt on <span className="gradient-text">you</span>, starting with two photos
        </p>
      </div>
      <ol className="grid w-full max-w-2xl grid-cols-1 gap-3 sm:grid-cols-3">
        {STEPS.map(({ icon: Icon, title, text }, i) => (
          <li key={title} className="glass flex items-center gap-3 rounded-2xl p-4 sm:flex-col sm:text-center">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-primary-600/40 to-rose-500/30">
              <Icon className="h-5 w-5 text-white" aria-hidden="true" />
            </span>
            <span>
              <span className="block text-sm font-semibold text-white">
                {i + 1}. {title}
              </span>
              <span className="block text-xs text-zinc-400">{text}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );

  const panel = (
    <>
      <PanelCard ref={headingRef} eyebrow="Mirror · Beta" title="Start with a photo of you">
        {state.notice === "expired" && (
          <Notice tone="warning" icon={Clock} role="status">
            The last session was cleared after 2 minutes without activity.
          </Notice>
        )}
        {state.notice === "ended" && (
          <Notice icon={Info} role="status">
            Session ended. Its photos were cleared from this tab.
          </Notice>
        )}
        <p className="text-sm leading-relaxed text-zinc-300">
          Take or choose a head-to-waist photo of yourself, then a photo of one shirt. You can
          review and replace either photo before anything else happens.
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          <MirrorButton variant="primary" icon={Camera} onClick={actions.startCamera}>
            Use camera
          </MirrorButton>
          <MirrorButton icon={Upload} onClick={actions.chooseFile}>
            Choose file
          </MirrorButton>
        </div>
        {state.garmentSource && (
          <Notice icon={Shirt} role="status">
            The product photo{state.garmentSource.shop ? ` from ${state.garmentSource.shop}` : ""} will be your shirt photo. Start with a photo of you. Nothing is sent until you press Generate.
          </Notice>
        )}
        {ONE_SHOT_FEATURE_ENABLED && !state.garmentSource && (
          <MirrorButton variant="ghost" icon={Shirt} onClick={() => actions.setOneShot(true)}>
            One photo of you holding the shirt (beta)
          </MirrorButton>
        )}
        <p className="text-xs leading-relaxed text-zinc-500">
          The camera is only requested when you choose Use camera. Files can be JPEG, PNG or WebP,
          up to 10 MB. The session clears after 2 minutes without activity.
        </p>
      </PanelCard>
      <PrivacyNote />
    </>
  );

  return <StudioLayout stageLabel="Mirror introduction" stage={stage} panel={panel} />;
}
