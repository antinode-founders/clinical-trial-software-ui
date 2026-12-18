"""Every comparison a run makes, kept for a report. A hardware run is long, so one wrong value must not hide the
rest: a failed check is recorded and the run goes on; the test fails at its end if any check failed."""
from __future__ import annotations

import datetime
import math
from dataclasses import dataclass
from pathlib import Path


@dataclass
class Finding:
    area: str
    check: str
    ok: bool | None          # None: a note, nothing checked
    expected: str
    actual: str


def _fmt(v) -> str:
    if isinstance(v, float):
        return "nan" if math.isnan(v) else f"{v:.4g}"
    return str(v)


class Findings:
    def __init__(self):
        self.items: list[Finding] = []
        self.area = ""

    def check(self, check: str, ok: bool, expected, actual) -> bool:
        self.items.append(Finding(self.area, check, bool(ok), _fmt(expected), _fmt(actual)))
        print(("  ok   " if ok else "  FAIL ") + f"{self.area} · {check}: expected {_fmt(expected)}, got {_fmt(actual)}")
        return bool(ok)

    def equal(self, check: str, actual, expected) -> bool:
        return self.check(check, actual == expected, expected, actual)

    def near(self, check: str, actual: float, expected: float, rel: float = 0.0, abs_: float = 0.0) -> bool:
        ok = actual is not None and math.isfinite(actual) and abs(actual - expected) <= abs_ + rel * abs(expected)
        tol = " ".join(t for t in (f"±{rel * 100:.0f} %" if rel else "", f"±{abs_:g}" if abs_ else "") if t)
        return self.check(check, ok, f"{_fmt(expected)} {tol}", actual)

    def note(self, check: str, detail: str) -> None:
        self.items.append(Finding(self.area, check, None, "", detail))
        print(f"  note {self.area} · {check}: {detail}")

    @property
    def failed(self) -> list[Finding]:
        return [f for f in self.items if f.ok is False]

    def markdown(self) -> str:
        esc = lambda s: str(s).replace("|", "\\|").replace("\n", " ")  # noqa: E731
        row = lambda f: f"| {'✓' if f.ok else 'ℹ' if f.ok is None else '✗'} | {f.area} | {esc(f.check)} | {esc(f.expected)} | {esc(f.actual)} |"  # noqa: E731
        head = "| | Area | Check | Expected | Actual |\n|---|---|---|---|---|"
        checks = [f for f in self.items if f.ok is not None]
        out = ["# UI hardware-in-the-loop run", "",
               f"{datetime.datetime.now().isoformat(timespec='seconds')} · {len(checks)} checks · "
               f"{len(self.failed)} failed · {len(self.items) - len(checks)} notes", ""]
        if self.failed:
            out += ["## Failed", "", head, *map(row, self.failed), ""]
        out += ["## Everything", "", head, *map(row, self.items), ""]
        return "\n".join(out)

    def write(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(self.markdown(), encoding="utf-8")
