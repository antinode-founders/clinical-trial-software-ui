import { useState } from "react";

import { useRig } from "../api/rig.js";
import { SessionFile } from "./SessionFile.js";
import { ProgramPanel } from "./live/ProgramPanel.js";
import { ResponsePanel } from "./live/ResponsePanel.js";
import { StatusFooter } from "./live/StatusFooter.js";
import { TrendPanel } from "./live/TrendPanel.js";

export function Live() {
  const { session, ended } = useRig();
  const [panel, setPanel] = useState<Parameters<typeof StatusFooter>[0]["open"]>(null);
  if (!session && ended) return <SessionFile ended={ended} />;
  if (!session) {
    return (
      <div className="body">
        <div className="empty">
          <h2 style={{ margin: 0 }}>No session is open</h2>
          <p className="muted" style={{ margin: 0 }}>Enter the session details and run the equipment check first.</p>
          <a className="btn primary" href="#/setup">Go to set-up</a>
        </div>
      </div>
    );
  }
  return (
    <>
      <div className="body">
        <ProgramPanel />
        <div style={{ flex: "1 1 0", minWidth: 0, display: "flex", flexDirection: "column", gap: 12, position: "relative" }}>
          <ResponsePanel />
          <TrendPanel />
        </div>
      </div>
      <StatusFooter open={panel} setOpen={setPanel} />
    </>
  );
}
