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
      {/* Fixed slots: nothing in this bar moves as the checks run. */}
      <div className="slots" style={{ height: 52, gap: 16 }}>
        <div style={{ flex: "none", width: 200 }}>
          <p className="eyebrow" style={{ color: "var(--accent)" }}>Step 2 of 2</p>
          <h1 style={{ margin: "2px 0 0", fontSize: 22, fontWeight: 300, whiteSpace: "nowrap" }}>Equipment check</h1>
        </div>
        <div style={{ flex: "1 1 0", minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono" style={{ fontSize: 12.5 }}>{progress.total ? `${progress.done} of ${progress.total} done` : ready ? "Checks passed" : "Not run yet"}</span>
          <div className="bar"><div style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : ready ? 100 : 0}%`, background: "var(--accent)" }} /></div>
        </div>
        <button type="button" className="btn primary" style={{ width: 170, flex: "none" }} disabled={running || !control.held} onClick={() => void run()}>
          {running ? "Checking…" : checks.length ? "Run again" : "Run all checks"}
        </button>
        <a className="btn" href="#/live" aria-disabled={!ready} style={{ width: 150, flex: "none", opacity: ready ? 1 : 0.45 }}>Start session</a>
      </div>
      <div className={`msgslot${message ? " bad" : ""}`} style={{ height: 36 }} role="status">
        {message || <span className="muted">Manual steps wait for you: press Done once each is as expected.</span>}
      </div>
      <div style={{ flex: "1 1 0", minHeight: 0, overflowY: "auto", display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12, alignContent: "start" }}>
        {groups.map((g) => (
          <section key={g} className="panel" style={{ padding: "4px 14px 6px" }}>
            <h2 className="eyebrow" style={{ padding: "10px 0 6px" }}>{g}</h2>
            {checks.filter((c) => c.group === g).map((c) => {
              const [dot, tag, cls] = LOOK[c.state];
              return (
                <div key={c.checkId} style={{ display: "grid", gridTemplateColumns: "12px minmax(0, 1fr) 252px", columnGap: 12,
                  alignItems: "center", borderTop: "1px solid var(--rule)", padding: "6px 0" }}>
                  <span className="dot" style={{ background: dot, width: 12, height: 12 }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{c.name}</div>
                    <div className="mono muted" style={{ fontSize: 11 }}>{c.method}{c.requirement && ` · ${c.requirement}`}</div>
                    {/* The result has its own lines, three of them, whether or not there is one yet. */}
                    <div className="mono" style={{ fontSize: 11.5, lineHeight: "16px", height: 48, overflowY: "auto" }}>{c.result}</div>
                  </div>
                  <div className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
                    {c.state === CheckState.AWAITING_OPERATOR
                      ? <>
                          <button type="button" className="btn" style={{ width: 150, padding: 0 }} onClick={() => confirm(c.checkId, false)}>Not as expected</button>
                          <button type="button" className="btn primary" style={{ width: 96, padding: 0 }} onClick={() => confirm(c.checkId, true)}>Done</button>
                        </>
                      : <span className={`tag fixed ${cls}`} style={{ width: 96 }}>{tag}</span>}
                  </div>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
