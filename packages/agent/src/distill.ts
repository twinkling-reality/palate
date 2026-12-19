import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  classifyTrajectoryRegime,
  resolveTrajectoryMedium,
  type MediumKind,
  type PreferenceTrajectory
} from "@palate/ir";
import { DEFAULT_MEDIUM_REGISTRY, evaluateRenderCheck } from "@palate/solver";
import { redactText } from "@palate/dissect";
import {
  MODEL_PROVIDER_PRESETS,
  type ModelUsage,
  type ModelWorker
} from "./critic.js";

export type DistillationPairBucket = "deterministic_fixed" | "subjective_boundary";

export interface DistillationOptions {
  outDir: string;
  valRatio?: number;
  baseModel?: string;
  minRecommendedPairs?: number;
  teacherWorker?: ModelWorker | null;
}

export interface DistillDpoPair {
  prompt: string;
  chosen: string;
  rejected: string;
  metadata: {
    trajectoryId: string;
    recordedAt: string;
    medium: MediumKind;
    platform: string;
    surface: string;
    productType: string;
    regimeKey: string;
    regimeLabel: string;
    pairBucket: DistillationPairBucket;
    separatingTier0Checks: string[];
    ontologyTags: string[];
    craftConceptIds: string[];
    activeChecks: string[];
  };
}

export interface DistillSftExample {
  messages: Array<{
    role: "system" | "user" | "assistant";
    content: string;
  }>;
  metadata: {
    trajectoryId: string;
    recordedAt: string;
    medium: MediumKind;
    platform: string;
    surface: string;
    regimeKey: string;
    pairBucket: DistillationPairBucket;
    teacherEnriched: boolean;
  };
}

export interface DistillationHealthReport {
  generatedAt: string;
  baseModel: string;
  totalInputTrajectories: number;
  totalActiveUniquePairs: number;
  trainCount: number;
  valCount: number;
  valRatioTarget: number;
  chronologicalSplitVerified: boolean;
  trainMaxTimestamp: string | null;
  valMinTimestamp: string | null;
  deterministicFixedCount: number;
  subjectiveBoundaryCount: number;
  subjectivePairRatio: number;
  subjectiveTrainCount: number;
  subjectiveValCount: number;
  subjectiveChronologicalSplitVerified: boolean;
  subjectiveTrainMaxTimestamp: string | null;
  subjectiveValMinTimestamp: string | null;
  minRecommendedPairs: number;
  filteredOut: {
    superseded: number;
    recordOnly: number;
    duplicates: number;
  };
  byMedium: Record<string, number>;
  byPlatform: Record<string, number>;
  bySurface: Record<string, number>;
  byRegime: Record<string, number>;
  subjectiveByRegime: Record<string, number>;
  teacherEnrichedCount: number;
  teacherUsage: ModelUsage;
  warnings: string[];
}

export interface DistillationBundleResult {
  outDir: string;
  files: {
    dpoTrain: string;
    dpoVal: string;
    subjectiveDpoTrain: string;
    subjectiveDpoVal: string;
    sftTrain: string;
    sftVal: string;
    healthReport: string;
    trlConfig: string;
    axolotlConfig: string;
  };
  health: DistillationHealthReport;
}

function r4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function buildDpoPrompt(traj: PreferenceTrajectory, medium: MediumKind, regimeKey: string): string {
  return redactText(
    [
      `Design task context: medium=${medium}, regime=${regimeKey}, product=${traj.context.productType}, platform=${traj.context.platform}, surface=${traj.context.surface}, formFactor=${traj.context.formFactor}, occasion=${traj.context.occasion}.`,
      `Owner intent: ${traj.ownerWords}`
    ].join(" ")
  );
}

function pairFingerprint(prompt: string, chosen: string, rejected: string): string {
  return createHash("sha256")
    .update(`${prompt.trim().toLowerCase()}|${chosen.trim().toLowerCase()}|${rejected.trim().toLowerCase()}`)
    .digest("hex");
}

