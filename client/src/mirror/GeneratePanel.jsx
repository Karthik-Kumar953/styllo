import { useEffect, useId } from "react";
import { AlertCircle, Images, Info, Loader2, RotateCcw, Sparkles, Wand2, X } from "lucide-react";
import { MAX_LOOKS } from "./mirrorReducer.js";
import { MirrorButton, Notice } from "./ui.jsx";
import StudioControls from "./studio/StudioControls.jsx";
import { countSentPhotos, validateStudio } from "./studio/categories.js";
import { studioStore } from "./studio/studioStore.js";
import { useStudio } from "./studio/useStudio.js";

/**
 * Generate step on the pair review screen: provider disclosure, consent,
 * progress, failure recovery. Nothing is sent until Generate is pressed.
 */
export default function GeneratePanel({ state, service, actions }) {
  const consentId = useId();
  const { generation, looks } = state;
  const config = service.config;
  const studio = useStudio();

  // The garment studio belongs to this Mirror session; extra photos go when the panel does.
  useEffect(() => {
    studioStore.bindSession(state.sessionId);
  }, [state.sessionId]);
  useEffect(() => {
    if (config?.inputMaxEdge) studioStore.setInputMaxEdge(config.inputMaxEdge);
  }, [config?.inputMaxEdge]);
  useEffect(() => () => studioStore.clearExtras(), []);

  let body;
  if (service.status === "loading") {
    body = (
      <p className="flex items-center gap-2 text-sm text-zinc-400" role="status">
        <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> Checking the preview service…
      </p>
    );
  } else if (service.status === "error") {
    body = (
      <>
        <Notice tone="error" icon={AlertCircle} role="alert">
          Couldn't reach the Styllo server, so previews aren't available. Make sure the server is running
          (<code className="text-xs">npm run dev</code> in <code className="text-xs">server/</code>), then check again.
        </Notice>
        <MirrorButton icon={RotateCcw} onClick={actions.reloadService}>
          Check again
        </MirrorButton>
      </>
    );
  } else if (!config.available) {
    body = (
      <Notice tone="warning" icon={AlertCircle} role="status">
        Previews are switched off on the server. {config.reason}
      </Notice>
    );
  } else if (generation?.status === "sending") {
    body = (
      <>
        <p className="flex items-center gap-2 text-sm text-zinc-200" role="status">
          <Loader2 className="h-4 w-4 text-primary-300 motion-safe:animate-spin" aria-hidden="true" />
          {config.live ? `Generating with ${config.providerName}. This usually takes under a minute.` : "Creating a sample preview…"}
        </p>
        <MirrorButton variant="ghost" icon={X} onClick={actions.cancelGenerate}>
          Cancel
        </MirrorButton>
        {config.live && (
          <p className="text-xs text-zinc-500">
            Cancelling stops waiting here. The provider may still finish, and bill, a request it already received.
          </p>
        )}
      </>
    );
  } else if (looks.length >= MAX_LOOKS) {
    body = (
      <>
        <Notice icon={Info}>You have {MAX_LOOKS} looks. Remove one in Compare to make another.</Notice>
        <MirrorButton variant="primary" icon={Images} onClick={() => actions.view("compare")}>
          Compare looks ({looks.length})
        </MirrorButton>
      </>
    );
  } else {
    const failed = generation?.status === "failed" ? generation.error : null;
    const studioReady = validateStudio(studio).ready;
    const canGenerate = (!config.live || state.consent) && studioReady;
    const photoCount = countSentPhotos(studio);
    const photosText =
      photoCount === 2
        ? state.garmentSource
          ? "your photo and the product photo"
          : "these two photos"
        : state.garmentSource
          ? `your photo, the product photo and ${photoCount - 2} more`
          : `these ${photoCount} photos`;
    body = (
      <>
        <StudioControls providerName={config.providerName} />

        {failed && (
          <Notice tone="error" icon={AlertCircle} role="alert">
            {failed.message}
            {failed.statusUnknown && (
              <span className="mt-1 block text-xs text-red-200/80">
                Try again checks on this same request instead of starting a new paid one.
              </span>
            )}
          </Notice>
        )}

        {config.live ? (
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5 text-sm leading-relaxed text-zinc-300">
            <p>
              When you press Generate, {photosText}, resized to {config.inputMaxEdge} px, go from the Styllo server
              to <strong className="text-white">{config.providerName}</strong> to create one preview. Styllo doesn't save
              them. {config.provider === "fashn" ? "Whoever runs that FASHN server handles them under their own terms." : "Cloudflare's own data terms apply."}
            </p>
            {config.remainingLiveCalls !== null && (
              <p className="mt-2 text-xs text-zinc-500">
                {config.remainingLiveCalls} of {config.maxLiveCalls} previews left on this server run.
              </p>
            )}
            <label htmlFor={consentId} className="mt-3 flex cursor-pointer items-start gap-2.5 text-zinc-200">
              <input
                id={consentId}
                type="checkbox"
                checked={state.consent}
                onChange={(e) => actions.setConsent(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-primary-500"
              />
              I agree to send {photosText} to {config.providerName}.
            </label>
          </div>
        ) : (
          <Notice icon={Info}>
            Sample mode: no AI is used. The preview is your own photo, so you can test the flow. Set{" "}
            <code className="text-xs">MIRROR_PROVIDER=cloudflare</code> and{" "}
            <code className="text-xs">MIRROR_LIVE_ENABLED=true</code> on the server for real previews.
          </Notice>
        )}

        <MirrorButton
          variant="primary"
          icon={failed ? RotateCcw : Wand2}
          onClick={() => actions.generate({ retry: Boolean(failed) })}
          disabled={!canGenerate}
        >
          {failed ? "Try again" : config.live ? "Generate preview" : "Create sample preview"}
        </MirrorButton>
        {failed && (
          <MirrorButton variant="ghost" onClick={actions.dismissGenerate}>
            Dismiss
          </MirrorButton>
        )}
        <p className="text-xs text-zinc-500">Previews show appearance only, not size, fit or fabric.</p>
        {looks.length > 0 && (
          <MirrorButton icon={Images} onClick={() => actions.view("compare")}>
            Compare looks ({looks.length})
          </MirrorButton>
        )}
      </>
    );
  }

  return (
    <div className="glass flex flex-col gap-3 rounded-2xl p-5">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
        <Sparkles className="h-4 w-4 text-primary-300" aria-hidden="true" />
        Try-on preview
      </h3>
      {body}
    </div>
  );
}
