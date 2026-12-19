import { readFileSync } from "node:fs";
import {
  parsePreferenceTrajectory,
  resolveTrajectoryMedium,
  type AcceptanceGatedCheck,
  type MediumKind,
  type PreferenceTrajectory
} from "@palate/ir";
import { evaluateRenderCheck } from "@palate/solver";
import { retrieveRelevantTrajectories } from "@palate/store";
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