function toJsonl(items: readonly unknown[]): string {
  if (items.length === 0) return "";
  return `${items.map((x) => JSON.stringify(x)).join("\n")}\n`;
}

/**
 * Classifies whether a trajectory pair is already separated by deterministic Tier 0
 * checks (`deterministic_fixed`) or represents a genuine subjective taste boundary
 * (`subjective_boundary`) suitable for DPO fine-tuning.
 */
export function classifyDistillationPair(
  traj: PreferenceTrajectory,
  medium: MediumKind
): { bucket: DistillationPairBucket; separatingTier0Checks: string[] } {
  const separating = new Set<string>();

  // 1. Check active or narrowed acceptance-gated checks already verified on this trajectory
  for (const chk of traj.synthesizedChecks) {
    if (
      (chk.gateState === "active" || chk.gateState === "narrowed") &&
      chk.verifiedOnTeachingPair.failedBefore &&
      chk.verifiedOnTeachingPair.passedAfter
    ) {
      separating.add(chk.kind);
    }
  }

  // 2. Run all Tier 0 deterministic checks for the trajectory's medium across before/after observations
  if (traj.beforeRejected && traj.afterKept) {
    const candidateSpecs: Array<{
      kind: string;
      params: Record<string, string | number | boolean | string[]>;
    }> = DEFAULT_MEDIUM_REGISTRY.listCheckKinds(medium).map((kind) => ({
      kind,
      params: {}
    }));
    for (const chk of traj.synthesizedChecks) {
      if (!candidateSpecs.some((s) => s.kind === chk.kind)) {
        candidateSpecs.push({ kind: chk.kind, params: chk.params });
      }
    }

    for (const spec of candidateSpecs) {
      const beforeRes = evaluateRenderCheck(spec, traj.beforeRejected);
      if (beforeRes.pass) continue;
      const afterRes = evaluateRenderCheck(spec, traj.afterKept, traj.beforeRejected);
      if (afterRes.pass) {
        separating.add(spec.kind);
      }
    }
  }

  const separatingTier0Checks = [...separating].sort();
  return {
    bucket: separatingTier0Checks.length > 0 ? "deterministic_fixed" : "subjective_boundary",
    separatingTier0Checks
  };
}

function renderTrlDpoConfigYaml(
  baseModel: string,
  trainDatasetPath: string,
  evalDatasetPath: string
): string {
  return [
    "# Palate TRL DPO LoRA configuration targeting Nebius GPU instances",
    `model_name_or_path: "${baseModel}"`,
    'torch_dtype: "bfloat16"',
    'attn_implementation: "sdpa"',
    `train_dataset_path: "${trainDatasetPath}"`,
    `eval_dataset_path: "${evalDatasetPath}"`,
    'output_dir: "./outputs/palate-taste-dpo-lora"',
    "bf16: true",
    "beta: 0.1",
    'loss_type: "sigmoid"',
    "num_train_epochs: 3",
    "per_device_train_batch_size: 2",
    "per_device_eval_batch_size: 2",
    "gradient_accumulation_steps: 8",
    "learning_rate: 5.0e-5",
    "lr_scheduler_type: cosine",
    "warmup_ratio: 0.1",
    "max_length: 2048",
    "max_prompt_length: 1024",
    "logging_steps: 10",
    "eval_strategy: epoch",
    "save_strategy: epoch",
    "use_peft: true",
    "lora_r: 16",
    "lora_alpha: 32",
    "lora_dropout: 0.05",
    "lora_target_modules:",
    '  - "q_proj"',
    '  - "k_proj"',
    '  - "v_proj"',
    '  - "o_proj"',
    '  - "up_proj"',
    '  - "down_proj"',
    '  - "gate_proj"',
    ""
  ].join("\n");
}

