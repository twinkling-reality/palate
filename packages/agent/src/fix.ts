import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import {
  parsePreferenceTrajectory,
  type AcceptanceGatedCheck,
  type RenderedObservation
} from "@palate/ir";
import {
  DEFAULT_MEDIUM_REGISTRY,
  WEB_DOM_CHECK_KINDS,
  computeCrossMediumDiff,
  evaluateRenderCheck,
  synthesizeAndGateCheck,
  synthesizeDeterministicPatches,
  type AppliedRepairNote,
  type FilePatch,
  type RenderCheckResult,
  type RenderCheckSpec
} from "@palate/solver";
import { captureRenderedObservation, dissectProseFile, redactText } from "@palate/dissect";
import { PalateStore } from "@palate/store";
import { writeFileAtomicWithBackup } from "./init.js";
import type { PalateWorkspaceData } from "./workspace.js";

export interface PalateFixOptions {
  url?: string;
  files: readonly string[];
  apply?: boolean;
  record?: boolean;
  maxIterations?: number;
  platform?: string;
  surface?: string;
  viewportWidth?: number;
  viewportHeight?: number;
}

export interface PalateFixReport {
  dryRun: boolean;
  url: string | null;
  files: string[];
  iterations: number;
  beforePassed: boolean;
  afterPassed: boolean;
  beforeFailingChecks: string[];
  afterFailingChecks: string[];
  patches: Array<{
    path: string;
    unifiedDiff: string;
    repairs: AppliedRepairNote[];
  }>;
  backupsCreated: string[];
  recordedTrajectoryId: string | null;
  activatedChecks: string[];
  summary: string;
}

const BASELINE_FIX_WEB_CHECKS: readonly RenderCheckSpec[] = [
  { kind: "min_hit_target", params: { minPx: 24 } },
  { kind: "row_same_size", params: { maxSpreadPx: 1 } },
  { kind: "apca_contrast", params: { minLc: 60 } },
  { kind: "no_em_dash", params: {} },
  { kind: "no_middle_dots", params: {} },
  { kind: "no_eyebrow_count", params: {} },
  { kind: "no_overlapping_text", params: {} },
  { kind: "typographic_measure_bounds", params: {} },
  { kind: "reduced_motion_declared", params: {} },
  { kind: "motion_zero_layout_shift", params: {} },
  { kind: "hover_wash_only", params: {} }
];

/**
 * Dynamically merges scoped active/narrowed owner checks from the layered workspace
 * with baseline web physical invariants, allowing stricter owner thresholds (`minLc`, `minPx`)
 * to override baseline defaults without hardcoding a closed check list.
 */
export function resolveFixWebChecks(
  workspace: PalateWorkspaceData,
  options: Pick<PalateFixOptions, "platform" | "surface"> = {}
): RenderCheckSpec[] {
  const platform = (options.platform ?? "web").toLowerCase();
  const surface = options.surface?.toLowerCase();
  const merged = new Map<string, RenderCheckSpec>();

  for (const base of BASELINE_FIX_WEB_CHECKS) {
    merged.set(base.kind, { kind: base.kind, params: { ...base.params } });
  }

  for (const chk of workspace.checks) {
    if (chk.gateState !== "active" && chk.gateState !== "narrowed") continue;
    if ((chk.medium ?? "web_dom") !== "web_dom") continue;
    const cp = chk.scopePlatform.toLowerCase();
    if (cp !== "all" && cp !== platform) continue;
    if (chk.scopeLevel === "surface" && chk.scopeSurface && surface) {
      if (chk.scopeSurface.toLowerCase() !== surface) continue;
    }

    const existing = merged.get(chk.kind);
    if (!existing) {
      merged.set(chk.kind, { kind: chk.kind, params: { ...chk.params } });
    } else {
      const nextParams: RenderCheckSpec["params"] = { ...existing.params, ...chk.params };
      // Preserve strictest numeric floors (`minLc`, `minPx`) and tightest spread (`maxSpreadPx`)
      if (typeof existing.params.minLc === "number" && typeof chk.params.minLc === "number") {
        nextParams.minLc = Math.max(existing.params.minLc, chk.params.minLc);
      }
      if (typeof existing.params.minPx === "number" && typeof chk.params.minPx === "number") {
        nextParams.minPx = Math.max(existing.params.minPx, chk.params.minPx);
      }
      if (
        typeof existing.params.maxSpreadPx === "number" &&
        typeof chk.params.maxSpreadPx === "number"
      ) {
        nextParams.maxSpreadPx = Math.min(existing.params.maxSpreadPx, chk.params.maxSpreadPx);
      }
      merged.set(chk.kind, { kind: chk.kind, params: nextParams });
    }
  }

  return [...merged.values()];
}

const BANNED_FILLER_RE = /\b(please|sorry|maybe|delighted|seamless|seamlessly|leverage|unlock)\b/i;

function isProseFilePath(filePath: string): boolean {
  const ext = extname(filePath).toLowerCase();
  return ext === ".md" || ext === ".mdx" || ext === ".txt" || ext === ".rst";
}

