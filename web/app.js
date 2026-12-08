import { highlight, views, state, attrName, logSelected, undoRule, openTrade, draw, normalize, latency, balances, paintAll, engAct, setSField, setRerender, setToast, setAutoRun, pan, resumeWalk } from "./views.js";
import * as session from "./session.js";
import { strategies } from "./synth.js";
import { mlAct, mbInput, openArch, pickLiveModel } from "./mlview.js";
import { runAct, dlAct, pdAct, pdAuto, bkAct, pmStake, settingsAct, liveAct, liveTick, liveDay, autoTick, autoStrategy, paperGuard, setLiveStrategy, AU } from "./datactl.js";
import { boot, heartbeat, E } from "./engine.js";
import { formulaClick, formulaInput, rulesClick, rulesInput, installDnD } from "./builder.js";
import { mergeLog, feed, events, onChange, startHL, startPM, startBinance, logEvent, restoreLog, clearLog, detectProxy, endpoints, health } from "./feeds.js";
import { push, pull, status as saveStatus, flushOnHide } from "./persist.js";
import { P, adopt, save as savePaper, placePM, placeHL, closePosition, discardPosition, discardClosed, markOf, pnlOf, resetPaper, tick as paperTick, setDelay, placeLimitHL, cancelLimit } from "./paper.js";
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const I = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
// Rail icons (drawn for this app, 24 px stroke) with a short label under each.
const rail = [
  ["home", "Home", I('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h5v-6h4v6h5V9.5"/>')],
  ["portfolio", "Portfolio", I('<path d="M12 3a9 9 0 1 0 9 9h-9z"/><path d="M15 3.4A9 9 0 0 1 20.6 9H15z"/>')],
  ["live", "Live", I('<path d="M5 4v16M12 3v18M19 6v12"/><rect x="3.5" y="8" width="3" height="6" rx=".6"/><rect x="10.5" y="6" width="3" height="9" rx=".6"/><rect x="17.5" y="9" width="3" height="5" rx=".6"/>')],
  ["builder", "Builder", I('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M17.5 14v7M14 17.5h7"/>')],
  ["backtest", "Backtest", I('<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6L3.5 8.5"/><path d="M3.5 3.5v5h5"/><path d="M8 15.5l3-3 2 2 3.5-4"/>')],
  ["ml", "ML", I('<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2.5V6M15 2.5V6M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/>')],
];
const tail = [
  ["logs", "Logs", I('<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 12h7M9 16h7M9 8h2"/>')],
  ["settings", "Settings", I('<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1"/><circle cx="12" cy="12" r="6.5"/>')],
];
const venueOnly = new Set(["builder", "backtest", "ml", "model"]); // strategy work exists per venue, not in "general"
const shown = (k) => state.venue !== "Both" || !venueOnly.has(k);
const keys = () => ["home", "portfolio", "live", "builder", "backtest", "ml", "logs", "settings"].filter(shown);
const titles = { home: "Home", portfolio: "Portfolio", live: "Live", builder: "Strategy builder", backtest: "Backtest engine", ml: "ML strategy builder", model: "Model builder", logs: "Logs", settings: "Settings" };
const ADDR_KEY = "bi-trading-sandbox-hl-address", PM_ADDR_KEY = "bi-trading-sandbox-pm-address";
const liveViews = new Set(["home", "portfolio", "live", "logs"]);
const $ = (s) => document.querySelector(s);
const link = ([k, t, i], key) => `<a href="#${k}" title="${titles[k] || t}" class="${k === key || (k === "ml" && key === "model") ? "on" : ""}">${i}<span class="rl">${t}</span></a>`;
const vs = [["Polymarket", "pm", "pm"], ["Hyperliquid", "hl", "hl"], ["Both", "", "⇄"]];
const curKey = () => { const k = location.hash.slice(1) || "home"; return views[k] ? k : "home"; };

