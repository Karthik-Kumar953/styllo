import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../platform/apiClient.js";
import { setToken } from "../platform/session.js";
import { useAuth } from "../platform/auth.jsx";
import { PageHeader, SelectInput, TextArea, TextInput } from "../platform/ui/index.jsx";
import { MirrorButton, Notice, PanelCard } from "../mirror/ui.jsx";
import { Field } from "./common.jsx";
import { API, BASE, SUPPLIER_TYPES, kindLabel, kindOfType, splitList } from "./logic.js";

/** Public sign-up for suppliers and manufacturers (role supplier). */
export default function Join() {
  const navigate = useNavigate();
  const auth = useAuth();
  const [f, setF] = useState({ contactName: "", email: "", password: "", businessName: "", type: "garment_manufacturer", city: "", state: "", capabilities: "", certifications: "", moq: "", leadTimeDays: "" });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    const errs = {};
    if (f.contactName.trim().length < 1) errs.contactName = "Enter your name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.trim())) errs.email = "Enter a valid email.";
    if (f.password.length < 8) errs.password = "Use at least 8 characters.";
    if (f.businessName.trim().length < 2) errs.businessName = "Enter your business name.";
    for (const k of ["moq", "leadTimeDays"]) if (f[k] !== "" && !/^\d+$/.test(f[k])) errs[k] = "Whole number.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setError(null);
    try {
      const body = {
        contactName: f.contactName.trim(),
        email: f.email.trim(),
        password: f.password,
        businessName: f.businessName.trim(),
        type: f.type,
        location: { city: f.city.trim(), state: f.state.trim(), country: "India" },
        capabilities: splitList(f.capabilities),
        certifications: splitList(f.certifications),
      };
      if (f.moq) body.moq = Number(f.moq);
      if (f.leadTimeDays) body.leadTimeDays = Number(f.leadTimeDays);
      const data = await api.post(`${API}/register`, body, { auth: false });
      setToken(data.token);
      auth.retryMe();
      navigate(`${BASE}/profile`, { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <PageHeader eyebrow="Supplier network" title="Join as a supplier or manufacturer" description="Create a supplier account to receive quotation requests and purchase orders from retailers on Styllo." />
      <form onSubmit={submit} noValidate>
        <PanelCard eyebrow="Account" title="Your business">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Your name" required error={errors.contactName}><TextInput value={f.contactName} onChange={set("contactName")} autoComplete="name" /></Field>
            <Field label="Business name" required error={errors.businessName}><TextInput value={f.businessName} onChange={set("businessName")} autoComplete="organization" /></Field>
            <Field label="Email" required error={errors.email}><TextInput type="email" value={f.email} onChange={set("email")} autoComplete="email" /></Field>
            <Field label="Password" required error={errors.password} hint="At least 8 characters."><TextInput type="password" value={f.password} onChange={set("password")} autoComplete="new-password" /></Field>
            <Field label="What do you supply?" required hint={`Catalog: ${kindLabel(kindOfType(f.type))}. This cannot be changed later.`} className="sm:col-span-2">
              <SelectInput value={f.type} onChange={set("type")}>
                {SUPPLIER_TYPES.map((t) => (<option key={t.value} value={t.value}>{t.label}</option>))}
              </SelectInput>
            </Field>
            <Field label="City"><TextInput value={f.city} onChange={set("city")} /></Field>
            <Field label="State"><TextInput value={f.state} onChange={set("state")} /></Field>
            <Field label="Capabilities" hint="Comma separated, e.g. knit tops, private label" className="sm:col-span-2"><TextArea rows={2} value={f.capabilities} onChange={set("capabilities")} /></Field>
            <Field label="Certifications you hold" hint="Comma separated. Shown to retailers as self-declared and not verified by Styllo." className="sm:col-span-2"><TextInput value={f.certifications} onChange={set("certifications")} /></Field>
            <Field label="Typical minimum order quantity" error={errors.moq}><TextInput inputMode="numeric" value={f.moq} onChange={set("moq")} /></Field>
            <Field label="Typical lead time (days)" error={errors.leadTimeDays}><TextInput inputMode="numeric" value={f.leadTimeDays} onChange={set("leadTimeDays")} /></Field>
          </div>
          {error && <Notice tone="error" role="alert">{error}</Notice>}
          <div className="flex flex-wrap items-center gap-3">
            <MirrorButton type="submit" variant="primary" disabled={busy}>{busy ? "Creating account…" : "Create supplier account"}</MirrorButton>
            <Link to="/login?next=/suppliers" className="text-sm text-primary-300 underline-offset-2 hover:underline">Already have an account? Sign in</Link>
          </div>
        </PanelCard>
      </form>
    </div>
  );
}
