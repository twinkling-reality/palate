import { describe, expect, it } from "vitest";
import {
  TASTE_AXIS_IDS,
  createInitialTastePosterior,
  predictBradleyTerryWinProb,
  selectNextCalibrationPair,
  updateTastePosterior
} from "../src/index.js";

describe("Track 4: Uncertainty-driven Bradley-Terry / Elo active calibration engine", () => {
  it("models continuous Gaussian posterior across all 8 taste axes and selects highest-uncertainty near-0.50 win-prob pairs", () => {
    expect(TASTE_AXIS_IDS).toEqual([
      "surfaceSeparation",
      "spatialDensity",
      "chromaticRestraint",
      "typographicContrast",
      "cornerGeometry",
      "hierarchySharpness",
      "motionPhysics",
      "voiceTerseness"
    ]);

    const posterior = createInitialTastePosterior();
    for (const axis of TASTE_AXIS_IDS) {
      expect(posterior.axes[axis].mean).toBeCloseTo(0.5, 4);
      expect(posterior.axes[axis].variance).toBeGreaterThan(0.05);
      expect(posterior.axes[axis].comparisons).toBe(0);
    }

    const firstPair = selectNextCalibrationPair(posterior);
    expect(TASTE_AXIS_IDS).toContain(firstPair.axis);
    expect(firstPair.valueA).not.toBe(firstPair.valueB);
    expect(firstPair.predictedWinProbA).toBeGreaterThanOrEqual(0.42);
    expect(firstPair.predictedWinProbA).toBeLessThanOrEqual(0.58);
    expect(firstPair.expectedInformationGain).toBeGreaterThan(0.01);

    // If one axis has noticeably higher uncertainty than the others, active selection targets it
    const skewed = createInitialTastePosterior();
    for (const axis of TASTE_AXIS_IDS) {
      skewed.axes[axis].variance = axis === "motionPhysics" ? 0.12 : 0.01;
      skewed.axes[axis].comparisons = axis === "motionPhysics" ? 0 : 4;
    }
    const targeted = selectNextCalibrationPair(skewed);
    expect(targeted.axis).toBe("motionPhysics");
  });

  it("reduces posterior variance monotonically and converges cleanly toward simulated owner preferences", () => {
    const oracleTargets = {
      surfaceSeparation: 0.12,
      spatialDensity: 0.82,
      chromaticRestraint: 0.15,
      typographicContrast: 0.78,
      cornerGeometry: 0.25,
      hierarchySharpness: 0.85,
      motionPhysics: 0.2,
      voiceTerseness: 0.18
    };

    let posterior = createInitialTastePosterior();
    const initialTotalVar = TASTE_AXIS_IDS.reduce((s, k) => s + posterior.axes[k].variance, 0);

    for (let step = 0; step < 32; step++) {
      const pair = selectNextCalibrationPair(posterior);
      const trueTarget = oracleTargets[pair.axis];
      const distA = Math.abs(pair.valueA - trueTarget);
      const distB = Math.abs(pair.valueB - trueTarget);
      const kept = distA <= distB ? "A" : "B";
      const prevVar = posterior.axes[pair.axis].variance;

      const updated = updateTastePosterior(posterior, {
        axis: pair.axis,
        valueA: pair.valueA,
        valueB: pair.valueB,
        kept
      });

      // Strict variance contraction on every informative comparison
      expect(updated.axes[pair.axis].variance).toBeLessThan(prevVar);
      expect(updated.axes[pair.axis].comparisons).toBe(posterior.axes[pair.axis].comparisons + 1);
      posterior = updated;
    }

    const finalTotalVar = TASTE_AXIS_IDS.reduce((s, k) => s + posterior.axes[k].variance, 0);
    expect(finalTotalVar).toBeLessThan(initialTotalVar * 0.45);

    // Every axis mean moves decisively to the correct side of 0.5 matching the oracle
    for (const axis of TASTE_AXIS_IDS) {
      const target = oracleTargets[axis];
      const est = posterior.axes[axis].mean;
      expect(Math.abs(est - target)).toBeLessThan(0.2);
      if (target < 0.5) expect(est).toBeLessThan(0.5);
      else expect(est).toBeGreaterThan(0.5);
    }

    // Bradley-Terry win probability reflects learned preference
    const pLow = predictBradleyTerryWinProb(posterior.axes.surfaceSeparation, 0.1, 0.9);
    expect(pLow).toBeGreaterThan(0.75);
  });
});
