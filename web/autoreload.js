// Reloads the page after tools/self_update.py has restarted the server on new code, so that paper trading runs on it.
// Never in LIVE mode (a reload lands on PAPER) and never while a field is being typed in.
let seen = null;
async function check() {
  try {
    const r = await fetch("version.json", { cache: "no-store" });
    if (!r.ok) return;
    const { commit } = await r.json();
    seen ??= commit;
    if (commit === seen || document.querySelector(".modesw .live.on")) return;
    if (document.activeElement?.matches("textarea, input:not([type=checkbox], [type=radio], [type=range])")) return;
    location.reload();
  } catch { /* the server is restarting: the next beat retries */ }
}
check();
setInterval(check, 15000);
