# CLAUDE.md

How Claude Code works in this repository. What the interface is designed to
do lives in the design file (the `design-file/` submodule): DES-0033 (this
interface), UND-0015 and REQ-0040 (touch operation), IFC-0029 (the API) and
REQ-0041 (pausing when the interface is lost). The API and the backend are
the `backend/` submodule; read its `CLAUDE.md` before changing either.

## Working loop

```bash
git submodule update --init
(cd backend && uv sync --extra dev && make sim)   # simulator on :8080
npm install
npm run dev                  # http://localhost:5173
npm run typecheck && npm test
```

A change is done when the typecheck and tests pass and the screens it
touches have been looked at against the simulator, at 1440 × 900, light and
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
  buttons rather than typing, everything on one screen; a section may
  scroll, the page may not.
- **Brand through roles.** `src/brand/` is copied verbatim from
  `antinode-style-assets` (see `src/brand/SOURCE`); colours only through its
  CSS roles; alarm, caution and confirm only for device status.

## State, 2026-12-03

| Done | Not done |
|---|---|
| Set-up, Checks and Live screens wired to the API; control lease; touch controls | Workflows screen (backend service not built) |
| Program tiers, waveform preview, live sweeps, trend and its data menu, footer and side panel; ending a session and its file view | Session file view after a restart: the UI shows only the session it ended itself |
| Submodules: `backend/` on its working branch, `design-file/` on `main` | Desktop shell and bundling with the backend (DES-0033: TBD) |

The design file's latest changes are on its `claude/confident-shannon-7nn9ta`
branch until merged into `main`; the submodule stays on `main`.

## Git

Work on the branch you are given; commit with clear messages and push.
Don't open pull requests unless asked.
