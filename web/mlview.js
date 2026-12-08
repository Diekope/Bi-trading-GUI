// The ML builder, the Model builder and the model's call on the Polymarket Live screen, on the real engine
// (`ml_api.py`): nothing here is demo data. Helpers and the page's state come from views.js through `initMl`.
import { api } from "./engine.js";

let X = null;                                   // { state, esc, pills, field helpers, rerender, toast, ask, strategies, V, isPM, engAct, ... }
export const initMl = (ctx) => { X = ctx; };

export const M = {
  opts: null, err: "", loading: false,
  job: null,            // { id, state, fraction, text, error, seconds }
  res: null,            // the last trained model's figures
  rule: null,           // the rule's figures with the thresholds now typed
  saved: "",            // the name the trained model was saved under
  hold: null,           // the hold-out answer
  arch: null,           // the Model builder's working copy { name, preset, layers, training }
  check: null, checkSig: "", checking: false,
  live: { model: "", busy: false, at: 0, data: null },
};

const f = (k, d) => (X.state.form[k] === undefined || X.state.form[k] === "" ? d : X.state.form[k]);
const n = (k, d) => { const v = Number(f(k, d)); return Number.isFinite(v) ? v : d; };
const bind = (k, d) => `value="${X.esc(f(k, d))}" data-bind="${k}"`;
const num = (l, k, d, extra = "") => `<label class="f">${l}<input type="text" ${bind(k, d)} style="text-align:right" ${extra}></label>`;
const pick = (l, k, d, opts) => `<label class="f">${l}<select data-bind="${k}">${opts.map((o) => `<option ${f(k, d) === o ? "selected" : ""}>${X.esc(o)}</option>`).join("")}</select></label>`;
const pct = (v, d = 1) => (v == null ? "—" : `${(v * 100).toFixed(d)}%`);
const sgn = (v, d = 2) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const cls = (v) => (v >= 0 ? "up" : "down");
const day = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : "—");
const TFS = ["1m", "3m", "5m", "15m", "30m", "1h"];

export async function loadMl(force = false) {
  if (M.loading || (M.opts && !force)) return;
  M.loading = true;
  try { M.opts = await api("/api/ml/options"); M.err = ""; initArch(); }
  catch (e) { M.err = e.message; }
  M.loading = false;
  X.rerender();
}
const missing = () => (M.opts && !M.opts.backend.sklearn ? "scikit-learn is not installed: run `uv sync --extra ml`" : M.opts && !M.opts.backend.torch ? "torch is not installed, so custom networks cannot train (`uv sync --extra ml`)" : "");
const years = () => M.opts?.years ?? [];

// -- the training request ---------------------------------------------------------

const kindKey = () => X.state.mlKind ?? "gbm";
const customOf = () => (kindKey().startsWith("custom:") ? M.opts.architectures.find((a) => a.name === kindKey().slice(7)) : null);
const chosenFeatures = () => M.opts.features.filter((x) => X.state["mlf_" + x.key] ?? x.default).map((x) => x.key);
const modelName = () => String(f("mlName", "BTC direction")).trim();

function buildConfig() {
  const o = M.opts, custom = customOf(), kind = kindKey();
  let spec;
  if (custom) spec = { name: custom.name, kind: "custom", params: {}, layers: custom.layers, training: custom.training };
  else {
    const def = o.kinds.find((k) => k.key === kind) ?? o.kinds[0], params = {};
    for (const p of def.params) params[p.key] = n(`mlp_${def.key}_${p.key}`, p.default);
    spec = { name: modelName(), kind: def.key, params, layers: [], training: o.defaultTraining };
  }
  return {
    spec, features: chosenFeatures(), custom: {}, target: String(f("mlTarget", "Direction (up / down)")).includes("flat") ? "ternary" : "binary",
    horizon: Math.max(1, Math.round(n("mlHor", 5))), min_move: n("mlMove", 0.1), split: [0.6, 0.2], timeframe: f("mlTf", "5m"),
    auto_tune: !!X.state.mlTune, walk_forward: !!X.state.mlWf, retrain_days: Math.max(1, Math.round(n("mlRetrain", 7))),
    up: n("mlUp", 0.6), down: n("mlDown", 0.4), min_edge: n("mlEdge", 0.05), tp: n("mlTp", 5), sl: n("mlSl", 3),
    hold: Math.max(0, Math.round(n("mlHoldBars", 7))), fee: n("mlFee", 0.06), holdout: Math.min(0.5, Math.max(0, n("mlHold", 15) / 100)),
  };
}
const yearList = () => { const ys = years(), a = Number(f("mlFrom", ys[0])), b = Number(f("mlTo", ys.at(-1))); return ys.filter((y) => y >= a && y <= b); };

async function poll(id) {
  while (M.job?.id === id && M.job.state === "running") {
    try { Object.assign(M.job, await api("/api/ml/train/status", { id })); }
    catch (e) { M.job = { id, state: "failed", error: e.message, fraction: 0, text: "" }; }
    if (M.job.state === "done") { M.res = M.job.result; M.rule = null; M.saved = ""; M.hold = null; X.toast(`Trained "${M.res.name}" in ${M.job.seconds} s.`); }
    X.rerender();
    if (M.job.state === "running") await new Promise((r) => setTimeout(r, 600));
  }
}

