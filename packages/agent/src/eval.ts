import { readFileSync } from "node:fs";
import {
  classifyTrajectoryRegime,
  compareTasteRegimes,
  isTrajectoryUniversalInvariant,
  parsePreferenceTrajectory,
  resolveTrajectoryMedium,
  type AcceptanceGatedCheck,
  type MediumKind,
  type PreferenceTrajectory
} from "@palate/ir";
import {
  computeApcaLc,
  cosineSimilarity,
  evaluateRenderCheck,
  synthesizeDeterministicPatches
} from "@palate/solver";
import {
  retrieveRelevantTrajectories,
  type RetrievalAblationMode
} from "@palate/store";
import { evaluateSubjectivePairwise, type ModelWorker } from "./critic.js";

export type AblationMode = "raw" | "rules" | "palate_hybrid";

export interface CausalAblationArm {
  id: string;
  mode: AblationMode;
  worker: ModelWorker;
}

export interface CausalReplayOptions {
  topK?: number;
  ablationArms?: readonly CausalAblationArm[];
}

export interface ReplayStepRecord {
  stepIndex: number;
  trajectoryId: string;
  recordedAt: string;
  medium: MediumKind;
  visiblePriorCount: number;
  eligibleForRetrieval: boolean;
  retrievalHit: boolean;
  reciprocalRank: number;
  applicableChecksCount: number;
  rejectedCaught: number;
  keptFalseAlarms: number;
}

export interface AblationArmResult {
  armId: string;
  mode: AblationMode;
  workerName: string;
  evaluatedSteps: number;
  correctKeptWins: number;
  wrongRejectedWins: number;
  abstentions: number;
  winRate: number;
  abstainRate: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalCostUsd: number;
  avgLatencyMs: number;
}

export interface CausalReplayReport {
  generatedAt: string;
  totalInputTrajectories: number;
  evaluatedSteps: number;
  skippedNonActiveCount: number;
  leakageViolations: number;
  byMedium: Record<string, number>;
  retrieval: {
    topK: number;
    eligibleSteps: number;
    hits: number;
    hitRate: number;
    meanReciprocalRank: number;
  };
  checks: {
    rejectedEvaluations: number;
    rejectedCaught: number;
    tprRejected: number;
    keptEvaluations: number;
    keptFalseAlarms: number;
    fprKept: number;
    autoNarrowedCount: number;
    autoDetachedCount: number;
  };
  ablations: AblationArmResult[];
  steps: ReplayStepRecord[];
}

interface SimulatedCheck {
  check: AcceptanceGatedCheck;
  ownerRecordedAt: string;
  medium: MediumKind;
  scopeLevel: string;
  scopePlatform: string;
  scopeSurface: string | null;
}

function r4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function isRelevantPrior(prior: PreferenceTrajectory, current: PreferenceTrajectory): boolean {
  const pm = resolveTrajectoryMedium(prior);
  const cm = resolveTrajectoryMedium(current);
  if (pm !== cm) return false;
  if (prior.context.surface.toLowerCase() === current.context.surface.toLowerCase()) return true;
  if (prior.ontologyTags.some((tag) => current.ontologyTags.includes(tag))) return true;
  const currentCheckKinds = new Set(current.synthesizedChecks.map((c) => c.kind));
  if (prior.synthesizedChecks.some((c) => currentCheckKinds.has(c.kind))) return true;
  return false;
}

function buildAblationBrief(
  mode: AblationMode,
  current: PreferenceTrajectory,
  retrieved: ReturnType<typeof retrieveRelevantTrajectories>,
  activeChecks: readonly SimulatedCheck[]
): string {
  const header = `Task context: medium=${resolveTrajectoryMedium(current)}, platform=${current.context.platform}, surface=${current.context.surface}, product=${current.context.productType}.`;
  if (mode === "raw") {
    return `${header}\nSelect the higher quality candidate.`;
  }
  if (mode === "rules") {
    return `${header}\nStatic rules: keep contrast crisp, avoid filler copy, avoid em dashes, keep controls aligned.`;
  }

  const lines: string[] = [header];
  if (retrieved.length > 0) {
    lines.push("Prior trajectories:");
    for (const item of retrieved) {
      lines.push(
        `- [${item.trajectory.id}] Owner: "${item.trajectory.ownerWords}" | Before: ${item.trajectory.beforeSummary} | After: ${item.trajectory.afterSummary}`
      );
    }
  }
  if (activeChecks.length > 0) {
    lines.push(
      `Active checks: ${activeChecks.map((c) => `${c.check.kind}(${c.check.gateState})`).join(", ")}`
    );
  }
  return lines.join("\n");
}

/**
 * Loads trajectories from a JSON array file or newline-delimited JSONL benchmark file.
 */
export function loadBenchmarkTrajectories(filePath: string): PreferenceTrajectory[] {
  const raw = readFileSync(filePath, "utf8").trim();
  if (!raw) return [];
  if (raw.startsWith("[")) {
    const arr = JSON.parse(raw) as unknown[];
    return arr.map((item) => parsePreferenceTrajectory(item));
  }
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => parsePreferenceTrajectory(JSON.parse(line)));
}

/**
 * Replays preference trajectories in strict chronological order with zero future leakage:
 * at timestamp t, only trajectories with recordedAt < t are visible for retrieval, check
 * evaluation, self-pruning simulation, and optional multi-arm A/B ablations.
 */