function chrome(key) {
  const v = views[key], L = latency(), cls = (ms) => L.cls(ms), fmt = (ms) => (ms == null ? "—" : ms + "ms");
  document.body.classList.toggle("hub", !!v.hub);
  document.body.classList.toggle("live-mode", !!state.live);
  document.body.dataset.venue = state.venue;
  morph($("#rail"), `<div class="vsw">${vs.map(([n, c, t]) => { const ms = t === "pm" ? L.pm : t === "hl" ? L.hl : null; return `<a class="${c} ${state.venue === n ? "on" : ""}" data-set="venue=${n}" title="${n === "Both" ? "Both venues" : `${n} · ${fmt(ms)} delay`}">${t === "pm" || t === "hl" ? `<i class="vlogo ${t}"></i><span class="vlat ${cls(ms)}">${fmt(ms)}</span>` : t}</a>`; }).join("")}</div><hr>${rail.filter((r) => shown(r[0])).map((r) => link(r, key)).join("")}<span class="sp"></span>${tail.map((r) => link(r, key)).join("")}<hr><a class="pw" title="Quit"><svg viewBox="0 0 24 24"><path d="M12 3v9M6.5 6.5a8 8 0 1 0 11 0"/></svg></a>`);
  const extra = (v.topExtra ? v.topExtra() : "") + openStrip() + saveChip();
  morph($("#topbar"), `<b style="font-size:12px">${titles[key]}</b><span class="vtag ${state.venue === "Polymarket" ? "pm" : state.venue === "Hyperliquid" ? "hl" : ""}">${state.venue === "Both" ? "PM + HL" : state.venue}</span><span style="flex:1"></span>${E.offline ? `<span class="down" title="The engine server does not answer: backtests, ML and orders are unavailable until it is back" style="font-size:11px;font-weight:700;letter-spacing:.08em">ENGINE OFFLINE</span>` : ""}${extra}${feedChips()}${balChips()}<span class="modesw"><button class="paper ${state.live ? "" : "on"}" data-set="live=0">PAPER</button><button class="live ${state.live ? "on" : ""}" data-set="live=1">LIVE</button></span>`);
}
// At start the server's copies of the paper account and the log are reconciled with this browser's, and this browser's
// are sent at once: whatever is on screen is on disk from the first seconds.
async function syncPersisted() {
  saveStatus.onChange = () => schedule();
  flushOnHide();
  const sp = await pull("paper");
  if (sp?.cash && Array.isArray(sp.positions) && (sp._ts || 0) > (P._ts || 0)) { adopt(sp); toast("Paper account restored from the copy on disk."); }
  push("paper", () => P, 0);
  mergeLog(await pull("log")); push("log", () => events, 0);
  render();
}
function saveChip() {
  if (saveStatus.ok === null) return "";
  const t = saveStatus.at ? new Date(saveStatus.at).toTimeString().slice(0, 5) : "";
  return saveStatus.ok ? `<span class="savechip ok" title="The paper account and the log are also kept on disk, last written ${t}">saved ${t}</span>` : `<span class="savechip bad" title="${esc(saveStatus.err || "not written")}: the browser copy is all there is">NOT SAVED</span>`;
}
// Open positions and the armed strategy, on every screen: paper bets run in the background while another page is open.
function openStrip() {
  const live = !!state.live, V1 = state.venue === "Both" ? null : state.venue, auto = autoStrategy();
  const rows = live
    ? (feed.hl.account?.positions || []).filter(() => !V1 || V1 === "Hyperliquid").map((p) => ({ v: "HL", cls: p.size > 0 ? "long" : "short", t: `${p.coin} ${p.size > 0 ? "Long" : "Short"}`, pnl: p.pnl }))
    : P.positions.filter((p) => !V1 || p.venue === V1).map((p) => ({ v: p.venue === "Polymarket" ? "PM" : "HL", cls: (p.side === "UP" || p.side === "Long") ? "long" : "short", t: p.kind === "bet" ? `${p.side} $${p.stake.toFixed(0)}` : `${p.coin} ${p.side}`, pnl: pnlOf(feed, p) }));
  const chip = (r) => `<span class="oschip ${r.cls}"><i>${r.v}</i><b>${r.t}</b><em class="${r.pnl >= 0 ? "up" : "down"}">${r.pnl >= 0 ? "+" : "-"}$${Math.abs(r.pnl).toFixed(2)}</em></span>`;
  if (!rows.length && !auto) return "";
  return `<a href="#portfolio" class="openstrip" title="Open ${live ? "live" : "paper"} positions${auto ? `; ${auto} is armed and keeps betting on every screen` : ""}">${auto ? `<span class="autobadge"><i></i>AUTO<b>${esc(auto)}</b></span>` : ""}${rows.length ? `${rows.slice(0, 3).map(chip).join("")}${rows.length > 3 ? `<span class="osmore">+${rows.length - 3}</span>` : ""}` : `<span class="osnone">no open position</span>`}</a>`;
}
const usd = (n) => `<span class="${n >= 0 ? "up" : "down"}">${n >= 0 ? "+" : "-"}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}</span>`;
const money = (n) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
function balChips() {
  const b = balances(), V1 = state.venue === "Both" ? null : state.venue;
  if (state.live) {
    const d = liveDay(V1);
    return `<a class="bal" href="#portfolio" title="The connected accounts' own balance (keys in the desktop app's Keychain), refreshed every 20 s"><span class="mode live">LIVE</span> <b>${b.live != null ? money(b.live) : "—"}</b>${d != null ? ` ${usd(d)}` : ""}${b.liveNote === "error" ? ` <span class="down">!</span>` : ""}</a>`;
  }
  return `<a class="bal" href="#portfolio" title="Paper account, marked to the live books"><span class="mode paper">PAPER</span> <b>${money(b.paper)}</b> ${usd(b.paperPnl)} <span class="${b.paperPct >= 0 ? "up" : "down"}">${b.paperPct >= 0 ? "+" : ""}${b.paperPct.toFixed(2)}%</span></a>`;
}
// Patch the DOM in place instead of replacing it: hover, focus, scroll and canvases survive a live repaint
// (replacing every node each 400 ms is what made the UP/DOWN tiles blink under the pointer).
function syncAttrs(o, n) {
  const keep = o.tagName === "CANVAS" ? new Set(["width", "height"]) : null; // the painter owns the bitmap size
  for (const at of [...o.attributes]) if (!n.hasAttribute(at.name) && !keep?.has(at.name)) o.removeAttribute(at.name);
  for (const at of n.attributes) if (!keep?.has(at.name) && o.getAttribute(at.name) !== at.value) o.setAttribute(at.name, at.value);
}
function patch(o, n) {
  if (o.nodeType === 3) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; return; }
  syncAttrs(o, n);
  if (o.tagName === "CANVAS") return;
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(o.tagName)) {
    if (o === document.activeElement) return;
    if (o.type === "checkbox" || o.type === "radio") o.checked = n.checked;
    else if (o.tagName === "TEXTAREA") { if (o.value !== n.value) o.value = n.value; }
    else if (o.tagName === "SELECT") { o.innerHTML = n.innerHTML; o.selectedIndex = n.selectedIndex; } // the options change with the venue
    else o.value = n.getAttribute("value") ?? "";
    return;
  }
  const oc = [...o.childNodes], nc = [...n.childNodes], same = (x, y) => x.nodeType === y.nodeType && (x.nodeType === 3 || x.tagName === y.tagName);
  nc.forEach((c, i) => { if (!oc[i]) o.appendChild(c); else if (same(oc[i], c)) patch(oc[i], c); else o.replaceChild(c, oc[i]); });
  for (let i = oc.length - 1; i >= nc.length; i--) o.removeChild(oc[i]);
}
function morph(el, html, full) {
  if (full) { el.innerHTML = html; return; }
  const t = document.createElement(el.tagName); t.innerHTML = html;
  const oc = [...el.childNodes], nc = [...t.childNodes];
  nc.forEach((c, i) => { if (!oc[i]) el.appendChild(c); else if (oc[i].nodeType === c.nodeType && (c.nodeType === 3 || oc[i].tagName === c.tagName)) patch(oc[i], c); else el.replaceChild(c, oc[i]); });
  for (let i = oc.length - 1; i >= nc.length; i--) el.removeChild(oc[i]);
}
let lastKey = "";
function feedChips() {
  const chip = (name, S) => { const h = health(S); return h.ok ? "" : `<a class="bal" href="#logs" title="${h.why || h.label}"><span class="mode paper">${name} ${h.label.toUpperCase()}</span> <span class="muted">demo data</span></a>`; };
  return chip("PM", feed.pm) + chip("HL", feed.hl);
}
let hlHandle = null, pmHandle = null, bnHandle = null;
let prevVenue = null;
function render() {
  const k0 = curKey();
  if (k0 === "logs" && prevVenue !== null && prevVenue !== state.venue && state.venue !== "Both") { prevVenue = state.venue; location.hash = "#home"; return; }
  if (k0 === "logs" && lastKey !== "logs" && state.venue !== "Both") state.venue = "Both";   // the log covers both venues
  prevVenue = state.venue;
  normalize();
  if (!shown(curKey())) { location.hash = "#home"; return; } // a strategy screen while on "general": go home (hashchange re-renders)
  const key = curKey(), v = views[key];
  hlHandle?.setWatch(state.venue === "Polymarket" ? "BTC" : state.coin, state.tf); // Polymarket's chart is BTC (Hyperliquid as the fallback)
  if (state.venue === "Polymarket") bnHandle?.setInterval(state.tf);
  chrome(key);
  const full = key !== lastKey; lastKey = key;
  const main = $("#main");
  main.style.overflow = v.scroll ? "auto" : ""; main.style.alignContent = v.scroll ? "start" : ""; main.style.gridAutoRows = v.scroll ? "auto" : "";
  main.style.gridTemplateColumns = v.grid; main.style.gridTemplateRows = v.rowsPx || v.rows;
  morph(main, v.html(), full);
  const f = $("#footer"); const foot = v.foot ? v.foot() : ""; f.style.display = foot ? "flex" : "none"; morph(f, foot, full);
  requestAnimationFrame(draw);
}
// Live data repaints the screens that show it, but never while the user is typing.
let timer = null;
let lastInput = 0;
const typing = () => false; // inputs are preserved by the in-place patch, so repainting is safe while typing
function schedule() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; const key = curKey(); if (liveViews.has(key) && !typing()) render(); else chrome(key); }, 400);
}
function toast(msg, err = false) { const t = $("#toast"); t.textContent = msg; t.className = err ? "err show" : "show"; clearTimeout(toast.h); toast.h = setTimeout(() => (t.className = ""), 3500); }
function act(a) {
  const f = state.form;
  if (a === "pan-latest") { pan.off = 0; render(); return; }
  if (a.startsWith("eng-") || a.startsWith("run-show-") || a.startsWith("walk-")) { engAct(a, render, toast); return; } // backtests and saves: never an order
  if (a.startsWith("ml-") || a.startsWith("mb-")) { mlAct(a, render, toast); return; } // training, models, the model builder: never an order
  if (a.startsWith("run-")) { runAct(a, render, toast); return; }
  if (a.startsWith("dl-")) { dlAct(a, render, toast); return; }
  if (a === "set-trading" || a.startsWith("set-") || a.startsWith("key-") || a.startsWith("acct-")) { settingsAct(a, render, toast); return; }
  if (a.startsWith("cancel-")) { if (cancelLimit(Number(a.slice(7)))) { toast("Limit order cancelled."); render(); } return; }
  if (a.startsWith("pd-")) { pdAct(a, render, toast); return; }
  if (a === "bk-start" || a === "bk-stop") { bkAct(a, render, toast); return; }
  if (a.startsWith("trade-")) { openTrade(Number(a.slice(6))); return; }
  if (a === "f-undo") { if (undoRule()) render(); return; }
  if (a === "log-copy") { const r = logSelected(); if (r) { const text = `${r.time}  ${r.level}  ${r.source}  ${r.origin}  ${r.event}${r.latency != null ? "  " + r.latency + " ms" : ""}  ${r.message}`; (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => toast("Copied."), () => toast("The browser refused the clipboard.", true)); } return; }
  if (a === "log-live") { const r = logSelected(); if (r) { if (r.source === "Polymarket" || r.source === "Hyperliquid") state.venue = r.source; location.hash = "#live"; render(); } return; }
  if (a === "log-pause") { state.logPaused = !state.logPaused; state.logFrozen = state.logPaused ? [...events] : null; render(); return; }
  if (a === "log-clear") { clearLog(); state.logFrozen = state.logPaused ? [] : null; state.logSel = -1; toast("Logs cleared."); render(); return; }
  if (a === "log-export") {
    const rows = [["time", "level", "source", "origin", "event", "message"], ...(state.logPaused ? state.logFrozen : events).map((e) => [new Date(e.t).toISOString(), e.level, e.source, e.origin, e.event, e.message])];
    const csv = rows.map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a2 = document.createElement("a"); a2.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a2.download = `bi-trading-logs-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.csv`; a2.click(); URL.revokeObjectURL(a2.href);
    return;
  }
  if (a.startsWith("discard-") || a.startsWith("erase-")) { const id = Number(a.slice(a.indexOf("-") + 1)), open = a.startsWith("discard-"); if (!confirm(open ? "Discard this open paper position? The money goes back, no PnL is kept." : "Erase this closed trade from the history? Its PnL is taken out of the account.")) return; const r = open ? discardPosition(id) : discardClosed(id); if (r.ok) { toast(open ? "Position discarded." : "Trade erased."); render(); } else toast(r.error, true); return; }
  if (a === "retag-untagged") { const who = attrName(); let n = 0; for (const h of P.history) if (h.kind === "bet" && h.venue === "Polymarket" && !h.strat && who) { h.strat = who; n++; } savePaper(); toast(`${n} bets now count as ${who}.`); render(); return; }
  if (a === "reset-paper") { resetPaper(); toast("Paper account reset."); return; }
  if (a === "hl-connect") { const addr = (f.hlAddr ?? feed.hl.account?.address ?? "").trim(); hlHandle.setAddress(addr).then((r) => { if (r.ok) { try { localStorage.setItem(ADDR_KEY, addr); } catch { /* storage blocked */ } } toast(r.ok ? "Live balance connected (read-only)." : r.error, !r.ok); render(); }); toast("Checking the address…"); return; }
  if (a === "pm-connect") { const addr = (f.pmAddr ?? feed.pm.account?.address ?? "").trim(); pmHandle.setAddress(addr).then((r) => { if (r.ok) { try { localStorage.setItem(PM_ADDR_KEY, addr); } catch { /* storage blocked */ } } toast(r.ok ? "Polymarket positions value connected (read-only)." : r.error, !r.ok); render(); }); toast("Checking the address…"); return; }
  if (a === "pm-disconnect") { pmHandle.setAddress(""); try { localStorage.removeItem(PM_ADDR_KEY); } catch { /* storage blocked */ } state.form.pmAddr = ""; toast("Polymarket wallet disconnected."); render(); return; }
  if (a === "hl-disconnect") { hlHandle.setAddress(""); try { localStorage.removeItem(ADDR_KEY); } catch { /* storage blocked */ } state.form.hlAddr = ""; toast("Live balance disconnected."); render(); return; }
  // LIVE mode: real orders through live_api.py, behind the desktop app's guards (armed, connected, confirmed).
  if (a === "live-close" || (state.live && (a.startsWith("pm-") || a.startsWith("hl-")))) { liveAct(a, render, toast); return; }
  if (state.live && !a.startsWith("close-")) return;
  // Paper orders wait out a round trip, then fill against the book as it is then.
  const closing = a.startsWith("close-") ? P.positions.find((p) => p.id === Number(a.slice(6))) : null;   // a sale waits like a purchase
  const venueMs = a.startsWith("pm-") || closing?.venue === "Polymarket" ? feed.pm.latency : a.startsWith("hl-") || closing?.venue === "Hyperliquid" ? feed.hl.latency : null;
  const delay = state.paperMeasured && venueMs != null ? Math.round(venueMs) : Math.max(0, Number(f.paperDelay ?? 400) || 0);
  if (!state.live && delay > 0 && (a.startsWith("pm-") || a.startsWith("hl-") || closing) && !act.waiting) {
    toast(`${closing ? "Sale" : "Order"} sent: fills in ${delay} ms (${state.paperMeasured && venueMs != null ? "measured latency" : "paper delay, Settings"}).`);
    setTimeout(() => { act.waiting = true; setDelay(delay); try { act(a); } finally { act.waiting = false; } }, delay);
    return;
  }
  let r;
  const gv = a.startsWith("pm-") ? "Polymarket" : a.startsWith("hl-") ? "Hyperliquid" : null;
  const asked = gv ? (gv === "Polymarket" ? pmStake() : Number(f.hlSize ?? 100)) : 0;
  const guard = gv ? paperGuard(gv, asked) : null;
  if (guard?.error) { logEvent("warn", gv, "Manual", "REJECT", guard.error); toast(guard.error, true); return; }
  if (guard && guard.stake !== asked) toast(`Stake cut to the Max stake: $${guard.stake}.`);
  if (a.startsWith("pm-")) { r = placePM(feed, a.slice(3), guard.stake); if (r.ok && attrName()) { r.pos.strat = attrName(); savePaper(); } }
  else if (a.startsWith("hl-")) {
    const spec = { coin: feed.hl.coin, side: a.slice(3), margin: guard.stake, lev: Number(f.hlLev ?? 5), tp: Number(f.hlTp ?? 5) || 0, sl: Number(f.hlSl ?? 3) || 0, trail: Number(f.hlTrail) || 0 };
    const limit = Number(f.hlLimit) || 0;
    r = limit > 0 ? placeLimitHL(feed, spec, limit) : placeHL(feed, spec);
  }
  else if (a.startsWith("close-")) r = closePosition(feed, Number(a.slice(6)));
  if (!r) return;
  if (!r.ok) { logEvent("warn", a.startsWith("pm-") ? "Polymarket" : "Hyperliquid", "Manual", "REJECT", r.error); toast(r.error, true); } else toast(a.startsWith("close-") ? "Position closed." : r.pending ? "Limit order resting: it fills when the book reaches its price." : "Paper order filled.");
  render();
}
document.addEventListener("click", (e) => {
  if (location.hash === "#builder" && (state.mode === "Formula" ? formulaClick(e.target) : state.mode === "Rules" ? rulesClick(e.target) : false)) { render(); return; }
  const x = e.target.closest("[data-act]"); if (x) { act(x.dataset.act); return; }
  const s = e.target.closest("[data-set]"); if (!s) return;
  const [k, ...v] = s.dataset.set.split("="), val = v.join("="); state[k] = val !== "" && !isNaN(val) ? Number(val) : val; render();
});
document.addEventListener("change", (e) => {
  const dd = e.target.dataset;
  if (dd.pickarch !== undefined) { openArch(e.target.value); render(); return; }
  if (dd.pickstr === "liveModel") { pickLiveModel(e.target.value); render(); return; }
  if (mbInput(e.target)) { render(); return; }
  const f = e.target.dataset.flip; if (f) { state[f] = e.target.checked; render(); } const lp = e.target.dataset.livepick; if (lp) { setLiveStrategy(e.target.value, lp); render(); } const k = e.target.dataset.pick; if (k) { state[k] = Number(e.target.value); if (k === "strat") state.userStrat = true; render(); } const ks = e.target.dataset.pickstr; if (ks) { state[ks] = e.target.value; state.logSel = -1; render(); } });
