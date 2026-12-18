"""Fixtures for the hardware-in-the-loop UI test: the rig backend and the UI's dev server (started unless already
running), Hamish on the AD2, a read-only backend client, and Edge at the rig screen's size. See e2e/README.md."""
from __future__ import annotations

import os
import shutil
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

E2E = Path(__file__).resolve().parent
ROOT = E2E.parent
sys.path.insert(0, str(E2E))
for stream in (sys.stdout, sys.stderr):   # the log is UTF-8 (µ, ≥, ·), whatever the Windows code page
    stream.reconfigure(encoding="utf-8", errors="replace")

from harness.backend import Backend  # noqa: E402
from harness.findings import Findings  # noqa: E402

BACKEND_PORT = int(os.environ.get("BACKEND_PORT", 8090))   # 8080 is NI's web server on the rig computer
UI_PORT = int(os.environ.get("UI_PORT", 5174))
SESSIONS_DIR = Path(os.environ.get("E2E_SESSIONS_DIR", E2E / ".sessions"))
RESULTS = E2E / "results"
WIN = sys.platform == "win32"


def _open(port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) == 0


def _wait(port: int, proc: subprocess.Popen, log: Path, timeout_s: float) -> None:
    end = time.monotonic() + timeout_s
    while time.monotonic() < end:
        if _open(port):
            return
        if proc.poll() is not None:
            raise RuntimeError(f"exited with {proc.returncode}; see {log}:\n{log.read_text(errors='replace')[-3000:]}")
        time.sleep(0.5)
    raise RuntimeError(f"not listening on :{port} after {timeout_s:g} s; see {log}")


@pytest.fixture(scope="session")
def servers():
    """The rig backend on BACKEND_PORT and Vite on UI_PORT, each reused if something already listens there."""
    RESULTS.mkdir(parents=True, exist_ok=True)
    SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
    started: list[subprocess.Popen] = []
    if not _open(BACKEND_PORT):
        exe = ROOT / "backend" / ".venv" / ("Scripts/antinode-trial-rig.exe" if WIN else "bin/antinode-trial-rig")
        log = RESULTS / "rig.log"
        # Its own process group, so Ctrl+Break reaches it alone and it shuts down properly (outputs off, DS5
        # disabled, links closed): killed outright, it left the DS5 latched in "output offset" (rig 2026-12-18).
        p = subprocess.Popen([str(exe), "--port", str(BACKEND_PORT), "--data-dir", str(SESSIONS_DIR),
                              "--allow-origin", f"http://127.0.0.1:{UI_PORT}"],
                             cwd=ROOT / "backend", stdout=log.open("w"), stderr=subprocess.STDOUT,
                             creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if WIN else 0)
        p.graceful = True  # type: ignore[attr-defined]
        started.append(p)
        _wait(BACKEND_PORT, p, log, 120)
    else:
        print(f"reusing the backend on :{BACKEND_PORT}; its session files must be in {SESSIONS_DIR}")
    if not _open(UI_PORT):
        log = RESULTS / "vite.log"
        npx = shutil.which("npx") or "npx"
        p = subprocess.Popen([npx, "vite", "--port", str(UI_PORT), "--strictPort", "--host", "127.0.0.1"], cwd=ROOT,
                             env={**os.environ, "BACKEND_URL": f"http://127.0.0.1:{BACKEND_PORT}"},
                             stdout=log.open("w"), stderr=subprocess.STDOUT, shell=WIN)
        started.append(p)
        _wait(UI_PORT, p, log, 120)
    yield {"backend": f"http://127.0.0.1:{BACKEND_PORT}", "ui": f"http://127.0.0.1:{UI_PORT}", "sessions": SESSIONS_DIR}
    for p in reversed(started):
        if getattr(p, "graceful", False):
            p.send_signal(signal.CTRL_BREAK_EVENT if WIN else signal.SIGINT)
            try:
                p.wait(timeout=20)
                continue
            except subprocess.TimeoutExpired:
                print(f"backend did not stop in 20 s after {'Ctrl+Break' if WIN else 'SIGINT'}: killing it")
        if WIN:
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(p.pid)], capture_output=True)
        else:
            p.terminate()


@pytest.fixture(scope="session")
def hamish():
    from harness.hamish import Hamish
    h = Hamish.connect()
    yield h
    h.close()


@pytest.fixture(scope="session")
def backend(servers):
    return Backend(servers["backend"])


@pytest.fixture(scope="session")
def findings():
    f = Findings()
    yield f
    f.write(RESULTS / "findings.md")
    print(f"\nfindings: {RESULTS / 'findings.md'} · {len(f.failed)} failed")


CHANGES = ("ApplyProgram", "StartStimulation", "StopStimulation", "UpdateSession", "CreateSession", "EndSession",
           "ConfirmCheck", "AcknowledgeAlert")


def _log_api(log: list, r) -> None:
    """Every refusal or error the UI gets back from a call that changes something, as (time, call, text)."""
    name = r.url.rsplit("/", 1)[-1]
    if name not in CHANGES:
        return
    try:
        if r.status != 200:
            log.append((time.time(), name, f"HTTP {r.status}: {r.text()[:300]}"))
        elif name == "ApplyProgram":
            from antinode.trial.v1 import control_pb2
            resp = control_pb2.ApplyProgramResponse.FromString(r.body())
            if resp.WhichOneof("result") == "refused":
                log.append((time.time(), name, "refused: " + "; ".join(v.description for v in resp.refused.violations)))
    except Exception as e:  # noqa: BLE001 - a body that went with the page
        log.append((time.time(), name, f"(not read: {e})"))
    else:
        if log and log[-1][0] > time.time() - 0.01:
            print(f"  api  {log[-1][1]}: {log[-1][2]}")


@pytest.fixture()
def page(servers):
    """Edge, as on the rig (2560 × 1600 at 200 %, full screen), with console errors collected on page.errors."""
    headed = os.environ.get("HEADED", "") not in ("", "0")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.environ.get("BROWSER_CHANNEL", "msedge"), headless=not headed)
        ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=2, has_touch=True,
                                  color_scheme="light", base_url=servers["ui"])
        ctx.tracing.start(screenshots=True, snapshots=True)
        pg = ctx.new_page()
        pg.errors = []  # type: ignore[attr-defined]
        pg.api_log = []  # type: ignore[attr-defined]
        pg.on("response", lambda r: _log_api(pg.api_log, r))
        pg.on("console", lambda m: m.type == "error" and pg.errors.append(m.text))
        pg.on("pageerror", lambda e: pg.errors.append(str(e)))
        try:
            yield pg
        finally:
            ctx.tracing.stop(path=str(RESULTS / "trace.zip"))
            ctx.close()
            browser.close()
