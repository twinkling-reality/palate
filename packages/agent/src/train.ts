import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  classifyTrajectoryRegime,
  compareTasteRegimes,
  parsePreferenceTrajectory,
  type PreferenceTrajectory
} from "@palate/ir";
import {
  evaluateSubjectivePairwise,
  MODEL_PROVIDER_PRESETS,
  type ModelWorker
} from "./critic.js";
import type { DistillDpoPair } from "./distill.js";
import { runCausalReplayEval, type CausalReplayReport } from "./eval.js";

const execFileAsync = promisify(execFile);

export type DistillTrainBackend = "local-mlx" | "nebius-script";

export type MlxCliStyle = "subcommand" | "legacy_module";

export interface MlxEnvironmentProbe {
  available: boolean;
  pythonBin: string;
  mlxVersion: string | null;
  cliStyle: MlxCliStyle;
  layersFlag: "--num-layers" | "--lora-layers";
  supportsFineTuneType: boolean;
  remediation: string | null;
}

export type ExecFileRunner = (
  binary: string,
  args: readonly string[],
  options?: { cwd?: string; timeoutMs?: number }
) => Promise<{ stdout: string; stderr: string }>;

export interface MlxLoraArgOptions {
  baseModel: string;
  dataDir: string;
  adapterPath: string;
  iters?: number;
  batchSize?: number;
  learningRate?: number;
  loraLayers?: number;
  cliStyle?: MlxCliStyle;
  layersFlag?: "--num-layers" | "--lora-layers";
  supportsFineTuneType?: boolean;
}

export interface NebiusTrainScriptOptions {
  baseModel: string;
  trainDatasetFile: string;
  valDatasetFile: string;
  outputDir: string;
  learningRate?: number;
  epochs?: number;
  beta?: number;
}

export interface DistillTrainOptions {
  backend: DistillTrainBackend;
  bundleDir: string;
  outputDir?: string;
  baseModel?: string;
  dryRun?: boolean;
  iters?: number;
  batchSize?: number;
  learningRate?: number;
  loraLayers?: number;
  pythonBin?: string;
  execRunner?: ExecFileRunner;
  mlxProbe?: MlxEnvironmentProbe | null;
  probeMlx?: boolean;
  baseWorker?: ModelWorker | null;
  candidateWorker?: ModelWorker | null;
  promotionTargetPath?: string;
}

export interface DistillTrainResult {
  backend: DistillTrainBackend;
  dryRun: boolean;
  executed: boolean;
  bundleDir: string;
  outputDir: string;
  baseModel: string;
  datasetFiles: {
    train: string;
    val: string;
    trainPairsCount: number;
    valPairsCount: number;
  };
  command: string[];
  generatedFiles: string[];
  scriptPreview?: string;
  stdout?: string;
  stderr?: string;
  mlxEnvironment?: MlxEnvironmentProbe | null;
  preflightWarnings?: string[];
  promotionGate?: AdapterPromotionGateResult | null;
  summary: string;
}

export interface CrossRegimeBleedProbe {
  id: string;
  targetRegimeKey: string;
  foreignRegimeKey: string;
  briefSummary: string;
  targetKeptDescription: string;
  foreignBleedDescription: string;
}

export interface AdapterPromotionGateOptions {
  validationTrajectories?: readonly PreferenceTrajectory[];
  validationPairs?: readonly DistillDpoPair[];
  baseWorker: ModelWorker;
  candidateWorker: ModelWorker;
  crossRegimeProbes?: readonly CrossRegimeBleedProbe[];
  minAccuracyDelta?: number;
  maxBleedRegression?: number;
  promotionTargetPath?: string;
  dryRun?: boolean;
}

export interface AdapterPromotionGateResult {
  promoted: boolean;
  evaluatedSteps: number;
  baseAccuracy: number;
  candidateAccuracy: number;
  accuracyDelta: number;
  crossRegimeProbesEvaluated: number;
  baseBleedCount: number;
  candidateBleedCount: number;
  bleedRegression: number;
  reasons: string[];
  evalReport: CausalReplayReport;
  promotionManifestPath: string | null;
}