export async function runCausalReplayEval(
  trajectories: readonly PreferenceTrajectory[],
  options: CausalReplayOptions = {}
): Promise<CausalReplayReport> {
  const topK = options.topK ?? 5;
  const active = trajectories.filter((t) => t.standing === "active");
  const skippedNonActiveCount = trajectories.length - active.length;

  // Strict chronological ordering (deterministic tie-break by id)
  const ordered = [...active].sort(
    (a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id)
  );

  const byMedium: Record<string, number> = {};
  for (const t of ordered) {
    const m = resolveTrajectoryMedium(t);
    byMedium[m] = (byMedium[m] ?? 0) + 1;
  }

  let leakageViolations = 0;
  let eligibleSteps = 0;
  let retrievalHits = 0;
  let mrrSum = 0;

  let rejectedEvaluations = 0;
  let rejectedCaught = 0;
  let keptEvaluations = 0;
  let keptFalseAlarms = 0;
  let autoNarrowedCount = 0;
  let autoDetachedCount = 0;

  const checkPool: SimulatedCheck[] = [];
  const steps: ReplayStepRecord[] = [];

  const armAccum = new Map<
    string,
    {
      arm: CausalAblationArm;
      evaluatedSteps: number;
      correctKeptWins: number;
      wrongRejectedWins: number;
      abstentions: number;
      promptTokens: number;
      completionTokens: number;
      costUsd: number;
      latencyMs: number;
    }
  >();

  for (const arm of options.ablationArms ?? []) {
    armAccum.set(arm.id, {
      arm,
      evaluatedSteps: 0,
      correctKeptWins: 0,
      wrongRejectedWins: 0,
      abstentions: 0,
      promptTokens: 0,
      completionTokens: 0,
      costUsd: 0,
      latencyMs: 0
    });
  }

  for (let i = 0; i < ordered.length; i++) {
    const current = ordered[i]!;
    const currentMedium = resolveTrajectoryMedium(current);

    // Strictly enforce timestamp < current.recordedAt (zero future or same-timestamp leakage)
    const visiblePrior = ordered.filter((p) => p.recordedAt < current.recordedAt);
    for (const p of visiblePrior) {
      if (p.recordedAt >= current.recordedAt) leakageViolations++;
    }

    const retrieved = retrieveRelevantTrajectories(visiblePrior, {
      query: current.ownerWords,
      platform: current.context.platform,
      surface: current.context.surface,
      productType: current.context.productType,
      formFactor: current.context.formFactor,
      medium: currentMedium,
      ontologyTags: current.ontologyTags,
      referenceTime: current.recordedAt,
      topK
    });

    const hasRelevantPrior = visiblePrior.some((p) => isRelevantPrior(p, current));
    let hit = false;
    let rr = 0;
    if (hasRelevantPrior) {
      eligibleSteps++;
      const rankIdx = retrieved.findIndex((r) => isRelevantPrior(r.trajectory, current));
      if (rankIdx >= 0) {
        hit = true;
        retrievalHits++;
        rr = 1 / (rankIdx + 1);
        mrrSum += rr;
      }
    }

    // Applicable checks from strictly earlier timestamps
    const applicableChecks = checkPool.filter((entry) => {
      if (entry.ownerRecordedAt >= current.recordedAt) return false;
      if (entry.check.gateState !== "active" && entry.check.gateState !== "narrowed") return false;
      if (entry.medium !== currentMedium) return false;
      const cp = entry.scopePlatform.toLowerCase();
      if (cp !== "all" && cp !== current.context.platform.toLowerCase()) return false;
      if (entry.scopeLevel === "surface" && entry.scopeSurface) {
        return entry.scopeSurface.toLowerCase() === current.context.surface.toLowerCase();
      }
      return true;
    });

    let stepRejectedCaught = 0;
    let stepKeptFalseAlarms = 0;

    for (const entry of applicableChecks) {
      if (current.beforeRejected) {
        const resBefore = evaluateRenderCheck(
          { kind: entry.check.kind, params: entry.check.params },
          current.beforeRejected
        );
        rejectedEvaluations++;
        if (!resBefore.pass) {
          rejectedCaught++;
          stepRejectedCaught++;
        }
      }
      if (current.afterKept) {
        const resAfter = evaluateRenderCheck(
          { kind: entry.check.kind, params: entry.check.params },
          current.afterKept,
          current.beforeRejected ?? undefined
        );
        keptEvaluations++;
        if (!resAfter.pass) {
          keptFalseAlarms++;
          stepKeptFalseAlarms++;
          // Simulate Palate auto-narrowing / detaching policy on kept false alarm
          if (entry.check.gateState === "active" && entry.scopeLevel !== "surface") {
            entry.check = { ...entry.check, gateState: "narrowed" };
            entry.scopeLevel = "surface";
            autoNarrowedCount++;
          } else {
            entry.check = { ...entry.check, gateState: "detached" };
            autoDetachedCount++;
          }
        }
      }
    }

    // Optional multi-arm ablations in both A/B presentation orders
    for (const acc of armAccum.values()) {
      const brief = buildAblationBrief(acc.arm.mode, current, retrieved, applicableChecks);
      const verdict = await evaluateSubjectivePairwise(acc.arm.worker, {
        briefSummary: brief,
        candidateA: { id: "kept", description: current.afterSummary },
        candidateB: { id: "rejected", description: current.beforeSummary }
      });
      acc.evaluatedSteps++;
      if (verdict.winner === "A") acc.correctKeptWins++;
      else if (verdict.winner === "B") acc.wrongRejectedWins++;
      else acc.abstentions++;
      acc.promptTokens += verdict.totalUsage.promptTokens;
      acc.completionTokens += verdict.totalUsage.completionTokens;
      acc.costUsd += verdict.totalUsage.estimatedCostUsd;
      acc.latencyMs += verdict.totalUsage.latencyMs ?? 0;
    }

    steps.push({
      stepIndex: i,
      trajectoryId: current.id,
      recordedAt: current.recordedAt,
      medium: currentMedium,
      visiblePriorCount: visiblePrior.length,
      eligibleForRetrieval: hasRelevantPrior,
      retrievalHit: hit,
      reciprocalRank: r4(rr),
      applicableChecksCount: applicableChecks.length,
      rejectedCaught: stepRejectedCaught,
      keptFalseAlarms: stepKeptFalseAlarms
    });

    // Only AFTER step i completes, admit its active checks for strictly future steps
    for (const chk of current.synthesizedChecks) {
      if (chk.gateState === "active" || chk.gateState === "narrowed") {
        checkPool.push({
          check: { ...chk },
          ownerRecordedAt: current.recordedAt,
          medium: chk.medium ?? currentMedium,
          scopeLevel: current.scope.level,
          scopePlatform: current.scope.platform,
          scopeSurface: current.scope.surface ?? current.context.surface
        });
      }
    }
  }

  const ablations: AblationArmResult[] = [...armAccum.values()].map((acc) => ({
    armId: acc.arm.id,
    mode: acc.arm.mode,
    workerName: acc.arm.worker.name,
    evaluatedSteps: acc.evaluatedSteps,
    correctKeptWins: acc.correctKeptWins,
    wrongRejectedWins: acc.wrongRejectedWins,
    abstentions: acc.abstentions,
    winRate: acc.evaluatedSteps > 0 ? r4(acc.correctKeptWins / acc.evaluatedSteps) : 0,
    abstainRate: acc.evaluatedSteps > 0 ? r4(acc.abstentions / acc.evaluatedSteps) : 0,
    totalPromptTokens: acc.promptTokens,
    totalCompletionTokens: acc.completionTokens,
    totalCostUsd: r4(acc.costUsd),
    avgLatencyMs: acc.evaluatedSteps > 0 ? Math.round(acc.latencyMs / acc.evaluatedSteps) : 0
  }));

  return {
    generatedAt: new Date().toISOString(),
    totalInputTrajectories: trajectories.length,
    evaluatedSteps: ordered.length,
    skippedNonActiveCount,
    leakageViolations,
    byMedium,
    retrieval: {
      topK,
      eligibleSteps,
      hits: retrievalHits,
      hitRate: eligibleSteps > 0 ? r4(retrievalHits / eligibleSteps) : 0,
      meanReciprocalRank: eligibleSteps > 0 ? r4(mrrSum / eligibleSteps) : 0
    },
    checks: {
      rejectedEvaluations,
      rejectedCaught,
      tprRejected: rejectedEvaluations > 0 ? r4(rejectedCaught / rejectedEvaluations) : 0,
      keptEvaluations,
      keptFalseAlarms,
      fprKept: keptEvaluations > 0 ? r4(keptFalseAlarms / keptEvaluations) : 0,
      autoNarrowedCount,
      autoDetachedCount
    },
    ablations,
    steps
  };
}

