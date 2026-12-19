import { useCallback, useEffect, useRef, useState } from "react";
import { autoReducer, createAutoState, evaluateGarment, evaluatePerson, stabilityProgress } from "./decision.js";
import { garmentGuide, sourceToDisplay } from "./frameGeometry.js";
import { loadGarment, loadPose } from "./autoEngine.js";
import { captureFrameCrop, captureFrameSource, freezeFrame } from "../imageUtils.js";
import { selectPair } from "../oneShot/selectPair.js";
import { deriveCrops } from "../oneShot/deriveCrops.js";

const RATE_MS = { person: 200, garment: 300, oneShot: 300 }; // ≈5 pose checks/s, ≈3 shirt checks/s when the device keeps up

/** One Shot preview: both subjects judged on the same grabbed frame. */
function evaluateOneShot(poses, detections, w, h, mirrored, youSide) {
  const decision = selectPair({ poses, boxes: detections, width: w, height: h });
  const crops = decision.status === "accept" ? deriveCrops(decision, w, h) : null;
  if (decision.status === "accept" && crops.status === "accept") {
    const seen = (q) => (q?.visibility ?? 0) >= 0.5;
    const p = poses.find((q) => seen(q[0]) && seen(q[11]) && seen(q[12]));
    return {
      ok: true,
      code: "ready",
      hint: "Hold still, both of you.",
      signature: { points: [p[0], p[11], p[12]].map(({ x, y }) => ({ x, y })), scale: Math.abs(p[11].x - p[12].x), box: decision.garment },
      analysis: { decision, crops, observations: { poses, boxes: detections } },
      crops,
    };
  }
  let hint = crops?.hint ?? decision.hint;
  // Mirror-aware positioning: the preview is a mirror, so screen left is the shopper's left.
  if (decision.regions) {
    const cx = decision.regions.centerX / w;
    const shown = mirrored ? 1 - cx : cx;
    if (youSide === "left" && shown > 0.5) hint = "Step slightly left so the shirt fits beside you.";
    if (youSide === "right" && shown < 0.5) hint = "Step slightly right so the shirt fits beside you.";
  }
  return { ok: false, code: crops?.code ?? decision.code, hint, guideEmpty: false };
}
const LONG_LOAD_MS = 8000;
const MAX_ERRORS = 3;
const ACTIVE = new Set(["searching", "stabilizing", "countdown"]);

const onePose = (poses) => {
  const present = (poses || []).filter((p) => (p[11]?.visibility ?? 0) >= 0.4 && (p[12]?.visibility ?? 0) >= 0.4);
  return present.length === 1 ? present[0] : null;
};

/**
 * Optional hands-free controller layered on the existing camera (it never
 * opens its own stream). Runs one inference at a time on a grabbed frame,
 * feeds the pure decision machine, and on a fire captures from that same
 * frame through `onFire(producer)`, which uses Mirror's normal photo path.
 */
