"""The whole clinical workflow on the rig, through every UI control, with Hamish as the patient.

Each phase taps the UI as an operator would, then checks three things against each other:
  - what the UI shows,
  - what the backend reports (read-only),
  - what Hamish measured at the PCB: current, charge, pulse width and polarity on CH1, ultrasound drive on CH2,
    timing on its 10 ns clock, and the responses it played back into the amplifier.
Every comparison goes into e2e/results/findings.md; the test fails at the end if any did.
"""
from __future__ import annotations

import hashlib
import math
import re
import statistics
import time

import pytest
from playwright.sync_api import Page, expect

from harness.backend import Backend, measure, pb, session_pb2
from harness.findings import Findings
from harness.hamish import PATIENT, Hamish, electrical, ultrasound
from harness.ui import Ui

SNAP, CMAP = "snap_digit_v", "cmap_adm"
SHOTS = None  # set in the test: where screenshots go
FINDINGS: Findings | None = None

# Peak-to-peak of each template at gain 1, in units of its amplitude (ad2sim.sim.shape_samples): the biphasic sine
# swings ±1; the triphasic sin²(πt)·sin(3πt), normalised to peak 1, swings less below than above.
def _pp(shape: str) -> float:
    n = 2000
    xs = [(k + 0.5) / n for k in range(n)]
    if shape == "biphasic":
        ys = [math.sin(2 * math.pi * t) for t in xs]
    else:
        ys = [math.sin(math.pi * t) ** 2 * math.sin(3 * math.pi * t) for t in xs]
    pk = max(abs(y) for y in ys)
    return (max(ys) - min(ys)) / pk


ECAP_PP, CMAP_PP = _pp("biphasic"), _pp("triphasic")


# ── helpers ──────────────────────────────────────────────────────────────────
def started(trial) -> float:
    return trial.started_at.seconds + trial.started_at.nanos / 1e9


def pair(trials, stims, tol_s=0.15):
    """Matches trials to Hamish's electrical stimuli by time, after taking out the median delay between them."""
    if not trials or not stims:
        return []
    deltas = []
    for t in trials:
        s = min(stims, key=lambda s: abs(s.host_time - started(t)))
        deltas.append(s.host_time - started(t))
    lag = statistics.median(deltas)
    out = []
    for t in trials:
        s = min(stims, key=lambda s: abs(s.host_time - started(t) - lag))
        if abs(s.host_time - started(t) - lag) <= tol_s:
            out.append((t, s))
    return out


def shot(ui: Ui, name: str, f: Findings) -> None:
    """Screenshot, and the rig screen's no-scroll rule."""
    ui.page.screenshot(path=str(SHOTS / f"{len(list(SHOTS.glob('*.png'))):02d}-{name}.png"))
    o = ui.page_overflow()
    f.check(f"{name}: no page scroll", o["x"] <= 1 and o["y"] <= 1, "0 × 0 px", f"{o['x']} × {o['y']} px")
    panes = ui.overflowing_panes()
    f.check(f"{name}: no pane needs scrolling", not panes, "none", "; ".join(panes) or "none")


def wait_current(rec, after: int, ua: int, timeout_s: float = 40):
    """Waits until trials deliver `ua` (the ramp gets there a step a trial); returns the trial number reached."""
    got = rec.wait(after, 1, timeout_s, lambda t: t.HasField("stimulus_current_ua") and t.stimulus_current_ua == ua)
    return got[0].trial_number if got else rec.last


def set_current(ui: Ui, backend: Backend, ma: float, timeout_s: float = 40) -> int:
    """Taps ▲ or ▼ until the program's current is `ma`; returns it in µA."""
    target = round(ma * 1000)
    end = time.monotonic() + timeout_s
    p = backend.applied()
    while p.stimulation.electrical.amplitude_ua != target and time.monotonic() < end:
        cur = p.stimulation.electrical.amplitude_ua
        arrow = ui.raise_("current") if cur < target else ui.lower("current")
        waited = time.monotonic()
        while arrow.evaluate("e => e.disabled") and time.monotonic() - waited < 10:
            time.sleep(0.2)
        if time.monotonic() - waited > 2 and FINDINGS:
            FINDINGS.note("current arrow disabled for a while", f"{time.monotonic() - waited:.1f} s before it could be tapped")
        if arrow.evaluate("e => e.disabled"):   # natively disabled; a greyed (aria-disabled) arrow is still tapped
            break
        arrow.click(force=arrow.get_attribute("aria-disabled") == "true")
        p = backend.wait_program(lambda q: q.stimulation.electrical.amplitude_ua != cur, 5)
        time.sleep(0.4)
        if p.stimulation.electrical.amplitude_ua == cur and FINDINGS:
            FINDINGS.note("current arrow did nothing", ui.stim_why.inner_text() if ui.stim_why.count() else "no reason shown")
    return p.stimulation.electrical.amplitude_ua


def set_ultrasound(ui: Ui, backend: Backend, permille: int, timeout_s: float = 40) -> int:
    end = time.monotonic() + timeout_s
    p = backend.applied()
    while p.stimulation.ultrasound.amplitude_permille != permille and time.monotonic() < end:
        cur = p.stimulation.ultrasound.amplitude_permille
        arrow = ui.raise_("ultrasound") if cur < permille else ui.lower("ultrasound")
        waited = time.monotonic()
        while arrow.evaluate("e => e.disabled") and time.monotonic() - waited < 10:
            time.sleep(0.2)
        if time.monotonic() - waited > 2 and FINDINGS:
            FINDINGS.note("ultrasound arrow disabled for a while", f"{time.monotonic() - waited:.1f} s before it could be tapped")
        if arrow.evaluate("e => e.disabled"):   # natively disabled; a greyed (aria-disabled) arrow is still tapped
            break
        arrow.click(force=arrow.get_attribute("aria-disabled") == "true")
        p = backend.wait_program(lambda q: q.stimulation.ultrasound.amplitude_permille != cur, 5)
        time.sleep(0.4)
        if p.stimulation.ultrasound.amplitude_permille == cur and FINDINGS:
            FINDINGS.note("ultrasound arrow did nothing", ui.stim_why.inner_text() if ui.stim_why.count() else "no reason shown")
    return p.stimulation.ultrasound.amplitude_permille


def tap(ui: Ui, backend: Backend, control, done, timeout_s: float = 8):
    """Taps a settings control and waits for the backend to apply it (validate 120 ms + apply 250 ms). A control the
    backend would refuse is greyed but still tappable, to say why: that reason goes into the findings."""
    blocked = control.get_attribute("aria-disabled") == "true"
    control.click(force=blocked)
    p = backend.wait_program(done, 2 if blocked else timeout_s)
    time.sleep(0.4)   # the UI takes the applied program; a tap before that is lost (see "tap race")
    if not done(p):
        why = ui.toast.inner_text() if ui.toast.is_visible() else ui.stim_why.inner_text() if ui.stim_why.count() else ""
        if FINDINGS:
            FINDINGS.note("control not applied", f"{control}: {'greyed · ' if blocked else ''}{why or 'no reason shown'}")
        ui.dismiss_toast()
    return p


def settle(rec, n: int = 4, timeout_s: float = 15) -> int:
    """Lets `n` trials run under the latest program; returns the trial number before them."""
    start = rec.last
    rec.wait(start, n, timeout_s)
    return start


# ── the test ─────────────────────────────────────────────────────────────────
def test_clinical_workflow(page: Page, servers, backend: Backend, hamish: Hamish, findings: Findings, tmp_path):
    global SHOTS, FINDINGS
    FINDINGS = findings
    from conftest import RESULTS
    SHOTS = RESULTS / "screens"
    SHOTS.mkdir(parents=True, exist_ok=True)
    for old in SHOTS.glob("*.png"):
        old.unlink()
    ui, f = Ui(page), findings
    try:
        _run(ui, f, backend, hamish, servers)
    finally:
        # Ended early with trials running: STOP, so the backend zeroes the outputs and turns the DS5 off before
        # the fixtures stop it (a killed backend left the DS5 latched in "output offset", rig 2026-12-18).
        try:
            if ui.stop.is_visible():
                ui.stop.click(timeout=5000)
                expect(ui.start).to_be_visible(timeout=15_000)
        except Exception as e:  # noqa: BLE001
            print("could not STOP at the end:", e)
        f.area = "Console"
        f.check("no console errors", not page.errors, "none", " | ".join(page.errors[:5]) or "none")
        f.area = "Backend answers"
        for _, call, text in page.api_log:
            f.note(call, text)
    assert not f.failed, f"{len(f.failed)} checks failed; see e2e/results/findings.md"