function evaluateProseFilesOffline(filePaths: readonly string[]): {
  results: RenderCheckResult[];
  observation: RenderedObservation | null;
} {
  const firstProse = filePaths.find(isProseFilePath);
  if (!firstProse) return { results: [], observation: null };

  const dissected = dissectProseFile(firstProse);
  const results = DEFAULT_MEDIUM_REGISTRY.listCheckKinds("prose_doc").map((kind) =>
    evaluateRenderCheck({ kind, params: {} }, dissected.observation)
  );
  // Also check middle dots in prose content
  const raw = readFileSync(firstProse, "utf8");
  const hasMiddleDot = raw.includes("\u00b7");
  results.push({
    kind: "no_middle_dots",
    pass: !hasMiddleDot,
    measured: { hits: hasMiddleDot ? 1 : 0 },
    failingBoxKeys: hasMiddleDot ? ["prose:dots"] : [],
    message: hasMiddleDot ? "Found decorative middle dot separator." : "Zero middle dots."
  });
  return { results, observation: dissected.observation };
}

async function evaluateLiveFixTarget(
  url: string,
  options: PalateFixOptions,
  fileContents: readonly { path: string; content: string }[],
  workspace: PalateWorkspaceData
): Promise<{ observation: RenderedObservation; results: RenderCheckResult[] }> {
  const observation = await captureRenderedObservation(
    { url },
    {
      width: options.viewportWidth ?? 1440,
      height: options.viewportHeight ?? 900,
      settleMs: 120,
      probeMobile: false,
      probeInteractiveStates: true,
      context: {
        platform: options.platform ?? "web",
        surface: options.surface ?? "primary"
      }
    }
  );
  const checkSpecs = resolveFixWebChecks(workspace, {
    platform: options.platform,
    surface: options.surface
  });
  const results = checkSpecs.map((spec) => evaluateRenderCheck(spec, observation));

  // Detect banned filler copy across rendered copyLines so HTML copy defects self-repair too
  const fillerHit =
    observation.copyLines.some((c) => BANNED_FILLER_RE.test(c.text)) ||
    fileContents.some((f) => /\.(html?|md|txt)$/i.test(f.path) && BANNED_FILLER_RE.test(f.content));
  results.push({
    kind: "no_banned_filler",
    pass: !fillerHit,
    measured: { fillerDetected: fillerHit },
    failingBoxKeys: fillerHit ? ["copy:filler"] : [],
    message: fillerHit ? "Detected banned marketing filler terms." : "Zero banned filler terms."
  });

  return { observation, results };
}

/**
 * Closed-loop Tier 0 deterministic self-repair engine (`palate fix`):
 * Verifies failing checks, synthesizes minimal exact patches (defaulting to `--dry-run`
 * unified diff preview), writes atomic backups when `--apply` is passed, re-verifies up to
 * 2 iterations in headless Chromium, and optionally records the verified `(before, after)`
 * trajectory to `.palate/store/palate.db` when `--record` is passed.
 */
