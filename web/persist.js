// Sends the paper account and the log to the server (`persist_api.py`), which keeps them on disk: the browser's own
// storage can be cleared or differ from one browser to another. The page still reads its own copy first, then
// reconciles with the server at boot.
export const status = { ok: null, at: 0, err: "", onChange: null };
const timers = {}, getters = {};
const body = (key) => JSON.stringify({ key, data: getters[key]() });
const done = (ok, err = "") => { status.ok = ok; status.err = err; if (ok) status.at = Date.now(); status.onChange?.(); };

async function send(key) {
  try {
    const r = await fetch("/api/persist/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: body(key) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    done(j.saved !== false, j.saved === false ? "a newer copy is already on disk" : "");
  } catch (e) { done(false, e.message); }
}
// Ask for a save: soon (a burst of changes is one write), or now.
export function push(key, get, delay = 800) {
  if (typeof location === "undefined" || !location.protocol.startsWith("http")) return;   // not in a page (tests)
  getters[key] = get; clearTimeout(timers[key]);
  const t = setTimeout(() => send(key), delay); t.unref?.(); timers[key] = t;
}
export async function pull(key) {
  try {
    const r = await fetch("/api/persist/load", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) });
    return r.ok ? (await r.json()).data ?? null : null;
  } catch { return null; }
}
// Closing the tab must not lose the last seconds: a beacon goes out as the page hides.
export function flushOnHide() {
  addEventListener("pagehide", () => { for (const key of Object.keys(getters)) navigator.sendBeacon?.("/api/persist/save", new Blob([body(key)], { type: "application/json" })); });
}
