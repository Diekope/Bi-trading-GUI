// Saved runs, the candle download, the Trading defaults and LIVE orders: the page's side of
// `data_api.py` and `live_api.py`. Helpers and shared state come from views.js through `initData`.
import { api, E } from "./engine.js";

let X = null;
export const initData = (ctx) => { X = ctx; };

const f = (k, d) => (X.state.form[k] === undefined || X.state.form[k] === "" ? d : X.state.form[k]);
const bind = (k, d) => `value="${X.esc(f(k, d))}" data-bind="${k}"`;

// -- saved runs -------------------------------------------------------------------

export const R = { list: null, err: "", busy: false };
export async function loadRuns(force = false) {
  if (R.busy || (R.list && !force)) return;
  R.busy = true;
  try { R.list = (await api("/api/runs")).runs; R.err = ""; } catch (e) { R.err = e.message; R.list = []; }
  R.busy = false; X.rerender();
}
const SPANS_KEYS = { "btSpanPM": "All history" };

export function runsStoreCard() {
  loadRuns();
  const venue = X.V(), P = E.play?.[venue], can = !!(P?.id && P.snap?.done), list = (R.list ?? []).filter((r) => r.venue === venue);
  const def = P ? `${P.strategy} ${String(P.label || "").replace(/\s*·.*/, "")}`.trim() : "";
  return `<section class="card" style="min-height:0;gap:6px"><div class="row between"><b class="sec">Save and load</b><span class="cap">${list.length} saved</span></div>
    <div class="row"><input type="text" ${bind("runName", def)} placeholder="run name" style="flex:1;font-family:var(--ui)"><button class="btn sm accent" data-act="run-save" ${can ? "" : "disabled"} title="${can ? "keep this finished run" : "finish a run first"}">Save run</button></div>
    <div class="scroll grow" style="min-height:0;max-height:150px">${list.length ? `<table>${list.map((r) => `<tr><td>${X.esc(r.name)}<br><span class="muted">${X.esc(r.strategy || "")} · ${X.esc(r.span ?? (r.years?.length ? r.years[0] + (r.years.length > 1 ? "–" + r.years.at(-1) : "") + " · " + r.resolution : ""))}</span></td><td style="text-align:right" class="${r.pct == null ? "muted" : X.cls(r.pct)}">${r.pct == null ? "" : X.pctS(r.pct)}</td><td style="text-align:right;white-space:nowrap"><button class="btn sm" data-act="run-load-${X.esc(r.name)}">Load</button> <button class="btn sm" data-act="run-del-${X.esc(r.name)}" title="delete">×</button></td></tr>`).join("")}</table>` : `<div class="cap">${R.err ? `<span class="down">${X.esc(R.err)}</span>` : "No saved run on this venue. The candle runs are the desktop app's too."}</div>`}</div></section>`;
}

export async function runAct(a, render, toast) {
  const venue = X.V(), pm = venue === "Polymarket", f0 = X.state.form;
  try {
    if (a === "run-save") {
      const P = E.play?.[venue]; if (!P?.id) return;
      const name = String(f("runName", `${P.strategy} ${String(P.label || "").replace(/\s*·.*/, "")}`)).trim();
      const inputs = pm ? { span: f("btSpanPM", "All history"), cap: f("pmCap", 1000), stake: f("pmStake", 5), minute: f("pmMin", 1), spread: f("pmSpread", 1), fee: f("pmFee", 0), tp: f("pmTp", 0), sl: f("pmSl", 0) } : {};
      await api("/api/runs/save", { id: P.id, name, strategy: P.strategy, label: P.label, inputs });
      toast(`Saved the run "${name}".`); await loadRuns(true); return;
    }
    if (a.startsWith("run-del-")) {
      const name = a.slice(8);
      const { value } = await X.ask({ title: `Delete the run "${name}"?`, text: "It is removed from the runs store, for the desktop app too.", buttons: [{ label: "Cancel", value: null }, { label: "Delete", value: "del", cls: "down" }] });
      if (!value) return;
      await api("/api/runs/delete", { name, venue }); toast("Deleted."); await loadRuns(true); return;
    }
    if (a.startsWith("run-load-")) {
      const name = a.slice(9), r = await api("/api/runs/load", { name, venue });
      const cur = E.play?.[venue]; if (cur) cur.running = false;
      const label = (r.label || (r.inputs.years?.length ? `${r.inputs.years[0]}${r.inputs.years[1] !== r.inputs.years[0] ? "–" + r.inputs.years[1] : ""} · ${r.inputs.timeframe}` : "")) + " · saved run";
      (E.play ??= {})[venue] = { strategy: r.strategy, label, running: false, starting: false, snap: r.snapshot, logged: true, loaded: name, err: r.note || "" };
      const i = r.inputs;
      if (pm) {
        Object.assign(f0, { btSpanPM: i.span ?? "All history", pmCap: i.cap, pmStake: i.stake, pmMin: i.minute, pmSpread: i.spread, pmFee: i.fee, pmTp: i.tp, pmSl: i.sl });
      } else {
        X.state.btTf = i.timeframe || X.state.btTf;
        Object.assign(f0, { btFrom: String(i.years?.[0] ?? ""), btTo: String(i.years?.[1] ?? ""), hlCap: i.capital, hlFee: i.fee_pct, hlTpB: i.tp, hlSlB: i.sl, hlPos: i.position, hlSizing: i.sizing === "fixed" ? "Fixed $" : "Balance %", hlMaxCash: i.max_cash, hlSideB: i.side === "short" ? "Short" : "Long" });
        let k = X.strategies.findIndex((s) => s.venue === venue && s.name === r.strategy);
        if (k < 0) { X.strategies.push({ venue, name: r.strategy, tf: i.timeframe, entry: i.entry, exit: i.exit, short_entry: i.short_entry, model: i.model, pnl: null, note: "from a saved run" }); k = X.strategies.length - 1; }
        X.state.strat = k; X.state.userStrat = true;
      }
      toast(r.note || `Loaded "${name}".`, !!r.note); render(); return;
    }
  } catch (e) { toast(e.message, true); render(); }
}

