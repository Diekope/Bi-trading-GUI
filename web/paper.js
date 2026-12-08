// Paper trading against the live books. Nothing here ever talks to a venue's trading API.
import { logEvent, fetchResolved, fetchTarget, defaultEnv, emit } from "./feeds.js";
import { push } from "./persist.js";

const KEY = "bi-trading-sandbox-paper-v1";
export const FEE = 0.0006; // 0.06 %, the Backtest default fee. Applied per side on Hyperliquid; Polymarket bets carry none.
// Never more than this at work in one paper account: stakes are sized on min(equity, cap) and the rest is set aside.
export const EQUITY_CAP = 10000;
const fresh = () => ({ cash: { Polymarket: 1000, Hyperliquid: 10000 }, start: { Polymarket: 1000, Hyperliquid: 10000 }, positions: [], history: [], curve: [], seq: 1 });
const store = () => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };
function load() { try { const j = JSON.parse(store()?.getItem(KEY) || "null"); if (j && j.cash && Array.isArray(j.positions)) return j; } catch { /* corrupt: start over */ } return fresh(); }
export const P = load();
for (const p of P.positions) delete p.settling;
let lastDelay = null;   // the fill delay the order just waited, logged as its latency
export const setDelay = (ms) => { lastDelay = ms; };
export const save = () => { P._ts = Date.now(); try { store()?.setItem(KEY, JSON.stringify(P)); } catch { /* storage blocked */ } push("paper", () => P); };
// Take the copy the server holds when it is newer than this browser's (another browser, or storage that was cleared).
export function adopt(saved) { for (const k of Object.keys(P)) delete P[k]; Object.assign(P, saved); for (const p of P.positions) delete p.settling; try { store()?.setItem(KEY, JSON.stringify(P)); } catch { /* storage blocked */ } }
// Erase a paper trade as if it never happened (a phantom fill must not bias the figures): an open position gives its
// money back; a closed one leaves the history and the cash goes back to what it was before the trade.
export function discardPosition(id) {
  const pos = P.positions.find((p) => p.id === id);
  if (!pos) return { ok: false, error: "Position not found." };
  P.positions = P.positions.filter((p) => p.id !== id);
  P.cash[pos.venue] += pos.kind === "bet" ? pos.stake : pos.margin + (pos.fee || 0);
  save(); logEvent("info", pos.venue, "Manual", "DISCARD", `PAPER ${pos.market || pos.coin} ${pos.side} discarded (no PnL kept)`);
  return { ok: true };
}
export function discardClosed(id) {
  const h = P.history.find((x) => x.id === id);
  if (!h) return { ok: false, error: "Trade not found." };
  P.history = P.history.filter((x) => x.id !== id);
  P.cash[h.venue] -= h.pnl;
  save(); logEvent("info", h.venue, "Manual", "DISCARD", `PAPER ${h.market || h.coin} ${h.side} erased from the history (${h.pnl >= 0 ? "+" : "-"}$${Math.abs(h.pnl).toFixed(2)} taken out)`);
  return { ok: true };
}
export function resetPaper() { Object.assign(P, fresh()); save(); logEvent("info", "System", "Manual", "PAPER", "Paper account reset"); }

// -- marks ------------------------------------------------------------------------

const tokenBook = (feed, token) => feed.pm.books[token];
const outcomeOf = (feed, pos) => feed.pm.market?.slug === pos.slug ? feed.pm.market.outcomes.find((o) => o.token === pos.token) : null;
export function markOf(feed, pos) {
  if (pos.kind === "bet") {
    const book = tokenBook(feed, pos.token);
    let b = book?.bids[0]?.price;
    const a = book?.asks[0]?.price;
    if (b != null && a != null && b > a) b = a;   // a crossed book has a stale level (often a 50c bid left from the market's start): never value above the ask
    return b ?? outcomeOf(feed, pos)?.price ?? pos.entry;
  }
  const S = feed.hl, book = S.book?.coin === pos.coin ? S.book : null;
  const px = pos.side === "Long" ? book?.bids[0]?.px : book?.asks[0]?.px;
  return px ?? S.mids[pos.coin] ?? pos.entry;
}
export function pnlOf(feed, pos) {
  const mark = markOf(feed, pos);
  if (pos.kind === "bet") return pos.shares * mark - pos.stake;
  return (mark - pos.entry) * pos.qty * (pos.side === "Long" ? 1 : -1);
}
const valueOf = (feed, pos) => (pos.kind === "bet" ? pos.shares * markOf(feed, pos) : pos.margin + pnlOf(feed, pos));
export const equity = (feed, venue) => {
  const vs = venue ? [venue] : ["Polymarket", "Hyperliquid"];
  return vs.reduce((a, v) => a + P.cash[v] + P.positions.filter((p) => p.venue === v).reduce((s, p) => s + valueOf(feed, p), 0), 0);
};
// The equity at work (each venue capped) and what is set aside above the cap.
export const working = (feed, venue) => (venue ? [venue] : ["Polymarket", "Hyperliquid"]).reduce((a, v) => a + Math.min(equity(feed, v), EQUITY_CAP), 0);
export const banked = (feed, venue) => equity(feed, venue) - working(feed, venue);