document.addEventListener("scroll", (e) => { const t = e.target; if (t?.classList?.contains("code")) { const hl = t.parentElement?.querySelector(".codehl"); if (hl) { hl.scrollTop = t.scrollTop; hl.scrollLeft = t.scrollLeft; } } }, true);
document.addEventListener("input", (e) => {
  lastInput = Date.now(); const d = e.target.dataset || {};
  if (d.bind) { state.form[d.bind] = e.target.value; if (d.bind === "logQ" || d.bind.startsWith("ml") || d.bind.startsWith("tr_") || d.bind.startsWith("bt_") || d.bind.startsWith("gen_") || d.bind === "wfFolds" || d.bind === "testP") render(); }
  if (mbInput(e.target)) render();
  if (d.sfield) { setSField(d.sfield, e.target.value); const hl = e.target.parentElement?.querySelector(".codehl"); if (hl) hl.innerHTML = highlight(e.target.value); } // the builder edits the selected strategy; checks re-render when they land
  if (location.hash === "#builder" && (formulaInput(e.target) || rulesInput(e.target))) render();
});
// Always to scale: below the 1280 x 860 the screens were laid out for, the whole app shrinks evenly
// instead of cutting cards off; above it, the layout just grows.
const BASE_W = 1280, BASE_H = 860;
function fitScale() {
  const z = Math.min(1, innerWidth / BASE_W, innerHeight / BASE_H), b = document.body.style;
  b.zoom = z; b.boxSizing = "border-box"; b.width = `${innerWidth / z}px`; b.height = `${innerHeight / z}px`;
}
fitScale();
addEventListener("hashchange", render); addEventListener("resize", () => { fitScale(); draw(); });
addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z" && location.hash === "#builder" && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) && ["Formula", "Rules"].includes(state.mode)) { e.preventDefault(); if (undoRule()) render(); return; }
  if ((e.metaKey || e.ctrlKey) && /^[1-8]$/.test(e.key)) { e.preventDefault(); const k = keys()[e.key - 1]; if (k) location.hash = k; }
  if (e.altKey && ["1", "2", "3"].includes(e.key)) { state.venue = ["Polymarket", "Hyperliquid", "Both"][e.key - 1]; render(); }
});
onChange(schedule);
// A reload carries on where the page was (see session.js). Nothing is written back until the strategies have loaded,
// or the empty list of the first instant would replace the one that was selected.
const page = { state, E, strategies, AU };
const { saved: lastSession, sameTab } = session.load();
session.restore(lastSession, page, sameTab);
let sessionReady = false;
const keepSession = () => { if (sessionReady) session.store(page); };
addEventListener("pagehide", keepSession);
setInterval(keepSession, 1000);
(function frame() { paintAll(); requestAnimationFrame(frame); })();
(async () => {
  const proxied = await detectProxy();
  logEvent("info", "System", "—", "FEED", proxied ? "Using the local relay (serve.py) for REST and the Polymarket socket" : "Calling the venues directly from the browser (run web/serve.py if Polymarket stays on demo data)");
  syncPersisted();
  hlHandle = startHL(); pmHandle = startPM(); bnHandle = startBinance(); if (state.venue === "Polymarket") bnHandle.setInterval(state.tf);
  try { const saved = localStorage.getItem(ADDR_KEY); if (saved) hlHandle.setAddress(saved); const p = localStorage.getItem(PM_ADDR_KEY); if (p) pmHandle.setAddress(p); } catch { /* storage blocked */ }
  render();
})();
setTimeout(pdAuto, 3000); setInterval(pdAuto, 600000);
setInterval(() => { paperTick(feed); liveTick(); autoTick(); schedule(); }, 1000);
render();
setRerender(render);
setToast(toast);
installDnD(render);
setAutoRun(() => engAct("eng-run", render, (msg, err) => { if (err) toast(msg, err); }));
boot(render).then(() => {
  if (E.offline) return;
  session.restoreStrategies(lastSession, page);
  sessionReady = true;
  render();
  for (const venue of Object.keys(E.play ?? {})) resumeWalk(venue);
});
heartbeat(render, (m, bad) => toast(m, bad));
// Live candles: drag to move through time, scroll to zoom (around the pointer), double-click for the latest.
const plotW = (cv) => cv.getBoundingClientRect().width - 64; // the price axis takes 64 px on the right
document.addEventListener("mousedown", (e) => {
  const cv = e.target.closest?.("canvas.pannable"); if (!cv || e.button !== 0) return;
  e.preventDefault();
  let x0 = e.clientX; const off0 = pan.off, per = plotW(cv) / pan.n, wasOff = pan.off > 0;
  cv.classList.add("grabbing");
  const move = (ev) => { pan.off = off0 + (ev.clientX - x0) / per; requestAnimationFrame(draw); };
  const up = () => { cv.classList.remove("grabbing"); removeEventListener("mousemove", move); removeEventListener("mouseup", up); if ((pan.off > 0) !== wasOff) render(); };
  addEventListener("mousemove", move); addEventListener("mouseup", up);
});
document.addEventListener("wheel", (e) => {
  const cv = e.target.closest?.("canvas.pannable"); if (!cv) return;
  e.preventDefault();
  const wasOff = pan.off > 0;
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { pan.off += e.deltaX / (plotW(cv) / pan.n); }
  else {
    const r = cv.getBoundingClientRect(), fromRight = Math.min(1, Math.max(0, 1 - (e.clientX - r.left) / plotW(cv)));
    const at = pan.off + fromRight * pan.n, n = Math.max(15, Math.min(1000, pan.n * (e.deltaY > 0 ? 1.12 : 1 / 1.12)));
    pan.n = n; pan.off = Math.max(0, at - fromRight * n);
  }
  requestAnimationFrame(draw);
  if ((pan.off > 0) !== wasOff) render();
}, { passive: false });
document.addEventListener("dblclick", (e) => { if (e.target.closest?.("canvas.pannable")) { pan.off = 0; render(); } });
restoreLog(P.history);
