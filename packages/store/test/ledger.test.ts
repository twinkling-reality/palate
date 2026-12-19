import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import type { PreferenceTrajectory } from "@palate/ir";
import { PalateStore, inspectStoreHealth } from "../src/index.js";

const tempDirs: string[] = [];

function createTempStoreDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "palate-store-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function sampleTrajectory(id: string, overrides: Partial<PreferenceTrajectory> = {}): PreferenceTrajectory {
  return {
    schemaVersion: "palate.trajectory/v1",
    id,
    recordedAt: "2026-12-18T12:00:00.000Z",
    source: { kind: "owner_correction", confidence: 0.95 },
    context: {
      productType: "dev_tool",
      platform: "web",
      surface: "inspector_drawer",
      formFactor: "laptop",
      occasion: "inspect"
    },
    beforeRejected: null,
    afterKept: null,
    beforeSummary: "Inspector opened with a 3-line summary header above controls.",
    afterSummary: "Inspector opens straight onto collapsible control groups.",
    diff: null,
    ownerWords: "Drop the restating header and open directly on controls.",
    scope: { level: "platform", platform: "web" },
    ontologyTags: ["information.hierarchy", "information.disclosure"],
    craftConceptIds: ["craft:opens-on-controls"],
    standing: "active",
    supersededBy: null,
    synthesizedChecks: [
      {
        id: `chk:${id}`,
        trajectoryId: id,
        kind: "opens_on_controls",
        params: {},
        gateState: "active",
        verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
        laterKeptEvaluations: { total: 0, falseAlarms: 0 }
      }
    ],
    ...overrides
  };
}

