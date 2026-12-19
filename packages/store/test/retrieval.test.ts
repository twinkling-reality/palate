import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { PreferenceTrajectory } from "@palate/ir";
import {
  PalateStore,
  exportDpoPairsJsonl,
  hydrateLocalStoreSnapshot,
  retrieveRelevantTrajectories
} from "../src/index.js";

const tempDirs: string[] = [];

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "palate-store-ret-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeTraj(
  id: string,
  surface: string,
  platform: string,
  beforeSummary: string,
  afterSummary: string,
  ownerWords: string,
  ontologyTags: string[]
): PreferenceTrajectory {
  return {
    schemaVersion: "palate.trajectory/v1",
    id,
    recordedAt: "2026-12-18T12:00:00.000Z",
    source: { kind: "owner_correction", confidence: 0.92 },
    context: {
      productType: "dev_tool",
      platform,
      surface,
      formFactor: "laptop",
      occasion: "inspect"
    },
    beforeRejected: null,
    afterKept: null,
    beforeSummary,
    afterSummary,
    diff: null,
    ownerWords,
    scope: { level: "platform", platform, surface },
    ontologyTags,
    craftConceptIds: [],
    standing: "active",
    supersededBy: null,
    synthesizedChecks: [
      {
        id: `chk:${id}`,
        trajectoryId: id,
        kind: "opens_beside",
        params: {},
        gateState: "active",
        verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
        laterKeptEvaluations: { total: 0, falseAlarms: 0 }
      }
    ]
  };
}

