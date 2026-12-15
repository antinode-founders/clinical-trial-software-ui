// Page-wide footer: one tile each for energy, temperature, integrity, notes and
// recording. A tile opens its details in a side panel.
import { ConnectError } from "@connectrpc/connect";
import { useState } from "react";

import { api } from "../../api/client.js";
import { useRig } from "../../api/rig.js";
import { usePoll } from "../../api/stream.js";
import { Severity } from "../../gen/antinode/trial/v1/common_pb.js";
import { NoteSource, type Note } from "../../gen/antinode/trial/v1/session_pb.js";
import { Icon, ICONS } from "../../components/controls.js";
import { fmt } from "../../model/program.js";

type Panel = "energy" | "temperature" | "integrity" | "notes" | "recording";
const TITLES: Record<Panel, string> = {
  energy: "Energy delivered", temperature: "Tissue temperature", integrity: "Data integrity", notes: "Notes", recording: "Recording",
};
const PRESETS = ["Felt it", "Tingling", "Warmth", "Discomfort", "Muscle twitch", "Arm moved", "Electrode adjusted", "Coupling re-gelled"];
const OK = "var(--confirm)", WARN = "var(--caution)", BAD = "var(--alarm)", ACC = "var(--accent)";

export function StatusFooter({ open, setOpen }: { open: Panel | null; setOpen: (p: Panel | null) => void }) {
  const { status, limits, session } = useRig();
  const [notes, setNotes] = useState<Note[]>([]);
  const sid = session?.sessionId ?? "";
  usePoll(async () => { if (sid) setNotes((await api.session.listNotes({ sessionId: sid })).notes); }, 2000, [sid]);

  const e = status?.exposure;
  const limit = (id: string) => limits?.limits.find((l) => l.limitId === id)?.value;
  const isptaLimit = limit("ispta_water");
  const nearest = Math.max(
    isptaLimit ? (e?.isptaWaterMwPerCm2 ?? 0) / isptaLimit : 0,
    limit("mechanical_index") ? (e?.mechanicalIndex ?? 0) / limit("mechanical_index")! : 0,
  );
  const alerts = status?.alerts ?? [];
  const open_ = alerts.filter((a) => !a.acknowledged);
  const worst = open_.some((a) => a.severity === Severity.ALARM) ? BAD : open_.length ? WARN : alerts.length ? WARN : OK;
  const temps = status?.temperatures ?? [];
  const tempKnown = temps.filter((t) => t.celsius !== undefined);
  const rec = status?.recording;

  const tiles: { id: Panel; value: string; color: string; icon: string }[] = [
    { id: "energy", icon: ICONS.energy, color: nearest > 0.9 ? WARN : OK,
      value: e ? `MI ${fmt.num(e.mechanicalIndex)} · I_SPTA ${fmt.num(e.isptaWaterMwPerCm2, 0)}${isptaLimit ? ` / ${isptaLimit}` : ""}` : "—" },
    { id: "temperature", icon: ICONS.temperature, color: tempKnown.length ? OK : WARN,
      value: tempKnown.length ? tempKnown.map((t) => `${fmt.num(t.celsius!, 1)} °C`).join(" · ") : "— °C · no sensor" },
    { id: "integrity", icon: ICONS.integrity, color: worst,
      value: open_.length ? `${open_.length} to check · ${open_[0].title}` : alerts.length ? `${alerts.length} acknowledged` : "No problems" },
    { id: "notes", icon: ICONS.notes, color: ACC, value: notes.length ? `${notes.length} · last at trial ${notes[0].trialNumber}` : "None yet" },
    { id: "recording", icon: ICONS.recording, color: rec?.fileName ? ACC : WARN,
      value: rec?.fileName ? `REC · ${rec.trialsWritten} trials` : "Not recording" },
  ];

  return (
    <>
      {open && <Drawer panel={open} close={() => setOpen(null)} notes={notes} refreshNotes={async () => setNotes((await api.session.listNotes({ sessionId: sid })).notes)} />}
      <footer className="footer">
        {tiles.map((t) => (
          <button key={t.id} type="button" className="tile" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}>
            <Icon d={t.icon} color={t.color} />
            <span style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: "1 1 0" }}>
              <span className="tl">{TITLES[t.id]}</span>
              <span className="tv">{t.value}</span>
            </span>
            <span className="dot" style={{ background: t.color }} />
          </button>
        ))}
      </footer>
    </>
  );
}

