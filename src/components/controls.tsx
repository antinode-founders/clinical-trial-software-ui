// Touch controls: large targets, no typing. A control whose change the backend
// would refuse is shown as not available; tapping it says why (REQ-0045).
import { createContext, useContext, type ReactNode } from "react";

/** A change a control can make. `blocked`: why the backend would refuse it; `noop`: it changes nothing. */
export type Act = (() => void) & { blocked?: string; noop?: boolean };

/** Where a control says why it is not available. */
export const WhyContext = createContext<(reason: string) => void>(() => undefined);

/** Props for a button that makes a change: refused ones stay tappable, to say why. */
function useActButton(act: (() => void) | Act, allowed = true) {
  const why = useContext(WhyContext);
  const a = act as Act;
  if (!allowed || a.noop) return { disabled: true, onClick: act };
  if (a.blocked) return { "aria-disabled": true, className: "blocked", onClick: () => why(a.blocked!) };
  return { onClick: act };
}

export function Stepper(props: {
  label: string;
  value: string;
  unit?: string;
  onDec: (() => void) | Act;
  onInc: (() => void) | Act;
  canDec?: boolean;
  canInc?: boolean;
  slider?: { min: number; max: number; step: number; value: number; onChange: (v: number) => void };
  className?: string;
}) {
  const { label, value, unit, onDec, onInc, canDec = true, canInc = true, slider, className } = props;
  const dec = useActButton(onDec, canDec), inc = useActButton(onInc, canInc);
  return (
    <div className={`stepctl${className ? ` ${className}` : ""}`} style={{ minWidth: 0 }}>
      <div className="clabel"><span>{label}</span></div>
      <div className="stepper">
        <button type="button" aria-label={`Decrease ${label}`} {...dec}>−</button>
        <output aria-live="polite">{value}{unit ? <small>{unit}</small> : null}</output>
        <button type="button" aria-label={`Increase ${label}`} {...inc}>+</button>
      </div>
      {slider && (
        <input className="range" type="range" aria-label={label} min={slider.min} max={slider.max} step={slider.step}
          value={slider.value} onChange={(e) => slider.onChange(Number(e.target.value))} />
      )}
    </div>
  );
}

export interface Option<T> {
  value: T;
  label: ReactNode;
  sub?: string;
  icon?: ReactNode;
}

export function Segmented<T>(props: {
  label: string;
  options: Option<T>[];
  value: T;
  /** A plain choice (not a program setting) ... */
  onChange?: (v: T) => void;
  /** ... or the change each option would make to the program, checked by the backend. */
  pick?: (v: T) => Act;
  columns?: number;
  className?: string;
}) {
  const { label, options, value, onChange, pick, columns = options.length, className } = props;
  const why = useContext(WhyContext);
  return (
    <div className={`${className ?? ""}${columns > 3 ? " full" : ""}`} style={{ minWidth: 0 }}>
      <div className="clabel"><span>{label}</span></div>
      <div className="seg" role="radiogroup" aria-label={label}
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {options.map((o, i) => {
          const a = pick && o.value !== value ? pick(o.value) : undefined;
          const blocked = a?.blocked;
          return (
          <button key={i} type="button" role="radio" aria-checked={o.value === value}
            className={blocked ? "chip blocked" : "chip"} aria-disabled={blocked ? true : undefined}
            onClick={() => (blocked ? why(blocked) : a ? a() : o.value !== value && onChange?.(o.value))}>
            {o.icon}
            <span>{o.label}</span>
            {o.sub && <span className="sub">{o.sub}</span>}
          </button>
          );
        })}
      </div>
    </div>
  );
}

export function Toggle(props: { on: boolean; onChange?: (on: boolean) => void; pick?: (on: boolean) => Act; children: ReactNode; className?: string }) {
  const why = useContext(WhyContext);
  const a = props.pick?.(!props.on);
  return (
    <button type="button" className={`toggle${a?.blocked ? " blocked" : ""}${props.className ? ` ${props.className}` : ""}`} aria-pressed={props.on}
      aria-disabled={a?.blocked ? true : undefined}
      onClick={() => (a?.blocked ? why(a.blocked) : a ? a() : props.onChange?.(!props.on))}>
      <span className="sw" />
      <span>{props.children}</span>
    </button>
  );
}

export function Tabs<T extends string>(props: {
  label: string;
  tabs: { id: T; name: string; n?: string }[];
  value: T;
  onChange: (id: T) => void;
  variant?: "tabs" | "subtabs";
}) {
  const sub = props.variant === "subtabs";
  return (
    <div className={sub ? "subtabs" : "tabbar"} role="tablist" aria-label={props.label}>
      {props.tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={t.id === props.value}
          className={sub ? "subtab" : "tab"} onClick={() => props.onChange(t.id)}>
          {t.n && <span className="n">{t.n}</span>}
          {t.name}
        </button>
      ))}
    </div>
  );
}

/** A small drawing of a pulse or envelope shape for a shape button. */
export function ShapeIcon({ d, color }: { d: string; color: string }) {
  return (
    <svg width="48" height="24" viewBox="0 0 48 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ color }}>
      <path d={d} />
    </svg>
  );
}

export const SHAPES = {
  rectangular: "M4 12H10V3H38V12H44M10 12V21H38V12",
  tukey: "M4 12H10C12 3 13 3 16 3H32C35 3 36 3 38 12H44M10 12C12 21 13 21 16 21H32C35 21 36 21 38 12",
  hann: "M4 12H10Q24 -8 38 12H44M10 12Q24 32 38 12",
  monophasic: "M4 12H18V21H30V12H44",
  biphasic: "M4 12H14V21H24V3H34V12H44",
  asymmetric: "M4 12H12V22H18V9H40V12H44",
  cathodicFirst: "M4 12H14V21H24V3H34V12H44",
  anodicFirst: "M4 12H14V3H24V21H34V12H44",
} as const;

export function Icon({ d, size = 24, color }: { d: string; size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ color, flex: "none" }}>
      <path d={d} />
    </svg>
  );
}

export const ICONS = {
  energy: "M13 2 4 14h7l-1 8 9-12h-7l1-8z",
  temperature: "M14 14.8V4a2 2 0 1 0-4 0v10.8a4 4 0 1 0 4 0z",
  integrity: "M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3zM12 8v5M12 16h.01",
  notes: "M6 3h12v18H6zM9 8h6M9 12h6M9 16h4",
  recording: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  close: "M6 6l12 12M18 6 6 18",
  lock: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4",
  chevron: "m6 9 6 6 6-6",
} as const;
