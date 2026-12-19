import { useEffect, useState } from "react";

// Anything docked to the bottom edge that the banner must sit above: the AppShell
// mobile tab bar, plus any element opting in with data-bottom-bar (e.g. kiosk footers).
const SELECTOR = 'nav[aria-label="Primary"], footer, [data-bottom-bar]';

/** Height in px of the tallest visible bar docked to the bottom of the viewport (0 if none). */
export function measureBottomInset(doc = document, win = window) {
  let inset = 0;
  for (const el of doc.querySelectorAll(SELECTOR)) {
    const style = win.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") continue;
    if (style.position !== "fixed" && style.position !== "sticky") continue;
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0 || rect.bottom < win.innerHeight - 2 || rect.top >= win.innerHeight) continue;
    inset = Math.max(inset, Math.round(win.innerHeight - rect.top));
  }
  return inset;
}

/** Keeps the measured inset current across route changes, resizes and DOM updates. */
export function useBottomInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      setInset((prev) => {
        const next = measureBottomInset();
        return prev === next ? prev : next;
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    const mo = new MutationObserver(schedule);
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    return () => {
      mo.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return inset;
}
