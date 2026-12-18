import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import {
  ElectricalOutput, ProgramSchema, UltrasoundOutput, type Program,
} from "../gen/antinode/trial/v1/program_pb.js";
import { changedTiers, draftAfterApply, edited, fmt, same, stepList, stepRange } from "./program.js";
import { envelopeAt, segments, waveform } from "./waveform.js";

const base = (): Program =>
  create(ProgramSchema, {
    stimulation: {
      ultrasound: { output: UltrasoundOutput.ON, frequencyHz: 900_000, amplitudePermille: 600, pulseDurationUs: 10_000,
        envelope: { case: "tukey", value: { rampPermille: 100 } } },
      electrical: { output: ElectricalOutput.ON, amplitudeUa: 6_000, pulseWidthUs: 200,
        shape: { case: "biphasicSymmetric", value: {} } },
      timing: { repetitionPeriodUs: 500_000, ultrasoundToStimulusOffsetUs: 8_000 },
    },
    revision: 3n,
  });

describe("program editing", () => {
  it("keeps a tap made while an apply was in flight, else takes the applied program", () => {
    const sent = edited(base(), (d) => { d.stimulation!.electrical!.pulseWidthUs = 210; });
    const applied = edited(sent, (d) => { d.revision = 4n; });
    // Nothing tapped during the call: the draft becomes the applied program, revision and all.
    const after = draftAfterApply(sent, sent, applied);
    expect(same(after, applied)).toBe(true);
    expect(after).not.toBe(applied);
    // A second tap during the call: it stays, to be applied next.
    const newer = edited(sent, (d) => { d.stimulation!.electrical!.pulseWidthUs = 220; });
    expect(draftAfterApply(newer, sent, applied)).toBe(newer);
    // No draft yet: the applied program.
    expect(same(draftAfterApply(undefined, sent, applied), applied)).toBe(true);
  });

  it("edits a copy and leaves the original alone", () => {
    const p = base();
    const q = edited(p, (d) => { d.stimulation!.electrical!.amplitudeUa = 6_100; });
    expect(p.stimulation!.electrical!.amplitudeUa).toBe(6_000);
    expect(q.stimulation!.electrical!.amplitudeUa).toBe(6_100);
  });

  it("names the tiers that changed, ignoring the revision", () => {
    const p = base();
    expect(changedTiers(p, edited(p, (d) => { d.revision = 9n; }))).toEqual([]);
    expect(changedTiers(p, edited(p, (d) => { d.stimulation!.timing!.repetitionPeriodUs = 200_000; })))
      .toEqual(["stimulation"]);
  });

  it("switches a oneof option, dropping the old option's settings", () => {
    const q = edited(base(), (d) => { d.stimulation!.ultrasound!.envelope = { case: "hann", value: {} } as never; });
    expect(q.stimulation!.ultrasound!.envelope.case).toBe("hann");
  });

  it("steps through allowed values and stops at the ends", () => {
    expect(stepList([100, 200, 500], 200, 1)).toBe(500);
    expect(stepList([100, 200, 500], 500, 1)).toBe(500);
    expect(stepRange({ min: 0n, max: 10_000n, step: 100n } as never, 9_950, 1)).toBe(10_000);
    expect(stepRange({ min: 0n, max: 10_000n, step: 100n } as never, 6_000, 1, 6_000)).toBe(6_000);
    // The operating range's step size, in place of the resolution.
    expect(stepRange({ min: 0n, max: 10_000n, step: 100n } as never, 6_300, 1, 10_000, 500)).toBe(6_800);
    expect(stepRange({ min: 0n, max: 10_000n, step: 100n } as never, 300, -1, undefined, 500)).toBe(0);
  });

  it("formats exact integers for display", () => {
    expect(fmt.mA(6_000)).toBe("6.0");
    expect(fmt.percent(605)).toBe("60.5");
    expect(fmt.ms(500)).toBe("0.5");
    expect(fmt.hzFromPeriod(333_333)).toBe("3");
    expect(fmt.hzFromMilli(159)).toBe("0.16");
  });
});

describe("waveform preview", () => {
  it("tapers a Tukey burst and keeps a rectangular one flat", () => {
    expect(envelopeAt("tukey", 100, 0.05)).toBeCloseTo(0.5);
    expect(envelopeAt("tukey", 100, 0.5)).toBe(1);
    expect(envelopeAt("rectangular", 0, 0.01)).toBe(1);
    expect(envelopeAt("hann", 0, 0.5)).toBeCloseTo(1);
  });

  it("draws no burst for sham", () => {
    const sham = edited(base(), (d) => { d.stimulation!.ultrasound!.output = UltrasoundOutput.SHAM; });
    expect(new Set(waveform(sham).envelopeTop.split(" ").map((p) => p.split(",")[1]))).toEqual(new Set(["30.0"]));
  });
});

