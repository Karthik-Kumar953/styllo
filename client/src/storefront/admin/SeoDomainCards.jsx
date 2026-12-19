import { useState } from "react";
import { Button, FormField, Notice, PanelCard, TextArea, TextInput } from "../../platform/ui/index.jsx";
import { adminApi } from "../api.js";
import { SaveStatus, useSave } from "./common.jsx";

const PAGES = [["home", "Home page"], ["products", "Shop page"], ["cart", "Cart page"]];

export function SeoCard({ config, plan, onSaved }) {
  const [seo, setSeo] = useState(() => Object.fromEntries(PAGES.map(([k]) => [k, { title: config.seo?.[k]?.title || "", description: config.seo?.[k]?.description || "" }])));
  const { saving, error, saved, save } = useSave();
  const set = (page, key, value) => setSeo((s) => ({ ...s, [page]: { ...s[page], [key]: value } }));
  const perPage = plan.features.seoPerPage;
  return (
    <PanelCard eyebrow="Search" title="SEO titles and descriptions">
      <div className="flex flex-col gap-4">
        {!perPage && <Notice tone="info">The {plan.name} plan lets you edit the home page only. Product pages use the product name and description. Upgrade (sandbox) to edit every page.</Notice>}
        {PAGES.map(([page, label]) => {
          const locked = page !== "home" && !perPage;
          return (
            <fieldset key={page} disabled={locked} className="grid gap-3 disabled:opacity-50">
              <legend className="mb-1 text-sm font-semibold text-white">{label}</legend>
              <FormField label="Title" hint={`${seo[page].title.length}/70 characters. Around 50-60 reads best in search results.`}><TextInput value={seo[page].title} maxLength={70} onChange={(e) => set(page, "title", e.target.value)} /></FormField>
              <FormField label="Description" hint={`${seo[page].description.length}/200 characters.`}><TextArea value={seo[page].description} maxLength={200} onChange={(e) => set(page, "description", e.target.value)} /></FormField>
            </fieldset>
          );
        })}
        <div>
          <Button variant="primary" disabled={saving} onClick={() => save(async () => onSaved(await adminApi.update({ seo: Object.fromEntries(PAGES.filter(([p]) => p === "home" || perPage).map(([p]) => [p, seo[p]])) })))}>{saving ? "Saving…" : "Save SEO"}</Button>
        </div>
        <SaveStatus saved={saved} error={error} />
        <p className="text-xs text-zinc-500">Each storefront gets its own sitemap.xml and robots.txt, linked in the status card above.</p>
      </div>
    </PanelCard>
  );
}

export function DomainCard({ config, plan, domain, onSaved }) {
  const [value, setValue] = useState(domain?.name || "");
  const { saving, error, saved, save } = useSave();
  const allowed = plan.features.customDomain;
  return (
    <PanelCard eyebrow="Domain" title="Custom domain">
      <div className="flex flex-col gap-3">
        {!allowed && <Notice tone="info">Custom domains need the Pro or Enterprise plan (sandbox upgrade on the Plan tab). Your store stays available at /store/{config.slug}.</Notice>}
        <Notice tone="warning" role="note">This build only records your domain and shows DNS instructions. It does not check DNS, issue certificates or route traffic, so the status stays "pending_dns".</Notice>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); save(async () => onSaved(await adminApi.setDomain(value.trim()))); }}>
          <FormField label="Domain" hint="For example shop.yourbrand.com" className="min-w-64 flex-1"><TextInput value={value} onChange={(e) => setValue(e.target.value)} disabled={!allowed} placeholder="shop.yourbrand.com" spellCheck={false} /></FormField>
          <Button type="submit" variant="primary" disabled={saving || !allowed || !value.trim()}>{saving ? "Saving…" : "Save domain"}</Button>
          {domain && <Button variant="danger" disabled={saving} onClick={() => save(async () => { await adminApi.clearDomain(); setValue(""); onSaved(); })}>Remove</Button>}
        </form>
        <SaveStatus saved={saved} error={error} />
        {domain && (
          <div className="rounded-xl border border-white/10 p-3 text-sm">
            <p className="mb-2 font-semibold text-white">{domain.name} — status: {domain.status}</p>
            <ol className="list-decimal space-y-1 pl-5 text-zinc-300">{domain.instructions.map((l) => <li key={l}>{l}</li>)}</ol>
            <dl className="mt-3 grid gap-1 font-mono text-xs text-zinc-400">
              <div><dt className="inline text-zinc-500">TXT host: </dt><dd className="inline break-all">{domain.verification.txtHost}</dd></div>
              <div><dt className="inline text-zinc-500">TXT value: </dt><dd className="inline break-all">{domain.verification.txtValue}</dd></div>
              <div><dt className="inline text-zinc-500">CNAME target: </dt><dd className="inline break-all">{domain.cname.target}</dd></div>
            </dl>
          </div>
        )}
      </div>
    </PanelCard>
  );
}
