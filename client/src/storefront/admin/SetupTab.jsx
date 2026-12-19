import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { useApi } from "../../platform/useApi.js";
import { Button, ErrorState, FormField, Notice, PageHeader, PanelCard, SkeletonRows, TextInput } from "../../platform/ui/index.jsx";
import { adminApi } from "../api.js";
import { SaveStatus, SandboxNote, useSave } from "./common.jsx";
import { fileToLogoDataUrl } from "./logo.js";
import ThemeCard from "./ThemeCard.jsx";
import { CategoriesCard, SectionsCard } from "./HomepageCards.jsx";
import { DomainCard, SeoCard } from "./SeoDomainCards.jsx";

function CreateStore() {
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const { saving, error, save } = useSave();
  return (
    <PanelCard eyebrow="Get started" title="Create your storefront">
      <form className="flex max-w-lg flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save(async () => { await adminApi.create({ slug: slug.trim().toLowerCase(), name: name.trim() || undefined }); window.location.reload(); }); }}>
        <FormField label="Store address" hint="Lowercase letters, numbers and hyphens. It cannot be changed later." required>
          <TextInput value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="my-brand" spellCheck={false} maxLength={40} />
        </FormField>
        <FormField label="Store name" hint="Defaults to your business name."><TextInput value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></FormField>
        <SaveStatus error={error} />
        <div><Button type="submit" variant="primary" disabled={saving || slug.trim().length < 3}>{saving ? "Creating…" : "Create storefront"}</Button></div>
      </form>
    </PanelCard>
  );
}

function StatusCard({ config, onSaved }) {
  const { saving, error, saved, save } = useSave();
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <PanelCard eyebrow="Status" title={config.published ? "Your storefront is live" : "Your storefront is a draft"}>
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-zinc-400">{config.published ? "Anyone with the link can browse and place sandbox orders." : "Only you can see it after you publish. Until then shoppers get a 'store isn't available' page."}</p>
        <ul className="flex flex-col gap-1">
          <li><a className="inline-flex items-center gap-1 text-primary-300 underline" href={`/store/${config.slug}`} target="_blank" rel="noreferrer">{origin}/store/{config.slug}<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a></li>
          <li><a className="inline-flex items-center gap-1 text-primary-300 underline" href={`/api/storefront/${config.slug}/sitemap.xml`} target="_blank" rel="noreferrer">sitemap.xml<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a></li>
          <li><a className="inline-flex items-center gap-1 text-primary-300 underline" href={`/api/storefront/${config.slug}/robots.txt`} target="_blank" rel="noreferrer">robots.txt<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a></li>
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant={config.published ? "secondary" : "primary"} disabled={saving} onClick={() => save(async () => onSaved(await adminApi.update({ published: !config.published })))}>{config.published ? "Unpublish" : "Publish storefront"}</Button>
        </div>
        <SaveStatus saved={saved} error={error} />
        <p className="text-xs text-zinc-500">Products shown are your published products in the catalog. Edit them under Products.</p>
      </div>
    </PanelCard>
  );
}

function BrandingCard({ config, onSaved }) {
  const [name, setName] = useState(config.name);
  const [tagline, setTagline] = useState(config.tagline || "");
  const [logo, setLogo] = useState(config.logo || "");
  const [fileError, setFileError] = useState(null);
  const { saving, error, saved, save } = useSave();
  return (
    <PanelCard eyebrow="Branding" title="Name and logo">
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save(async () => onSaved(await adminApi.update({ name: name.trim(), tagline: tagline.trim(), logo }))); }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Store name" required><TextInput value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></FormField>
          <FormField label="Tagline"><TextInput value={tagline} onChange={(e) => setTagline(e.target.value)} maxLength={140} /></FormField>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {logo ? <img src={logo} alt="Current logo" className="h-14 max-w-48 rounded-lg bg-white object-contain p-1" /> : <span className="text-sm text-zinc-500">No logo yet</span>}
          <FormField label="Upload logo" hint="PNG, JPEG or WebP. Resized to fit about 150 KB."><input type="file" accept="image/png,image/jpeg,image/webp" className="text-sm text-zinc-300" onChange={async (e) => { setFileError(null); const f = e.target.files?.[0]; if (!f) return; try { setLogo(await fileToLogoDataUrl(f)); } catch (err) { setFileError(err.message); } }} /></FormField>
          {logo && <Button variant="ghost" onClick={() => setLogo("")}>Remove logo</Button>}
        </div>
        {fileError && <Notice tone="error" role="alert">{fileError}</Notice>}
        <SaveStatus saved={saved} error={error} />
        <div><Button type="submit" variant="primary" disabled={saving || name.trim().length < 2}>{saving ? "Saving…" : "Save branding"}</Button></div>
      </form>
    </PanelCard>
  );
}

const rupees = (paise) => String(Math.round((paise || 0)) / 100);
const toPaise = (v) => Math.round(Number(v || 0) * 100);

