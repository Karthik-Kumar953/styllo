import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { api } from "../platform/apiClient.js";
import { useApi } from "../platform/useApi.js";
import { Badge, ErrorState, PageHeader, Skeleton } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import ProductForm from "./ProductForm.jsx";
import { MERCHANT_BASE } from "./common.jsx";
import { emptyForm, hasErrors, toForm, toPayload, validateProduct } from "./productForm.js";

/** /merchant/products/new and /merchant/products/:id */
export default function ProductEditor() {
  const { id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const q = useApi((signal) => api.get(`/api/merchant/products/${id}`, { signal }), [id], { enabled: !isNew });
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    if (q.data) setForm(toForm(q.data.product ?? q.data));
  }, [q.data]);

  async function save(status) {
    const publish = status === "published";
    const errs = validateProduct(form, { publish });
    setErrors(errs);
    if (hasErrors(errs)) {
      setMessage({ tone: "error", text: "Fix the highlighted fields and try again." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const body = toPayload(form, status);
      if (isNew) {
        const created = await api.post("/api/merchant/products", body);
        const newId = (created.product ?? created)?._id ?? (created.product ?? created)?.id;
        navigate(newId ? `${MERCHANT_BASE}/products/${newId}` : `${MERCHANT_BASE}/products`, { replace: true });
      } else {
        const saved = await api.put(`/api/merchant/products/${id}`, body);
        setForm(toForm(saved?.product ?? saved ?? body));
        setMessage({ tone: "success", text: publish ? "Saved and published." : "Saved." });
        q.reload();
      }
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  const published = form.status === "published";
  return (
    <div className="flex flex-col gap-6">
      <Link to={`${MERCHANT_BASE}/products`} className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm text-zinc-400 hover:text-white focus-visible:outline-2 focus-visible:outline-primary-300">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All products
      </Link>
      <PageHeader
        eyebrow="Catalog"
        title={isNew ? "New product" : form.name || "Edit product"}
        description={isNew ? "Saved as a draft until you publish it." : undefined}
        actions={!isNew && <Badge tone={published ? "success" : "neutral"}>{published ? "Published" : "Draft"}</Badge>}
      />
      {!isNew && q.loading && <Skeleton className="h-96 w-full" />}
      {!isNew && q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      {(isNew || q.data) && (
        <div className="glass flex flex-col gap-5 rounded-2xl p-5">
          <ProductForm form={form} setForm={setForm} errors={errors} productId={id} />
          <div aria-live="polite">
            {message && <Notice tone={message.tone} role={message.tone === "error" ? "alert" : "status"}>{message.text}</Notice>}
          </div>
          <div className="flex flex-wrap gap-2">
            <MirrorButton variant="secondary" disabled={busy} onClick={() => save(published ? "published" : "draft")}>
              {busy ? "Saving…" : "Save"}
            </MirrorButton>
            {published ? (
              <MirrorButton variant="ghost" disabled={busy} onClick={() => save("draft")}>
                Save & unpublish
              </MirrorButton>
            ) : (
              <MirrorButton variant="primary" disabled={busy} onClick={() => save("published")}>
                Save & publish
              </MirrorButton>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
