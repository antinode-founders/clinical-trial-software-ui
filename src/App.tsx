// One screen (DES-0033): header; workflow or settings on the left; the step's
// data in the middle; the stimulation bars on the right; status along the foot.
import { useEffect } from "react";

import { api } from "./api/client.js";
import { LiveProvider } from "./api/live.js";
import { RigProvider, useRig } from "./api/rig.js";
import { Header } from "./components/Header.js";
import { edited } from "./model/program.js";
import { DataPane } from "./shell/DataPane.js";
import { SettingsPane } from "./shell/SettingsPane.js";
import { StatusFooter } from "./shell/StatusFooter.js";
import { StimPane } from "./shell/StimPane.js";
import { WorkflowPane } from "./shell/WorkflowPane.js";
import { useWorkflow, WorkflowProvider } from "./workflow/context.js";
import { allows } from "./workflow/model.js";

export function App() {
  return (
    <RigProvider>
      <WorkflowProvider>
        <LiveProvider>
          <Shell />
        </LiveProvider>
      </WorkflowProvider>
    </RigProvider>
  );
}

function Shell() {
  const w = useWorkflow();
  useZeroOutsideStep();
  return (
    <div className="screen">
      <Header />
      <div className="body">
        {/* Wider while a program's settings are open, so every control is in view without scrolling. */}
        <aside className={`leftpane panel${w.selection?.kind === "channel" || w.selection?.kind === "stim" ? " wide" : ""}`}>
          {w.selection ? <SettingsPane selection={w.selection} /> : <WorkflowPane />}
        </aside>
        <DataPane />
        {/* Nothing stimulates during the hardware checks or screening, so their screens have no stimulation bars. */}
        {w.progress.step >= 2 && <StimPane />}
      </div>
      <StatusFooter />
    </div>
  );
}

/** Entering a step that does not allow an amplitude brings that amplitude to zero, so nothing is left on from an earlier step. */
function useZeroOutsideStep() {
  const rig = useRig();
  const w = useWorkflow();
  const { program, session, control } = rig;
  const p = w.progress;
  useEffect(() => {
    if (!program || !session || !control.held) return;
    const can = allows(p);
    const el = program.stimulation?.electrical?.amplitudeUa ?? 0;
    const us = program.stimulation?.ultrasound?.amplitudePermille ?? 0;
    if ((can.current || el === 0) && (can.ultrasound || us === 0)) return;
    const zeroed = edited(program, (d) => {
      if (!can.current) d.stimulation!.electrical!.amplitudeUa = 0;
      if (!can.ultrasound) d.stimulation!.ultrasound!.amplitudePermille = 0;
    });
    void api.program.applyProgram({ sessionId: session.sessionId, program: zeroed, baseRevision: program.revision })
      .then((r) => { if (r.result.case === "applied") rig.setApplied(r.result.value.program!, r.result.value.exposure); })
      .catch(() => void rig.refreshProgram());
    // Only on entering a step: the operator's later changes within it are theirs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.step, p.sub, session?.sessionId, control.held]);
}
