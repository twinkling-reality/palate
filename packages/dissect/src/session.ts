import { createHash } from "node:crypto";
import { parsePreferenceTrajectory, type PreferenceTrajectory } from "@palate/ir";
import type { CorrectionEvidenceInput } from "@palate/graph";
import { redactText } from "./sanitize.js";

export interface SessionTurnInput {
  id: string;
  timestamp: string;
  originKind: "human" | "agent" | "system" | "tool";
  text: string;
  touchedUiFiles?: string[];
  previousAgentSummary?: string;
  nextAgentSummary?: string;
}

export interface SessionExtractOptions {
  platform?: string;
  productType?: string;
  formFactor?: string;
  sessionRef?: string;
  minConfidence?: number;
  initialHumanTurnCount?: number;
}

export interface SessionExtractionResult {
  trajectories: PreferenceTrajectory[];
  corrections: CorrectionEvidenceInput[];
  scannedTurns: number;
  prefilterPassedTurns: number;
  humanTurnCount: number;
  matchedTurnIds: string[];
}

const DESIGN_CUE_RE =
  /\b(ui|ux|layout|align|aligned|padding|margin|spacing|radius|pill|squircle|shadow|blur|glass|border|divider|line|font|type|heading|eyebrow|button|control|modal|sheet|drawer|sidebar|panel|hover|focus|animation|transition|spring|color|colour|contrast|bright|white|dark|copy|text|label|dot|em dash|remove|instead of|replace|too big|too small|overlap|clipped)\b/i;

