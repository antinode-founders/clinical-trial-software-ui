// Ultrasound over stimulus current, as two bars (DES-0033). The arrows are
// always there; they are disabled where the step does not allow the change,
// and greyed (tap to see why) where the backend would refuse it. Tapping a
// bar opens its settings in the left pane.
import { ConnectError } from "@connectrpc/connect";
import { useState } from "react";

import { api } from "../api/client.js";
import { useLive } from "../api/live.js";
import { useRig } from "../api/rig.js";
import { StimulationState } from "../gen/antinode/trial/v1/control_pb.js";
import { ElectricalOutput, UltrasoundOutput, type Program } from "../gen/antinode/trial/v1/program_pb.js";
import { edited, fmt, same, stepRange } from "../model/program.js";
import { useProgramChecks } from "../components/ProgramPanel.js";
import { isSelected, useWorkflow } from "../workflow/context.js";
import { allows } from "../workflow/model.js";

export function StimPane() {
  const rig = useRig();
  const { program, capabilities: caps, session, status, control } = rig;
  const w = useWorkflow();
  const { trials } = useLive();
  const [message, setMessage] = useState("");
  const checks = useProgramChecks(session?.sessionId ?? "", program);
  const can = allows(w.progress);
  if (!program || !caps) return <aside className="stimpane" aria-label="Stimulation" />;

  const ranges = program.ranges!;
  const us = program.stimulation!.ultrasound!;
  const el = program.stimulation!.electrical!;
  const running = status?.stimulation === StimulationState.RUNNING;
  const last = trials[trials.length - 1];

  const apply = async (candidate: Program) => {
    if (!session) return;
    setMessage("");
    try {
      const r = await api.program.applyProgram({ sessionId: session.sessionId, program: candidate, baseRevision: program.revision });
      if (r.result.case === "applied") rig.setApplied(r.result.value.program!, r.result.value.exposure);
      else if (r.result.case === "refused") setMessage(r.result.value.violations.map((v) => v.description).join("; "));
    } catch (e) {
      setMessage(ConnectError.from(e).rawMessage);
      await rig.refreshProgram();
    }
  };
  const step = (edit: (d: Program) => void, allowed: boolean, notAllowed: string): StepProps => {
    const candidate = edited(program, edit);
    if (!session || !control.held) return { disabled: true, why: control.held ? "No session is open." : "Take control to change it." };
    if (!allowed) return { disabled: true, why: notAllowed };
    if (same(candidate, program)) return { disabled: true, why: "" };
    const blocked = checks.ask(candidate);
    return blocked ? { blocked, why: blocked } : { onClick: () => void apply(candidate) };
  };

  const usStep = (by: -1 | 1) => step((d) => {
    d.stimulation!.ultrasound!.amplitudePermille = stepRange(caps.ultrasoundAmplitudePermille, us.amplitudePermille, by,
      ranges.maxUltrasoundAmplitudePermille, ranges.ultrasoundAmplitudeStepPermille);
  }, can.ultrasound && us.output !== UltrasoundOutput.OFF,
  can.ultrasound ? "Ultrasound is disabled. Tap the bar and enable it in its settings." : "The ultrasound is not changed in this step.");
  const elStep = (by: -1 | 1) => step((d) => {
    d.stimulation!.electrical!.amplitudeUa = stepRange(caps.stimulusAmplitudeUa, el.amplitudeUa, by,
      ranges.maxStimulusCurrentUa, ranges.stimulusCurrentStepUa);
  }, can.current && el.output === ElectricalOutput.ON,
  can.current ? "Stimulation is disabled. Tap the bar and enable it in its settings." : "The stimulus current is not changed in this step.");

  return (
    <aside className="stimpane" aria-label="Stimulation">
      <Bar name="Ultrasound" which="us" color="var(--series-1)"
        value={fmt.percent(us.amplitudePermille)} unit="%" fraction={us.amplitudePermille / (ranges.maxUltrasoundAmplitudePermille || 1)}
        played={last?.ultrasoundAmplitudePermille !== undefined ? last.ultrasoundAmplitudePermille / (ranges.maxUltrasoundAmplitudePermille || 1) : undefined}
        max={`${fmt.percent(ranges.maxUltrasoundAmplitudePermille)} %`}
        output={us.output === UltrasoundOutput.OFF ? "OFF" : us.output === UltrasoundOutput.SHAM ? "SHAM" : running ? "ON" : "ENABLED"}
        up={usStep(1)} down={usStep(-1)} setWhy={setMessage} />
      <Bar name="Current" which="el" color="var(--series-2)"
        value={fmt.mA(el.amplitudeUa)} unit="mA" fraction={el.amplitudeUa / (ranges.maxStimulusCurrentUa || 1)}
        played={last?.stimulusCurrentUa !== undefined ? last.stimulusCurrentUa / (ranges.maxStimulusCurrentUa || 1) : undefined}
        max={`${fmt.mA(ranges.maxStimulusCurrentUa)} mA`}
        output={el.output !== ElectricalOutput.ON ? "OFF" : running ? "ON" : "ENABLED"}
        up={elStep(1)} down={elStep(-1)} setWhy={setMessage} />
      {message && (
        <div className="panel stimwhy" role="alert">
          <span>{message}</span>
          <button type="button" className="btn" aria-label="Close the message" onClick={() => setMessage("")}>×</button>
        </div>
      )}
    </aside>
  );
}

type StepProps = { disabled?: boolean; blocked?: string; why?: string; onClick?: () => void };

function Bar(props: {
  name: string; which: "us" | "el"; color: string; value: string; unit: string; fraction: number; played?: number; max: string;
  output: string; up: StepProps; down: StepProps; setWhy: (s: string) => void;
}) {
  const w = useWorkflow();
  const sel = { kind: "stim" as const, which: props.which };
  const on = isSelected(w, sel);
  const arrow = (s: StepProps, label: string, glyph: string) => (
    <button type="button" className={`arrow${s.blocked ? " blocked" : ""}`} aria-label={label}
      disabled={s.disabled} aria-disabled={s.blocked ? true : undefined} title={s.why || undefined}
      onClick={() => (s.blocked ? props.setWhy(s.blocked) : s.onClick?.())}>{glyph}</button>
  );
  const pct = Math.max(0, Math.min(1, props.fraction)) * 100;
  return (
    <section className={`panel bar-panel${on ? " on" : ""}`} aria-label={props.name}>
      <div className="vhead" aria-hidden="true">
        <span className="eyebrow" style={{ color: props.color }}>{props.name}</span>
        <span className="vval mono">{props.value}</span>
        <span className="mono muted">{props.unit} · <span className={props.output === "ON" ? "acc" : ""}>{props.output}</span></span>
      </div>
      {arrow(props.up, `Raise ${props.name.toLowerCase()}`, "▲")}
      <button type="button" className="vbar" aria-pressed={on}
        aria-label={`${props.name} ${props.value} ${props.unit}, ${props.output}, tap for its settings`} onClick={() => w.toggle(sel)}>
        <span className="rail">
          <span className="fill" style={{ height: `${pct}%`, background: props.color }} />
          {props.played !== undefined && <span className="played" style={{ bottom: `${Math.min(1, props.played) * 100}%` }} />}
        </span>
      </button>
      {arrow(props.down, `Lower ${props.name.toLowerCase()}`, "▼")}
      <span className="mono muted vmax">max {props.max}</span>
    </section>
  );
}
