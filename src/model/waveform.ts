// Geometry for the waveform preview: one trial's ultrasound burst and stimulus
// pulse on a shared time axis. Drawing only; exposure always comes from the backend.
import { ElectricalOutput, Polarity, UltrasoundOutput, type Program } from "../gen/antinode/trial/v1/program_pb.js";

export interface Waveform {
  envelopeTop: string;
  envelopeBottom: string;
  carrier: string;
  stimulus: string;
  stimulusX: number;
  ticksMs: number[];
}

const W = 1000;
const MID = 30;
const AMP = 26;

/** Envelope height (0–1) at fraction u of the burst. */
export function envelopeAt(kind: string | undefined, rampPermille: number, u: number): number {
  if (u < 0 || u > 1) return 0;
  if (kind === "hann") return 0.5 - 0.5 * Math.cos(2 * Math.PI * u);
  if (kind === "tukey") {
    const r = Math.min(rampPermille, 500) / 1000;
    if (r > 0 && u < r) return 0.5 - 0.5 * Math.cos((Math.PI * u) / r);
    if (r > 0 && u > 1 - r) return 0.5 - 0.5 * Math.cos((Math.PI * (1 - u)) / r);
  }
  return 1;
}

export function waveform(p: Program): Waveform {
  const us = p.stimulation?.ultrasound;
  const el = p.stimulation?.electrical;
  const durMs = (us?.pulseDurationUs ?? 0) / 1000;
  const offMs = (p.stimulation?.timing?.ultrasoundToStimulusOffsetUs ?? 0) / 1000;
  const t0 = Math.min(-2, offMs - 2);
  const t1 = Math.max(durMs, offMs + 1) + 4;
  const span = t1 - t0;
  const x = (t: number) => ((t - t0) / span) * W;

  const kind = us?.envelope.case;
  const ramp = us?.envelope.case === "tukey" ? us.envelope.value.rampPermille : 0;
  const height = us?.output === UltrasoundOutput.ON ? Math.max(0.05, (us.amplitudePermille ?? 0) / 1000) * AMP : 0;
  const top: string[] = [], bottom: string[] = [], carrier: string[] = [];
  for (let i = 0; i <= 300; i++) {
    const t = t0 + (span * i) / 300;
    const e = durMs > 0 ? envelopeAt(kind, ramp, t / durMs) * height : 0;
    top.push(`${x(t).toFixed(1)},${(MID - e).toFixed(1)}`);
    bottom.push(`${x(t).toFixed(1)},${(MID + e).toFixed(1)}`);
  }
  for (let j = 0; j <= 1200; j++) {
    const t = t0 + (span * j) / 1200;
    const e = durMs > 0 ? envelopeAt(kind, ramp, t / durMs) * height : 0;
    carrier.push(`${x(t).toFixed(1)},${(MID - e * Math.sin(j * 1.9)).toFixed(1)}`);
  }

  const sx = x(offMs);
  // Drawn at least 10 units wide so a 200 µs pulse is visible beside a 10 ms burst.
  const w = Math.max(10, ((el?.pulseWidthUs ?? 0) / 1000 / span) * W);
  const on = el?.output === ElectricalOutput.ON;
  const h = on ? Math.min(AMP, Math.max(4, ((el?.amplitudeUa ?? 0) / 10000) * AMP)) * (el?.polarity === Polarity.ANODIC_FIRST ? -1 : 1) : 0;
  const y1 = MID + h, y2 = MID - h;
  // The gap is drawn to the same (stretched) scale as the pulse width.
  const gapWidth = (gapUs: number) => (el?.pulseWidthUs ? (gapUs / el.pulseWidthUs) * w : 0);
  let pts: [number, number][];
  switch (el?.shape.case) {
    case "monophasic":
      pts = [[0, MID], [sx, MID], [sx, y1], [sx + w, y1], [sx + w, MID], [W, MID]];
      break;
    case "biphasicAsymmetric": {
      // Preview only: a ratio the backend would refuse (below 1) is drawn as 1.
      const ratio = Math.max(1, el.shape.value.widthRatio);
      const y3 = MID - h / ratio;
      const g = sx + w + gapWidth(el.shape.value.interphaseGapUs);
      pts = [[0, MID], [sx, MID], [sx, y1], [sx + w, y1], [sx + w, MID], [g, MID], [g, y3], [g + w * ratio, y3], [g + w * ratio, MID], [W, MID]];
      break;
    }
    default: {
      const g = sx + w + gapWidth(el?.shape.case === "biphasicSymmetric" ? el.shape.value.interphaseGapUs : 0);
      pts = [[0, MID], [sx, MID], [sx, y1], [sx + w, y1], [sx + w, MID], [g, MID], [g, y2], [g + w, y2], [g + w, MID], [W, MID]];
    }
  }

  return {
    envelopeTop: top.join(" "),
    envelopeBottom: bottom.join(" "),
    carrier: carrier.join(" "),
    stimulus: pts.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(" "),
    stimulusX: sx,
    ticksMs: Array.from({ length: 6 }, (_, k) => t0 + (span * k) / 5),
  };
}

/** Points for a polyline of values scaled into a w × h box. */
export function polyline(values: ArrayLike<number>, w: number, h: number, lo: number, hi: number): string {
  const n = values.length;
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const y = h - ((values[i] - lo) / (hi - lo || 1)) * h;
    out.push(`${((i / Math.max(1, n - 1)) * w).toFixed(1)},${Math.max(-2, Math.min(h + 2, y)).toFixed(1)}`);
  }
  return out.join(" ");
}

/** Polylines for values scaled into a w × h box, broken where a value is undefined (NaN): one string of points
 * per defined run, and the undefined runs as [from, to] x spans, so a plot can show where nothing is defined. */
export function segments(values: ArrayLike<number>, w: number, h: number, lo: number, hi: number):
  { lines: string[]; gaps: [number, number][] } {
  const n = values.length;
  const x = (i: number) => (i / Math.max(1, n - 1)) * w;
  const lines: string[] = [];
  const gaps: [number, number][] = [];
  let run: string[] = [];
  let gapFrom = -1;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (Number.isFinite(v)) {
      if (gapFrom >= 0) { gaps.push([x(gapFrom), x(i)]); gapFrom = -1; }
      const y = h - ((v - lo) / (hi - lo || 1)) * h;
      run.push(`${x(i).toFixed(1)},${Math.max(-2, Math.min(h + 2, y)).toFixed(1)}`);
    } else {
      if (run.length) { lines.push(run.join(" ")); run = []; }
      if (gapFrom < 0) gapFrom = i;
    }
  }
  if (run.length) lines.push(run.join(" "));
  if (gapFrom >= 0) gaps.push([x(gapFrom), w]);
  return { lines, gaps };
}
