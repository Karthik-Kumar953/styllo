import { useState } from "react";
import FitBox from "../FitBox.jsx";
import { useObjectUrl } from "../useObjectUrl.js";

const TAG = "pointer-events-none absolute top-3 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-bold tracking-wide text-white";

/** Draggable before/after reveal. A native range input drives it, so it works with keyboard and screen readers. */
export function BeforeAfterSlider({ look, adjustedBlob }) {
  const [pos, setPos] = useState(50);
  const original = useObjectUrl(look.blob);
  const adjusted = useObjectUrl(adjustedBlob);
  return (
    <div className="absolute inset-0">
      <FitBox width={look.width} height={look.height} inset="inset-3 sm:inset-4 bottom-16 sm:bottom-16">
        {original && <img src={original} alt="Original generated image" className="absolute inset-0 h-full w-full object-contain" />}
        {adjusted && (
          <img
            src={adjusted}
            alt="Adjusted image with face detail restored"
            className="absolute inset-0 h-full w-full object-contain"
            style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
          />
        )}
        <span className={`${TAG} left-3`}>FACE DETAIL RESTORED</span>
        <span className={`${TAG} right-3`}>ORIGINAL</span>
        <span className="pointer-events-none absolute inset-y-0 w-0.5 bg-white/90 shadow" style={{ left: `${pos}%` }} aria-hidden="true">
          <span className="absolute top-1/2 -ml-3 h-6 w-6 -translate-y-1/2 rounded-full border-2 border-white bg-black/60" />
        </span>
      </FitBox>
      <div className="absolute inset-x-4 bottom-3 flex items-center gap-3 sm:inset-x-6">
        <label htmlFor="ba-slider" className="shrink-0 text-xs font-semibold text-zinc-300">
          Compare
        </label>
        <input
          id="ba-slider"
          type="range"
          min={0}
          max={100}
          step={1}
          value={pos}
          onChange={(e) => setPos(Number(e.target.value))}
          aria-valuetext={`Divider at ${pos} of 100. Left of it shows the adjusted image, right shows the original.`}
          className="h-11 w-full cursor-ew-resize accent-primary-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300"
        />
      </div>
    </div>
  );
}

function Side({ look, blob, label, alt }) {
  const url = useObjectUrl(blob);
  return (
    <figure className="relative min-h-0 min-w-0">
      <FitBox width={look.width} height={look.height} inset="inset-0">
        {url && <img src={url} alt={alt} className="absolute inset-0 h-full w-full object-contain" />}
        <span className={`${TAG} left-3`}>{label}</span>
      </FitBox>
    </figure>
  );
}

export function SideBySide({ look, adjustedBlob }) {
  return (
    <div className="absolute inset-0 grid grid-cols-2 gap-2 p-2 sm:gap-3 sm:p-3">
      <Side look={look} blob={look.blob} label="ORIGINAL" alt="Original generated image" />
      <Side look={look} blob={adjustedBlob} label="FACE DETAIL RESTORED" alt="Adjusted image with face detail restored" />
    </div>
  );
}
