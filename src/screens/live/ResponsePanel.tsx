// Live evoked responses: the last eight sweeps per channel, with the
// measurement window and blanking shaded, and the latest measures. Each
// channel has a fixed vertical scale the operator chooses (never automatic),
// and an optional, display-only removal of the DC offset.
import { ConnectError } from "@connectrpc/connect";
import { useState } from "react";

import { api } from "../../api/client.js";
import { useRig } from "../../api/rig.js";
import { useStream } from "../../api/stream.js";
import { StimulationState } from "../../gen/antinode/trial/v1/control_pb.js";
import type { AmplifierChannel } from "../../gen/antinode/trial/v1/program_pb.js";
import type { ChannelMeasure, Sweep } from "../../gen/antinode/trial/v1/data_pb.js";
import { Toggle } from "../../components/controls.js";
import { fmt } from "../../model/program.js";
import { polyline } from "../../model/waveform.js";

const KEEP = 8;
const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-4)", "var(--series-3)"];
/** Full-scale choices, ± µV at the electrodes. */
const SCALES_UV = [5, 10, 20, 50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000];
const H = 220;

const STATE: Record<StimulationState, [string, string]> = {
  [StimulationState.UNSPECIFIED]: ["—", ""],
  [StimulationState.STOPPED]: ["Stopped", ""],
  [StimulationState.RUNNING]: ["Running", "acc"],
  [StimulationState.PAUSED]: ["Paused", ""],
  [StimulationState.HARDWARE_STOPPED]: ["Stopped in hardware", "bad"],
  [StimulationState.FAULT_STOPPED]: ["Stopped by the rig", "bad"],
};

const uv = (v: number) => (Math.abs(v) >= 1000 ? `${+(v / 1000).toFixed(2)} mV` : `${+v.toFixed(1)} µV`);

/** A per-viewer display choice, kept in this browser only. */
function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const s = localStorage.getItem(key);
      return s === null ? initial : (JSON.parse(s) as T);
    } catch { return initial; }
  });
  return [value, (v: T) => {
    setValue(v);
    try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* not kept: fine */ }
  }];
}

