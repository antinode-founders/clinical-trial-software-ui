# CLAUDE.md

How Claude Code works in this repository. What the interface is designed to
do lives in the design file (the `design-file/` submodule): DES-0033 (this
interface), UND-0015 and REQ-0040 (touch operation), IFC-0029 (the API) and
REQ-0041 (pausing when the interface is lost). The API and the backend are
the `backend/` submodule; read its `CLAUDE.md` before changing either.

## Working loop

```bash
git submodule update --init --recursive   # backend/ has its own submodule: antinode-algorithms
(cd backend && uv sync --extra dev && make sim)   # simulator on :8080
npm install
npm run dev                  # http://localhost:5173
npm run typecheck && npm test
```

A change is done when the typecheck and tests pass and the screens it
touches have been looked at against the simulator, at 1280 × 800 (the rig's
screen: 2560 × 1600 at 200 %, Edge full screen), light and
dark, with no page scroll and no console errors (Playwright works).

## Rules

- **The API belongs to the backend.** Code is generated from
  `backend/proto/` into `src/gen/` (not committed). To change the API,
  change and commit it in the backend, then move the submodule pointer
  here.
- **No demo code.** `simulator.proto` is excluded from generation. Nothing
  here may behave differently for the simulator; show only what the backend
  reports (its name, its values).
- **The backend decides.** Limits, exposure, allowed values and steps, the
  trend catalogue: all from the API. Only the waveform preview is drawn here.
- **Touch first** (REQ-0040): targets of at least 48 px, steppers and
  buttons rather than typing, everything on one screen. Nothing scrolls,
  the page or a section, except lists such as log messages: controls must
  always be in view (user, 2026-12-15).
- **Brand through roles.** `src/brand/` is copied verbatim from
  `antinode-style-assets` (see `src/brand/SOURCE`); colours only through its
  CSS roles; alarm, caution and confirm only for device status.

## State, 2026-12-15

DES-0033 v3 layout: header · workflow/settings pane · data pane · stimulation
pane · status footer, all on one screen (no routes).

| Done | Not done |
|---|---|
| No stimulation pane, and Start trials disabled, during the hardware checks and screening | |
| Workflow: hardware checks (one card per instrument in a grid that fits without scrolling; any instrument or all run again at any time; a check asking for the operator, e.g. the push button, says so in its card) → screening (healthy volunteers: eight exclusion items, from no pre-existing conditions to not reporting to an investigator; no inclusion criteria yet) and consent → 10 set-up steps → experiment placeholders; going back asks first | Experiment workflows (placeholders only, not designed) |
| Steps are kept in the UI (localStorage, per session); each step allows only the energy it needs, the rest is set to 0 on entry | A backend workflow service: the step position is lost with the browser's storage |
| Settings pane opens from a plot, a stimulation bar or a footer section; program tiers, waveform preview, display scale | Audio recording: only the consent is recorded |
| Stimulation pane, slim (104 px, option A of the stimulation-pane designs): ultrasound and current bars, ▲▼, session max; a refusal shows beside it until tapped away; START/STOP, energy and data-integrity footer | Limits for baseline noise, electrode impedance, reflected power: TBD, so the operator judges (coupling uses the rig's own alert) |
| Session code instead of participant/study codes; `UpdateSession` for arm, screening, consent | Session file view after a restart; desktop shell and bundling (DES-0033: TBD) |
| Submodules: `backend/` on its working branch, `design-file/` on `main` | The old trend data menu was dropped with the Live screen |
| Header: safety chain is the controller link | Emergency stop and participant stop switch: none for now (user, 2026-12-15); no checks, no header tags |
| No scrolling at 1280 × 800, the rig's screen, on any workflow step or settings view (checked against the simulator, light and dark): the left pane widens to 600 px while a program's settings are open, with four control columns; the views of the tiers shown are one row of tabs; no program revision or tier markers (settings apply as made); the ten set-up steps in two columns, SNAP beside CMAP. Settings shared by every channel say so ("· SNAP and CMAP", from the channels' labels) | In a maximised (not full-screen) window, 1280 × 665, the set-up step list still scrolls |
| One clipping light per channel (footer and Data integrity), on its latest sweep, shown only once its electrodes are on: the SNAP step shows the SNAP light alone, both from the CMAP step. SNAP and CMAP electrode steps: Next waits until that step's own channel's light is clear (reason shown under the instructions); either step may be skipped. Enable stimulation (electrical settings) is apart from 0 mA: on, the DS5 is enabled while trials run, from 0 mA; off, it is disabled, the stimulation settings and the current arrows are greyed, and the recording keeps its timing from the ultrasound. Enable ultrasound likewise (off: no RF, the burst keeps its slot). No sham choice: a sham trial is one with the ultrasound off (user, 2026-12-16). Every trial starts on the generator's Sync, ultrasound on or off (backend). The workflow switches both on entering a set-up step (on, from 0, only where the step allows it: current from Locate to CMAP processing, ultrasound at coupling); the operator within it. Amplitudes are set only on the bars, not in the settings; pulse shape is the last row | Baseline noise limit: TBD |
| Plots (option C, user 2026-12-16): each fills its box, drawn at its pixel size; values inside it, each y value just below its grid line (a second scale at the right in its line's colour), x along the bottom, the unit on the top and last values; scales end on a round top | |
| Processed signal (2026-12-18): response plots draw `Sweep.processedUv` (the backend's transforms: baseline, then artefact removal) when it is sent, else the raw samples, grey where it is undefined, "AMS" or "blanked" in the plot's note; amplitude and latency come from the backend's measures on that signal. Filtering: Stimulus artefact · Model subtraction (Parker, α, fit start and end). Every setting in a channel's pane is that channel's own (input range under Amplifier; averaging and reject clipped under Measures) except the Digitiser tab (sample rate, before and after stimulus: one DAQ task, one sample clock and trigger), which says "These settings affect both SNAP and CMAP channels." (user, 2026-12-18: no group labels in the tab row). A channel's time-domain or activation plot opens all its tabs at Measures, which has "Clear activation plot" (display only, per session and channel: the curve restarts from the next trial) (user, 2026-12-18). Tabs in the order they act on the signal (user, 2026-12-18): Amplifier, Digitiser, Filtering (baseline, artefact, filter, averaging), Measures (window, amplitude, latency, reject clipped) | Chakravarthy model: in antinode-algorithms, not offered yet; turning artefact removal off is the raw view |
| Settings apply as they are made (no Live, Apply or Revert); a plot's settings are its own channel's; a reason (refusal, error) shows over the pane's foot until tapped away, not in a message box | Nothing is locked while stimulating yet (user, 2026-12-15); the backend would decide |

The design file's latest changes are on its `claude/confident-shannon-7nn9ta`
branch until merged into `main`; the submodule stays on `main`.

## Git

Work on the branch you are given; commit with clear messages and push.
Don't open pull requests unless asked.
