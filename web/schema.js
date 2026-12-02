// The Schema tab: a rule drawn as a few schematic bars against the lines it names, one panel per `or` branch.
// Display only: the engine's own check (POST /api/parse) stays the authority on whether a rule is valid.
// What can be drawn is `price-field  <, <=, >, >=  indicator line` (either side, each optionally shifted);
// every other condition is listed as text under the drawing.
import { toLines, isAssign } from "./rule.js";

// -- parsing the rule language into a tree ----------------------------------------------------

const NUM = /^(\d+\.\d*|\.\d+|\d+)$/, NAME = /^[A-Za-z_]\w*$/, CMP = new Set(["<", "<=", ">", ">=", "==", "!="]);

class Parser {
  constructor(t) { this.t = t; this.i = 0; }
  peek() { return this.t[this.i]; }
  next() { return this.t[this.i++]; }
  eat(x) { if (this.peek() === x) { this.i++; return true; } return false; }
  need(x) { if (!this.eat(x)) throw new Error(`expected ${x}`); }
  expr() { const n = this.or(); if (this.i < this.t.length) throw new Error(`unexpected ${this.peek()}`); return n; }
  or() { let n = this.and(); while (this.eat("or")) n = { t: "bin", op: "or", l: n, r: this.and() }; return n; }
  and() { let n = this.not(); while (this.eat("and")) n = { t: "bin", op: "and", l: n, r: this.not() }; return n; }
  not() { return this.eat("not") ? { t: "un", op: "not", x: this.not() } : this.cmp(); }
  cmp() { let n = this.add(); while (CMP.has(this.peek())) { const op = this.next(); n = { t: "bin", op, l: n, r: this.add() }; } return n; }
  add() { let n = this.mul(); while (this.peek() === "+" || this.peek() === "-") { const op = this.next(); n = { t: "bin", op, l: n, r: this.mul() }; } return n; }
  mul() { let n = this.unary(); while (["*", "/", "%"].includes(this.peek())) { const op = this.next(); n = { t: "bin", op, l: n, r: this.unary() }; } return n; }
  unary() { return this.eat("-") ? { t: "un", op: "-", x: this.unary() } : this.pow(); }
  pow() { const n = this.primary(); return this.eat("^") ? { t: "bin", op: "^", l: n, r: this.unary() } : n; }
  primary() {
    const x = this.next();
    if (x === undefined) throw new Error("the rule ends early");
    if (x === "(") { const n = this.or(); this.need(")"); return n; }
    if (NUM.test(x)) return { t: "num", v: Number(x) };
    if (NAME.test(x) && x !== "and" && x !== "or" && x !== "not") {
      if (!this.eat("(")) return { t: "name", n: x };
      const args = [];
      if (!this.eat(")")) { do args.push(this.or()); while (this.eat(",")); this.need(")"); }
      return { t: "call", f: x, args };
    }
    throw new Error(`unexpected ${x}`);
  }
}

export const unparse = (n) => {
  if (n.t === "num") return String(n.v);
  if (n.t === "name") return n.n;
  if (n.t === "call") return `${n.f}(${n.args.map(unparse).join(", ")})`;
  if (n.t === "un") return n.op === "not" ? `not ${unparse(n.x)}` : `-${unparse(n.x)}`;
  const w = (c) => (c.t === "bin" ? `(${unparse(c)})` : unparse(c));
  return `${w(n.l)} ${n.op} ${w(n.r)}`;
};

const subst = (n, env) => {
  if (n.t === "name") return env[n.n] ?? n;
  if (n.t === "call") return { ...n, args: n.args.map((a) => subst(a, env)) };
  if (n.t === "un") return { ...n, x: subst(n.x, env) };
  if (n.t === "bin") return { ...n, l: subst(n.l, env), r: subst(n.r, env) };
  return n;
};

// The condition with every assigned name replaced by what it was set to; throws on text that is not a rule.
export function condition(text) {
  const env = {};
  let last = null;
  for (const toks of toLines(text)) {
    if (isAssign(toks)) env[toks[0]] = subst(new Parser(toks.slice(2)).expr(), env);
    else last = subst(new Parser(toks).expr(), env);
  }
  return last;
}

const flat = (n, op) => (n.t === "bin" && n.op === op ? [...flat(n.l, op), ...flat(n.r, op)] : [n]);

