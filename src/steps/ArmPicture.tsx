// Outline drawings of the hand and forearm, palm up, showing where each lead
// goes (DES-0033: themed outlines, not photographs). Mirrored for the left arm.
// The lead colours are the physical clip colours (--lead-*), not UI roles.
import { Arm } from "../gen/antinode/trial/v1/session_pb.js";

export type PictureId = "snap" | "cmap" | "stim" | "jig";

const RED = "var(--lead-red)", BLACK = "var(--lead-black)", GREEN = "var(--lead-green)";

interface Lead { label: string; color: string; x: number; y: number; ly: number }
interface Box { x: number; y: number; w: number; h: number; rx: number; fill: string }
interface Picture {
  title: string; alt: string; vb: string;
  boxes: Box[]; leads: Lead[]; dashes: [number, number, number, number][]; notes: { x: number; y: number; t: string }[];
  legend: { color: string; lead: string; where: string }[];
}

function picture(id: PictureId, left: boolean): Picture {
  const mx = (x: number) => (left ? 400 - x : x);
  const ground: Box = { x: mx(150) - 16, y: 412, w: 32, h: 18, rx: 3, fill: "var(--surface-2)" };
  const nerve: [number, number, number, number] = [mx(150), 400, mx(140), 720];
  switch (id) {
    case "snap": return {
      title: "SNAP electrodes", alt: "Two ring electrodes on the little finger, ground tab on the wrist", vb: "-160 30 720 440",
      boxes: [{ x: mx(129) - 23, y: 128, w: 46, h: 12, rx: 4, fill: "var(--surface-2)" }, { x: mx(129) - 23, y: 186, w: 46, h: 12, rx: 4, fill: "var(--surface-2)" }, ground],
      leads: [{ label: "RED", color: RED, x: 129, y: 134, ly: 120 }, { label: "BLACK", color: BLACK, x: 129, y: 192, ly: 210 }, { label: "GREEN", color: GREEN, x: 150, y: 421, ly: 330 }],
      dashes: [], notes: [],
      legend: [{ color: RED, lead: "Red", where: "top ring, nearer the fingertip" }, { color: BLACK, lead: "Black", where: "bottom ring, nearer the palm" },
        { color: GREEN, lead: "Green", where: "ground tab on the wrist, little-finger side" }],
    };
    case "cmap": return {
      title: "CMAP electrodes", alt: "Two pads on the outer palm, ground tab on the wrist", vb: "-160 30 720 440",
      boxes: [ground],
      leads: [{ label: "RED", color: RED, x: 122, y: 272, ly: 250 }, { label: "BLACK", color: BLACK, x: 126, y: 360, ly: 340 }, { label: "GREEN", color: GREEN, x: 150, y: 421, ly: 420 }],
      dashes: [], notes: [],
      legend: [{ color: RED, lead: "Red", where: "outer palm, nearer the little finger (over abductor digiti minimi)" },
        { color: BLACK, lead: "Black", where: "outer palm, nearer the wrist" }, { color: GREEN, lead: "Green", where: "the same ground tab as the SNAP ground" }],
    };
    case "stim": return {
      title: "Stimulating electrodes", alt: "Two pads over the ulnar nerve above the wrist", vb: "-160 300 720 440",
      boxes: [], dashes: [nerve],
      leads: [{ label: "BLACK −", color: BLACK, x: 148, y: 450, ly: 440 }, { label: "RED +", color: RED, x: 146, y: 540, ly: 560 }],
      notes: [{ x: mx(175), y: 702, t: "ulnar nerve" }, { x: mx(175), y: 500, t: "spacing TBD" }],
      legend: [{ color: BLACK, lead: "Black (−)", where: "cathode, on the marked point" }, { color: RED, lead: "Red (+)", where: "anode, along the nerve towards the elbow" }],
    };
    case "jig": return {
      title: "Ultrasound positioning jig", alt: "Jig over the ulnar nerve on the forearm", vb: "-160 300 720 440",
      boxes: [{ x: mx(144) - 70, y: 590, w: 140, h: 90, rx: 10, fill: "var(--accent-soft)" }, { x: mx(148) - 9, y: 440, w: 18, h: 18, rx: 9, fill: BLACK }, { x: mx(146) - 9, y: 530, w: 18, h: 18, rx: 9, fill: RED }],
      dashes: [nerve], leads: [],
      notes: [{ x: mx(144), y: 645, t: "jig" }, { x: mx(230), y: 712, t: "ulnar nerve" }],
      legend: [{ color: "var(--accent-soft)", lead: "Jig", where: "over the nerve, proximal to the stimulating electrodes; position per protocol (TBD)" }],
    };
  }
}

