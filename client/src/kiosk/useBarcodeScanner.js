import { useCallback, useEffect, useRef, useState } from "react";

const FORMATS = ["qr_code", "code_128", "ean_13", "ean_8", "upc_a", "upc_e", "code_39"];
const SCAN_INTERVAL_MS = 250;
const REPEAT_BLOCK_MS = 2500;

export const isBarcodeDetectorSupported = () => typeof window !== "undefined" && typeof window.BarcodeDetector === "function";

/**
 * Camera scanning with the platform BarcodeDetector. The camera opens ONLY when
 * start() is called from a tap, runs on this screen's own <video>, and is
 * released on stop(), unmount, tab hide or page hide. Frames are decoded in
 * place; nothing is recorded, uploaded or kept.
 * status: idle | starting | scanning | denied | unsupported | error
 */
export function useBarcodeScanner({ onCode }) {
  const supported = isBarcodeDetectorSupported();
  const [status, setStatus] = useState(supported ? "idle" : "unsupported");
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const timerRef = useRef(null);
  const runRef = useRef(0);
  const lastRef = useRef({ code: "", at: 0 });
  const cbRef = useRef(onCode);
  cbRef.current = onCode;

  const stop = useCallback(() => {
    runRef.current += 1; // invalidates any in-flight start/detect loop
    clearTimeout(timerRef.current);
    timerRef.current = null;
    const stream = streamRef.current;
    streamRef.current = null;
    stream?.getTracks().forEach((t) => t.stop());
    const v = videoRef.current;
    if (v) {
      try {
        v.pause();
      } catch {
        /* ignore */
      }
      v.srcObject = null;
    }
    setStatus((s) => (s === "scanning" || s === "starting" ? "idle" : s));
  }, []);

  const start = useCallback(async () => {
    if (!isBarcodeDetectorSupported()) {
      setStatus("unsupported");
      return;
    }
    if (streamRef.current) return;
    const run = ++runRef.current;
    setStatus("starting");
    try {
      let formats = FORMATS;
      try {
        const supportedFormats = await window.BarcodeDetector.getSupportedFormats();
        formats = FORMATS.filter((f) => supportedFormats.includes(f));
      } catch {
        /* older implementations: let the constructor decide */
      }
      const detector = new window.BarcodeDetector(formats.length ? { formats } : undefined);
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      if (run !== runRef.current) {
        stream.getTracks().forEach((t) => t.stop()); // cancelled while the permission prompt was open
        return;
      }
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) {
        stop();
        return;
      }
      video.srcObject = stream;
      video.muted = true;
      video.playsInline = true;
      await video.play();
      setStatus("scanning");

      const loop = async () => {
        if (run !== runRef.current) return;
        try {
          if (video.readyState >= 2) {
            const codes = await detector.detect(video);
            const raw = codes && codes[0] && codes[0].rawValue;
            const now = Date.now();
            if (raw && !(raw === lastRef.current.code && now - lastRef.current.at < REPEAT_BLOCK_MS)) {
              lastRef.current = { code: raw, at: now };
              cbRef.current?.(raw);
            }
          }
        } catch {
          /* a failed frame is not fatal */
        }
        if (run === runRef.current) timerRef.current = setTimeout(loop, SCAN_INTERVAL_MS);
      };
      loop();
    } catch (err) {
      if (run !== runRef.current) return;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setStatus(err?.name === "NotAllowedError" || err?.name === "SecurityError" ? "denied" : "error");
    }
  }, [stop]);

  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === "hidden") stop();
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [stop]);

  return { supported, status, start, stop, videoRef };
}
