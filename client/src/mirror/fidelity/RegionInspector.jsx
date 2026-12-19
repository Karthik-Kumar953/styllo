import { useRef, useState } from "react";
import { Check, CircleHelp, X, ZoomIn, ZoomOut } from "lucide-react";
import { MirrorButton } from "../ui.jsx";
import { useObjectUrl } from "../useObjectUrl.js";

const VERDICTS = [
  { key: "matches", label: "Matches", icon: Check },
  { key: "differs", label: "Differs", icon: X },
  { key: "unsure", label: "Unsure", icon: CircleHelp },
];

function Pane({ label, url, zoom, paneRef, onScroll }) {
  const drag = useRef(null);
  const onDown = (e) => {
    if (e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e) => {
    if (!drag.current) return;
    e.currentTarget.scrollLeft = drag.current.left - (e.clientX - drag.current.x);
    e.currentTarget.scrollTop = drag.current.top - (e.clientY - drag.current.y);
  };
  return (
    <figure className="flex min-h-0 min-w-0 flex-1 flex-col gap-1.5">
      <figcaption className="text-center text-xs font-semibold uppercase tracking-wide text-zinc-400">{label}</figcaption>
      <div
        ref={paneRef}
        tabIndex={0}
        role="group"
        aria-label={`${label}, zoom ${zoom} times. Scroll or use arrow keys to move around.`}
        onScroll={onScroll}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        className={`min-h-0 flex-1 overflow-auto rounded-xl border border-white/10 bg-black ${zoom > 1 ? "cursor-grab active:cursor-grabbing" : ""} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300`}
      >
        {url ? (
          <img src={url} alt="" draggable={false} className="block select-none" style={{ width: `${zoom * 100}%`, maxWidth: "none", imageRendering: zoom >= 3 ? "pixelated" : "auto" }} />
        ) : (
          <p className="p-4 text-sm text-zinc-500">Run the fidelity check to see this region.</p>
        )}
      </div>
    </figure>
  );
}

/**
 * Side-by-side zoomable crops of the shirt photo and the generated shirt, for
 * checking logos and embroidery by eye. The shopper's verdict is their own.
 */
export default function RegionInspector({ crops, verdict, onVerdict }) {
  const [zoom, setZoom] = useState(1);
  const garmentUrl = useObjectUrl(crops?.garment);
  const generatedUrl = useObjectUrl(crops?.generated);
  const a = useRef(null);
  const b = useRef(null);
  const syncing = useRef(false);
  const sync = (from, to) => () => {
    if (syncing.current || !from.current || !to.current) return;
    syncing.current = true;
    const f = from.current;
    const t = to.current;
    t.scrollLeft = (f.scrollLeft / Math.max(1, f.scrollWidth - f.clientWidth)) * (t.scrollWidth - t.clientWidth);
    t.scrollTop = (f.scrollTop / Math.max(1, f.scrollHeight - f.clientHeight)) * (t.scrollHeight - t.clientHeight);
    requestAnimationFrame(() => (syncing.current = false));
  };
  const step = (d) => setZoom((z) => Math.min(6, Math.max(1, Math.round((z + d) * 2) / 2)));

  return (
    <div className="absolute inset-0 flex flex-col gap-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <MirrorButton variant="ghost" icon={ZoomOut} className="!min-h-9 !px-2.5" onClick={() => step(-1)} disabled={zoom <= 1} aria-label="Zoom out" />
        <input
          type="range"
          min={1}
          max={6}
          step={0.5}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          aria-label="Zoom"
          aria-valuetext={`${zoom} times`}
          className="h-9 w-32 accent-primary-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300"
        />
        <MirrorButton variant="ghost" icon={ZoomIn} className="!min-h-9 !px-2.5" onClick={() => step(1)} disabled={zoom >= 6} aria-label="Zoom in" />
        <span className="text-xs text-zinc-400">{zoom}×</span>
        <div role="group" aria-label="Your verdict on this region" className="ml-auto flex flex-wrap gap-1.5">
          {VERDICTS.map(({ key, label, icon }) => (
            <MirrorButton
              key={key}
              variant={verdict === key ? "primary" : "secondary"}
              icon={icon}
              aria-pressed={verdict === key}
              className="!min-h-9 !px-3 !py-1.5"
              onClick={() => onVerdict(key)}
            >
              {label}
            </MirrorButton>
          ))}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 gap-3">
        <Pane label="Your shirt photo" url={garmentUrl} zoom={zoom} paneRef={a} onScroll={sync(a, b)} />
        <Pane label="Generated shirt" url={generatedUrl} zoom={zoom} paneRef={b} onScroll={sync(b, a)} />
      </div>
      <p className="text-xs text-zinc-500">Look for logos, embroidery and print details. Your verdict is saved on this look only, in this tab.</p>
    </div>
  );
}