// -- the candle download ----------------------------------------------------------

export const D = { s: null, busy: false };
async function dlPoll() {
  while (D.s?.state === "running") {
    try { D.s = await api("/api/data/download/status"); } catch (e) { D.s = { state: "failed", error: e.message, rows: {}, years: [] }; }
    X.rerender();
    if (D.s.state === "running") await new Promise((r) => setTimeout(r, 1500));
  }
  try { E.status = await api("/api/status"); } catch { /* the figures refresh on the next boot */ }
  X.rerender();
}
// Are the Binance candles all on disk? Every year since 2018 within 1.5% of a full year (2017 starts in August), and this year up to the last day.
export function candlesComplete() {
  const rows = new Map((E.status?.candles || []).map((c) => [c.year, c.rows])), now = new Date(), y0 = now.getUTCFullYear();
  if (!E.status || !rows.has(2017)) return false;
  for (let y = 2018; y <= y0; y++) {
    const full = y < y0 ? (y % 4 === 0 ? 366 : 365) * 1440 : (Date.now() - Date.UTC(y0, 0, 1)) / 60000;
    if ((rows.get(y) ?? 0) < full * (y < y0 ? 0.985 : 0.99) - (y < y0 ? 0 : 1440)) return false;
  }
  return true;
}
export function downloadPanel() {
  if (!E.status || candlesComplete()) return `<span class="cap">${E.status ? "Candles are up to date." : ""}</span>`;
  const now = new Date().getUTCFullYear(), have = new Map((E.status?.candles || []).map((c) => [c.year, c.rows]));
  const all = Array.from({ length: now - 2016 }, (_, k) => String(2017 + k)), s = D.s, run = s?.state === "running";
  const a = Number(f("dlFrom", String(now))), b = Number(f("dlTo", String(now)));
  const rows = s ? Object.entries(s.rows || {}).map(([y, n]) => `${y}: ${X.n0(n)} rows`).join(" · ") : "";
  return `<div class="row" style="gap:8px;align-items:flex-end"><label class="f" style="flex:1">Download from<select data-bind="dlFrom">${all.map((y) => `<option ${String(a) === y ? "selected" : ""}>${y}</option>`).join("")}</select></label><label class="f" style="flex:1">to<select data-bind="dlTo">${all.map((y) => `<option ${String(b) === y ? "selected" : ""}>${y}</option>`).join("")}</select></label>
    ${run ? `<button class="btn sm" data-act="dl-stop">Stop</button>` : `<button class="btn sm accent" data-act="dl-start">Download</button>`}</div>
    <span class="cap" style="line-height:1.5">${run ? `downloading ${s.year}… ${rows}` : s?.state === "done" ? `<span class="up">Done.</span> ${rows}` : s?.state === "stopped" ? `Stopped (what arrived is kept). ${rows}` : s?.state === "failed" ? `<span class="down">${X.esc(s.error)}</span> ${rows}` : "Binance BTC/USDT 1m, from 2017. A year resumes from its last stored candle."} ${[...have.keys()].length ? "" : ""}</span>`;
}
// -- Polymarket price history (five-minute markets since 2026-02-12), resumable ------------------------------

export const PD = { s: null };
async function pdPoll() {
  while (PD.s?.state === "running") {
    try { PD.s = await api("/api/data/polymarket/status"); } catch (e) { PD.s = { state: "failed", error: e.message }; }
    X.rerender();
    if (PD.s.state === "running") await new Promise((r) => setTimeout(r, 2000));
  }
  try { E.status = await api("/api/status"); } catch { /* the figures refresh on the next boot */ }
  X.rerender();
}
// -- recording the live order book (book_api.py): the price history has no bid, ask or depth ------------
const BK = { s: null, at: 0, busy: false };
async function bkPoll() {
  if (BK.busy) return; BK.busy = true;
  try { BK.s = await api("/api/book/status"); } catch (e) { BK.s = { on: false, error: e.message }; }
  BK.busy = false; BK.at = Date.now(); X.rerender();
}
export function bookPanel() {
  if (!BK.s || Date.now() - BK.at > (BK.s.on ? 10000 : 60000)) bkPoll();
  const s = BK.s, mb = (s?.bytesToday ?? 0) / 1e6;
  const state = !s ? "" : s.error && !s.on ? `<span class="down">${X.esc(s.error)}</span>` : s.on ? `<span class="up">Recording</span> since ${new Date(s.since).toTimeString().slice(0, 5)} · ${X.n0(s.lines)} snapshots · ${mb.toFixed(1)} MB today${s.error ? ` · <span class="down">${X.esc(s.error)}</span>` : ""}` : "Off.";
  return `<div class="row" style="gap:8px;align-items:center"><button class="btn sm ${s?.on ? "" : "accent"}" data-act="bk-${s?.on ? "stop" : "start"}">${s?.on ? "Stop recording" : "Record the order book"}</button><span class="cap">${state}</span></div><span class="cap" style="line-height:1.5">Keeps the best bid, ask and depth of the live markets every ${s?.interval ?? 2} s (about 10 MB a day), so strategies can later be replayed on real prices. Starts again by itself when the server restarts.</span>`;
}
export async function bkAct(a, render, toast) {
  try { BK.s = await api(`/api/book/${a === "bk-start" ? "start" : "stop"}`, {}); BK.at = Date.now(); if (a === "bk-start") toast("Recording the order book."); else toast("Recording stopped."); render(); }
  catch (e) { toast(e.message, true); }
}

