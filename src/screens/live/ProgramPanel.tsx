// The program in four tiers. Every change is checked by the backend as it is
// made; nothing reaches the rig until it is applied, and a program that would
// break a limit is refused whole.
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { useEffect, useMemo, useRef, useState } from "react";

import { api } from "../../api/client.js";
import { useRig } from "../../api/rig.js";
import type { LimitViolation } from "../../gen/antinode/trial/v1/common_pb.js";
import {
  AmplitudeMethod, ArtefactBlankingSchema, ArtefactTemplateSubtractionSchema, Baseline, BandPassFilterSchema,
  BiphasicAsymmetricPulseSchema, BiphasicSymmetricPulseSchema, ElectricalOutput, HannEnvelopeSchema, LatencyMethod,
  MonophasicPulseSchema, NoArtefactRemovalSchema, NoFilterSchema, NotchFilterSchema, Polarity,
  RectangularEnvelopeSchema, TukeyEnvelopeSchema, UltrasoundOutput, type ExposureMetrics, type Program,
} from "../../gen/antinode/trial/v1/program_pb.js";
import { Icon, ICONS, Segmented, ShapeIcon, SHAPES, Stepper, Tabs, Toggle } from "../../components/controls.js";
import { changedTiers, copy, edited, fittedTransducer, fmt, same, stepList, stepRange } from "../../model/program.js";
import { waveform } from "../../model/waveform.js";

type Tier = "stim" | "meas" | "proc" | "ranges";
const TIERS: { id: Tier; n: string; name: string; subs: { id: string; name: string }[] }[] = [
  { id: "stim", n: "1", name: "Stimulation", subs: [{ id: "us", name: "Ultrasound" }, { id: "el", name: "Electrical" }, { id: "tim", name: "Timing" }] },
  { id: "meas", n: "2", name: "Measurement", subs: [{ id: "amp", name: "Amplifier" }, { id: "dig", name: "Digitiser" }] },
  { id: "proc", n: "3", name: "Processing", subs: [{ id: "win", name: "Windows" }, { id: "meas", name: "Measures" }, { id: "filt", name: "Filtering" }] },
  { id: "ranges", n: "4", name: "Limits", subs: [{ id: "ops", name: "Operating ranges" }, { id: "safety", name: "Safety limits" }] },
];
const US = "var(--series-1)";
const ST = "var(--series-2)";

