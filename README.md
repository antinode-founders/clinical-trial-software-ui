# clinical-trial-software-ui

Touch-screen operator UI for the ulnar nerve ultrasound and stimulation rig:
session set-up, equipment checks and the live session. It is a client of
[`clinical-trial-software-backend`](https://github.com/antinode-founders/clinical-trial-software-backend)
and works the same against the rig and the simulator: it has no demo code
and no way to tell them apart, beyond showing the name the backend reports.

This repository is also where the final application comes together: the
backend and the design file are submodules, and the bundled application will
ship this UI with the backend's Python code.

```mermaid
flowchart LR
  UI["This UI<br/>React + TypeScript"] -- "Connect over HTTP<br/>(generated client)" --> B["backend/ (submodule)<br/>rig or simulator process"]
  P["backend/proto/"] -- buf generate --> G["src/gen/<br/>not committed"]
  G --> UI
  D["design-file/ (submodule)<br/>requirements, risks, design"]
```

| Submodule | Repository | Tracks |
|---|---|---|
| `backend/` | clinical-trial-software-backend (with its own submodule, `antinode-algorithms/`) | `main` |
| `design-file/` | ulnar-nerve-trial-design | `main` |

```bash
git clone --recurse-submodules https://github.com/antinode-founders/clinical-trial-software-ui
git submodule update --init --recursive  # in a clone made without --recurse-submodules
git submodule update --remote backend && git submodule update --init --recursive  # move to the backend's latest main, then commit the new pointer
```

## Running against the simulator

```bash
(cd backend && uv sync --extra dev && make sim)   # simulator on :8080, with a session open for P-014
npm install
npm run dev                                        # http://localhost:5173, API calls forwarded to :8080
```

`BACKEND_URL=http://host:port npm run dev` points the dev server at another
backend. A built UI served from elsewhere calls `VITE_BACKEND_URL`, which
the backend must allow as a CORS origin.

| Command | Does |
|---|---|
| `npm run dev` | dev server with hot reload |
| `npm test` | unit tests of the program and waveform model |
| `npm run typecheck` | regenerates the API code, then type-checks |
| `npm run build` | production build into `dist/` |

## What is where

| Path | Holds |
|---|---|
| `src/api/` | transport and clients, the control lease, live streams, the shared rig state |
| `src/model/` | pure helpers: editing a draft program, units, waveform geometry (unit-tested) |
| `src/components/` | touch controls (stepper, segmented buttons with shape pictures, tabs, toggle) and the header |
| `src/screens/` | Set-up, Checks, Live (`live/`: program, responses, trend, footer and side panel) |
| `src/brand/` | antinode brand files copied verbatim; see `src/brand/SOURCE` |
| `backend/` | the backend, as a submodule; the API is `backend/proto/` |
| `design-file/` | the design and development file, as a submodule, for reference |

## Rules

- **The backend decides.** Exposure, limits, allowed values and step sizes,
  the trend catalogue: all come from the API. The UI only draws the waveform
  preview itself.
- **Nothing is sent until it is applied.** Every edit is validated by the
  backend as it is made; a program that would break a limit is shown as
  refused and cannot be applied.
- **One screen in control.** The UI takes the control lease and renews it
  each second. If it stops (a crash, a lost network), the backend pauses
  stimulation. Other screens can watch and take control.
- **The API is the backend's.** It is generated from `backend/proto/` and
  changed only in the backend repository; the submodule pointer records
  which version the UI is built against.
- **No demo code.** `simulator.proto` is excluded from code generation, so the
  UI cannot call the simulator even by mistake.
- **Touch first.** Targets of at least 48 px, steppers and buttons rather
  than typing, and every screen fits 1440 × 900 without page scrolling.
- **Brand through roles.** Colours come from the brand's CSS roles; alarm,
  caution and confirm are used only for device status.

## Not built yet

Workflows screen (the backend's workflow service is not built), the session
file view (the backend's NWB writer is not built), ending a session, and the
desktop shell. The plan is to add the shell (Tauri) when the UI moves to the
rig: it wraps this same web app.
