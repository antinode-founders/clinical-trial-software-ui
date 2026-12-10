// The session workflow (DES-0033): a sequence of steps, where a step can be a
// workflow of its own. Going back to a step means every later step is redone.
// The backend has no workflow service yet, so the sequence lives here; what
// each step measures and allows still comes from the backend.

export type TopId = "hardware" | "screening" | "setup" | "experiments";
export type SubId =
  | "code" | "arm" | "snap" | "cmap" | "locate" | "stim" | "snapProc" | "cmapProc" | "jig" | "coupling";

export interface Top {
  id: TopId;
  name: string;
  hint: string;
  skippable: boolean;
}

export interface Sub {
  id: SubId;
  title: string;
  text: string;
  next: string;
  /** Which amplitude the stimulation pane lets the operator change in this step. */
  allows: { current: boolean; ultrasound: boolean };
}

export const TOPS: Top[] = [
  { id: "hardware", name: "Hardware checks", hint: "before the participant is connected", skippable: true },
  { id: "screening", name: "Clinical screening", hint: "screening and consent", skippable: true },
  { id: "setup", name: "Participant set-up", hint: "10 steps", skippable: false },
  { id: "experiments", name: "Experiment workflows", hint: "not designed yet", skippable: false },
];

const NONE = { current: false, ultrasound: false };
const CURRENT = { current: true, ultrasound: false };

export const SUBS: Sub[] = [
  { id: "code", title: "Write down the session code", text: "Copy it onto the participant’s trial paperwork, then tap Next.", next: "Written down · Next", allows: NONE },
  { id: "arm", title: "Which arm?", text: "Choose the arm used for this session.", next: "Next", allows: NONE },
  { id: "snap", title: "Apply the SNAP electrodes", text: "Two ring electrodes on the little finger; ground tab on the wrist. Start trials and check the baseline noise.", next: "Next", allows: NONE },
  { id: "cmap", title: "Apply the CMAP electrodes", text: "Over abductor digiti minimi on the outer palm; same ground tab. Check the baseline noise.", next: "Next", allows: NONE },
  { id: "locate", title: "Locate the ulnar nerve", text: "Hold the bar electrode at the wrist over the nerve. Raise the current until a response shows, move to the largest one and mark it.", next: "Location marked · Next", allows: CURRENT },
  { id: "stim", title: "Apply the stimulating electrodes", text: "Place them as drawn, over the mark. The stimulator reports the load it sees while it delivers current.", next: "Next", allows: CURRENT },
  { id: "snapProc", title: "SNAP processing settings", text: "Raise the current to a comfortable level to record the SNAP activation curve. Tap the SNAP plot to adjust its window.", next: "Next", allows: CURRENT },
  { id: "cmapProc", title: "CMAP processing settings", text: "Raise the current to a comfortable level to record the CMAP activation curve. Tap the CMAP plot to adjust its window.", next: "Next", allows: CURRENT },
  { id: "jig", title: "Align the ultrasound jig", text: "Place the positioning jig over the marked nerve on the forearm, as drawn, and lock it. Tap Next when it is on target.", next: "On target · Next", allows: NONE },
  { id: "coupling", title: "Check acoustic coupling", text: "Raise the ultrasound gradually. Next unlocks once trials with ultrasound show no reflected-power alert from the rig.", next: "Finish set-up", allows: { current: false, ultrasound: true } },
];

export type Outcome = "done" | "skipped";

export interface Progress {
  /** Index into TOPS. */
  step: number;
  /** Index into SUBS while in set-up. */
  sub: number;
  /** Outcome of each finished step: "0", "1" … for the top steps, "2.3" for a set-up sub-step. */
  outcome: Record<string, Outcome>;
  /** Screening ticks, by item index. */
  ticks: boolean[];
}

export const START: Progress = { step: 0, sub: 0, outcome: {}, ticks: [] };

const order = (key: string): number => {
  const [a, b] = key.split(".").map(Number);
  return a * 100 + (b ?? -1);
};

/** Finishes the current step (or sub-step) and moves to the next. */
export function advance(p: Progress, outcome: Outcome = "done"): Progress {
  if (p.step === 2) {
    const outcomeNext = { ...p.outcome, [`2.${p.sub}`]: outcome };
    if (p.sub < SUBS.length - 1) return { ...p, sub: p.sub + 1, outcome: outcomeNext };
    return { ...p, step: 3, sub: 0, outcome: { ...outcomeNext, "2": "done" } };
  }
  if (p.step >= TOPS.length - 1) return p;
  return { ...p, step: p.step + 1, sub: 0, outcome: { ...p.outcome, [String(p.step)]: outcome } };
}

/** Returns to an earlier step: it and every later step must be done again. */
export function goBack(p: Progress, step: number, sub = 0): Progress {
  const at = order(step === 2 ? `2.${sub}` : String(step));
  const outcome = Object.fromEntries(Object.entries(p.outcome).filter(([k]) => order(k) < at && !(k === "2" && step === 2)));
  return { ...p, step, sub: step === 2 ? sub : 0, outcome };
}

/** Whether a step (or sub-step) is before the current one. */
export function isPast(p: Progress, step: number, sub?: number): boolean {
  if (step !== p.step) return step < p.step;
  return sub !== undefined && sub < p.sub;
}

export const currentSub = (p: Progress): Sub | undefined => (p.step === 2 ? SUBS[p.sub] : undefined);

/** Which amplitudes the stimulation pane may change now. */
export function allows(p: Progress): { current: boolean; ultrasound: boolean } {
  if (p.step === 3) return { current: true, ultrasound: true };
  return currentSub(p)?.allows ?? NONE;
}

/** Screening items (DES-0033). The criteria's wording comes from the protocol, which is not yet written. */
export const SCREENING: { group: string; items: string[] }[] = [
  { group: "Inclusion criteria", items: ["[Inclusion criterion 1 · from the protocol]", "[Inclusion criterion 2]", "[Inclusion criterion 3]"] },
  { group: "Exclusion criteria · none apply", items: ["[Exclusion criterion 1 · from the protocol]", "[Exclusion criterion 2]", "[Exclusion criterion 3]"] },
  { group: "Consent", items: ["Information sheet given and questions answered", "Consent form signed and dated (paper)"] },
];
/** Indices of the screening items that make up "screened" and "consent recorded". */
export const SCREENED_ITEMS = [0, 1, 2, 3, 4, 5];
export const CONSENT_ITEMS = [6, 7];