export function ResponsePanel() {
  const rig = useRig();
  const { session, program, status, control } = rig;
  const [sweeps, setSweeps] = useState<Record<string, Sweep[]>>({});
  const [measures, setMeasures] = useState<Record<string, ChannelMeasure>>({});
  const [message, setMessage] = useState("");
  // When the stimulator was last auto-zeroed; what it reported goes into the session notes.
  const [zeroed, setZeroed] = useState<{ at: string; result: string }>();
  const [zeroing, setZeroing] = useState(false);
  const sid = session?.sessionId ?? "";

  useStream((signal) => (sid ? api.data.streamSweeps({ sessionId: sid, decimation: 2 }, { signal }) : null),
    (r) => {
      const s = r.sweep!;
      setSweeps((prev) => ({ ...prev, [s.channelId]: [...(prev[s.channelId] ?? []), s].slice(-KEEP) }));
    }, [sid]);
  useStream((signal) => (sid ? api.data.streamTrials({ sessionId: sid }, { signal }) : null),
    (r) => setMeasures(Object.fromEntries(r.trial!.measures.map((m) => [m.channelId, m]))), [sid]);

  const state = status?.stimulation ?? StimulationState.STOPPED;
  const running = state === StimulationState.RUNNING;
  const act = async (call: () => Promise<unknown>) => {
    setMessage("");
    try { await call(); } catch (e) { setMessage(ConnectError.from(e).rawMessage); }
  };

  const channels = program?.measurement?.channels ?? [];
  const [stateText, stateClass] = STATE[state] ?? ["—", ""];

  return (
    <section className="panel" aria-labelledby="h-resp" style={{ flex: "1.2 1 0", display: "flex", flexDirection: "column", gap: 6 }}>
      {/* One fixed slot per piece of status: nothing here moves when a value changes. */}
      <div className="slots" style={{ height: 48 }}>
        <h2 id="h-resp" style={{ flex: "none" }}>Evoked response</h2>
        <span className="slot mono muted" style={{ width: "12ch" }}>trial {String(status?.currentTrial ?? 0n)}</span>
        <span className={`tag fixed ${stateClass}`} style={{ width: "21.5ch" }}>{stateText}</span>
        <span className="spacer" />
        <button type="button" className="btn" style={{ width: 150, flex: "none", flexDirection: "column", gap: 3 }}
          disabled={!control.held || !sid || zeroing} title={zeroed?.result} aria-label="Zero stimulator"
          onClick={async () => {
            setZeroing(true);
            await act(async () => {
              const r = await api.stimulation.zeroStimulator({ sessionId: sid });
              setZeroed({ at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }), result: r.result });
            });
            setZeroing(false);
          }}>
          <span>{zeroing ? "Zeroing…" : "Zero stimulator"}</span>
          <span className="mono muted" style={{ fontSize: 10.5, fontWeight: 400 }}>{zeroed ? `last ${zeroed.at}` : "not yet zeroed"}</span>
        </button>
        {running
          ? <button type="button" className="btn" style={{ width: 170, flex: "none" }} disabled={!control.held}
              onClick={() => act(() => api.stimulation.pauseStimulation({ sessionId: sid }))}>Pause stimulation</button>
          : <button type="button" className="btn primary" style={{ width: 170, flex: "none" }} disabled={!control.held || !sid}
              onClick={() => act(async () => { await api.stimulation.startStimulation({ sessionId: sid }); await rig.refreshProgram(); })}>Start stimulation</button>}
      </div>
      <div className={`msgslot${message ? " warn" : ""}`} style={{ height: 36 }} role="status">
        {message || <span className="muted">Each plot keeps the scale you set; "DC off" changes the display only, not the recording or the amplifier.</span>}
      </div>
      <div style={{ flex: "1 1 0", minHeight: 0, display: "grid", gridTemplateColumns: `repeat(${Math.max(1, channels.length)}, minmax(0, 1fr))`, gap: 12 }}>
        {channels.map((ch, i) => (
          <ChannelPlot key={ch.channelId} ch={ch} color={COLORS[i % COLORS.length]} sweeps={sweeps[ch.channelId] ?? []}
            measure={measures[ch.channelId]} />
        ))}
      </div>
    </section>
  );
}

