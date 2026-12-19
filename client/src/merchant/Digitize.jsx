import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Camera, ImagePlus, Sparkles } from "lucide-react";
import { api, makeIdempotencyKey } from "../platform/apiClient.js";
import { Badge, FormField, PageHeader, SelectInput } from "../platform/ui/index.jsx";
import { MirrorButton, Notice, PanelCard } from "../mirror/ui.jsx";
import ProductForm, { CONFIRM_ITEMS } from "./ProductForm.jsx";
import { prepareProductPhoto } from "./photo.js";
import { MERCHANT_BASE, idOf, useStores } from "./common.jsx";
import { emptyForm, hasErrors, toForm, toPayload, validateProduct, variantStocks } from "./productForm.js";

const SUGGESTABLE = ["name", "brand", "category", "colors", "pattern", "fabric", "description", "tags"];

/**
 * Add a product from a photo. File input only (capture="environment" opens the
 * rear camera on phones). The AI draft is never published automatically:
 * SKU, price, sizes, stock, fabric and brand must each be ticked by the merchant.
 */
export default function Digitize() {
  const navigate = useNavigate();
  const camRef = useRef(null);
  const fileRef = useRef(null);
  const [photo, setPhoto] = useState(null); // { previewUrl, base64, colors }
  const [photoError, setPhotoError] = useState(null);
  const [processing, setProcessing] = useState(false);
  const [analysing, setAnalysing] = useState(false);
  const [form, setForm] = useState(null);
  const [suggested, setSuggested] = useState(new Set());
  const [draftNotes, setDraftNotes] = useState([]);
  const [draftId, setDraftId] = useState(null);
  const [savedId, setSavedId] = useState(null);
  const [checked, setChecked] = useState({});
  const [storeId, setStoreId] = useState("");
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const stockKeys = useRef(new Map());
  const { stores, loading: storesLoading } = useStores();

  useEffect(() => () => photo?.previewUrl && URL.revokeObjectURL(photo.previewUrl), [photo]);
  useEffect(() => {
    if (!storeId && stores.length === 1) setStoreId(idOf(stores[0]));
  }, [stores, storeId]);

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setPhotoError(null);
    setProcessing(true);
    setForm(null);
    try {
      const out = await prepareProductPhoto(file);
      setPhoto({ previewUrl: URL.createObjectURL(out.blob), base64: out.base64, colors: out.colors });
    } catch (err) {
      setPhoto(null);
      setPhotoError(err.message);
    } finally {
      setProcessing(false);
    }
  }

  async function analyse() {
    setAnalysing(true);
    setMessage(null);
    try {
      const data = await api.post(
        "/api/merchant/drafts",
        {
          imageBase64: photo.base64,
          hints: {
            mimeType: "image/jpeg",
            dominantColors: photo.colors.map((c) => c.name),
            dominantHex: photo.colors.map((c) => c.hex),
          },
        },
        { timeoutMs: 60000 },
      );
      const draft = data.draft ?? data;
      const f = toForm(draft);
      if (!f.colors && photo.colors.length) f.colors = [...new Set(photo.colors.map((c) => c.name))].join(", ");
      setForm(f);
      const fromServer = Array.isArray(draft.suggestedFields) ? draft.suggestedFields : null;
      setSuggested(new Set(fromServer ?? SUGGESTABLE.filter((k) => f[k] && String(f[k]).trim())));
      setDraftNotes(Array.isArray(draft.notes) ? draft.notes : Array.isArray(draft.warnings) ? draft.warnings : []);
      setDraftId(draft._id ?? draft.id ?? null);
      setChecked({});
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
    } finally {
      setAnalysing(false);
    }
  }

  const allChecked = CONFIRM_ITEMS.every(([k]) => checked[k]);
  const confirm = useMemo(() => ({ checked, toggle: (k) => setChecked((c) => ({ ...c, [k]: !c[k] })) }), [checked]);

  async function save(publish) {
    const errs = validateProduct(form, { publish, requireAll: publish });
    const stocks = variantStocks(form);
    if (stocks.length && !storeId) errs.store = "Choose which store holds this opening stock.";
    if (publish && !allChecked) errs.confirm = "Tick every confirmation first.";
    setErrors(errs);
    if (hasErrors(errs)) {
      setMessage({ tone: "error", text: "Fix the highlighted items first." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const body = toPayload(form, publish ? "published" : "draft");
      const targetId = savedId ?? draftId;
      const res = targetId ? await api.put(`/api/merchant/products/${targetId}`, body) : await api.post("/api/merchant/products", body);
      const product = res.product ?? res;
      const pid = idOf(product) ?? targetId;
      setSavedId(pid);

      const failures = [];
      for (const s of stocks) {
        const variant = (product.variants || []).find((v) => (v.sku || "").toLowerCase() === s.sku.toLowerCase());
        const vid = idOf(variant);
        if (!vid) {
          failures.push(`${s.sku} (not found after saving)`);
          continue;
        }
        if (!stockKeys.current.has(s.sku)) stockKeys.current.set(s.sku, makeIdempotencyKey("draft-stock"));
        try {
          await api.post("/api/merchant/inventory/adjust", {
            variantId: vid,
            storeId,
            delta: s.qty,
            reason: "stock_in",
            note: "Opening stock from photo draft",
            idempotencyKey: stockKeys.current.get(s.sku),
          });
        } catch (err) {
          failures.push(`${s.sku} (${err.message})`);
        }
      }
      if (failures.length) {
        setMessage({
          tone: "warning",
          text: `The product was saved but opening stock failed for: ${failures.join("; ")}. Press save again to retry only those, or set stock in Inventory.`,
        });
        setBusy(false);
        return;
      }
      navigate(pid ? `${MERCHANT_BASE}/products/${pid}` : `${MERCHANT_BASE}/products`);
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Catalog"
        title="Add a product from a photo"
        description="Photograph or pick a picture of the garment. Styllo drafts the details; you confirm the facts only you know before it goes live."
      />

      <PanelCard eyebrow="Step 1" title="Photo">
        <input ref={camRef} type="file" accept="image/*" capture="environment" onChange={onFile} className="sr-only" tabIndex={-1} aria-hidden="true" />
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={onFile} className="sr-only" tabIndex={-1} aria-hidden="true" />
        <div className="flex flex-wrap gap-2">
          <MirrorButton variant="primary" icon={Camera} onClick={() => camRef.current?.click()} disabled={processing}>
            Take photo
          </MirrorButton>
          <MirrorButton variant="secondary" icon={ImagePlus} onClick={() => fileRef.current?.click()} disabled={processing}>
            Choose from files
          </MirrorButton>
        </div>
        <p className="text-xs text-zinc-500">
          On a phone, “Take photo” opens the rear camera. Use even light and a plain background. The photo is shrunk and sent only when you press Analyse.
        </p>
        {processing && (
          <p role="status" className="text-sm text-zinc-400">
            Preparing photo…
          </p>
        )}
        {photoError && (
          <Notice tone="error" role="alert">
            {photoError}
          </Notice>
        )}
        {photo && (
          <div className="flex flex-col gap-4 sm:flex-row">
            <img src={photo.previewUrl} alt="Selected garment" className="max-h-72 w-full rounded-xl border border-white/10 object-contain sm:w-64" />
            <div className="flex flex-1 flex-col gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Dominant colours</h3>
                <p className="text-xs text-zinc-500">Measured on this device from the middle of the photo.</p>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {photo.colors.map((c) => (
                    <li key={c.hex} className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] py-1 pl-1 pr-3 text-xs text-zinc-200">
                      <span className="h-5 w-5 rounded-full border border-white/20" style={{ background: c.hex }} aria-hidden="true" />
                      {c.name} · {Math.round(c.share * 100)}%
                    </li>
                  ))}
                  {photo.colors.length === 0 && <li className="text-xs text-zinc-500">No colours found.</li>}
                </ul>
              </div>
              <div>
                <MirrorButton variant="primary" icon={Sparkles} onClick={analyse} disabled={analysing}>
                  {analysing ? "Analysing…" : form ? "Analyse again" : "Analyse photo"}
                </MirrorButton>
              </div>
            </div>
          </div>
        )}
        {message && !form && (
          <Notice tone={message.tone} role="alert">
            {message.text}
          </Notice>
        )}
      </PanelCard>

      {form && (
        <PanelCard eyebrow="Step 2" title="Review and confirm the draft">
          <Notice tone="info">
            Fields marked <Badge tone="info">Suggested</Badge> were filled by the photo analysis and can be wrong. Nothing is published until you tick every confirmation and press Publish.
          </Notice>
          {draftNotes.length > 0 && (
            <Notice tone="warning">
              <ul className="list-disc pl-4">
                {draftNotes.map((n, i) => (
                  <li key={i}>{typeof n === "string" ? n : n.message}</li>
                ))}
              </ul>
            </Notice>
          )}
          <ProductForm form={form} setForm={setForm} errors={errors} suggested={suggested} confirm={confirm} showStock productId={savedId ?? draftId} />
          <FormField label="Store holding the opening stock" error={errors.store} hint={storesLoading ? "Loading stores…" : stores.length ? undefined : "Add a store first (Stores tab) to record opening stock."}>
            <SelectInput value={storeId} onChange={(e) => setStoreId(e.target.value)}>
              <option value="">Choose a store</option>
              {stores.map((s) => (
                <option key={idOf(s)} value={idOf(s)}>
                  {s.name}
                </option>
              ))}
            </SelectInput>
          </FormField>
          {errors.confirm && (
            <p role="alert" className="text-xs text-red-300">
              {errors.confirm}
            </p>
          )}
          {message && (
            <Notice tone={message.tone} role={message.tone === "error" ? "alert" : "status"}>
              {message.text}
            </Notice>
          )}
          <div className="flex flex-wrap gap-2">
            <MirrorButton variant="secondary" disabled={busy} onClick={() => save(false)}>
              Save as draft
            </MirrorButton>
            <MirrorButton variant="primary" disabled={busy || !allChecked} onClick={() => save(true)}>
              {busy ? "Saving…" : "Publish"}
            </MirrorButton>
          </div>
          {!allChecked && <p className="text-xs text-zinc-500">Publish unlocks after all six confirmations are ticked.</p>}
        </PanelCard>
      )}
    </div>
  );
}
