import { Link } from "react-router-dom";
import { useApi } from "../platform/useApi.js";
import { storeApi } from "./api.js";
import { storePath, useStore } from "./StoreContext.jsx";
import { SfLinkButton, Spinner } from "./ui.jsx";
import ProductCard from "./ProductCard.jsx";
import { useDocumentMeta } from "./useDocumentMeta.js";

function ctaPath(slug, target) {
  if (target === "cart") return storePath(slug, "/cart");
  if (typeof target === "string" && target.startsWith("category:")) return storePath(slug, `/products?category=${encodeURIComponent(target.slice(9))}`);
  return storePath(slug, "/products");
}

function Hero({ section }) {
  const { slug } = useStore();
  return (
    <section aria-label={section.title || "Welcome"} className="relative overflow-hidden rounded-2xl" style={{ background: "var(--sf-surface)" }}>
      {section.imageUrl && <img src={section.imageUrl} alt="" className="absolute inset-0 h-full w-full object-cover opacity-30" />}
      <div className="relative flex flex-col items-start gap-4 px-6 py-14 sm:px-12 sm:py-20">
        {section.title && <h1 className="max-w-2xl text-3xl font-extrabold sm:text-5xl">{section.title}</h1>}
        {section.text && <p className="max-w-xl text-base sm:text-lg">{section.text}</p>}
        {section.ctaLabel && <SfLinkButton to={ctaPath(slug, section.ctaTarget)}>{section.ctaLabel}</SfLinkButton>}
      </div>
    </section>
  );
}

function Banner({ section }) {
  const { slug } = useStore();
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-5 py-4" style={{ background: "var(--sf-accent)", color: "var(--sf-on-accent)" }}>
      <div>
        {section.title && <h2 className="text-lg font-bold">{section.title}</h2>}
        {section.text && <p className="text-sm">{section.text}</p>}
      </div>
      {section.ctaLabel && <SfLinkButton to={ctaPath(slug, section.ctaTarget)} variant="secondary" style={{ color: "inherit", borderColor: "currentColor" }}>{section.ctaLabel}</SfLinkButton>}
    </section>
  );
}

function TextBlock({ section }) {
  return (
    <section className="max-w-3xl">
      {section.title && <h2 className="mb-2 text-2xl font-bold">{section.title}</h2>}
      {section.text && <p className="leading-relaxed">{section.text}</p>}
    </section>
  );
}

function Featured({ section }) {
  const { slug } = useStore();
  const res = useApi((signal) => storeApi.products(slug, { category: section.category || undefined, pageSize: 24 }, signal), [slug, section.category]);
  const ids = new Set(section.productIds || []);
  let items = res.data?.items || [];
  if (ids.size) items = items.filter((i) => ids.has(i.productId));
  items = items.slice(0, 8);
  return (
    <section aria-label={section.title || "Featured"}>
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 className="text-2xl font-bold">{section.title || "Featured"}</h2>
        <Link to={storePath(slug, "/products")} className="text-sm font-semibold underline">View all</Link>
      </div>
      {res.loading ? <Spinner label="Loading products" /> : items.length ? (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((i) => <li key={i.productId}><ProductCard item={i} /></li>)}
        </ul>
      ) : <p className="text-sm opacity-80">Nothing to show yet.</p>}
    </section>
  );
}

function Categories({ section }) {
  const { slug, config } = useStore();
  if (!config.categories.length) return null;
  return (
    <section aria-label={section.title || "Categories"}>
      <h2 className="mb-3 text-2xl font-bold">{section.title || "Shop by category"}</h2>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {config.categories.map((c) => (
          <li key={c.key}>
            <Link to={storePath(slug, `/products?category=${encodeURIComponent(c.key)}`)} className="flex min-h-20 flex-col justify-center rounded-xl p-4 no-underline" style={{ background: "var(--sf-surface)" }}>
              <span className="font-bold">{c.label}</span>
              {c.description && <span className="text-xs opacity-80">{c.description}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const RENDER = { hero: Hero, banner: Banner, text: TextBlock, featured: Featured, categories: Categories };

export default function HomePage() {
  const { config } = useStore();
  const seo = config.seo?.home || {};
  useDocumentMeta(seo.title || `${config.name}${config.tagline ? ` — ${config.tagline}` : ""}`, seo.description || config.tagline || `Shop ${config.name}.`);
  return (
    <div className="flex flex-col gap-10">
      {config.sections.map((s) => {
        const C = RENDER[s.type];
        return C ? <C key={s.id} section={s} /> : null;
      })}
      {!config.sections.length && <p className="py-16 text-center opacity-80">Welcome to {config.name}.</p>}
    </div>
  );
}
