import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import {
  DesignIRSchema,
  PreferenceTrajectorySchema,
  TASTE_AXIS_IDS,
  TasteAxisPosteriorSchema,
  classifyTrajectoryRegime,
  compareTasteRegimes,
  isTrajectoryUniversalInvariant,
  parseDesignIR,
  parsePreferenceTrajectory,
  type DesignIR,
  type PreferenceTrajectory,
  type TasteAxisId,
  type TasteAxisPosterior,
  type TastePosteriorState,
  type TasteRegime
} from "@palate/ir";
import { synthesizeOwnerTasteAxioms, type OwnerTasteAxiom } from "@palate/graph";
import { PalateStore, resolveGlobalStoreDir } from "@palate/store";
import {
  assertSafePublicContent,
  redactText,
  sanitizeIRForPublicExport
} from "@palate/dissect";
import type { PalateWorkspaceData } from "./workspace.js";

export const TASTE_BUNDLE_SCHEMA_VERSION = "palate.bundle/v1" as const;

const TastePosteriorBundleSchema = z.object({
  axes: z.record(z.string(), TasteAxisPosteriorSchema),
  totalComparisons: z.number().int().nonnegative(),
  updatedAt: z.string().min(1)
});

const OwnerTasteAxiomBundleSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  statement: z.string().min(1),
  epistemic: z.literal("inferred"),
  medium: z.string().min(1),
  clusterKey: z.string().min(1),
  clusterKind: z.enum(["check_kind", "facet_theme", "delta_direction", "regime_axis"]),
  ontologyNodeId: z.string().min(1),
  codeCheckId: z.string().optional(),
  polarity: z.enum(["do", "dont"]),
  scopeTier: z.enum(["quarantined", "regime_scoped", "global_invariant"]),
  regimeKey: z.string().min(1),
  corroboratingRegimes: z.array(z.string()),
  surfaceScope: z.string().optional(),
  contradictingRegimes: z.array(z.string()).optional(),
  supportCount: z.number().int().positive(),
  confidence: z.number().min(0).max(1),
  sourceTrajectoryIds: z.array(z.string()),
  latestRecordedAt: z.string().min(1)
}).passthrough();

export const TasteBundleSchema = z.object({
  schemaVersion: z.literal(TASTE_BUNDLE_SCHEMA_VERSION),
  exportedAt: z.string().min(1),
  regimeFilter: z.string().nullable(),
  sources: z.array(DesignIRSchema),
  trajectories: z.array(PreferenceTrajectorySchema),
  axioms: z.array(OwnerTasteAxiomBundleSchema),
  posterior: TastePosteriorBundleSchema.nullable(),
  sha256Digest: z.string().regex(/^[0-9a-f]{64}$/)
});

export interface TasteBundlePayload {
  schemaVersion: typeof TASTE_BUNDLE_SCHEMA_VERSION;
  exportedAt: string;
  regimeFilter: string | null;
  sources: DesignIR[];
  trajectories: PreferenceTrajectory[];
  axioms: OwnerTasteAxiom[];
  posterior: TastePosteriorState | null;
}

export interface TasteBundle extends TasteBundlePayload {
  sha256Digest: string;
}

export interface ExportTasteBundleOptions {
  outPath?: string;
  regime?: string;
  includePosterior?: boolean;
  includeSeed?: boolean;
  exportedAt?: string;
}

export interface ExportTasteBundleResult {
  bundle: TasteBundle;
  outPath: string | null;
  sourceCount: number;
  trajectoryCount: number;
  axiomCount: number;
  includedPosterior: boolean;
  sha256Digest: string;
}

export interface ImportTasteBundleOptions {
  targetStoreDir?: string;
  global?: boolean;
  globalStoreDir?: string;
  homeDir?: string;
  dryRun?: boolean;
}

export interface ImportTasteBundleResult {
  dryRun: boolean;
  targetStoreDir: string;
  digestVerified: boolean;
  importedSources: number;
  skippedSources: number;
  importedTrajectories: number;
  skippedTrajectories: number;
  posteriorImported: boolean;
  summary: string;
}

function redactDeep<T>(value: T): T {
  if (typeof value === "string") {
    return redactText(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactDeep(item)) as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactDeep(v);
    }
    return out as T;
  }
  return value;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

export function computeBundleDigest(payload: TasteBundlePayload): string {
  const canonical = stableStringify({
    schemaVersion: payload.schemaVersion,
    exportedAt: payload.exportedAt,
    regimeFilter: payload.regimeFilter,
    sources: payload.sources,
    trajectories: payload.trajectories,
    axioms: payload.axioms,
    posterior: payload.posterior
  });
  return createHash("sha256").update(canonical).digest("hex");
}

