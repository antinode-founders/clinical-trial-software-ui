// Step 3: participant set-up, ten sub-steps using the whole data pane (DES-0033).
import { ConnectError } from "@connectrpc/connect";
import { useState } from "react";

import { useLive } from "../api/live.js";
import { useRig } from "../api/rig.js";
import { StimulationState } from "../gen/antinode/trial/v1/control_pb.js";
import type { TrialRecord } from "../gen/antinode/trial/v1/data_pb.js";
import { Arm } from "../gen/antinode/trial/v1/session_pb.js";
import type { SubId } from "../workflow/model.js";
import { ArmPicture, LeadLegend } from "./ArmPicture.js";
import { ActivationTile, channelColor, ResponseTile, RollingTile } from "./plots.js";

const SNAP = "snap_digit_v", CMAP = "cmap_adm";

export function SetupStep({ id, since }: { id: SubId; since: TrialRecord[] }) {
  const { session, program } = useRig();
  const arm = session?.metadata?.arm || undefined;
  const maxMa = (program?.ranges?.maxStimulusCurrentUa ?? 10_000) / 1000;
  switch (id) {
    case "code": return <SessionCode />;
    case "arm": return <ArmChoice />;
    case "snap": case "cmap": return (
      <div className="stepbody split">
        <ArmPicture id={id} arm={arm} />
        <div className="col">
          <LeadLegend id={id} arm={arm} />
          <TrialsHint text="Start trials (bottom right) to see the baseline. The current stays at 0 mA in this step." />
          <ResponseTile channelId={id === "snap" ? SNAP : CMAP} noStimulus style={{ flex: "1 1 0" }} />
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>Baseline noise limit TBD: judge the trace by eye.</p>
        </div>
      </div>
    );
    case "locate": return (
      <div className="stepbody" style={{ gap: 10 }}>
        <TrialsHint text="Start trials (bottom right), then raise the current with ▲ on the right." />
        <div style={{ flex: "1 1 0", minHeight: 0, display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
          <ResponseTile channelId={SNAP} />
          <ResponseTile channelId={CMAP} />
        </div>
      </div>
    );
    case "stim": return (
      <div className="stepbody split">
        <ArmPicture id="stim" arm={arm} />
        <div className="col">
          <LeadLegend id="stim" arm={arm} />
          <RollingTile title="Stim electrode impedance · from the stimulator" label="Stimulating electrode impedance"
            values={since.map((t) => (t.stimulusLoadOhm === undefined ? undefined : t.stimulusLoadOhm / 1000))}
            lo={0} hi={20} unit="kΩ" color="var(--series-2)" sel={{ kind: "stim", which: "el" }} style={{ flex: "1 1 0" }} />
          <section className="panel" style={{ fontSize: 13.5 }}>
            {since.some((t) => t.stimulusLoadOhm !== undefined)
              ? "Reported while current flows: peak voltage over peak current, coarse. If it stays high or keeps falling, press the pads down and add gel. The acceptable range is TBD."
              : "The stimulator reports the load only while it delivers current: start trials and raise the current a little with ▲."}
          </section>
        </div>
      </div>
    );
    case "snapProc": case "cmapProc": {
      const ch = id === "snapProc" ? SNAP : CMAP;
      const amps = since.map((t) => t.measures.find((m) => m.channelId === ch && !m.rejected)?.amplitude);
      const top = Math.max(1, ...amps.map((a) => a ?? 0));
      const unit = since.find((t) => t.measures.length)?.measures.find((m) => m.channelId === ch)?.amplitudeUnit ?? "";
      return (
        <div className="stepbody" style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gridTemplateRows: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
          <ResponseTile channelId={ch} window />
          <ActivationTile channelId={ch} trials={since} />
          <RollingTile title="Amplitude per trial · with current" label="Amplitude per trial" values={amps} lo={0} hi={+top.toPrecision(2)}
            unit={unit} color={channelColor(ch)} sel={{ kind: "channel", channelId: ch }} style={{ gridColumn: "span 2" }}
            second={{ values: since.map((t) => (t.stimulusCurrentUa === undefined ? undefined : t.stimulusCurrentUa / 1000)), lo: 0, hi: maxMa, name: "current mA" }} />
        </div>
      );
    }
    case "jig": return (
      <div className="stepbody split">
        <ArmPicture id="jig" arm={arm} />
        <div className="col"><LeadLegend id="jig" arm={arm} /></div>
      </div>
    );
    case "coupling": {
      const usTrials = since.filter((t) => (t.ultrasoundAmplitudePermille ?? 0) > 0);
      const last = usTrials[usTrials.length - 1];
      const flagged = !!last?.flaggedByAlertIds.includes("reflected_power");
      return (
        <div className="stepbody split">
          <ArmPicture id="jig" arm={arm} />
          <div className="col">
            <TrialsHint text="Start trials (bottom right), then raise the ultrasound with ▲ on the right." />
            <RollingTile title="Reflected power" label="Reflected power" values={since.map((t) => ((t.ultrasoundAmplitudePermille ?? 0) > 0 ? t.reflectedPowerPercent : undefined))}
              lo={0} hi={10} unit="%" color="var(--series-1)" sel={{ kind: "integrity" }} style={{ flex: "1 1 0" }} />
            <section className="panel" style={{ fontSize: 13.5, borderColor: last && !flagged ? "var(--accent)" : undefined }}>
              {!last ? "No trials with ultrasound yet."
                : flagged ? "The rig flags reflected power above its coupling threshold: check for air under the coupling cone and re-gel."
                : "Coupled: the last trial with ultrasound raised no reflected-power alert. Tap Finish set-up."}
            </section>
          </div>
        </div>
      );
    }
  }
}

/** Whether a set-up sub-step's Next is open. Where the design leaves a limit TBD, the operator judges. */
export function setupReady(id: SubId, arm: Arm | undefined, since: TrialRecord[]): boolean {
  if (id === "arm") return arm === Arm.LEFT || arm === Arm.RIGHT;
  if (id === "coupling") {
    const usTrials = since.filter((t) => (t.ultrasoundAmplitudePermille ?? 0) > 0);
    const last = usTrials[usTrials.length - 1];
    return !!last && !last.flaggedByAlertIds.includes("reflected_power");
  }
  return true;
}

function TrialsHint({ text }: { text: string }) {
  const { status } = useRig();
  if (status?.stimulation === StimulationState.RUNNING) return null;
  return <div className="notice" style={{ flex: "none", fontSize: 13 }}>{text}</div>;
}

function SessionCode() {
  const { session } = useRig();
  return (
    <div className="stepbody" style={{ alignItems: "center", justifyContent: "center", gap: 18 }}>
      <p className="eyebrow">Session code</p>
      <div className="mono bigcode" aria-label={`Session code ${session?.sessionCode.split("").join(" ")}`}>{session?.sessionCode ?? "—"}</div>
      <p className="muted" style={{ margin: 0, fontSize: 14, maxWidth: 520, textAlign: "center" }}>
        Chosen at random by the rig when the session was opened. It is the only link between this session's file and the participant; nothing else identifies them here.
      </p>
    </div>
  );
}

function ArmChoice() {
  const { session, control, updateSession } = useRig();
  const { trials } = useLive();
  const [message, setMessage] = useState("");
  const arm = session?.metadata?.arm;
  const choose = async (a: Arm) => {
    setMessage("");
    try { await updateSession({ arm: a }); } catch (e) { setMessage(ConnectError.from(e).rawMessage); }
  };
  return (
    <div className="stepbody" style={{ alignItems: "center", justifyContent: "center", gap: 16 }}>
      <div role="radiogroup" aria-label="Arm" style={{ display: "grid", gridTemplateColumns: "repeat(2, 260px)", gap: 16 }}>
        {[[Arm.LEFT, "Left arm"], [Arm.RIGHT, "Right arm"]].map(([a, name]) => (
          <button key={a} type="button" role="radio" aria-checked={arm === a} className="chip armchip" disabled={!control.held}
            onClick={() => void choose(a as Arm)}>{name}</button>
        ))}
      </div>
      {message && <span className="tag bad">{message}</span>}
      {trials.length > 0 && <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>The backend fixes the arm once a trial is recorded.</p>}
    </div>
  );
}

export function Experiments() {
  const list = [
    ["4.1", "Electrical threshold", "Threshold detection with the participant's push button."],
    ["4.2", "Ultrasound activation plot", "Activation plot with ultrasound at a set ratio of the electrical threshold."],
    ["4.3", "Chronaxie and rheobase", "The electrical strength–duration curve."],
  ];
  return (
    <div className="stepbody" style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 12 }}>
      {list.map(([n, name, what]) => (
        <section key={n} className="panel" style={{ display: "flex", flexDirection: "column", gap: 10, padding: 16, borderStyle: "dashed" }}>
          <p className="eyebrow" style={{ color: "var(--accent)" }}>{n}</p>
          <h2 style={{ margin: 0, fontSize: 18 }}>{name}</h2>
          <p style={{ margin: 0, fontSize: 13.5 }}>{what}</p>
          <p className="mono muted" style={{ margin: "auto 0 0", fontSize: 11 }}>not designed yet · placeholder</p>
        </section>
      ))}
    </div>
  );
}
