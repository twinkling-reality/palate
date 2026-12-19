import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { classifyTrajectoryRegime, resolveTrajectoryMedium } from "@palate/ir";
import { synthesizeOwnerTasteAxioms } from "@palate/graph";
import {
  evaluateTasteBenchGates,
  formatTasteBenchMarkdown,
  loadBenchmarkTrajectories,
  runTasteBenchAblation
} from "../src/index.js";
import { runCli } from "../src/cli.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const TASTEBENCH_PATH = path.join(REPO_ROOT, "fixtures/bench/tastebench.json");

describe("Track 6: 60+ trajectory longitudinal multi-regime TasteBench", () => {
  it("loads 60+ valid longitudinal trajectories across 4 mediums, 3 web regimes, drift chains, quarantine outliers, and visual-only pairs", () => {
    const trajs = loadBenchmarkTrajectories(TASTEBENCH_PATH);
    expect(trajs.length).toBeGreaterThanOrEqual(60);

    const mediums = new Set(trajs.map((t) => resolveTrajectoryMedium(t)));
    expect(mediums.has("web_dom")).toBe(true);
    expect(mediums.has("prose_doc")).toBe(true);
    expect(mediums.has("timeline_cut")).toBe(true);
    expect(mediums.has("audio_mix")).toBe(true);

    const webProducts = new Set(
      trajs
        .filter((t) => resolveTrajectoryMedium(t) === "web_dom")
        .map((t) => classifyTrajectoryRegime(t).productType)
    );
    expect(webProducts.has("editorial_gallery")).toBe(true);
    expect(webProducts.has("pro_workbench")).toBe(true);
    expect(webProducts.has("consumer_warm")).toBe(true);

    const superseded = trajs.filter((t) => t.standing === "superseded" && t.supersededBy);
    expect(superseded.length).toBeGreaterThanOrEqual(4);

    const visualVectorTrajs = trajs.filter(
      (t) =>
        (t.beforeRejected?.perceptualVector?.length ?? 0) === 16 ||
        (t.afterKept?.perceptualVector?.length ?? 0) === 16
    );
    expect(visualVectorTrajs.length).toBeGreaterThanOrEqual(6);

    // Noisy 1-edit exceptions must stay quarantined and never promote to global_invariant
    const allAxioms = synthesizeOwnerTasteAxioms(trajs, { includeQuarantined: true });
    const quarantined = allAxioms.filter((a) => a.scopeTier === "quarantined");
    expect(quarantined.length).toBeGreaterThanOrEqual(1);
    expect(allAxioms.some((a) => a.scopeTier === "global_invariant")).toBe(true);
    expect(allAxioms.some((a) => a.scopeTier === "regime_scoped")).toBe(true);
  });

  it("proves Full Foundation outperforms Lexical-only and Hybrid (v0.3) on TasteBench ablation with >=95% anti-bleed, <1% FPR, and Tier 0 recovery", async () => {
    const trajs = loadBenchmarkTrajectories(TASTEBENCH_PATH);
    const report = await runTasteBenchAblation(trajs, { topK: 5 });

    expect(report.totalTrajectories).toBeGreaterThanOrEqual(60);
    expect(report.leakageViolations).toBe(0);
    expect(report.arms).toHaveLength(3);

    const lexical = report.arms.find((a) => a.id === "lexical_only")!;
    const hybrid = report.arms.find((a) => a.id === "hybrid_v03")!;
    const full = report.arms.find((a) => a.id === "full_foundation")!;

    expect(lexical).toBeDefined();
    expect(hybrid).toBeDefined();
    expect(full).toBeDefined();

    // Full Foundation must achieve >= 95% cross-regime anti-bleed and beat both baselines
    expect(full.crossRegimeAntiBleedRate).toBeGreaterThanOrEqual(0.95);
    expect(full.crossRegimeAntiBleedRate).toBeGreaterThan(lexical.crossRegimeAntiBleedRate);
    expect(full.crossRegimeAntiBleedRate).toBeGreaterThan(hybrid.crossRegimeAntiBleedRate);

    // Full Foundation MRR & Hit@5 improve via perceptual vector + anti-bleed
    expect(full.meanReciprocalRank).toBeGreaterThan(lexical.meanReciprocalRank);
    expect(full.meanReciprocalRank).toBeGreaterThanOrEqual(hybrid.meanReciprocalRank);
    expect(full.hitRate).toBeGreaterThanOrEqual(hybrid.hitRate);

    // Check TPR high and FPR strictly < 1%
    expect(report.checks.fprKept).toBeLessThan(0.01);
    expect(report.checks.tprRejected).toBeGreaterThanOrEqual(0.8);

    // Tier 0 self-repair recovery rate measured on defective HTML/CSS/prose cases (10/10 target)
    expect(report.selfRepair.totalCases).toBeGreaterThanOrEqual(10);
    expect(report.selfRepair.recoveryRate).toBeGreaterThanOrEqual(0.95);
    expect(report.selfRepair.byCheckKind.motion_zero_layout_shift).toBe(true);
    expect(report.selfRepair.byCheckKind.apca_contrast_css_var).toBe(true);

    const md = formatTasteBenchMarkdown(report);
    expect(md).toContain("Lexical-only");
    expect(md).toContain("Hybrid (v0.3)");
    expect(md).toContain("Full Foundation");
    expect(md).toContain("Cross-Regime Anti-Bleed");
    expect(md).toContain("Tier 0 Self-Repair Recovery");
    expect(md.includes("\u2014")).toBe(false);
  });

  it("executes palate eval --bench --markdown --assert-gates via CLI cleanly and catches gate regressions", async () => {
    const res = await runCli(["eval", "--bench", "--markdown", "--assert-gates"], {
      repoRoot: REPO_ROOT
    });
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain("Lexical-only");
    expect(res.stdout).toContain("Hybrid (v0.3)");
    expect(res.stdout).toContain("Full Foundation");
    expect(res.stdout.includes("\u2014")).toBe(false);

    // Verify gate evaluator catches every regression condition cleanly
    const trajs = loadBenchmarkTrajectories(TASTEBENCH_PATH);
    const baseline = await runTasteBenchAblation(trajs, { topK: 5 });
    expect(evaluateTasteBenchGates(baseline).passed).toBe(true);

    const regressed = structuredClone(baseline);
    regressed.leakageViolations = 1;
    regressed.checks.fprKept = 0.02;
    regressed.selfRepair.recoveryRate = 0.8;
    const fullArm = regressed.arms.find((a) => a.id === "full_foundation")!;
    const lexArm = regressed.arms.find((a) => a.id === "lexical_only")!;
    fullArm.crossRegimeAntiBleedRate = 0.88;
    fullArm.meanReciprocalRank = lexArm.meanReciprocalRank;

    const gateRes = evaluateTasteBenchGates(regressed);
    expect(gateRes.passed).toBe(false);
    expect(gateRes.failures).toHaveLength(5);
  });
});