function BusinessCard({ config, onSaved }) {
  const t = config.tax || {};
  const b = config.business || {};
  const s = config.shipping || {};
  const [f, setF] = useState({ legalName: b.legalName || "", line1: b.line1 || "", city: b.city || "", state: b.state || t.state || "", pincode: b.pincode || "", phone: b.phone || "", email: b.email || "", gstin: t.gstin || "", ratePercent: String(t.ratePercent ?? 5), flat: rupees(s.flatPaise), freeAbove: rupees(s.freeAbovePaise) });
  const { saving, error, saved, save } = useSave();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <PanelCard eyebrow="Invoices and delivery" title="Business, GST and shipping">
      <form className="flex flex-col gap-3" onSubmit={(e) => {
        e.preventDefault();
        save(async () => onSaved(await adminApi.update({
          business: { legalName: f.legalName, line1: f.line1, city: f.city, state: f.state, pincode: f.pincode, phone: f.phone, email: f.email },
          tax: { gstin: f.gstin.toUpperCase(), ratePercent: Number(f.ratePercent), state: f.state },
          shipping: { flatPaise: toPaise(f.flat), freeAbovePaise: toPaise(f.freeAbove) },
        })));
      }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Legal business name"><TextInput value={f.legalName} onChange={set("legalName")} maxLength={120} /></FormField>
          <FormField label="GSTIN" hint="Optional. Printed on invoices."><TextInput value={f.gstin} onChange={set("gstin")} maxLength={15} spellCheck={false} /></FormField>
          <FormField label="Address"><TextInput value={f.line1} onChange={set("line1")} maxLength={200} /></FormField>
          <FormField label="City"><TextInput value={f.city} onChange={set("city")} maxLength={80} /></FormField>
          <FormField label="State" hint="Decides CGST + SGST (same state) or IGST on invoices."><TextInput value={f.state} onChange={set("state")} maxLength={60} /></FormField>
          <FormField label="PIN code"><TextInput value={f.pincode} onChange={set("pincode")} maxLength={12} /></FormField>
          <FormField label="Phone"><TextInput value={f.phone} onChange={set("phone")} maxLength={30} /></FormField>
          <FormField label="Contact email"><TextInput type="email" value={f.email} onChange={set("email")} maxLength={254} /></FormField>
          <FormField label="GST rate (%)" hint="Your prices include GST; it is carved out on invoices."><TextInput inputMode="numeric" value={f.ratePercent} onChange={set("ratePercent")} /></FormField>
          <FormField label="Flat shipping (₹)" hint="0 means free shipping."><TextInput inputMode="decimal" value={f.flat} onChange={set("flat")} /></FormField>
          <FormField label="Free shipping above (₹)" hint="0 means never waived."><TextInput inputMode="decimal" value={f.freeAbove} onChange={set("freeAbove")} /></FormField>
        </div>
        <Notice tone="info">Sandbox invoices are labelled as test invoices and are not valid tax invoices. Check rates with your accountant before going live.</Notice>
        <SaveStatus saved={saved} error={error} />
        <div><Button type="submit" variant="primary" disabled={saving}>{saving ? "Saving…" : "Save business details"}</Button></div>
      </form>
    </PanelCard>
  );
}

export default function SetupTab() {
  const res = useApi((signal) => adminApi.storefront(signal), []);
  if (res.loading && !res.data) return <SkeletonRows rows={6} label="Loading storefront" />;
  if (res.error) return <ErrorState error={res.error} onRetry={res.reload} title="Couldn't load your storefront" />;
  const { config, plan, domain } = res.data;
  const onSaved = (r) => { res.reload(); return r; };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="White-label store" title="Storefront setup" description="Your own branded shop on top of your Styllo catalog and stock." />
      <SandboxNote />
      {!config ? <CreateStore /> : (
        <>
          <StatusCard config={config} onSaved={onSaved} />
          <BrandingCard key={`b-${config.name}|${config.tagline}|${(config.logo || "").length}`} config={config} onSaved={onSaved} />
          <ThemeCard key={`t-${JSON.stringify(config.theme)}`} config={config} onSaved={onSaved} />
          <SectionsCard key={`s-${JSON.stringify(config.sections)}|${plan.id}`} config={config} plan={plan} onSaved={onSaved} />
          <CategoriesCard key={`c-${JSON.stringify(config.categories)}|${plan.id}`} config={config} plan={plan} onSaved={onSaved} />
          <SeoCard key={`o-${JSON.stringify(config.seo)}|${plan.id}`} config={config} plan={plan} onSaved={onSaved} />
          <DomainCard key={`d-${domain?.name || "none"}|${plan.id}`} config={config} plan={plan} domain={domain} onSaved={onSaved} />
          <BusinessCard key={`x-${JSON.stringify([config.tax, config.business, config.shipping])}`} config={config} onSaved={onSaved} />
        </>
      )}
    </div>
  );
}
