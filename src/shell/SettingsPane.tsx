// The left pane's settings and details: whatever was tapped, with the way back
// to the workflow. Replaces the workflow while open; never a dialog (DES-0033).
import { ConnectError } from "@connectrpc/connect";
import { useState, type ReactNode } from "react";

import { api } from "../api/client.js";
import { useLive } from "../api/live.js";
import { useRig } from "../api/rig.js";
import { Severity } from "../gen/antinode/trial/v1/common_pb.js";
import { Toggle } from "../components/controls.js";
import { armName } from "../components/Header.js";
import { SCALES_UV, useDcOff, useScale, uv } from "../model/display.js";
import { fmt } from "../model/program.js";
import { ProgramPanel } from "../components/ProgramPanel.js";
import { useWorkflow, type Selection } from "../workflow/context.js";
import { channelsInUse, SUBS, TOPS } from "../workflow/model.js";
import { integrity } from "./StatusFooter.js";
import { BackConfirm } from "./WorkflowPane.js";

export function SettingsPane({ selection }: { selection: Selection }) {
  const w = useWorkflow();
  const { program, control } = useRig();
  const channels = program?.measurement?.channels ?? [];
  let title = "", kind = "Settings", body: ReactNode = null;
  switch (selection.kind) {
    case "back": return <BackConfirm step={selection.step} sub={selection.sub} />;
    case "channel": {
      const i = Math.max(0, channels.findIndex((c) => c.channelId === selection.channelId));
      const ch = channels[i];
      title = ch ? ch.label.split(" · ").slice(0, 2).join(" · ") : selection.channelId;
      body = <>
        <DisplaySettings channelId={selection.channelId} />
        {/* Every view of the channel's settings, opening at Measures: its window and how it is measured, beside the
            plots tapped to get here (user, 2026-12-18). */}
        <ProgramPanel key={selection.channelId} tiers={["meas", "proc"]} initialTier="proc" initialSub="meas" initialChannel={i} />
      </>;
      break;
    }
    case "stim":
      title = selection.which === "us" ? "Ultrasound" : "Electrical stimulus";
      body = <ProgramPanel key={selection.which} tiers={["stim", "ranges"]} initialTier="stim" initialSub={selection.which} />;
      break;
    case "energy": kind = "Details"; title = "Energy delivered"; body = <EnergyDetails />; break;
    case "integrity": kind = "Details"; title = "Data integrity"; body = <IntegrityDetails />; break;
    case "end": kind = "Session"; title = "End or restart"; body = <EndSession />; break;
  }
  return (
    <div className="pane-body" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 12, flex: "none" }}>
        <button type="button" className="btn" style={{ flex: "none" }} aria-label="Back to workflow" onClick={() => w.select(null)}>← Workflow</button>
        <div style={{ minWidth: 0 }}>
          <p className="eyebrow">{kind}</p>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>{title}</h2>
        </div>
        {(selection.kind === "channel" || selection.kind === "stim") && !control.held && <>
          <span className="spacer" />
          <span className="tag warn" title="Take control in the header">not in control · changes not sent</span>
        </>}
      </div>
      <div style={{ flex: "1 1 0", minHeight: 0, display: "flex", flexDirection: "column", gap: 10, overflowY: selection.kind === "channel" || selection.kind === "stim" ? "visible" : "auto" }}>
        {body}
      </div>
    </div>
  );
}

/** Software-only zoom: changes the screen, not the recording or the amplifier. */
function DisplaySettings({ channelId }: { channelId: string }) {
  const [scale, setScale] = useScale(channelId);
  const [dcOff, setDcOff] = useDcOff(channelId);
  const i = SCALES_UV.indexOf(scale);
  return (
    <div className="lock" style={{ gap: 10, flex: "none", padding: "6px 10px" }}>
      <div className="clabel" style={{ margin: 0, flex: "1 1 0", display: "block" }}>Display scale<br /><span className="muted">software only · the recording is unchanged</span></div>
      <div className="row" style={{ flex: "none" }}>
        <div className="stepper" style={{ gridTemplateColumns: "48px 9ch 48px", height: 48, flex: "none" }}>
          <button type="button" aria-label="Smaller scale" disabled={i <= 0} onClick={() => setScale(SCALES_UV[Math.max(0, i - 1)])}>−</button>
          <output style={{ fontSize: 13 }}>±{uv(scale)}</output>
          <button type="button" aria-label="Larger scale" disabled={i < 0 || i >= SCALES_UV.length - 1}
            onClick={() => setScale(SCALES_UV[Math.min(SCALES_UV.length - 1, i + 1)])}>+</button>
        </div>
        <Toggle on={dcOff} onChange={setDcOff}><span style={{ fontSize: 12 }}>DC off</span></Toggle>
      </div>
    </div>
  );
}

