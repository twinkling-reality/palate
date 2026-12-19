import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  AcceptanceGatedCheck,
  DesignIR,
  MediumKind,
  PerceptualFieldMetrics,
  PerceptualVector,
  PreferenceTrajectory,
  RenderedDiff,
  RenderedObservation,
  TasteAxisId,
  TastePosteriorState
} from "@palate/ir";
import type { ActiveCalibrationPair } from "@palate/solver";

export interface LocalLedgerHealthPayload {
  chainVerified: boolean;
  eventCount: number;
  brokenAtSeq?: number;
}

export interface LocalStoreSnapshotPayload {
  isLocalStore: boolean;
  writable: boolean;
  sources: unknown[];
  skills: unknown[];
  trajectories: unknown[];
  checks: unknown[];
  craftProgress: unknown[];
  tastePosterior?: TastePosteriorState | null;
  ledgerHealth?: LocalLedgerHealthPayload;
}

export interface ApiJsonResponse {
  status: number;
  body: Record<string, unknown>;
}

export interface PalateStoreLike {
  recordSource(ir: DesignIR, actor?: "owner" | "agent" | "dissector" | "verifier"): unknown;
  updateSourceStanding(
    sourceId: string,
    standing: "taste" | "record_only" | "superseded",
    actor?: "owner" | "agent" | "dissector" | "verifier",
    fallbackIr?: unknown
  ): unknown;
  hasTrajectory(id: string): boolean;
  listTrajectories(options?: { includeSuperseded?: boolean }): PreferenceTrajectory[];
  recordTrajectory(trajectory: unknown, actor?: "owner" | "agent" | "dissector" | "verifier"): unknown;
  supersedeTrajectory(
    targetId: string,
    supersededBy: string,
    actor?: "owner" | "agent" | "dissector" | "verifier"
  ): unknown;
  getTastePosterior?(): TastePosteriorState | null;
  saveTastePosterior?(posterior: TastePosteriorState): void;
  close(): void;
}

export type PalateStoreConstructor = new (storeDir: string) => PalateStoreLike;

export interface CalibrateDeps {
  parseRenderedObservation: (input: unknown) => RenderedObservation;
  parsePreferenceTrajectory: (input: unknown) => PreferenceTrajectory;
  computeCrossMediumDiff: (before: RenderedObservation, after: RenderedObservation) => RenderedDiff;
  computePerceptualField: (obs: RenderedObservation) => PerceptualFieldMetrics;
  computePerceptualVector: (obs: RenderedObservation, field?: PerceptualFieldMetrics) => PerceptualVector;
  createInitialTastePosterior: () => TastePosteriorState;
  selectNextCalibrationPair: (posterior: TastePosteriorState) => ActiveCalibrationPair;
  updateTastePosterior: (
    posterior: TastePosteriorState,
    choice: { axis: TasteAxisId; valueA: number; valueB: number; kept: "A" | "B" }
  ) => TastePosteriorState;
  synthesizeAndGateCheck: (
    meta: { id: string; trajectoryId: string; kind: string },
    before: RenderedObservation,
    after: RenderedObservation
  ) => AcceptanceGatedCheck;
  listCheckKinds: (medium: MediumKind) => readonly string[];
}

const LEDGER_GENESIS_HASH = "0".repeat(64);

function verifyLedgerChainReadOnly(db: DatabaseSync): LocalLedgerHealthPayload {
  try {
    const rows = db
      .prepare(
        `SELECT seq, event_id, occurred_at, kind, actor, payload_json, prev_hash, hash
         FROM ledger_events ORDER BY seq ASC`
      )
      .all() as Array<{
      seq: number;
      event_id: string;
      occurred_at: string;
      kind: string;
      actor: string;
      payload_json: string;
      prev_hash: string;
      hash: string;
    }>;

    let expectedPrev = LEDGER_GENESIS_HASH;
    for (const row of rows) {
      if (row.prev_hash !== expectedPrev) {
        return { chainVerified: false, eventCount: rows.length, brokenAtSeq: row.seq };
      }
      const recomputed = createHash("sha256")
        .update(
          `${row.prev_hash}|${row.event_id}|${row.occurred_at}|${row.kind}|${row.actor}|${row.payload_json}`
        )
        .digest("hex");
      if (recomputed !== row.hash) {
        return { chainVerified: false, eventCount: rows.length, brokenAtSeq: row.seq };
      }
      expectedPrev = row.hash;
    }
    return { chainVerified: true, eventCount: rows.length };
  } catch {
    return { chainVerified: true, eventCount: 0 };
  }
}