const ruleSig = () => JSON.stringify([n("mlUp", 0.6), n("mlDown", 0.4), n("mlTp", 5), n("mlSl", 3), n("mlHoldBars", 7), n("mlEdge", 0.05)]);
let ruleTimer = 0;
function ruleLater() {
  if (!M.res || !M.job?.id || M.job.state !== "done") return;
  const sig = ruleSig();
  if (M.rule?.sig === sig || M.rule?.busy === sig) return;
  clearTimeout(ruleTimer);
  ruleTimer = setTimeout(async () => {
    M.rule = { ...(M.rule || {}), busy: sig };
    try { const r = await api("/api/ml/rule", { id: M.job.id, up: n("mlUp", 0.6), down: n("mlDown", 0.4), tp: n("mlTp", 5), sl: n("mlSl", 3), hold: n("mlHoldBars", 7), minEdge: n("mlEdge", 0.05) }); if (M.rule?.busy === sig) M.rule = { ...r, sig }; }
    catch (e) { if (M.rule?.busy === sig) M.rule = { sig, err: e.message }; }
    X.rerender();
  }, 400);
}
const shownRule = () => (M.rule && !M.rule.err && M.rule.sig === ruleSig() ? M.rule : M.res?.rule);

async function ensureSaved(toast) {
  if (M.saved) return M.saved;
  if (!M.res || !M.job?.id) throw new Error("train a model first");
  const r = await api("/api/ml/save", { id: M.job.id, name: modelName(), up: n("mlUp", 0.6), down: n("mlDown", 0.4), minEdge: n("mlEdge", 0.05), tp: n("mlTp", 5), sl: n("mlSl", 3), hold: n("mlHoldBars", 7) });
  M.saved = r.saved; await loadMl(true); toast(`Saved model "${r.saved}".`);
  return r.saved;
}

export async function mlAct(a, render, toast) {
  const venue = X.V();
  try {
    if (a === "ml-train") {
      if (!M.opts) return;
      const body = { name: modelName(), config: buildConfig(), years: yearList() };
      M.res = null; M.rule = null; M.saved = ""; M.hold = null;
      const r = await api("/api/ml/train", body);
      M.job = { id: r.id, state: "running", fraction: 0, text: "starting", error: "", seconds: 0 };
      render(); poll(r.id); return;
    }
    if (a === "ml-stop") { if (M.job?.id) await api("/api/ml/train/stop", { id: M.job.id }); toast("Stopping at the next step."); return; }
    if (a === "ml-save") { await ensureSaved(toast); render(); return; }
    if (a.startsWith("ml-open-")) {
      const name = a.slice(8), r = await api("/api/ml/model", { name });
      M.list = false; M.res = r.result; M.rule = null; M.saved = name; M.hold = null; M.job = { id: "", state: "opened", fraction: 1, text: "" };
      X.state.form.mlName = name; render(); return;
    }
    if (a === "ml-list") { M.list = !M.list; render(); return; }
    if (a.startsWith("ml-ren-")) {
      const name = a.slice(7);
      const { value, input } = await X.ask({ title: `Rename the model "${name}"`, text: "Its weights and figures stay as they are, and saved strategies that read it follow the new name.", input: name, buttons: [{ label: "Cancel", value: null }, { label: "Rename", value: "ok", cls: "accent" }] });
      if (!value || !String(input ?? "").trim() || String(input).trim() === name) return;
      const r = await api("/api/ml/models/rename", { name, to: String(input).trim() });
      if (M.saved === name) M.saved = r.renamed;
      if (X.state.form.mlOpenPick === name) X.state.form.mlOpenPick = r.renamed;
      await loadMl(true); toast(`Renamed to "${r.renamed}"${r.strategies ? `, ${r.strategies} strateg${r.strategies > 1 ? "ies" : "y"} updated` : ""}.`); render(); return;
    }
    if (a.startsWith("ml-del-")) {
      const name = a.slice(7);
      const { value } = await X.ask({ title: `Delete the model "${name}"?`, text: "Its weights and figures are removed, for the desktop app too. A strategy that uses it can no longer score.", buttons: [{ label: "Cancel", value: null }, { label: "Delete", value: "del", cls: "down" }] });
      if (!value) return;
      await api("/api/ml/models/delete", { name });
      if (M.saved === name) M.saved = "";
      await loadMl(true); toast(`Deleted "${name}".`); return;
    }
    if (a === "ml-holdout") {
      const name = await ensureSaved(toast);
      const { value } = await X.ask({ title: "Score the locked hold-out", text: "The hold-out is read once: the answer is stored with the model and no later call changes it, so it cannot be tuned against.", buttons: [{ label: "Cancel", value: null }, { label: "Score it", value: "go", cls: "accent" }] });
      if (!value) return;
      toast("Scoring the hold-out…");
      M.hold = await api("/api/ml/holdout", { name, years: yearList() }); render(); return;
    }
    if (a === "ml-strat" || a === "ml-bt") {
      if (venue !== "Hyperliquid") { toast("A model strategy is walked on candles: switch to Hyperliquid. On Polymarket the model is used live (Live screen).", true); return; }
      const name = await ensureSaved(toast), r = M.res, up = n("mlUp", 0.6), down = n("mlDown", 0.4);
      const sname = String(f("mlStratName", `${name} strategy`)).trim() || `${name} strategy`;
      const row = { venue, name: sname, tf: r.timeframe, entry: `model_p >= ${up}`, short_entry: `model_p <= ${down}`, exit: "", model: name, saved: true, note: "ML strategy" };
      await api("/api/strategies", { name: sname, timeframe: r.timeframe, venue, entry: row.entry, exit: "", short_entry: row.short_entry, model: name });
      const i = X.strategies.findIndex((s) => s.name === sname && s.venue === venue);
      if (i >= 0) X.strategies[i] = { ...X.strategies[i], ...row }; else X.strategies.push({ pnl: null, ...row });
      X.state.strat = X.strategies.findIndex((s) => s.name === sname && s.venue === venue); X.state.userStrat = true;
      toast(`Saved the strategy "${sname}".`);
      if (a === "ml-bt") {
        const y0 = new Date(r.testStart).getUTCFullYear(), y1 = new Date(r.testEnd || Date.now()).getUTCFullYear();
        X.state.btTf = r.timeframe; Object.assign(X.state.form, { btFrom: String(y0), btTo: String(y1) });
        location.hash = "#backtest"; render(); X.engAct("eng-run", render, toast); return;
      }
      render(); return;
    }
    if (a.startsWith("mb-")) return mbAct(a, render, toast);
  } catch (e) { toast(e.message, true); render(); }
}

