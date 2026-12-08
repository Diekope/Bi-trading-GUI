// What a reload must not lose: the venue and the form values, the armed Auto-bet, the strategy open in the Builder and
// its unsaved text, the previews, and the backtest that was walking (the server still holds it, so it carries on).
// sessionStorage is this tab's own (a reload); localStorage serves a tab opened later, which comes back with the same
// settings but never armed, so that two tabs do not bet on the same account.
// Never kept: LIVE mode (a reload always lands on PAPER), anything typed into a key or an unsaved Settings field.
export const KEY = "bi-trading-sandbox-session-v1";
const NOT_STATE = /^(live|logSel|logPaused|logFrozen|bt_|trf_)/;
const NOT_FORM = /^(key_|bt_|gen_|tr_)/;
const ROWS = 200;

const keep = (obj, drop) => Object.fromEntries(Object.entries(obj).filter(([k]) => !drop.test(k)));
const trim = (snap) => snap && { ...snap, tradeRows: snap.tradeRows?.slice(0, ROWS), betRows: snap.betRows?.slice(0, ROWS) };
const walk = (P) => ({ id: P.id, strategy: P.strategy, label: P.label, logged: P.logged, running: P.running, err: P.err, snap: trim(P.snap) });
const walks = (play) => Object.fromEntries(Object.entries(play ?? {}).filter(([, P]) => P && P.id && !P.starting).map(([v, P]) => [v, walk(P)]));
const unsaved = (s) => s.dirty || (!s.saved && !!(s.entry || s.exit || s.short_entry));

export function snapshot({ state, E, strategies, AU }) {
  const cur = strategies[state.strat];
  return {
    state: { ...keep(state, NOT_STATE), form: keep(state.form, NOT_FORM) },
    wasLive: !!state.live,
    strat: cur ? { name: cur.name, venue: cur.venue } : null,
    drafts: strategies.filter(unsaved),
    res: E.res, last: E.last, play: walks(E.play),
    runs: (E.runs ?? []).slice(0, 5).map((r) => ({ ...r, P: walk(r.P) })),
    fired: AU.fired, prev: AU.prev,
  };
}

// Before the first render: everything that needs no strategy list. A walk comes back paused until the server answers.
export function restore(saved, { state, E, AU }, sameTab) {
  if (!saved?.state) return;
  const { form = {}, ...rest } = saved.state;
  Object.assign(state, keep(rest, NOT_STATE));
  Object.assign(state.form, keep(form, NOT_FORM));
  if (!sameTab || saved.wasLive) state.autobet = false;
  Object.assign(E.res, saved.res ?? {});
  if (saved.last) E.last = saved.last;
  if (saved.runs?.length) E.runs = saved.runs;
  E.play = Object.fromEntries(Object.entries(saved.play ?? {}).map(([v, P]) => [v, { ...P, running: false, resume: P.running }]));
  Object.assign(AU.fired, saved.fired ?? {});
  Object.assign(AU.prev, saved.prev ?? {});
}

// Once the strategy list is loaded: the unsaved text goes back on top of it, then the same strategy is selected.
export function restoreStrategies(saved, { state, strategies }) {
  for (const d of saved?.drafts ?? []) {
    const name = d._orig?.name ?? d._savedAs ?? d.name;
    const i = strategies.findIndex((s) => s.venue === d.venue && s.name === name);
    if (i >= 0) strategies[i] = { ...strategies[i], ...d }; else strategies.push({ ...d });
  }
  const k = saved?.strat ? strategies.findIndex((s) => s.name === saved.strat.name && s.venue === saved.strat.venue) : -1;
  if (k >= 0) { state.strat = k; state.userStrat = true; }
}

const read = (store) => { try { return JSON.parse(globalThis[store].getItem(KEY) || "null"); } catch { return null; } };
export function load() { const tab = read("sessionStorage"); return { saved: tab ?? read("localStorage"), sameTab: !!tab }; }
let last = "";
export function store(parts) {
  const full = snapshot(parts);
  let text = JSON.stringify(full);
  if (text === last) return;
  for (const name of ["sessionStorage", "localStorage"]) {
    try { globalThis[name].setItem(KEY, text); }
    catch { try { text = JSON.stringify({ ...full, runs: [], res: {} }); globalThis[name].setItem(KEY, text); } catch { /* storage blocked */ } }
  }
  last = text;
}
