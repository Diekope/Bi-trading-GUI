import test from "node:test";
import assert from "node:assert/strict";
import { scenarios, panelSvg, schemaHtml, condition, unparse, canDraw } from "../schema.js";

const BOLL = `lo = bollinger_lower(close, 20, 2)
down_ = shift(close, 1) < shift(lo, 1) and open < shift(lo, 1) and close > lo

hi = bollinger_upper(close, 20, 2)
up_ = shift(close, 1) > shift(hi, 1) and open > shift(hi, 1) and close < hi

down_ or up_`;

test("the Bollinger return rule: two cases, three drawn terms each, nothing left over", () => {
  const r = scenarios(BOLL);
  assert.equal(r.error, ""); assert.equal(r.scenarios.length, 2);
  for (const sc of r.scenarios) { assert.equal(sc.drawn.length, 3); assert.equal(sc.chips.length, 0); }
  const d = r.scenarios[0].drawn;
  assert.deepEqual(d.map((x) => [x.price.field, x.price.off, x.line.off, x.above]), [["close", 1, 1, false], ["open", 0, 1, false], ["close", 0, 0, true]]);
  assert.equal(d[0].line.key, "bollinger_lower(close, 20, 2)");
  assert.equal(r.scenarios[1].drawn[0].above, true);
});

test("a price against its average is one drawn term, in either order", () => {
  for (const t of ["close > sma(close, 20)", "sma(close, 20) < close"]) {
    const r = scenarios(t); assert.equal(r.scenarios.length, 1);
    assert.equal(r.scenarios[0].drawn.length, 1); assert.equal(r.scenarios[0].drawn[0].above, true);
  }
});

test("what is not a price against a line stays text", () => {
  const r = scenarios("rsi(close, 14) < 30 and close < sma(close, 20)");
  assert.equal(r.scenarios[0].drawn.length, 1);
  assert.deepEqual(r.scenarios[0].chips.map((c) => c.text), ["rsi(close, 14) < 30"]);
  assert.match(r.scenarios[0].chips[0].why, /plain number/);
  assert.equal(scenarios("rsi(close, 14) < 30").scenarios[0].drawn.length, 0);
  assert.equal(scenarios("close > shift(close, 1)").scenarios[0].chips.length, 1);
});

test("a rule that does not parse gives an error, not an exception", () => {
  assert.match(scenarios("close >").error, /./);
  assert.match(scenarios("close > (sma(close, 20)").error, /./);
  assert.equal(scenarios("").scenarios.length, 0);
});

test("parsing keeps precedence, and unparse reads back", () => {
  assert.equal(unparse(condition("a = 1 + 2 * 3\nclose > a")), "close > (1 + (2 * 3))");
  assert.equal(unparse(condition("not close > open or high < low")), "not close > open or (high < low)");
});

test("the drawing is an svg with every line and bar, and the page text escapes", () => {
  const sc = scenarios(BOLL).scenarios[0];
  const svg = panelSvg(sc, "LONG", "Buy case 1");
  assert.match(svg, /^<svg/); assert.match(svg, /bollinger_lower\(close, 20, 2\)/); assert.match(svg, /signal/); assert.match(svg, />-1</); assert.match(svg, /bollinger_upper/); assert.match(svg, /bollinger_middle/);   // the whole band is drawn, not only the side the rule names
  assert.equal((svg.match(/<line x1=/g) || []).length, 11);   // a wick for each of the eleven bars
  const html = schemaHtml({ entry: "close > sma(close, 20)", short_entry: BOLL, exit: "" });
  assert.equal((html.match(/<svg/g) || []).length, 3);
  assert.match(html, /LONG/); assert.match(html, /SHORT/); assert.ok(!/Buy when|Sell when/.test(html));
  assert.match(schemaHtml({ entry: "", short_entry: "", exit: "" }), /Write an entry rule/);
  assert.match(schemaHtml({ exit: "pnl >= tp" }, { exit: true }), /Nothing to draw for an exit rule/);
  const cannot = schemaHtml({ entry: "rsi(close, 14) < 30" });
  assert.match(cannot, /cannot be drawn/); assert.match(cannot, /plain number/); assert.ok(!cannot.includes("<svg"));
  assert.match(schemaHtml({ entry: "close >" }), /cannot be read/);
  assert.ok(!schemaHtml({ entry: "close > sma(close, 20)" }).includes("<script"));
});

test("canDraw: only when some case compares a price with a line", () => {
  assert.equal(canDraw({ entry: BOLL }), true);
  assert.equal(canDraw({ entry: "", short_entry: "close < sma(close, 20)" }), true);
  assert.equal(canDraw({ entry: "rsi(close, 14) < 30" }), false);
  assert.equal(canDraw({ entry: "close >" }), false);
  assert.equal(canDraw({ entry: "" }), false);
});
