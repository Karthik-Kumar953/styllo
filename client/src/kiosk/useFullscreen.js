import { useCallback, useEffect, useState } from "react";

/**
 * Fullscreen API wrapper. request() must be called from a tap handler (browsers
 * refuse otherwise); it never throws, and the state follows the real document.
 */
export function useFullscreen() {
  const supported = typeof document !== "undefined" && Boolean(document.documentElement?.requestFullscreen);
  const [active, setActive] = useState(() => typeof document !== "undefined" && Boolean(document.fullscreenElement));

  useEffect(() => {
    const sync = () => setActive(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const request = useCallback(async () => {
    if (!supported || document.fullscreenElement) return;
    try {
      await document.documentElement.requestFullscreen({ navigationUI: "hide" });
    } catch {
      /* refused (no gesture, policy): the kiosk still works windowed */
    }
  }, [supported]);

  const exit = useCallback(async () => {
    if (!document.fullscreenElement) return;
    try {
      await document.exitFullscreen();
    } catch {
      /* ignore */
    }
  }, []);

  return { supported, active, request, exit, toggle: () => (document.fullscreenElement ? exit() : request()) };
}