const AUTO_MIN = 50;   // download by itself once more than this many markets are missing
// Checked at boot and every ten minutes: a download starts on its own unless one runs or the person stopped it.
export async function pdAuto() {
  try {
    const s = await api("/api/data/polymarket/status");
    if (s.state === "running") { PD.s = s; if (!PD.polling) { PD.polling = true; pdPoll().finally(() => { PD.polling = false; }); } return; }
    PD.s = { ...s, state: PD.s?.state === "stopped" ? "stopped" : s.state };
    if (!PD.stopped && (s.missing ?? 0) > AUTO_MIN) { PD.s = await api("/api/data/polymarket", {}); PD.polling = true; pdPoll().finally(() => { PD.polling = false; }); }
    X.rerender();
  } catch { /* offline: the next check tries again */ }
}
export function pmDownloadPanel() {
  const s = PD.s, run = s?.state === "running";
  if (!s) api("/api/data/polymarket/status").then((d) => { PD.s = d; if (d.state === "running") pdPoll(); X.rerender(); }).catch(() => { PD.s = { state: "idle" }; });
  const pct = s?.total ? Math.round((s.done / s.total) * 100) : 0;
  if (s && !run && (s.missing ?? 1e9) <= AUTO_MIN && s.have > 0) return `<span class="cap"><span class="up">Polymarket prices are up to date</span> (${X.n0(s.have)} markets${s.missing ? `, ${X.n0(s.missing)} too recent or empty to fetch` : ""}). A download starts by itself once more than ${AUTO_MIN} are missing.</span>`;
  return `<div class="row" style="gap:8px;align-items:center">${run ? `<button class="btn sm" data-act="pd-stop">Stop</button>` : `<button class="btn sm accent" data-act="pd-start">Download Polymarket prices</button>`}<span class="cap">${run ? `${X.n0(s.done)} of ${X.n0(s.total)} windows (${pct}%)` : s?.state === "done" ? `<span class="up">Done.</span>` : s?.state === "stopped" ? "Stopped (what arrived is kept)." : s?.state === "failed" ? `<span class="down">${X.esc(s.error)}</span>` : `Resumes from the last window on disk${s?.missing != null ? `: ${X.n0(s.missing)} markets missing, started by itself above ${AUTO_MIN}` : ""}.`}</span></div>${run ? `<div class="progress" style="height:6px"><i style="width:${pct}%"></i></div>` : ""}`;
}
export async function pdAct(a, render, toast) {
  try {
    if (a === "pd-start") { PD.stopped = false; PD.s = await api("/api/data/polymarket", {}); render(); pdPoll(); return; }
    if (a === "pd-stop") { PD.stopped = true; await api("/api/data/polymarket/stop", {}); toast("Stopping: what arrived is kept."); }
  } catch (e) { toast(e.message, true); render(); }
}
export async function dlAct(a, render, toast) {
  try {
    if (a === "dl-start") {
      const now = new Date().getUTCFullYear(), y0 = Number(f("dlFrom", now)), y1 = Number(f("dlTo", now));
      if (y1 < y0) { toast(`The end year (${y1}) is before the start year (${y0}).`, true); return; }
      D.s = await api("/api/data/download", { years: Array.from({ length: y1 - y0 + 1 }, (_, k) => y0 + k) });
      render(); dlPoll(); return;
    }
    if (a === "dl-stop") { await api("/api/data/download/stop", {}); toast("Stopping: what arrived is kept."); }
  } catch (e) { toast(e.message, true); render(); }
}

// -- Trading defaults (settings.json, shared with the desktop app) ------------------------

export const T = { data: null, err: "", busy: false };
export async function loadTrading(force = false) {
  if (T.busy || (T.data && !force)) return;
  T.busy = true;
  try { T.data = await api("/api/live/settings"); T.err = ""; } catch (e) { T.err = e.message; }
  T.busy = false; X.rerender();
}
const tv = (k) => X.state.form["tr_" + k] ?? T.data?.[k];
const tcheck = (l, k) => `<label class="ck"><input type="checkbox" ${(X.state["trf_" + k] ?? T.data?.[k]) ? "checked" : ""} data-flip="trf_${k}">${l}</label>`;
const tnum = (l, k) => `<label class="f">${l}<input type="text" ${bind("tr_" + k, T.data?.[k] ?? "")} style="text-align:right"></label>`;
export function tradingCard(hl, pm) {
  loadTrading();
  if (!T.data) return `<section class="card" style="gap:12px"><b class="sec">Trading defaults</b><span class="cap">${T.err ? `<span class="down">${X.esc(T.err)}</span>` : "reading settings.json…"}</span></section>`;
  const armed = X.state.trf_live_orders ?? T.data.live_orders;
  return `<section class="card" style="gap:12px"><b class="sec">Trading defaults</b><div class="grid g3">${hl(tnum("Leverage ×", "leverage") + `<label class="f">Margin mode<select data-bind="tr_margin_mode">${["isolated", "cross"].map((m) => `<option ${(tv("margin_mode") ?? "isolated") === m ? "selected" : ""}>${m}</option>`).join("")}</select></label>` + tnum("Default size (USD)", "size"))}${pm(tnum("Polymarket stake $", "polymarket_stake"))}${tnum("Max stake per bet $", "max_stake")}${tnum("Daily loss limit $", "daily_loss_limit")}<label class="f">Paper fill delay (ms)<input type="text" ${bind("paperDelay", 400)} style="text-align:right"></label>${X.ck("Use each venue's measured latency instead", !!X.state.paperMeasured, "paperMeasured")}</div>
    <span class="cap">These are the desktop app's own Trading defaults (settings.json). A paper order waits the fill delay, then fills against the book as it is then.</span>
    <div class="grid g3">${tcheck("Confirm before placing an order", "confirm_orders")}${tcheck("Auto-bet when a strategy is armed", "auto_bet")}${tcheck("Place real orders (off = dry run)", "live_orders")}</div>
    <div class="row between"><span class="cap ${armed ? "down" : ""}">${armed ? "Real orders are ON: LIVE mode sends orders to the venues you connected in the desktop app." : "Dry run: LIVE mode refuses to send orders."} ${X.state.trf_live_orders !== undefined || Object.keys(X.state.form).some((k) => k.startsWith("tr_")) ? "" : ""}</span><button class="btn sm accent" data-act="set-trading">Save trading defaults</button></div></section>`;
}
export async function settingsAct(a, render, toast) {
  if (a.startsWith("set-") && a !== "set-trading") return setAct(a, render, toast);
  if (a.startsWith("key-") || a.startsWith("acct-")) return keyAct(a, render, toast);
  if (a !== "set-trading") return false;
  try {
    const body = {};
    for (const k of ["leverage", "size", "polymarket_stake", "max_stake", "daily_loss_limit"]) body[k] = Number(f("tr_" + k, T.data[k]));
    body.margin_mode = f("tr_margin_mode", T.data.margin_mode);
    for (const k of ["confirm_orders", "auto_bet", "live_orders"]) body[k] = X.state["trf_" + k] ?? T.data[k];
    if (body.live_orders && !T.data.live_orders) {
      const st = await api("/api/live/status");
      const { value } = await X.ask({ title: "Turn on real orders?", text: `LIVE mode will send real orders (Hyperliquid ${st.venues.hyperliquid.connected ? (st.venues.hyperliquid.testnet ? "testnet" : "MAINNET") : "not connected"}, Polymarket ${st.venues.polymarket.connected ? "connected" : "not connected"}). Each order still asks you to confirm${body.confirm_orders ? "" : " (you turned the confirmation OFF)"} and a Polymarket bet is capped at $${body.max_stake}.`, buttons: [{ label: "Cancel", value: null }, { label: "Turn on real orders", value: "on", cls: "down" }] });
      if (!value) return true;
      body.confirmed = true;
    }
    T.data = await api("/api/live/settings", body);
    for (const k of Object.keys(X.state)) if (k.startsWith("trf_")) delete X.state[k];
    for (const k of Object.keys(X.state.form)) if (k.startsWith("tr_")) delete X.state.form[k];
    toast("Trading defaults saved."); render();
  } catch (e) { toast(e.message, true); render(); }
  return true;
}

