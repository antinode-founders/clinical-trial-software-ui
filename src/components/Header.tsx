import { useRig } from "../api/rig.js";
import { Arm } from "../gen/antinode/trial/v1/session_pb.js";
import { fittedTransducer } from "../model/program.js";
import darkLogo from "../brand/antinode-lockup-horizontal-dark.svg";
import lightLogo from "../brand/antinode-lockup-horizontal-light.svg";

export type Route = "setup" | "checks" | "live" | "workflows";

const ROUTES: { id: Route; name: string }[] = [
  { id: "setup", name: "Set-up" },
  { id: "checks", name: "Checks" },
  { id: "live", name: "Live" },
  { id: "workflows", name: "Workflows" },
];

export function Header({ route }: { route: Route }) {
  const { info, session, capabilities, status, control, link } = useRig();
  const dark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const chain = status?.safetyChain;
  const m = session?.metadata;
  return (
    <header className="topbar">
      <img src={dark ? darkLogo : lightLogo} alt="antinode" />
      <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
        <span className="eyebrow">{info ? [info.rigName, fittedTransducer(capabilities, session)?.model].filter(Boolean).join(" · ") : "Connecting…"}</span>
        <span className="mono" style={{ fontSize: 13, whiteSpace: "nowrap" }}>
          {m ? `${m.participantCode} · session ${m.sessionNumber} · ${m.arm === Arm.LEFT ? "left" : "right"} arm` : "No session"}
        </span>
      </div>
      <nav className="nav" aria-label="Screens">
        {ROUTES.map((r) => (
          <a key={r.id} href={`#/${r.id}`} aria-current={r.id === route ? "page" : undefined}>{r.name}</a>
        ))}
      </nav>
      <div className="spacer" />
      {link !== "live" && <span className="tag warn">{link === "connecting" ? "Connecting" : "Backend unreachable"}</span>}
      {chain && (
        <>
          <span className={`tag ${chain.emergencyStopArmed ? "ok" : "bad"}`}>{chain.emergencyStopArmed ? "E-stop armed" : "E-stop pressed"}</span>
          <span className={`tag ${chain.participantSwitchHeld ? "ok" : "bad"}`}>{chain.participantSwitchHeld ? "Participant switch held" : "Participant switch released"}</span>
          <span className={`tag ${chain.controllerLinkOk ? "ok" : "bad"}`}>{chain.controllerLinkOk ? "Controller link" : "Controller link lost"}</span>
        </>
      )}
      {control.held
        ? <span className="tag acc">In control</span>
        : <button type="button" className="btn" style={{ whiteSpace: "nowrap" }} onClick={() => void control.takeOver()}
            aria-label={control.holder ? `Take control from ${control.holder}` : "Take control"}
            title={control.holder ? `${control.holder} is in control` : undefined}>
            Take control
          </button>}
    </header>
  );
}
