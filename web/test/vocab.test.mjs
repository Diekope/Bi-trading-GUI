import test from "node:test";
import assert from "node:assert/strict";
import { dataGroups } from "../synth.js";
import { PM_WORDS } from "../rule.js";

test("fair and move are in the Polymarket variable lists and the rule words", () => {
  const pm = Object.values(dataGroups("Polymarket")).flat();
  for (const w of ["up_price", "down_price", "minute", "seconds_left", "fair", "move", "price_age"]) assert.ok(pm.includes(w), w);
  assert.ok(PM_WORDS.includes("fair") && PM_WORDS.includes("move") && PM_WORDS.includes("price_age"));
  assert.ok(!Object.values(dataGroups("Hyperliquid")).flat().includes("fair"));   // Hyperliquid rules have no market price
});

test("model_p_down is a Hyperliquid variable next to model_p", () => {
  const hl = Object.values(dataGroups("Hyperliquid")).flat();
  assert.ok(hl.includes("model_p") && hl.includes("model_p_down"));
  assert.ok(!Object.values(dataGroups("Polymarket")).flat().includes("model_p_down"));
});
