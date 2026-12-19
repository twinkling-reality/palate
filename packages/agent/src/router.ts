import { PalateStore, type ModelUsageTier } from "@palate/store";
import {
  MODEL_PROVIDER_PRESETS,
  SpendCapExceededError,
  createPresetModelWorker,
  evaluateSubjectivePairwise,
  type ModelProviderPresetId,
  type ModelUsage,
  type ModelWorker,
  type SubjectiveCandidate,
  type SubjectivePairwiseVerdict
} from "./critic.js";
import { verifyTarget, type VerificationReport, type VerifyRequest } from "./verify.js";
import type { PalateWorkspaceData } from "./workspace.js";

export interface SmartTasteReviewRequest {
  verify: VerifyRequest;
  briefSummary: string;
  candidateDescription?: string;
  baselineDescription?: string;
  imageBase64?: string;
  visualAmbiguity?: boolean;
  pairwiseCandidates?: {
    candidateA: SubjectiveCandidate;
    candidateB: SubjectiveCandidate;
  };
}

export interface Tier1TriageResult {
  verdict: "keep" | "revise" | "abstain";
  confidence: number;
  visualAmbiguity: boolean;
  rationale: string;
  workerName: string;
  usage: ModelUsage;
}

export interface SmartTasteReviewOptions {
  maxSpendUsd?: number;
  confidenceThreshold?: number;
  apiKey?: string;
  skipLocalProbe?: boolean;
  localProbeTimeoutMs?: number;
  tier1Worker?: ModelWorker | null;
  tier2Worker?: ModelWorker | null;
}

export interface SmartTasteReviewReport {
  passed: boolean;
  tierReached: 0 | 1 | 2;
  shortCircuitedAt: "tier0" | null;
  degradedToTier0: boolean;
  degradeReason?: string;
  tier0: VerificationReport;
  tier1Triage: Tier1TriageResult | null;
  tier2Verdict: SubjectivePairwiseVerdict | null;
  summary: string;
  totalUsage: ModelUsage;
}

export function resolveSpendCap(explicit?: number, env: NodeJS.ProcessEnv = process.env): number {
  if (explicit !== undefined && Number.isFinite(explicit)) {
    return Math.max(0, explicit);
  }
  const envCap = Number(env.PALATE_MAX_SPEND_USD ?? "0");
  return Number.isFinite(envCap) ? Math.max(0, envCap) : 0;
}

function readCumulativeRemoteSpend(storeDir: string): number {
  try {
    const store = new PalateStore(storeDir);
    try {
      return store.getCumulativeRemoteSpendUsd();
    } finally {
      store.close();
    }
  } catch {
    return 0;
  }
}

function persistModelUsage(
  storeDir: string,
  tier: ModelUsageTier,
  operation: string,
  worker: ModelWorker,
  usage: ModelUsage
): void {
  try {
    const store = new PalateStore(storeDir);
    try {
      store.recordModelUsage({
        tier,
        preset: worker.preset ?? usage.preset ?? null,
        model: worker.model ?? usage.model ?? worker.name,
        operation,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        estimatedCostUsd: worker.isLocal ? 0 : usage.estimatedCostUsd,
        latencyMs: usage.latencyMs ?? 0,
        isLocal: worker.isLocal
      });
    } finally {
      store.close();
    }
  } catch {
    // Do not break review flow if telemetry disk write fails
  }
}