// -- ML builder screen ------------------------------------------------------------

const miniBar = (v, m, color = "var(--accent)") => `<span class="t"><i style="width:${Math.max(2, Math.min(100, (Math.abs(v) / (m || 1)) * 100))}%;background:${color}"></i></span>`;
const metricCell = (p, k) => { const v = M.res.metrics?.[p]?.[k]; return v == null ? "—" : k === "accuracy" ? pct(v) : k === "auc" ? v.toFixed(2) : v.toFixed(3); };

// Every saved model, one row each, with the three things to do with it.
function modelsList(o) {
  if (!o.models.length) return `<div class="cap" style="margin:auto;padding:24px">No saved model yet. Train one, then Save model.</div>`;
  const btn = (act, name, label, extra = "") => `<button class="btn sm ${extra}" data-act="${act}-${X.esc(name)}">${label}</button>`;
  const rows = o.models.map((m) => {
    const now = M.saved === m.name ? ' <span class="up cap">open</span>' : "";
    return `<tr><td><b>${X.esc(m.name)}</b>${now}</td><td class="cap">${X.esc(m.kind ?? "")}${m.custom ? " (custom)" : ""}</td><td class="cap">${m.timeframe ?? ""}</td><td>${m.accuracy != null ? pct(m.accuracy) : "—"}</td><td class="${m.test_return >= 0 ? "up" : "down"}">${m.test_return != null ? sgn(m.test_return) : "—"}</td><td class="cap">${m.up != null ? `${m.up} / ${m.down}` : ""}</td><td class="cap">${m.error ? `<span class="down">${X.esc(m.error)}</span>` : m.holdout ? "hold-out kept" : ""}</td><td style="white-space:nowrap">${btn("ml-open", m.name, "Open")} ${btn("ml-ren", m.name, "Rename")} ${btn("ml-del", m.name, "Delete", "down")}</td></tr>`;
  }).join("");
  return `<div style="overflow:auto;min-height:0;flex:1"><table class="nowrap"><tr><th>Model</th><th>Kind</th><th>Bars</th><th>Accuracy (test)</th><th>Rule return (test)</th><th>Up / down</th><th></th><th></th></tr>${rows}</table></div>`;
}

