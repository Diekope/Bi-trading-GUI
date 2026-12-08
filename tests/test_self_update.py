from __future__ import annotations

import importlib.util
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "tools" / "self_update.py"
spec = importlib.util.spec_from_file_location("self_update", SCRIPT)
self_update = importlib.util.module_from_spec(spec)
spec.loader.exec_module(self_update)


def git(root: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-c", "user.name=t", "-c", "user.email=t@t", *args],
        cwd=root, check=True, capture_output=True, text=True,
    ).stdout.strip()


def commit(root: Path, name: str, text: str) -> None:
    (root / name).write_text(text)
    git(root, "add", name)
    git(root, "commit", "-m", name)


@pytest.fixture
def repos(tmp_path, monkeypatch):
    for key in ("AUTHOR", "COMMITTER"):
        monkeypatch.setenv(f"GIT_{key}_NAME", "t")
        monkeypatch.setenv(f"GIT_{key}_EMAIL", "t@t")
    monkeypatch.setattr(self_update, "imports", lambda root: True)
    origin, local = tmp_path / "origin", tmp_path / "local"
    origin.mkdir()
    git(origin, "init", "-b", "main")
    commit(origin, "app.txt", "one")
    git(tmp_path, "clone", str(origin), str(local))
    git(local, "switch", "-c", "self-update")
    commit(local, "tracker.txt", "mine")
    return origin, local


def test_nothing_new(repos):
    assert not self_update.update(repos[1], set())


def test_merges_main_and_keeps_the_tracker(repos):
    origin, local = repos
    commit(origin, "app.txt", "two")
    assert self_update.update(local, set())
    assert (local / "app.txt").read_text() == "two"
    assert (local / "tracker.txt").exists()


def test_leaves_modified_files_alone(repos):
    origin, local = repos
    commit(origin, "app.txt", "two")
    (local / "app.txt").write_text("edited")
    assert not self_update.update(local, set())
    assert (local / "app.txt").read_text() == "edited"


def test_conflict_is_aborted(repos):
    origin, local = repos
    commit(origin, "tracker.txt", "theirs")
    refused: set[str] = set()
    assert not self_update.update(local, refused)
    assert refused and not git(local, "status", "--porcelain")


def test_broken_update_is_rolled_back(repos, monkeypatch):
    origin, local = repos
    before = git(local, "rev-parse", "HEAD")
    commit(origin, "app.txt", "broken")
    monkeypatch.setattr(self_update, "imports", lambda root: False)
    assert not self_update.update(local, set())
    assert git(local, "rev-parse", "HEAD") == before