export async function isOpenAICompatEndpointReachable(
  baseUrl: string,
  timeoutMs: number
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/models`, {
      method: "GET",
      signal: controller.signal
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probes local Ollama (`127.0.0.1:11434`) and local MLX (`127.0.0.1:8080`) servers with a
 * tight timeout so Tier 1 triage uses $0 local inference whenever available.
 */
export async function detectLocalOpenModelWorker(options?: {
  timeoutMs?: number;
  useVisionModel?: boolean;
}): Promise<ModelWorker | null> {
  const timeoutMs = Math.max(40, Math.min(500, options?.timeoutMs ?? 150));
  const candidates: ModelProviderPresetId[] = ["local-ollama", "local-mlx"];
  for (const presetId of candidates) {
    const preset = MODEL_PROVIDER_PRESETS[presetId];
    if (await isOpenAICompatEndpointReachable(preset.baseUrl, timeoutMs)) {
      return createPresetModelWorker(presetId, { useVisionModel: options?.useVisionModel });
    }
  }
  return null;
}

/**
 * Resolves the Tier 3 teacher worker (`nebius-nemotron-ultra`) for offline distillation
 * enrichment (`palate distill prepare --enrich`) and multi-model ablations, strictly
 * enforcing cumulative SQLite remote spend against `PALATE_MAX_SPEND_USD`.
 */
export function resolveTier3TeacherWorker(options: {
  storeDir: string;
  maxSpendUsd?: number;
  apiKey?: string;
  preset?: ModelProviderPresetId;
}): ModelWorker | null {
  const presetId = options.preset ?? "nebius-nemotron-ultra";
  const preset = MODEL_PROVIDER_PRESETS[presetId];
  if (preset.isLocal) {
    return createPresetModelWorker(presetId);
  }

  const cap = resolveSpendCap(options.maxSpendUsd);
  const apiKey = options.apiKey ?? process.env.PALATE_NEBIUS_API_KEY ?? process.env.PALATE_MODEL_API_KEY;
  if (!apiKey || cap <= 0) return null;

  const spent = readCumulativeRemoteSpend(options.storeDir);
  const remaining = cap - spent;
  if (remaining <= 0) return null;

  return createPresetModelWorker(presetId, {
    apiKey,
    maxSpendUsd: remaining
  });
}

function emptyUsage(): ModelUsage {
  return {
    promptTokens: 0,
    completionTokens: 0,
    estimatedCostUsd: 0,
    latencyMs: 0,
    fallbackUsed: false
  };
}

function sumUsage(a: ModelUsage, b: ModelUsage): ModelUsage {
  return {
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    estimatedCostUsd: Number((a.estimatedCostUsd + b.estimatedCostUsd).toFixed(6)),
    latencyMs: (a.latencyMs ?? 0) + (b.latencyMs ?? 0),
    fallbackUsed: Boolean(a.fallbackUsed || b.fallbackUsed),
    model: b.model ?? a.model,
    preset: b.preset ?? a.preset
  };
}

/**
 * Automatic tiered Nebius Token Factory + NVIDIA Nemotron escalation router:
 * - Tier 0 ($0, local): deterministic MediumAdapter + live Chrome checks (short-circuits immediately on failure).
 * - Tier 1 ($0 local Ollama/MLX or `nebius-nemotron-nano`): fast structured subjective triage.
 * - Tier 2 (`nebius-nemotron-super` / `Super-VL`): escalates only when Tier 1 returns low confidence/abstain
 *   or visual layout ambiguity exists (runs both-orders pairwise critique).
 *
 * Persists cumulative spend/token telemetry in SQLite `model_usage`, strictly enforces
 * `PALATE_MAX_SPEND_USD` (default $0 for remote hosts), and degrades cleanly to Tier 0 offline.
 */
export async function runSmartTasteReview(
  request: SmartTasteReviewRequest,
  workspace: PalateWorkspaceData,
  options: SmartTasteReviewOptions = {}
): Promise<SmartTasteReviewReport> {
  // Tier 0: deterministic $0 verification
  const tier0 = await verifyTarget(request.verify, workspace);
  if (!tier0.passed) {
    return {
      passed: false,
      tierReached: 0,
      shortCircuitedAt: "tier0",
      degradedToTier0: false,
      tier0,
      tier1Triage: null,
      tier2Verdict: null,
      summary: `Short-circuited at Tier 0 ($0): ${tier0.summary}`,
      totalUsage: emptyUsage()
    };
  }

  const maxSpendUsd = resolveSpendCap(options.maxSpendUsd);
  const confidenceThreshold = options.confidenceThreshold ?? 0.78;
  const apiKey = options.apiKey ?? process.env.PALATE_NEBIUS_API_KEY ?? process.env.PALATE_MODEL_API_KEY;
  const storeDir = workspace.storeDir;

  const canAffordRemote = (): { allowed: boolean; remaining: number } => {
    if (maxSpendUsd <= 0) return { allowed: false, remaining: 0 };
    const spent = readCumulativeRemoteSpend(storeDir);
    const remaining = maxSpendUsd - spent;
    return { allowed: remaining > 0.00001, remaining: Math.max(0, remaining) };
  };

  // Resolve Tier 1 worker: local Ollama/MLX first ($0), else nebius-nemotron-nano within budget
  let tier1Worker: ModelWorker | null = null;
  if (options.tier1Worker !== undefined) {
    if (options.tier1Worker) {
      if (options.tier1Worker.isLocal || canAffordRemote().allowed) {
        tier1Worker = options.tier1Worker;
      }
    }
  } else {
    if (!options.skipLocalProbe) {
      tier1Worker = await detectLocalOpenModelWorker({ timeoutMs: options.localProbeTimeoutMs });
    }
    if (!tier1Worker && apiKey) {
      const budget = canAffordRemote();
      if (budget.allowed) {
        tier1Worker = createPresetModelWorker("nebius-nemotron-nano", {
          apiKey,
          maxSpendUsd: budget.remaining
        });
      }
    }
  }

  if (!tier1Worker) {
    return {
      passed: true,
      tierReached: 0,
      shortCircuitedAt: null,
      degradedToTier0: true,
      degradeReason: "No local open model running and remote spend budget is $0 or reached.",
      tier0,
      tier1Triage: null,
      tier2Verdict: null,
      summary: `Tier 0 passed (${tier0.summary}); stayed offline at $0 (budget ceiling $${maxSpendUsd.toFixed(2)}).`,
      totalUsage: {
        ...emptyUsage(),
        fallbackUsed: true,
        fallbackReason: "Degraded cleanly to Tier 0 offline."
      }
    };
  }

  const candidateSummary =
    request.candidateDescription ??
    [
      tier0.summary,
      tier0.observation
        ? `Medium ${tier0.observation.medium ?? "web_dom"}, surface ${tier0.observation.context.surface}.`
        : ""
    ]
      .filter(Boolean)
      .join(" ");

  let totalUsage = emptyUsage();
  let tier1Triage: Tier1TriageResult;

  try {
    const t1Completion = await tier1Worker.completeJson<{
      verdict?: string;
      confidence?: number;
      visualAmbiguity?: boolean;
      rationale?: string;
    }>({
      system:
        'You perform fast design taste triage. Reply strict JSON only with no em dashes: {"verdict":"keep"|"revise"|"abstain","confidence":0.0-1.0,"visualAmbiguity":true|false,"rationale":"one concise sentence"}.',
      user: `Brief:\n${request.briefSummary}\n\nCandidate:\n${candidateSummary}`,
      maxTokens: 160
    });

    persistModelUsage(storeDir, "tier1", "triage", tier1Worker, t1Completion.usage);
    totalUsage = sumUsage(totalUsage, t1Completion.usage);

    const rawVerdict = String(t1Completion.json.verdict ?? "abstain").toLowerCase();
    const verdict: Tier1TriageResult["verdict"] =
      rawVerdict === "keep" || rawVerdict === "revise" ? rawVerdict : "abstain";
    const confidence = Math.max(0, Math.min(1, Number(t1Completion.json.confidence ?? 0.5)));
    const visualAmbiguity = Boolean(t1Completion.json.visualAmbiguity || request.visualAmbiguity);
    const rationale = String(t1Completion.json.rationale ?? "Tier 1 triage completed.").replace(/\u2014/g, ", ");

    tier1Triage = {
      verdict,
      confidence,
      visualAmbiguity,
      rationale,
      workerName: tier1Worker.name,
      usage: t1Completion.usage
    };
  } catch (err) {
    if (err instanceof SpendCapExceededError) {
      return {
        passed: true,
        tierReached: 0,
        shortCircuitedAt: null,
        degradedToTier0: true,
        degradeReason: err.message,
        tier0,
        tier1Triage: null,
        tier2Verdict: null,
        summary: `Tier 0 passed; remote budget reached before Tier 1 (${err.message}).`,
        totalUsage: { ...totalUsage, fallbackUsed: true, fallbackReason: err.message }
      };
    }
    throw err;
  }

  const shouldEscalate =
    tier1Triage.verdict === "abstain" ||
    tier1Triage.confidence < confidenceThreshold ||
    tier1Triage.visualAmbiguity;

  if (!shouldEscalate) {
    const passed = tier1Triage.verdict === "keep";
    return {
      passed,
      tierReached: 1,
      shortCircuitedAt: null,
      degradedToTier0: false,
      tier0,
      tier1Triage,
      tier2Verdict: null,
      summary: `Tier 1 (${tier1Worker.name}) ${tier1Triage.verdict} (confidence ${tier1Triage.confidence.toFixed(2)}): ${tier1Triage.rationale}`,
      totalUsage
    };
  }

  // Tier 2 escalation: nebius-nemotron-super / Super-VL (only when budget permits or local worker supplied)
  const useVisionModel = Boolean(request.imageBase64);
  let tier2Worker: ModelWorker | null = null;

  if (options.tier2Worker !== undefined) {
    if (options.tier2Worker) {
      if (options.tier2Worker.isLocal || canAffordRemote().allowed) {
        tier2Worker = options.tier2Worker;
      }
    }
  } else if (apiKey) {
    const budget = canAffordRemote();
    if (budget.allowed) {
      tier2Worker = createPresetModelWorker("nebius-nemotron-super", {
        apiKey,
        useVisionModel,
        maxSpendUsd: budget.remaining
      });
    }
  }

  if (!tier2Worker) {
    const passed = tier1Triage.verdict !== "revise";
    return {
      passed,
      tierReached: 1,
      shortCircuitedAt: null,
      degradedToTier0: false,
      degradeReason: "Tier 2 escalation skipped because remote spend budget is $0 or reached.",
      tier0,
      tier1Triage,
      tier2Verdict: null,
      summary: `Tier 1 requested escalation (${tier1Triage.rationale}); Tier 2 skipped within spend cap.`,
      totalUsage: {
        ...totalUsage,
        fallbackUsed: true,
        fallbackReason: "Tier 2 spend cap reached."
      }
    };
  }

  try {
    const pairwiseReq = request.pairwiseCandidates
      ? {
          briefSummary: request.briefSummary,
          candidateA: request.pairwiseCandidates.candidateA,
          candidateB: request.pairwiseCandidates.candidateB
        }
      : {
          briefSummary: request.briefSummary,
          candidateA: {
            id: "candidate",
            description: candidateSummary,
            imageBase64: request.imageBase64
          },
          candidateB: {
            id: "baseline",
            description:
              request.baselineDescription ??
              "Generic unguided interface with default spacing, mixed control heights, and uncalibrated contrast."
          }
        };

    const tier2Verdict = await evaluateSubjectivePairwise(tier2Worker, pairwiseReq);
    persistModelUsage(
      storeDir,
      "tier2",
      useVisionModel ? "vlm_pairwise_critique" : "pairwise_critique",
      tier2Worker,
      tier2Verdict.totalUsage
    );
    totalUsage = sumUsage(totalUsage, tier2Verdict.totalUsage);

    const passed = tier2Verdict.winner !== "B";
    return {
      passed,
      tierReached: 2,
      shortCircuitedAt: null,
      degradedToTier0: false,
      tier0,
      tier1Triage,
      tier2Verdict,
      summary: passed
        ? `Escalated to Tier 2 (${tier2Worker.name}) and passed (${tier2Verdict.winner === "abstain" ? "abstained" : `selected ${tier2Verdict.winnerId}`}: ${tier2Verdict.rationale})`
        : `Escalated to Tier 2 (${tier2Worker.name}) and preferred ${tier2Verdict.winnerId}: ${tier2Verdict.rationale}`,
      totalUsage
    };
  } catch (err) {
    if (err instanceof SpendCapExceededError) {
      return {
        passed: tier1Triage.verdict !== "revise",
        tierReached: 1,
        shortCircuitedAt: null,
        degradedToTier0: false,
        degradeReason: err.message,
        tier0,
        tier1Triage,
        tier2Verdict: null,
        summary: `Tier 2 blocked by spend cap (${err.message}); retained Tier 1 result.`,
        totalUsage: { ...totalUsage, fallbackUsed: true, fallbackReason: err.message }
      };
    }
    throw err;
  }
}
