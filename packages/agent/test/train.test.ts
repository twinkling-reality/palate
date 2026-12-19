import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  parsePreferenceTrajectory,
  type PreferenceTrajectory,
  type RenderedObservation
} from "@palate/ir";
import {
  buildMlxLoraArgs,
  evaluateAndGateAdapterPromotion,
  generateNebiusTrainScript,
  prepareDistillationBundle,
  probeMlxEnvironment,
  runDistillTrain,
  type ModelWorker
} from "../src/index.js";
import { runCli } from "../src/cli.js";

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

function makeObs(opts: {
  id: string;
  polarity: "light" | "dark";
  productType: string;
  densityBand: "airy" | "dense";
  text: string;
  fgHex: string;
  bgHex: string;
  btnHeight?: number;
}): RenderedObservation {
  const btnH = opts.btnHeight ?? 34;
  return {
    schemaVersion: "palate.observation/v1",
    id: opts.id,
    capturedAt: "2026-12-10T10:00:00.000Z",
    medium: "web_dom",
    context: {
      productType: opts.productType,
      platform: "web",
      surface: "primary",
      formFactor: "laptop",
      occasion: "review",
      medium: "web_dom",
      polarity: opts.polarity,
      densityBand: opts.densityBand
    },
    viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
    scroll: { x: 0, y: 0, docHeightPx: 900 },
    pageBackgroundHex: opts.bgHex,
    boxes: [
      {
        id: 1,
        key: "heading.main",
        parentId: null,
        tag: "h1",
        role: "heading",
        headingLevel: 1,
        name: opts.text,
        text: opts.text,
        textLines: 1,
        rect: { x: 80, y: 80, w: 520, h: 44 },
        textExtent: { x: 80, y: 80, w: 420, h: 40 },
        opacity: 1,
        visibleShare: 1,
        position: "static",
        zIndex: null,
        bgHex: opts.bgHex,
        colorHex: opts.fgHex,
        filled: false,
        bordered: false,
        isMedia: false,
        font: { family: "Newsreader", sizePx: 36, weight: 500, lineHeightPx: 42 },
        radiusPx: 0,
        paddingPx: [0, 0, 0, 0],
        focusable: false,
        expanded: null,
        selected: null,
        controlsId: null,
        domId: null,
        href: null
      },
      {
        id: 2,
        key: "copy.lead",
        parentId: null,
        tag: "p",
        role: null,
        headingLevel: null,
        name: null,
        text: "Short concise summary paragraph with balanced line length.",
        textLines: 2,
        rect: { x: 80, y: 148, w: 520, h: 48 },
        textExtent: { x: 80, y: 148, w: 500, h: 46 },
        opacity: 1,
        visibleShare: 1,
        position: "static",
        zIndex: null,
        bgHex: opts.bgHex,
        colorHex: opts.fgHex,
        filled: false,
        bordered: false,
        isMedia: false,
        font: { family: "Geist", sizePx: 15, weight: 400, lineHeightPx: 24 },
        radiusPx: 0,
        paddingPx: [0, 0, 0, 0],
        focusable: false,
        expanded: null,
        selected: null,
        controlsId: null,
        domId: null,
        href: null
      },
      {
        id: 3,
        key: "action.primary",
        parentId: null,
        tag: "button",
        role: "button",
        headingLevel: null,
        name: "Apply",
        text: "Apply",
        textLines: 1,
        rect: { x: 80, y: 224, w: 96, h: btnH },
        textExtent: { x: 96, y: 230, w: 64, h: 18 },
        opacity: 1,
        visibleShare: 1,
        position: "static",
        zIndex: null,
        bgHex: opts.fgHex,
        colorHex: opts.bgHex,
        filled: true,
        bordered: false,
        isMedia: false,
        font: { family: "Geist", sizePx: 14, weight: 500, lineHeightPx: 20 },
        radiusPx: 4,
        paddingPx: [6, 12, 6, 12],
        focusable: true,
        expanded: null,
        selected: null,
        controlsId: null,
        domId: null,
        href: null
      }
    ],
    computedTokens: {
      groundHex: opts.bgHex,
      inkHex: opts.fgHex,
      radiiPx: [4],
      fontFamilies: ["Newsreader", "Geist"],
      durationsMs: [180]
    },
    copyLines: [{ slot: "heading", text: opts.text, boxKey: "heading.main" }],
    interactiveStates: [],
    cssCustomProperties: {},
    reducedMotionDeclared: true,
    motionTelemetry: {
      activeAnimationCount: 0,
      maxTransitionDurationMs: 180,
      settleMs: 180,
      easingCurves: ["cubic-bezier(0.22, 1, 0.36, 1)"],
      transitionLayoutShiftPx: 0
    }
  };
}