export function ProgramPanel() {
  const rig = useRig();
  const { program: applied, capabilities: caps, session, control } = rig;
  const [draft, setDraft] = useState<Program>();
  const base = useRef<Program>(undefined);
  const [tier, setTier] = useState<Tier>("stim");
  const [sub, setSub] = useState<Record<Tier, string>>({ stim: "us", meas: "amp", proc: "win", ranges: "ops" });
  const [channel, setChannel] = useState(0);
  const [check, setCheck] = useState<{ violations: LimitViolation[]; exposure?: ExposureMetrics; error?: string }>({ violations: [] });
  const [live, setLive] = useState(false);
  const [message, setMessage] = useState("");

  // Follow the applied program unless the operator is part-way through a change.
  useEffect(() => {
    if (!applied) return;
    if (!draft || !base.current || same(draft, base.current)) setDraft(copy(applied));
    base.current = applied;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied]);

  const pending = useMemo(() => (draft && applied ? changedTiers(applied, draft) : []), [draft, applied]);

  // Ask the backend about every draft: violations, exposure, or why it is invalid.
  useEffect(() => {
    if (!draft) return;
    const t = setTimeout(async () => {
      try {
        const r = await api.program.validateProgram({ sessionId: session?.sessionId ?? "", program: draft });
        setCheck({ violations: r.violations, exposure: r.exposure });
      } catch (e) {
        setCheck({ violations: [], error: ConnectError.from(e).rawMessage });
      }
    }, 120);
    return () => clearTimeout(t);
  }, [draft, session?.sessionId]);

  const apply = async () => {
    if (!draft || !applied || !session) return;
    setMessage("");
    try {
      const r = await api.program.applyProgram({ sessionId: session.sessionId, program: draft, baseRevision: applied.revision });
      if (r.result.case === "applied") {
        rig.setApplied(r.result.value.program!, r.result.value.exposure);
        setDraft(copy(r.result.value.program!));
      } else if (r.result.case === "refused") {
        setCheck({ violations: r.result.value.violations, exposure: check.exposure });
      }
    } catch (e) {
      const err = ConnectError.from(e);
      if (err.code === Code.Aborted) {
        setMessage("The program changed elsewhere. Showing the latest; your edits are kept.");
        await rig.refreshProgram();
      } else {
        setMessage(err.rawMessage);
      }
    }
  };

  const valid = !check.error && check.violations.length === 0;
  useEffect(() => {
    if (!live || !valid || pending.length === 0 || !control.held) return;
    const t = setTimeout(() => void apply(), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, valid, pending.length, draft, control.held]);

  if (!draft || !caps) return <section className="panel" style={{ flex: "0 0 440px" }}>Loading program…</section>;

  const set = (edit: (d: Program) => void) => setDraft(edited(draft, edit));
  const fitted = fittedTransducer(caps, session);
  const us = draft.stimulation!.ultrasound!;
  const el = draft.stimulation!.electrical!;
  const tim = draft.stimulation!.timing!;
  const ranges = draft.ranges!;
  const wave = waveform(draft);

  return (
    <section className="panel" aria-labelledby="h-prog" style={{ flex: "0 0 440px", display: "flex", flexDirection: "column", gap: 8 }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
        <h2 id="h-prog">Program</h2>
        <span className="mono" style={{ fontSize: 11.5, color: pending.length ? "var(--accent)" : "var(--muted)" }}>
          {pending.length ? `preview · ${pending.join(", ")} not applied` : `revision ${applied?.revision ?? ""} running`}
          {check.exposure && ` · I_SPTA ${fmt.num(check.exposure.isptaWaterMwPerCm2, 0)} · MI ${fmt.num(check.exposure.mechanicalIndex)}`}
        </span>
      </div>

      <WaveformPreview wave={wave} />

      <Tabs label="Program tiers" tabs={TIERS} value={tier} onChange={setTier} />
      <Tabs label={TIERS.find((t) => t.id === tier)!.name} variant="subtabs"
        tabs={TIERS.find((t) => t.id === tier)!.subs} value={sub[tier]} onChange={(s) => setSub({ ...sub, [tier]: s })} />

      <div style={{ flex: "1 1 0", minHeight: 0, overflowY: "auto", padding: "4px 2px 0" }}>
        <div className="controls">
          {tier === "stim" && sub.stim === "us" && <>
            <Segmented label="Output" value={us.output} onChange={(v) => set((d) => { d.stimulation!.ultrasound!.output = v; })}
              options={[{ value: UltrasoundOutput.ON, label: "On" }, { value: UltrasoundOutput.SHAM, label: "Sham", sub: "blinded control" }]} />
            {/* The carrier is the fitted transducer's, chosen at set-up; it is shown, not chosen, here. */}
            <Segmented label="Frequency" value={us.frequencyHz} onChange={() => undefined}
              options={[{ value: us.frequencyHz, label: fmt.mhz(us.frequencyHz), sub: `MHz${fitted ? ` · ${fitted.model}` : ""}` }]} />
            <Stepper className="span2" label="Amplitude" value={fmt.percent(us.amplitudePermille)} unit="% drive"
              onDec={() => set((d) => { d.stimulation!.ultrasound!.amplitudePermille = stepRange(caps.ultrasoundAmplitudePermille, us.amplitudePermille, -1, undefined, ranges.ultrasoundAmplitudeStepPermille); })}
              onInc={() => set((d) => { d.stimulation!.ultrasound!.amplitudePermille = stepRange(caps.ultrasoundAmplitudePermille, us.amplitudePermille, 1, ranges.maxUltrasoundAmplitudePermille, ranges.ultrasoundAmplitudeStepPermille); })}
              canInc={us.amplitudePermille < ranges.maxUltrasoundAmplitudePermille}
              slider={{ min: 0, max: ranges.maxUltrasoundAmplitudePermille, step: Number(caps.ultrasoundAmplitudePermille?.step ?? 10), value: us.amplitudePermille,
                onChange: (v) => set((d) => { d.stimulation!.ultrasound!.amplitudePermille = v; }) }} />
            <Stepper label="Pulse duration" value={fmt.ms(us.pulseDurationUs)} unit="ms"
              onDec={() => set((d) => { d.stimulation!.ultrasound!.pulseDurationUs = stepRange(caps.ultrasoundPulseDurationUs, us.pulseDurationUs, -1); })}
              onInc={() => set((d) => { d.stimulation!.ultrasound!.pulseDurationUs = stepRange(caps.ultrasoundPulseDurationUs, us.pulseDurationUs, 1); })} />
            {us.envelope.case === "tukey" && (() => {
              const ramp = us.envelope.value.rampPermille;
              const setRamp = (r: number) => set((d) => { d.stimulation!.ultrasound!.envelope = { case: "tukey", value: create(TukeyEnvelopeSchema, { rampPermille: r }) }; });
              return <Stepper label="Ramp, each end" value={fmt.percent(ramp)} unit="%"
                onDec={() => setRamp(Math.max(10, ramp - 10))} onInc={() => setRamp(Math.min(500, ramp + 10))} />;
            })()}
            {us.envelope.case !== "tukey" && <div />}
            <Segmented className="span2" label="Pulse shape" value={us.envelope.case}
              onChange={(v) => set((d) => {
                d.stimulation!.ultrasound!.envelope =
                  v === "tukey" ? { case: "tukey", value: create(TukeyEnvelopeSchema, { rampPermille: 100 }) }
                  : v === "hann" ? { case: "hann", value: create(HannEnvelopeSchema) }
                  : { case: "rectangular", value: create(RectangularEnvelopeSchema) };
              })}
              options={[
                { value: "rectangular", label: "Rectangular", icon: <ShapeIcon d={SHAPES.rectangular} color={US} /> },
                { value: "tukey", label: "Tapered", icon: <ShapeIcon d={SHAPES.tukey} color={US} /> },
                { value: "hann", label: "Hann", icon: <ShapeIcon d={SHAPES.hann} color={US} /> },
              ]} />
          </>}

          {tier === "stim" && sub.stim === "el" && <>
            <Segmented label="Output" value={el.output} onChange={(v) => set((d) => { d.stimulation!.electrical!.output = v; })}
              options={[{ value: ElectricalOutput.ON, label: "On" }, { value: ElectricalOutput.OFF, label: "Off" }]} />
            <Stepper label="Pulse width" value={String(el.pulseWidthUs)} unit="µs"
              onDec={() => set((d) => { d.stimulation!.electrical!.pulseWidthUs = stepRange(caps.stimulusPulseWidthUs, el.pulseWidthUs, -1); })}
              onInc={() => set((d) => { d.stimulation!.electrical!.pulseWidthUs = stepRange(caps.stimulusPulseWidthUs, el.pulseWidthUs, 1); })} />
            <Stepper className="span2" label="Amplitude" value={fmt.mA(el.amplitudeUa)} unit="mA"
              onDec={() => set((d) => { d.stimulation!.electrical!.amplitudeUa = stepRange(caps.stimulusAmplitudeUa, el.amplitudeUa, -1, undefined, ranges.stimulusCurrentStepUa); })}
              onInc={() => set((d) => { d.stimulation!.electrical!.amplitudeUa = stepRange(caps.stimulusAmplitudeUa, el.amplitudeUa, 1, ranges.maxStimulusCurrentUa, ranges.stimulusCurrentStepUa); })}
              canInc={el.amplitudeUa < ranges.maxStimulusCurrentUa} />
            <Segmented className="span2" label="Pulse shape" value={el.shape.case}
              onChange={(v) => set((d) => {
                // The gap carries over between the two biphasic shapes.
                const gap = el.shape.case === "biphasicSymmetric" || el.shape.case === "biphasicAsymmetric" ? el.shape.value.interphaseGapUs : 0;
                const ratio = el.shape.case === "biphasicAsymmetric" ? el.shape.value.widthRatio : 4;
                d.stimulation!.electrical!.shape =
                  v === "monophasic" ? { case: "monophasic", value: create(MonophasicPulseSchema) }
                  : v === "biphasicAsymmetric" ? { case: "biphasicAsymmetric", value: create(BiphasicAsymmetricPulseSchema, { widthRatio: ratio, interphaseGapUs: gap }) }
                  : { case: "biphasicSymmetric", value: create(BiphasicSymmetricPulseSchema, { interphaseGapUs: gap }) };
              })}
              // Only the shapes the backend offers: charge-balanced ones (REQ-0035).
              options={[
                { value: "monophasic", field: "monophasic", label: "Monophasic", icon: <ShapeIcon d={SHAPES.monophasic} color={ST} /> },
                { value: "biphasicSymmetric", field: "biphasic_symmetric", label: "Biphasic", icon: <ShapeIcon d={SHAPES.biphasic} color={ST} /> },
                { value: "biphasicAsymmetric", field: "biphasic_asymmetric", label: "Asymmetric",
                  sub: `1 : ${el.shape.case === "biphasicAsymmetric" ? el.shape.value.widthRatio : 4}`,
                  icon: <ShapeIcon d={SHAPES.asymmetric} color={ST} /> },
              ].filter((o) => caps.stimulusShapes.includes(o.field)).map(({ field: _, ...o }) => o)} />
            {(el.shape.case === "biphasicSymmetric" || el.shape.case === "biphasicAsymmetric") && (() => {
              const shape = el.shape;
              const gap = shape.value.interphaseGapUs;
              const setGap = (by: -1 | 1) => set((d) => {
                const s = d.stimulation!.electrical!.shape;
                if (s.case === "biphasicSymmetric" || s.case === "biphasicAsymmetric") s.value.interphaseGapUs = stepRange(caps.stimulusInterphaseGapUs, gap, by);
              });
              return <>
                <Stepper label="Interphase gap" value={String(gap)} unit="µs" onDec={() => setGap(-1)} onInc={() => setGap(1)}
                  canDec={gap > Number(caps.stimulusInterphaseGapUs?.min ?? 0)} canInc={gap < Number(caps.stimulusInterphaseGapUs?.max ?? 0)} />
                {shape.case === "biphasicAsymmetric" ? (() => {
                  const ratio = shape.value.widthRatio;
                  const setRatio = (by: -1 | 1) => set((d) => {
                    const s = d.stimulation!.electrical!.shape;
                    if (s.case === "biphasicAsymmetric") s.value.widthRatio = stepRange(caps.stimulusWidthRatio, ratio, by);
                  });
                  return <Stepper label="Width ratio" value={`1 : ${ratio}`}
                    onDec={() => setRatio(-1)} onInc={() => setRatio(1)}
                    canDec={ratio > Number(caps.stimulusWidthRatio?.min ?? 0)} canInc={ratio < Number(caps.stimulusWidthRatio?.max ?? 0)} />;
                })() : <div />}
              </>;
            })()}
            <Segmented className="span2" label="Polarity" value={el.polarity} onChange={(v) => set((d) => { d.stimulation!.electrical!.polarity = v; })}
              options={[
                { value: Polarity.CATHODIC_FIRST, label: "Cathodic first", icon: <ShapeIcon d={SHAPES.cathodicFirst} color={ST} /> },
                { value: Polarity.ANODIC_FIRST, label: "Anodic first", icon: <ShapeIcon d={SHAPES.anodicFirst} color={ST} /> },
              ]} />
          </>}

          {tier === "stim" && sub.stim === "tim" && <>
            <Stepper className="span2" label="Repetition rate" value={fmt.hzFromPeriod(tim.repetitionPeriodUs)} unit="Hz"
              onDec={() => set((d) => { d.stimulation!.timing!.repetitionPeriodUs = stepList(periods(caps.repetitionPeriodsUs), tim.repetitionPeriodUs, -1); })}
              onInc={() => set((d) => { d.stimulation!.timing!.repetitionPeriodUs = stepList(periods(caps.repetitionPeriodsUs).filter((p) => p >= ranges.minRepetitionPeriodUs), tim.repetitionPeriodUs, 1); })} />
            <Stepper className="span2" label="US → stimulus offset" value={fmt.ms(tim.ultrasoundToStimulusOffsetUs)} unit="ms"
              onDec={() => set((d) => { d.stimulation!.timing!.ultrasoundToStimulusOffsetUs = stepRange(caps.ultrasoundToStimulusOffsetUs, tim.ultrasoundToStimulusOffsetUs, -1); })}
              onInc={() => set((d) => { d.stimulation!.timing!.ultrasoundToStimulusOffsetUs = stepRange(caps.ultrasoundToStimulusOffsetUs, tim.ultrasoundToStimulusOffsetUs, 1); })} />
            <p className="span2 muted" style={{ margin: 0, fontSize: 12 }}>From the start of the ultrasound burst to the start of the stimulus. Negative puts the stimulus first.</p>
          </>}

          {tier === "meas" && <MeasurementControls draft={draft} set={set} channel={channel} setChannel={setChannel} view={sub.meas} />}
          {tier === "proc" && <ProcessingControls draft={draft} set={set} channel={channel} setChannel={setChannel} view={sub.proc} />}

          {tier === "ranges" && sub.ranges === "ops" && <>
            <Stepper className="span2" label="Max ultrasound amplitude" value={fmt.percent(ranges.maxUltrasoundAmplitudePermille)} unit="% drive"
              onDec={() => set((d) => { d.ranges!.maxUltrasoundAmplitudePermille = Math.max(0, ranges.maxUltrasoundAmplitudePermille - 50); })}
              onInc={() => set((d) => { d.ranges!.maxUltrasoundAmplitudePermille = Math.min(Number(caps.ultrasoundAmplitudePermille?.max ?? 1000), ranges.maxUltrasoundAmplitudePermille + 50); })} />
            <Stepper label="Ultrasound step" value={fmt.percent(ranges.ultrasoundAmplitudeStepPermille)} unit="% drive"
              onDec={() => set((d) => { d.ranges!.ultrasoundAmplitudeStepPermille = stepRange(caps.ultrasoundAmplitudeStepPermille, ranges.ultrasoundAmplitudeStepPermille, -1); })}
              onInc={() => set((d) => { d.ranges!.ultrasoundAmplitudeStepPermille = stepRange(caps.ultrasoundAmplitudeStepPermille, ranges.ultrasoundAmplitudeStepPermille, 1); })} />
            <RampToggle on={ranges.rampUltrasoundAmplitude} onChange={(on) => set((d) => { d.ranges!.rampUltrasoundAmplitude = on; })}
              each={`${fmt.percent(Number(caps.ultrasoundAmplitudePermille?.step ?? 10))} % per trial`} />
            <Stepper className="span2" label="Max stimulus current" value={fmt.mA(ranges.maxStimulusCurrentUa)} unit="mA"
              onDec={() => set((d) => { d.ranges!.maxStimulusCurrentUa = Math.max(500, ranges.maxStimulusCurrentUa - 500); })}
              onInc={() => set((d) => { d.ranges!.maxStimulusCurrentUa = Math.min(Number(caps.stimulusAmplitudeUa?.max ?? 10000), ranges.maxStimulusCurrentUa + 500); })} />
            <Stepper label="Stimulus current step" value={fmt.mA(ranges.stimulusCurrentStepUa)} unit="mA"
              onDec={() => set((d) => { d.ranges!.stimulusCurrentStepUa = stepRange(caps.stimulusCurrentStepUa, ranges.stimulusCurrentStepUa, -1); })}
              onInc={() => set((d) => { d.ranges!.stimulusCurrentStepUa = stepRange(caps.stimulusCurrentStepUa, ranges.stimulusCurrentStepUa, 1); })} />
            <RampToggle on={ranges.rampStimulusCurrent} onChange={(on) => set((d) => { d.ranges!.rampStimulusCurrent = on; })}
              each={ranges.stimulusRampUaPerS ? `${fmt.mA(ranges.stimulusRampUaPerS)} mA/s` : `${fmt.mA(Number(caps.stimulusAmplitudeUa?.step ?? 100))} mA per trial`} />
            {ranges.rampStimulusCurrent && caps.stimulusRampUaPerS && (
              <Stepper className="span2" label="Stimulus ramp rate" value={ranges.stimulusRampUaPerS ? fmt.mA(ranges.stimulusRampUaPerS) : "—"} unit="mA/s"
                onDec={() => set((d) => { d.ranges!.stimulusRampUaPerS = stepRange(caps.stimulusRampUaPerS, ranges.stimulusRampUaPerS || Number(caps.stimulusRampUaPerS!.min), -1); })}
                onInc={() => set((d) => { d.ranges!.stimulusRampUaPerS = stepRange(caps.stimulusRampUaPerS, ranges.stimulusRampUaPerS || Number(caps.stimulusRampUaPerS!.min), 1); })}
                canDec={ranges.stimulusRampUaPerS > caps.stimulusRampUaPerS.min} canInc={ranges.stimulusRampUaPerS < caps.stimulusRampUaPerS.max} />
            )}
            <Stepper className="span2" label="Max repetition rate" value={fmt.hzFromPeriod(ranges.minRepetitionPeriodUs)} unit="Hz"
              onDec={() => set((d) => { d.ranges!.minRepetitionPeriodUs = stepList(periods(caps.repetitionPeriodsUs), ranges.minRepetitionPeriodUs, -1); })}
              onInc={() => set((d) => { d.ranges!.minRepetitionPeriodUs = stepList(periods(caps.repetitionPeriodsUs), ranges.minRepetitionPeriodUs, 1); })} />
            <p className="span2 muted" style={{ margin: 0, fontSize: 12 }}>Operating ranges narrow what the controls allow this session. They never go past the safety limits.
              A step is how far one press of + or − moves the amplitude. With ramping on, a change reaches the new amplitude a little each trial: the stimulus current at its ramp rate.</p>
          </>}
          {tier === "ranges" && sub.ranges === "safety" && <SafetyLimitsList />}
        </div>
      </div>

      {check.error && <div className="notice bad" role="status"><strong style={{ color: "var(--alarm)" }}>Not valid:</strong> {check.error}</div>}
      {check.violations.length > 0 && (
        <div className="notice bad" role="status">
          <strong style={{ color: "var(--alarm)" }}>Would be refused — not sent.</strong>
          {check.violations.map((v) => (
            <div key={v.limitId} className="mono" style={{ fontSize: 12 }}>
              {v.description} {fmt.num(v.value, v.value < 10 ? 2 : 0)} / {fmt.num(v.limit, v.limit < 10 ? 2 : 0)} {v.unit}{v.requirement && ` · ${v.requirement}`}
            </div>
          ))}
        </div>
      )}
      {message && <div className="notice warn" role="status">{message}</div>}
      <div className="row" style={{ borderTop: "1px solid var(--rule)", paddingTop: 10 }}>
        <Toggle on={live} onChange={setLive}>Live<br /><span className="muted" style={{ fontSize: 11 }}>apply as I adjust</span></Toggle>
        <div className="spacer" />
        <button type="button" className="btn" disabled={!pending.length} onClick={() => applied && setDraft(copy(applied))}>Revert</button>
        <button type="button" className="btn primary" style={{ minWidth: 128 }} disabled={!pending.length || !valid || !control.held || !session}
          onClick={() => void apply()}>{control.held ? "Apply" : "Not in control"}</button>
      </div>
    </section>
  );
}

/** Ramping between steps, beside its step size. */
function RampToggle({ on, onChange, each }: { on: boolean; onChange: (on: boolean) => void; each: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div className="clabel"><span>Ramp between steps</span></div>
      <Toggle on={on} onChange={onChange}>{on ? "On" : "Off"}<br /><span className="muted" style={{ fontSize: 11 }}>{on ? each : "changes at once"}</span></Toggle>
    </div>
  );
}

const periods = (list: number[]) => [...list].sort((a, b) => b - a); // slowest first

function WaveformPreview({ wave }: { wave: ReturnType<typeof waveform> }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "30px minmax(0, 1fr)", gap: "3px 8px", alignItems: "center" }}>
      <span className="mono" style={{ fontSize: 10.5, color: US }}>US</span>
      <svg viewBox="0 0 1000 60" preserveAspectRatio="none" className="chart" style={{ height: 30 }} role="img" aria-label="Ultrasound burst preview">
        <line className="grid-line" x1="0" y1="30" x2="1000" y2="30" />
        <line x1={wave.stimulusX} y1="0" x2={wave.stimulusX} y2="60" style={{ stroke: "var(--muted)", strokeDasharray: "4 4", vectorEffect: "non-scaling-stroke" }} />
        <polyline className="trace" points={wave.carrier} style={{ stroke: US, strokeWidth: 1, opacity: 0.5 }} />
        <polyline className="trace" points={wave.envelopeTop} style={{ stroke: US }} />
        <polyline className="trace" points={wave.envelopeBottom} style={{ stroke: US }} />
      </svg>
      <span className="mono" style={{ fontSize: 10.5, color: ST }}>Stim</span>
      <svg viewBox="0 0 1000 60" preserveAspectRatio="none" className="chart" style={{ height: 30 }} role="img" aria-label="Stimulus pulse preview">
        <line className="grid-line" x1="0" y1="30" x2="1000" y2="30" />
        <line x1={wave.stimulusX} y1="0" x2={wave.stimulusX} y2="60" style={{ stroke: "var(--muted)", strokeDasharray: "4 4", vectorEffect: "non-scaling-stroke" }} />
        <polyline className="trace" points={wave.stimulus} style={{ stroke: ST, strokeWidth: 2 }} />
      </svg>
      <span />
      <div className="mono muted" style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5 }}>
        {wave.ticksMs.map((t, i) => <span key={i}>{t.toFixed(1)}{i === 5 ? " ms" : ""}</span>)}
      </div>
    </div>
  );
}

