import { resolveTrajectoryMedium, type MediumKind, type PreferenceTrajectory } from "@palate/ir";
import {
  retrieveBrief,
  type RetrievedTrajectory,
  type TrajectoryRetrievalQuery
} from "./store.js";

export type { RetrievedTrajectory, TrajectoryRetrievalQuery };

/**
 * Retrieves the top-K concrete active (beforeRejected -> afterKept) preference
 * trajectories relevant to a build context using Palate's deterministic hybrid ranker.
 */
export function retrieveRelevantTrajectories(
  trajectories: readonly PreferenceTrajectory[],
  query: TrajectoryRetrievalQuery
): RetrievedTrajectory[] {
  return retrieveBrief(trajectories, query);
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
