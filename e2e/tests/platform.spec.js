// Platform journeys: suppliers, developers, SDK demo, role boundaries, admin. Synthetic accounts only.
const { test, expect, signIn, demo, getState } = require("../support/fixtures");
const api = require("../support/api");

test.describe("platform", () => {
  test("supplier registers and reaches the supplier portal with the quotation inbox", async ({ page }) => {
    const email = `${api.unique("supplier")}@e2e.styllo.test`;
    await page.goto("/suppliers/join");
    await page.getByLabel("Your name").fill("E2E Supplier");
    await page.getByLabel("Business name").fill(api.unique("E2E Textiles"));
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(`E2e-${api.unique("pw")}!`);
    await page.getByRole("button", { name: /create supplier account/i }).click();
    await expect(page).toHaveURL(/\/suppliers/);
    // The platform header gives a supplier a way back to their portal.
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Suppliers" })).toBeVisible();
    const tabs = page.getByRole("navigation").filter({ hasText: /Quotation requests/ });
    await expect(tabs.getByRole("link", { name: "Quotation requests" })).toBeVisible();
    await tabs.getByRole("link", { name: "Quotation requests" }).click();
    await expect(page).toHaveURL(/\/suppliers\/inbox/);
    await expect(page.getByRole("heading").first()).toBeVisible();
  });

  test("retailer (merchant owner) reaches the supplier directory and quotation requests", async ({ page }) => {
    await signIn(page, demo.owner(), demo.password(), { next: "/suppliers" });
    await expect(page.getByRole("link", { name: "Find suppliers" })).toBeVisible();
    await page.getByRole("link", { name: "Quotation requests" }).click();
    await expect(page).toHaveURL(/\/suppliers\/rfqs/);
    await expect(page.getByRole("heading").first()).toBeVisible();
  });

  test("developers portal: owner creates a publishable test key and sees it once", async ({ page }) => {
    await signIn(page, demo.owner(), demo.password(), { next: "/developers/keys" });
    await page.getByRole("button", { name: "Create key" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(api.unique("e2e key"));
    await dialog.getByRole("button", { name: "Create key" }).click();
    const key = page.getByTestId("revealed-key");
    await expect(key).toHaveText(/^pk_test_/);
    await page.getByRole("button", { name: "I saved it" }).click();
    await expect(page.getByTestId("revealed-key")).toHaveCount(0);
    await expect(page.getByRole("table", { name: "API keys" })).toContainText("pk_test_");
  });

  test("SDK demo page loads, connects with a publishable key and opens the try-on modal", async ({ page }) => {
    // Set-up through the portal UI: one publishable TEST key.
    await signIn(page, demo.owner(), demo.password(), { next: "/developers/keys" });
    await page.getByRole("button", { name: "Create key" }).first().click();
    await page.getByRole("dialog").getByLabel("Name").fill(api.unique("sdk key"));
    await page.getByRole("dialog").getByRole("button", { name: "Create key" }).click();
    const pk = (await page.getByTestId("revealed-key").innerText()).trim();
    expect(pk).toMatch(/^pk_test_/);
    await page.goto("/sdk/demo-store.html");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.getByLabel("Publishable key").fill(pk);
    // API base defaults to this page's origin; the static server passes /api through to the API (same-origin, like production).
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.locator("#status")).toContainText(/connected/i);
    await page.getByRole("button", { name: /try on/i }).first().click();
    await expect(page.locator("#status")).toContainText(/opened|starting/i);
    await expect(page.getByRole("dialog").or(page.locator("iframe")).first()).toBeVisible();
  });

  test("role boundary: a shopper cannot use the merchant console", async ({ page }) => {
    await signIn(page, demo.customer(), demo.password(), { next: "/merchant" });
    await expect(page.getByText(/isn.t available for your account/i)).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Merchant sections" })).toHaveCount(0);
  });

  test("role boundary: merchant staff cannot open owner-only tabs", async ({ page }) => {
    const owner = await api.login(demo.owner());
    const staff = await api.createStaff(owner.token, "staff");
    await signIn(page, staff.email, staff.password, { next: "/merchant" });
    const nav = page.getByRole("navigation", { name: "Merchant sections" });
    await expect(nav.getByRole("link", { name: "Reservations", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Staff", exact: true })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Developers", exact: true })).toHaveCount(0);
    await page.goto("/merchant/staff");
    await expect(page.getByText(/isn.t available for your account/i)).toBeVisible();
    await page.goto("/developers/keys");
    await expect(page.getByText(/owner|isn.t available|not available/i).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Create key" })).toHaveCount(0);
  });

  test("admin panel is not a dead end: token prompt, rejection message and a way back", async ({ page, diag }) => {
    diag.allow(/\/api\/admin\/.* -> 40[13]/);
    await page.goto("/admin");
    await expect(page.getByText(/admin token/i).first()).toBeVisible();
    await page.getByRole("button", { name: /back|home/i }).first().isVisible();
    await page.getByLabel(/token/i).fill("wrong-token");
    await page.getByRole("button", { name: /unlock|submit|sign in|continue|view|save/i }).first().click();
    await expect(page.getByText(/not accepted|401|unauthori[sz]ed/i).first()).toBeVisible();
    await page.getByLabel(/token/i).fill(getState().adminToken);
    await page.getByRole("button", { name: /unlock|submit|sign in|continue|view|save/i }).first().click();
    await expect(page.getByText(/not accepted/i)).toHaveCount(0);
    await page.getByRole("button", { name: /back|home/i }).first().click();
    await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/);
  });
});