export function mlHtml() {
  if (!M.opts) { loadMl(); return `<section class="card" style="grid-column:1/-1"><div class="cap" style="margin:auto;padding:20px">${M.err ? `<span class="down">${X.esc(M.err)}</span>` : "reading the ML engine…"}</div></section>`; }
  const o = M.opts, ys = years(), running = M.job?.state === "running", pm = X.isPM(), kind = kindKey(), custom = customOf(), warn = missing();
  const def = o.kinds.find((k) => k.key === kind), horizon = Math.round(n("mlHor", 5)), tf = f("mlTf", "5m");
  const mins = ({ "1m": 1, "3m": 3, "5m": 5, "15m": 15, "30m": 30, "1h": 60 }[tf] ?? 1) * horizon;
  const nFeat = chosenFeatures().length, r = M.res, rule = shownRule();
  ruleLater();
  const bar = M.job ? `<div class="progress" style="height:7px"><i style="width:${((M.job.fraction || 0) * 100).toFixed(0)}%"></i></div><span class="cap mono">${M.job.state === "running" ? `${X.esc(M.job.text)} · ${((M.job.fraction || 0) * 100).toFixed(0)}%` : M.job.state === "failed" || M.job.state === "stopped" ? `<span class="down">${X.esc(M.job.error)}</span>` : M.job.state === "done" ? `done in ${M.job.seconds} s` : ""}</span>` : "";
  return `<section class="card" style="gap:10px;min-height:0;overflow:auto"><b class="sec">Data &amp; features</b>
      <div class="row between cap"><span>Market</span><b class="mono" style="color:var(--text)">BTC</b></div>
      <div class="grid g3" style="gap:8px">${pick("Candles", "mlTf", "5m", TFS)}${pick("From", "mlFrom", String(ys[0] ?? ""), ys.map(String))}${pick("To", "mlTo", String(ys.at(-1) ?? ""), ys.map(String))}</div>
      <div class="row between cap"><span>Source</span><b class="mono" style="color:var(--text)">Local store (Binance) · ${ys.length ? ys[0] + " → " + ys.at(-1) : "none"}</b></div>
      <span class="cap">Split by time (no shuffling)</span><div class="seg"><span style="flex:6;background:#8d93f0">Train 60%</span><span style="flex:2;background:var(--accent)">Valid 20%</span><span style="flex:2;background:var(--up)">Test 20%</span></div>
      ${num("Hold-out % (the last bars, scored once)", "mlHold", 15)}
      <b class="sec" style="color:var(--muted);font-size:10px;margin-top:4px">Features</b><span class="cap" style="margin-top:-6px;text-align:right">${nFeat} of ${o.features.length} selected</span>
      <div class="chk">${o.features.map((x) => `<label class="ck"><input type="checkbox" ${X.state["mlf_" + x.key] ?? x.default ? "checked" : ""} data-flip="mlf_${x.key}">${X.esc(x.label)}</label>`).join("")}</div></section>
    <section class="card" style="gap:8px;min-height:0;overflow:auto"><b class="sec">Target &amp; model</b>${pick("Predict", "mlTarget", "Direction (up / down)", o.targets.map((t) => t.label.replace("Direction (up / flat / down)", "Up / flat / down")))}
      <div class="grid g2" style="gap:8px">${num("Horizon (bars)", "mlHor", 5)}${num("Min move %", "mlMove", 0.1)}</div>
      <span class="cap">Looks ${mins} min ahead. ${mins === 5 ? "A live Polymarket bet can use it." : "A live Polymarket bet needs 5 min (5m x 1 or 1m x 5); this one backtests only."}</span>
      <div class="row between cap"><b class="sec" style="font-size:10px;color:var(--muted)">Model</b><span>Pick one, or build your own</span></div>
      <div class="model-list" style="display:grid;gap:4px;max-height:168px;overflow:auto;flex:none;padding-right:2px">${o.kinds.map((k) => `<div class="model-row ${kind === k.key ? "on" : ""}" data-set="mlKind=${k.key}"><i></i><span style="flex:1">${k.label}</span><span class="tag">${k.tag}</span></div>`).join("")}
      ${o.architectures.map((a) => `<div class="model-row ${kind === "custom:" + a.name ? "on" : ""}" data-set="mlKind=custom:${X.esc(a.name)}"><i></i><span style="flex:1">${X.esc(a.name)}</span><span class="tag">Custom</span></div>`).join("")}</div>
      <a class="btn dash" href="#model" style="border-style:dashed">+ Build my own model</a>
      ${def ? `<div class="grid g3" style="gap:8px">${def.params.map((p) => num(p.label, `mlp_${def.key}_${p.key}`, p.default)).join("")}</div>` : `<span class="cap">${custom ? `${custom.layers.length} layers, ${custom.training.epochs} epochs: edited in the Model builder.` : ""}</span>`}
      ${warn ? `<span class="cap down">${X.esc(warn)}</span>` : ""}
      <div class="row">${X.ck("Auto-tune", !!X.state.mlTune, "mlTune")}<button class="btn accent" style="flex:1" data-act="ml-train" ${running || warn && !M.opts.backend.sklearn ? "disabled" : ""}>${running ? "Training…" : "Train model"}</button><button class="btn" data-act="ml-stop" ${running ? "" : "disabled"}>Stop</button></div>${bar}</section>
    <section class="card" style="gap:8px;min-height:0;overflow:auto"><b class="sec">Trading rule</b><span class="cap">The model outputs <span class="chip" style="color:#8d93f0;cursor:default">model_p</span> = P(up). It also appears as a block in the Formula builder.</span>
      <div class="grid g2" style="gap:8px">${num("Bet UP / Long if P(up) ≥", "mlUp", 0.6)}${num("Bet DOWN / Short if P(up) ≤", "mlDown", 0.4)}${pm ? num("Min edge vs market price", "mlEdge", 0.05) : num("Max hold (bars, 0 = none)", "mlHoldBars", 7)}${num("Retrain every (days)", "mlRetrain", 7)}</div>
      <div class="grid g3" style="gap:8px">${num("TP %", "mlTp", 5)}${num("SL %", "mlSl", 3)}${num("Fee % per side", "mlFee", 0.06)}</div>${X.ck("Walk-forward retraining", !!X.state.mlWf, "mlWf")}
      <b class="sec" style="font-size:10px;color:var(--muted);border-top:1px solid var(--border);padding-top:8px">On the test set</b>
      ${[["Signals", rule ? X.n0(rule.signals) : "—"], ["Hit rate", rule ? pct(rule.hitRate) : "—"], ["Strategy return", rule ? sgn(rule.strategyReturn) : "—"], ["Buy & hold", rule ? sgn(rule.holdReturn) : "—"], ["Period", r ? `${day(r.testStart)} → ${day(r.testEnd)}` : "—"]].map(([k, v]) => `<div class="row between cap"><span>${k}</span><span>${v}</span></div>`).join("")}
      ${M.rule?.err ? `<span class="cap down">${X.esc(M.rule.err)}</span>` : ""}<span class="grow"></span>
      <div class="grid g2"><button class="btn" ${r ? "" : "disabled"} data-act="ml-holdout" title="score the locked hold-out, once">Score hold-out</button><button class="btn" ${r ? "" : "disabled"} data-act="ml-save">${M.saved ? "Saved" : "Save model"}</button></div></section>
    <section class="card" style="grid-column:1/-1"><div class="row between"><b class="sec">Results · test set</b><span class="row"><input type="text" ${bind("mlName", "BTC direction")} style="width:220px;font-family:var(--ui)" title="the model's name">
        <select data-bind="mlOpenPick" style="width:170px;font-family:var(--ui)"><option value="">Saved models…</option>${o.models.map((m) => `<option ${f("mlOpenPick", "") === m.name ? "selected" : ""}>${X.esc(m.name)}</option>`).join("")}</select>
        <button class="btn" data-act="ml-open-${X.esc(f("mlOpenPick", ""))}" ${f("mlOpenPick", "") ? "" : "disabled"}>Open</button><button class="btn" data-act="ml-ren-${X.esc(f("mlOpenPick", ""))}" ${f("mlOpenPick", "") ? "" : "disabled"}>Rename</button><button class="btn" data-act="ml-del-${X.esc(f("mlOpenPick", ""))}" ${f("mlOpenPick", "") ? "" : "disabled"}>Delete</button><button class="btn ${M.list ? "accent" : ""}" data-act="ml-list" title="every saved model, with Open, Rename and Delete">Models (${o.models.length})</button>
        <button class="btn" data-act="ml-strat" ${r && !pm ? "" : "disabled"} title="${pm ? "Polymarket rules cannot read model_p yet: use the model live" : "save a strategy that trades model_p"}">Save strategy</button><button class="btn accent" data-act="ml-bt" ${r && !pm ? "" : "disabled"}>Run full backtest</button></span></div>
      ${M.list ? modelsList(o) : r ? `<div class="grid" style="grid-template-columns:1fr 1fr 1fr;gap:20px;flex:1;min-height:0"><div><table><tr><th style="text-align:center">Metric</th><th style="text-align:center">Train</th><th style="text-align:center">Valid</th><th style="text-align:center">Test</th></tr>${[["Accuracy", "accuracy"], ["AUC", "auc"], ["Log loss", "logloss"]].map(([l, k]) => `<tr><td style="font-size:12px">${l}</td>${["train", "valid", "test"].map((p) => `<td style="text-align:center">${metricCell(p, k)}</td>`).join("")}</tr>`).join("")}</table>
        <div class="cap" style="margin-top:8px;line-height:1.6">${r.kind}${r.custom ? " (custom)" : ""} · ${X.n0(r.samples.train)} train, ${X.n0(r.samples.valid)} valid, ${X.n0(r.samples.test)} test${r.samples.holdout ? `, ${X.n0(r.samples.holdout)} held out` : ""} bars${r.gap != null ? `<br>train − test accuracy: <b class="${r.gap > 5 ? "down" : ""}">${r.gap.toFixed(1)} pts</b>${r.gap > 5 ? " (overfitting)" : ""}` : ""}${r.trials ? `<br>models tried against this hold-out: <b>${r.trials}</b>` : ""}${Object.keys(r.tuned || {}).length ? `<br>auto-tuned: ${X.esc(JSON.stringify(r.tuned))}` : ""}</div>
        ${M.hold ? `<div class="well" style="margin-top:8px;display:grid;gap:3px;font-size:12px"><b class="sec" style="font-size:10px">Hold-out${M.hold.again ? " (stored answer)" : ""} · ${day(M.hold.start)} → ${day(M.hold.end)}</b><span>${X.n0(M.hold.signals)} signals · hit rate ${pct(M.hold.hit_rate)}</span><span>strategy <b class="${cls(M.hold.strategy_return)}">${sgn(M.hold.strategy_return)}</b> · buy &amp; hold ${sgn(M.hold.hold_return)}</span><span class="cap">p = ${M.hold.p_value == null ? "—" : M.hold.p_value.toFixed(3)}, adjusted for ${M.hold.trials} tried: <b>${M.hold.adjusted_p == null ? "—" : M.hold.adjusted_p.toFixed(3)}</b></span></div>` : ""}</div>
        <div><span class="cap">Feature importance</span>${(r.importance || []).slice(0, 8).map(([k, v], _i, all) => { const lab = o.features.find((x) => x.key === k)?.label ?? k.replace(/^custom:/, ""), m = Math.max(...all.map((x) => Math.abs(x[1])), 1e-9); return `<div class="hbar" style="margin-top:6px"><span class="l" style="width:110px;font-size:11px">${X.esc(lab)}</span>${miniBar(v, m)}</div>`; }).join("") || `<div class="cap">no ranking for this model</div>`}</div>
        <div style="display:flex;flex-direction:column"><span class="cap">Strategy on the test period</span><canvas id="eq"></canvas><div class="row" style="gap:14px;font-size:11px;font-weight:600"><span class="accent">strategy ${sgn(rule?.strategyReturn)}</span><span class="muted">buy &amp; hold ${sgn(rule?.holdReturn)}</span></div></div></div>`
        : `<div class="cap" style="margin:auto;text-align:center;padding:24px;line-height:1.6">${running ? "Training: the figures appear here when it finishes." : "No model yet. Pick the features and a model, then Train, or open a saved one."}${o.models.length ? `<br>${o.models.length} saved: ${o.models.slice(0, 4).map((m) => X.esc(m.name)).join(", ")}${o.models.length > 4 ? "…" : ""}` : ""}</div>`}</section>`;
}

