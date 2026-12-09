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
      <div style={{ display: "flex", flexDirection: "column", gap: 1, width: 222, flex: "none" }}>
        <span className="eyebrow" style={{ whiteSpace: "nowrap" }}>{info ? [info.rigName, fittedTransducer(capabilities, session)?.model].filter(Boolean).join(" · ") : "Connecting…"}</span>
        <span className="mono" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
          {m ? `${m.participantCode} · session ${m.sessionNumber} · ${m.arm === Arm.LEFT ? "left" : "right"} arm` : "No session"}
        </span>
      </div>
      <nav className="nav" aria-label="Screens">
        {ROUTES.map((r) => (
          <a key={r.id} href={`#/${r.id}`} aria-current={r.id === route ? "page" : undefined}>{r.name}</a>
        ))}
      </nav>
      <div className="spacer" />
      {/* Each chip has a fixed width, wide enough for its longest wording, so nothing moves when a state changes. */}
      <span className={`tag fixed ${link === "live" ? "ok" : "warn"}`} style={{ width: "13ch" }} title={link === "live" ? "Connected to the backend" : link === "connecting" ? "Connecting to the backend" : "The backend cannot be reached"}>
        {link === "live" ? "Backend ok" : link === "connecting" ? "Connecting…" : "NO BACKEND"}
      </span>
      <span className={`tag fixed ${!chain ? "" : chain.emergencyStopArmed ? "ok" : "bad"}`} style={{ width: "17ch" }}>
        {!chain ? "E-stop —" : chain.emergencyStopArmed ? "E-stop armed" : "E-STOP PRESSED"}
      </span>
      <span className={`tag fixed ${!chain ? "" : chain.participantSwitchHeld ? "ok" : "bad"}`} style={{ width: "18ch" }}>
        {!chain ? "Switch —" : chain.participantSwitchHeld ? "Switch held" : "SWITCH RELEASED"}
      </span>
      <span className={`tag fixed ${!chain ? "" : chain.controllerLinkOk ? "ok" : "bad"}`} style={{ width: "12ch" }}>
        {!chain ? "Link —" : chain.controllerLinkOk ? "Link ok" : "LINK LOST"}
      </span>
      <span style={{ width: 124, flex: "none", display: "flex", justifyContent: "flex-end" }}>
        {control.held
          ? <span className="tag acc fixed" style={{ width: "100%", padding: "17px 0" }}>In control</span>
          : <button type="button" className="btn" style={{ whiteSpace: "nowrap", width: "100%", padding: 0 }} onClick={() => void control.takeOver()}
              aria-label={control.holder ? `Take control from ${control.holder}` : "Take control"}
              title={control.holder ? `${control.holder} is in control` : undefined}>
              Take control
            </button>}
      </span>
    </header>
  );
}