export function readLocalStoreSnapshot(storeDir: string): LocalStoreSnapshotPayload {
  if (!fs.existsSync(storeDir)) {
    return {
      isLocalStore: false,
      writable: false,
      sources: [],
      skills: [],
      trajectories: [],
      checks: [],
      craftProgress: [],
      ledgerHealth: { chainVerified: true, eventCount: 0 }
    };
  }

  const sources: unknown[] = [];
  const seenSourceIds = new Set<string>();
  const skills: unknown[] = [];
  const seenSkillIds = new Set<string>();
  const trajectories: unknown[] = [];
  const checks: unknown[] = [];
  const craftProgress: unknown[] = [];
  let tastePosterior: TastePosteriorState | null = null;
  let ledgerHealth: LocalLedgerHealthPayload = { chainVerified: true, eventCount: 0 };

  const dbPath = path.join(storeDir, "palate.db");
  if (fs.existsSync(dbPath)) {
    const db = new DatabaseSync(dbPath, { open: true, readOnly: true });
    try {
      ledgerHealth = verifyLedgerChainReadOnly(db);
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
        const parsed = JSON.parse(row.trajectory_json) as Record<string, unknown>;
        trajectories.push({
          ...parsed,
          originLayer:
            parsed.originLayer === "global" ||
            parsed.originLayer === "workspace" ||
            parsed.originLayer === "seed"
              ? parsed.originLayer
              : "workspace"
        });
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
      try {
        const postRows = db
          .prepare("SELECT axis, mean, variance, comparisons, updated_at FROM taste_posterior")
          .all() as Array<{
          axis: TasteAxisId;
          mean: number;
          variance: number;
          comparisons: number;
          updated_at: string;
        }>;
        if (postRows.length > 0) {
          const axes = {} as Record<
            TasteAxisId,
            { axis: TasteAxisId; mean: number; variance: number; comparisons: number; updatedAt: string }
          >;
          let totalComparisons = 0;
          let latest = "";
          for (const r of postRows) {
            axes[r.axis] = {
              axis: r.axis,
              mean: r.mean,
              variance: r.variance,
              comparisons: r.comparisons,
              updatedAt: r.updated_at
            };
            totalComparisons += r.comparisons;
            if (r.updated_at > latest) latest = r.updated_at;
          }
          tastePosterior = { axes, totalComparisons, updatedAt: latest };
        }
      } catch {
        // Older local DB before taste_posterior migration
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
    craftProgress,
    tastePosterior,
    ledgerHealth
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

export async function handleUrlDissect(
  storeDir: string,
  payload: Record<string, unknown>,
  StoreCtor: PalateStoreConstructor,
  options?: {
    dissectFn?: (url: string, opts: { useVlm: boolean; name?: string }) => Promise<DesignIR>;
    parseDesignIR?: (input: unknown) => DesignIR;
    autoInitStore?: boolean;
  }
): Promise<ApiJsonResponse> {
  const rawUrl = typeof payload.url === "string" ? payload.url.trim() : "";
  if (!rawUrl) {
    return { status: 400, body: { ok: false, error: "Missing url." } };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { status: 400, body: { ok: false, error: "Invalid URL format." } };
  }

  const isAllowedProtocol =
    parsed.protocol === "https:" ||
    (parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1"));
  if (!isAllowedProtocol) {
    return {
      status: 400,
      body: { ok: false, error: "Only https:// URLs (or localhost) are permitted." }
    };
  }

  if (!fs.existsSync(storeDir)) {
    if (options?.autoInitStore === false) {
      return {
        status: 403,
        body: { ok: false, readOnly: true, error: "Local store does not exist." }
      };
    }
    fs.mkdirSync(storeDir, { recursive: true });
  }

  const maxSpend = Number(process.env.PALATE_MAX_SPEND_USD ?? "0");
  const useVlm =
    Boolean(payload.useVlm) ||
    (Boolean(process.env.PALATE_NEBIUS_API_KEY) && Number.isFinite(maxSpend) && maxSpend > 0);
  const name = typeof payload.name === "string" && payload.name.trim() ? payload.name.trim() : undefined;

  if (!options?.dissectFn) {
    return {
      status: 500,
      body: { ok: false, error: "Dissector handler not configured." }
    };
  }

  const rawIr = await options.dissectFn(parsed.toString(), { useVlm, name });
  const ir = options.parseDesignIR ? options.parseDesignIR(rawIr) : rawIr;

  const store = new StoreCtor(storeDir);
  try {
    store.recordSource(ir, "owner");
  } finally {
    store.close();
  }

  return {
    status: 200,
    body: {
      ok: true,
      sourceId: ir.source.id,
      name: ir.name,
      useVlm,
      ir,
      snapshot: readLocalStoreSnapshot(storeDir)
    }
  };
}

export async function handleGetNextCalibrationPair(
  storeDir: string,
  StoreCtor: PalateStoreConstructor,
  options?: {
    deps?: Pick<CalibrateDeps, "createInitialTastePosterior" | "selectNextCalibrationPair">;
  }
): Promise<ApiJsonResponse> {
  let createInitial = options?.deps?.createInitialTastePosterior;
  let selectNext = options?.deps?.selectNextCalibrationPair;
  if (!createInitial || !selectNext) {
    const solverMod = await import("@palate/solver");
    createInitial = solverMod.createInitialTastePosterior;
    selectNext = solverMod.selectNextCalibrationPair;
  }

  let posterior: TastePosteriorState | null = null;
  if (fs.existsSync(path.join(storeDir, "palate.db"))) {
    const store = new StoreCtor(storeDir);
    try {
      posterior = store.getTastePosterior ? store.getTastePosterior() : null;
    } finally {
      store.close();
    }
  }
  const resolvedPosterior = posterior ?? createInitial();
  const pair = selectNext(resolvedPosterior);

  return {
    status: 200,
    body: {
      ok: true,
      pair,
      posterior: resolvedPosterior
    }
  };
}

export async function handleCalibrateChoice(
  storeDir: string,
  payload: Record<string, unknown>,
  StoreCtor: PalateStoreConstructor,
  options?: { autoInitStore?: boolean; deps?: CalibrateDeps }
): Promise<ApiJsonResponse> {
  if (!fs.existsSync(storeDir)) {
    if (options?.autoInitStore === false) {
      return {
        status: 403,
        body: { ok: false, readOnly: true, error: "Local store does not exist." }
      };
    }
    fs.mkdirSync(storeDir, { recursive: true });
  }

  const ownerWords = typeof payload.ownerWords === "string" ? payload.ownerWords.trim() : "";
  const beforeSummary = typeof payload.beforeSummary === "string" ? payload.beforeSummary.trim() : "";
  const afterSummary = typeof payload.afterSummary === "string" ? payload.afterSummary.trim() : "";
  if (!ownerWords || !beforeSummary || !afterSummary) {
    return {
      status: 400,
      body: { ok: false, error: "Missing ownerWords, beforeSummary, or afterSummary." }
    };
  }

  let deps = options?.deps;
  if (!deps) {
    const irMod = await import("@palate/ir");
    const solverMod = await import("@palate/solver");
    deps = {
      parseRenderedObservation: irMod.parseRenderedObservation,
      parsePreferenceTrajectory: irMod.parsePreferenceTrajectory,
      computeCrossMediumDiff: solverMod.computeCrossMediumDiff,
      computePerceptualField: solverMod.computePerceptualField,
      computePerceptualVector: solverMod.computePerceptualVector,
      createInitialTastePosterior: solverMod.createInitialTastePosterior,
      selectNextCalibrationPair: solverMod.selectNextCalibrationPair,
      updateTastePosterior: solverMod.updateTastePosterior,
      synthesizeAndGateCheck: solverMod.synthesizeAndGateCheck,
      listCheckKinds: (m: MediumKind) => solverMod.DEFAULT_MEDIUM_REGISTRY.listCheckKinds(m)
    };
  }

  const attachPerceptual = (rawObs: unknown): RenderedObservation | null => {
    if (!rawObs) return null;
    const parsed = deps!.parseRenderedObservation(rawObs);
    if (parsed.perceptualVector && parsed.perceptualVector.length === 16) {
      return parsed;
    }
    const field = parsed.perceptualField ?? deps!.computePerceptualField(parsed);
    const vector = deps!.computePerceptualVector(parsed, field);
    return deps!.parseRenderedObservation({
      ...parsed,
      perceptualField: field,
      perceptualVector: vector
    });
  };

  const beforeObs = attachPerceptual(payload.beforeObservation);
  const afterObs = attachPerceptual(payload.afterObservation);
  const now = new Date().toISOString();
  const pairId = typeof payload.pairId === "string" ? payload.pairId : "pair";
  const hash = createHash("sha256")
    .update(`${pairId}|${ownerWords}|${now}`)
    .digest("hex")
    .slice(0, 12);
  const trajId = `traj:cal:${hash}`;

  const diff = beforeObs && afterObs ? deps.computeCrossMediumDiff(beforeObs, afterObs) : null;
  const medium = (afterObs?.medium ?? beforeObs?.medium ?? (payload.medium as string) ?? "web_dom") as MediumKind;

  const candidateKinds = Array.isArray(payload.candidateCheckKinds)
    ? payload.candidateCheckKinds.map(String)
    : [...deps.listCheckKinds(medium)];

  const synthesizedChecks: AcceptanceGatedCheck[] = [];
  if (beforeObs && afterObs) {
    for (const kind of candidateKinds) {
      const check = deps.synthesizeAndGateCheck(
        { id: `chk:cal:${hash}:${kind}`, trajectoryId: trajId, kind },
        beforeObs,
        afterObs
      );
      if (check.gateState === "active") {
        synthesizedChecks.push(check);
      }
    }
  }

  const platform = typeof payload.platform === "string" ? payload.platform : "web";
  const surface = typeof payload.surface === "string" ? payload.surface : "primary";
  const productType = typeof payload.productType === "string" ? payload.productType : "design_inspector";

  const traj = deps.parsePreferenceTrajectory({
    schemaVersion: "palate.trajectory/v1",
    id: trajId,
    recordedAt: now,
    source: {
      kind: "fork_choice",
      sessionRef: `calibrate:${pairId}`,
      confidence: 1
    },
    context: {
      productType,
      platform,
      surface,
      formFactor: "laptop",
      occasion: "calibration",
      medium
    },
    beforeRejected: beforeObs,
    afterKept: afterObs,
    beforeSummary,
    afterSummary,
    diff,
    ownerWords,
    scope: { level: "platform", platform, surface },
    ontologyTags: Array.isArray(payload.ontologyTags) ? payload.ontologyTags.map(String) : [],
    craftConceptIds: Array.isArray(payload.craftConceptIds) ? payload.craftConceptIds.map(String) : [],
    standing: "active",
    supersededBy: null,
    synthesizedChecks
  });

  let updatedPosterior: TastePosteriorState | null = null;
  let nextPair: ActiveCalibrationPair | null = null;

  const store = new StoreCtor(storeDir);
  try {
    store.recordTrajectory(traj, "owner");

    const axisRaw = typeof payload.axis === "string" ? (payload.axis as TasteAxisId) : null;
    const valueA = typeof payload.valueA === "number" ? payload.valueA : null;
    const valueB = typeof payload.valueB === "number" ? payload.valueB : null;
    const kept = payload.keptOption === "A" || payload.keptOption === "B" ? payload.keptOption : null;

    if (axisRaw && valueA !== null && valueB !== null && kept) {
      const current = (store.getTastePosterior ? store.getTastePosterior() : null) ?? deps.createInitialTastePosterior();
      updatedPosterior = deps.updateTastePosterior(current, {
        axis: axisRaw,
        valueA,
        valueB,
        kept
      });
      if (store.saveTastePosterior) {
        store.saveTastePosterior(updatedPosterior);
      }
      nextPair = deps.selectNextCalibrationPair(updatedPosterior);
    }
  } finally {
    store.close();
  }

  return {
    status: 200,
    body: {
      ok: true,
      trajectoryId: traj.id,
      activatedChecks: synthesizedChecks.map((c) => c.kind),
      ...(updatedPosterior ? { posterior: updatedPosterior } : {}),
      ...(nextPair ? { nextPair } : {}),
      snapshot: readLocalStoreSnapshot(storeDir)
    }
  };
}

export async function handleDistillExport(
  storeDir: string,
  payload: Record<string, unknown>,
  StoreCtor: PalateStoreConstructor,
  options?: {
    parsePreferenceTrajectory?: (input: unknown) => PreferenceTrajectory;
    prepareDistillFn?: (
      trajectories: readonly PreferenceTrajectory[],
      opts: { outDir: string }
    ) => Promise<{ outDir: string; files: Record<string, string>; health: Record<string, unknown> }>;
    autoInitStore?: boolean;
  }
): Promise<ApiJsonResponse> {
  if (!fs.existsSync(storeDir)) {
    if (options?.autoInitStore === false) {
      return {
        status: 403,
        body: { ok: false, readOnly: true, error: "Local store does not exist." }
      };
    }
    fs.mkdirSync(storeDir, { recursive: true });
  }

  const parseTraj =
    options?.parsePreferenceTrajectory ??
    (await import("@palate/ir")).parsePreferenceTrajectory;

  const byId = new Map<string, PreferenceTrajectory>();
  if (Array.isArray(payload.trajectories)) {
    for (const item of payload.trajectories) {
      try {
        const parsed = parseTraj(item);
        byId.set(parsed.id, parsed);
      } catch {
        // Skip invalid entry
      }
    }
  }

  const store = new StoreCtor(storeDir);
  try {
    for (const t of store.listTrajectories({ includeSuperseded: true })) {
      byId.set(t.id, t);
    }
  } finally {
    store.close();
  }

  const allTrajs = [...byId.values()];
  const outDir = path.join(storeDir, "distill");

  const prepareFn =
    options?.prepareDistillFn ??
    (async (trajs: readonly PreferenceTrajectory[], opts: { outDir: string }) => {
      const mod = await import("@palate/agent");
      const res = await mod.prepareDistillationBundle(trajs, opts);
      return {
        outDir: res.outDir,
        files: res.files as unknown as Record<string, string>,
        health: res.health as unknown as Record<string, unknown>
      };
    });

  const bundle = await prepareFn(allTrajs, { outDir });

  return {
    status: 200,
    body: {
      ok: true,
      outDir: bundle.outDir,
      files: bundle.files,
      health: bundle.health
    }
  };
}