function parseRegimeKeyString(raw: string): TasteRegime {
  const parts = raw.split("|").map((s) => s.trim().toLowerCase());
  const medium =
    parts[0] === "web_dom" ||
    parts[0] === "timeline_cut" ||
    parts[0] === "audio_mix" ||
    parts[0] === "prose_doc" ||
    parts[0] === "custom"
      ? parts[0]
      : "web_dom";
  const productType = parts[1] || "general";
  const polarity = parts[2] || "unspecified";
  const occasion = parts[3] || "general";
  const densityBand = parts[4] || "balanced";
  return {
    key: `${medium}|${productType}|${polarity}|${occasion}|${densityBand}`,
    medium,
    productType,
    polarity,
    occasion,
    densityBand,
    label: raw
  };
}

function readPosteriorFromStore(storeDir: string | null | undefined): TastePosteriorState | null {
  if (!storeDir) return null;
  if (!existsSync(resolve(storeDir, "palate.db"))) return null;
  const store = new PalateStore(storeDir);
  try {
    return store.getTastePosterior();
  } finally {
    store.close();
  }
}

function sanitizeTrajectoryForBundle(traj: PreferenceTrajectory): PreferenceTrajectory {
  const redacted = redactDeep({
    ...traj,
    source: {
      ...traj.source,
      sessionRef: traj.source.sessionRef ? redactText(traj.source.sessionRef) : undefined
    },
    beforeRejected: traj.beforeRejected ? redactDeep(traj.beforeRejected) : null,
    afterKept: traj.afterKept ? redactDeep(traj.afterKept) : null
  });
  return parsePreferenceTrajectory(redacted);
}

/**
 * Exports active sanitized DesignIR sources, active/global redacted trajectories,
 * synthesized axioms, and optional taste_posterior with a SHA-256 integrity digest.
 */