def _run(ui: Ui, f: Findings, backend: Backend, hamish: Hamish, servers):
    page = ui.page
    caps = backend.capabilities()

    # ── 0. Start ─────────────────────────────────────────────────────────────
    f.area = "Start"
    page.goto("/")
    info = backend.info()
    expect(ui.header.locator(".eyebrow")).to_have_text(info.rig_name, timeout=20_000)
    f.check("header shows the backend's rig name", True, info.rig_name, ui.header.locator(".eyebrow").inner_text())
    ui.take_control()
    f.check("Safety chain ready tag", ui.header.get_by_text("Safety chain ready").is_visible(), "visible",
            ui.header.locator(".tag").all_inner_texts())
    if backend.active():   # a session left open by an earlier run: end it through the UI
        f.note("stale session", "a session was open; ended it through × → End session")
        ui.button("End or restart the session").click()
        ui.button("End session", ui.left).click()
        ui.button("Open the next session").click(timeout=30_000)

    # ── 1. Hardware checks ───────────────────────────────────────────────────
    f.area = "1 Hardware checks"
    ui.expect_step("Hardware checks")
    f.check("Start trials disabled before set-up", ui.start.is_disabled(), "disabled", "enabled" if ui.start.is_enabled() else "disabled")
    f.check("no stimulation pane before set-up", ui.stim.count() == 0, "absent", f"{ui.stim.count()} found")
    group = ui.radiogroup("Transducer fitted")
    options = group.get_by_role("radio")
    f.equal("one choice per transducer the backend lists", options.count(), len(caps.transducers))
    for i in reversed(range(options.count())):   # every choice, ending on the first (900 kHz)
        options.nth(i).click()
        f.equal(f"transducer {i + 1} selects", options.nth(i).get_attribute("aria-checked"), "true")
    shot(ui, "open-session", f)
    ui.button("Open session").click()
    expect(ui.header).to_contain_text("Session ", timeout=10_000)
    session = backend.active()
    assert session, "Open session did not open one"
    f.equal("session opened with the chosen transducer", session.metadata.transducer_id, caps.transducers[0].transducer_id)
    expect(ui.header).to_contain_text(session.session_code)
    f.check("header shows the backend's session code", True, session.session_code, ui.header.inner_text().split("\n")[1])
    from harness.backend import Recorder
    rec = Recorder(servers["backend"], session.session_id)

    run_all = ui.data.get_by_role("button", name=re.compile(r"^(Run all checks|Run all again|Start all again)$"))
    run_all.click()
    end = time.monotonic() + 180
    pressed_at = 0.0
    while time.monotonic() < end:
        # The push-button check asks the operator to press: Hamish presses DIO2 → PCB U1 → DAQ PFI2.
        if ui.data.locator(".checkline [role=status]").count() and time.monotonic() - pressed_at > 2:
            hamish.sim.press(0.2)
            pressed_at = time.monotonic()
        for done in ui.data.get_by_role("button", name="Done", exact=True).all():
            done.click()
        if run_all.inner_text() == "Run all again" and not ui.data.locator(".lt.big.run").count():
            break
        time.sleep(0.3)
    cards = ui.data.locator("section.checkcard")
    states = {}
    for i in range(cards.count()):
        card = cards.nth(i)
        name = card.locator("h2").inner_text()
        look = card.locator(".lt.big").get_attribute("aria-label")
        result = " / ".join(card.locator(".checkline .mono").all_inner_texts())
        states[name] = look
        f.check(f"{name}", look in ("ok", "warn"), "pass (or review)", f"{look}: {result}")
    shot(ui, "checks", f)
    # A failed instrument is run again, as an operator would; its first failure stays in the findings.
    for attempt in (1, 2):
        failed = [k for k, v in states.items() if v not in ("ok", "warn")]
        if not failed:
            break
        for name in failed:
            card = cards.filter(has=ui.page.locator("h2", has_text=name))
            ui.button(f"Run the {name} checks again").click()
            expect(card.locator(".lt.big")).not_to_have_attribute("aria-label", "run", timeout=60_000)
            end = time.monotonic() + 30
            while card.locator(".lt.big").get_attribute("aria-label") in ("run", "act", "") and time.monotonic() < end:
                if card.locator(".checkline [role=status]").count():
                    hamish.sim.press(0.2)
                time.sleep(0.5)
            states[name] = card.locator(".lt.big").get_attribute("aria-label")
            result = " / ".join(card.locator(".checkline .mono").all_inner_texts())
            f.check(f"{name}, run again ({attempt})", states[name] in ("ok", "warn"), "pass (or review)", f"{states[name]}: {result}")
    summary = ui.data.locator(".stepbody .mono").first.inner_text()
    f.check("summary counts the checks shown", re.match(r"\d+ of \d+ checks passed on \d+ instruments", summary) is not None,
            "“N of M checks passed on K instruments”", summary)
    if cards.count():   # one instrument again: the others keep their results
        first = cards.first.locator("h2").inner_text()
        others = {k: v for k, v in states.items() if k != first}
        ui.button(f"Run the {first} checks again").click()
        expect(cards.first.locator(".lt.big")).not_to_have_attribute("aria-label", "run", timeout=60_000)
        kept = {cards.nth(i).locator("h2").inner_text(): cards.nth(i).locator(".lt.big").get_attribute("aria-label")
                for i in range(1, cards.count())}
        f.equal(f"Run again on {first} leaves the other results", kept, others)
    session = backend.active()
    if session.state == session_pb2.SESSION_STATE_CHECKING:
        pytest.fail(f"the rig's checks did not pass, so nothing can be stimulated: {states}")
    expect(ui.next).to_be_enabled()
    ui.next.click()

    # ── 2. Screening and consent ─────────────────────────────────────────────
    f.area = "2 Screening"
    ui.expect_step("Clinical screening")
    items = ui.data.locator("button.checkitem")
    f.equal("ten screening items (eight exclusions, two consent)", items.count(), 10)
    f.check("Next waits for every tick", ui.next.is_disabled(), "disabled", "enabled" if ui.next.is_enabled() else "disabled")
    for i in range(items.count()):
        items.nth(i).click()
        expect(items.nth(i)).to_have_attribute("aria-pressed", "true")
    m = backend.active().metadata
    f.check("backend records screened and consent", m.screened and m.consent_recorded, "both true",
            f"screened {m.screened} · consent {m.consent_recorded}")
    items.nth(0).click()   # untick: screened goes false again and Next closes
    time.sleep(0.5)
    f.equal("unticking an exclusion clears screened", backend.active().metadata.screened, False)
    f.check("Next closes again", ui.next.is_disabled(), "disabled", "enabled" if ui.next.is_enabled() else "disabled")
    items.nth(0).click()
    time.sleep(0.5)
    audio = ui.data.get_by_role("button", name=re.compile("audio"))
    for want in (True, False, True):
        audio.click()
        time.sleep(0.5)
        f.equal(f"audio consent {'given' if want else 'withdrawn'} reaches the backend", backend.active().metadata.audio_consent, want)
    f.equal("audio button says what it will do", audio.inner_text(), "Withdraw audio consent")
    shot(ui, "screening", f)
    ui.next.click()

    # ── 3.1-3.2 Session code and arm, and going back ─────────────────────────
    f.area = "3.1 Session code"
    ui.expect_step("Write down the session code")
    f.equal("big code is the backend's", ui.data.locator(".bigcode").inner_text(), session.session_code)
    f.check("stimulation pane shows from set-up", ui.stim.is_visible(), "visible", ui.stim.count())
    shot(ui, "code", f)
    ui.next.click()
    f.area = "3.2 Arm"
    ui.expect_step("Which arm?")
    f.check("Next waits for an arm", ui.next.is_disabled(), "disabled", "enabled" if ui.next.is_enabled() else "disabled")
    for arm, name in ((session_pb2.ARM_LEFT, "Left arm"), (session_pb2.ARM_RIGHT, "Right arm")):
        ui.radio("Arm", name).click()
        expect(ui.header).to_contain_text(name)
        f.equal(f"{name} reaches the backend", backend.active().metadata.arm, arm)
    shot(ui, "arm", f)
    ui.next.click()
    ui.expect_step("Apply the SNAP electrodes")
    ui.workflow_step("3.1 Session code").click()       # going back asks first
    f.check("going back asks first", ui.left.get_by_text("Every step after it will have to be done again").is_visible(), "asked", "")
    ui.button("Cancel", ui.left).click()
    ui.expect_step("Apply the SNAP electrodes")
    ui.workflow_step("3.1 Session code").click()
    ui.button("Go back", ui.left).click()
    ui.expect_step("Write down the session code")
    ui.next.click()
    ui.expect_step("Which arm?")
    f.check("the arm is kept after going back", ui.next.is_enabled(), "Next open", "closed" if ui.next.is_disabled() else "open")
    ui.next.click()

    # ── 3.3-3.4 SNAP and CMAP electrodes: trials run, nothing is delivered ───
    f.area = "3.3 SNAP electrodes"
    ui.expect_step("Apply the SNAP electrodes")
    p = backend.wait_program(lambda q: q.stimulation.electrical.output == pb.ELECTRICAL_OUTPUT_OFF)
    f.equal("entering the step switches the stimulator off", p.stimulation.electrical.output, pb.ELECTRICAL_OUTPUT_OFF)
    f.equal("current bar says OFF", ui.bar_output("Current").inner_text(), "OFF")
    f.check("current arrows disabled in this step", ui.raise_("current").is_disabled(), "disabled", "disabled" if ui.raise_("current").is_disabled() else "enabled")
    hamish.sim.auto_press(0.1, after_s=0.3)            # the participant presses after every electrical stimulus
    mark, t0 = hamish.mark(), rec.last
    ui.start.click()
    expect(ui.stop).to_be_visible(timeout=10_000)
    got = rec.wait(t0, 6, 20)
    f.check("trials run", len(got) >= 6, "≥ 6 trials", len(got))
    stims = hamish.since(mark)
    f.equal("Hamish sees no stimulus while the stimulator is off", len(stims), 0)
    sweeps = rec.sweeps_of(SNAP, t0)
    if sweeps:
        dig = backend.applied().measurement.digitiser
        f.equal("SNAP sweeps at the program's sample rate", sweeps[-1].sample_rate_hz, dig.sample_rate_hz)
        f.equal("SNAP sweeps start at −pre-stimulus", sweeps[-1].first_sample_us, -dig.pre_stimulus_us)
    else:
        f.check("SNAP sweeps arrive", False, "sweeps", "none")
    f.check("only the SNAP clipping light shows", ui.light("SNAP clipping").is_visible() and not ui.light("CMAP clipping").is_visible(),
            "SNAP only", ui.footer.locator(".light").all_inner_texts())
    shot(ui, "snap", f)
    ui.skip.click()
    ui.expect_step("Apply the CMAP electrodes")
    f.equal("Skip marks the step skipped", ui.workflow_step("3.3").locator(".lt").get_attribute("aria-label"), "skipped")
    ui.back.click()
    ui.expect_step("Apply the SNAP electrodes")
    try:
        expect(ui.next).to_be_enabled(timeout=15_000)
        f.check("Next opens once SNAP does not clip", True, "open", "open")
    except AssertionError:
        f.check("Next opens once SNAP does not clip", False, "open", ui.data.locator(".steptext").all_inner_texts())
        ui.skip.click()
    else:
        ui.next.click()
    f.area = "3.4 CMAP electrodes"
    ui.expect_step("Apply the CMAP electrodes")
    f.check("both clipping lights show", ui.light("SNAP clipping").is_visible() and ui.light("CMAP clipping").is_visible(),
            "SNAP and CMAP", ui.footer.locator(".light").all_inner_texts())
    shot(ui, "cmap", f)
    try:
        expect(ui.next).to_be_enabled(timeout=15_000)
        ui.next.click()
    except AssertionError:
        f.check("Next opens once CMAP does not clip", False, "open", ui.data.locator(".steptext").all_inner_texts())
        ui.skip.click()

    # ── 3.5 Locate: current delivered, responses recruited ───────────────────
    f.area = "3.5 Locate"
    ui.expect_step("Locate the ulnar nerve")
    p = backend.wait_program(lambda q: q.stimulation.electrical.output == pb.ELECTRICAL_OUTPUT_ON)
    f.equal("entering the step enables the stimulator", p.stimulation.electrical.output, pb.ELECTRICAL_OUTPUT_ON)
    f.equal("at 0 mA", p.stimulation.electrical.amplitude_ua, 0)
    ua = set_current(ui, backend, 6.0)
    f.equal("▲ raises the program's current to 6 mA", ua, 6000)
    f.equal("current bar shows 6.0", ui.bar_value("Current").inner_text(), "6.0")
    mark, t0 = hamish.mark(), rec.last
    at6 = wait_current(rec, t0, 6000, 40)
    full = rec.wait(at6 - 1, 8, 20, lambda t: t.stimulus_current_ua == 6000)
    ramp = rec.after(t0)
    stims = hamish.since(mark, electrical)
    pw = backend.applied().stimulation.electrical.pulse_width_us
    pairs = pair([t for t in ramp if t.stimulus_current_ua >= 1000], stims)
    f.check("every trial ≥ 1 mA reaches the PCB", len(pairs) == len([t for t in ramp if t.stimulus_current_ua >= 1000]),
            len([t for t in ramp if t.stimulus_current_ua >= 1000]), len(pairs))
    if pairs:
        ratio_i = [s.peak_mA / (t.stimulus_current_ua / 1000) for t, s in pairs]
        ratio_q = [s.charge_uC / (t.stimulus_current_ua / 1000 * pw / 1000) for t, s in pairs]
        f.near("peak current / programmed, median", statistics.median(ratio_i), 1.0, 0.05)
        f.near("charge / (I × pulse width), median", statistics.median(ratio_q), 1.0, 0.05)
        worst = max(pairs, key=lambda ts: abs(ts[1].peak_mA - ts[0].stimulus_current_ua / 1000))
        f.near("worst trial's peak current (mA)", worst[1].peak_mA, worst[0].stimulus_current_ua / 1000, 0.05, 0.15)
        f.near("pulse width seen (both phases, µs)", statistics.median(s.width_s for _, s in pairs) * 1e6, 2 * pw, 0, 25)
        presses = [t.participant_presses for t, _ in pairs]
        f.check("one participant press per stimulus (Hamish auto-press → DAQ)", presses.count(1) >= 0.9 * len(presses),
                "1 per trial", f"{presses[:12]}")
    full_pairs = pair(full, stims)
    snap_amp = cmap_amp = float("nan")
    if full_pairs:
        hs = [s for _, s in full_pairs]
        f.near("Hamish ECAP at 6 mA (µV, ~full recruitment)", statistics.median(s.ecap_uV for s in hs), PATIENT.ecap.amplitude_uV, 0.05)
        snap = [measure(t, SNAP) for t, _ in full_pairs]
        cmap = [measure(t, CMAP) for t, _ in full_pairs]
        snap_amp = statistics.median(m.amplitude for m in snap if m and not m.rejected) if any(m and not m.rejected for m in snap) else float("nan")
        cmap_amp = statistics.median(m.amplitude for m in cmap if m and not m.rejected) if any(m and not m.rejected for m in cmap) else float("nan")
        unit = next((m.amplitude_unit for m in snap if m), "")
        f.equal("SNAP amplitude unit", unit, "µV")
        f.near("SNAP p-p at the amplifier input vs Hamish's ECAP (µV)", snap_amp,
               ECAP_PP * statistics.median(s.ecap_uV for s in hs), 0.35)
        f.near("CMAP p-p at the amplifier input vs Hamish's CMAP (µV)", cmap_amp,
               CMAP_PP * statistics.median(s.cmap_uV for s in hs), 0.35)
        lat = [m.latency_ms for m in snap if m and not m.rejected]
        e = PATIENT.ecap
        f.check("SNAP latency inside Hamish's ECAP (ms)", lat and e.latency_s * 1e3 - 0.1 <= statistics.median(lat) <= (e.latency_s + e.duration_s) * 1e3 + 0.3,
                f"{e.latency_s * 1e3:.1f}-{(e.latency_s + e.duration_s) * 1e3:.1f}", statistics.median(lat) if lat else "none")
        lat = [m.latency_ms for m in cmap if m and not m.rejected]
        c = PATIENT.cmap
        f.check("CMAP latency inside Hamish's CMAP (ms)", lat and c.latency_s * 1e3 - 0.1 <= statistics.median(lat) <= (c.latency_s + c.duration_s) * 1e3 + 0.3,
                f"{c.latency_s * 1e3:.1f}-{(c.latency_s + c.duration_s) * 1e3:.1f}", statistics.median(lat) if lat else "none")
    shot(ui, "locate-6mA", f)
    # Below threshold: 1 mA is 0.2 µC, under both thresholds, so the responses go.
    f.equal("▼ lowers to 1 mA", set_current(ui, backend, 1.0), 1000)
    t1 = wait_current(rec, rec.last, 1000, 40)
    low = rec.wait(t1 - 1, 6, 20, lambda t: t.stimulus_current_ua == 1000)
    low_pairs = pair(low, hamish.since(mark, electrical))
    if low_pairs:
        f.check("Hamish recruits no ECAP at 1 mA", statistics.median(s.ecap_uV for _, s in low_pairs) < 0.1 * PATIENT.ecap.amplitude_uV,
                "< 10 % of full", statistics.median(s.ecap_uV for _, s in low_pairs))
        amps = [measure(t, SNAP).amplitude for t, _ in low_pairs if measure(t, SNAP)]
        f.check("SNAP amplitude falls with the response (1 mA vs 6 mA)", amps and statistics.median(amps) < 0.35 * snap_amp,
                f"< 35 % of {snap_amp:.3g} µV", statistics.median(amps) if amps else "none")
    else:
        f.check("trials at 1 mA reach the PCB", False, "pairs", "none")
    ui.next.click()

    # ── 3.6 Stimulating electrodes: the load the stimulator sees ─────────────
    f.area = "3.6 Stim electrodes"
    ui.expect_step("Apply the stimulating electrodes")
    set_current(ui, backend, 3.0)
    t3 = wait_current(rec, rec.last, 3000, 30)
    steady = rec.wait(t3 - 1, 6, 20, lambda t: t.HasField("stimulus_load_ohm") and t.stimulus_current_ua == 3000)
    loads = [t.stimulus_load_ohm for t in steady]
    if loads:
        # The DS5 reports peak voltage in 1.25 V steps (drivers/ds5.py): at 3 mA into 249.5 Ω (0.75 V) the load
        # can only read as 0 or ~417 Ω, so this is within that step, not an accuracy check.
        f.near("stimulator load at 3 mA vs the PCB's 249.5 Ω, within the DS5's 1.25 V step", statistics.median(loads),
               249.5, 0, 1.25 / 0.003)
        f.note("stimulator loads reported at 3 mA (Ω)", ", ".join(f"{x:.0f}" for x in loads) +
               " · the footer shows this as the electrode impedance")
        z = ui.footer.locator(".light", has_text=re.compile(r"Z \d"))
        f.check("footer shows the impedance", z.count() == 1, "Z x.x kΩ", ui.footer.locator(".light").all_inner_texts())
    else:
        f.check("the stimulator reports its load", False, "stimulus_load_ohm on trials", "none")
    shot(ui, "stim-electrodes", f)
    ui.next.click()

    # ── 3.7 SNAP processing: every measurement and processing control ────────
    f.area = "3.7 SNAP settings"
    ui.expect_step("SNAP processing settings")
    set_current(ui, backend, 6.0)
    wait_current(rec, rec.last, 6000, 40)
    channel_settings(ui, f, backend, rec, hamish, SNAP, "SNAP plot", snap_amp, caps)
    ui.next.click()

    # ── 3.8 CMAP processing: its settings are its own ────────────────────────
    f.area = "3.8 CMAP settings"
    ui.expect_step("CMAP processing settings")
    ui.plot("CMAP plot").click()
    expect(ui.left.locator("h2")).to_contain_text("CMAP")
    ui.tab("Amplifier").click()   # a plot opens its channel's settings at Measures
    before = backend.applied()
    p = tap(ui, backend, ui.dec("Gain"), lambda q: q.measurement.channels[1].gain != before.measurement.channels[1].gain)
    f.check("CMAP gain − changes the CMAP channel only",
            p.measurement.channels[1].gain < before.measurement.channels[1].gain and p.measurement.channels[0].gain == before.measurement.channels[0].gain,
            f"CMAP < {before.measurement.channels[1].gain}, SNAP {before.measurement.channels[0].gain}",
            f"CMAP {p.measurement.channels[1].gain}, SNAP {p.measurement.channels[0].gain}")
    tap(ui, backend, ui.inc("Gain"), lambda q: q.measurement.channels[1].gain == before.measurement.channels[1].gain)
    ui.tab("Measures").click()
    p = tap(ui, backend, ui.inc("Window start"), lambda q: q.processing.channels[1].window_start_us != before.processing.channels[1].window_start_us)
    f.equal("CMAP window start +0.1 ms", p.processing.channels[1].window_start_us, before.processing.channels[1].window_start_us + 100)
    f.equal("SNAP window untouched", p.processing.channels[0].window_start_us, before.processing.channels[0].window_start_us)
    tap(ui, backend, ui.dec("Window start"), lambda q: q.processing.channels[1].window_start_us == before.processing.channels[1].window_start_us)
    shot(ui, "cmap-settings", f)
    ui.close_settings()
    ui.data.get_by_role("button", name=re.compile("Activation|Amplitude per trial")).first.click()
    f.check("the activation and per-trial plots open the channel's settings", ui.left.locator("h2").inner_text() != "", "settings", ui.left.locator("h2").inner_text())
    ui.close_settings()
    ui.next.click()

    # ── 3.9 Jig: no energy allowed ───────────────────────────────────────────
    f.area = "3.9 Jig"
    ui.expect_step("Align the ultrasound jig")
    backend.wait_program(lambda q: q.stimulation.electrical.output == pb.ELECTRICAL_OUTPUT_OFF)
    time.sleep(1.5)   # the trial in flight finishes with the old program
    mark = hamish.mark()
    rec.wait(rec.last, 4, 15)
    f.equal("no current reaches the PCB in the jig step", len(hamish.since(mark, electrical)), 0)
    shot(ui, "jig", f)
    ui.next.click()

    # ── 3.10 Coupling: ultrasound delivered ──────────────────────────────────
    f.area = "3.10 Coupling"
    ui.expect_step("Check acoustic coupling")
    p = backend.wait_program(lambda q: q.stimulation.ultrasound.output == pb.ULTRASOUND_OUTPUT_ON)
    if p.stimulation.ultrasound.output != pb.ULTRASOUND_OUTPUT_ON:
        f.check("entering the step enables the ultrasound", False, "ON", "left OFF (the backend refused it?)")
    f.equal("Next waits for a trial with ultrasound", ui.next.is_disabled(), True)
    f.equal("▲ raises ultrasound to 20 %", set_ultrasound(ui, backend, 200), 200)
    f.equal("ultrasound bar shows 20", ui.bar_value("Ultrasound").inner_text(), "20")
    mark = hamish.mark()
    got = rec.wait(rec.last, 1, 40, lambda t: t.ultrasound_amplitude_permille == 200)
    at20 = rec.wait(got[0].trial_number - 1 if got else rec.last, 5, 20, lambda t: t.ultrasound_amplitude_permille == 200)
    us = hamish.since(mark, ultrasound)
    f.check("ultrasound bursts reach the PCB (CH2)", len(us) >= 5, "≥ 5", len(us))
    if us:
        drive = statistics.median(s.drive_V_pk for s in us[-5:])
        # 100 % drive is the rig's 2.51 W cap into 50 Ω: 15.8 V pk (DES-0002, 40 dB attenuator); 20 % is 3.2 V pk.
        f.near("drive at 20 % vs 20 % of the 15.8 V pk cap", drive, 0.2 * 15.8, 0.3)
    f.check("coupled: Next opens with no reflected-power alert", ui.next.is_enabled(), "open",
            ui.data.locator(".panel").last.inner_text())
    if not any(t.reflected_power_percent for t in at20):
        f.note("reflected power", "no reflected power on trials: the 240L's telemetry is not read (IFC-0026 line format TBD)")
    shot(ui, "coupling", f)
    ui.next.click()

    # ── 4. Experiments: every stimulation setting, measured at the PCB ───────
    f.area = "4 Experiments"
    ui.expect_step("Experiment workflows")
    f.equal("three experiment placeholders", ui.data.locator("section.panel").count(), 3)
    stimulation_settings(ui, f, backend, rec, hamish, caps)
    footer_details(ui, f, backend, session)
    page.emulate_media(color_scheme="dark")
    shot(ui, "experiments-dark", f)
    page.emulate_media(color_scheme="light")

    # ── 5. STOP ──────────────────────────────────────────────────────────────
    f.area = "5 STOP"
    ui.stop.click()
    expect(ui.start).to_be_visible(timeout=10_000)
    time.sleep(1.5)
    mark = hamish.mark()
    time.sleep(3)
    f.equal("nothing reaches the PCB after STOP", len(hamish.since(mark)), 0)
    hamish.sim.auto_press(0.1, 0.3, on=None)

    # ── 6. End, restart, end ─────────────────────────────────────────────────
    f.area = "6 End session"
    end_session(ui, f, backend, servers, session)


