// The status pane (DES-0033): energy delivered, data integrity as lights, and
// STOP, which becomes Start once trials have stopped. Tapping a section shows
// its details in the left pane.
import { ConnectError } from "@connectrpc/connect";
import { useState } from "react";

import { api } from "../api/client.js";
import { useLive, type Live } from "../api/live.js";
import { useRig, type Rig } from "../api/rig.js";
import { Severity } from "../gen/antinode/trial/v1/common_pb.js";
import { StimulationState } from "../gen/antinode/trial/v1/control_pb.js";
import { Icon, ICONS } from "../components/controls.js";
import { fmt } from "../model/program.js";
import { isSelected, useWorkflow } from "../workflow/context.js";

export type Light = "ok" | "warn" | "bad" | "off";
export interface IntegrityItem { id: string; name: string; short: string; value: string; light: Light; note: string }

/** Each data-integrity item as the backend reports it. Where the design leaves a limit TBD, the value is shown without a verdict. */
export function integrity(rig: Rig, live: Live): IntegrityItem[] {
  const { status, session } = rig;
  const alerts = status?.alerts ?? [];
  const open = (id: string) => alerts.find((a) => a.alertId === id && !a.acknowledged);
  const last = live.trials[live.trials.length - 1];
  const latest = Object.values(live.sweeps).map((s) => s[s.length - 1]).filter(Boolean);
  // Channels by their label's first two parts (e.g. "Ch1 · SNAP"), not their ids.
  const name = (id: string) => rig.program?.measurement?.channels.find((c) => c.channelId === id)?.label.split(" · ").slice(0, 2).join(" · ") || id;
  const clipped = latest.filter((s) => s.clipped).map((s) => name(s.channelId));
  const rejected = last?.measures.filter((m) => m.rejected).map((m) => name(m.channelId)) ?? [];
  const reflected = open("reflected_power");
  const compliance = open("stimulator_compliance");
  return [
    { id: "reflected", name: "Reflected power", short: "Reflected", note: "RF amplifier · above the coupling threshold raises an alert",
      value: last && last.ultrasoundAmplitudePermille ? `${fmt.num(last.reflectedPowerPercent, 1)} %` : "no ultrasound",
      light: reflected ? "warn" : last?.ultrasoundAmplitudePermille ? "ok" : "off" },
    { id: "compliance", name: "Stimulator compliance", short: "Compliance", note: "DS5 · out of compliance flags trials (REQ-0044)",
      value: compliance ? "out of compliance" : last?.stimulusCurrentUa ? "in compliance" : "no current", light: compliance ? "warn" : last?.stimulusCurrentUa ? "ok" : "off" },
    { id: "clipping", name: "Amplifier clipping", short: "Clipping", note: "each channel's latest sweep",
      value: clipped.length ? `clipped: ${clipped.join(", ")}` : rejected.length ? `rejected: ${rejected.join(", ")}` : latest.length ? "none" : "no sweeps",
      light: clipped.length || rejected.length ? "warn" : latest.length ? "ok" : "off" },
    { id: "load", name: "Stim electrode impedance", short: "Stim Z", note: "DS5 peak voltage over peak current · coarse · range TBD",
      value: last?.stimulusLoadOhm !== undefined ? `${fmt.num(last.stimulusLoadOhm / 1000, 1)} kΩ` : "not reported", light: "off" },
    { id: "audio", name: "Audio recording", short: "Audio", note: "time-synced audio · not yet recorded by the backend",
      value: session?.metadata?.audioConsent ? "consent given · not recording" : "no consent", light: "off" },
  ];
}

export function StatusFooter() {
  const rig = useRig();
  const live = useLive();
  const w = useWorkflow();
  const { status, limits, session, control } = rig;
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const e = status?.exposure;
  const limit = (id: string) => limits?.limits.find((l) => l.limitId === id)?.value;
  const isptaLimit = limit("ispta_water");
  const items = integrity(rig, live);
  const alarms = (status?.alerts ?? []).filter((a) => !a.acknowledged && a.severity === Severity.ALARM);
  const others = (status?.alerts ?? []).filter((a) => !a.acknowledged).length;
  const state = status?.stimulation ?? StimulationState.STOPPED;
  const running = state === StimulationState.RUNNING;
  const sid = session?.sessionId ?? "";
  // Why Start trials is not available, if it is not: shown on hover, since a disabled button says nothing itself.
  // Nothing is stimulated during the hardware checks or screening; trials start from participant set-up.
  const notYet = !session ? "Open a session first."
    : w.progress.step < 2 ? "Trials start from participant set-up: nothing is stimulated during the hardware checks or clinical screening."
    : !control.held ? "Take control first."
    : "";

  const call = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setMessage("");
    try { await fn(); } catch (err) { setMessage(ConnectError.from(err).rawMessage); } finally { setBusy(false); }
  };

  return (
    <footer className="footer">
      <button type="button" className="tile" style={{ flex: "0 0 300px" }} aria-pressed={isSelected(w, { kind: "energy" })}
        onClick={() => w.toggle({ kind: "energy" })}>
        <Icon d={ICONS.energy} color="var(--accent)" />
        <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
          <span className="tl">Energy delivered</span>
          <span className="tv">{e ? `MI ${fmt.num(e.mechanicalIndex)} · TI ${fmt.num(e.thermalIndex)} · I_SPTA ${fmt.num(e.isptaWaterMwPerCm2, 0)}${isptaLimit ? `/${isptaLimit}` : ""}` : "—"}</span>
        </span>
      </button>
      <button type="button" className="tile" aria-pressed={isSelected(w, { kind: "integrity" })} onClick={() => w.toggle({ kind: "integrity" })}>
        <Icon d={ICONS.integrity} color={alarms.length ? "var(--alarm)" : others ? "var(--caution)" : "var(--accent)"} />
        <span style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: "1 1 0" }}>
          <span className="tl">Data integrity{others ? ` · ${others} to check` : ""}</span>
          <span className="lights">
            {items.map((i) => (
              <span key={i.id} className="light" title={`${i.name}: ${i.value}`}>
                <span className={`lt ${i.light}`} aria-hidden="true">{i.light === "ok" ? "✓" : i.light === "off" ? "•" : "!"}</span>
                <span className="mono">{i.id === "load" && i.value !== "not reported" ? `Z ${i.value}` : i.short}</span>
              </span>
            ))}
          </span>
        </span>
      </button>
      <div className="stopbox">
        {message && <span className="mono" role="alert" style={{ fontSize: 11, color: "var(--alarm)", maxWidth: 240 }}>{message}</span>}
        {running || state === StimulationState.PAUSED
          ? <button type="button" className="btn stop" disabled={!control.held || busy}
              onClick={() => void call(() => api.stimulation.stopStimulation({ sessionId: sid }))}>STOP</button>
          : <span title={notYet || undefined} style={{ display: "inline-flex" }}>
              <button type="button" className="btn primary start" disabled={!!notYet || busy} aria-describedby={notYet ? "start-why" : undefined}
                onClick={() => void call(async () => { await api.stimulation.startStimulation({ sessionId: sid }); await rig.refreshProgram(); })}>
                Start trials
              </button>
              {notYet && <span id="start-why" hidden>{notYet}</span>}
            </span>}
      </div>
    </footer>
  );
}