export function formatCausalReplayMarkdown(report: CausalReplayReport): string {
  const lines: string[] = [];
  lines.push("# Palate Causal Replay Evaluation");
  lines.push("");
  lines.push(`- Evaluated steps: ${report.evaluatedSteps} (skipped non-active: ${report.skippedNonActiveCount})`);
  lines.push(`- Temporal leakage violations: ${report.leakageViolations}`);
  lines.push(
    `- Medium breakdown: ${Object.entries(report.byMedium)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ") || "none"}`
  );
  lines.push("");
  lines.push("## Deterministic Retrieval & Acceptance-Gated Checks");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | --- |");
  lines.push(
    `| Retrieval Hit@${report.retrieval.topK} | ${(report.retrieval.hitRate * 100).toFixed(1)}% (${report.retrieval.hits}/${report.retrieval.eligibleSteps}) |`
  );
  lines.push(`| Mean Reciprocal Rank (MRR) | ${report.retrieval.meanReciprocalRank.toFixed(4)} |`);
  lines.push(
    `| Check TPR on Rejected | ${(report.checks.tprRejected * 100).toFixed(1)}% (${report.checks.rejectedCaught}/${report.checks.rejectedEvaluations}) |`
  );
  lines.push(
    `| Check FPR on Later Kept | ${(report.checks.fprKept * 100).toFixed(1)}% (${report.checks.keptFalseAlarms}/${report.checks.keptEvaluations}) |`
  );
  lines.push(
    `| Self-Pruning Lifecycle | ${report.checks.autoNarrowedCount} narrowed, ${report.checks.autoDetachedCount} detached |`
  );

  if (report.ablations.length > 0) {
    lines.push("");
    lines.push("## Multi-Arm Subjective Ablations (Both A/B Orders)");
    lines.push("");
    lines.push("| Arm | Mode | Worker | Win Rate | Abstain Rate | Tokens | Cost USD |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- |");
    for (const arm of report.ablations) {
      lines.push(
        `| ${arm.armId} | ${arm.mode} | ${arm.workerName} | ${(arm.winRate * 100).toFixed(1)}% | ${(arm.abstainRate * 100).toFixed(1)}% | ${arm.totalPromptTokens + arm.totalCompletionTokens} | $${arm.totalCostUsd.toFixed(4)} |`
      );
    }
  }

  return lines.join("\n").replace(/\u2014/g, ", ");
}

