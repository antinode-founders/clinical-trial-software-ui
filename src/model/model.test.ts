import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import {
  ElectricalOutput, ProgramSchema, UltrasoundOutput, type Program,
} from "../gen/antinode/trial/v1/program_pb.js";
import { changedTiers, edited, fmt, stepList, stepRange } from "./program.js";
import { envelopeAt, waveform } from "./waveform.js";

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
