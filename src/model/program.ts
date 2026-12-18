// Editing a draft program. The API carries exact integers (µs, µA, Hz, ‰);
// these helpers convert only for display.
import { clone, equals } from "@bufbuild/protobuf";

import { ProgramSchema, type Capabilities, type IntRange, type Program, type Transducer } from "../gen/antinode/trial/v1/program_pb.js";
import type { Session } from "../gen/antinode/trial/v1/session_pb.js";

/** The transducer fitted for a session, from the backend's catalogue. */
export const fittedTransducer = (caps?: Capabilities, session?: Session): Transducer | undefined =>
  caps?.transducers.find((t) => t.transducerId === session?.metadata?.transducerId);

/** "0.9 MHz · focus 15 mm", leaving out what the datasheet does not give. */
export const transducerSummary = (t: Transducer): string =>
  [`${t.frequencyHz / 1e6} MHz`, t.radiusOfCurvatureMm !== undefined && `focus ${t.radiusOfCurvatureMm} mm`]
    .filter(Boolean).join(" · ");

export const copy = (p: Program): Program => clone(ProgramSchema, p);
export const same = (a: Program, b: Program): boolean => equals(ProgramSchema, a, b);

/**
 * The draft to show once an apply returns: the program the backend applied, unless the operator changed the
 * draft while the call was in flight; then their newer draft stays, to be applied next. Taking the applied
 * program regardless lost every tap made during the call (rig, 2026-12-18: 3 of 3 quick second taps).
 */
export const draftAfterApply = (current: Program | undefined, sent: Program, appliedProgram: Program): Program =>
  current && !same(current, sent) ? current : copy(appliedProgram);

/** Returns a changed copy; `edit` mutates the copy, never the original. */
export function edited(p: Program, edit: (draft: Program) => void): Program {
  const next = copy(p);
  edit(next);
  return next;
}

/** Top-level tiers whose settings differ, e.g. ["stimulation", "processing"]. */
export function changedTiers(a: Program, b: Program): string[] {
  const tiers = ["stimulation", "measurement", "processing", "ranges"] as const;
  return tiers.filter((t) => {
    const x = copy(a), y = copy(b);
    for (const other of tiers) if (other !== t) { x[other] = undefined; y[other] = undefined; }
    x.revision = y.revision = 0n;
    return !same(x, y);
  });
}

/** Next value from a list of allowed values, or the same value at either end. */
export function stepList<T extends number>(list: readonly T[], value: T, by: -1 | 1): T {
  const i = list.indexOf(value);
  if (i < 0) return list[0] ?? value;
  return list[Math.min(list.length - 1, Math.max(0, i + by))];
}

/** Steps an integer within a capability range, by the range's step or a multiple of it. */
export function stepRange(range: IntRange | undefined, value: number, by: -1 | 1, max?: number, step?: number): number {
  if (!range) return value;
  const hi = Math.min(Number(range.max), max ?? Infinity);
  return Math.min(hi, Math.max(Number(range.min), value + by * (step || Number(range.step))));
}

export const fmt = {
  /** 6000 µA → "6.0" (mA) */
  mA: (ua: number) => (ua / 1000).toFixed(1),
  /** 600 ‰ → "60" (%) */
  percent: (permille: number) => (permille / 10).toFixed(permille % 10 ? 1 : 0),
  /** 10000 µs → "10" (ms); 500 µs → "0.5" */
  ms: (us: number) => {
    const ms = us / 1000;
    return Number.isInteger(ms) ? String(ms) : ms.toFixed(ms < 10 ? 1 : 0);
  },
  /** 500000 µs period → "2" (Hz) */
  hzFromPeriod: (us: number) => {
    const hz = 1e6 / us;
    return Math.abs(hz - Math.round(hz)) < 0.01 ? String(Math.round(hz)) : hz.toFixed(1);
  },
  /** 500000 Hz → "0.50" (MHz) */
  mhz: (hz: number) => (hz / 1e6).toFixed(2),
  /** 159 mHz → "0.16" (Hz) */
  hzFromMilli: (mhz: number) => (mhz === 0 ? "DC" : String(Math.round(mhz / 10) / 100)),
  /** 3000 Hz → "3" (kHz) */
  khz: (hz: number) => String(hz / 1000),
  /** An amplitude in µV, shown in mV from 1000 µV. */
  amplitude: (value: number, unit: string) =>
    unit === "µV" && Math.abs(value) >= 1000 ? `${(value / 1000).toFixed(2)} mV` : `${value.toFixed(1)} ${unit}`,
  /** A float with sensible precision for a readout. */
  num: (x: number, digits = 2) => (Number.isFinite(x) ? x.toFixed(digits) : "—"),
};
