// Merchant owner journeys against the demo seed (synthetic merchant "Charminar Heritage Wear").
const { test, expect, signIn, demo } = require("../support/fixtures");
const api = require("../support/api");

async function signInOwner(page, next) {
  await signIn(page, demo.owner(), demo.password(), { next });
  await expect(page).toHaveURL(next ? new RegExp(next.replace(/[/]/g, "\\/")) : /\/merchant/);
}

test.describe("merchant owner", () => {
  test("owner signs in and sees the console with links to every module @mobile", async ({ page }) => {
    await signInOwner(page);
    const nav = page.getByRole("navigation", { name: "Merchant sections" });
    for (const name of ["Overview", "Products", "Inventory", "Reservations", "Staff", "Analytics", "Online store", "Kiosk", "Suppliers", "Developers"]) {
      await expect(nav.getByRole("link", { name, exact: true }), name).toBeAttached();
    }
    // Keyboard/touch users on a phone can scroll the tab strip to reach them.
    await nav.getByRole("link", { name: "Developers", exact: true }).scrollIntoViewIfNeeded();
    await expect(nav.getByRole("link", { name: "Developers", exact: true })).toBeVisible();
  });

  test("products list shows the merchant's demo catalog", async ({ page }) => {
    await signInOwner(page, "/merchant/products");
    await expect(page.getByRole("heading", { name: "Products", level: 1 })).toBeVisible();
    await expect(page.getByRole("row").nth(1)).toBeVisible();
    await expect(page.getByRole("link", { name: /Saree/i }).first()).toBeVisible();
  });

  test("inventory adjust: stock-in is applied and recorded", async ({ page }) => {
    await signInOwner(page, "/merchant/inventory");
    const adjust = page.getByRole("button", { name: /^Adjust/ }).first();
    await expect(adjust).toBeVisible();
    await adjust.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Quantity").fill("3");
    await dialog.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText(/stock increased by 3/i)).toBeVisible();
    await page.getByRole("tab", { name: "Movement history" }).click();
    await expect(page.getByRole("table", { name: /stock movements/i })).toBeVisible();
    await expect(page.getByRole("cell", { name: /^\+?3$/ }).first()).toBeVisible();
  });

  test("inventory adjust rejects a missing quantity with a visible error", async ({ page }) => {
    await signInOwner(page, "/merchant/inventory");
    await page.getByRole("button", { name: /^Adjust/ }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Apply" }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  });

  test("reservations: confirm, ready, collected; then analytics counts it", async ({ page }) => {
    // Set-up through the API: a fresh shopper holds an item from this merchant.
    const customer = await api.registerCustomer("collect");
    const pick = await api.pickStockedVariant("Charminar");
    const session = await api.login(customer.email, customer.password);

    await signInOwner(page, "/analytics/merchant");
    const stat = page.locator("dl > div").filter({ has: page.locator("dt", { hasText: /^Reservations$/ }) }).locator("dd").first();
    await expect(stat).toBeVisible();
    const before = Number((await stat.innerText()).replace(/[^\d]/g, "") || 0);

    const reservation = await api.createReservation(session.token, pick, 1);
    const shortId = String(reservation._id || reservation.id).slice(-8);

    await page.goto("/merchant/reservations");
    const row = page.getByRole("row").filter({ hasText: shortId });
    await expect(row).toBeVisible();
    // Each transition asks for confirmation in a dialog.
    for (const [action, confirm, status] of [[/^Confirm$/, /^Mark confirmed$/, /confirmed/i], [/^Mark ready$/, /^Mark ready$/, /ready/i], [/^Mark collected$/, /^Mark collected$/, /collected/i]]) {
      await row.getByRole("button", { name: action }).click();
      await page.getByRole("dialog").getByRole("button", { name: confirm }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      if (!/collected/.test(String(status))) await expect(row).toContainText(status);
    }
    await page.getByRole("button", { name: "collected", exact: true }).click();
    await expect(page.getByRole("row").filter({ hasText: shortId })).toContainText(/collected/i);

    await page.goto("/analytics/merchant");
    await expect(stat).toBeVisible();
    await expect.poll(async () => Number((await stat.innerText()).replace(/[^\d]/g, "") || 0)).toBeGreaterThanOrEqual(before + 1);
    const collected = page.locator("dl > div").filter({ has: page.locator("dt", { hasText: /^Collected$/ }) }).locator("dd").first();
    await expect(collected).not.toHaveText("0");
  });

  test("reservations table identifies the item and the customer (not just a dash)", async ({ page }) => {
    const customer = await api.registerCustomer("ident");
    const pick = await api.pickStockedVariant("Charminar");
    const session = await api.login(customer.email, customer.password);
    const reservation = await api.createReservation(session.token, pick, 1);
    const shortId = String(reservation._id || reservation.id).slice(-8);
    await signInOwner(page, "/merchant/reservations");
    const row = page.getByRole("row").filter({ hasText: shortId });
    await expect(row).toContainText(pick.productName);
    // Merchants see the customer's display name only, never their email (privacy decision, M9).
    await expect(row).toContainText("E2E ident");
    await expect(row).not.toContainText(customer.email);
  });

  test("merchant nav links lead to Online store, Kiosk, Suppliers, Developers and Analytics", async ({ page }) => {
    await signInOwner(page);
    const nav = page.getByRole("navigation", { name: "Merchant sections" });
    for (const [name, url] of [["Online store", /merchant-store/], ["Kiosk", /\/kiosk/], ["Suppliers", /\/suppliers/], ["Developers", /\/developers/], ["Analytics", /\/analytics\/merchant/]]) {
      await page.goto("/merchant");
      await nav.getByRole("link", { name, exact: true }).click();
      await expect(page, name).toHaveURL(url);
      await expect(page.getByRole("heading").first(), `${name} renders a heading`).toBeVisible();
    }
  });
});
