// The data pane: the step's instructions and its Skip, Back and Next, over
// the step's own layout of plots, pictures and entries (DES-0033).
import { useRef } from "react";

import { useLive } from "../api/live.js";
import { useRig } from "../api/rig.js";
import { SessionState } from "../gen/antinode/trial/v1/session_pb.js";
import { SessionFile } from "./SessionFile.js";
import { HardwareChecks } from "../steps/HardwareChecks.js";
import { Screening, screeningDone } from "../steps/Screening.js";
import { Experiments, SetupStep } from "../steps/Setup.js";
import { useWorkflow } from "../workflow/context.js";
import { setupReady, SUBS, TOPS } from "../workflow/model.js";

export function DataPane() {
  const rig = useRig();
  const { session, ended, status } = rig;
  const live = useLive();
  const { trials } = live;
  const w = useWorkflow();
  const p = w.progress;
  // Trials recorded since this step began: what its plots show.
  const key = `${session?.sessionId}.${p.step}.${p.sub}`;
  const start = useRef<{ key: string; trial: bigint }>(undefined);
  if (start.current?.key !== key && status) start.current = { key, trial: status.currentTrial };
  const since = trials.filter((t) => t.trialNumber > (start.current?.trial ?? 0n));

  if (!session && ended) return <main className="datapane"><SessionFile ended={ended} /></main>;

  const top = TOPS[p.step];
  let eyebrow: string, title: string, text: string, next = "Next", ready = true;
  let why = "";  // why Next is not available, shown on hover
  let skippable = top.skippable;
  if (p.step === 0) {
    eyebrow = "Step 1 of 4 · may be skipped"; title = top.name;
    text = session ? "Run with the participant away from the rig. Each instrument passes only when all of its checks pass." : "Open the session first.";
    ready = !!session && session.state !== SessionState.CHECKING;
  } else if (p.step === 1) {
    eyebrow = "Step 2 of 4 · may be skipped"; title = top.name;
    text = "Tick each item as it is confirmed. The paper forms remain the record.";
    ready = screeningDone(p.ticks);
  } else if (p.step === 2) {
    const s = SUBS[p.sub];
    eyebrow = `Step 3 · participant set-up · ${p.sub + 1} of ${SUBS.length}`; title = s.title; text = s.text; next = s.next;
    skippable = !!s.skippable;
    // Only the step's own channel counts, and only its latest sweep: the CMAP input clips while the SNAP
    // electrodes go on, and Next opens as soon as a sweep comes in that does not clip (user, 2026-12-15).
    const sweeps = s.channel ? live.sweeps[s.channel] : undefined;
    const clipping = !!sweeps?.[sweeps.length - 1]?.clipped;
    ready = setupReady(s.id, session?.metadata?.arm, since, clipping);
    if (clipping) {
      const label = rig.program?.measurement?.channels.find((c) => c.channelId === s.channel)?.label.split(" · ").slice(0, 2).join(" · ") || s.channel;
      why = `${label} is clipping. Check the electrodes and the amplifier gain; Next unlocks with the first sweep that does not clip.`;
    }
  } else {
    eyebrow = "Step 4 of 4"; title = top.name; text = "Set-up is complete. The experiment workflows are not designed yet.";
  }

  return (
    <main className="datapane">
      {/* The eyebrow runs across the whole bar, over the buttons, so "7 of 10" stays on one line (user, 2026-12-16). */}
      <div className="stepbar" style={{ flexDirection: "column", alignItems: "stretch", gap: 0 }}>
        <p className="eyebrow" style={{ color: "var(--accent)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{eyebrow}</p>
        <div className="row" style={{ gap: 8, alignItems: "center" }}>
        <div style={{ flex: "1 1 0", minWidth: 0 }}>
          <h1>{title}</h1>
          <p className="steptext">{text}</p>
          {why && <p className="steptext" style={{ color: "var(--ink)", fontWeight: 600 }}>{why}</p>}
        </div>
        {skippable && <button type="button" className="btn" disabled={!session} onClick={() => w.next("skipped")}>Skip</button>}
        {p.step === 2 && p.sub > 0 && <button type="button" className="btn" onClick={() => w.back(2, p.sub - 1)}>Back</button>}
        {p.step < 3 && (
          // A disabled button gets no mouse events, so the reason is on a wrapper.
          <span title={why || undefined} style={{ display: "inline-flex" }}>
            <button type="button" className="btn primary" style={{ minWidth: 160 }} disabled={!ready || !session} onClick={() => w.next()}>{next}</button>
          </span>
        )}
        </div>
      </div>
      {p.step === 0 && <HardwareChecks />}
      {p.step === 1 && <Screening />}
      {p.step === 2 && <SetupStep id={SUBS[p.sub].id} since={since} />}
      {p.step === 3 && <Experiments />}
    </main>
  );
}
