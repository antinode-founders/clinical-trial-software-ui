// Plots for the data pane. Each is a tile: tapping it opens its settings in the
// left pane. Scales are fixed and chosen by the operator, never automatic.
import type { ReactNode } from "react";

import { useLive } from "../api/live.js";
import { useRig } from "../api/rig.js";
import type { Sweep, TrialRecord } from "../gen/antinode/trial/v1/data_pb.js";
import { useDcOff, useScale, uv } from "../model/display.js";
import { fmt } from "../model/program.js";
import { polyline } from "../model/waveform.js";
import { isSelected, useWorkflow, type Selection } from "../workflow/context.js";

export const CHANNEL_COLORS: Record<string, string> = { snap_digit_v: "var(--series-1)", cmap_adm: "var(--series-2)" };
export const channelColor = (id: string) => CHANNEL_COLORS[id] ?? "var(--series-4)";
const H = 220;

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
  const x = (us: number) => ((us + pre) / span) * 600;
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
      <span className="plotbox">
        <svg viewBox={`0 0 600 ${H}`} preserveAspectRatio="none" className="chart" aria-hidden="true">
          {window && proc && <rect x={x(proc.windowStartUs)} y="0" width={x(proc.windowEndUs) - x(proc.windowStartUs)} height={H} style={{ fill: "var(--accent-soft)" }} />}
          <line className="grid-line" x1="0" y1={H / 2} x2="600" y2={H / 2} />
          <line className="grid-line" x1={x(0)} y1="0" x2={x(0)} y2={H} />
          {list.map((s, k) => (
            <polyline key={String(s.trialNumber)} className="trace" points={polyline(shown(s, dcOff), 600, H, -scale, scale)}
              style={{ stroke: color, opacity: k === list.length - 1 ? 1 : 0.12 + 0.05 * k }} />
          ))}
        </svg>
      </span>
      <span className="axis mono"><span>±{uv(scale)}{ch ? ` · gain ×${ch.gain.toLocaleString("en-AU")}` : ""}{dcOff ? " · DC off" : ""}</span>
        <span>{fmt.ms(-pre)} to {fmt.ms(span - pre)} ms</span></span>
    </Tile>
  );
}

/** Display only: the mean of the pre-stimulus samples taken off (all samples if none are pre-stimulus). */
function shown(s: Sweep, dcOff: boolean): ArrayLike<number> {
  if (!dcOff) return s.samplesUv;
  const n = Math.max(0, Math.round((-s.firstSampleUs * s.sampleRateHz) / 1e6));
  const part = n > 0 ? s.samplesUv.slice(0, n) : s.samplesUv;
  let sum = 0;
  for (const v of part) sum += v;
  const mean = part.length ? sum / part.length : 0;
  return s.samplesUv.map((v) => v - mean);
}

function rms(a: ArrayLike<number>): number {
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
  const pts = (vs: (number | undefined)[], a: number, b: number) =>
    vs.map((v, i) => (v === undefined ? null : `${((i / Math.max(1, n - 1)) * 600).toFixed(1)},${(200 - ((Math.min(b, Math.max(a, v)) - a) / (b - a)) * 200).toFixed(1)}`))
      .filter(Boolean).join(" ");
  const lastValue = [...values].reverse().find((v) => v !== undefined);
  return (
    <Tile sel={sel} label={label} title={title} style={style}
      readout={readout ?? (lastValue === undefined ? "—" : `${fmt.num(lastValue, lastValue < 10 ? 2 : 1)} ${unit}`)}>
      <span className="plotbox">
        <svg viewBox="0 0 600 200" preserveAspectRatio="none" className="chart" aria-hidden="true">
          {threshold !== undefined && <line x1="0" x2="600" y1={200 - ((threshold - lo) / (hi - lo)) * 200} y2={200 - ((threshold - lo) / (hi - lo)) * 200}
            style={{ stroke: "var(--muted)", strokeDasharray: "6 5", vectorEffect: "non-scaling-stroke" }} />}
          <line className="grid-line" x1="0" y1="100" x2="600" y2="100" />
          {second && <polyline className="trace" points={pts(second.values, second.lo, second.hi)} style={{ stroke: "var(--series-3)", strokeDasharray: "4 4" }} />}
          <polyline className="trace" points={pts(values, lo, hi)} style={{ stroke: color, strokeWidth: 2 }} />
        </svg>
      </span>
      <span className="axis mono">
        <span>{lo}–{hi} {unit}{second ? ` · dashed: ${second.name} ${second.lo}–${second.hi}` : ""}</span>
        <span>last {n} trials</span>
      </span>
    </Tile>
  );
}

/** Response amplitude against stimulus current, one point per trial: the activation curve. */
export function ActivationTile({ channelId, trials, style }: { channelId: string; trials: TrialRecord[]; style?: React.CSSProperties }) {
  const { program } = useRig();
  const ch = program?.measurement?.channels.find((c) => c.channelId === channelId);
  const [, kind] = (ch?.label ?? channelId).split(" · ");
  const points = trials.flatMap((t) => {
    const m = t.measures.find((x) => x.channelId === channelId && !x.rejected);
    return m && t.stimulusCurrentUa !== undefined ? [{ x: t.stimulusCurrentUa / 1000, y: m.amplitude, unit: m.amplitudeUnit }] : [];
  });
  const maxMa = (program?.ranges?.maxStimulusCurrentUa ?? 10_000) / 1000;
  const top = niceTop(Math.max(1, ...points.map((p) => p.y)));
  const unit = points[0]?.unit ?? "";
  const X = (v: number) => 56 + (v / maxMa) * 529;
  const Y = (v: number) => 215 - Math.min(1, v / top) * 200;
  return (
    <Tile label={`${kind ?? channelId} activation curve`} title={`${kind ?? channelId} activation curve`}
      readout={<span className="muted">{points.length} trials</span>} style={style}>
      <span className="plotbox">
        <svg viewBox="0 0 600 270" preserveAspectRatio="xMidYMid meet" className="chart" aria-hidden="true">
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <g key={f}>
              <line x1="56" x2="585" y1={Y(f * top)} y2={Y(f * top)} style={{ stroke: "var(--rule)" }} />
              <text x="50" y={Y(f * top) + 6} textAnchor="end" style={{ font: "18px var(--font-data)", fill: "var(--muted)" }}>{+(f * top).toPrecision(3)}</text>
            </g>
          ))}
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <text key={f} x={X(f * maxMa)} y="238" textAnchor="middle" style={{ font: "18px var(--font-data)", fill: "var(--muted)" }}>{+(f * maxMa).toFixed(1)}</text>
          ))}
          <text x="320" y="264" textAnchor="middle" style={{ font: "18px var(--font-data)", fill: "var(--muted)" }}>stimulus current (mA) · amplitude ({unit || "—"})</text>
          {points.map((p, i) => <circle key={i} cx={X(p.x)} cy={Y(p.y)} r="4" style={{ fill: channelColor(channelId), opacity: 0.7 }} />)}
        </svg>
      </span>
    </Tile>
  );
}

function niceTop(v: number): number {
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
