// Plots for the data pane. Each is a tile: tapping it opens its settings in the
// left pane. Scales are fixed and chosen by the operator, never automatic.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { useLive } from "../api/live.js";
import { useRig } from "../api/rig.js";
import type { Sweep, TrialRecord } from "../gen/antinode/trial/v1/data_pb.js";
import { useActivationFrom, useDcOff, useScale, uv } from "../model/display.js";
import { fmt } from "../model/program.js";
import { segments } from "../model/waveform.js";
import { isSelected, useWorkflow, type Selection } from "../workflow/context.js";

export const CHANNEL_COLORS: Record<string, string> = { snap_digit_v: "var(--series-1)", cmap_adm: "var(--series-2)" };
export const channelColor = (id: string) => CHANNEL_COLORS[id] ?? "var(--series-4)";

// ── the plot frame (option C, user 2026-12-16) ──
// Every plot fills its box. Its values sit inside it: each y value just below its grid line at the left (a
// second scale at the right, in its line's colour), x values along the bottom; the unit is on the top y value
// and the last x value. Drawn at the box's own pixel size, so text and points are never stretched.

interface Axis { min: number; max: number; ticks: number[]; unit: string; color?: string }

/** Round tick values from `min` to `max`, about `n` steps apart. */
export function niceTicks(min: number, max: number, n = 5): number[] {
  const raw = (max - min) / n;
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((st) => st >= raw) ?? 10 * p;
  const out: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-9; v += step) out.push(+v.toPrecision(6));
  return out;
}

/** A scale from `min` up to a round top at or above `max`, in three to five round steps: the top value sits on
 * the top edge, where it is labelled with the unit. */
export function niceScale(min: number, max: number): { max: number; ticks: number[] } {
  const span = Math.max(max - min, 1e-9);
  const p = 10 ** Math.floor(Math.log10(span / 5));
  const step = [1, 2, 2.5, 5, 10, 20, 25, 50].map((m) => m * p).find((st) => Math.ceil(span / st - 1e-9) <= 5) ?? 100 * p;
  const top = +(min + Math.ceil(span / step - 1e-9) * step).toPrecision(6);
  return { max: top, ticks: niceTicks(min, top, Math.round((top - min) / step)) };
}

const quarters = (min: number, max: number) => [0, 0.25, 0.5, 0.75, 1].map((f) => +(min + f * (max - min)).toPrecision(6));
const num = (v: number) => String(+v.toPrecision(4));

/** A plot box measured in pixels; `draw` gets its width and height. */
function PlotBox({ draw }: { draw: (w: number, h: number) => ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <span ref={ref} className="plotbox" style={{ position: "relative" }}>
      {size.w > 0 && size.h > 0 && (
        <svg width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} className="chart" aria-hidden="true"
          style={{ position: "absolute", inset: 0 }}>
          {draw(size.w, size.h)}
        </svg>
      )}
    </span>
  );
}

const scaler = (a: Axis, from: number, to: number) => (v: number) => from + ((v - a.min) / (a.max - a.min || 1)) * (to - from);

/** Grid lines inside the box; the zero lines, where a scale crosses zero, a little stronger. */
function Grid({ w, h, x, y }: { w: number; h: number; x: Axis; y: Axis }) {
  const X = scaler(x, 0, w), Y = scaler(y, h, 0);
  const inside = (v: number, a: Axis) => v > a.min && v < a.max;
  const style = (v: number, a: Axis) => (v === 0 && a.min < 0 ? { stroke: "var(--muted)", opacity: 0.5 } : undefined);
  return <>
    {y.ticks.filter((v) => inside(v, y)).map((v) => <line key={`y${v}`} className="grid-line" x1="0" x2={w} y1={Y(v)} y2={Y(v)} style={style(v, y)} />)}
    {x.ticks.filter((v) => inside(v, x)).map((v) => <line key={`x${v}`} className="grid-line" y1="0" y2={h} x1={X(v)} x2={X(v)} style={style(v, x)} />)}
  </>;
}

