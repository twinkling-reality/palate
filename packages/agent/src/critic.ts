import { redactText } from "@palate/dissect";
import { verifyTarget, type VerificationReport, type VerifyRequest } from "./verify.js";
import type { PalateWorkspaceData } from "./workspace.js";

export type ModelProviderPresetId =
  | "nebius-nemotron-nano"
  | "nebius-nemotron-super"
  | "nebius-nemotron-ultra"
  | "local-ollama"
  | "local-mlx";

export interface ModelProviderPreset {
  id: ModelProviderPresetId;
  provider: "nebius" | "ollama" | "mlx";
  baseUrl: string;
  model: string;
  visionModel: string;
  isLocal: boolean;
  estimatedCostPer1kTokensUsd: number;
  description: string;
}

export const NEBIUS_TOKEN_FACTORY_BASE_URL = "https://api.tokenfactory.nebius.com/v1";

export const MODEL_PROVIDER_PRESETS: Readonly<Record<ModelProviderPresetId, ModelProviderPreset>> =
  Object.freeze({
    "nebius-nemotron-nano": {
      id: "nebius-nemotron-nano",
      provider: "nebius",
      baseUrl: NEBIUS_TOKEN_FACTORY_BASE_URL,
      model: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B",
      visionModel: "nvidia/Nemotron-3.5-Super-VL",
      isLocal: false,
      estimatedCostPer1kTokensUsd: 0.00015,
      description: "Nebius Token Factory Nemotron Nano MoE for fast triage and labeling."
    },
    "nebius-nemotron-super": {
      id: "nebius-nemotron-super",
      provider: "nebius",
      baseUrl: NEBIUS_TOKEN_FACTORY_BASE_URL,
      model: "nvidia/nemotron-3-super-120b-a12b",
      visionModel: "nvidia/Nemotron-3.5-Super-VL",
      isLocal: false,
      estimatedCostPer1kTokensUsd: 0.0006,
      description: "Nebius Token Factory Nemotron Super MoE for critique and VLM dissection."
    },
    "nebius-nemotron-ultra": {
      id: "nebius-nemotron-ultra",
      provider: "nebius",
      baseUrl: NEBIUS_TOKEN_FACTORY_BASE_URL,
      model: "nvidia/Nemotron-3-Ultra-550b-a55b",
      visionModel: "nvidia/Nemotron-3.5-Super-VL",
      isLocal: false,
      estimatedCostPer1kTokensUsd: 0.002,
      description: "Nebius Token Factory Nemotron Ultra MoE for frontier teacher distillation."
    },
    "local-ollama": {
      id: "local-ollama",
      provider: "ollama",
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "nemotron-mini",
      visionModel: "llama3.2-vision",
      isLocal: true,
      estimatedCostPer1kTokensUsd: 0,
      description: "Local loopback Ollama OpenAI-compatible runtime at $0 spend."
    },
    "local-mlx": {
      id: "local-mlx",
      provider: "mlx",
      baseUrl: "http://127.0.0.1:8080/v1",
      model: "mlx-community/NVIDIA-Nemotron-3-Nano-30B-A3B-4bit",
      visionModel: "mlx-community/NVIDIA-Nemotron-3-Nano-30B-A3B-4bit",
      isLocal: true,
      estimatedCostPer1kTokensUsd: 0,
      description: "Local Apple Silicon MLX OpenAI-compatible server at $0 spend."
    }
  });

export interface ModelUsage {
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
  latencyMs?: number;
  fallbackUsed?: boolean;
  fallbackReason?: string;
  model?: string;
  preset?: ModelProviderPresetId;
}

export interface JsonCompletionInput {
  system: string;
  user: string;
  imageBase64?: string;
  maxTokens?: number;
}

export interface JsonCompletionResult<T = Record<string, unknown>> {
  json: T;
  usage: ModelUsage;
}

