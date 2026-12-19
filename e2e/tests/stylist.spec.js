// Stylist multi-turn scenarios, assertions on MEANING. Lane L1 is repairing the stylist engine:
// these are written from docs/STYLIST_AUDIT.md (D1-D14, A1, AI-03); some are expected to fail until L1 lands.
// [no AI] the API has no Groq key, so every reply comes from the deterministic, catalog-grounded engine.
const { test, expect, installFakeSpeech } = require("../support/fixtures");

async function ask(page, text) {
  const log = page.getByRole("log", { name: /stylist/i });
  const replies = async () => ((await log.innerText()).match(/^Stylist:/gm) || []).length;
  const before = await replies();
  await page.getByRole("textbox", { name: /message to your stylist/i }).fill(text);
  await page.getByRole("button", { name: /^send$/i }).click();
  // A reply = one more "Stylist:" turn (sr-only speaker label) and no "Thinking…" indicator left.
  await expect.poll(async () => (await replies()) === before + 1 && !/Thinking…/.test(await log.innerText()), { timeout: 25_000 }).toBe(true);
  return log;
}

/** Tap one of the stylist's clarification chips (e.g. "Traditional") and wait for the next reply. */
async function choose(page, label) {
  const log = page.getByRole("log", { name: /stylist/i });
  const replies = async () => ((await log.innerText()).match(/^Stylist:/gm) || []).length;
  const before = await replies();
  await page.getByRole("button", { name: label, exact: true }).last().click();
  await expect.poll(async () => (await replies()) === before + 1 && !/Thinking…/.test(await log.innerText()), { timeout: 25_000 }).toBe(true);
  return log;
}

/**
 * Style clarification. Legacy engine: asks "which style?" with chips, so tap the chip (assertion unchanged).
 * M10.1 intelligence engine (E2E_STYLIST_ENGINE=intelligence): a wedding request is answered straight away with
 * traditional-leaning looks and no style question (the answer chips, when there is a question, are named
 * "Answer: <label>"). So tap the chip only if the engine did ask; otherwise the reply to the request is already there.
 */
async function chooseStyle(page, label) {
  if (process.env.E2E_STYLIST_ENGINE !== "intelligence") return choose(page, label);
  const chip = page.getByRole("button", { name: `Answer: ${label}`, exact: true });
  if (await chip.count()) return choose(page, `Answer: ${label}`);
  return page.getByRole("log", { name: /stylist/i });
}

/** Text of the most recent stylist turn only. */
async function lastReply(log) {
  const parts = (await log.innerText()).split(/^Stylist:/m);
  return parts[parts.length - 1];
}

/** All rupee amounts mentioned in a block of text. */
const rupees = (text) => [...text.matchAll(/₹\s?([\d,]+)/g)].map((m) => Number(m[1].replace(/,/g, "")));

