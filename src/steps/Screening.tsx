// Step 2: clinical screening and consent, using the whole data pane. The
// paper forms remain the record; the session records that screening and
// consent were confirmed, and whether audio may be recorded (DES-0033).
import { ConnectError } from "@connectrpc/connect";
import { useState } from "react";

import { useRig } from "../api/rig.js";
import { useWorkflow } from "../workflow/context.js";
import { CONSENT_ITEMS, SCREENED_ITEMS, SCREENING } from "../workflow/model.js";

export function Screening() {
  const { session, control, updateSession } = useRig();
  const w = useWorkflow();
  const [message, setMessage] = useState("");
  const ticks = w.progress.ticks;
  const audio = !!session?.metadata?.audioConsent;

  const record = async (patch: Parameters<typeof updateSession>[0]) => {
    setMessage("");
    try { await updateSession(patch); } catch (e) { setMessage(ConnectError.from(e).rawMessage); }
  };
  const tick = (k: number) => {
    const next = [...ticks];
    next[k] = !next[k];
    w.setTicks(next);
    const screened = SCREENED_ITEMS.every((i) => next[i]);
    const consentRecorded = CONSENT_ITEMS.every((i) => next[i]);
    if (screened !== !!session?.metadata?.screened || consentRecorded !== !!session?.metadata?.consentRecorded) {
      void record({ screened, consentRecorded });
    }
  };

  let k = 0;
  return (
    <div className="stepbody" style={{ gap: 12 }}>
      <div style={{ flex: "1 1 0", minHeight: 0, display: "grid", gridTemplateColumns: `repeat(${SCREENING.length}, minmax(0, 1fr))`, gap: 12, alignContent: "start" }}>
        {SCREENING.map((g) => (
          <section key={g.group} className="panel" style={{ display: "flex", flexDirection: "column", gap: 2, padding: "12px 14px" }}>
            <h2 className="eyebrow" style={{ paddingBottom: 6 }}>{g.group}</h2>
            {g.items.map((label) => {
              const i = k++;
              const on = !!ticks[i];
              return (
                <button key={i} type="button" className="checkitem" aria-pressed={on} disabled={!control.held} onClick={() => tick(i)}>
                  <span className={`cbx${on ? " on" : ""}`} aria-hidden="true">{on ? "✓" : ""}</span>
                  <span>{label}</span>
                </button>
              );
            })}
          </section>
        ))}
      </div>
      <section className="panel row" style={{ gap: 16, padding: "14px 16px", borderColor: audio ? "var(--accent)" : undefined }}>
        <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
          strokeLinejoin="round" aria-hidden="true" style={{ color: audio ? "var(--accent)" : "var(--muted)", flex: "none" }}>
          <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
        <div style={{ flex: "1 1 0" }}>
          <div style={{ fontWeight: 600, fontSize: 15 }}>Consent to audio recording</div>
          <div className="muted" style={{ fontSize: 13 }}>
            {audio ? "Consent recorded in the session. The backend does not record audio yet, so nothing is being recorded."
              : "Ask the participant. Without consent no audio is recorded; the session can continue."}
          </div>
        </div>
        {message && <span className="tag bad">{message}</span>}
        <button type="button" className={audio ? "btn" : "btn primary"} aria-pressed={audio} disabled={!control.held || !session}
          style={{ minWidth: 300, minHeight: 64, fontSize: 15 }} onClick={() => void record({ audioConsent: !audio })}>
          {audio ? "Withdraw audio consent" : "Participant consents to audio"}
        </button>
      </section>
    </div>
  );
}

/** All screening items ticked. */
export const screeningDone = (ticks: boolean[]) => [...SCREENED_ITEMS, ...CONSENT_ITEMS].every((i) => ticks[i]);
