// White-label storefront journeys. Labels: [sandbox] = sandbox test cards, never a real payment provider.
const { test, expect, signIn, demo } = require("../support/fixtures");
const api = require("../support/api");

const slug = api.unique("e2e-store");

async function fillCheckout(page, tag) {
  await page.getByLabel("Full name").fill(`E2E ${tag}`);
  await page.getByLabel("Email").fill(`${tag}@e2e.styllo.test`);
  await page.getByLabel("Address line 1").fill("1 Test Lane");
  await page.getByLabel("City").fill("Hyderabad");
  await page.getByLabel("State").fill("Telangana");
  await page.getByLabel("PIN code").fill("500034");
}

async function fillCard(page, number, exp = "12/2030", cvc = "123") {
  await page.getByLabel("Test card number").fill(number);
  await page.getByLabel(/Expiry/).fill(exp);
  await page.getByLabel("Security code").fill(cvc);
}

async function addFirstProductToCart(page) {
  await page.goto(`/store/${slug}/products`);
  await page.locator("a[href*='/product/']").first().click();
  await expect(page).toHaveURL(/\/product\//);
  await page.getByRole("button", { name: "Add to cart" }).click();
  await expect(page.getByText("Added to your cart.")).toBeVisible();
  await page.goto(`/store/${slug}/cart`);
  await expect(page.getByRole("link", { name: /checkout/i })).toBeVisible();
  await page.getByRole("link", { name: /checkout/i }).click();
  await expect(page).toHaveURL(/\/checkout/);
}

test.describe.serial("storefront (sandbox)", () => {
  test("merchant creates and publishes a storefront", async ({ page }) => {
    await signIn(page, demo.owner(), demo.password(), { next: "/merchant-store" });
    await expect(page.getByRole("heading", { name: /create your storefront/i })).toBeVisible();
    await page.getByLabel("Store address").fill(slug);
    await page.getByRole("button", { name: "Create storefront" }).click();
    await page.getByRole("button", { name: "Publish storefront" }).click();
    await expect(page.getByText(/your storefront is live/i)).toBeVisible();
  });

  test("[sandbox] cart to checkout to approved payment with the 4242 test card", async ({ page }) => {
    await addFirstProductToCart(page);
    await fillCheckout(page, "approved");
    await page.getByRole("button", { name: /continue to sandbox payment/i }).click();
    await expect(page.getByText(/sandbox/i).first()).toBeVisible();
    await fillCard(page, "4242 4242 4242 4242");
    await page.getByRole("button", { name: /pay .* \(sandbox\)/i }).click();
    await expect(page).toHaveURL(/\/order\//);
    await expect(page.getByText(/paid|thank you|order confirmed/i).first()).toBeVisible();
  });

  test("[sandbox] declined test card 4000 0000 0000 0002 explains the decline and allows another card", async ({ page, diag }) => {
    diag.allow(/\/orders\/[^ ]+\/pay -> 4\d\d/);
    await addFirstProductToCart(page);
    await fillCheckout(page, "declined");
    await page.getByRole("button", { name: /continue to sandbox payment/i }).click();
    await fillCard(page, "4000 0000 0000 0002");
    await page.getByRole("button", { name: /pay .* \(sandbox\)/i }).click();
    await expect(page.getByText(/declin|different test card|try again/i).first()).toBeVisible();
    // A decline sends the shopper back to the details step with the cart intact (no stock held).
    await expect(page).toHaveURL(/\/checkout/);
    await page.getByRole("button", { name: /continue to sandbox payment/i }).click();
    await fillCard(page, "4242 4242 4242 4242");
    await page.getByRole("button", { name: /pay .* \(sandbox\)/i }).click();
    await expect(page).toHaveURL(/\/order\//);
  });

  test("[sandbox] a double-clicked Pay button charges once and a double-clicked checkout places one order", async ({ page }) => {
    const posts = { checkout: 0, pay: 0 };
    page.on("request", (r) => {
      if (r.method() !== "POST") return;
      if (/\/api\/storefront\/[^/]+\/checkout$/.test(r.url())) posts.checkout += 1;
      if (/\/orders\/[^/]+\/pay$/.test(r.url())) posts.pay += 1;
    });
    await addFirstProductToCart(page);
    await fillCheckout(page, "double");
    await page.getByRole("button", { name: /continue to sandbox payment/i }).dblclick();
    await fillCard(page, "4242 4242 4242 4242");
    await page.getByRole("button", { name: /pay .* \(sandbox\)/i }).dblclick();
    await expect(page).toHaveURL(/\/order\//);
    expect(posts.checkout, "checkout POSTs").toBe(1);
    expect(posts.pay, "pay POSTs").toBe(1);
  });

  test("[sandbox] merchant refunds a paid order from the store admin", async ({ page }) => {
    await signIn(page, demo.owner(), demo.password(), { next: "/merchant-store/orders" });
    await expect(page.getByRole("heading", { name: /online orders/i })).toBeVisible();
    await page.getByRole("button", { name: /^[A-Z0-9-]+$/ }).first().click();
    await expect(page.getByRole("heading", { name: /sandbox refund/i })).toBeVisible();
    await page.getByRole("button", { name: "Refund (sandbox)" }).click();
    await expect(page.getByText("Refunded (sandbox)")).toBeVisible();
    await expect(page.getByRole("button", { name: "Refund (sandbox)" })).toHaveCount(0);
  });
});
