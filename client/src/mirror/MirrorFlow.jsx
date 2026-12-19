import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { MotionConfig, motion } from "framer-motion";
import { Sparkles, X } from "lucide-react";
import { createInitialState, getStepStatus, mirrorReducer } from "./mirrorReducer.js";
import {
  FILE_INPUT_ACCEPT,
  base64ToBlob,
  createReferenceId,
  normalizeImageFile,
  prepareProviderImage,
  toMirrorError,
} from "./imageUtils.js";
import { buildRequestKey, discardJobs, fetchMirrorConfig, requestPreview } from "./generationApi.js";
import { parseMirrorEntry, entryKey } from "./entry.js";
import { signalActivity } from "./activityBus.js";
import { useProductPreload } from "./useProductPreload.js";
import { DEFAULT_CATEGORY, studioKeySuffix } from "./studio/categories.js";
import { studioStore } from "./studio/studioStore.js";
import { useIdleTimeout } from "./useIdleTimeout.js";
import StartScreen from "./StartScreen.jsx";
import CaptureStage from "./CaptureStage.jsx";
import ReferenceReview from "./ReferenceReview.jsx";
import PairReview from "./PairReview.jsx";
import { CompareLooks, LookResult } from "./LookViews.jsx";
import { releaseAutoEngine } from "./auto/autoEngine.js";
import OneShotReview from "./oneShot/OneShotReview.jsx";
import IdleWarning from "./IdleWarning.jsx";
import TryOnContext from "./TryOnContext.jsx";
import { StepIndicator } from "./ui.jsx";

/**
 * Mirror (beta), M1a: local capture of a person and a shirt.
 *
 * Owns the session state (reducer), the hidden file input, photo processing
 * and the page lifecycle. Photos live only in this component's memory: no
 * history state, browser storage, logs or network requests. Leaving the
 * route, pressing Exit, hiding the page or idling for two minutes clears
 * them.
 */
// Every visit to Mirror gets its own session id, so per-session stores (the garment
// studio) can never mistake a new shopper's visit for the previous one's.
let visitSeq = Math.floor(Date.now() / 1000);