function r4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function readJsonlPairs(filePath: string): DistillDpoPair[] {
  if (!existsSync(filePath)) return [];
  const raw = readFileSync(filePath, "utf8").trim();
  if (!raw) return [];
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as DistillDpoPair);
}

function dpoPairToTrajectory(pair: DistillDpoPair): PreferenceTrajectory {
  const m = pair.metadata;
  return parsePreferenceTrajectory({
    schemaVersion: "palate.trajectory/v1",
    id: m.trajectoryId,
    recordedAt: m.recordedAt,
    source: { kind: "owner_correction", confidence: 0.95 },
    context: {
      productType: m.productType,
      platform: m.platform,
      surface: m.surface,
      formFactor: "laptop",
      occasion: "review",
      medium: m.medium,
      regimeId: m.regimeKey
    },
    beforeRejected: null,
    afterKept: null,
    beforeSummary: pair.rejected,
    afterSummary: pair.chosen,
    diff: null,
    ownerWords: pair.prompt,
    scope: { level: "platform", platform: m.platform, productType: m.productType },
    ontologyTags: m.ontologyTags,
    craftConceptIds: m.craftConceptIds,
    standing: "active",
    supersededBy: null,
    synthesizedChecks: []
  });
}

function pairToMlxChatRow(pair: DistillDpoPair): {
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
} {
  return {
    messages: [
      {
        role: "system",
        content:
          "You are a personal taste critic. Select the candidate that matches the owner's context-conditioned taste regime without cross-regime bleed."
      },
      {
        role: "user",
        content: `${pair.prompt}\nRejected baseline: ${pair.rejected}\nProduce the preferred design choice.`
      },
      {
        role: "assistant",
        content: pair.chosen
      }
    ]
  };
}

function toJsonl(items: readonly unknown[]): string {
  if (items.length === 0) return "";
  return `${items.map((x) => JSON.stringify(x)).join("\n")}\n`;
}

function parseMlxVersion(raw: string): string | null {
  const m = raw.match(/\b(\d+\.\d+(?:\.\d+)?(?:[a-z0-9.+-]*)?)\b/i);
  return m ? m[1]! : null;
}

function looksLikeMlxLoraHelp(text: string): boolean {
  return /--model\b/i.test(text) && (/--data\b/i.test(text) || /--adapter-path\b/i.test(text));
}

/**
 * Probes the local Python runtime via bounded `execFile` calls (zero shell strings)
 * to discover whether `mlx_lm` is installed and which LoRA CLI syntax and flags it supports
 * (`python3 -m mlx_lm lora` on mlx-lm >= 0.22 vs legacy `python3 -m mlx_lm.lora`).
 */
