// Live sweeps and trial records, streamed once for every plot on the screen.
import { createContext, useContext, useState, type ReactNode } from "react";

import type { Sweep, TrialRecord } from "../gen/antinode/trial/v1/data_pb.js";
import { api } from "./client.js";
import { useRig } from "./rig.js";
import { useStream } from "./stream.js";

/** Sweeps kept per channel for the response plots. */
export const SWEEPS_KEPT = 8;
/** Trial records kept for the rolling and activation plots. */
export const TRIALS_KEPT = 400;

export interface Live {
  sweeps: Record<string, Sweep[]>;
  trials: TrialRecord[];
}

const LiveContext = createContext<Live>({ sweeps: {}, trials: [] });

export function LiveProvider({ children }: { children: ReactNode }) {
  const { session, status } = useRig();
  const sid = session?.sessionId ?? "";
  const [sweeps, setSweeps] = useState<Record<string, Sweep[]>>({});
  const [trials, setTrials] = useState<TrialRecord[]>([]);
  // Replay the last trials once the current trial is known, then follow live.
  const known = status !== undefined;
  const current = status?.currentTrial ?? 0n;
  const from = current > BigInt(TRIALS_KEPT) ? current - BigInt(TRIALS_KEPT) + 1n : 1n;

  useStream((signal) => (sid ? api.data.streamSweeps({ sessionId: sid, decimation: 2 }, { signal }) : null),
    (r) => {
      const s = r.sweep!;
      setSweeps((prev) => ({ ...prev, [s.channelId]: [...(prev[s.channelId] ?? []), s].slice(-SWEEPS_KEPT) }));
    }, [sid]);
  useStream((signal) => {
    if (!sid || !known) return null;
    setTrials([]);
    return api.data.streamTrials({ sessionId: sid, fromTrial: from }, { signal });
  }, (r) => setTrials((prev) => {
    const t = r.trial!;
    if (prev.length && prev[prev.length - 1].trialNumber >= t.trialNumber) return prev;
    return [...prev, t].slice(-TRIALS_KEPT);
  }), [sid, known]);

  return <LiveContext.Provider value={{ sweeps, trials }}>{children}</LiveContext.Provider>;
}

export const useLive = (): Live => useContext(LiveContext);
