import { useState } from "react";
import { Users } from "lucide-react";
import { api } from "../platform/apiClient.js";
import { useApi } from "../platform/useApi.js";
import { validateAuthForm } from "../platform/authValidation.js";
import { Badge, DataTable, EmptyState, ErrorState, FormField, Modal, PageHeader, TextInput } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { asItems, formatDateTime } from "./common.jsx";

export default function Staff() {
  const q = useApi((signal) => api.get("/api/merchant/staff", { signal }), []);
  const staff = asItems(q.data, "staff");
  const [open, setOpen] = useState(false);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Owner only"
        title="Staff"
        description="Staff can manage products, stock and reservations. They can't change the business profile or add other staff."
        actions={
          <MirrorButton variant="primary" onClick={() => setOpen(true)}>
            Add staff member
          </MirrorButton>
        }
      />
      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      {!q.error && (
        <DataTable
          caption="Staff members"
          loading={q.loading}
          rows={staff}
          columns={[
            { key: "name", header: "Name" },
            { key: "email", header: "Email" },
            { key: "role", header: "Role", render: (r) => <Badge tone="info">{r.role || "merchant_staff"}</Badge> },
            { key: "createdAt", header: "Added", render: (r) => formatDateTime(r.createdAt) },
          ]}
          empty={<EmptyState icon={Users} title="No staff yet" description="Add a team member so they can sign in and help manage stock." />}
        />
      )}
      {open && (
        <AddStaff
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            q.reload();
          }}
        />
      )}
    </div>
  );
}

function AddStaff({ onClose, onSaved }) {
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [errors, setErrors] = useState({});
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    const v = validateAuthForm("register", { ...form, accountType: "customer" });
    setErrors(v);
    if (Object.keys(v).length) return;
    setBusy(true);
    setErr(null);
    try {
      await api.post("/api/merchant/staff", { name: form.name.trim(), email: form.email.trim(), password: form.password });
      onSaved();
    } catch (error) {
      setErr(error.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Add staff member"
      footer={
        <>
          <MirrorButton variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </MirrorButton>
          <MirrorButton variant="primary" type="submit" form="staff-form" disabled={busy}>
            {busy ? "Adding…" : "Add"}
          </MirrorButton>
        </>
      }
    >
      <form id="staff-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <FormField label="Name" required error={errors.name}>
          <TextInput value={form.name} onChange={set("name")} autoComplete="off" />
        </FormField>
        <FormField label="Email" required error={errors.email}>
          <TextInput type="email" value={form.email} onChange={set("email")} autoComplete="off" />
        </FormField>
        <FormField label="Temporary password" required error={errors.password} hint="At least 8 characters. Share it with them securely.">
          <TextInput type="password" value={form.password} onChange={set("password")} autoComplete="new-password" />
        </FormField>
        {err && (
          <Notice tone="error" role="alert">
            {err}
          </Notice>
        )}
      </form>
    </Modal>
  );
}
