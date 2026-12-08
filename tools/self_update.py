#!/usr/bin/env python3
"""Run the web app and follow `main`: when it moves, merge it here and restart the server.

    uv run --no-sync python tools/self_update.py [--port 8000] [--interval 3600]
    uv run --no-sync python tools/self_update.py --now

`--now`, from another terminal, makes the running tracker check right away (as does
Enter in its own terminal). It also retries a refused update, and restarts the server
if you pulled by hand.

Run it from a checkout of the `self-update` branch. After a restart an open
page in PAPER mode reloads itself (web/autoreload.js), keeping its paper account and
Auto-bet. In LIVE mode it is left alone. A backtest that was walking is lost. An update is skipped, and the old server kept, if tracked files are
modified, the merge conflicts, or the new code does not import.
"""

from __future__ import annotations

import argparse
import json
import os
import select
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
UPSTREAM = "origin/main"
DEPENDENCIES = ("pyproject.toml", "uv.lock")
CHECK = "import sys; sys.path.insert(0, 'web'); import serve, engine_api"


def say(text: str) -> None:
    print(f"[self-update {time.strftime('%H:%M:%S')}] {text}", flush=True)


def run(root: Path, *cmd: str, env: dict | None = None) -> tuple[bool, str]:
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", **(env or {})}
    try:
        done = subprocess.run(
            cmd, cwd=root, env=env, capture_output=True, text=True, timeout=600
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        return False, str(error)
    out = done.stdout if done.returncode == 0 else done.stderr or done.stdout
    return done.returncode == 0, out.strip()


def sync(root: Path) -> bool:
    # --inexact: keep the optional extras that were installed by hand.
    ok, out = run(root, "uv", "sync", "--frozen", "--inexact")
    if not ok:
        say(f"uv sync failed: {out}")
    return ok


def imports(root: Path) -> bool:
    # A throwaway state folder, so the check never starts the order book recorder.
    with tempfile.TemporaryDirectory() as state:
        ok, out = run(
            root, sys.executable, "-c", CHECK, env={"BI_TRADING_WEBSTATE": state}
        )
    if not ok:
        say(f"the new code does not import: {out}")
    return ok


def update(root: Path, refused: set[str]) -> bool:
    """Merge `main` if it moved. True when the server must be restarted."""
    ok, out = run(root, "git", "fetch", "--quiet", "origin", "main")
    if not ok:
        say(f"fetch failed: {out}")
        return False
    ok, target = run(root, "git", "rev-parse", UPSTREAM)
    if not ok or target in refused:
        return False
    if run(root, "git", "merge-base", "--is-ancestor", target, "HEAD")[0]:
        return False
    ok, dirty = run(root, "git", "status", "--porcelain", "--untracked-files=no")
    if not ok or dirty:
        say("main moved, but tracked files are modified here: commit them first")
        return False
    before = run(root, "git", "rev-parse", "HEAD")[1]
    ok, out = run(root, "git", "merge", "--no-edit", target)
    if not ok:
        run(root, "git", "merge", "--abort")
        refused.add(target)
        say(f"merge of {target[:7]} failed, still on {before[:7]}: {out}")
        return False
    changed = run(root, "git", "diff", "--name-only", before, "HEAD")[1].split()
    new_deps = any(name in changed for name in DEPENDENCIES)
    if (new_deps and not sync(root)) or not imports(root):
        run(root, "git", "reset", "--keep", before)
        if new_deps:
            sync(root)
        refused.add(target)
        say(f"{target[:7]} refused, back on {before[:7]}")
        return False
    say(f"updated to main {target[:7]}")
    return True


def publish(root: Path) -> None:
    """Tell open pages which code is being served."""
    commit = run(root, "git", "rev-parse", "HEAD")[1]
    (root / "web" / "version.json").write_text(json.dumps({"commit": commit}))


def wait(seconds: float, wake: int) -> bool:
    """Sleep until the next check. True if `--now` or Enter ended the wait."""
    sources = [wake, sys.stdin] if sys.stdin.isatty() else [wake]
    ready = select.select(sources, [], [], seconds)[0]
    if wake in ready:
        os.read(wake, 1024)
    if sys.stdin in ready:
        sys.stdin.readline()
    if ready:
        say("checking now")
    return bool(ready)


def listen() -> int:
    """A file descriptor that becomes readable when `--now` signals this process."""
    read, write = os.pipe()
    os.set_blocking(write, False)
    signal.signal(signal.SIGUSR1, lambda *_: os.write(write, b"!"))
    return read


def pid_file(root: Path) -> Path:
    # Inside .git, one per checkout.
    return Path(root, run(root, "git", "rev-parse", "--git-dir")[1], "self_update.pid")


def force(root: Path) -> int:
    """`--now`: signal the tracker that is running on this checkout."""
    try:
        pid = int(pid_file(root).read_text())
    except (OSError, ValueError):
        pid = 0
    # The number may have been reused since an unclean exit.
    if not pid or "self_update" not in run(root, "ps", "-p", str(pid), "-o", "command=")[1]:
        say("no tracker is running here: start it without --now")
        return 1
    os.kill(pid, signal.SIGUSR1)
    say("asked the tracker to check now")
    return 0


def head(root: Path) -> str:
    return run(root, "git", "rev-parse", "HEAD")[1]


def start(root: Path, port: int) -> subprocess.Popen:
    server = subprocess.Popen(
        [sys.executable, "-m", "bi_trading", "--web", "--port", str(port)], cwd=root
    )
    # The first API call loads the engine, which resumes the order book recorder
    # even when no page is open.
    for _ in range(60):
        if server.poll() is not None:
            break
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/api/status", timeout=30)
            publish(root)
            say(f"server up on http://localhost:{port}")
            return server
        except OSError:
            time.sleep(0.5)
    say("the server does not answer")
    return server


def stop(server: subprocess.Popen) -> None:
    server.terminate()
    try:
        server.wait(10)
    except subprocess.TimeoutExpired:
        server.kill()
        server.wait()


def busy(port: int) -> bool:
    with socket.socket() as probe:
        return probe.connect_ex(("127.0.0.1", port)) == 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--interval", type=float, default=3600)
    parser.add_argument("--now", action="store_true", help="make the running tracker check")
    args = parser.parse_args(argv)
    if args.now:
        return force(ROOT)
    if busy(args.port) or busy(args.port + 1):
        say(f"port {args.port} or {args.port + 1} is taken: stop the other server")
        return 1
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    wake = listen()
    pid = pid_file(ROOT)
    pid.write_text(str(os.getpid()))
    refused: set[str] = set()
    update(ROOT, refused)
    served = head(ROOT)
    server = start(ROOT, args.port)
    try:
        while True:
            if wait(args.interval, wake):
                refused.clear()
            update(ROOT, refused)
            current = head(ROOT)
            # `current` also moves when someone pulls by hand.
            if current != served and imports(ROOT):
                served = current
                stop(server)
                server = start(ROOT, args.port)
            elif server.poll() is not None:
                say("the server stopped: starting it again")
                server = start(ROOT, args.port)
    except KeyboardInterrupt:
        return 0
    finally:
        stop(server)
        pid.unlink(missing_ok=True)


if __name__ == "__main__":
    sys.exit(main())
