// The program in four tiers. Every change is checked by the backend as it is
// made and applied as soon as it is valid: while trials run it is played from
// the next trial; while they are stopped, from the next start (the instruments
// are set straight away). A program that would break a limit is refused whole
// and not sent; a control whose change would be refused is greyed out.
import { create, toBinary } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { useEffect, useMemo, useRef, useState } from "react";

import { api } from "../api/client.js";
import { useLive } from "../api/live.js";
import { useRig } from "../api/rig.js";
import type { LimitViolation } from "../gen/antinode/trial/v1/common_pb.js";
import {
  type AmplifierFilterShape, AmplitudeMethod, ArtefactBlankingSchema, ArtefactModelSubtractionSchema, ArtefactTemplateSubtractionSchema, Baseline, BandPassFilterSchema,
  BiphasicAsymmetricPulseSchema, BiphasicSymmetricPulseSchema, ElectricalOutput, FilterFamily, HannEnvelopeSchema, LatencyMethod,
  MonophasicPulseSchema, NoArtefactRemovalSchema, NoFilterSchema, NotchFilterSchema, ParkerArtefactModelSchema, Polarity,
  ProgramSchema, RectangularEnvelopeSchema, TriggerMode, TukeyEnvelopeSchema, UltrasoundOutput, type ExposureMetrics, type Program,
} from "../gen/antinode/trial/v1/program_pb.js";
import { Icon, ICONS, Segmented, ShapeIcon, SHAPES, Stepper, Tabs, Toggle, WhyContext, type Act } from "./controls.js";
import { useActivationFrom } from "../model/display.js";
import { changedTiers, copy, edited, fittedTransducer, fmt, same, stepList, stepRange } from "../model/program.js";
import { waveform } from "../model/waveform.js";

type Tier = "stim" | "meas" | "proc" | "ranges";
const TIERS: { id: Tier; n: string; name: string; subs: { id: string; name: string }[] }[] = [
  { id: "stim", n: "1", name: "Stimulation", subs: [{ id: "us", name: "Ultrasound" }, { id: "el", name: "Electrical" }, { id: "tim", name: "Timing" }] },
  { id: "meas", n: "2", name: "Measurement", subs: [{ id: "amp", name: "Amplifier" }, { id: "dig", name: "Digitiser" }] },
  { id: "proc", n: "3", name: "Processing", subs: [{ id: "filt", name: "Filtering" }, { id: "meas", name: "Measures" }] },
  { id: "ranges", n: "4", name: "Limits", subs: [{ id: "ops", name: "Operating ranges" }, { id: "safety", name: "Safety limits" }] },
];
const AVERAGING = [1, 2, 4, 8, 16];
const US = "var(--series-1)";
const ST = "var(--series-2)";

export type { Tier };

/** The program editor. In the settings pane it opens at the tier, view and channel of what was tapped,
 * and shows only the tiers that apply there. */
