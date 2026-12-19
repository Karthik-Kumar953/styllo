import { useEffect, useState } from "react";
import { api } from "../platform/apiClient.js";
import { useApi } from "../platform/useApi.js";
import { ErrorState, FormField, PageHeader, Skeleton, TextArea, TextInput } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { useAuth } from "../platform/auth.jsx";

const FIELDS = ["businessName", "description", "phone", "contactEmail", "website"];

export default function BusinessProfile() {
  const { role } = useAuth();
  const q = useApi((signal) => api.get("/api/merchant/profile", { signal }), []);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);
  const canEdit = role === "merchant_owner";

  useEffect(() => {
    if (!q.data) return;
    const p = q.data.profile ?? q.data.merchant ?? q.data;
    setForm(Object.fromEntries(FIELDS.map((f) => [f, p[f] ?? (f === "businessName" ? p.name ?? "" : "")])));
  }, [q.data]);

  async function save(e) {
    e.preventDefault();
    if (!form.businessName.trim()) {
      setStatus({ tone: "error", text: "Business name can't be empty." });
      return;
    }
    setSaving(true);
    setStatus(null);
    try {
      const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v !== ""));
      await api.put("/api/merchant/profile", body);
      setStatus({ tone: "success", text: "Profile saved." });
    } catch (err) {
      setStatus({ tone: "error", text: err.message });
    } finally {
      setSaving(false);
    }
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <PageHeader eyebrow="Merchant" title="Business profile" description="Shown to shoppers on your store pages." />
      {q.loading && <Skeleton className="h-72 w-full" />}
      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      {form && (
        <form onSubmit={save} noValidate className="glass flex flex-col gap-4 rounded-2xl p-5">
          {!canEdit && <Notice tone="info">Only the business owner can edit the profile.</Notice>}
          <fieldset disabled={!canEdit || saving} className="flex flex-col gap-4">
            <legend className="sr-only">Business details</legend>
            <FormField label="Business name" required>
              <TextInput value={form.businessName} onChange={set("businessName")} />
            </FormField>
            <FormField label="Description">
              <TextArea value={form.description} onChange={set("description")} rows={4} />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Phone">
                <TextInput type="tel" value={form.phone} onChange={set("phone")} autoComplete="tel" />
              </FormField>
              <FormField label="Contact email">
                <TextInput type="email" value={form.contactEmail} onChange={set("contactEmail")} />
              </FormField>
            </div>
            <FormField label="Website">
              <TextInput type="url" inputMode="url" value={form.website} onChange={set("website")} placeholder="https://" />
            </FormField>
          </fieldset>
          {status && (
            <Notice tone={status.tone} role={status.tone === "error" ? "alert" : "status"}>
              {status.text}
            </Notice>
          )}
          {canEdit && (
            <div>
              <MirrorButton type="submit" variant="primary" disabled={saving}>
                {saving ? "Saving…" : "Save profile"}
              </MirrorButton>
            </div>
          )}
        </form>
      )}
    </div>
  );
}
