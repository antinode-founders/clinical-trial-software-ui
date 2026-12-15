// Equipment checks, streamed from the backend; manual steps wait for "Done".
import { ConnectError } from "@connectrpc/connect";
import { useState } from "react";

import { api } from "../api/client.js";
import { useRig } from "../api/rig.js";
import { CheckState, type Check } from "../gen/antinode/trial/v1/checks_pb.js";
import { SessionState } from "../gen/antinode/trial/v1/session_pb.js";

const LOOK: Record<CheckState, [string, string, string]> = {
  [CheckState.UNSPECIFIED]: ["var(--rule)", "", ""],
  [CheckState.PENDING]: ["var(--rule)", "not run", ""],
  [CheckState.RUNNING]: ["var(--accent)", "running", "acc"],
  [CheckState.PASSED]: ["var(--confirm)", "pass", "ok"],
  [CheckState.REVIEW]: ["var(--caution)", "review", "warn"],
  [CheckState.FAILED]: ["var(--alarm)", "failed", "bad"],
  [CheckState.AWAITING_OPERATOR]: ["var(--accent)", "your turn", "acc"],
  [CheckState.CONFIRMED]: ["var(--confirm)", "confirmed", "ok"],
};

export function Checks() {
  const { session, control, refreshSession } = useRig();
  const [checks, setChecks] = useState<Check[]>([]);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState("");
  const sid = session?.sessionId ?? "";

  const run = async () => {
    setMessage("");
    setRunning(true);
    setChecks([]);
    try {
      for await (const u of api.checks.runChecks({ sessionId: sid })) {
        const c = u.check!;
        setChecks((prev) => (prev.some((p) => p.checkId === c.checkId) ? prev.map((p) => (p.checkId === c.checkId ? c : p)) : [...prev, c]));
        setProgress({ done: u.checksDone, total: u.checksTotal });
      }
      await refreshSession();
    } catch (e) {
      setMessage(ConnectError.from(e).rawMessage);
    } finally {
      setRunning(false);
    }
  };
  const confirm = (checkId: string, asExpected: boolean) =>
    void api.checks.confirmCheck({ sessionId: sid, checkId, asExpected }).catch((e) => setMessage(ConnectError.from(e).rawMessage));

  if (!session) {
    return <div className="body"><div className="empty"><h2 style={{ margin: 0 }}>No session is open</h2><a className="btn primary" href="#/setup">Go to set-up</a></div></div>;
  }
  const groups = [...new Set(checks.map((c) => c.group))];
  const ready = session.state === SessionState.READY || session.state === SessionState.STIMULATING || session.state === SessionState.PAUSED;
  return (
    <div className="body" style={{ flexDirection: "column" }}>
      <div className="row" style={{ justifyContent: "space-between", gap: 16 }}>
        <div>
          <p className="eyebrow" style={{ color: "var(--accent)" }}>Step 2 of 2</p>
          <h1 style={{ margin: "4px 0 0", fontSize: 24, fontWeight: 300 }}>Equipment check</h1>
        </div>
        <div style={{ flex: "1 1 0", maxWidth: 520, display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono" style={{ fontSize: 12.5 }}>{progress.total ? `${progress.done} of ${progress.total} done` : ready ? "Checks passed" : "Not run yet"}</span>
          <div className="bar"><div style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : ready ? 100 : 0}%`, background: "var(--accent)" }} /></div>
        </div>
        <div className="row">
          {message && <span className="tag bad">{message}</span>}
          <button type="button" className="btn primary" style={{ minWidth: 180 }} disabled={running || !control.held} onClick={() => void run()}>
            {running ? "Checking…" : checks.length ? "Run again" : "Run all checks"}
          </button>
          <a className="btn" href="#/live" aria-disabled={!ready} style={{ minWidth: 160, opacity: ready ? 1 : 0.45 }}>Start session</a>
        </div>
      </div>
      <div style={{ flex: "1 1 0", minHeight: 0, overflowY: "auto", display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12, alignContent: "start" }}>
        {groups.map((g) => (
          <section key={g} className="panel" style={{ padding: "4px 14px 6px" }}>
            <h2 className="eyebrow" style={{ padding: "10px 0 6px" }}>{g}</h2>
            {checks.filter((c) => c.group === g).map((c) => {
              const [dot, tag, cls] = LOOK[c.state];
              return (
                <div key={c.checkId} className="row" style={{ minHeight: 58, borderTop: "1px solid var(--rule)", padding: "4px 0", gap: 12 }}>
                  <span className="dot" style={{ background: dot, width: 12, height: 12 }} />
                  <div style={{ flex: "1 1 0", minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{c.name}</div>
                    <div className="mono muted" style={{ fontSize: 11 }}>{c.method}{c.requirement && ` · ${c.requirement}`}</div>
                  </div>
                  <span className="mono" style={{ fontSize: 12 }}>{c.result}</span>
                  {c.state === CheckState.AWAITING_OPERATOR
                    ? <>
                        <button type="button" className="btn" onClick={() => confirm(c.checkId, false)}>Not as expected</button>
                        <button type="button" className="btn primary" style={{ minWidth: 96 }} onClick={() => confirm(c.checkId, true)}>Done</button>
                      </>
                    : <span className={`tag ${cls}`} style={{ minWidth: 96, textAlign: "center" }}>{tag}</span>}
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
