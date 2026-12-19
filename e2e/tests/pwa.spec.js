// PWA behaviour on the PRODUCTION build (service workers enabled for this file only).
const { test, expect } = require("../support/fixtures");

test.use({ serviceWorkers: "allow" });

async function waitForControl(page) {
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 20_000 });
}

test.describe("pwa", () => {
  test("manifest is served and describes an installable app", async ({ page, request }) => {
    await page.goto("/");
    const href = await page.locator('link[rel="manifest"]').getAttribute("href");
    expect(href).toBeTruthy();
    const res = await request.get(new URL(href, page.url()).toString());
    expect(res.ok()).toBe(true);
    const manifest = await res.json();
    expect(manifest.name || manifest.short_name).toBeTruthy();
    expect(manifest.start_url).toBeTruthy();
    expect(manifest.icons.length).toBeGreaterThan(0);
    expect(["standalone", "fullscreen", "minimal-ui"]).toContain(manifest.display);
  });

  test("service worker registers and takes control without reloading the first visit", async ({ page }) => {
    let loads = 0;
    page.on("load", () => { loads += 1; });
    await page.goto("/");
    await page.evaluate(() => { window.__e2eMarker = "first-load"; });
    await waitForControl(page);
    await page.waitForTimeout(3000); // a spurious controllerchange reload would land inside this window
    expect(await page.evaluate(() => window.__e2eMarker), "page must not have reloaded when the worker claimed it").toBe("first-load");
    expect(loads, "load events").toBe(1);
  });

  test("offline reload serves the cached app shell and shows the offline notice", async ({ page, context, diag }) => {
    diag.allow(/ERR_INTERNET_DISCONNECTED/); // API calls fail while offline, by design
    await page.goto("/shop");
    await waitForControl(page);
    // Make sure the shell + assets finished precaching before cutting the network.
    await page.waitForFunction(async () => (await caches.keys()).some((k) => k.startsWith("styllo-shell")) && (await (await caches.open((await caches.keys()).find((k) => k.startsWith("styllo-static")))).keys()).length > 0, null, { timeout: 20_000 });
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("link", { name: "Styllo home" })).toBeVisible();
    await expect(page.getByText(/you.re offline/i)).toBeVisible();
    await context.setOffline(false);
  });

  test("caches hold only the shell and hashed assets: no /api entries, no SDK page", async ({ page }) => {
    await page.goto("/shop");
    await waitForControl(page);
    await page.goto("/sdk/demo-store.html");
    await page.goto("/shop");
    await page.waitForTimeout(1500);
    const urls = await page.evaluate(async () => {
      const out = [];
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const req of await cache.keys()) out.push(`${name} ${new URL(req.url).pathname}`);
      }
      return out;
    });
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.filter((u) => /\/api\//.test(u)), "api entries in caches").toEqual([]);
    expect(urls.filter((u) => /\/sdk\//.test(u)), "sdk entries in caches").toEqual([]);
    // The shell entry is still the SPA, not the SDK demo page.
    const shell = await page.evaluate(async () => {
      const name = (await caches.keys()).find((k) => k.startsWith("styllo-shell"));
      const res = await (await caches.open(name)).match("/");
      return res ? await res.text() : "";
    });
    expect(shell).toContain('id="root"');
    expect(shell).not.toContain("Publishable key");
  });

  test("offline notice sits above the mobile tab bar instead of covering it @mobile", async ({ page, context, isMobile, diag }) => {
    diag.allow(/ERR_INTERNET_DISCONNECTED/);
    test.skip(!isMobile, "tab bar only exists on small screens");
    await page.goto("/shop");
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    await context.setOffline(true);
    const banner = page.getByTestId("offline-banner");
    await expect(banner).toBeVisible();
    await expect.poll(async () => {
      const b = await page.getByTestId("offline-banner").locator("p").boundingBox();
      const t = await page.getByRole("navigation", { name: "Primary" }).boundingBox();
      return b && t ? Math.round(t.y - (b.y + b.height)) : -999;
    }).toBeGreaterThanOrEqual(0);
    await context.setOffline(false);
  });
});