// -- LIVE orders ------------------------------------------------------------------

export async function liveAct(a, render, toast) {
  const feed = X.feed, log = X.logEvent;
  try {
    const st = await api("/api/live/status");
    const hl = a.startsWith("hl-") || a === "live-close", name = hl ? "Hyperliquid" : "Polymarket", v = hl ? "hyperliquid" : "polymarket";
    if (!st.armed) { toast("Dry run: turn on Place real orders in Settings (Trading defaults), or switch to PAPER.", true); return; }
    if (!st.venues[v].connected) { toast(`${name} is not connected: add its key and address in the desktop app's Settings.`, true); return; }
    const net = hl && st.venues.hyperliquid.testnet ? " (testnet)" : "";
    let body, text, route = "/api/live/order";
    if (a === "live-close") {
      const px = feed.hl.mids.BTC ?? feed.hl.btcMid;
      body = { venue: v, price: px }; route = "/api/live/close"; text = `Close the whole BTC position on Hyperliquid${net}, reduce-only, at about ${px ? Math.round(px).toLocaleString("en-US") : "the venue's mid"}.`;
    } else if (a.startsWith("hl-")) {
      const side = a.slice(3).toLowerCase(), margin = Number(f("hlSize", 100)), lev = Math.round(Number(f("hlLev", 5))), px = feed.hl.mids[feed.hl.coin] ?? null;
      if (feed.hl.coin !== "BTC") { toast("Live orders are BTC only (as in the desktop app): pick BTC.", true); return; }
      if (!px) { toast("No Hyperliquid price yet.", true); return; }
      body = { venue: v, side, usd: margin * lev, price: px, leverage: lev };
      text = `${side === "long" ? "Buy / Long" : "Sell / Short"} BTC on Hyperliquid${net}: $${(margin * lev).toLocaleString("en-US")} notional (margin $${margin} × ${lev}) at about ${Math.round(px).toLocaleString("en-US")}, fill-or-cancel within 0.2%. Take profit and stop loss are not sent: set them on the venue.`;
    } else {
      const m = feed.pm.market, side = a.slice(3);
      if (!m || feed.pm.status !== "live") { toast("The Polymarket feed is not live.", true); return; }
      if (!m.acceptingOrders || Date.now() >= m.endMs - 3000) { toast("This market is closed to orders: wait for the next window.", true); return; }
      const o = m.outcomes.find((x) => x.name.toLowerCase() === side.toLowerCase()) ?? m.outcomes[side === "UP" ? 0 : 1];
      const ask = feed.pm.books[o.token]?.asks[0]?.price ?? o.price;
      if (!ask) { toast("No price for that side yet.", true); return; }
      const raw = pmStake(), stake = Math.min(raw, st.maxStake || Infinity);
      if (!(stake > 0)) { toast("The stake is 0: set an amount, or a percent of a balance that is not empty.", true); return; }
      body = { venue: v, token: o.token, stake, price: ask, tick: m.tick || 0.01 };
      text = `Bet $${stake.toFixed(2)} on ${side} (now ${(ask * 100).toFixed(0)}¢). It buys at the best prices on offer, up to ${Math.min(99, Math.round(ask * 100) + 3)}¢ a share.${raw > st.maxStake ? ` (cut to the max stake $${st.maxStake})` : ""}`;
    }
    if (st.confirm) {
      const { value } = await X.ask({ title: a === "live-close" ? "Close the position (real)" : "Place a real order", text, buttons: [{ label: "Cancel", value: null }, { label: a === "live-close" ? "Close it" : "Place real order", value: "go", cls: "down" }] });
      if (!value) return;
    }
    body.confirmed = true;
    toast("Order sent…"); log("info", name, "Manual", "ORDER", `LIVE ${text.split(".")[0]}${net}`);
    const r = await api(route, body);
    if (r.accepted) { log("info", name, "Manual", r.detail?.startsWith("matched") || r.detail?.startsWith("filled") ? "FILL" : "ORDER", `LIVE accepted: ${r.detail || "accepted"}${r.shares ? ` · ${r.shares} sh for $${r.dollars}` : ""}${net}`); toast(`${name}: ${r.detail || "accepted"}`); }
    else { log("warn", name, "Manual", "REJECT", `LIVE rejected: ${r.reason || "the venue refused it"}`); toast(r.reason || "The venue rejected the order.", true); }
  } catch (e) { X.logEvent("warn", a.startsWith("hl-") || a === "live-close" ? "Hyperliquid" : "Polymarket", "Manual", "REJECT", `LIVE ${e.message}`); toast(e.message, true); }
  render();
}