// The same figure as engine.stats.daily_sharpe: daily profit over the money at work that morning, every UTC day from
// the first trade to `now` (0 on a quiet day), annualised by sqrt(365). null under 7 days.
export const MIN_SHARPE_DAYS = 7;
export function sharpeOf(trades, capital, cap = EQUITY_CAP, now = Date.now()) {
  if (!trades.length || !(capital > 0)) return { value: null, days: 0 };
  const day = (t) => Math.floor(t / 86400000), first = Math.min(...trades.map((t) => day(t.closedAt))), days = day(now) - first + 1;
  if (days < MIN_SHARPE_DAYS) return { value: null, days };
  const daily = new Array(days).fill(0);
  for (const t of trades) daily[Math.min(days - 1, day(t.closedAt) - first)] += t.pnl;
  let book = capital;
  const r = daily.map((pnl) => { const base = Math.min(book, cap); book += pnl; return base > 0 ? pnl / base : 0; });
  const mean = r.reduce((a, x) => a + x, 0) / days, sd = Math.sqrt(r.reduce((a, x) => a + (x - mean) ** 2, 0) / (days - 1));
  return { value: sd > 1e-12 ? (mean / sd) * Math.sqrt(365) : null, days };
}

export const startEquity = (venue) => (venue ? P.start[venue] : P.start.Polymarket + P.start.Hyperliquid);
export function dayPnl(feed, venue) {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const realized = P.history.filter((h) => (!venue || h.venue === venue) && h.closedAt >= d.getTime()).reduce((a, h) => a + h.pnl, 0);
  const open = P.positions.filter((p) => !venue || p.venue === venue).reduce((a, p) => a + pnlOf(feed, p), 0);
  return realized + open;
}

// -- fills ------------------------------------------------------------------------

// Average price paying `usd` of notional through book levels [{px, sz}] (sz in base units).
export function walkUsd(levels, usd) {
  let left = usd, qty = 0;
  for (const l of levels) { const take = Math.min(left, l.px * l.sz); qty += take / l.px; left -= take; if (left <= 1e-9) break; }
  return left > 1e-6 ? null : usd / qty;
}
const walkShares = (asks, stake) => { let left = stake, shares = 0; for (const a of asks) { const take = Math.min(left, a.price * a.size); shares += take / a.price; left -= take; if (left <= 1e-9) break; } return left > 1e-6 ? null : shares; };

export function placePM(feed, side, stake, now = Date.now()) {
  const S = feed.pm, m = S.market;
  if (!m || S.status !== "live") return { ok: false, error: "Polymarket feed is not live, so there is no price to fill against." };
  if (!(stake > 0)) return { ok: false, error: "Enter a stake above 0." };
  if (stake > P.cash.Polymarket) return { ok: false, error: `Stake exceeds the paper cash ($${P.cash.Polymarket.toFixed(2)}).` };
  if (!m.acceptingOrders || now >= m.endMs - 3000) return { ok: false, error: "This market is closed to orders; wait for the next window." };
  const o = m.outcomes.find((x) => x.name.toLowerCase() === side.toLowerCase()) ?? m.outcomes[side === "UP" ? 0 : 1];
  const asks = tokenBook(feed, o.token)?.asks ?? [];
  const top = tokenBook(feed, o.token), bid0 = top?.bids[0]?.price, ask0 = asks[0]?.price;
  if (bid0 != null && ask0 != null && ask0 < bid0 - 1e-9) return { ok: false, error: `The order book looks stale (best ask ${(ask0 * 100).toFixed(1)}c is below best bid ${(bid0 * 100).toFixed(1)}c): not filled. It refreshes on the next update.` };
  let shares = asks.length ? walkShares(asks, stake) : o.price > 0 ? stake / o.price : null;
  if (!shares) return { ok: false, error: "Not enough depth on the ask side for that stake." };
  // A fill far below the market's own price is a phantom (a level of the local book that no longer exists), not a bargain.
  const fillAt = stake / shares;
  if (o.price > 0.05 && fillAt < o.price * 0.5) return { ok: false, error: `Fill at ${(fillAt * 100).toFixed(1)}c against a market price of ${(o.price * 100).toFixed(1)}c: the book looks stale, not filled.` };
  const pos = { id: P.seq++, venue: "Polymarket", kind: "bet", market: "BTC 5m", slug: m.slug, side, token: o.token, shares, entry: stake / shares, stake, endMs: m.endMs, target: S.target, openedAt: now };
  P.cash.Polymarket -= stake; P.positions.push(pos); save();
  logEvent("info", "Polymarket", "Manual", "ORDER", `PAPER ${side} $${stake} @ ${(pos.entry * 100).toFixed(1)}¢ (${shares.toFixed(2)} sh)`, now, lastDelay);
  return { ok: true, pos };
}