interface TierProps {
  draft: Program;
  set: (edit: (d: Program) => void) => void;
  channel: number;
  setChannel: (i: number) => void;
  view: string;
}

function ChannelPicker({ draft, channel, setChannel }: Pick<TierProps, "draft" | "channel" | "setChannel">) {
  return <Segmented className="span2" label="Channel" value={channel} onChange={setChannel}
    options={(draft.measurement?.channels ?? []).map((c, i) => {
      const [a, b, s] = c.label.split(" · ");
      return { value: i, label: `${a} · ${b ?? ""}`, sub: s };
    })} />;
}

function MeasurementControls({ draft, set, channel, setChannel, view }: TierProps) {
  const { capabilities: caps } = useRig();
  if (!caps) return null;
  const ch = draft.measurement!.channels[channel];
  const dig = draft.measurement!.digitiser!;
  if (view === "amp") return <>
    <ChannelPicker draft={draft} channel={channel} setChannel={setChannel} />
    <Stepper label="Gain" value={`×${ch.gain.toLocaleString("en-AU")}`}
      onDec={() => set((d) => { d.measurement!.channels[channel].gain = stepList(caps.amplifierGains, ch.gain, -1); })}
      onInc={() => set((d) => { d.measurement!.channels[channel].gain = stepList(caps.amplifierGains, ch.gain, 1); })} />
    <Segmented label="Mains eliminator" value={ch.mainsEliminator} onChange={(v) => set((d) => { d.measurement!.channels[channel].mainsEliminator = v; })}
      options={[{ value: false, label: "Off" }, { value: true, label: "On" }]} />
    <Segmented className="span2" label="High-pass" columns={4} value={ch.highPassMillihertz}
      onChange={(v) => set((d) => { d.measurement!.channels[channel].highPassMillihertz = v; })}
      options={caps.highPassMillihertz.map((m) => ({ value: m, label: fmt.hzFromMilli(m), sub: m ? "Hz" : undefined }))} />
    <Segmented className="span2" label="Low-pass" columns={4} value={ch.lowPassHz}
      onChange={(v) => set((d) => { d.measurement!.channels[channel].lowPassHz = v; })}
      options={caps.lowPassHz.map((hz) => ({ value: hz, label: fmt.khz(hz), sub: "kHz" }))} />
  </>;
  return <>
    <Segmented className="span2" label="Sample rate" columns={4} value={dig.sampleRateHz}
      onChange={(v) => set((d) => { d.measurement!.digitiser!.sampleRateHz = v; })}
      options={caps.sampleRatesHz.map((hz) => ({ value: hz, label: String(hz / 1000), sub: "kS/s" }))} />
    <Segmented className="span2" label="Input range" columns={4} value={dig.inputRangeMv}
      onChange={(v) => set((d) => { d.measurement!.digitiser!.inputRangeMv = v; })}
      options={caps.inputRangesMv.map((mv) => ({ value: mv, label: `±${mv / 1000}`, sub: "V" }))} />
    <Stepper label="Before stimulus" value={fmt.ms(dig.preStimulusUs)} unit="ms"
      onDec={() => set((d) => { d.measurement!.digitiser!.preStimulusUs = Math.max(0, dig.preStimulusUs - 1000); })}
      onInc={() => set((d) => { d.measurement!.digitiser!.preStimulusUs = Math.min(20_000, dig.preStimulusUs + 1000); })} />
    <Stepper label="After stimulus" value={fmt.ms(dig.postStimulusUs)} unit="ms"
      onDec={() => set((d) => { d.measurement!.digitiser!.postStimulusUs = Math.max(5_000, dig.postStimulusUs - 5000); })}
      onInc={() => set((d) => { d.measurement!.digitiser!.postStimulusUs = Math.min(100_000, dig.postStimulusUs + 5000); })} />
  </>;
}

