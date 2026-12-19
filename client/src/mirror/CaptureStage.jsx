import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Aperture, Camera, ImagePlus, Loader2, Play, Shirt, SwitchCamera, Timer, Upload, X } from "lucide-react";
import FitBox from "./FitBox.jsx";
import FramingGuide from "./FramingGuide.jsx";
import { CAMERA_ERROR_MESSAGES, useCameraStream } from "./useCameraStream.js";
import { captureVideoFrame } from "./imageUtils.js";
import { isCameraWanted, STEP_GARMENT } from "./mirrorReducer.js";
import { MirrorButton, Notice, PanelCard, PrivacyNote, ReferenceTray, StudioLayout, TipList } from "./ui.jsx";
// M1c hands-free: small modules only; the models load on demand after opt-in.
import { AUTO_FEATURE_ENABLED, ONE_SHOT_FEATURE_ENABLED } from "./auto/modelAssets.js";
import { useAutoCapture } from "./auto/useAutoCapture.js";
import AutoOverlay from "./auto/AutoOverlay.jsx";
import { AutoStatus, ModeSwitch } from "./auto/AutoControls.jsx";
// M1d One Shot: same camera, same models, same controller.
import OneShotOverlay from "./oneShot/OneShotOverlay.jsx";
import OneShotPanel from "./oneShot/OneShotPanel.jsx";
import { createReferenceId } from "./imageUtils.js";

const COUNTDOWN_SECONDS = 3;

export const STEP_COPY = {
  person: {
    eyebrow: "Step 1 of 3 · Person",
    title: "Photo of you",
    instruction: "Frame yourself from the top of your head to your waist, facing the camera.",
    tipsTitle: "Framing tips for your photo",
    tips: [
      "Stand back until your head and waist both fit inside the guide.",
      "Face a window or lamp so the light falls evenly on you.",
      "Keep your arms relaxed at your sides so the top you're wearing is visible.",
    ],
    noun: "photo of you",
  },
  garment: {
    eyebrow: "Step 2 of 3 · Shirt",
    title: "Photo of the shirt",
    instruction: "Show the front of one shirt, held flat and square to the camera.",
    tipsTitle: "Framing tips for the shirt",
    tips: [
      "Hold it flat against your body or lay it on a plain surface.",
      "Keep the collar, both sleeves and the hem in view.",
      "Hold it by the edges so your fingers cover as little as possible.",
    ],
    noun: "shirt photo",
  },
};

