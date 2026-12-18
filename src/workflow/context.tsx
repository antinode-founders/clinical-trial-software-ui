// Where the operator is in the workflow, and what the left pane shows.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { useRig } from "../api/rig.js";
import { advance, goBack, START, type Outcome, type Progress } from "./model.js";

/** What replaces the workflow in the left pane: a plot's, the stimulation's or a status section's settings and details. */
export type Selection =
  | { kind: "channel"; channelId: string; plot?: "activation" }  // `plot`: which of the channel's plots was tapped
  | { kind: "stim"; which: "us" | "el" }
  | { kind: "energy" }
  | { kind: "integrity" }
  | { kind: "end" }
  | { kind: "back"; step: number; sub: number };

export interface Workflow {
  progress: Progress;
  next: (outcome?: Outcome) => void;
  back: (step: number, sub?: number) => void;
  setTicks: (ticks: boolean[]) => void;
  selection: Selection | null;
  select: (s: Selection | null) => void;
  /** Taps the same thing again to close it. */
  toggle: (s: Selection) => void;
}

const WorkflowContext = createContext<Workflow | null>(null);

/** Kept in this browser per session, so a reload returns to the same step. */
const key = (sessionId: string) => `workflow.${sessionId}`;
function load(sessionId: string): Progress {
  try {
    const s = sessionId && localStorage.getItem(key(sessionId));
    return s ? { ...START, ...(JSON.parse(s) as Progress) } : START;
  } catch { return START; }
}

export function WorkflowProvider({ children }: { children: ReactNode }) {
  const { session } = useRig();
  const sid = session?.sessionId ?? "";
  const [progress, setProgress] = useState<Progress>(() => load(sid));
  const [selection, setSelection] = useState<Selection | null>(null);

  useEffect(() => { setProgress(load(sid)); setSelection(null); }, [sid]);
  useEffect(() => {
    if (!sid) return;
    try { localStorage.setItem(key(sid), JSON.stringify(progress)); } catch { /* not kept: fine */ }
  }, [sid, progress]);

  const value: Workflow = {
    progress,
    next: (outcome) => { setProgress((p) => advance(p, outcome)); setSelection(null); },
    back: (step, sub = 0) => { setProgress((p) => goBack(p, step, sub)); setSelection(null); },
    setTicks: (ticks) => setProgress((p) => ({ ...p, ticks })),
    selection,
    select: setSelection,
    toggle: (s) => setSelection((cur) => (cur && JSON.stringify(cur) === JSON.stringify(s) ? null : s)),
  };
  return <WorkflowContext.Provider value={value}>{children}</WorkflowContext.Provider>;
}

export function useWorkflow(): Workflow {
  const w = useContext(WorkflowContext);
  if (!w) throw new Error("useWorkflow outside WorkflowProvider");
  return w;
}

/** Whether a selection is the one shown now. */
export const isSelected = (w: Workflow, s: Selection): boolean =>
  !!w.selection && JSON.stringify(w.selection) === JSON.stringify(s);
