// Manual one-call Groq check (costs one tiny generation). For a free check use: node scripts/smoke-providers.js --live-free
// `node --test` run from server/ discovers this file by name; it must never make a paid call from a test run.
// Runs only when started directly (node test-groq.js): never when the test runner spawns it (NODE_TEST_CONTEXT)
// or loads it in-process (--test-isolation=none: detected from the runner's own --test flags).
const underTestRunner = Boolean(process.env.NODE_TEST_CONTEXT) || process.execArgv.some((x) => x === "--test" || x.startsWith("--test-")) || process.argv.includes("--test");
if (require.main !== module || underTestRunner) {
  console.log("test-groq.js is a manual script: skipped under node --test (run it directly with: node test-groq.js).");
} else {
  main();
}

function main() {
  require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
  const Groq = require("groq-sdk");
  const { env } = require("./src/config/env");

  const key = env.GROQ_API_KEY;
  const model = env.GROQ_TEXT_MODEL;

  console.log("GROQ_API_KEY:", key ? `SET (${key.length} chars)` : "NOT SET");
  console.log(`Testing Groq API with model: ${model}\n`);
  if (!key) process.exit(1);

  const groq = new Groq({ apiKey: key, maxRetries: 0, timeout: 30000 });

  groq.chat.completions.create({
    messages: [{ role: "user", content: "Reply with valid JSON only: {\"status\": \"ok\"}" }],
    model,
    response_format: { type: "json_object" },
    max_tokens: 50,
  }).then((r) => {
    console.log("Groq API working.");
    console.log("Response:", r.choices[0].message.content);
    process.exit(0);
  }).catch((err) => {
    console.error("Groq API failed:", err.message);
    if (err.status) console.error("HTTP Status:", err.status);
    if (err.status === 401 || err.status === 403) console.error("The key was rejected. Check GROQ_API_KEY.");
    if (err.status === 404) console.error("Model not available to this key. Run: node scripts/smoke-providers.js --live-free");
    process.exit(1);
  });
}