export interface ModelWorker {
  readonly name: string;
  readonly isLocal: boolean;
  readonly preset?: ModelProviderPresetId;
  readonly model?: string;
  completeJson<T = Record<string, unknown>>(
    input: JsonCompletionInput
  ): Promise<JsonCompletionResult<T>>;
}

export class SpendCapExceededError extends Error {
  constructor(
    public readonly spentUsd: number,
    public readonly projectedUsd: number,
    public readonly capUsd: number
  ) {
    super(
      `Model worker spend cap exceeded: projected $${projectedUsd.toFixed(5)} exceeds cap $${capUsd.toFixed(5)} (spent $${spentUsd.toFixed(5)}).`
    );
    this.name = "SpendCapExceededError";
  }
}

export interface OpenAICompatWorkerOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  maxSpendUsd?: number;
  estimatedCostPer1kTokensUsd?: number;
  timeoutMs?: number;
  preset?: ModelProviderPresetId;
}

function isLoopbackHost(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    return (
      u.hostname === "127.0.0.1" ||
      u.hostname === "localhost" ||
      u.hostname === "::1" ||
      u.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error(`Model response did not contain valid JSON: ${trimmed.slice(0, 140)}`);
  }
}

/**
 * Pluggable OpenAI-compatible worker seam supporting local open-model servers
 * (Ollama, vLLM, MLX) and opt-in cloud endpoints (e.g. Nebius Token Factory /
 * NVIDIA Nemotron) with mandatory local-path redaction and explicit spend caps.
 */
export class OpenAICompatModelWorker implements ModelWorker {
  readonly name: string;
  readonly isLocal: boolean;
  readonly preset?: ModelProviderPresetId;
  readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly maxSpendUsd: number;
  private readonly costPer1kTokensUsd: number;
  private readonly timeoutMs: number;
  private cumulativeSpendUsd = 0;

