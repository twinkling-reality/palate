import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { PreferenceTrajectory } from "@palate/ir";
import {
  PalateStore,
  resolveGlobalStoreDir,
  resolveLayeredStores,
  retrieveBrief
} from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeTraj(overrides: Partial<PreferenceTrajectory> & { id: string }): PreferenceTrajectory {
  const { id, ...rest } = overrides;
  return {
    schemaVersion: "palate.trajectory/v1",
    id,
    recordedAt: "2026-12-18T12:00:00.000Z",
    source: { kind: "owner_correction", confidence: 0.95 },
    context: {
      productType: "web_app",
      platform: "web",
      surface: "primary",
      formFactor: "laptop",
      occasion: "editing",
      medium: "web_dom"
    },
    beforeRejected: null,
    afterKept: null,
    beforeSummary: "Before state.",
    afterSummary: "After state.",
    diff: null,
    ownerWords: "Keep interface crisp.",
    scope: { level: "platform", platform: "web", surface: "primary" },
    ontologyTags: ["layout.grouping"],
    craftConceptIds: [],
    standing: "active",
    supersededBy: null,
    synthesizedChecks: [],
    ...rest
  };
}

describe("Track 1: Layered store resolution and regime-aware retrieval anti-bleed", () => {
  it("resolves global store dir from PALATE_GLOBAL_STORE_DIR or injected homeDir without reading real home", () => {
    const fakeHome = makeTempDir("palate-home-");
    const envGlobal = makeTempDir("palate-env-global-");

    expect(resolveGlobalStoreDir({ homeDir: fakeHome, env: {} })).toBe(
      join(fakeHome, ".palate", "store")
    );
    expect(
      resolveGlobalStoreDir({
        homeDir: fakeHome,
        env: { PALATE_GLOBAL_STORE_DIR: envGlobal }
      })
    ).toBe(envGlobal);
  });

  it("merges global, workspace, and seed stores with strict workspace surface > workspace project > global > seed precedence and originLayer provenance", () => {
    const globalDir = makeTempDir("palate-global-");
    const workspaceDir = makeTempDir("palate-workspace-");

    const seedTraj = makeTraj({
      id: "traj:shared-id",
      recordedAt: "2026-12-01T10:00:00.000Z",
      ownerWords: "Seed baseline rule.",
      scope: { level: "global", platform: "web", surface: "docked_sheet" }
    });
    const seedOnly = makeTraj({
      id: "traj:seed-only",
      recordedAt: "2026-12-01T10:00:00.000Z",
      ownerWords: "Seed only trajectory.",
      scope: { level: "platform", platform: "web", surface: "docked_sheet" }
    });

    const globalTrajOverride = makeTraj({
      id: "traj:shared-id",
      recordedAt: "2026-12-05T10:00:00.000Z",
      ownerWords: "Global owner override.",
      scope: { level: "global", platform: "web", surface: "docked_sheet" }
    });
    const globalInvariant = makeTraj({
      id: "traj:global-inv",
      recordedAt: "2026-12-06T10:00:00.000Z",
      ownerWords: "Never use em dashes in UI copy.",
      scope: { level: "global", platform: "all", surface: "primary" }
    });

    const workspaceProject = makeTraj({
      id: "traj:ws-project",
      recordedAt: "2026-12-10T10:00:00.000Z",
      ownerWords: "Project-wide docked sheet spacing.",
      scope: { level: "product", platform: "web", surface: "docked_sheet" }
    });
    const workspaceSurface = makeTraj({
      id: "traj:ws-surface",
      recordedAt: "2026-12-10T10:00:00.000Z",
      ownerWords: "Surface-specific docked sheet rule.",
      scope: { level: "surface", platform: "web", surface: "docked_sheet" }
    });
    const workspaceWinsShared = makeTraj({
      id: "traj:shared-id",
      recordedAt: "2026-12-12T10:00:00.000Z",
      ownerWords: "Workspace surface wins over global and seed.",
      scope: { level: "surface", platform: "web", surface: "docked_sheet" }
    });

    const gStore = new PalateStore(globalDir);
    try {
      gStore.recordTrajectory(globalTrajOverride, "owner");
      gStore.recordTrajectory(globalInvariant, "owner");
    } finally {
      gStore.close();
    }

    const wStore = new PalateStore(workspaceDir);
    try {
      wStore.recordTrajectory(workspaceProject, "owner");
      wStore.recordTrajectory(workspaceSurface, "owner");
      wStore.recordTrajectory(workspaceWinsShared, "owner");
    } finally {
      wStore.close();
    }

    const layered = resolveLayeredStores({
      workspaceStoreDir: workspaceDir,
      globalStoreDir: globalDir,
      seed: {
        sources: [],
        skills: [],
        trajectories: [seedTraj, seedOnly],
        checks: []
      }
    });

    const byId = new Map(layered.trajectories.map((t) => [t.id, t]));
    expect(byId.get("traj:shared-id")?.ownerWords).toBe(
      "Workspace surface wins over global and seed."
    );
    expect(layered.provenance.trajectories.get("traj:shared-id")?.originLayer).toBe("workspace");
    expect(layered.provenance.trajectories.get("traj:shared-id")?.precedenceTier).toBe(
      "workspace_surface"
    );
    expect(layered.provenance.trajectories.get("traj:ws-project")?.precedenceTier).toBe(
      "workspace_project"
    );
    expect(layered.provenance.trajectories.get("traj:global-inv")?.originLayer).toBe("global");
    expect(layered.provenance.trajectories.get("traj:global-inv")?.precedenceTier).toBe(
      "global_invariant"
    );
    expect(layered.provenance.trajectories.get("traj:seed-only")?.originLayer).toBe("seed");
    expect(layered.provenance.trajectories.get("traj:seed-only")?.precedenceTier).toBe(
      "public_seed"
    );

    // Ordering respects workspace_surface > workspace_project > global_invariant > public_seed
    const rankWsSurface = layered.provenance.trajectories.get("traj:ws-surface")!.precedenceRank;
    const rankWsProject = layered.provenance.trajectories.get("traj:ws-project")!.precedenceRank;
    const rankGlobal = layered.provenance.trajectories.get("traj:global-inv")!.precedenceRank;
    const rankSeed = layered.provenance.trajectories.get("traj:seed-only")!.precedenceRank;
    expect(rankWsSurface).toBeGreaterThan(rankWsProject);
    expect(rankWsProject).toBeGreaterThan(rankGlobal);
    expect(rankGlobal).toBeGreaterThan(rankSeed);
  });

  it("blocks stark dark pro-workbench stylistic bleed into warm light consumer queries while preserving universal owner invariants", () => {
    const darkWorkbenchStyle = makeTraj({
      id: "traj:dark-workbench-chrome",
      recordedAt: "2026-12-17T12:00:00.000Z",
      context: {
        productType: "pro_workbench",
        platform: "web",
        surface: "primary_card",
        formFactor: "monitor",
        occasion: "code_debugging",
        medium: "web_dom",
        polarity: "dark",
        densityBand: "dense"
      },
      beforeSummary: "Soft light rounded consumer card with generous airy spacing.",
      afterSummary: "Stark dark obsidian workbench panel with dense 12px monospace rows and sharp 2px corners.",
      ownerWords: "Keep dark pro workbench panels stark obsidian and ultra dense with sharp corners.",
      scope: { level: "product", platform: "web", surface: "primary_card", productType: "pro_workbench" },
      ontologyTags: ["look.colour", "look.shape"]
    });

    const warmConsumerStyle = makeTraj({
      id: "traj:warm-consumer-card",
      recordedAt: "2026-12-15T12:00:00.000Z",
      context: {
        productType: "consumer_warm",
        platform: "web",
        surface: "primary_card",
        formFactor: "laptop",
        occasion: "onboarding",
        medium: "web_dom",
        polarity: "light",
        densityBand: "airy"
      },
      beforeSummary: "Harsh cramped cold table panel.",
      afterSummary: "Warm paper light consumer card with airy breathing room and generous padding.",
      ownerWords: "Give warm light consumer onboarding cards calm airy padding on paper ground.",
      scope: { level: "product", platform: "web", surface: "primary_card", productType: "consumer_warm" },
      ontologyTags: ["look.colour", "layout.space"]
    });

    const universalEmDash = makeTraj({
      id: "traj:universal-no-em-dash",
      recordedAt: "2026-12-14T12:00:00.000Z",
      context: {
        productType: "pro_workbench",
        platform: "web",
        surface: "primary_card",
        formFactor: "monitor",
        occasion: "editing",
        medium: "web_dom",
        polarity: "dark",
        densityBand: "dense"
      },
      beforeSummary: "Card subtitle used em dash separators.",
      afterSummary: "Card subtitle used clean commas with zero em dashes.",
      ownerWords: "Never use em dashes in card copy.",
      scope: { level: "global", platform: "all", surface: "primary_card" },
      ontologyTags: ["words.voice"],
      synthesizedChecks: [
        {
          id: "chk:uni-em-dash",
          trajectoryId: "traj:universal-no-em-dash",
          kind: "no_em_dash",
          medium: "web_dom",
          params: {},
          gateState: "active",
          verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
          laterKeptEvaluations: { total: 3, falseAlarms: 0 }
        }
      ]
    });

    const universalActionsAxis = makeTraj({
      id: "traj:universal-actions-axis",
      recordedAt: "2026-12-14T13:00:00.000Z",
      context: {
        productType: "pro_workbench",
        platform: "web",
        surface: "primary_card",
        formFactor: "monitor",
        occasion: "editing",
        medium: "web_dom",
        polarity: "dark",
        densityBand: "dense"
      },
      beforeSummary: "Card action buttons split across top and bottom corners.",
      afterSummary: "All card actions aligned on one single bottom action row.",
      ownerWords: "Align all card action buttons on a single axis.",
      scope: { level: "global", platform: "web", surface: "primary_card" },
      ontologyTags: ["layout.grouping"],
      synthesizedChecks: [
        {
          id: "chk:uni-axis",
          trajectoryId: "traj:universal-actions-axis",
          kind: "actions_on_one_axis",
          medium: "web_dom",
          params: {},
          gateState: "active",
          verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
          laterKeptEvaluations: { total: 2, falseAlarms: 0 }
        }
      ]
    });

    const consumerResults = retrieveBrief(
      [darkWorkbenchStyle, warmConsumerStyle, universalEmDash, universalActionsAxis],
      {
        query: "Design a warm light consumer onboarding card with clean copy and aligned action buttons",
        medium: "web_dom",
        platform: "web",
        surface: "primary_card",
        productType: "consumer_warm",
        polarity: "light",
        densityBand: "airy",
        topK: 5
      }
    );

    const ids = consumerResults.map((r) => r.trajectory.id);
    // Zero bleed from stark dark pro-workbench stylistic preference
    expect(ids).not.toContain("traj:dark-workbench-chrome");
    // Warm light consumer preference AND universal invariants are retrieved
    expect(ids).toContain("traj:warm-consumer-card");
    expect(ids).toContain("traj:universal-no-em-dash");
    expect(ids).toContain("traj:universal-actions-axis");

    // When explicitly requested via includeCrossRegime, dark workbench is included with penalty signal
    const crossResults = retrieveBrief([darkWorkbenchStyle, warmConsumerStyle], {
      query: "Design a warm light consumer card",
      medium: "web_dom",
      platform: "web",
      surface: "primary_card",
      productType: "consumer_warm",
      polarity: "light",
      densityBand: "airy",
      includeCrossRegime: true,
      topK: 5
    });
    expect(crossResults[0]!.trajectory.id).toBe("traj:warm-consumer-card");
    const darkHit = crossResults.find((r) => r.trajectory.id === "traj:dark-workbench-chrome");
    expect(darkHit).toBeDefined();
    expect(darkHit!.matchedSignals.some((s) => s.includes("regime_conflict"))).toBe(true);
  });
});