export function ProgramPanel({ tiers: only, initialTier, initialSub, initialChannel = 0 }: {
  tiers?: Tier[]; initialTier?: Tier; initialSub?: string; initialChannel?: number;
} = {}) {
  const rig = useRig();
  const { program: applied, capabilities: caps, session, control } = rig;
  const [draft, setDraft] = useState<Program>();
  const base = useRef<Program>(undefined);
  const shown = TIERS.filter((t) => !only || only.includes(t.id));
  const first = initialTier ?? shown[0].id;
  const [tier, setTier] = useState<Tier>(first);
  const [sub, setSub] = useState<Record<Tier, string>>(() => ({
    stim: "us", meas: "amp", proc: "meas", ranges: "ops", ...(initialSub ? { [first]: initialSub } : {}),
  }));
  // The channel of the plot tapped: its settings are always that channel's, so there is no channel to choose.
  const channel = initialChannel;
  const [check, setCheck] = useState<{ violations: LimitViolation[]; exposure?: ExposureMetrics; error?: string }>({ violations: [] });
  const [message, setMessage] = useState("");
  const [why, setWhy] = useState("");
  const checks = useProgramChecks(session?.sessionId ?? "", applied);
  useEffect(() => setWhy(""), [draft]);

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

  // Every valid change is applied as it is made (user, 2026-12-15): there is no Apply, Revert or Live switch.
  const valid = !check.error && check.violations.length === 0;
  useEffect(() => {
    if (!valid || pending.length === 0 || !control.held) return;
    const t = setTimeout(() => void apply(), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valid, pending.length, draft, control.held]);

  if (!draft || !caps) return <section style={{ flex: "1 1 0" }}>Loading program…</section>;

  const set = (edit: (d: Program) => void) => setDraft(edited(draft, edit));
  /** A change a control would make, with whether the backend would accept it (REQ-0045). */
  const act = (edit: (d: Program) => void): Act => {
    const candidate = edited(draft, edit);
    const f = (() => set(edit)) as Act;
    f.noop = same(candidate, draft);
    if (!f.noop) f.blocked = checks.ask(candidate);
    return f;
  };
  const fitted = fittedTransducer(caps, session);
  const us = draft.stimulation!.ultrasound!;
  const el = draft.stimulation!.electrical!;
  const tim = draft.stimulation!.timing!;
  const ranges = draft.ranges!;
  const wave = waveform(draft);

  return (
    <WhyContext.Provider value={setWhy}>
    <section aria-label="Program" className="program" style={{ flex: "1 1 0", minHeight: 0, display: "flex", flexDirection: "column", gap: 8, position: "relative" }}>
      {/* Settings apply as they are made, so there is no revision or unapplied-tier marker to show (user, 2026-12-16).
          Without control, the settings pane's title row says that changes are not sent. */}

      {tier === "stim" && <WaveformPreview wave={wave} />}

      {/* Every view of the tiers shown, in one row. */}
      <Tabs label="Settings" variant="subtabs" tabs={shown.flatMap((t) => t.subs.map((s) => ({ id: `${t.id}.${s.id}`, name: s.name })))}
        value={`${tier}.${sub[tier]}`} onChange={(v) => {
          const [t, s] = v.split(".") as [Tier, string];
          setTier(t);
          setSub({ ...sub, [t]: s });
        }} />

      <div style={{ flex: "1 1 0", minHeight: 0, padding: "4px 2px 0" }}>
        <div className="controls">
          {tier === "stim" && sub.stim === "us" && (() => {
            // Enabled, the generator plays the burst; disabled, no RF and the burst keeps its slot, so the stimulus
            // and recording keep their timing. A sham trial is one with the ultrasound disabled (user, 2026-12-16).
            // The amplitude is the ultrasound bar's, and starts from 0 either way. The backend refuses enabling
            // with an uncalibrated transducer, and says why.
            const usOn = us.output === UltrasoundOutput.ON;
            const enable = (on: boolean) => act((d) => {
              d.stimulation!.ultrasound!.output = on ? UltrasoundOutput.ON : UltrasoundOutput.OFF;
              d.stimulation!.ultrasound!.amplitudePermille = 0;
            });
            return <>
              <Toggle className="span2" on={usOn} pick={enable}>
                <span style={{ fontSize: 14, fontWeight: 600 }}>Enable ultrasound</span>
              </Toggle>
              <p className="span2 muted" style={{ margin: 0, fontSize: 12, alignSelf: "center" }}>
                {usOn ? "The burst plays each trial, from 0 % drive. Set the drive on the ultrasound bar." : "No ultrasound, as for a sham trial. The stimulus and recording keep their timing."}
              </p>
              <fieldset className="contents" disabled={!usOn}>
                {/* The carrier is the fitted transducer's, chosen at set-up; it is shown, not chosen, here. */}
                <Segmented className="span2" label="Frequency" value={us.frequencyHz} onChange={() => undefined}
                  options={[{ value: us.frequencyHz, label: fmt.mhz(us.frequencyHz), sub: `MHz${fitted ? ` · ${fitted.model}` : ""}` }]} />
                <Stepper label="Pulse duration" value={fmt.ms(us.pulseDurationUs)} unit="ms"
                  onDec={act((d) => { d.stimulation!.ultrasound!.pulseDurationUs = stepRange(caps.ultrasoundPulseDurationUs, us.pulseDurationUs, -1); })}
                  onInc={act((d) => { d.stimulation!.ultrasound!.pulseDurationUs = stepRange(caps.ultrasoundPulseDurationUs, us.pulseDurationUs, 1); })} />
                {us.envelope.case === "tukey" ? (() => {
                  const ramp = us.envelope.value.rampPermille;
                  const setRamp = (r: number) => act((d) => { d.stimulation!.ultrasound!.envelope = { case: "tukey", value: create(TukeyEnvelopeSchema, { rampPermille: r }) }; });
                  return <Stepper label="Ramp, each end" value={fmt.percent(ramp)} unit="%"
                    onDec={setRamp(Math.max(10, ramp - 10))} onInc={setRamp(Math.min(500, ramp + 10))} />;
                })() : <div className="stepctl" />}
                <Segmented className="span2 full" label="Pulse shape" value={us.envelope.case}
                  pick={(v) => act((d) => {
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
              </fieldset>
            </>;
          })()}

          {tier === "stim" && sub.stim === "el" && <>
            {/* Enabled, the stimulator's output is on while trials run, at 0 mA too; disabled, it is off and no
                stimulus is played, at the same moment in the trial. The current is the current bar's, and starts
                from 0 mA either way. */}
            <Toggle className="span2" on={el.output === ElectricalOutput.ON}
              pick={(on) => act((d) => { d.stimulation!.electrical!.output = on ? ElectricalOutput.ON : ElectricalOutput.OFF; d.stimulation!.electrical!.amplitudeUa = 0; })}>
              <span style={{ fontSize: 14, fontWeight: 600 }}>Enable stimulation</span>
            </Toggle>
            <p className="span2 muted" style={{ margin: 0, fontSize: 12, alignSelf: "center" }}>
              {el.output === ElectricalOutput.ON ? "The stimulator is enabled while trials run, from 0 mA. Set the current on the current bar." : "The stimulator is off. The recording keeps its timing from the ultrasound."}
            </p>
            {/* While stimulation is disabled, its settings are too (display: contents keeps the grid). */}
            <fieldset className="contents" disabled={el.output !== ElectricalOutput.ON}>
            <Stepper label="Pulse width" value={String(el.pulseWidthUs)} unit="µs"
              onDec={act((d) => { d.stimulation!.electrical!.pulseWidthUs = stepRange(caps.stimulusPulseWidthUs, el.pulseWidthUs, -1); })}
              onInc={act((d) => { d.stimulation!.electrical!.pulseWidthUs = stepRange(caps.stimulusPulseWidthUs, el.pulseWidthUs, 1); })} />
            <Segmented className="span2" label="Polarity" value={el.polarity} pick={(v) => act((d) => { d.stimulation!.electrical!.polarity = v; })}
              options={[
                { value: Polarity.CATHODIC_FIRST, label: "Cathodic first", icon: <ShapeIcon d={SHAPES.cathodicFirst} color={ST} /> },
                { value: Polarity.ANODIC_FIRST, label: "Anodic first", icon: <ShapeIcon d={SHAPES.anodicFirst} color={ST} /> },
              ]} />
            {(el.shape.case === "biphasicSymmetric" || el.shape.case === "biphasicAsymmetric") && (() => {
              const shape = el.shape;
              const gap = shape.value.interphaseGapUs;
              const setGap = (by: -1 | 1) => act((d) => {
                const s = d.stimulation!.electrical!.shape;
                if (s.case === "biphasicSymmetric" || s.case === "biphasicAsymmetric") s.value.interphaseGapUs = stepRange(caps.stimulusInterphaseGapUs, gap, by);
              });
              return <>
                <Stepper label="Interphase gap" value={String(gap)} unit="µs" onDec={setGap(-1)} onInc={setGap(1)}
                  canDec={gap > Number(caps.stimulusInterphaseGapUs?.min ?? 0)} canInc={gap < Number(caps.stimulusInterphaseGapUs?.max ?? 0)} />
                {shape.case === "biphasicAsymmetric" ? (() => {
                  const ratio = shape.value.widthRatio;
                  const setRatio = (by: -1 | 1) => act((d) => {
                    const s = d.stimulation!.electrical!.shape;
                    if (s.case === "biphasicAsymmetric") s.value.widthRatio = stepRange(caps.stimulusWidthRatio, ratio, by);
                  });
                  return <Stepper label="Width ratio" value={`1 : ${ratio}`}
                    onDec={setRatio(-1)} onInc={setRatio(1)}
                    canDec={ratio > Number(caps.stimulusWidthRatio?.min ?? 0)} canInc={ratio < Number(caps.stimulusWidthRatio?.max ?? 0)} />;
                })() : <div className="stepctl" />}
              </>;
            })()}
            <Segmented className="span2 full" label="Pulse shape" value={el.shape.case}
              pick={(v) => act((d) => {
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
            </fieldset>
          </>}

          {tier === "stim" && sub.stim === "tim" && <>
            <Segmented className="span2 full" label="Trigger" value={tim.triggerMode || TriggerMode.CONTINUOUS}
              pick={(v) => act((d) => { d.stimulation!.timing!.triggerMode = v; })}
              options={[
                { value: TriggerMode.CONTINUOUS, label: "Continuous" },
                { value: TriggerMode.ULTRASOUND_ON_PRESS, label: "Ultrasound", sub: "on press" },
                { value: TriggerMode.BOTH_ON_PRESS, label: "Both", sub: "on press" },
              ]} />
            {tim.triggerMode > TriggerMode.CONTINUOUS && (
              <p className="span2 full muted" style={{ margin: 0, fontSize: 12 }}>
                {tim.triggerMode === TriggerMode.ULTRASOUND_ON_PRESS
                  ? "Electrical every trial. Ultrasound only on the trial after a participant press."
                  : "No trial until the participant presses: then one electrical and ultrasound pulse."}
              </p>)}
            <Stepper className="span2" label="Repetition rate" value={fmt.hzFromPeriod(tim.repetitionPeriodUs)} unit="Hz"
              onDec={act((d) => { d.stimulation!.timing!.repetitionPeriodUs = stepList(periods(caps.repetitionPeriodsUs), tim.repetitionPeriodUs, -1); })}
              onInc={act((d) => { d.stimulation!.timing!.repetitionPeriodUs = stepList(periods(caps.repetitionPeriodsUs).filter((p) => p >= ranges.minRepetitionPeriodUs), tim.repetitionPeriodUs, 1); })} />
            <Stepper className="span2" label="US → stimulus offset" value={fmt.ms(tim.ultrasoundToStimulusOffsetUs)} unit="ms"
              onDec={act((d) => { d.stimulation!.timing!.ultrasoundToStimulusOffsetUs = stepRange(caps.ultrasoundToStimulusOffsetUs, tim.ultrasoundToStimulusOffsetUs, -1); })}
              onInc={act((d) => { d.stimulation!.timing!.ultrasoundToStimulusOffsetUs = stepRange(caps.ultrasoundToStimulusOffsetUs, tim.ultrasoundToStimulusOffsetUs, 1); })} />
            <p className="span2 muted" style={{ margin: 0, fontSize: 12 }}>From the start of the ultrasound burst to the start of the stimulus. Negative puts the stimulus first.</p>
          </>}

          {tier === "meas" && <MeasurementControls draft={draft} act={act} channel={channel} view={sub.meas} />}
          {tier === "proc" && <ProcessingControls draft={draft} act={act} channel={channel} view={sub.proc} />}

          {tier === "ranges" && sub.ranges === "ops" && <>
            <Stepper className="span2" label="Max ultrasound amplitude" value={fmt.percent(ranges.maxUltrasoundAmplitudePermille)} unit="% drive"
              onDec={act((d) => { d.ranges!.maxUltrasoundAmplitudePermille = Math.max(0, ranges.maxUltrasoundAmplitudePermille - 50); })}
              onInc={act((d) => { d.ranges!.maxUltrasoundAmplitudePermille = Math.min(Number(caps.ultrasoundAmplitudePermille?.max ?? 1000), ranges.maxUltrasoundAmplitudePermille + 50); })} />
            <Stepper label="Ultrasound step" value={fmt.percent(ranges.ultrasoundAmplitudeStepPermille)} unit="% drive"
              onDec={act((d) => { d.ranges!.ultrasoundAmplitudeStepPermille = stepRange(caps.ultrasoundAmplitudeStepPermille, ranges.ultrasoundAmplitudeStepPermille, -1); })}
              onInc={act((d) => { d.ranges!.ultrasoundAmplitudeStepPermille = stepRange(caps.ultrasoundAmplitudeStepPermille, ranges.ultrasoundAmplitudeStepPermille, 1); })} />
            <RampToggle on={ranges.rampUltrasoundAmplitude} pick={(on) => act((d) => { d.ranges!.rampUltrasoundAmplitude = on; })}
              each={`${fmt.percent(Number(caps.ultrasoundAmplitudePermille?.step ?? 10))} % per trial`} />
            <Stepper className="span2" label="Max stimulus current" value={fmt.mA(ranges.maxStimulusCurrentUa)} unit="mA"
              onDec={act((d) => { d.ranges!.maxStimulusCurrentUa = Math.max(500, ranges.maxStimulusCurrentUa - 500); })}
              onInc={act((d) => { d.ranges!.maxStimulusCurrentUa = Math.min(Number(caps.stimulusAmplitudeUa?.max ?? 10000), ranges.maxStimulusCurrentUa + 500); })} />
            <Stepper label="Stimulus current step" value={fmt.mA(ranges.stimulusCurrentStepUa)} unit="mA"
              onDec={act((d) => { d.ranges!.stimulusCurrentStepUa = stepRange(caps.stimulusCurrentStepUa, ranges.stimulusCurrentStepUa, -1); })}
              onInc={act((d) => { d.ranges!.stimulusCurrentStepUa = stepRange(caps.stimulusCurrentStepUa, ranges.stimulusCurrentStepUa, 1); })} />
            <RampToggle on={ranges.rampStimulusCurrent} pick={(on) => act((d) => { d.ranges!.rampStimulusCurrent = on; })}
              each={ranges.stimulusRampUaPerS ? `${fmt.mA(ranges.stimulusRampUaPerS)} mA/s` : `${fmt.mA(Number(caps.stimulusAmplitudeUa?.step ?? 100))} mA per trial`} />
            {ranges.rampStimulusCurrent && caps.stimulusRampUaPerS && (
              <Stepper className="span2" label="Stimulus ramp rate" value={ranges.stimulusRampUaPerS ? fmt.mA(ranges.stimulusRampUaPerS) : "—"} unit="mA/s"
                onDec={act((d) => { d.ranges!.stimulusRampUaPerS = stepRange(caps.stimulusRampUaPerS, ranges.stimulusRampUaPerS || Number(caps.stimulusRampUaPerS!.min), -1); })}
                onInc={act((d) => { d.ranges!.stimulusRampUaPerS = stepRange(caps.stimulusRampUaPerS, ranges.stimulusRampUaPerS || Number(caps.stimulusRampUaPerS!.min), 1); })}
                canDec={ranges.stimulusRampUaPerS > caps.stimulusRampUaPerS.min} canInc={ranges.stimulusRampUaPerS < caps.stimulusRampUaPerS.max} />
            )}
            <Stepper className="span2" label="Max repetition rate" value={fmt.hzFromPeriod(ranges.minRepetitionPeriodUs)} unit="Hz"
              onDec={act((d) => { d.ranges!.minRepetitionPeriodUs = stepList(periods(caps.repetitionPeriodsUs), ranges.minRepetitionPeriodUs, -1); })}
              onInc={act((d) => { d.ranges!.minRepetitionPeriodUs = stepList(periods(caps.repetitionPeriodsUs), ranges.minRepetitionPeriodUs, 1); })} />
            <p className="span2 muted" style={{ margin: 0, fontSize: 12 }}>Operating ranges narrow what the controls allow this session. They never go past the safety limits.
              A step is how far one press of + or − moves the amplitude. With ramping on, a change reaches the new amplitude a little each trial: the stimulus current at its ramp rate.</p>
          </>}
          {tier === "ranges" && sub.ranges === "safety" && <SafetyLimitsList />}
        </div>
      </div>

      {/* No message box (user, 2026-12-15): a reason shows only when there is one, over the foot of the pane,
          until tapped away. A change that would be refused is not sent; Undo puts the control back. */}
      {(why || check.error || check.violations.length > 0 || message) && (
        <div className={`toast ${why ? "why" : check.error || check.violations.length ? "bad" : "warn"}`} role="status">
          <div style={{ flex: "1 1 0", minWidth: 0 }}>
            {why ? <><strong>Not available:</strong> {why}</>
              : check.error ? <><strong>Not valid, not sent:</strong> {check.error}</>
              : check.violations.length > 0 ? <>
                  <strong>Would be refused, not sent.</strong>
                  {check.violations.map((v) => (
                    <div key={v.limitId} className="mono" style={{ fontSize: 12 }}>
                      {v.description} {fmt.num(v.value, v.value < 10 ? 2 : 0)} / {fmt.num(v.limit, v.limit < 10 ? 2 : 0)} {v.unit}{v.requirement && ` · ${v.requirement}`}
                    </div>
                  ))}
                </>
              : message}
          </div>
          {why || message
            ? <button type="button" className="btn" onClick={() => { setWhy(""); setMessage(""); }}>OK</button>
            : <button type="button" className="btn" onClick={() => applied && setDraft(copy(applied))}>Undo</button>}
        </div>
      )}
    </section>
    </WhyContext.Provider>
  );
}

/** Asks the backend, in one batch after each render, whether each control's candidate program would be accepted.
 * Answers are kept by program content until the applied program changes. */
export function useProgramChecks(sessionId: string, applied: Program | undefined) {
  const [answers, setAnswers] = useState<Map<string, string>>(() => new Map());
  const asked = useRef(new Map<string, Program>());
  asked.current = new Map();
  useEffect(() => setAnswers(new Map()), [applied, sessionId]);
  useEffect(() => {
    const missing = [...asked.current].filter(([k]) => !answers.has(k));
    if (!missing.length || !sessionId) return;
    let current = true;
    const t = setTimeout(async () => {
      try {
        const r = await api.program.checkPrograms({ sessionId, programs: missing.map(([, p]) => p) });
        if (!current) return;
        setAnswers((prev) => {
          const next = new Map(prev);
          missing.forEach(([k], i) => next.set(k, r.checks[i]?.accepted ? "" : r.checks[i]?.reason || "refused"));
          return next;
        });
      } catch { /* the draft's own check reports a backend that cannot be reached */ }
    }, 30);
    return () => { current = false; clearTimeout(t); };
  });
  return {
    /** Why the candidate would be refused; undefined if it would be accepted or is not yet known. */
    ask(candidate: Program): string | undefined {
      const bytes = toBinary(ProgramSchema, candidate);
      let key = "";
      for (const b of bytes) key += String.fromCharCode(b);
      asked.current.set(key, candidate);
      return answers.get(key) || undefined;
    },
  };
}

/** Ramping between steps, beside its step size. */
function RampToggle({ on, pick, each }: { on: boolean; pick: (on: boolean) => Act; each: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div className="clabel"><span>Ramp between steps</span></div>
      <Toggle on={on} pick={pick}>{on ? "On" : "Off"}<br /><span className="muted" style={{ fontSize: 11 }}>{on ? each : "changes at once"}</span></Toggle>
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
  act: (edit: (d: Program) => void) => Act;
  channel: number;
  view: string;
}

/** "both SNAP and CMAP", from the channels' labels ("Ch1 · SNAP · digit V"). */
function sharedBy(draft: Program): string {
  const names = (draft.measurement?.channels ?? []).map((c) => c.label.split(" · ")[1] ?? c.channelId);
  return names.length === 2 ? `both ${names[0]} and ${names[1]}` : "all";
}

function MeasurementControls({ draft, act, channel, view }: TierProps) {
  const { capabilities: caps } = useRig();
  if (!caps) return null;
  const ch = draft.measurement!.channels[channel];
  const dig = draft.measurement!.digitiser!;
  if (view === "amp") return <>
    <FilterResponse shape={caps.amplifierFilterShape} highPassMillihertz={ch.highPassMillihertz} lowPassHz={ch.lowPassHz}
      sampleRateHz={dig.sampleRateHz} />
    {/* Gain and the mains eliminator beside the band, so the view fits the rig's screen without scrolling. */}
    <div className="span2" style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
      <Stepper label="Gain" value={`×${ch.gain.toLocaleString("en-AU")}`}
        onDec={act((d) => { d.measurement!.channels[channel].gain = stepList(caps.amplifierGains, ch.gain, -1); })}
        onInc={act((d) => { d.measurement!.channels[channel].gain = stepList(caps.amplifierGains, ch.gain, 1); })} />
      <Segmented label="Mains eliminator" value={ch.mainsEliminator} pick={(v) => act((d) => { d.measurement!.channels[channel].mainsEliminator = v; })}
        options={[{ value: false, label: "Off" }, { value: true, label: "On" }]} />
    </div>
    {/* The DAQ input's range is set per channel. */}
    <Segmented className="span2" label="Input range" columns={Math.min(8, caps.inputRangesMv.length)} value={ch.inputRangeMv}
      pick={(v) => act((d) => { d.measurement!.channels[channel].inputRangeMv = v; })}
      options={caps.inputRangesMv.map((mv) => ({ value: mv, label: `±${mv / 1000}`, sub: "V" }))} />
    {/* One row each, across the pane (at most 8 to a row: at least 48 px a choice). */}
    <Segmented className="span2" label="High-pass" columns={Math.min(8, caps.highPassMillihertz.length)} value={ch.highPassMillihertz}
      pick={(v) => act((d) => { d.measurement!.channels[channel].highPassMillihertz = v; })}
      options={caps.highPassMillihertz.map((m) => ({ value: m, label: fmt.hzFromMilli(m), sub: m ? "Hz" : undefined }))} />
    <Segmented className="span2" label="Low-pass" columns={Math.min(8, caps.lowPassHz.length)} value={ch.lowPassHz}
      pick={(v) => act((d) => { d.measurement!.channels[channel].lowPassHz = v; })}
      options={caps.lowPassHz.map((hz) => ({ value: hz, label: fmt.khz(hz), sub: "kHz" }))} />
  </>;
  return <>
    <Segmented className="span2" label="Sample rate" columns={4} value={dig.sampleRateHz}
      pick={(v) => act((d) => { d.measurement!.digitiser!.sampleRateHz = v; })}
      options={caps.sampleRatesHz.map((hz) => ({ value: hz, label: String(hz / 1000), sub: "kS/s" }))} />
    <Stepper label="Before stimulus" value={fmt.ms(dig.preStimulusUs)} unit="ms"
      onDec={act((d) => { d.measurement!.digitiser!.preStimulusUs = Math.max(0, dig.preStimulusUs - 1000); })}
      onInc={act((d) => { d.measurement!.digitiser!.preStimulusUs = Math.min(20_000, dig.preStimulusUs + 1000); })} />
    <Stepper label="After stimulus" value={fmt.ms(dig.postStimulusUs)} unit="ms"
      onDec={act((d) => { d.measurement!.digitiser!.postStimulusUs = Math.max(5_000, dig.postStimulusUs - 5000); })}
      onInc={act((d) => { d.measurement!.digitiser!.postStimulusUs = Math.min(100_000, dig.postStimulusUs + 5000); })} />
    {/* The only settings shared by every channel: one DAQ task records them all, on one sample clock and trigger
        (user, 2026-12-18: say so here, not in the tab row). */}
    <p className="span2 muted" style={{ margin: 0, fontSize: 12 }}>These settings affect {sharedBy(draft)} channels.</p>
  </>;
}

function ProcessingControls({ draft, act, channel, view }: TierProps) {
  const { session } = useRig();
  const { trials } = useLive();
  const ch = draft.processing!.channels[channel];
  const [activationFrom, setActivationFrom] = useActivationFrom(session?.sessionId ?? "", ch.channelId);
  const latest = Number(trials[trials.length - 1]?.trialNumber ?? 0n);
  const edit = (f: (c: typeof ch) => void) => act((d) => f(d.processing!.channels[channel]));
  // Measures: the window (the shaded band on the plot) they read, then how they reduce it to one value per trial.
  if (view === "meas") return <>
    <Stepper label="Window start" value={fmt.ms(ch.windowStartUs)} unit="ms" canDec={ch.windowStartUs > 0}
      onDec={act((d) => { d.processing!.channels[channel].windowStartUs = Math.max(0, ch.windowStartUs - 100); })}
      onInc={act((d) => { d.processing!.channels[channel].windowStartUs = Math.min(ch.windowEndUs - 100, ch.windowStartUs + 100); })} />
    <Stepper label="Window end" value={fmt.ms(ch.windowEndUs)} unit="ms"
      onDec={act((d) => { d.processing!.channels[channel].windowEndUs = Math.max(ch.windowStartUs + 100, ch.windowEndUs - 100); })}
      onInc={act((d) => { d.processing!.channels[channel].windowEndUs = ch.windowEndUs + 100; })} />
    <Segmented className="span2" label="Amplitude" columns={2} value={ch.amplitudeMethod}
      pick={(v) => act((d) => { d.processing!.channels[channel].amplitudeMethod = v; })}
      options={[{ value: AmplitudeMethod.PEAK_TO_PEAK, label: "Peak-to-peak" }, { value: AmplitudeMethod.BASELINE_TO_PEAK, label: "Baseline-to-peak" },
        { value: AmplitudeMethod.AREA, label: "Area" }, { value: AmplitudeMethod.RMS, label: "RMS" }]} />
    <Segmented className="span2" label="Latency" value={ch.latencyMethod} pick={(v) => act((d) => { d.processing!.channels[channel].latencyMethod = v; })}
      options={[{ value: LatencyMethod.ONSET, label: "Onset" }, { value: LatencyMethod.PEAK, label: "Peak" }]} />
    <Segmented className="span2" label="Reject clipped sweeps" value={ch.rejectClippedSweeps}
      pick={(v) => edit((c) => { c.rejectClippedSweeps = v; })}
      options={[{ value: true, label: "Yes" }, { value: false, label: "No" }]} />
    {/* Display only: the activation curve starts again from the next trial; every trial stays recorded. */}
    <div className="stepctl" style={{ display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
      <button type="button" className="btn" style={{ height: 48 }} disabled={latest <= activationFrom}
        onClick={() => setActivationFrom(latest)}>Clear activation plot</button>
    </div>
  </>;
  // Filtering's steps in the order they act on the sweep: baseline, artefact removal, filter, averaging.
  return <>
    <Segmented className="span2" label="Baseline" value={ch.baseline} pick={(v) => edit((c) => { c.baseline = v; })}
      options={[{ value: Baseline.PRE_STIMULUS, label: "Pre-stimulus" }, { value: Baseline.NONE, label: "None" }]} />
    <Segmented className="span2 full" label="Stimulus artefact" value={ch.artefact.case}
      pick={(v) => edit((c) => {
        c.artefact =
          v === "blanking" ? { case: "blanking", value: create(ArtefactBlankingSchema, { durationUs: 500 }) }
          : v === "templateSubtraction" ? { case: "templateSubtraction", value: create(ArtefactTemplateSubtractionSchema, { templateSweeps: 20, templateSource: "sham_trials" }) }
          : v === "modelSubtraction" ? { case: "modelSubtraction", value: defaultModelSubtraction(draft) }
          : { case: "noArtefactRemoval", value: create(NoArtefactRemovalSchema) };
      })}
      options={[{ value: "noArtefactRemoval", label: "None" }, { value: "blanking", label: "Blanking" },
        { value: "templateSubtraction", label: "Template", sub: "subtraction" },
        { value: "modelSubtraction", label: "Model", sub: "subtraction" }]} />
    {ch.artefact.case === "modelSubtraction" && (() => {
      const ams = ch.artefact.value;
      const post = draft.measurement?.digitiser?.postStimulusUs ?? 10_000;
      const alpha = ams.model.case === "parker" ? ams.model.value.alphaPermille : 700;
      const editAms = (f: (a: typeof ams) => void) => edit((c) => { if (c.artefact.case === "modelSubtraction") f(c.artefact.value); });
      const setAlpha = (v: number) => editAms((a) => { a.model = { case: "parker", value: create(ParkerArtefactModelSchema, { alphaPermille: v }) }; });
      return <>
        <Segmented label="Artefact model" value={ams.model.case ?? "parker"} onChange={() => undefined}
          options={[{ value: "parker", label: "Parker", sub: "power law" }]} />
        <Stepper label="Alpha (α)" value={(alpha / 1000).toFixed(2)}
          onDec={setAlpha(alpha - 10)} onInc={setAlpha(alpha + 10)} />
        <Stepper label="Fit start" value={fmt.ms(ams.fitStartUs)} unit="ms" canDec={ams.fitStartUs > 0}
          onDec={editAms((a) => { a.fitStartUs = Math.max(0, ams.fitStartUs - 100); })}
          onInc={editAms((a) => { a.fitStartUs = ams.fitStartUs + 100; })} />
        <Stepper label="Fit end" value={fmt.ms(ams.fitEndUs)} unit="ms" canInc={ams.fitEndUs < post}
          onDec={editAms((a) => { a.fitEndUs = ams.fitEndUs - 100; })}
          onInc={editAms((a) => { a.fitEndUs = Math.min(post, ams.fitEndUs + 100); })} />
      </>;
    })()}
    {ch.artefact.case === "blanking" && (() => {
      const dur = ch.artefact.value.durationUs;
      const setDur = (us: number) => edit((c) => { c.artefact = { case: "blanking", value: create(ArtefactBlankingSchema, { durationUs: us }) }; });
      return <Stepper className="span2" label="Blanking" value={fmt.ms(dur)} unit="ms"
        onDec={setDur(Math.max(0, dur - 100))} onInc={setDur(Math.min(3000, dur + 100))} />;
    })()}
    <Segmented className="span2" label="Digital filter" value={ch.filter.case}
      pick={(v) => edit((c) => {
        c.filter =
          v === "notch" ? { case: "notch", value: create(NotchFilterSchema, { centreHz: 50, harmonics: 3 }) }
          : v === "bandPass" ? { case: "bandPass", value: create(BandPassFilterSchema, { lowHz: 20, highHz: 2000, order: 4 }) }
          : { case: "noFilter", value: create(NoFilterSchema) };
      })}
      options={[{ value: "noFilter", label: "Off" }, { value: "notch", label: "50 Hz notch" }, { value: "bandPass", label: "Band-pass" }]} />
    {/* A stepper, so it shares the filter's row and the view fits the rig's screen without scrolling. */}
    <Stepper label="Averaging" value={String(ch.averagingSweeps)} unit={ch.averagingSweeps === 1 ? "sweep" : "sweeps"}
      canDec={ch.averagingSweeps > AVERAGING[0]} canInc={ch.averagingSweeps < AVERAGING[AVERAGING.length - 1]}
      onDec={edit((c) => { c.averagingSweeps = stepList(AVERAGING, ch.averagingSweeps, -1); })}
      onInc={edit((c) => { c.averagingSweeps = stepList(AVERAGING, ch.averagingSweeps, 1); })} />
  </>;
}

/** Parker artefact model subtraction, α 0.7, fitted from 0.6 ms to the end of the recording less 0.1 ms. The
 * backend refuses a window it cannot use, e.g. one starting before the stimulus ends. */
function defaultModelSubtraction(d: Program) {
  return create(ArtefactModelSubtractionSchema, {
    model: { case: "parker", value: create(ParkerArtefactModelSchema, { alphaPermille: 700 }) },
    fitStartUs: 600, fitEndUs: (d.measurement?.digitiser?.postStimulusUs ?? 10_000) - 100,
  });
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

const F_MIN = 0.1, F_MAX = 100_000, DB_MIN = -40;

/** |H| of one filter at f (Hz), from its shape and −3 dB corner. Undefined for a shape not drawn here. */
function gain(kind: "high" | "low", family: FilterFamily, order: number, corner: number, f: number): number | undefined {
  const r = kind === "low" ? f / corner : corner / f;
  if (order === 1) return 1 / Math.sqrt(1 + r * r);
  if (family === FilterFamily.BUTTERWORTH) return 1 / Math.sqrt(1 + r ** (2 * order));
  if (family === FilterFamily.BESSEL && order === 2) {
    const w = 1.3617 * r; // second-order Bessel, scaled so that its −3 dB point is the corner
    return 3 / Math.sqrt((3 - w * w) ** 2 + 9 * w * w);
  }
  return undefined;
}

/** The amplifier's band for one channel, against frequency, as the stimulus and ultrasound are drawn against time. */
function FilterResponse({ shape, highPassMillihertz, lowPassHz, sampleRateHz }: {
  shape?: AmplifierFilterShape; highPassMillihertz: number; lowPassHz: number; sampleRateHz: number;
}) {
  const hp = highPassMillihertz / 1000;
  const x = (f: number) => ((Math.log10(f) - Math.log10(F_MIN)) / (Math.log10(F_MAX) - Math.log10(F_MIN))) * 1000;
  const y = (db: number) => (Math.min(0, Math.max(DB_MIN, db)) / DB_MIN) * 60 + 4;
  let points = "";
  let drawn = !!shape;
  for (let i = 0; i <= 240 && shape; i++) {
    const f = F_MIN * (F_MAX / F_MIN) ** (i / 240);
    const lo = gain("low", shape.lowPassFamily, shape.lowPassOrder, lowPassHz, f);
    const hi = hp > 0 ? gain("high", shape.highPassFamily, shape.highPassOrder, hp, f) : 1;
    if (lo === undefined || hi === undefined) { drawn = false; break; }
    points += `${x(f).toFixed(1)},${y(20 * Math.log10(lo * hi)).toFixed(1)} `;
  }
  const nyquist = sampleRateHz / 2;
  const ticks = [0.1, 1, 10, 100, 1000, 10_000, 100_000];
  const label = (f: number) => (f >= 1000 ? `${f / 1000}k` : String(f));
  return (
    <div className="span2" style={{ minWidth: 0 }}>
      <div className="clabel"><span>Amplifier band · dB against Hz</span></div>
      <svg viewBox="0 0 1000 68" preserveAspectRatio="none" className="chart" style={{ height: 56 }} role="img"
        aria-label={`Amplifier band ${hp ? `${fmt.hzFromMilli(highPassMillihertz)} Hz` : "DC"} to ${fmt.khz(lowPassHz)} kHz`}>
        {ticks.map((f) => <line key={f} className="grid-line" x1={x(f)} y1="0" x2={x(f)} y2="68" />)}
        <line x1="0" y1={y(-3)} x2="1000" y2={y(-3)} style={{ stroke: "var(--muted)", strokeDasharray: "4 4", vectorEffect: "non-scaling-stroke" }} />
        {nyquist <= F_MAX && <line x1={x(nyquist)} y1="0" x2={x(nyquist)} y2="68" style={{ stroke: "var(--caution)", strokeDasharray: "2 3", vectorEffect: "non-scaling-stroke" }} />}
        {drawn && <polyline className="trace" points={points} style={{ stroke: "var(--series-3)" }} />}
        {hp > 0 && <line x1={x(hp)} y1="0" x2={x(hp)} y2="68" style={{ stroke: "var(--series-3)", opacity: 0.5, vectorEffect: "non-scaling-stroke" }} />}
        <line x1={x(lowPassHz)} y1="0" x2={x(lowPassHz)} y2="68" style={{ stroke: "var(--series-3)", opacity: 0.5, vectorEffect: "non-scaling-stroke" }} />
      </svg>
      <div className="mono muted" style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5 }}>
        {ticks.map((f) => <span key={f}>{label(f)}</span>)}
      </div>
      <div className="mono muted" style={{ fontSize: 10.5 }}>
        −3 dB dashed · Nyquist {fmt.khz(nyquist)} kHz
        {!drawn && " · filter shape not known: corners only"}
      </div>
    </div>
  );
}
