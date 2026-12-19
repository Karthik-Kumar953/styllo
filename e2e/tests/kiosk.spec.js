// Smart-mirror kiosk: staff set-up in one browser context, shopper handoff redeemed in OTHER isolated contexts.
const { test, expect, signIn, demo, getState } = require("../support/fixtures");

async function startKiosk(page) {
  await signIn(page, demo.owner(), demo.password(), { next: "/kiosk" });
  await expect(page.getByRole("heading", { name: /start a store kiosk/i })).toBeVisible();
  const select = page.getByLabel("Store");
  const options = await select.locator("option").evaluateAll((os) => os.map((o) => o.value).filter(Boolean));
  await select.selectOption(options[0]);
  await page.getByRole("button", { name: /start kiosk for this store/i }).click();
  await expect(page).toHaveURL(/\/kiosk\/run/);
}

async function shortlistFirstProduct(page) {
  await page.getByRole("button", { name: /touch to start/i }).click();
  await expect(page.getByRole("region", { name: /browse this store/i })).toBeVisible();
  await page.getByRole("button", { name: /, details$/ }).first().click();
  const sheet = page.getByRole("dialog");
  const add = sheet.getByRole("button", { name: /add to shortlist/i });
  await expect(add).toBeVisible();
  await add.click();
  await expect(sheet.getByRole("button", { name: /on your shortlist/i })).toBeVisible();
  await page.keyboard.press("Escape");
}

test.describe("kiosk", () => {
  test("staff starts a kiosk; the shopper shortlists, hands off to a phone once, and a replay fails", async ({ browser }) => {
    const spa = getState().spaUrl;
    // Context 1: the in-store kiosk screen (staff sign-in is dropped by the kiosk itself).
    const kioskCtx = await browser.newContext({ baseURL: spa });
    const kiosk = await kioskCtx.newPage();
    await startKiosk(kiosk);
    await shortlistFirstProduct(kiosk);
    await kiosk.getByRole("button", { name: /^shortlist/i }).click();
    await expect(kiosk.getByRole("region", { name: /your shortlist/i })).toBeVisible();

    const [response] = await Promise.all([
      kiosk.waitForResponse((r) => /\/api\/kiosk\/handoffs$/.test(r.url()) && r.request().method() === "POST"),
      kiosk.getByRole("button", { name: /send to my phone/i }).click(),
    ]);
    const handoff = (await response.json()).data;
    expect(handoff.path, "handoff path").toMatch(/^\/kiosk\/handoff\//);
    await expect(kiosk.getByRole("img", { name: /qr code/i })).toBeVisible();
    await expect(kiosk.getByRole("timer")).toBeVisible();
    // The kiosk device holds a kiosk token only: no staff session left behind.
    const staffToken = await kiosk.evaluate(() => Object.values(sessionStorage).concat(Object.values(localStorage)).some((v) => /merchant_owner/.test(String(v))));
    expect(staffToken, "staff session must not remain on the kiosk").toBe(false);

    // Context 2: the shopper's phone redeems the QR URL once.
    const phoneCtx = await browser.newContext({ baseURL: spa, viewport: { width: 390, height: 844 }, isMobile: true });
    const phone = await phoneCtx.newPage();
    await phone.goto(handoff.path);
    await expect(phone.getByRole("heading", { name: /your shortlist/i })).toBeVisible();
    await expect(phone.getByRole("listitem").first()).toBeVisible();

    // Context 3: replaying the same code must fail (single use).
    const replayCtx = await browser.newContext({ baseURL: spa });
    const replay = await replayCtx.newPage();
    const failures = [];
    replay.on("response", (r) => { if (/handoffs\/redeem/.test(r.url())) failures.push(r.status()); });
    await replay.goto(handoff.path);
    await expect(replay.getByText(/can.t be opened|already used|expired|ask the kiosk/i).first()).toBeVisible();
    expect(failures.some((s) => s >= 400), "replay redeem must be rejected").toBe(true);

    await Promise.all([kioskCtx.close(), phoneCtx.close(), replayCtx.close()]);
  });

  test("an unknown handoff code is refused with a clear message", async ({ page, diag }) => {
    diag.allow(/handoffs\/redeem -> 4\d\d/);
    await page.goto("/kiosk/handoff/not-a-real-code-0000000000000000");
    await expect(page.getByText(/can.t be opened/i)).toBeVisible();
  });

  test("[fake clock] shortlist is wiped after the idle timeout and the screen returns to start", async ({ browser }) => {
    const spa = getState().spaUrl;
    const ctx = await browser.newContext({ baseURL: spa });
    const page = await ctx.newPage();
    await startKiosk(page);
    await page.clock.install();
    await shortlistFirstProduct(page);
    await expect(page.getByRole("button", { name: /^shortlist/i })).toContainText("1");
    await page.clock.runFor(60_000);
    await page.clock.runFor(60_000); // 120s of no touch: past the 90s idle limit and the warning countdown
    await page.clock.runFor(60_000);
    await expect(page.getByRole("button", { name: /touch to start/i })).toBeVisible();
    await page.getByRole("button", { name: /touch to start/i }).click();
    await page.getByRole("button", { name: /^shortlist/i }).click();
    await expect(page.getByRole("button", { name: /browse the store/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /send to my phone/i })).toHaveCount(0);
    await ctx.close();
  });

  test("a guest cannot reach kiosk staff set-up", async ({ page }) => {
    await page.goto("/kiosk");
    await expect(page).toHaveURL(/\/login/);
  });
});
