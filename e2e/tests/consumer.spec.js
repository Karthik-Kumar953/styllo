// Consumer (shopper) journeys. Labels: [no AI] stylist runs without a language model; the camera is not used here.
const { test, expect, signIn, demo } = require("../support/fixtures");
const { syntheticImageFile } = require("../support/images");
const api = require("../support/api");

test.describe("consumer", () => {
  test("shopper signs in with the demo customer and lands in the shop @mobile @edge", async ({ page }) => {
    await signIn(page, demo.customer());
    await expect(page).toHaveURL(/\/shop/);
    await expect(page.getByRole("button", { name: /sign out/i })).toBeVisible();
    await expect(page.getByRole("link", { name: "Merchant", exact: true })).toHaveCount(0);
  });

  test("wrong password is rejected with a visible error and no session", async ({ page, diag }) => {
    diag.allow(/\/api\/auth\/login -> 401/);
    await signIn(page, demo.customer(), "definitely-wrong-1");
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("browse /shop, open a product and select a variant @mobile", async ({ page }) => {
    await page.goto("/shop");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(/\d+ results?/)).toBeVisible();
    await page.getByRole("heading", { level: 3 }).first().getByRole("link").click();
    await expect(page).toHaveURL(/\/shop\/product\//);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const variants = page.getByRole("radiogroup", { name: "Variants" }).getByRole("radio");
    await expect(variants.first()).toBeAttached();
    const first = page.getByRole("radiogroup", { name: "Variants" }).locator("label").first();
    await first.click();
    await expect(variants.first()).toBeChecked();
    // Guests are asked to sign in instead of reserving.
    await expect(page.getByRole("link", { name: /sign in to reserve/i })).toBeVisible();
  });

  async function reserveThroughUi(page) {
    const customer = await api.registerCustomer("res");
    const pick = await api.pickStockedVariant("Charminar");
    await signIn(page, customer.email, customer.password);
    await expect(page).toHaveURL(/\/shop/);
    await page.goto(`/shop/product/${pick.productId}`);
    const group = page.getByRole("radiogroup", { name: "Variants" });
    await expect(group).toBeVisible();
    await group.locator("label").filter({ hasNotText: /out of stock/i }).first().click();
    const stores = page.getByRole("radiogroup", { name: "Stores" });
    await expect(stores).toBeVisible();
    await stores.locator("label").first().click();
    await page.getByRole("button", { name: /reserve for collection/i }).click();
    await expect(page).toHaveURL(/\/shop\/reservations\//);
    await expect(page.getByRole("heading", { name: /you.re all set/i })).toBeVisible();
    return pick;
  }

  test("signed-in shopper reserves an item and it appears in My reservations @mobile", async ({ page }) => {
    await reserveThroughUi(page);
    await page.goto("/shop/reservations");
    await expect(page.getByRole("heading", { name: /my reservations/i })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Reservation ID" })).toHaveCount(1);
    await expect(page.getByRole("button", { name: /cancel reservation/i })).toBeVisible();
  });

  test("My reservations names the product and the store (not a generic 'Reserved item')", async ({ page }) => {
    const pick = await reserveThroughUi(page);
    await page.goto("/shop/reservations");
    const card = page.getByRole("listitem").filter({ hasText: "Reservation ID" }).first();
    await expect(card).toContainText(pick.productName);
    await expect(card).toContainText(pick.storeName);
  });

  test("wardrobe: add an item with a SYNTHETIC image, then see it in the closet @mobile", async ({ page }) => {
    const customer = await api.registerCustomer("ward");
    await signIn(page, customer.email, customer.password, { next: "/wardrobe/add" });
    await expect(page).toHaveURL(/\/wardrobe\/add/);
    await page.getByLabel("Choose a photo").setInputFiles(syntheticImageFile("synthetic-shirt.png"));
    await expect(page.getByAltText(/preview of the garment/i)).toBeVisible();
    const name = api.unique("E2E tee");
    await page.getByLabel(/^Name/).fill(name);
    // Category is required: pick the first real option when the heuristic did not suggest one.
    const category = page.getByLabel(/^Category/);
    if (!(await category.inputValue())) {
      const options = await category.locator("option").evaluateAll((os) => os.map((o) => o.value).filter(Boolean));
      await category.selectOption(options[0]);
    }
    await page.getByRole("button", { name: /add to closet/i }).click();
    await page.goto("/wardrobe");
    await expect(page.getByText(name).first()).toBeVisible();
  });

  test("[no AI] stylist answers a basic turn from the catalog and keeps the conversation @mobile", async ({ page }) => {
    await page.goto("/stylist");
    const input = page.getByRole("textbox", { name: /message to your stylist/i });
    await input.fill("Office outfit under ₹3,000");
    await page.getByRole("button", { name: /^send$/i }).click();
    const log = page.getByRole("log", { name: /stylist/i });
    await expect(log).toContainText(/office/i);
    // A reply (not just the echo of the user message) appears.
    await expect.poll(async () => (await log.locator("> *").count()), { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
    await expect(page.getByRole("button", { name: /clear conversation/i })).toBeEnabled();
  });
});