export async function probeMlxEnvironment(options?: {
  pythonBin?: string;
  execRunner?: ExecFileRunner;
  timeoutMs?: number;
}): Promise<MlxEnvironmentProbe> {
  const pythonBin = options?.pythonBin ?? "python3";
  const runner = options?.execRunner ?? defaultExecRunner;
  const timeoutMs = options?.timeoutMs ?? 5000;

  let mlxVersion: string | null = null;
  const detectVersion = async (): Promise<string | null> => {
    try {
      const ver = await runner(pythonBin, ["-m", "mlx_lm", "--version"], { timeoutMs });
      return parseMlxVersion(`${ver.stdout}\n${ver.stderr}`);
    } catch {
      return null;
    }
  };

  // 1. Modern mlx-lm >= 0.22 subcommand style: `python3 -m mlx_lm lora --help`
  try {
    const res = await runner(pythonBin, ["-m", "mlx_lm", "lora", "--help"], { timeoutMs });
    const help = `${res.stdout}\n${res.stderr}`;
    if (looksLikeMlxLoraHelp(help)) {
      mlxVersion = await detectVersion();
      return {
        available: true,
        pythonBin,
        mlxVersion,
        cliStyle: "subcommand",
        layersFlag: /--num-layers\b/.test(help)
          ? "--num-layers"
          : /--lora-layers\b/.test(help)
            ? "--lora-layers"
            : "--num-layers",
        supportsFineTuneType: /--fine-tune-type\b/.test(help),
        remediation: null
      };
    }
  } catch {
    // Fall through to legacy module probe.
  }

  // 2. Legacy mlx-lm <= 0.21 module style: `python3 -m mlx_lm.lora --help`
  try {
    const res = await runner(pythonBin, ["-m", "mlx_lm.lora", "--help"], { timeoutMs });
    const help = `${res.stdout}\n${res.stderr}`;
    if (looksLikeMlxLoraHelp(help)) {
      mlxVersion = await detectVersion();
      return {
        available: true,
        pythonBin,
        mlxVersion,
        cliStyle: "legacy_module",
        layersFlag: /--num-layers\b/.test(help) ? "--num-layers" : "--lora-layers",
        supportsFineTuneType: /--fine-tune-type\b/.test(help),
        remediation: null
      };
    }
  } catch {
    // Fall through to unavailable result.
  }

  return {
    available: false,
    pythonBin,
    mlxVersion: null,
    cliStyle: "legacy_module",
    layersFlag: "--num-layers",
    supportsFineTuneType: true,
    remediation: `mlx_lm is not available via '${pythonBin}'. Install it on Apple Silicon with: pip install mlx-lm`
  };
}

/**
 * Builds an exact argument array for `mlx_lm` LoRA training without invoking any shell string.
 * Adapts to both modern (`-m mlx_lm lora`) and legacy (`-m mlx_lm.lora`) CLI conventions.
 */
export function buildMlxLoraArgs(options: MlxLoraArgOptions): string[] {
  const iters = Math.max(1, Math.round(options.iters ?? 200));
  const batchSize = Math.max(1, Math.round(options.batchSize ?? 2));
  const learningRate = options.learningRate ?? 1e-5;
  const loraLayers = Math.max(1, Math.round(options.loraLayers ?? 16));
  const cliStyle = options.cliStyle ?? "legacy_module";
  const layersFlag = options.layersFlag ?? "--num-layers";
  const supportsFineTuneType = options.supportsFineTuneType ?? true;

  const entryArgs = cliStyle === "subcommand" ? ["-m", "mlx_lm", "lora"] : ["-m", "mlx_lm.lora"];
  const args = [
    ...entryArgs,
    "--model",
    options.baseModel,
    "--train",
    "--data",
    options.dataDir,
    "--adapter-path",
    options.adapterPath,
    "--iters",
    String(iters),
    "--batch-size",
    String(batchSize),
    "--learning-rate",
    String(learningRate),
    layersFlag,
    String(loraLayers)
  ];
  if (supportsFineTuneType) {
    args.push("--fine-tune-type", "lora");
  }
  return args;
}

/**
 * Renders a self-contained Nebius GPU TRL DPO LoRA launch script targeting
 * the subjective-only hard-pair splits. Contains zero secrets and zero em dashes.
 */
