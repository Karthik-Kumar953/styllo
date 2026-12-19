import { useLayoutEffect, useRef, useState } from "react";
import { containRect } from "./imageHeaders.js";

/**
 * Sizes its child box to the exact aspect ratio of the media (contain, no
 * cropping), centred in the available space. Children fill the box, so a
 * video, image and framing overlay all line up with the real pixels.
 */
export default function FitBox({ width, height, children, inset = "inset-3 sm:inset-4" }) {
  const outerRef = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const el = outerRef.current;
    if (!el) return undefined;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setSize((prev) => {
        const next = containRect(rect.width, rect.height, width, height);
        return prev.width === next.width && prev.height === next.height ? prev : next;
      });
    };
    update();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [width, height]);

  return (
    <div ref={outerRef} className={`absolute flex items-center justify-center ${inset}`}>
      <div
        className="relative overflow-hidden rounded-xl bg-black"
        style={{ width: size.width, height: size.height }}
      >
        {children}
      </div>
    </div>
  );
}