export default function CaptureStage({ state, actions, headingRef }) {
  const camera = useCameraStream();
  const { start: startStream, stop: stopStream } = camera;
  const wantCamera = isCameraWanted(state);
  const copy = STEP_COPY[state.step];
  const [remaining, setRemaining] = useState(null);
  const lastStatusRef = useRef(null);

  // The camera runs only while this step wants it. Unmounting stops it too.
  useEffect(() => {
    if (wantCamera) startStream();
    else stopStream();
  }, [wantCamera, startStream, stopStream]);

  // Announce real camera status changes.
  const { announce } = actions;
  useEffect(() => {
    if (lastStatusRef.current === camera.status) return;
    lastStatusRef.current = camera.status;
    if (camera.status === "requesting") announce("Starting the camera.");
    if (camera.status === "live") announce("Camera ready. Line up inside the guide.");
    if (camera.status === "error") announce(CAMERA_ERROR_MESSAGES[camera.error]);
  }, [camera.status, camera.error, announce]);

  const live = wantCamera && camera.status === "live";

  const captureNow = useCallback(
    (countdownToken) => {
      const video = camera.videoRef.current;
      if (!video || document.visibilityState !== "visible") return;
      // captureVideoFrame draws synchronously, before the camera is stopped.
      actions.processCamera(() => captureVideoFrame(video), countdownToken);
    },
    [actions, camera.videoRef],
  );

  // Countdown: cleared on cancel, capture, pause (tab hidden), step change or unmount.
  const countdownToken = state.countdown?.token;
  useEffect(() => {
    if (!countdownToken) {
      setRemaining(null);
      return undefined;
    }
    const endsAt = performance.now() + COUNTDOWN_SECONDS * 1000;
    let timer;
    const tick = () => {
      const left = Math.ceil((endsAt - performance.now()) / 1000);
      if (left <= 0) {
        setRemaining(null);
        captureNow(countdownToken);
        return;
      }
      setRemaining(left);
      announce(String(left));
      timer = setTimeout(tick, Math.min(1000, endsAt - performance.now() - (left - 1) * 1000));
    };
    tick();
    return () => clearTimeout(timer);
  }, [countdownToken, captureNow, announce]);

  // Escape cancels a running countdown.
  useEffect(() => {
    if (!countdownToken) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") actions.cancelCountdown();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [countdownToken, actions]);

  // If the camera fails mid-countdown, drop the countdown.
  useEffect(() => {
    if (countdownToken && camera.status === "error") actions.cancelCountdown();
  }, [countdownToken, camera.status, actions]);

  const pending = Boolean(state.pending);
  const showVideo = state.source === "camera";

  // Optional hands-free controller on the same camera stream (M1c).
  const [guideSide, setGuideSide] = useState("right");
  const [youSide, setYouSide] = useState("left");
  const oneShotOn = ONE_SHOT_FEATURE_ENABLED && state.oneShotMode;
  const autoOn = AUTO_FEATURE_ENABLED && state.autoMode && showVideo && !oneShotOn;
  const { oneShotFrozen } = actions;
  const onOneShotFire = useCallback(
    ({ snapshot, width, height, analysis }) =>
      oneShotFrozen({ sourceId: createReferenceId(), snapshot, width, height, analysis, origin: "camera", manual: false }),
    [oneShotFrozen],
  );
  const auto = useAutoCapture({
    enabled: autoOn || (oneShotOn && showVideo),
    stage: oneShotOn ? "oneShot" : state.step,
    videoRef: camera.videoRef,
    live,
    mirrored: camera.mirrored,
    guideSide,
    youSide,
    blocked: pending || Boolean(countdownToken),
    onFire: oneShotOn ? onOneShotFire : actions.autoCapture,
    announce,
  });
  const mode = oneShotOn ? "oneShot" : state.autoMode ? "auto" : "manual";
  const changeMode = (next) => {
    if (next === "auto") actions.setAuto(true);
    else if (next === "oneShot") actions.setOneShot(true);
    else {
      if (state.autoMode) actions.setAuto(false);
      if (state.oneShotMode) actions.setOneShot(false);
    }
  };

  const replacingNoun = state.replacing === STEP_GARMENT ? "shirt" : "photo of you";

  const stage = (
    <>
      {showVideo ? (
        <FitBox width={camera.width || 1280} height={camera.height || 720}>
          <video
            ref={camera.videoRef}
            className="absolute inset-0 h-full w-full object-contain"
            style={{ transform: camera.mirrored ? "scaleX(-1)" : undefined }}
            muted
            playsInline
            aria-label="Live camera preview, mirrored like a mirror"
          />
          {live && oneShotOn && (
            <OneShotOverlay auto={auto} width={camera.width} height={camera.height} youSide={youSide} />
          )}
          {live && !oneShotOn && !(autoOn && state.step === STEP_GARMENT) && (
            <FramingGuide kind={state.step} width={camera.width} height={camera.height} />
          )}
          {live && autoOn && (
            <AutoOverlay
              auto={auto}
              stage={state.step}
              width={camera.width}
              height={camera.height}
              guideSide={guideSide}
              mirrored={camera.mirrored}
            />
          )}
          {remaining !== null && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/25" aria-hidden="true">
              <span
                key={remaining}
                className="font-display text-8xl font-bold text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.6)] motion-safe:animate-[pulse_1s_ease-out]"
              >
                {remaining}
              </span>
            </div>
          )}
        </FitBox>
      ) : (
        <SourcePlaceholder step={state.step} paused={state.paused} />
      )}

      {showVideo && !pending && camera.status === "requesting" && (
        <StageOverlay icon={Loader2} spin>
          Waiting for the camera. Allow access if your browser asks.
        </StageOverlay>
      )}
      {showVideo && camera.status === "error" && (
        <StageOverlay icon={AlertCircle}>Camera unavailable</StageOverlay>
      )}
      {pending && (
        <StageOverlay icon={Loader2} spin>
          Preparing photo…
        </StageOverlay>
      )}
      {live && (
        <p className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2 rounded-full bg-black/55 px-3 py-1 text-xs text-zinc-200">
          Preview is mirrored. The saved photo isn't.
        </p>
      )}
    </>
  );

  const panel = (
    <>
      <PanelCard
        ref={headingRef}
        eyebrow={oneShotOn ? "One Shot (beta)" : state.replacing ? `Replacing ${replacingNoun}` : copy.eyebrow}
        title={oneShotOn ? "One photo of you and the shirt" : copy.title}
      >
        <p className="text-sm leading-relaxed text-zinc-300">
          {oneShotOn
            ? "Stand on one side, hold a separate shirt beside you on the other, and keep both in view."
            : copy.instruction}
        </p>

        {(AUTO_FEATURE_ENABLED || ONE_SHOT_FEATURE_ENABLED) && !pending && (
          <ModeSwitch mode={mode} onChange={changeMode} showAuto={AUTO_FEATURE_ENABLED} showOneShot={ONE_SHOT_FEATURE_ENABLED && !state.garmentSource} />
        )}
        {oneShotOn && !pending && (
          <OneShotPanel
            state={state}
            auto={auto}
            camera={camera}
            live={live}
            youSide={youSide}
            onSwapSides={() => setYouSide((s) => (s === "left" ? "right" : "left"))}
            actions={actions}
          />
        )}
        {autoOn && !pending && (
          <AutoStatus
            auto={auto}
            stage={state.step}
            guideSide={guideSide}
            onToggleSide={() => setGuideSide((s) => (s === "right" ? "left" : "right"))}
          />
        )}

        {state.replacing && (
          <Notice icon={ImagePlus}>
            Your current {replacingNoun} stays until you confirm a new one.
          </Notice>
        )}

        {state.productOffer && state.step === STEP_GARMENT && !pending && !state.replacing && (
          <div className="flex flex-col gap-2 rounded-xl border border-primary-400/30 bg-primary-600/10 p-3.5" role="status">
            <p className="text-sm text-zinc-100">
              The product photo{state.productOffer.meta.shop ? ` from ${state.productOffer.meta.shop}` : ""} is ready. Use it as the shirt photo?
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <MirrorButton variant="primary" icon={Shirt} onClick={actions.useProductOffer}>
                Use product photo
              </MirrorButton>
              <MirrorButton variant="ghost" icon={X} onClick={actions.dismissProductOffer}>
                No, I'll photograph it
              </MirrorButton>
            </div>
          </div>
        )}

        {state.error && (
          <Notice tone="error" icon={AlertCircle} role="alert">
            {state.error.message}
          </Notice>
        )}

        {oneShotOn ? null : pending ? (
          <p className="flex items-center gap-2 text-sm text-zinc-300" role="status">
            <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> Preparing photo…
          </p>
        ) : showVideo ? (
          <CameraControls
            camera={camera}
            live={live}
            counting={remaining !== null || Boolean(countdownToken)}
            onCapture={() => captureNow(undefined)}
            onTimer={actions.startCountdown}
            onCancelTimer={actions.cancelCountdown}
            onRetry={startStream}
            onChooseFile={actions.chooseFile}
          />
        ) : (
          <SourceControls
            paused={state.paused}
            onCamera={actions.startCamera}
            onChooseFile={actions.chooseFile}
          />
        )}

        {state.replacing && (
          <MirrorButton variant="ghost" icon={X} onClick={actions.cancelReplace} disabled={pending}>
            Cancel and keep current {replacingNoun}
          </MirrorButton>
        )}
      </PanelCard>

      {oneShotOn ? (
        <TipList
          title="Tips for One Shot"
          tips={[
            "Step back far enough that your head, shoulders and the whole shirt fit.",
            "Hold the shirt by its shoulders, beside you, not in front of your body.",
            "Keep a gap between you and the shirt so each can be cropped cleanly.",
          ]}
        />
      ) : (
        <TipList title={copy.tipsTitle} tips={copy.tips} />
      )}
      <ReferenceTray person={state.person} garment={state.garment} garmentSource={state.garmentSource} />
      <PrivacyNote />
    </>
  );

  return <StudioLayout stageLabel={`${copy.title} capture`} stage={stage} panel={panel} />;
}

function CameraControls({ camera, live, counting, onCapture, onTimer, onCancelTimer, onRetry, onChooseFile }) {
  if (camera.status === "error") {
    return (
      <div className="flex flex-col gap-3">
        <Notice tone="error" icon={AlertCircle} role="alert">
          {CAMERA_ERROR_MESSAGES[camera.error] || CAMERA_ERROR_MESSAGES.unknown}
        </Notice>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          <MirrorButton variant="primary" icon={Camera} onClick={onRetry}>
            Try camera again
          </MirrorButton>
          <MirrorButton icon={Upload} onClick={onChooseFile}>
            Choose file instead
          </MirrorButton>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-zinc-500" aria-hidden="true">
        {live
          ? counting
            ? "Capturing when the timer reaches zero. Press Esc to cancel."
            : "Camera ready."
          : camera.status === "requesting"
            ? "Waiting for camera permission…"
            : "Starting camera…"}
      </p>
      {counting ? (
        <MirrorButton variant="danger" icon={X} onClick={onCancelTimer}>
          Cancel timer
        </MirrorButton>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          <MirrorButton variant="primary" icon={Aperture} onClick={onCapture} disabled={!live}>
            Capture now
          </MirrorButton>
          <MirrorButton icon={Timer} onClick={onTimer} disabled={!live} aria-label="Start a 3-second timer">
            3s timer
          </MirrorButton>
        </div>
      )}
      {camera.canSwitch && !counting && (
        <MirrorButton
          icon={SwitchCamera}
          onClick={camera.switchCamera}
          disabled={!live}
          title={camera.facingMode === "environment" ? "Now using the rear camera" : "Now using the front camera"}
        >
          Switch camera
        </MirrorButton>
      )}
      <MirrorButton variant="ghost" icon={Upload} onClick={onChooseFile} disabled={counting}>
        Choose file instead
      </MirrorButton>
    </div>
  );
}

function SourceControls({ paused, onCamera, onChooseFile }) {
  return (
    <div className="flex flex-col gap-3">
      {paused && (
        <Notice tone="warning" icon={Play}>
          The camera paused because this tab was hidden. Nothing was captured.
        </Notice>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
        <MirrorButton variant="primary" icon={paused ? Play : Camera} onClick={onCamera}>
          {paused ? "Resume camera" : "Use camera"}
        </MirrorButton>
        <MirrorButton icon={Upload} onClick={onChooseFile}>
          Choose file
        </MirrorButton>
      </div>
      <p className="text-xs text-zinc-500">JPEG, PNG or WebP, up to 10 MB.</p>
    </div>
  );
}

function SourcePlaceholder({ step, paused }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
      <div className="relative h-40 w-32 opacity-80 sm:h-56 sm:w-44">
        <FramingGuide kind={step} width={176} height={224} />
      </div>
      <p className="max-w-xs text-sm text-zinc-400">
        {paused
          ? "Camera paused. Resume it, or choose a file."
          : step === STEP_GARMENT
            ? "Use the camera or choose a photo of one shirt."
            : "Use the camera or choose a head-to-waist photo of yourself."}
      </p>
    </div>
  );
}

function StageOverlay({ icon: Icon, spin, children }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-surface-950/70 p-6 text-center text-sm text-zinc-200">
      <Icon className={`h-8 w-8 text-primary-300 ${spin ? "motion-safe:animate-spin" : ""}`} aria-hidden="true" />
      <p className="max-w-xs">{children}</p>
    </div>
  );
}