function makeTraj(opts: {
  id: string;
  recordedAt: string;
  productType: string;
  polarity: "light" | "dark";
  densityBand: "airy" | "dense";
  beforeSummary: string;
  afterSummary: string;
  ownerWords: string;
  beforeRejected?: RenderedObservation | null;
  afterKept?: RenderedObservation | null;
}): PreferenceTrajectory {
  return parsePreferenceTrajectory({
    schemaVersion: "palate.trajectory/v1",
    id: opts.id,
    recordedAt: opts.recordedAt,
    source: { kind: "owner_correction", confidence: 0.95 },
    context: {
      productType: opts.productType,
      platform: "web",
      surface: "primary",
      formFactor: "laptop",
      occasion: "review",
      medium: "web_dom",
      polarity: opts.polarity,
      densityBand: opts.densityBand
    },
    beforeRejected: opts.beforeRejected ?? null,
    afterKept: opts.afterKept ?? null,
    beforeSummary: opts.beforeSummary,
    afterSummary: opts.afterSummary,
    diff: null,
    ownerWords: opts.ownerWords,
    scope: { level: "platform", platform: "web", productType: opts.productType },
    ontologyTags: ["layout.grouping", "visual.surface"],
    craftConceptIds: [],
    standing: "active",
    supersededBy: null,
    synthesizedChecks: []
  });
}

