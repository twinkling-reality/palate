import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  TASTE_AXIS_IDS,
  advanceCraftStage,
  classifyTrajectoryRegime,
  parseDesignIR,
  parsePreferenceTrajectory,
  resolveTrajectoryMedium,
  SkillArtifactSchema,
  type AcceptanceGatedCheck,
  type CraftProgressRecord,
  type CraftStage,
  type DesignIR,
  type MediumKind,
  type PreferenceTrajectory,
  type SkillArtifact,
  type Standing,
  type TasteAxisId,
  type TasteAxisPosterior,
  type TastePosteriorState
} from "@palate/ir";

export type LedgerActor = "owner" | "agent" | "dissector" | "verifier";

export type LedgerEventKind =
  | "source_ingested"
  | "source_standing_updated"
  | "skill_ingested"
  | "trajectory_recorded"
  | "trajectory_superseded"
  | "check_evaluated"
  | "craft_progressed";

export interface LedgerEvent {
  seq: number;
  eventId: string;
  occurredAt: string;
  kind: LedgerEventKind;
  actor: LedgerActor;
  payloadJson: string;
  prevHash: string;
  hash: string;
}

export interface LedgerIntegrityReport {
  ok: boolean;
  eventCount: number;
  headHash: string;
  brokenAtSeq?: number;
  brokenAtIndex?: number;
  brokenEventId?: string;
  expectedHash?: string;
  actualHash?: string;
  reason?: string;
}

export interface StoreHealthAxisSummary {
  mean: number;
  variance: number;
  certainty: number;
  comparisons: number;
}

export interface StoreHealthReport {
  storeDir: string;
  dbPath: string;
  exists: boolean;
  integrity: LedgerIntegrityReport;
  events: number;
  sources: {
    total: number;
    active: number;
    superseded: number;
  };
  skills: number;
  trajectories: {
    total: number;
    active: number;
    superseded: number;
  };
  regimes: {
    count: number;
    byKey: Record<string, number>;
  };
  checks: {
    total: number;
    active: number;
    narrowed: number;
    detached: number;
    pending: number;
  };
  posterior: {
    initialized: boolean;
    totalComparisons: number;
    meanCertainty: number;
    byAxis: Record<TasteAxisId, StoreHealthAxisSummary>;
  };
  modelUsage: ModelUsageSummary;
}

export interface WatcherOffsetState {
  fileKey: string;
  byteOffset: number;
  fileSize: number;
  humanTurnCount: number;
  processedTurnIds: string[];
  updatedAt: string;
}

export type ModelUsageTier = "tier0" | "tier1" | "tier2" | "tier3";

export interface ModelUsageLogInput {
  recordedAt?: string;
  tier: ModelUsageTier;
  preset?: string | null;
  model: string;
  operation: string;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
  latencyMs?: number;
  isLocal: boolean;
}

export interface ModelUsageLogRecord extends Required<Omit<ModelUsageLogInput, "preset">> {
  id: number;
  preset: string | null;
}

export interface ModelUsageSummary {
  totalCalls: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  remoteSpendUsd: number;
  byTier: Partial<
    Record<
      ModelUsageTier,
      {
        calls: number;
        promptTokens: number;
        completionTokens: number;
        costUsd: number;
      }
    >
  >;
}

const GENESIS_HASH = "0".repeat(64);

function hashEvent(
  eventId: string,
  occurredAt: string,
  kind: LedgerEventKind,
  actor: LedgerActor,
  payloadJson: string,
  prevHash: string
): string {
  return createHash("sha256")
    .update(`${prevHash}|${eventId}|${occurredAt}|${kind}|${actor}|${payloadJson}`)
    .digest("hex");
}

export class PalateStore {
  readonly storeDir: string;
  readonly dbPath: string;
  readonly jsonlPath: string;
  protected readonly db: DatabaseSync;