function ProcessingControls({ draft, set, channel, setChannel, view }: TierProps) {
  const proc = draft.processing!;
  const ch = proc.channels[channel];
  if (view === "win") return <>
    <ChannelPicker draft={draft} channel={channel} setChannel={setChannel} />
    <Stepper label="Window start" value={fmt.ms(ch.windowStartUs)} unit="ms" canDec={ch.windowStartUs > 0}
      onDec={() => set((d) => { d.processing!.channels[channel].windowStartUs = Math.max(0, ch.windowStartUs - 100); })}
      onInc={() => set((d) => { d.processing!.channels[channel].windowStartUs = Math.min(ch.windowEndUs - 100, ch.windowStartUs + 100); })} />
    <Stepper label="Window end" value={fmt.ms(ch.windowEndUs)} unit="ms"
      onDec={() => set((d) => { d.processing!.channels[channel].windowEndUs = Math.max(ch.windowStartUs + 100, ch.windowEndUs - 100); })}
      onInc={() => set((d) => { d.processing!.channels[channel].windowEndUs = ch.windowEndUs + 100; })} />
    <Segmented className="span2" label="Baseline" value={ch.baseline} onChange={(v) => set((d) => { d.processing!.channels[channel].baseline = v; })}
      options={[{ value: Baseline.PRE_STIMULUS, label: "Pre-stimulus" }, { value: Baseline.NONE, label: "None" }]} />
    <p className="span2 muted" style={{ margin: 0, fontSize: 12 }}>The shaded band on each response plot is its measurement window.</p>
  </>;
  if (view === "meas") return <>
    <ChannelPicker draft={draft} channel={channel} setChannel={setChannel} />
    <Segmented className="span2" label="Amplitude" columns={2} value={ch.amplitudeMethod}
      onChange={(v) => set((d) => { d.processing!.channels[channel].amplitudeMethod = v; })}
      options={[{ value: AmplitudeMethod.PEAK_TO_PEAK, label: "Peak-to-peak" }, { value: AmplitudeMethod.BASELINE_TO_PEAK, label: "Baseline-to-peak" },
        { value: AmplitudeMethod.AREA, label: "Area" }, { value: AmplitudeMethod.RMS, label: "RMS" }]} />
    <Segmented className="span2" label="Latency" value={ch.latencyMethod} onChange={(v) => set((d) => { d.processing!.channels[channel].latencyMethod = v; })}
      options={[{ value: LatencyMethod.ONSET, label: "Onset" }, { value: LatencyMethod.PEAK, label: "Peak" }]} />
    <Segmented className="span2" label="Averaging (all channels)" value={proc.averagingSweeps}
      onChange={(v) => set((d) => { d.processing!.averagingSweeps = v; })}
      options={[1, 2, 4, 8, 16].map((n) => ({ value: n, label: String(n), sub: n === 1 ? "sweep" : "sweeps" }))} />
  </>;
  return <>
    <Segmented className="span2" label="Stimulus artefact" value={proc.artefact.case}
      onChange={(v) => set((d) => {
        d.processing!.artefact =
          v === "blanking" ? { case: "blanking", value: create(ArtefactBlankingSchema, { durationUs: 500 }) }
          : v === "templateSubtraction" ? { case: "templateSubtraction", value: create(ArtefactTemplateSubtractionSchema, { templateSweeps: 20, templateSource: "sham_trials" }) }
          : { case: "noArtefactRemoval", value: create(NoArtefactRemovalSchema) };
      })}
      options={[{ value: "noArtefactRemoval", label: "None" }, { value: "blanking", label: "Blanking" },
        { value: "templateSubtraction", label: "Template", sub: "subtraction" }]} />
    {proc.artefact.case === "blanking" && (() => {
      const dur = proc.artefact.value.durationUs;
      const setDur = (us: number) => set((d) => { d.processing!.artefact = { case: "blanking", value: create(ArtefactBlankingSchema, { durationUs: us }) }; });
      return <Stepper className="span2" label="Blanking" value={fmt.ms(dur)} unit="ms"
        onDec={() => setDur(Math.max(0, dur - 100))} onInc={() => setDur(Math.min(3000, dur + 100))} />;
    })()}
    <Segmented className="span2" label="Digital filter" value={proc.filter.case}
      onChange={(v) => set((d) => {
        d.processing!.filter =
          v === "notch" ? { case: "notch", value: create(NotchFilterSchema, { centreHz: 50, harmonics: 3 }) }
          : v === "bandPass" ? { case: "bandPass", value: create(BandPassFilterSchema, { lowHz: 20, highHz: 2000, order: 4 }) }
          : { case: "noFilter", value: create(NoFilterSchema) };
      })}
      options={[{ value: "noFilter", label: "Off" }, { value: "notch", label: "50 Hz notch" }, { value: "bandPass", label: "Band-pass" }]} />
    <Segmented className="span2" label="Reject clipped sweeps" value={proc.rejectClippedSweeps}
      onChange={(v) => set((d) => { d.processing!.rejectClippedSweeps = v; })}
      options={[{ value: true, label: "Yes" }, { value: false, label: "No" }]} />
  </>;
}

function SafetyLimitsList() {
  const { limits } = useRig();
  if (!limits) return null;
  const c = limits.config;
  return <>
    {limits.limits.map((l) => (
      <div key={l.limitId} className="lock span2">
        <Icon d={ICONS.lock} size={18} color="var(--muted)" />
        <div style={{ flex: "1 1 0", minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>{l.description}</div>
          <div className="mono muted" style={{ fontSize: 11 }}>{l.requirement}</div>
        </div>
        <span className="mono" style={{ fontSize: 13 }}>{l.value === undefined ? "TBD" : `≤ ${l.value} ${l.unit}`}</span>
      </div>
    ))}
    <p className="span2 muted" style={{ margin: 0, fontSize: 12 }}>
      From {c?.name} · {c?.gitHash}, {c?.matchesApproved ? "which matches the approved version" : "which is NOT the approved version"}.
      Change it only through an approved configuration.
    </p>
  </>;
}
