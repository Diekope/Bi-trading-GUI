from __future__ import annotations

import contextlib
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parents[2] / "web"


def serve_web(args: list[str]) -> int:
    """`bi-trading --web [--port N]`: the browser version, served locally from the repository's `web/` folder."""
    if not (WEB / "serve.py").is_file():
        print("--web needs the repository's web/ folder (run from a checkout: `uv run bi-trading --web`).", file=sys.stderr)
        return 1
    sys.path.insert(0, str(WEB))
    import serve

    with contextlib.suppress(KeyboardInterrupt):
        serve.main(args)
    return 0


def main(argv: list[str] | None = None) -> int:
    """Entry point for both `bi-trading` and `python -m bi_trading`: the whole app (the hub), or with `--web` the browser version."""
    args = list(sys.argv[1:] if argv is None else argv)
    if "--web" in args:
        args.remove("--web")
        return serve_web(args)
    from bi_trading.ui.hub.main_hub import run

    return run(argv)


if __name__ == "__main__":
    sys.exit(main())