export function ArmPicture({ id, arm }: { id: PictureId; arm?: Arm }) {
  const left = arm === Arm.LEFT;
  const p = picture(id, left);
  const mx = (x: number) => (left ? 400 - x : x);
  const labX = left ? 540 : -140, anchor = left ? "end" : "start", clipX = left ? 452 : -78;
  return (
    <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 8, minHeight: 0 }}>
      <div className="tilehead">
        <h2 className="eyebrow">{p.title}</h2>
        <span className="mono muted" style={{ fontSize: 11 }}>{arm === undefined ? "arm not chosen" : left ? "left arm" : "right arm"} · palm up</span>
      </div>
      <div style={{ flex: "1 1 0", minHeight: 0 }}>
        <svg viewBox={p.vb} preserveAspectRatio="xMidYMid meet" role="img" aria-label={p.alt} style={{ width: "100%", height: "100%", display: "block" }}>
          <g transform={left ? "translate(400 0) scale(-1 1)" : undefined} style={{ stroke: "var(--ink)", strokeWidth: 3, strokeLinejoin: "round", fill: "var(--bg)" }}>
            <rect x="112" y="110" width="34" height="140" rx="17" />
            <rect x="152" y="62" width="38" height="180" rx="19" />
            <rect x="196" y="46" width="38" height="190" rx="19" />
            <rect x="240" y="72" width="38" height="170" rx="19" />
            <rect x="282" y="210" width="38" height="130" rx="19" transform="rotate(-38 300 330)" />
            <rect x="110" y="220" width="180" height="170" rx="40" />
            <path d="M132 388 L112 720 M268 388 L288 720 M128 398 C170 404 230 404 272 398" style={{ strokeWidth: 2, fill: "none" }} />
          </g>
          {p.dashes.map(([x1, y1, x2, y2], i) => <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} style={{ stroke: "var(--muted)", strokeWidth: 2.5, strokeDasharray: "8 6" }} />)}
          {p.boxes.map((b, i) => <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} rx={b.rx} style={{ fill: b.fill, stroke: "var(--ink)", strokeWidth: 2.5 }} />)}
          {p.leads.map((l) => {
            const ex = mx(l.x);
            const pts = `${ex},${l.y} ${left ? 440 : -40},${l.ly} ${clipX + (left ? 0 : 26)},${l.ly}`;
            return (
              <g key={l.label}>
                <polyline points={pts} style={{ fill: "none", stroke: "var(--ink)", strokeWidth: 6, strokeLinecap: "round", strokeLinejoin: "round" }} />
                <polyline points={pts} style={{ fill: "none", stroke: l.color, strokeWidth: 3.5, strokeLinecap: "round", strokeLinejoin: "round" }} />
                <rect x={clipX} y={l.ly - 7} width="26" height="14" rx="3" style={{ fill: l.color, stroke: "var(--ink)", strokeWidth: 2 }} />
                <circle cx={ex} cy={l.y} r="6" style={{ fill: l.color, stroke: "var(--ink)", strokeWidth: 2 }} />
                <text x={labX} y={l.ly - 14} textAnchor={anchor} style={{ font: "600 22px var(--font-data)", fill: "var(--ink)" }}>{l.label}</text>
              </g>
            );
          })}
          {p.notes.map((n) => <text key={n.t} x={n.x} y={n.y} textAnchor={n.t === "jig" ? "middle" : left ? "end" : "start"}
            style={{ font: "400 19px var(--font-data)", fill: "var(--muted)" }}>{n.t}</text>)}
        </svg>
      </div>
    </section>
  );
}

export function LeadLegend({ id, arm }: { id: PictureId; arm?: Arm }) {
  const p = picture(id, arm === Arm.LEFT);
  return (
    <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 2, flex: "none" }}>
      <h2 className="eyebrow" style={{ paddingBottom: 4 }}>{id === "jig" ? "Where it goes" : "Where each lead goes"}</h2>
      {p.legend.map((g) => (
        <div key={g.lead} className="row" style={{ minHeight: 44, borderTop: "1px solid var(--rule)", gap: 12 }}>
          <span style={{ width: 34, height: 18, borderRadius: 3, background: g.color, border: "2px solid var(--ink)", flex: "none" }} />
          <span style={{ fontSize: 13 }}><strong>{g.lead}</strong> → {g.where}</span>
        </div>
      ))}
    </section>
  );
}