/** The values, drawn over the data: y below its grid line (none on the bottom edge), x along the bottom. */
function Labels({ w, h, x, y, y2, note }: { w: number; h: number; x: Axis; y: Axis; y2?: Axis; note?: string }) {
  const X = scaler(x, 0, w);
  const side = (a: Axis, right: boolean) => {
    const Y = scaler(a, h, 0);
    const top = Math.max(...a.ticks);
    return a.ticks.filter((v) => v > a.min).map((v) => (
      <text key={`${right}${v}`} className="plotlabel" x={right ? w - 4 : 4} y={Y(v) + 12} textAnchor={right ? "end" : "start"}
        style={a.color ? { fill: a.color } : undefined}>{num(v)}{v === top && a.unit ? ` ${a.unit}` : ""}</text>
    ));
  };
  const last = x.ticks[x.ticks.length - 1];
  return <>
    {side(y, false)}
    {y2 && side(y2, true)}
    {x.ticks.filter((v) => v > x.min).map((v) => (
      <text key={`x${v}`} className="plotlabel" x={Math.min(w - 4, X(v) - 3)} y={h - 4} textAnchor="end">{num(v)}{v === last ? ` ${x.unit}` : ""}</text>
    ))}
    {note && !y2 && <text className="plotlabel" x={w - 4} y={12} textAnchor="end">{note}</text>}
  </>;
}

/** µV, or mV from 1 mV: the unit a ± scale is labelled in, and the factor its values are divided by. */
const voltUnit = (scaleUv: number) => (scaleUv >= 1000 ? { unit: "mV", per: 1000 } : { unit: "µV", per: 1 });

/** A tappable tile; the selection it opens is shown as pressed. */
export function Tile({ sel, label, title, readout, children, style }: {
  sel?: Selection; label: string; title: ReactNode; readout?: ReactNode; children: ReactNode; style?: React.CSSProperties;
}) {
  const w = useWorkflow();
  const on = sel ? isSelected(w, sel) : false;
  const head = (
    <span className="tilehead">
      <span className="eyebrow">{title}</span>
      {readout !== undefined && <span className="mono" style={{ fontSize: 12.5 }}>{readout}</span>}
    </span>
  );
  if (!sel) return <section className="qtile static" aria-label={label} style={style}>{head}{children}</section>;
  return (
    <button type="button" className={`qtile${on ? " on" : ""}`} aria-pressed={on} aria-label={`${label}, tap for its settings`}
      style={style} onClick={() => w.toggle(sel)}>
      {head}{children}
    </button>
  );
}

