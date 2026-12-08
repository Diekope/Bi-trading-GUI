import { FUNCS, EXIT_FUNCS, insertion, kind, tokenize, lines, assigned } from "./rule.js";
import { schemaHtml, canDraw } from "./schema.js";
import { dataGroups, strategies } from "./synth.js";
import { drawCandles, drawLines, drawArea } from "./chart.js";
import { feed, events, health, binanceLive } from "./feeds.js";
import { paintBtc } from "./btcchart.js";
import { E, api, ruleKey, checkRule, checking, savePnl } from "./engine.js";
import { formulaView, rulesView } from "./builder.js";
import { ask } from "./dialog.js";
import { P, equity, working, banked, sharpeOf, MIN_SHARPE_DAYS, EQUITY_CAP, startEquity, dayPnl, markOf, pnlOf, FEE } from "./paper.js";
import { initMl, loadMl, mlHtml, modelHtml, modelFoot, mlSeries, liveSignalCard, savedModels, M as ML } from "./mlview.js";
import { initData, stakeBox, bookPanel, runsStoreCard, downloadPanel, pmDownloadPanel, tradingCard, ruleChip, pmSignal, FAIR, liveStrategy, renameLiveStrategy, backtestCard, generalCard, S2, settingsFoot, keyRows, LB, liveTotals, liveDay, liveStart, liveSeries } from "./datactl.js";
import { logEvent } from "./feeds.js";

export const state = { tf: "1m", btTf: "1m", vol: true, bb: false, strat: 3, ruleSide: "entry", mode: "Formula", res: "Overview", btTab: "Overview", logSel: -1, logSrc: "All", model: "Gradient boosting", autobet: false, readMode: "Every second", mlSel: 0, view: "Visual", sec: "x", venue: "Both", focus: "Hyperliquid", live: 0, side: "Long", pfTab: "All", coin: "HYPE", form: {}, pmSel: "UP", btcSpan: "1m" };

const p2 = (n, w = 2) => String(n).padStart(w, "0");
// The log rows on screen: every filter of the toolbar applies (source, origin, level, strategy, search);
// Pause keeps the list as it was when paused.
const lgAll = () => (state.logPaused ? state.logFrozen || [] : events);
const lgRows = () => lgAll().filter((e) => (state.logOrigin ?? "All") === "All" || e.origin === state.logOrigin)
  .filter((e) => (state.logLevel ?? "All") === "All" || e.level === state.logLevel.toLowerCase())
  .filter((e) => (state.logStrat ?? "All") === "All" || e.origin === state.logStrat || String(e.message).includes(state.logStrat))
  .filter((e) => { const q = (state.form.logQ ?? "").trim().toLowerCase(); return !q || `${e.source} ${e.origin} ${e.event} ${e.message}`.toLowerCase().includes(q); })
  .map((e) => { const d = new Date(e.t); return { time: `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}.${p2(d.getMilliseconds(), 3)}`, level: e.level.toUpperCase(), source: e.source, origin: e.origin, event: e.event, message: e.message, latency: e.latency ?? null }; }).filter((r) => (state.logSrc === "All" || r.source === state.logSrc) && (state.venue === "Both" || r.source === state.venue || r.source === "System" || r.source === "Strategy"));
const savedNames = () => new Set(strategies.filter((x) => x.saved).map((x) => x._orig?.name ?? x.name));
// A choice that is no longer offered (its strategy was deleted) falls back to All, or it would keep filtering unseen.
const offered = (key, opts) => { if (!opts.includes(state[key] ?? "All")) state[key] = "All"; return opts; };
const logOrigins = () => { const mine = savedNames(); return offered("logOrigin", ["All", ...new Set(lgAll().map((e) => e.origin).filter((o) => o === "Manual" || o === "—" || mine.has(o)))]); };
const logStrategies = () => offered("logStrat", ["All", ...savedNames()]);
export const logSelected = () => (state.logSel >= 0 ? lgRows()[state.logSel] : null);
const $ = (s) => document.querySelector(s);
// A compact dropdown sized like the pills beside it; picking a value filters at once.
const logPick = (label, key, opts) => `<label class="minisel"><span>${label}</span><select data-pickstr="${key}">${opts.map((o) => `<option ${(state[key] ?? "All") === o ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></label>`;
const pills = (key, opts) => `<span class="toggle">${opts.map((o) => `<button class="pill ${state[key] === o ? "on" : ""}" data-set="${key}=${o}">${o}</button>`).join("")}</span>`;
// What each figure means, shown on hover wherever the figure appears.
const TIPS = {
  "Bets": "Number of bets placed.",
  "Trades": "Number of positions opened and closed.",
  "Markets": "Five-minute markets walked through, with or without a bet.",
  "Bars": "Candles walked through.",
  "Win rate": "Share of positions that made money. On Polymarket, compare it with the price paid: buying at 80c needs more than 80% wins.",
  "ROI": "Profit divided by everything staked, all bets added.",
  "ROI on stake": "Profit divided by everything staked: what one dollar bet earned on average.",
  "PnL": "Profit or loss over the whole run, costs included, set-aside money included.",
  "Avg PnL / bet": "Average dollars won or lost per bet (PnL / bets). It grows with the stake.",
  "Avg PnL / trade": "Average dollars won or lost per closed trade, fees included. It grows with the position size.",
  "Staked": "All the stakes added up. The same money is bet again and again, so it is not the capital you need.",
  "Avg stake": "Average dollars put on one bet.",
  "Avg entry": "Average price paid for a share. It is also the win rate needed to break even, before costs.",
  "Equity": "Money at work at the end, never above Max equity.",
  "Set aside": "Profit above Max equity: kept apart, never raises a stake.",
  "Drawdown": "How far the account is below its highest point, now.",
  "Max DD": "Worst fall from a high point to a low point: the biggest losing stretch you would have sat through.",
  "Max gain": "Highest the account ever stood above its start.",
  "Sharpe": "Average daily result over how much it varies, annualised (x sqrt 365). Higher is steadier; above 3 on a backtest is suspicious. Needs 7 days.",
  "Brier": "Average squared gap between the price paid and the outcome: 0 is perfect, 0.25 is a coin flip.",
  "Fees": "Total fees paid.",
  "Streak": "Wins (W) or losses (L) in a row, right now.",
  "Best win streak": "The most winning bets in a row over the run.",
  "Worst loss streak": "The most losing bets in a row over the run: what the stake must survive.",
  "Random buy": "Same exits and sizing, entries picked at random: the strategy should beat it.",
  "Buy & hold": "Buying at the start and holding to the end.",
};
const stat = (k, v, c = "", tip = TIPS[k]) => `<span${tip ? ` title="${tip.replace(/"/g, "&quot;")}" style="cursor:help"` : ""}>${k}<b class="${c}">${v}</b></span>`;
const field = (l, v, t = "number") => `<label class="f">${l}<input type="text" value="${v}" ${t === "number" ? 'style="text-align:right"' : ""}></label>`;
const sel = (l, v, opts = [v]) => `<label class="f">${l}<select>${opts.map((o) => `<option ${o === v ? "selected" : ""}>${o}</option>`).join("")}</select></label>`;
const ck = (l, on = false, key = "") => `<label class="ck"><input type="checkbox" ${on ? "checked" : ""} ${key ? `data-flip="${key}"` : ""}>${l}</label>`;
const chip = (t, k) => `<span class="chip ${k}">⠿ ${t}</span>`;
const strat = () => strategies[state.strat];
export const V = () => (state.venue === "Both" ? state.focus : state.venue);
const isPM = () => V() === "Polymarket";
// The list is filled from the strategies file; a venue with none gets one blank draft to type into (never made-up rules).
function ensureDrafts() {
  const cur = strategies[state.strat];
  for (const v of ["Hyperliquid", "Polymarket"]) {
    const real = strategies.some((x) => x.venue === v && !x.placeholder);
    if (real) for (let i = strategies.length - 1; i >= 0; i--) { const x = strategies[i]; if (x.placeholder && x.venue === v && !x.dirty && !x.saved && !x.entry && !x.exit && !x.short_entry) strategies.splice(i, 1); }
    if (!strategies.some((x) => x.venue === v)) strategies.push({ venue: v, name: "New strategy", tf: v === "Polymarket" ? "5m" : "1m", entry: "", exit: "", short_entry: "", pnl: null, note: "new strategy", placeholder: true });
  }
  state.strat = Math.max(0, strategies.indexOf(cur));
}
ensureDrafts();
export function normalize() {
  ensureDrafts();
  if (state.venue !== "Both") state.focus = state.venue;
  // Greg is the strategy armed by default on Polymarket, picked once when the page loads; a later choice stays.
  const greg = strategies.findIndex((x) => x.name === "Greg" && x.venue === "Polymarket");
  if (!state.userStrat && !state.gregDone && V() === "Polymarket" && greg >= 0) { state.strat = greg; state.gregDone = true; }   // once: any later choice, however made, stays
  if (strategies[state.strat].venue !== V()) state.strat = strategies.findIndex((x) => x.venue === V());
}
const hl = (x) => `<div class="c hl-only">${x}</div>`, pm = (x) => `<div class="c pm-only">${x}</div>`;
const focusPills = () => (state.venue === "Both" ? `<span class="toggle">${["Polymarket", "Hyperliquid"].map((o) => `<button class="pill ${state.focus === o ? "on" : ""}" data-set="focus=${o}">${o === "Polymarket" ? "PM" : "HL"}</button>`).join("")}</span>` : "");
const modeBadge = () => `<span class="mode ${state.live ? "live" : "paper"}">${state.live ? "LIVE" : "PAPER"}</span>`;
const vtag = (v) => `<span class="vtag ${v === "Polymarket" ? "pm" : "hl"}">${v === "Polymarket" ? "PM" : "HL"}</span>`;
const pmKind = (w) => (["up_price", "down_price", "minute", "seconds_left", "fair", "move", "price_age"].includes(w) ? "pmv" : ["pnl", "price", "entry", "tp", "sl", "bars"].includes(w) ? "data" : /^\d/.test(w) || /^-?\d/.test(w) ? "math" : w === "body" ? "var" : "data");
const pmTok = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\b(and|or)\b/g, '<span style="color:var(--accent)">$1</span>').replace(/\b(up_price|down_price|minute|seconds_left|fair|move|price_age)\b/g, '<span style="color:#7f9bff">$1</span>').replace(/\bbody\b/g, '<span style="color:#e87aa6">body</span>').replace(/\b(close|open|pnl|price)\b/g, '<span style="color:#8ab4ff">$1</span>').replace(/(?<![\w#>])(-?\d+(\.\d+)?)\b/g, '<span style="color:#5fd6d0">$1</span>');
const F0 = () => ({ text: "", tok: null });
// The rule being edited is the selected strategy's own text.
const ruleText = () => { const v = strat()?.[ruleKey(state.ruleSide)]; return typeof v === "string" ? v : null; };
const F = () => { const f = F0(), t = ruleText(); return t == null ? f : { ...f, text: t, tok: isPM() ? pmTok(t) : null }; };
const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
let rerender = () => {}, autoRun = () => {}, autoTimer = 0;
export const setRerender = (f) => { rerender = f; };
let toastFn = () => {};
export const setToast = (t) => { toastFn = t; };
export const setAutoRun = (f) => { autoRun = f; };
// The check badge: asks the engine once per text, then shows its verdict.
const validBadge = (field = ruleKey(state.ruleSide)) => {
  const s = strat(), key = `${s.name}|${field}`, c = E.check[key];
  if (E.offline) return `<span class="cap">not checked: engine offline</span>`;
  if (!c || c.text !== (s[field] ?? "")) { if (!checking(key)) { checkRule(s, field, V(), () => { if (E.check[key]) E.check[key].text = s[field] ?? ""; rerender(); }, 0); } return `<span class="cap">checking…</span>`; }
  return c.ok ? `<span class="valid">✓ valid</span>` : `<span class="down" style="font-size:11px">${esc(c.error)}</span>`;
};
export function setSField(field, value) {
  const s = strat();
  if (!s._orig) s._orig = { name: s.name, tf: s.tf, entry: s.entry, exit: s.exit, short_entry: s.short_entry };
  s[field] = value; s.dirty = true;
  if (["entry", "exit", "short_entry"].includes(field)) {
    const key = `${s.name}|${field}`;
    checkRule(s, field, V(), () => {
      if (E.check[key]) E.check[key].text = value;
      rerender();
      // The Builder's results follow the rule: a valid edit runs the backtest again, quietly.
    });
  }
}
// Variables, grouped: a Polymarket rule keeps the Binance candle and the market apart; a cash-out rule also sees the open bet.
// An exit rule reads the open trade (price, entry, pnl, tp, sl, bars); an entry rule gets `price` (the close, or the share price) too.
const varGroups = () => (state.ruleSide === "exit"
  ? { [isPM() ? "Open bet" : "Open trade"]: ["price", "entry", "pnl", "tp", "sl", "bars"], ...(isPM() ? dataGroups(V()) : {}) }
  : (() => { const g = dataGroups(V()); const k = Object.keys(g)[0]; return { ...g, [k]: [...g[k], "price"] }; })());
// What a word of the rule language is, and how to write it: the engine's own notes (GET /api/formula).
const NOTES = { data: null, busy: false };
function loadNotes() {
  if (NOTES.data || NOTES.busy) return;
  NOTES.busy = true;
  api("/api/formula").then((d) => { NOTES.data = d; }).catch(() => { NOTES.data = { fields: {}, notes: {} }; }).finally(() => { NOTES.busy = false; rerender(); });
}
const explainWell = () => {
  loadNotes();
  const w = state.codeSel, N = NOTES.data;
  if (!w) return `<div class="well"><b class="sec" style="font-size:10px">About a word</b><div class="cap" style="margin-top:6px">Click a variable or a function to see what it is and how to write it.</div></div>`;
  const isFn = w in FUNCS, note = N?.notes?.[w] ?? "…", ex = isFn ? insertion(w).join("").replace(/,/g, ", ") : null;
  const use = isFn ? `${ex}` : w === "model_p" ? "model_p >= 0.6" : w === "model_p_down" ? "model_p_down >= 0.6   # the same as model_p <= 0.4" : w === "fair" ? "minute == 3 and fair - up_price >= 0.3" : w === "move" ? "move >= 0.1 and up_price < 0.6" : w === "price_age" ? "price_age <= 30" : ["pnl", "tp", "sl"].includes(w) ? (w === "pnl" ? "pnl >= tp or pnl <= -sl" : `pnl ${w === "tp" ? ">=" : "<="} ${w === "tp" ? "tp" : "-sl"}`) : ["entry", "bars", "price"].includes(w) && state.ruleSide === "exit" ? (w === "bars" ? "bars >= 12" : w === "price" ? "price > entry * 1.01" : "price < entry * 0.99") : isPM() && ["up_price", "down_price"].includes(w) ? `${w} < 0.4` : w === "minute" ? "minute >= 2" : w === "seconds_left" ? "seconds_left < 60" : `${w} > sma(${w}, 20)`;
  return `<div class="well" style="display:grid;gap:6px"><b class="sec" style="font-size:10px">${esc(w)}${isFn ? "()" : ""}</b><span style="font-size:12px;line-height:1.45">${esc(note)}</span><span class="cap">How to write it</span><code class="mono" style="font-size:12px;background:var(--bg);padding:4px 6px;border-radius:5px">${esc(use)}</code>${isFn ? `<span class="cap">${FUNCS[w]} argument${FUNCS[w] === 1 ? "" : "s"}${w in FUNCS && !["abs", "sqrt", "log", "min", "max"].includes(w) && !EXIT_FUNCS.includes(w) ? " · entry rules only" : ""}</span>` : ""}</div>`;
};
const noIndicators = () => isPM() && state.ruleSide === "exit"; // a cash-out rule reads the bet and the market, no indicators
const whenLabel = () => (isPM() ? (state.ruleSide === "entry" ? "BET UP WHEN" : state.ruleSide === "down" ? "BET DOWN WHEN" : "CASH OUT WHEN") : state.ruleSide === "entry" ? "BUY WHEN" : "SELL WHEN");
const sc = (v) => (v >= 3 ? "rgba(61,220,132,.55)" : v >= 1 ? "rgba(61,220,132,.25)" : v > -1 ? "#26272b" : v > -3 ? "rgba(255,92,92,.3)" : "rgba(255,92,92,.5)");
const pmIcon = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 3l12 2-12 4zM2 9l12 2-12 3z"/></svg>`;
const hlIcon = `<svg viewBox="0 0 16 16" width="14" height="14" fill="#97fce4"><circle cx="4" cy="8" r="2.5"/><circle cx="12" cy="8" r="2.5"/><rect x="4" y="7" width="8" height="2"/></svg>`;
const hubHead = (t, sub, right = "") => `<section class="card" style="grid-column:1/-1;flex-direction:row;align-items:center;justify-content:space-between;padding:12px 16px"><div><div class="h1">${t}</div><div class="cap">${sub}</div></div>${right}</section>`;
const link = (h, t, cls = "accent") => `<a class="btn ${cls}" href="#${h}">${t}</a>`;

const resultsCard = (grid = "") => { const R = E.res[V()], pm = isPM();
  return `<section class="card" style="${grid}">
  <div class="row between"><h2 class="sec">Preview</h2><span class="row">${pills("res", ["Overview", "Compare", "Walk-forward"])}</span></div>
  <span class="cap">${runNote()}</span>
  ${previewLater()}${!R || R.sig !== sigOf(strat()) ? empty(previewHint()) : `<div class="stats" style="grid-template-columns:repeat(${pm ? 8 : 7},1fr);max-width:${pm ? 860 : 740}px">${pm ? `${stat("ROI", pctS(R.roi * 100), cls(R.roi))}${stat("PnL", cash(R.pnl), cls(R.pnl))}${stat("Staked", big(R.staked ?? 0, money))}${stat("Max DD", "-" + (R.maxDD * 100).toFixed(1) + "%", "down")}${stat("Bets", n0(R.bets))}${stat("Win rate", (R.winRate * 100).toFixed(1) + "%")}${stat("Markets", n0(R.markets))}${sharpeStat(R.sharpe)}` : `${stat("PnL", pctS(R.pnlPct), cls(R.pnlPct))}${stat("Max DD", pctS(R.maxDD), "down")}${stat("Trades", n0(R.trades))}${stat("Win rate", (R.winRate * 100).toFixed(1) + "%")}${stat("Fees", money(R.fees))}${stat("Bars", n0(R.bars))}${sharpeStat(R.sharpe)}`}</div>
  <div class="row grow" style="align-items:stretch;gap:20px;min-height:0">
    <div style="flex:1;display:flex;flex-direction:column;min-width:0"><canvas id="eq"></canvas>
      <div class="row" style="gap:16px;font-weight:600;font-size:12px">${pm ? `<span class="accent">strategy</span><span style="color:var(--indigo)">always UP ${pctS(R.baselines.up.roi * 100)}</span><span class="muted">always DOWN ${pctS(R.baselines.down.roi * 100)}</span>` : `<span class="accent">strategy ${pctS(R.pnlPct)}</span><span style="color:var(--indigo)">random buy ${pctS(R.randomPct)}</span><span class="muted">buy &amp; hold ${pctS(R.holdPct)}</span>`}</div></div>
    <div style="width:250px;display:grid;gap:10px;align-content:start"><b style="font-size:11px">How ${pm ? "bets" : "trades"} end</b>${reasonBars(R.reasons)}</div>
  </div>`}</section>`; };

// -- Compare: the strategy under every take profit x stop loss pair --------------------------
const sweepKeys = () => (isPM() ? ["sweepTpPM", "sweepSlPM", "10, 25, 50, 100", "10, 25, 50"] : ["sweepTpHL", "sweepSlHL", "5, 10, 15, 20, 25", "3, 8, 13, 18, 23"]);
const sweepBody = () => { const [kt, ks, dt, ds] = sweepKeys(), s = strat(); return { venue: V(), entry: s.entry ?? "", short_entry: s.short_entry ?? "", exit: s.exit ?? "", timeframe: state.btTf, days: 90, tps: state.form[kt] ?? dt, sls: state.form[ks] ?? ds }; };
const sweepSig = () => JSON.stringify(sweepBody());
let sweepTimer = 0;
function sweepLater() {
  const s = strat(), sig = sweepSig(), W = E.sweep;
  if (state.res !== "Compare" || location.hash !== "#builder" || E.offline || !hasRule(s) || badRule(s) || W?.sig === sig || W?.busy === sig) return;
  clearTimeout(sweepTimer);
  sweepTimer = setTimeout(async () => {
    E.sweep = { ...(E.sweep || {}), busy: sig, err: "" }; rerender();
    try { const d = await api("/api/sweep", JSON.parse(sig)); if (E.sweep.busy === sig) E.sweep = { sig, data: d }; }
    catch (e) { if (E.sweep.busy === sig) E.sweep = { sig, err: e.message }; }
    rerender();
  }, 600);
}
const heatCol = (v, m) => { const a = Math.min(1, Math.abs(v) / (m || 1)) * 0.6 + 0.08; return v >= 0 ? `rgba(61,220,132,${a.toFixed(2)})` : `rgba(255,92,92,${a.toFixed(2)})`; };
const compareCard = () => { const [kt, ks, dt, ds] = sweepKeys(), W = E.sweep, s = strat(), fresh = W?.sig === sweepSig(), D = fresh ? W.data : null;
  sweepLater();
  const status = E.offline ? "engine offline" : !hasRule(s) ? "Write a rule to compare its exits." : badRule(s) ? "Fix the rule to compare its exits." : W?.busy ? "computing every pair in the engine…" : W?.err && fresh ? `<span class="down">${esc(W.err)}</span>` : D ? `last 90 days${isPM() ? "" : " · " + state.btTf} · ${D.cells.length} runs` : "computing…";
  let grid = "";
  if (D) {
    const m = Math.max(...D.cells.map((c) => Math.abs(c.pnlPct))), best = D.cells.reduce((a, c) => (c.pnlPct > a.pnlPct ? c : a), D.cells[0]);
    const cell = (tp, sl) => { const c = D.cells.find((x) => x.tp === tp && x.sl === sl);
      return `<td class="sw-cell ${c === best ? "best" : ""}" style="background:${heatCol(c.pnlPct, m)}"><b>${pctS(c.pnlPct, 1)}</b><span class="tip">TP ${tp}% · SL ${sl}%<br>return ${pctS(c.pnlPct)}<br>${n0(c.trades)} ${isPM() ? "bets" : "trades"} · win ${(c.winRate * 100).toFixed(0)}%<br>max drawdown ${pctS(c.maxDD, 1)}</span></td>`; };
    E.sweepNote = `Best: <b class="up">TP ${best.tp}% · SL ${best.sl}%</b> → ${pctS(best.pnlPct)} over ${n0(best.trades)} ${isPM() ? "bets" : "trades"}. Hover a cell for its details.${D.usesTpSl ? "" : ` <span class="accent">The exit rule does not read tp or sl, so every cell is the same: use them in the ${isPM() ? "cash-out" : "exit"} rule (e.g. pnl &gt;= tp or pnl &lt;= -sl)${isPM() ? "" : ", or leave it empty"}.</span>`}`;
    grid = `<table class="sweep"><tr><th class="corner">SL ↓ · TP →</th>${D.tps.map((t) => `<th>${t}%</th>`).join("")}</tr>${D.sls.map((sl) => `<tr><th>${sl}%</th>${D.tps.map((tp) => cell(tp, sl)).join("")}</tr>`).join("")}</table>`;
  }
  return `<section class="card"><div class="row between"><h2 class="sec">Preview</h2><span class="row">${pills("res", ["Overview", "Compare", "Walk-forward"])}</span></div>
    <span class="cap">Take profit × stop loss: the same strategy with each pair · ${status}</span>${D ? `<span class="cap">${E.sweepNote}</span>` : ""}
    <div class="row grow" style="align-items:stretch;gap:20px;min-height:0"><div class="grow scroll" style="flex:1;min-width:0">${grid || empty(W?.busy ? "computing…" : "")}</div>
    <div style="width:230px;display:grid;gap:10px;align-content:start"><b style="font-size:11px">Values to try</b><label class="f">Take profit % (columns)<input type="text" ${bind(kt, dt)}></label><label class="f">Stop loss % (rows)<input type="text" ${bind(ks, ds)}></label><span class="cap">Up to 8 values each, separated by commas. The grid updates on its own.</span></div></div></section>`; };

// -- Walk-forward: the strategy on successive periods, one after the other ---------------------
const wfBody = () => { const s = strat(); return { venue: V(), entry: s.entry ?? "", short_entry: s.short_entry ?? "", exit: s.exit ?? "", timeframe: state.btTf, days: isPM() ? 90 : 365, folds: Number(state.form.wfFolds || 6) }; };
let wfTimer = 0;
function wfLater() {
  const s = strat(), sig = JSON.stringify(wfBody()), W = E.wf;
  if (state.res !== "Walk-forward" || location.hash !== "#builder" || E.offline || !hasRule(s) || badRule(s) || W?.sig === sig || W?.busy === sig) return;
  clearTimeout(wfTimer);
  wfTimer = setTimeout(async () => {
    E.wf = { ...(E.wf || {}), busy: sig }; rerender();
    try { const d = await api("/api/walkforward", JSON.parse(sig)); if (E.wf.busy === sig) E.wf = { sig, data: d }; }
    catch (e) { if (E.wf.busy === sig) E.wf = { sig, err: e.message }; }
    rerender();
  }, 400);
}
const wfCard = () => { const s = strat(), sig = JSON.stringify(wfBody()), W = E.wf, fresh = W?.sig === sig, D = fresh ? W.data : null;
  wfLater();
  const status = E.offline ? "engine offline" : !hasRule(s) ? "Write a rule to test it over time." : badRule(s) ? "Fix the rule first." : W?.busy ? "computing each period in the engine…" : W?.err && fresh ? `<span class="down">${esc(W.err)}</span>` : D ? `last ${isPM() ? 90 : 365} days in ${D.folds.length} consecutive periods · ${D.positive} of ${D.folds.length} positive · mean ${pctS(D.mean, 2)}` : "computing…";
  const rows = D ? D.folds.map((f, i) => `<tr><td>${i + 1}</td><td>${esc(f.from)}</td><td>${esc(f.to)}</td><td>${n0(f.trades)}</td><td>${(f.winRate * 100).toFixed(0)}%</td><td class="${cls(f.pnlPct)}">${pctS(f.pnlPct, 2)}</td><td class="muted">${f.holdPct != null ? pctS(f.holdPct, 2) : f.roiPct != null ? pctS(f.roiPct, 1) + " ROI" : ""}</td></tr>`).join("") : "";
  return `<section class="card"><div class="row between"><h2 class="sec">Preview</h2><span class="row">${pills("res", ["Overview", "Compare", "Walk-forward"])}</span></div>
    <span class="cap">The same rule on successive periods, each tested on its own: a strategy that only works in one of them is a fit, not an edge · ${status}</span>
    <div class="row grow" style="align-items:stretch;gap:20px;min-height:0"><div class="grow scroll" style="flex:1;min-width:0">${D ? `<table class="nowrap"><tr><th>#</th><th>From (UTC)</th><th>To</th><th>${isPM() ? "Bets" : "Trades"}</th><th>Win</th><th>Return</th><th>${isPM() ? "ROI" : "Hold"}</th></tr>${rows}</table>` : empty(W?.busy ? "computing…" : "")}</div>
    <div style="width:230px;display:grid;gap:10px;align-content:start"><b style="font-size:11px">Periods</b><label class="f">Number of periods (2 to 24)<input type="text" ${bind("wfFolds", 6)} style="text-align:right"></label><span class="cap">The span is cut in equal consecutive periods. Nothing is fitted: each period just reports what the rule did there.</span></div></div></section>`; };

const stratList = () => `<section class="card" style="gap:10px;padding:12px"><div class="grow scroll" style="display:grid;gap:8px;align-content:start">${strategies.map((s, i) => s.venue !== V() ? "" : `<div class="list-item ${i === state.strat ? "on" : ""}" data-set="strat=${i}"><span>${s.name}</span><span class="${s.pnl == null ? "muted" : s.pnl >= 0 ? "up" : "down"}">${s.pnl == null ? (s.saved ? "saved" : "draft") : (s.pnl >= 0 ? "+" : "") + s.pnl + "%"}</span></div>`).join("")}</div><button class="btn accent" style="width:100%" data-act="eng-new">Create a strategy</button></section>`;


export function balances() {
  const v = state.venue === "Both" ? null : state.venue, eq = equity(feed, v), st = startEquity(v), T = liveTotals();
  const live = v === "Polymarket" ? T.pm : v === "Hyperliquid" ? T.hl : T.hl == null && T.pm == null ? null : (T.hl ?? 0) + (T.pm ?? 0);
  const h = feed.hl.account, p = feed.pm.account, err = v === "Polymarket" ? p?.error : v === "Hyperliquid" ? h?.error : h?.error || p?.error;
  return { paper: working(feed, v), paperPnl: eq - st, paperPct: st > 0 ? ((eq - st) / st) * 100 : 0, live, liveNote: err && live == null ? "error" : live == null ? "—" : "" };
}
const cents = (p) => (p == null ? "—" : Math.abs(p * 100 - Math.round(p * 100)) < 0.05 ? `${Math.round(p * 100)}¢` : `${(p * 100).toFixed(1)}¢`);
const compact = (n) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}k` : `$${Math.round(n)}`);
const clock = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16);
const pxFmt = (v) => (v == null ? "—" : v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 1 }) : v >= 100 ? v.toFixed(2) : v.toFixed(3));
const money = (n) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const latCls = (ms) => (ms == null ? "muted" : ms <= 120 ? "up" : ms <= 300 ? "accent" : "down");
export const latency = () => ({ pm: feed.pm.latency, hl: feed.hl.latency, cls: latCls });

