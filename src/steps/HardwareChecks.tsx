// Step 1: hardware checks, before the participant is connected. Each
// instrument is a row that passes only when every one of its checks does,
// like a unit-test list; tap a row to see its checks (DES-0033).
import { ConnectError } from "@connectrpc/connect";
import { useEffect, useRef, useState } from "react";

import { api } from "../api/client.js";
import { useRig } from "../api/rig.js";
import { CheckState, type Check } from "../gen/antinode/trial/v1/checks_pb.js";
import { SessionState } from "../gen/antinode/trial/v1/session_pb.js";
import { Segmented } from "../components/controls.js";
import { transducerSummary } from "../model/program.js";

type Look = "ok" | "warn" | "bad" | "run" | "act" | "";
const LOOK: Record<CheckState, [Look, string]> = {
  [CheckState.UNSPECIFIED]: ["", "—"],
  [CheckState.PENDING]: ["", "not run"],
  [CheckState.RUNNING]: ["run", "running"],
  [CheckState.PASSED]: ["ok", "pass"],
  [CheckState.REVIEW]: ["warn", "review"],
  [CheckState.FAILED]: ["bad", "failed"],
  [CheckState.AWAITING_OPERATOR]: ["act", "your turn"],
  [CheckState.CONFIRMED]: ["ok", "confirmed"],
};
const GLYPH: Record<Look, string> = { ok: "✓", warn: "!", bad: "✕", run: "●", act: "?", "": "•" };
const passed = (c: Check) => c.state === CheckState.PASSED || c.state === CheckState.CONFIRMED;

/** A group's state from its checks: failed if any failed, waiting if any wait, passed only if all passed. */
export function groupLook(checks: Check[]): Look {
  if (checks.some((c) => c.state === CheckState.FAILED)) return "bad";
  if (checks.some((c) => c.state === CheckState.AWAITING_OPERATOR)) return "act";
  if (checks.some((c) => c.state === CheckState.RUNNING)) return "run";
  if (checks.some((c) => c.state === CheckState.REVIEW)) return "warn";
  if (checks.length && checks.every(passed)) return "ok";
  return "";
}

