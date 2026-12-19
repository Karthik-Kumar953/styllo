import { useState } from "react";
import { MapPin, Store as StoreIcon } from "lucide-react";
import { api } from "../platform/apiClient.js";
import { Badge, EmptyState, ErrorState, FormField, Modal, PageHeader, SkeletonRows, TextInput } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { DAYS, normalizeHours, serializeHours, validateHours } from "./hours.js";
import { idOf, useStores } from "./common.jsx";
import { isValidLatLng } from "../marketplace/geo.js";

const EMPTY = { name: "", address: "", city: "", phone: "", lat: "", lng: "", hours: normalizeHours(undefined), _rawHours: [] };

function toForm(store) {
  return {
    name: store.name ?? "",
    address: store.address ?? "",
    city: store.city ?? "",
    phone: store.phone ?? "",
    lat: store.lat ?? store.location?.lat ?? "",
    lng: store.lng ?? store.location?.lng ?? "",
    hours: normalizeHours(store.hours ?? store.openingHours),
    _rawHours: store.hours ?? store.openingHours ?? [],
  };
}

export default function Stores() {
  const { stores, loading, error, reload } = useStores();
  const [editing, setEditing] = useState(null); // null | { id?: string, form }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Merchant"
        title="Stores"
        description="Each branch holds its own stock. Shoppers see the address and opening hours you enter here."
        actions={
          <MirrorButton variant="primary" onClick={() => setEditing({ form: { ...EMPTY, hours: normalizeHours(undefined) } })}>
            Add store
          </MirrorButton>
        }
      />
      {loading && <SkeletonRows rows={3} label="Loading stores" />}
      {error && <ErrorState error={error} onRetry={reload} />}
      {!loading && !error && stores.length === 0 && (
        <EmptyState
          icon={StoreIcon}
          title="No stores yet"
          description="Add your first branch so you can track stock and take reservations."
          action={
            <MirrorButton variant="primary" onClick={() => setEditing({ form: { ...EMPTY, hours: normalizeHours(undefined) } })}>
              Add store
            </MirrorButton>
          }
        />
      )}
      <ul className="grid gap-3 md:grid-cols-2">
        {stores.map((s) => (
          <li key={idOf(s)} className="glass flex flex-col gap-3 rounded-2xl p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-display text-lg font-semibold text-white">{s.name}</h2>
                <p className="mt-1 flex items-start gap-1.5 text-sm text-zinc-400">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{[s.address, s.city].filter(Boolean).join(", ") || "No address yet"}</span>
                </p>
              </div>
              {s.demo && <Badge tone="warning">Demo data</Badge>}
            </div>
            <p className="text-xs text-zinc-500">
              {isValidLatLng(Number(s.lat), Number(s.lng))
                ? `Location ${Number(s.lat).toFixed(4)}, ${Number(s.lng).toFixed(4)}`
                : "No map location. Add coordinates so shoppers can find the nearest store."}
            </p>
            <div>
              <MirrorButton variant="secondary" onClick={() => setEditing({ id: idOf(s), form: toForm(s) })}>
                Edit
              </MirrorButton>
            </div>
          </li>
        ))}
      </ul>
      {editing && (
        <StoreModal
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function StoreModal({ editing, onClose, onSaved }) {
  const [form, setForm] = useState(editing.form);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setDay = (day, patch) => setForm((f) => ({ ...f, hours: f.hours.map((h) => (h.day === day ? { ...h, ...patch } : h)) }));

  async function submit(e) {
    e.preventDefault();
    const errs = {};
    if (!form.name.trim()) errs.name = "Enter a store name.";
    if (!form.address.trim()) errs.address = "Enter the street address.";
    const hasLat = String(form.lat).trim() !== "";
    const hasLng = String(form.lng).trim() !== "";
    if (hasLat !== hasLng) errs.lat = "Enter both latitude and longitude, or neither.";
    else if (hasLat && !isValidLatLng(Number(form.lat), Number(form.lng))) errs.lat = "Latitude is -90 to 90 and longitude -180 to 180.";
    const hourErrs = validateHours(form.hours);
    setErrors({ ...errs, hours: hourErrs });
    if (Object.keys(errs).length || Object.keys(hourErrs).length) return;

    const body = {
      name: form.name.trim(),
      address: form.address.trim(),
      city: form.city.trim() || undefined,
      phone: form.phone.trim() || undefined,
      hours: serializeHours(form.hours, form._rawHours),
      ...(hasLat ? { lat: Number(form.lat), lng: Number(form.lng) } : {}),
    };
    setSaving(true);
    setFormError(null);
    try {
      if (editing.id) await api.put(`/api/merchant/stores/${editing.id}`, body);
      else await api.post("/api/merchant/stores", body);
      onSaved();
    } catch (err) {
      setFormError(err.message);
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={editing.id ? "Edit store" : "Add store"}
      footer={
        <>
          <MirrorButton variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </MirrorButton>
          <MirrorButton variant="primary" type="submit" form="store-form" disabled={saving}>
            {saving ? "Saving…" : "Save store"}
          </MirrorButton>
        </>
      }
    >
      <form id="store-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <FormField label="Store name" required error={errors.name}>
          <TextInput value={form.name} onChange={set("name")} />
        </FormField>
        <FormField label="Street address" required error={errors.address}>
          <TextInput value={form.address} onChange={set("address")} autoComplete="street-address" />
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="City">
            <TextInput value={form.city} onChange={set("city")} />
          </FormField>
          <FormField label="Phone">
            <TextInput type="tel" value={form.phone} onChange={set("phone")} />
          </FormField>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Latitude" error={errors.lat} hint="From a maps app. Optional.">
            <TextInput inputMode="decimal" value={form.lat} onChange={set("lat")} placeholder="17.3850" />
          </FormField>
          <FormField label="Longitude">
            <TextInput inputMode="decimal" value={form.lng} onChange={set("lng")} placeholder="78.4867" />
          </FormField>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-xs font-semibold text-zinc-300">Opening hours</legend>
          {form.hours.map((h) => {
            const label = DAYS.find((d) => d.key === h.day).label;
            return (
              <div key={h.day} className="flex flex-wrap items-center gap-2">
                <span className="w-24 text-sm text-zinc-300">{label}</span>
                <label className="flex min-h-11 items-center gap-2 text-sm text-zinc-400">
                  <input
                    type="checkbox"
                    checked={h.closed}
                    onChange={(e) => setDay(h.day, { closed: e.target.checked })}
                    className="h-4 w-4 accent-primary-500"
                  />
                  Closed
                </label>
                {!h.closed && (
                  <>
                    <TextInput
                      type="time"
                      aria-label={`${label} opens`}
                      value={h.open}
                      onChange={(e) => setDay(h.day, { open: e.target.value })}
                      className="w-32"
                    />
                    <span className="text-zinc-500" aria-hidden="true">to</span>
                    <TextInput
                      type="time"
                      aria-label={`${label} closes`}
                      value={h.close}
                      onChange={(e) => setDay(h.day, { close: e.target.value })}
                      className="w-32"
                    />
                  </>
                )}
                {errors.hours?.[h.day] && (
                  <span role="alert" className="text-xs text-red-300">
                    {errors.hours[h.day]}
                  </span>
                )}
              </div>
            );
          })}
        </fieldset>
        {formError && (
          <Notice tone="error" role="alert">
            {formError}
          </Notice>
        )}
      </form>
    </Modal>
  );
}