function pmData() {
  const S = feed.pm, m = S.market;
  if (!(health(S).ok && m)) return { live: false, why: S.error || S.status, title: "Polymarket BTC 5m · no feed", win: "—", closes: "--:--", up: { bid: null, ask: null, mid: null }, down: { bid: null, ask: null, mid: null }, spread: "—", liquidity: "—", depth: "—", target: null, btc: null, tape: [] };
  const pick = (n, i) => m.outcomes.find((o) => o.name.toLowerCase() === n) ?? m.outcomes[i];
  const u = pick("up", 0), d = pick("down", 1);
  const side = (o) => { const b = S.books[o.token], bid = b?.bids[0]?.price ?? null, ask = b?.asks[0]?.price ?? null; return { bid, ask, mid: bid != null && ask != null ? (bid + ask) / 2 : (bid ?? ask ?? o.price) }; };
  const U = side(u), D = side(d), ub = S.books[u.token];
  const depth = ub ? [...ub.bids.slice(0, 5), ...ub.asks.slice(0, 5)].reduce((a, l) => a + l.price * l.size, 0) : null;
  const btc = feed.hl.btcMid ?? feed.hl.mids.BTC ?? null;
  const t2 = (ts) => new Date(ts).toISOString().slice(11, 19);
  return { live: true, startMs: m.startMs, endMs: m.endMs, slug: m.slug, title: m.question, win: `${hhmm(m.startMs)}–${hhmm(m.endMs)} UTC`, closes: clock(m.endMs - Date.now()), up: U, down: D, spread: U.bid != null && U.ask != null ? `${Math.round((U.ask - U.bid) * 100)}¢` : "—", liquidity: compact(m.liquidity), depth: depth == null ? "—" : compact(depth), target: S.target, btc, tape: S.trades.slice(0, 5).map((t) => ({ time: t2(t.ts || Date.now()), side: t.token === d.token ? "DOWN" : "UP", px: t.price, size: t.size })) };
}
// BTC for Polymarket: Binance spot by WebSocket when it is live, else Hyperliquid's BTC perp.
function btcData() {
  const B = feed.bn, want = B.series[`BTC|${state.tf}`], c = want?.length >= 2 ? want : B.series["BTC|1m"];
  if (binanceLive() && c && c.length >= 2) return { live: true, candles: c, price: B.mids.BTC ?? c.at(-1).c, src: `Binance BTC/USDT spot${c === want ? "" : " · 1m while " + state.tf + " loads"}`, S: B };
  return { ...hlData(), src: "Hyperliquid BTC perp", S: feed.hl };
}
function hlData() {
  const S = feed.hl, c = S.series[`${S.coin}|${S.interval}`];
  return c && c.length >= 2 && health(S).ok ? { live: true, candles: c, price: S.mids[S.coin] ?? c.at(-1).c } : { live: false, candles: [], price: null };
}
const statusChip = (S) => { const h = health(S); return h.ok ? `<span class="up" style="font-size:11px">● live</span>` : `<span class="accent" style="font-size:11px" title="${h.why}">○ ${h.label} · no data${h.why ? " · " + h.why : ""}</span>`; };