function Drawer({ panel, close, notes, refreshNotes }: { panel: Panel; close: () => void; notes: Note[]; refreshNotes: () => Promise<void> }) {
  const { status, limits, session, control, endSession } = useRig();
  const [text, setText] = useState("");
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [ending, setEnding] = useState(false);
  const [endError, setEndError] = useState("");
  const end = async () => {
    setEnding(true);
    setEndError("");
    try {
      await endSession();
      close();
    } catch (err) {
      setEndError(ConnectError.from(err).rawMessage);
    } finally {
      setEnding(false);
    }
  };
  const sid = session?.sessionId ?? "";
  const e = status?.exposure;
  const add = async (t: string, source: NoteSource) => {
    if (!sid || !t.trim()) return;
    await api.session.addNote({ sessionId: sid, text: t.trim(), source });
    await refreshNotes();
  };

  return (
    <aside className="drawer" aria-labelledby="h-drawer" style={{ bottom: 61, top: 64 }}>
      <div className="row" style={{ justifyContent: "space-between", padding: "8px 8px 8px 18px", borderBottom: "1px solid var(--rule)" }}>
        <h2 id="h-drawer" style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{TITLES[panel]}</h2>
        <button type="button" className="btn" aria-label="Close" style={{ width: 48, padding: 0 }} onClick={close}><Icon d={ICONS.close} size={18} /></button>
      </div>
      <div className="drawer-body">
        {panel === "energy" && e && <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 14 }}>
            {[
              ["Mechanical index", fmt.num(e.mechanicalIndex), ""],
              ["Thermal index · TIS", fmt.num(e.thermalIndex), ""],
              ["Temporal-max power", fmt.num(e.temporalMaxPowerW, 1), "W"],
              ["Entry power", fmt.num(e.entryPowerMw, 0), "mW"],
              ["Temporal-max intensity", fmt.num(e.temporalMaxIntensityWPerCm2, 1), "W/cm²"],
              ["Stim charge / phase", fmt.num(e.chargePerPhaseUc), "µC"],
            ].map(([n, v, u]) => (
              <div key={n}><p className="eyebrow">{n}</p><p className="mono" style={{ margin: "2px 0 0", fontSize: 22 }}>{v} <span className="muted" style={{ fontSize: 12 }}>{u}</span></p></div>
            ))}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, paddingTop: 12, borderTop: "1px solid var(--rule)" }}>
            {[["ispta_water", e.isptaWaterMwPerCm2], ["mechanical_index", e.mechanicalIndex], ["isppa_water", e.isppaWaterWPerCm2],
              ["stimulus_average_current", e.averageCurrentUa]].map(([id, value]) => {
              const l = limits?.limits.find((x) => x.limitId === id);
              if (!l || l.value === undefined) return null;
              const v = value as number, over = v > l.value;
              return (
                <div key={l.limitId}>
                  <div className="mono row" style={{ justifyContent: "space-between", fontSize: 12.5 }}>
                    <span>{l.description}</span><span style={{ color: over ? BAD : ACC }}>{fmt.num(v, v < 10 ? 2 : 0)} / {l.value} {l.unit}</span>
                  </div>
                  <div className="bar"><div style={{ width: `${Math.min(100, (v / l.value) * 100)}%`, background: over ? BAD : ACC }} /></div>
                  <span className="mono muted" style={{ fontSize: 11 }}>{l.requirement}</span>
                </div>
              );
            })}
          </div>
          {!e.calibrated && <p className="muted" style={{ margin: 0, fontSize: 12 }}>Indicative only: no hydrophone calibration is loaded.</p>}
        </>}

        {panel === "temperature" && <>
          <table className="tbl"><tbody>
            {(status?.temperatures ?? []).map((t) => (
              <tr key={t.site}><td>{t.site.replaceAll("_", " ")}</td><td className="mono" style={{ textAlign: "right" }}>
                {t.celsius === undefined ? <span className="tag warn">no sensor</span> : `${fmt.num(t.celsius, 1)} °C`}</td></tr>
            ))}
          </tbody></table>
        </>}

        {panel === "integrity" && <>
          {(status?.alerts ?? []).length === 0 && <p className="muted" style={{ margin: 0 }}>No problems found.</p>}
          {(status?.alerts ?? []).map((a) => (
            <div key={a.alertId} role={a.acknowledged ? undefined : "alert"} className={`notice ${a.severity === Severity.ALARM ? "bad" : "warn"}`}
              style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div><strong>{a.title}.</strong> <span className="muted">{a.detail}</span></div>
              {a.flaggedTrials.length > 0 && <span className="mono muted" style={{ fontSize: 11.5 }}>{a.flaggedTrials.length} trials flagged</span>}
              {a.acknowledged
                ? <span className="mono muted" style={{ fontSize: 11.5 }}>acknowledged</span>
                : <button type="button" className="btn" onClick={() => void api.session.acknowledgeAlert({ sessionId: sid, alertId: a.alertId })}>Acknowledge</button>}
            </div>
          ))}
        </>}

        {panel === "notes" && <>
          <p className="eyebrow">Tap to log at trial {String(status?.currentTrial ?? 0n)}</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
            {PRESETS.map((p) => <button key={p} type="button" className="btn" style={{ minHeight: 56 }} onClick={() => void add(p, NoteSource.PRESET)}>{p}</button>)}
          </div>
          <label className="clabel" htmlFor="note" style={{ margin: 0 }}>Or type a note</label>
          <textarea id="note" value={text} onChange={(ev) => setText(ev.target.value)}
            style={{ minHeight: 72, padding: 10, borderRadius: 4, border: "1px solid var(--rule)", background: "var(--bg)", color: "var(--ink)", font: "inherit" }} />
          <button type="button" className="btn primary" onClick={() => void add(text, NoteSource.TYPED).then(() => setText(""))}>Add typed note</button>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
            {notes.map((n) => (
              <li key={n.noteId} className="row" style={{ alignItems: "flex-start", fontSize: 13 }}>
                <span className="mono muted" style={{ fontSize: 11.5, whiteSpace: "nowrap", paddingTop: 2 }}>#{String(n.trialNumber)}</span><span>{n.text}</span>
              </li>
            ))}
          </ul>
        </>}

        {panel === "recording" && <>
          <table className="tbl"><tbody>
            <tr><td>File</td><td className="mono" style={{ textAlign: "right", overflowWrap: "anywhere" }}>{status?.recording?.fileName || session?.fileName || "—"}</td></tr>
            <tr><td>Trials written</td><td className="mono" style={{ textAlign: "right" }}>{String(status?.recording?.trialsWritten ?? 0n)}</td></tr>
            <tr><td>Limits configuration</td><td className="mono" style={{ textAlign: "right" }}>{session?.limitsConfig?.name} · {session?.limitsConfig?.gitHash}</td></tr>
            <tr><td>Software</td><td className="mono" style={{ textAlign: "right" }}>{session?.software?.version} · {session?.software?.gitHash}</td></tr>
          </tbody></table>
          {!status?.recording?.fileName && <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>The backend reports that nothing is being written to disk.</p>}
          <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 14, borderTop: "1px solid var(--rule)" }}>
            {!confirmEnd
              ? <button type="button" className="btn" disabled={!control.held} onClick={() => setConfirmEnd(true)}>End session…</button>
              : <>
                  <p style={{ margin: 0, fontSize: 13 }}>
                    Stimulation stops and the session file is closed and checksummed. No more trials can be added to this session.
                  </p>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1.6fr", gap: 8 }}>
                    <button type="button" className="btn" disabled={ending} onClick={() => setConfirmEnd(false)}>Cancel</button>
                    <button type="button" className="btn primary" disabled={ending || !control.held} onClick={() => void end()}>
                      {ending ? "Closing the file…" : "End session and close the file"}
                    </button>
                  </div>
                </>}
            {!control.held && <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>Take control to end the session.</p>}
            {endError && <div role="alert" className="notice bad">{endError}</div>}
          </div>
        </>}
      </div>
    </aside>
  );
}
