import { Link, NavLink, Navigate, useParams } from "react-router-dom";
import { Notice } from "../mirror/ui.jsx";
import { Badge, PageHeader } from "../platform/ui/index.jsx";
import { CodeBlock, DEV_BASE } from "./common.jsx";
import { EVENT_HELP, SCOPE_HELP, SDK_EMBED_HTML, SYNC_BODY_EXAMPLE, WEBHOOK_VERIFY_JS } from "./samples.js";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300";

const PAGES = [
  { slug: "quickstart", label: "Quickstart" },
  { slug: "auth", label: "Authentication" },
  { slug: "endpoints", label: "Endpoints" },
  { slug: "sdk", label: "JavaScript SDK" },
  { slug: "webhooks", label: "Webhooks" },
];

const H2 = ({ children, id }) => (
  <h2 id={id} className="mt-2 font-display text-xl font-bold text-white">{children}</h2>
);
const P = ({ children }) => <p className="max-w-3xl text-sm leading-relaxed text-zinc-300">{children}</p>;
const C = ({ children }) => <code className="rounded bg-white/[0.07] px-1 py-0.5 font-mono text-[0.8em] text-zinc-100">{children}</code>;

function Table({ caption, head, rows }) {
  return (
    <div tabIndex={0} role="region" aria-label={caption} className={`glass overflow-x-auto rounded-2xl ${FOCUS}`}>
      <table className="w-full min-w-max border-collapse text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-white/10 text-xs uppercase tracking-wider text-zinc-500">
            {head.map((h) => (
              <th key={h} scope="col" className="px-4 py-2.5 font-semibold">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]} className="border-b border-white/[0.05] last:border-0">
              {r.map((cell, i) => (
                <td key={i} className="px-4 py-2.5 align-top text-zinc-200">{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Quickstart() {
  return (
    <>
      <H2>1. Create keys</H2>
      <P>Sign in as a merchant owner, open <Link className="underline" to={`${DEV_BASE}/keys`}>API keys</Link> and create a <strong>publishable</strong> key for your storefront and a <strong>secret</strong> key for catalog sync. Add your storefront's origin to the publishable key. The secret key is shown once.</P>
      <H2>2. Sync your catalog</H2>
      <P>Send products from your server with the secret key. Rows are matched by SKU, so you can re-send the same data safely.</P>
      <CodeBlock label="curl" code={`curl -X POST https://YOUR-API-HOST/api/v1/catalog/sync \\
  -H 'Authorization: Bearer sk_test_...' \\
  -H 'Idempotency-Key: nightly-2026-03-01' \\
  -H 'Content-Type: application/json' \\
  -d '${JSON.stringify(SYNC_BODY_EXAMPLE)}'`} />
      <H2>3. Add the try-on button</H2>
      <P>Load the SDK on your product page and call <C>Styllo.tryOn</C> from a click handler. It opens the hosted Styllo Mirror with your product. Your customer's camera, consent and any paid generation happen inside Mirror; your page never receives their photos.</P>
      <CodeBlock label="HTML" code={SDK_EMBED_HTML} />
      <Notice tone="info">
        Want to see it working first? Open the <a className="underline" href="/sdk/demo-store.html">demo store</a> (sample products, clearly labelled) and paste a publishable key.
      </Notice>
      <H2>4. Listen for events (optional)</H2>
      <P>Register a webhook endpoint to hear about catalog syncs, try-on sessions and reservations. See <Link className="underline" to={`${DEV_BASE}/docs/webhooks`}>Webhooks</Link>. Everything here runs in <strong>test mode</strong>.</P>
    </>
  );
}

function Auth() {
  return (
    <>
      <H2>Keys</H2>
      <Table
        caption="Key types"
        head={["Type", "Prefix", "Where", "Can do"]}
        rows={[
          ["Publishable", "pk_test_", "Browsers and mobile apps", "catalog:read, tryon:create. Limited to the key's allowed origins."],
          ["Secret", "sk_test_", "Your server only", "Any scope. Refused when a browser origin other than Styllo's own is sent."],
        ]}
      />
      <P>Send a key as <C>Authorization: Bearer &lt;key&gt;</C>. Keys are hashed at rest (HMAC-SHA256); Styllo cannot show a secret key again. Rotate a key to get a new one (optionally keeping the old one alive for a grace period) or revoke it.</P>
      <H2>Scopes</H2>
      <Table caption="Scopes" head={["Scope", "Grants"]} rows={Object.entries(SCOPE_HELP).map(([k, v]) => [<code key={k}>{k}</code>, v])} />
      <P>A request without the needed scope fails with <C>403 insufficient_scope</C>; publishable keys calling secret-only routes get <C>secret_key_required</C>.</P>
      <H2>Allowed origins</H2>
      <P>Browser calls with a publishable key must come from an origin on its allowlist (exact match, scheme included, no wildcards): <C>403 origin_not_allowed</C> otherwise. Origin checks stop other websites from using your key in a browser; they cannot stop a script that forges the header, which is why publishable keys can only read your published catalog and start try-ons.</P>
      <H2>Rate limits</H2>
      <P>Each key has a token bucket (default 120 requests per minute). Responses carry <C>X-RateLimit-Limit</C> and <C>X-RateLimit-Remaining</C>; when empty you get <C>429 rate_limited</C> with <C>Retry-After</C> seconds.</P>
      <H2>Responses and errors</H2>
      <CodeBlock label="Envelope" code={`// success
{ "success": true, "data": { ... } }
// list
{ "success": true, "data": { "items": [...], "page": 1, "pageSize": 20, "total": 42 } }
// failure
{ "success": false, "error": { "code": "invalid_input", "message": "..." } }`} />
    </>
  );
}

function Endpoints() {
  const rows = [
    ["GET", "/api/v1/me", "any", "The key's type, scopes and merchant."],
    ["GET", "/api/v1/products", "catalog:read", "Your products with variants and real availability. q, category, page, pageSize. Secret keys may add status=draft|all."],
    ["GET", "/api/v1/products/:id", "catalog:read", "One product."],
    ["GET", "/api/v1/variants", "catalog:read", "Variants. sku, productId, page, pageSize."],
    ["GET", "/api/v1/variants/:id", "catalog:read", "One variant."],
    ["POST", "/api/v1/catalog/sync", "catalog:write (secret)", "Upsert up to 200 rows by SKU. Idempotent; per-row results."],
    ["POST", "/api/v1/tryon-sessions", "tryon:create", "Start a try-on. Returns a short-lived session and the Mirror URL."],
    ["GET", "/api/v1/tryon-sessions/:id/context", "none (session id is the secret)", "Product context for the hosted Mirror."],
    ["GET", "/api/v1/usage", "secret", "Your request counters by day, route and outcome."],
    ["GET / POST / DELETE", "/api/v1/webhooks", "webhooks (secret)", "List, register or remove endpoints."],
  ];
  return (
    <>
      <Table caption="Endpoints" head={["Method", "Path", "Needs", "Notes"]} rows={rows.map(([m, p, n, d]) => [m, <code key={p}>{p}</code>, n, d])} />
      <H2>Catalog sync</H2>
      <P>Each row is one variant, identified by <C>sku</C>. New SKUs need <C>name</C> and <C>price</C> (rupees, or <C>pricePaise</C>); rows with the same name and brand become variants of one product. Existing SKUs update only the fields you send. Re-sending identical data returns <C>unchanged</C> for every row. A bad row reports its own error and never blocks the others. Add an <C>Idempotency-Key</C> header to replay the stored result of a retried request. Images must be http(s) URLs. Products are created as <C>published</C> unless you send <C>status: "draft"</C>. Stock levels are not part of sync.</P>
      <CodeBlock label="Request" code={JSON.stringify(SYNC_BODY_EXAMPLE, null, 2)} />
      <CodeBlock label="Response" code={`{
  "success": true,
  "data": {
    "summary": { "received": 2, "created": 2, "updated": 0, "unchanged": 0, "errors": 0 },
    "results": [
      { "index": 0, "sku": "TEE-S-BLK", "status": "created", "productId": "...", "variantId": "..." },
      { "index": 1, "sku": "TEE-M-BLK", "status": "created", "productId": "...", "variantId": "..." }
    ]
  }
}`} />
      <H2>Try-on sessions</H2>
      <P>Pass <C>productId</C> (a Styllo product id or one of your SKUs) and optionally <C>variantId</C>. Stores that are not synced can describe the product themselves with <C>product: {"{ name, category, color, imageUrl }"}</C>. The response holds a session id that expires in 15 minutes and the Mirror URL. No customer image is ever sent to, accepted by or stored by this API.</P>
      <CodeBlock label="Response" code={`{
  "success": true,
  "data": {
    "sessionId": "ts_...",
    "expiresAt": "2026-03-01T10:15:00.000Z",
    "expiresInSec": 900,
    "mirrorPath": "/mirror?session=ts_...",
    "product": { "productId": "...", "name": "Linen Shirt", "category": "shirt", "color": "white", "source": "catalog" }
  }
}`} />
      <Notice tone="info">
        Opening the Mirror does not generate anything. Photo capture, the consent step and the Generate button stay in the hosted Mirror, so no paid generation happens without the shopper's explicit action.
      </Notice>
    </>
  );
}

function Sdk() {
  return (
    <>
      <P>A single dependency-free file (about 8 KB) served at <C>/sdk/styllo.js</C>. It exposes <C>window.Styllo</C> (UMD).</P>
      <CodeBlock label="HTML" code={SDK_EMBED_HTML} />
      <Table
        caption="SDK API"
        head={["Call", "Description"]}
        rows={[
          [<code key="a">Styllo.init({"{ publishableKey, apiBase, mirrorBase?, mode? }"})</code>, "Configure once. Rejects secret keys. mode is 'modal' (default) or 'tab'."],
          [<code key="b">Styllo.tryOn({"{ productId, variantId?, product?, mode? }"})</code>, "Creates a session and opens Mirror. Returns a promise. Call it from a click so tabs are not blocked."],
          [<code key="c">Styllo.on(event, cb)</code>, "Returns an unsubscribe function. Events: ready, session, open, close, error."],
          [<code key="d">Styllo.close()</code>, "Close the modal."],
        ]}
      />
      <H2>Accessibility</H2>
      <P>The modal is a labelled dialog (<C>role="dialog"</C>, <C>aria-modal</C>), keeps Tab inside it, closes on Escape or the 44px Close button, locks page scroll and returns focus to the button that opened it. Prefer <C>mode: "tab"</C> if your page needs a different embedding policy.</P>
      <H2>Privacy</H2>
      <P>The SDK sends only your product id and publishable key to the Styllo API. The shopper's camera, photos and consent live entirely in the hosted Mirror. Embedding requires a page that does not block <C>camera</C> in its Permissions-Policy.</P>
    </>
  );
}

function Webhooks() {
  return (
    <>
      <P>Register an endpoint and Styllo POSTs JSON events to it. Respond with any 2xx within 8 seconds to acknowledge. Anything else counts as a failure.</P>
      <Table caption="Events" head={["Event", "When"]} rows={Object.entries(EVENT_HELP).map(([k, v]) => [<code key={k}>{k}</code>, v])} />
      <CodeBlock label="Payload" code={`{
  "id": "evt_9f2c...",
  "type": "catalog.synced",
  "apiVersion": "v1",
  "createdAt": "2026-03-01T10:00:00.000Z",
  "data": { "received": 2, "created": 2, "updated": 0, "unchanged": 0, "errors": 0 }
}`} />
      <H2>Signature headers</H2>
      <Table
        caption="Headers"
        head={["Header", "Meaning"]}
        rows={[
          [<code key="t">Styllo-Timestamp</code>, "Unix seconds when this attempt was signed (new on every retry)."],
          [<code key="s">Styllo-Signature</code>, "v1=<hex HMAC-SHA256 of \"<timestamp>.<raw body>\" with your endpoint secret>"],
          [<code key="i">Styllo-Event-Id</code>, "Stable across retries. Use it to ignore duplicates."],
          [<code key="e">Styllo-Event-Type</code>, "Same as type in the body."],
          [<code key="a">Styllo-Delivery-Attempt</code>, "1 for the first try."],
        ]}
      />
      <H2>Verify every delivery</H2>
      <P>Check the signature over the raw body, reject timestamps more than 5 minutes away (replay protection) and de-duplicate by event id.</P>
      <CodeBlock label="Node.js" code={WEBHOOK_VERIFY_JS} />
      <H2>Retries</H2>
      <P>Failed deliveries are retried after 10s, 20s, 40s, 80s and 160s (six attempts in total, doubling and capped at one hour). Retries run in the API server's process, so a restart pauses them until the server is back up; you can also retry from the delivery log. Use <C>Send test event</C> in the portal to try your endpoint.</P>
    </>
  );
}

const BODY = { quickstart: Quickstart, auth: Auth, endpoints: Endpoints, sdk: Sdk, webhooks: Webhooks };
const TITLES = {
  quickstart: ["Quickstart", "From zero to a working try-on button in four steps."],
  auth: ["Authentication", "Keys, scopes, origins, rate limits and the response envelope."],
  endpoints: ["Endpoints", "The versioned REST API under /api/v1."],
  sdk: ["JavaScript SDK", "styllo.js: add Styllo try-on to any storefront."],
  webhooks: ["Webhooks", "Signed, retried events with replay protection."],
};

export function DocsNav() {
  return (
    <nav aria-label="Documentation" className="flex flex-wrap gap-1 lg:flex-col">
      {PAGES.map((p) => (
        <NavLink
          key={p.slug}
          to={`${DEV_BASE}/docs/${p.slug}`}
          className={({ isActive }) => `flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold ${FOCUS} ${isActive ? "bg-primary-600/25 text-white ring-1 ring-primary-400/40" : "text-zinc-400 hover:bg-white/[0.05] hover:text-white"}`}
        >
          {p.label}
        </NavLink>
      ))}
    </nav>
  );
}

export default function Docs() {
  const { page = "quickstart" } = useParams();
  const Body = BODY[page];
  if (!Body) return <Navigate to={`${DEV_BASE}/docs/quickstart`} replace />;
  const [title, description] = TITLES[page];
  return (
    <div className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <DocsNav />
      <article className="flex min-w-0 flex-col gap-4">
        <PageHeader eyebrow="Developers" title={title} description={description} actions={<Badge tone="warning">Test mode</Badge>} />
        <Body />
      </article>
    </div>
  );
}