function ChannelPlot({ ch, color, sweeps, measure }: { ch: AmplifierChannel; color: string; sweeps: Sweep[]; measure?: ChannelMeasure }) {
  const { program } = useRig();
  const fallback = ch.channelId.startsWith("cmap") ? 5_000 : ch.channelId.startsWith("snap") ? 20 : 100;
  const [scale, setScale] = useStored(`response.scale.${ch.channelId}`, fallback);
  const [dcOff, setDcOff] = useStored(`response.dcoff.${ch.channelId}`, false);

  const proc = program?.processing?.channels.find((c) => c.channelId === ch.channelId);
  const blankUs = program?.processing?.artefact.case === "blanking" ? program.processing.artefact.value.durationUs : 0;
  const pre = program?.measurement?.digitiser?.preStimulusUs ?? 0;
  const span = pre + (program?.measurement?.digitiser?.postStimulusUs ?? 10_000);
  const x = (us: number) => ((us + pre) / span) * 600;
  const y = (v: number) => H / 2 - (v / scale) * (H / 2);
  const i = SCALES_UV.indexOf(scale);
  const [, kind, site] = ch.label.split(" · ");

  const shown = (s: Sweep): ArrayLike<number> => {
    if (!dcOff) return s.samplesUv;
    // Display only: the mean of the pre-stimulus samples is taken off (all samples if none are pre-stimulus).
    const n = Math.max(0, Math.round((-s.firstSampleUs * s.sampleRateHz) / 1e6));
    const part = n > 0 ? s.samplesUv.slice(0, n) : s.samplesUv;
    let sum = 0;
    for (const v of part) sum += v;
    const mean = part.length ? sum / part.length : 0;
    return s.samplesUv.map((v) => v - mean);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0, minHeight: 0 }}>
      <div className="slots" style={{ height: 18 }}>
        <span className="eyebrow" style={{ flex: "1 1 0", whiteSpace: "nowrap" }}>{kind} · {site}</span>
        {/* Room for the longest reading, e.g. "12.34 mV · 12.34 ms". */}
        <span className="slot mono" style={{ fontSize: 12, width: "20ch", textAlign: "right" }}>
          {measure ? (measure.rejected ? "rejected" : `${fmt.amplitude(measure.amplitude, measure.amplitudeUnit)} · ${fmt.num(measure.latencyMs)} ms`) : "—"}
        </span>
      </div>
      <div className="slots" style={{ height: 48, gap: 8 }}>
        <span className="slot muted" style={{ fontSize: 11 }}>Scale</span>
        <div className="stepper" style={{ gridTemplateColumns: "44px 8.5ch 44px", height: 48, flex: "none" }}>
          <button type="button" aria-label={`Smaller scale, ${kind}`} disabled={i <= 0}
            onClick={() => setScale(SCALES_UV[Math.max(0, i - 1)])}>−</button>
          <output style={{ fontSize: 13 }}>±{uv(scale)}</output>
          <button type="button" aria-label={`Larger scale, ${kind}`} disabled={i < 0 || i >= SCALES_UV.length - 1}
            onClick={() => setScale(SCALES_UV[Math.min(SCALES_UV.length - 1, i + 1)])}>+</button>
        </div>
        <span className="spacer" />
        <span style={{ flex: "none", width: 92 }}>
          <Toggle on={dcOff} onChange={setDcOff}>
            <span style={{ fontSize: 12 }}>DC off<br /><span className="muted" style={{ fontSize: 10.5 }}>display</span></span>
          </Toggle>
        </span>
      </div>
      <div style={{ flex: "1 1 0", minHeight: 0, display: "grid", gridTemplateColumns: "52px minmax(0, 1fr)", gap: 4 }}>
        <div className="mono muted" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", alignItems: "flex-end", fontSize: 10 }}>
          {[1, 0.5, 0, -0.5, -1].map((f) => <span key={f}>{f === 0 ? "0" : `${f > 0 ? "+" : "−"}${uv(Math.abs(f * scale))}`}</span>)}
        </div>
        <svg viewBox={`0 0 600 ${H}`} preserveAspectRatio="none" className="chart" role="img" aria-label={`${ch.label} sweeps, ±${uv(scale)}`}>
          {proc && <rect x={x(proc.windowStartUs)} y="0" width={x(proc.windowEndUs) - x(proc.windowStartUs)} height={H} style={{ fill: "var(--accent-soft)" }} />}
          {blankUs > 0 && <rect x={x(0)} y="0" width={x(blankUs) - x(0)} height={H} style={{ fill: "var(--surface-2)" }} />}
          {[0.5, -0.5].map((f) => <line key={f} className="grid-line" x1="0" y1={y(f * scale)} x2="600" y2={y(f * scale)} style={{ opacity: 0.6 }} />)}
          <line className="grid-line" x1="0" y1={y(0)} x2="600" y2={y(0)} />
          <line className="grid-line" x1={x(0)} y1="0" x2={x(0)} y2={H} />
          {sweeps.map((s, k) => (
            <polyline key={String(s.trialNumber)} className="trace" points={polyline(shown(s), 600, H, -scale, scale)}
              style={{ stroke: color, opacity: k === sweeps.length - 1 ? 1 : 0.12 + 0.05 * k }} />
          ))}
        </svg>
        <span />
        <div className="mono muted" style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5 }}>
          <span>{fmt.ms(-pre)}</span><span>0</span><span>{fmt.ms(span - pre)} ms</span>
        </div>
      </div>
    </div>
  );
}
