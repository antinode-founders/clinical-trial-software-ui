// Session code and arm, session time and the time of day, the backend link,
// the safety chain, control, and × to end the session (DES-0033).
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useEffect, useState } from "react";

import { useRig } from "../api/rig.js";
import { Arm } from "../gen/antinode/trial/v1/session_pb.js";
import darkLogo from "../brand/antinode-lockup-horizontal-dark.svg";
import lightLogo from "../brand/antinode-lockup-horizontal-light.svg";
import { isSelected, useWorkflow } from "../workflow/context.js";
import { Icon, ICONS } from "./controls.js";

/** Re-renders every second. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

const two = (n: number) => String(n).padStart(2, "0");
export const elapsed = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};
/** "10:42 AM" */
export const clock = (d: Date) => d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
export const armName = (arm?: Arm) => (arm === Arm.LEFT ? "Left arm" : arm === Arm.RIGHT ? "Right arm" : "Arm not chosen");

export function Header() {
  const { info, session, status, control, link } = useRig();
  const w = useWorkflow();
  const now = useNow();
  const dark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const chain = status?.safetyChain;
  const started = session?.createdAt ? timestampDate(session.createdAt).getTime() : undefined;
  const chainOk = chain && chain.emergencyStopArmed && chain.participantSwitchHeld && chain.controllerLinkOk;
  return (
    <header className="topbar">
      <img src={dark ? darkLogo : lightLogo} alt="antinode" />
      <div style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
        <span className="eyebrow">{info?.rigName ?? "Connecting…"}</span>
        <span style={{ fontSize: 14, whiteSpace: "nowrap" }}>
          {session ? <>Session <strong className="mono" style={{ letterSpacing: ".08em" }}>{session.sessionCode || "—"}</strong> · {armName(session.metadata?.arm)}</> : "No session open"}
        </span>
      </div>
      <div className="spacer" />
      {link !== "live" && <span className="tag warn">{link === "connecting" ? "Connecting" : "Backend unreachable"}</span>}
      {chain && (chainOk
        ? <span className="tag ok">Safety chain ready</span>
        : <>
            {!chain.emergencyStopArmed && <span className="tag bad">E-stop pressed</span>}
            {!chain.participantSwitchHeld && <span className="tag bad">Participant switch released</span>}
            {!chain.controllerLinkOk && <span className="tag bad">Controller link lost</span>}
          </>)}
      {control.held
        ? <span className="tag acc">In control</span>
        : <button type="button" className="btn" style={{ whiteSpace: "nowrap" }} onClick={() => void control.takeOver()}
            title={control.holder ? `${control.holder} is in control` : undefined}>
            Take control
          </button>}
      <div className="clockbox" aria-label="Session time and time of day">
        <span className="mono"><span className="muted">Session </span>{started ? elapsed(now.getTime() - started) : "—:—:—"}</span>
        <span className="mono" style={{ fontSize: 17, fontWeight: 500 }}>{clock(now)}</span>
      </div>
      <button type="button" className="btn" aria-label="End or restart the session" disabled={!session}
        aria-pressed={isSelected(w, { kind: "end" })} style={{ width: 52, padding: 0 }}
        onClick={() => w.toggle({ kind: "end" })}>
        <Icon d={ICONS.close} size={20} />
      </button>
    </header>
  );
}
