"""Hamish, the AD2 patient simulator on the stim-amp-test-interface PCB, as the test's patient and ground truth.

The AD2 is held for the whole run; a background thread records every stimulus it detects, with a run-wide
sequence number, so a test step can ask "what did the rig deliver since I tapped that?".
"""
from __future__ import annotations

import dataclasses
import threading
import time
from typing import Callable

from ad2sim import protocol as p
from ad2sim.sim import Patient, Recruitment, Response, Simulator, Stimulus

# Snapshot sample period: 10.07 us does not alias a 0.8-1 MHz carrier to DC (Hamish 2ecfb75), and the 64 samples
# before detection cover 644 us, so a whole electrical pulse falls inside the window.
SNAP_PERIOD_S = 1007 / p.CLK_HZ

# The model patient. ECAP on W1 → amplifier channel 1 (the rig's SNAP channel), CMAP on W2 → channel 2 (CMAP).
# Thresholds are phase-1 charge: with the rig's 200 µs pulses, 0.5 µC is 2.5 mA and 0.7 µC is 3.5 mA, so neither
# response shows at 1 mA and both are near full at 6 mA. Latencies and durations sit inside the rig's default
# measurement windows (SNAP 2.2-3.4 ms, CMAP 2.6-6.0 ms).
PATIENT = Patient(
    ecap=Response("biphasic", duration_s=0.8e-3, latency_s=2.4e-3, amplitude_uV=40,
                  recruitment=Recruitment(threshold=0.5, slope=0.08)),
    cmap=Response("triphasic", duration_s=3e-3, latency_s=2.8e-3, amplitude_uV=300,
                  recruitment=Recruitment(threshold=0.7, slope=0.1)),
    max_charge_uC=4.0,
)


@dataclasses.dataclass
class Seen:
    """A stimulus Hamish detected, with what the test needs beside ad2sim's own fields."""
    seq: int
    host_time: float              # when it reached this process, Unix seconds
    s: Stimulus
    first_phase_sign: int         # +1 / -1: sign of CH1's first phase; 0 if no sample was above 0.5 mA

    def __getattr__(self, name):  # seen.charge_uC etc.
        return getattr(self.s, name)


class Hamish:
    def __init__(self, sim: Simulator):
        self.sim = sim
        self.seen: list[Seen] = []
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self._seq = 0
        self.error: BaseException | None = None

    @classmethod
    def connect(cls) -> "Hamish":
        # Loads the committed bitstream if the AD2 is not running it (SHA-256 checked; Hamish CLAUDE.md, P4).
        sim = Simulator.connect(load="if-needed", log=lambda *a: print("hamish:", *a))
        sim.snapshot(SNAP_PERIOD_S)
        h = cls(sim)
        h.load(PATIENT)
        return h

    # ── recording ─────────────────────────────────────────────────────────────
    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self.sim._stop.clear()

        def run():
            try:
                for s in self.sim.stimuli(None, waveforms=True):
                    stim = s.waveform.get("stim_mA", [])
                    above = [v for v in stim if abs(v) > 0.5]
                    sign = (1 if above[0] > 0 else -1) if above else 0
                    s.waveform = {}
                    with self._lock:
                        self._seq += 1
                        self.seen.append(Seen(self._seq, time.time(), s, sign))
            except BaseException as e:  # noqa: BLE001 - surfaced by check_alive()
                self.error = e
        self._thread = threading.Thread(target=run, name="hamish", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        if self._thread:
            self.sim._stop.set()
            self._thread.join(timeout=3)
            self._thread = None
            self.sim._stop.clear()

    def check_alive(self) -> None:
        if self.error:
            raise RuntimeError(f"Hamish stopped recording: {self.error!r}")

    def load(self, patient: Patient) -> None:
        self.stop()
        try:
            self.sim.load(patient)
            self.sim.outputs_on()
        finally:
            self.start()

    # ── queries ───────────────────────────────────────────────────────────────
    def mark(self) -> int:
        with self._lock:
            return self._seq

    def since(self, mark: int, pred: Callable[[Seen], bool] = lambda s: True) -> list[Seen]:
        with self._lock:
            return [s for s in self.seen if s.seq > mark and pred(s)]

    def wait(self, mark: int, n: int, timeout_s: float, pred: Callable[[Seen], bool] = lambda s: True) -> list[Seen]:
        end = time.monotonic() + timeout_s
        while time.monotonic() < end:
            self.check_alive()
            got = self.since(mark, pred)
            if len(got) >= n:
                return got
            time.sleep(0.2)
        return self.since(mark, pred)

    def close(self) -> None:
        self.stop()
        self.sim.close()      # outputs 0 V, participant input released


def electrical(s: Seen) -> bool:
    return s.kind == "electrical"


def ultrasound(s: Seen) -> bool:
    return s.kind == "ultrasound"