describe("workflow", () => {
  it("advances through set-up and into the experiments", async () => {
    const { advance, START, SUBS } = await import("../workflow/model.js");
    let p = advance(START, "skipped");
    expect(p.step).toBe(1);
    expect(p.outcome["0"]).toBe("skipped");
    p = advance(advance(p));
    expect([p.step, p.sub]).toEqual([2, 1]);
    for (let i = 1; i < SUBS.length; i++) p = advance(p);
    expect(p.step).toBe(3);
    expect(p.outcome["2"]).toBe("done");
  });

  it("going back makes every later step to be done again", async () => {
    const { advance, goBack, isPast, START } = await import("../workflow/model.js");
    let p = START;
    for (let i = 0; i < 8; i++) p = advance(p);
    expect([p.step, p.sub]).toEqual([2, 6]);
    const back = goBack(p, 2, 3);
    expect([back.step, back.sub]).toEqual([2, 3]);
    expect(Object.keys(back.outcome).sort()).toEqual(["0", "1", "2.0", "2.1", "2.2"]);
    expect(isPast(back, 2, 4)).toBe(false);
    const top = goBack(p, 1);
    expect(Object.keys(top.outcome)).toEqual(["0"]);
  });

  it("allows only the amplitude a step needs", async () => {
    const { allows, START } = await import("../workflow/model.js");
    expect(allows(START)).toEqual({ current: false, ultrasound: false });
    expect(allows({ ...START, step: 2, sub: 4 })).toEqual({ current: true, ultrasound: false });
    expect(allows({ ...START, step: 2, sub: 9 })).toEqual({ current: false, ultrasound: true });
  });

  it("lets the SNAP and CMAP electrode steps go on only while nothing clips", async () => {
    const { setupReady } = await import("../workflow/model.js");
    for (const id of ["snap", "cmap"] as const) {
      expect(setupReady(id, undefined, [], false)).toBe(true);
      expect(setupReady(id, undefined, [], true)).toBe(false);
    }
    expect(setupReady("locate", undefined, [], true)).toBe(true);  // only the electrode steps
    const { SUBS } = await import("../workflow/model.js");
    expect(SUBS.filter((s) => s.skippable).map((s) => [s.id, s.channel])).toEqual([["snap", "snap_digit_v"], ["cmap", "cmap_adm"]]);
  });

  it("judges clipping only on the channels whose electrodes are on", async () => {
    const { channelsInUse, START } = await import("../workflow/model.js");
    expect(channelsInUse(START)).toEqual([]);
    expect(channelsInUse({ ...START, step: 2, sub: 1 })).toEqual([]);
    expect(channelsInUse({ ...START, step: 2, sub: 2 })).toEqual(["snap_digit_v"]);
    expect(channelsInUse({ ...START, step: 2, sub: 3 })).toEqual(["snap_digit_v", "cmap_adm"]);
    expect(channelsInUse({ ...START, step: 3 })).toBe("all");
  });

  it("screens healthy volunteers: eight exclusion items, no inclusion criteria, then consent", async () => {
    const { CONSENT_ITEMS, SCREENED_ITEMS, SCREENING } = await import("../workflow/model.js");
    expect(SCREENING.map((g) => g.group)).toEqual(["Exclusion criteria · none apply", "Consent"]);
    expect(SCREENING[0].items).toHaveLength(8);
    expect(SCREENING[0].items[0]).toBe("Pre-existing medical condition · healthy volunteers only");
    expect(SCREENED_ITEMS).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(CONSENT_ITEMS).toEqual([8, 9]);
  });
});

describe("segments", () => {
  it("breaks the line where values are undefined and reports the gaps", () => {
    const r = segments([0, 1, NaN, NaN, 1, 0], 50, 10, 0, 1);
    expect(r.lines).toEqual(["0.0,10.0 10.0,0.0", "40.0,0.0 50.0,10.0"]);
    expect(r.gaps).toEqual([[20, 40]]);
  });
  it("runs a gap to the end", () => {
    expect(segments([0, NaN], 10, 10, 0, 1).gaps).toEqual([[10, 10]]);
  });
});
