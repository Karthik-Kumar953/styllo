/* Test fixtures: per-test isolated context (Playwright default), console/network diagnostics that fail the
 * test on anything unexpected, sign-in helpers, and the explicit simulated boundaries. */
const base = require("@playwright/test");
const { getState, demo } = require("./state");

const IGNORED_FAILED_REQUEST = /net::ERR_ABORTED|NS_BINDING_ABORTED/;

// Known baseline defect (reported, not hidden): client/index.html links /vite.svg, which is not shipped.
const KNOWN_BASELINE = [/\/vite\.svg -> 404/];

const test = base.test.extend({
  /** Patterns (RegExp) for console errors / failed requests a test knowingly provokes. */
  diag: [
    async ({ page }, use, testInfo) => {
      const allowed = [...KNOWN_BASELINE];
      const issues = [];
      const matchesAllowed = (text) => allowed.some((re) => re.test(text));
      page.on("console", (m) => {
        // Chrome's generic "Failed to load resource" line has no URL; the http4xx/5xx issue below names it.
        if (m.type() === "error" && !/^Failed to load resource/.test(m.text())) issues.push({ kind: "console.error", text: m.text(), allow: () => matchesAllowed(m.text()) });
      });
      page.on("pageerror", (e) => issues.push({ kind: "pageerror", text: String(e && e.message), allow: () => matchesAllowed(String(e && e.message)) }));
      page.on("requestfailed", (r) => {
        const err = (r.failure() && r.failure().errorText) || "failed";
        if (IGNORED_FAILED_REQUEST.test(err)) return;
        const text = `${r.method()} ${r.url()} ${err}`;
        issues.push({ kind: "requestfailed", text, allow: () => matchesAllowed(text) });
      });
      page.on("response", (r) => {
        if (r.status() >= 400) {
          const text = `${r.request().method()} ${r.url()} -> ${r.status()}`;
          issues.push({ kind: r.status() >= 500 ? "http5xx" : "http4xx", text, allow: () => matchesAllowed(text) });
        }
      });
      const api = {
        allow: (...res) => allowed.push(...res),
        issues: () => issues.filter((i) => !i.allow()),
      };
      await use(api);
      const unexpected = api.issues();
      if (unexpected.length) {
        await testInfo.attach("unexpected-diagnostics", {
          body: unexpected.map((i) => `${i.kind}: ${i.text}`).join("\n"),
          contentType: "text/plain",
        });
      }
      base.expect(
        unexpected.map((i) => `${i.kind}: ${i.text}`),
        "unexpected console errors / failed requests",
      ).toEqual([]);
    },
    { auto: true },
  ],
});

/** Sign in through the real login form. */
async function signIn(page, email, password = demo.password(), { next } = {}) {
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).first().fill(password);
  await page.getByRole("button", { name: /^sign in$|^log in$|^continue$/i }).click();
}

/** Sign in against the API and seed the SPA session, bypassing the form (for set-up steps). */
async function apiLogin(email, password = demo.password()) {
  const res = await fetch(`${getState().apiUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json();
  if (!res.ok || !body.success) throw new Error(`API login failed for ${email}: ${res.status}`);
  return body.data;
}

/**
 * SIMULATED SPEECH: replaces window.SpeechRecognition with a fake that emits the given phrases.
 * Call before navigation (addInitScript). Tests using it must say "simulated speech" in their title.
 */
async function installFakeSpeech(page, phrases = ["show me a kurta for a wedding"]) {
  await page.addInitScript((spoken) => {
    class FakeSpeechRecognition extends EventTarget {
      constructor() {
        super();
        this.lang = "en-IN";
        this.continuous = false;
        this.interimResults = false;
        this.onresult = null;
        this.onend = null;
        this.onerror = null;
        this.onstart = null;
      }
      start() {
        queueMicrotask(() => this.onstart && this.onstart(new Event("start")));
        setTimeout(() => {
          const transcript = spoken[0];
          const result = [{ transcript, confidence: 0.95 }];
          result.isFinal = true;
          const ev = new Event("result");
          ev.resultIndex = 0;
          ev.results = [result];
          this.onresult && this.onresult(ev);
          this.dispatchEvent(ev);
          this.onend && this.onend(new Event("end"));
        }, 150);
      }
      stop() { this.onend && this.onend(new Event("end")); }
      abort() { this.onend && this.onend(new Event("end")); }
    }
    window.SpeechRecognition = FakeSpeechRecognition;
    window.webkitSpeechRecognition = FakeSpeechRecognition;
  }, phrases);
}

/** Camera permission denied: getUserMedia rejects with NotAllowedError (a REAL browser denial path is not scriptable). */
async function denyCamera(page) {
  await page.addInitScript(() => {
    const err = () => Promise.reject(Object.assign(new DOMException("Permission denied", "NotAllowedError")));
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = err;
  });
}

module.exports = { test, expect: base.expect, signIn, apiLogin, installFakeSpeech, denyCamera, demo, getState };