// -- which conditions can be drawn --------------------------------------------------------------

const PRICE = { open: "open", high: "high", low: "low", close: "close", price: "close" };
// Lines on the price scale. rsi, stoch_k, roc, atr... live on their own scales: those stay text.
const LINES = new Set(["sma", "ema", "highest", "lowest", "bollinger_lower", "bollinger_middle", "bollinger_upper", "donchian_upper", "donchian_lower", "vwap"]);

// Peels `shift(x, n)` layers off a node: the node underneath and how many bars back it was read.
function peel(n) {
  let off = 0;
  while (n.t === "call" && n.f === "shift" && n.args.length === 2 && n.args[1].t === "num") { off += n.args[1].v; n = n.args[0]; }
  return { n, off };
}
const asPrice = (x) => { const p = peel(x); return p.n.t === "name" && PRICE[p.n.n] ? { field: PRICE[p.n.n], off: p.off } : null; };
const asLine = (x) => { const p = peel(x); return p.n.t === "call" && LINES.has(p.n.f) ? { key: unparse(p.n), f: p.n.f, off: p.off } : null; };

function classify(term) {
  if (term.t === "bin" && ["<", "<=", ">", ">="].includes(term.op)) {
    let pr = asPrice(term.l), ln = asLine(term.r), above = term.op.startsWith(">");
    if (!pr || !ln) { pr = asPrice(term.r); ln = asLine(term.l); above = term.op.startsWith("<"); }
    if (pr && ln) return { price: pr, line: ln, above, text: unparse(term) };
  }
  return null;
}

// Why a condition has no picture, in a sentence.
export function why(t) {
  const isNum = (x) => peel(x).n.t === "num";
  if (t.t === "bin" && CMP.has(t.op)) {
    if (asPrice(t.l) && asPrice(t.r)) return "it compares two prices with each other, and the schema only draws a price against a line";
    if (isNum(t.l) || isNum(t.r)) return "it compares an indicator with a plain number (its own scale, not the price scale), so there is no line to draw it against";
    if (["==", "!="].includes(t.op)) return "an equality has no above-or-below picture";
    return "it is not a price against an indicator line (a price, or a sum of prices, on one side and a moving average or band on the other)";
  }
  return "it is not a single comparison (a negation or a calculation), which the schema does not draw";
}

// A rule as scenarios: one per top-level `or` branch, each with its drawable terms and the rest as text.
export function scenarios(text) {
  let cond;
  try { cond = condition(text); } catch (e) { return { error: e.message, scenarios: [] }; }
  if (!cond) return { error: "", scenarios: [] };
  return { error: "", scenarios: flat(cond, "or").map((b) => {
    const drawn = [], chips = [];
    for (const t of flat(b, "and")) { const c = classify(t); if (c) drawn.push(c); else chips.push({ text: unparse(t), why: why(t) }); }
    return { drawn, chips };
  }) };
}

// -- drawing -----------------------------------------------------------------------------------

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const W = 900, H = 400, TOP = 56, BOT = 330, BARS = 11, X0 = 60, X1 = 640;
const rank = (f) => (/upper|highest/.test(f) ? 0 : /lower|lowest/.test(f) ? 2 : 1);
const NEUTRAL = "var(--muted, #8a8d99)", BAND = "#6c7bd9";

// The lines to draw: the ones the rule names, plus the rest of their family (a band is drawn with both of its
// sides and its middle, a Donchian channel with both edges), so the picture shows where the price sits in it.
function lineSet(drawn) {
  const own = new Map(drawn.map((d) => [d.line.key, d.line.f]));
  const all = new Map([...own].map(([k, f]) => [k, { f, own: true }]));
  for (const [k, f] of own) {
    const sib = /^bollinger_(lower|middle|upper)$/.test(f) ? ["bollinger_lower", "bollinger_middle", "bollinger_upper"] : /^donchian_(upper|lower)$/.test(f) ? ["donchian_upper", "donchian_lower"] : [];
    for (const g of sib) { const key = k.replace(f, g); if (!all.has(key)) all.set(key, { f: g, own: false }); }
  }
  return [...all].map(([key, v]) => ({ key, ...v })).sort((x, y) => rank(x.f) - rank(y.f));
}