describe("@palate/store append-only SQLite WAL provenance ledger", () => {
  it("persists hash-chained events, mirrors JSONL, and invalidates superseded taste without deleting history", () => {
    const dir = createTempStoreDir();
    const store = new PalateStore(dir);

    store.recordTrajectory(sampleTrajectory("traj:v1"), "owner");
    store.recordTrajectory(
      sampleTrajectory("traj:v2", {
        recordedAt: "2026-12-18T13:00:00.000Z",
        afterSummary: "Inspector opens directly on controls with a compact title bar on mobile.",
        ownerWords: "Keep a compact single-line title on mobile only."
      }),
      "owner",
      { supersedesId: "traj:v1" }
    );

    const integrity = store.verifyLedgerIntegrity();
    expect(integrity.ok).toBe(true);
    expect(integrity.eventCount).toBe(3);

    const all = store.listTrajectories({ includeSuperseded: true });
    expect(all).toHaveLength(2);
    const v1 = all.find((t) => t.id === "traj:v1")!;
    expect(v1.standing).toBe("superseded");
    expect(v1.supersededBy).toBe("traj:v2");

    const active = store.listTrajectories({ includeSuperseded: false });
    expect(active.map((t) => t.id)).toEqual(["traj:v2"]);

    const jsonlLines = readFileSync(join(dir, "ledger.jsonl"), "utf8")
      .trim()
      .split("\n");
    expect(jsonlLines).toHaveLength(3);

    store.close();

    // Reopen fresh instance and verify warm read + deterministic rebuild from event log
    const reopened = new PalateStore(dir);
    expect(reopened.verifyLedgerIntegrity().ok).toBe(true);
    reopened.rebuildMaterializedViews();
    const t0 = performance.now();
    const warm = reopened.listTrajectories({ includeSuperseded: false });
    const elapsedMs = performance.now() - t0;
    expect(warm.map((t) => t.id)).toEqual(["traj:v2"]);
    expect(elapsedMs).toBeLessThan(30);
    reopened.close();
  });

  it("tracks monotonic craft vocabulary progression in the ledger without fake scores", () => {
    const dir = createTempStoreDir();
    const store = new PalateStore(dir);

    store.recordCraftProgress("craft:opens-on-controls", "met", "traj:v1", "owner");
    store.recordCraftProgress("craft:opens-on-controls", "unaided", "traj:v2", "owner");
    store.recordCraftProgress("craft:opens-on-controls", "guided", "traj:v3", "agent");

    const progress = store.listCraftProgress();
    expect(progress).toHaveLength(1);
    expect(progress[0]?.stage).toBe("unaided");
    expect(progress[0]?.evidenceTrajectoryIds).toEqual(["traj:v1", "traj:v2", "traj:v3"]);
    store.close();
  });

  it("detects tampered ledger_events rows with exact failing event index and hash", () => {
    const dir = createTempStoreDir();
    const store = new PalateStore(dir);
    store.recordTrajectory(sampleTrajectory("traj:t1"), "owner");
    store.recordTrajectory(
      sampleTrajectory("traj:t2", {
        recordedAt: "2026-12-18T13:00:00.000Z",
        ownerWords: "Keep dock controls uniform at 34px."
      }),
      "owner"
    );
    store.recordCraftProgress("craft:opens-on-controls", "met", "traj:t1", "owner");
    expect(store.verifyLedgerChain().ok).toBe(true);
    store.close();

    // Tamper directly with row #2 payload_json in SQLite
    const rawDb = new DatabaseSync(join(dir, "palate.db"));
    try {
      rawDb
        .prepare("UPDATE ledger_events SET payload_json = ? WHERE seq = 2")
        .run(JSON.stringify({ tampered: true }));
    } finally {
      rawDb.close();
    }

    const health = inspectStoreHealth(dir);
    expect(health.exists).toBe(true);
    expect(health.integrity.ok).toBe(false);
    expect(health.integrity.brokenAtSeq).toBe(2);
    expect(health.integrity.brokenAtIndex).toBe(1);
    expect(health.integrity.brokenEventId).toMatch(/^evt:/);
    expect(health.integrity.expectedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(health.integrity.actualHash).toMatch(/^[0-9a-f]{64}$/);
    expect(health.integrity.expectedHash).not.toBe(health.integrity.actualHash);
  });

  it("inspects store health metrics without creating missing directories", () => {
    const missingDir = join(tmpdir(), `palate-missing-health-${Date.now()}`);
    const emptyHealth = inspectStoreHealth(missingDir);
    expect(emptyHealth.exists).toBe(false);
    expect(emptyHealth.integrity.ok).toBe(true);
    expect(emptyHealth.events).toBe(0);
    expect(existsSync(missingDir)).toBe(false);

    const dir = createTempStoreDir();
    const store = new PalateStore(dir);
    store.recordTrajectory(
      sampleTrajectory("traj:h1", {
        context: {
          productType: "dev_tool",
          platform: "web",
          surface: "inspector_drawer",
          formFactor: "laptop",
          occasion: "inspect",
          polarity: "light",
          densityBand: "airy"
        }
      }),
      "owner"
    );
    store.recordTrajectory(
      sampleTrajectory("traj:h2", {
        recordedAt: "2026-12-18T14:00:00.000Z",
        context: {
          productType: "pro_workbench",
          platform: "web",
          surface: "command_bar",
          formFactor: "desktop",
          occasion: "editing",
          polarity: "dark",
          densityBand: "dense"
        }
      }),
      "owner",
      { supersedesId: "traj:h1" }
    );
    // Narrow active check on h2 by logging one false alarm
    store.recordLaterKeptEvaluation("chk:traj:h2", false, "verifier");
    store.recordModelUsage({
      tier: "tier1",
      preset: "nebius-nemotron-nano",
      model: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B",
      operation: "review",
      promptTokens: 400,
      completionTokens: 120,
      estimatedCostUsd: 0.0025,
      latencyMs: 140,
      isLocal: false
    });
    const now = "2026-12-18T15:00:00.000Z";
    store.saveTastePosterior({
      totalComparisons: 4,
      updatedAt: now,
      axes: {
        surfaceSeparation: { axis: "surfaceSeparation", mean: 0.25, variance: 0.03, comparisons: 2, updatedAt: now },
        spatialDensity: { axis: "spatialDensity", mean: 0.72, variance: 0.03, comparisons: 2, updatedAt: now },
        chromaticRestraint: { axis: "chromaticRestraint", mean: 0.5, variance: 0.12, comparisons: 0, updatedAt: now },
        typographicContrast: { axis: "typographicContrast", mean: 0.5, variance: 0.12, comparisons: 0, updatedAt: now },
        cornerGeometry: { axis: "cornerGeometry", mean: 0.5, variance: 0.12, comparisons: 0, updatedAt: now },
        hierarchySharpness: { axis: "hierarchySharpness", mean: 0.5, variance: 0.12, comparisons: 0, updatedAt: now },
        motionPhysics: { axis: "motionPhysics", mean: 0.5, variance: 0.12, comparisons: 0, updatedAt: now },
        voiceTerseness: { axis: "voiceTerseness", mean: 0.5, variance: 0.12, comparisons: 0, updatedAt: now }
      }
    });

    const health = store.inspectStoreHealth();
    expect(health.exists).toBe(true);
    expect(health.integrity.ok).toBe(true);
    expect(health.events).toBe(4);
    expect(health.trajectories).toEqual({ total: 2, active: 1, superseded: 1 });
    expect(health.regimes.count).toBe(1);
    expect(health.checks.narrowed).toBe(1);
    expect(health.checks.detached).toBe(1);
    expect(health.posterior.initialized).toBe(true);
    expect(health.posterior.totalComparisons).toBe(4);
    expect(health.posterior.meanCertainty).toBeCloseTo(0.125, 3);
    expect(health.modelUsage.remoteSpendUsd).toBeCloseTo(0.0025, 6);
    store.close();
  });
});
