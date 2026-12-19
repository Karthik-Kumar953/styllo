// M10.1 "intelligence" stylist engine: the conversational UI in a real browser.
// Runs only when the stack was started with E2E_STYLIST_ENGINE=intelligence (see support/stack.js).
// [no AI] the API has no Groq key: every interpretation is the deterministic one; replies are catalogue-grounded.
// Assertions are on MEANING and visible UI state (cards, badges, chips, panels), never on exact catalogue products,
// because the e2e demo seed differs from the synthetic catalogue the server tests use.
const { test, expect } = require("../support/fixtures");
const ui = require("../support/stylistUi");

const { logOf, say, tapAnswer, latestCards, keysOf, totalCardCount, watchMirrorGenerate, confirmPanel, STORAGE_KEY } = ui;

// "formal" steers the demo catalogue to shirt + trousers looks, which is what the "keep the shirt" edit needs.
const TWO_LOOKS = "Two formal wedding outfits for men in Hyderabad, ₹6,000 each";
const BUDGET = 6000;
const CHEAPER = "Make the second look cheaper but keep the shirt";

// Card titles are localised by the server ("X తో Y"), so across languages compare the meaning: look, total, items, version badge.
const meaning = (cards) => keysOf(cards).map(({ title, ...rest }) => rest);

const TELUGU = /[\u0C00-\u0C7F]/;
const DEVANAGARI = /[\u0900-\u097F]/;

