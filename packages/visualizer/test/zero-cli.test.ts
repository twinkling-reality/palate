import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PalateStore } from "@palate/store";
import { dissectWebSnapshot } from "@palate/dissect";
import {
  handleCalibrateChoice,
  handleDistillExport,
  handleUrlDissect,
  readLocalStoreSnapshot
} from "../server/localStoreApi.js";
import { CALIBRATION_PAIRS, buildCalibrationTrajectoryPayload } from "../src/data/calibrationPairs.js";
import { loadInitialGraphModel } from "../src/graph/realStore.js";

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

describe("Track E: Zero-CLI visualizer dissect, cold-start calibration, axioms, and DPO export", () => {
  it("provides 8 clean inline calibration pairs with zero em dashes, zero middle dots, and zero external media", () => {
    expect(CALIBRATION_PAIRS).toHaveLength(8);
    for (const pair of CALIBRATION_PAIRS) {
      const serialized = JSON.stringify(pair);
      expect(serialized.includes("\u2014")).toBe(false);
      expect(serialized.includes("\u00b7")).toBe(false);
      expect(/data:(image|video|audio|font)\//i.test(serialized)).toBe(false);
      expect(pair.optionA.label.length).toBeGreaterThan(0);
      expect(pair.optionB.label.length).toBeGreaterThan(0);
    }
  });

  it("handles POST /api/palate/dissect saving dissected DesignIR into local SQLite store and returning refreshed snapshot", async () => {
    const storeDir = makeDir("palate-vis-dissect-");
    const res = await handleUrlDissect(
      storeDir,
      { url: "https://example.com/studio" },
      PalateStore,
      {
        dissectFn: async (url) =>
          dissectWebSnapshot({
            id: "ir:example-studio",
            sourceId: "src:example-studio",
            name: "Example Studio",
            url,
            kind: "live_site",
            colors: { ground: "#f4f4f4", ink: "#0a0a0a", accent: "#386a34" }
          })
      }
    );

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.sourceId).toBe("src:example-studio");
    const snap = readLocalStoreSnapshot(storeDir);
    expect(
      (snap.sources as Array<{ source: { id: string } }>).some(
        (s) => s.source.id === "src:example-studio"
      )
    ).toBe(true);
  });

  it("handles POST /api/palate/calibrate persisting real (before_rejected, after_kept) trajectories and activating deterministic checks immediately", async () => {
    const storeDir = makeDir("palate-vis-calibrate-");
    const rowPair = CALIBRATION_PAIRS.find((p) => p.id === "cal:row-rhythm")!;
    expect(rowPair).toBeDefined();

    const payload = buildCalibrationTrajectoryPayload(rowPair, "A");
    const res = await handleCalibrateChoice(storeDir, payload as unknown as Record<string, unknown>, PalateStore);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect((res.body.activatedChecks as string[])).toContain("row_same_size");

    const store = new PalateStore(storeDir);
    try {
      expect(store.listTrajectories()).toHaveLength(1);
      expect(store.listChecks({ activeOnly: true }).map((c) => c.kind)).toContain("row_same_size");
      expect(store.verifyLedgerIntegrity().ok).toBe(true);
    } finally {
      store.close();
    }
  });

  it("handles POST /api/palate/distill writing JSONL and TRL/Axolotl configs into .palate/store/distill/", async () => {
    const storeDir = makeDir("palate-vis-distill-");
    const model = await loadInitialGraphModel();
    expect(model.axioms.length).toBeGreaterThanOrEqual(2);

    const res = await handleDistillExport(
      storeDir,
      { trajectories: model.trajectories },
      PalateStore
    );
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    const outDir = join(storeDir, "distill");
    expect(existsSync(join(outDir, "dpo_train.jsonl"))).toBe(true);
    expect(existsSync(join(outDir, "trl_dpo_config.yaml"))).toBe(true);
    expect(existsSync(join(outDir, "axolotl_lora_config.yaml"))).toBe(true);
    expect(readFileSync(join(outDir, "dataset_health.json"), "utf8")).toContain(
      "chronologicalSplitVerified"
    );
  });
});