export function exportTasteBundle(
  workspace: PalateWorkspaceData,
  options: ExportTasteBundleOptions = {}
): ExportTasteBundleResult {
  const includeSeed = Boolean(options.includeSeed);
  const regimeFilter = options.regime?.trim() || null;
  const targetRegime = regimeFilter ? parseRegimeKeyString(regimeFilter) : null;

  const rawSources = workspace.sources.filter((ir) => {
    if (ir.source.standing === "superseded") return false;
    if (includeSeed) return true;
    const prov = workspace.sourceOrigins.get(ir.source.id);
    return prov ? prov.originLayer !== "seed" : true;
  });

  const sanitizedSources: DesignIR[] = [];
  for (const ir of rawSources) {
    const cleaned = sanitizeIRForPublicExport(parseDesignIR(redactDeep(ir)));
    sanitizedSources.push(cleaned);
  }
  sanitizedSources.sort((a, b) => a.source.id.localeCompare(b.source.id));

  const rawTrajectories = workspace.trajectories.filter((traj) => {
    if (traj.standing !== "active") return false;
    if (!includeSeed) {
      const prov = workspace.trajectoryOrigins.get(traj.id);
      if (prov && prov.originLayer === "seed") return false;
    }
    if (targetRegime) {
      const tr = classifyTrajectoryRegime(traj);
      if (tr.key === targetRegime.key) return true;
      const universal = isTrajectoryUniversalInvariant(traj);
      return compareTasteRegimes(targetRegime, tr, { isUniversal: universal }).compatible;
    }
    return true;
  });

  const sanitizedTrajectories = rawTrajectories
    .map(sanitizeTrajectoryForBundle)
    .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id));

  const axioms = synthesizeOwnerTasteAxioms(sanitizedTrajectories, {
    includeQuarantined: false
  }).map((ax) => redactDeep(ax));

  let posterior: TastePosteriorState | null = null;
  if (options.includePosterior) {
    posterior =
      readPosteriorFromStore(workspace.storeDir) ??
      readPosteriorFromStore(workspace.globalStoreDir);
  }

  const payload: TasteBundlePayload = {
    schemaVersion: TASTE_BUNDLE_SCHEMA_VERSION,
    exportedAt: options.exportedAt ?? new Date().toISOString(),
    regimeFilter,
    sources: sanitizedSources,
    trajectories: sanitizedTrajectories,
    axioms,
    posterior
  };

  // Validate entire serialized payload is strictly free of local paths, secrets, data URIs, and em dashes
  assertSafePublicContent(JSON.stringify(payload), "Taste bundle export");

  const sha256Digest = computeBundleDigest(payload);
  const bundle: TasteBundle = {
    ...payload,
    sha256Digest
  };

  let outPath: string | null = null;
  if (options.outPath) {
    outPath = resolve(options.outPath);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(bundle, null, 2)}\n`, "utf8");
  }

  return {
    bundle,
    outPath,
    sourceCount: sanitizedSources.length,
    trajectoryCount: sanitizedTrajectories.length,
    axiomCount: axioms.length,
    includedPosterior: posterior !== null,
    sha256Digest
  };
}

function normalizeImportedPosterior(
  raw: z.infer<typeof TastePosteriorBundleSchema>
): TastePosteriorState {
  const axes = {} as Record<TasteAxisId, TasteAxisPosterior>;
  for (const axisId of TASTE_AXIS_IDS) {
    const entry = raw.axes[axisId];
    if (entry) {
      axes[axisId] = entry;
    } else {
      axes[axisId] = {
        axis: axisId,
        mean: 0.5,
        variance: 0.12,
        comparisons: 0,
        updatedAt: raw.updatedAt
      };
    }
  }
  return {
    axes,
    totalComparisons: raw.totalComparisons,
    updatedAt: raw.updatedAt
  };
}

/**
 * Validates a TasteBundle file (schema + SHA-256 digest + public hygiene safety scan)
 * and imports its sources, trajectories, and optional taste_posterior idempotently.
 */
export function importTasteBundle(
  filePath: string,
  options: ImportTasteBundleOptions = {}
): ImportTasteBundleResult {
  const resolvedFile = resolve(filePath);
  const rawText = readFileSync(resolvedFile, "utf8");
  let rawJson: unknown;
  try {
    rawJson = JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      `Invalid JSON in taste bundle ${resolvedFile}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const parsed = TasteBundleSchema.parse(rawJson);

  // Security & hygiene safety gate before trusting any field
  assertSafePublicContent(
    JSON.stringify({
      sources: parsed.sources,
      trajectories: parsed.trajectories,
      axioms: parsed.axioms,
      posterior: parsed.posterior
    }),
    "Taste bundle import"
  );

  // Verify SHA-256 integrity digest
  const expectedDigest = computeBundleDigest({
    schemaVersion: parsed.schemaVersion,
    exportedAt: parsed.exportedAt,
    regimeFilter: parsed.regimeFilter,
    sources: parsed.sources,
    trajectories: parsed.trajectories,
    axioms: parsed.axioms as unknown as OwnerTasteAxiom[],
    posterior: parsed.posterior ? normalizeImportedPosterior(parsed.posterior) : null
  });
  if (expectedDigest !== parsed.sha256Digest) {
    throw new Error(
      `Taste bundle digest verification failed: expected ${expectedDigest}, received ${parsed.sha256Digest}.`
    );
  }

  const targetStoreDir = options.global
    ? resolveGlobalStoreDir({
        globalStoreDir: options.globalStoreDir ?? options.targetStoreDir,
        homeDir: options.homeDir
      })
    : resolve(options.targetStoreDir ?? resolve(process.cwd(), ".palate", "store"));

  const dryRun = Boolean(options.dryRun);
  const dbExists = existsSync(resolve(targetStoreDir, "palate.db"));

  let importedSources = 0;
  let skippedSources = 0;
  let importedTrajectories = 0;
  let skippedTrajectories = 0;
  let posteriorImported = false;

  if (dryRun) {
    if (dbExists) {
      const store = new PalateStore(targetStoreDir);
      try {
        for (const ir of parsed.sources) {
          if (store.hasSource(ir.source.id)) skippedSources++;
          else importedSources++;
        }
        for (const traj of parsed.trajectories) {
          if (store.hasTrajectory(traj.id)) skippedTrajectories++;
          else importedTrajectories++;
        }
      } finally {
        store.close();
      }
    } else {
      importedSources = parsed.sources.length;
      importedTrajectories = parsed.trajectories.length;
    }
    posteriorImported = parsed.posterior !== null;

    return {
      dryRun: true,
      targetStoreDir,
      digestVerified: true,
      importedSources,
      skippedSources,
      importedTrajectories,
      skippedTrajectories,
      posteriorImported,
      summary: `Dry-run preview: would import ${importedSources} source(s) (${skippedSources} skipped), ${importedTrajectories} trajectory(ies) (${skippedTrajectories} skipped)${posteriorImported ? ", plus taste posterior" : ""} into ${targetStoreDir}.`
    };
  }

  const store = new PalateStore(targetStoreDir);
  try {
    for (const ir of parsed.sources) {
      if (store.hasSource(ir.source.id)) {
        skippedSources++;
      } else {
        store.recordSource(ir, "owner");
        importedSources++;
      }
    }

    for (const traj of parsed.trajectories) {
      if (store.hasTrajectory(traj.id)) {
        skippedTrajectories++;
      } else {
        const tagged: PreferenceTrajectory = {
          ...traj,
          originLayer: options.global ? "global" : "workspace"
        };
        store.recordTrajectory(tagged, "owner");
        importedTrajectories++;
      }
    }

    if (parsed.posterior) {
      store.saveTastePosterior(normalizeImportedPosterior(parsed.posterior));
      posteriorImported = true;
    }
  } finally {
    store.close();
  }

  return {
    dryRun: false,
    targetStoreDir,
    digestVerified: true,
    importedSources,
    skippedSources,
    importedTrajectories,
    skippedTrajectories,
    posteriorImported,
    summary: `Imported ${importedSources} source(s) (${skippedSources} skipped), ${importedTrajectories} trajectory(ies) (${skippedTrajectories} skipped)${posteriorImported ? ", plus taste posterior" : ""} into ${targetStoreDir}.`
  };
}