const pmCard = () => { const d = pmData(), pl = feed.pm.latency, sel = state.pmSel === "DOWN" ? d.down : d.up, ret = sel.ask ? (1 / sel.ask - 1) * 100 : null, delta = d.btc && d.target ? ((d.btc - d.target) / d.target) * 100 : null;
  const tile = (n, o) => `<div class="tile ${state.pmSel === n ? (n === "UP" ? "up" : "down") : ""}" data-set="pmSel=${n}" style="cursor:pointer" title="Show ${n} details"><div class="row between"><b class="${n === "UP" ? "up" : "down"}">${n}</b><span class="${n === "UP" ? "up" : "down"}" style="font-size:24px;font-weight:700">${(o.mid * 100).toFixed(1)}¢</span></div><div style="height:3px;background:var(--${n === "UP" ? "up" : "down"});width:${Math.min(100, o.mid * 100)}%;margin:4px 0 8px;border-radius:2px"></div><div class="row between" style="font-size:11px"><span class="faint">bid ${cents(o.bid)} · ask ${cents(o.ask)}</span><b class="${n === "UP" ? "muted" : "down"}">${o.ask ? "×" + (1 / o.ask).toFixed(2) : ""}</b></div></div>`;
  return `<section class="card" style="padding:16px 18px;gap:6px">
      <div class="row between"><div class="row"><b class="sec" style="color:var(--muted)">Polymarket</b><span class="pill">5m</span></div>${statusChip(feed.pm)}</div>
      <div style="font-size:17px;font-weight:600;margin-top:4px">${d.title}</div>
      <div class="row between muted" style="font-size:11px"><span>${d.win}</span><span>closes in <b style="font-size:20px;color:var(--text);margin-left:6px">${d.closes}</b></span></div>
      <span class="${latCls(pl)}" style="font-size:11px;font-weight:700;letter-spacing:.1em">PM DELAY ● ${pl ?? "—"} ms</span>
      <div class="grid g2" style="gap:8px">${tile("UP", d.up)}${tile("DOWN", d.down)}</div>
      <div class="grid g2" style="font-size:11px;gap:2px 20px">${[["SPREAD", sel.bid != null && sel.ask != null ? `${Math.round((sel.ask - sel.bid) * 100)}¢` : d.spread, "LIQUIDITY", d.liquidity], ["DEPTH", d.depth, "TARGET", d.target ? pxFmt(d.target) : "—"], ["BTC", d.btc ? pxFmt(d.btc) : "—", "Δ OPEN", delta == null ? "—" : (delta >= 0 ? "+" : "") + delta.toFixed(2) + "%"], ["RETURN", ret == null ? "—" : "+" + ret.toFixed(0) + "%", "PER $100", sel.ask ? "$" + (100 / sel.ask).toFixed(0) : "—"]].map(([a, b, c, e]) => `<div class="row"><span class="faint" style="width:56px">${a}</span><b>${b}</b></div><div class="row"><span class="faint" style="width:70px">${c}</span><b class="${c === "Δ OPEN" && delta != null ? (delta >= 0 ? "up" : "down") : ""}">${e}</b></div>`).join("")}</div>
      <div class="cap" style="padding:2px 0"><b class="${state.pmSel === "UP" ? "up" : "down"}">${state.pmSel}</b> selected: ${state.pmSel} at ${cents(sel.ask)} pays ${sel.ask ? "$" + (100 / sel.ask).toFixed(0) : "—"} per $100 if it wins. Click a tile to switch.</div>
      <div class="row between" style="margin-top:6px"><b class="sec" style="color:var(--muted)">BTC / USD${health(feed.hl).ok ? "" : " · no feed"}</b><b class="${delta == null ? "muted" : delta >= 0 ? "up" : "down"}" style="font-size:11px">${delta == null ? "" : (delta >= 0 ? "ABOVE " : "BELOW ") + (delta >= 0 ? "+" : "") + delta.toFixed(2) + "%"}</b></div><canvas id="btc"></canvas>
      <b class="sec" style="color:var(--muted)">Tape</b><div class="mono" style="font-size:11px;color:var(--muted);display:grid;gap:1px">${d.tape.map((t) => `<div style="display:grid;grid-template-columns:80px 70px 1fr auto"><span>${t.time}</span><span class="${t.side === "UP" ? "up" : "down"}">${t.side}</span><span style="text-align:right;padding-right:30px">${cents(t.px)}</span><span>× ${(+t.size).toFixed(2)}</span></div>`).join("") || `<div>waiting for trades…</div>`}</div>${posStrip("Polymarket")}</section>`; };

const COINS = ["HYPE", "BTC", "ETH", "SOL"];
const livePick = () => { const cur = liveStrategy();
  return `<select data-livepick="${V()}" title="the strategy armed on this venue; the Builder does not change it" style="width:180px;font:12px var(--ui)">${cur ? "" : `<option value="" selected disabled>choose…</option>`}${strategies.map((x) => (x.venue !== V() ? "" : `<option value="${esc(x._orig?.name ?? x.name)}" ${x === cur ? "selected" : ""}>${esc(x.name)}</option>`)).join("")}</select>`; };
const TFS = ["1m", "3m", "5m", "15m", "30m", "1h", "4h"];
const chartOpts = () => `<span class="chart-opts">${ck("Volume", state.vol, "vol")}${ck("Bollinger", state.bb, "bb")}${pan.off ? `<button class="btn sm" data-act="pan-latest" title="back to the latest candle">⇥ latest</button>` : ""}</span>`;
// The visible window of a live candle chart: how many candles, and how far back from the newest.
export const pan = { n: 120, off: 0 };
export function panWindow(all) {
  const n = Math.max(15, Math.min(all.length, Math.round(pan.n))), off = Math.max(0, Math.min(all.length - n, pan.off));
  pan.n = n; pan.off = off;
  const end = all.length - Math.round(off);
  return all.slice(Math.max(0, end - n), end);
}
const hlCard = () => { const h = hlData(), S = feed.hl;
  return `<section class="card" style="padding:14px 16px"><div class="row between"><div class="row"><b style="font-size:17px;color:var(--muted)">${state.coin}</b>${statusChip(S)}</div><div class="row"><b style="font-size:19px;color:var(--muted)">${pxFmt(h.price)}</b></div></div>
      <div class="row between" style="flex-wrap:wrap"><div class="row">${pills("coin", COINS)}</div><div class="row" style="flex-wrap:wrap;justify-content:flex-end">${chartOpts()}${pills("tf", ["1m", "3m", "5m", "15m", "30m", "1h"])}</div></div><canvas id="hl" class="pannable" title="drag to move, scroll to zoom, double-click for the latest"></canvas>${posStrip("Hyperliquid")}</section>`; };

const bookRows = (side, n) => {
  const S = feed.hl, b = S.status === "live" && S.book?.coin === S.coin ? S.book : null;
  if (b) { const lv = (side === "ask" ? b.asks : b.bids).slice(0, n), mx = Math.max(...lv.map((l) => l.sz), 1e-9), rows = lv.map((l) => `<div class="book-row mono"><span></span><span class="${side === "ask" ? "down" : "up"}">${pxFmt(l.px)}</span><span class="muted">${l.sz >= 1000 ? l.sz.toFixed(0) : l.sz.toFixed(2)}</span><span class="faint">${compact(l.px * l.sz)}</span><i style="width:${(l.sz / mx) * 100}%;background:var(--${side === "ask" ? "down" : "up"})"></i></div>`); return (side === "ask" ? rows.reverse() : rows).join(""); }
  return side === "ask" ? `<div class="cap" style="padding:10px 4px">No order book: the Hyperliquid feed is not live.</div>` : "";
};
const posStrip = (venue) => { const rows = P.positions.filter((p) => p.venue === venue); if (state.venue !== "Both") return "";
  return `<div style="border-top:1px solid var(--border);padding-top:6px;display:grid;gap:4px"><span class="cap">Paper positions</span>${rows.map((r) => `<div class="row between mono" style="font-size:11px"><span>${r.market} ${r.kind === "bet" ? r.side : r.side + " " + r.lev + "x"} <span class="muted">${r.kind === "bet" ? "$" + r.stake.toFixed(0) + " @ " + cents(r.entry) : "$" + r.size.toFixed(0) + " @ " + pxFmt(r.entry)}</span></span><span class="row">${pnlCell(pnlOf(feed, r), baseOf(r))}<button class="btn sm" data-act="close-${r.id}">Close</button></span></div>`).join("") || `<span class="cap">none open</span>`}</div>`; };
const midOf = (c) => feed.hl.mids[c] ?? null;
const homePM = () => { const d = pmData(); return `<div style="display:grid;gap:10px;align-content:start"><b class="sec" style="font-size:10px;color:var(--muted)">Polymarket · BTC 5m</b><div class="grid g2"><div class="tile up" style="display:flex;justify-content:space-between;align-items:center"><span class="up mono" style="font-size:10px">UP</span><b class="up mono" style="font-size:17px">${(d.up.mid * 100).toFixed(1)}¢</b></div><div class="tile down" style="display:flex;justify-content:space-between;align-items:center"><span class="down mono" style="font-size:10px">DOWN</span><b class="down mono" style="font-size:17px">${(d.down.mid * 100).toFixed(1)}¢</b></div></div><div class="row between mono" style="font-size:11px"><span class="muted">closes in</span><b>${d.closes}</b></div><div class="progress"><i style="width:30%"></i></div><div class="row between mono" style="font-size:11px;border-top:1px solid var(--border);padding-top:10px"><span>BTC</span><span>${d.btc ? pxFmt(d.btc) : "—"}</span></div></div>`; };
const homeHL = () => { const S = feed.hl, bk = S.book?.coin === state.coin && health(S).ok ? S.book : null, mid = midOf(state.coin);
  const bid = bk?.bids[0]?.px ?? null, ask = bk?.asks[0]?.px ?? null;      // no book, no bid or ask: never derived from the mid
  return `<div style="display:grid;gap:10px;align-content:start"><b class="sec" style="font-size:10px;color:var(--muted)">Hyperliquid · ${state.coin} perp</b>
  <div class="grid g2"><div class="tile up" style="display:flex;justify-content:space-between;align-items:center"><span class="up mono" style="font-size:10px">BID</span><b class="up mono" style="font-size:17px">${bid != null ? pxFmt(bid) : "—"}</b></div><div class="tile down" style="display:flex;justify-content:space-between;align-items:center"><span class="down mono" style="font-size:10px">ASK</span><b class="down mono" style="font-size:17px">${ask != null ? pxFmt(ask) : "—"}</b></div></div>
  <div class="row between mono" style="font-size:11px"><span class="muted">spread</span><b>${bid != null && ask != null ? pxFmt(ask - bid) : "—"}</b></div>
  <div style="display:grid;gap:6px">${["HYPE", "BTC", "ETH", "SOL"].map((c) => `<a class="stile wide ${state.coin === c ? "on" : ""}" data-set="coin=${c}"><span class="mono">${c}</span><b class="mono">${pxFmt(midOf(c))}</b></a>`).join("")}</div>
  <canvas id="hlmini" style="max-height:80px;min-height:50px"></canvas></div>`; };
const bind = (k, d) => `value="${state.form[k] ?? d}" data-bind="${k}"`;
const posRows = (list, closable) => list.map((r) => { const pnl = pnlOf(feed, r), mark = markOf(feed, r); return `<tr><td>${vtag(r.venue)}</td><td>${r.market}</td><td>${r.kind === "bet" ? r.side : r.side + " " + r.lev + "x"}</td><td>$${(r.kind === "bet" ? r.stake : r.size).toFixed(0)}</td><td>${r.kind === "bet" ? cents(r.entry) : pxFmt(r.entry)}</td><td>${r.kind === "bet" ? cents(mark) : pxFmt(mark)}</td><td style="text-align:right" title="PnL and % of margin (perp) or stake (bet)">${pnlCell(pnl, baseOf(r))}</td>${closable ? `<td style="text-align:right"><button class="btn sm" data-act="close-${r.id}">${r.kind === "bet" && Date.now() >= r.endMs ? "settling" : "Close"}</button> <button class="btn sm" data-act="discard-${r.id}" title="Discard: erase it as if it never happened (money back, no PnL kept)">×</button></td>` : ""}</tr>`; }).join("");
const usd = (n) => `<span class="${n >= 0 ? "up" : "down"}">${n >= 0 ? "+" : "-"}$${Math.abs(n).toFixed(2)}</span>`;
// PnL as a percentage of what is at risk: margin for a perp (return on margin), stake for a bet, start equity for the account.
const pct = (n, base) => (base > 0 ? `<span class="${n >= 0 ? "up" : "down"}" style="font-size:.92em">${n >= 0 ? "+" : ""}${((n / base) * 100).toFixed(2)}%</span>` : "");
const pnlCell = (n, base, stack = false) => `<span style="white-space:nowrap">${usd(n)}${stack ? "<br>" : " "}${pct(n, base)}</span>`;
const baseOf = (p) => (p.kind === "bet" ? p.stake : p.margin);

const bothBars = () => { const d = pmData(), cp = "padding:5px 8px;width:58px;text-align:right";
  const pm = `<div class="bar-foot row" style="flex:1"><span class="vtag pm">PM</span><b class="${state.pmSel === "UP" ? "up" : "down"}">${state.pmSel}</b><span style="flex:1"></span><label class="cap">Stake ${stakeBox("${cp}")}</label>${modeBadge()}<button class="btn up ${state.pmSel === "UP" ? "sel" : ""}" data-act="pm-UP">Bet UP ${cents(d.up.ask)}</button><button class="btn down ${state.pmSel === "DOWN" ? "sel" : ""}" data-act="pm-DOWN">Bet DOWN ${cents(d.down.ask)}</button></div>`;
  const hl = `<div class="bar-foot row" style="flex:1"><span class="vtag hl">HL</span><b>${state.coin}</b><span style="flex:1"></span><label class="cap">Margin $ <input type="text" ${bind("hlSize", 100)} style="${cp}"></label><label class="cap">x <input type="text" ${bind("hlLev", 5)} style="${cp};width:42px"></label><label class="cap">TP% <input type="text" ${bind("hlTp", 5)} style="${cp};width:42px"></label><label class="cap">SL% <input type="text" ${bind("hlSl", 3)} style="${cp};width:42px"></label><label class="cap" title="Optional: a limit price rests until the book reaches it (paper)">Limit <input type="text" ${bind("hlLimit", "")} placeholder="market" style="${cp};width:70px"></label><label class="cap" title="Optional: once TP is reached, close when the profit pulls back this many %">Trail% <input type="text" ${bind("hlTrail", "")} placeholder="off" style="${cp};width:42px"></label>${modeBadge()}<button class="btn up" data-act="hl-Long">Buy / Long</button><button class="btn down" data-act="hl-Short">Sell / Short</button></div>`;
  return pm + hl; };