const CORRECTION_INTENT_RE =
  /\b(remove|delete|drop|stop|never|don't|dont|instead of|rather than|why is|why are|move|put|open.*beside|side panel|replace|fix|make it|should be|too much|not aligned|clean)\b/i;

const UI_FILE_RE = /\.(css|scss|tsx|jsx|html|vue|svelte|swift)$/i;

function inferTagsAndCraft(text: string): {
  ontologyTags: string[];
  craftConceptIds: string[];
  dimension: CorrectionEvidenceInput["dimension"];
  surface: string;
} {
  const lower = text.toLowerCase();
  const ontologyTags = new Set<string>();
  const craftConceptIds = new Set<string>();
  let dimension: CorrectionEvidenceInput["dimension"] = "layout";
  let surface = "primary";

  if (/side panel|docked|sheet|modal|beside|drawer|inspect/.test(lower)) {
    ontologyTags.add("information.disclosure");
    ontologyTags.add("behaviour.overlays");
    craftConceptIds.add("craft:opens-beside");
    surface = "inspector_drawer";
  }
  if (/tab|one surface|separate screen|document/.test(lower)) {
    ontologyTags.add("information.organisation");
    craftConceptIds.add("craft:one-primary-surface");
  }
  if (/same axis|corner|close.*remove|bottom row/.test(lower)) {
    ontologyTags.add("layout.grouping");
    craftConceptIds.add("craft:actions-on-one-axis");
  }
  if (/eyebrow|filler|em dash|exclamation|copy|label|text/.test(lower)) {
    ontologyTags.add("words.voice");
    craftConceptIds.add("craft:zero-filler-copy");
    dimension = "voice";
  }
  if (/shadow|blur|glass|divider|border|stripe|bright white|contrast|color|colour/.test(lower)) {
    ontologyTags.add("look.depth");
    ontologyTags.add("look.strokes");
    craftConceptIds.add("craft:space-over-dividers");
    dimension = "visual";
  }
  if (/hover/.test(lower)) {
    ontologyTags.add("behaviour.states");
    craftConceptIds.add("craft:faint-wash-hover");
    dimension = "components";
  }
  if (/motion|animation|transition|spring|ease/.test(lower)) {
    ontologyTags.add("motion.easing");
    craftConceptIds.add("craft:coupled-motion-kinematics");
    dimension = "motion";
  }

  if (ontologyTags.size === 0) {
    ontologyTags.add("layout.grouping");
  }

  return {
    ontologyTags: [...ontologyTags],
    craftConceptIds: [...craftConceptIds],
    dimension,
    surface
  };
}

/**
 * Silent session-transcript correction capture implementing the empirically measured
 * P6 prefilter + human-origin guard + >= 0.7 confidence gate.
 */
export function extractTrajectoriesFromSessionTranscript(
  turns: readonly SessionTurnInput[],
  options: SessionExtractOptions = {}
): SessionExtractionResult {
  const minConfidence = options.minConfidence ?? 0.7;
  const platform = options.platform ?? "web";
  const productType = options.productType ?? "web_app";
  const formFactor = options.formFactor ?? "laptop";

  const trajectories: PreferenceTrajectory[] = [];
  const corrections: CorrectionEvidenceInput[] = [];
  const matchedTurnIds: string[] = [];
  let humanTurnIndex = options.initialHumanTurnCount ?? 0;
  let prefilterPassedTurns = 0;

  for (const turn of turns) {
    if (turn.originKind !== "human") continue;
    humanTurnIndex++;
    // P6 prefilter rule: never classify the very first human opening prompt as a correction
    if (humanTurnIndex <= 1) continue;

    const cleanedText = redactText(turn.text.trim());
    const hasUiFiles = (turn.touchedUiFiles ?? []).some((f) => UI_FILE_RE.test(f));
    const hasDesignCue = DESIGN_CUE_RE.test(cleanedText);
    const hasCorrectionIntent = CORRECTION_INTENT_RE.test(cleanedText);

    // P6 prefilter: interface file context OR explicit design wording
    if (!hasUiFiles && !hasDesignCue) continue;
    prefilterPassedTurns++;

    // Deterministic confidence estimate calibrated to 0.7 gate
    let confidence = 0.45;
    if (hasDesignCue) confidence += 0.2;
    if (hasCorrectionIntent) confidence += 0.2;
    if (hasUiFiles) confidence += 0.1;
    if (turn.previousAgentSummary && turn.nextAgentSummary) confidence += 0.05;
    confidence = Number(Math.min(0.98, confidence).toFixed(2));

    if (confidence < minConfidence) continue;

    const inferred = inferTagsAndCraft(cleanedText);
    const idHash = createHash("sha256")
      .update(`${turn.id}|${turn.timestamp}|${cleanedText}`)
      .digest("hex")
      .slice(0, 10);
    const trajId = `traj:sess:${idHash}`;

    const beforeSummary = redactText(
      turn.previousAgentSummary ?? "Prior agent implementation rejected by owner turn."
    );
    const afterSummary = redactText(
      turn.nextAgentSummary ?? `Applied owner correction: ${cleanedText.slice(0, 140)}`
    );

    const traj = parsePreferenceTrajectory({
      schemaVersion: "palate.trajectory/v1",
      id: trajId,
      recordedAt: turn.timestamp,
      source: {
        kind: "session_capture",
        sessionRef: options.sessionRef,
        confidence
      },
      context: {
        productType,
        platform,
        surface: inferred.surface,
        formFactor,
        occasion: "correction"
      },
      beforeRejected: null,
      afterKept: null,
      beforeSummary,
      afterSummary,
      diff: null,
      ownerWords: cleanedText,
      scope: { level: "platform", platform, surface: inferred.surface },
      ontologyTags: inferred.ontologyTags,
      craftConceptIds: inferred.craftConceptIds,
      standing: "active",
      supersededBy: null,
      synthesizedChecks: []
    });

    trajectories.push(traj);
    matchedTurnIds.push(turn.id);
    corrections.push({
      id: `corr:${idHash}`,
      sourceId: options.sessionRef ?? "src:session",
      occurredAt: turn.timestamp,
      ontologyNodeId: inferred.ontologyTags[0] ?? "layout.grouping",
      dimension: inferred.dimension,
      before: beforeSummary,
      after: afterSummary,
      scope: platform
    });
  }

  return {
    trajectories,
    corrections,
    scannedTurns: turns.length,
    prefilterPassedTurns,
    humanTurnCount: humanTurnIndex,
    matchedTurnIds
  };
}