def channel_settings(ui: Ui, f: Findings, backend: Backend, rec, hamish: Hamish, ch: str, plot: str, full_amp: float, caps):
    """Every control of one channel's settings (tiers 2 and 3), with what each does to the recorded response."""
    i = 0 if ch == SNAP else 1
    amp = lambda after: [measure(t, ch).amplitude for t in rec.wait(after, 5, 20) if measure(t, ch) and not measure(t, ch).rejected]  # noqa: E731

    ui.plot(plot).click()
    expect(ui.left.locator("h2")).to_contain_text(plot.split()[0])
    tabs = ui.left.get_by_role("tab").all_inner_texts()
    f.equal("a processing step shows the measurement and processing views", tabs, ["Amplifier", "Digitiser", "Filtering", "Measures"])
    f.equal("the time-domain plot opens Measures", ui.left.get_by_role("tab", selected=True).inner_text(), "Measures")

    # Display scale and DC off: on screen only.
    scale = ui.left.locator(".stepper output").first
    before = scale.inner_text()
    ui.button("Larger scale").click()
    f.check("display scale + changes the scale", scale.inner_text() != before, f"not {before}", scale.inner_text())
    ui.button("Smaller scale").click()
    f.equal("display scale − returns", scale.inner_text(), before)
    dc = ui.toggle("DC off")
    was = dc.get_attribute("aria-pressed")
    dc.click()
    f.check("DC off toggles", dc.get_attribute("aria-pressed") != was, f"not {was}", dc.get_attribute("aria-pressed"))
    dc.click()

    # Amplifier: gain is removed from what is recorded, so the response stays the same size.
    ui.tab("Amplifier").click()
    g0 = backend.applied().measurement.channels[i].gain
    p = tap(ui, backend, ui.inc("Gain"), lambda q: q.measurement.channels[i].gain != g0)
    f.equal("gain + steps to the next allowed gain", p.measurement.channels[i].gain, caps.amplifier_gains[list(caps.amplifier_gains).index(g0) + 1])
    a = amp(settle(rec, 2))
    if a and math.isfinite(full_amp):
        f.near("response size unchanged by the gain (µV at the input)", statistics.median(a), full_amp, 0.2)
    tap(ui, backend, ui.dec("Gain"), lambda q: q.measurement.channels[i].gain == g0)
    if ch == SNAP:
        # Tap race: a second tap made as soon as the first has reached the backend (an operator stepping quickly).
        gains = list(caps.amplifier_gains)
        lost = 0
        for _ in range(3):
            g = backend.applied().measurement.channels[i].gain
            ui.inc("Gain").click()
            backend.wait_program(lambda q: q.measurement.channels[i].gain != g, 5)
            ui.inc("Gain").click()
            want = gains[min(len(gains) - 1, gains.index(g) + 2)]
            got = backend.wait_program(lambda q: q.measurement.channels[i].gain == want, 3).measurement.channels[i].gain
            lost += got != want
            time.sleep(0.5)
            while backend.applied().measurement.channels[i].gain != g:   # back, slowly
                cur = backend.applied().measurement.channels[i].gain
                tap(ui, backend, ui.dec("Gain"), lambda q: q.measurement.channels[i].gain != cur)
        f.check("tap race: a second tap right after the first has applied is kept (3 tries)", lost == 0, "0 lost",
                f"{lost} of 3 second taps lost (ProgramPanel.apply sets the draft to the applied program)")
    on = ui.radio("Mains eliminator", "On")
    on.click(force=True)
    shown, t_on = 0.0, time.monotonic()
    reason = ui.toast.inner_text() if ui.toast.is_visible() else ""
    while time.monotonic() - t_on < 5 and ui.toast.is_visible():
        shown = time.monotonic() - t_on
        time.sleep(0.1)
    mains = backend.applied().measurement.channels[i].mains_eliminator
    f.check("mains eliminator On: refused (not installed) and said why, or applied",
            bool(reason) or mains, "a reason, or applied", reason or f"no reason shown; applied {mains}")
    if reason:
        f.check("the reason stays until tapped away", shown >= 4.9, "≥ 5 s", f"{shown:.1f} s")
    ui.dismiss_toast()
    if mains:
        tap(ui, backend, ui.radio("Mains eliminator", "Off"), lambda q: not q.measurement.channels[i].mains_eliminator)
    hp0, lp0 = backend.applied().measurement.channels[i].high_pass_millihertz, backend.applied().measurement.channels[i].low_pass_hz
    for mhz in caps.high_pass_millihertz:
        if mhz == hp0:
            continue
        label = "DC" if mhz == 0 else f"{mhz / 1000:g}"
        opt = ui.radiogroup("High-pass").get_by_role("radio").nth(list(caps.high_pass_millihertz).index(mhz))
        p = tap(ui, backend, opt, lambda q: q.measurement.channels[i].high_pass_millihertz == mhz, 5)
        f.equal(f"high-pass {label} Hz applied", p.measurement.channels[i].high_pass_millihertz, mhz)
    tap(ui, backend, ui.radiogroup("High-pass").get_by_role("radio").nth(list(caps.high_pass_millihertz).index(hp0)),
        lambda q: q.measurement.channels[i].high_pass_millihertz == hp0)
    lo = min(caps.low_pass_hz)
    p = tap(ui, backend, ui.radiogroup("Low-pass").get_by_role("radio").nth(list(caps.low_pass_hz).index(lo)),
            lambda q: q.measurement.channels[i].low_pass_hz == lo)
    f.equal(f"low-pass {lo / 1000:g} kHz applied", p.measurement.channels[i].low_pass_hz, lo)
    a = amp(settle(rec, 2))
    if a and math.isfinite(full_amp) and ch == SNAP:
        f.check("a 1 kHz low-pass shrinks the 0.8 ms ECAP", statistics.median(a) < 0.95 * full_amp, f"< {0.95 * full_amp:.3g}", statistics.median(a))
    for hz in caps.low_pass_hz:
        if hz != lo:
            p = tap(ui, backend, ui.radiogroup("Low-pass").get_by_role("radio").nth(list(caps.low_pass_hz).index(hz)),
                    lambda q: q.measurement.channels[i].low_pass_hz == hz, 5)
            f.equal(f"low-pass {hz / 1000:g} kHz applied", p.measurement.channels[i].low_pass_hz, hz)
    tap(ui, backend, ui.radiogroup("Low-pass").get_by_role("radio").nth(list(caps.low_pass_hz).index(lp0)),
        lambda q: q.measurement.channels[i].low_pass_hz == lp0)
    shot(ui, f"{plot.split()[0].lower()}-amplifier", f)

    # Digitiser (shared by every channel): sweeps follow the sample rate and window.
    ui.tab("Digitiser").click()
    dig0 = backend.applied().measurement.digitiser
    for hz in caps.sample_rates_hz:
        opt = ui.radiogroup("Sample rate").get_by_role("radio").nth(list(caps.sample_rates_hz).index(hz))
        p = tap(ui, backend, opt, lambda q: q.measurement.digitiser.sample_rate_hz == hz, 5)
        f.equal(f"sample rate {hz // 1000} kS/s applied", p.measurement.digitiser.sample_rate_hz, hz)
    tap(ui, backend, ui.radiogroup("Sample rate").get_by_role("radio").nth(list(caps.sample_rates_hz).index(dig0.sample_rate_hz)),
        lambda q: q.measurement.digitiser.sample_rate_hz == dig0.sample_rate_hz)
    t = settle(rec, 2)
    s = rec.sweeps_of(ch, t)
    if s:
        f.equal("sweeps come at the sample rate set", s[-1].sample_rate_hz, dig0.sample_rate_hz)
    p = tap(ui, backend, ui.inc("Before stimulus"), lambda q: q.measurement.digitiser.pre_stimulus_us == dig0.pre_stimulus_us + 1000)
    s = rec.sweeps_of(ch, settle(rec, 2))
    if s:
        f.equal("sweeps start 1 ms earlier", s[-1].first_sample_us, -(dig0.pre_stimulus_us + 1000))
        f.near("sweep length follows before + after (samples)", len(s[-1].samples_uv),
               (dig0.pre_stimulus_us + 1000 + dig0.post_stimulus_us) * dig0.sample_rate_hz / 1e6, 0.02, 2)
    tap(ui, backend, ui.dec("Before stimulus"), lambda q: q.measurement.digitiser.pre_stimulus_us == dig0.pre_stimulus_us)
    tap(ui, backend, ui.inc("After stimulus"), lambda q: q.measurement.digitiser.post_stimulus_us == dig0.post_stimulus_us + 5000)
    tap(ui, backend, ui.dec("After stimulus"), lambda q: q.measurement.digitiser.post_stimulus_us == dig0.post_stimulus_us)
    f.check("the Digitiser says it affects both channels", ui.left.get_by_text("These settings affect both").count() == 1,
            "note", ui.left.get_by_text("These settings affect").all_inner_texts())
    shot(ui, f"{plot.split()[0].lower()}-digitiser", f)

    # Input range, per channel, under Amplifier. Clipping: ±0.2 V with ×10 000 gain puts the ~80 µV p-p ECAP at 0.8 V.
    ui.tab("Amplifier").click()
    ranges0 = [c.input_range_mv for c in backend.applied().measurement.channels]
    if ch == SNAP:
        p = tap(ui, backend, ui.radiogroup("Input range").get_by_role("radio").nth(0),
                lambda q: q.measurement.channels[i].input_range_mv == min(caps.input_ranges_mv))
        f.equal("input range: the other channel's is untouched", p.measurement.channels[1 - i].input_range_mv, ranges0[1 - i])
        while backend.applied().measurement.channels[i].gain < 10000 and ui.inc("Gain").is_enabled():
            g = backend.applied().measurement.channels[i].gain
            tap(ui, backend, ui.inc("Gain"), lambda q: q.measurement.channels[i].gain != g)
        t = settle(rec, 3)
        clipped = [s.clipped for s in rec.sweeps_of(ch, t)]
        f.check("a response over the input range clips", any(clipped), "clipped sweeps", f"{sum(clipped)} of {len(clipped)}")
        f.check("the SNAP clipping light warns", ui.light("SNAP clipping").locator(".lt.warn").count() == 1, "!", ui.light("SNAP clipping").inner_text())
        rej = [measure(t, ch).rejected for t in rec.after(t) if measure(t, ch)]
        f.check("clipped sweeps are rejected (reject clipped: yes)", any(rej), "rejected", rej)
        shot(ui, "snap-clipping", f)
        while backend.applied().measurement.channels[i].gain > g0:
            g = backend.applied().measurement.channels[i].gain
            tap(ui, backend, ui.dec("Gain"), lambda q: q.measurement.channels[i].gain != g)
    tap(ui, backend, ui.radiogroup("Input range").get_by_role("radio").nth(list(caps.input_ranges_mv).index(ranges0[i])),
        lambda q: q.measurement.channels[i].input_range_mv == ranges0[i])

    # Filtering, in the order it acts on the sweep: baseline, artefact removal, digital filter, averaging. All this
    # channel's own.
    ui.tab("Filtering").click()
    other0 = backend.applied().processing.channels[1 - i]
    p = tap(ui, backend, ui.radio("Baseline", "None"), lambda q: q.processing.channels[i].baseline == pb.BASELINE_NONE)
    f.equal("baseline None applied", p.processing.channels[i].baseline, pb.BASELINE_NONE)
    tap(ui, backend, ui.radio("Baseline", "Pre-stimulus"), lambda q: q.processing.channels[i].baseline == pb.BASELINE_PRE_STIMULUS)
    for name, case in (("None", "no_artefact_removal"), ("Template", "template_subtraction"), ("Blanking", "blanking")):
        ui.radio("Stimulus artefact", re.compile(f"^{name}")).click(force=True)
        time.sleep(0.6)
        got = backend.applied().processing.channels[i].WhichOneof("artefact")
        refused = ui.toast.is_visible()
        f.check(f"artefact {name}: applied, or refused with a reason", got == case or refused, case,
                got if not refused else f"{got} · {ui.toast.inner_text()}")
        ui.dismiss_toast()
    if backend.applied().processing.channels[i].WhichOneof("artefact") == "blanking":
        d0 = backend.applied().processing.channels[i].blanking.duration_us
        p = tap(ui, backend, ui.inc("Blanking"), lambda q: q.processing.channels[i].blanking.duration_us == d0 + 100)
        f.equal("blanking +0.1 ms", p.processing.channels[i].blanking.duration_us, d0 + 100)
        tap(ui, backend, ui.dec("Blanking"), lambda q: q.processing.channels[i].blanking.duration_us == d0)
    # Back to the default: the Parker artefact model, subtracted.
    p = tap(ui, backend, ui.radio("Stimulus artefact", re.compile("^Model")),
            lambda q: q.processing.channels[i].WhichOneof("artefact") == "model_subtraction")
    f.equal("artefact model subtraction applied", p.processing.channels[i].WhichOneof("artefact"), "model_subtraction")
    a0 = p.processing.channels[i].model_subtraction.parker.alpha_permille
    p = tap(ui, backend, ui.inc("Alpha (α)"), lambda q: q.processing.channels[i].model_subtraction.parker.alpha_permille == a0 + 10)
    f.equal("alpha +0.01", p.processing.channels[i].model_subtraction.parker.alpha_permille, a0 + 10)
    tap(ui, backend, ui.dec("Alpha (α)"), lambda q: q.processing.channels[i].model_subtraction.parker.alpha_permille == a0)
    for name, case in (("50 Hz notch", "notch"), ("Band-pass", "band_pass"), ("Off", "no_filter")):
        ui.radio("Digital filter", name).click(force=True)
        time.sleep(0.6)
        got = backend.applied().processing.channels[i].WhichOneof("filter")
        refused = ui.toast.is_visible()
        f.check(f"digital filter {name}: applied, or refused with a reason", got == case or refused, case,
                got if not refused else f"{got} · {ui.toast.inner_text()}")
        ui.dismiss_toast()
    for n in (2, 4, 8, 16):
        p = tap(ui, backend, ui.inc("Averaging"), lambda q: q.processing.channels[i].averaging_sweeps == n)
        f.equal(f"averaging {n} applied", p.processing.channels[i].averaging_sweeps, n)
    while backend.applied().processing.channels[i].averaging_sweeps > 1:
        n = backend.applied().processing.channels[i].averaging_sweeps
        tap(ui, backend, ui.dec("Averaging"), lambda q: q.processing.channels[i].averaging_sweeps != n)
    f.equal("filtering: the other channel's processing is untouched", backend.applied().processing.channels[1 - i], other0)
    shot(ui, f"{plot.split()[0].lower()}-filtering", f)

    # Measures: a window past the response measures only noise.
    ui.tab("Measures").click()
    w0 = backend.applied().processing.channels[i]
    p = tap(ui, backend, ui.inc("Window end"), lambda q: q.processing.channels[i].window_end_us == w0.window_end_us + 100)
    f.equal("window end +0.1 ms", p.processing.channels[i].window_end_us, w0.window_end_us + 100)
    p = tap(ui, backend, ui.inc("Window start"), lambda q: q.processing.channels[i].window_start_us == w0.window_start_us + 100)
    f.equal("window start +0.1 ms", p.processing.channels[i].window_start_us, w0.window_start_us + 100)
    e = PATIENT.ecap if ch == SNAP else PATIENT.cmap
    past = round((e.latency_s + e.duration_s) * 1e6 / 100) * 100 + 600
    for _ in range(80):
        cur = backend.applied().processing.channels[i]
        if cur.window_end_us >= past + 1000:
            break
        tap(ui, backend, ui.inc("Window end"), lambda q: q.processing.channels[i].window_end_us != cur.window_end_us, 4)
    for _ in range(80):
        cur = backend.applied().processing.channels[i]
        if cur.window_start_us >= past:
            break
        tap(ui, backend, ui.inc("Window start"), lambda q: q.processing.channels[i].window_start_us != cur.window_start_us, 4)
    a = amp(settle(rec, 2))
    if a and math.isfinite(full_amp):
        f.check("a window after the response measures noise only", statistics.median(a) < 0.35 * full_amp,
                f"< 35 % of {full_amp:.3g}", statistics.median(a))
    for _ in range(80):
        cur = backend.applied().processing.channels[i]
        if cur.window_start_us <= w0.window_start_us:
            break
        tap(ui, backend, ui.dec("Window start"), lambda q: q.processing.channels[i].window_start_us != cur.window_start_us, 4)
    for _ in range(80):
        cur = backend.applied().processing.channels[i]
        if cur.window_end_us <= w0.window_end_us:
            break
        tap(ui, backend, ui.dec("Window end"), lambda q: q.processing.channels[i].window_end_us != cur.window_end_us, 4)
    p = backend.applied().processing.channels[i]
    f.equal("window restored", (p.window_start_us, p.window_end_us), (w0.window_start_us, w0.window_end_us))

    # Amplitude: baseline-to-peak of a symmetric response is half its peak-to-peak; area and RMS change the unit.
    pp = amp(settle(rec, 1))
    p = tap(ui, backend, ui.radio("Amplitude", "Baseline-to-peak"), lambda q: q.processing.channels[i].amplitude_method == pb.AMPLITUDE_METHOD_BASELINE_TO_PEAK)
    btp = amp(settle(rec, 2))
    if pp and btp and ch == SNAP:
        f.near("baseline-to-peak ≈ ½ peak-to-peak (biphasic ECAP)", statistics.median(btp) / statistics.median(pp), 0.5, 0.25)
    for name, method in (("Area", pb.AMPLITUDE_METHOD_AREA), ("RMS", pb.AMPLITUDE_METHOD_RMS)):
        tap(ui, backend, ui.radio("Amplitude", name), lambda q: q.processing.channels[i].amplitude_method == method)
        tr = rec.wait(settle(rec, 2), 1, 10)
        unit = measure(tr[-1], ch).amplitude_unit if tr and measure(tr[-1], ch) else "none"
        f.equal(f"{name}: unit", unit, "µV·ms" if name == "Area" else "µV")
    tap(ui, backend, ui.radio("Amplitude", "Peak-to-peak"), lambda q: q.processing.channels[i].amplitude_method == pb.AMPLITUDE_METHOD_PEAK_TO_PEAK)
    tap(ui, backend, ui.radio("Latency", "Onset"), lambda q: q.processing.channels[i].latency_method == pb.LATENCY_METHOD_ONSET)
    trs = rec.wait(settle(rec, 2), 4, 15)
    lat = [measure(t, ch).latency_ms for t in trs if measure(t, ch) and not measure(t, ch).rejected]
    hl = [s.ecap_latency_s if ch == SNAP else s.cmap_latency_s for s in hamish.since(hamish.mark() - 6, electrical)]
    if lat and hl:
        f.near("onset latency vs Hamish's (ms)", statistics.median(lat), statistics.median(hl) * 1e3, 0, 0.35)
    tap(ui, backend, ui.radio("Latency", "Peak"), lambda q: q.processing.channels[i].latency_method == pb.LATENCY_METHOD_PEAK)
    for name, want in (("No", False), ("Yes", True)):
        p = tap(ui, backend, ui.radio("Reject clipped sweeps", name), lambda q: q.processing.channels[i].reject_clipped_sweeps == want)
        f.equal(f"reject clipped {name}", p.processing.channels[i].reject_clipped_sweeps, want)
    shot(ui, f"{plot.split()[0].lower()}-measures", f)
    ui.close_settings()

    # The activation plot opens Measures too, where Clear starts it again from the next trial (display only).
    act = ui.plot(f"{plot.split()[0]} activation curve")
    act.click()
    f.equal("the activation plot opens Measures", ui.left.get_by_role("tab", selected=True).inner_text(), "Measures")
    ui.button("Clear activation plot").click()
    shown = int(act.locator(".mono").first.inner_text().split()[0])
    f.check("Clear empties the activation plot", shown <= 2, "≤ 2 trials (one may land meanwhile)", shown)
    ui.close_settings()


