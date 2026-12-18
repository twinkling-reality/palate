import { redactText } from "@palate/dissect";

export interface ModelUsage {
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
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
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly apiKey?: string;
  private readonly maxSpendUsd: number;
  private readonly costPer1kTokensUsd: number;
  private readonly timeoutMs: number;
  private cumulativeSpendUsd = 0;

  constructor(options: OpenAICompatWorkerOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.model = options.model;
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
    const safeSystem = redactText(input.system);
    const safeUser = redactText(input.user);

    const estInputTokens = Math.ceil((safeSystem.length + safeUser.length) / 4);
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

      return {
        json: extractJsonObject(content) as T,
        usage: {
          promptTokens,
          completionTokens,
          estimatedCostUsd: actualCost
        }
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Resolves an optional worker from environment variables without ever requiring
 * external models for Palate's deterministic local core.
 */
export function resolveConfiguredModelWorker(): ModelWorker | null {
  const baseUrl = process.env.PALATE_MODEL_BASE_URL;
  const model = process.env.PALATE_MODEL_NAME;
  if (!baseUrl || !model) return null;
  return new OpenAICompatModelWorker({
    baseUrl,
    model,
    apiKey: process.env.PALATE_MODEL_API_KEY
  });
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
    estimatedCostUsd: forward.usage.estimatedCostUsd + reverse.usage.estimatedCostUsd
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