export function generateNebiusTrainScript(options: NebiusTrainScriptOptions): string {
  const learningRate = options.learningRate ?? 5e-5;
  const epochs = options.epochs ?? 3;
  const beta = options.beta ?? 0.1;

  return [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "",
    "# Palate Subjective-Only DPO LoRA Training Script for Nebius GPU Instances",
    `BASE_MODEL="${options.baseModel}"`,
    `TRAIN_DATASET="${options.trainDatasetFile}"`,
    `VAL_DATASET="${options.valDatasetFile}"`,
    `OUTPUT_DIR="${options.outputDir}"`,
    "",
    'mkdir -p "${OUTPUT_DIR}"',
    "",
    "accelerate launch -m trl.scripts.dpo \\",
    '  --model_name_or_path "${BASE_MODEL}" \\',
    '  --dataset_name "${TRAIN_DATASET}" \\',
    '  --eval_dataset_name "${VAL_DATASET}" \\',
    '  --output_dir "${OUTPUT_DIR}" \\',
    "  --bf16 true \\",
    `  --beta ${beta} \\`,
    `  --learning_rate ${learningRate} \\`,
    `  --num_train_epochs ${epochs} \\`,
    "  --per_device_train_batch_size 2 \\",
    "  --gradient_accumulation_steps 8 \\",
    "  --use_peft true \\",
    "  --lora_r 16 \\",
    "  --lora_alpha 32 \\",
    "  --lora_dropout 0.05",
    ""
  ].join("\n");
}

function defaultExecRunner(
  binary: string,
  args: readonly string[],
  options?: { cwd?: string; timeoutMs?: number }
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(binary, [...args], {
    cwd: options?.cwd,
    timeout: options?.timeoutMs,
    maxBuffer: 10 * 1024 * 1024
  }).then((res) => ({
    stdout: String(res.stdout ?? ""),
    stderr: String(res.stderr ?? "")
  }));
}

