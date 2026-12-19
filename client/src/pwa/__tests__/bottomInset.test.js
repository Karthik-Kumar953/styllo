import test from "node:test";
import assert from "node:assert/strict";
import { measureBottomInset } from "../useBottomInset.js";

const win = (styles) => ({
  innerHeight: 800,
  getComputedStyle: (el) => styles.get(el),
});
const el = (rect) => ({ getBoundingClientRect: () => rect });

test("no docked bars means no inset", () => {
  const doc = { querySelectorAll: () => [] };
  assert.equal(measureBottomInset(doc, win(new Map())), 0);
});

test("a fixed bottom tab bar raises the banner by its height", () => {
  const bar = el({ top: 744, bottom: 800, height: 56 });
  const styles = new Map([[bar, { position: "fixed", display: "flex", visibility: "visible" }]]);
  assert.equal(measureBottomInset({ querySelectorAll: () => [bar] }, win(styles)), 56);
});

test("hidden, static or non-bottom elements are ignored; the tallest bar wins", () => {
  const hidden = el({ top: 744, bottom: 800, height: 56 });
  const staticFooter = el({ top: 700, bottom: 800, height: 100 });
  const mid = el({ top: 100, bottom: 160, height: 60 });
  const footer = el({ top: 720, bottom: 800, height: 80 });
  const styles = new Map([
    [hidden, { position: "fixed", display: "none", visibility: "visible" }],
    [staticFooter, { position: "static", display: "block", visibility: "visible" }],
    [mid, { position: "fixed", display: "block", visibility: "visible" }],
    [footer, { position: "sticky", display: "block", visibility: "visible" }],
  ]);
  assert.equal(measureBottomInset({ querySelectorAll: () => [hidden, staticFooter, mid, footer] }, win(styles)), 80);
});
