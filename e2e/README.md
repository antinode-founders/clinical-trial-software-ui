# Hardware-in-the-loop UI test

The whole clinical workflow, through every UI control, on the rig, with
[Hamish](https://github.com/antinode-founders/hamish) (an AD2 running the
patient simulator on the stim-amp-test-interface PCB) as the patient. It finds
what the simulated backend cannot: what the instruments actually deliver,
when, and what comes back through the amplifier.

```
pytest + Playwright (Python) ── e2e/test_clinical_workflow.py
  │ taps                 │ read-only checks          │ patient, presses, stimuli (in-process)
  ▼                      ▼                           ▼
Edge 1280×800 ─► Vite :5174 ─► rig backend :8090   ad2sim.sim.Simulator ── USB ── AD2
                                 │ USB / VISA / COM                               │
                  USB-6453 · 33522B → 240L · DS5 · D440 ── stim-amp-test-interface PCB
DS5 → 250 Ω load → CH1 (charge, peak mA, width, polarity) · 240L → 50 Ω tap → CH2 (drive, energy)
W1 ECAP → D440 ch1 (SNAP) · W2 CMAP → D440 ch2 (CMAP) · DIO2 → U1 → DAQ PFI2 (push button)
```

Each phase taps the UI, then compares what the UI shows, what the backend
reports and what Hamish measured. Every comparison goes into
`e2e/results/findings.md`; the test fails at the end if any did, so one bad
value does not hide the rest.

| Phase | Checked at the PCB (Hamish) |
|---|---|
| Hardware checks | Hamish presses the push button for its check |
| SNAP / CMAP electrodes, jig | Trials run, nothing is delivered |
| Locate | Peak current and charge (I × pulse width) per trial; one press per stimulus; ECAP/CMAP amplitude and latency against what Hamish played; responses go below threshold |
| Stim electrodes | Stimulator load against the PCB's 249.5 Ω |
| SNAP / CMAP processing | Gain, filters, sample rate, range (clipping), windows, measures, averaging, artefact, filter, reject clipped |
| Coupling | Ultrasound bursts and drive voltage on CH2 |
| Experiments | Pulse width, polarity, gap, shapes, enable switches, US envelope and duration (burst energy), repetition rates and US → stimulus offset (Hamish's 10 ns clock), operating ranges, safety limits |
| End | STOP stops delivery; end, restart, end; the SHA-256 shown is the file's |

Each step is also screenshotted (`results/screens/`) and checked for page or
pane scrolling; console errors fail the run.

## Set-up (rig computer)

- PCB switches: SW1 SCOPE ON, SW4 250 Ω, SW6 LOAD ONLY, SW5 CH2 MON, SW7 50 Ω
  LOAD, SW8 MATCHED, SW9/SW10 BROADBAND. DS5 output to J1/J2, the 240L (through
  the rig's attenuator) to J20, J11–J13 to D440 ch 1, J17–J19 to ch 2, J44 to
  the DAQ's DIO2. Never connected to a person.
- Instruments on and connected; the DS5's USB link up.
- Hamish loads its committed bitstream itself (`Simulator.connect(load="if-needed")`,
  SHA-256 checked); close `sim.html` first, since only one program can hold the AD2.

```bash
py -3.14 -m venv e2e/.venv     # or uv's 3.14: the backend's generated code needs protobuf ≥ 5.28
e2e/.venv/Scripts/python -m pip install -r e2e/requirements.txt -e "<hamish>/host/python[usb]"   # Hamish with connect(load=...): its branch claude/laughing-bardeen-ww2tkz until merged
(cd backend && make gen)       # the backend's Python client, used for read-only checks
e2e/.venv/Scripts/python -m pytest e2e
```

The fixtures start the rig backend (`--data-dir e2e/.sessions`) and Vite
unless something already listens on their ports. 8080 is NI's web server on the
rig computer, so the backend uses 8090.

| Variable | Default | |
|---|---|---|
| `BACKEND_PORT` | 8090 | rig backend |
| `UI_PORT` | 5174 | Vite (the dev server on 5173 is left alone) |
| `E2E_SESSIONS_DIR` | `e2e/.sessions` | where session files go (for the SHA-256 check) |
| `BROWSER_CHANNEL` | `msedge` | the rig's browser |
| `HEADED` | off | `1` to watch it |

A run takes about 20 minutes and stimulates into the PCB's dummy loads only:
at most 6 mA and 20 % ultrasound drive (0.1 W).