// -- live balances: the connected accounts' own figures, and their curve ------------------

export const LB = { hl: null, pm: null, at: 0, busy: false, err: {} };
const LKEY = "bi-trading-sandbox-live-curve-v1";
const store = () => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };
let LC = []; try { LC = JSON.parse(store()?.getItem(LKEY) || "[]"); } catch { LC = []; }
export function liveTotals() {
  const hl = X.feed.hl.account?.value ?? LB.hl?.free ?? null, pmCash = LB.pm?.free ?? null, pmPos = X.feed.pm.account?.value ?? null;
  return { hl, pmCash, pmPos, pm: pmCash == null && pmPos == null ? null : (pmCash ?? 0) + (pmPos ?? 0) };
}
const vkey = (v) => (v === "Polymarket" ? "pm" : v === "Hyperliquid" ? "hl" : "e");
const dayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const liveSeries = (v) => LC.filter((p) => p[vkey(v)] != null).map((p) => ({ t: p.t, e: p[vkey(v)] }));
export function liveDay(v) { const today = liveSeries(v).filter((p) => p.t >= dayStart()); return today.length >= 2 ? today.at(-1).e - today[0].e : null; }
export const liveStart = (v) => liveSeries(v).find((p) => p.t >= dayStart())?.e ?? 0;
function record() {
  const T = liveTotals(), e = T.hl == null && T.pm == null ? null : (T.hl ?? 0) + (T.pm ?? 0);
  if (e == null) return;
  const last = LC.at(-1); if (last && Date.now() - last.t < 14000) return;
  LC.push({ t: Date.now(), e, hl: T.hl, pm: T.pm }); if (LC.length > 3000) LC.shift();
  try { store()?.setItem(LKEY, JSON.stringify(LC)); } catch { /* storage blocked */ }
}
export function liveTick() {
  if (!X.state.live || LB.busy || Date.now() - LB.at < 20000) return;
  LB.busy = true; LB.at = Date.now();
  (async () => {
    try {
      const st = await api("/api/live/status");
      for (const v of ["hyperliquid", "polymarket"]) {
        if (!st.venues[v].connected) continue;
        try { LB[v === "hyperliquid" ? "hl" : "pm"] = await api("/api/live/balance", { venue: v }); delete LB.err[v]; } catch (e) { LB.err[v] = e.message; }
      }
    } catch { /* the engine is offline: the banner says so */ }
    LB.busy = false; record(); X.rerender();
  })();
}

// -- Backtest defaults, General, accounts and keys (settings.json and the Keychain, shared with the desktop app) ------