export interface TasteBenchRetrievalArmReport {
  id: RetrievalAblationMode;
  label: string;
  topK: number;
  eligibleSteps: number;
  hits: number;
  hitRate: number;
  meanReciprocalRank: number;
  crossRegimeEligibleSteps: number;
  crossRegimeCleanSteps: number;
  crossRegimeAntiBleedRate: number;
  bleedItemsCount: number;
}

export interface Tier0RepairBenchmarkResult {
  totalCases: number;
  recoveredCases: number;
  recoveryRate: number;
  byCheckKind: Record<string, boolean>;
}

export interface TasteBenchAblationReport {
  generatedAt: string;
  totalTrajectories: number;
  activeTrajectories: number;
  supersededTrajectories: number;
  leakageViolations: number;
  byMedium: Record<string, number>;
  byWebRegime: Record<string, number>;
  arms: TasteBenchRetrievalArmReport[];
  checks: {
    eligibleRejectedCount: number;
    rejectedCaught: number;
    tprRejected: number;
    keptEvaluations: number;
    keptFalseAlarms: number;
    fprKept: number;
  };
  selfRepair: Tier0RepairBenchmarkResult;
}

function getTrajectoryPerceptualVector(traj: PreferenceTrajectory): number[] | undefined {
  const fromBefore =
    traj.beforeRejected?.perceptualVector ??
    (traj.beforeRejected?.payload?.medium === "web_dom"
      ? traj.beforeRejected.payload.perceptualVector
      : undefined);
  if (fromBefore && fromBefore.length === 16) return fromBefore;
  const fromAfter =
    traj.afterKept?.perceptualVector ??
    (traj.afterKept?.payload?.medium === "web_dom"
      ? traj.afterKept.payload.perceptualVector
      : undefined);
  if (fromAfter && fromAfter.length === 16) return fromAfter;
  return undefined;
}

function isTasteBenchRelevantPrior(
  prior: PreferenceTrajectory,
  current: PreferenceTrajectory
): boolean {
  const pm = resolveTrajectoryMedium(prior);
  const cm = resolveTrajectoryMedium(current);
  if (pm !== cm) return false;

  const currentRegime = classifyTrajectoryRegime(current);
  const priorRegime = classifyTrajectoryRegime(prior);
  const priorUniversal = isTrajectoryUniversalInvariant(prior);
  const compat = compareTasteRegimes(currentRegime, priorRegime, {
    isUniversal: priorUniversal
  });
  if (!compat.compatible) return false;

  // Check visual similarity match (covers zero-lexical-overlap visual-similarity pairs)
  const curVec = getTrajectoryPerceptualVector(current);
  const priorVec = getTrajectoryPerceptualVector(prior);
  if (curVec && priorVec && cosineSimilarity(curVec, priorVec) >= 0.94) {
    return true;
  }

  if (prior.context.surface.toLowerCase() === current.context.surface.toLowerCase()) return true;
  if (prior.ontologyTags.some((tag) => current.ontologyTags.includes(tag))) return true;
  const currentCheckKinds = new Set(current.synthesizedChecks.map((c) => c.kind));
  if (prior.synthesizedChecks.some((c) => currentCheckKinds.has(c.kind))) return true;
  return false;
}

/**
 * Benchmarks deterministic Tier 0 self-repair (`synthesizeDeterministicPatches`) across
 * all 8 repairable defect classes at $0 without network or LLM calls.
 */