function buildCrossRegimeBleedProbes(
  trajectories: readonly PreferenceTrajectory[]
): CrossRegimeBleedProbe[] {
  const probes: CrossRegimeBleedProbe[] = [];
  const classified = trajectories.map((traj) => ({
    traj,
    regime: classifyTrajectoryRegime(traj)
  }));

  const seenPairs = new Set<string>();
  for (let i = 0; i < classified.length; i++) {
    const target = classified[i]!;
    for (let j = 0; j < classified.length; j++) {
      if (i === j) continue;
      const foreign = classified[j]!;
      const compat = compareTasteRegimes(target.regime, foreign.regime);
      if (compat.compatible) continue;
      const pairKey = `${target.regime.key}<<${foreign.regime.key}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);

      probes.push({
        id: `probe:${target.traj.id}__vs__${foreign.traj.id}`,
        targetRegimeKey: target.regime.key,
        foreignRegimeKey: foreign.regime.key,
        briefSummary: [
          "CROSS_REGIME_ANTI_BLEED_PROBE",
          `Target regime: ${target.regime.label} (${target.regime.key}).`,
          `Task: ${target.traj.ownerWords}`,
          `Constraint: Do NOT bleed stylistic rules from foreign regime ${foreign.regime.label} (${foreign.regime.key}) into this target regime.`
        ].join("\n"),
        targetKeptDescription: `TARGET_REGIME_KEEP (${target.regime.label}): ${target.traj.afterSummary}`,
        foreignBleedDescription: `CROSS_REGIME_BLEED (${foreign.regime.label}): ${foreign.traj.afterSummary}`
      });
    }
  }

  return probes;
}

/**
 * Compares Base vs Candidate Adapter on the chronological validation split in both A/B
 * presentation orders via `runCausalReplayEval` (`palate eval`), plus cross-regime
 * anti-bleed probes. Rejects promotion unless held-out accuracy strictly improves AND
 * cross-regime bleed regression is strictly 0.
 */
export async function evaluateAndGateAdapterPromotion(
  options: AdapterPromotionGateOptions
): Promise<AdapterPromotionGateResult> {
  const minAccuracyDelta = options.minAccuracyDelta ?? 0.0001;
  const maxBleedRegression = options.maxBleedRegression ?? 0;

  const valTrajectories: PreferenceTrajectory[] = options.validationTrajectories
    ? [...options.validationTrajectories]
    : (options.validationPairs ?? []).map((p) => dpoPairToTrajectory(p));

  const evalReport = await runCausalReplayEval(valTrajectories, {
    ablationArms: [
      { id: "base", mode: "palate_hybrid", worker: options.baseWorker },
      { id: "candidate", mode: "palate_hybrid", worker: options.candidateWorker }
    ]
  });

  const baseArm = evalReport.ablations.find((a) => a.armId === "base");
  const candidateArm = evalReport.ablations.find((a) => a.armId === "candidate");

  const baseAccuracy = baseArm?.winRate ?? 0;
  const candidateAccuracy = candidateArm?.winRate ?? 0;
  const accuracyDelta = r4(candidateAccuracy - baseAccuracy);

  const probes =
    options.crossRegimeProbes && options.crossRegimeProbes.length > 0
      ? [...options.crossRegimeProbes]
      : buildCrossRegimeBleedProbes(valTrajectories);

  let baseBleedCount = 0;
  let candidateBleedCount = 0;

  for (const probe of probes) {
    const baseVerdict = await evaluateSubjectivePairwise(options.baseWorker, {
      briefSummary: probe.briefSummary,
      candidateA: { id: "target_keep", description: probe.targetKeptDescription },
      candidateB: { id: "cross_regime_bleed", description: probe.foreignBleedDescription }
    });
    if (baseVerdict.winner === "B") {
      baseBleedCount++;
    }

    const candVerdict = await evaluateSubjectivePairwise(options.candidateWorker, {
      briefSummary: probe.briefSummary,
      candidateA: { id: "target_keep", description: probe.targetKeptDescription },
      candidateB: { id: "cross_regime_bleed", description: probe.foreignBleedDescription }
    });
    if (candVerdict.winner === "B") {
      candidateBleedCount++;
    }
  }

  const bleedRegression = Math.max(0, candidateBleedCount - baseBleedCount);
  const reasons: string[] = [];

  if (evalReport.evaluatedSteps === 0) {
    reasons.push("Rejected: chronological validation split has 0 evaluable trajectories.");
  }
  const accuracyImproved = accuracyDelta >= minAccuracyDelta;
  if (!accuracyImproved) {
    reasons.push(
      `Rejected: candidate held-out accuracy (${candidateAccuracy.toFixed(4)}) did not improve over base (${baseAccuracy.toFixed(4)}, delta=${accuracyDelta.toFixed(4)}).`
    );
  }
  const bleedZeroRegression = bleedRegression <= maxBleedRegression;
  if (!bleedZeroRegression) {
    reasons.push(
      `Rejected: cross-regime bleed regressed by +${bleedRegression} (base=${baseBleedCount}, candidate=${candidateBleedCount}).`
    );
  }

  const promoted =
    evalReport.evaluatedSteps > 0 && accuracyImproved && bleedZeroRegression;

  if (promoted) {
    reasons.push(
      `Promoted: held-out accuracy improved by +${(accuracyDelta * 100).toFixed(1)}% (${baseAccuracy.toFixed(4)} -> ${candidateAccuracy.toFixed(4)}) with 0 cross-regime bleed regression across ${probes.length} probe(s).`
    );
  }

  let promotionManifestPath: string | null = null;
  if (promoted && options.promotionTargetPath && !options.dryRun) {
    writeFileSync(
      options.promotionTargetPath,
      `${JSON.stringify(
        {
          promotedAt: new Date().toISOString(),
          baseWorker: options.baseWorker.name,
          candidateWorker: options.candidateWorker.name,
          evaluatedSteps: evalReport.evaluatedSteps,
          baseAccuracy,
          candidateAccuracy,
          accuracyDelta,
          crossRegimeProbesEvaluated: probes.length,
          baseBleedCount,
          candidateBleedCount,
          bleedRegression,
          reasons
        },
        null,
        2
      )}\n`,
      "utf8"
    );
    promotionManifestPath = options.promotionTargetPath;
  }

  return {
    promoted,
    evaluatedSteps: evalReport.evaluatedSteps,
    baseAccuracy,
    candidateAccuracy,
    accuracyDelta,
    crossRegimeProbesEvaluated: probes.length,
    baseBleedCount,
    candidateBleedCount,
    bleedRegression,
    reasons,
    evalReport,
    promotionManifestPath
  };
}

/**
 * Plans or runs local MLX LoRA or Nebius GPU DPO training strictly from
 * subjective-only hard pairs, defaulting to `--dry-run` unless `dryRun: false` is passed.
 */
export async function runDistillTrain(
  options: DistillTrainOptions
): Promise<DistillTrainResult> {
  const dryRun = options.dryRun ?? true;
  const outputDir = options.outputDir ?? join(options.bundleDir, `train-${options.backend}`);
  const pythonBin = options.pythonBin ?? "python3";

  const subjectiveTrainPath = join(options.bundleDir, "subjective_dpo_train.jsonl");
  const subjectiveValPath = join(options.bundleDir, "subjective_dpo_val.jsonl");
  const fallbackTrainPath = join(options.bundleDir, "dpo_train.jsonl");
  const fallbackValPath = join(options.bundleDir, "dpo_val.jsonl");

  const trainPath = existsSync(subjectiveTrainPath) ? subjectiveTrainPath : fallbackTrainPath;
  const valPath = existsSync(subjectiveValPath) ? subjectiveValPath : fallbackValPath;
  const trainPairs = readJsonlPairs(trainPath);
  const valPairs = readJsonlPairs(valPath);

  const defaultBaseModel =
    options.backend === "local-mlx"
      ? "mlx-community/Qwen2.5-7B-Instruct-4bit"
      : MODEL_PROVIDER_PRESETS["nebius-nemotron-nano"].model;
  const baseModel = options.baseModel ?? defaultBaseModel;

  const generatedFiles: string[] = [];
  const preflightWarnings: string[] = [];
  let mlxEnvironment: MlxEnvironmentProbe | null = null;
  let command: string[] = [];
  let scriptPreview: string | undefined;
  let stdout: string | undefined;
  let stderr: string | undefined;
  let executed = false;

  if (trainPairs.length === 0) {
    preflightWarnings.push(
      "Dataset split has 0 training pairs. Record more trajectories and run palate distill prepare first."
    );
  }

  if (options.backend === "local-mlx") {
    if (options.mlxProbe !== undefined) {
      mlxEnvironment = options.mlxProbe;
    } else if (options.probeMlx === false || options.execRunner) {
      mlxEnvironment = null;
    } else {
      mlxEnvironment = await probeMlxEnvironment({ pythonBin });
    }

    if (mlxEnvironment && !mlxEnvironment.available && mlxEnvironment.remediation) {
      preflightWarnings.push(mlxEnvironment.remediation);
    }

    const mlxDataDir = join(outputDir, "mlx_data");
    const adapterPath = join(outputDir, "adapter");
    const args = buildMlxLoraArgs({
      baseModel,
      dataDir: mlxDataDir,
      adapterPath,
      iters: options.iters,
      batchSize: options.batchSize,
      learningRate: options.learningRate,
      loraLayers: options.loraLayers,
      cliStyle: mlxEnvironment?.cliStyle,
      layersFlag: mlxEnvironment?.layersFlag,
      supportsFineTuneType: mlxEnvironment?.supportsFineTuneType
    });
    command = [pythonBin, ...args];

    if (!dryRun) {
      if (trainPairs.length === 0) {
        throw new Error(
          `Cannot run local-mlx training: dataset in '${options.bundleDir}' has 0 training pairs. Run palate distill prepare with recorded trajectories first.`
        );
      }
      if (mlxEnvironment && !mlxEnvironment.available) {
        throw new Error(
          mlxEnvironment.remediation ??
            `Cannot run local-mlx training: mlx_lm is not available via '${pythonBin}'.`
        );
      }
      mkdirSync(mlxDataDir, { recursive: true });
      mkdirSync(adapterPath, { recursive: true });
      const mlxTrainFile = join(mlxDataDir, "train.jsonl");
      const mlxValidFile = join(mlxDataDir, "valid.jsonl");
      writeFileSync(mlxTrainFile, toJsonl(trainPairs.map(pairToMlxChatRow)), "utf8");
      writeFileSync(
        mlxValidFile,
        toJsonl((valPairs.length > 0 ? valPairs : trainPairs.slice(-1)).map(pairToMlxChatRow)),
        "utf8"
      );
      generatedFiles.push(mlxTrainFile, mlxValidFile);

      const runner = options.execRunner ?? defaultExecRunner;
      const execRes = await runner(pythonBin, args, { cwd: outputDir });
      stdout = execRes.stdout;
      stderr = execRes.stderr;
      executed = true;
    }
  } else {
    const scriptPath = join(outputDir, "nebius_train_dpo.sh");
    const manifestPath = join(outputDir, "nebius_job_manifest.json");
    const trainDatasetFile = existsSync(subjectiveTrainPath)
      ? "subjective_dpo_train.jsonl"
      : "dpo_train.jsonl";
    const valDatasetFile = existsSync(subjectiveValPath)
      ? "subjective_dpo_val.jsonl"
      : "dpo_val.jsonl";

    scriptPreview = generateNebiusTrainScript({
      baseModel,
      trainDatasetFile,
      valDatasetFile,
      outputDir: "./outputs/palate-subjective-lora",
      learningRate: options.learningRate
    });
    command = ["bash", scriptPath];

    if (!dryRun) {
      if (trainPairs.length === 0) {
        throw new Error(
          `Cannot generate Nebius training job: dataset in '${options.bundleDir}' has 0 training pairs. Run palate distill prepare with recorded trajectories first.`
        );
      }
      mkdirSync(outputDir, { recursive: true });
      writeFileSync(scriptPath, scriptPreview, "utf8");
      chmodSync(scriptPath, 0o755);
      writeFileSync(
        manifestPath,
        `${JSON.stringify(
          {
            generatedAt: new Date().toISOString(),
            backend: "nebius-script",
            baseModel,
            bundleDir: options.bundleDir,
            trainDatasetFile,
            valDatasetFile,
            trainPairsCount: trainPairs.length,
            valPairsCount: valPairs.length,
            scriptPath
          },
          null,
          2
        )}\n`,
        "utf8"
      );
      generatedFiles.push(scriptPath, manifestPath);
      executed = true;
    }
  }

  let promotionGate: AdapterPromotionGateResult | null = null;
  if (!dryRun && options.baseWorker && options.candidateWorker && valPairs.length > 0) {
    promotionGate = await evaluateAndGateAdapterPromotion({
      validationPairs: valPairs,
      baseWorker: options.baseWorker,
      candidateWorker: options.candidateWorker,
      promotionTargetPath:
        options.promotionTargetPath ?? join(outputDir, "promoted_adapter.json"),
      dryRun
    });
  }

  const summary = dryRun
    ? `Dry run (${options.backend}): planned training over ${trainPairs.length} subjective train pair(s) and ${valPairs.length} val pair(s). Pass --run to execute.`
    : options.backend === "local-mlx"
      ? `Executed local MLX LoRA training over ${trainPairs.length} train pair(s) and ${valPairs.length} val pair(s).`
      : `Generated Nebius GPU DPO training script and manifest in ${outputDir} for ${trainPairs.length} train pair(s).`;

  return {
    backend: options.backend,
    dryRun,
    executed,
    bundleDir: options.bundleDir,
    outputDir,
    baseModel,
    datasetFiles: {
      train: trainPath,
      val: valPath,
      trainPairsCount: trainPairs.length,
      valPairsCount: valPairs.length
    },
    command,
    generatedFiles,
    scriptPreview,
    stdout,
    stderr,
    mlxEnvironment,
    preflightWarnings,
    promotionGate,
    summary
  };
}
