import { describe, expect, it } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parsePreferenceTrajectory, parseRenderedObservation, type PreferenceTrajectory } from "@palate/ir";
import {
  formatCausalReplayMarkdown,
  runCausalReplayEval,
  type ModelWorker
} from "../src/index.js";
import { runCli } from "../src/cli.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

function proseTraj(
  id: string,
  recordedAt: string,
  surface: string,
  beforeText: string,
  afterText: string,
  ownerWords: string,
  options?: { scopeLevel?: "platform" | "surface"; withMaxWordsCheck?: number; withEmDashCheck?: boolean }
): PreferenceTrajectory {
  const beforeObs = parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id: `obs:${id}:b`,
    capturedAt: recordedAt,
    context: {
      productType: "docs",
      platform: "docs_prose",
      surface,
      formFactor: "laptop",
      occasion: "edit",
      medium: "prose_doc"
    },
    medium: "prose_doc",
    payload: {
      medium: "prose_doc",
      blocks: [{ id: "b1", kind: "paragraph", text: beforeText }],
      sentenceLengths: [beforeText.split(/\s+/).filter(Boolean).length],
      punctuationCounts: {
        emDash: beforeText.includes("\u2014") ? 1 : 0,
        exclamation: 0,
        middleDot: 0,
        semicolon: 0
      },
      registerCues: []
    }
  });
  const afterObs = parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id: `obs:${id}:a`,
    capturedAt: recordedAt,
    context: beforeObs.context,
    medium: "prose_doc",
    payload: {
      medium: "prose_doc",
      blocks: [{ id: "b1", kind: "paragraph", text: afterText }],
      sentenceLengths: [afterText.split(/\s+/).filter(Boolean).length],
      punctuationCounts: {
        emDash: afterText.includes("\u2014") ? 1 : 0,
        exclamation: 0,
        middleDot: 0,
        semicolon: 0
      },
      registerCues: []
    }
  });

  const checks: PreferenceTrajectory["synthesizedChecks"] = [];
  if (options?.withEmDashCheck) {
    checks.push({
      id: `chk:${id}:dash`,
      trajectoryId: id,
      kind: "no_em_dash",
      medium: "prose_doc",
      params: {},
      gateState: "active",
      verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
      laterKeptEvaluations: { total: 0, falseAlarms: 0 }
    });
  }
  if (options?.withMaxWordsCheck !== undefined) {
    checks.push({
      id: `chk:${id}:words`,
      trajectoryId: id,
      kind: "max_avg_sentence_words",
      medium: "prose_doc",
      params: { maxWords: options.withMaxWordsCheck },
      gateState: "active",
      verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
      laterKeptEvaluations: { total: 0, falseAlarms: 0 }
    });
  }

  return parsePreferenceTrajectory({
    schemaVersion: "palate.trajectory/v1",
    id,
    recordedAt,
    source: { kind: "owner_correction", confidence: 1 },
    context: beforeObs.context,
    beforeRejected: beforeObs,
    afterKept: afterObs,
    beforeSummary: beforeText.replace(/\u2014/g, ", "),
    afterSummary: afterText,
    diff: null,
    ownerWords,
    scope: {
      level: options?.scopeLevel ?? "platform",
      platform: "docs_prose",
      surface
    },
    ontologyTags: ["words.voice"],
    craftConceptIds: [],
    standing: "active",
    supersededBy: null,
    synthesizedChecks: checks
  });
}

