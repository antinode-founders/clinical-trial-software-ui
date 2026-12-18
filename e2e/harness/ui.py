"""The UI's touch controls, found by their accessible names as an operator would see and tap them."""
from __future__ import annotations

import re

from playwright.sync_api import Locator, Page, expect


def _labelled(prefix: str, label: str) -> re.Pattern:
    """A label that may carry a " · SNAP and CMAP" suffix (settings shared by every channel)."""
    return re.compile(rf"^{re.escape(prefix)}{re.escape(label)}( · .*)?$")


class Ui:
    def __init__(self, page: Page):
        self.page = page

    # ── the shell ──────────────────────────────────────────────────────────
    @property
    def header(self) -> Locator: return self.page.locator("header.topbar")
    @property
    def left(self) -> Locator: return self.page.locator("aside.leftpane")
    @property
    def data(self) -> Locator: return self.page.locator("main.datapane")
    @property
    def stim(self) -> Locator: return self.page.get_by_role("complementary", name="Stimulation")
    @property
    def footer(self) -> Locator: return self.page.locator("footer.footer")
    @property
    def step_title(self) -> Locator: return self.data.locator(".stepbar h1")
    @property
    def eyebrow(self) -> Locator: return self.data.locator(".stepbar .eyebrow")

    def button(self, name, scope: Locator | Page | None = None, exact: bool = True) -> Locator:
        return (scope or self.page).get_by_role("button", name=name, exact=exact if isinstance(name, str) else None)

    @property
    def next(self) -> Locator: return self.data.locator(".stepbar .btn.primary")
    @property
    def skip(self) -> Locator: return self.button("Skip", self.data.locator(".stepbar"))
    @property
    def back(self) -> Locator: return self.button("Back", self.data.locator(".stepbar"))
    @property
    def start(self) -> Locator: return self.footer.get_by_role("button", name="Start trials")
    @property
    def stop(self) -> Locator: return self.footer.get_by_role("button", name="STOP")

    def take_control(self) -> None:
        take = self.button("Take control", self.header)
        held = self.header.get_by_text("In control")
        expect(held.or_(take)).to_be_visible(timeout=15_000)
        if take.is_visible():
            take.click()
        expect(held).to_be_visible(timeout=10_000)

    def expect_step(self, title, timeout: float = 15_000) -> None:
        expect(self.step_title).to_have_text(title, timeout=timeout)

    def workflow_step(self, name: str) -> Locator:
        """A step in the workflow pane, e.g. "1. Hardware checks" or "3.2 Which arm?"."""
        return self.left.locator("button.stepitem", has_text=name)

    # ── controls (src/components/controls.tsx) ─────────────────────────────
    def inc(self, label: str) -> Locator: return self.page.get_by_role("button", name=_labelled("Increase ", label))
    def dec(self, label: str) -> Locator: return self.page.get_by_role("button", name=_labelled("Decrease ", label))

    def value(self, label: str) -> Locator:
        return self.page.locator(".stepctl").filter(has=self.page.locator(".clabel", has_text=_labelled("", label))).locator("output")

    def radiogroup(self, label: str) -> Locator: return self.page.get_by_role("radiogroup", name=_labelled("", label))
    def radio(self, group: str, option) -> Locator:
        return self.radiogroup(group).get_by_role("radio", name=option, exact=isinstance(option, str) or None)
    def toggle(self, text) -> Locator: return self.page.locator("button.toggle", has_text=text)
    def tab(self, name: str) -> Locator: return self.page.get_by_role("tab", name=name, exact=True)

    @property
    def toast(self) -> Locator: return self.left.locator(".toast")

    def dismiss_toast(self) -> None:
        ok = self.toast.get_by_role("button", name="OK")
        if ok.is_visible():
            ok.click()

    # ── the stimulation pane ───────────────────────────────────────────────
    def raise_(self, which: str) -> Locator: return self.stim.get_by_role("button", name=f"Raise {which}")
    def lower(self, which: str) -> Locator: return self.stim.get_by_role("button", name=f"Lower {which}")
    def bar(self, which: str) -> Locator:
        return self.stim.get_by_role("button", name=re.compile(rf"^{which} .*tap for its settings"))
    def bar_value(self, which: str) -> Locator: return self.stim.get_by_role("region", name=which).locator(".vval")
    def bar_output(self, which: str) -> Locator: return self.stim.get_by_role("region", name=which).locator(".vhead .mono.muted span")
    @property
    def stim_why(self) -> Locator: return self.stim.get_by_role("alert")

    # ── plots and the footer ───────────────────────────────────────────────
    def plot(self, name: str) -> Locator:
        """A tappable plot tile, e.g. plot("SNAP plot")."""
        return self.data.get_by_role("button", name=f"{name}, tap for its settings")

    @property
    def energy_tile(self) -> Locator: return self.footer.get_by_role("button", name=re.compile("Energy delivered"))
    @property
    def integrity_tile(self) -> Locator: return self.footer.get_by_role("button", name=re.compile("Data integrity"))
    def light(self, short: str) -> Locator: return self.footer.locator(".light", has_text=short)

    def close_settings(self) -> None:
        back = self.button("Back to workflow", self.left)
        if back.is_visible():
            back.click()
        expect(self.left.get_by_label("Workflow")).to_be_visible()

    def page_overflow(self) -> dict:
        """How far the document exceeds the window (the rig screen never scrolls, REQ-0040)."""
        return self.page.evaluate("""() => { const e = document.scrollingElement || document.documentElement;
            return { x: e.scrollWidth - window.innerWidth, y: e.scrollHeight - window.innerHeight }; }""")

    def overflowing_panes(self) -> list[str]:
        """Panes whose content is taller than the pane and would need scrolling (lists of messages excepted)."""
        return self.page.evaluate("""() => [...document.querySelectorAll(
              'aside.leftpane, main.datapane, aside.stimpane, footer.footer, .pane-body, .stepbody, .checkgrid')]
            .filter(el => el.scrollHeight - el.clientHeight > 1 || el.scrollWidth - el.clientWidth > 1)
            .map(el => (el.className || el.tagName) + ` (${el.scrollWidth}x${el.scrollHeight} in ${el.clientWidth}x${el.clientHeight})`)""")
