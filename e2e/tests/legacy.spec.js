// Legacy analyzer journeys. Mode labels in test names:
//   [no AI]           the API runs with no Groq key, so AI endpoints answer AI_NOT_CONFIGURED
//   [simulated camera] Chrome fake media device (synthetic test pattern, no real camera)
//   [stubbed AI]      the browser is handed a synthetic analysis body; no model is involved
const { test, expect, denyCamera } = require("../support/fixtures");

const AI_ENDPOINTS = /\/api\/(analyze|analyze-text|analyze-form|decode-outfit|decode-outfit-image|trends)\b.* -> (5\d\d|4\d\d)/;

const SYNTHETIC_ANALYSIS = {
  success: true,
  recommendations: {
    recommendedColors: [
      { color: "Teal", hex: "#008080", reason: "synthetic" },
      { color: "Mustard", hex: "#e1ad01", reason: "synthetic" },
      { color: "Navy", hex: "#001f3f", reason: "synthetic" },
    ],
    avoidColors: [{ color: "Neon", hex: "#39ff14", reason: "synthetic" }],
    outfitSuggestions: [{ name: "Synthetic smart casual", description: "Test outfit", items: ["Navy shirt", "Grey chinos"], occasion: "Office" }],
    accessories: [{ item: "Watch", recommendation: "Steel" }],
    hairstyleTips: [{ style: "Crop", why: "synthetic" }],
    explanation: "Synthetic test explanation.",
    styleDNA: {
      archetype: "The Synthetic Minimalist",
      tagline: "Built for tests",
      colorSeason: "Autumn",
      seasonDescription: "Synthetic.",
      metalMatch: "Gold",
      bestFabrics: ["Linen", "Cotton", "Wool"],
      styleScore: 82,
      celebrityMatch: "Test Icon",
      signaturePattern: "Solid Tones",
    },
  },
};

