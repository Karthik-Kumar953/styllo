const express = require("express");

/**
 * Body-size policy and baseline response headers for the API process (no dependencies).
 *
 * express.json() only parses a body once: whichever parser runs first decides the limit, so a generous
 * global parser would silently defeat the small limits that routers declare for themselves.
 */

// Routers that mount their own express.json() with a deliberate limit (see each router file): skip the global parser.
const OWN_PARSER = /^\/api\/(auth|merchant|marketplace|kiosk|wardrobe|suppliers|developer|storefront|stylist)(\/|$)/i;
// Routes that really carry photos in the JSON body and have no parser of their own.
const LARGE_BODY = /^\/api\/(mirror|analyze(-[a-z]+)?|decode-outfit(-image)?|trends)(\/|$)/i;

const SMALL_LIMIT = "200kb";
const LARGE_LIMIT = "10mb";

function createBodyParsers({ smallLimit = SMALL_LIMIT, largeLimit = LARGE_LIMIT } = {}) {
  const small = express.json({ limit: smallLimit });
  const large = express.json({ limit: largeLimit });
  return function bodyParsers(req, res, next) {
    if (OWN_PARSER.test(req.path)) return next();
    return (LARGE_BODY.test(req.path) ? large : small)(req, res, next);
  };
}

/** True for the SDK's iframe load of the try-on page (`/mirror?...&embed=1`), the one page meant to be framed cross-origin. */
function isEmbedRequest(req) {
  return /^\/mirror(\/|$)/i.test(req.path) && req.query && req.query.embed === "1";
}

/**
 * nosniff + referrer policy everywhere; the served app (anything outside /api) may only be framed by its
 * own origin, except the SDK's embed page. Deliberately no full CSP: it would need to track Vite's assets.
 */
function securityHeaders() {
  return function headers(req, res, next) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    if (!/^\/api(\/|$)/i.test(req.path) && !isEmbedRequest(req)) {
      res.setHeader("Content-Security-Policy", "frame-ancestors 'self'");
      res.setHeader("X-Frame-Options", "SAMEORIGIN");
    }
    next();
  };
}

module.exports = { createBodyParsers, securityHeaders, isEmbedRequest, OWN_PARSER, LARGE_BODY };