// The test-period curves for the canvas the Results card holds.
export function mlSeries() {
  const r = shownRule();
  return r && r.strategy?.length > 1 ? [{ v: r.strategy, color: "--accent" }, { v: r.hold, color: "--muted", dash: [3, 3] }] : [];
}

// The saved models of the venue, for Home and the strategy pickers.
export const savedModels = () => M.opts?.models ?? [];

// -- Model builder screen ---------------------------------------------------------

function initArch() {
  if (M.arch || !M.opts) return;
  M.arch = { name: "My model", preset: "Neural net (MLP)", layers: structuredClone(M.opts.presets["Neural net (MLP)"]), training: structuredClone(M.opts.defaultTraining) };
}
const archFeatures = () => Math.max(1, chosenFeatures().length);
const archClasses = () => (String(f("mlTarget", "")).includes("flat") ? 3 : 2);
const archSig = () => JSON.stringify([M.arch.layers, M.arch.training, archFeatures(), archClasses()]);
let checkTimer = 0;
function checkLater() {
  const sig = archSig();
  if (M.checkSig === sig || M.checking === sig) return;
  clearTimeout(checkTimer);
  checkTimer = setTimeout(async () => {
    M.checking = sig;
    try { M.check = await api("/api/ml/check", { layers: M.arch.layers, training: M.arch.training, features: archFeatures(), classes: archClasses() }); M.checkSig = sig; }
    catch (e) { M.check = { issues: [{ level: "error", text: e.message }], trace: [], params: 0, code: "" }; M.checkSig = sig; }
    M.checking = "";
    X.rerender();
  }, 250);
}
const valid = () => !!M.check && !M.check.issues.some((i) => i.level === "error");