function renderAxolotlLoraConfigYaml(
  baseModel: string,
  trainDatasetPath: string,
  evalDatasetPath: string
): string {
  return [
    "# Palate Axolotl LoRA configuration targeting Nebius GPU instances",
    `base_model: "${baseModel}"`,
    "model_type: AutoModelForCausalLM",
    "tokenizer_type: AutoTokenizer",
    "load_in_8bit: false",
    "load_in_4bit: false",
    "bf16: auto",
    "rl: dpo",
    "rl_beta: 0.1",
    "datasets:",
    `  - path: "${trainDatasetPath}"`,
    "    type: chatml.argilla",
    "    ds_type: json",
    "test_datasets:",
    `  - path: "${evalDatasetPath}"`,
    "    type: chatml.argilla",
    "    ds_type: json",
    "sft_warmup_dataset:",
    '  - path: "sft_train.jsonl"',
    "    type: chat_template",
    "    ds_type: json",
    'output_dir: "./outputs/palate-taste-axolotl-lora"',
    "sequence_len: 2048",
    "sample_packing: false",
    "adapter: lora",
    "lora_r: 16",
    "lora_alpha: 32",
    "lora_dropout: 0.05",
    "lora_target_linear: true",
    "gradient_accumulation_steps: 8",
    "micro_batch_size: 2",
    "num_epochs: 3",
    "optimizer: adamw_bnb_8bit",
    "lr_scheduler: cosine",
    "learning_rate: 5e-5",
    "warmup_ratio: 0.1",
    "logging_steps: 10",
    "evals_per_epoch: 1",
    "saves_per_epoch: 1",
    ""
  ].join("\n");
}

/**
 * Prepares a verified, zero-leakage DPO + SFT distillation dataset bundle,
 * partitioning pairs into deterministic_fixed vs subjective_boundary splits
 * so fine-tuning focuses capacity on subjective taste boundaries without bleed.
 */
