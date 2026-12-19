import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface LocalStoreSnapshotPayload {
  isLocalStore: boolean;
  writable: boolean;
  sources: unknown[];
  skills: unknown[];
  trajectories: unknown[];
  checks: unknown[];
  craftProgress: unknown[];
}

export interface ApiJsonResponse {
  status: number;
  body: Record<string, unknown>;
}

export interface PalateStoreLike {
  updateSourceStanding(
    sourceId: string,
    standing: "taste" | "record_only" | "superseded",
    actor?: "owner" | "agent" | "dissector" | "verifier",
    fallbackIr?: unknown
  ): unknown;
  hasTrajectory(id: string): boolean;
  recordTrajectory(trajectory: unknown, actor?: "owner" | "agent" | "dissector" | "verifier"): unknown;
  supersedeTrajectory(
    targetId: string,
    supersededBy: string,
    actor?: "owner" | "agent" | "dissector" | "verifier"
  ): unknown;
  close(): void;
}

export type PalateStoreConstructor = new (storeDir: string) => PalateStoreLike;

export function readLocalStoreSnapshot(storeDir: string): LocalStoreSnapshotPayload {
  if (!fs.existsSync(storeDir)) {
    return {
      isLocalStore: false,
      writable: false,
      sources: [],
      skills: [],
      trajectories: [],
      checks: [],
      craftProgress: []
    };
  }

  const sources: unknown[] = [];
  const seenSourceIds = new Set<string>();
  const skills: unknown[] = [];
  const seenSkillIds = new Set<string>();
  const trajectories: unknown[] = [];
  const checks: unknown[] = [];
  const craftProgress: unknown[] = [];

  const dbPath = path.join(storeDir, "palate.db");
  if (fs.existsSync(dbPath)) {
    const db = new DatabaseSync(dbPath, { open: true, readOnly: true });
    try {
      for (const row of db.prepare("SELECT ir_json FROM sources_view").all() as Array<{
        ir_json: string;
      }>) {
        const parsed = JSON.parse(row.ir_json) as { source?: { id?: string } };
        if (parsed?.source?.id && !seenSourceIds.has(parsed.source.id)) {
          seenSourceIds.add(parsed.source.id);
          sources.push(parsed);
        }
      }
      for (const row of db.prepare("SELECT skill_json FROM skills_view").all() as Array<{
        skill_json: string;
      }>) {
        const parsed = JSON.parse(row.skill_json) as { sourceId?: string };
        if (parsed?.sourceId && !seenSkillIds.has(parsed.sourceId)) {
          seenSkillIds.add(parsed.sourceId);
          skills.push(parsed);
        }
      }
      for (const row of db
        .prepare("SELECT trajectory_json FROM trajectories_view ORDER BY recorded_at DESC")
        .all() as Array<{ trajectory_json: string }>) {
        trajectories.push(JSON.parse(row.trajectory_json));
      }
      for (const row of db.prepare("SELECT check_json FROM checks_view").all() as Array<{
        check_json: string;
      }>) {
        checks.push(JSON.parse(row.check_json));
      }
      for (const row of db.prepare("SELECT record_json FROM craft_progress_view").all() as Array<{
        record_json: string;
      }>) {
        craftProgress.push(JSON.parse(row.record_json));
      }
    } finally {
      db.close();
    }
  }

  for (const file of fs.readdirSync(storeDir).sort()) {
    if (!file.endsWith(".ir.json")) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(storeDir, file), "utf8")) as {
        source?: { id?: string };
      };
      if (parsed?.source?.id && !seenSourceIds.has(parsed.source.id)) {
        seenSourceIds.add(parsed.source.id);
        sources.push(parsed);
      }
    } catch {
      // Ignore malformed drop-in JSON
    }
  }

  const skillsFile = path.join(storeDir, "local-skills.json");
  if (fs.existsSync(skillsFile)) {
    try {
      const list = JSON.parse(fs.readFileSync(skillsFile, "utf8")) as Array<{ sourceId?: string }>;
      if (Array.isArray(list)) {
        for (const item of list) {
          if (item?.sourceId && !seenSkillIds.has(item.sourceId)) {
            seenSkillIds.add(item.sourceId);
            skills.push(item);
          }
        }
      }
    } catch {
      // Ignore malformed local skills JSON
    }
  }

  return {
    isLocalStore: true,
    writable: true,
    sources,
    skills,
    trajectories,
    checks,
    craftProgress
  };
}

export function handleStandingUpdate(
  storeDir: string,
  payload: Record<string, unknown>,
  StoreCtor: PalateStoreConstructor
): ApiJsonResponse {
  if (!fs.existsSync(storeDir)) {
    return {
      status: 403,
      body: {
        ok: false,
        readOnly: true,
        error: "Local store directory does not exist; running in read-only fixture mode."
      }
    };
  }

  const sourceId = typeof payload.sourceId === "string" ? payload.sourceId.trim() : "";
  const standing = payload.standing;
  if (!sourceId || (standing !== "taste" && standing !== "record_only")) {
    return {
      status: 400,
      body: {
        ok: false,
        error: "Expected sourceId and standing ('taste' or 'record_only')."
      }
    };
  }

  const store = new StoreCtor(storeDir);
  try {
    store.updateSourceStanding(sourceId, standing, "owner", payload.ir);
  } finally {
    store.close();
  }

  return {
    status: 200,
    body: {
      ok: true,
      sourceId,
      standing,
      snapshot: readLocalStoreSnapshot(storeDir)
    }
  };
}

export function handleTrajectorySupersede(
  storeDir: string,
  payload: Record<string, unknown>,
  StoreCtor: PalateStoreConstructor
): ApiJsonResponse {
  if (!fs.existsSync(storeDir)) {
    return {
      status: 403,
      body: {
        ok: false,
        readOnly: true,
        error: "Local store directory does not exist; running in read-only fixture mode."
      }
    };
  }

  const trajectoryId = typeof payload.trajectoryId === "string" ? payload.trajectoryId.trim() : "";
  const supersededBy =
    typeof payload.supersededBy === "string" && payload.supersededBy.trim().length > 0
      ? payload.supersededBy.trim()
      : "owner:manual-supersede";

  if (!trajectoryId) {
    return {
      status: 400,
      body: { ok: false, error: "Missing trajectoryId." }
    };
  }

  const store = new StoreCtor(storeDir);
  try {
    if (!store.hasTrajectory(trajectoryId) && payload.trajectory) {
      store.recordTrajectory(payload.trajectory, "owner");
    }
    store.supersedeTrajectory(trajectoryId, supersededBy, "owner");
  } finally {
    store.close();
  }

  return {
    status: 200,
    body: {
      ok: true,
      trajectoryId,
      supersededBy,
      snapshot: readLocalStoreSnapshot(storeDir)
    }
  };
}