function EnergyDetails() {
  const { status, limits } = useRig();
  const e = status?.exposure;
  if (!e) return <p className="muted">No exposure reported yet.</p>;
  return <>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
      {[
        ["Mechanical index", fmt.num(e.mechanicalIndex), ""],
        ["Thermal index · TIS", fmt.num(e.thermalIndex), ""],
        ["I_SPTA", fmt.num(e.isptaWaterMwPerCm2, 0), "mW/cm²"],
        ["Temporal-max power", fmt.num(e.temporalMaxPowerW, 1), "W"],
        ["Entry power", fmt.num(e.entryPowerMw, 0), "mW"],
        ["Stim charge / phase", fmt.num(e.chargePerPhaseUc), "µC"],
      ].map(([n, v, u]) => (
        <div key={n}><p className="eyebrow">{n}</p><p className="mono" style={{ margin: "2px 0 0", fontSize: 20 }}>{v} <span className="muted" style={{ fontSize: 12 }}>{u}</span></p></div>
      ))}
    </div>
    <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 10, borderTop: "1px solid var(--rule)" }}>
      {[["ispta_water", e.isptaWaterMwPerCm2], ["mechanical_index", e.mechanicalIndex], ["isppa_water", e.isppaWaterWPerCm2],
        ["stimulus_average_current", e.averageCurrentUa]].map(([id, value]) => {
        const l = limits?.limits.find((x) => x.limitId === id);
        if (!l || l.value === undefined) return null;
        const v = value as number;
        return (
          <div key={l.limitId}>
            <div className="mono row" style={{ justifyContent: "space-between", fontSize: 12 }}>
              <span>{l.description}</span><span>{fmt.num(v, v < 10 ? 2 : 0)} / {l.value} {l.unit}</span>
            </div>
            <div className="bar"><div style={{ width: `${Math.min(100, (v / l.value) * 100)}%`, background: "var(--accent)" }} /></div>
            <span className="mono muted" style={{ fontSize: 11 }}>{l.requirement}</span>
          </div>
        );
      })}
    </div>
    <p className="muted" style={{ margin: 0, fontSize: 12 }}>
      Session sonication {fmt.num(status?.sonicationThisSessionS ?? 0, 1)} s.{!e.calibrated && " Indicative only: no hydrophone calibration is loaded."}
    </p>
  </>;
}

function IntegrityDetails() {
  const rig = useRig();
  const live = useLive();
  const w = useWorkflow();
  const { status, session } = rig;
  const sid = session?.sessionId ?? "";
  return <>
    {/* One item a block: light and name, the value on its own line, the note under it (user, 2026-12-15: the
        three side by side overlapped). */}
    {integrity(rig, live, channelsInUse(w.progress)).map((i) => (
      <div key={i.id} className="integ">
        <span className={`lt ${i.light}`} aria-label={i.light}>{i.light === "ok" ? "✓" : i.light === "off" ? "•" : "!"}</span>
        <strong>{i.name}</strong>
        <span className={`mono val ${i.light}`}>{i.value}</span>
        <span className="note">{i.note}</span>
      </div>
    ))}
    {(status?.alerts ?? []).map((a) => (
      <div key={a.alertId} role={a.acknowledged ? undefined : "alert"} className={`notice ${a.severity === Severity.ALARM ? "bad" : "warn"}`}
        style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div><strong>{a.title}.</strong> <span className="muted">{a.detail}</span></div>
        {a.flaggedTrials.length > 0 && <span className="mono muted" style={{ fontSize: 11 }}>{a.flaggedTrials.length} trials flagged</span>}
        {a.acknowledged
          ? <span className="mono muted" style={{ fontSize: 11 }}>acknowledged</span>
          : <button type="button" className="btn" onClick={() => void api.session.acknowledgeAlert({ sessionId: sid, alertId: a.alertId })}>Acknowledge</button>}
      </div>
    ))}
    <table className="tbl"><tbody>
      <tr><td>File</td><td className="mono" style={{ textAlign: "right", overflowWrap: "anywhere" }}>{status?.recording?.fileName || session?.fileName || "—"}</td></tr>
      <tr><td>Trials written</td><td className="mono" style={{ textAlign: "right" }}>{String(status?.recording?.trialsWritten ?? 0n)}</td></tr>
    </tbody></table>
  </>;
}

/** × in the header: end the session, or end it and open the next with the same set-up. */
function EndSession() {
  const rig = useRig();
  const w = useWorkflow();
  const { session, control, status } = rig;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!session) return null;
  const m = session.metadata;
  const p = w.progress;
  const where = p.step === 2 ? `3.${p.sub + 1} ${SUBS[p.sub].title}` : `${p.step + 1}. ${TOPS[p.step].name}`;
  const end = async (restart: boolean) => {
    setBusy(true);
    setError("");
    try {
      const transducerId = m?.transducerId ?? "";
      const arm = m?.arm;
      await rig.endSession();
      if (restart) {
        await rig.createSession(transducerId, { arm });
      }
      w.select(null);
    } catch (err) {
      setError(ConnectError.from(err).rawMessage);
    } finally {
      setBusy(false);
    }
  };
  return <>
    <table className="tbl"><tbody>
      <tr><td>Session code</td><td className="mono" style={{ textAlign: "right" }}>{session.sessionCode}</td></tr>
      <tr><td>Arm</td><td style={{ textAlign: "right" }}>{armName(m?.arm)}</td></tr>
      <tr><td>Audio consent</td><td style={{ textAlign: "right" }}>{m?.audioConsent ? "yes" : "no"}</td></tr>
      <tr><td>Step</td><td style={{ textAlign: "right" }}>{where}</td></tr>
      <tr><td>Trials recorded</td><td className="mono" style={{ textAlign: "right" }}>{String(status?.recording?.trialsWritten ?? 0n)}</td></tr>
    </tbody></table>
    <p style={{ margin: 0, fontSize: 13 }}>Ending stops stimulation and closes the session file with its checksum. No more trials can be added to it.</p>
    <button type="button" className="btn primary" disabled={busy || !control.held} onClick={() => void end(false)}>
      {busy ? "Closing the file…" : "End session"}
    </button>
    <button type="button" className="btn" disabled={busy || !control.held} onClick={() => void end(true)}>
      End and start a new session · same transducer and arm
    </button>
    <button type="button" className="btn" disabled={busy} onClick={() => w.select(null)}>Cancel · keep going</button>
    {!control.held && <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>Take control to end the session.</p>}
    {error && <div role="alert" className="notice bad">{error}</div>}
  </>;
}
