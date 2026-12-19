import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { PackageOpen, Search } from "lucide-react";
import { api } from "../platform/apiClient.js";
import { useApi, useDebounced } from "../platform/useApi.js";
import {
  Badge, ConfirmDialog, DataTable, DemoBadge, EmptyState, ErrorState, Pagination, PageHeader, SelectInput, TextInput, formatMoney,
} from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { MERCHANT_BASE, asItems, idOf, priceRange } from "./common.jsx";

const PAGE_SIZE = 20;

export default function Products() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const dq = useDebounced(q.trim(), 300);
  const dcat = useDebounced(category.trim(), 300);

  const res = useApi(
    (signal) => api.get("/api/merchant/products", { signal, query: { q: dq, status, category: dcat, page, pageSize: PAGE_SIZE } }),
    [dq, status, dcat, page],
  );
  const [busyId, setBusyId] = useState(null);
  const [toDelete, setToDelete] = useState(null);
  const [message, setMessage] = useState(null);

  // The server filters; this keeps results honest if a filter isn't supported.
  const items = useMemo(() => {
    const needle = dq.toLowerCase();
    return asItems(res.data, "products").filter(
      (p) =>
        (!status || p.status === status) &&
        (!dcat || (p.category || "").toLowerCase().includes(dcat.toLowerCase())) &&
        (!needle || [p.name, p.brand, ...(p.variants || []).map((v) => v.sku)].some((t) => (t || "").toLowerCase().includes(needle))),
    );
  }, [res.data, dq, status, dcat]);

  async function setPublished(p, next) {
    setBusyId(idOf(p));
    setMessage(null);
    try {
      const full = await api.get(`/api/merchant/products/${idOf(p)}`);
      const product = full.product ?? full;
      if (next === "published" && !(product.variants || []).length) {
        throw new Error("Add at least one variant before publishing.");
      }
      await api.put(`/api/merchant/products/${idOf(p)}`, { ...product, status: next });
      setMessage({ tone: "success", text: `${p.name} is now ${next === "published" ? "published" : "a draft"}.` });
      res.reload();
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
    } finally {
      setBusyId(null);
    }
  }

  async function doDelete() {
    const p = toDelete;
    setBusyId(idOf(p));
    try {
      await api.delete(`/api/merchant/products/${idOf(p)}`);
      setMessage({ tone: "success", text: `${p.name} was deleted.` });
      setToDelete(null);
      res.reload();
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
      setToDelete(null);
    } finally {
      setBusyId(null);
    }
  }

  const total = res.data?.total ?? items.length;
  const filtering = Boolean(dq || status || dcat);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Catalog"
        title="Products"
        actions={
          <>
            <Link to={`${MERCHANT_BASE}/add`}>
              <MirrorButton variant="secondary" tabIndex={-1}>Add from photo</MirrorButton>
            </Link>
            <Link to={`${MERCHANT_BASE}/products/new`}>
              <MirrorButton variant="primary" tabIndex={-1}>New product</MirrorButton>
            </Link>
          </>
        }
      />
      <form role="search" onSubmit={(e) => e.preventDefault()} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_12rem]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
          <TextInput
            type="search"
            aria-label="Search products by name, brand or SKU"
            placeholder="Search name, brand or SKU"
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1); }}
            className="pl-9"
          />
        </div>
        <SelectInput aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          <option value="published">Published</option>
          <option value="draft">Draft</option>
        </SelectInput>
        <TextInput aria-label="Filter by category" placeholder="Category" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} />
      </form>

      <div aria-live="polite">
        {message && <Notice tone={message.tone} role={message.tone === "error" ? "alert" : "status"}>{message.text}</Notice>}
      </div>

      {res.error ? (
        <ErrorState error={res.error} onRetry={res.reload} title="Couldn't load products" />
      ) : (
        <DataTable
          caption="Products"
          loading={res.loading && !res.data}
          rows={items}
          columns={[
            {
              key: "name",
              header: "Product",
              render: (p) => (
                <div className="flex items-center gap-3">
                  {p.images?.[0] ? (
                    <img src={p.images[0]} alt="" loading="lazy" className="h-10 w-10 rounded-lg object-cover" />
                  ) : (
                    <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/[0.05] text-zinc-600" aria-hidden="true">
                      <PackageOpen className="h-4 w-4" />
                    </span>
                  )}
                  <div className="min-w-0">
                    <Link to={`${MERCHANT_BASE}/products/${idOf(p)}`} className="font-semibold text-white hover:underline focus-visible:outline-2 focus-visible:outline-primary-300">
                      {p.name}
                    </Link>
                    <p className="text-xs text-zinc-500">{[p.brand, p.category].filter(Boolean).join(" · ")}</p>
                  </div>
                  {p.demo && <DemoBadge />}
                </div>
              ),
            },
            { key: "status", header: "Status", render: (p) => <Badge tone={p.status === "published" ? "success" : "neutral"}>{p.status || "draft"}</Badge> },
            { key: "variants", header: "Variants", render: (p) => (p.variants || []).length },
            { key: "price", header: "Price", render: (p) => priceRange(p.variants, (n) => formatMoney(n)) },
            {
              key: "actions",
              header: <span className="sr-only">Actions</span>,
              render: (p) => (
                <div className="flex flex-wrap justify-end gap-1">
                  <MirrorButton
                    variant="ghost"
                    disabled={busyId === idOf(p)}
                    onClick={() => setPublished(p, p.status === "published" ? "draft" : "published")}
                  >
                    {p.status === "published" ? "Unpublish" : "Publish"}
                  </MirrorButton>
                  <MirrorButton variant="ghost" className="text-red-300" disabled={busyId === idOf(p)} onClick={() => setToDelete(p)}>
                    Delete
                  </MirrorButton>
                </div>
              ),
            },
          ]}
          empty={
            <EmptyState
              icon={PackageOpen}
              title={filtering ? "No products match" : "No products yet"}
              description={filtering ? "Try a different search or clear the filters." : "Add one from a photo, create one by hand, or import a CSV."}
              action={
                filtering ? (
                  <MirrorButton variant="secondary" onClick={() => { setQ(""); setStatus(""); setCategory(""); }}>
                    Clear filters
                  </MirrorButton>
                ) : (
                  <Link to={`${MERCHANT_BASE}/add`}>
                    <MirrorButton variant="primary" tabIndex={-1}>Add from photo</MirrorButton>
                  </Link>
                )
              }
            />
          }
        />
      )}
      <Pagination page={page} pageSize={res.data?.pageSize || PAGE_SIZE} total={total} onChange={setPage} />
      <ConfirmDialog
        open={Boolean(toDelete)}
        danger
        title="Delete product?"
        message={`"${toDelete?.name}" and its variants will be removed from your catalog. Shoppers will no longer see it. This can't be undone.`}
        confirmLabel="Delete product"
        busy={Boolean(toDelete) && busyId === idOf(toDelete)}
        onConfirm={doDelete}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}
