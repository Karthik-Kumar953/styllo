import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Aperture, ArrowLeftRight, Camera, Images, Loader2, Pause, Play, ScanFace, Upload } from "lucide-react";
import { MirrorButton, Notice } from "../ui.jsx";
import { FILE_INPUT_ACCEPT, createReferenceId, freezeFrame, loadImageFileFull, toMirrorError } from "../imageUtils.js";
import { CAMERA_ERROR_MESSAGES } from "../useCameraStream.js";
import { analyzeStill } from "./analyzeStill.js";

/**
 * One Shot controls for the capture screen. Owns its own file input and
 * analysis attempts; every frozen frame gets a new sourceId, and results
 * from an older attempt are ignored.
 */
export default function OneShotPanel({ state, auto, camera, live, youSide, onSwapSides, actions }) {
  const fileRef = useRef(null);
  const attemptRef = useRef(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null); // { hint, snapshot, width, height, origin, sourceId, analysis }
  const showVideo = state.source === "camera";

  useEffect(() => () => {
    attemptRef.current += 1; // unmount: drop any analysis still running
  }, []);

  const analyze = useCallback(
    async (snapshot, width, height, origin) => {
      const attempt = ++attemptRef.current;
      const sourceId = createReferenceId();
      setBusy(true);
      setProblem(null);
      try {
        const analysis = await analyzeStill({ canvas: snapshot, width, height, sourceId, isCurrent: () => attempt === attemptRef.current });
        if (!analysis || attempt !== attemptRef.current) return;
        const draft = { sourceId, snapshot, width, height, analysis, origin, manual: false };
        if (analysis.decision.status === "accept") {
          actions.oneShotFrozen(draft);
        } else {
          setProblem({ hint: analysis.decision.hint, code: analysis.decision.code, draft });
          actions.announce(analysis.decision.hint);
        }
      } catch (err) {
        if (attempt !== attemptRef.current) return;
        const draft = { sourceId, snapshot, width, height, analysis: null, origin, manual: true };
        setProblem({ hint: "Detection isn't available here. You can set both crops yourself, or use two photos.", code: "MODEL_UNAVAILABLE", draft, error: err?.message });
      } finally {
        if (attempt === attemptRef.current) setBusy(false);
      }
    },
    [actions],
  );

  // "Capture now": freeze exactly one frame from the existing camera, then analyze it.
  const captureNow = () => {
    const video = camera.videoRef.current;
    if (!live || !video?.videoWidth || busy) return;
    const snapshot = freezeFrame(video, video.videoWidth, video.videoHeight);
    analyze(snapshot, video.videoWidth, video.videoHeight, "camera");
  };

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (showVideo) actions.stopCamera();
    try {
      setBusy(true);
      const still = await loadImageFileFull(file);
      await analyze(still.canvas, still.width, still.height, "file");
    } catch (err) {
      setBusy(false);
      setProblem({ hint: toMirrorError(err).message, code: "FILE", draft: null });
    }
  };

  const reviewManually = () => problem?.draft && actions.oneShotFrozen({ ...problem.draft, manual: true });

  return (
    <div className="flex flex-col gap-3">
      <input ref={fileRef} type="file" accept={FILE_INPUT_ACCEPT} onChange={onFile} className="sr-only" tabIndex={-1} aria-hidden="true" />

      {state.person && (
        <Notice icon={Images}>One Shot replaces both of your current photos and starts a new comparison when you confirm.</Notice>
      )}

      {busy ? (
        <p className="flex items-center gap-2 text-sm text-zinc-200" role="status">
          <Loader2 className="h-4 w-4 text-primary-300 motion-safe:animate-spin" aria-hidden="true" /> Finding you and the shirt in the photo…
        </p>
      ) : problem ? (
        <Notice tone="warning" icon={AlertCircle} role="alert">
          {problem.hint}
        </Notice>
      ) : showVideo && auto.status !== "unavailable" ? (
        <p className="flex items-start gap-2 text-sm text-zinc-200" aria-hidden="true">
          {auto.status === "loading" ? <Loader2 className="mt-0.5 h-4 w-4 shrink-0 text-primary-300 motion-safe:animate-spin" /> : <ScanFace className="mt-0.5 h-4 w-4 shrink-0 text-primary-300" />}
          <span>
            {auto.status === "loading"
              ? "Loading detection (runs on this device)…"
              : auto.status === "countdown"
                ? "Capturing soon. Press Esc to cancel."
                : auto.status === "paused"
                  ? "Automatic capture is paused."
                  : auto.hint ?? "Stand on one side and hold one shirt beside you, collar and hem visible."}
          </span>
        </p>
      ) : null}

      {showVideo && auto.status === "unavailable" && (
        <Notice tone="warning" icon={ScanFace}>{auto.reason} Capture now and file upload still work, with manual crops.</Notice>
      )}
      {showVideo && camera.status === "error" && (
        <Notice tone="error" icon={AlertCircle} role="alert">{CAMERA_ERROR_MESSAGES[camera.error] || CAMERA_ERROR_MESSAGES.unknown}</Notice>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
        {showVideo ? (
          camera.status === "error" ? (
            <MirrorButton variant="primary" icon={Camera} onClick={camera.start}>Try camera again</MirrorButton>
          ) : (
            <MirrorButton variant="primary" icon={Aperture} onClick={captureNow} disabled={!live || busy}>Capture now</MirrorButton>
          )
        ) : (
          <MirrorButton variant="primary" icon={Camera} onClick={actions.startCamera} disabled={busy}>Use camera</MirrorButton>
        )}
        <MirrorButton icon={Upload} onClick={() => fileRef.current?.click()} disabled={busy}>Choose one photo</MirrorButton>
      </div>

      {problem?.draft && !busy && (
        <MirrorButton icon={ScanFace} onClick={reviewManually}>Set both crops yourself</MirrorButton>
      )}

      {showVideo && !busy && (
        <div className="flex flex-wrap gap-2">
          {auto.status === "paused" ? (
            <MirrorButton icon={Play} onClick={auto.resume} className="flex-1">Resume automatic capture</MirrorButton>
          ) : (
            (auto.status === "searching" || auto.status === "stabilizing" || auto.status === "countdown") && (
              <MirrorButton icon={Pause} onClick={auto.pause} className="flex-1">Pause automatic capture</MirrorButton>
            )
          )}
          <MirrorButton variant="ghost" icon={ArrowLeftRight} onClick={onSwapSides} className="flex-1">
            Swap sides
          </MirrorButton>
        </div>
      )}

      <MirrorButton variant="ghost" icon={Images} onClick={() => actions.setOneShot(false)} disabled={busy}>
        Switch to two photos
      </MirrorButton>
      <p className="text-xs text-zinc-500">
        Stand on the {youSide} of the preview and hold one shirt on the other side, front facing and away from your body.
        Detection runs on this device. Nothing is sent until you generate a preview.
      </p>
    </div>
  );
}