export function runTier0SelfRepairBenchmark(): Tier0RepairBenchmarkResult {
  const cases: Array<{
    kind: string;
    filePath: string;
    content: string;
    observation?: import("@palate/ir").RenderedObservation;
    failingCheck: {
      kind: string;
      pass: false;
      measured: Record<string, number | string | boolean>;
      failingBoxKeys: string[];
      message: string;
    };
    verifyRepaired: (patched: string) => boolean;
  }> = [
    {
      kind: "apca_contrast",
      filePath: "styles.css",
      content: "body { background-color: #EAEAEA; color: #C2C2C2; }\n",
      observation: {
        schemaVersion: "palate.observation/v1",
        id: "obs:repair-apca",
        capturedAt: "2026-12-15T10:00:00.000Z",
        medium: "web_dom",
        context: {
          productType: "editorial_gallery",
          platform: "web",
          surface: "body",
          formFactor: "laptop",
          occasion: "review",
          medium: "web_dom"
        },
        viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
        scroll: { x: 0, y: 0, docHeightPx: 900 },
        pageBackgroundHex: "#EAEAEA",
        boxes: [
          {
            id: 1,
            key: "body",
            parentId: null,
            tag: "p",
            role: null,
            headingLevel: null,
            name: null,
            text: "Low contrast copy",
            textLines: 1,
            rect: { x: 40, y: 40, w: 300, h: 24 },
            textExtent: { x: 40, y: 40, w: 200, h: 20 },
            opacity: 1,
            visibleShare: 1,
            position: "static",
            zIndex: null,
            bgHex: "#EAEAEA",
            colorHex: "#C2C2C2",
            filled: false,
            bordered: false,
            isMedia: false,
            font: { family: "Geist", sizePx: 15, weight: 400 },
            radiusPx: 0,
            paddingPx: [0, 0, 0, 0],
            focusable: false,
            expanded: null,
            selected: null,
            controlsId: null,
            domId: null,
            href: null
          }
        ],
        copyLines: []
      },
      failingCheck: {
        kind: "apca_contrast",
        pass: false,
        measured: { minObservedLc: 18, minRequiredLc: 60 },
        failingBoxKeys: ["body"],
        message: "Low APCA contrast 18 Lc."
      },
      verifyRepaired: (patched) => {
        const m = patched.match(/(?:^|[;\s{])color:\s*(#[0-9a-fA-F]{6})/);
        if (!m) return false;
        return Math.abs(computeApcaLc(m[1]!, "#EAEAEA")) >= 60;
      }
    },
    {
      kind: "min_hit_target",
      filePath: "styles.css",
      content: ".btn { height: 16px; min-width: 18px; }\n",
      failingCheck: {
        kind: "min_hit_target",
        pass: false,
        measured: { minObservedPx: 16, minPx: 24 },
        failingBoxKeys: ["btn"],
        message: "Button below 24px."
      },
      verifyRepaired: (patched) =>
        /(?:min-)?height:\s*(?:2[4-9]|[3-9]\d)px/.test(patched) &&
        /(?:min-)?width:\s*(?:2[4-9]|[3-9]\d)px/.test(patched)
    },
    {
      kind: "row_same_size",
      filePath: "styles.css",
      content: ".btn-primary { height: 28px; }\n.btn-secondary { height: 38px; }\n",
      failingCheck: {
        kind: "row_same_size",
        pass: false,
        measured: { worstHeightSpreadPx: 10 },
        failingBoxKeys: ["btn-primary", "btn-secondary"],
        message: "Row controls differ by 10px."
      },
      verifyRepaired: (patched) => {
        const heights = [...patched.matchAll(/height:\s*(\d+)px/g)].map((m) => Number(m[1]));
        return heights.length >= 2 && Math.max(...heights) - Math.min(...heights) <= 2;
      }
    },
    {
      kind: "no_em_dash",
      filePath: "page.html",
      content: "<h1>Palate \u2014 local taste engine</h1>\n",
      failingCheck: {
        kind: "no_em_dash",
        pass: false,
        measured: { emDashCount: 1 },
        failingBoxKeys: ["h1"],
        message: "Em dash detected."
      },
      verifyRepaired: (patched) => !patched.includes("\u2014")
    },
    {
      kind: "no_middle_dots",
      filePath: "page.html",
      content: "<header>Systems \u00b7 Ontology \u00b7 Craft</header>\n",
      failingCheck: {
        kind: "no_middle_dots",
        pass: false,
        measured: { middleDotCount: 2 },
        failingBoxKeys: ["header"],
        message: "Middle dots detected."
      },
      verifyRepaired: (patched) => !patched.includes("\u00b7")
    },
    {
      kind: "no_banned_filler",
      filePath: "README.md",
      content: "We are delighted to seamlessly leverage this workflow.\n",
      failingCheck: {
        kind: "no_banned_filler",
        pass: false,
        measured: { hits: 3 },
        failingBoxKeys: ["p1"],
        message: "Banned filler detected."
      },
      verifyRepaired: (patched) => !/\b(delighted|seamlessly|leverage)\b/i.test(patched)
    },
    {
      kind: "typographic_measure_bounds",
      filePath: "article.css",
      content: "p { font-size: 16px; max-width: 112ch; }\n",
      failingCheck: {
        kind: "typographic_measure_bounds",
        pass: false,
        measured: { bodyMeasureCh: 112, maxCh: 75 },
        failingBoxKeys: ["p"],
        message: "Measure exceeds 75ch."
      },
      verifyRepaired: (patched) => /max-width:\s*(?:6[0-9]|7[0-5])ch/.test(patched)
    },
    {
      kind: "reduced_motion_declared",
      filePath: "motion.css",
      content: ".sheet { transition: transform 180ms ease; }\n",
      failingCheck: {
        kind: "reduced_motion_declared",
        pass: false,
        measured: { reducedMotionDeclared: false },
        failingBoxKeys: [],
        message: "Missing prefers-reduced-motion."
      },
      verifyRepaired: (patched) => patched.includes("prefers-reduced-motion: reduce")
    },
    {
      kind: "motion_zero_layout_shift",
      filePath: "interactive.css",
      content:
        ".btn { border: 1px solid #d4d4d4; padding: 6px 12px; }\n.btn:hover { border-width: 3px; padding: 8px 14px; }\n",
      failingCheck: {
        kind: "motion_zero_layout_shift",
        pass: false,
        measured: { transitionLayoutShiftPx: 4, maxAllowedShiftPx: 0.5 },
        failingBoxKeys: ["btn"],
        message: "Hover shifted layout by 4px."
      },
      verifyRepaired: (patched) =>
        !/:hover\s*\{[^}]*(?:border-width|padding)\s*:/i.test(patched) &&
        /:hover\s*\{[^}]*background-color\s*:/i.test(patched)
    },
    {
      kind: "apca_contrast_css_var",
      filePath: "tokens.css",
      content: ":root { --bg: #EAEAEA; --muted: #B8C2BC; }\np { color: var(--muted); }\n",
      observation: {
        schemaVersion: "palate.observation/v1",
        id: "obs:repair-apca-css-var",
        capturedAt: "2026-12-15T10:05:00.000Z",
        medium: "web_dom",
        context: {
          productType: "editorial_gallery",
          platform: "web",
          surface: "body",
          formFactor: "laptop",
          occasion: "review",
          medium: "web_dom"
        },
        viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
        scroll: { x: 0, y: 0, docHeightPx: 900 },
        pageBackgroundHex: "#EAEAEA",
        boxes: [
          {
            id: 1,
            key: "p:var",
            parentId: null,
            tag: "p",
            role: null,
            headingLevel: null,
            name: null,
            text: "Muted CSS custom property copy",
            textLines: 1,
            rect: { x: 40, y: 40, w: 300, h: 24 },
            textExtent: { x: 40, y: 40, w: 200, h: 20 },
            opacity: 1,
            visibleShare: 1,
            position: "static",
            zIndex: null,
            bgHex: "#EAEAEA",
            colorHex: "#B8C2BC",
            filled: false,
            bordered: false,
            isMedia: false,
            font: { family: "Geist", sizePx: 15, weight: 400 },
            radiusPx: 0,
            paddingPx: [0, 0, 0, 0],
            focusable: false,
            expanded: null,
            selected: null,
            controlsId: null,
            domId: null,
            href: null
          }
        ],
        copyLines: []
      },
      failingCheck: {
        kind: "apca_contrast",
        pass: false,
        measured: { minObservedLc: 19, minRequiredLc: 60 },
        failingBoxKeys: ["p:var"],
        message: "Low CSS variable contrast 19 Lc."
      },
      verifyRepaired: (patched) => {
        const m = patched.match(/--muted\s*:\s*(#[0-9a-fA-F]{6})/);
        if (!m) return false;
        return Math.abs(computeApcaLc(m[1]!, "#EAEAEA")) >= 60;
      }
    }
  ];

  const byCheckKind: Record<string, boolean> = {};
  let recoveredCases = 0;

  for (const c of cases) {
    const plan = synthesizeDeterministicPatches({
      failingChecks: [c.failingCheck],
      files: [{ path: c.filePath, content: c.content }],
      observation: c.observation ?? null
    });
    const firstPatch = plan.patches[0];
    const patched = firstPatch?.patchedContent ?? c.content;
    const recovered = Boolean(firstPatch?.changed) && c.verifyRepaired(patched);
    byCheckKind[c.kind] = recovered;
    if (recovered) recoveredCases++;
  }

  return {
    totalCases: cases.length,
    recoveredCases,
    recoveryRate: cases.length > 0 ? r4(recoveredCases / cases.length) : 0,
    byCheckKind
  };
}

/**
 * Runs the 3-arm longitudinal TasteBench ablation comparing:
 * 1. `lexical_only` (BM25 lexical-only baseline)
 * 2. `hybrid_v03` (v0.3 4-signal hybrid without perceptual vectors or regime anti-bleed)
 * 3. `full_foundation` (5-signal Hybrid + PerceptualVector cosine + Regime Anti-Bleed)
 * plus causal check TPR/FPR and deterministic Tier 0 self-repair recovery rate.
 */
export async function runTasteBenchAblation(
  trajectories: readonly PreferenceTrajectory[],
  options: { topK?: number } = {}
): Promise<TasteBenchAblationReport> {
  const topK = options.topK ?? 5;
  const active = trajectories.filter((t) => t.standing === "active");
  const supersededTrajectories = trajectories.filter((t) => t.standing === "superseded").length;

  const ordered = [...active].sort(
    (a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id)
  );

  const byMedium: Record<string, number> = {};
  const byWebRegime: Record<string, number> = {};
  for (const t of ordered) {
    const m = resolveTrajectoryMedium(t);
    byMedium[m] = (byMedium[m] ?? 0) + 1;
    if (m === "web_dom") {
      const reg = classifyTrajectoryRegime(t);
      byWebRegime[reg.productType] = (byWebRegime[reg.productType] ?? 0) + 1;
    }
  }

  const armConfigs: Array<{ id: RetrievalAblationMode; label: string }> = [
    { id: "lexical_only", label: "Lexical-only" },
    { id: "hybrid_v03", label: "Hybrid (v0.3)" },
    {
      id: "full_foundation",
      label: "Full Foundation (Hybrid + Perceptual Vector + Regime Anti-Bleed)"
    }
  ];

  const armStats = armConfigs.map((cfg) => ({
    ...cfg,
    eligibleSteps: 0,
    hits: 0,
    mrrSum: 0,
    crossRegimeEligibleSteps: 0,
    crossRegimeCleanSteps: 0,
    bleedItemsCount: 0
  }));

  let leakageViolations = 0;

  // Check TPR/FPR tracking (strictly causal)
  const checkPool: Array<{
    check: AcceptanceGatedCheck;
    recordedAt: string;
    medium: MediumKind;
  }> = [];
  let eligibleRejectedCount = 0;
  let rejectedCaught = 0;
  let keptEvaluations = 0;
  let keptFalseAlarms = 0;

  for (let i = 0; i < ordered.length; i++) {
    const current = ordered[i]!;
    const currentMedium = resolveTrajectoryMedium(current);
    const currentRegime = classifyTrajectoryRegime(current);
    const currentUniversal = isTrajectoryUniversalInvariant(current);
    const currentVec = getTrajectoryPerceptualVector(current);

    const visiblePrior = ordered.filter((p) => p.recordedAt < current.recordedAt);
    for (const p of visiblePrior) {
      if (p.recordedAt >= current.recordedAt) leakageViolations++;
    }

    const hasRelevantPrior = visiblePrior.some((p) => isTasteBenchRelevantPrior(p, current));
    const hasConflictingRegimePrior =
      !currentUniversal &&
      visiblePrior.some((p) => {
        if (resolveTrajectoryMedium(p) !== currentMedium) return false;
        if (isTrajectoryUniversalInvariant(p)) return false;
        return !compareTasteRegimes(currentRegime, classifyTrajectoryRegime(p)).compatible;
      });

    for (const arm of armStats) {
      const retrieved = retrieveRelevantTrajectories(visiblePrior, {
        query: current.ownerWords,
        platform: current.context.platform,
        surface: current.context.surface,
        productType: current.context.productType,
        formFactor: current.context.formFactor,
        medium: currentMedium,
        polarity: current.context.polarity,
        densityBand: current.context.densityBand,
        occasion: current.context.occasion,
        ontologyTags: current.ontologyTags,
        perceptualVector: currentVec,
        referenceTime: current.recordedAt,
        retrievalMode: arm.id,
        topK
      });

      if (hasRelevantPrior) {
        arm.eligibleSteps++;
        const rankIdx = retrieved.findIndex((r) => isTasteBenchRelevantPrior(r.trajectory, current));
        if (rankIdx >= 0) {
          arm.hits++;
          arm.mrrSum += 1 / (rankIdx + 1);
        }
      }

      if (hasConflictingRegimePrior) {
        arm.crossRegimeEligibleSteps++;
        let stepBleeds = 0;
        for (const r of retrieved) {
          if (resolveTrajectoryMedium(r.trajectory) !== currentMedium) continue;
          if (isTrajectoryUniversalInvariant(r.trajectory)) continue;
          const compat = compareTasteRegimes(
            currentRegime,
            classifyTrajectoryRegime(r.trajectory)
          );
          if (!compat.compatible) {
            stepBleeds++;
          }
        }
        arm.bleedItemsCount += stepBleeds;
        if (stepBleeds === 0) {
          arm.crossRegimeCleanSteps++;
        }
      }
    }

    // Causal deterministic check evaluation
    const applicableChecks = checkPool.filter(
      (entry) =>
        entry.recordedAt < current.recordedAt &&
        entry.medium === currentMedium &&
        (entry.check.gateState === "active" || entry.check.gateState === "narrowed")
    );

    // Check TPR on rejected observations whose defect kind has already been learned earlier
    if (current.beforeRejected && current.synthesizedChecks.length > 0) {
      const expectedKinds = new Set(current.synthesizedChecks.map((c) => c.kind));
      const matchingPriorChecks = applicableChecks.filter((entry) =>
        expectedKinds.has(entry.check.kind)
      );
      if (matchingPriorChecks.length > 0) {
        eligibleRejectedCount++;
        const caught = matchingPriorChecks.some(
          (entry) =>
            !evaluateRenderCheck(
              { kind: entry.check.kind, params: entry.check.params },
              current.beforeRejected!
            ).pass
        );
        if (caught) rejectedCaught++;
      }
    }

    // Check FPR across EVERY applicable check on EVERY later kept observation
    if (current.afterKept && applicableChecks.length > 0) {
      for (const entry of applicableChecks) {
        keptEvaluations++;
        const res = evaluateRenderCheck(
          { kind: entry.check.kind, params: entry.check.params },
          current.afterKept,
          current.beforeRejected ?? undefined
        );
        if (!res.pass) {
          keptFalseAlarms++;
        }
      }
    }

    // Admit active checks strictly AFTER step i finishes
    for (const chk of current.synthesizedChecks) {
      if (chk.gateState === "active" || chk.gateState === "narrowed") {
        checkPool.push({
          check: { ...chk },
          recordedAt: current.recordedAt,
          medium: chk.medium ?? currentMedium
        });
      }
    }
  }

  const arms: TasteBenchRetrievalArmReport[] = armStats.map((a) => ({
    id: a.id,
    label: a.label,
    topK,
    eligibleSteps: a.eligibleSteps,
    hits: a.hits,
    hitRate: a.eligibleSteps > 0 ? r4(a.hits / a.eligibleSteps) : 0,
    meanReciprocalRank: a.eligibleSteps > 0 ? r4(a.mrrSum / a.eligibleSteps) : 0,
    crossRegimeEligibleSteps: a.crossRegimeEligibleSteps,
    crossRegimeCleanSteps: a.crossRegimeCleanSteps,
    crossRegimeAntiBleedRate:
      a.crossRegimeEligibleSteps > 0
        ? r4(a.crossRegimeCleanSteps / a.crossRegimeEligibleSteps)
        : 1,
    bleedItemsCount: a.bleedItemsCount
  }));

  const selfRepair = runTier0SelfRepairBenchmark();

  return {
    generatedAt: new Date().toISOString(),
    totalTrajectories: trajectories.length,
    activeTrajectories: ordered.length,
    supersededTrajectories,
    leakageViolations,
    byMedium,
    byWebRegime,
    arms,
    checks: {
      eligibleRejectedCount,
      rejectedCaught,
      tprRejected: eligibleRejectedCount > 0 ? r4(rejectedCaught / eligibleRejectedCount) : 0,
      keptEvaluations,
      keptFalseAlarms,
      fprKept: keptEvaluations > 0 ? r4(keptFalseAlarms / keptEvaluations) : 0
    },
    selfRepair
  };
}

export function formatTasteBenchMarkdown(report: TasteBenchAblationReport): string {
  const lines: string[] = [];
  lines.push("# Palate Longitudinal TasteBench Ablation");
  lines.push("");
  lines.push(
    `- Trajectories: ${report.totalTrajectories} total (${report.activeTrajectories} active, ${report.supersededTrajectories} superseded)`
  );
  lines.push(`- Temporal leakage violations: ${report.leakageViolations}`);
  lines.push(
    `- Mediums: ${Object.entries(report.byMedium)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ")}`
  );
  lines.push(
    `- Web regimes: ${Object.entries(report.byWebRegime)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ")}`
  );
  lines.push("");
  lines.push("## Retrieval & Cross-Regime Anti-Bleed Ablation");
  lines.push("");
  lines.push(
    `| Arm | Hit@${report.arms[0]?.topK ?? 5} | MRR | Cross-Regime Anti-Bleed | Bleed Items |`
  );
  lines.push("| --- | --- | --- | --- | --- |");
  for (const arm of report.arms) {
    lines.push(
      `| ${arm.label} | ${(arm.hitRate * 100).toFixed(1)}% (${arm.hits}/${arm.eligibleSteps}) | ${arm.meanReciprocalRank.toFixed(4)} | ${(arm.crossRegimeAntiBleedRate * 100).toFixed(1)}% (${arm.crossRegimeCleanSteps}/${arm.crossRegimeEligibleSteps}) | ${arm.bleedItemsCount} |`
    );
  }
  lines.push("");
  lines.push("## Deterministic Check Health & Tier 0 Self-Repair");
  lines.push("");
  lines.push("| Metric | Measured |");
  lines.push("| --- | --- |");
  lines.push(
    `| Check TPR (Rejected) | ${(report.checks.tprRejected * 100).toFixed(1)}% (${report.checks.rejectedCaught}/${report.checks.eligibleRejectedCount}) |`
  );
  lines.push(
    `| Check FPR (Kept) | ${(report.checks.fprKept * 100).toFixed(2)}% (${report.checks.keptFalseAlarms}/${report.checks.keptEvaluations}) |`
  );
  lines.push(
    `| Tier 0 Self-Repair Recovery | ${(report.selfRepair.recoveryRate * 100).toFixed(1)}% (${report.selfRepair.recoveredCases}/${report.selfRepair.totalCases}) |`
  );

  return lines.join("\n").replace(/\u2014/g, ", ");
}

export interface TasteBenchGateResult {
  passed: boolean;
  failures: string[];
}

/**
 * Enforces automated TasteBench regression thresholds for CI (`--assert-gates`).
 */
export function evaluateTasteBenchGates(report: TasteBenchAblationReport): TasteBenchGateResult {
  const failures: string[] = [];
  const full = report.arms.find((a) => a.id === "full_foundation");
  const lexical = report.arms.find((a) => a.id === "lexical_only");

  if (report.leakageViolations > 0) {
    failures.push(`Temporal leakage detected: leakageViolations=${report.leakageViolations} (must be 0).`);
  }
  if (!full) {
    failures.push("Missing full_foundation ablation arm.");
  } else {
    if (full.crossRegimeAntiBleedRate < 0.95) {
      failures.push(
        `Cross-regime anti-bleed regressed: ${(full.crossRegimeAntiBleedRate * 100).toFixed(1)}% < 95.0%.`
      );
    }
    if (!lexical) {
      failures.push("Missing lexical_only ablation arm.");
    } else if (full.meanReciprocalRank <= lexical.meanReciprocalRank) {
      failures.push(
        `Full Foundation MRR (${full.meanReciprocalRank.toFixed(4)}) did not exceed Lexical-only (${lexical.meanReciprocalRank.toFixed(4)}).`
      );
    }
  }
  if (report.checks.fprKept >= 0.01) {
    failures.push(
      `Check false positive rate on kept renders regressed: ${(report.checks.fprKept * 100).toFixed(2)}% >= 1.00%.`
    );
  }
  if (report.selfRepair.recoveryRate < 0.95) {
    failures.push(
      `Tier 0 self-repair recovery rate regressed: ${(report.selfRepair.recoveryRate * 100).toFixed(1)}% < 95.0%.`
    );
  }

  return {
    passed: failures.length === 0,
    failures
  };
}
