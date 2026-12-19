const crypto = require("crypto");
const { E } = require("../commerce/errors");
const { str, isPlainObject } = require("../commerce/validate");
const { getStore } = require("./store");
const { planError } = require("./configService");

const HOST_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const BLOCKED = /(^|\.)(localhost|local|internal|invalid|example|test)$/;

const cnameTarget = () => process.env.STOREFRONT_CNAME_TARGET || "stores.styllo.example";

function instructionsFor(domain) {
  return [
    `Add a TXT record: host "${domain.verification.txtHost}", value "${domain.verification.txtValue}".`,
    `Add a CNAME record: host "${domain.name}" (or "www"), pointing to "${domain.cname.target}".`,
    "DNS changes can take up to 48 hours to spread.",
    "This build records your domain and shows these instructions only. It does not look up DNS, issue certificates or route traffic, so the status stays \"pending_dns\".",
  ];
}

function domainView(domain) {
  if (!domain) return null;
  return { ...domain, instructions: instructionsFor(domain) };
}

/** Save the custom-domain record for a storefront. Paid-plan feature; records only, no real DNS. */
async function setDomain(ctx, config, plan, body) {
  if (!plan.features.customDomain) throw planError("a custom domain", plan);
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const name = str(body.domain, { name: "domain", required: true, lower: true, max: 253 });
  if (!HOST_RE.test(name) || BLOCKED.test(name)) throw E.badRequest("domain must be a public host name such as shop.example.com.");
  const domain = {
    name,
    status: "pending_dns",
    createdAt: ctx.now(),
    verification: { type: "TXT", txtHost: `_styllo-verify.${name}`, txtValue: `styllo-verify=${crypto.randomBytes(12).toString("hex")}` },
    cname: { host: name, target: cnameTarget() },
  };
  try {
    const updated = await getStore(ctx).update("configs", { _id: config._id }, { set: { domain, domainName: name } });
    return domainView(updated.domain);
  } catch (err) {
    if (err.code === "duplicate") throw E.conflict("domain_taken", "That domain is already connected to another storefront.");
    throw err;
  }
}

async function clearDomain(ctx, config) {
  const { domain } = config;
  // domainName must leave the unique index, so it is set to null rather than left behind.
  await getStore(ctx).update("configs", { _id: config._id }, { set: { domain: null, domainName: null } });
  return { removed: Boolean(domain) };
}

module.exports = { setDomain, clearDomain, domainView, HOST_RE };