export function HardwareChecks() {
  const { session, control, refreshSession } = useRig();
  const [checks, setChecks] = useState<Check[]>([]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState("");
  // The run going, if any. A new run replaces it: the backend ends the old one.
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  // A check asking for the operator now (e.g. press the push button) is scrolled into view once, when it starts.
  const asking = checks.find((c) => c.state === CheckState.RUNNING && c.result)?.checkId;
  useEffect(() => {
    if (asking) document.querySelector(`[data-check="${CSS.escape(asking)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [asking]);
  if (!session) return <OpenSession />;
  const sid = session.sessionId;

  /** Runs every check, or only those of `groups` (the rest keep their results). */
  const run = async (groups: string[] = []) => {
    current.current?.abort();
    const abort = (current.current = new AbortController());
    setMessage("");
    setRunning(true);
    if (!groups.length) setChecks([]);
    let first = true;
    try {
      for await (const u of api.checks.runChecks({ sessionId: sid, groups }, { signal: abort.signal })) {
        const c = u.check!;
        setChecks((prev) => (prev.some((p) => p.checkId === c.checkId) ? prev.map((p) => (p.checkId === c.checkId ? c : p)) : [...prev, c]));
        if (first) { first = false; void refreshSession(); }
      }
      await refreshSession();
    } catch (e) {
      if (!abort.signal.aborted) setMessage(ConnectError.from(e).rawMessage);
    } finally {
      if (current.current === abort) { current.current = null; setRunning(false); }
    }
  };
  const confirm = (checkId: string, asExpected: boolean) =>
    void api.checks.confirmCheck({ sessionId: sid, checkId, asExpected }).catch((e) => setMessage(ConnectError.from(e).rawMessage));

  const groups = [...new Set(checks.map((c) => c.group))];
  const nPassed = checks.filter(passed).length;
  const ready = session.state !== SessionState.CHECKING;
  return (
    <div className="stepbody" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 14 }}>
        <div style={{ flex: "1 1 0", display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono" style={{ fontSize: 13 }}>
            {checks.length ? `${nPassed} of ${checks.length} checks passed on ${groups.length} instruments` : ready ? "Checks passed for this session" : "Not run yet"}
          </span>
          <div className="bar"><div style={{ width: `${checks.length ? (nPassed / checks.length) * 100 : ready ? 100 : 0}%`, background: "var(--accent)" }} /></div>
        </div>
        {message && <span className="tag bad" style={{ whiteSpace: "normal", maxWidth: 320 }}>{message}</span>}
        <button type="button" className="btn primary" style={{ minWidth: 200 }} disabled={!control.held} onClick={() => void run()}>
          {running ? "Start all again" : checks.length ? "Run all again" : "Run all checks"}
        </button>
      </div>
      <div className="scroll" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {groups.map((g) => {
          const mine = checks.filter((c) => c.group === g);
          const look = groupLook(mine);
          const expanded = open[g] ?? (look === "bad" || look === "act" || look === "warn" || look === "run");
          return (
            <section key={g} className="panel" style={{ padding: 0 }}>
              <div className="row" style={{ gap: 0, paddingRight: 8 }}>
                <button type="button" className="grouprow" aria-expanded={expanded} onClick={() => setOpen({ ...open, [g]: !expanded })}>
                  <span className={`lt big ${look}`} aria-label={look || "not run"}>{GLYPH[look]}</span>
                  <span style={{ flex: "1 1 0", fontWeight: 600, fontSize: 14.5 }}>{g}</span>
                  <span className="mono muted" style={{ fontSize: 12 }}>{mine.filter(passed).length} / {mine.length}</span>
                  <span className="chev" aria-hidden="true">{expanded ? "▾" : "▸"}</span>
                </button>
                {/* Repeats only this group's checks; the others keep their results. */}
                <button type="button" className="btn" style={{ minWidth: 112, flex: "none" }} disabled={!control.held}
                  aria-label={`Run the ${g} checks again`} onClick={() => void run([g])}>Run again</button>
              </div>
              {expanded && mine.map((c) => {
                const [l, text] = LOOK[c.state];
                // While a check runs, its result says what to do now, if anything (e.g. press the push button).
                const prompt = c.state === CheckState.RUNNING && c.result;
                return (
                  <div key={c.checkId} className="row checkrow" data-check={c.checkId}>
                    <span className={`lt ${l}`} aria-label={text}>{GLYPH[l]}</span>
                    <div style={{ flex: "1 1 0", minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{c.name}</div>
                      <div className="mono muted" style={{ fontSize: 11 }}>{c.method}{c.requirement && ` · ${c.requirement}`}</div>
                    </div>
                    <span className="mono" role={prompt ? "status" : undefined}
                      style={prompt ? { fontSize: 14, fontWeight: 700, color: "var(--accent)", maxWidth: 300, textAlign: "right" } : { fontSize: 12, maxWidth: 300, textAlign: "right" }}>{c.result}</span>
                    {c.state === CheckState.AWAITING_OPERATOR
                      ? <>
                          <button type="button" className="btn" onClick={() => confirm(c.checkId, false)}>Not as expected</button>
                          <button type="button" className="btn primary" style={{ minWidth: 96 }} onClick={() => confirm(c.checkId, true)}>Done</button>
                        </>
                      : <span className={`tag fixed ${l === "ok" ? "ok" : l === "bad" ? "bad" : l === "warn" ? "warn" : l ? "acc" : ""}`} style={{ minWidth: 96 }}>{text}</span>}
                  </div>
                );
              })}
            </section>
          );
        })}
        {!checks.length && (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            {ready ? "This session's checks have passed. Run them again if anything was reconnected." : "The backend runs the automatic checks in turn, then the manual ones wait for you to tap Done, in any order. Any instrument can be run again."}
          </p>
        )}
      </div>
    </div>
  );
}

/** Before the checks: open the session for the transducer fitted. The backend gives it its code. */
function OpenSession() {
  const { capabilities, control, createSession } = useRig();
  const [chosen, setTransducer] = useState("");
  const transducer = chosen || capabilities?.transducers[0]?.transducerId || "";
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    setMessage("");
    try { await createSession(transducer); } catch (e) { setMessage(ConnectError.from(e).rawMessage); } finally { setBusy(false); }
  };
  return (
    <div className="stepbody" style={{ justifyContent: "center", alignItems: "center" }}>
      <section className="panel" style={{ width: "min(720px, 100%)", display: "flex", flexDirection: "column", gap: 14, padding: 20 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Open a session</h2>
        <p style={{ margin: 0, fontSize: 13.5 }}>The session gets a four-character code that links it to the trial paperwork. No participant details are entered here.</p>
        {/* The transducer sets the carrier and the exposure calibration for the session. */}
        <Segmented label="Transducer fitted" columns={Math.min(4, Math.max(1, capabilities?.transducers.length ?? 1))} value={transducer}
          onChange={setTransducer}
          options={(capabilities?.transducers ?? []).map((t) => ({ value: t.transducerId, label: t.model, sub: `${t.manufacturer} · ${transducerSummary(t)}` }))} />
        <div className="row" style={{ justifyContent: "flex-end" }}>
          {message && <span className="tag bad">{message}</span>}
          <button type="button" className="btn primary" style={{ minWidth: 220 }} disabled={!transducer || busy || !control.held} onClick={() => void open()}>
            {control.held ? "Open session" : "Take control first"}
          </button>
        </div>
      </section>
    </div>
  );
}