export function panelSvg(sc, side, title) {
  const lines = lineSet(sc.drawn), n = BARS, step = (X1 - X0) / (n - 1), xOf = (off) => X0 + (n - 1 - off) * step;
  const yBase = (k) => (lines.length === 1 ? (TOP + BOT) / 2 : TOP + 45 + (lines.findIndex((l) => l.key === k) * (BOT - TOP - 90)) / (lines.length - 1));
  const wob = (k, x) => yBase(k) + 8 * Math.sin(x / 110 + lines.findIndex((l) => l.key === k));
  const col = side === "SHORT" ? "var(--down, #ff5c5c)" : "var(--up, #3ddc84)";
  const o = [`<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" class="schema-panel" role="img" aria-label="${esc(title)}"><rect width="${W}" height="${H}" rx="12" fill="var(--well, #14151a)"/>`];
  o.push(`<text x="22" y="34" fill="var(--text, #e8e8ec)" font-size="20" font-weight="600">${esc(title)}</text><rect x="${W - 104}" y="12" width="84" height="28" rx="14" fill="${col}" opacity=".18"/><text x="${W - 62}" y="31" text-anchor="middle" fill="${col}" font-size="14" font-weight="700">${side}</text>`);
  lines.forEach((l) => {
    const pts = []; for (let x = 30; x <= X1 + 30; x += 15) pts.push(`${x},${wob(l.key, x).toFixed(1)}`);
    const c = rank(l.f) === 1 ? NEUTRAL : BAND, dash = /middle|sma|ema|vwap/.test(l.f) ? ' stroke-dasharray="6 5"' : "";
    o.push(`<polyline points="${pts.join(" ")}" fill="none" stroke="${c}" stroke-width="${l.own ? 3.2 : 2}" opacity="${l.own ? 1 : 0.7}"${dash}/>`);
    o.push(`<text x="${X1 + 46}" y="${(wob(l.key, X1 + 30) + 5).toFixed(1)}" fill="${c}" font-size="${l.own ? 15 : 13}" font-weight="${l.own ? 600 : 400}" opacity="${l.own ? 1 : 0.8}">${esc(l.key)}</text>`);
  });
  // The bars the rule speaks of sit where its terms put them; the rest is a plausible path leading up to them.
  const rule = new Map();
  for (const d of sc.drawn) {
    const off = Math.min(d.price.off, n - 2), b = rule.get(off) ?? {};
    b[d.price.field] = wob(d.line.key, xOf(Math.min(d.line.off, n - 2))) + (d.above ? -44 : 44);
    rule.set(off, b);
  }
  const yOfBar = (b) => { const v = Object.values(b); return v.reduce((s, x) => s + x, 0) / v.length; };
  const mid = (TOP + BOT) / 2, known = [...rule.keys()].map((off) => n - 1 - off).sort((x, y) => x - y);   // bar indexes, oldest first
  const path = (off) => {                       // the centre of a bar the rule does not mention
    const idx = n - 1 - off, L = known.filter((k) => k < idx).pop(), R = known.find((k) => k > idx);
    const yAt = (k) => yOfBar(rule.get(n - 1 - k)), wiggle = 14 * Math.sin(idx * 2.3);
    if (L === undefined) return mid + (yAt(R) - mid) * Math.pow(idx / R, 1.5) + wiggle;       // before the first bar of the rule: drifting out from the middle
    if (R === undefined) return yAt(L) + wiggle;
    const f = (idx - L) / (R - L);
    return yAt(L) * (1 - f) + yAt(R) * f + wiggle * 0.5;
  };
  for (let off = n - 1; off >= 0; off--) {
    const x = xOf(off), b = rule.get(off), isRule = !!b;
    let open, close, high, low;
    if (isRule) {
      ({ open, close, high, low } = b);
      if (open == null && close == null) { open = high ?? low; close = open; }
      if (close == null) close = open + 30; if (open == null) open = close - 30;
    } else {
      const c = path(off), dir = Math.sin(off * 2.7) > 0 ? 1 : -1;
      open = c - 11 * dir; close = c + 11 * dir;
    }
    const hi = Math.min(high ?? 1e9, Math.min(open, close) - 13), lo = Math.max(low ?? -1e9, Math.max(open, close) + 13);
    const c = close < open ? "var(--up, #3ddc84)" : "var(--down, #ff5c5c)", op = isRule ? 1 : 0.5;
    if (isRule && off > 0) o.push(`<rect x="${x - step / 2 + 4}" y="${TOP - 6}" width="${step - 8}" height="${BOT - TOP + 20}" rx="6" fill="#f5b942" opacity=".07"/>`);
    o.push(`<line x1="${x}" x2="${x}" y1="${hi.toFixed(1)}" y2="${lo.toFixed(1)}" stroke="${c}" stroke-width="3" opacity="${op}"/><rect x="${x - 15}" y="${Math.min(open, close).toFixed(1)}" width="30" height="${Math.max(6, Math.abs(open - close)).toFixed(1)}" rx="3" fill="${c}" opacity="${op}"/>`);
    if (off === 0) o.push(`<circle cx="${x}" cy="${((open + close) / 2).toFixed(1)}" r="44" fill="none" stroke="#f5b942" stroke-width="3" stroke-dasharray="5 4"/>`);
    if (isRule || off % 2 === 0) o.push(`<text x="${x}" y="${H - 16}" text-anchor="middle" fill="${off === 0 ? "#f5b942" : isRule ? "var(--text, #e8e8ec)" : NEUTRAL}" font-size="${isRule ? 14 : 12}" font-weight="${isRule ? 600 : 400}">${off === 0 ? "signal" : `-${off}`}</text>`);
  }
  o.push("</svg>");
  return o.join("");
}

