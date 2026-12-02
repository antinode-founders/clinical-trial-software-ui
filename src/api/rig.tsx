// What every screen needs to know about the backend, loaded once and kept live.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

import type { SystemStatus } from "../gen/antinode/trial/v1/data_pb.js";
import type { Capabilities, ExposureMetrics, Program, SafetyLimits } from "../gen/antinode/trial/v1/program_pb.js";
import type { ServerInfo, Session } from "../gen/antinode/trial/v1/session_pb.js";
import { api } from "./client.js";
import { useControlLease, type Control } from "./lease.js";
import { useStream, type Link } from "./stream.js";

export interface Rig {
  link: Link;
  info?: ServerInfo;
  session?: Session;
  capabilities?: Capabilities;
  limits?: SafetyLimits;
  /** The program trials run with now, and what it delivers. */
  program?: Program;
  exposure?: ExposureMetrics;
  status?: SystemStatus;
  control: Control;
  refreshSession: () => Promise<void>;
  refreshProgram: () => Promise<void>;
  setApplied: (program: Program, exposure?: ExposureMetrics) => void;
}

const RigContext = createContext<Rig | null>(null);

export function RigProvider({ children }: { children: ReactNode }) {
  const control = useControlLease();
  const [info, setInfo] = useState<ServerInfo>();
  const [session, setSession] = useState<Session>();
  const [capabilities, setCapabilities] = useState<Capabilities>();
  const [limits, setLimits] = useState<SafetyLimits>();
  const [program, setProgram] = useState<Program>();
  const [exposure, setExposure] = useState<ExposureMetrics>();
  const [status, setStatus] = useState<SystemStatus>();

  const refreshSession = useCallback(async () => {
    setSession((await api.session.getActiveSession({})).session);
  }, []);
  const refreshProgram = useCallback(async () => {
    const r = await api.program.getProgram({});
    setProgram(r.applied);
    setExposure(r.exposure);
  }, []);

  useEffect(() => {
    const load = async () => {
      try {
        const [i, c, l] = await Promise.all([
          api.session.getServerInfo({}),
          api.program.getCapabilities({}),
          api.program.getSafetyLimits({}),
        ]);
        setInfo(i.info);
        setCapabilities(c.capabilities);
        setLimits(l.limits);
        await Promise.all([refreshSession(), refreshProgram()]);
      } catch {
        setTimeout(load, 1000);
      }
    };
    void load();
  }, [refreshSession, refreshProgram]);

  const link = useStream(
    (signal) => api.data.streamStatus({ sessionId: session?.sessionId ?? "" }, { signal }),
    (r) => setStatus(r.status),
    [session?.sessionId],
  );

  const value: Rig = {
    link, info, session, capabilities, limits, program, exposure, status, control,
    refreshSession, refreshProgram,
    setApplied: (p, e) => {
      setProgram(p);
      if (e) setExposure(e);
    },
  };
  return <RigContext.Provider value={value}>{children}</RigContext.Provider>;
}

export function useRig(): Rig {
  const rig = useContext(RigContext);
  if (!rig) throw new Error("useRig outside RigProvider");
  return rig;
}