async function mbAct(a, render, toast) {
  const A = M.arch, L = A.layers;
  if (a.startsWith("mb-add-")) { const k = a.slice(7); L.push(defaultLayer(k)); X.state.mbSel = L.length - 1; }
  else if (a.startsWith("mb-del-")) { L.splice(+a.slice(7), 1); X.state.mbSel = Math.max(0, Math.min(X.state.mbSel ?? 0, L.length - 1)); }
  else if (a.startsWith("mb-up-")) { const i = +a.slice(6); if (i > 0) [L[i - 1], L[i]] = [L[i], L[i - 1]]; }
  else if (a.startsWith("mb-down-")) { const i = +a.slice(8); if (i < L.length - 1) [L[i + 1], L[i]] = [L[i], L[i + 1]]; }
  else if (a.startsWith("mb-sel-")) X.state.mbSel = +a.slice(7);
  else if (a === "mb-save" || a === "mb-use") {
    const name = String(A.name || "").trim();
    try {
      const r = await api("/api/ml/architecture", { name, layers: L, training: A.training, features: archFeatures() });
      M.opts.architectures = r.architectures; toast(`Saved "${name}" to my models.`);
      if (a === "mb-use") { X.state.mlKind = `custom:${name}`; location.hash = "#ml"; }
    } catch (e) { toast(e.message, true); }
  } else if (a === "mb-cancel") { location.hash = "#ml"; }
  else if (a === "mb-delete") {
    const { value } = await X.ask({ title: `Delete "${A.name}"?`, text: "The saved architecture is removed (a trained model made from it stays).", buttons: [{ label: "Cancel", value: null }, { label: "Delete", value: "del", cls: "down" }] });
    if (!value) return;
    const r = await api("/api/ml/architectures/delete", { name: A.name }); M.opts.architectures = r.architectures; toast("Deleted.");
  }
  render();
}
function defaultLayer(kind) {
  const spec = M.opts.layers[kind], layer = { kind };
  for (const p of spec.params) layer[p.key] = p.default;
  if (spec.activation) layer.activation = "ReLU";
  return layer;
}

// Edits to the Model builder's fields arrive as data-mb="<layer>:<key>", data-mbt="<training key>" or data-mbname.
export function mbInput(el) {
  if (!M.arch) return false;
  const d = el.dataset;
  if (d.mbname !== undefined) { M.arch.name = el.value; return true; }
  if (d.mb) {
    const [i, key] = d.mb.split(":"), layer = M.arch.layers[+i]; if (!layer) return false;
    layer[key] = key === "activation" ? el.value : Number(el.value) || 0; return true;
  }
  if (d.mbt) { const k = d.mbt; M.arch.training[k] = el.type === "checkbox" ? el.checked : ["loss", "optimizer"].includes(k) ? el.value : Number(el.value) || 0; return true; }
  if (d.mbpreset !== undefined) { M.arch.preset = el.value; M.arch.layers = structuredClone(M.opts.presets[el.value] ?? []); X.state.mbSel = 0; return true; }
  return false;
}