  constructor(options: OpenAICompatWorkerOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.model = options.model;
    this.preset = options.preset;
    this.apiKey = options.apiKey;
    this.isLocal = isLoopbackHost(this.baseUrl);
    this.name = `${this.isLocal ? "local" : "remote"}:${this.model}`;
    const envCap = Number(process.env.PALATE_MAX_SPEND_USD ?? "0");
    this.maxSpendUsd = options.maxSpendUsd ?? (this.isLocal ? Infinity : Number.isFinite(envCap) ? envCap : 0);
    this.costPer1kTokensUsd = options.estimatedCostPer1kTokensUsd ?? (this.isLocal ? 0 : 0.002);
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  get spentUsd(): number {
    return this.cumulativeSpendUsd;
  }

  async completeJson<T = Record<string, unknown>>(
    input: JsonCompletionInput
  ): Promise<JsonCompletionResult<T>> {
    const startedAt = performance.now();
    const safeSystem = redactText(input.system);
    const safeUser = redactText(input.user);

    const estInputTokens = Math.ceil((safeSystem.length + safeUser.length) / 4) + (input.imageBase64 ? 512 : 0);
    const estOutputTokens = input.maxTokens ?? 256;
    const estCost = ((estInputTokens + estOutputTokens) / 1000) * this.costPer1kTokensUsd;

    if (!this.isLocal && this.cumulativeSpendUsd + estCost > this.maxSpendUsd) {
      throw new SpendCapExceededError(
        this.cumulativeSpendUsd,
        this.cumulativeSpendUsd + estCost,
        this.maxSpendUsd
      );
    }

    const pngDataPrefix = ["data", "image/png;base64"].join(":");
    const userContent = input.imageBase64
      ? [
          { type: "text", text: safeUser },
          { type: "image_url", image_url: { url: `${pngDataPrefix},${input.imageBase64}` } }
        ]
      : safeUser;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;

      const res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model: this.model,
          temperature: 0,
          max_tokens: input.maxTokens ?? 300,
          messages: [
            { role: "system", content: safeSystem },
            { role: "user", content: userContent }
          ]
        })
      });

      if (!res.ok) {
        throw new Error(`Model worker HTTP ${res.status}: ${await res.text()}`);
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const content = data.choices?.[0]?.message?.content ?? "";
      const promptTokens = data.usage?.prompt_tokens ?? estInputTokens;
      const completionTokens = data.usage?.completion_tokens ?? estOutputTokens;
      const actualCost = ((promptTokens + completionTokens) / 1000) * this.costPer1kTokensUsd;
      this.cumulativeSpendUsd += actualCost;
      const latencyMs = Math.round(performance.now() - startedAt);

      return {
        json: extractJsonObject(content) as T,
        usage: {
          promptTokens,
          completionTokens,
          estimatedCostUsd: actualCost,
          latencyMs,
          fallbackUsed: false,
          model: this.model,
          preset: this.preset
        }
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

export interface PresetWorkerOverrides {
  baseUrl?: string;
  model?: string;
  useVisionModel?: boolean;
  apiKey?: string;
  maxSpendUsd?: number;
  timeoutMs?: number;
}

export function isModelProviderPresetId(raw: string): raw is ModelProviderPresetId {
  return Object.prototype.hasOwnProperty.call(MODEL_PROVIDER_PRESETS, raw);
}

/**
 * Instantiates a typed provider preset worker (Nebius Token Factory Nemotron Nano/Super/Ultra,
 * local Ollama, or local MLX). Remote presets enforce PALATE_MAX_SPEND_USD (default $0).
 */
export function createPresetModelWorker(
  presetId: ModelProviderPresetId,
  overrides: PresetWorkerOverrides = {}
): OpenAICompatModelWorker {
  const preset = MODEL_PROVIDER_PRESETS[presetId];
  const envApiKey =
    preset.provider === "nebius"
      ? process.env.PALATE_NEBIUS_API_KEY ?? process.env.PALATE_MODEL_API_KEY
      : process.env.PALATE_MODEL_API_KEY;

  return new OpenAICompatModelWorker({
    baseUrl: overrides.baseUrl ?? process.env.PALATE_MODEL_BASE_URL ?? preset.baseUrl,
    model:
      overrides.model ??
      process.env.PALATE_MODEL_NAME ??
      (overrides.useVisionModel ? preset.visionModel : preset.model),
    apiKey: overrides.apiKey ?? envApiKey,
    maxSpendUsd: overrides.maxSpendUsd,
    estimatedCostPer1kTokensUsd: preset.estimatedCostPer1kTokensUsd,
    timeoutMs: overrides.timeoutMs,
    preset: presetId
  });
}

/**
 * Resolves an optional worker from environment variables or a preset ID without ever requiring
 * external models for Palate's deterministic local core.
 */
export function resolveConfiguredModelWorker(options?: {
  preset?: ModelProviderPresetId;
  useVisionModel?: boolean;
}): ModelWorker | null {
  const envPreset = options?.preset ?? process.env.PALATE_MODEL_PRESET;
  if (envPreset && isModelProviderPresetId(envPreset)) {
    return createPresetModelWorker(envPreset, { useVisionModel: options?.useVisionModel });
  }

  const baseUrl = process.env.PALATE_MODEL_BASE_URL;
  const model = process.env.PALATE_MODEL_NAME;
  if (baseUrl && model) {
    return new OpenAICompatModelWorker({
      baseUrl,
      model,
      apiKey: process.env.PALATE_NEBIUS_API_KEY ?? process.env.PALATE_MODEL_API_KEY
    });
  }

  if (process.env.PALATE_NEBIUS_API_KEY) {
    return createPresetModelWorker("nebius-nemotron-super", {
      useVisionModel: options?.useVisionModel
    });
  }

  return null;
}

export interface SubjectiveCandidate {
  id: string;
  description: string;
  imageBase64?: string;
}

export interface SubjectivePairwiseRequest {
  briefSummary: string;
  candidateA: SubjectiveCandidate;
  candidateB: SubjectiveCandidate;
}

export interface SubjectivePairwiseVerdict {
  winner: "A" | "B" | "abstain";
  winnerId: string | null;
  consistent: boolean;
  forwardChoice: "A" | "B" | "invalid";
  reverseChoice: "A" | "B" | "invalid";
  rationale: string;
  totalUsage: ModelUsage;
}

function normalizeChoice(raw: unknown): "FIRST" | "SECOND" | "INVALID" {
  const s = String(raw ?? "").trim().toUpperCase();
  if (s === "FIRST" || s === "1" || s === "A") return "FIRST";
  if (s === "SECOND" || s === "2" || s === "B") return "SECOND";
  return "INVALID";
}

/**
 * Evaluates subjective visual and voice craft in BOTH presentation orders (A-then-B and
 * B-then-A). Abstains honestly whenever the reversed order disagrees, preventing position bias.
 */
export async function evaluateSubjectivePairwise(
  worker: ModelWorker,
  req: SubjectivePairwiseRequest
): Promise<SubjectivePairwiseVerdict> {
  const system =
    'You are a strict design critic. Compare FIRST and SECOND against the brief. Reply with strict JSON only: {"choice":"FIRST"|"SECOND","rationale":"one plain sentence without em dashes"}.';

  const forward = await worker.completeJson<{ choice?: string; rationale?: string }>({
    system,
    user: [
      `Brief:\n${req.briefSummary}`,
      `FIRST (${req.candidateA.id}):\n${req.candidateA.description}`,
      `SECOND (${req.candidateB.id}):\n${req.candidateB.description}`
    ].join("\n\n")
  });

  const reverse = await worker.completeJson<{ choice?: string; rationale?: string }>({
    system,
    user: [
      `Brief:\n${req.briefSummary}`,
      `FIRST (${req.candidateB.id}):\n${req.candidateB.description}`,
      `SECOND (${req.candidateA.id}):\n${req.candidateA.description}`
    ].join("\n\n")
  });

  const fNorm = normalizeChoice(forward.json.choice);
  const rNorm = normalizeChoice(reverse.json.choice);

  const forwardChoice: "A" | "B" | "invalid" =
    fNorm === "FIRST" ? "A" : fNorm === "SECOND" ? "B" : "invalid";
  const reverseChoice: "A" | "B" | "invalid" =
    rNorm === "FIRST" ? "B" : rNorm === "SECOND" ? "A" : "invalid";

  const consistent = forwardChoice !== "invalid" && forwardChoice === reverseChoice;
  const winner: "A" | "B" | "abstain" = consistent ? forwardChoice : "abstain";
  const winnerId =
    winner === "A" ? req.candidateA.id : winner === "B" ? req.candidateB.id : null;

  const totalUsage: ModelUsage = {
    promptTokens: forward.usage.promptTokens + reverse.usage.promptTokens,
    completionTokens: forward.usage.completionTokens + reverse.usage.completionTokens,
    estimatedCostUsd: forward.usage.estimatedCostUsd + reverse.usage.estimatedCostUsd,
    latencyMs: (forward.usage.latencyMs ?? 0) + (reverse.usage.latencyMs ?? 0),
    fallbackUsed: false,
    model: worker.model ?? worker.name,
    preset: worker.preset
  };

  const rationale = consistent
    ? String(forward.json.rationale ?? "Consistent preference across both orders.").replace(/\u2014/g, ", ")
    : `Abstained due to order disagreement (forward=${forwardChoice}, reverse=${reverseChoice}).`;

  return {
    winner,
    winnerId,
    consistent,
    forwardChoice,
    reverseChoice,
    rationale,
    totalUsage
  };
}

export interface PreReviewGateRequest {
  verify: VerifyRequest;
  briefSummary: string;
  candidateDescription?: string;
  baselineDescription?: string;
  pairwiseCandidates?: {
    candidateA: SubjectiveCandidate;
    candidateB: SubjectiveCandidate;
  };
}

export interface PreReviewGateReport {
  passed: boolean;
  shortCircuitedAt: "stage1" | null;
  stage2Skipped: boolean;
  stage1: VerificationReport;
  stage2Verdict: SubjectivePairwiseVerdict | null;
  summary: string;
  totalUsage: ModelUsage;
}

/**
 * Two-stage pre-review gate:
 * - Stage 1 runs deterministic Tier 1/2 live Chrome checks at $0.
 *   If Stage 1 fails, short-circuits immediately without invoking any external model.
 * - Stage 2 (optional, only if Stage 1 passes and a ModelWorker is provided or configured)
 *   runs both-orders subjective critique and abstains honestly on order disagreement.
 */
export async function runPreReviewGate(
  request: PreReviewGateRequest,
  workspace: PalateWorkspaceData,
  worker?: ModelWorker | null
): Promise<PreReviewGateReport> {
  const stage1 = await verifyTarget(request.verify, workspace);

  if (!stage1.passed) {
    return {
      passed: false,
      shortCircuitedAt: "stage1",
      stage2Skipped: true,
      stage1,
      stage2Verdict: null,
      summary: `Short-circuited at Stage 1 ($0): ${stage1.summary}`,
      totalUsage: {
        promptTokens: 0,
        completionTokens: 0,
        estimatedCostUsd: 0,
        latencyMs: 0,
        fallbackUsed: false
      }
    };
  }

  const activeWorker = worker === undefined ? resolveConfiguredModelWorker() : worker;
  if (!activeWorker) {
    return {
      passed: true,
      shortCircuitedAt: null,
      stage2Skipped: true,
      stage1,
      stage2Verdict: null,
      summary: `Stage 1 passed (${stage1.summary}); Stage 2 skipped (no model worker configured).`,
      totalUsage: {
        promptTokens: 0,
        completionTokens: 0,
        estimatedCostUsd: 0,
        latencyMs: 0,
        fallbackUsed: true,
        fallbackReason: "No subjective model worker configured."
      }
    };
  }

  const candidateSummary =
    request.candidateDescription ??
    [
      stage1.summary,
      stage1.observation
        ? `Viewport ${stage1.observation.viewport.widthPx}x${stage1.observation.viewport.heightPx}, bg ${stage1.observation.pageBackgroundHex}, ${stage1.observation.boxes.length} measured boxes.`
        : ""
    ]
      .filter(Boolean)
      .join(" ");

  const pairwiseReq: SubjectivePairwiseRequest = request.pairwiseCandidates
    ? {
        briefSummary: request.briefSummary,
        candidateA: request.pairwiseCandidates.candidateA,
        candidateB: request.pairwiseCandidates.candidateB
      }
    : {
        briefSummary: request.briefSummary,
        candidateA: { id: "candidate", description: candidateSummary },
        candidateB: {
          id: "baseline",
          description:
            request.baselineDescription ??
            "Generic unguided interface with default spacing, mixed control sizes, and uncalibrated contrast."
        }
      };

  const verdict = await evaluateSubjectivePairwise(activeWorker, pairwiseReq);
  const stage2Passed = verdict.winner !== "B";

  return {
    passed: stage2Passed,
    shortCircuitedAt: null,
    stage2Skipped: false,
    stage1,
    stage2Verdict: verdict,
    summary: stage2Passed
      ? `Passed Stage 1 and Stage 2 (${verdict.winner === "abstain" ? "abstained" : `selected ${verdict.winnerId}`}: ${verdict.rationale})`
      : `Passed Stage 1 but Stage 2 preferred ${verdict.winnerId}: ${verdict.rationale}`,
    totalUsage: verdict.totalUsage
  };
}
