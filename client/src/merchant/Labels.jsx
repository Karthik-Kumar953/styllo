import { useMemo, useState } from "react";
import { Printer, QrCode } from "lucide-react";
import { api } from "../platform/apiClient.js";
import { useApi } from "../platform/useApi.js";
import { EmptyState, ErrorState, PageHeader, SkeletonRows, TextInput } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { asItems, idOf } from "./common.jsx";
import { VariantLabel } from "./LabelParts.jsx";

/** Print QR + Code 128 labels for variants. Picks come from the catalog only. */
export default function Labels() {
  const q = useApi((signal) => api.get("/api/merchant/products", { signal, query: { pageSize: 100 } }), []);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState({});

  const variants = useMemo(
    () =>
      asItems(q.data, "products").flatMap((p) =>
        (p.variants || []).filter((v) => v.sku).map((v) => ({ product: p, variant: v, key: `${idOf(p)}:${idOf(v) ?? v.sku}` })),
      ),
    [q.data],
  );
  const shown = variants.filter(({ product, variant }) => {
    const n = search.trim().toLowerCase();
    return !n || [product.name, variant.sku, variant.size, variant.color].some((t) => (t || "").toLowerCase().includes(n));
  });
  const selected = variants.filter((v) => picked[v.key]);

  return (
    <div className="flex flex-col gap-6">
      <div className="print:hidden">
        <PageHeader
          eyebrow="Catalog"
          title="Labels"
          description="Pick variants, then print labels with a QR code (opens the product page) and a Code 128 barcode of the SKU."
          actions={
            <MirrorButton variant="primary" icon={Printer} disabled={!selected.length} onClick={() => window.print()}>
              Print {selected.length || ""} label{selected.length === 1 ? "" : "s"}
            </MirrorButton>
          }
        />
      </div>
      <div className="print:hidden">
        <TextInput type="search" aria-label="Search variants" placeholder="Search product, SKU, size or colour" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {q.loading && <SkeletonRows rows={4} label="Loading variants" />}
      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      {q.data && variants.length === 0 && (
        <EmptyState icon={QrCode} title="No variants to label" description="Create a product with at least one variant (with a SKU) first." />
      )}
      {shown.length > 0 && (
        <fieldset className="print:hidden">
          <legend className="mb-2 text-sm font-semibold text-white">Choose variants</legend>
          <div className="mb-2 flex gap-2">
            <MirrorButton variant="ghost" onClick={() => setPicked(Object.fromEntries(shown.map((v) => [v.key, true])))}>
              Select all shown
            </MirrorButton>
            <MirrorButton variant="ghost" onClick={() => setPicked({})}>
              Clear
            </MirrorButton>
          </div>
          <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map(({ product, variant, key }) => (
              <li key={key}>
                <label className="glass flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={Boolean(picked[key])}
                    onChange={() => setPicked((p) => ({ ...p, [key]: !p[key] }))}
                    className="h-4 w-4 accent-primary-500"
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-zinc-100">{product.name}</span>
                    <span className="block truncate text-xs text-zinc-500">
                      {variant.sku} · {[variant.size, variant.color].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      {selected.length > 0 ? (
        <section aria-label="Label preview" className="flex flex-wrap gap-3 print:gap-2">
          {selected.map(({ product, variant, key }) => (
            <VariantLabel key={key} productId={idOf(product)} productName={product.name} variant={variant} />
          ))}
        </section>
      ) : (
        variants.length > 0 && (
          <div className="print:hidden">
            <Notice tone="info">Tick one or more variants to preview their labels.</Notice>
          </div>
        )
      )}
    </div>
  );
}