test.describe("legacy landing and analyzer", () => {
  test("landing exposes the platform: Shop, Stylist, Mirror, Wardrobe, Sign in @mobile @edge", async ({ page, isMobile }) => {
    await page.goto("/");
    if (isMobile) await page.getByRole("button", { name: /open menu/i }).click();
    for (const name of ["Shop", "Stylist", "Mirror", "Wardrobe", "Sign in"]) {
      await expect(page.getByRole("link", { name, exact: true }).first(), `${name} link`).toBeVisible();
    }
    await page.getByRole("link", { name: "Shop", exact: true }).first().click();
    await expect(page).toHaveURL(/\/shop/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("mobile menu toggle has an accessible name and a 44px target @mobile", async ({ page, isMobile }) => {
    test.skip(!isMobile, "mobile-only layout");
    await page.goto("/");
    const toggle = page.getByRole("button", { name: /open menu/i });
    const box = await toggle.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await toggle.click();
    await expect(page.getByRole("button", { name: /close menu/i })).toHaveAttribute("aria-expanded", "true");
  });

  test("landing to analyzer lists every input mode @mobile", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Analyze My Style" }).click();
    await expect(page).toHaveURL(/\/analyze$/);
    for (const name of [/Live Camera/, /Upload Photo/, /Text Prompt/, /Style Form/, /Decode Outfit/, /Trend Radar/, /Mirror/]) {
      await expect(page.getByRole("button", { name })).toBeVisible();
    }
  });

  test("[no AI] text prompt: submitting shows a graceful error and keeps the text", async ({ page, diag }) => {
    diag.allow(AI_ENDPOINTS);
    await page.goto("/analyze/text");
    const box = page.getByRole("textbox").first();
    await box.fill("I am a 25-year-old man with medium brown skin and warm undertone. I prefer smart casual style.");
    await page.getByRole("button", { name: /get recommendations/i }).click();
    await expect(page.getByText(/unavailable|try again|error|couldn.t/i).first()).toBeVisible();
    await expect(page).toHaveURL(/\/analyze\/text/);
    await expect(box).not.toHaveValue("");
  });

  test("[no AI] style form: required fields gate submit, then an AI outage is explained", async ({ page, diag }) => {
    diag.allow(AI_ENDPOINTS);
    await page.goto("/analyze/form");
    const submit = page.getByRole("button", { name: /get styling guides/i });
    await expect(submit).toBeDisabled();
    await page.locator("select").nth(0).selectOption({ label: "Male" });
    await page.locator("select").nth(1).selectOption({ label: "25-34" });
    await page.getByRole("button", { name: "Medium skin tone" }).click();
    await page.getByRole("button", { name: "Warm" }).click();
    await page.locator("select").nth(2).selectOption({ label: "Work / Office" });
    await page.getByRole("button", { name: /Mid-Range/ }).click();
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(page.getByText(/unavailable|try again|error|couldn.t/i).first()).toBeVisible();
    await expect(page).toHaveURL(/\/analyze\/form/);
  });

  test("[no AI] decode outfit (text): AI outage is explained, input kept", async ({ page, diag }) => {
    diag.allow(AI_ENDPOINTS);
    await page.goto("/analyze/decode");
    const box = page.getByRole("textbox").first();
    await box.fill("Black leather jacket over a white tee, dark slim jeans, white sneakers");
    await page.getByRole("button", { name: /decode this outfit/i }).click();
    await expect(page.getByText(/unavailable|try again|error|couldn.t/i).first()).toBeVisible();
    await expect(box).not.toHaveValue("");
  });

  test("[no AI] trend radar: AI outage is explained and the page stays usable", async ({ page, diag }) => {
    diag.allow(AI_ENDPOINTS);
    await page.goto("/analyze/trends");
    await page.getByRole("button", { name: /discover trends/i }).click();
    await expect(page.getByText(/unavailable|try again|error|couldn.t/i).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /discover trends/i })).toBeEnabled();
  });

  test("results route with no analysis shows a way forward, not a blank page", async ({ page }) => {
    await page.goto("/analyze/results");
    // With no analysis in memory the app redirects to the mode chooser (App.jsx results route).
    await expect(page).toHaveURL(/\/analyze\/?$/);
    await expect(page.getByRole("main")).not.toBeEmpty();
    await expect(page.getByRole("main").getByText(/text|form|camera|upload|decode|trend/i).first()).toBeVisible();
  });

  test("[stubbed AI] results render Style DNA and the card carries a QR code", async ({ page }) => {
    await page.route("**/api/analyze-text", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(SYNTHETIC_ANALYSIS) }),
    );
    await page.goto("/analyze/text");
    await page.getByRole("textbox").first().fill("I am a synthetic test user with medium skin and a warm undertone.");
    await page.getByRole("button", { name: /get recommendations/i }).click();
    await expect(page).toHaveURL(/\/analyze\/results/);
    await expect(page.getByText("The Synthetic Minimalist").first()).toBeVisible();
    await page.getByRole("button", { name: /style dna|view.*card|share.*card|get.*card/i }).first().click();
    await expect(page.locator("svg[viewBox]").filter({ has: page.locator("path") }).last()).toBeAttached();
    await expect(page.getByRole("button", { name: /download|save/i }).first()).toBeVisible();
  });
});

test.describe("legacy live capture", () => {
  test("[simulated camera] requires an explicit Start tap, then streams video @mobile", async ({ page }) => {
    let asked = 0;
    await page.addInitScript(() => {
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      window.__gumCalls = 0;
      navigator.mediaDevices.getUserMedia = (c) => { window.__gumCalls++; return real(c); };
    });
    await page.goto("/analyze/live");
    await expect(page.getByRole("button", { name: /start camera/i })).toBeVisible();
    asked = await page.evaluate(() => window.__gumCalls);
    expect(asked, "camera must not be requested before the tap").toBe(0);
    await page.getByRole("button", { name: /start camera/i }).click();
    await expect.poll(() => page.evaluate(() => window.__gumCalls)).toBeGreaterThan(0);
    await expect(page.locator("video")).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.querySelector("video")?.srcObject?.active === true)).toBe(true);
  });

  test("[simulated camera denied] permission denial shows a clear message and a way back @mobile", async ({ page }) => {
    await denyCamera(page);
    await page.goto("/analyze/live");
    await page.getByRole("button", { name: /start camera/i }).click();
    await expect(page.getByText(/camera access denied|allow camera/i)).toBeVisible();
    await page.getByRole("button", { name: /go back/i }).click();
    await expect(page).toHaveURL(/\/analyze$/);
  });

  test("[simulated camera unsupported] missing mediaDevices is explained before any tap", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
    });
    await page.goto("/analyze/live");
    await expect(page.getByRole("alert")).toContainText(/support camera|secure/i);
    await expect(page.getByRole("button", { name: /start camera/i })).toBeDisabled();
  });
});
