import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Camera, ImagePlus, Loader2, Sparkles } from "lucide-react";
import { Badge, Button, FormField, PageHeader, SelectInput, TextArea, TextInput, SuggestedBadge } from "../platform/ui/index.jsx";
import { Notice, PanelCard } from "../mirror/ui.jsx";
import { wardrobeApi } from "./api.js";
import { BASE, CATEGORIES, OCCASIONS, PATTERNS, SEASONS, label } from "./constants.js";
import { Chip, FOCUS, Swatch } from "./common.jsx";
import { prepareWardrobePhoto } from "./photo.js";
import { suggestPattern } from "./patternHeuristic.js";
import { suggestCategory } from "./classify.js";
import { dominantHex } from "./colorTools.js";
import { buildItemPayload, emptyForm, formFromItem, toggleIn, validateForm } from "./wardrobeMath.js";

/**
 * Create or edit an item. With a photo: colour is read on-device (CIELAB
 * k-means), the pattern is a rough guess, and the category comes from the
 * on-device Fashionpedia detector when it is confident. Everything automatic
 * is labelled "Suggested" and stays editable; nothing is saved until you save.
 */
export default function ItemForm({ item = null, onSaved, onCancel }) {
  const navigate = useNavigate();
  const camRef = useRef(null);
  const fileRef = useRef(null);
  const [form, setForm] = useState(() => (item ? formFromItem(item) : emptyForm()));
  const [photo, setPhoto] = useState(null); // { image, thumb, previewUrl }
  const [photoError, setPhotoError] = useState(null);
  const [status, setStatus] = useState(null); // detection progress text
  const [processing, setProcessing] = useState(false);
  const [suggested, setSuggested] = useState({ category: false, colors: false, pattern: false });
  const [notes, setNotes] = useState([]);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [dups, setDups] = useState(null);

  useEffect(
    () => () => {
      if (photo?.previewUrl) URL.revokeObjectURL(photo.previewUrl);
    },
    [photo],
  );
  useEffect(
    () => () => {
      // Free the detector worker/model when leaving the form.
      import("../mirror/auto/autoEngine.js").then((m) => m.releaseAutoEngine()).catch(() => {});
    },
    [],
  );

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const subtypes = form.category ? CATEGORIES[form.category].subtypes : [];

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setPhotoError(null);
    setProcessing(true);
    setNotes([]);
    setStatus("Preparing the photo…");
    try {
      const out = await prepareWardrobePhoto(file);
      setPhoto({ image: out.image, thumb: out.thumb, previewUrl: URL.createObjectURL(await new Promise((r) => out.canvas.toBlob(r, "image/jpeg", 0.8))) });
      const next = {};
      const sug = { category: false, colors: false, pattern: false };
      const msgs = [];

      // 1) category from the on-device detector (only when confident)
      let box = null;
      setStatus("Looking for the garment type on your device…");
      try {
        const { loadGarment } = await import("../mirror/auto/autoEngine.js");
        const detector = await loadGarment();
        const boxes = await detector.detect(out.canvas, out.width, out.height);
        const cat = suggestCategory(boxes, out.width, out.height);
        if (cat) {
          next.category = cat.category;
          next.subtype = cat.subtype;
          next.categorySource = "suggested";
          sug.category = true;
          box = cat.box;
          msgs.push(cat.reason);
        } else {
          msgs.push("The detector wasn't sure what this is, so please choose the category yourself.");
        }
      } catch {
        msgs.push("Automatic type detection isn't available here (the model may not be installed). Please choose the category yourself.");
      }

      // 2) dominant colour (restricted to the garment box when we have one)
      const scale = out.sample.w / out.width;
      const dom = dominantHex(out.sample.rgba, out.sample.w, out.sample.h, { box: box && { x: box.x * scale, y: box.y * scale, w: box.w * scale, h: box.h * scale } });
      if (dom) {
        next.colors = [dom.hex];
        sug.colors = true;
      }

      // 3) pattern guess
      const pat = suggestPattern(out.sample.rgba, out.sample.w, out.sample.h);
      if (pat) {
        next.pattern = pat.pattern;
        next.patternSource = "suggested";
        sug.pattern = true;
        msgs.push(`Pattern: ${pat.reason} (${pat.confidence} confidence guess).`);
      }
      setForm((f) => ({ ...f, ...next }));
      setSuggested(sug);
      setNotes(msgs);
    } catch (err) {
      setPhoto(null);
      setPhotoError(err.message);
    } finally {
      setProcessing(false);
      setStatus(null);
    }
  }

  async function submit(e) {
    e.preventDefault();
    const errs = validateForm(form);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    setSaveError(null);
    try {
      const body = buildItemPayload(form, photo);
      const saved = item ? await wardrobeApi.updateItem(item.id, body) : await wardrobeApi.createItem(body);
      if (item) onSaved?.(saved);
      else if (saved.possibleDuplicates?.length) setDups({ id: saved.id, pairs: saved.possibleDuplicates });
      else navigate(`${BASE}/items/${saved.id}`);
    } catch (err) {
      setSaveError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (dups) {
    return (
      <PanelCard eyebrow="Saved" title="Possible duplicate">
        <Notice tone="warning" role="status">
          <ul className="flex flex-col gap-2">
            {dups.pairs.map((p) => (
              <li key={p.key}>
                You may already own something like this: <strong>{p.a.name}</strong> and <strong>{p.b.name}</strong>. {p.reasons.join("; ")}.
              </li>
            ))}
          </ul>
        </Notice>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => navigate(`${BASE}/items/${dups.id}`)}>
            Keep it
          </Button>
          <Button onClick={() => navigate(`${BASE}/insights`)}>Review in Insights</Button>
        </div>
      </PanelCard>
    );
  }

  const previewSrc = photo?.previewUrl || item?.thumb;

  return (
    <div className="flex flex-col gap-5">
      {!item && <PageHeader eyebrow="Digital wardrobe" title="Add an item" description="Take or choose a photo; Styllo suggests the colour (and sometimes the type). You decide what gets saved." />}
      <form onSubmit={submit} noValidate className="grid gap-5 lg:grid-cols-[minmax(0,320px)_1fr]">
        <div className="flex flex-col gap-3">
          <div className="glass flex aspect-[4/5] items-center justify-center overflow-hidden rounded-2xl">
            {previewSrc ? <img src={previewSrc} alt="Preview of the garment" className="h-full w-full object-cover" /> : <p className="px-6 text-center text-sm text-zinc-500">No photo yet. A photo is optional.</p>}
          </div>
          <input ref={camRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} onChange={onFile} aria-label="Take a photo" />
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} onChange={onFile} aria-label="Choose a photo" />
          <div className="flex gap-2">
            <Button className="flex-1" icon={Camera} onClick={() => camRef.current?.click()} disabled={processing}>
              Take photo
            </Button>
            <Button className="flex-1" icon={ImagePlus} onClick={() => fileRef.current?.click()} disabled={processing}>
              Choose photo
            </Button>
          </div>
          <div aria-live="polite">
            {processing && (
              <p className="flex items-center gap-2 text-xs text-zinc-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                {status}
              </p>
            )}
            {photoError && <Notice tone="error" role="alert">{photoError}</Notice>}
          </div>
          {notes.length > 0 && (
            <Notice tone="info" icon={Sparkles}>
              <ul className="flex flex-col gap-1">
                {notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </Notice>
          )}
          <p className="text-xs text-zinc-500">The photo is resized to at most 800 px and re-encoded on your device, which removes location and camera data.</p>
        </div>

        <div className="flex flex-col gap-4">
          <div className="glass grid gap-4 rounded-2xl p-5 sm:grid-cols-2">
            <FormField label="Name" hint="Optional. We'll name it from its colour and type." className="sm:col-span-2">
              <TextInput value={form.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} />
            </FormField>
            <FormField label="Category" required error={errors.category} suggested={suggested.category && form.categorySource === "suggested"}>
              <SelectInput value={form.category} onChange={(e) => set({ category: e.target.value, subtype: "", categorySource: "user" })}>
                <option value="">Choose…</option>
                {Object.entries(CATEGORIES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </SelectInput>
            </FormField>
            <FormField label="Type">
              <SelectInput value={form.subtype} disabled={!form.category} onChange={(e) => set({ subtype: e.target.value, categorySource: "user" })}>
                <option value="">Not specified</option>
                {subtypes.map((s) => (
                  <option key={s} value={s}>
                    {label(s)}
                  </option>
                ))}
              </SelectInput>
            </FormField>

            <fieldset className="sm:col-span-2">
              <legend className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-zinc-300">
                Colours {suggested.colors && <SuggestedBadge />}
              </legend>
              <div className="flex flex-wrap items-center gap-3">
                {form.colors.map((hex, i) => (
                  <label key={i} className="flex items-center gap-2 text-xs text-zinc-400">
                    <input
                      type="color"
                      value={hex}
                      onChange={(e) => {
                        setSuggested((s) => ({ ...s, colors: false }));
                        set({ colors: form.colors.map((c, j) => (j === i ? e.target.value : c)) });
                      }}
                      aria-label={i === 0 ? "Main colour" : `Colour ${i + 1}`}
                      className={`h-11 w-14 cursor-pointer rounded-lg border border-white/10 bg-transparent ${FOCUS}`}
                    />
                    {i === 0 ? "Main" : `#${i + 1}`}
                    <button type="button" onClick={() => set({ colors: form.colors.filter((_, j) => j !== i) })} className={`min-h-11 cursor-pointer px-2 text-zinc-500 hover:text-white ${FOCUS}`} aria-label={`Remove colour ${i + 1}`}>
                      ×
                    </button>
                  </label>
                ))}
                {form.colors.length < 3 && (
                  <Button variant="ghost" onClick={() => set({ colors: [...form.colors, form.colors[0] || "#808080"] })}>
                    Add a colour
                  </Button>
                )}
              </div>
              {errors.colors && <p role="alert" className="mt-1 text-xs text-red-300">{errors.colors}</p>}
            </fieldset>

            <FormField label="Pattern" hint="Only what you confirm is saved as yours." suggested={suggested.pattern && form.patternSource === "suggested"}>
              <SelectInput value={form.pattern} onChange={(e) => { set({ pattern: e.target.value, patternSource: e.target.value === "unknown" ? "unknown" : "user" }); }}>
                {PATTERNS.map((p) => (
                  <option key={p} value={p}>
                    {label(p)}
                  </option>
                ))}
              </SelectInput>
            </FormField>
            <FormField label="Fabric" hint="Leave empty if you aren't sure; it's saved as unknown.">
              <TextInput value={form.fabric} maxLength={40} placeholder="e.g. cotton, linen" onChange={(e) => set({ fabric: e.target.value })} />
            </FormField>
            <FormField label="Brand">
              <TextInput value={form.brand} maxLength={60} onChange={(e) => set({ brand: e.target.value })} />
            </FormField>
            <FormField label="Cost (₹)" hint="Optional. Used for cost per wear." error={errors.costInr}>
              <TextInput type="number" inputMode="decimal" min="0" step="1" value={form.costInr} onChange={(e) => set({ costInr: e.target.value })} />
            </FormField>

            <fieldset className="sm:col-span-2">
              <legend className="mb-1.5 text-xs font-semibold text-zinc-300">Occasions</legend>
              <div className="flex flex-wrap gap-2">
                {OCCASIONS.map((o) => (
                  <Chip key={o} active={form.occasions.includes(o)} onClick={() => set({ occasions: toggleIn(form.occasions, o) })}>
                    {label(o)}
                  </Chip>
                ))}
              </div>
            </fieldset>
            <fieldset className="sm:col-span-2">
              <legend className="mb-1.5 text-xs font-semibold text-zinc-300">Seasons</legend>
              <div className="flex flex-wrap gap-2">
                {SEASONS.map((s) => (
                  <Chip key={s} active={form.seasons.includes(s)} onClick={() => set({ seasons: toggleIn(form.seasons, s) })}>
                    {label(s)}
                  </Chip>
                ))}
              </div>
              <p className="mt-1 text-xs text-zinc-500">No seasons selected means it works year-round.</p>
            </fieldset>
            <FormField label="Notes" className="sm:col-span-2">
              <TextArea rows={2} maxLength={500} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
            </FormField>
            <label className="flex min-h-11 items-center gap-2 text-sm text-zinc-300 sm:col-span-2">
              <input type="checkbox" checked={form.favorite} onChange={(e) => set({ favorite: e.target.checked })} className="h-4 w-4 accent-primary-500" />
              Favourite
            </label>
          </div>

          {saveError && <Notice tone="error" role="alert">{saveError}</Notice>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={saving || processing}>
              {saving ? "Saving…" : item ? "Save changes" : "Add to closet"}
            </Button>
            <Button variant="ghost" onClick={() => (onCancel ? onCancel() : navigate(BASE))}>
              Cancel
            </Button>
            {form.category && <Badge>{label(form.category)}</Badge>}
            {form.colors[0] && <Swatch hex={form.colors[0]} size="h-6 w-6" />}
          </div>
        </div>
      </form>
    </div>
  );
}
