import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Owns one camera stream for the component that uses it.
 *
 * - start() only ever runs because of a user action (the caller decides).
 * - Every async step is tagged with an attempt id; stop(), a newer start()
 *   or unmount invalidates it, so a late permission grant can't leak a
 *   stream or overwrite newer state.
 * - stop() stops every track and detaches the <video>.
 * - "live" means frames with real dimensions are playing, so callers
 *   can safely enable capture.
 */

export const CAMERA_CONSTRAINTS = {
  audio: false,
  video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
};

/** "user" = front/selfie camera, "environment" = rear camera. */
export function buildCameraConstraints(facingMode = "user") {
  return {
    audio: false,
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode },
  };
}

const otherFacing = (facing) => (facing === "environment" ? "user" : "environment");

const FIRST_FRAME_TIMEOUT_MS = 8000;

export const CAMERA_ERROR_MESSAGES = {
  insecure: "The camera needs a secure page (https or localhost). You can choose a file instead.",
  unsupported: "This browser can't open a camera here. You can choose a file instead.",
  denied:
    "Camera permission is blocked. Allow the camera from the address bar, then try again, or choose a file.",
  not_found: "No camera was found. Connect one and try again, or choose a file.",
  busy: "The camera is being used by another app or tab. Close it and try again, or choose a file.",
  play_failed: "The camera started but its preview couldn't play. Try again, or choose a file.",
  no_frames: "The camera didn't send a picture. Try again, or choose a file.",
  ended: "The camera disconnected. Reconnect it and try again, or choose a file.",
  unknown: "The camera couldn't start. Try again, or choose a file.",
};

function classifyMediaError(err) {
  switch (err?.name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return "denied";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "not_found";
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return "busy";
    case "OverconstrainedError":
    case "ConstraintNotSatisfiedError":
      return "overconstrained";
    default:
      return "unknown";
  }
}

function waitForFrames(video, timeoutMs) {
  return new Promise((resolve) => {
    const ready = () => video.videoWidth > 0 && video.videoHeight > 0;
    if (ready()) {
      resolve({ width: video.videoWidth, height: video.videoHeight });
      return;
    }
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener("loadedmetadata", check);
      video.removeEventListener("resize", check);
      resolve(value);
    };
    const check = () => {
      if (ready()) finish({ width: video.videoWidth, height: video.videoHeight });
    };
    video.addEventListener("loadedmetadata", check);
    video.addEventListener("resize", check);
    const timer = setTimeout(() => finish(null), timeoutMs);
  });
}

/**
 * Stop every track of a stream and detach it from its <video>. Safe with null
 * arguments. Pure of React so a reset path can be unit-tested with fakes.
 */
export function releaseMediaStream(stream, video) {
  if (stream) {
    for (const track of stream.getTracks()) {
      track.onended = null;
      track.stop();
    }
  }
  if (video) {
    video.pause();
    video.srcObject = null;
  }
}

const IDLE = { status: "idle", error: null, width: 0, height: 0, mirrored: true };

export function useCameraStream({ facingMode: initialFacing = "user" } = {}) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const attemptRef = useRef(0);
  const mountedRef = useRef(false);
  // Last facing mode that actually opened; a failed switch leaves it untouched
  // so "Try camera again" retries the camera that worked.
  const facingRef = useRef(initialFacing);
  const [facingMode, setFacingMode] = useState(initialFacing);
  const [videoInputs, setVideoInputs] = useState(0);
  const [camera, setCamera] = useState(IDLE);

  const release = useCallback(() => {
    const stream = streamRef.current;
    streamRef.current = null;
    releaseMediaStream(stream, videoRef.current);
  }, []);

  const safeSet = useCallback((next) => {
    if (mountedRef.current) setCamera(next);
  }, []);

  const stop = useCallback(() => {
    attemptRef.current += 1;
    release();
    safeSet((prev) => (prev.status === "idle" ? prev : IDLE));
  }, [release, safeSet]);

  const startWith = useCallback(async (facing) => {
    const attempt = ++attemptRef.current;
    const isCurrent = () => attempt === attemptRef.current && mountedRef.current;
    const fail = (code) => {
      if (!isCurrent()) return;
      attemptRef.current += 1;
      release();
      safeSet({ ...IDLE, status: "error", error: code });
    };

    release();
    if (typeof window !== "undefined" && window.isSecureContext === false) return fail("insecure");
    if (!navigator.mediaDevices?.getUserMedia) return fail("unsupported");

    safeSet({ ...IDLE, status: "requesting" });

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(buildCameraConstraints(facing));
    } catch (err) {
      const code = classifyMediaError(err);
      if (code !== "overconstrained" || !isCurrent()) return fail(code);
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      } catch (retryErr) {
        return fail(classifyMediaError(retryErr));
      }
    }

    // Permission may have been granted after the user left or pressed stop.
    if (!isCurrent()) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    streamRef.current = stream;
    facingRef.current = facing;
    setFacingMode(facing);

    const [track] = stream.getVideoTracks();
    if (!track) return fail("no_frames");
    track.onended = () => fail("ended");
    const actualFacing = track.getSettings?.().facingMode || facing;
    const mirrored = actualFacing !== "environment";

    const video = videoRef.current;
    if (!video) return fail("play_failed");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    try {
      await video.play();
    } catch {
      return fail("play_failed");
    }
    if (!isCurrent()) return;

    const dims = await waitForFrames(video, FIRST_FRAME_TIMEOUT_MS);
    if (!isCurrent()) return;
    if (!dims) return fail("no_frames");
    safeSet({ status: "live", error: null, width: dims.width, height: dims.height, mirrored });
  }, [release, safeSet]);

  const start = useCallback(() => startWith(facingRef.current), [startWith]);

  // Stops the current tracks, then opens the other camera. Same single-stream
  // ownership and attempt-id guards as start(): never two streams at once.
  const switchCamera = useCallback(() => startWith(otherFacing(facingRef.current)), [startWith]);

  // Count cameras once permission exists (labels/devices are hidden before that).
  useEffect(() => {
    if (camera.status !== "live") return undefined;
    const devices = navigator.mediaDevices;
    if (!devices?.enumerateDevices) return undefined;
    let cancelled = false;
    const count = () => {
      devices
        .enumerateDevices()
        .then((list) => {
          if (!cancelled) setVideoInputs(list.filter((d) => d.kind === "videoinput").length);
        })
        .catch(() => {});
    };
    count();
    devices.addEventListener?.("devicechange", count);
    return () => {
      cancelled = true;
      devices.removeEventListener?.("devicechange", count);
    };
  }, [camera.status]);

  // Keep dimensions in sync if the camera changes resolution mid-stream.
  useEffect(() => {
    if (camera.status !== "live") return undefined;
    const video = videoRef.current;
    if (!video) return undefined;
    const onResize = () => {
      if (video.videoWidth && video.videoHeight) {
        setCamera((prev) =>
          prev.status === "live" &&
          (prev.width !== video.videoWidth || prev.height !== video.videoHeight)
            ? { ...prev, width: video.videoWidth, height: video.videoHeight }
            : prev,
        );
      }
    };
    video.addEventListener("resize", onResize);
    return () => video.removeEventListener("resize", onResize);
  }, [camera.status]);

  // Unmount (including React Strict Mode's simulated unmount) always releases.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      attemptRef.current += 1;
      release();
    };
  }, [release]);

  return {
    videoRef,
    ...camera,
    facingMode,
    canSwitch: videoInputs > 1,
    start,
    stop,
    switchCamera,
  };
}