  constructor(storeDir: string) {
    this.storeDir = storeDir;
    mkdirSync(storeDir, { recursive: true });
    this.dbPath = join(storeDir, "palate.db");
    this.jsonlPath = join(storeDir, "ledger.jsonl");
    this.db = new DatabaseSync(this.dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS ledger_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL UNIQUE,
        occurred_at TEXT NOT NULL,
        kind TEXT NOT NULL,
        actor TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        hash TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sources_view (
        source_id TEXT PRIMARY KEY,
        standing TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        ir_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS skills_view (
        source_id TEXT PRIMARY KEY,
        standing TEXT NOT NULL,
        skill_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS trajectories_view (
        id TEXT PRIMARY KEY,
        recorded_at TEXT NOT NULL,
        platform TEXT NOT NULL,
        surface TEXT NOT NULL,
        standing TEXT NOT NULL,
        superseded_by TEXT,
        trajectory_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS checks_view (
        id TEXT PRIMARY KEY,
        trajectory_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        gate_state TEXT NOT NULL,
        scope_level TEXT NOT NULL,
        scope_platform TEXT NOT NULL,
        scope_surface TEXT,
        check_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS craft_progress_view (
        concept_id TEXT PRIMARY KEY,
        stage TEXT NOT NULL,
        record_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS watcher_offsets (
        file_key TEXT PRIMARY KEY,
        byte_offset INTEGER NOT NULL,
        file_size INTEGER NOT NULL,
        human_turn_count INTEGER NOT NULL DEFAULT 0,
        processed_turn_ids_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS model_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        recorded_at TEXT NOT NULL,
        tier TEXT NOT NULL,
        preset TEXT,
        model TEXT NOT NULL,
        operation TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL,
        completion_tokens INTEGER NOT NULL,
        estimated_cost_usd REAL NOT NULL,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        is_local INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS taste_posterior (
        axis TEXT PRIMARY KEY,
        mean REAL NOT NULL,
        variance REAL NOT NULL,
        comparisons INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
    `);
  }

  protected getHeadHash(): string {
    const row = this.db
      .prepare("SELECT hash FROM ledger_events ORDER BY seq DESC LIMIT 1")
      .get() as { hash: string } | undefined;
    return row ? row.hash : GENESIS_HASH;
  }

  protected appendEvent(
    kind: LedgerEventKind,
    actor: LedgerActor,
    payload: unknown,
    occurredAt = new Date().toISOString()
  ): LedgerEvent {
    const eventId = `evt:${randomUUID()}`;
    const payloadJson = JSON.stringify(payload);
    const prevHash = this.getHeadHash();
    const hash = hashEvent(eventId, occurredAt, kind, actor, payloadJson, prevHash);

    const stmt = this.db.prepare(
      `INSERT INTO ledger_events (event_id, occurred_at, kind, actor, payload_json, prev_hash, hash)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    const result = stmt.run(eventId, occurredAt, kind, actor, payloadJson, prevHash, hash);
    const seq = Number(result.lastInsertRowid);
    const event: LedgerEvent = {
      seq,
      eventId,
      occurredAt,
      kind,
      actor,
      payloadJson,
      prevHash,
      hash
    };

    appendFileSync(this.jsonlPath, `${JSON.stringify(event)}\n`, "utf8");
    this.applyEventToViews(event);
    return event;
  }

  protected applyEventToViews(event: LedgerEvent): void {
    const payload = JSON.parse(event.payloadJson) as Record<string, unknown>;

    switch (event.kind) {
      case "source_ingested": {
        const ir = parseDesignIR(payload.ir);
        this.db
          .prepare(
            `INSERT INTO sources_view (source_id, standing, captured_at, ir_json)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(source_id) DO UPDATE SET
               standing = excluded.standing,
               captured_at = excluded.captured_at,
               ir_json = excluded.ir_json`
          )
          .run(ir.source.id, ir.source.standing, ir.source.capturedAt, JSON.stringify(ir));
        break;
      }

      case "source_standing_updated": {
        const sourceId = String(payload.sourceId);
        const standing = String(payload.standing) as Standing;
        const existing = this.db
          .prepare("SELECT ir_json FROM sources_view WHERE source_id = ?")
          .get(sourceId) as { ir_json: string } | undefined;
        if (existing) {
          const parsed = parseDesignIR(JSON.parse(existing.ir_json));
          const updated: DesignIR = {
            ...parsed,
            source: {
              ...parsed.source,
              standing
            }
          };
          this.db
            .prepare("UPDATE sources_view SET standing = ?, ir_json = ? WHERE source_id = ?")
            .run(standing, JSON.stringify(updated), sourceId);
        } else if (payload.ir) {
          const parsed = parseDesignIR(payload.ir);
          const updated: DesignIR = {
            ...parsed,
            source: {
              ...parsed.source,
              standing
            }
          };
          this.db
            .prepare(
              `INSERT INTO sources_view (source_id, standing, captured_at, ir_json)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(source_id) DO UPDATE SET
                 standing = excluded.standing,
                 ir_json = excluded.ir_json`
            )
            .run(updated.source.id, standing, updated.source.capturedAt, JSON.stringify(updated));
        }
        break;
      }

      case "skill_ingested": {
        const skill = SkillArtifactSchema.parse(payload.skill);
        this.db
          .prepare(
            `INSERT INTO skills_view (source_id, standing, skill_json)
             VALUES (?, ?, ?)
             ON CONFLICT(source_id) DO UPDATE SET
               standing = excluded.standing,
               skill_json = excluded.skill_json`
          )
          .run(skill.sourceId, skill.standing, JSON.stringify(skill));
        break;
      }

      case "trajectory_recorded": {
        const traj = parsePreferenceTrajectory(payload.trajectory);
        this.db
          .prepare(
            `INSERT INTO trajectories_view (id, recorded_at, platform, surface, standing, superseded_by, trajectory_json)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               recorded_at = excluded.recorded_at,
               platform = excluded.platform,
               surface = excluded.surface,
               standing = excluded.standing,
               superseded_by = excluded.superseded_by,
               trajectory_json = excluded.trajectory_json`
          )
          .run(
            traj.id,
            traj.recordedAt,
            traj.context.platform,
            traj.context.surface,
            traj.standing,
            traj.supersededBy,
            JSON.stringify(traj)
          );

        for (const check of traj.synthesizedChecks) {
          this.db
            .prepare(
              `INSERT INTO checks_view (id, trajectory_id, kind, gate_state, scope_level, scope_platform, scope_surface, check_json)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 gate_state = excluded.gate_state,
                 scope_level = excluded.scope_level,
                 scope_platform = excluded.scope_platform,
                 scope_surface = excluded.scope_surface,
                 check_json = excluded.check_json`
            )
            .run(
              check.id,
              check.trajectoryId,
              check.kind,
              check.gateState,
              traj.scope.level,
              traj.scope.platform,
              traj.scope.surface ?? traj.context.surface,
              JSON.stringify(check)
            );
        }
        break;
      }

      case "trajectory_superseded": {
        const targetId = String(payload.targetId);
        const supersededBy = String(payload.supersededBy);
        const existing = this.db
          .prepare("SELECT trajectory_json FROM trajectories_view WHERE id = ?")
          .get(targetId) as { trajectory_json: string } | undefined;
        if (existing) {
          const parsed = parsePreferenceTrajectory(JSON.parse(existing.trajectory_json));
          const updated: PreferenceTrajectory = {
            ...parsed,
            standing: "superseded",
            supersededBy
          };
          this.db
            .prepare(
              `UPDATE trajectories_view
               SET standing = ?, superseded_by = ?, trajectory_json = ?
               WHERE id = ?`
            )
            .run("superseded", supersededBy, JSON.stringify(updated), targetId);

          // Detach checks owned by superseded trajectories
          const checkRows = this.db
            .prepare("SELECT id, check_json FROM checks_view WHERE trajectory_id = ?")
            .all(targetId) as Array<{ id: string; check_json: string }>;
          for (const row of checkRows) {
            const chk = JSON.parse(row.check_json) as AcceptanceGatedCheck;
            const detached: AcceptanceGatedCheck = { ...chk, gateState: "detached" };
            this.db
              .prepare("UPDATE checks_view SET gate_state = ?, check_json = ? WHERE id = ?")
              .run("detached", JSON.stringify(detached), row.id);
          }
        }
        break;
      }

      case "check_evaluated": {
        const checkId = String(payload.checkId);
        const passed = Boolean(payload.passed);
        const evaluatedAt = String(payload.evaluatedAt ?? event.occurredAt);
        const row = this.db
          .prepare("SELECT scope_level, check_json FROM checks_view WHERE id = ?")
          .get(checkId) as { scope_level: string; check_json: string } | undefined;
        if (row) {
          const chk = JSON.parse(row.check_json) as AcceptanceGatedCheck;
          const total = chk.laterKeptEvaluations.total + 1;
          const falseAlarms = chk.laterKeptEvaluations.falseAlarms + (passed ? 0 : 1);
          let nextState = chk.gateState;
          let nextScope = row.scope_level;

          if (!passed) {
            // Auto-narrow broad scope on first false alarm; detach if already surface-scoped or repeated false alarm
            if (chk.gateState === "active" && row.scope_level !== "surface") {
              nextState = "narrowed";
              nextScope = "surface";
            } else {
              nextState = "detached";
            }
          }

          const updated: AcceptanceGatedCheck = {
            ...chk,
            gateState: nextState,
            laterKeptEvaluations: {
              total,
              falseAlarms,
              lastEvaluatedAt: evaluatedAt
            }
          };
          this.db
            .prepare(
              `UPDATE checks_view
               SET gate_state = ?, scope_level = ?, check_json = ?
               WHERE id = ?`
            )
            .run(nextState, nextScope, JSON.stringify(updated), checkId);
        }
        break;
      }

      case "craft_progressed": {
        const conceptId = String(payload.conceptId);
        const observedStage = payload.stage as CraftStage;
        const trajectoryId = typeof payload.trajectoryId === "string" ? payload.trajectoryId : undefined;
        const existing = this.db
          .prepare("SELECT record_json FROM craft_progress_view WHERE concept_id = ?")
          .get(conceptId) as { record_json: string } | undefined;

        const prev: CraftProgressRecord = existing
          ? (JSON.parse(existing.record_json) as CraftProgressRecord)
          : { conceptId, stage: "unseen", evidenceTrajectoryIds: [] };

        const nextStage = advanceCraftStage(prev.stage, observedStage);
        const evidence = trajectoryId && !prev.evidenceTrajectoryIds.includes(trajectoryId)
          ? [...prev.evidenceTrajectoryIds, trajectoryId]
          : prev.evidenceTrajectoryIds;

        const updated: CraftProgressRecord = {
          ...prev,
          stage: nextStage,
          evidenceTrajectoryIds: evidence,
          ...(observedStage === "met" && !prev.metAt ? { metAt: event.occurredAt } : {}),
          ...(observedStage === "guided" && !prev.guidedAt ? { guidedAt: event.occurredAt } : {}),
          ...(observedStage === "unaided" && !prev.unaidedAt ? { unaidedAt: event.occurredAt } : {}),
          ...(observedStage === "explained" && !prev.explainedAt ? { explainedAt: event.occurredAt } : {})
        };

        this.db
          .prepare(
            `INSERT INTO craft_progress_view (concept_id, stage, record_json)
             VALUES (?, ?, ?)
             ON CONFLICT(concept_id) DO UPDATE SET
               stage = excluded.stage,
               record_json = excluded.record_json`
          )
          .run(conceptId, updated.stage, JSON.stringify(updated));
        break;
      }
    }
  }

  recordSource(ir: DesignIR, actor: LedgerActor = "dissector"): LedgerEvent {
    const validated = parseDesignIR(ir);
    return this.appendEvent("source_ingested", actor, { ir: validated }, validated.source.capturedAt);
  }

  updateSourceStanding(
    sourceId: string,
    standing: Standing,
    actor: LedgerActor = "owner",
    fallbackIr?: DesignIR,
    occurredAt?: string
  ): LedgerEvent {
    const payload = fallbackIr
      ? { sourceId, standing, ir: parseDesignIR(fallbackIr) }
      : { sourceId, standing };
    return this.appendEvent("source_standing_updated", actor, payload, occurredAt);
  }

  recordSkill(skill: SkillArtifact, actor: LedgerActor = "dissector"): LedgerEvent {
    const validated = SkillArtifactSchema.parse(skill);
    return this.appendEvent("skill_ingested", actor, { skill: validated });
  }

  recordTrajectory(
    trajectory: PreferenceTrajectory,
    actor: LedgerActor = "owner",
    options?: { supersedesId?: string }
  ): LedgerEvent {
    const validated = parsePreferenceTrajectory(trajectory);
    const evt = this.appendEvent(
      "trajectory_recorded",
      actor,
      { trajectory: validated },
      validated.recordedAt
    );
    if (options?.supersedesId) {
      this.supersedeTrajectory(options.supersedesId, validated.id, actor, validated.recordedAt);
    }
    return evt;
  }

  supersedeTrajectory(
    targetId: string,
    supersededBy: string,
    actor: LedgerActor = "owner",
    occurredAt?: string
  ): LedgerEvent {
    return this.appendEvent(
      "trajectory_superseded",
      actor,
      { targetId, supersededBy },
      occurredAt
    );
  }

  recordLaterKeptEvaluation(
    checkId: string,
    passed: boolean,
    actor: LedgerActor = "verifier",
    evaluatedAt = new Date().toISOString()
  ): LedgerEvent {
    return this.appendEvent(
      "check_evaluated",
      actor,
      { checkId, passed, evaluatedAt },
      evaluatedAt
    );
  }

  recordCraftProgress(
    conceptId: string,
    stage: CraftStage,
    trajectoryId?: string,
    actor: LedgerActor = "owner",
    occurredAt?: string
  ): LedgerEvent {
    return this.appendEvent(
      "craft_progressed",
      actor,
      { conceptId, stage, trajectoryId },
      occurredAt
    );
  }

  verifyLedgerIntegrity(): LedgerIntegrityReport {
    const rows = this.db
      .prepare(
        `SELECT seq, event_id, occurred_at, kind, actor, payload_json, prev_hash, hash
         FROM ledger_events ORDER BY seq ASC`
      )
      .all() as Array<{
      seq: number;
      event_id: string;
      occurred_at: string;
      kind: LedgerEventKind;
      actor: LedgerActor;
      payload_json: string;
      prev_hash: string;
      hash: string;
    }>;

    let expectedPrev = GENESIS_HASH;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      if (row.prev_hash !== expectedPrev) {
        return {
          ok: false,
          eventCount: rows.length,
          headHash: expectedPrev,
          brokenAtSeq: row.seq,
          brokenAtIndex: i,
          brokenEventId: row.event_id,
          expectedHash: expectedPrev,
          actualHash: row.prev_hash,
          reason: `prev_hash mismatch at index ${i} (seq ${row.seq})`
        };
      }
      const recomputed = hashEvent(
        row.event_id,
        row.occurred_at,
        row.kind,
        row.actor,
        row.payload_json,
        row.prev_hash
      );
      if (recomputed !== row.hash) {
        return {
          ok: false,
          eventCount: rows.length,
          headHash: expectedPrev,
          brokenAtSeq: row.seq,
          brokenAtIndex: i,
          brokenEventId: row.event_id,
          expectedHash: recomputed,
          actualHash: row.hash,
          reason: `hash mismatch at index ${i} (seq ${row.seq})`
        };
      }
      expectedPrev = row.hash;
    }

    return {
      ok: true,
      eventCount: rows.length,
      headHash: expectedPrev
    };
  }

  verifyLedgerChain(): LedgerIntegrityReport {
    return this.verifyLedgerIntegrity();
  }

  inspectStoreHealth(): StoreHealthReport {
    const integrity = this.verifyLedgerChain();
    const allSources = this.listSources({ includeSuperseded: true });
    const activeSources = allSources.filter((s) => s.source.standing !== "superseded");
    const allSkills = this.listSkills();
    const allTrajectories = this.listTrajectories({ includeSuperseded: true });
    const activeTrajectories = allTrajectories.filter((t) => t.standing === "active");
    const supersededTrajectories = allTrajectories.length - activeTrajectories.length;

    const regimeCounts: Record<string, number> = {};
    for (const traj of activeTrajectories) {
      const regime = classifyTrajectoryRegime(traj);
      regimeCounts[regime.key] = (regimeCounts[regime.key] ?? 0) + 1;
    }

    const allChecks = this.listChecks({ activeOnly: false });
    let activeChecks = 0;
    let narrowedChecks = 0;
    let detachedChecks = 0;
    let pendingChecks = 0;
    for (const chk of allChecks) {
      if (chk.gateState === "active") activeChecks++;
      else if (chk.gateState === "narrowed") narrowedChecks++;
      else if (chk.gateState === "detached") detachedChecks++;
      else pendingChecks++;
    }

    const posteriorState = this.getTastePosterior();
    const PRIOR_VAR = 0.12;
    const byAxis = {} as Record<TasteAxisId, StoreHealthAxisSummary>;
    let certaintySum = 0;
    for (const axis of TASTE_AXIS_IDS) {
      const entry = posteriorState?.axes[axis];
      const variance = entry?.variance ?? PRIOR_VAR;
      const mean = entry?.mean ?? 0.5;
      const comparisons = entry?.comparisons ?? 0;
      const ratio = Math.sqrt(Math.max(0, variance)) / Math.sqrt(PRIOR_VAR);
      const certainty = Math.round(Math.max(0, Math.min(1, 1 - ratio)) * 10000) / 10000;
      certaintySum += certainty;
      byAxis[axis] = { mean, variance, certainty, comparisons };
    }
    const meanCertainty = Math.round((certaintySum / TASTE_AXIS_IDS.length) * 10000) / 10000;

    return {
      storeDir: this.storeDir,
      dbPath: this.dbPath,
      exists: true,
      integrity,
      events: integrity.eventCount,
      sources: {
        total: allSources.length,
        active: activeSources.length,
        superseded: allSources.length - activeSources.length
      },
      skills: allSkills.length,
      trajectories: {
        total: allTrajectories.length,
        active: activeTrajectories.length,
        superseded: supersededTrajectories
      },
      regimes: {
        count: Object.keys(regimeCounts).length,
        byKey: regimeCounts
      },
      checks: {
        total: allChecks.length,
        active: activeChecks,
        narrowed: narrowedChecks,
        detached: detachedChecks,
        pending: pendingChecks
      },
      posterior: {
        initialized: posteriorState !== null,
        totalComparisons: posteriorState?.totalComparisons ?? 0,
        meanCertainty,
        byAxis
      },
      modelUsage: this.getModelUsageSummary()
    };
  }

  rebuildMaterializedViews(): void {
    this.db.exec(`
      DELETE FROM sources_view;
      DELETE FROM skills_view;
      DELETE FROM trajectories_view;
      DELETE FROM checks_view;
      DELETE FROM craft_progress_view;
    `);
    const rows = this.db
      .prepare(
        `SELECT seq, event_id, occurred_at, kind, actor, payload_json, prev_hash, hash
         FROM ledger_events ORDER BY seq ASC`
      )
      .all() as Array<{
      seq: number;
      event_id: string;
      occurred_at: string;
      kind: LedgerEventKind;
      actor: LedgerActor;
      payload_json: string;
      prev_hash: string;
      hash: string;
    }>;

    for (const row of rows) {
      this.applyEventToViews({
        seq: row.seq,
        eventId: row.event_id,
        occurredAt: row.occurred_at,
        kind: row.kind,
        actor: row.actor,
        payloadJson: row.payload_json,
        prevHash: row.prev_hash,
        hash: row.hash
      });
    }
  }

  listSources(options?: { includeSuperseded?: boolean }): DesignIR[] {
    const rows = options?.includeSuperseded
      ? (this.db.prepare("SELECT ir_json FROM sources_view ORDER BY captured_at DESC").all() as Array<{
          ir_json: string;
        }>)
      : (this.db
          .prepare("SELECT ir_json FROM sources_view WHERE standing != 'superseded' ORDER BY captured_at DESC")
          .all() as Array<{ ir_json: string }>);
    return rows.map((r) => parseDesignIR(JSON.parse(r.ir_json)));
  }

  listSkills(): SkillArtifact[] {
    const rows = this.db
      .prepare("SELECT skill_json FROM skills_view ORDER BY source_id ASC")
      .all() as Array<{ skill_json: string }>;
    return rows.map((r) => SkillArtifactSchema.parse(JSON.parse(r.skill_json)));
  }

  listTrajectories(options?: {
    includeSuperseded?: boolean;
    platform?: string;
    medium?: MediumKind;
  }): PreferenceTrajectory[] {
    const conditions: string[] = [];
    const params: string[] = [];
    if (!options?.includeSuperseded) {
      conditions.push("standing = 'active'");
    }
    if (options?.platform) {
      conditions.push("platform = ?");
      params.push(options.platform);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const rows = this.db
      .prepare(`SELECT trajectory_json FROM trajectories_view ${where} ORDER BY recorded_at DESC, id ASC`)
      .all(...params) as Array<{ trajectory_json: string }>;
    const parsed = rows.map((r) => parsePreferenceTrajectory(JSON.parse(r.trajectory_json)));
    if (options?.medium) {
      return parsed.filter((t) => resolveTrajectoryMedium(t) === options.medium);
    }
    return parsed;
  }

  listChecks(options?: { activeOnly?: boolean }): Array<
    AcceptanceGatedCheck & {
      scopeLevel: string;
      scopePlatform: string;
      scopeSurface: string | null;
    }
  > {
    const where = options?.activeOnly ? "WHERE gate_state IN ('active', 'narrowed')" : "";
    const rows = this.db
      .prepare(
        `SELECT scope_level, scope_platform, scope_surface, check_json
         FROM checks_view ${where} ORDER BY id ASC`
      )
      .all() as Array<{
      scope_level: string;
      scope_platform: string;
      scope_surface: string | null;
      check_json: string;
    }>;
    return rows.map((r) => ({
      ...(JSON.parse(r.check_json) as AcceptanceGatedCheck),
      scopeLevel: r.scope_level,
      scopePlatform: r.scope_platform,
      scopeSurface: r.scope_surface
    }));
  }

  listCraftProgress(): CraftProgressRecord[] {
    const rows = this.db
      .prepare("SELECT record_json FROM craft_progress_view ORDER BY concept_id ASC")
      .all() as Array<{ record_json: string }>;
    return rows.map((r) => JSON.parse(r.record_json) as CraftProgressRecord);
  }

  hasSource(sourceId: string): boolean {
    const row = this.db
      .prepare("SELECT 1 AS found FROM sources_view WHERE source_id = ? LIMIT 1")
      .get(sourceId) as { found?: number } | undefined;
    return Boolean(row?.found);
  }

  hasTrajectory(id: string): boolean {
    const row = this.db
      .prepare("SELECT 1 AS found FROM trajectories_view WHERE id = ? LIMIT 1")
      .get(id) as { found?: number } | undefined;
    return Boolean(row?.found);
  }

  getWatcherOffset(fileKey: string): WatcherOffsetState | null {
    const row = this.db
      .prepare(
        `SELECT file_key, byte_offset, file_size, human_turn_count, processed_turn_ids_json, updated_at
         FROM watcher_offsets WHERE file_key = ?`
      )
      .get(fileKey) as
      | {
          file_key: string;
          byte_offset: number;
          file_size: number;
          human_turn_count: number;
          processed_turn_ids_json: string;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      fileKey: row.file_key,
      byteOffset: row.byte_offset,
      fileSize: row.file_size,
      humanTurnCount: row.human_turn_count,
      processedTurnIds: JSON.parse(row.processed_turn_ids_json) as string[],
      updatedAt: row.updated_at
    };
  }

  setWatcherOffset(state: WatcherOffsetState): void {
    // Cap stored turn IDs to recent 5000 per file to prevent unbounded growth
    const trimmedIds =
      state.processedTurnIds.length > 5000
        ? state.processedTurnIds.slice(-5000)
        : state.processedTurnIds;
    this.db
      .prepare(
        `INSERT INTO watcher_offsets (file_key, byte_offset, file_size, human_turn_count, processed_turn_ids_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_key) DO UPDATE SET
           byte_offset = excluded.byte_offset,
           file_size = excluded.file_size,
           human_turn_count = excluded.human_turn_count,
           processed_turn_ids_json = excluded.processed_turn_ids_json,
           updated_at = excluded.updated_at`
      )
      .run(
        state.fileKey,
        state.byteOffset,
        state.fileSize,
        state.humanTurnCount,
        JSON.stringify(trimmedIds),
        state.updatedAt
      );
  }

  recordModelUsage(entry: ModelUsageLogInput): void {
    const recordedAt = entry.recordedAt ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO model_usage (
           recorded_at, tier, preset, model, operation,
           prompt_tokens, completion_tokens, estimated_cost_usd, latency_ms, is_local
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        recordedAt,
        entry.tier,
        entry.preset ?? null,
        entry.model,
        entry.operation,
        Math.max(0, Math.round(entry.promptTokens)),
        Math.max(0, Math.round(entry.completionTokens)),
        Math.max(0, entry.isLocal ? 0 : entry.estimatedCostUsd),
        Math.max(0, Math.round(entry.latencyMs ?? 0)),
        entry.isLocal ? 1 : 0
      );
  }

  getCumulativeRemoteSpendUsd(): number {
    const row = this.db
      .prepare("SELECT COALESCE(SUM(estimated_cost_usd), 0) AS total FROM model_usage WHERE is_local = 0")
      .get() as { total?: number } | undefined;
    return Number(row?.total ?? 0);
  }

  listModelUsage(limit = 50): ModelUsageLogRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, recorded_at, tier, preset, model, operation,
                prompt_tokens, completion_tokens, estimated_cost_usd, latency_ms, is_local
         FROM model_usage
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(Math.max(1, limit)) as Array<{
      id: number;
      recorded_at: string;
      tier: ModelUsageTier;
      preset: string | null;
      model: string;
      operation: string;
      prompt_tokens: number;
      completion_tokens: number;
      estimated_cost_usd: number;
      latency_ms: number;
      is_local: number;
    }>;
    return rows.map((r) => ({
      id: r.id,
      recordedAt: r.recorded_at,
      tier: r.tier,
      preset: r.preset,
      model: r.model,
      operation: r.operation,
      promptTokens: r.prompt_tokens,
      completionTokens: r.completion_tokens,
      estimatedCostUsd: r.estimated_cost_usd,
      latencyMs: r.latency_ms,
      isLocal: r.is_local === 1
    }));
  }

  getModelUsageSummary(): ModelUsageSummary {
    const rows = this.db
      .prepare(
        `SELECT tier,
                COUNT(*) AS calls,
                COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
                COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
                COALESCE(SUM(CASE WHEN is_local = 0 THEN estimated_cost_usd ELSE 0 END), 0) AS remote_cost
         FROM model_usage
         GROUP BY tier`
      )
      .all() as Array<{
      tier: ModelUsageTier;
      calls: number;
      prompt_tokens: number;
      completion_tokens: number;
      remote_cost: number;
    }>;

    let totalCalls = 0;
    let totalPromptTokens = 0;
    let totalCompletionTokens = 0;
    let remoteSpendUsd = 0;
    const byTier: ModelUsageSummary["byTier"] = {};

    for (const r of rows) {
      totalCalls += r.calls;
      totalPromptTokens += r.prompt_tokens;
      totalCompletionTokens += r.completion_tokens;
      remoteSpendUsd += r.remote_cost;
      byTier[r.tier] = {
        calls: r.calls,
        promptTokens: r.prompt_tokens,
        completionTokens: r.completion_tokens,
        costUsd: Number(r.remote_cost.toFixed(6))
      };
    }

    return {
      totalCalls,
      totalPromptTokens,
      totalCompletionTokens,
      remoteSpendUsd: Number(remoteSpendUsd.toFixed(6)),
      byTier
    };
  }

  getTastePosterior(): TastePosteriorState | null {
    const rows = this.db
      .prepare("SELECT axis, mean, variance, comparisons, updated_at FROM taste_posterior")
      .all() as Array<{
      axis: TasteAxisId;
      mean: number;
      variance: number;
      comparisons: number;
      updated_at: string;
    }>;
    if (rows.length === 0) return null;

    const now = new Date().toISOString();
    const axes = {} as Record<TasteAxisId, TasteAxisPosterior>;
    let totalComparisons = 0;
    let latestUpdated = "";

    const byAxis = new Map(rows.map((r) => [r.axis, r]));
    for (const axis of TASTE_AXIS_IDS) {
      const row = byAxis.get(axis);
      if (row) {
        axes[axis] = {
          axis,
          mean: row.mean,
          variance: row.variance,
          comparisons: row.comparisons,
          updatedAt: row.updated_at
        };
        totalComparisons += row.comparisons;
        if (row.updated_at > latestUpdated) latestUpdated = row.updated_at;
      } else {
        axes[axis] = {
          axis,
          mean: 0.5,
          variance: 0.12,
          comparisons: 0,
          updatedAt: now
        };
      }
    }

    return {
      axes,
      totalComparisons,
      updatedAt: latestUpdated || now
    };
  }

  saveTastePosterior(posterior: TastePosteriorState): void {
    const stmt = this.db.prepare(
      `INSERT INTO taste_posterior (axis, mean, variance, comparisons, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(axis) DO UPDATE SET
         mean = excluded.mean,
         variance = excluded.variance,
         comparisons = excluded.comparisons,
         updated_at = excluded.updated_at`
    );
    for (const axis of TASTE_AXIS_IDS) {
      const item = posterior.axes[axis];
      if (!item) continue;
      stmt.run(axis, item.mean, item.variance, item.comparisons, item.updatedAt);
    }
  }

  close(): void {
    this.db.close();
  }
}

/**
 * Inspects ledger integrity, counts, regimes, checks, posterior certainty, and model spend
 * for a store directory without creating missing directories or databases.
 */
export function inspectStoreHealth(storeDir: string): StoreHealthReport {
  const resolvedDir = resolve(storeDir);
  const dbPath = join(resolvedDir, "palate.db");
  if (!existsSync(dbPath)) {
    const byAxis = {} as Record<TasteAxisId, StoreHealthAxisSummary>;
    for (const axis of TASTE_AXIS_IDS) {
      byAxis[axis] = { mean: 0.5, variance: 0.12, certainty: 0, comparisons: 0 };
    }
    return {
      storeDir: resolvedDir,
      dbPath,
      exists: false,
      integrity: {
        ok: true,
        eventCount: 0,
        headHash: GENESIS_HASH
      },
      events: 0,
      sources: { total: 0, active: 0, superseded: 0 },
      skills: 0,
      trajectories: { total: 0, active: 0, superseded: 0 },
      regimes: { count: 0, byKey: {} },
      checks: { total: 0, active: 0, narrowed: 0, detached: 0, pending: 0 },
      posterior: {
        initialized: false,
        totalComparisons: 0,
        meanCertainty: 0,
        byAxis
      },
      modelUsage: {
        totalCalls: 0,
        totalPromptTokens: 0,
        totalCompletionTokens: 0,
        remoteSpendUsd: 0,
        byTier: {}
      }
    };
  }

  const store = new PalateStore(resolvedDir);
  try {
    return store.inspectStoreHealth();
  } finally {
    store.close();
  }
}