/** The last sweeps of one channel, the measurement window shaded when `window` is set. */
export function ResponseTile({ channelId, window = false, style, noStimulus }: {
  channelId: string; window?: boolean; style?: React.CSSProperties; noStimulus?: boolean;
}) {
  const { program } = useRig();
  const { sweeps, trials } = useLive();
  const [scale] = useScale(channelId);
  const [dcOff] = useDcOff(channelId);
  const ch = program?.measurement?.channels.find((c) => c.channelId === channelId);
  const proc = program?.processing?.channels.find((c) => c.channelId === channelId);
  const pre = program?.measurement?.digitiser?.preStimulusUs ?? 0;
  const span = pre + (program?.measurement?.digitiser?.postStimulusUs ?? 10_000);
  const list = sweeps[channelId] ?? [];
  const color = channelColor(channelId);
  const [, kind, site] = (ch?.label ?? channelId).split(" · ");
  const last = trials[trials.length - 1]?.measures.find((m) => m.channelId === channelId);
  const latest = list[list.length - 1];
  const readout = noStimulus
    ? (latest ? `${uv(rms(shown(latest, dcOff)))} rms · display only` : "no sweeps yet")
    : last ? (last.rejected ? "rejected" : `${fmt.amplitude(last.amplitude, last.amplitudeUnit)} · ${fmt.num(last.latencyMs)} ms`) : "—";
  return (
    <Tile sel={{ kind: "channel", channelId }} label={`${kind ?? channelId} plot`} style={style}
      title={<span style={{ color }}>{kind ?? channelId}{site ? ` · ${site}` : ""}</span>} readout={readout}>
      <PlotBox draw={(w, h) => {
        const { unit, per } = voltUnit(scale);
        const xa: Axis = { min: -pre / 1000, max: (span - pre) / 1000, ticks: niceTicks(-pre / 1000, (span - pre) / 1000, 6), unit: "ms" };
        const ya: Axis = { min: -scale / per, max: scale / per, ticks: quarters(-scale / per, scale / per), unit };
        const x = (us: number) => ((us + pre) / span) * w;
        return <>
          {window && proc && <rect x={x(proc.windowStartUs)} y="0" width={x(proc.windowEndUs) - x(proc.windowStartUs)} height={h} style={{ fill: "var(--accent-soft)" }} />}
          <Grid w={w} h={h} x={xa} y={ya} />
          {/* Where the processing leaves the signal undefined, e.g. outside an artefact model's fit window. */}
          {latest && segments(shown(latest, dcOff), w, h, -scale, scale).gaps.map(([a, b]) => (
            <rect key={`gap${a}`} x={a} y="0" width={Math.max(1, b - a)} height={h} style={{ fill: "var(--surface-2)" }} />
          ))}
          {list.map((s, k) => segments(shown(s, dcOff), w, h, -scale, scale).lines.map((pts, j) => (
            <polyline key={`${s.trialNumber}.${j}`} className="trace" points={pts}
              style={{ stroke: color, opacity: k === list.length - 1 ? 1 : 0.12 + 0.05 * k }} />
          )))}
          <Labels w={w} h={h} x={xa} y={ya}
            note={[ch ? `gain ×${ch.gain.toLocaleString("en-AU")}` : "", artefactNote(program, channelId), dcOff ? "DC off" : ""]
              .filter(Boolean).join(" · ")} />
        </>;
      }} />
    </Tile>
  );
}

/** The signal a sweep's plot shows: the processed one (after the program's transforms: baseline, artefact
 * removal) when the backend sends it, otherwise the raw samples. */
const signal = (s: Sweep): number[] => (s.processedUv.length ? s.processedUv : s.samplesUv);

/** "AMS" (artefact model subtracted) or "blanked": how the plotted signal was processed, when that changes what it shows. */
function artefactNote(program: ReturnType<typeof useRig>["program"], channelId: string): string {
  const a = program?.processing?.channels.find((c) => c.channelId === channelId)?.artefact.case;
  return a === "modelSubtraction" ? "AMS" : a === "blanking" ? "blanked" : "";
}

/** Display only: the mean of the pre-stimulus samples taken off (all samples if none are pre-stimulus). */
function shown(s: Sweep, dcOff: boolean): ArrayLike<number> {
  const values = signal(s);
  if (!dcOff) return values;
  const n = Math.max(0, Math.round((-s.firstSampleUs * s.sampleRateHz) / 1e6));
  const part = (n > 0 ? values.slice(0, n) : values).filter(Number.isFinite);
  let sum = 0;
  for (const v of part) sum += v;
  const mean = part.length ? sum / part.length : 0;
  return values.map((v) => v - mean);
}

/** The RMS about the mean of the defined values. */
function rms(all: ArrayLike<number>): number {
  const a = Array.from(all).filter(Number.isFinite);
  let mean = 0;
  for (let i = 0; i < a.length; i++) mean += a[i];
  mean /= a.length || 1;
  let sq = 0;
  for (let i = 0; i < a.length; i++) sq += (a[i] - mean) ** 2;
  return Math.sqrt(sq / (a.length || 1));
}

