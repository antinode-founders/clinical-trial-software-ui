// Any recorded measure or program parameter over the last trials. The list of
// what can be plotted, and its grouping, comes from the backend.
import { useEffect, useState } from "react";

import { api } from "../../api/client.js";
import { useRig } from "../../api/rig.js";
import { usePoll } from "../../api/stream.js";
import { ProgramTier, SeriesGroup, type Series, type SeriesDescriptor } from "../../gen/antinode/trial/v1/data_pb.js";
import { Icon, ICONS } from "../../components/controls.js";
import { fmt } from "../../model/program.js";
import { polyline } from "../../model/waveform.js";

const WINDOW = 120;
const MAX = 4;
const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-4)", "var(--series-3)"];
const TIERS: [ProgramTier, string, string][] = [
  [ProgramTier.STIMULATION, "1", "Stimulation"],
  [ProgramTier.MEASUREMENT, "2", "Measurement"],
  [ProgramTier.PROCESSING, "3", "Signal processing"],
  [ProgramTier.RANGES, "4", "Settings and limits"],
];

export function TrendPanel() {
  const { session, status } = useRig();
  const [catalogue, setCatalogue] = useState<SeriesDescriptor[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [data, setData] = useState<Series[]>([]);
  const [menu, setMenu] = useState(false);
  const sid = session?.sessionId ?? "";

  useEffect(() => {
    if (!sid) return;
    void api.data.listSeries({ sessionId: sid }).then((r) => {
      setCatalogue(r.series);
      // Start with the first response and the stimulus current.
      const response = r.series.find((d) => d.seriesId.endsWith(".amplitude"));
      const current = r.series.find((d) => d.seriesId.endsWith("electrical.amplitude_ua"));
      setSelected((s) => (s.length ? s : [response, current].flatMap((d) => (d ? [d.seriesId] : []))));
    });
  }, [sid]);

  const current = status?.currentTrial ?? 0n;
  usePoll(async () => {
    if (!sid || !selected.length) return setData([]);
    const from = current > BigInt(WINDOW) ? current - BigInt(WINDOW) + 1n : 1n;
    setData((await api.data.getSeries({ sessionId: sid, seriesIds: selected, fromTrial: from })).series);
  }, 1000, [sid, selected.join(","), current > 0n]);

  const byId = new Map(catalogue.map((d) => [d.seriesId, d]));
  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length < MAX ? [...s, id] : s));

  return (
    <section className="panel" aria-labelledby="h-trend" style={{ flex: "1 1 0", display: "flex", flexDirection: "column", gap: 8 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 id="h-trend" style={{ whiteSpace: "nowrap" }}>Trend · last {WINDOW} trials</h2>
        <div className="row" style={{ gap: 6, minWidth: 0, overflowX: "auto" }}>
          {selected.map((id, i) => {
            const d = byId.get(id);
            const s = data.find((x) => x.seriesId === id);
            const last = s?.values.at(-1);
            return (
              <span key={id} className="row" style={{ height: 44, padding: "0 0 0 10px", border: "1px solid var(--rule)", borderRadius: 22, whiteSpace: "nowrap", fontSize: 12.5 }}>
                <span style={{ width: 14, height: 3, borderRadius: 2, background: COLORS[i] }} />
                {d?.name} <span className="mono muted">{last === undefined ? "" : `${fmt.num(last)} ${d?.unit ?? ""}`}</span>
                <button type="button" aria-label={`Remove ${d?.name}`} onClick={() => toggle(id)}
                  style={{ width: 40, height: 40, border: 0, borderRadius: 20, background: "none", color: "var(--muted)", fontSize: 18, cursor: "pointer" }}>×</button>
              </span>
            );
          })}
          <button type="button" className="btn" aria-haspopup="true" aria-expanded={menu} onClick={() => setMenu(true)}>
            Choose data <Icon d={ICONS.chevron} size={14} />
          </button>
        </div>
      </div>
      <div style={{ flex: "1 1 0", minHeight: 0 }}>
        <svg viewBox="0 0 1000 200" preserveAspectRatio="none" className="chart" role="img" aria-label="Trend of the chosen data">
          {[50, 100, 150].map((y) => <line key={y} className="grid-line" x1="0" y1={y} x2="1000" y2={y} />)}
          {selected.map((id, i) => {
            const s = data.find((x) => x.seriesId === id);
            if (!s || !s.values.length) return null;
            const lo = Math.min(...s.values), hi = Math.max(...s.values);
            const norm = s.values.map((v) => (hi - lo < 1e-9 ? 0.5 : 0.1 + (0.8 * (v - lo)) / (hi - lo)));
            const first = Number(current) - WINDOW + 1;
            const pts = norm.map((v, k) => `${(((Number(s.trialNumbers[k]) - first) / (WINDOW - 1)) * 1000).toFixed(1)},${(200 - v * 200).toFixed(1)}`);
            return <polyline key={id} className="trace" points={pts.length > 1 ? pts.join(" ") : polyline(norm, 1000, 200, 0, 1)} style={{ stroke: COLORS[i], strokeWidth: 2 }} />;
          })}
        </svg>
      </div>
      <span className="mono muted" style={{ fontSize: 10.5 }}>each line scaled to its own range · up to {MAX} lines</span>

      {menu && (
        <div className="menu" role="dialog" aria-label="Choose data for the trend">
          <div className="row" style={{ justifyContent: "space-between", padding: "10px 14px", borderBottom: "1px solid var(--rule)" }}>
            <div><strong style={{ fontSize: 15 }}>Choose data for the trend</strong> <span className="mono muted" style={{ fontSize: 12 }}>· {selected.length} of {MAX} selected</span></div>
            <div className="row">
              <button type="button" className="btn" onClick={() => setSelected([])}>Clear</button>
              <button type="button" className="btn primary" onClick={() => setMenu(false)}>Done</button>
            </div>
          </div>
          <div style={{ flex: "1 1 0", minHeight: 0, overflowY: "auto", display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 2fr)", padding: "4px 8px 10px" }}>
            <div style={{ paddingRight: 12, borderRight: "1px solid var(--rule)" }}>
              <p className="eyebrow" style={{ padding: "10px 8px 0", color: "var(--accent)" }}>Recorded data</p>
              {groups(catalogue.filter((d) => d.group === SeriesGroup.RECORDED), (d) => d.subgroup).map(([name, items]) => (
                <div key={name}>
                  <div className="mgroup">{name}</div>
                  {items.map((d) => <Item key={d.seriesId} d={d} on={selected.includes(d.seriesId)} full={selected.length >= MAX} toggle={toggle} />)}
                </div>
              ))}
            </div>
            <div style={{ paddingLeft: 12 }}>
              <p className="eyebrow" style={{ padding: "10px 8px 0", color: "var(--accent)" }}>Program parameters</p>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "0 16px" }}>
                {[TIERS.slice(0, 1), TIERS.slice(1)].map((col, c) => (
                  <div key={c}>
                    {col.map(([tier, n, name]) => (
                      <div key={n}>
                        <div className="mgroup"><span style={{ color: "var(--accent)" }}>{n}</span> · {name}</div>
                        {catalogue.filter((d) => d.group === SeriesGroup.PROGRAM && d.tier === tier).map((d) =>
                          <Item key={d.seriesId} d={d} on={selected.includes(d.seriesId)} full={selected.length >= MAX} toggle={toggle} />)}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function Item({ d, on, full, toggle }: { d: SeriesDescriptor; on: boolean; full: boolean; toggle: (id: string) => void }) {
  return (
    <button type="button" className="mitem" role="checkbox" aria-checked={on} disabled={!d.available || (!on && full)}
      onClick={() => toggle(d.seriesId)}>
      <span className="box" />
      <span style={{ flex: "1 1 0" }}>{d.name}</span>
      <span className="mono muted" style={{ fontSize: 11 }}>{d.available ? d.unit : "no sensor"}</span>
    </button>
  );
}

function groups<T>(items: T[], key: (t: T) => string): [string, T[]][] {
  const out = new Map<string, T[]>();
  for (const it of items) out.set(key(it), [...(out.get(key(it)) ?? []), it]);
  return [...out];
}
