// @ts-check
const { defineConfig, devices } = require("@playwright/test");
const { SPA_URL } = require("./support/config");

// Fake camera for the "simulated camera" journeys. Chrome serves a synthetic test pattern;
// no real device is opened and no real person is ever captured.
const FAKE_CAMERA_ARGS = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];

const chrome = { channel: "chrome", launchOptions: { args: FAKE_CAMERA_ARGS } };

const projects = [
  {
    name: "desktop-chrome",
    use: { ...devices["Desktop Chrome"], ...chrome, viewport: { width: 1280, height: 800 } },
  },
  {
    // Pixel-like phone. Only journeys tagged @mobile run here.
    name: "mobile-chrome",
    grep: /@mobile/,
    use: { ...devices["Pixel 7"], ...chrome, viewport: { width: 390, height: 844 } },
  },
];
if (process.env.E2E_EDGE === "1") {
  projects.push({
    name: "desktop-edge",
    grep: /@edge/,
    use: { ...devices["Desktop Edge"], channel: "msedge", viewport: { width: 1280, height: 800 }, launchOptions: { args: FAKE_CAMERA_ARGS } },
  });
}

module.exports = defineConfig({
  testDir: "./tests",
  globalSetup: require.resolve("./global-setup.js"),
  // One API with shared in-memory state: run serially so journeys cannot race each other.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["json", { outputFile: "test-results/results.json" }], ["html", { open: "never" }]],
  outputDir: "test-results",
  use: {
    baseURL: SPA_URL,
    // Synthetic data only, so traces/screenshots are safe to keep on failure.
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    serviceWorkers: "block", // pwa.spec opts back in
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
  },
  projects,
});
