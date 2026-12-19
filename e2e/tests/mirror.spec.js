// Mirror (virtual try-on) journeys. Mirror is being changed by lane L5: failures here are reported, not hidden.
// Labels: [simulated camera] Chrome fake media device; [fixture] MIRROR_PROVIDER=fixture, no provider call.
const { test, expect, denyCamera } = require("../support/fixtures");
const { syntheticImageFile } = require("../support/images");
const api = require("../support/api");

test.describe("mirror", () => {
  test("starting from a product shows the product in the try-on context @mobile", async ({ page }) => {
    const pick = await api.pickStockedVariant("Hitech");
    await page.goto(`/shop/product/${pick.productId}`);
    await page.getByRole("button", { name: /try (it )?on|mirror/i }).first().click();
    await expect(page).toHaveURL(/\/mirror/);
    await expect(page.getByText(pick.productName).first()).toBeVisible();
    await expect(page.getByRole("link", { name: /back/i }).first()).toBeVisible();
  });

  test("[simulated camera] the camera is requested only after 'Use camera' is chosen", async ({ page }) => {
    await page.addInitScript(() => {
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      window.__gum = 0;
      navigator.mediaDevices.getUserMedia = (c) => { window.__gum++; return real(c); };
    });
    await page.goto("/mirror");
    await expect(page.getByRole("button", { name: "Use camera" })).toBeVisible();
    expect(await page.evaluate(() => window.__gum)).toBe(0);
    await page.getByRole("button", { name: "Use camera" }).click();
    await expect.poll(() => page.evaluate(() => window.__gum)).toBeGreaterThan(0);
    await expect(page.getByLabel(/live camera preview/i)).toBeVisible();
  });

  test("[camera denied] permission denial offers the file fallback, which accepts a SYNTHETIC image @mobile", async ({ page }) => {
    await denyCamera(page);
    await page.goto("/mirror");
    await page.getByRole("button", { name: "Use camera" }).click();
    await expect(page.getByText(/camera|permission|denied|blocked/i).first()).toBeVisible();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: /choose (a )?file|upload/i }).first().click();
    await (await chooser).setFiles(syntheticImageFile("synthetic-person.png"));
    await expect(page.getByRole("button", { name: /use this photo/i })).toBeVisible();
  });

  test("[fixture] generate shows a SAMPLE badge only after the shopper presses generate (and consents when asked)", async ({ page }) => {
    await page.goto("/mirror");
    const pickFile = async (name, opts) => {
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: /choose (a )?file/i }).first().click();
      await (await chooser).setFiles(syntheticImageFile(name, opts));
      await page.getByRole("button", { name: /use this photo/i }).click();
    };
    await pickFile("synthetic-person.png");
    await pickFile("synthetic-shirt.png", { top: [30, 120, 200], bottom: [20, 60, 140] });
    await expect(page.getByRole("heading", { name: /your two photos/i })).toBeVisible();
    await expect(page.getByText(/SAMPLE/)).toHaveCount(0);
    const consent = page.getByRole("checkbox", { name: /consent|agree|send|allow/i });
    if (await consent.count()) await consent.check();
    await page.getByRole("button", { name: /create sample preview|generate/i }).click();
    await expect(page.getByText(/SAMPLE/).first()).toBeVisible({ timeout: 30_000 });
  });
});