// `margin` is the cash put up; the position (notional) is margin x leverage.
export function placeHL(feed, { coin, side, margin: stakeIn, lev, tp = 0, sl = 0, trail = 0 }, now = Date.now()) {
  const S = feed.hl;
  if (S.status !== "live") return { ok: false, error: "Hyperliquid feed is not live, so there is no price to fill against." };
  if (!(stakeIn > 0) || !(lev >= 1 && lev <= 50)) return { ok: false, error: "Margin must be above 0 and leverage between 1 and 50." };
  const size = stakeIn * lev;
  const book = S.book?.coin === coin ? S.book : null, long = side === "Long";
  let entry = book ? walkUsd(long ? book.asks : book.bids, size) : null;
  entry ??= S.mids[coin] ?? null;
  if (!entry) return { ok: false, error: `No price for ${coin} yet.` };
  const fee = size * FEE, margin = stakeIn;
  if (margin + fee > P.cash.Hyperliquid) return { ok: false, error: `Margin $${(margin + fee).toFixed(2)} exceeds the paper cash ($${P.cash.Hyperliquid.toFixed(2)}).` };
  const pos = { id: P.seq++, venue: "Hyperliquid", kind: "perp", market: coin, coin, side, size, lev, entry, qty: size / entry, margin, tp, sl, trail: trail > 0 && tp > 0 ? trail : 0, fee, openedAt: now };
  P.cash.Hyperliquid -= margin + fee; P.positions.push(pos); save();
  logEvent("info", "Hyperliquid", "Manual", "ORDER", `PAPER ${side} ${coin} $${size} x${lev} @ ${entry}`, now, lastDelay);
  return { ok: true, pos };
}

// A limit order rests until the book reaches its price, then fills like a market order against the book as it is.
export function placeLimitHL(feed, spec, limit, now = Date.now()) {
  if (!(limit > 0)) return { ok: false, error: "Enter a limit price above 0." };
  if (!(spec.margin > 0) || !(spec.lev >= 1 && spec.lev <= 50)) return { ok: false, error: "Margin must be above 0 and leverage between 1 and 50." };
  const px = feed.hl.mids[spec.coin];
  if (px && (spec.side === "Long" ? limit >= px : limit <= px)) return { ok: false, error: `The limit ${limit} is already reached (price ${px}): use a market order, or a ${spec.side === "Long" ? "lower" : "higher"} limit.` };
  P.pending ??= [];
  const o = { id: P.seq++, venue: "Hyperliquid", ...spec, limit, createdAt: now };
  P.pending.push(o); save();
  logEvent("info", "Hyperliquid", "Manual", "ORDER", `PAPER limit ${spec.side} ${spec.coin} $${spec.margin * spec.lev} @ ${limit} resting`, now, lastDelay);
  return { ok: true, pending: o };
}
export function cancelLimit(id, now = Date.now()) {
  const o = (P.pending ??= []).find((x) => x.id === id); if (!o) return false;
  P.pending = P.pending.filter((x) => x.id !== id); save();
  logEvent("info", "Hyperliquid", "Manual", "CANCEL", `PAPER limit ${o.side} ${o.coin} @ ${o.limit} cancelled`, now);
  return true;
}
function checkLimits(feed, now) {
  let changed = false;
  for (const o of [...(P.pending ??= [])]) {
    const book = feed.hl.book?.coin === o.coin ? feed.hl.book : null, mid = feed.hl.mids[o.coin];
    const px = o.side === "Long" ? (book?.asks[0]?.px ?? mid) : (book?.bids[0]?.px ?? mid);
    if (px == null || !(o.side === "Long" ? px <= o.limit : px >= o.limit)) continue;
    P.pending = P.pending.filter((x) => x.id !== o.id); changed = true;
    const r = placeHL(feed, o, now);
    if (!r.ok) logEvent("warn", "Hyperliquid", "Manual", "REJECT", `PAPER limit ${o.side} ${o.coin} @ ${o.limit}: ${r.error}`, now);
  }
  return changed;
}

