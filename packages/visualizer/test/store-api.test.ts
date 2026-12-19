import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { parsePreferenceTrajectory } from "@palate/ir";
import { PalateStore } from "@palate/store";
import {
  handleStandingUpdate,
  handleTrajectorySupersede,
  readLocalStoreSnapshot
} from "../server/localStoreApi.js";
import linearJson from "../../../fixtures/dissections/linear.ir.json";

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

describe("@palate/visualizer local store API endpoints", () => {
  it("stays gracefully read-only when .palate/store/ does not exist", () => {
    const missingDir = join(tmpdir(), `palate-missing-${Date.now()}`);
    const snap = readLocalStoreSnapshot(missingDir);
    expect(snap.isLocalStore).toBe(false);
    expect(snap.writable).toBe(false);

    const standingRes = handleStandingUpdate(
      missingDir,
      {
        sourceId: "src:linear",
        standing: "record_only"
      },
      PalateStore
    );
    expect(standingRes.status).toBe(403);
    expect(standingRes.body.readOnly).toBe(true);

    const supRes = handleTrajectorySupersede(
      missingDir,
      {
        trajectoryId: "traj:public:actions-one-axis"
      },
      PalateStore
    );
    expect(supRes.status).toBe(403);
    expect(supRes.body.readOnly).toBe(true);
  });

  it("writes standing toggles and trajectory supersessions safely through PalateStore WAL ledger", () => {
    const storeDir = makeTempDir("palate-vis-api-");
    const store = new PalateStore(storeDir);
    const traj = parsePreferenceTrajectory({
      schemaVersion: "palate.trajectory/v1",
      id: "traj:local:test-1",
      recordedAt: "2026-12-18T15:00:00.000Z",
      source: { kind: "owner_correction", confidence: 1 },
      context: {
        productType: "workspace",
        platform: "web",
        surface: "docked_sheet",
        formFactor: "laptop",
        occasion: "review",
        medium: "web_dom"
      },
      beforeRejected: null,
      afterKept: null,
      beforeSummary: "Before state",
      afterSummary: "After state",
      diff: null,
      ownerWords: "Keep controls flat.",
      scope: { level: "surface", platform: "web", surface: "docked_sheet" },
      ontologyTags: ["layout.grouping"],
      craftConceptIds: [],
      standing: "active",
      supersededBy: null,
      synthesizedChecks: [
        {
          id: "chk:local:1",
          trajectoryId: "traj:local:test-1",
          kind: "no_em_dash",
          medium: "web_dom",
          params: {},
          gateState: "active",
          verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
          laterKeptEvaluations: { total: 0, falseAlarms: 0 }
        }
      ]
    });
    store.recordTrajectory(traj, "owner");
    store.close();

    const standingRes = handleStandingUpdate(
      storeDir,
      {
        sourceId: "src:linear",
        standing: "record_only",
        ir: linearJson
      },
      PalateStore
    );
    expect(standingRes.status).toBe(200);
    expect(standingRes.body.ok).toBe(true);

    const supRes = handleTrajectorySupersede(
      storeDir,
      {
        trajectoryId: "traj:local:test-1",
        supersededBy: "owner:superseded"
      },
      PalateStore
    );
    expect(supRes.status).toBe(200);
    expect(supRes.body.ok).toBe(true);

    const snap = readLocalStoreSnapshot(storeDir);
    expect(snap.isLocalStore).toBe(true);
    expect(snap.writable).toBe(true);
    expect(snap.ledgerHealth?.chainVerified).toBe(true);
    expect(snap.ledgerHealth?.eventCount).toBeGreaterThanOrEqual(3);
    const linear = (snap.sources as Array<{ source: { id: string; standing: string } }>).find(
      (s) => s.source.id === "src:linear"
    );
    expect(linear?.source.standing).toBe("record_only");

    const updatedTraj = (
      snap.trajectories as Array<{ id: string; standing: string; originLayer?: string }>
    ).find((t) => t.id === "traj:local:test-1");
    expect(updatedTraj?.standing).toBe("superseded");
    expect(updatedTraj?.originLayer).toBe("workspace");

    const verifyStore = new PalateStore(storeDir);
    expect(verifyStore.verifyLedgerIntegrity().ok).toBe(true);
    const detachedCheck = verifyStore.listChecks().find((c) => c.id === "chk:local:1");
    expect(detachedCheck?.gateState).toBe("detached");
    verifyStore.close();

    // Tampering with ledger_events is surfaced in snapshot ledgerHealth
    const rawDb = new DatabaseSync(join(storeDir, "palate.db"));
    rawDb
      .prepare("UPDATE ledger_events SET payload_json = ? WHERE seq = 1")
      .run(JSON.stringify({ tampered: true }));
    rawDb.close();
    const brokenSnap = readLocalStoreSnapshot(storeDir);
    expect(brokenSnap.ledgerHealth?.chainVerified).toBe(false);
    expect(brokenSnap.ledgerHealth?.brokenAtSeq).toBe(1);
  });
});
