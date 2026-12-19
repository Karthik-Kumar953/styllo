import { useMemo, useRef, useState } from "react";
import { Download, FileUp } from "lucide-react";
import { api } from "../platform/apiClient.js";
import { Badge, DataTable, PageHeader, TextArea } from "../platform/ui/index.jsx";
import { MirrorButton, Notice, PanelCard } from "../mirror/ui.jsx";
import { CSV_TEMPLATE, previewCsvImport } from "./csv.js";

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ImportExport() {
  const fileRef = useRef(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [result, setResult] = useState(null);
  const [message, setMessage] = useState(null);

  const preview = useMemo(() => (text.trim() ? previewCsvImport(text) : null), [text]);
  const problemRows = preview?.rows.filter((r) => r.errors.length).slice(0, 100) ?? [];
  const canImport = preview && preview.fileErrors.length === 0 && preview.errorCount === 0 && preview.rows.length > 0;

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setMessage({ tone: "error", text: "That file is over 5 MB. Split it into smaller files." });
      return;
    }
    setText(await file.text());
    setResult(null);
    setMessage(null);
  }

  async function doImport() {
    setBusy(true);
    setMessage(null);
    setResult(null);
    try {
      const data = await api.post("/api/merchant/products/import", { csv: text }, { timeoutMs: 120000 });
      setResult(data);
      setMessage({ tone: "success", text: "Import finished. Check the product list for the result." });
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function doExport() {
    setExporting(true);
    setMessage(null);
    try {
      const csv = await api.requestText("/api/merchant/products/export");
      if (!csv.trim()) {
        setMessage({ tone: "info", text: "There are no products to export yet." });
      } else {
        download(`styllo-products-${new Date().toISOString().slice(0, 10)}.csv`, csv);
      }
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Catalog" title="Import and export" description="Bring a product list in from a spreadsheet, or take your catalog out as CSV." />

      <PanelCard eyebrow="Export" title="Download your catalog">
        <p className="text-sm text-zinc-400">One row per variant. Re-importing an export updates products by SKU.</p>
        <div>
          <MirrorButton variant="secondary" icon={Download} onClick={doExport} disabled={exporting}>
            {exporting ? "Preparing…" : "Export products (CSV)"}
          </MirrorButton>
        </div>
      </PanelCard>

      <PanelCard eyebrow="Import" title="Import from CSV">
        <p className="text-sm text-zinc-400">
          Required columns: <code className="text-zinc-200">name, sku, price</code>. Optional: brand, category, colors, pattern, fabric, description, tags, images, status, size, color. Separate lists with “;”.
        </p>
        <div className="flex flex-wrap gap-2">
          <input ref={fileRef} type="file" accept=".csv,text/csv" onChange={onFile} className="sr-only" tabIndex={-1} aria-hidden="true" />
          <MirrorButton variant="secondary" icon={FileUp} onClick={() => fileRef.current?.click()}>
            Choose CSV file
          </MirrorButton>
          <MirrorButton variant="ghost" onClick={() => download("styllo-products-template.csv", CSV_TEMPLATE)}>
            Download template
          </MirrorButton>
        </div>
        <label htmlFor="csv-text" className="text-xs font-semibold text-zinc-300">
          Or paste CSV text
        </label>
        <TextArea id="csv-text" rows={8} value={text} onChange={(e) => { setText(e.target.value); setResult(null); }} className="font-mono text-xs" spellCheck={false} />

        {preview && (
          <div className="flex flex-col gap-3" aria-live="polite">
            {preview.fileErrors.map((e) => (
              <Notice key={e} tone="error" role="alert">{e}</Notice>
            ))}
            {preview.unknownColumns.length > 0 && (
              <Notice tone="warning">Ignored unknown columns: {preview.unknownColumns.join(", ")}.</Notice>
            )}
            {preview.rows.length > 0 && (
              <p className="flex flex-wrap items-center gap-2 text-sm text-zinc-300">
                {preview.rows.length} rows
                <Badge tone="success">{preview.validCount} look fine</Badge>
                {preview.errorCount > 0 && <Badge tone="danger">{preview.errorCount} with problems</Badge>}
              </p>
            )}
            {problemRows.length > 0 && (
              <DataTable
                caption="Rows with problems"
                rows={problemRows}
                rowKey={(r) => r.line}
                columns={[
                  { key: "line", header: "Line" },
                  { key: "name", header: "Name", render: (r) => r.values.name || "—" },
                  { key: "sku", header: "SKU", render: (r) => r.values.sku || "—" },
                  {
                    key: "errors",
                    header: "Problem",
                    render: (r) => (
                      <ul className="text-red-300">
                        {r.errors.map((e) => (
                          <li key={e}>{e}</li>
                        ))}
                      </ul>
                    ),
                  },
                ]}
              />
            )}
            <p className="text-xs text-zinc-500">This preview only catches obvious mistakes. The server checks every row again and tells you if it rejects anything.</p>
          </div>
        )}

        {message && <Notice tone={message.tone} role={message.tone === "error" ? "alert" : "status"}>{message.text}</Notice>}
        {result && (
          <pre className="max-h-48 overflow-auto rounded-xl border border-white/10 bg-black/30 p-3 text-xs text-zinc-300" aria-label="Import result">
            {JSON.stringify(result, null, 2)}
          </pre>
        )}
        <div>
          <MirrorButton variant="primary" onClick={doImport} disabled={!canImport || busy}>
            {busy ? "Importing…" : `Import ${preview?.rows.length ?? ""} rows`.trim()}
          </MirrorButton>
        </div>
      </PanelCard>
    </div>
  );
}
