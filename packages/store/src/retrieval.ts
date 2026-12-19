import { resolveTrajectoryMedium, type MediumKind, type PreferenceTrajectory } from "@palate/ir";

export interface TrajectoryRetrievalQuery {
  query?: string;
  productType?: string;
  platform?: string;
  surface?: string;
  formFactor?: string;
  medium?: MediumKind;
  ontologyTags?: readonly string[];
  topK?: number;
}

export interface RetrievedTrajectory {
  trajectory: PreferenceTrajectory;
  score: number;
  matchedSignals: string[];
}

const TOKEN_RE = /[a-z0-9]{3,}/g;
const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "over",
  "each",
  "one",
  "not",
  "but",
  "can",
  "its",
  "are",
  "was",
  "were",
  "only",
  "build",
  "make",
  "page",
  "screen"
]);

function tokenize(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.toLowerCase().match(TOKEN_RE) ?? []) {
    if (!STOP_WORDS.has(m)) out.add(m);
  }
  return out;
}

/**
 * Retrieves the top-K concrete active (beforeRejected -> afterKept) preference
 * trajectories relevant to a build context without flattening or averaging taste.
 */
export function retrieveRelevantTrajectories(
  trajectories: readonly PreferenceTrajectory[],
  query: TrajectoryRetrievalQuery
): RetrievedTrajectory[] {
  const active = trajectories.filter((t) => t.standing === "active");
  const queryTokens = query.query ? tokenize(query.query) : new Set<string>();
  const queryTags = new Set(query.ontologyTags ?? []);

  const scored: RetrievedTrajectory[] = active.map((traj) => {
    let score = 0;
    const matchedSignals: string[] = [];
    const trajMedium = resolveTrajectoryMedium(traj);

    if (query.medium && trajMedium === query.medium) {
      score += 3.0;
      matchedSignals.push(`medium:${trajMedium}`);
    }
    if (query.platform && traj.context.platform.toLowerCase() === query.platform.toLowerCase()) {
      score += 2.5;
      matchedSignals.push(`platform:${traj.context.platform}`);
    }
    if (query.surface && traj.context.surface.toLowerCase() === query.surface.toLowerCase()) {
      score += 3.5;
      matchedSignals.push(`surface:${traj.context.surface}`);
    }
    if (
      query.productType &&
      traj.context.productType.toLowerCase() === query.productType.toLowerCase()
    ) {
      score += 1.5;
      matchedSignals.push(`product:${traj.context.productType}`);
    }
    if (
      query.formFactor &&
      traj.context.formFactor.toLowerCase() === query.formFactor.toLowerCase()
    ) {
      score += 1.0;
      matchedSignals.push(`formFactor:${traj.context.formFactor}`);
    }

    for (const tag of traj.ontologyTags) {
      if (queryTags.has(tag)) {
        score += 2.0;
        matchedSignals.push(`ontology:${tag}`);
      }
    }

    if (queryTokens.size > 0) {
      const trajText = [
        traj.context.surface,
        traj.context.productType,
        traj.beforeSummary,
        traj.afterSummary,
        traj.ownerWords,
        ...traj.ontologyTags,
        ...traj.craftConceptIds
      ].join(" ");
      const trajTokens = tokenize(trajText);
      let overlap = 0;
      for (const tok of queryTokens) {
        if (trajTokens.has(tok)) overlap++;
      }
      if (overlap > 0) {
        score += overlap * 1.2;
        matchedSignals.push(`lexical:${overlap}`);
      }
    }

    // Weight by owner confidence and active acceptance-gated check presence
    score += traj.source.confidence * 0.5;
    const activeChecks = traj.synthesizedChecks.filter(
      (c) => c.gateState === "active" || c.gateState === "narrowed"
    ).length;
    if (activeChecks > 0) {
      score += 0.75;
      matchedSignals.push(`checks:${activeChecks}`);
    }

    return {
      trajectory: traj,
      score: Number(score.toFixed(3)),
      matchedSignals
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.trajectory.recordedAt.localeCompare(a.trajectory.recordedAt);
  });

  const limit = query.topK ?? 5;
  return scored.slice(0, limit);
}

export interface DpoPreferencePair {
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
    ontologyTags: string[];
    craftConceptIds: string[];
  };
}

/**
 * Exports active preference trajectories into standard JSONL DPO format
 * (prompt, chosen, rejected, metadata) for future local model distillation or LoRA tuning.
 */
export function exportDpoPairsJsonl(trajectories: readonly PreferenceTrajectory[]): string {
  const lines: string[] = [];
  for (const traj of trajectories) {
    if (traj.standing !== "active") continue;
    const medium = resolveTrajectoryMedium(traj);
    const pair: DpoPreferencePair = {
      prompt: [
        `Design task context: medium=${medium}, product=${traj.context.productType}, platform=${traj.context.platform}, surface=${traj.context.surface}, formFactor=${traj.context.formFactor}, occasion=${traj.context.occasion}.`,
        `Owner intent: ${traj.ownerWords}`
      ].join(" "),
      chosen: traj.afterSummary,
      rejected: traj.beforeSummary,
      metadata: {
        trajectoryId: traj.id,
        recordedAt: traj.recordedAt,
        medium,
        platform: traj.context.platform,
        surface: traj.context.surface,
        productType: traj.context.productType,
        ontologyTags: [...traj.ontologyTags],
        craftConceptIds: [...traj.craftConceptIds]
      }
    };
    lines.push(JSON.stringify(pair));
  }
  return lines.join("\n") + (lines.length > 0 ? "\n" : "");
}