export function modelHtml() {
  if (!M.opts) { loadMl(); return `<section class="card" style="grid-column:1/-1"><div class="cap" style="margin:auto;padding:20px">${M.err ? `<span class="down">${X.esc(M.err)}</span>` : "reading the ML engine…"}</div></section>`; }
  const o = M.opts, A = M.arch, L = A.layers, sel = Math.min(X.state.mbSel ?? 0, Math.max(0, L.length - 1)), C = M.check;
  checkLater();
  const trace = C?.trace ?? [], guideKey = X.state.mbGuide ?? (L[sel]?.kind ?? "Input"), G = o.guide[guideKey] ?? o.guide.Input;
  const stack = L.map((l, i) => { const spec = o.layers[l.kind];
    return `<div class="stack" ${i === sel ? 'style="outline:1px solid var(--accent)"' : ""} data-act="mb-sel-${i}"><span class="row" style="gap:2px"><button class="btn sm" data-act="mb-up-${i}" title="move up">▲</button><button class="btn sm" data-act="mb-down-${i}" title="move down">▼</button></span><b style="width:70px">${l.kind}</b>
      ${spec.params.map((p) => `<span class="muted" style="font-size:11px">${p.label}</span><input type="text" value="${l[p.key]}" data-mb="${i}:${p.key}" style="width:70px;padding:5px 8px;text-align:right">`).join("")}
      ${spec.activation ? `<select data-mb="${i}:activation" style="width:90px;padding:5px 8px">${o.activations.map((a) => `<option ${l.activation === a ? "selected" : ""}>${a}</option>`).join("")}</select>` : ""}<span style="flex:1"></span>
      <span class="cap mono" style="font-size:10px">${trace[i + 1]?.shape ?? "✗"}</span><button class="btn sm" data-act="mb-del-${i}">×</button></div><div class="arrow">▼</div>`; }).join("");
  const code = X.state.view === "Code";
  return `<div class="row" style="grid-column:1/-1;align-items:flex-end;gap:12px"><label class="f" style="width:260px">Model name<input type="text" value="${X.esc(A.name)}" data-mbname style="font-family:var(--ui)"></label>
      <label class="f" style="width:170px">Start from<select data-mbpreset style="font-family:var(--ui)">${Object.keys(o.presets).map((p) => `<option ${A.preset === p ? "selected" : ""}>${p}</option>`).join("")}</select></label>
      <label class="f" style="width:170px">Open saved<select data-pickarch style="font-family:var(--ui)"><option value="">${o.architectures.length ? "choose…" : "none saved"}</option>${o.architectures.map((a) => `<option>${X.esc(a.name)}</option>`).join("")}</select></label><span style="flex:1"></span>${X.pills("view", ["Visual", "Code"])}</div>
    <section class="card" style="gap:6px"><b class="sec">Layers</b>${["Core", "Sequence"].map((g) => `<span class="cap sec" style="font-size:10px;color:var(--muted);margin-top:6px">${g}</span><div class="grid g2" style="gap:8px">${Object.entries(o.layers).filter(([, v]) => v.group === g).map(([k]) => `<button class="btn mono" style="font-size:11px;padding:6px" data-act="mb-add-${k}">${k}</button>`).join("")}</div>`).join("")}<span class="cap" style="margin-top:8px;line-height:1.5">Click a layer to add it to the stack; ▲ ▼ move it, × removes it.</span></section>
    <section class="card scroll" style="gap:5px"><div class="row between"><b class="sec">Architecture</b><span class="cap mono">${C ? X.n0(C.params) : "…"} parameters</span></div>
      ${code ? `<pre class="mono" style="font-size:11.5px;line-height:1.55;margin:0;white-space:pre-wrap;color:var(--soft)">${X.esc(C?.code ?? "")}</pre>` : `<div class="stack"><span class="muted mono" style="width:56px">Input</span><span class="muted mono" style="font-size:11px">${o.inputBars} bars × ${archFeatures()} features</span></div><div class="arrow">▼</div>${stack}
      <div class="stack"><span class="muted mono" style="width:56px">Output</span><span class="muted mono" style="font-size:11px">${trace.at(-1)?.shape ? "Dense " + (archClasses() === 2 ? "1 · sigmoid" : "3 · softmax") + " → model_p = P(up)" : "—"}</span></div>
      <b class="sec" style="font-size:10px;color:var(--muted);margin-top:8px">Training</b><div class="grid g2" style="gap:8px"><label class="f">Loss<select data-mbt="loss">${o.losses.map((x) => `<option ${A.training.loss === x ? "selected" : ""}>${x}</option>`).join("")}</select></label><label class="f">Optimizer<select data-mbt="optimizer">${o.optimizers.map((x) => `<option ${A.training.optimizer === x ? "selected" : ""}>${x}</option>`).join("")}</select></label></div>
      <div class="grid g3" style="gap:8px"><label class="f">Learning rate<input type="text" value="${A.training.lr}" data-mbt="lr" style="text-align:right"></label><label class="f">Epochs<input type="text" value="${A.training.epochs}" data-mbt="epochs" style="text-align:right"></label><label class="f">Batch size<input type="text" value="${A.training.batch}" data-mbt="batch" style="text-align:right"></label></div>
      <label class="ck"><input type="checkbox" ${A.training.early_stopping ? "checked" : ""} data-mbt="early_stopping">Early stopping</label>`}</section>
    <div style="display:grid;gap:8px;grid-template-rows:auto 1fr;min-height:0"><section class="card"><b class="sec">Layer guide</b><div class="row" style="gap:6px;flex-wrap:wrap">${["Input", ...new Set(L.map((l) => l.kind)), "Output"].map((l) => `<button class="pill ${guideKey === l ? "on" : ""}" data-set="mbGuide=${l}">${l}</button>`).join("")}</div><div class="row"><b class="accent mono" style="font-size:15px">${guideKey}</b><span class="tag">${G.group}</span></div>${[["What it does", G.what], ["Main setting", G.setting], ["Watch out", G.watch]].map(([a, b]) => `<b class="sec" style="font-size:10px;color:var(--muted)">${a}</b><span style="color:var(--soft);line-height:1.45">${X.esc(b)}</span>`).join("")}</section>
      <section class="card scroll" style="gap:6px"><b class="sec">Validator</b>${C ? `<div class="row between ${valid() ? "valid" : ""}" style="padding:8px 12px;font-size:12px;${valid() ? "" : "border:1px solid var(--down);border-radius:8px"}"><b>${valid() ? "✓ Model is valid" : "✗ Model has errors"}</b><span class="muted" style="font-size:11px">${C.issues.filter((i) => i.level === "error").length} errors · ${C.issues.filter((i) => i.level === "warn").length} warnings</span></div>${C.issues.map((i) => `<div class="well" style="background:var(--well);padding:9px 12px;display:flex;gap:10px;font-size:12px"><span style="color:${i.level === "ok" ? "var(--up)" : i.level === "warn" ? "var(--amber)" : "var(--down)"}">${i.level === "ok" ? "✓" : i.level === "warn" ? "●" : "✗"}</span>${X.esc(i.text)}</div>`).join("")}` : `<div class="cap">checking…</div>`}</section></div>`;
}
export const modelFoot = () => `<span class="cap">${M.check ? (valid() ? `<span class="up">✓</span> Valid · ${M.check.issues.filter((i) => i.level === "warn").length} warnings` : `<span class="down">✗</span> fix the errors to save`) : "checking…"} · saved models appear in the ML strategy builder</span><span class="sp"></span><button class="btn" data-act="mb-delete" ${M.opts?.architectures.some((a) => a.name === M.arch?.name) ? "" : "disabled"}>Delete</button><button class="btn" data-act="mb-cancel">Cancel</button><button class="btn" data-act="mb-save" ${valid() ? "" : "disabled"}>Save to my models</button><button class="btn accent" data-act="mb-use" ${valid() ? "" : "disabled"}>Use in strategy</button>`;
export function openArch(name) {
  const a = M.opts?.architectures.find((x) => x.name === name); if (!a) return;
  M.arch = { name: a.name, preset: "Blank", layers: structuredClone(a.layers), training: { ...M.opts.defaultTraining, ...a.training } }; X.state.mbSel = 0;
}