export async function runPalateFix(
  options: PalateFixOptions,
  workspace: PalateWorkspaceData
): Promise<PalateFixReport> {
  const dryRun = !options.apply;
  const maxIterations = Math.max(1, Math.min(2, options.maxIterations ?? 2));
  const resolvedFiles = options.files.map((f) => resolve(f));

  const readCurrentFiles = () =>
    resolvedFiles.map((filePath) => ({
      path: filePath,
      displayPath: basename(filePath),
      content: readFileSync(filePath, "utf8")
    }));

  const evaluateCurrent = async () => {
    const filesNow = readCurrentFiles();
    if (options.url) {
      return evaluateLiveFixTarget(options.url, options, filesNow, workspace);
    }
    return evaluateProseFilesOffline(resolvedFiles);
  };

  const initial = await evaluateCurrent();
  const beforeObs = initial.observation;
  const beforeFailing = initial.results.filter((r) => !r.pass);
  const beforePassed = beforeFailing.length === 0;

  if (beforePassed) {
    return {
      dryRun,
      url: options.url ?? null,
      files: resolvedFiles,
      iterations: 0,
      beforePassed: true,
      afterPassed: true,
      beforeFailingChecks: [],
      afterFailingChecks: [],
      patches: [],
      backupsCreated: [],
      recordedTrajectoryId: null,
      activatedChecks: [],
      summary: "Target already passes all Tier 0 deterministic checks; no patches needed."
    };
  }

  const backupsCreated: string[] = [];
  const cumulativePatches = new Map<string, FilePatch>();
  let currentEval = initial;
  let iterations = 0;

  for (let iter = 1; iter <= maxIterations; iter++) {
    const failingNow = currentEval.results.filter((r) => !r.pass);
    if (failingNow.length === 0) break;

    const filesNow = readCurrentFiles();
    const plan = synthesizeDeterministicPatches({
      files: filesNow.map((f) => ({ path: f.displayPath, content: f.content })),
      failingChecks: failingNow,
      observation: currentEval.observation
    });

    if (plan.patches.length === 0) break;
    iterations = iter;

    const pathByDisplay = new Map(filesNow.map((f) => [f.displayPath, f.path]));
    for (const patch of plan.patches) {
      const fullPath = pathByDisplay.get(patch.path) ?? patch.path;
      cumulativePatches.set(fullPath, { ...patch, path: fullPath });
    }

    if (dryRun) {
      break;
    }

    for (const patch of plan.patches) {
      const fullPath = pathByDisplay.get(patch.path) ?? patch.path;
      const writeRes = writeFileAtomicWithBackup(fullPath, patch.patchedContent);
      if (writeRes.backupPath) {
        backupsCreated.push(writeRes.backupPath);
      }
    }

    currentEval = await evaluateCurrent();
    if (currentEval.results.every((r) => r.pass)) {
      break;
    }
  }

  const afterObs = currentEval.observation;
  const afterFailing = currentEval.results.filter((r) => !r.pass);
  const afterPassed = dryRun ? false : afterFailing.length === 0;

  let recordedTrajectoryId: string | null = null;
  let activatedChecks: string[] = [];

  if (!dryRun && options.record && afterPassed && beforeObs && afterObs) {
    const now = new Date().toISOString();
    const hash = createHash("sha256")
      .update(`${options.url ?? resolvedFiles.join(",")}|${now}|${beforeFailing.map((c) => c.kind).join(",")}`)
      .digest("hex")
      .slice(0, 12);
    const trajId = `traj:fix:${hash}`;
    const diff = computeCrossMediumDiff(beforeObs, afterObs);

    const checkKinds =
      beforeObs.medium === "prose_doc"
        ? [...DEFAULT_MEDIUM_REGISTRY.listCheckKinds("prose_doc")]
        : [...WEB_DOM_CHECK_KINDS];
    const synthesizedChecks: AcceptanceGatedCheck[] = [];
    for (const kind of checkKinds) {
      const check = synthesizeAndGateCheck(
        { id: `chk:fix:${hash}:${kind}`, trajectoryId: trajId, kind },
        beforeObs,
        afterObs
      );
      if (check.gateState === "active") {
        synthesizedChecks.push(check);
      }
    }

    const failingList = beforeFailing.map((c) => c.kind).join(", ");
    const traj = parsePreferenceTrajectory({
      schemaVersion: "palate.trajectory/v1",
      id: trajId,
      recordedAt: now,
      source: {
        kind: "live_render_diff",
        sessionRef: "palate:fix",
        confidence: 1
      },
      context: {
        productType: "web_app",
        platform: options.platform ?? beforeObs.context.platform,
        surface: options.surface ?? beforeObs.context.surface,
        formFactor: "laptop",
        occasion: "self_repair",
        medium: beforeObs.medium ?? "web_dom"
      },
      beforeRejected: beforeObs,
      afterKept: afterObs,
      beforeSummary: redactText(`Failed Tier 0 checks (${failingList}).`),
      afterSummary: redactText(
        `Deterministically repaired ${failingList} via palate fix (${iterations} iteration(s)).`
      ),
      diff,
      ownerWords: redactText(`Self-repaired Tier 0 defects: ${failingList}.`),
      scope: {
        level: "surface",
        platform: options.platform ?? beforeObs.context.platform,
        surface: options.surface ?? beforeObs.context.surface
      },
      ontologyTags: ["quality.accessibility", "layout.size", "words.voice"],
      craftConceptIds: [],
      standing: "active",
      supersededBy: null,
      originLayer: "workspace",
      synthesizedChecks
    });

    const store = new PalateStore(workspace.storeDir);
    try {
      store.recordTrajectory(traj, "verifier");
    } finally {
      store.close();
    }
    recordedTrajectoryId = traj.id;
    activatedChecks = synthesizedChecks.map((c) => c.kind);
  }

  const patchesOut = [...cumulativePatches.values()].map((p) => ({
    path: p.path,
    unifiedDiff: p.unifiedDiff,
    repairs: p.repairs
  }));

  const summary = dryRun
    ? `Dry-run preview: synthesized ${patchesOut.length} patch(es) for ${beforeFailing.length} failing Tier 0 check(s). Pass --apply to write atomic backups and re-verify.`
    : afterPassed
      ? `Repaired ${beforeFailing.length} Tier 0 defect(s) across ${patchesOut.length} file(s) in ${iterations} iteration(s); live re-verification passed 100%.`
      : `Applied ${patchesOut.length} patch(es) over ${iterations} iteration(s); ${afterFailing.length} check(s) still require manual review (${afterFailing.map((c) => c.kind).join(", ")}).`;

  return {
    dryRun,
    url: options.url ?? null,
    files: resolvedFiles,
    iterations,
    beforePassed,
    afterPassed,
    beforeFailingChecks: beforeFailing.map((c) => c.kind),
    afterFailingChecks: afterFailing.map((c) => c.kind),
    patches: patchesOut,
    backupsCreated,
    recordedTrajectoryId,
    activatedChecks,
    summary
  };
}
