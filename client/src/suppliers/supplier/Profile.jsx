import { useEffect, useState } from "react";
import { useApi } from "../../platform/useApi.js";
import { ErrorState, PageHeader, Skeleton, TextArea, TextInput, Badge } from "../../platform/ui/index.jsx";
import { MirrorButton, Notice, PanelCard } from "../../mirror/ui.jsx";
import { Field, SelfDeclared, get, put } from "../common.jsx";
import { kindLabel, splitList, typeLabel } from "../logic.js";

export default function Profile() {
  const q = useApi((signal) => get("/me", signal), []);
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    const p = q.data;
    if (!p) return;
    setF({
      name: p.name || "",
      city: p.location?.city || "",
      state: p.location?.state || "",
      capabilities: (p.capabilities || []).join(", "),
      certifications: (p.certifications || []).map((c) => c.name).join(", "),
      moq: p.moq ?? "",
      leadTimeDays: p.leadTimeDays ?? "",
      description: p.description || "",
      contactEmail: p.contactEmail || "",
      phone: p.phone || "",
      listed: p.listed !== false,
    });
  }, [q.data]);

  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} />;
  if (!f) return <Skeleton className="h-64 w-full" />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await put("/me", {
        name: f.name,
        location: { city: f.city, state: f.state, country: "India" },
        capabilities: splitList(f.capabilities),
        certifications: splitList(f.certifications),
        moq: f.moq === "" ? undefined : Number(f.moq),
        leadTimeDays: f.leadTimeDays === "" ? undefined : Number(f.leadTimeDays),
        description: f.description,
        contactEmail: f.contactEmail || undefined,
        phone: f.phone || undefined,
        listed: f.listed,
      });
      setMsg({ tone: "success", text: "Profile saved." });
      q.reload();
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader eyebrow="Supplier" title="Business profile" description="Retailers see this in the supplier directory." />
      <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-300">
        <Badge tone="info">{typeLabel(q.data.type)}</Badge>
        <span>Catalog: {kindLabel(q.data.kind)}</span>
      </div>
      <form onSubmit={save} noValidate>
        <PanelCard eyebrow="Profile" title="Details">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Business name" className="sm:col-span-2"><TextInput value={f.name} onChange={set("name")} maxLength={120} /></Field>
            <Field label="City"><TextInput value={f.city} onChange={set("city")} /></Field>
            <Field label="State"><TextInput value={f.state} onChange={set("state")} /></Field>
            <Field label="Capabilities" hint="Comma separated" className="sm:col-span-2"><TextArea rows={2} value={f.capabilities} onChange={set("capabilities")} /></Field>
            <Field label="Certifications" hint="Comma separated. Always shown as self-declared; Styllo does not verify them." className="sm:col-span-2"><TextInput value={f.certifications} onChange={set("certifications")} /></Field>
            <Field label="Typical minimum order quantity"><TextInput inputMode="numeric" value={f.moq} onChange={set("moq")} /></Field>
            <Field label="Typical lead time (days)"><TextInput inputMode="numeric" value={f.leadTimeDays} onChange={set("leadTimeDays")} /></Field>
            <Field label="Contact email"><TextInput type="email" value={f.contactEmail} onChange={set("contactEmail")} /></Field>
            <Field label="Phone"><TextInput value={f.phone} onChange={set("phone")} /></Field>
            <Field label="About" className="sm:col-span-2"><TextArea rows={3} value={f.description} onChange={set("description")} maxLength={1000} /></Field>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm text-zinc-300">
            <input type="checkbox" checked={f.listed} onChange={(e) => setF({ ...f, listed: e.target.checked })} className="h-4 w-4" />
            Show my business in the supplier directory
          </label>
          <p className="text-xs text-zinc-500">Preview of how certifications appear:</p>
          <SelfDeclared certifications={splitList(f.certifications).map((name) => ({ name }))} />
          <div aria-live="polite">{msg && <Notice tone={msg.tone} role={msg.tone === "error" ? "alert" : "status"}>{msg.text}</Notice>}</div>
          <div><MirrorButton type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : "Save profile"}</MirrorButton></div>
        </PanelCard>
      </form>
    </div>
  );
}
