import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { PreferenceTrajectory } from "@palate/ir";
import { PalateStore, retrieveBrief } from "../src/index.js";

const tempDirs: string[] = [];

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "palate-store-c-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function buildTrajectory(overrides: Partial<PreferenceTrajectory> & { id: string }): PreferenceTrajectory {
  const { id, ...rest } = overrides;
  return {
    schemaVersion: "palate.trajectory/v1",
    id,
    recordedAt: "2026-12-18T12:00:00.000Z",
    source: { kind: "owner_correction", confidence: 0.95 },
    context: {
      productType: "workspace_shell",
      platform: "web",
      surface: "primary",
      formFactor: "laptop",
      occasion: "review",
      medium: "web_dom"
    },
    beforeRejected: null,
    afterKept: null,
    beforeSummary: "Before state.",
    afterSummary: "After state.",
    diff: null,
    ownerWords: "Keep interface clean.",
    scope: { level: "platform", platform: "web", surface: "primary" },
    ontologyTags: ["layout.grouping"],
    craftConceptIds: [],
    standing: "active",
    supersededBy: null,
    synthesizedChecks: [],
    ...rest
  };
}

describe("Track C: Hybrid multi-signal retrieval and model_usage telemetry", () => {
  it("combines BM25/IDF over check kinds and diff deltas, ontology proximity, exponential recency decay, and check-health weighting", () => {
    const staleDetached = buildTrajectory({
      id: "traj:stale-detached",
      recordedAt: "2026-06-01T10:00:00.000Z",
      ownerWords: "Adjust button styling in toolbar.",
      beforeSummary: "Button layout issue in toolbar.",
      afterSummary: "Updated toolbar buttons.",
      ontologyTags: ["layout.size"],
      synthesizedChecks: [
        {
          id: "chk:detached",
          trajectoryId: "traj:stale-detached",
          kind: "row_same_size",
          medium: "web_dom",
          params: {},
          gateState: "detached",
          verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
          laterKeptEvaluations: { total: 3, falseAlarms: 2 }
        }
      ]
    });

    const recentHealthy = buildTrajectory({
      id: "traj:recent-healthy",
      recordedAt: "2026-12-17T10:00:00.000Z",
      ownerWords: "Adjust button styling in toolbar.",
      beforeSummary: "Button layout issue in toolbar.",
      afterSummary: "Updated toolbar buttons.",
      diff: {
        medium: "web_dom",
        summary: "Unified buttonRowSpreadDeltaPx to zero across dock controls.",
        addedBoxKeys: [],
        removedBoxKeys: [],
        movedBoxes: [],
        styleChanges: [{ key: "btn-1", property: "heightPx", before: 28, after: 34 }],
        copyChanges: { added: [], removed: [] },
        topologySignals: {
          boxCountDelta: 0,
          maxMainShiftPx: 0,
          buttonRowSpreadBeforePx: 6,
          buttonRowSpreadAfterPx: 0,
          navLandmarkDelta: 0,
          switcherGroupDelta: 0
        },
        mediumDeltas: { buttonRowSpreadDeltaPx: -6 }
      },
      ontologyTags: ["layout.size"],
      synthesizedChecks: [
        {
          id: "chk:healthy",
          trajectoryId: "traj:recent-healthy",
          kind: "row_same_size",
          medium: "web_dom",
          params: {},
          gateState: "active",
          verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
          laterKeptEvaluations: { total: 4, falseAlarms: 0 }
        }
      ]
    });

    const narrowedMid = buildTrajectory({
      id: "traj:narrowed-mid",
      recordedAt: "2026-12-17T10:00:00.000Z",
      ownerWords: "Adjust button styling in toolbar.",
      beforeSummary: "Button layout issue in toolbar.",
      afterSummary: "Updated toolbar buttons.",
      ontologyTags: ["layout.size"],
      synthesizedChecks: [
        {
          id: "chk:narrowed",
          trajectoryId: "traj:narrowed-mid",
          kind: "row_same_size",
          medium: "web_dom",
          params: {},
          gateState: "narrowed",
          verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
          laterKeptEvaluations: { total: 2, falseAlarms: 1 }
        }
      ]
    });

    const ranked = retrieveBrief([staleDetached, narrowedMid, recentHealthy], {
      query: "toolbar button row_same_size heightPx",
      platform: "web",
      medium: "web_dom",
      ontologyTags: ["layout.grouping"], // sibling branch under `layout.*`
      referenceTime: "2026-12-18T12:00:00.000Z",
      topK: 3
    });

    expect(ranked.map((r) => r.trajectory.id)).toEqual([
      "traj:recent-healthy",
      "traj:narrowed-mid",
      "traj:stale-detached"
    ]);
    expect(ranked[0]!.score).toBeGreaterThan(ranked[1]!.score);
    expect(ranked[1]!.score).toBeGreaterThan(ranked[2]!.score);
    expect(ranked[0]!.matchedSignals.some((s) => s.startsWith("bm25:"))).toBe(true);
    expect(ranked[0]!.matchedSignals.some((s) => s.startsWith("recency:"))).toBe(true);
    expect(ranked[0]!.matchedSignals.some((s) => s.startsWith("check_health:"))).toBe(true);
  });

  it("rewards ontology layer/branch proximity and open facets (topology, register, elevationModel)", () => {
    const flatEditorial = buildTrajectory({
      id: "traj:flat-editorial",
      ownerWords: "Use flat hairline elevation with restrained editorial register on docked sheet.",
      beforeSummary: "Shadowed card with casual copy.",
      afterSummary: "Flat hairline docked sheet in restrained register.",
      ontologyTags: ["look.depth", "words.voice"]
    });
    const unrelatedMotion = buildTrajectory({
      id: "traj:spring-motion",
      ownerWords: "Tune spring overshoot on modal transitions.",
      beforeSummary: "Linear easing.",
      afterSummary: "Damped curve.",
      ontologyTags: ["motion.easing"]
    });

    const ranked = retrieveBrief([unrelatedMotion, flatEditorial], {
      query: "Refine inspector sheet surface",
      medium: "web_dom",
      ontologyTags: ["look.strokes"], // sibling under `look` branch
      elevationModel: "flat",
      register: "restrained",
      topology: "docked",
      topK: 2
    });

    expect(ranked[0]!.trajectory.id).toBe("traj:flat-editorial");
    expect(ranked[0]!.matchedSignals.some((s) => s.startsWith("ontology_branch:"))).toBe(true);
    expect(ranked[0]!.matchedSignals.some((s) => s.startsWith("facet:"))).toBe(true);
  });

  it("persists cumulative spend and token telemetry in SQLite model_usage table separating local vs remote spend", () => {
    const dir = makeDir();
    const store = new PalateStore(dir);
    try {
      store.recordModelUsage({
        tier: "tier1",
        preset: "local-ollama",
        model: "nemotron-mini",
        operation: "triage",
        promptTokens: 320,
        completionTokens: 64,
        estimatedCostUsd: 0,
        latencyMs: 110,
        isLocal: true
      });
      store.recordModelUsage({
        tier: "tier1",
        preset: "nebius-nemotron-nano",
        model: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B",
        operation: "triage",
        promptTokens: 600,
        completionTokens: 120,
        estimatedCostUsd: 0.00011,
        latencyMs: 240,
        isLocal: false
      });
      store.recordModelUsage({
        tier: "tier2",
        preset: "nebius-nemotron-super",
        model: "nvidia/nemotron-3-super-120b-a12b",
        operation: "pairwise_critique",
        promptTokens: 1400,
        completionTokens: 250,
        estimatedCostUsd: 0.00099,
        latencyMs: 520,
        isLocal: false
      });

      expect(store.getCumulativeRemoteSpendUsd()).toBeCloseTo(0.0011, 5);
      const summary = store.getModelUsageSummary();
      expect(summary.totalCalls).toBe(3);
      expect(summary.totalPromptTokens).toBe(2320);
      expect(summary.totalCompletionTokens).toBe(434);
      expect(summary.remoteSpendUsd).toBeCloseTo(0.0011, 5);
      expect(summary.byTier.tier1?.calls).toBe(2);
      expect(summary.byTier.tier2?.calls).toBe(1);
      expect(store.listModelUsage(2)).toHaveLength(2);
    } finally {
      store.close();
    }
  });
});