def stimulation_settings(ui: Ui, f: Findings, backend: Backend, rec, hamish: Hamish, caps):
    """Tier 1 and 4 from the current bar, each checked at the PCB."""
    hamish.sim.snapshot(2007 / 1e8)    # 20 µs samples: 1.3 ms before detection, for the asymmetric pulse
    set_current(ui, backend, 4.0)
    wait_current(rec, rec.last, 4000, 30)
    ui.bar("Current").click()
    expect(ui.left.locator("h2")).to_have_text("Electrical stimulus")
    tabs = ui.left.get_by_role("tab").all_inner_texts()
    f.equal("stimulation settings views", tabs, ["Ultrasound", "Electrical", "Timing", "Operating ranges", "Safety limits"])
    f.check("waveform preview shows", ui.left.get_by_role("img", name="Stimulus pulse preview").is_visible(), "visible", "")

    def el_stims(n=4):
        start = rec.last
        rec.wait(start, 1, 10)       # a trial with the new program
        m = hamish.mark()
        return hamish.wait(m, n, 15, electrical)

    # Pulse width: charge follows it.
    pw0 = backend.applied().stimulation.electrical.pulse_width_us
    for _ in range(5):
        cur = backend.applied().stimulation.electrical.pulse_width_us
        tap(ui, backend, ui.inc("Pulse width"), lambda q: q.stimulation.electrical.pulse_width_us != cur)
    pw = backend.applied().stimulation.electrical.pulse_width_us
    f.equal("pulse width + ×5", pw, pw0 + 5 * int(caps.stimulus_pulse_width_us.step))
    f.equal("value shown", ui.value("Pulse width").inner_text().replace("µs", "").strip(), str(pw))
    s = el_stims()
    if s:
        f.near(f"charge at {pw} µs, 4 mA (µC)", statistics.median(x.charge_uC for x in s), 4.0 * pw / 1000, 0.05)
        f.near(f"pulse seen at {pw} µs (both phases, µs)", statistics.median(x.width_s for x in s) * 1e6, 2 * pw, 0, 45)
    for _ in range(5):
        cur = backend.applied().stimulation.electrical.pulse_width_us
        tap(ui, backend, ui.dec("Pulse width"), lambda q: q.stimulation.electrical.pulse_width_us != cur)
    f.equal("pulse width back", backend.applied().stimulation.electrical.pulse_width_us, pw0)

    # Polarity: the first phase flips sign at the PCB.
    s = el_stims()
    sign_c = statistics.median(x.first_phase_sign for x in s) if s else 0
    tap(ui, backend, ui.radio("Polarity", "Anodic first"), lambda q: q.stimulation.electrical.polarity == pb.POLARITY_ANODIC_FIRST)
    s = el_stims()
    sign_a = statistics.median(x.first_phase_sign for x in s) if s else 0
    f.check("anodic first flips the first phase at the PCB", sign_c != 0 and sign_a == -sign_c, f"−({sign_c})", sign_a)
    tap(ui, backend, ui.radio("Polarity", "Cathodic first"), lambda q: q.stimulation.electrical.polarity == pb.POLARITY_CATHODIC_FIRST)

    # Interphase gap (kept under Hamish's 100 µs end-of-stimulus gap).
    gap = lambda q: q.stimulation.electrical.biphasic_symmetric.interphase_gap_us  # noqa: E731
    g0 = gap(backend.applied())
    for _ in range(3):
        cur = gap(backend.applied())
        tap(ui, backend, ui.inc("Interphase gap"), lambda q: gap(q) != cur)
    g = gap(backend.applied())
    f.equal("interphase gap + ×3", g, g0 + 3 * int(caps.stimulus_interphase_gap_us.step))
    s = el_stims()
    if s:
        f.near(f"charge unchanged by a {g} µs gap (µC)", statistics.median(x.charge_uC for x in s), 4.0 * pw0 / 1000, 0.05)
    while gap(backend.applied()) > g0:
        cur = gap(backend.applied())
        tap(ui, backend, ui.dec("Interphase gap"), lambda q: gap(q) != cur)

    # Shapes: only charge-balanced ones are offered (REQ-0035); the asymmetric second phase is longer and lower.
    f.check("no monophasic choice (charge balance, REQ-0035)", ui.radio("Pulse shape", "Monophasic").count() == 0, "absent", "offered")
    tap(ui, backend, ui.radio("Pulse shape", re.compile("^Asymmetric")), lambda q: q.stimulation.electrical.WhichOneof("shape") == "biphasic_asymmetric")
    ratio = backend.applied().stimulation.electrical.biphasic_asymmetric.width_ratio
    s = el_stims()
    if s:
        f.near(f"asymmetric 1:{ratio}: phase-1 charge (µC)", statistics.median(x.charge_uC for x in s), 4.0 * pw0 / 1000, 0.05)
        f.near(f"asymmetric 1:{ratio}: pulse seen (µs)", statistics.median(x.width_s for x in s) * 1e6, pw0 * (1 + ratio), 0.08, 40)
    tap(ui, backend, ui.dec("Width ratio"), lambda q: q.stimulation.electrical.biphasic_asymmetric.width_ratio == ratio - 1)
    s = el_stims()
    if s:
        f.near(f"asymmetric 1:{ratio - 1}: pulse seen (µs)", statistics.median(x.width_s for x in s) * 1e6, pw0 * ratio, 0.08, 40)
    tap(ui, backend, ui.inc("Width ratio"), lambda q: q.stimulation.electrical.biphasic_asymmetric.width_ratio == ratio)
    tap(ui, backend, ui.radio("Pulse shape", "Biphasic"), lambda q: q.stimulation.electrical.WhichOneof("shape") == "biphasic_symmetric")
    hamish.sim.snapshot(1007 / 1e8)

    # Enable stimulation off: nothing delivered, the arrows grey out; on again from 0 mA.
    tap(ui, backend, ui.toggle("Enable stimulation"), lambda q: q.stimulation.electrical.output == pb.ELECTRICAL_OUTPUT_OFF)
    f.equal("current bar says OFF", ui.bar_output("Current").inner_text(), "OFF")
    f.check("current arrows disabled", ui.raise_("current").is_disabled(), "disabled", "disabled" if ui.raise_("current").is_disabled() else "enabled")
    time.sleep(1.5)
    m = hamish.mark()
    rec.wait(rec.last, 4, 15)
    f.equal("stimulation disabled: nothing at the PCB", len(hamish.since(m, electrical)), 0)
    p = tap(ui, backend, ui.toggle("Enable stimulation"), lambda q: q.stimulation.electrical.output == pb.ELECTRICAL_OUTPUT_ON)
    f.equal("enabled again from 0 mA", p.stimulation.electrical.amplitude_ua, 0)
    shot(ui, "electrical", f)

    # Ultrasound view: enable, pulse duration and envelope, measured as burst energy on CH2.
    ui.tab("Ultrasound").click()
    f.equal("carrier is the fitted transducer's (MHz)", ui.radio("Frequency", re.compile("0.90")).count(), 1)
    tap(ui, backend, ui.toggle("Enable ultrasound"), lambda q: q.stimulation.ultrasound.output == pb.ULTRASOUND_OUTPUT_OFF)
    time.sleep(1.5)
    m = hamish.mark()
    rec.wait(rec.last, 4, 15)
    f.equal("ultrasound disabled: no burst at the PCB", len(hamish.since(m, ultrasound)), 0)
    p = tap(ui, backend, ui.toggle("Enable ultrasound"), lambda q: q.stimulation.ultrasound.output == pb.ULTRASOUND_OUTPUT_ON)
    f.equal("enabled again from 0 %", p.stimulation.ultrasound.amplitude_permille, 0)
    set_ultrasound(ui, backend, 200)
    rec.wait(rec.last, 1, 40, lambda t: t.ultrasound_amplitude_permille == 200)

    def bursts(n=4):
        rec.wait(rec.last, 1, 10)
        m = hamish.mark()
        got = hamish.wait(m, n, 15, ultrasound)
        return statistics.median(x.energy_J for x in got) if got else float("nan"), \
            statistics.median(x.drive_V_pk for x in got) if got else float("nan")

    e_tukey, v20 = bursts()
    tap(ui, backend, ui.radio("Pulse shape", "Rectangular"), lambda q: q.stimulation.ultrasound.WhichOneof("envelope") == "rectangular")
    e_rect, _ = bursts()
    f.near("tapered (10 % ramps) / rectangular burst energy", e_tukey / e_rect, 0.875, 0.12)
    tap(ui, backend, ui.radio("Pulse shape", "Hann"), lambda q: q.stimulation.ultrasound.WhichOneof("envelope") == "hann")
    e_hann, _ = bursts()
    f.near("Hann / rectangular burst energy", e_hann / e_rect, 0.375, 0.12)
    tap(ui, backend, ui.radio("Pulse shape", "Rectangular"), lambda q: q.stimulation.ultrasound.WhichOneof("envelope") == "rectangular")
    d0 = backend.applied().stimulation.ultrasound.pulse_duration_us
    for _ in range(d0 // 2000):   # halve it, 1 ms a press
        cur = backend.applied().stimulation.ultrasound.pulse_duration_us
        tap(ui, backend, ui.dec("Pulse duration"), lambda q: q.stimulation.ultrasound.pulse_duration_us != cur)
    d = backend.applied().stimulation.ultrasound.pulse_duration_us
    e_half, _ = bursts()
    f.near(f"burst energy at {d / 1000:g} ms / {d0 / 1000:g} ms", e_half / e_rect, d / d0, 0.12)
    while backend.applied().stimulation.ultrasound.pulse_duration_us < d0:
        cur = backend.applied().stimulation.ultrasound.pulse_duration_us
        tap(ui, backend, ui.inc("Pulse duration"), lambda q: q.stimulation.ultrasound.pulse_duration_us != cur)
    set_ultrasound(ui, backend, 100)
    rec.wait(rec.last, 1, 30, lambda t: t.ultrasound_amplitude_permille == 100)
    _, v10 = bursts()
    f.near("drive at 10 % / 20 % (amplitude modulation is linear)", v10 / v20, 0.5, 0.15)
    tap(ui, backend, ui.radio("Pulse shape", "Tapered"), lambda q: q.stimulation.ultrasound.WhichOneof("envelope") == "tukey")
    r0 = backend.applied().stimulation.ultrasound.tukey.ramp_permille
    p = tap(ui, backend, ui.inc("Ramp, each end"), lambda q: q.stimulation.ultrasound.tukey.ramp_permille == r0 + 10)
    f.equal("ramp + 1 %", p.stimulation.ultrasound.tukey.ramp_permille, r0 + 10)
    tap(ui, backend, ui.dec("Ramp, each end"), lambda q: q.stimulation.ultrasound.tukey.ramp_permille == r0)
    tap(ui, backend, ui.radio("Pulse shape", "Rectangular"), lambda q: q.stimulation.ultrasound.WhichOneof("envelope") == "rectangular")
    shot(ui, "ultrasound", f)

    # Timing: the repetition rate and the US → stimulus offset, on Hamish's clock.
    ui.tab("Timing").click()
    set_current(ui, backend, 4.0)
    wait_current(rec, rec.last, 4000, 30)

    def intervals(kind=electrical, n=6):
        rec.wait(rec.last, 2, 15)
        m = hamish.mark()
        got = hamish.wait(m, n, 30, kind)
        return [b.time_s - a.time_s for a, b in zip(got, got[1:])]

    period0 = backend.applied().stimulation.timing.repetition_period_us
    for _ in range(2):   # slower
        cur = backend.applied().stimulation.timing.repetition_period_us
        tap(ui, backend, ui.dec("Repetition rate"), lambda q: q.stimulation.timing.repetition_period_us != cur)
    for target in sorted({backend.applied().stimulation.timing.repetition_period_us, period0} |
                         {p for p in caps.repetition_periods_us if p >= backend.applied().ranges.min_repetition_period_us and p < period0}, reverse=True):
        while backend.applied().stimulation.timing.repetition_period_us > target:
            cur = backend.applied().stimulation.timing.repetition_period_us
            tap(ui, backend, ui.inc("Repetition rate"), lambda q: q.stimulation.timing.repetition_period_us != cur)
        hz = 1e6 / target
        iv = intervals()
        f.check(f"{hz:.3g} Hz shown", ui.value("Repetition rate").inner_text().startswith(f"{hz:g}"[:3]), f"{hz:g}", ui.value("Repetition rate").inner_text())
        if iv:
            f.near(f"{hz:.3g} Hz: interval between stimuli at the PCB (s)", statistics.median(iv), target / 1e6, 0.02)
            f.near(f"{hz:.3g} Hz: worst interval (s)", max(iv, key=lambda x: abs(x - target / 1e6)), target / 1e6, 0.1)
    while backend.applied().stimulation.timing.repetition_period_us < period0:
        cur = backend.applied().stimulation.timing.repetition_period_us
        tap(ui, backend, ui.dec("Repetition rate"), lambda q: q.stimulation.timing.repetition_period_us != cur)

    def offsets(n=4):
        rec.wait(rec.last, 2, 15)
        m = hamish.mark()
        got = hamish.wait(m, 2 * n + 2, 30)
        out = []
        for e in [g for g in got if g.kind == "electrical"]:
            prior = [u for u in got if u.kind == "ultrasound" and u.time_s <= e.time_s]
            if prior:
                out.append(e.time_s - prior[-1].time_s)
        return out

    off0 = backend.applied().stimulation.timing.ultrasound_to_stimulus_offset_us
    o = offsets()
    if o:
        f.near(f"US → stimulus offset at the PCB, {off0 / 1000:g} ms (ms)", statistics.median(o) * 1e3, off0 / 1000, 0, 0.15)
    else:
        f.check("both ultrasound and stimulus reach the PCB", False, "pairs", "none")
    for _ in range(2):
        cur = backend.applied().stimulation.timing.ultrasound_to_stimulus_offset_us
        tap(ui, backend, ui.dec("US → stimulus offset"), lambda q: q.stimulation.timing.ultrasound_to_stimulus_offset_us != cur)
    off = backend.applied().stimulation.timing.ultrasound_to_stimulus_offset_us
    f.equal("offset − ×2", off, off0 - 2 * int(caps.ultrasound_to_stimulus_offset_us.step))
    o = offsets()
    if o:
        f.near(f"US → stimulus offset at the PCB, {off / 1000:g} ms (ms)", statistics.median(o) * 1e3, off / 1000, 0, 0.15)
    while backend.applied().stimulation.timing.ultrasound_to_stimulus_offset_us < off0:
        cur = backend.applied().stimulation.timing.ultrasound_to_stimulus_offset_us
        tap(ui, backend, ui.inc("US → stimulus offset"), lambda q: q.stimulation.timing.ultrasound_to_stimulus_offset_us != cur)
    shot(ui, "timing", f)

    # Operating ranges: the controls never go past them, and neither does the current at the PCB.
    ui.tab("Operating ranges").click()
    r0 = backend.applied().ranges
    while backend.applied().ranges.max_stimulus_current_ua > 5000:
        cur = backend.applied().ranges.max_stimulus_current_ua
        tap(ui, backend, ui.dec("Max stimulus current"), lambda q: q.ranges.max_stimulus_current_ua != cur)
    f.equal("max stimulus current 5.0 mA", backend.applied().ranges.max_stimulus_current_ua, 5000)
    f.equal("the bar's max follows", ui.stim.get_by_role("region", name="Current").locator(".vmax").inner_text(), "max 5.0 mA")
    p = tap(ui, backend, ui.toggle(re.compile("^On|^Off")).nth(1), lambda q: q.ranges.ramp_stimulus_current != r0.ramp_stimulus_current)
    f.equal("current ramp off: changes at once", p.ranges.ramp_stimulus_current, not r0.ramp_stimulus_current)
    step0 = p.ranges.stimulus_current_step_ua
    p = tap(ui, backend, ui.inc("Stimulus current step"), lambda q: q.ranges.stimulus_current_step_ua != step0)
    f.equal("current step +", p.ranges.stimulus_current_step_ua, step0 + int(caps.stimulus_current_step_ua.step))
    m = hamish.mark()
    for _ in range(4):
        if ui.raise_("current").is_enabled():
            ui.raise_("current").click()
            time.sleep(0.5)
    top = backend.applied().stimulation.electrical.amplitude_ua
    f.check("▲ stops at the max (5.0 mA)", top <= 5000, "≤ 5000 µA", top)
    f.check("▲ is disabled at the max", ui.raise_("current").is_disabled() or "blocked" in (ui.raise_("current").get_attribute("class") or ""),
            "disabled", "disabled" if ui.raise_("current").is_disabled() else ui.raise_("current").get_attribute("class"))
    rec.wait(rec.last, 3, 15)
    peaks = [s.peak_mA for s in hamish.since(m, electrical)]
    f.check("no stimulus above the max at the PCB", peaks and max(peaks) <= 5.0 * 1.05 + 0.15, "≤ 5.4 mA", max(peaks) if peaks else "none")
    ramp_tr = rec.after(rec.last - 3)
    f.check("ramp off: the new current from the next trial", all(t.stimulus_current_ua == top for t in ramp_tr[-2:]), top,
            [t.stimulus_current_ua for t in ramp_tr])
    tap(ui, backend, ui.toggle(re.compile("^On|^Off")).nth(1), lambda q: q.ranges.ramp_stimulus_current == r0.ramp_stimulus_current)
    if backend.applied().ranges.ramp_stimulus_current:
        rr = backend.applied().ranges.stimulus_ramp_ua_per_s
        p = tap(ui, backend, ui.inc("Stimulus ramp rate"), lambda q: q.ranges.stimulus_ramp_ua_per_s != rr)
        f.equal("ramp rate +", p.ranges.stimulus_ramp_ua_per_s, rr + int(caps.stimulus_ramp_ua_per_s.step))
        tap(ui, backend, ui.dec("Stimulus ramp rate"), lambda q: q.ranges.stimulus_ramp_ua_per_s == rr)
    tap(ui, backend, ui.dec("Stimulus current step"), lambda q: q.ranges.stimulus_current_step_ua == step0)
    us_max0 = r0.max_ultrasound_amplitude_permille
    p = tap(ui, backend, ui.dec("Max ultrasound amplitude"), lambda q: q.ranges.max_ultrasound_amplitude_permille == us_max0 - 50)
    f.equal("max ultrasound −5 %", p.ranges.max_ultrasound_amplitude_permille, us_max0 - 50)
    tap(ui, backend, ui.inc("Max ultrasound amplitude"), lambda q: q.ranges.max_ultrasound_amplitude_permille == us_max0)
    us_step0 = r0.ultrasound_amplitude_step_permille
    p = tap(ui, backend, ui.inc("Ultrasound step"), lambda q: q.ranges.ultrasound_amplitude_step_permille != us_step0)
    f.equal("ultrasound step +", p.ranges.ultrasound_amplitude_step_permille, us_step0 + int(caps.ultrasound_amplitude_step_permille.step))
    tap(ui, backend, ui.dec("Ultrasound step"), lambda q: q.ranges.ultrasound_amplitude_step_permille == us_step0)
    p = tap(ui, backend, ui.toggle(re.compile("^On|^Off")).nth(0), lambda q: q.ranges.ramp_ultrasound_amplitude != r0.ramp_ultrasound_amplitude)
    f.equal("ultrasound ramp toggles", p.ranges.ramp_ultrasound_amplitude, not r0.ramp_ultrasound_amplitude)
    tap(ui, backend, ui.toggle(re.compile("^On|^Off")).nth(0), lambda q: q.ranges.ramp_ultrasound_amplitude == r0.ramp_ultrasound_amplitude)
    mp0 = r0.min_repetition_period_us
    p = tap(ui, backend, ui.dec("Max repetition rate"), lambda q: q.ranges.min_repetition_period_us != mp0)
    f.check("max repetition rate − lowers it", p.ranges.min_repetition_period_us > mp0, f"> {mp0} µs", p.ranges.min_repetition_period_us)
    tap(ui, backend, ui.inc("Max repetition rate"), lambda q: q.ranges.min_repetition_period_us == mp0)
    while backend.applied().ranges.max_stimulus_current_ua < r0.max_stimulus_current_ua:
        cur = backend.applied().ranges.max_stimulus_current_ua
        tap(ui, backend, ui.inc("Max stimulus current"), lambda q: q.ranges.max_stimulus_current_ua != cur)
    shot(ui, "ranges", f)

    # Safety limits: read-only, from the approved configuration.
    ui.tab("Safety limits").click()
    limits = backend.limits()
    f.equal("one row per safety limit", ui.left.locator(".lock").count(), len(limits.limits))
    f.check("says whether the limits are the approved version",
            ui.left.get_by_text("matches the approved version" if limits.config.matches_approved else "NOT the approved version").is_visible(),
            "stated", "")
    shot(ui, "safety-limits", f)

    # Back from the ultrasound bar as well: it opens on its own view.
    ui.close_settings()
    ui.bar("Ultrasound").click()
    expect(ui.left.locator("h2")).to_have_text("Ultrasound")
    f.equal("the ultrasound bar opens the ultrasound view", ui.left.get_by_role("tab", selected=True).inner_text(), "Ultrasound")
    ui.bar("Ultrasound").click()   # tapping it again closes it
    f.check("tapping the bar again closes its settings", ui.left.get_by_label("Workflow").is_visible(), "workflow", "settings still open")


def footer_details(ui: Ui, f: Findings, backend: Backend, session):
    f.area = "4 Footer"
    ui.energy_tile.click()
    expect(ui.left.locator("h2")).to_have_text("Energy delivered")
    st = backend.status(session.session_id)
    e = st.exposure
    tile = ui.energy_tile.inner_text()
    f.check("energy tile shows MI, TI and I_SPTA", all(k in tile for k in ("MI ", "TI ", "I_SPTA ")), "MI · TI · I_SPTA", tile)
    f.check("mechanical index matches the backend", f"{e.mechanical_index:.2f}" in ui.left.inner_text(), f"{e.mechanical_index:.2f}",
            ui.left.locator(".mono").first.inner_text())
    shot(ui, "energy", f)
    ui.integrity_tile.click()
    expect(ui.left.locator("h2")).to_have_text("Data integrity")
    names = ui.left.locator(".integ strong").all_inner_texts()
    f.check("integrity lists every item", {"Reflected power", "Stimulator compliance", "SNAP clipping", "CMAP clipping",
                                           "Stim electrode impedance", "Audio recording"} <= set(names), "all six", names)
    f.equal("file name is the session's", ui.left.locator(".tbl td.mono").first.inner_text(), session.file_name)
    for ack in ui.left.get_by_role("button", name="Acknowledge").all():
        ack.click()
    time.sleep(0.8)
    open_alerts = [a.alert_id for a in backend.status(session.session_id).alerts if not a.acknowledged]
    f.equal("every alert acknowledged from the details", open_alerts, [])
    shot(ui, "integrity", f)
    ui.integrity_tile.click()    # tapping the tile again closes it
    f.check("tapping the tile again closes it", ui.left.get_by_label("Workflow").is_visible(), "workflow", "")


def end_session(ui: Ui, f: Findings, backend: Backend, servers, first):
    ui.button("End or restart the session").click()
    rows = dict(zip(ui.left.locator(".tbl td:first-child").all_inner_texts(), ui.left.locator(".tbl td:last-child").all_inner_texts()))
    f.equal("end view: session code", rows.get("Session code"), first.session_code)
    f.equal("end view: arm", rows.get("Arm"), "Right arm")
    f.equal("end view: audio consent", rows.get("Audio consent"), "yes")
    f.equal("end view: step", rows.get("Step"), "4. Experiment workflows")
    shot(ui, "end", f)
    ui.button("Cancel · keep going").click()
    f.check("Cancel keeps the session", backend.active() is not None and backend.active().session_id == first.session_id, "same session", "")
    ui.button("End or restart the session").click()
    ui.button("End and start a new session · same transducer and arm").click()
    expect(ui.header).not_to_contain_text(first.session_code, timeout=30_000)
    second = backend.active()
    f.check("a new session opens", second is not None and second.session_id != first.session_id, "new session", second.session_code if second else "none")
    if second:
        f.equal("same transducer", second.metadata.transducer_id, first.metadata.transducer_id)
        f.equal("same arm", second.metadata.arm, first.metadata.arm)
        ui.expect_step("Hardware checks")
    files = list(servers["sessions"].rglob(first.file_name))
    f.check("the first session's file is written", bool(files), first.file_name, [str(p) for p in files])
    ui.button("End or restart the session").click()
    ui.button("End session", ui.left).click()
    expect(ui.data.get_by_text("Session file closed")).to_be_visible(timeout=60_000)
    rows = dict(zip(ui.data.locator(".tbl td:first-child").all_inner_texts(), ui.data.locator(".tbl td:last-child").all_inner_texts()))
    shot(ui, "session-file", f)
    f.equal("file view: session code", rows.get("Session code"), second.session_code)
    f.equal("file view: arm", rows.get("Arm"), "Right arm")
    files = list(servers["sessions"].rglob(second.file_name))
    sha = rows.get("SHA-256", "").strip()
    if files:
        f.equal("SHA-256 shown is the file's", sha, hashlib.sha256(files[0].read_bytes()).hexdigest())
    else:
        f.check("the session file exists", False, second.file_name, "not found")
    f.equal("file view: produced by", rows.get("Produced by"), backend.info().rig_name)
    f.check("limits configuration approved", "not approved" not in rows.get("Limits configuration", ""), "approved", rows.get("Limits configuration"))
    ui.button("Open the next session").click()
    expect(ui.data.get_by_text("Open a session")).to_be_visible()
    f.equal("no session left open", backend.active(), None)