/** A value per trial over the last trials, from the trial records. `lo`–`hi` is the fixed scale. */
export function RollingTile({ title, label, values, lo, hi, unit, color, sel, readout, second, threshold, style }: {
  title: string; label: string; values: (number | undefined)[]; lo: number; hi: number; unit: string; color: string;
  sel?: Selection; readout?: string; second?: { values: (number | undefined)[]; lo: number; hi: number; name: string };
  threshold?: number; style?: React.CSSProperties;
}) {
  const n = values.length;
  const lastValue = [...values].reverse().find((v) => v !== undefined);
  return (
    <Tile sel={sel} label={label} title={title} style={style}
      readout={readout ?? (lastValue === undefined ? "—" : `${fmt.num(lastValue, lastValue < 10 ? 2 : 1)} ${unit}`)}>
      <PlotBox draw={(w, h) => {
        // x: the trials of this step, 1 to n
        const xa: Axis = { min: 1, max: Math.max(2, n), ticks: niceTicks(1, Math.max(2, n), 5).filter((v) => Number.isInteger(v)), unit: "trials" };
        const ys = niceScale(lo, hi);
        const ya: Axis = { min: lo, max: ys.max, ticks: ys.ticks, unit };
        const y2s = second && niceScale(second.lo, second.hi);
        const y2: Axis | undefined = second && y2s && { min: second.lo, max: y2s.max, ticks: y2s.ticks,
          unit: second.name.split(" ").pop() ?? "", color: "var(--series-3)" };
        const X = scaler(xa, 0, w);
        const pts = (vs: (number | undefined)[], a: Axis) => {
          const Y = scaler(a, h, 0);
          return vs.map((v, i) => (v === undefined ? null : `${X(i + 1).toFixed(1)},${Y(Math.min(a.max, Math.max(a.min, v))).toFixed(1)}`)).filter(Boolean).join(" ");
        };
        const T = scaler(ya, h, 0);
        // The second scale's values sit at its own round steps, without grid lines of their own.
        return <>
          <Grid w={w} h={h} x={xa} y={ya} />
          {threshold !== undefined && <line x1="0" x2={w} y1={T(threshold)} y2={T(threshold)} style={{ stroke: "var(--muted)", strokeDasharray: "6 5" }} />}
          {second && y2 && <polyline className="trace" points={pts(second.values, y2)} style={{ stroke: "var(--series-3)", strokeDasharray: "4 4" }} />}
          <polyline className="trace" points={pts(values, ya)} style={{ stroke: color, strokeWidth: 2 }} />
          <Labels w={w} h={h} x={xa} y={ya} y2={y2} />
        </>;
      }} />
    </Tile>
  );
}

/** Response amplitude against stimulus current, one point per trial: the activation curve. */
export function ActivationTile({ channelId, trials, style }: { channelId: string; trials: TrialRecord[]; style?: React.CSSProperties }) {
  const { program, session } = useRig();
  const [from] = useActivationFrom(session?.sessionId ?? "", channelId);
  const ch = program?.measurement?.channels.find((c) => c.channelId === channelId);
  const [, kind] = (ch?.label ?? channelId).split(" · ");
  const points = trials.filter((t) => Number(t.trialNumber) > from).flatMap((t) => {
    const m = t.measures.find((x) => x.channelId === channelId && !x.rejected);
    return m && t.stimulusCurrentUa !== undefined ? [{ x: t.stimulusCurrentUa / 1000, y: m.amplitude, unit: m.amplitudeUnit }] : [];
  });
  const maxMa = (program?.ranges?.maxStimulusCurrentUa ?? 10_000) / 1000;
  const ys = niceScale(0, Math.max(1, ...points.map((p) => p.y)));
  const top = ys.max;
  const unit = points[0]?.unit ?? "";
  return (
    <Tile sel={{ kind: "channel", channelId, plot: "activation" }} label={`${kind ?? channelId} activation curve`} title={`${kind ?? channelId} activation curve`}
      readout={<span className="muted">{points.length} {points.length === 1 ? "trial" : "trials"}</span>} style={style}>
      <PlotBox draw={(w, h) => {
        const xa: Axis = { min: 0, max: maxMa, ticks: niceTicks(0, maxMa, 4), unit: "mA" };
        const ya: Axis = { min: 0, max: top, ticks: ys.ticks, unit };
        const X = scaler(xa, 0, w), Y = scaler(ya, h, 0);
        return <>
          <Grid w={w} h={h} x={xa} y={ya} />
          {points.map((p, i) => <circle key={i} cx={X(p.x)} cy={Y(Math.min(top, p.y))} r="3.5" style={{ fill: channelColor(channelId), opacity: 0.7 }} />)}
          <Labels w={w} h={h} x={xa} y={ya} />
        </>;
      }} />
    </Tile>
  );
}