function closeOut(pos, exitPx, pnl, reason, cashBack, now) {
  P.positions = P.positions.filter((p) => p.id !== pos.id);
  P.cash[pos.venue] += cashBack;
  P.history.unshift({ ...pos, exitPx, pnl, reason, closedAt: now });
  if (P.history.length > 500) P.history.pop();
  save();
  logEvent(pnl >= 0 ? "info" : "warn", pos.venue, "Manual", "CLOSE", `PAPER ${pos.market} ${pos.side} closed (${reason}) ${pnl >= 0 ? "+" : "-"}$${Math.abs(pnl).toFixed(2)}`, now);
}

export function closePosition(feed, id, reason = "manual", now = Date.now()) {
  const pos = P.positions.find((p) => p.id === id);
  if (!pos) return { ok: false, error: "Position not found." };
  if (pos.kind === "bet") {
    if (now >= pos.endMs) return { ok: false, error: "The market has ended; it settles on its own." };
    const px = markOf(feed, pos), pnl = pos.shares * px - pos.stake;
    closeOut(pos, px, pnl, reason, pos.shares * px, now); return { ok: true };
  }
  const px = markOf(feed, pos), fee = pos.size * FEE, pnl = pnlOf(feed, pos) - pos.fee - fee;
  closeOut(pos, px, pnl, reason, pos.margin + pnlOf(feed, pos) - fee, now); return { ok: true };
}

// -- the loop ---------------------------------------------------------------------

export async function settleBet(pos, side, estimated, now = Date.now()) {
  if (!P.positions.some((p) => p.id === pos.id)) return;
  const won = pos.side.toLowerCase() === side, payout = won ? pos.shares : 0;
  closeOut(pos, won ? 1 : 0, payout - pos.stake, `resolved ${side.toUpperCase()}${estimated ? " (est. from BTC price)" : ""}`, payout, now);
}

// Bets being settled right now. Kept out of the saved account: a flag saved while a check was in flight survived the reload and blocked every later check.
const SETTLING = new Set();

export function tick(feed, env = defaultEnv()) {
  const now = env.now(); let changed = false;
  for (const pos of [...P.positions]) {
    if (pos.kind === "perp") {
      const pnl = pnlOf(feed, pos), pct = (pnl / pos.size) * 100;
      if (pnl <= -0.9 * pos.margin) { closeOut(pos, markOf(feed, pos), -pos.margin - pos.fee, "liquidated", 0, now); changed = true; }
      else if (pos.sl && pct <= -pos.sl) { closePosition(feed, pos.id, "stop loss", now); changed = true; }
      else if (pos.trail > 0 && (pos.peak != null || (pos.tp && pct >= pos.tp))) {
        // A trailing take profit: once the target is reached it follows the best profit and closes on a pull-back.
        pos.peak = Math.max(pos.peak ?? pct, pct);
        if (pct <= pos.peak - pos.trail) { closePosition(feed, pos.id, "trailing take profit", now); changed = true; }
      }
      else if (pos.tp && pct >= pos.tp) { closePosition(feed, pos.id, "take profit", now); changed = true; }
    } else if (now >= pos.endMs && !SETTLING.has(pos.id)) {
      SETTLING.add(pos.id);
      (async () => {
        const side = await fetchResolved(env, pos.slug);
        if (side) return settleBet(pos, side, false, env.now());
        if (env.now() < pos.endMs + 60000) { SETTLING.delete(pos.id); return; } // give Gamma time to mark it resolved
        // Gamma has not resolved it: settle from Binance, the window's open against the next window's open (its close).
        // The target stored with the bet can be missing (the order came before it loaded, or the page was closed), so it is read again.
        const open = pos.target ?? await fetchTarget(env, pos.endMs - 300000);
        let close = await fetchTarget(env, pos.endMs);
        if (close == null && env.now() < pos.endMs + 120000) close = feed.bn.mids.BTC ?? feed.hl.btcMid ?? feed.hl.mids.BTC ?? null;
        if (open && close) return settleBet(pos, close >= open ? "up" : "down", true, env.now());
        SETTLING.delete(pos.id);
      })().catch(() => {}).finally(() => { SETTLING.delete(pos.id); }).then(() => emit());
    }
  }
  if (checkLimits(feed, now)) changed = true;
  const last = P.curve.at(-1);
  if (!last || now - last.t >= 5000) { P.curve.push({ t: now, e: equity(feed), Polymarket: equity(feed, "Polymarket"), Hyperliquid: equity(feed, "Hyperliquid") }); if (P.curve.length > 3000) P.curve.shift(); changed = true; }
  if (changed) { save(); emit(); }
}
