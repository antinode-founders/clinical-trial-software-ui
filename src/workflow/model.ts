// The session workflow (DES-0033): a sequence of steps, where a step can be a
// workflow of its own. Going back to a step means every later step is redone.
// The backend has no workflow service yet, so the sequence lives here; what
// each step measures and allows still comes from the backend.

import type { TrialRecord } from "../gen/antinode/trial/v1/data_pb.js";
import { Arm } from "../gen/antinode/trial/v1/session_pb.js";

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
  /** The recording channel the step is about: its Next waits until that channel's latest sweep does not clip. */
  channel?: string;
  /** Whether the operator may skip the step (it is recorded as skipped). */
  skippable?: boolean;
}

/** The recording channels the set-up steps are about, by the backend's channel ids. */
export const SNAP_CHANNEL = "snap_digit_v", CMAP_CHANNEL = "cmap_adm";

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
  { id: "snap", title: "Apply the SNAP electrodes", text: "Two ring electrodes on the little finger; ground tab on the wrist. Start trials and check the baseline noise.", next: "Next", allows: NONE, channel: SNAP_CHANNEL, skippable: true },
  { id: "cmap", title: "Apply the CMAP electrodes", text: "Over abductor digiti minimi on the outer palm; same ground tab. Check the baseline noise.", next: "Next", allows: NONE, channel: CMAP_CHANNEL, skippable: true },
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

/**
 * The recording channels in use at this point of the workflow, whose clipping lights show: none before the
 * electrodes go on, only the SNAP channel while its electrodes are applied, both from the CMAP electrodes on,
 * every channel in the experiments (user, 2026-12-15). The others are still recorded, but not shown as lights.
 */
export function channelsInUse(p: Progress): string[] | "all" {
  if (p.step >= 3) return "all";
  if (p.step < 2) return [];
  const at = (id: SubId) => SUBS.findIndex((s) => s.id === id);
  return p.sub < at("snap") ? [] : p.sub < at("cmap") ? [SNAP_CHANNEL] : [SNAP_CHANNEL, CMAP_CHANNEL];
}

/** Which amplitudes the stimulation pane may change now. */
export function allows(p: Progress): { current: boolean; ultrasound: boolean } {
  if (p.step === 3) return { current: true, ultrasound: true };
  return currentSub(p)?.allows ?? NONE;
}

/**
 * Screening items (DES-0033). The initial trial is of healthy volunteers (user, 2026-12-15): anyone with a
 * pre-existing medical condition is excluded, and so is anyone matching the other exclusion items (user,
 * 2026-12-16). Each item is ticked once it does not apply. No inclusion criteria yet; a group goes back
 * here if the protocol gives some. Each group counts towards "screened" or "consent recorded".
 */
export const SCREENING: { group: string; records: "screened" | "consent"; items: string[] }[] = [
  {
    group: "Exclusion criteria · none apply", records: "screened", items: [
      "Pre-existing medical condition · healthy volunteers only",
      "Under 18 years of age",
      "Pre-existing nerve disorder in the arm, or a neurological condition affecting the arm",
      "Implantable electrical device, such as a pacemaker",
      "Pregnant",
      "Broken or irritated skin at the sites",
      "Metal implant in the arm",
      "Reports to, or is supervised by, an investigator",
    ],
  },
  { group: "Consent", records: "consent", items: ["Information sheet given and questions answered", "Consent form signed and dated (paper)"] },
];
// What each item records, in screen order (an item's tick is at its index here).
const RECORDS = SCREENING.flatMap((g) => g.items.map(() => g.records));
const itemsOf = (records: "screened" | "consent") => RECORDS.flatMap((r, i) => (r === records ? [i] : []));
/** Indices of the screening items that make up "screened" and "consent recorded". */
export const SCREENED_ITEMS = itemsOf("screened");
export const CONSENT_ITEMS = itemsOf("consent");

/** Whether a set-up sub-step's Next is open. Where the design leaves a limit TBD, the operator judges. */
export function setupReady(id: SubId, arm: Arm | undefined, since: TrialRecord[], clipping = false): boolean {
  if (id === "arm") return arm === Arm.LEFT || arm === Arm.RIGHT;
  // The SNAP and CMAP electrodes are on only once their own channel no longer clips (user, 2026-12-15):
  // `clipping` is that channel's latest sweep, so Next opens with the first sweep that does not clip.
  if (id === "snap" || id === "cmap") return !clipping;
  if (id === "coupling") {
    const usTrials = since.filter((t) => (t.ultrasoundAmplitudePermille ?? 0) > 0);
    const last = usTrials[usTrials.length - 1];
    return !!last && !last.flaggedByAlertIds.includes("reflected_power");
  }
  return true;
}