export const S2 = { bt: null, gen: null, acc: null, err: "", busy: false };
export async function loadSettings(force = false) {
  if (S2.busy || (S2.bt && !force)) return;
  S2.busy = true;
  try { [S2.bt, S2.gen, S2.acc] = await Promise.all([api("/api/settings/backtest"), api("/api/settings/general"), api("/api/settings/accounts")]); S2.err = ""; }
  catch (e) { S2.err = e.message; }
  S2.busy = false; X.rerender();
}
const bnum = (l, k) => `<label class="f">${l}<input type="text" ${bind("bt_" + k, S2.bt[k])} style="text-align:right"></label>`;
const bsel = (l, k, opts) => `<label class="f">${l}<select data-bind="bt_${k}">${opts.map(([v, n]) => `<option value="${v}" ${String(f("bt_" + k, S2.bt[k])) === String(v) ? "selected" : ""}>${n}</option>`).join("")}</select></label>`;
const TFS2 = ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"];
export function backtestCard(hl) {
  loadSettings();
  if (!S2.bt) return `<section class="card" style="gap:12px"><b class="sec">Backtest defaults</b><span class="cap">${S2.err ? `<span class="down">${X.esc(S2.err)}</span>` : "reading settings.json…"}</span></section>`;
  const dyn = X.state.bt_dynamic_tp ?? S2.bt.dynamic_tp;
  return `<section class="card" style="gap:12px"><b class="sec">Backtest defaults</b><div class="grid g3">${bnum("Initial capital $", "initial_capital")}${bsel("Sizing", "sizing", [["balance", "Balance %"], ["fixed", "Fixed $"], ["risk", "Risk %"]])}${bnum("Position", "position")}${bnum("TP %", "tp")}${bnum("SL %", "sl")}${bnum("Max cash $", "cash")}${bsel("Timeframe", "timeframe", TFS2.map((x) => [x, x]))}${bnum("From (year)", "start_year")}${bnum("To (year)", "end_year")}${bnum("Fees % per side", "fee")}${bnum("Reverse % to close", "dyn_tp_reverse")}<label class="f"><span>&nbsp;</span><label class="ck"><input type="checkbox" ${dyn ? "checked" : ""} data-flip="bt_dynamic_tp">Dynamic TP on by default</label></label>${hl(bnum("Hold (candles, 0 = no limit)", "hold"))}${bnum("Slippage %", "slippage")}${bnum("Warm-up (bars, 0 = off)", "warmup")}</div></section>`;
}
export function generalCard() {
  loadSettings();
  if (!S2.gen) return `<section class="card" style="gap:12px"><b class="sec">General</b><span class="cap">reading settings.json…</span></section>`;
  const sp = f("gen_start_page", S2.gen.start_page);
  return `<section class="card" style="gap:12px"><b class="sec">General</b><div class="grid" style="grid-template-columns:1fr 2fr"><label class="f">Start page<select data-bind="gen_start_page">${S2.gen.start_pages.map((p) => `<option ${p === sp ? "selected" : ""}>${p}</option>`).join("")}</select></label><label class="f">Data folder (empty = the repo's data/candles)<input type="text" ${bind("gen_data_folder", S2.gen.data_folder)} placeholder="/path/to/candles"></label></div><span class="cap">The candle folder is read by the engine on the next run; the desktop app uses the same setting.</span></section>`;
}
const keyRow = (v, label) => { const a = S2.acc?.[v]; return `<label class="f">${label}<span class="row"><input type="password" autocomplete="off" ${bind("key_" + v, "")} placeholder="${a?.keySaved ? "saved in the Keychain; paste a new one to replace it" : "0x… 64 hex characters"}"><button class="btn sm" data-act="key-save-${v}">Save key</button>${a?.keySaved ? `<button class="btn sm" data-act="key-clear-${v}">Remove</button>` : ""}</span></label><span class="cap mono">${a?.keySaved ? "● key saved (never shown again)" : "○ no key: this venue cannot place real orders"}</span>`; };
export const keyRows = { hyperliquid: () => { loadSettings(); return keyRow("hyperliquid", "API wallet private key"); }, polymarket: () => { loadSettings(); return keyRow("polymarket", "Private key"); } };
export function settingsFoot() {
  const dirty = Object.keys(X.state.form).some((k) => /^(bt_|gen_|tr_)/.test(k)) || Object.keys(X.state).some((k) => /^(bt_|trf_)/.test(k));
  return `<span class="cap">${dirty ? "Unsaved changes" : "All changes saved"}</span><span class="sp"></span><button class="btn" data-act="set-reset">Reset to defaults</button><button class="btn" data-act="set-cancel" ${dirty ? "" : "disabled"}>Cancel</button><button class="btn accent" data-act="set-save" ${dirty ? "" : "disabled"}>Save</button>`;
}
function dropDrafts() {
  for (const k of Object.keys(X.state.form)) if (/^(bt_|gen_|tr_)/.test(k)) delete X.state.form[k];
  for (const k of Object.keys(X.state)) if (/^(bt_|trf_)/.test(k)) delete X.state[k];
}
async function setAct(a, render, toast) {
  try {
    if (a === "set-cancel") { dropDrafts(); toast("Changes dropped."); render(); return true; }
    if (a === "set-reset") {
      const { value } = await X.ask({ title: "Reset Backtest defaults?", text: "The Backtest defaults go back to the desktop app's own factory values. Trading defaults, accounts and keys are not touched.", buttons: [{ label: "Cancel", value: null }, { label: "Reset", value: "go", cls: "accent" }] });
      if (!value) return true;
      S2.bt = await api("/api/settings/backtest", { reset: true }); dropDrafts(); toast("Backtest defaults reset."); render(); return true;
    }
    if (a === "set-save") {
      const body = {};
      for (const k of Object.keys(S2.bt)) { const v = X.state.form["bt_" + k] ?? X.state["bt_" + k]; if (v !== undefined && v !== "") body[k] = typeof S2.bt[k] === "number" ? Number(v) : typeof S2.bt[k] === "boolean" ? v : String(v); }
      const gen = {};
      for (const k of ["start_page", "data_folder"]) if (X.state.form["gen_" + k] !== undefined) gen[k] = X.state.form["gen_" + k];
      if (Object.keys(body).length) S2.bt = await api("/api/settings/backtest", body);
      if (Object.keys(gen).length) S2.gen = await api("/api/settings/general", gen);
      if (Object.keys(X.state.form).some((k) => k.startsWith("tr_")) || Object.keys(X.state).some((k) => k.startsWith("trf_"))) { await settingsAct("set-trading", () => {}, () => {}); }
      dropDrafts(); toast("Settings saved."); render(); return true;
    }
  } catch (e) { toast(e.message, true); render(); }
  return true;
}
async function keyAct(a, render, toast) {
  try {
    const [kind, , v] = [a.split("-")[0], 0, a.slice(a.lastIndexOf("-") + 1)];
    if (a.startsWith("key-save-")) {
      const key = String(X.state.form["key_" + v] ?? "").trim();
      if (!key) { toast("Paste the private key first.", true); return true; }
      S2.acc = await api("/api/live/key", { venue: v, key }); delete X.state.form["key_" + v]; toast("Key saved in the Keychain."); render(); return true;
    }
    if (a.startsWith("key-clear-")) {
      const { value } = await X.ask({ title: "Remove this key?", text: "The key is deleted from the Keychain. Real orders on this venue stop until a new one is saved.", buttons: [{ label: "Cancel", value: null }, { label: "Remove", value: "go", cls: "accent" }] });
      if (!value) return true;
      S2.acc = await api("/api/live/key", { venue: v, clear: true }); toast("Key removed."); render(); return true;
    }
    if (a.startsWith("acct-save-")) {
      const address = String(X.state.form[v === "polymarket" ? "pmAddr" : "hlAddr"] ?? S2.acc?.[v]?.address ?? "").trim();
      S2.acc = await api("/api/live/account", { venue: v, address, ...(v === "hyperliquid" ? { testnet: (X.state.form.hlNet ?? (S2.acc?.hyperliquid.testnet ? "Testnet" : "Mainnet")) === "Testnet" } : {}) });
      toast("Account saved (shared with the desktop app)."); render(); return true;
    }
    void kind;
  } catch (e) { toast(e.message, true); render(); }
  return true;
}

// -- The armed strategy: its rule read on the live bar, and Auto-bet / Auto-trade (PAPER only) ----------------

import { events } from "./feeds.js";
import { placePM, placeHL, P, dayPnl, working, save, setDelay } from "./paper.js";

