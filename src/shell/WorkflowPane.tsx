// The workflow's steps, with where the operator is. A finished step can be
// returned to; every step after it is then done again (DES-0033).
import { useRig } from "../api/rig.js";
import { SessionState } from "../gen/antinode/trial/v1/session_pb.js";
import { useWorkflow } from "../workflow/context.js";
import { isPast, SUBS, TOPS } from "../workflow/model.js";

export function WorkflowPane() {
  const w = useWorkflow();
  const { session } = useRig();
  const p = w.progress;
  const checksPassed = !!session && session.state !== SessionState.CHECKING;

  const mark = (key: string, current: boolean, past: boolean) => {
    const o = p.outcome[key];
    if (current) return <span className="lt run" aria-label="current">●</span>;
    if (o === "done") return <span className="lt done" aria-label="done">✓</span>;
    if (o === "skipped") return <span className="lt skip" aria-label="skipped">↷</span>;
    return <span className="lt" aria-label={past ? "done" : "not started"}>{past ? "✓" : "•"}</span>;
  };

  return (
    <>
    <div className="pane-body" aria-label="Workflow">
      <p className="eyebrow">Workflow</p>
      <ol className="steps">
        {TOPS.map((t, i) => {
          const current = p.step === i;
          const past = isPast(p, i);
          return (
            <li key={t.id}>
              <button type="button" className={`stepitem${current ? " on" : ""}`} disabled={!past}
                onClick={() => w.select({ kind: "back", step: i, sub: 0 })}
                aria-current={current ? "step" : undefined}>
                {mark(String(i), current, past)}
                <span style={{ flex: "1 1 0", minWidth: 0 }}>
                  <span className="sname">{i + 1}. {t.name}</span>
                  <span className="shint">
                    {t.id === "hardware" && p.outcome["0"] === "skipped" && !checksPassed ? "skipped · stimulation refused until checks pass" : t.hint}
                  </span>
                </span>
              </button>
              {t.id === "setup" && (p.step === 2 || past) && (
                <ol className="substeps">
                  {SUBS.map((s, j) => {
                    const cur = p.step === 2 && p.sub === j;
                    const done = isPast(p, 2, j);
                    return (
                      <li key={s.id}>
                        <button type="button" className={`stepitem sub${cur ? " on" : ""}`} disabled={!done}
                          onClick={() => w.select({ kind: "back", step: 2, sub: j })} aria-current={cur ? "step" : undefined}>
                          {mark(`2.${j}`, cur, done)}
                          <span className="sname">3.{j + 1} {s.title.replace(/^Write down the |^Apply the /, "").replace(/^./, (c) => c.toUpperCase())}</span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              )}
            </li>
          );
        })}
      </ol>
    </div>
    {/* Left out while the set-up steps are listed: the pane has no room for both, and nothing scrolls. */}
    {!(p.step === 2 || isPast(p, 2)) && (
      <p className="muted" style={{ fontSize: 12, margin: 0, padding: "8px 12px 12px", flex: "none" }}>
        Tap a finished step to go back to it. Tap a plot, a stimulation bar or a status section for its settings.
      </p>
    )}
    </>
  );
}

/** Confirms going back: later steps are done again. Shown in the left pane, never as a dialog. */
export function BackConfirm({ step, sub }: { step: number; sub: number }) {
  const w = useWorkflow();
  const name = step === 2 ? `3.${sub + 1} ${SUBS[sub].title}` : `${step + 1}. ${TOPS[step].name}`;
  return (
    <div className="pane-body">
      <p className="eyebrow">Go back</p>
      <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>{name}</h2>
      <p style={{ margin: 0, fontSize: 13.5 }}>Every step after it will have to be done again. What was recorded stays in the session file.</p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: 8 }}>
        <button type="button" className="btn" onClick={() => w.select(null)}>Cancel</button>
        <button type="button" className="btn primary" onClick={() => w.back(step, sub)}>Go back</button>
      </div>
    </div>
  );
}