export function useAutoCapture({ enabled, stage, videoRef, live, mirrored, guideSide, youSide = "left", blocked, onFire, announce }) {
  const machineRef = useRef(createAutoState(stage));
  const [auto, setAuto] = useState(machineRef.current);
  const [view, setView] = useState({ box: null, frame: null, now: 0 });
  const detectorsRef = useRef({ pose: null, garment: null });
  const attemptRef = useRef(0);
  const frameRef = useRef(null);
  const loadStartedRef = useRef(0);
  const [longLoad, setLongLoad] = useState(false);

  const apply = useCallback((event) => {
    const next = autoReducer(machineRef.current, event);
    if (next !== machineRef.current) {
      machineRef.current = next;
      setAuto(next);
    }
    return next;
  }, []);

  // Opt-in loads the models (dynamic import); opting out stops everything.
  useEffect(() => {
    if (!enabled) {
      apply({ type: "DISABLE" });
      setView({ box: null, frame: null, now: 0 });
      return undefined;
    }
    let cancelled = false;
    apply({ type: "ENABLE", stage });
    loadStartedRef.current = performance.now();
    setLongLoad(false);
    const slow = setTimeout(() => !cancelled && setLongLoad(true), LONG_LOAD_MS);
    Promise.all([loadPose(), stage === "person" ? Promise.resolve(null) : loadGarment()]).then(
      ([pose, garment]) => {
        if (cancelled) return;
        detectorsRef.current = { pose, garment };
        apply({ type: "READY" });
      },
      (err) => {
        if (cancelled) return;
        apply({ type: "UNAVAILABLE", reason: err?.message || "Auto capture isn't available here." });
      },
    );
    return () => {
      cancelled = true;
      clearTimeout(slow);
      attemptRef.current += 1;
    };
  }, [enabled, stage, apply]);

  // Camera lost (tab hidden, unplugged, file chosen): drop progress, keep any explicit pause.
  useEffect(() => {
    if (!live && enabled && machineRef.current.status !== "paused") apply({ type: "RESET", stage });
  }, [live, enabled, stage, apply]);

  // If the photo couldn't be prepared, start looking again (fresh baseline).
  useEffect(() => {
    if (enabled && !blocked && machineRef.current.status === "captured") apply({ type: "RESET", stage });
  }, [blocked, enabled, stage, apply]);

  const running = enabled && live && !blocked && ACTIVE.has(auto.status);

  // Single inference lane: the next frame is scheduled only when the last one finished.
  useEffect(() => {
    if (!running) return undefined;
    const attempt = ++attemptRef.current;
    let timer = null;
    let errors = 0;
    const current = () => attempt === attemptRef.current;

    const tick = async () => {
      if (!current()) return;
      const startedAt = performance.now();
      const video = videoRef.current;
      const { pose, garment } = detectorsRef.current;
      try {
        if (video && video.videoWidth && video.readyState >= 2 && !document.hidden && pose && (stage === "person" || garment)) {
          const w = video.videoWidth;
          const h = video.videoHeight;
          const canvas = (frameRef.current ??= document.createElement("canvas"));
          if (canvas.width !== w) canvas.width = w;
          if (canvas.height !== h) canvas.height = h;
          canvas.getContext("2d").drawImage(video, 0, 0, w, h);
          const t = performance.now();
          const poses = pose.detect(canvas, t);
          if (poses === null) {
            // A still is being analysed on the shared model: skip, never count as a sample.
            if (current()) timer = setTimeout(tick, RATE_MS[stage]);
            return;
          }

          let result;
          if (stage === "person") {
            result = evaluatePerson(poses);
          } else if (stage === "oneShot") {
            const detections = await garment.detect(canvas, w, h);
            if (!current()) return;
            result = evaluateOneShot(poses, detections, w, h, mirrored, youSide);
            setView((v) => ({
              ...v,
              frame: { w, h },
              box: null,
              crops: result.crops
                ? { person: sourceToDisplay(result.crops.person, w, mirrored), garment: sourceToDisplay(result.crops.garment, w, mirrored) }
                : null,
            }));
          } else {
            const detections = await garment.detect(canvas, w, h);
            if (!current()) return; // retake, file, exit or timeout happened meanwhile
            const guide = garmentGuide(guideSide, w, h, mirrored).source;
            result = evaluateGarment({ detections, pose: onePose(poses), frame: { w, h }, guide });
            setView((v) => ({ ...v, box: result.box ? sourceToDisplay(result.box, w, mirrored) : null, frame: { w, h } }));
          }

          const before = machineRef.current;
          const next = apply({ type: "SAMPLE", t, result });
          errors = 0;
          if (next.status === "captured" && before.status !== "captured" && next.firedAt === t) {
            if (stage === "oneShot") {
              // Freeze exactly this frame (the one both detectors just passed) for review.
              onFire({ snapshot: freezeFrame(canvas, w, h), width: w, height: h, analysis: result.analysis });
              return;
            }
            // Capture exactly once, from the frame the final check just passed on.
            const producer =
              stage === "person" ? () => captureFrameSource(canvas, w, h) : () => captureFrameCrop(canvas, result.crop);
            onFire(producer);
            return;
          }
        }
      } catch (err) {
        errors += 1;
        if (errors >= MAX_ERRORS) {
          apply({ type: "UNAVAILABLE", reason: "Auto capture stopped after repeated errors. Manual capture still works." });
          return;
        }
      }
      if (current()) timer = setTimeout(tick, Math.max(0, RATE_MS[stage] - (performance.now() - startedAt)));
    };
    timer = setTimeout(tick, 0);
    return () => {
      attemptRef.current += 1;
      clearTimeout(timer);
    };
  }, [running, stage, guideSide, youSide, mirrored, videoRef, apply, onFire]);

  // One clock for staleness checks and the visible countdown / progress ring.
  const ticking = auto.status === "stabilizing" || auto.status === "countdown";
  useEffect(() => {
    if (!ticking || !enabled) return undefined;
    const id = setInterval(() => {
      const now = performance.now();
      apply({ type: "TICK", t: now });
      setView((v) => ({ ...v, now }));
    }, 200);
    return () => clearInterval(id);
  }, [ticking, enabled, apply]);

  // Escape disarms until an explicit Resume.
  useEffect(() => {
    if (!enabled) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape" && ACTIVE.has(machineRef.current.status)) {
        apply({ type: "PAUSE" });
        announce?.("Auto paused. Press Resume to continue.");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, apply, announce]);

  // Sparse announcements: status changes only.
  const lastAnnounced = useRef(null);
  useEffect(() => {
    if (!enabled || auto.status === lastAnnounced.current) return;
    lastAnnounced.current = auto.status;
    if (auto.status === "countdown") announce?.("Capturing in 3 seconds. Press Escape to cancel.");
    else if (auto.status === "unavailable") announce?.(auto.reason);
    else if (auto.status === "searching" && auto.code === "armed") announce?.("Now hold up one shirt inside the guide.");
  }, [auto.status, auto.code, auto.reason, enabled, announce]);

  const pause = useCallback(() => apply({ type: "PAUSE" }), [apply]);
  const resume = useCallback(() => apply({ type: "RESUME", stage }), [apply, stage]);

  const now = view.now || performance.now();
  return {
    ...auto,
    longLoad: auto.status === "loading" && longLoad,
    countdownLeft: auto.status === "countdown" ? Math.max(1, Math.ceil((auto.countdownEndsAt - now) / 1000)) : null,
    progress: auto.status === "countdown" ? 1 - Math.max(0, auto.countdownEndsAt - now) / 3000 : stabilityProgress(auto, now),
    candidate: view.box,
    oneShotCrops: view.crops ?? null,
    pause,
    resume,
  };
}
