"""Publish the tested public main branch on the existing Ariana VPS. No GitHub token."""
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import sqlite3
import subprocess
import tempfile
import time
from urllib.request import Request, urlopen
import zipfile

REPO = "ariana-ai-project/asli"
API = "https://api.github.com/repos/" + REPO
ROOT = Path("/opt/asli-releases")
DROP = Path("/etc/systemd/system/asli.service.d/90-release.conf")
DATA = Path("/var/lib/asli/asli.sqlite")
BACKUPS = Path("/var/backups/asli-release")
ORIGIN = "https://assistant.ariana-co.com:1413"
SHA = re.compile("[0-9a-f]{40}")


def github(path):
    with urlopen(Request(API + path, headers={"User-Agent": "ariana-release"}), timeout=30) as r:
        return json.load(r)


def head():
    sha = github("/branches/main")["commit"]["sha"]
    if not SHA.fullmatch(sha):
        raise ValueError("Invalid revision")
    return sha


def passed(sha):
    runs = github("/actions/workflows/tests.yml/runs?branch=main&event=push&head_sha=" + sha)["workflow_runs"]
    if not runs:
        return False
    r = runs[0]
    return (r["head_sha"] == sha and r["head_branch"] == "main" and r["event"] == "push"
            and r["head_repository"]["full_name"] == REPO and r["status"] == "completed"
            and r["conclusion"] == "success")


def extract(archive, dest, sha):
    # Never extract repository symlinks, executable permissions or deployment scripts as root.
    with zipfile.ZipFile(archive) as z:
        for info in z.infolist():
            path = PurePosixPath(info.filename)
            if not path.parts or path.parts[0] != "asli-" + sha or ".." in path.parts or "\\" in info.filename:
                raise ValueError("Unsafe release path")
            if info.is_dir():
                continue
            rel = path.relative_to("asli-" + sha)
            if str(rel) != "worker.js" and rel.parts[0] not in ("frontend", "worker", "server"):
                continue
            if rel.parts[0] == "server" and rel.suffix not in (".mjs", ".js", ".json"):
                continue
            target = dest / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            with z.open(info) as src, target.open("xb") as out:
                shutil.copyfileobj(src, out)
    for path in ["worker.js", "worker/api.js", "frontend/tamin-poshtibani/supplier.js", "server/index.mjs"]:
        if not (dest / path).is_file():
            raise ValueError("Incomplete release")


def stage(sha):
    if (ROOT / sha).is_dir():
        return
    with tempfile.TemporaryDirectory(dir=ROOT) as temp:
        dest = Path(temp) / "app"
        with tempfile.TemporaryFile(dir=temp) as archive:
            with urlopen(f"https://codeload.github.com/{REPO}/zip/{sha}", timeout=120) as r:
                shutil.copyfileobj(r, archive)
            extract(archive, dest, sha)
        dest.rename(ROOT / sha)


def backup():
    BACKUPS.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = BACKUPS / ("before-" + str(time.time_ns()) + ".sqlite")
    target.touch(mode=0o600, exist_ok=False)
    # Read a consistent WAL snapshot without stopping the existing service.
    src = sqlite3.connect(DATA.as_uri() + "?mode=ro", uri=True)
    dst = sqlite3.connect(target)
    try:
        src.backup(dst)
        if dst.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
            raise RuntimeError("Backup integrity failed")
    finally:
        dst.close()
        src.close()


def config(sha):
    path = ROOT / sha
    return f"""[Service]
WorkingDirectory={path}
ExecStart=
ExecStart=/opt/node-24/bin/node {path}/server/index.mjs
EnvironmentFile={path}/release.env
"""


def switch(contents):
    if contents is None:
        DROP.unlink(missing_ok=True)
    else:
        DROP.parent.mkdir(parents=True, exist_ok=True)
        tmp = DROP.with_suffix(".tmp")
        tmp.write_text(contents)
        tmp.replace(DROP)
    subprocess.run(["systemctl", "daemon-reload"], check=True)
    subprocess.run(["systemctl", "restart", "asli"], check=True)


def healthy(sha):
    for _ in range(20):
        try:
            with urlopen("http://127.0.0.1:8787/tamin-poshtibani/api/health", timeout=4) as r:
                body = json.load(r)
                if body.get("ok") and body.get("schema") and r.headers.get("X-Asli-Revision") == sha:
                    return True
        except (OSError, ValueError):
            pass
        time.sleep(1)
    return False


def publish():
    previous = DROP.read_text() if DROP.exists() else None
    sha = head()
    if previous == config(sha):
        return
    if (ROOT / ("failed-" + sha)).exists() or not passed(sha):
        print("Waiting for a tested revision", sha)
        return
    ROOT.mkdir(mode=0o755, parents=True, exist_ok=True)
    stage(sha)
    path = ROOT / sha
    (path / "release.env").write_text(f"ASLI_REVISION={sha}\nASSETS_DIRECTORY={path}/frontend\nSITE_ORIGIN={ORIGIN}\n")
    backup()
    if head() != sha or not passed(sha):
        return
    try:
        switch(config(sha))
        if not healthy(sha):
            raise RuntimeError("Release health check failed")
    except Exception:
        (ROOT / ("failed-" + sha)).touch()
        switch(previous)
        raise
    print("Published", sha, ORIGIN)
    # Retain the current and previous releases. Never remove the original /opt/asli.
    for folder in ROOT.iterdir():
        if SHA.fullmatch(folder.name) and folder.is_dir() and folder != path and str(folder) not in (previous or ""):
            shutil.rmtree(folder)
    for snapshot in sorted(BACKUPS.glob("before-*.sqlite"), reverse=True)[5:]:
        snapshot.unlink()


if __name__ == "__main__":
    import fcntl
    os.umask(0o022)
    with open("/run/asli-release.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        publish()
