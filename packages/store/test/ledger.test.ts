import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { PreferenceTrajectory } from "@palate/ir";
import { PalateStore } from "../src/index.js";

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
});
