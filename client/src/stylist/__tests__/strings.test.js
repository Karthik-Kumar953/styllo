import { test } from "node:test";
import assert from "node:assert/strict";
import { UI } from "../strings.js";

test("privacy line tells shoppers typed messages may reach the AI provider (en, te, hi)", () => {
  for (const lang of ["en", "te", "hi"]) {
    const line = UI[lang].speechPrivacy;
    assert.match(line, /Groq/, `${lang} names the provider`);
    assert.match(line, /Styllo/, `${lang} keeps the voice statement`);
    assert.ok(line.length > 120, `${lang} says more than the voice-only line`);
  }
  assert.match(UI.en.speechPrivacy, /typed messages may also be sent/i);
});