export async function prepareDistillationBundle(
  trajectories: readonly PreferenceTrajectory[],
  options: DistillationOptions
): Promise<DistillationBundleResult> {
  const valRatio = Math.max(0.05, Math.min(0.4, options.valRatio ?? 0.15));
  const minRecommendedPairs = options.minRecommendedPairs ?? 500;
  const baseModel =
    options.baseModel ?? MODEL_PROVIDER_PRESETS["nebius-nemotron-nano"].model;

  let supersededCount = 0;
  let recordOnlyCount = 0;
  let duplicatesCount = 0;

  // Sort chronologically first so deduplication keeps the earliest clean record
  // and train/val split has strictly zero temporal leakage.
  const sortedAll = [...trajectories].sort(
    (a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id)
  );

  const seenIds = new Set<string>();
  const seenContent = new Set<string>();
  const keptTrajs: PreferenceTrajectory[] = [];

  for (const traj of sortedAll) {
    if (traj.standing === "superseded") {
      supersededCount++;
      continue;
    }
    if (traj.standing === "record_only") {
      recordOnlyCount++;
      continue;
    }
    if (seenIds.has(traj.id)) {
      duplicatesCount++;
      continue;
    }
    const medium = resolveTrajectoryMedium(traj);
    const regime = classifyTrajectoryRegime(traj);
    const prompt = buildDpoPrompt(traj, medium, regime.key);
    const chosen = redactText(traj.afterSummary);
    const rejected = redactText(traj.beforeSummary);
    const fp = pairFingerprint(prompt, chosen, rejected);
    if (seenContent.has(fp)) {
      duplicatesCount++;
      continue;
    }
    seenIds.add(traj.id);
    seenContent.add(fp);
    keptTrajs.push(traj);
  }

  const byMedium: Record<string, number> = {};
  const byPlatform: Record<string, number> = {};
  const bySurface: Record<string, number> = {};
  const byRegime: Record<string, number> = {};
  const subjectiveByRegime: Record<string, number> = {};

  const dpoPairs: DistillDpoPair[] = [];
  const subjectiveDpoPairs: DistillDpoPair[] = [];
  const sftExamples: DistillSftExample[] = [];

  let deterministicFixedCount = 0;
  let subjectiveBoundaryCount = 0;
  let teacherEnrichedCount = 0;
  const teacherUsage: ModelUsage = {
    promptTokens: 0,
    completionTokens: 0,
    estimatedCostUsd: 0,
    latencyMs: 0,
    fallbackUsed: false,
    model: options.teacherWorker?.model ?? options.teacherWorker?.name
  };

  for (const traj of keptTrajs) {
    const medium = resolveTrajectoryMedium(traj);
    const regime = classifyTrajectoryRegime(traj);
    const { bucket, separatingTier0Checks } = classifyDistillationPair(traj, medium);

    byMedium[medium] = (byMedium[medium] ?? 0) + 1;
    byPlatform[traj.context.platform] = (byPlatform[traj.context.platform] ?? 0) + 1;
    bySurface[traj.context.surface] = (bySurface[traj.context.surface] ?? 0) + 1;
    byRegime[regime.key] = (byRegime[regime.key] ?? 0) + 1;

    if (bucket === "deterministic_fixed") {
      deterministicFixedCount++;
    } else {
      subjectiveBoundaryCount++;
      subjectiveByRegime[regime.key] = (subjectiveByRegime[regime.key] ?? 0) + 1;
    }

    const prompt = buildDpoPrompt(traj, medium, regime.key);
    const chosen = redactText(traj.afterSummary);
    const rejected = redactText(traj.beforeSummary);
    const activeChecks = traj.synthesizedChecks
      .filter((c) => c.gateState === "active" || c.gateState === "narrowed")
      .map((c) => c.kind);

    const pairRecord: DistillDpoPair = {
      prompt,
      chosen,
      rejected,
      metadata: {
        trajectoryId: traj.id,
        recordedAt: traj.recordedAt,
        medium,
        platform: traj.context.platform,
        surface: traj.context.surface,
        productType: traj.context.productType,
        regimeKey: regime.key,
        regimeLabel: regime.label,
        pairBucket: bucket,
        separatingTier0Checks,
        ontologyTags: [...traj.ontologyTags],
        craftConceptIds: [...traj.craftConceptIds],
        activeChecks
      }
    };

    dpoPairs.push(pairRecord);
    if (bucket === "subjective_boundary") {
      subjectiveDpoPairs.push(pairRecord);
    }

    let critiqueRationale = redactText(
      `Kept choice obeys owner preference ("${traj.ownerWords}") and avoids the rejected defect (${rejected}).`
    );
    let enriched = false;

    if (options.teacherWorker) {
      const resp = await options.teacherWorker.completeJson<{ critiqueRationale?: string }>({
        system:
          'You write concise one-sentence design critique rationales with zero em dashes. Reply with strict JSON: {"critiqueRationale":"..."}.',
        user: [
          `Context: medium=${medium}, regime=${regime.key}, platform=${traj.context.platform}, surface=${traj.context.surface}`,
          `Owner note: ${traj.ownerWords}`,
          `Rejected: ${rejected}`,
          `Kept: ${chosen}`,
          activeChecks.length > 0 ? `Active checks: ${activeChecks.join(", ")}` : ""
        ]
          .filter(Boolean)
          .join("\n"),
        maxTokens: 160
      });
      if (resp.json.critiqueRationale && resp.json.critiqueRationale.trim().length > 0) {
        critiqueRationale = redactText(resp.json.critiqueRationale.trim());
        enriched = true;
        teacherEnrichedCount++;
      }
      teacherUsage.promptTokens += resp.usage.promptTokens;
      teacherUsage.completionTokens += resp.usage.completionTokens;
      teacherUsage.estimatedCostUsd += resp.usage.estimatedCostUsd;
      teacherUsage.latencyMs = (teacherUsage.latencyMs ?? 0) + (resp.usage.latencyMs ?? 0);
    }

    sftExamples.push({
      messages: [
        {
          role: "system",
          content:
            "You are a personal taste critic. Given a context, rejected state, and kept state, output structured JSON naming the preferred choice, active checks, and plain-English rationale."
        },
        {
          role: "user",
          content: `${prompt}\nRejected option: ${rejected}\nKept option: ${chosen}`
        },
        {
          role: "assistant",
          content: JSON.stringify({
            preferred: chosen,
            rejected,
            checks: activeChecks,
            rationale: critiqueRationale
          })
        }
      ],
      metadata: {
        trajectoryId: traj.id,
        recordedAt: traj.recordedAt,
        medium,
        platform: traj.context.platform,
        surface: traj.context.surface,
        regimeKey: regime.key,
        pairBucket: bucket,
        teacherEnriched: enriched
      }
    });
  }

  // Chronological split: latest valCount items go to validation (zero future leakage)
  const total = dpoPairs.length;
  const valCount = total >= 2 ? Math.max(1, Math.round(total * valRatio)) : 0;
  const trainCount = total - valCount;

  const dpoTrain = dpoPairs.slice(0, trainCount);
  const dpoVal = dpoPairs.slice(trainCount);
  const sftTrain = sftExamples.slice(0, trainCount);
  const sftVal = sftExamples.slice(trainCount);

  const trainMaxTimestamp = dpoTrain.length > 0 ? dpoTrain[dpoTrain.length - 1]!.metadata.recordedAt : null;
  const valMinTimestamp = dpoVal.length > 0 ? dpoVal[0]!.metadata.recordedAt : null;
  const chronologicalSplitVerified =
    !trainMaxTimestamp || !valMinTimestamp || trainMaxTimestamp <= valMinTimestamp;

  // Subjective-only hard-pair chronological split
  const subjTotal = subjectiveDpoPairs.length;
  const subjectiveValCount = subjTotal >= 2 ? Math.max(1, Math.round(subjTotal * valRatio)) : 0;
  const subjectiveTrainCount = subjTotal - subjectiveValCount;
  const subjectiveDpoTrain = subjectiveDpoPairs.slice(0, subjectiveTrainCount);
  const subjectiveDpoVal = subjectiveDpoPairs.slice(subjectiveTrainCount);

  const subjectiveTrainMaxTimestamp =
    subjectiveDpoTrain.length > 0
      ? subjectiveDpoTrain[subjectiveDpoTrain.length - 1]!.metadata.recordedAt
      : null;
  const subjectiveValMinTimestamp =
    subjectiveDpoVal.length > 0 ? subjectiveDpoVal[0]!.metadata.recordedAt : null;
  const subjectiveChronologicalSplitVerified =
    !subjectiveTrainMaxTimestamp ||
    !subjectiveValMinTimestamp ||
    subjectiveTrainMaxTimestamp <= subjectiveValMinTimestamp;

  const subjectivePairRatio = total > 0 ? r4(subjectiveBoundaryCount / total) : 0;

  const warnings: string[] = [];
  if (total < minRecommendedPairs) {
    warnings.push(
      `Dataset has ${total} active unique preference pair(s), below the recommended minimum of ${minRecommendedPairs} pairs for stable LoRA DPO generalization. Continue collecting real edits via palate watch or MCP before fine-tuning.`
    );
  }
  if (valCount === 0) {
    warnings.push("Validation split is empty because fewer than 2 active unique pairs exist.");
  }
  const mediumKeys = Object.keys(byMedium);
  if (mediumKeys.length === 1 && total > 0) {
    warnings.push(
      `Dataset covers only a single medium (${mediumKeys[0]}). Add trajectories from other mediums if training a cross-medium critic.`
    );
  }

  // Per-regime anti-bleed coverage warnings
  const regimeEntries = Object.entries(byRegime);
  if (regimeEntries.length === 1 && total > 0) {
    warnings.push(
      `Dataset covers only a single taste regime (${regimeEntries[0]![0]}). Cross-regime anti-bleed cannot be verified until trajectories from at least 2 distinct regimes exist.`
    );
  } else if (regimeEntries.length >= 2 && total > 0) {
    const sortedRegimes = [...regimeEntries].sort((a, b) => b[1] - a[1]);
    const [topRegime, topCount] = sortedRegimes[0]!;
    const share = topCount / total;
    if (share > 0.8) {
      warnings.push(
        `Regime imbalance detected: ${topRegime} accounts for ${(share * 100).toFixed(1)}% of pairs. Balance secondary regimes to prevent cross-regime anti-bleed regressions.`
      );
    }
  }

  if (total > 0 && subjectiveBoundaryCount === 0) {
    warnings.push(
      "All active pairs are already resolved by Tier 0 deterministic checks (deterministic_fixed). Collect subjective boundary pairs before launching fine-tuning."
    );
  } else if (total > 0 && subjectivePairRatio < 0.25) {
    warnings.push(
      `Only ${(subjectivePairRatio * 100).toFixed(1)}% of pairs are subjective boundaries. Train strictly on subjective_dpo_train.jsonl so LoRA capacity is not spent on Tier 0 math rules.`
    );
  }

  const health: DistillationHealthReport = {
    generatedAt: new Date().toISOString(),
    baseModel,
    totalInputTrajectories: trajectories.length,
    totalActiveUniquePairs: total,
    trainCount,
    valCount,
    valRatioTarget: valRatio,
    chronologicalSplitVerified,
    trainMaxTimestamp,
    valMinTimestamp,
    deterministicFixedCount,
    subjectiveBoundaryCount,
    subjectivePairRatio,
    subjectiveTrainCount,
    subjectiveValCount,
    subjectiveChronologicalSplitVerified,
    subjectiveTrainMaxTimestamp,
    subjectiveValMinTimestamp,
    minRecommendedPairs,
    filteredOut: {
      superseded: supersededCount,
      recordOnly: recordOnlyCount,
      duplicates: duplicatesCount
    },
    byMedium,
    byPlatform,
    bySurface,
    byRegime,
    subjectiveByRegime,
    teacherEnrichedCount,
    teacherUsage,
    warnings
  };

  mkdirSync(options.outDir, { recursive: true });
  const files = {
    dpoTrain: join(options.outDir, "dpo_train.jsonl"),
    dpoVal: join(options.outDir, "dpo_val.jsonl"),
    subjectiveDpoTrain: join(options.outDir, "subjective_dpo_train.jsonl"),
    subjectiveDpoVal: join(options.outDir, "subjective_dpo_val.jsonl"),
    sftTrain: join(options.outDir, "sft_train.jsonl"),
    sftVal: join(options.outDir, "sft_val.jsonl"),
    healthReport: join(options.outDir, "dataset_health.json"),
    trlConfig: join(options.outDir, "trl_dpo_config.yaml"),
    axolotlConfig: join(options.outDir, "axolotl_lora_config.yaml")
  };

  const trainDatasetPath =
    subjectiveTrainCount > 0 ? "subjective_dpo_train.jsonl" : "dpo_train.jsonl";
  const evalDatasetPath =
    subjectiveValCount > 0 ? "subjective_dpo_val.jsonl" : "dpo_val.jsonl";

  writeFileSync(files.dpoTrain, toJsonl(dpoTrain), "utf8");
  writeFileSync(files.dpoVal, toJsonl(dpoVal), "utf8");
  writeFileSync(files.subjectiveDpoTrain, toJsonl(subjectiveDpoTrain), "utf8");
  writeFileSync(files.subjectiveDpoVal, toJsonl(subjectiveDpoVal), "utf8");
  writeFileSync(files.sftTrain, toJsonl(sftTrain), "utf8");
  writeFileSync(files.sftVal, toJsonl(sftVal), "utf8");
  writeFileSync(files.healthReport, `${JSON.stringify(health, null, 2)}\n`, "utf8");
  writeFileSync(
    files.trlConfig,
    renderTrlDpoConfigYaml(baseModel, trainDatasetPath, evalDatasetPath),
    "utf8"
  );
  writeFileSync(
    files.axolotlConfig,
    renderAxolotlLoraConfigYaml(baseModel, trainDatasetPath, evalDatasetPath),
    "utf8"
  );

  return { outDir: options.outDir, files, health };
}
