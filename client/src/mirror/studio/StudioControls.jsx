import { useId, useState } from "react";
import { AlertCircle, FlaskConical, ImagePlus, Info, Loader2, X } from "lucide-react";
import { FILE_INPUT_ACCEPT, createReferenceId, normalizeImageFile, toMirrorError } from "../imageUtils.js";
import { useObjectUrl } from "../useObjectUrl.js";
import { Notice } from "../ui.jsx";
import { CATEGORIES, OCCASIONS, extraRoles, getCategory, validateStudio } from "./categories.js";
import { studioStore } from "./studioStore.js";
import { useCapabilities, useStudio } from "./useStudio.js";

const FIELD =
  "min-h-11 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-zinc-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300 [&>option]:bg-zinc-900";

function SupportBadge({ support }) {
  const supported = support === "supported";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
        supported ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/15 text-amber-300"
      }`}
    >
      {!supported && <FlaskConical className="h-3 w-3" aria-hidden="true" />}
      {supported ? "Supported" : "Experimental"}
    </span>
  );
}

function ExtraSlot({ slot }) {
  const inputId = useId();
  const studio = useStudio();
  const photo = studio.extras[slot.role];
  const url = useObjectUrl(photo?.blob);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow choosing the same file again
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const out = await normalizeImageFile(file);
      studioStore.setExtra(slot.role, { id: createReferenceId(), blob: out.blob, width: out.width, height: out.height });
    } catch (err) {
      setError(toMirrorError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-2.5">
      <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-900">
        {url ? (
          <img src={url} alt={`${slot.label} photo`} className="h-full w-full object-cover" />
        ) : busy ? (
          <Loader2 className="h-5 w-5 text-zinc-400 motion-safe:animate-spin" aria-hidden="true" />
        ) : (
          <ImagePlus className="h-5 w-5 text-zinc-500" aria-hidden="true" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <label htmlFor={inputId} className="block text-sm font-medium text-zinc-200">
          {slot.label}
          {slot.required && <span className="text-rose-300"> *</span>}
        </label>
        <input
          id={inputId}
          type="file"
          accept={FILE_INPUT_ACCEPT}
          onChange={onFile}
          disabled={busy}
          className="mt-1 block w-full text-xs text-zinc-400 file:mr-2 file:min-h-8 file:cursor-pointer file:rounded-lg file:border-0 file:bg-white/10 file:px-3 file:text-xs file:font-semibold file:text-zinc-200"
        />
        {error && (
          <p role="alert" className="mt-1 text-xs text-red-300">
            {error}
          </p>
        )}
      </div>
      {photo && (
        <button
          type="button"
          onClick={() => studioStore.removeExtra(slot.role)}
          className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-lg text-zinc-400 hover:text-white focus-visible:outline-2 focus-visible:outline-primary-300"
          aria-label={`Remove ${slot.label.toLowerCase()} photo`}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/**
 * Garment type, extra photo slots, colour / text inputs and occasion preset.
 * With Shirt selected (the default) only the one-line selector shows.
 */
export default function StudioControls({ providerName }) {
  const studio = useStudio();
  const caps = useCapabilities();
  const selectId = useId();
  const colorId = useId();
  const descId = useId();
  const occasionId = useId();
  const dropId = useId();
  const def = getCategory(studio.category);
  const slots = extraRoles(studio.category);
  const check = validateStudio(studio);
  const providerOk = caps.byId[studio.category]?.providerSupported !== false;
  const isDefault = studio.category === "shirt";
  const optionLabel = (c) => {
    const unavailable = caps.byId[c.id]?.providerSupported === false;
    return `${c.label}${c.support === "experimental" ? " (experimental)" : ""}${unavailable ? " – not available with this provider" : ""}`;
  };

  return (
    <div className="flex flex-col gap-3">
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label htmlFor={selectId} className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Garment type
          </label>
          <SupportBadge support={def.support} />
        </div>
        <select
          id={selectId}
          value={studio.category}
          onChange={(e) => studioStore.setCategory(e.target.value)}
          className={FIELD}
        >
          {CATEGORIES.map((c) => (
            <option key={c.id} value={c.id} disabled={caps.byId[c.id]?.providerSupported === false && c.id !== studio.category}>
              {optionLabel(c)}
            </option>
          ))}
        </select>
      </div>

      {!providerOk && (
        <Notice tone="warning" icon={AlertCircle} role="status">
          {providerName || "The current provider"} can't create this kind of preview. Choose another garment type.
        </Notice>
      )}

      {!isDefault && def.support === "experimental" && (
        <Notice icon={FlaskConical}>
          Experimental: results can be inaccurate, especially for patterns, borders and layered garments. Check them
          against your photos.
        </Notice>
      )}

      {studio.category === "text_to_wear" && (
        <>
          <Notice tone="warning" icon={Info}>
            Concept only, not a real product. The AI invents an outfit from your words. It can't be bought, sized or
            matched to any shop's stock.
          </Notice>
          <div>
            <label htmlFor={descId} className="mb-1 block text-sm font-medium text-zinc-200">
              Describe the outfit
            </label>
            <textarea
              id={descId}
              rows={3}
              maxLength={300}
              value={studio.options.description}
              onChange={(e) => studioStore.setOption("description", e.target.value)}
              className={`${FIELD} resize-none`}
              placeholder="A navy linen blazer over a white tee"
            />
          </div>
        </>
      )}

      {studio.category === "color_variation" && (
        <>
          <Notice icon={Info}>
            Concept, not a real product. This shows how the same garment might look in another colour. It may not exist
            in that colour.
          </Notice>
          <div>
            <label htmlFor={colorId} className="mb-1 block text-sm font-medium text-zinc-200">
              Target colour
            </label>
            <input
              id={colorId}
              type="text"
              maxLength={40}
              value={studio.options.targetColor}
              onChange={(e) => studioStore.setOption("targetColor", e.target.value)}
              className={FIELD}
              placeholder="Deep green, or #2f6f4f"
            />
          </div>
        </>
      )}

      {slots.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-zinc-500">
            The garment photo you already confirmed is the {def.roles[0].label.toLowerCase()}. Add the other photos
            here.
          </p>
          {slots.map((slot) => (
            <ExtraSlot key={slot.role} slot={slot} />
          ))}
        </div>
      )}

      {check.needsDrop && (
        <div>
          <label htmlFor={dropId} className="mb-1 block text-sm font-medium text-zinc-200">
            Too many photos: leave one out
          </label>
          <select
            id={dropId}
            value={studio.options.dropReference}
            onChange={(e) => studioStore.setOption("dropReference", e.target.value)}
            className={FIELD}
          >
            <option value="">Choose a photo to leave out…</option>
            {check.dropChoices.map((role) => (
              <option key={role} value={role}>
                {def.roles.find((x) => x.role === role)?.label.replace(" (optional)", "") || role}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-zinc-500">The provider takes at most 4 images, including your photo.</p>
        </div>
      )}

      {!isDefault && (
        <div>
          <label htmlFor={occasionId} className="mb-1 block text-sm font-medium text-zinc-200">
            Occasion (optional)
          </label>
          <select
            id={occasionId}
            value={studio.options.occasion}
            onChange={(e) => studioStore.setOption("occasion", e.target.value)}
            className={FIELD}
          >
            <option value="">No preset</option>
            {OCCASIONS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {!check.ready && !isDefault && (
        <ul className="list-disc pl-5 text-xs text-amber-200/90" aria-live="polite">
          {check.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
