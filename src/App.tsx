// One screen (DES-0033): header; workflow or settings on the left; the step's
// data in the middle; the stimulation bars on the right; status along the foot.
import { useEffect } from "react";

import { api } from "./api/client.js";
import { LiveProvider } from "./api/live.js";
import { RigProvider, useRig } from "./api/rig.js";
import { Header } from "./components/Header.js";
import { ElectricalOutput, UltrasoundOutput } from "./gen/antinode/trial/v1/program_pb.js";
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
  useStepStimulation();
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

/**
 * On entering a step: an amplitude the step does not allow goes to zero, so nothing is left on from an earlier
 * step. Before the experiments, stimulation is disabled where the step allows no current (the stimulator off,
 * e.g. while the SNAP and CMAP electrodes go on) and enabled at 0 mA where it does, and the ultrasound likewise
 * (enabled at 0 % only for the coupling check); within the step, and in the experiments, the operator switches
 * them. If the backend refuses the ultrasound on (an uncalibrated transducer), it is left as it was.
 */
function useStepStimulation() {
  const rig = useRig();
  const w = useWorkflow();
  const { program, session, control } = rig;
  const p = w.progress;
  useEffect(() => {
    if (!program || !session || !control.held) return;
    const can = allows(p);
    const el = program.stimulation?.electrical?.amplitudeUa ?? 0;
    const elOn = program.stimulation?.electrical?.output === ElectricalOutput.ON;
    const us = program.stimulation?.ultrasound?.amplitudePermille ?? 0;
    const usOn = program.stimulation?.ultrasound?.output !== UltrasoundOutput.OFF;
    const switchEl = p.step < 3 && can.current !== elOn;
    const switchUs = p.step < 3 && can.ultrasound !== usOn;
    if (!switchEl && !switchUs && (can.current || el === 0) && (can.ultrasound || us === 0)) return;
    const change = (withUs: boolean) => edited(program, (d) => {
      const e = d.stimulation!.electrical!;
      if (switchEl) {
        e.output = can.current ? ElectricalOutput.ON : ElectricalOutput.OFF;
        e.amplitudeUa = 0;
      }
      if (!can.current) e.amplitudeUa = 0;
      const u = d.stimulation!.ultrasound!;
      if (withUs && switchUs) {
        u.output = can.ultrasound ? UltrasoundOutput.ON : UltrasoundOutput.OFF;
        u.amplitudePermille = 0;
      }
      if (!can.ultrasound) u.amplitudePermille = 0;
    });
    const send = (withUs: boolean): Promise<void> =>
      api.program.applyProgram({ sessionId: session.sessionId, program: change(withUs), baseRevision: program.revision })
        .then((r) => {
          if (r.result.case === "applied") rig.setApplied(r.result.value.program!, r.result.value.exposure);
          else if (withUs && switchUs && can.ultrasound) return send(false);
        });
    void send(true).catch(() => void rig.refreshProgram());
    // Only on entering a step: the operator's later changes within it are theirs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.step, p.sub, session?.sessionId, control.held]);
}
