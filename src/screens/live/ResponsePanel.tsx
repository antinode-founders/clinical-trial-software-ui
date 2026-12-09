// Live evoked responses: the last eight sweeps per channel, with the
// measurement window and blanking shaded, and the latest measures.
import { ConnectError } from "@connectrpc/connect";
import { useState } from "react";

import { api } from "../../api/client.js";
import { useRig } from "../../api/rig.js";
import { useStream } from "../../api/stream.js";
import { StimulationState } from "../../gen/antinode/trial/v1/control_pb.js";
import type { ChannelMeasure, Sweep } from "../../gen/antinode/trial/v1/data_pb.js";
import { fmt } from "../../model/program.js";
import { polyline } from "../../model/waveform.js";

const KEEP = 8;
const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-4)", "var(--series-3)"];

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
  const processing = new Map((program?.processing?.channels ?? []).map((c) => [c.channelId, c]));
  const blankUs = program?.processing?.artefact.case === "blanking" ? program.processing.artefact.value.durationUs : 0;
  const pre = program?.measurement?.digitiser?.preStimulusUs ?? 0;
  const span = pre + (program?.measurement?.digitiser?.postStimulusUs ?? 10_000);
  const x = (us: number) => ((us + pre) / span) * 600;

  return (
    <section className="panel" aria-labelledby="h-resp" style={{ flex: "1.15 1 0", display: "flex", flexDirection: "column", gap: 8 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 id="h-resp">Evoked response · live</h2>
        <div className="row">
          <span className="mono muted" style={{ fontSize: 12 }}>
            trial {String(status?.currentTrial ?? 0n)} · last {KEEP} sweeps
          </span>
          {state === StimulationState.HARDWARE_STOPPED && <span className="tag bad">Stopped in hardware</span>}
          {state === StimulationState.FAULT_STOPPED && <span className="tag bad">Stopped by the rig</span>}
          {zeroed && <span className="mono muted" style={{ fontSize: 12 }} title={zeroed.result}>zeroed {zeroed.at}</span>}
          <button type="button" className="btn" disabled={!control.held || !sid || zeroing}
            onClick={async () => {
              setZeroing(true);
              await act(async () => {
                const r = await api.stimulation.zeroStimulator({ sessionId: sid });
                setZeroed({ at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }), result: r.result });
              });
              setZeroing(false);
            }}>{zeroing ? "Zeroing…" : "Zero stimulator"}</button>
          {running
            ? <button type="button" className="btn" disabled={!control.held} onClick={() => act(() => api.stimulation.pauseStimulation({ sessionId: sid }))}>Pause stimulation</button>
            : <button type="button" className="btn primary" disabled={!control.held || !sid} onClick={() => act(async () => { await api.stimulation.startStimulation({ sessionId: sid }); await rig.refreshProgram(); })}>Start stimulation</button>}
        </div>
      </div>
      {message && <div className="notice warn" role="status">{message}</div>}
      <div style={{ flex: "1 1 0", minHeight: 0, display: "grid", gridTemplateColumns: `repeat(${Math.max(1, channels.length)}, minmax(0, 1fr))`, gap: 12 }}>
        {channels.map((ch, i) => {
          const list = sweeps[ch.channelId] ?? [];
          const all = list.flatMap((s) => Array.from(s.samplesUv));
          const lo = Math.min(-1, ...all), hi = Math.max(1, ...all);
          const proc = processing.get(ch.channelId);
          const m = measures[ch.channelId];
          const [, kind, site] = ch.label.split(" · ");
          return (
            <div key={ch.channelId} style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0, minHeight: 0 }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span className="eyebrow">{kind} · {site}</span>
                <span className="mono" style={{ fontSize: 12.5 }}>
                  {m ? (m.rejected ? "rejected" : `${fmt.amplitude(m.amplitude, m.amplitudeUnit)} · ${fmt.num(m.latencyMs)} ms`) : "—"}
                </span>
              </div>
              <div style={{ flex: "1 1 0", minHeight: 0 }}>
                <svg viewBox="0 0 600 220" preserveAspectRatio="none" className="chart" role="img" aria-label={`${ch.label} sweeps`}>
                  {proc && <rect x={x(proc.windowStartUs)} y="0" width={x(proc.windowEndUs) - x(proc.windowStartUs)} height="220" style={{ fill: "var(--accent-soft)" }} />}
                  {blankUs > 0 && <rect x={x(0)} y="0" width={x(blankUs) - x(0)} height="220" style={{ fill: "var(--surface-2)" }} />}
                  <line className="grid-line" x1="0" y1={220 - ((0 - lo) / (hi - lo)) * 220} x2="600" y2={220 - ((0 - lo) / (hi - lo)) * 220} />
                  <line className="grid-line" x1={x(0)} y1="0" x2={x(0)} y2="220" />
                  {list.map((s, k) => (
                    <polyline key={String(s.trialNumber)} className="trace" points={polyline(s.samplesUv, 600, 220, lo, hi)}
                      style={{ stroke: COLORS[i % COLORS.length], opacity: k === list.length - 1 ? 1 : 0.12 + 0.05 * k }} />
                  ))}
                </svg>
              </div>
              <div className="mono muted" style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5 }}>
                <span>{fmt.ms(-pre)}</span><span>0</span><span>{fmt.ms(span - pre)} ms</span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
