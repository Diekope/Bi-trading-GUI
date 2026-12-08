import test from "node:test";
import assert from "node:assert/strict";
import { snapshot, restore, restoreStrategies } from "../session.js";

const page = () => ({
  state: { venue: "Both", strat: 0, autobet: false, live: 0, form: {} },
  E: { res: { Hyperliquid: null, Polymarket: null } },
  strategies: [{ venue: "Polymarket", name: "A", saved: true, entry: "close > open" }, { venue: "Polymarket", name: "B", saved: true, entry: "fair > 0.9" }],
  AU: { fired: {}, prev: {} },
});

function reload(before, sameTab = true) {
  const saved = JSON.parse(JSON.stringify(snapshot(before))), after = page();
  restore(saved, after, sameTab);
  restoreStrategies(saved, after);
  return after;
}

test("a reload keeps the settings, the strategy, the armed auto-bet and the walk", () => {
  const p = page();
  Object.assign(p.state, { venue: "Polymarket", strat: 1, autobet: true, form: { pmStake: "2" } });
  p.E.play = { Polymarket: { id: "x", strategy: "B", label: "All history", running: true, snap: { index: 3, total: 9 } } };
  p.AU.fired["btc-1"] = 1;
  const a = reload(p);
  assert.equal(a.state.venue, "Polymarket");
  assert.equal(a.strategies[a.state.strat].name, "B");
  assert.equal(a.state.autobet, true);
  assert.equal(a.state.form.pmStake, "2");
  assert.equal(a.E.play.Polymarket.resume, true);
  assert.equal(a.AU.fired["btc-1"], 1);
});

test("keys, unsaved settings and LIVE mode are never kept; a new tab or a LIVE page is not armed", () => {
  const p = page();
  Object.assign(p.state, { live: 1, autobet: true, form: { key_polymarket: "0xsecret", tr_max_stake: "9", pmCap: "50" } });
  assert.ok(!JSON.stringify(snapshot(p)).includes("0xsecret"));
  const a = reload(p);
  assert.equal(a.state.live, 0);
  assert.equal(a.state.autobet, false);
  assert.deepEqual(a.state.form, { pmCap: "50" });
  p.state.live = 0;
  assert.equal(reload(p, false).state.autobet, false);
});

test("unsaved text in the Builder comes back", () => {
  const p = page();
  Object.assign(p.strategies[0], { entry: "close < open", dirty: true });
  p.strategies.push({ venue: "Polymarket", name: "draft", entry: "minute == 2" });
  const a = reload(p);
  assert.equal(a.strategies[0].entry, "close < open");
  assert.equal(a.strategies[2].name, "draft");
});
