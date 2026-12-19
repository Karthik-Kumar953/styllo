require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const express = require("express");
const path = require("path");
const { env } = require("./src/config/env");
const { createCors } = require("./src/middleware/cors");
const { createApiRateLimits } = require("./src/middleware/rateLimit");
const { apiNotFound, errorHandler } = require("./src/middleware/errorHandler");
const { createBodyParsers, securityHeaders } = require("./src/middleware/httpHardening");
const analyzeRoutes = require("./src/routes/analyze");
const adminRoutes = require("./src/routes/admin");
const { createMirrorRouter } = require("./src/routes/mirror");
const { connectDB } = require("./src/config/db");

const app = express();
const PORT = env.PORT;

// Honor X-Forwarded-For only when explicitly told how many proxies sit in front (per-IP rate limits need the real client IP).
if (process.env.TRUST_PROXY) app.set("trust proxy", Number.isNaN(Number(process.env.TRUST_PROXY)) ? process.env.TRUST_PROXY : Number(process.env.TRUST_PROXY));
app.disable("x-powered-by");
app.use(securityHeaders());

// M6B public developer API: does its own per-key CORS (origin allowlists) and per-key rate limits,
// so it is mounted before the first-party CORS and /api limiters.
app.use("/api/v1", require("./src/routes/developer").createPublicApiRouter());
app.use(createCors());
// Rate-limit before parsing so oversized/garbage bodies are counted too.
app.use("/api", createApiRateLimits({ aiMax: env.RATE_LIMIT_AI_PER_MIN, generalMax: env.RATE_LIMIT_GENERAL_PER_MIN }));
// Small default body limit; only the photo routes get 10 MB and routers with their own parser keep theirs (see httpHardening).
app.use(createBodyParsers());

// API Routes
app.use("/api", analyzeRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/mirror", createMirrorRouter()); // Styllo 2.0 try-on preview
app.use("/api/stylist", require("./src/routes/stylist").createStylistRouter()); // M2A conversational stylist
// M4/M4B/M5 commerce (COMMERCE_STORE=memory runs without MongoDB; AUTH_SECRET required in production)
app.use("/api/auth", require("./src/routes/auth").createAuthRouter());
app.use("/api/merchant", require("./src/routes/merchant").createMerchantRouter());
app.use("/api/marketplace", require("./src/routes/marketplace").createMarketplaceRouter());
app.use("/api/analytics", require("./src/routes/analytics").createAnalyticsRouter()); // M8 BI (admin / merchant scoped)
app.use("/api/kiosk", require("./src/routes/kiosk").createKioskRouter()); // M5B smart-mirror kiosk + QR handoff
app.use("/api/wardrobe", require("./src/routes/wardrobe").createWardrobeRouter()); // M3 digital wardrobe
app.use("/api/suppliers", require("./src/routes/suppliers").createSuppliersRouter()); // M7 supplier network
app.use("/api/developer", require("./src/routes/developer").createDeveloperRouter()); // M6B key management
app.use("/api/storefront", require("./src/routes/storefront").createStorefrontRouter()); // M6 white-label storefront (sandbox payments only)

// Health check
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// Unknown /api routes -> JSON 404 (must come after every /api mount and before the SPA fallback)
app.use("/api", apiNotFound);

// ── Production: serve React client build ──
if (env.isProduction) {
  const clientDist = path.join(__dirname, "../client/dist");
  app.use(express.static(clientDist));

  // All non-API routes → React's index.html (client-side routing)
  app.get("*", (req, res) => {
    res.sendFile(path.join(clientDist, "index.html"));
  });
}

app.use(errorHandler);

// Connect to MongoDB. A failure must not take the server down: DB-backed routes degrade instead.
connectDB().catch((err) => {
  console.error(`MongoDB unavailable at startup (${err?.name || "Error"}); continuing without it. DB-backed routes will retry on demand.`);
});

process.on("unhandledRejection", (reason) => {
  console.error(`Unhandled promise rejection (${reason?.name || typeof reason})`);
});

app.listen(PORT, () => {
  console.log(`✨ Styllo API running on port ${PORT}`);
  // Production only: say early (reason only, never the value) when ADMIN_TOKEN would be refused.
  const adminProblem = require("./src/middleware/adminAuth").adminTokenProblem();
  if (adminProblem) console.warn(`[admin] ${adminProblem}; admin routes will answer 503 until it is fixed.`);
  // Resume persisted webhook retries after a restart (never throws; delivery never blocks requests).
  require("./src/services/developer/kit").startWebhookDispatcher().catch(() => {});
});