// The stake of a Polymarket bet, manual or automatic: a fixed amount, or a percent of the capital (paper: the paper
// equity; real: the account's free cash). The backtest has its own "Stake % of equity" (pmStake).
export function pmStake() {
  const v = Number(f("pmLiveStake", 20)) || 0;
  if (!String(f("pmStakeMode", "$")).startsWith("%")) return v;
  const base = X.state.live ? LB.pm?.free : working(X.feed, "Polymarket");
  return base > 0 ? Math.floor(base * v) / 100 : 0;
}
export function stakeBox(style) {
  const pct = String(f("pmStakeMode", "$")).startsWith("%"), amount = pmStake();
  return `<input type="text" ${bind("pmLiveStake", pct ? 1.5 : 20)} style="${style}"><select data-bind="pmStakeMode" title="Stake as a fixed amount ($) or as a percent of the capital (%)" style="width:50px;padding:2px 4px"><option ${pct ? "" : "selected"}>$</option><option ${pct ? "selected" : ""}>%</option></select>${pct ? `<span class="cap mono" title="the stake this percent gives now">= $${amount.toFixed(2)}</span>` : ""}`;
}

export const AU = { res: null, sig: "", at: 0, busy: false, prev: {}, fired: {}, warned: false };
// Max stake and Daily loss limit from the Trading defaults, applied to every paper order.
export const limits = () => { loadTrading(); return { maxStake: Number(T.data?.max_stake) || 0, daily: Number(T.data?.daily_loss_limit) || 0 }; };
export function paperGuard(venue, stake) {
  const L = limits();
  if (L.daily > 0 && dayPnl(X.feed) <= -L.daily) return { error: `Daily loss limit reached (-$${L.daily}): no new paper orders today. Change it in Settings.` };
  return { stake: venue === "Polymarket" && L.maxStake > 0 ? Math.min(stake, L.maxStake) : stake };
}
// The Live screen's own choice of strategy, per venue, kept across reloads. The Builder and the Backtest have another
// (`state.strat`): opening or trying a strategy there must not change what is armed here.
const PICK_KEY = "bi-trading-sandbox-live-strategy-v1";
let picks = {}; try { picks = JSON.parse(localStorage.getItem(PICK_KEY) || "{}"); } catch { picks = {}; }
const defaults = {};                          // what is armed until a choice is made; not stored
const savedName = (s) => s._orig?.name ?? s.name;      // a rename typed in the Builder counts once it is saved
export function setLiveStrategy(name, venue) { picks[venue] = name; try { localStorage.setItem(PICK_KEY, JSON.stringify(picks)); } catch { /* storage blocked */ } }
export function renameLiveStrategy(old, name, venue) { if (picks[venue] === old) setLiveStrategy(name, venue); if (defaults[venue] === old) defaults[venue] = name; }
export function liveStrategy() {
  const venue = X.V(), mine = X.strategies.filter((s) => s.venue === venue), want = picks[venue] ?? defaults[venue];
  // a chosen strategy that is gone arms nothing: never another one in its place
  if (want != null) return mine.find((s) => savedName(s) === want) ?? null;
  const saved = mine.filter((s) => s.saved), first = saved.find((s) => s.name === "Greg") ?? saved[0];
  if (first) defaults[venue] = savedName(first);
  return first ?? null;
}
const armed = () => { const s = liveStrategy(); return s && ((s.entry ?? "").trim() || (s.short_entry ?? "").trim()) ? s : null; };
function ruleBody(s) {
  const pm = X.isPM();
  const body = { venue: pm ? "Polymarket" : "Hyperliquid", timeframe: s.tf || "1m", entry: s.entry ?? "", short_entry: pm ? (s.short_entry ?? "") : "", model: s.model ?? "" };
  if (!pm) return body;
  const d = X.pmData(); if (!d.live) return null;
  const secs = Math.max(0, Math.round((d.endMs - Date.now()) / 1000)), minute = Math.floor((Date.now() - d.startMs) / 60000);
  if (d.up.ask == null || d.down.ask == null) return null;
  // Every second reads the candle in formation (open, high, low, close and volume so far). The first second of a
  // minute reads the one that has just closed, so each candle is also read at its close.
  const second = X.state.readMode !== "Closed candle", forming = second && (Date.now() - d.startMs) % 60000 >= 1500;
  return { ...body, forming, up_price: d.up.ask, down_price: d.down.ask, minute: Math.min(4, Math.max(1, minute)), seconds_left: secs, windowStart: d.startMs, _slug: d.slug, _early: minute < 1 };
}
// -- the fair price, live: P(UP) as the rules read it (`fair`) ----------------------------------------------
export const FAIR = { slug: "", value: null, busy: false };
function fairTick() {
  if (FAIR.busy || X.state.venue === "Hyperliquid") return;
  const d = X.pmData(); if (!d.live) { FAIR.value = null; return; }
  if (FAIR.slug !== d.slug) Object.assign(FAIR, { slug: d.slug, value: null });
  const elapsed = (Date.now() - d.startMs) / 1000; if (elapsed < 0 || elapsed >= 300) { FAIR.value = null; return; }
  FAIR.busy = true;
  // fair reads Bitcoin only, so a side with nothing on offer must not blank it: no rule is sent, the 0s are unread.
  api("/api/rule/now", { venue: "Polymarket", up_price: d.up.ask ?? 0, down_price: d.down.ask ?? 0, minute: Math.min(4, Math.max(1, Math.floor(elapsed / 60))), seconds_left: Math.max(0, Math.round(300 - elapsed)), windowStart: d.startMs, forming: true })
    .then((r) => { if (FAIR.slug === d.slug) FAIR.value = r.fair ?? null; })
    .catch(() => { FAIR.value = null; })       // a dash, never a number that has stopped moving
    .finally(() => { FAIR.busy = false; X.rerender(); });
}
export const autoStrategy = () => (X.state.autobet && X.state.venue !== "Both" ? armed()?.name ?? null : null);
// Runs on every screen, not only on Live: a strategy left armed keeps betting while another page is open.
export function autoTick() {
  fairTick();
  if (X.state.venue === "Both") return;
  const s = armed(); if (!s) { AU.res = null; return; }
  if (AU.busy || Date.now() - AU.at < (X.state.readMode === "Closed candle" ? 5000 : 900)) return;
  const body = ruleBody(s); if (!body) { AU.res = { err: "waiting for the live market" }; return; }
  const { _slug, _early, ...send } = body; AU.busy = true; AU.at = Date.now();
  api("/api/rule/now", send).then((r) => { AU.res = { ...r, at: Date.now(), strat: s.name, slug: _slug }; if (X.state.autobet && !_early) fire(s, r, _slug); })
    .catch((e) => { AU.res = { err: e.message, at: Date.now() }; })
    .finally(() => { AU.busy = false; X.rerender(); });
}
// An automatic paper order takes as long to arrive as a real one might, then fills against the book as it is then.
export const autoDelay = (rand = Math.random) => 100 + Math.floor(rand() * 301);   // 100 to 400 ms
function later(send) {
  const delay = autoDelay();
  setTimeout(() => { setDelay(delay); try { send(); } finally { setDelay(null); } }, delay);
}
// What the armed Polymarket rule says on the window now open: the side it asks for, and why no bet would follow.
export function pmSignal() {
  const s = armed(), r = AU.res, d = X.pmData();
  if (!s || !r || r.err || !d.live || r.slug !== d.slug || r.strat !== s.name) return { side: null, wait: "", strategy: s?.name ?? "" };
  const side = r.entry?.truth ? "UP" : r.short_entry?.truth ? "DOWN" : null;
  const bet = AU.fired[d.slug] || [...P.positions, ...P.history].some((x) => x.slug === d.slug && x.strat === s.name);
  const wait = !side ? "" : bet ? "already bet on this market" : Date.now() - d.startMs < 60000 ? "first minute: no bet yet" : "";
  return { side, wait, strategy: s.name };
}
function tag(origin) { const e = events[0]; if (e) e.origin = origin; }
function fire(s, r, slug) {
  if (X.state.live) { if (!AU.warned) { AU.warned = true; X.toast("Auto-bet / Auto-trade place paper orders only: switch to PAPER to run them. Nothing was sent.", true); } return; }
  const f = X.state.form, feed = X.feed, pm = X.isPM();
  if (pm) {
    const key = `${slug}`; if (AU.fired[key]) return;
    if ([...P.positions, ...P.history].some((x) => x.slug === slug && x.strat === s.name)) return;   // already bet on this market, before a reload
    const side = r.entry?.truth ? "UP" : r.short_entry?.truth ? "DOWN" : null; if (!side) return;
    const g = paperGuard("Polymarket", pmStake()); if (g.error) { X.toast(g.error, true); AU.fired[key] = 1; return; }
    AU.fired[key] = 1;
    later(() => {
      if (!X.state.autobet || X.state.live || X.pmData().slug !== slug) { X.logEvent("warn", "Polymarket", s.name, "REJECT", `Auto-bet ${side}: Auto-bet was switched off or the market changed before the fill`); return; }
      const res = placePM(feed, side, g.stake);
      if (res.ok) { res.pos.strat = s.name; save(); tag(s.name); X.toast(`Auto-bet: ${side} $${g.stake} (${s.name}).`); } else X.logEvent("warn", "Polymarket", s.name, "REJECT", `Auto-bet ${side}: ${res.error}`);
    });
    return;
  }
  for (const [side, res] of [["Long", r.entry], ["Short", r.short_entry]]) {
    const was = AU.prev[side]; AU.prev[side] = !!res?.truth;
    if (!res?.truth || was) continue;                                    // act on the rule turning true, not on every poll while it stays true
    if (P.positions.some((p) => p.venue === "Hyperliquid" && p.coin === feed.hl.coin)) continue;
    const g = paperGuard("Hyperliquid", Number(f.hlSize ?? 100)); if (g.error) { X.toast(g.error, true); continue; }
    const order = { coin: feed.hl.coin, side, margin: g.stake, lev: Number(f.hlLev ?? 5), tp: Number(f.hlTp ?? 5) || 0, sl: Number(f.hlSl ?? 3) || 0, trail: Number(f.hlTrail) || 0 };
    later(() => {
      if (!X.state.autobet || X.state.live || P.positions.some((p) => p.venue === "Hyperliquid" && p.coin === order.coin)) return;
      const out = placeHL(feed, order);
      if (out.ok) { tag(s.name); X.toast(`Auto-trade: ${side} ${order.coin} (${s.name}).`); } else X.logEvent("warn", "Hyperliquid", s.name, "REJECT", `Auto-trade ${side}: ${out.error}`);
    });
  }
}
// The footer's word: is the armed strategy's rule true on the newest bar?
export function ruleChip() {
  const s = armed(); if (!s) return `<span class="cap">rule: none</span>`;
  const r = AU.res, w = (t) => (t == null ? `<b class="muted">…</b>` : t ? `<b class="up">TRUE</b>` : `<b class="down">FALSE</b>`);
  if (!r) return X.isPM() ? "" : `<span class="cap">rule: checking…</span>`;
  if (r.err) return `<span class="cap" title="${X.esc(r.err)}">rule: <span class="down">${X.esc(r.err.slice(0, 40))}</span></span>`;
  if (X.isPM()) {
    const { side, wait } = pmSignal();
    return side && !wait ? `<span class="cap">signal: <b class="${side === "UP" ? "up" : "down"}">BET ${side}</b></span>` : "";
  }
  return `<span class="cap" title="read by the engine on the ${r.read === "forming" ? "candle in formation" : r.read === "closed" ? "last closed candle" : "newest bar"}${r.note ? " · " + X.esc(r.note) : ""}">rule now: ${s.entry?.trim() ? w(r.entry?.truth) : ""}${s.short_entry?.trim() ? ` short ${w(r.short_entry?.truth)}` : ""}</span>`;
}