test.describe("stylist intelligence engine [no AI]", () => {
  test.skip(process.env.E2E_STYLIST_ENGINE !== "intelligence", "needs E2E_STYLIST_ENGINE=intelligence (the default stack runs the legacy engine)");

  // The next spec file shares the per-IP stylist limiter: hand it a mostly drained window.
  test.afterAll(async () => {
    test.setTimeout(120_000);
    await ui.pace(10);
  });

  test.beforeEach(async ({ page }) => {
    ui.trackStylistTraffic(page);
    await page.goto("/stylist");
    await expect(page.locator("#stylist-input")).toBeVisible();
  });

  /** Shared set-up for several journeys: two looks, then look 2 made cheaper (-> v2). Returns the cards after each step. */
  async function buildLooks(page, { edit = true } = {}) {
    await say(page, TWO_LOOKS);
    const first = await latestCards(page);
    expect(first, "two looks").toHaveLength(2);
    if (!edit) return { first, edited: null };
    await say(page, CHEAPER);
    const edited = await latestCards(page);
    expect(edited).toHaveLength(2);
    return { first, edited };
  }

  test("J1 [no AI] nine-turn style conversation: looks stay put, edits version, try-on asks which garment and never generates", async ({ page }) => {
    const generated = watchMirrorGenerate(page);

    // 1. two wedding looks in a city with a per-look budget
    const reply1 = await say(page, TWO_LOOKS);
    expect(reply1).toMatch(/wedding/i);
    expect(reply1).toMatch(/hyderabad/i);
    const c1 = await latestCards(page);
    expect(c1, "exactly two outfit cards").toHaveLength(2);
    expect(c1.map((c) => c.look)).toEqual([1, 2]);
    for (const c of c1) {
      expect(c.total, `look ${c.look} has a total`).not.toBeNull();
      expect(c.total, `look ${c.look} within the per-look budget`).toBeLessThanOrEqual(BUDGET);
      expect(c.badgeText, "a first version carries no version badge").toBeNull();
    }
    const cardsAfterFirstTurn = await totalCardCount(page);

    // 2. "Actually it's in the morning": the same two cards stay
    const reply2 = await say(page, "Actually it's in the morning");
    expect(reply2).toMatch(/daytime|morning|day/i);
    const c2 = await latestCards(page);
    expect(keysOf(c2), "same titles/totals/items after a time-of-day change").toEqual(keysOf(c1));
    expect(await totalCardCount(page), "the turn re-showed both cards").toBe(cardsAfterFirstTurn + 2);

    // 3. cheaper second look, keep the shirt -> v2 + lower total; card 1 untouched
    const reply3 = await say(page, CHEAPER);
    expect(reply3).toMatch(/look 2/i);
    const c3 = await latestCards(page);
    expect(c3).toHaveLength(2);
    expect(keysOf([c3[0]]), "look 1 is unchanged").toEqual(keysOf([c1[0]]));
    expect(c3[0].badgeText).toBeNull();
    expect(c3[1].badgeText, "look 2 shows a version badge").toBe("v2");
    expect(c3[1].badgeLabel).toMatch(/version 2 of 2/i);
    expect(c3[1].total, "look 2 is cheaper").toBeLessThan(c1[1].total);
    expect(c3[1].total).toBeLessThanOrEqual(BUDGET);
    expect(c3[1].items[0], "the shirt (first item) is kept").toBe(c1[1].items[0]);

    // 4. "Why that colour?" -> an explanation, cards unchanged
    const reply4 = await say(page, "Why that colour?");
    expect(reply4.length).toBeGreaterThan(20);
    expect(reply4).toMatch(/look 2/i);
    expect(keysOf(await latestCards(page))).toEqual(keysOf(c3));

    // 5. re-display: same cards, version kept (never regenerated)
    const reply5 = await say(page, "show the second look again");
    expect(reply5).toMatch(/look 2/i);
    expect(keysOf(await latestCards(page))).toEqual(keysOf(c3));

    // 6. "Try it" -> choice chips for the garments of look 2, and NO try-on confirmation yet
    await say(page, "Try it");
    const garments = c3[1].items;
    expect(garments.length, "look 2 has several garments").toBeGreaterThan(1);
    for (const g of garments) await expect(page.getByRole("button", { name: `Answer: ${g}` }).last()).toBeVisible();
    await expect(confirmPanel(page), "asking which garment never opens a try-on by itself").toBeHidden();

    // 7. tap the shirt chip -> a try-on confirmation for exactly that garment
    await tapAnswer(page, garments[0]);
    await expect(confirmPanel(page)).toBeVisible();
    await expect(confirmPanel(page)).toContainText(garments[0]);
    await expect(confirmPanel(page)).not.toContainText(garments[1]);
    expect(await page.getByRole("radio").count(), "a single garment, so no piece picker").toBe(0);
    // 8. Cancel -> the confirmation closes and nothing is generated
    await confirmPanel(page).getByRole("button", { name: /^cancel$/i }).click();
    await expect(confirmPanel(page)).toBeHidden();
    expect(new URL(page.url()).pathname, "still on the stylist").toBe("/stylist");

    // 9. ask again and pick the OTHER garment: the confirmation names that one only
    await say(page, "Try it");
    await tapAnswer(page, garments[1]);
    await expect(confirmPanel(page)).toBeVisible();
    await expect(confirmPanel(page)).toContainText(garments[1]);
    await expect(confirmPanel(page)).not.toContainText(garments[0]);
    await confirmPanel(page).getByRole("button", { name: /^cancel$/i }).click();
    await expect(confirmPanel(page)).toBeHidden();

    expect(generated, "no request to /api/mirror/generate during the whole journey").toEqual([]);
  });

  test("J2 [no AI] refresh recovery: messages, cards and version badges come back; 'Try the second one' still means look 2; Clear forgets", async ({ page }) => {
    const { edited } = await buildLooks(page);
    expect(edited[1].badgeText).toBe("v2");
    const before = await replyCountSafe(page);

    await page.reload();
    await expect(logOf(page).locator("article")).toHaveCount(2);
    expect(keysOf(await latestCards(page)), "the same cards incl. the v2 badge").toEqual(keysOf(edited));
    await expect(logOf(page)).toContainText(/Two formal wedding outfits/i);
    await expect(logOf(page)).toContainText(/look 2 cheaper|cheaper/i);
    expect(await replyCountSafe(page), "every bubble is restored").toBe(before);
    await expect(page.getByRole("alert")).toHaveCount(0);

    // the restored conversation is live, not a picture: look 2 is still the look "the second one" means
    await say(page, "Try the second one");
    for (const g of edited[1].items) await expect(page.getByRole("button", { name: `Answer: ${g}` }).last()).toBeVisible();
    await expect(confirmPanel(page)).toBeHidden();

    // Clear conversation -> nothing restored after a reload
    await page.getByRole("button", { name: /clear conversation/i }).click();
    await expect(logOf(page).locator("article")).toHaveCount(0);
    expect(await page.evaluate((k) => sessionStorage.getItem(k), STORAGE_KEY), "the stored pointer is removed").toBeNull();
    await page.reload();
    await expect(page.locator("#stylist-input")).toBeVisible();
    await expect(logOf(page).locator("article")).toHaveCount(0);
    await expect(logOf(page)).not.toContainText(/Two formal wedding outfits/i);
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("J3 [no AI] language switch: Telugu and Hindi 'show the second look again' keep the same cards, totals and version", async ({ page }) => {
    const { edited } = await buildLooks(page);
    const language = page.locator("select"); // its label is localised once a language is chosen

    await language.selectOption("te");
    const te = await say(page, "show the second look again");
    expect(te, "reply is in Telugu script").toMatch(TELUGU);
    expect(meaning(await latestCards(page)), "same cards, totals, items, v2 badge").toEqual(meaning(edited));
    expect((await latestCards(page))[1].badgeLabel, "the badge label is localised too").toMatch(TELUGU);
    // and in Telugu itself
    const te2 = await say(page, "రెండో లుక్ మళ్లీ చూపించు");
    expect(te2).toMatch(TELUGU);
    expect(meaning(await latestCards(page))).toEqual(meaning(edited));

    await language.selectOption("hi");
    const hiRoman = await say(page, "dusra look phir se dikhao");
    expect(hiRoman, "romanised Hindi gets a Devanagari reply when Hindi is selected").toMatch(DEVANAGARI);
    expect(meaning(await latestCards(page))).toEqual(meaning(edited));
    const hi = await say(page, "दूसरा लुक फिर से दिखाओ");
    expect(hi).toMatch(DEVANAGARI);
    expect(meaning(await latestCards(page))).toEqual(meaning(edited));
    expect((await latestCards(page))[1].badgeText).toBe("v2");
  });

  test("J4 [no AI] preference proposal: the shopper's own word, a this-chat-only note, and applying says so (no saved profile)", async ({ page }) => {
    await buildLooks(page, { edit: false });
    const writes = [];
    page.on("request", (r) => {
      if (["POST", "PUT", "PATCH", "DELETE"].includes(r.method()) && /\/api\//.test(r.url())) writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    });

    await say(page, "Remember that I like ivory");
    const card = page.getByRole("region", { name: /remember ivory\?/i });
    await expect(card, "a proposal card, not a silent save").toBeVisible();
    await expect(card).toContainText(/ivory/i);
    await expect(card, "never rewritten to the catalogue word").not.toContainText(/cream/i);
    await expect(card).toContainText(/only to this chat|this chat only|applies only/i);
    await expect(card.getByRole("button", { name: /apply for this chat/i })).toBeVisible();
    await expect(card.getByRole("button", { name: /no thanks/i })).toBeVisible();

    await tapAnswer(page, "Apply for this chat");
    await expect(page.getByRole("status").filter({ hasText: /applied for this chat: ivory/i })).toBeVisible();
    await expect(card, "the card is gone once answered").toBeHidden();
    const text = await logOf(page).innerText();
    expect(text, "never claims the profile was saved").not.toMatch(/(saved|added|stored) (it |this |that )?(to|in|on) your (profile|account)|profile (has been )?(updated|saved)/i);
    expect(writes, "only chat turns went to the server: no profile / preference write").toEqual(["POST /api/stylist/chat", "POST /api/stylist/chat"]);
    // the proposal lives in this conversation only: a second chat starts clean
    await page.getByRole("button", { name: /clear conversation/i }).click();
    await say(page, "Show me two office outfits in Hyderabad, ₹6,000 each");
    await expect(page.getByRole("region", { name: /remember/i })).toHaveCount(0);
  });

  test("J4b [no AI] declining a preference proposal says it was not applied", async ({ page }) => {
    await say(page, "Remember that I like ivory");
    await expect(page.getByRole("region", { name: /remember ivory\?/i })).toBeVisible();
    await tapAnswer(page, "No thanks");
    await expect(page.getByRole("status").filter({ hasText: /not applied: ivory/i })).toBeVisible();
    await expect(page.getByRole("region", { name: /remember ivory\?/i })).toBeHidden();
  });

  test("J5 [no AI] previous version and compare: the old version returns, then a panel shows what changed and the price delta", async ({ page }) => {
    const { first, edited } = await buildLooks(page);

    await say(page, "show the previous version of the second look");
    const prev = await latestCards(page);
    expect(prev[1].total, "look 2 is back to its first price").toBe(first[1].total);
    expect(prev[1].items).toEqual(first[1].items);
    expect(prev[1].badgeLabel, "version 1 of 2: a newer one still exists").toMatch(/version 1 of 2/i);
    expect(keysOf([prev[0]]), "look 1 untouched").toEqual(keysOf([first[0]]));

    await say(page, "compare the previous and current second look");
    const panel = page.getByRole("region", { name: /what changed/i }).last();
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(/removed/i);
    await expect(panel).toContainText(/added/i);
    const gone = first[1].items.filter((n) => !edited[1].items.includes(n));
    const came = edited[1].items.filter((n) => !first[1].items.includes(n));
    expect(gone.length + came.length, "the edit actually changed an item").toBeGreaterThan(0);
    for (const n of gone) await expect(panel).toContainText(n);
    for (const n of came) await expect(panel).toContainText(n);
    const saved = first[1].total - edited[1].total;
    await expect(panel).toContainText(/price change/i);
    await expect(panel, "a negative price delta (cheaper) with the right amount").toContainText(new RegExp(`−\\s?₹\\s?${saved.toLocaleString("en-IN")}`));
    await expect(panel).toContainText(first[1].total.toLocaleString("en-IN"));
    await expect(panel).toContainText(edited[1].total.toLocaleString("en-IN"));
  });

  test("J6 [no AI] ambiguity: 'Try it' with nothing to pick from, or several looks / garments, asks a question and never opens a try-on", async ({ page }) => {
    const generated = watchMirrorGenerate(page);

    // no look at all
    const none = await say(page, "Try it");
    expect(none).toMatch(/pick an outfit first|outfit first|which/i);
    await expect(confirmPanel(page)).toBeHidden();
    expect(await logOf(page).locator("article").count()).toBe(0);

    // two looks, none focused: which look?
    await say(page, TWO_LOOKS);
    const which = await say(page, "Try it");
    expect(which).toMatch(/which look/i);
    await expect(page.getByRole("button", { name: "Answer: Look 1" }).last()).toBeVisible();
    await expect(page.getByRole("button", { name: "Answer: Look 2" }).last()).toBeVisible();
    await expect(confirmPanel(page)).toBeHidden();

    // answer the look question: a look has several garments, so it asks which piece next (still no try-on)
    const piece = await tapAnswer(page, "Look 2");
    expect(piece).toMatch(/which piece|which one|try on/i);
    await expect(confirmPanel(page)).toBeHidden();
    const cards = await latestCards(page);
    for (const g of cards[1].items) await expect(page.getByRole("button", { name: `Answer: ${g}` }).last()).toBeVisible();

    // ignoring the chips and typing something else moves on without opening anything
    await say(page, "Why that colour?");
    await expect(confirmPanel(page)).toBeHidden();
    expect(generated).toEqual([]);
  });

  test("J7 [no AI] wrong-user isolation: another browser context with the stored conversation id restores nothing", async ({ page, browser }) => {
    await buildLooks(page);
    const stored = await page.evaluate((k) => sessionStorage.getItem(k), STORAGE_KEY);
    expect(stored, "the conversation pointer is stored").toBeTruthy();
    const id = JSON.parse(stored).id;

    // a fresh context = a different anonymous client id
    const other = await browser.newContext({ baseURL: page.url().replace(/\/stylist.*$/, ""), serviceWorkers: "block", locale: "en-IN", viewport: { width: 1280, height: 800 } });
    try {
      const p2 = await other.newPage();
      ui.trackStylistTraffic(p2);
      const errors = [];
      p2.on("pageerror", (e) => errors.push(String(e && e.message)));
      await p2.goto("/stylist");
      await expect(p2.locator("#stylist-input")).toBeVisible();
      await p2.evaluate(([k, v]) => sessionStorage.setItem(k, v), [STORAGE_KEY, stored]);
      const restoreCall = p2.waitForResponse((r) => r.url().includes(`/api/stylist/conversations/${id}`));
      await p2.reload();
      const res = await restoreCall;
      expect(res.status(), "neutral: no 403/404 that would confirm the id exists").toBe(200);
      expect((await res.json()).data, "the neutral not-found body").toEqual({ found: false });
      await expect(p2.locator("#stylist-input")).toBeVisible();
      await expect(p2.getByRole("log", { name: /stylist/i }).locator("article")).toHaveCount(0);
      await expect(p2.getByRole("log", { name: /stylist/i })).not.toContainText(/Two formal wedding outfits/i);
      await expect(p2.getByRole("alert"), "no error banner").toHaveCount(0);
      await expect(p2.getByText(/earlier conversation was not found/i), "no 'we started a new one' warning either").toHaveCount(0);
      await expect.poll(() => p2.evaluate((k) => sessionStorage.getItem(k), STORAGE_KEY), { message: "the unusable pointer is dropped" }).toBeNull();
      expect(errors).toEqual([]);
      // and it cannot be reached by typing: the other shopper just starts a fresh conversation
      const reply = await say(p2, "Try the second one");
      expect(reply).not.toMatch(/Chikankari|Oxford|Pastel/i);
    } finally {
      await other.close();
    }
    // the owner is unaffected
    await page.reload();
    await expect(logOf(page).locator("article")).toHaveCount(2);
  });

  test("J8a [no AI] out of order: a reply that arrives after Clear + a newer message never overwrites it", async ({ page }) => {
    let held = 0;
    let release;
    const gate = new Promise((r) => (release = r));
    await page.route("**/api/stylist/chat", async (route) => {
      held += 1;
      if (held === 1) {
        await gate;
        try {
          await route.continue();
        } catch {
          /* the page already aborted this request */
        }
        return;
      }
      await route.continue();
    });

    // message A is slow
    await ui.pace();
    await page.locator("#stylist-input").fill("Show me two office outfits in Hyderabad, ₹6,000 each");
    await page.getByRole("button", { name: /^send$/i }).click();
    await expect(page.getByText(/thinking…/i)).toBeVisible();
    // Clear (the only way to send again while a reply is pending), then message B
    await page.getByRole("button", { name: /clear conversation/i }).click();
    await expect(page.getByText(/thinking…/i)).toBeHidden();
    const replyB = await say(page, TWO_LOOKS);
    expect(replyB).toMatch(/wedding/i);

    // now A's response is let through
    release();
    await page.waitForTimeout(1500);
    const text = await logOf(page).innerText();
    expect(text, "B is still shown").toMatch(/wedding/i);
    expect(text, "A's late reply is not shown").not.toMatch(/office/i);
    expect(await ui.replyCount(page)).toBe(1);
    await expect(logOf(page).locator("article")).toHaveCount(2);
    await expect(page.getByRole("alert")).toHaveCount(0);
    // and what a refresh restores is B, not A
    await page.reload();
    await expect(logOf(page).locator("article")).toHaveCount(2);
    await expect(logOf(page)).not.toContainText(/office/i);
  });

  test("J8b [no AI] out of order: a slow restore after a refresh never overwrites a message sent meanwhile", async ({ page }) => {
    await buildLooks(page);
    let release;
    const gate = new Promise((r) => (release = r));
    await page.route("**/api/stylist/conversations/**", async (route) => {
      await gate;
      try {
        await route.continue();
      } catch {
        /* aborted by the page */
      }
    });
    await page.reload();
    await expect(page.locator("#stylist-input")).toBeVisible();
    // the restore is still pending: the shopper types something new
    const reply = await say(page, "Show me two office outfits in Hyderabad, ₹6,000 each");
    expect(reply).toMatch(/office/i);
    release();
    await page.waitForTimeout(1500);
    const text = await logOf(page).innerText();
    expect(text, "the newer exchange is what is shown").toMatch(/office/i);
    expect(text, "the stale restore did not bring the old conversation back").not.toMatch(/wedding/i);
    expect(await ui.replyCount(page)).toBe(1);
  });

  test("J9 [no AI] @mobile phone width: chips and a version badge are visible and tappable, nothing overflows", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const generated = watchMirrorGenerate(page);
    const { edited } = await buildLooks(page);

    const badge = page.getByRole("img", { name: /version 2 of 2/i }).last();
    await badge.scrollIntoViewIfNeeded();
    await expect(badge).toBeVisible();
    const b = await badge.boundingBox();
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(390);

    await say(page, "Try it");
    for (const g of edited[1].items) {
      const chip = page.getByRole("button", { name: `Answer: ${g}` }).last();
      await chip.scrollIntoViewIfNeeded();
      await expect(chip).toBeVisible();
      const box = await chip.boundingBox();
      expect(box.height, `chip "${g}" is a 44px touch target`).toBeGreaterThanOrEqual(43.5);
      expect(box.x, `chip "${g}" starts inside the screen`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `chip "${g}" ends inside the screen`).toBeLessThanOrEqual(390.5);
    }
    // tap one: the confirmation appears and its buttons are touch-sized too
    await tapAnswer(page, edited[1].items[0]);
    await expect(confirmPanel(page)).toBeVisible();
    await expect(confirmPanel(page)).toContainText(edited[1].items[0]);
    for (const name of [/open mirror/i, /^cancel$/i]) {
      const btn = confirmPanel(page).getByRole("button", { name });
      await btn.scrollIntoViewIfNeeded();
      expect((await btn.boundingBox()).height).toBeGreaterThanOrEqual(43.5);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, "no horizontal scrolling at phone width").toBeLessThanOrEqual(1);
    await confirmPanel(page).getByRole("button", { name: /^cancel$/i }).click();
    await expect(confirmPanel(page)).toBeHidden();
    expect(generated).toEqual([]);
  });
});

/** Number of stylist bubbles currently in the log (language-agnostic). */
function replyCountSafe(page) {
  return ui.replyCount(page);
}
