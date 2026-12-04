// Session metadata by tapping: participants come from the backend's roster.
import { create } from "@bufbuild/protobuf";
import { ConnectError } from "@connectrpc/connect";
import { useEffect, useState } from "react";

import { api } from "../api/client.js";
import { useRig } from "../api/rig.js";
import { Arm, ConditionOrder, SessionMetadataSchema, TargetSite, type ListParticipantsResponse } from "../gen/antinode/trial/v1/session_pb.js";
import { Segmented, Stepper, Toggle } from "../components/controls.js";
import { transducerSummary } from "../model/program.js";

export function Setup() {
  const { session, capabilities, refreshSession, refreshProgram } = useRig();
  const [roster, setRoster] = useState<ListParticipantsResponse>();
  const [m, setM] = useState(() => create(SessionMetadataSchema, {
    sessionNumber: 1, operatorId: "Operator A", arm: Arm.RIGHT, targetSite: TargetSite.FOREARM,
    protocolId: "ULNAR-P1", conditionOrder: ConditionOrder.RANDOMISED, randomisationSeed: BigInt(Math.floor(Math.random() * 1e5)),
  }));
  const [message, setMessage] = useState("");
  useEffect(() => { void api.session.listParticipants({}).then(setRoster); }, []);

  const set = (patch: Partial<typeof m>) => setM(create(SessionMetadataSchema, { ...m, ...patch }));
  const people = [
    ...(roster?.participants ?? []).map((p) => ({ value: p.participantCode, label: p.participantCode, sub: `session ${p.nextSessionNumber}`, n: p.nextSessionNumber })),
    ...(roster ? [{ value: roster.nextParticipantCode, label: "Enrol next", sub: roster.nextParticipantCode, n: 1 }] : []),
  ];
  const ready = m.participantCode && m.transducerId && m.screened && m.consentRecorded && m.stopSwitchHeld;

  const createSession = async () => {
    setMessage("");
    try {
      await api.session.createSession({ metadata: m });
      // The backend moves the program to the fitted transducer's carrier.
      await Promise.all([refreshSession(), refreshProgram()]);
      location.hash = "#/checks";
    } catch (e) {
      setMessage(ConnectError.from(e).rawMessage);
    }
  };

  if (session) {
    return (
      <div className="body"><div className="empty">
        <h2 style={{ margin: 0 }}>{session.metadata?.participantCode} · session {session.metadata?.sessionNumber} is open</h2>
        <p className="muted" style={{ margin: 0 }}>End it before starting another.</p>
        <a className="btn primary" href="#/live">Go to the live session</a>
      </div></div>
    );
  }

  return (
    <div className="body">
      <section className="panel" style={{ flex: "1 1 0", display: "flex", flexDirection: "column", gap: 14, padding: "18px 20px" }}>
        <div>
          <p className="eyebrow" style={{ color: "var(--accent)" }}>Step 1 of 2</p>
          <h1 style={{ margin: "4px 0 0", fontSize: 24, fontWeight: 300 }}>Session metadata</h1>
        </div>
        <div style={{ flex: "1 1 0", minHeight: 0, overflowY: "auto", display: "grid", gridTemplateColumns: "repeat(6, minmax(0, 1fr))", gap: "16px 14px", alignContent: "start" }}>
          <Segmented className="span6" label="Participant study code" columns={Math.max(1, people.length)} value={m.participantCode}
            options={people} onChange={(v) => set({ participantCode: v, sessionNumber: people.find((p) => p.value === v)?.n ?? 1 })} />
          <Stepper className="span2" label="Session" value={String(m.sessionNumber)} onDec={() => set({ sessionNumber: Math.max(1, m.sessionNumber - 1) })}
            onInc={() => set({ sessionNumber: m.sessionNumber + 1 })} />
          <Segmented className="span4" label="Operator" value={m.operatorId} onChange={(v) => set({ operatorId: v })}
            options={[{ value: "Operator A", label: "Operator A" }, { value: "Operator B", label: "Operator B" }]} />
          <Segmented className="span2" label="Arm" value={m.arm} onChange={(v) => set({ arm: v })}
            options={[{ value: Arm.LEFT, label: "Left" }, { value: Arm.RIGHT, label: "Right" }]} />
          <Segmented className="span4" label="Ultrasound target" value={m.targetSite} onChange={(v) => set({ targetSite: v })}
            options={[{ value: TargetSite.FOREARM, label: "Forearm", sub: "preferred" }, { value: TargetSite.CUBITAL_TUNNEL, label: "Cubital tunnel" }]} />
          {/* The transducer sets the carrier and the exposure calibration for the session. */}
          <Segmented className="span6" label="Transducer fitted" columns={Math.max(1, capabilities?.transducers.length ?? 1)} value={m.transducerId}
            onChange={(v) => set({ transducerId: v })}
            options={(capabilities?.transducers ?? []).map((t) => ({ value: t.transducerId, label: t.model, sub: `${t.manufacturer} · ${transducerSummary(t)}` }))} />
          <Stepper className="span3" label="Nerve depth from imaging" value={m.nerveDepthMm === undefined ? "—" : m.nerveDepthMm.toFixed(1)} unit="mm"
            onDec={() => set({ nerveDepthMm: Math.max(1, (m.nerveDepthMm ?? 8) - 0.5) })} onInc={() => set({ nerveDepthMm: (m.nerveDepthMm ?? 7.5) + 0.5 })} />
          <Segmented className="span3" label="Condition order" value={m.conditionOrder} onChange={(v) => set({ conditionOrder: v })}
            options={[{ value: ConditionOrder.RANDOMISED, label: "Randomised", sub: `seed ${m.randomisationSeed}` }, { value: ConditionOrder.FIXED, label: "Fixed", sub: "pilot only" }]} />
        </div>
        <div className="row" style={{ borderTop: "1px solid var(--rule)", paddingTop: 12, justifyContent: "flex-end" }}>
          {message && <span className="tag bad">{message}</span>}
          <button type="button" className="btn primary" style={{ minWidth: 240 }} disabled={!ready} onClick={() => void createSession()}>
            Open session and check equipment
          </button>
        </div>
      </section>
      <aside className="panel" style={{ flex: "0 0 400px", display: "flex", flexDirection: "column", gap: 6, alignSelf: "flex-start" }}>
        <h2 style={{ marginBottom: 4 }}>Before connecting the participant</h2>
        <Toggle on={m.screened} onChange={(v) => set({ screened: v })}>Screened against the exclusion criteria</Toggle>
        <Toggle on={m.consentRecorded} onChange={(v) => set({ consentRecorded: v })}>Information sheet given and consent recorded</Toggle>
        <Toggle on={m.stopSwitchHeld} onChange={(v) => set({ stopSwitchHeld: v })}>Participant holds the stop switch</Toggle>
      </aside>
    </div>
  );
}