describe("Track 5: Subjective-only hard-pair distillation and gated trainer", () => {
  it("partitions deterministic_fixed vs subjective_boundary pairs, emits subjective JSONL splits, and reports regime anti-bleed health", async () => {
    const outDir = makeTempDir("palate-subj-distill-");

    // 1. Deterministic Tier 0 defect (low contrast + em dash + tiny hit target) -> deterministic_fixed
    const detTraj1 = makeTraj({
      id: "traj:det-1",
      recordedAt: "2026-12-01T10:00:00.000Z",
      productType: "editorial_gallery",
      polarity: "light",
      densityBand: "airy",
      beforeSummary: "Low contrast heading with em dash and 16px button.",
      afterSummary: "High contrast heading with clean punctuation and 34px button.",
      ownerWords: "Fix contrast and tiny button.",
      beforeRejected: makeObs({
        id: "obs:det-1-b",
        polarity: "light",
        productType: "editorial_gallery",
        densityBand: "airy",
        text: "Broken copy \u2014 faint text",
        fgHex: "#CCCCCC",
        bgHex: "#EAEAEA",
        btnHeight: 16
      }),
      afterKept: makeObs({
        id: "obs:det-1-a",
        polarity: "light",
        productType: "editorial_gallery",
        densityBand: "airy",
        text: "Clean copy, crisp text",
        fgHex: "#050505",
        bgHex: "#EAEAEA",
        btnHeight: 34
      })
    });

    // 2-5. Subjective boundary pairs where BOTH before and after pass Tier 0 deterministic checks
    const subj1 = makeTraj({
      id: "traj:subj-1",
      recordedAt: "2026-12-02T10:00:00.000Z",
      productType: "editorial_gallery",
      polarity: "light",
      densityBand: "airy",
      beforeSummary: "Centered editorial hero with balanced margins on cool paper.",
      afterSummary: "Left-anchored editorial sheet with quiet side rail on matte #EAEAEA ground.",
      ownerWords: "Keep editorial composition anchored left with a calm side rail.",
      beforeRejected: makeObs({
        id: "obs:subj-1-b",
        polarity: "light",
        productType: "editorial_gallery",
        densityBand: "airy",
        text: "Editorial overview",
        fgHex: "#111111",
        bgHex: "#F5F5F5"
      }),
      afterKept: makeObs({
        id: "obs:subj-1-a",
        polarity: "light",
        productType: "editorial_gallery",
        densityBand: "airy",
        text: "Editorial overview",
        fgHex: "#050505",
        bgHex: "#EAEAEA"
      })
    });

    const subj2 = makeTraj({
      id: "traj:subj-2",
      recordedAt: "2026-12-03T10:00:00.000Z",
      productType: "pro_workbench",
      polarity: "dark",
      densityBand: "dense",
      beforeSummary: "Soft rounded dark inspector drawers with generous spacing.",
      afterSummary: "Crisp hairline dark workbench pane with compact telemetry rows.",
      ownerWords: "Pro workbench stays dark, compact, and hairline-divided.",
      beforeRejected: makeObs({
        id: "obs:subj-2-b",
        polarity: "dark",
        productType: "pro_workbench",
        densityBand: "dense",
        text: "Workbench console",
        fgHex: "#F2F2F2",
        bgHex: "#111214"
      }),
      afterKept: makeObs({
        id: "obs:subj-2-a",
        polarity: "dark",
        productType: "pro_workbench",
        densityBand: "dense",
        text: "Workbench console",
        fgHex: "#FAFAFA",
        bgHex: "#0B0C0E"
      })
    });

    const subj3 = makeTraj({
      id: "traj:subj-3",
      recordedAt: "2026-12-04T10:00:00.000Z",
      productType: "consumer_warm",
      polarity: "light",
      densityBand: "airy",
      beforeSummary: "Stark monochrome consumer onboarding card.",
      afterSummary: "Warm stone light onboarding card with generous breathing room.",
      ownerWords: "Consumer flow should feel warm and unhurried.",
      beforeRejected: makeObs({
        id: "obs:subj-3-b",
        polarity: "light",
        productType: "consumer_warm",
        densityBand: "airy",
        text: "Welcome home",
        fgHex: "#0A0A0A",
        bgHex: "#FFFFFF"
      }),
      afterKept: makeObs({
        id: "obs:subj-3-a",
        polarity: "light",
        productType: "consumer_warm",
        densityBand: "airy",
        text: "Welcome home",
        fgHex: "#171412",
        bgHex: "#F7F3EC"
      })
    });

    const subj4 = makeTraj({
      id: "traj:subj-4",
      recordedAt: "2026-12-05T10:00:00.000Z",
      productType: "pro_workbench",
      polarity: "dark",
      densityBand: "dense",
      beforeSummary: "Split horizontal tabs above dark code graph.",
      afterSummary: "Single docked vertical rail beside dark code graph.",
      ownerWords: "Keep dark workbench tools in a docked vertical rail.",
      beforeRejected: makeObs({
        id: "obs:subj-4-b",
        polarity: "dark",
        productType: "pro_workbench",
        densityBand: "dense",
        text: "Graph view",
        fgHex: "#EEEEEE",
        bgHex: "#101114"
      }),
      afterKept: makeObs({
        id: "obs:subj-4-a",
        polarity: "dark",
        productType: "pro_workbench",
        densityBand: "dense",
        text: "Graph view",
        fgHex: "#F7F7F7",
        bgHex: "#0A0B0D"
      })
    });

    const result = await prepareDistillationBundle(
      [detTraj1, subj1, subj2, subj3, subj4],
      { outDir, valRatio: 0.25 }
    );

    expect(result.health.totalActiveUniquePairs).toBe(5);
    expect(result.health.deterministicFixedCount).toBe(1);
    expect(result.health.subjectiveBoundaryCount).toBe(4);
    expect(result.health.subjectivePairRatio).toBeCloseTo(0.8, 3);
    expect(result.health.subjectiveTrainCount).toBe(3);
    expect(result.health.subjectiveValCount).toBe(1);
    expect(result.health.subjectiveChronologicalSplitVerified).toBe(true);
    expect(Object.keys(result.health.byRegime).length).toBe(3);

    expect(existsSync(result.files.subjectiveDpoTrain)).toBe(true);
    expect(existsSync(result.files.subjectiveDpoVal)).toBe(true);

    const subjTrain = readFileSync(result.files.subjectiveDpoTrain, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { metadata: { trajectoryId: string; pairBucket: string; regimeKey: string } });
    const subjVal = readFileSync(result.files.subjectiveDpoVal, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { metadata: { trajectoryId: string; pairBucket: string; regimeKey: string } });

    expect(subjTrain).toHaveLength(3);
    expect(subjVal).toHaveLength(1);
    expect(subjVal[0]!.metadata.trajectoryId).toBe("traj:subj-4");
    expect([...subjTrain, ...subjVal].every((p) => p.metadata.pairBucket === "subjective_boundary")).toBe(true);
    expect([...subjTrain, ...subjVal].some((p) => p.metadata.trajectoryId === "traj:det-1")).toBe(false);

    // Single-regime dataset emits anti-bleed coverage warning
    const singleRegimeOut = makeTempDir("palate-single-regime-");
    const singleRes = await prepareDistillationBundle([subj2, subj4], { outDir: singleRegimeOut });
    expect(singleRes.health.warnings.some((w) => /single taste regime|anti-bleed/i.test(w))).toBe(true);
  });

  it("builds exact mlx_lm.lora args via execFile, defaults to --dry-run, and supports local-mlx and nebius-script backends", async () => {
    const bundleDir = makeTempDir("palate-train-bundle-");
    const outDir = makeTempDir("palate-train-out-");
    const t1 = makeTraj({
      id: "traj:m1",
      recordedAt: "2026-12-01T10:00:00.000Z",
      productType: "editorial_gallery",
      polarity: "light",
      densityBand: "airy",
      beforeSummary: "Boxed card layout.",
      afterSummary: "Open editorial sheet.",
      ownerWords: "Keep editorial sheet open."
    });
    const t2 = makeTraj({
      id: "traj:m2",
      recordedAt: "2026-12-02T10:00:00.000Z",
      productType: "pro_workbench",
      polarity: "dark",
      densityBand: "dense",
      beforeSummary: "Spacious dark toolbar.",
      afterSummary: "Compact hairline dark toolbar.",
      ownerWords: "Keep dark workbench compact."
    });
    await prepareDistillationBundle([t1, t2], { outDir: bundleDir, valRatio: 0.5 });

    // Pure arg builder check
    const mlxArgs = buildMlxLoraArgs({
      baseModel: "mlx-community/Qwen2.5-7B-Instruct-4bit",
      dataDir: join(outDir, "mlx_data"),
      adapterPath: join(outDir, "adapter"),
      iters: 120,
      batchSize: 2,
      learningRate: 1e-5,
      loraLayers: 16
    });
    expect(mlxArgs.slice(0, 2)).toEqual(["-m", "mlx_lm.lora"]);
    expect(mlxArgs).toContain("--train");
    expect(mlxArgs).toContain("--adapter-path");
    expect(mlxArgs.join(" ")).not.toMatch(/sh -c|bash -c|eval/);

    // Dry run must NOT execute runner or create output files
    let executed = 0;
    const dryRes = await runDistillTrain({
      backend: "local-mlx",
      bundleDir,
      outputDir: join(outDir, "dry-run-mlx"),
      execRunner: async () => {
        executed++;
        return { stdout: "ok", stderr: "" };
      }
    });
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.executed).toBe(false);
    expect(executed).toBe(0);
    expect(existsSync(join(outDir, "dry-run-mlx"))).toBe(false);

    // Explicit run invokes execRunner with exact binary + argv (no shell string)
    let capturedBin = "";
    let capturedArgs: string[] = [];
    const runRes = await runDistillTrain({
      backend: "local-mlx",
      bundleDir,
      outputDir: join(outDir, "exec-mlx"),
      dryRun: false,
      pythonBin: "python3",
      execRunner: async (bin, args) => {
        capturedBin = bin;
        capturedArgs = [...args];
        return { stdout: "Iter 10: Train loss 0.42", stderr: "" };
      }
    });
    expect(runRes.dryRun).toBe(false);
    expect(runRes.executed).toBe(true);
    expect(capturedBin).toBe("python3");
    expect(capturedArgs[0]).toBe("-m");
    expect(capturedArgs[1]).toBe("mlx_lm.lora");
    expect(existsSync(join(outDir, "exec-mlx", "mlx_data", "train.jsonl"))).toBe(true);

    // Nebius script backend
    const scriptPreview = generateNebiusTrainScript({
      baseModel: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B",
      trainDatasetFile: "subjective_dpo_train.jsonl",
      valDatasetFile: "subjective_dpo_val.jsonl",
      outputDir: "./outputs/palate-subjective-lora"
    });
    expect(scriptPreview).toContain("subjective_dpo_train.jsonl");
    expect(scriptPreview.includes("\u2014")).toBe(false);

    const nebRun = await runDistillTrain({
      backend: "nebius-script",
      bundleDir,
      outputDir: join(outDir, "nebius-job"),
      dryRun: false
    });
    expect(nebRun.executed).toBe(true);
    expect(existsSync(join(outDir, "nebius-job", "nebius_train_dpo.sh"))).toBe(true);
    expect(existsSync(join(outDir, "nebius-job", "nebius_job_manifest.json"))).toBe(true);

    // CLI defaults to --dry-run
    const cliDry = await runCli([
      "distill",
      "train",
      "--backend",
      "local-mlx",
      "--bundle-dir",
      bundleDir
    ]);
    expect(cliDry.exitCode).toBe(0);
    const parsedCli = JSON.parse(cliDry.stdout) as { dryRun: boolean; executed: boolean; command: string[] };
    expect(parsedCli.dryRun).toBe(true);
    expect(parsedCli.executed).toBe(false);
    expect(
      parsedCli.command.some((arg) => arg === "mlx_lm.lora" || arg === "mlx_lm")
    ).toBe(true);
  });

  it("gates adapter promotion using both-orders palate eval accuracy AND zero cross-regime bleed regression", async () => {
    const outDir = makeTempDir("palate-gate-test-");

    const valTrajs: PreferenceTrajectory[] = [
      makeTraj({
        id: "traj:val-1",
        recordedAt: "2026-12-08T10:00:00.000Z",
        productType: "editorial_gallery",
        polarity: "light",
        densityBand: "airy",
        beforeSummary: "Heavy drop shadow cards with grey scrim.",
        afterSummary: "Flat matte white editorial sheet on #EAEAEA canvas.",
        ownerWords: "Keep editorial surfaces flat without shadows."
      }),
      makeTraj({
        id: "traj:val-2",
        recordedAt: "2026-12-09T10:00:00.000Z",
        productType: "pro_workbench",
        polarity: "dark",
        densityBand: "dense",
        beforeSummary: "Oversized airy light cards inside dark terminal.",
        afterSummary: "Compact dark hairline rows for pro workbench telemetry.",
        ownerWords: "Keep dark pro workbench compact and hairline divided."
      }),
      makeTraj({
        id: "traj:val-3",
        recordedAt: "2026-12-10T10:00:00.000Z",
        productType: "consumer_warm",
        polarity: "light",
        densityBand: "airy",
        beforeSummary: "Stark obsidian grid with tight monospace rows.",
        afterSummary: "Warm light consumer onboarding with generous breathing room.",
        ownerWords: "Consumer onboarding stays warm, light, and airy."
      })
    ];

    // Helper: creates a mock pairwise worker whose preference logic we control deterministically
    function makeMockCritic(
      name: string,
      opts: {
        accurateIds: Set<string>;
        bleedsDarkIntoConsumer?: boolean;
      }
    ): ModelWorker {
      return {
        name,
        isLocal: true,
        async completeJson({ user }) {
          const isBleedProbe = user.includes("CROSS_REGIME_ANTI_BLEED_PROBE");
          const firstBlock = user.match(/FIRST \([^)]*\):\n([\s\S]*?)\n\nSECOND/)?.[1] ?? "";
          const secondBlock = user.match(/SECOND \([^)]*\):\n([\s\S]*)$/)?.[1] ?? "";

          if (isBleedProbe) {
            const firstIsTarget = firstBlock.includes("TARGET_REGIME_KEEP");
            const secondIsTarget = secondBlock.includes("TARGET_REGIME_KEEP");
            const choice = opts.bleedsDarkIntoConsumer
              ? firstIsTarget
                ? "SECOND"
                : "FIRST"
              : firstIsTarget
                ? "FIRST"
                : secondIsTarget
                  ? "SECOND"
                  : "INVALID";
            return {
              json: { choice, rationale: "Probe judgement." } as never,
              usage: { promptTokens: 80, completionTokens: 16, estimatedCostUsd: 0, latencyMs: 3 }
            };
          }

          // Validation pair judgement: match kept summaries
          const keptMarkers = [
            { id: "traj:val-1", text: "Flat matte white editorial sheet" },
            { id: "traj:val-2", text: "Compact dark hairline rows" },
            { id: "traj:val-3", text: "Warm light consumer onboarding" }
          ];
          const matched = keptMarkers.find(
            (m) => firstBlock.includes(m.text) || secondBlock.includes(m.text)
          );
          if (!matched) {
            return {
              json: { choice: "INVALID", rationale: "Uncertain." } as never,
              usage: { promptTokens: 80, completionTokens: 16, estimatedCostUsd: 0, latencyMs: 3 }
            };
          }
          const firstIsKept = firstBlock.includes(matched.text);
          const shouldWinKept = opts.accurateIds.has(matched.id);
          const choice = shouldWinKept
            ? firstIsKept
              ? "FIRST"
              : "SECOND"
            : firstIsKept
              ? "SECOND"
              : "FIRST";
          return {
            json: { choice, rationale: "Subjective comparison." } as never,
            usage: { promptTokens: 90, completionTokens: 18, estimatedCostUsd: 0, latencyMs: 4 }
          };
        }
      };
    }

    const baseWorker = makeMockCritic("base:nemotron-nano", {
      accurateIds: new Set(["traj:val-1"]),
      bleedsDarkIntoConsumer: false
    });
    const goodCandidate = makeMockCritic("candidate:lora-clean", {
      accurateIds: new Set(["traj:val-1", "traj:val-2", "traj:val-3"]),
      bleedsDarkIntoConsumer: false
    });
    const bleedingCandidate = makeMockCritic("candidate:lora-bleed", {
      accurateIds: new Set(["traj:val-1", "traj:val-2", "traj:val-3"]),
      bleedsDarkIntoConsumer: true
    });
    const weakCandidate = makeMockCritic("candidate:lora-weak", {
      accurateIds: new Set(["traj:val-1"]),
      bleedsDarkIntoConsumer: false
    });

    // Case 1: Accuracy improves (1/3 -> 3/3) AND bleed regression === 0 -> PROMOTED
    const promoPath = join(outDir, "promoted_adapter.json");
    const passGate = await evaluateAndGateAdapterPromotion({
      validationTrajectories: valTrajs,
      baseWorker,
      candidateWorker: goodCandidate,
      promotionTargetPath: promoPath
    });
    expect(passGate.promoted).toBe(true);
    expect(passGate.baseAccuracy).toBeCloseTo(1 / 3, 2);
    expect(passGate.candidateAccuracy).toBe(1);
    expect(passGate.accuracyDelta).toBeGreaterThan(0);
    expect(passGate.bleedRegression).toBe(0);
    expect(passGate.crossRegimeProbesEvaluated).toBeGreaterThanOrEqual(2);
    expect(existsSync(promoPath)).toBe(true);

    // Case 2: Accuracy improves BUT cross-regime bleed regresses -> REJECTED
    const bleedGate = await evaluateAndGateAdapterPromotion({
      validationTrajectories: valTrajs,
      baseWorker,
      candidateWorker: bleedingCandidate
    });
    expect(bleedGate.promoted).toBe(false);
    expect(bleedGate.accuracyDelta).toBeGreaterThan(0);
    expect(bleedGate.bleedRegression).toBeGreaterThan(0);
    expect(bleedGate.reasons.some((r) => /cross-regime bleed/i.test(r))).toBe(true);

    // Case 3: No accuracy improvement -> REJECTED
    const tieGate = await evaluateAndGateAdapterPromotion({
      validationTrajectories: valTrajs,
      baseWorker,
      candidateWorker: weakCandidate
    });
    expect(tieGate.promoted).toBe(false);
    expect(tieGate.accuracyDelta).toBe(0);
    expect(tieGate.reasons.some((r) => /accuracy/i.test(r))).toBe(true);
  });

  it("dynamically probes modern vs legacy mlx_lm CLI flags and validates preflight before --run", async () => {
    const bundleDir = makeTempDir("palate-mlx-probe-bundle-");
    const emptyBundleDir = makeTempDir("palate-mlx-empty-bundle-");
    const outDir = makeTempDir("palate-mlx-probe-out-");

    const t1 = makeTraj({
      id: "traj:probe-1",
      recordedAt: "2026-12-01T10:00:00.000Z",
      productType: "editorial_gallery",
      polarity: "light",
      densityBand: "airy",
      beforeSummary: "Boxed card layout.",
      afterSummary: "Open editorial sheet.",
      ownerWords: "Keep editorial sheet open."
    });
    const t2 = makeTraj({
      id: "traj:probe-2",
      recordedAt: "2026-12-02T10:00:00.000Z",
      productType: "pro_workbench",
      polarity: "dark",
      densityBand: "dense",
      beforeSummary: "Loose dark inspector.",
      afterSummary: "Compact hairline dark inspector.",
      ownerWords: "Keep dark inspector compact."
    });
    await prepareDistillationBundle([t1, t2], { outDir: bundleDir, valRatio: 0.5 });

    // 1. Modern mlx-lm >= 0.22 subcommand (`python3 -m mlx_lm lora --help`)
    const modernProbe = await probeMlxEnvironment({
      pythonBin: "python3",
      execRunner: async (_bin, args) => {
        if (args[1] === "mlx_lm" && args[2] === "lora" && args[3] === "--help") {
          return {
            stdout:
              "usage: mlx_lm lora [-h] --model MODEL --train --data DATA --adapter-path ADAPTER_PATH --num-layers NUM_LAYERS --fine-tune-type {lora,dora,full}\n",
            stderr: ""
          };
        }
        if (args[1] === "mlx_lm" && args[2] === "--version") {
          return { stdout: "mlx-lm 0.24.1\n", stderr: "" };
        }
        throw new Error("Unexpected command");
      }
    });
    expect(modernProbe.available).toBe(true);
    expect(modernProbe.cliStyle).toBe("subcommand");
    expect(modernProbe.layersFlag).toBe("--num-layers");
    expect(modernProbe.supportsFineTuneType).toBe(true);
    expect(modernProbe.mlxVersion).toBe("0.24.1");
    expect(modernProbe.remediation).toBeNull();

    const modernArgs = buildMlxLoraArgs({
      baseModel: "mlx-community/Qwen2.5-7B-Instruct-4bit",
      dataDir: join(outDir, "data"),
      adapterPath: join(outDir, "adapter"),
      cliStyle: modernProbe.cliStyle,
      layersFlag: modernProbe.layersFlag,
      supportsFineTuneType: modernProbe.supportsFineTuneType
    });
    expect(modernArgs.slice(0, 3)).toEqual(["-m", "mlx_lm", "lora"]);
    expect(modernArgs).toContain("--num-layers");
    expect(modernArgs).toContain("--fine-tune-type");

    // 2. Legacy mlx-lm <= 0.21 module (`python3 -m mlx_lm.lora --help`)
    const legacyProbe = await probeMlxEnvironment({
      pythonBin: "python3",
      execRunner: async (_bin, args) => {
        if (args[1] === "mlx_lm" && args[2] === "lora") {
          throw new Error("No module named mlx_lm.__main__");
        }
        if (args[1] === "mlx_lm.lora" && args[2] === "--help") {
          return {
            stdout:
              "usage: lora.py [-h] --model MODEL --train --data DATA --adapter-path ADAPTER_PATH --lora-layers LORA_LAYERS\n",
            stderr: ""
          };
        }
        throw new Error("No version flag");
      }
    });
    expect(legacyProbe.available).toBe(true);
    expect(legacyProbe.cliStyle).toBe("legacy_module");
    expect(legacyProbe.layersFlag).toBe("--lora-layers");
    expect(legacyProbe.supportsFineTuneType).toBe(false);

    const legacyArgs = buildMlxLoraArgs({
      baseModel: "mlx-community/Qwen2.5-7B-Instruct-4bit",
      dataDir: join(outDir, "data"),
      adapterPath: join(outDir, "adapter"),
      cliStyle: legacyProbe.cliStyle,
      layersFlag: legacyProbe.layersFlag,
      supportsFineTuneType: legacyProbe.supportsFineTuneType
    });
    expect(legacyArgs.slice(0, 2)).toEqual(["-m", "mlx_lm.lora"]);
    expect(legacyArgs).toContain("--lora-layers");
    expect(legacyArgs).not.toContain("--fine-tune-type");

    // 3. Missing mlx_lm returns clean unavailable probe without throwing
    const missingProbe = await probeMlxEnvironment({
      pythonBin: "python3",
      execRunner: async () => {
        throw new Error("ModuleNotFoundError: No module named 'mlx_lm'");
      }
    });
    expect(missingProbe.available).toBe(false);
    expect(missingProbe.remediation).toMatch(/pip install mlx-lm/i);

    // 4. Dry-run adapts command to probed modern CLI and reports preflight warnings cleanly
    const modernDry = await runDistillTrain({
      backend: "local-mlx",
      bundleDir,
      outputDir: join(outDir, "modern-dry"),
      dryRun: true,
      mlxProbe: modernProbe
    });
    expect(modernDry.command.slice(0, 4)).toEqual(["python3", "-m", "mlx_lm", "lora"]);
    expect(modernDry.mlxEnvironment?.cliStyle).toBe("subcommand");
    expect(modernDry.preflightWarnings ?? []).toHaveLength(0);

    const missingDry = await runDistillTrain({
      backend: "local-mlx",
      bundleDir,
      outputDir: join(outDir, "missing-dry"),
      dryRun: true,
      mlxProbe: missingProbe
    });
    expect(missingDry.dryRun).toBe(true);
    expect(missingDry.preflightWarnings?.some((w) => /mlx-lm/i.test(w))).toBe(true);

    // 5. Execution mode (--run) fails fast on missing mlx_lm or 0 training pairs before touching disk
    let runnerInvoked = 0;
    await expect(
      runDistillTrain({
        backend: "local-mlx",
        bundleDir,
        outputDir: join(outDir, "should-not-exist-missing"),
        dryRun: false,
        mlxProbe: missingProbe,
        execRunner: async () => {
          runnerInvoked++;
          return { stdout: "", stderr: "" };
        }
      })
    ).rejects.toThrow(/pip install mlx-lm/i);
    expect(runnerInvoked).toBe(0);
    expect(existsSync(join(outDir, "should-not-exist-missing"))).toBe(false);

    await expect(
      runDistillTrain({
        backend: "local-mlx",
        bundleDir: emptyBundleDir,
        outputDir: join(outDir, "should-not-exist-empty"),
        dryRun: false,
        mlxProbe: modernProbe,
        execRunner: async () => {
          runnerInvoked++;
          return { stdout: "", stderr: "" };
        }
      })
    ).rejects.toThrow(/0 training pairs/i);
    expect(runnerInvoked).toBe(0);
    expect(existsSync(join(outDir, "should-not-exist-empty"))).toBe(false);

    // 6. CLI handles preflight errors cleanly with non-zero exit code and plain stderr
    const cliFail = await runCli([
      "distill",
      "train",
      "--backend",
      "local-mlx",
      "--bundle-dir",
      emptyBundleDir,
      "--run"
    ]);
    expect(cliFail.exitCode).toBe(1);
    expect(cliFail.stderr).toMatch(/0 training pairs|mlx-lm/i);
  });
});