describe("@palate/store retrieval, auto-narrowing, DPO export, and hydration", () => {
  it("ranks concrete active trajectories by context, platform, surface, ontology tags, and task overlap", () => {
    const dir = makeDir();
    const store = new PalateStore(dir);

    store.recordTrajectory(
      makeTraj(
        "traj:side-sheet",
        "inspector_drawer",
        "web",
        "Clicking a node expanded details inline and shifted reading lines down 400px.",
        "Clicking a node opens a flat white docked side sheet with 0px shift.",
        "Open details beside the main view without covering it.",
        ["information.disclosure", "behaviour.overlays"]
      )
    );
    store.recordTrajectory(
      makeTraj(
        "traj:ios-splash",
        "boot_screen",
        "ios",
        "Square opaque box behind the splash mark.",
        "Transparent cutout mark matched seamlessly to the opening canvas.",
        "Remove the square box behind the mark.",
        ["look.brand_identity"]
      )
    );

    const hits = retrieveRelevantTrajectories(store.listTrajectories(), {
      query: "Build an inspector drawer that opens node details beside the canvas",
      platform: "web",
      surface: "inspector_drawer",
      ontologyTags: ["information.disclosure"],
      topK: 2
    });

    expect(hits[0]?.trajectory.id).toBe("traj:side-sheet");
    expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score);
    store.close();
  });

  it("auto-narrows a platform-scoped check on first later false alarm and detaches on second", () => {
    const dir = makeDir();
    const store = new PalateStore(dir);

    store.recordTrajectory(
      makeTraj(
        "traj:narrow-me",
        "inspector_drawer",
        "web",
        "Details expanded inline.",
        "Details opened beside.",
        "Open beside.",
        ["information.disclosure"]
      )
    );

    store.recordLaterKeptEvaluation("chk:traj:narrow-me", true);
    expect(store.listChecks()[0]?.gateState).toBe("active");

    store.recordLaterKeptEvaluation("chk:traj:narrow-me", false);
    const afterFirstFalseAlarm = store.listChecks()[0]!;
    expect(afterFirstFalseAlarm.gateState).toBe("narrowed");
    expect(afterFirstFalseAlarm.scopeLevel).toBe("surface");
    expect(afterFirstFalseAlarm.laterKeptEvaluations.falseAlarms).toBe(1);

    store.recordLaterKeptEvaluation("chk:traj:narrow-me", false);
    const afterSecondFalseAlarm = store.listChecks()[0]!;
    expect(afterSecondFalseAlarm.gateState).toBe("detached");
    expect(store.listChecks({ activeOnly: true })).toHaveLength(0);
    store.close();
  });

  it("exports sanitized DPO preference pairs JSONL and hydrates .palate/store snapshots", () => {
    const dir = makeDir();
    const store = new PalateStore(dir);
    store.recordTrajectory(
      makeTraj(
        "traj:dpo-1",
        "inspector_drawer",
        "web",
        "Modal dialog dimmed and covered the main view.",
        "Docked white side panel sits beside the view with zero overlap.",
        "Never cover the main view with a modal.",
        ["behaviour.overlays"]
      )
    );
    store.close();

    // Also add a legacy local-skills.json to test seamless hydration
    writeFileSync(join(dir, "local-skills.json"), "[]", "utf8");

    const snapshot = hydrateLocalStoreSnapshot(dir);
    expect(snapshot.isLocalStore).toBe(true);
    expect(snapshot.trajectories).toHaveLength(1);
    expect(snapshot.checks).toHaveLength(1);

    const jsonl = exportDpoPairsJsonl(snapshot.trajectories);
    const lines = jsonl.trim().split("\n");
    expect(lines).toHaveLength(1);
    const pair = JSON.parse(lines[0]!) as {
      prompt: string;
      chosen: string;
      rejected: string;
      metadata: { trajectoryId: string };
    };
    expect(pair.chosen).toContain("Docked white side panel");
    expect(pair.rejected).toContain("Modal dialog dimmed");
    expect(pair.metadata.trajectoryId).toBe("traj:dpo-1");
  });

  it("supports cross-medium trajectory retrieval, auto-narrowing, DPO export, and source standing updates", () => {
    const dir = makeDir();
    const store = new PalateStore(dir);

    const audioTraj: PreferenceTrajectory = {
      schemaVersion: "palate.trajectory/v1",
      id: "traj:audio:ducking",
      recordedAt: "2026-12-18T14:00:00.000Z",
      source: { kind: "owner_correction", confidence: 0.96 },
      context: {
        productType: "podcast_master",
        platform: "audio_daw",
        surface: "master_bus",
        formFactor: "monitor",
        occasion: "mastering",
        medium: "audio_mix"
      },
      beforeRejected: null,
      afterKept: null,
      beforeSummary: "Music bed sat only 5 dB below speech.",
      afterSummary: "Music bed ducked 14 dB below speech at -16 LUFS.",
      diff: null,
      ownerWords: "Duck background music at least 12 dB under narration.",
      scope: { level: "platform", platform: "audio_daw", surface: "master_bus" },
      ontologyTags: ["sound"],
      craftConceptIds: [],
      standing: "active",
      supersededBy: null,
      synthesizedChecks: [
        {
          id: "chk:audio:duck",
          trajectoryId: "traj:audio:ducking",
          kind: "speech_music_ducking_db",
          medium: "audio_mix",
          params: { minSeparationDb: 12 },
          gateState: "active",
          verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
          laterKeptEvaluations: { total: 0, falseAlarms: 0 }
        }
      ]
    };

    const webTraj = makeTraj(
      "traj:web:sheet",
      "docked_sheet",
      "web",
      "Modal covered canvas.",
      "Docked sheet sits beside canvas.",
      "Open beside canvas.",
      ["information.disclosure"]
    );

    store.recordTrajectory(webTraj);
    store.recordTrajectory(audioTraj);

    const audioOnly = store.listTrajectories({ medium: "audio_mix" });
    expect(audioOnly.map((t) => t.id)).toEqual(["traj:audio:ducking"]);

    const retrieved = retrieveRelevantTrajectories(store.listTrajectories(), {
      query: "Duck music below voiceover",
      medium: "audio_mix",
      topK: 2
    });
    expect(retrieved[0]?.trajectory.id).toBe("traj:audio:ducking");
    expect(retrieved[0]?.matchedSignals).toContain("medium:audio_mix");

    // Auto-narrow and detach cross-medium check on later kept false alarms
    store.recordLaterKeptEvaluation("chk:audio:duck", false);
    const narrowed = store.listChecks().find((c) => c.id === "chk:audio:duck")!;
    expect(narrowed.gateState).toBe("narrowed");
    expect(narrowed.scopeLevel).toBe("surface");

    store.recordLaterKeptEvaluation("chk:audio:duck", false);
    const detached = store.listChecks().find((c) => c.id === "chk:audio:duck")!;
    expect(detached.gateState).toBe("detached");

    const dpo = exportDpoPairsJsonl([audioTraj]);
    const parsed = JSON.parse(dpo.trim()) as {
      prompt: string;
      metadata: { medium: string };
    };
    expect(parsed.metadata.medium).toBe("audio_mix");
    expect(parsed.prompt).toContain("medium=audio_mix");

    // Standing update appends a hash-chained event and survives rebuild
    store.updateSourceStanding("src:demo", "record_only", "owner");
    expect(store.verifyLedgerIntegrity().ok).toBe(true);
    store.close();
  });
});