export default function MirrorFlow() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const entry = useMemo(() => parseMirrorEntry(location.state, searchParams), [location.state, searchParams]);
  const [state, dispatch] = useReducer(mirrorReducer, undefined, () => createInitialState(++visitSeq));
  const stateRef = useRef(state);
  const tokenRef = useRef(0);
  const idleExtendRef = useRef(null);
  const fileInputRef = useRef(null);
  const headingRef = useRef(null);
  const [announcement, setAnnouncement] = useState({ id: 0, text: "" });

  useLayoutEffect(() => {
    stateRef.current = state;
  }, [state]);

  const announce = useCallback((text) => {
    if (text) setAnnouncement((prev) => ({ id: prev.id + 1, text }));
  }, []);

  /**
   * Run one photo job. producer() must start synchronously (a camera frame
   * is drawn before this returns). Results are tagged with the session and a
   * fresh token, so a late completion can't replace a newer photo or reopen
   * a cleared session.
   */
  const runProcess = useCallback(
    (origin, producer, countdownToken, meta) => {
      const current = stateRef.current;
      if (countdownToken && current.countdown?.token !== countdownToken) return;
      if (current.pending) {
        announce("Still preparing the previous photo.");
        return;
      }
      const token = `p${++tokenRef.current}`;
      const sessionId = current.sessionId;
      let job;
      try {
        job = Promise.resolve(producer());
      } catch (err) {
        job = Promise.reject(err);
      }
      dispatch({ type: "PROCESS_BEGIN", sessionId, token, origin });
      announce("Preparing photo.");
      job.then(
        (out) =>
          dispatch({
            type: "PROCESS_DONE",
            sessionId,
            token,
            ref: {
              id: createReferenceId(),
              source: origin,
              blob: out.blob,
              width: out.width,
              height: out.height,
              originalType: out.originalType,
              originalWidth: out.originalWidth,
              originalHeight: out.originalHeight,
              auto: Boolean(meta?.auto),
            },
          }),
        (err) => {
          const error = toMirrorError(err);
          dispatch({ type: "PROCESS_FAILED", sessionId, token, error });
          announce(error.message);
        },
      );
    },
    [announce],
  );

  const onFileChange = useCallback(
    (e) => {
      const file = e.target.files?.[0];
      e.target.value = ""; // allow choosing the same file again
      if (file) runProcess("file", () => normalizeImageFile(file));
    },
    [runProcess],
  );

  // Finished results sit in server memory for ~15 minutes; ask it to forget them when the session ends (D7).
  const jobKeysRef = useRef(new Set());
  const flushJobs = useCallback(() => {
    if (!jobKeysRef.current.size) return;
    const keys = [...jobKeysRef.current];
    jobKeysRef.current.clear();
    discardJobs(keys);
  }, []);
  const flushJobsRef = useRef(flushJobs);
  flushJobsRef.current = flushJobs;
  useEffect(() => () => flushJobsRef.current(), []);

  // One call extends Mirror's own idle timer AND tells a hosting kiosk the shopper is still here (D2).
  const extendIdle = useCallback(() => {
    idleExtendRef.current?.();
    signalActivity();
  }, []);

  const endSession = useCallback((immediate = false, type = "END", notice) => {
    flushJobs();
    const action = notice === undefined ? { type } : { type, notice };
    if (immediate) flushSync(() => dispatch(action));
    else dispatch(action);
  }, [flushJobs]);

  /* ── Try-on preview service ─────────────────────────────── */

  const [service, setService] = useState({ status: "loading", config: null });
  const serviceRef = useRef(service);
  serviceRef.current = service;
  const renderRef = useRef(null); // { controller, token } of the render in flight

  const reloadService = useCallback(async () => {
    setService((prev) => (prev.status === "ready" ? prev : { status: "loading", config: null }));
    try {
      const config = await fetchMirrorConfig();
      setService({ status: "ready", config });
    } catch {
      setService({ status: "error", config: null });
    }
  }, []);

  // Refresh availability and remaining live calls whenever pair review opens.
  const onPair = state.phase === "pair";
  useEffect(() => {
    if (onPair) reloadService();
  }, [onPair, reloadService]);

  // Abort a render the moment the session no longer wants it (cancel,
  // replace, end, idle expiry), and on unmount.
  useEffect(() => {
    const current = renderRef.current;
    if (current && (state.generation?.status !== "sending" || state.generation.token !== current.token)) {
      current.controller.abort();
      renderRef.current = null;
    }
  }, [state.generation]);
  useEffect(() => () => renderRef.current?.controller.abort(), []);

  const generate = useCallback(
    async ({ retry = false } = {}) => {
      const s = stateRef.current;
      const config = serviceRef.current.config;
      if (!config?.available || s.phase !== "pair" || !s.person || !s.garment) return;
      if (s.generation?.status === "sending") return;
      if (config.live && !s.consent) return;

      // Same pair + same attempt reuses the server's job (no second charge).
      // A deliberate retry after a definite failure, or another render of a
      // pair that already has a look, gets a new attempt number.
      const prev = s.generation;
      const madeAlready = s.looks.filter(
        (l) => l.personRef.id === s.person.id && l.personRef.version === s.person.version &&
          l.garmentRef.id === s.garment.id && l.garmentRef.version === s.garment.version,
      ).length;
      let attempt = madeAlready + 1;
      if (retry && prev?.status === "failed") attempt = prev.error?.retrySameKey ? prev.attempt : prev.attempt + 1;

      const key = buildRequestKey(s.person, s.garment, attempt);
      const token = `g${++tokenRef.current}`;
      const sessionId = s.sessionId;
      const controller = new AbortController();
      renderRef.current = { controller, token };
      dispatch({ type: "GENERATE_BEGIN", sessionId, token, key, attempt });
      announce(config.live ? "Generating your preview." : "Creating a sample preview.");

      const timer = setTimeout(
        () => controller.abort(new DOMException("No answer in time", "TimeoutError")),
        config.timeoutMs + 20_000,
      );
      try {
        const [person, garment] = await Promise.all([
          prepareProviderImage(s.person.blob, config.inputMaxEdge),
          prepareProviderImage(s.garment.blob, config.inputMaxEdge),
        ]);
        if (controller.signal.aborted) throw controller.signal.reason;
        const res = await requestPreview(
          {
            requestKey: key,
            person: { id: s.person.id, version: s.person.version, image: person.base64 },
            garment: { id: s.garment.id, version: s.garment.version, image: garment.base64 },
            consent: { accepted: true, provider: config.provider },
          },
          { signal: controller.signal },
        );
        const studioSuffix = studioKeySuffix(studioStore.getState());
        jobKeysRef.current.add(key);
        if (studioSuffix) jobKeysRef.current.add(key + studioSuffix);
        const blob = base64ToBlob(res.image, res.mimeType);
        let width = res.width;
        let height = res.height;
        try {
          const bitmap = await createImageBitmap(blob);
          width = bitmap.width;
          height = bitmap.height;
          bitmap.close();
        } catch {
          /* keep the requested size */
        }
        dispatch({
          type: "GENERATE_DONE",
          sessionId,
          token,
          look: {
            id: createReferenceId(),
            blob,
            width,
            height,
            mimeType: res.mimeType,
            sample: res.sample,
            provider: res.provider,
            model: res.model,
            durationMs: res.durationMs,
            category: res.category ?? "shirt", // M3B garment type
            conceptual: Boolean(res.conceptual), // text-to-wear / colour concepts, not real products
            createdAt: Date.now(),
            requestKey: key,
          },
        });
        announce(res.sample ? "Sample preview ready." : "Preview ready.");
        reloadService();
      } catch (err) {
        if (controller.signal.aborted) {
          if (controller.signal.reason?.name !== "TimeoutError") return; // cancelled: already handled
          const error = {
            code: "client_timeout",
            message: `No answer after ${Math.round((config.timeoutMs + 20_000) / 1000)} seconds.`,
            statusUnknown: true,
            retrySameKey: true,
          };
          dispatch({ type: "GENERATE_FAILED", sessionId, token, error });
          announce(error.message);
          return;
        }
        const error = {
          code: err?.code || "unknown",
          message: err?.message || "The preview couldn't be generated.",
          statusUnknown: Boolean(err?.statusUnknown),
          retrySameKey: Boolean(err?.retrySameKey),
        };
        dispatch({ type: "GENERATE_FAILED", sessionId, token, error });
        announce(error.message);
      } finally {
        clearTimeout(timer);
        if (renderRef.current?.token === token) renderRef.current = null;
      }
    },
    [announce, reloadService],
  );

  const actions = useMemo(
    () => ({
      announce,
      startCamera: () => dispatch({ type: "START_CAMERA" }),
      chooseFile: () => {
        if (stateRef.current.source === "camera") dispatch({ type: "STOP_CAMERA" });
        fileInputRef.current?.click();
      },
      startCountdown: () => dispatch({ type: "COUNTDOWN_START", token: `c${++tokenRef.current}` }),
      cancelCountdown: () => {
        if (!stateRef.current.countdown) return;
        dispatch({ type: "COUNTDOWN_CANCEL" });
        announce("Timer cancelled. Nothing was captured.");
      },
      processCamera: (producer, countdownToken) => runProcess("camera", producer, countdownToken),
      // M1c hands-free
      setAuto: (value) => {
        dispatch({ type: "AUTO_SET", value });
        announce(value ? "Auto capture on. Detection runs on this device." : "Manual capture.");
      },
      stopCamera: () => dispatch({ type: "STOP_CAMERA" }),
      // M1d One Shot
      setOneShot: (value) => {
        dispatch({ type: "ONE_SHOT_SET", value });
        announce(value ? "One Shot. One photo of you holding a shirt beside you." : "Two separate photos.");
      },
      oneShotFrozen: (draft) => {
        extendIdle();
        dispatch({ type: "ONE_SHOT_FROZEN", sessionId: stateRef.current.sessionId, draft });
      },
      oneShotCancel: (keepCamera) => dispatch({ type: "ONE_SHOT_CANCEL", keepCamera }),
      oneShotCommit: (sourceId, person, garment) =>
        dispatch({ type: "ONE_SHOT_COMMIT", sessionId: stateRef.current.sessionId, sourceId, person, garment }),
      autoCapture: (producer) => {
        extendIdle(); // one discrete capture counts as activity; observations never do
        runProcess("camera", producer, undefined, { auto: true });
      },
      // Product photo (Marketplace → Mirror)
      useProductOffer: () => {
        dispatch({ type: "GARMENT_OFFER_ACCEPT", sessionId: stateRef.current.sessionId });
        announce("Using the product photo as the shirt.");
      },
      dismissProductOffer: () => dispatch({ type: "GARMENT_OFFER_DISMISS" }),
      dropProductPhoto: () => {
        dispatch({ type: "GARMENT_PRODUCT_DROP" });
        announce("Product photo removed. Add your own shirt photo.");
      },
      confirm: () => dispatch({ type: "CONFIRM" }),
      retake: () => dispatch({ type: "RETAKE" }),
      replace: (kind) => dispatch({ type: "REPLACE", kind }),
      cancelReplace: () => dispatch({ type: "CANCEL_REPLACE" }),
      endSession: () => endSession(false),
      // Try-on preview
      reloadService,
      setConsent: (value) => dispatch({ type: "CONSENT_SET", value }),
      generate,
      cancelGenerate: () => {
        dispatch({ type: "GENERATE_CANCEL" });
        announce("Preview cancelled.");
      },
      dismissGenerate: () => dispatch({ type: "GENERATE_DISMISS" }),
      view: (phase, lookId) => dispatch({ type: "VIEW", phase, lookId }),
      // M1e fidelity: adjustments are stored beside the original, never replacing it
      lookAdjust: (id, blob, report) => dispatch({ type: "LOOK_ADJUST", id, adjustedBlob: blob, report }),
      lookRevert: (id) => dispatch({ type: "LOOK_REVERT", id }),
      lookInspect: (id, notes) => dispatch({ type: "LOOK_INSPECT", id, notes }),
      discardLook: (id) => {
        const key = stateRef.current.looks.find((l) => l.id === id)?.requestKey;
        if (key) discardJobs([key, key + studioKeySuffix(studioStore.getState())]);
        dispatch({ type: "DISCARD_LOOK", id });
        announce("Look removed.");
      },
    }),
    [announce, runProcess, endSession, reloadService, generate, extendIdle],
  );

  // Exit clears first, then goes back where the shopper came from (a same-app path only), else the analyzer.
  const returnTo = entry.returnTo;
  const exit = useCallback(() => {
    endSession(true, "END", null);
    navigate(returnTo || "/analyze", { replace: true });
  }, [endSession, navigate, returnTo]);

  // Page lifecycle: hidden pauses the camera; leaving or a back-forward
  // cache restore clears everything, so old media is never shown again.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") dispatch({ type: "PAUSE" });
    };
    const onPageHide = () => endSession(true, "END", null);
    const onPageShow = (e) => {
      if (e.persisted) endSession(true, "END", null);
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [endSession]);

  const rendering = state.generation?.status === "sending";
  // While a render is in flight Mirror holds its own timer; a hosting kiosk must hold too, or it
  // wipes and hard-reloads mid-render (D2). Only a signal, no data.
  useEffect(() => {
    if (!rendering) return undefined;
    signalActivity();
    const id = setInterval(signalActivity, 5000);
    return () => clearInterval(id);
  }, [rendering]);

  const idle = useIdleTimeout({
    enabled: state.phase !== "start",
    hold: rendering, // waiting on a render isn't idleness
    onExpire: ({ immediate }) => endSession(immediate, "EXPIRE"),
  });
  idleExtendRef.current = idle.extend;

  /* ── Product photo preload (Marketplace → Mirror) ───────────────
   * The product's own photo may become the garment reference, but only through the
   * reducer's rules (nothing pending, no own shirt photo chosen, not One Shot).
   * It never advances a screen and never generates anything. */
  const preload = useProductPreload(entry, state.sessionId);
  const candidate = preload.candidate;
  useEffect(() => {
    if (!candidate || candidate.sessionId !== state.sessionId) return;
    if (state.garment || state.productOffer || state.garmentOptOut || state.pending || state.oneShotMode) return;
    dispatch({ type: "GARMENT_PRELOAD", sessionId: candidate.sessionId, token: candidate.ref.id, ref: candidate.ref, meta: candidate.meta });
  }, [candidate, state.sessionId, state.garment, state.productOffer, state.garmentOptOut, state.pending, state.oneShotMode, state.phase, state.step, state.replacing]);

  // A different product arriving while this one's photo is in use: start clean rather than mix them.
  const visitKey = entryKey(entry);
  const lastVisitKey = useRef(visitKey);
  useEffect(() => {
    if (lastVisitKey.current === visitKey) return;
    lastVisitKey.current = visitKey;
    const cur = stateRef.current;
    if (cur.garmentSource || cur.productOffer) endSession(true, "END", null);
  }, [visitKey, endSession]);

  const productCategory = state.garmentSource?.category || null;
  const productShop = state.garmentSource ? state.garmentSource.shop || state.garmentSource.label || "the store" : null;
  useEffect(() => {
    if (productShop) announce(`Using the product photo from ${productShop} as the shirt. Nothing has been sent.`);
  }, [productShop, announce]);

  // Garment studio is per visit: bound on entry, wiped on End/Expire (new session id) and on leaving (D6).
  useEffect(() => {
    studioStore.bindSession(state.sessionId);
  }, [state.sessionId]);
  useEffect(() => () => studioStore.dispose(), []);
  const autoCategoryRef = useRef(false);
  useEffect(() => {
    if (productCategory) {
      studioStore.setCategory(productCategory);
      autoCategoryRef.current = true;
    } else if (autoCategoryRef.current) {
      autoCategoryRef.current = false;
      studioStore.setCategory(DEFAULT_CATEGORY);
    }
  }, [productCategory, state.sessionId]);

  // Auto models live only while Auto is on; Manual, End, expiry and leaving Mirror free them.
  const modelsWanted = state.autoMode || state.oneShotMode;
  useEffect(() => {
    if (!modelsWanted) releaseAutoEngine();
  }, [modelsWanted]);
  useEffect(() => () => releaseAutoEngine(), []);

  // The frozen One Shot frame lives only for its review: release it when the
  // draft is replaced, committed, cancelled or the session ends.
  const draftRef = useRef(null);
  useEffect(() => {
    const prev = draftRef.current;
    if (prev && prev !== state.oneShotDraft) {
      prev.snapshot.width = 0;
      prev.snapshot.height = 0;
    }
    draftRef.current = state.oneShotDraft;
  }, [state.oneShotDraft]);

  // Move focus to the new heading whenever the screen changes.
  const screenKey = `${state.sessionId}:${state.phase}:${state.step}`;
  const firstScreen = useRef(true);
  useEffect(() => {
    if (firstScreen.current) {
      firstScreen.current = false;
      return;
    }
    headingRef.current?.focus({ preventScroll: true });
  }, [screenKey]);

  // Announce screen changes.
  useEffect(() => {
    if (state.phase === "review") announce("Photo ready to review.");
    if (state.phase === "pair") announce("Both photos are ready. Nothing has been sent.");
    if (state.phase === "start" && state.notice === "expired") {
      announce("Session cleared after 2 minutes without activity.");
    }
    if (state.phase === "start" && state.notice === "ended") announce("Session ended. Photos cleared.");
  }, [state.phase, state.notice, state.sessionId, announce]);

  useEffect(() => {
    if (idle.state === "warning" && idle.seconds === 15) {
      announce("Still there? This session clears in 15 seconds.");
    }
  }, [idle.state, idle.seconds, announce]);

  const screenProps = { state, actions, headingRef };
  let screen;
  if (state.phase === "start") screen = <StartScreen {...screenProps} />;
  else if (state.phase === "capture") screen = <CaptureStage {...screenProps} />;
  else if (state.phase === "review") screen = <ReferenceReview {...screenProps} />;
  else if (state.phase === "result") screen = <LookResult {...screenProps} />;
  else if (state.phase === "compare") screen = <CompareLooks {...screenProps} />;
  else if (state.phase === "oneShotReview") screen = <OneShotReview key={state.oneShotDraft?.sourceId} {...screenProps} />;
  else screen = <PairReview {...screenProps} service={service} />;

  const stepStatus = getStepStatus(state);

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative flex min-h-dvh w-full flex-col bg-surface-950 text-zinc-200 lg:h-dvh lg:min-h-0 lg:overflow-hidden">
        <div className="pointer-events-none fixed inset-0 z-0" aria-hidden="true">
          <div className="absolute -left-40 -top-40 h-[500px] w-[500px] rounded-full bg-primary-600/15 blur-[150px]" />
          <div className="absolute -right-40 top-1/3 h-[400px] w-[400px] rounded-full bg-rose-500/10 blur-[130px]" />
        </div>

        <header className="glass sticky top-0 z-50 w-full border-b border-white/5">
          <div className="mx-auto flex h-14 w-full max-w-[1600px] items-center justify-between gap-3 px-4 sm:px-6">
            <button
              type="button"
              onClick={exit}
              className="flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-zinc-300 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300 motion-reduce:transition-none"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              Exit
              <span className="sr-only">Mirror and clear photos</span>
            </button>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary-400" aria-hidden="true" />
              <h1 className="font-display text-sm font-bold">
                <span className="gradient-text">Styllo</span> <span className="text-white">Mirror</span>
              </h1>
              <span className="rounded-full bg-primary-600/20 px-2 py-0.5 text-[10px] font-bold tracking-wider text-primary-300">
                BETA
              </span>
            </div>
            <StepIndicator status={stepStatus} className="hidden md:flex" />
            <span className="w-14 md:hidden" aria-hidden="true" />
          </div>
        </header>

        <div className="relative z-10 px-4 pt-3 md:hidden">
          <StepIndicator status={stepStatus} className="justify-center" />
        </div>

        <TryOnContext entry={entry} preload={preload} garmentSource={state.garmentSource} onDropProduct={actions.dropProductPhoto} canDropProduct={state.phase !== "pair" && state.phase !== "result" && state.phase !== "compare"} />

        <main className="relative z-10 mx-auto w-full max-w-[1600px] flex-1 px-4 py-4 sm:px-6 lg:min-h-0 lg:py-5">
          <motion.div
            key={screenKey}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.2 }}
            className="h-full min-h-0"
          >
            {screen}
          </motion.div>
        </main>

        <input
          ref={fileInputRef}
          type="file"
          accept={FILE_INPUT_ACCEPT}
          onChange={onFileChange}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
        />

        <p key={announcement.id} className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {announcement.text}
        </p>

        {idle.state === "warning" && (
          <IdleWarning
            seconds={idle.seconds}
            onContinue={idle.extend}
            onEnd={() => endSession(false)}
          />
        )}
      </div>
    </MotionConfig>
  );
}
