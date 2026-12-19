/* Browser helpers for the conversational stylist screen (/stylist), shared by the M10.1 intelligence journeys.
 * Everything here reads what a shopper can see: bubbles, cards, badges, chips. No API shortcuts. */
const { expect } = require("@playwright/test");

// The sr-only speaker label before every stylist bubble is localised ("Stylist: " / "స్టైలిస్ట్: " / "स्टाइलिस्ट: ").
const STYLIST_LABEL = "(?:Stylist|స్టైలిస్ట్|स्टाइलिस्ट)";
const THINKING = /Thinking…|ఆలోచిస్తున్నాను…|सोच रहा हूँ…/;
const STORAGE_KEY = "styllo.stylist.conversation";

/* The stylist API has its own per-IP limiter (40 requests per minute, chat AND restore/delete, not configurable by env),
 * and the whole suite shares one IP. Journeys therefore pace themselves: every /api/stylist/ request is recorded
 * (worker-wide) and a send waits while the last 60s already hold PACE_MAX of them. The margin below 40 covers the
 * few reloads / clears a journey makes without going through say(). */
const PACE_MAX = 28;
const PACE_WINDOW_MS = 60_000;
const traffic = [];
function trackStylistTraffic(page) {
  page.on("request", (r) => {
    if (r.url().includes("/api/stylist/")) traffic.push(Date.now());
  });
}
async function pace(max = PACE_MAX) {
  for (;;) {
    const now = Date.now();
    while (traffic.length && now - traffic[0] > PACE_WINDOW_MS) traffic.shift();
    if (traffic.length < max) return;
    await new Promise((r) => setTimeout(r, Math.max(250, traffic[0] + PACE_WINDOW_MS - now + 100)));
  }
}

const logOf = (page) => page.getByRole("log", { name: /stylist|స్టైలిస్ట్|स्टाइलिस्ट/i });

async function replyCount(page) {
  const text = await logOf(page).innerText();
  return (text.match(new RegExp(`^${STYLIST_LABEL}:`, "gm")) || []).length;
}

/** Wait until exactly one more stylist bubble exists than `before` and the "Thinking…" indicator is gone. */
async function waitForReply(page, before) {
  await expect
    .poll(async () => (await replyCount(page)) === before + 1 && !THINKING.test(await logOf(page).innerText()), { timeout: 25_000, message: "a stylist reply arrives" })
    .toBe(true);
}

/** Type a message, press Send, wait for the reply. Returns the text of that reply bubble. */
async function say(page, text) {
  await pace();
  const before = await replyCount(page);
  const box = page.locator("#stylist-input");
  await box.fill(text);
  await page.getByRole("button", { name: /^(send|పంపండి|भेजें)$/i }).click();
  await waitForReply(page, before);
  return lastReply(page);
}

/** Tap a typed answer chip (pending-question choice) by its visible label and wait for the reply. */
async function tapAnswer(page, label) {
  await pace();
  const before = await replyCount(page);
  const chip = page.getByRole("button", { name: new RegExp(`^(?:Answer|సమాధానం|जवाब): ${escapeRe(label)}$`) }).last();
  await chip.click();
  await waitForReply(page, before);
  return lastReply(page);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Text of the newest stylist bubble only (the bubble itself, not the cards under it). */
async function lastReply(page) {
  const bubbles = logOf(page).locator("div.rounded-bl-md");
  const n = await bubbles.count();
  if (!n) return "";
  return (await bubbles.nth(n - 1).innerText()).replace(new RegExp(`^${STYLIST_LABEL}:\\s*`), "").trim();
}

/** Reads the outfit cards of the newest message that carries cards. */
async function latestCards(page) {
  const articles = logOf(page).locator("article");
  if (!(await articles.count())) return [];
  const grid = articles.last().locator("xpath=..");
  return grid.locator(":scope > article").evaluateAll((els) =>
    els.map((a) => {
      const digits = (s) => (/\d/.test(s || "") ? Number(String(s).replace(/[^\d]/g, "")) : null);
      const label = a.querySelector("header > div > p");
      const badge = a.querySelector('[role="img"]');
      return {
        look: Number((((label && label.textContent) || "").match(/\d+/) || [])[0]),
        title: (a.querySelector("h3") || {}).textContent ? a.querySelector("h3").textContent.trim() : "",
        total: digits((a.querySelector("header > p") || {}).textContent),
        badgeText: badge ? badge.textContent.trim() : null,
        badgeLabel: badge ? badge.getAttribute("aria-label") : null,
        items: [...a.querySelectorAll("li")].map((li) => {
          const n = li.querySelector("span.block.truncate");
          return n ? n.textContent.trim() : "";
        }),
      };
    }),
  );
}

/** What "the same card" means for the journeys: same look, title, total, items and version badge. */
const cardKey = (c) => ({ look: c.look, title: c.title, total: c.total, items: c.items, badgeText: c.badgeText });
const keysOf = (cards) => cards.map(cardKey);

/** How many outfit cards are in the whole log (all turns). Used to prove a turn re-showed the cards. */
const totalCardCount = (page) => logOf(page).locator("article").count();

/** Collects any request to the Mirror generation endpoint (nothing in these journeys may ever call it). */
function watchMirrorGenerate(page) {
  const seen = [];
  page.on("request", (r) => {
    if (/\/api\/mirror\/generate/i.test(r.url())) seen.push(`${r.method()} ${r.url()}`);
  });
  return seen;
}

const confirmPanel = (page) => page.getByRole("group", { name: /open this look in mirror/i });

module.exports = {
  trackStylistTraffic,
  pace,
  STORAGE_KEY,
  logOf,
  replyCount,
  waitForReply,
  say,
  tapAnswer,
  lastReply,
  latestCards,
  cardKey,
  keysOf,
  totalCardCount,
  watchMirrorGenerate,
  confirmPanel,
  escapeRe,
};