test.describe("stylist scenarios [no AI]", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/stylist");
  });

  test("S1 wedding in Hyderabad under ₹5,000 (traditional): complete looks within budget with traditional wear", async ({ page }) => {
    await ask(page, "I need an outfit for a wedding in Hyderabad under ₹5,000");
    const log = await chooseStyle(page, "Traditional");
    const text = await lastReply(log);
    expect(text).toMatch(/saree|sari|kurta|sherwani|dhoti|bandhgala/i);
    const totals = rupees(text);
    expect(totals.length, "prices are shown").toBeGreaterThan(0);
    expect(Math.max(...totals), "no look above the budget").toBeLessThanOrEqual(5000);
    expect(text, "never a shirt paired with a 'short kurta' (two tops, no bottom)").not.toMatch(/shirt with .*short kurta/i);
  });

  test("S2 a follow-up ('actually it is a daytime event') adds to the context instead of replacing the occasion", async ({ page }) => {
    await ask(page, "I need an outfit for a wedding in Hyderabad under ₹5,000");
    const first = await lastReply(await chooseStyle(page, "Traditional"));
    const log = await ask(page, "Actually it's a daytime event");
    const text = await lastReply(log);
    if (process.env.E2E_STYLIST_ENGINE === "intelligence") {
      // M10.1: a time-of-day change is only noted; the reply does not restate the occasion, it keeps the SAME looks
      // (the wedding looks of the first reply, unchanged) and says budget and city stay.
      expect(text).toMatch(/daytime/i);
      expect(text).toMatch(/budget and city stay/i);
      const looks = (t) => [...t.matchAll(/^LOOK \d+\s*\n(.+)$/gim)].map((m) => m[1].trim());
      expect(looks(text).length, "the looks are still shown").toBeGreaterThan(0);
      expect(looks(text), "same looks as before the follow-up (the wedding looks are kept)").toEqual(looks(first));
      return;
    }
    expect(text).toMatch(/wedding/i);
    expect(text).toMatch(/hyderabad|₹\s?5,000/i);
  });

  test("S3 'two outfits' gives exactly two looks", async ({ page }) => {
    const log = await ask(page, "Show me two outfits for office under ₹4,000");
    const text = await lastReply(log);
    const looks = new Set([...text.matchAll(/look\s*(\d)/gi)].map((m) => m[1]));
    expect([...looks].sort()).toEqual(["1", "2"]);
  });

  test("S4 romanised Hindi 'is shirt ke saath black pant dikhao' (after a shirt look) returns black trousers, not more shirts", async ({ page }) => {
    await ask(page, "Show me two outfits for office under ₹4,000");
    let log = await ask(page, "Is shirt ke saath black pant dikhao");
    let text = await lastReply(log);
    // Two looks each hold a shirt, so "is shirt" is ambiguous: one targeted "which look?" question is the
    // specified behaviour. Answer it, then the reply must keep that shirt and show black trousers.
    if (/which look/i.test(text)) {
      await page.getByRole("button", { name: /^look 1$/i }).last().click();
      await expect.poll(async () => (await lastReply(log)) !== text, { timeout: 10000 }).toBe(true);
      text = await lastReply(log);
    }
    expect(text).toMatch(/black/i);
    expect(text).toMatch(/pant|trouser/i);
    expect(text, "must not answer with black shirts only").not.toMatch(/black[^.|]*shirt(?![^.|]*(trouser|pant))/i);
  });

  test("S5 'try the second one' is understood as an action on the second look", async ({ page }) => {
    await ask(page, "Office outfit under ₹3,000");
    const log = await ask(page, "Try the second one");
    const text = await lastReply(log);
    expect(text).not.toMatch(/did not quite catch|didn.t (quite )?catch|not sure what you mean/i);
    expect(text).toMatch(/look 2|second/i);
  });

  test("S6 an impossible budget ('below ₹300') says nothing fits the budget, not 'out of stock'", async ({ page }) => {
    const log = await ask(page, "Show me a shirt below ₹300");
    const text = await lastReply(log);
    expect(text).not.toMatch(/out of stock/i);
    expect(text).toMatch(/budget|₹\s?300|under|below|raise|nothing/i);
  });

  test("S7 a Hyderabad request shows Hyderabad stores, not Bengaluru ones", async ({ page }) => {
    await ask(page, "I need an outfit for a wedding in Hyderabad under ₹8,000");
    const log = await chooseStyle(page, "Traditional");
    const text = await lastReply(log);
    expect(text).toMatch(/Banjara Hills|Secunderabad|Gachibowli|Madhapur/i);
    expect(text).not.toMatch(/Indiranagar|Jayanagar|Koramangala|5th Block|Bengaluru/i);
  });

  test("S8 [simulated speech] a spoken request lands in the editable box and is NOT sent until the shopper presses Send", async ({ page }) => {
    await installFakeSpeech(page, ["office outfit under three thousand rupees"]);
    await page.goto("/stylist");
    await page.getByRole("button", { name: /^speak$|start voice|speak/i }).first().click();
    const box = page.getByRole("textbox", { name: /message to your stylist/i });
    await expect(box).toHaveValue(/office outfit/i);
    await expect(page.getByRole("log", { name: /stylist/i })).not.toContainText(/office outfit under three/i);
    await expect(page.getByRole("button", { name: /^send$/i })).toBeEnabled();
  });

  test("S9 the reply says when the AI was not used (honest [no AI] disclosure)", async ({ page }) => {
    await ask(page, "Office outfit under ₹3,000");
    await expect(page.getByText(/smart phrasing is unavailable|catalog-based suggestions|without (the )?AI|AI (is )?(off|unavailable|not used)/i).first()).toBeVisible();
  });

  test("S10 'office outfit under ₹4,000' is built from office wear (shirt + trousers), not sarees", async ({ page }) => {
    const log = await ask(page, "One office outfit under ₹4,000");
    const text = await lastReply(log);
    expect(text).toMatch(/shirt/i);
    expect(text).toMatch(/trouser|pant|chino/i);
    expect(text).not.toMatch(/saree|pathani/i);
  });

  test("S10b under ₹3,000 no office shirt+trousers pair exists in the demo catalog (cheapest is ₹3,198): the reply must say the style is not an exact match", async ({ page }) => {
    const log = await ask(page, "Office outfit under ₹3,000");
    const text = await lastReply(log);
    expect(text).toMatch(/could not match the style exactly|closest options/i);
  });
});