// -- Polymarket Live: the model's call on the current window ----------------------

// `fair` is the fair P(UP), null until it has been read.
export function liveModelCard(d, fair) {
  loadMl();
  const L = M.live, models = savedModels(), five = models.filter((m) => m.horizon != null);
  if (!L.model && models.length) L.model = X.state.liveModel ?? "";
  if (L.model && d.live) liveTick(d);
  const c = L.model ? L.data : null, up = d.up.ask, dn = d.down.ask;
  // with no model picked, the edge is the fair price's: its better side against that side's ask
  const byFair = !L.model && fair != null && up != null && dn != null, fairDown = byFair && 1 - fair - dn > fair - up;
  const edge = byFair ? (fairDown ? 1 - fair - dn : fair - up) : c?.p == null ? null : c.side === "down" ? 1 - c.p - (dn ?? 1) : c.p - (up ?? 1);
  const pc = (v) => (v * 100).toFixed(1) + "%";
  const middle = `<div class="cap">Fair price (UP)</div><b class="mono" style="font-size:18px">${fair == null ? "—" : pc(fair)}</b>${fair == null ? "" : ` <span class="cap">DOWN ${pc(1 - fair)}</span>`}`;
  const cents = (v) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}¢`);
  const note = !L.model ? "Pick a saved model to score the live window." : !c ? "reading the model…" : c.reason ? c.reason : c.side ? `bets ${c.side.toUpperCase()} (edge ${cents(c.edge)} ≥ min ${(c.minEdge * 100).toFixed(0)}¢)` : `no bet: ${c.why || "—"}`;
  return `<div class="row" style="gap:8px"><label class="f" style="flex:1">Model<select data-pickstr="liveModel" style="font-family:var(--ui)"><option value="">none</option>${five.map((m) => `<option ${L.model === m.name ? "selected" : ""}>${X.esc(m.name)}</option>`).join("")}</select></label><span class="cap" style="flex:2;align-self:end;line-height:1.4">${X.esc(note)}</span></div>
  <div class="grid g3" style="gap:8px"><div class="well"><div class="cap">Model P(up)${c?.p != null ? ` · ${c.timeframe} × ${c.horizon}` : ""}</div><b class="mono" style="font-size:18px">${c?.p == null ? "—" : c.p.toFixed(2)}</b></div><div class="well">${middle}</div><div class="well"><div class="cap">${byFair ? `Edge vs fair (${fairDown ? "DOWN" : "UP"})` : `Edge${c?.side === "down" ? " (DOWN)" : ""}`}</div><b class="mono ${edge != null && edge >= 0 ? "up" : "down"}" style="font-size:18px">${cents(edge)}</b></div></div>`;
}
async function liveTick(d) {
  const L = M.live;
  if (L.busy || Date.now() - L.at < 5000) return;
  L.busy = true; L.at = Date.now();
  try { L.data = await api("/api/ml/live", { model: L.model, upAsk: d.up.ask, downAsk: d.down.ask, windowStart: d.startMs, now: Date.now() }); }
  catch (e) { L.data = { p: null, reason: e.message }; }
  L.busy = false; X.rerender();
}
export function pickLiveModel(name) { M.live.model = name; M.live.at = 0; M.live.data = null; X.state.liveModel = name; }
