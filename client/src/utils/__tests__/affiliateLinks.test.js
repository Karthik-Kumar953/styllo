import { test } from "node:test";
import assert from "node:assert/strict";
import {
  generateAffiliateLink, generateShoppingLinks, generateAffiliateLinkFromQuery, generateTrendAffiliateLink,
} from "../affiliateLinks.js";

const kOf = (url) => new URL(url).searchParams.get("k");

test("links use item text only (no skin tone or gender)", () => {
  const url = generateAffiliateLink("Navy linen shirt");
  assert.equal(kOf(url), "Navy linen shirt");
  assert.equal(new URL(url).searchParams.get("tag"), "stylo0fe-21");
  assert.equal(new URL(url).hostname, "www.amazon.in");
});

test("generateShoppingLinks takes outfits only and keeps outfit fields", () => {
  const out = generateShoppingLinks([{ name: "Look 1", items: ["Chinos", "White sneakers"] }]);
  assert.equal(out[0].name, "Look 1");
  assert.deepEqual(out[0].links.map((l) => kOf(l.url)), ["Chinos", "White sneakers"]);
  assert.deepEqual(generateShoppingLinks(), []);
  assert.deepEqual(generateShoppingLinks([{ name: "x" }])[0].links, []);
});

test("empty input yields no link; long input is capped; whitespace collapsed", () => {
  assert.equal(generateAffiliateLink(""), null);
  assert.equal(generateAffiliateLinkFromQuery("   "), null);
  assert.equal(kOf(generateAffiliateLink("a  b\n c")), "a b c");
  assert.equal(kOf(generateAffiliateLink("x".repeat(500))).length, 120);
});

test("trend links combine trend and piece", () => {
  assert.equal(kOf(generateTrendAffiliateLink("Quiet luxury", "cashmere knit")), "Quiet luxury cashmere knit");
});

test("special characters are URL-encoded", () => {
  const url = generateAffiliateLink("shirt & tie #1");
  assert.ok(!url.includes("& tie"));
  assert.equal(kOf(url), "shirt & tie #1");
});
