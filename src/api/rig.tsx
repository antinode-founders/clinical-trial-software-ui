// What every screen needs to know about the backend, loaded once and kept live.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

import type { SystemStatus } from "../gen/antinode/trial/v1/data_pb.js";
import type { Capabilities, ExposureMetrics, Program, SafetyLimits } from "../gen/antinode/trial/v1/program_pb.js";
import { create, type MessageInitShape } from "@bufbuild/protobuf";

import { SessionMetadataSchema, type ServerInfo, type Session } from "../gen/antinode/trial/v1/session_pb.js";
import { api } from "./client.js";
import { useControlLease, type Control } from "./lease.js";
import { useStream, type Link } from "./stream.js";

/** A session this screen ended, and what its file holds. */
export interface EndedSession {
  session: Session;
  sha256: string;
  trials: bigint;
}

export interface Rig {
  link: Link;
  /** The last session ended from this screen, until another is opened. */
  ended?: EndedSession;
  /** Stops stimulation and closes the session file. Needs the control lease. */
  endSession: () => Promise<void>;
  /** Leaves the ended session's file view, to open the next session. */
  clearEnded: () => void;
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
  /** Opens a session for the fitted transducer; the backend gives it its code. */
  createSession: (transducerId: string, metadata?: MetadataInit) => Promise<void>;
  /** Records the operator's entries (arm, screening, consent) on the open session. Needs the control lease. */
  updateSession: (patch: Pick<MetadataInit, "arm" | "screened" | "consentRecorded" | "audioConsent">) => Promise<void>;
  refreshProgram: () => Promise<void>;
  setApplied: (program: Program, exposure?: ExposureMetrics) => void;
}

type MetadataInit = Omit<MessageInitShape<typeof SessionMetadataSchema>, "$typeName">;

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
  const [ended, setEnded] = useState<EndedSession>();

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

  const endSession = useCallback(async () => {
    if (!session) return;
    const trials = status?.recording?.trialsWritten ?? 0n;
    const r = await api.session.endSession({ sessionId: session.sessionId });
    if (r.session) setEnded({ session: r.session, sha256: r.fileSha256, trials });
    await refreshSession();
  }, [session, status, refreshSession]);

  const createSession = useCallback(async (transducerId: string, metadata: MetadataInit = {}) => {
    const r = await api.session.createSession({ metadata: create(SessionMetadataSchema, { ...metadata, transducerId }) });
    setSession(r.session);
    await refreshProgram();
  }, [refreshProgram]);

  const updateSession = useCallback(async (patch: MetadataInit) => {
    if (!session) return;
    const paths = Object.keys(patch).map((k) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`));
    const r = await api.session.updateSession({
      sessionId: session.sessionId, metadata: create(SessionMetadataSchema, patch), updateMask: { paths },
    });
    setSession(r.session);
  }, [session]);

  const value: Rig = {
    link, info, session, capabilities, limits, program, exposure, status, control,
    ended: session ? undefined : ended, endSession, clearEnded: () => setEnded(undefined),
    refreshSession, refreshProgram, createSession, updateSession,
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
