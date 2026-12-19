const { loadTenantCatalog } = require("./catalog");

const xmlEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** Public origin used in sitemap URLs. STOREFRONT_PUBLIC_URL wins; otherwise the request's own origin. */
function originFor(req) {
  const fixed = process.env.STOREFRONT_PUBLIC_URL;
  if (fixed && /^https?:\/\/[^\s/]+$/.test(fixed.replace(/\/$/, ""))) return fixed.replace(/\/$/, "");
  const host = String((req && req.get && req.get("host")) || "localhost").replace(/[^A-Za-z0-9.:\-[\]]/g, "");
  return `${(req && req.protocol) || "http"}://${host}`;
}

/** sitemap.xml for ONE tenant: its own pages and its own published products, nothing else. */
async function buildSitemap(ctx, config, origin) {
  const base = `${origin}/store/${config.slug}`;
  const entries = await loadTenantCatalog(ctx, config);
  const urls = [{ loc: base, changefreq: "weekly", priority: "1.0" }, { loc: `${base}/products`, changefreq: "daily", priority: "0.8" }];
  for (const c of config.categories || []) urls.push({ loc: `${base}/products?category=${encodeURIComponent(c.key)}`, changefreq: "weekly", priority: "0.6" });
  for (const { product } of entries) {
    urls.push({ loc: `${base}/product/${product._id}`, lastmod: product.updatedAt ? new Date(product.updatedAt).toISOString().slice(0, 10) : undefined, changefreq: "weekly", priority: "0.7" });
  }
  const body = urls
    .map((u) => `  <url><loc>${xmlEsc(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ""}<changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

/** robots.txt per tenant: cart, checkout and order pages are not for crawlers. */
function buildRobots(config, origin) {
  return [
    "User-agent: *",
    "Allow: /",
    `Disallow: /store/${config.slug}/cart`,
    `Disallow: /store/${config.slug}/checkout`,
    `Disallow: /store/${config.slug}/order`,
    `Sitemap: ${origin}/api/storefront/${config.slug}/sitemap.xml`,
    "",
  ].join("\n");
}

module.exports = { buildSitemap, buildRobots, originFor, xmlEsc };