describe("@palate/agent causal replay benchmark harness", () => {
  it("enforces zero temporal leakage (invariant to input shuffle) and computes exact retrieval, TPR, FPR, and auto-narrowing metrics", async () => {
    const t1 = proseTraj(
      "traj:t1",
      "2026-12-18T10:00:00.000Z",
      "release_notes",
      "Long verbose sentence with em dash \u2014 overly padded phrasing here.",
      "Short crisp note.",
      "Drop em dashes and keep release note sentences under 6 words.",
      { scopeLevel: "platform", withEmDashCheck: true, withMaxWordsCheck: 6 }
    );
    // t2 is on a different surface ('architecture_doc'): beforeRejected HAS em dash (caught -> TPR),
    // while afterKept is 10 words (no em dash, so no_em_dash passes, while platform-scoped maxWords=6 FALSE ALARMS -> auto-narrows to surface 'release_notes'!)
    const t2 = proseTraj(
      "traj:t2",
      "2026-12-18T11:00:00.000Z",
      "architecture_doc",
      "Ledger event \u2014 chains hashes.",
      "Each ledger event links directly to the previous SHA hash cleanly.",
      "Keep architecture explanations plain with zero em dashes.",
      { scopeLevel: "platform" }
    );
    // t3 is back on 'release_notes': beforeRejected has em dash and 10 words (both caught!), afterKept is 4 words (both pass!)
    const t3 = proseTraj(
      "traj:t3",
      "2026-12-18T12:00:00.000Z",
      "release_notes",
      "Feature launch \u2014 now ships with ten extra words here today.",
      "Release verification ships offline.",
      "Keep release notes short with zero em dashes.",
      { scopeLevel: "surface" }
    );

    const reportOrdered = await runCausalReplayEval([t1, t2, t3], { topK: 3 });
    const reportShuffled = await runCausalReplayEval([t3, t1, t2], { topK: 3 });

    expect(reportOrdered.leakageViolations).toBe(0);
    expect(reportOrdered.steps.map((s) => s.trajectoryId)).toEqual(["traj:t1", "traj:t2", "traj:t3"]);
    expect(reportOrdered.steps[0]!.visiblePriorCount).toBe(0);
    expect(reportOrdered.steps[1]!.visiblePriorCount).toBe(1);
    expect(reportOrdered.steps[2]!.visiblePriorCount).toBe(2);

    // Shuffle invariance proves zero temporal leakage
    expect(reportShuffled.retrieval.hitRate).toBe(reportOrdered.retrieval.hitRate);
    expect(reportShuffled.checks.tprRejected).toBe(reportOrdered.checks.tprRejected);
    expect(reportShuffled.checks.fprKept).toBe(reportOrdered.checks.fprKept);
    expect(reportShuffled.checks.autoNarrowedCount).toBe(reportOrdered.checks.autoNarrowedCount);

    // Exact metric verification:
    // t1 has 0 prior -> not eligible; t2 & t3 both retrieve t1 -> 2/2 = 1.0 hitRate
    expect(reportOrdered.retrieval.eligibleSteps).toBe(2);
    expect(reportOrdered.retrieval.hitRate).toBe(1);
    // t2 evaluates 2 platform checks from t1 on beforeRejected (em_dash fails=caught, maxWords=5 passes=not caught -> 1/2)
    // and on afterKept (em_dash passes, maxWords=10 fails -> 1 false alarm -> narrows maxWords to surface 'release_notes'!)
    // t3 is on 'release_notes' -> both checks still apply -> on beforeRejected both fail (2/2 caught!), on afterKept both pass (0/2 false alarms!)
    // Totals: rejectedCaught = 3/4 (0.75), keptFalseAlarms = 1/4 (0.25), autoNarrowedCount = 1
    expect(reportOrdered.checks.rejectedEvaluations).toBe(4);
    expect(reportOrdered.checks.rejectedCaught).toBe(3);
    expect(reportOrdered.checks.tprRejected).toBe(0.75);
    expect(reportOrdered.checks.keptEvaluations).toBe(4);
    expect(reportOrdered.checks.keptFalseAlarms).toBe(1);
    expect(reportOrdered.checks.fprKept).toBe(0.25);
    expect(reportOrdered.checks.autoNarrowedCount).toBe(1);

    const md = formatCausalReplayMarkdown(reportOrdered);
    expect(md).toContain("# Palate Causal Replay Evaluation");
    expect(md.includes("\u2014")).toBe(false);
  });

  it("runs multi-arm A/B ablations (raw vs rules vs palate_hybrid) in both presentation orders and supports palate eval CLI", async () => {
    const t1 = proseTraj(
      "traj:a1",
      "2026-12-18T10:00:00.000Z",
      "release_notes",
      "Padded hype \u2014 too many words.",
      "Short plain note.",
      "Keep notes short without em dashes.",
      { withEmDashCheck: true }
    );
    const t2 = proseTraj(
      "traj:a2",
      "2026-12-18T11:00:00.000Z",
      "release_notes",
      "Another padded note \u2014 long copy.",
      "Plain verified change.",
      "Write plain release notes."
    );

    // Mock worker that only succeeds consistently when brief includes Retrieved Preference Trajectories (palate_hybrid)
    const contextSensitiveWorker: ModelWorker = {
      name: "mock:nemotron-super",
      isLocal: true,
      async completeJson(input) {
        const hasPalateContext = input.user.includes("Prior trajectories");
        if (!hasPalateContext) {
          // Position-biased without Palate context -> always picks FIRST -> abstains across both orders!
          return {
            json: { choice: "FIRST", rationale: "Unsure without prior taste history." } as never,
            usage: { promptTokens: 120, completionTokens: 20, estimatedCostUsd: 0, latencyMs: 5 }
          };
        }
        const firstIsKept = input.user.includes("FIRST (kept)");
        return {
          json: {
            choice: firstIsKept ? "FIRST" : "SECOND",
            rationale: "Matches prior retrieved preference trajectory."
          } as never,
          usage: { promptTokens: 240, completionTokens: 30, estimatedCostUsd: 0, latencyMs: 8 }
        };
      }
    };

    const report = await runCausalReplayEval([t1, t2], {
      ablationArms: [
        { id: "raw", mode: "raw", worker: contextSensitiveWorker },
        { id: "palate_hybrid", mode: "palate_hybrid", worker: contextSensitiveWorker }
      ]
    });

    expect(report.ablations).toHaveLength(2);
    const rawArm = report.ablations.find((a) => a.armId === "raw")!;
    const hybridArm = report.ablations.find((a) => a.armId === "palate_hybrid")!;
    expect(rawArm.abstentions).toBe(2);
    expect(rawArm.winRate).toBe(0);
    // Step 1 has no prior trajectories so hybrid abstains on step 0 and wins step 1
    expect(hybridArm.correctKeptWins).toBe(1);
    expect(hybridArm.winRate).toBe(0.5);

    const cliOut = await runCli(["eval", "--markdown"], { repoRoot: REPO_ROOT });
    expect(cliOut.exitCode).toBe(0);
    expect(cliOut.stdout).toContain("# Palate Causal Replay Evaluation");
    expect(cliOut.stdout.includes("\u2014")).toBe(false);
  });
});
