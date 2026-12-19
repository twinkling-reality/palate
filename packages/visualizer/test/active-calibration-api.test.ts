import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PalateStore } from "@palate/store";
import { TASTE_AXIS_IDS, createInitialTastePosterior, selectNextCalibrationPair } from "@palate/solver";
import {
  handleCalibrateChoice,
  handleGetNextCalibrationPair
} from "../server/localStoreApi.js";
import {
  buildActiveCalibrationTrajectoryPayload,
  generateParametricSpecimenPair
} from "../src/data/parametricSpecimens.js";

const tempDirs: string[] = [];
function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Track 4: Parametric specimens and adaptive calibration API persistence", () => {
  it("generates clean inline parametric specimens with 16-float PerceptualVector across all 8 taste axes without external media or anti-slop punctuation", () => {
    for (const axis of TASTE_AXIS_IDS) {
      const pair = generateParametricSpecimenPair({
        id: `active:${axis}:1`,
        axis,
        valueA: 0.2,
        valueB: 0.8,
        predictedWinProbA: 0.5,
        expectedInformationGain: 0.25
      });

      const raw = JSON.stringify(pair);
      expect(raw.includes("\u2014")).toBe(false);
      expect(raw.includes("\u00b7")).toBe(false);
      expect(/data:(image|video|audio|font)\//i.test(raw)).toBe(false);
      expect(pair.optionA.html.length).toBeGreaterThan(20);
      expect(pair.optionB.html.length).toBeGreaterThan(20);
      expect(pair.optionA.observation.perceptualVector).toHaveLength(16);
      expect(pair.optionB.observation.perceptualVector).toHaveLength(16);
    }
  });

  it("serves GET /api/palate/calibration/next and updates persisted SQLite taste_posterior and perceptual-vector trajectories via POST /api/palate/calibrate", async () => {
    const storeDir = makeDir("palate-active-cal-");

    // 1. Fetch initial active calibration pair
    const next1 = await handleGetNextCalibrationPair(storeDir, PalateStore);
    expect(next1.status).toBe(200);
    expect(next1.body.ok).toBe(true);
    const pair1 = next1.body.pair as ReturnType<typeof selectNextCalibrationPair>;
    expect(TASTE_AXIS_IDS).toContain(pair1.axis);

    // 2. Submit choice A via POST /api/palate/calibrate
    const specPair = generateParametricSpecimenPair(pair1);
    const payload = buildActiveCalibrationTrajectoryPayload(specPair, "A");
    const postRes = await handleCalibrateChoice(
      storeDir,
      payload as unknown as Record<string, unknown>,
      PalateStore
    );
    expect(postRes.status).toBe(200);
    expect(postRes.body.ok).toBe(true);
    expect(postRes.body.posterior).toBeDefined();
    expect(postRes.body.nextPair).toBeDefined();

    // 3. Verify SQLite taste_posterior persisted AND recorded trajectory carries 16-float perceptualVector
    const store = new PalateStore(storeDir);
    try {
      const savedPosterior = store.getTastePosterior();
      expect(savedPosterior).not.toBeNull();
      const priorVar = createInitialTastePosterior().axes[pair1.axis].variance;
      expect(savedPosterior!.axes[pair1.axis].variance).toBeLessThan(priorVar);
      expect(savedPosterior!.axes[pair1.axis].comparisons).toBe(1);

      const trajs = store.listTrajectories();
      expect(trajs).toHaveLength(1);
      expect(trajs[0]!.beforeRejected?.perceptualVector).toHaveLength(16);
      expect(trajs[0]!.afterKept?.perceptualVector).toHaveLength(16);
    } finally {
      store.close();
    }

    // 4. Subsequent GET /api/palate/calibration/next picks a DIFFERENT (higher-uncertainty) axis
    const next2 = await handleGetNextCalibrationPair(storeDir, PalateStore);
    expect(next2.status).toBe(200);
    const pair2 = next2.body.pair as ReturnType<typeof selectNextCalibrationPair>;
    expect(pair2.axis).not.toBe(pair1.axis);
  });
});