// Is there anything to draw? True when some case of the entry or short entry rule compares a price with a line.
export const canDraw = (rules) => ["entry", "short_entry"].some((k) => scenarios(rules[k] ?? "").scenarios.some((sc) => sc.drawn.length > 0));

// The tab's content: one big panel per scenario of each rule. What cannot be drawn is said, in the middle, with the reason.
const centred = (html) => `<div style="margin:auto;text-align:center;line-height:1.6;max-width:520px;padding:24px;display:grid;gap:8px">${html}</div>`;
export function schemaHtml(rules, { exit = false } = {}) {
  if (exit) return centred(`<b>Nothing to draw for an exit rule</b><span class="cap">An exit rule reads the open trade (pnl, price, entry, tp, sl, bars), which has no bar-by-bar picture. The schema draws entry rules.</span>`);
  const sources = [["entry", "LONG"], ["short_entry", "SHORT"]].filter(([k]) => (rules[k] ?? "").trim());
  if (!sources.length) return centred(`<span class="cap">Write an entry rule to see it drawn.</span>`);
  const panels = [], reasons = [];
  for (const [k, side] of sources) {
    const r = scenarios(rules[k]);
    if (r.error) { reasons.push(`<b>The ${side === "LONG" ? "buy" : "sell"} rule cannot be read</b><span class="cap">${esc(r.error)}. Fix it in Rules, Formula or Code first.</span>`); continue; }
    r.scenarios.forEach((sc, i) => {
      const title = r.scenarios.length > 1 ? `${side === "LONG" ? "Buy" : "Sell"} case ${i + 1}` : side === "LONG" ? "Buy" : "Sell";
      if (!sc.drawn.length) { reasons.push(`<b>${esc(title)} cannot be drawn</b>${sc.chips.map((c) => `<span class="cap"><code>${esc(c.text)}</code>: ${esc(c.why)}.</span>`).join("")}`); return; }
      panels.push(`<div style="display:flex;flex-direction:column;min-height:0;min-width:0;gap:4px">${panelSvg(sc, side, title)}${sc.chips.length ? `<div class="cap" style="padding:0 2px">not drawn: ${sc.chips.map((c) => `<code title="${esc(c.why)}">${esc(c.text)}</code>`).join(" ")}</div>` : ""}</div>`);
    });
  }
  if (!panels.length) return centred(reasons.join(""));
  const cols = panels.length === 1 ? 1 : 2;
  return `<div class="schema" style="display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));grid-auto-rows:minmax(0,1fr);gap:12px;flex:1;min-height:0;overflow:hidden">${panels.join("")}</div>${reasons.length ? `<div class="well" style="display:grid;gap:4px;text-align:center">${reasons.join("")}</div>` : ""}`;
}
