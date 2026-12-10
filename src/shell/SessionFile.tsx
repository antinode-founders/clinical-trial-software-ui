// The session file once a session has ended: what was written and its checksum,
// as the backend reports them (DES-0009, REQ-0042).
import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { ReactNode } from "react";

import { useRig, type EndedSession } from "../api/rig.js";
import { armName } from "../components/Header.js";

export function SessionFile({ ended }: { ended: EndedSession }) {
  const { info, clearEnded } = useRig();
  const { session, sha256, trials } = ended;
  const m = session.metadata;
  const limits = session.limitsConfig;
  const rows: [string, ReactNode][] = [
    ["Session code", session.sessionCode || "—"],
    ["Arm", armName(m?.arm)],
    ["Screening · consent · audio consent", `${m?.screened ? "yes" : "no"} · ${m?.consentRecorded ? "yes" : "no"} · ${m?.audioConsent ? "yes" : "no"}`],
    ["Opened", session.createdAt ? timestampDate(session.createdAt).toLocaleString() : "—"],
    ["Trials recorded", String(trials)],
    ["File", session.fileName],
    ["SHA-256", sha256
      ? <span style={{ overflowWrap: "anywhere" }}>{sha256}</span>
      : <span className="tag warn">no checksum reported</span>],
    ["Produced by", info?.rigName ?? "—"],
    ["Software", `${session.software?.version ?? "—"} · ${session.software?.gitHash || "no git hash"}`],
    ["Limits configuration", <>{limits?.name} · {limits?.gitHash}{limits && !limits.matchesApproved && <> <span className="tag bad">not approved</span></>}</>],
  ];
  return (
    <div className="stepbody" style={{ overflowY: "auto" }}>
      <section className="panel" style={{ margin: "auto", width: "min(760px, 100%)", display: "flex", flexDirection: "column", gap: 16, padding: "20px 24px" }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <p className="eyebrow" style={{ color: "var(--accent)" }}>Session ended</p>
            <h1 style={{ margin: "4px 0 0", fontSize: 24, fontWeight: 300 }}>Session file closed</h1>
          </div>
          <span className={`tag ${sha256 ? "acc" : "warn"}`}>{sha256 ? "Written and checksummed" : "Check the file"}</span>
        </div>
        <table className="tbl"><tbody>
          {rows.map(([k, v]) => (
            <tr key={k}><td className="muted" style={{ width: 190, whiteSpace: "nowrap" }}>{k}</td><td className="mono">{v}</td></tr>
          ))}
        </tbody></table>
        <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
          The file is read-only from here. Analysis works from copies; the checksum shows a copy is unchanged.
        </p>
        <div className="row" style={{ justifyContent: "flex-end", borderTop: "1px solid var(--rule)", paddingTop: 12 }}>
          <button type="button" className="btn primary" style={{ minWidth: 240 }} onClick={clearEnded}>Open the next session</button>
        </div>
      </section>
    </div>
  );
}