const pmView = () => { const d = pmData(), mine = [...P.positions.filter((p) => p.venue === "Polymarket").map((p) => ({ ...p, open: true })), ...P.history.filter((h) => h.venue === "Polymarket").slice(0, 4)];
  return pmCard() + `<section class="card"><div class="row between"><div class="row"><b class="sec">BTC / USD</b>${statusChip(btcData().S)}<b class="mono" style="font-size:15px">${pxFmt(btcData().price)}</b></div>${pills("tf", ["1m", "3m", "5m", "15m", "30m", "1h"])}</div><div class="row between cap"><span class="row">${chartOpts()}<span>${btcData().src}, live</span></span><span>${d.target ? "window target " + pxFmt(d.target) : "target loading…"}</span></div><canvas id="hl" class="pannable" title="drag to move, scroll to zoom, double-click for the latest"></canvas>
  ${liveSignalCard(d, FAIR.value, pmSignal())}
  <b class="sec" style="color:var(--muted)">Your paper bets</b>
  <table><tr><th>Side</th><th>Stake</th><th>Entry</th><th>Now / result</th><th></th></tr>${mine.map((p) => `<tr><td>${p.side}</td><td>$${p.stake.toFixed(0)}</td><td>${cents(p.entry)}</td><td>${p.open ? `${cents(markOf(feed, p))} ${pnlCell(pnlOf(feed, p), p.stake)}` : `${pnlCell(p.pnl, p.stake)} <span class="muted">${p.reason}</span>`}</td><td style="text-align:right">${p.open ? `<button class="btn sm" data-act="close-${p.id}">Close</button>` : ""}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">no bets yet: place one with the buttons below</td></tr>`}</table></section>`; };

// LIVE mode: the account's own positions, read from its public address. Orders go through live_api.py, behind the desktop app's guards.
const livePositions = () => { const A = feed.hl.account, rows = A?.positions || [];
  return `<section class="card scroll" style="gap:4px;padding:10px 14px;min-height:0;max-height:42vh"><div class="row between"><b class="sec">Live positions</b><span class="cap">${A?.value != null ? money(A.value) : "—"}</span></div>${!A ? `<div class="cap" style="line-height:1.5">No live account: add a wallet address in Settings to read its positions (public, read-only).</div>` : `<table>${rows.map((p) => `<tr><td>${p.coin} ${p.size > 0 ? "Long" : "Short"}${p.lev ? " " + p.lev + "x" : ""}<br><span class="muted">${money(Math.abs(p.value))} @ ${p.entry != null ? pxFmt(p.entry) : "—"}${p.liq != null ? " · liq " + pxFmt(p.liq) : ""}</span></td><td style="text-align:right">${pnlCell(p.pnl, p.margin, true)}${p.coin === "BTC" ? `<br><button class="btn sm" data-act="live-close" title="close the whole BTC position, reduce-only">Close</button>` : ""}</td></tr>`).join("") || `<tr><td class="muted">none open</td></tr>`}</table>`}</section>`; };
const hlView = () => { const h = hlData(), S = feed.hl, f = state.form, size = +(f.hlSize ?? 100) || 0, lev = +(f.hlLev ?? 5) || 1, mid = h.price, liq = mid * (1 - 0.9 / lev), liqS = mid * (1 + 0.9 / lev);
  // The book takes the height the positions leave: it shrinks as positions open (down to 160 px), grows as they close.
  return hlCard() + `<div id="hlcol" style="display:grid;grid-template-rows:minmax(160px,1fr) minmax(0,auto) auto;gap:8px;min-height:0">
  <section class="card" style="padding:10px 14px;gap:2px;min-height:0;display:flex;flex-direction:column"><div class="row between"><b class="sec">Order book</b><span class="cap mono">${S.latency != null ? S.latency + " ms" : ""}</span></div>
    <div style="flex:1;min-height:0;display:flex;flex-direction:column;justify-content:flex-end;overflow:hidden">${bookRows("ask", 20)}</div>
    <div class="row between mono" style="padding:4px 0;border-block:1px solid var(--border);font-size:12px"><b>${pxFmt(h.price)}</b><span class="muted">${S.book && S.book.asks[0] && S.book.bids[0] ? "spread " + pxFmt(S.book.asks[0].px - S.book.bids[0].px) : ""}</span></div>
    <div style="flex:1;min-height:0;overflow:hidden">${bookRows("bid", 20)}</div></section>
  ${state.live ? livePositions() : `<section class="card scroll" style="gap:4px;padding:10px 14px;min-height:0;max-height:42vh"><div class="row between"><b class="sec">Paper positions</b><span class="cap">${money(working(feed, "Hyperliquid"))}</span></div><table>${P.positions.filter((p) => p.venue === "Hyperliquid").map((r) => `<tr><td>${r.coin} ${r.side} ${r.lev}x<br><span class="muted">$${r.size.toFixed(0)} @ ${pxFmt(r.entry)}</span></td><td style="text-align:right" title="PnL and % of margin">${pnlCell(pnlOf(feed, r), r.margin, true)}</td><td style="text-align:right"><button class="btn sm" data-act="close-${r.id}">Close</button></td></tr>`).join("") || `<tr><td class="muted">none open</td></tr>`}</table></section>`}
  <section class="card" style="gap:8px;padding:12px 14px"><div class="row between"><b class="sec">Trade ${state.coin}</b>${modeBadge()}</div>
  <div class="grid g2" style="gap:8px"><label class="f">Margin (USD)<input type="text" ${bind("hlSize", 100)} style="text-align:right"></label><label class="f">Leverage ×<input type="text" ${bind("hlLev", 5)} style="text-align:right"></label><label class="f">TP %<input type="text" ${bind("hlTp", 5)} style="text-align:right"></label><label class="f">SL %<input type="text" ${bind("hlSl", 3)} style="text-align:right"></label></div>
  <span class="cap mono">Position ${money(size * lev)} (margin × ${lev}) · Liq. long ${pxFmt(liq)} / short ${pxFmt(liqS)} · Fee ~${(FEE * 100).toFixed(2)}%</span><div class="grid g2" style="gap:8px"><button class="btn up" data-act="hl-Long">Buy / Long</button><button class="btn down" data-act="hl-Short">Sell / Short</button></div></section></div>`; };

const liveBookHtml = () => { const T = liveTotals(), A = feed.hl.account, pa = feed.pm.account, E2 = LB.err, row = (k, v) => `<div class="row between"><span class="cap">${k}</span><b class="mono">${v}</b></div>`, m = (x) => (x != null ? money(x) : "—"), er = (x) => (x ? `<span class="down" style="font-size:11px">${esc(x)}</span>` : "");
  const hlW = state.venue !== "Polymarket" && (T.hl != null || A || E2.hyperliquid) ? `<div class="well" style="display:grid;gap:6px">${row("Hyperliquid account value", m(T.hl))}${row("Margin used", m(A?.marginUsed ?? LB.hl?.locked))}${row("Open notional", m(A?.notional))}${er(E2.hyperliquid || A?.error)}</div>` : "";
  const pmW = state.venue !== "Hyperliquid" && (T.pmCash != null || pa || E2.polymarket) ? `<div class="well" style="display:grid;gap:6px">${row("Polymarket cash (USDC)", m(T.pmCash))}${row("Positions value", m(T.pmPos))}${row("Total", m(T.pm))}${er(E2.polymarket || pa?.error)}</div>` : "";
  return hlW + pmW ? hlW + pmW + `<span class="cap" style="line-height:1.5">Balances of the accounts connected in the desktop app (keys in its Keychain), refreshed every 20 s; the positions value of a Polymarket wallet comes from its public address.</span>` : `<div class="well cap" style="line-height:1.5">No live account is connected. Add its key and address in Settings to read its balance, or just a wallet address for a read-only value.</div>`; };
const liveCurveCard = (v) => { const pts = liveSeries(v), first = pts[0]?.e;
  return `<section class="card" style="grid-column:1/-1"><div class="row between"><b class="sec">Live equity</b><span class="cap">sampled every 15 s while LIVE is open · kept in this browser</span></div>${pts.length >= 2 ? `<canvas id="lf" data-series='${JSON.stringify(pts.slice(-600).map((x) => (first ? (x.e / first - 1) * 100 : 0)))}'></canvas>` : `<div class="cap" style="margin:auto">Collecting samples…</div>`}</section>`; };
// The strategy a manual paper bet is credited to (default Greg): it follows the position to its close.
export const attrName = () => { const v = state.form.attr ?? "Greg"; return strategies.some((s) => s.name === v) ? v : ""; };
// The paper track record of the Polymarket bets: what a strategy has really done on the live markets, to set against its backtest.
function manualRow(all) {
  const names = strategies.filter((s) => s.venue === "Polymarket").map((s) => s.name), cur = attrName() || "none", untagged = all.filter((h) => !h.strat).length;
  return `<div class="row" style="gap:10px;align-items:center;flex-wrap:wrap"><label class="cap row" style="gap:6px;align-items:center">Manual bets count as <select data-bind="attr">${[...names, "none"].map((o) => `<option ${cur === o ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></label>${untagged && attrName() ? `<button class="btn sm" data-act="retag-untagged" title="Give the older bets that have no strategy to ${esc(attrName())}">Count the ${untagged} older bets as ${esc(attrName())}</button>` : ""}</div>`;
}
function trackCard() {
  const all = P.history.filter((h) => h.kind === "bet" && h.venue === "Polymarket");
  const who = (x) => x.strat || "manual", names = [...new Set(all.map(who))];
  const sel = names.includes(state.trStrat) ? state.trStrat : "All";
  const bets = all.filter((x) => sel === "All" || who(x) === sel).reverse();   // oldest first
  const open = P.positions.filter((p) => p.kind === "bet" && (sel === "All" || (p.strat || "manual") === sel)).length;
  const head = `<div class="row between"><div class="row"><b class="sec">Paper track record</b><span class="cap">Polymarket bets, closed${open ? ` (${open} open)` : ""}</span></div><div class="row">${pills("trStrat", ["All", ...names])}</div></div>${manualRow(all)}`;
  if (!bets.length) return `<section class="card" style="grid-column:1/-1;gap:8px">${head}<div class="cap" style="margin:auto;text-align:center;max-width:420px;line-height:1.6">No closed bet yet. Pick a strategy on Live, tick Auto-bet in PAPER mode and let it run: every bet it places and settles is counted here.</div></section>`;
  const n = bets.length, wins = bets.filter((b) => b.pnl > 0).length, staked = bets.reduce((a, b) => a + b.stake, 0), pnl = bets.reduce((a, b) => a + b.pnl, 0);
  let cum = 0, peak = 0, dd = 0; const curve = bets.map((b) => { cum += b.pnl; peak = Math.max(peak, cum); dd = Math.max(dd, (peak - cum) / Math.min(P.start.Polymarket + peak, EQUITY_CAP)); return cum; });
  const days = {}; for (const b of bets) { const k = new Date(b.closedAt).toISOString().slice(0, 10), d = (days[k] ??= { n: 0, w: 0, pnl: 0 }); d.n++; d.w += b.pnl > 0 ? 1 : 0; d.pnl += b.pnl; }
  const rows = Object.entries(days).sort().reverse().slice(0, 7).map(([k, d]) => `<tr><td>${k}</td><td>${d.n}</td><td>${((d.w / d.n) * 100).toFixed(0)}%</td><td class="${cls(d.pnl)}">${cash(d.pnl)}</td></tr>`).join("");
  const ref = sel === "Greg" ? `<span class="cap">Backtest of Greg for comparison: about 80% won, about +4% per bet, max drawdown about 17% at 1.5% stakes.</span>` : "";
  return `<section class="card" style="grid-column:1/-1;gap:8px">${head}
    <div class="stats" style="grid-template-columns:repeat(9,1fr)">${stat("Bets", n0(n))}${stat("Win rate", ((wins / n) * 100).toFixed(1) + "%")}${stat("ROI on stake", pctS((pnl / staked) * 100), cls(pnl))}${stat("PnL", cash(pnl), cls(pnl))}${stat("Staked", big(staked, money))}${stat("Avg stake", money(staked / n))}${stat("Avg entry", cents(bets.reduce((a, b) => a + b.entry, 0) / n))}${stat("Max DD", "-" + (dd * 100).toFixed(1) + "%", "down")}${sharpeStat(sharpeOf(bets, P.start.Polymarket).value)}</div>
    <div class="row" style="gap:16px;align-items:stretch;min-height:140px"><div style="flex:2;min-width:0;display:flex"><canvas id="tr" data-series='${JSON.stringify(curve.slice(-600))}'></canvas></div><div style="flex:1;min-width:0"><table class="nowrap"><tr><th>Day (UTC)</th><th>Bets</th><th>Win</th><th>PnL $</th></tr>${rows}</table></div></div>
    <span class="cap">Cumulative PnL in dollars, bet by bet, newest on the right. The last 500 closed paper bets are kept in this browser; a bet placed by hand counts as "manual".</span>${ref}</section>`;
}
// The armed strategy's own paper record, on the Live bar.
const liveSharpe = () => { const v = V(), name = liveStrategy()?.name, mine = P.history.filter((h) => h.venue === v && h.strat === name);
  const S = sharpeOf(mine, P.start[v]);
  return `<span class="cap mono" title="${esc(name ?? "")}, closed paper ${v === "Polymarket" ? "bets" : "trades"}: ${SHARPE_TIP} (${S.days} so far)">${mine.length} paper · Sharpe ${S.value == null ? (S.days < MIN_SHARPE_DAYS ? `— (${S.days}/${MIN_SHARPE_DAYS} d)` : "—") : S.value.toFixed(2)}</span>`; };
const portfolio = () => { const A = feed.hl.account, V1 = state.venue === "Both" ? null : state.venue, eqv = equity(feed, V1), st = startEquity(V1), dp = dayPnl(feed, V1), rows = P.positions.filter((p) => !V1 || p.venue === V1), hist = P.history.filter((p) => !V1 || p.venue === V1).slice(0, 5), live = !!state.live;
  const card = (isLive) => { const armed = live === isLive;
    return `<section class="card ${armed ? "armed" : ""} ${isLive ? "livebook" : ""}"><div class="row between"><div class="row"><b class="sec">${isLive ? "Live book" : "Paper book"}</b><span class="mode ${isLive ? "live" : "paper"}">${isLive ? "LIVE" : "PAPER"}</span>${armed ? `<span class="cap">orders go here</span>` : ""}</div>${isLive ? `<b class="mono ${liveDay(V1) == null ? "muted" : ""}">${liveDay(V1) == null ? "—" : pnlCell(liveDay(V1), liveStart(V1))}</b>` : `<b class="mono">${pnlCell(rows.reduce((a, r) => a + pnlOf(feed, r), 0), rows.reduce((a, r) => a + baseOf(r), 0))}</b>`}</div>
    ${isLive ? liveBookHtml()
      : `<table><tr><th></th><th>Market</th><th>Side</th><th>Size</th><th>Entry</th><th>Mark</th><th style="text-align:right">PnL</th><th></th></tr>${posRows(rows, true) || `<tr><td colspan="8" class="muted">no open position</td></tr>`}</table>
      <b class="sec" style="font-size:10px;color:var(--muted)">Closed</b>${hist.map((h) => `<div class="row between mono" style="font-size:11px"><span>${vtag(h.venue)} ${h.market} ${h.side}${h.strat ? ` <span class="tag">${esc(h.strat)}</span>` : ""}</span><span class="muted">${h.reason}</span><span class="row">${pnlCell(h.pnl, baseOf(h))}<button class="btn sm" data-act="erase-${h.id}" title="Erase this trade from the history (its PnL is taken out)">×</button></span></div>`).join("") || `<span class="cap">nothing closed yet</span>`}${(P.pending || []).length ? `<b class="sec" style="font-size:10px;color:var(--muted)">Resting limit orders</b>${P.pending.map((o) => `<div class="row between mono" style="font-size:11px"><span>${vtag("Hyperliquid")} ${o.coin} ${o.side} @ ${o.limit}</span><span class="muted">$${(o.margin * o.lev).toFixed(0)} · x${o.lev}</span><button class="btn sm" data-act="cancel-${o.id}">Cancel</button></div>`).join("")}` : ""}<span class="grow"></span><div class="row between"><span class="cap">Cash: PM ${money(Math.min(P.cash.Polymarket, EQUITY_CAP))} · HL ${money(Math.min(P.cash.Hyperliquid, EQUITY_CAP))}</span><button class="btn sm" data-act="reset-paper">Reset paper account</button></div>`}</section>`; };
  const series = P.curve.map((c) => ((V1 ? c[V1] : c.e) / st - 1) * 100);
  return `${hubHead("Portfolio", (live ? "Live book: the connected accounts' own balances" : "Paper book marked to the live books") + (V1 ? " (" + V1 + ")" : "") + ". Switch PAPER / LIVE (top right) to see the other.", `<span class="row">${modeBadge()}<span class="cap">orders go to the ${state.live ? "live" : "paper"} book</span></span>`)}
  <div class="grid g2" style="grid-column:1/-1;gap:8px">${[["Live equity", balances().live != null ? money(balances().live) : "—", "live", state.venue === "Polymarket" ? "USDC cash + positions value" : state.venue === "Hyperliquid" ? "account value" : balances().live != null ? "HL account + PM cash and positions" : "connect a venue or add a wallet address in Settings"], ["Paper equity", money(working(feed, V1)), "paper", `${((eqv / st - 1) * 100).toFixed(2)}% since start · set aside ${money(banked(feed, V1))}`], ["Day PnL live", liveDay(V1) == null ? "—" : pnlCell(liveDay(V1), liveStart(V1)), "live", liveDay(V1) == null ? "needs two samples today (every 15 s while LIVE is open)" : "since the first sample today; deposits and withdrawals count"], ["Day PnL paper", pnlCell(dp, st), "paper", "closed + open, % of start equity"]].filter(([, , m]) => m === (live ? "live" : "paper")).map(([k, v, m, sub]) => `<section class="card" style="padding:12px 14px;gap:3px"><span class="cap row">${k}<span class="mode ${m}" style="padding:0 5px">${m.toUpperCase()}</span></span><b style="font-size:19px" class="mono">${v}</b><span class="cap">${sub}</span></section>`).join("")}</div>
  ${card(live).replace('<section class="card', '<section style="grid-column:1/-1" class="card')}
  ${live ? liveCurveCard(V1) : trackCard() + `<section class="card" style="grid-column:1/-1"><div class="row between"><b class="sec">Paper return since start</b><span class="cap">sampled every 5 s</span></div>${series.length >= 2 ? `<canvas id="pf" data-series='${JSON.stringify(series.slice(-600))}'></canvas>` : `<div class="cap" style="margin:auto">Collecting samples…</div>`}</section>`}`; };

// -- engine results ---------------------------------------------------------------------
// Engine figures can run away (compounding with no liquidity cap): past a billion they print in exponent form.
const big = (v, f) => (Math.abs(v) >= 1e9 ? Number(v).toExponential(2) : f(Number(v)));
const pctS = (v, d = 2) => (v >= 0 ? "+" : "") + big(v, (x) => x.toFixed(d)) + "%";
const cash = (v) => (v >= 0 ? "+$" : "-$") + big(Math.abs(v), (x) => x.toFixed(2));
const n0 = (v) => Number(v).toLocaleString("en-US");
const cls = (v) => (v >= 0 ? "up" : "down");
const SHARPE_TIP = `daily profit over the money at work, annualised (x sqrt 365); needs ${MIN_SHARPE_DAYS} days`;
const sharpeStat = (v) => stat("Sharpe", v == null ? "—" : v.toFixed(2), v == null ? "" : cls(v));
const asideStat = (v) => stat("Set aside", money(v ?? 0));
const streakText = (v) => (v > 0 ? "W" + v : v < 0 ? "L" + -v : "—");
// A run saved before the streaks were counted has none: a dash.
const streakStats = (T) => `${stat("Streak", streakText(T.streak ?? 0), T.streak > 0 ? "up" : T.streak < 0 ? "down" : "")}${stat("Best win streak", T.bestWin ?? "—", "up")}${stat("Worst loss streak", T.worstLoss ?? "—", "down")}`;
const avgStat = (label, v) => stat(label, v == null ? "—" : cash(v), v == null ? "" : cls(v));
const lastPct = (venue) => { const R = E.res[venue]; return !R ? 0 : venue === "Polymarket" ? (R.final / R.capital - 1) * 100 : R.pnlPct; };
const reasonColor = (l) => (/profit|win/i.test(l) ? "--up" : /stop|loss/i.test(l) ? "--down" : "--indigo");
const reasonBars = (rs) => rs.map((r) => `<div class="hbar"><span class="l">${esc(r.label)}</span><span class="t"><i style="width:${(r.share * 100).toFixed(0)}%;background:var(${reasonColor(r.label)})"></i></span>${(r.share * 100).toFixed(0)}%</div>`).join("") || `<span class="cap">no trades</span>`;
const bdef = (k, d) => S2.bt?.[k] ?? d;
const fieldB = (l, k, d) => `<label class="f">${l}<input type="text" ${bind(k, d)} style="text-align:right"></label>`;
const selB = (l, k, d, opts) => `<label class="f">${l}<select data-bind="${k}">${opts.map((o) => `<option ${(state.form[k] ?? d) === o ? "selected" : ""}>${o}</option>`).join("")}</select></label>`;
export const SPANS = { "All history": 0, "Last year": 365, "Last 90 days": 90, "Last 30 days": 30, "Last 7 days": 7 };
const runBtn = (sm = "sm") => { const busy = E.busy === V(); return `<button class="btn ${sm} accent" data-act="eng-run" ${busy || E.offline ? "disabled" : ""}>${busy ? "Running…" : "Run backtest"}</button>`; };
const runNote = () => { const R = E.res[V()], busy = E.busy === V();
  return E.offline ? `<span class="down">engine offline: start web/serve.py with uv run</span>` : busy ? "running in the engine…" : E.err ? `<span class="down">${esc(E.err)}</span>` : R ? `${esc(R.strategy)} · ${R.from} → ${R.to} UTC · ${R.ms} ms` : "press Run: the engine walks the data on disk"; };
const empty = (t) => `<div class="cap" style="margin:auto;text-align:center;padding:20px">${t}</div>`;
const stratPick = () => `<select data-pick="strat" style="font-family:var(--ui)">${strategies.map((x, i) => (x.venue !== V() ? "" : `<option value="${i}" ${i === state.strat ? "selected" : ""}>${esc(x.name)}${x.saved ? "" : " (demo)"}</option>`)).join("")}</select>`;

// -- Backtest: the live walk. The page starts a run in the engine and steps it, as the desktop's
// playback tile does; candles (Hyperliquid) or the equity curve (Polymarket) appear as it walks.
const W = () => E.play?.[V()];
const SPEED = { "×1": 1, "×4": 4, "×16": 16, "×64": 64 };
const walkBar = (P) => { const S = P.snap, f = S.total ? S.index / S.total : 0, unit = S.pm ? "markets" : "candles";
  return `<div class="row"><div class="progress" style="flex:1;height:7px"><i style="width:${(f * 100).toFixed(1)}%"></i></div><span class="cap mono">${(f * 100).toFixed(0)}% · ${n0(S.index)} / ${n0(S.total)} ${unit}${!S.pm && S.stride > 1 ? ` · ${n0(S.stride)} per step` : ""}</span>
    ${S.done ? `<span class="valid">finished</span>` : `<button class="btn sm" data-act="walk-pause">${P.running ? "Pause" : "Resume"}</button><button class="btn sm" data-act="walk-end" title="walk the rest at once">Skip to end</button>`}${selB("", "walkSpeed", "×4", Object.keys(SPEED)).replace('<label class="f">', '<label class="f" style="width:78px">')}</div>`; };
const walkNote = () => { const P = W(); return E.offline ? `<span class="down">engine offline: start web/serve.py with uv run</span>` : P?.err ? `<span class="down">${esc(P.err)}</span>` : P?.starting ? "loading the span into the engine…" : P ? `${esc(P.strategy)} · ${esc(P.label)}${P.snap.done ? "" : P.running ? " · walking" : " · paused"}` : "press Run: the engine walks the span bar by bar"; };
const pmResultCard = () => { const P = W(), S = P?.snap, T = S?.stats;
  return `<section class="card" style="grid-row:1;min-height:0"><div class="row between"><div><b class="sec">Result</b><div class="cap">${walkNote()}</div></div><span class="row">${runBtn()}</span></div>
  ${T ? `${walkBar(P)}<div class="stats" style="gap:6px 18px">${stat("Bets", n0(T.bets))}${stat("Markets", n0(S.index))}${stat("Win rate", (T.winRate * 100).toFixed(1) + "%")}${stat("ROI on stake", pctS(T.roi * 100), cls(T.roi))}${stat("PnL", cash(T.pnl), cls(T.pnl))}${avgStat("Avg PnL / bet", T.bets ? T.pnl / T.bets : null)}${stat("Staked", big(T.staked ?? 0, money))}${stat("Equity", big(T.equity, money))}${asideStat(T.banked)}${sharpeStat(T.sharpe)}${stat("Max DD", pctS(T.maxDD, 1), "down")}${stat("Brier", T.brier == null ? "—" : T.brier.toFixed(3))}${streakStats(T)}</div>
  <div class="cap">Wins ${n0(T.wins ?? 0)} · losses ${n0(T.losses ?? 0)} · Cashed out early: ${n0(T.early)} · held to settlement: ${n0(T.bets - T.early)} · entry at a real price: ${n0(T.realEntries)} of ${n0(T.bets)} · outcome estimated from Binance: ${n0(T.estimated)}</div>
  <canvas id="eq"></canvas>
  <div class="row" style="gap:16px;font-weight:600;font-size:12px"><span class="accent">strategy</span><span style="color:var(--indigo)">always UP ${pctS(S.baselines.up.roi)}</span><span class="muted">always DOWN ${pctS(S.baselines.down.roi)}</span><span class="cap" style="font-weight:400">${S.from} → ${S.to} UTC · ${S.halfSpread} cent half spread assumed</span></div>` : empty(P?.starting ? "loading…" : "No run yet. Pick a strategy and the bet values on the right, then Run.")}</section>`; };
const pmBetsCard = () => { const P = W(), S = P?.snap;
  return `<section class="card" style="grid-column:1;grid-row:2;min-height:0"><div class="row between"><b class="sec">Bets</b><span class="cap">${S?.stats ? `the last ${Math.min(S.betRows.length, S.stats.bets)} of ${n0(S.stats.bets)}, newest first` : ""}</span></div>
  ${S?.stats ? `<div class="row grow" style="align-items:stretch;gap:20px;min-height:0"><div class="scroll grow" style="flex:1;min-width:0"><table class="nowrap"><tr><th>Market (UTC)</th><th>Side</th><th>In</th><th>Buy</th><th>Out</th><th>Sold</th><th>Stake $</th><th>PnL $</th><th>Ended</th><th>Prices</th></tr>${S.betRows.map((t) => `<tr><td>${t.at}</td><td>${t.side}</td><td>${t.inM}</td><td>${t.buy.toFixed(2)}</td><td>${t.outM}</td><td>${t.sold.toFixed(2)}</td><td>${big(t.stake, (x) => x.toFixed(2))}</td><td class="${cls(t.pnl)}">${t.pnl >= 0 ? "+" : ""}${big(t.pnl, (x) => x.toFixed(2))}</td><td>${esc(t.ended)}</td><td class="muted">${t.prices}</td></tr>`).join("") || `<tr><td colspan="10" class="muted">no bet yet</td></tr>`}</table></div>
  <div style="width:200px;display:grid;gap:8px;align-content:start"><b style="font-size:11px">How bets end</b>${reasonBars(S.reasons)}<b style="font-size:11px;margin-top:6px">Drawdown</b><canvas id="dd" style="height:90px"></canvas></div></div>` : empty("The bets appear here as the walk places them.")}</section>`; };
const hlTopCard = () => { const P = W(), S = P?.snap, T = S?.stats;
  return `<section class="card" style="grid-row:1;min-height:0"><div class="row between"><div><b class="sec">Backtest</b><div class="cap">${walkNote()}</div></div><span class="row">${focusPills()}${runBtn()}</span></div>
  ${T ? `${walkBar(P)}<div class="stats" style="gap:6px 12px">${stat("PnL", pctS(T.pnlPct), cls(T.pnlPct))}${stat("Equity", money(T.equity))}${asideStat(T.banked)}${stat("Drawdown", pctS(T.drawdown), "down")}${stat("Max DD", pctS(T.maxDD), "down")}${stat("Max gain", pctS(T.maxGain), "accent")}${stat("Trades", n0(T.trades))}${avgStat("Avg PnL / trade", T.avg)}${stat("Win rate", (T.winRate * 100).toFixed(1) + "%")}${stat("Fees", money(T.fees))}${sharpeStat(T.sharpe)}${stat("Streak", T.streak > 0 ? "W" + T.streak : T.streak < 0 ? "L" + -T.streak : "—")}${stat("Random buy", pctS(T.randomPct), cls(T.randomPct))}${stat("Buy & hold", pctS(T.holdPct), cls(T.holdPct))}</div><canvas id="hl" title="the last candles the walk read, with its entries and exits"></canvas>` : empty(P?.starting ? "loading the span…" : "No run yet. Pick a strategy, the years and a timeframe on the right, then Run.")}</section>`; };
const hlResultsCard = () => { const P = W(), S = P?.snap, T = S?.stats;
  return `<section class="card" style="grid-column:1;grid-row:2;min-height:0"><div class="row between"><b class="sec">Results</b>${pills("btTab", ["Overview", "Trades"])}</div>
  ${!T ? empty("The curves and the trades grow here as the walk goes.") : state.btTab === "Trades" ? `<span class="cap">the last ${Math.min(S.tradeRows.length, T.trades)} of ${n0(T.trades)} closed trades, newest first</span><div class="scroll grow"><table class="nowrap"><tr><th>#</th><th>In (UTC)</th><th>Out</th><th>Side</th><th>Entry</th><th>Exit</th><th>PnL %</th><th>PnL $</th><th>Ended</th></tr>${S.tradeRows.map((t) => `<tr class="click" data-act="trade-${t.n}" title="show this trade's candles"><td>${t.n}</td><td>${t.in}</td><td>${t.out}</td><td>${t.side}</td><td>${pxFmt(t.inPx)}</td><td>${pxFmt(t.outPx)}</td><td class="${cls(t.pnl)}">${pctS(t.pnl, 2)}</td><td class="${cls(t.usd)}">${cash(t.usd)}</td><td>${esc(t.reason)}</td></tr>`).join("") || `<tr><td colspan="9" class="muted">no trade yet</td></tr>`}</table></div>`
  : `<div class="row grow" style="align-items:stretch;gap:20px;min-height:0"><div style="flex:1;display:grid;grid-template-rows:minmax(0,4fr) auto minmax(0,1fr);gap:6px;min-width:0"><canvas id="eq"></canvas><div class="row" style="gap:16px;font-weight:600;font-size:12px"><span class="accent">strategy ${pctS(T.pnlPct)}</span><span style="color:var(--indigo)">random buy ${pctS(T.randomPct)}</span><span class="muted">buy &amp; hold ${pctS(T.holdPct)}</span></div><canvas id="dd"></canvas></div><div style="width:200px;display:grid;gap:8px;align-content:start"><b style="font-size:11px">How trades end</b>${reasonBars(S.reasons)}<b style="font-size:11px;margin-top:6px">PnL distribution</b>${histo(S.tradeRows.map((t) => t.pnl))}</div></div>`}</section>`; };
const histo = (v) => { if (!v.length) return `<span class="cap">no trade yet</span>`; const lo = Math.min(...v), hi = Math.max(...v), n = 30, b = Array(n).fill(0); v.forEach((x) => b[Math.min(n - 1, Math.floor(((x - lo) / (hi - lo || 1)) * n))]++); const m = Math.max(...b);
  return `<div style="display:flex;align-items:end;height:90px;gap:1px">${b.map((h, i) => `<i style="flex:1;height:${(h / m) * 100}%;background:${lo + ((hi - lo) * (i + 0.5)) / n < 0 ? "var(--down)" : "var(--up)"}"></i>`).join("")}</div><div class="row between muted mono" style="font-size:10px"><span>${pctS(lo)}</span><span>${pctS(hi)}</span></div>`; };

const hlYears = () => { const y = (E.status?.candles || []).map((c) => String(c.year)); return y.length ? y : [String(new Date().getUTCFullYear())]; };
const historyCard = () => { const S = E.status, pm = isPM();
  const yrs = S?.candles || [], rows = yrs.reduce((a, y) => a + y.rows, 0), cy = yrs.find((y) => y.year === new Date().getUTCFullYear());
  const disk = !S ? (E.offline ? "engine offline: nothing read from disk" : "reading the data folder…") : pm ? `Polymarket prices: ${n0(S.polymarket.markets)} markets on disk (${n0(S.polymarket.missing)} not on Polymarket)${S.polymarket.newest ? `, newest ${S.polymarket.newest} UTC` : ""}.<br>Binance 1m candles ${cy ? cy.year + ": " + n0(cy.rows) + " rows" : ": none this year"}.` : yrs.length ? `Binance 1m candles ${yrs[0].year} → ${yrs[yrs.length - 1].year}: ${n0(rows)} rows.` : "No candles on disk.";
  return `<section class="card"><b class="sec">History</b><span class="cap">${disk}</span>${pm ? selB("Span", "btSpanPM", "All history", ["All history", "Last 90 days", "Last 30 days", "Last 7 days"]) : `<div class="grid g2" style="gap:8px">${selB("From (start of)", "btFrom", hlYears().at(-1), hlYears())}${selB("To (end of)", "btTo", hlYears().at(-1), hlYears())}</div>`}
  ${pm ? "" : `<div class="grid" style="grid-template-columns:repeat(7,1fr);gap:6px">${TFS.map((t) => `<button class="pill ${state.btTf === t ? "on" : ""}" style="padding:6px 0" data-set="btTf=${t}">${t}</button>`).join("")}</div>`}
  ${pm ? pmDownloadPanel() + bookPanel() : downloadPanel()}</section>`; };
const robCard = () => {
  if (!isPM()) return "";
  const R = E.rob?.strategy === strat().name ? E.rob : null;
  const body = !R ? `<span class="cap" style="line-height:1.5">Re-runs the strategy as set (stakes, spread, fill, span) on current prices only, with wider spreads and a later fill, and against an efficient market, to tell a real edge from a quirk of the price history.</span>`
    : R.busy ? `<span class="cap">checking: several runs, about half a minute…</span>`
    : R.err ? `<span class="down cap">${esc(R.err)}</span>`
    : `<table class="nowrap"><tr><th>Case</th><th>Bets</th><th>Win</th><th>Per bet</th></tr>${R.rows.map((x) => `<tr><td>${esc(x.label)}</td><td>${n0(x.bets)}</td><td>${x.bets ? (x.winRate * 100).toFixed(0) + "%" : "—"}</td><td class="${cls(x.roi)}">${x.bets ? pctS(x.roi * 100, 1) : "—"}</td></tr>`).join("")}</table><span style="font-size:12px;line-height:1.5">${esc(R.verdict)}</span>`;
  return `<section class="card" style="gap:6px"><div class="row between"><b class="sec">Robustness</b><button class="btn sm accent" data-act="eng-robust" ${R?.busy ? "disabled" : ""}>Check</button></div>${body}</section>`;
};
const valueCard = () => (isPM()
  ? `<section class="card"><b class="sec">Bet value</b><div class="grid g2" style="gap:8px">${fieldB("Start capital $", "pmCap", 1000)}${fieldB("Stake % of equity", "pmStake", 5)}${fieldB("First decision minute", "pmMin", 1)}${fieldB("Half spread (cents)", "pmSpread", 1)}${fieldB("Fee %", "pmFee", 0)}${fieldB("TP % (share price)", "pmTp", 0)}${fieldB("SL % (share price)", "pmSl", 0)}${fieldB("Max stake per bet $ (0 = none)", "pmMaxStake", 500)}${selB("Fill price", "pmFill", "Next minute", ["Next minute", "Decision minute"])}${fieldB("Max buy price (0 = none)", "pmMaxPrice", 0.85)}${fieldB("Max equity $ (0 = none)", "pmEqCap", 10000)}</div><span class="cap">A share pays $1 if its side won, $0 if not. The stake follows the equity but never passes Max stake, as a real market could not fill more. The price history holds sparse last-trade samples, not an ask: Next minute fills at the following minute's sample, because filling at the decision minute's sample buys before the price has moved with the candle and flatters momentum rules badly. The bet UP rule bets UP and the bet DOWN rule bets DOWN; a minute at which both are true bets neither. No order-book history exists: the spread is an assumption.</span></section>`
  : `<section class="card"><b class="sec">Backtest value</b><div class="grid g2" style="gap:8px">${fieldB("Initial capital $", "hlCap", 10000)}${selB("Side", "hlSideB", "Long", ["Long", "Short"])}${selB("Sizing", "hlSizing", "Balance %", ["Balance %", "Fixed $"])}${fieldB((state.form.hlSizing ?? "Balance %") === "Fixed $" ? "Position $" : "Position %", "hlPos", 10)}${fieldB("Max cash $", "hlMaxCash", 2000)}${fieldB("Max equity $ (0 = none)", "hlEqCap", 10000)}${fieldB("Fee % per side", "hlFee", 0.06)}${fieldB("TP %", "hlTpB", 5)}${fieldB("SL %", "hlSlB", 3)}${fieldB("Slippage %", "hlSlip", bdef("slippage", 0.01))}${fieldB("Hold max (candles, 0 = none)", "hlHold", bdef("hold", 7))}${fieldB("Warm-up (bars, 0 = off)", "hlWarm", bdef("warmup", 100))}${fieldB("Reverse % to close", "hlRev", bdef("dyn_tp_reverse", 0.5))}<label class="f"><span>&nbsp;</span>${ck("Dynamic TP (trailing)", state.hlDyn ?? bdef("dynamic_tp", false), "hlDyn")}</label></div><span class="cap">BTC, one position at a time, walked bar by bar like the desktop app. Max cash is the most the run trades with. The exit rule reads pnl, tp and sl.</span></section>`);
// The runs of this session on this venue; click one to show it again.
const runsCard = () => { const list = (E.runs || []).map((x, i) => ({ ...x, i })).filter((x) => x.venue === V());
  return `<section class="card" style="min-height:0;gap:6px"><div class="row between"><b class="sec">Runs</b><span class="cap">this session, newest first</span></div><div class="scroll grow" style="min-height:0">${list.length ? `<table><tr><th>Time</th><th>Strategy</th><th>Span</th><th style="text-align:right">Return</th></tr>${list.map((x) => { const p = x.pct; return `<tr class="click ${W() === x.P ? "sel" : ""}" data-act="run-show-${x.i}"><td>${x.at}</td><td>${esc(x.P.strategy)}</td><td class="muted">${esc(x.label)}</td><td class="${cls(p)}" style="text-align:right">${pctS(p)}</td></tr>`; }).join("")}</table>` : `<div class="cap">Each run you start here is listed, so you can compare and reopen them.</div>`}</div></section>`; };
const stratCard = () => `<section class="card"><b class="sec">Strategy</b><div class="row">${stratPick()}<a class="btn" href="#builder" style="white-space:nowrap">Edit in builder</a></div></section>`;

export const views = {
  portfolio: {
    hub: 1, html: portfolio, grid: "1fr 1fr", scroll: true, rows: "none",
  },

  home: {
    hub: 1,
    html: () => `${hubHead("Home", "Pick a part to work on.", `<span class="row">${link("portfolio", "Portfolio", "")}<span class="c venue-only">${`<a class="btn accent" href="#builder" data-act="eng-new">Create a strategy</a>`}</span></span>`)}
      <div class="statrow">${[["Active strategy", strat().name, strat().tf + (strat().saved ? " · saved" : " · draft")], ["Last backtest", E.last?.[V()] ? pctS(E.last[V()].pct) : "—", E.last?.[V()] ? `${E.last[V()].strategy} · ${E.last[V()].label}` : "no run yet"], ["Open position", "—", "no position"], ["Next market", pmData().closes, "Polymarket BTC 5m"], [hlIcon + " Hyperliquid balance", money(working(feed, "Hyperliquid")), "paper · USDC"], [pmIcon + " Polymarket balance", money(equity(feed, "Polymarket")), "paper · USDC"]].map(([k, v, s]) => `<section class="card ${/Hyperliquid/.test(k) ? "hl-only" : /Polymarket|Next market/.test(k) ? "pm-only" : /Active strategy|Last backtest/.test(k) ? "venue-only" : ""}" style="padding:12px 14px;gap:4px"><span class="cap" style="display:flex;gap:6px;align-items:center">${k}</span><b style="font-size:17px">${v}</b><span class="cap">${s}</span></section>`).join("")}</div>
      <section class="card live-card" style="grid-column:span 3"><h2 class="sec">Live</h2><span style="color:var(--soft);line-height:1.5">${state.venue === "Polymarket" ? "Watch the Polymarket 5m market and the BTC chart, and place bets." : state.venue === "Hyperliquid" ? "Watch the Hyperliquid markets and the order book, and place trades." : "Watch both venues and place bets or trades."}</span>
        <div class="well grow" style="display:grid;gap:12px;align-content:start;background:var(--well);${state.venue === "Both" ? "grid-template-columns:1fr 1fr" : ""}">${state.venue !== "Hyperliquid" ? homePM() : ""}${state.venue !== "Polymarket" ? homeHL() : ""}</div>${link("live", "Open live")}</section>
      <section class="card both-only" style="grid-column:span 6"><h2 class="sec">Portfolio</h2><span style="color:var(--soft);line-height:1.5">Both venues in one place: the paper book marked to the live prices, and the live account balance when connected.</span>
        <div class="well grow" style="background:var(--well);display:grid;gap:10px;align-content:start"><div class="row between mono" style="font-size:12px"><span>Paper equity</span><b>${money(working(feed))}</b></div><div class="row between mono" style="font-size:12px"><span>Paper PnL</span>${pnlCell(equity(feed) - startEquity(null), startEquity(null))}</div><div class="row between mono" style="font-size:12px"><span>Open positions</span><b>${P.positions.length}</b></div><div class="row between mono" style="font-size:12px"><span>Live balance (HL, read-only)</span><b>${feed.hl.account?.value != null ? money(feed.hl.account.value) : "—"}</b></div></div>${link("portfolio", "Open portfolio")}</section>
      <section class="card venue-only" style="grid-column:span 3"><h2 class="sec">Strategy builder</h2><span style="color:var(--soft);line-height:1.5">Create strategies with blocks, formulas or code, and set their entry and exit rules.</span>
        <div class="well grow scroll" style="background:var(--well);display:grid;gap:8px;align-content:start"><span class="cap mono" style="letter-spacing:.1em">STRATEGIES</span><div class="grid g2" style="gap:8px">${strategies.map((s, i) => (s.venue !== V() ? "" : `<a class="stile ${i === state.strat ? "on" : ""}" href="#builder" data-set="strat=${i}"><b>${s.name}</b><span class="cap">${s.tf} · ${s.venue === "Polymarket" ? "PM" : "HL"}${i === state.strat ? " · selected" : ""}</span><span class="mono ${s.pnl == null ? "muted" : s.pnl >= 0 ? "up" : "down"}">${s.pnl == null ? (s.saved ? "saved" : "draft") : (s.pnl >= 0 ? "+" : "") + s.pnl + "%"}</span></a>`)).join("")}<a class="stile new" href="#builder" data-act="eng-new">+ New strategy</a></div><span class="cap mono" style="letter-spacing:.1em;border-top:1px solid var(--border);padding-top:8px">ENTRY FORMULA · ${strat().name}</span><pre class="code" style="background:var(--canvas);padding:8px;border-radius:6px">${F().text.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre><span style="width:max-content">${validBadge("entry")}</span></div><div class="row">${link("builder", "Open builder")}</div></section>
      <section class="card venue-only" style="grid-column:span 3"><h2 class="sec">Backtest engine</h2><span style="color:var(--soft);line-height:1.5">Replay a strategy on history, candle by candle, then review every result.</span>
        <div class="well grow" style="background:var(--well);display:flex;flex-direction:column;gap:8px"><canvas id="mini" style="max-height:130px"></canvas><span class="cap mono">${(() => { const S = E.status; if (!S) return E.offline ? "engine offline" : "reading the data folder…"; if (isPM()) return `${n0(S.polymarket?.markets ?? 0)} Polymarket markets on disk`; const y = S.candles || []; return y.length ? `${y[0].year} → ${y.at(-1).year} · 1m · ${n0(y.reduce((t, c) => t + c.rows, 0))} bars` : "no candles on disk"; })()}</span><div style="border-top:1px solid var(--border);padding-top:8px;display:grid;gap:10px" class="mono">${(() => { const L = E.last?.[V()]; if (!L) return `<span class="cap">No run yet: the last result shows here.</span>`; return [["PnL", pctS(L.pct), cls(L.pct)], ["Win rate", L.winRate == null ? "—" : (L.winRate * 100).toFixed(1) + "%", ""], ["Max DD", L.maxDD == null ? "—" : pctS(L.maxDD, 2), "down"], ...(L.usd != null ? [["PnL $", cash(L.usd), cls(L.usd)], ["Staked", big(L.staked ?? 0, money), ""]] : [])].map(([k, v, c]) => `<div class="row between" style="font-size:12px"><span>${k}</span><span class="${c}">${v}</span></div>`).join("") + `<span class="cap">${esc(L.strategy)} · ${esc(L.label)}</span>`; })()}</div></div><div class="row">${link("backtest", "Open engine")}<a class="btn" href="#backtest">Run</a></div></section>
      <section class="card venue-only" style="grid-column:span 3"><h2 class="sec">ML strategies</h2><span style="color:var(--soft);line-height:1.5">Train a model on the candles, then trade what it predicts.</span>
        <div class="well grow scroll" style="background:var(--well);display:grid;gap:8px;align-content:start"><span class="cap mono" style="letter-spacing:.1em">MODELS</span><div class="grid g2" style="gap:8px">${savedModels().slice(0, 6).map((m) => `<a class="stile" href="#ml"><b>${esc(m.name)}</b><span class="cap">${esc(m.kind ?? "model")} · ${m.timeframe ?? ""}${m.horizon ? " × " + m.horizon : ""}</span><span class="mono ${m.test_return >= 0 ? "up" : "down"}">${m.test_return == null ? "—" : pctS(m.test_return)} <span class="cap">test return</span></span></a>`).join("")}<a class="stile new" href="#ml">+ New model</a></div></div>${link("ml", "Open ML builder")}</section>`,
    grid: "repeat(12,1fr)", rows: "auto auto 1fr",
  },

  live: {
    html: () => (state.venue === "Polymarket" ? pmView() : state.venue === "Hyperliquid" ? hlView() : pmCard() + hlCard()),
    get grid() { return state.venue === "Polymarket" ? "1.1fr 1fr" : state.venue === "Hyperliquid" ? "minmax(0,1fr) 330px" : "1fr 1fr"; },
    rows: "1fr",
    foot: () => (state.venue === "Both" ? bothBars() : state.venue === "Hyperliquid"
      ? `<div class="bar-foot row" style="flex:1"><span class="tag">Strategy</span>${livePick()}<span class="tag">close</span><b>${pxFmt(hlData().candles.at(-1)?.c)}</b>${ruleChip()}${liveSharpe()}<div class="field" style="flex:1;font:12px var(--ui);color:var(--muted)">${(() => { const o = state.live ? (feed.hl.account?.positions || []).map((p) => `${p.coin} ${p.size > 0 ? "Long" : "Short"}`) : P.positions.filter((p) => p.venue === "Hyperliquid").map((p) => `${p.coin} ${p.side} ${p.lev}x`); return o.length ? `${state.live ? "Live" : "Paper"} positions: ${o.length} · ${[...new Set(o)].join(", ")}` : `${state.live ? "Live" : "Paper"} positions: none`; })()}</div>${ck("Auto-trade", state.autobet, "autobet")}${modeBadge()}</div>`
      : `<div class="bar-foot row" style="flex:1"><span class="tag">Strategy</span>${livePick()}${ruleChip()}${liveSharpe()}<span style="flex:1"></span><span class="cap" title="Every second: the rule is read each second on the candle in formation, at its open and at its close. Closed candle: only on the last finished minute, as the backtest does.">Read</span>${pills("readMode", ["Every second", "Closed candle"])}${ck("Auto-bet", state.autobet, "autobet")}${stakeBox("width:70px;text-align:right")}${modeBadge()}<button class="btn up ${state.pmSel === "UP" ? "sel" : ""}" data-act="pm-UP">Bet UP ${cents(pmData().up.ask)}</button><button class="btn down ${state.pmSel === "DOWN" ? "sel" : ""}" data-act="pm-DOWN">Bet DOWN ${cents(pmData().down.ask)}</button></div>`),
  },

  builder: {
    html: () => `<div style="display:grid;grid-template-rows:auto 1fr;gap:8px;min-height:0"><section class="card" style="gap:6px;padding:12px"><b class="sec">Strategy</b><div class="row"><input type="text" value="${esc(strat().name)}" data-sfield="name" style="font-family:var(--ui)">${isPM() ? "" : `<select data-sfield="tf" title="the strategy's bar" style="width:76px;font-family:var(--ui)">${TFS.map((t) => `<option ${t === strat().tf ? "selected" : ""}>${t}</option>`).join("")}</select>`}</div><div class="row between">${focusPills()}${vtag(V())}</div></section>${stratList()}</div>
      <div style="display:grid;grid-template-rows:1.6fr 1fr;gap:8px;min-height:0"><section class="card" style="gap:6px;padding:10px 12px"><div class="row between"><span class="row">${(isPM() ? [["entry", "BET UP RULES"], ["down", "BET DOWN RULES"], ["exit", "CASH OUT RULES"]] : [["entry", "ENTRY RULES"], ["exit", "EXIT RULES"]]).map(([k, l]) => `<button class="pill ${state.ruleSide === k ? "on" : ""}" style="font-weight:700;letter-spacing:.1em;padding:5px 10px" data-set="ruleSide=${k}">${l}</button>`).join("")}</span>${pills("mode", schemaOk() ? ["Rules", "Formula", "Code", "Schema"] : ["Rules", "Formula", "Code"])}</div>
      ${state.mode === "Schema" && schemaOk() ? schemaMode() : state.mode === "Code" ? codeMode() : state.mode === "Rules" ? rulesMode() : formulaMode()}</section>
      ${state.res === "Compare" ? compareCard() : state.res === "Walk-forward" ? wfCard() : resultsCard()}</div>`,
    grid: "280px 1fr", rows: "1fr",
    foot: () => `<span class="cap">${esc(strat().name)} · ${strat().dirty || !strat().saved ? "unsaved" : "saved"}${E.path ? ` · ${esc(E.path)}` : ""}</span><span class="sp"></span><button class="btn down" data-act="eng-del">Delete strategy</button><button class="btn" data-act="eng-runbt" title="open the Backtest and run this strategy">Run backtest</button><button class="btn accent" data-act="eng-save">Save</button>`,
  },

  backtest: {
    html: () => `${isPM() ? pmResultCard() : hlTopCard()}
      <div class="dense" style="grid-row:1/3;grid-column:2;display:flex;flex-direction:column;gap:8px;min-height:0;overflow:auto">${historyCard()}${stratCard()}${valueCard()}${robCard()}${runsStoreCard()}${runsCard()}</div>
      ${isPM() ? pmBetsCard() : hlResultsCard()}`,
    grid: "minmax(0,1fr) 340px", rows: "1.85fr 1fr",
  },

  logs: {
    hub: 1,
    html: () => `<div class="row" style="grid-column:1/-1;gap:34px;padding:4px 8px;align-items:flex-start">${[["Orders", events.filter((e) => e.event === "ORDER").length], ["Filled", events.filter((e) => e.event === "ORDER").length], ["Rejected", events.filter((e) => e.event === "REJECT").length], ["Warnings", `<span style="color:var(--amber)">⚠ ${events.filter((e) => e.level === "warn").length}</span>`], ["Day PnL", pnlCell(dayPnl(feed), startEquity(null))]].map(([k, v]) => `<div class="cap">${k}<div class="mono" style="font-size:13px;color:var(--text);font-weight:600;margin-top:4px">${v}</div></div>`).join("")}</div>
      <div class="row" style="grid-column:1/-1"><input type="text" ${bind("logQ", "")} placeholder="Search logs..." style="width:200px;font-family:var(--ui)">${pills("logSrc", ["All", "Polymarket", "Hyperliquid", "Strategy", "System"])}${logPick("Origin", "logOrigin", logOrigins())}${logPick("Level", "logLevel", ["All", "Info", "Warn", "Error"])}${logPick("Strategy", "logStrat", logStrategies())}<span style="flex:1"></span><button class="btn ${state.logPaused ? "accent" : ""}" data-act="log-pause">${state.logPaused ? "Resume" : "Pause"}</button><button class="btn" data-act="log-clear">Clear</button><button class="btn" data-act="log-export">Export</button></div>
      <section class="card scroll" style="padding:0 6px"><table><tr><th style="padding-left:16px">Time</th><th>Level</th><th>Source</th><th>Origin</th><th>Event</th><th>Message</th></tr>${lgRows().map((r, i) => `<tr class="click ${i === state.logSel ? "sel" : ""}" data-set="logSel=${i}"><td style="padding-left:16px">${r.time}</td><td style="color:${r.level === "WARN" ? "var(--amber)" : "var(--muted)"};font-weight:${r.level === "WARN" ? 700 : 400}">${r.level === "WARN" ? "⚠ " : ""}${r.level}</td><td>${r.source === "Polymarket" ? pmIcon : r.source === "Hyperliquid" ? hlIcon : "ⓘ"} ${r.source}</td><td class="muted">${r.origin}</td><td>${r.event}</td><td>${r.message}</td></tr>`).join("") || `<tr><td colspan="6" class="muted" style="padding-left:16px">no events yet</td></tr>`}</table></section>
      <section class="card"><b class="sec">Details</b>${state.logSel < 0 ? `<div class="cap" style="text-align:center">Select an event</div>` : (() => { const r = lgRows()[state.logSel]; return `<div class="cap" style="text-align:center">${r ? r.event + " · " + r.message : ""}</div>`; })()}${["Time", "Source", "Origin", "Latency"].map((k, i) => { const r = lgRows()[state.logSel]; const v = r ? [r.time, r.source, r.origin, r.latency != null ? r.latency + " ms" : "—"][i] : ""; return `<div class="row between mono" style="border-top:1px solid var(--border);padding:8px 0;font-size:11px"><span class="muted">${k}</span><span>${v}</span></div>`; }).join("")}<span class="grow"></span><div class="grid g2"><button class="btn" data-act="log-copy" ${state.logSel < 0 ? "disabled" : ""}>Copy</button><button class="btn accent" data-act="log-live" ${state.logSel < 0 ? "disabled" : ""}>Open in Live</button></div></section>
      <div class="row between cap" style="grid-column:1/-1;padding:0 8px"><span>Showing ${lgRows().length} of ${events.length} events</span>${ck("Auto-scroll", state.logAuto ?? true, "logAuto")}</div>`,
    grid: "1fr 310px", rows: "auto auto 1fr auto",
  },

  ml: {
    hub: 1,
    html: () => mlHtml(),
    grid: "1fr 1fr 1.1fr", rows: "auto 1fr", rowsPx: "minmax(0,1.9fr) minmax(0,1fr)",
  },

  model: {
    hub: 1,
    html: () => modelHtml(),
    grid: "270px 1fr 380px", rows: "auto 1fr",
    foot: () => modelFoot(),
  },

  settings: {
    hub: 1,
    html: () => `${hubHead("Settings", "Accounts, defaults and safety limits.", `<span class="mono" style="font-size:11px;color:var(--soft)">${pmIcon} Polymarket — &nbsp; ${hlIcon} Hyperliquid — <span class="down">· lent</span></span>`)}
      <div style="display:grid;gap:8px;align-content:start;overflow:auto;grid-auto-rows:max-content">
        <section class="card" style="gap:10px"><b class="sec">${pmIcon} &nbsp;Polymarket</b><div class="grid g2" style="gap:10px"><label class="f">Wallet address<input type="text" ${bind("pmAddr", feed.pm.account?.address ?? "")} placeholder="0x…"></label>${keyRows.polymarket()}</div><div class="row" style="flex-wrap:wrap"><button class="btn accent" data-act="pm-connect">Test connection</button><button class="btn" data-act="acct-save-polymarket">Save address</button><button class="btn" data-act="pm-disconnect">Disconnect</button><span class="mono" style="font-size:11px">${feed.pm.account ? (feed.pm.account.error ? `<span class="down">${feed.pm.account.error}</span>` : feed.pm.account.value != null ? `<span class="up">● ${money(feed.pm.account.value)} in positions</span>` : "checking…") : `<span class="muted">○ not connected</span>`}</span></div><span class="cap" style="line-height:1.5">The address reads the value of the open positions (public Polymarket data). With the key saved, LIVE mode also reads the USDC cash and can place real orders once Place real orders is on.</span></section>
        <section class="card" style="gap:10px"><b class="sec">${hlIcon} &nbsp;Hyperliquid</b><div class="grid g2" style="gap:10px"><label class="f">Wallet address<input type="text" ${bind("hlAddr", feed.hl.account?.address ?? "")} placeholder="0x…"></label>${keyRows.hyperliquid()}</div><label class="f" style="max-width:240px">Network<select data-bind="hlNet">${["Mainnet", "Testnet"].map((n) => `<option ${(state.form.hlNet ?? "Mainnet") === n ? "selected" : ""}>${n}</option>`).join("")}</select></label><div class="row" style="flex-wrap:wrap"><button class="btn accent" data-act="hl-connect">Test connection</button><button class="btn" data-act="acct-save-hyperliquid">Save address</button><button class="btn" data-act="hl-disconnect">Disconnect</button><span class="mono" style="font-size:11px">${feed.hl.account ? (feed.hl.account.error ? `<span class="down">${feed.hl.account.error}</span>` : feed.hl.account.value != null ? `<span class="up">● ${money(feed.hl.account.value)} account value</span>` : "checking…") : `<span class="muted">○ not connected</span>`}</span></div><span class="cap" style="line-height:1.5">The address reads the perps account value (no key). Accounts in unified or portfolio-margin mode keep balances in spot, so the value can show 0.</span></section>
        <section class="card" style="gap:6px"><b class="cap mono" style="letter-spacing:.1em">SECURITY</b><span style="line-height:1.45">Use an API wallet that can trade but not withdraw. Private keys are kept in your system keychain, never in strategy or settings files.</span></section></div>
      <div style="display:grid;gap:8px;align-content:start;overflow:auto">
        ${backtestCard(hl)}
        ${tradingCard(hl, pm)}
        ${generalCard()}</div>`,
    grid: "minmax(0,1fr) minmax(0,1.5fr)", rows: "auto 1fr", settingsFix: true,
    foot: () => settingsFoot(),
  },
};

// Formula and Rules edit the same text as Code (see builder.js and rule.js).
// Undo for the Formula and Rules editors: each edit keeps the text it replaced, per strategy and rule.
const UNDO = {};
export function undoRule() {
  const field = ruleKey(state.ruleSide), sn = strat(), st = UNDO[`${sn.name}|${field}`];
  if (!st?.length) return false;
  setSField(field, st.pop()); return true;
}
const undoBtn = (key) => `<button class="btn sm" data-act="f-undo" ${UNDO[key]?.length ? "" : "disabled"} title="Undo the last change (Cmd/Ctrl+Z)">Undo</button> `;
const bctx = () => { const field = ruleKey(state.ruleSide), sn = strat(), key = `${sn.name}|${field}`;
  return { key, field, text: sn[field] ?? "", setText: (t) => { const old = sn[field] ?? ""; if (t !== old) { (UNDO[key] ??= []).push(old); if (UNDO[key].length > 50) UNDO[key].shift(); } setSField(field, t); }, groups: varGroups(), exit: state.ruleSide === "exit", when: whenLabel(), badge: undoBtn(key) + validBadge(field) }; };
// The Schema option exists only when the strategy has something to draw: a Hyperliquid entry rule (Polymarket rules read share prices: no picture) that compares a price with a line.
const schemaOk = () => { if (isPM() || state.ruleSide === "exit") return false; const s = strat(); return canDraw({ entry: s.entry ?? "", short_entry: s.short_entry ?? "" }); };
// A bar-by-bar drawing of the selected strategy's rule (schema.js). Polymarket rules read share prices: no picture yet.
function schemaMode() {
  const s = strat();
  return schemaHtml({ entry: s.entry ?? "", short_entry: s.short_entry ?? "", exit: s.exit ?? "" }, { exit: state.ruleSide === "exit" });
}
function formulaMode() { return formulaView(bctx()); }
function rulesMode() { return rulesView(bctx()); }

// The code editor colours the words the way the tiles do: the text sits in a transparent textarea over this layer.
export function highlight(text) {
  const vars = assigned(lines(text).map(tokenize));
  return String(text ?? "").split("\n").map((line) => {
    let out = "", i = 0;
    while (i < line.length) {
      const m = /(#.*)|(\d+\.\d*|\.\d+|\d+)|([A-Za-z_]\w*)|(\s+)|(.)/y; m.lastIndex = i;
      const r = m.exec(line); i = m.lastIndex;
      const t = r[0], k = r[1] ? "cmt" : r[4] ? "" : kind(t, vars);
      out += k ? `<span class="hl-${k}">${esc(t)}</span>` : esc(t);
    }
    return out;
  }).join("\n") + "\n";
}
// Hyperliquid rules: the model's P(up) as a value to try, and P(down) = 1 - P(up), with what the rule says for it.
const WHATIF = { key: "", res: null, busy: false };
function probaCard() {
  if (isPM() || state.ruleSide === "exit") return "";
  const s = strat(), raw = state.form.testP ?? "0.5", p = Number(raw), ok = raw !== "" && Number.isFinite(p) && p >= 0 && p <= 1;
  const uses = /model_p/.test(`${s.entry ?? ""} ${s.short_entry ?? ""}`);
  const key = `${s.entry}|${s.short_entry}|${s.tf}|${p}`;
  if (ok && uses && WHATIF.key !== key && !WHATIF.busy) {
    WHATIF.busy = true; WHATIF.key = key;
    api("/api/rule/now", { venue: "Hyperliquid", timeframe: s.tf || "1m", entry: s.entry ?? "", short_entry: s.short_entry ?? "", modelP: p })
      .then((r) => { WHATIF.res = r; }).catch((e) => { WHATIF.res = { err: String(e.message || e) }; })
      .finally(() => { WHATIF.busy = false; rerender(); });
  }
  const say = (k, label) => { const t = WHATIF.res?.[k]?.truth; return WHATIF.res?.[k] ? `<div class="row between" style="font-size:11px"><span>${label}</span><b class="${t ? "up" : "down"}">${t ? "true" : "false"}</b></div>` : ""; };
  const result = !uses ? `<div class="cap">the rule does not read model_p</div>` : !ok ? "" : WHATIF.res?.err ? `<div class="cap">${esc(WHATIF.res.err)}</div>` : `${say("entry", "buy rule")}${say("short_entry", "short rule")}<div class="cap">on the live candles with this P(up)${s.model ? `; ${esc(s.model)} gives its own value live` : ""}</div>`;
  return `<div class="row between" style="font-size:11px;margin-top:8px"><span title="model_p">P(up)</span><input type="text" ${bind("testP", 0.5)} style="width:64px;text-align:right;font-family:var(--mono)${ok ? "" : ";border-color:var(--down)"}"></div><div class="row between" style="font-size:11px;margin-top:4px"><span title="model_p_down = 1 - model_p">P(down)</span><span class="muted mono">${ok ? (1 - p).toFixed(4).replace(/0+$/, "").replace(/\.$/, "") : "—"}</span></div><div class="cap">try a P(up) from 0 to 1; P(down) = 1 - P(up)</div>${result}`;
}
function codeMode() {
  return `<div class="grid grow" style="grid-template-columns:1fr 250px;gap:8px;min-height:0"><div class="well" style="display:flex;flex-direction:column;gap:6px"><div class="row between"><b class="mono" style="font-size:11px">formula.txt</b><span class="cap" style="font-size:10px">the code the tiles stand for — editable</span></div><div class="codewrap grow"><pre class="codehl mono" aria-hidden="true">${highlight(F().text)}</pre><textarea class="code" data-sfield="${ruleKey(state.ruleSide)}" spellcheck="false">${esc(F().text)}</textarea></div><div class="row between"><span class="cap" style="font-size:10px">checked by the engine as you type</span>${validBadge()}</div></div>
  <div style="display:grid;gap:8px;grid-template-rows:minmax(170px,1fr) auto auto;min-height:0;overflow:auto;align-content:start"><div class="well" style="overflow:auto;min-height:0"><b class="sec" style="font-size:10px">Variables</b><div style="display:grid;gap:4px;font-size:11px;margin-top:6px">${Object.entries(varGroups()).map(([g, a]) => `<span class="cap" style="font-size:10px;letter-spacing:.1em;margin-top:4px">${g.toUpperCase()}</span>${a.map((d) => `<div class="row between click ${state.codeSel === d ? "sel" : ""}" data-set="codeSel=${d}" style="cursor:pointer;${g.startsWith("Polymarket") ? "color:#7f9bff" : ""}"><span>${d}</span><span class="muted">float</span></div>`).join("")}`).join("")}<span class="cap" style="font-size:10px;letter-spacing:.1em;margin-top:4px">FUNCTIONS</span>${Object.entries(FUNCS).filter(([k]) => state.ruleSide !== "exit" || EXIT_FUNCS.includes(k)).map(([k, v]) => [k + "()", v + (v === 1 ? " arg" : " args")]).map(([a, b]) => `<div class="row between click ${state.codeSel === a.slice(0, -2) ? "sel" : ""}" data-set="codeSel=${a.slice(0, -2)}" style="cursor:pointer"><span>${a}</span><span class="muted">${b}</span></div>`).join("")}</div></div><div class="well"><b class="sec" style="font-size:10px">Values</b><div class="row between" style="font-size:11px;margin-top:6px"><span>close</span><span class="muted mono">${isPM() ? btcData().candles.at(-1)?.c != null ? pxFmt(btcData().candles.at(-1).c) : "—" : pxFmt(hlData().candles.at(-1)?.c)}</span></div><div class="cap">the last close on the live chart</div>${probaCard()}<div class="row between" style="font-size:11px;margin-top:6px"><span>rule</span>${validBadge()}</div><div class="cap">checked by the engine</div></div>${explainWell()}</div></div>`;
}

// Drawdown from a % return curve: how far below its running peak each point is.
const ddOf = (v) => { let peak = -Infinity; return v.map((x) => { const e = 1 + x / 100; peak = Math.max(peak, e); return (e / peak - 1) * 100; }); };
const part = (v) => v;
const span = (arrs) => { const all = arrs.flat(); return { lo: Math.min(...all), hi: Math.max(...all) }; };
const drawLogs = { n: -1 };
export function draw() {
  // Auto-scroll: the newest event is the top row, so a new one brings the list back to the top.
  if (location.hash === "#logs") { const n = events.length; if (n !== drawLogs.n && state.logAuto !== false) document.querySelector("section.card.scroll")?.scrollTo(0, 0); drawLogs.n = n; }
  const o = { volume: state.vol, bands: state.bb }, bt = location.hash === "#backtest", R = (bt || location.hash === "#builder") ? E.res[V()] : null;
  const fmtP = (v) => pctS(v, 1);
  if ($("#hl")) {
    if (bt) { const S = W()?.snap; if (S?.candles?.length) drawCandles($("#hl"), S.candles.map(([t, o2, h, l, c, v]) => ({ t, o: o2, h, l, c, v })), { ...o, markers: S.markers.map((m) => ({ i: m.i, side: m.side === "in" ? "buy" : "sell" })), axis: 64 }); }
    else {
      const all = state.venue === "Polymarket" ? btcData().candles : hlData().candles, shown = location.hash === "#live" ? panWindow(all) : all.slice(-120);
      if (shown.length >= 2) drawCandles($("#hl"), shown, { ...o, markers: [], axis: bt ? 0 : 64 });
      else { const cv = $("#hl"), g = cv.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); }   // no candles yet: blank, not invented
    }
  }
  if ($("#hlmini")) { const c = hlData().candles.slice(-60).map((x) => x.c); drawLines($("#hlmini"), [{ v: c, color: "--accent", fill: true }]); }
  if ($("#tr")) drawLines($("#tr"), [{ v: JSON.parse($("#tr").dataset.series), color: "--accent" }], { grid: true, fmt: (v) => (v >= 0 ? "+$" : "-$") + Math.abs(v).toFixed(0) });
  if ($("#lf")) drawLines($("#lf"), [{ v: JSON.parse($("#lf").dataset.series), color: "--accent" }], { grid: true, fmt: (v) => (v >= 0 ? "+" : "") + v.toFixed(2) + "%" });
  if ($("#pf")) drawLines($("#pf"), [{ v: JSON.parse($("#pf").dataset.series), color: "--indigo" }], { grid: true, fmt: (v) => (v >= 0 ? "+" : "") + v.toFixed(2) + "%" });
  paintAll();
  const WS = bt ? W()?.snap : null;
  if ($("#eq") && WS?.curves) {
    const c = WS.curves, s = WS.pm ? [{ v: c.strategy, color: "--accent" }, { v: c.up, color: "--indigo" }, { v: c.down, color: "--muted", dash: [3, 3] }] : [{ v: c.strategy, color: "--accent" }, { v: c.random, color: "--indigo" }, { v: c.hold, color: "--muted", dash: [3, 3] }];
    drawLines($("#eq"), s.filter((x) => x.v.length > 1), { grid: true, fmt: fmtP });
  } else if ($("#eq")) {
    if (R && !bt) {
      const c = R.curves, f = 1, s = isPM() ? [{ v: part(c.strategy, f), color: "--accent" }, { v: part(c.up, f), color: "--indigo" }, { v: part(c.down, f), color: "--muted", dash: [3, 3] }] : [{ v: part(c.strategy, f), color: "--accent" }, { v: part(c.random, f), color: "--indigo" }, { v: part(c.hold, f), color: "--muted", dash: [3, 3] }];
      drawLines($("#eq"), s, { grid: true, fmt: fmtP, ...span(isPM() ? [c.strategy, c.up, c.down] : [c.strategy, c.random, c.hold]), total: c.strategy.length });
    } else if (location.hash === "#ml") {
      const ser = mlSeries(); if (ser.length) drawLines($("#eq"), ser, { grid: true, fmt: fmtP });
    }
  }
  if ($("#dd") && WS?.curves) { const c = WS.curves.drawdown || ddOf(WS.curves.strategy); if (c.length > 1) drawArea($("#dd"), c, "--down", { ...span([c, [0]]) }); }
  else if ($("#dd") && R && !bt) drawArea($("#dd"), R.curves.drawdown, "--down", { ...span([R.curves.drawdown, [0]]) });
  if ($("#mini")) { const H = E.last?.[V()] ?? E.res[V()]; drawLines($("#mini"), H ? [{ v: H.curves.strategy, color: "--accent" }, { v: isPM() ? H.curves.up : H.curves.random, color: "--indigo" }] : [{ v: [0, 0], color: "--muted" }]); }
}

// -- the walk loop: one request per step (50 ms, like the desktop's STEP_MS), speed = ticks per step --
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function walkLoop(P, venue) {
  while (E.play[venue] === P && P.running && !P.snap.done) {
    const t0 = performance.now(), base = P.snap.pm ? Math.max(1, Math.ceil(P.snap.total / 2400)) : 1;
    try { P.snap = await api("/api/play/step", { id: P.id, ticks: base * (SPEED[state.form.walkSpeed ?? "×4"] ?? 4), view: 160 }); }
    catch (e) { P.err = e.message; P.running = false; break; }
    rerender();
    const wait = 50 - (performance.now() - t0);
    if (wait > 0) await sleep(wait);
  }
  if (E.play[venue] === P && P.snap.done && !P.logged) walkDone(P, venue);
  rerender();
}
// After a reload: the server still holds the walk, so it is asked where it stands and, if it was going, carries on.
export async function resumeWalk(venue) {
  const P = E.play?.[venue];
  if (!P?.id) return;
  const going = P.resume; delete P.resume;
  if (P.snap?.done && !going) return;
  try { P.snap = await api("/api/play/step", { id: P.id, ticks: 0, view: 160 }); P.err = ""; }
  catch (e) { P.err = P.snap?.done ? "" : e.message; rerender(); return; }
  P.running = going && !P.snap.done;
  rerender();
  if (P.running) walkLoop(P, venue);
}
async function walkEnd(P, venue) {
  P.running = false;
  try { P.snap = await api("/api/play/end", { id: P.id, view: 160 }); } catch (e) { P.err = e.message; }
  if (P.snap.done && !P.logged) walkDone(P, venue);
  rerender();
}
function walkDone(P, venue) {
  P.logged = true;
  const S = P.snap, T = S.stats, pct = S.pm ? (T.equity / S.capital - 1) * 100 : T.pnlPct;
  const s = strategies.find((x) => x.name === P.strategy && x.venue === venue); if (s) { s.pnl = +pct.toFixed(2); savePnl(s); }
  (E.runs ??= []).unshift({ venue, P, pct, label: P.label, at: new Date().toISOString().slice(11, 19) });
  E.last ??= {}; E.last[venue] = { strategy: P.strategy, pct, usd: S.pm ? T.pnl : null, staked: S.pm ? T.staked : null, label: P.label, curves: S.curves, winRate: T.winRate, maxDD: T.maxDD };
}

// The Builder's preview: the selected strategy's run, started on its own when the rules or the strategy change.
const sigOf = (s) => JSON.stringify([V(), s.name, s.entry ?? "", s.short_entry ?? "", s.exit ?? "", isPM() ? "" : state.btTf]);
const hasRule = (s) => !!((s.entry ?? "").trim() || (isPM() && (s.short_entry ?? "").trim()));
const badRule = (s) => ["entry", "short_entry", "exit"].some((f) => { const c = E.check[`${s.name}|${f}`]; return c && c.ok === false && c.text === (s[f] ?? ""); });
let tried = "";
const previewHint = () => { const s = strat(); return E.offline ? "engine offline" : !hasRule(s) ? (isPM() ? "Write a bet UP or a bet DOWN rule to see its preview." : "Write an entry rule to see its preview.") : badRule(s) ? "Fix the rule to see its preview." : E.busy ? "computing the preview…" : E.err && tried === sigOf(s) ? "" : "computing the preview…"; };
function previewLater() {
  const s = strat(), sig = sigOf(s);
  if (location.hash !== "#builder" || E.offline || E.busy || !hasRule(s) || badRule(s) || E.res[V()]?.sig === sig || tried === sig) return "";
  tried = sig; clearTimeout(autoTimer); autoTimer = setTimeout(() => autoRun(), 350);
  return "";
}

async function saveStrategy(s, venue) {
  const old = s._savedAs ?? (s.saved ? s._orig?.name : null);
  await api("/api/strategies", { name: s.name, timeframe: s.tf, venue, entry: s.entry ?? "", exit: s.exit ?? "", short_entry: s.short_entry ?? "", model: s.model ?? "" });
  // A renamed strategy leaves its old name behind in the file: remove it once the new one is saved.
  if (old && old !== s.name) { try { await api("/api/strategies/delete", { name: old }); } catch { /* it was never on disk */ } }
  if (old && old !== s.name) renameLiveStrategy(old, s.name, venue);
  s.saved = true; s.dirty = false; s._savedAs = s.name; delete s._orig;
}
const freshName = (base) => { let n = 1, name = base; while (strategies.some((x) => x.name === name && x.venue === V())) name = `${base} ${++n}`; return name; };

// The engine's actions: run a backtest, save the strategy.
export async function engAct(a, render, toast) {
  const s = strat(), venue = V(), pm = isPM(), f = state.form, n = (k, d) => (f[k] === undefined || f[k] === "" ? d : Number(f[k]));
  const rules = { entry: s.entry ?? "", short_entry: s.short_entry ?? "", exit: s.exit ?? "" };
  if (a === "eng-robust") {
    if (!pm || E.rob?.busy) return;
    const days = SPANS[f.btSpanPM ?? "All history"] ?? 0;
    E.rob = { strategy: s.name, busy: true }; render();
    try {
      const r = await api("/api/robustness", { ...rules, days, capital: n("pmCap", 1000), stake_pct: n("pmStake", 5), first_minute: n("pmMin", 1), half_spread_cents: n("pmSpread", 1), fee_pct: n("pmFee", 0), tp: n("pmTp", 0), sl: n("pmSl", 0), max_stake: n("pmMaxStake", 500), fill_delay: f.pmFill === "Decision minute" ? 0 : 1, max_price: n("pmMaxPrice", 0.85), equity_cap: n("pmEqCap", 10000) });
      E.rob = { strategy: s.name, ...r };
    } catch (e) { E.rob = { strategy: s.name, err: e.message }; toast(e.message, true); }
    render(); return;
  }
  if (a === "eng-run") {
    if (E.busy) { E.again = true; return; }   // a run is going: run once more after it, on the newest rule
    // Backtest: the page's span (Polymarket) or years (Hyperliquid). Builder preview: always the last 90 days.
    const onBt = location.hash === "#backtest", span = f.btSpanPM ?? "All history", days = onBt ? (pm ? SPANS[span] ?? 0 : 0) : 90;
    const years = onBt && !pm ? { year_from: Number(f.btFrom ?? hlYears().at(-1)), year_to: Number(f.btTo ?? hlYears().at(-1)) } : {};
    const body = pm
      ? { ...rules, days, capital: n("pmCap", 1000), stake_pct: n("pmStake", 5), first_minute: n("pmMin", 1), half_spread_cents: n("pmSpread", 1), fee_pct: n("pmFee", 0), tp: n("pmTp", 0), sl: n("pmSl", 0), max_stake: n("pmMaxStake", 500), fill_delay: f.pmFill === "Decision minute" ? 0 : 1, max_price: n("pmMaxPrice", 0.85), equity_cap: n("pmEqCap", 10000) }
      : { ...rules, strategy: s.name, model: s.model ?? "", days, ...years, timeframe: state.btTf, capital: n("hlCap", 10000), fee_pct: n("hlFee", 0.06), tp: n("hlTpB", 5), sl: n("hlSlB", 3), side: f.hlSideB === "Short" ? "short" : "long", sizing: f.hlSizing === "Fixed $" ? "fixed" : "balance", position: n("hlPos", 10), max_cash: n("hlMaxCash", 2000), slippage: n("hlSlip", bdef("slippage", 0.01)), hold: n("hlHold", bdef("hold", 7)), warmup: n("hlWarm", bdef("warmup", 100)), reverse: n("hlRev", bdef("dyn_tp_reverse", 0.5)), dynamic_tp: !!(state.hlDyn ?? bdef("dynamic_tp", false)), equity_cap: n("hlEqCap", 10000) };
    if (onBt) {
      const label = pm ? span : `${years.year_from}${years.year_to !== years.year_from ? "–" + years.year_to : ""} · ${state.btTf}`;
      const P = { strategy: s.name, label, running: true, starting: true, snap: { index: 0, total: 0 } };
      (E.play ??= {})[venue] = P; render();
      try { const r = await api("/api/play/start", { ...body, venue, view: 160 }); P.id = r.id; P.snap = r; P.starting = false; }
      catch (e) { P.err = e.message; P.running = false; P.starting = false; toast(e.message, true); render(); return; }
      render(); walkLoop(P, venue); return;
    }
    E.busy = venue; E.err = ""; render();
    const t0 = performance.now();
    try {
      const r = await api(pm ? "/api/backtest/polymarket" : "/api/backtest", body);
      Object.assign(r, { strategy: s.name, ms: Math.round(performance.now() - t0), capital: body.capital, sig: sigOf(s) });
      E.res[venue] = r; s.pnl = +lastPct(venue).toFixed(2); savePnl(s);
      toast(`${s.name}: ${pctS(lastPct(venue))} over ${pm ? n0(r.bets) + " bets" : n0(r.trades) + " trades"}.`);
    } catch (e) { E.err = e.message; toast(e.message, true); }
    E.busy = ""; render();
    if (E.again) { E.again = false; engAct(a, render, toast); }
    return;
  }
  if (a === "eng-new") {
    if (s.dirty) {
      const { value } = await ask({ title: `Save "${s.name}" first?`, text: "You changed this strategy since it was last saved. A new strategy starts from a blank page.", buttons: [{ label: "Cancel", value: null }, { label: "Discard changes", value: "discard" }, { label: "Save", value: "save", cls: "accent" }] });
      if (!value) return;
      if (value === "save") { try { await saveStrategy(s, venue); toast(`Saved "${s.name}".`); } catch (e) { toast(e.message, true); return; } }
      else if (s._orig) { Object.assign(s, s._orig); delete s._orig; s.dirty = false; }
    }
    strategies.push({ venue, name: freshName("New strategy"), tf: pm ? "5m" : "1m", entry: "", exit: "", short_entry: "", pnl: null, note: "new strategy" });
    state.strat = strategies.length - 1; state.userStrat = true; state.ruleSide = "entry";
    if (location.hash !== "#builder") location.hash = "#builder";
    render(); return;
  }
  if (a === "walk-pause") { const P = E.play?.[venue]; if (P) { P.running = !P.running; if (P.running) walkLoop(P, venue); render(); } return; }
  if (a === "walk-end") { const P = E.play?.[venue]; if (P) walkEnd(P, venue); return; }
  if (a.startsWith("run-show-")) { const x = E.runs?.[+a.slice(9)]; if (x) { const cur = E.play?.[x.venue]; if (cur && cur !== x.P) cur.running = false; (E.play ??= {})[x.venue] = x.P; render(); } return; }
  if (a === "eng-del") {
    const { value } = await ask({ title: `Delete "${s.name}"?`, text: s.saved ? "It is removed from the strategies file, for the desktop app too. This cannot be undone." : "It was never saved; it is removed from the list.", buttons: [{ label: "Cancel", value: null }, { label: "Delete", value: "del", cls: "down" }] });
    if (!value) return;
    if (s.saved) { try { await api("/api/strategies/delete", { name: s.name }); } catch (e) { toast(e.message, true); return; } }
    strategies.splice(state.strat, 1);
    if (!strategies.some((x) => x.venue === venue)) strategies.push({ venue, name: "New strategy", tf: pm ? "5m" : "1m", entry: "", exit: "", short_entry: "", pnl: null });
    state.strat = strategies.findIndex((x) => x.venue === venue); state.userStrat = true;
    toast(`Deleted "${s.name}".`); render(); return;
  }
  if (a === "eng-runbt") {
    if (!s.saved || s.dirty) {
      const { value, input } = await ask({ title: "Save the strategy to backtest it", text: "The backtest runs a saved strategy. Give it a name:", input: s.saved || !/^New strategy/.test(s.name) ? s.name : freshName(pm ? "Polymarket strategy" : "Hyperliquid strategy"), buttons: [{ label: "Cancel", value: null }, { label: "Save and run", value: "go", cls: "accent" }] });
      if (!value) return;
      if (input) s.name = input;
      try { await saveStrategy(s, venue); } catch (e) { toast(e.message, true); return; }
    }
    location.hash = "#backtest";
    E.res[venue] = null; render();
    return engAct("eng-run", render, toast);
  }
  if (a === "eng-save") {
    try { await saveStrategy(s, venue); toast(`Saved "${s.name}". The desktop app sees it too.`); }
    catch (e) { toast(e.message, true); }
    render();
  }
}

// The Polymarket BTC chart: live samples when the feeds are up, otherwise nothing.
function btcFeed() {
  const m = feed.pm.market, ticks = feed.hl.btcTicks || [], live = health(feed.hl).ok && ticks.length > 1, now = Date.now();
  if (live) {
    const c = feed.hl.series["BTC|1m"] || [], first = ticks[0].t, back = c.filter((x) => x.t + 60000 < first && x.t + 60000 > now - 16 * 60e3).flatMap((x) => [{ t: x.t, p: x.o }, { t: x.t + 60000, p: x.c }]);
    return { points: [...back, ...ticks], target: feed.pm.target, startMs: m?.startMs, endMs: m?.endMs, windows: feed.pm.windows, key: `${location.hash}|btc`, mode: "1m" };
  }
  const start = Math.floor(now / 300e3) * 300e3;      // no feed: an empty chart, never a made-up line
  return { points: [], target: null, startMs: start, endMs: start + 300e3, windows: [], key: `${location.hash}|btc`, mode: "1m" };
}
export function paintAll() {
  const els = ["#btc", "#btc2"].map((s) => $(s)).filter(Boolean);
  if (!els.length) return;
  const f = btcFeed(); els.forEach((cv) => paintBtc(cv, f));
}

// The ML and data modules draw with this page's own helpers and state.
const ctx = {
  state, esc, pills, ck, n0, pctS, cls, V, isPM, strategies, E, feed, logEvent, ask, engAct, pmData,
  rerender: () => rerender(), toast: (m, e) => toastFn(m, e),
};
initMl(ctx); initData(ctx); loadMl();

// A closed trade's candles, in a window over the page: the bars around it with its entry and exit marked.
export async function openTrade(n) {
  const row = W()?.snap?.tradeRows?.find((t) => t.n === n);
  if (!row?.inMs) return;
  const tf = W()?.snap?.timeframe ?? state.btTf;
  let d;
  try { d = await api("/api/trade/candles", { timeframe: tf, inMs: row.inMs, outMs: row.outMs, pad: 25 }); } catch (e) { setToast?.(e.message, true); return; }
  document.getElementById("tradeview")?.remove();
  const el = document.createElement("div"); el.id = "tradeview";
  el.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.55);display:grid;place-items:center;z-index:50";
  el.innerHTML = `<section class="card" style="width:min(900px,92vw);height:min(520px,80vh);gap:8px"><div class="row between"><b class="sec">Trade ${row.n} · ${esc(row.side)} · ${esc(row.in)} to ${esc(row.out)} UTC · ${tf}</b><button class="btn sm" id="tvx">Close</button></div><div class="row mono" style="font-size:11px;gap:16px"><span>in ${pxFmt(row.inPx)}</span><span>out ${pxFmt(row.outPx)}</span><span class="${cls(row.pnl)}">${pctS(row.pnl, 2)}</span><span class="muted">${esc(row.reason)}</span></div><canvas id="tvc" style="flex:1;min-height:0;width:100%"></canvas></section>`;
  document.body.appendChild(el);
  const close = () => el.remove();
  el.querySelector("#tvx").onclick = close; el.onclick = (e) => { if (e.target === el) close(); };
  const data = d.candles.map(([t, o, h, l, c, vv]) => ({ t, o, h, l, c, v: vv }));
  requestAnimationFrame(() => drawCandles(el.querySelector("#tvc"), data, { volume: true, markers: [{ i: d.in, side: "buy" }, { i: d.out, side: "sell" }] }));
}
