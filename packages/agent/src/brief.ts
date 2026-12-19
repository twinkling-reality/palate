import {
  TASTE_AXIS_IDS,
  compareTasteRegimes,
  inferTargetRegimeFromQuery,
  parseTasteRegimeKey,
  type DesignIR,
  type MediumKind,
  type OriginLayer
} from "@palate/ir";
import type { AxiomSkillContradiction, OwnerTasteAxiom } from "@palate/graph";
import {
  TASTE_AXIS_DESCRIPTORS,
  computeAxisCertainty,
  scoreDesignIRAgainstPosterior,
  type SynthesizedAxisSummary
} from "@palate/solver";
import { retrieveRelevantTrajectories, type RetrievedTrajectory } from "@palate/store";
import type { PalateWorkspaceData, ScopedAcceptanceCheck } from "./workspace.js";

export interface BriefRequest {
  task: string;
  platform?: string;
  surface?: string;
  productType?: string;
  formFactor?: string;
  medium?: MediumKind;
  polarity?: "light" | "dark" | "adaptive";
  occasion?: string;
  densityBand?: string;
  includeCrossRegime?: boolean;
  ontologyTags?: readonly string[];
  preferredSourceId?: string;
  limitTrajectories?: number;
}

export interface OverriddenClaimNote {
  skillId: string;
  claimId: string;
  statement: string;
  contradictingSources: string[];
}

export interface CompiledDesignBrief {
  task: string;
  nearestReference: DesignIR | null;
  referenceRationale: string;
  retrievedTrajectories: RetrievedTrajectory[];
  synthesizedAxioms: OwnerTasteAxiom[];
  axiomContradictions: AxiomSkillContradiction[];
  activeChecks: ScopedAcceptanceCheck[];
  overriddenSkillClaims: OverriddenClaimNote[];
  posteriorProfile: SynthesizedAxisSummary[];
  coupledTokens: {
    polarity: string;
    groundHex: string;
    surfaceHex: string;
    inkHex: string;
    accentHex: string;
    hairlineHex: string;
    sansFamily: string;
    monoFamily: string;
    bodySizePx: number;
    gridUnitPx: number;
    controlDurationMs: number;
    elevationModel: string;
  } | null;
  markdown: string;
}

const TOKEN_RE = /[a-z0-9]{3,}/g;

function tokenize(input: string): Set<string> {
  return new Set(input.toLowerCase().match(TOKEN_RE) ?? []);
}

function selectNearestReference(
  request: BriefRequest,
  sources: readonly DesignIR[],
  tastePosterior: PalateWorkspaceData["tastePosterior"]
): { reference: DesignIR | null; rationale: string } {
  const active = sources.filter((s) => s.source.standing === "taste");
  if (active.length === 0) {
    return { reference: null, rationale: "No active reference sources found in workspace." };
  }

  if (request.preferredSourceId) {
    const exact = active.find(
      (s) => s.source.id === request.preferredSourceId || s.id === request.preferredSourceId
    );
    if (exact) {
      return { reference: exact, rationale: `Explicitly requested reference '${exact.name}'.` };
    }
  }

  const queryTokens = tokenize(
    [request.task, request.productType ?? "", request.surface ?? "", request.platform ?? ""].join(" ")
  );

  let best: DesignIR = active[0]!;
  let bestScore = -Infinity;
  let bestReasons: string[] = [];

  for (const ir of active) {
    let score = 0;
    const reasons: string[] = [];

    if (request.polarity && ir.visual.polarity === request.polarity) {
      score += 4;
      reasons.push(`polarity:${ir.visual.polarity}`);
    } else if (request.polarity && ir.visual.polarity !== request.polarity) {
      score -= 1;
    }

    if (
      request.platform &&
      ir.facets?.occasion.platform.toLowerCase() === request.platform.toLowerCase()
    ) {
      score += 2;
      reasons.push(`platform:${request.platform}`);
    }

    const corpus = tokenize(
      [
        ir.name,
        ir.layout.topology,
        ir.visual.surfaceTreatment.elevationModel,
        ir.voice.register,
        ir.source.notes ?? "",
        ...ir.exemplars.map((e) => `${e.name} ${e.archetype} ${e.qualitativeFeel}`)
      ].join(" ")
    );
    let overlap = 0;
    for (const tok of queryTokens) {
      if (corpus.has(tok)) overlap++;
    }
    if (overlap > 0) {
      score += overlap * 1.25;
      reasons.push(`lexical:${overlap}`);
    }

    if (tastePosterior && tastePosterior.totalComparisons > 0) {
      const affinity = scoreDesignIRAgainstPosterior(ir, tastePosterior);
      score += affinity * 3.0;
      reasons.push(`posterior:${affinity.toFixed(2)}`);
    }

    if (score > bestScore || (score === bestScore && ir.id < best.id)) {
      bestScore = score;
      best = ir;
      bestReasons = reasons;
    }
  }

  return {
    reference: best,
    rationale:
      bestReasons.length > 0
        ? `Nearest whole reference '${best.name}' matched on ${bestReasons.join(", ")}.`
        : `Selected coherent baseline reference '${best.name}' without averaging parts across systems.`
  };
}

function selectActiveChecks(
  request: BriefRequest,
  checks: readonly ScopedAcceptanceCheck[]
): ScopedAcceptanceCheck[] {
  const platform = (request.platform ?? "web").toLowerCase();
  const surface = request.surface?.toLowerCase();
  const medium = request.medium;

  return checks.filter((chk) => {
    if (chk.gateState !== "active" && chk.gateState !== "narrowed") return false;
    if (medium) {
      const chkMedium = chk.medium ?? "web_dom";
      if (chkMedium !== medium) return false;
    }
    const chkPlat = chk.scopePlatform.toLowerCase();
    if (chkPlat !== "all" && chkPlat !== platform) return false;
    if (chk.scopeLevel === "surface" && chk.scopeSurface && surface) {
      return chk.scopeSurface.toLowerCase() === surface;
    }
    return true;
  });
}

/**
 * Compiles the empirically winning Hybrid Brief:
 * 1) Nearest whole real reference IR (zero Frankenstein averaging across systems)
 * 2) Top-K concrete (beforeRejected -> afterKept) preference trajectories
 * 3) Active acceptance-gated executable checks scoped to target platform/surface
 * 4) Skill-vs-code contradiction precedence notes
 */
export function compileDesignBrief(
  request: BriefRequest,
  workspace: PalateWorkspaceData
): CompiledDesignBrief {
  const { reference, rationale } = selectNearestReference(
    request,
    workspace.sources,
    workspace.tastePosterior
  );
  const originLayers = new Map<string, OriginLayer>();
  for (const [id, prov] of workspace.trajectoryOrigins.entries()) {
    originLayers.set(id, prov.originLayer);
  }
  const retrievedTrajectories = retrieveRelevantTrajectories(workspace.trajectories, {
    query: request.task,
    platform: request.platform,
    surface: request.surface,
    productType: request.productType,
    formFactor: request.formFactor,
    medium: request.medium,
    polarity: request.polarity,
    occasion: request.occasion,
    densityBand: request.densityBand,
    includeCrossRegime: request.includeCrossRegime,
    ontologyTags: request.ontologyTags,
    originLayers,
    topK: request.limitTrajectories ?? 5
  });
  const activeChecks = selectActiveChecks(request, workspace.checks);
  const targetRegime = inferTargetRegimeFromQuery({
    medium: request.medium,
    productType: request.productType,
    polarity: request.polarity,
    occasion: request.occasion,
    densityBand: request.densityBand,
    queryText: request.task
  });
  const synthesizedAxioms = workspace.graph
    .synthesizeAxioms()
    .filter((ax) => {
      if (ax.scopeTier === "quarantined") return false;
      if (request.medium && ax.medium !== request.medium && ax.codeCheckId !== "no_em_dash") {
        return false;
      }
      if (ax.scopeTier === "global_invariant") return true;
      if (request.includeCrossRegime) return true;
      if (ax.regimeKey.includes("|")) {
        const compat = compareTasteRegimes(targetRegime, parseTasteRegimeKey(ax.regimeKey));
        return compat.compatible;
      }
      return true;
    })
    .slice(0, 6);
  const axiomContradictions = workspace.graph.analyzeAxiomContradictions().slice(0, 6);

  const analysis = workspace.graph.analyzeConnections();
  const overriddenSkillClaims: OverriddenClaimNote[] = analysis.touchedClaims
    .filter((v) => v.status === "contradicts")
    .slice(0, 6)
    .map((v) => ({
      skillId: v.skillId,
      claimId: v.claimId,
      statement: v.statement,
      contradictingSources: v.contradictingSources
    }));

  const coupledTokens = reference
    ? {
        polarity: reference.visual.polarity,
        groundHex: reference.visual.palette.ground.hex,
        surfaceHex: reference.visual.palette.surface.hex,
        inkHex: reference.visual.palette.ink.hex,
        accentHex: reference.visual.palette.accent.hex,
        hairlineHex: reference.visual.palette.hairline.hex,
        sansFamily: reference.typography.families.sans.name,
        monoFamily: reference.typography.families.mono.name,
        bodySizePx: reference.typography.roles.body.sizePx,
        gridUnitPx: reference.visual.surfaceTreatment.gridUnitPx,
        controlDurationMs: reference.motion.durationsMs.control,
        elevationModel: reference.visual.surfaceTreatment.elevationModel
      }
    : null;

  const posteriorProfile: SynthesizedAxisSummary[] =
    workspace.tastePosterior && workspace.tastePosterior.totalComparisons > 0
      ? TASTE_AXIS_IDS.map((axis) => {
          const entry = workspace.tastePosterior!.axes[axis];
          const mean = entry?.mean ?? 0.5;
          const certainty = entry ? computeAxisCertainty(entry) : 0;
          const desc = TASTE_AXIS_DESCRIPTORS[axis];
          const leaning = mean <= 0.42 ? desc.lowLabel : mean >= 0.58 ? desc.highLabel : "Balanced";
          return {
            axis,
            label: desc.label,
            mean: Number(mean.toFixed(3)),
            certainty: Number(certainty.toFixed(3)),
            leaning
          };
        })
      : [];

  const lines: string[] = [];
  lines.push(`# Palate Design Brief`);
  lines.push("");
  lines.push(`Task: ${request.task}`);
  lines.push(
    `Scope: medium=${request.medium ?? "web_dom"}, platform=${request.platform ?? "web"}, surface=${request.surface ?? "primary"}, productType=${request.productType ?? "general"}`
  );
  lines.push("");

  if (reference && coupledTokens) {
    lines.push(`## Coupled Reference Module (${reference.name})`);
    lines.push(rationale);
    lines.push(
      `- Palette (${coupledTokens.polarity}): ground ${coupledTokens.groundHex}, surface ${coupledTokens.surfaceHex}, ink ${coupledTokens.inkHex}, accent ${coupledTokens.accentHex}, hairline ${coupledTokens.hairlineHex}`
    );
    lines.push(
      `- Type and geometry: sans ${coupledTokens.sansFamily}, mono ${coupledTokens.monoFamily}, body ${coupledTokens.bodySizePx}px, grid ${coupledTokens.gridUnitPx}px, elevation ${coupledTokens.elevationModel}`
    );
    lines.push(
      `- Motion and voice: control ${coupledTokens.controlDurationMs}ms, register ${reference.voice.register}`
    );
    lines.push("");
  }

  lines.push("## Retrieved Preference Trajectories (Before Rejected -> After Kept)");
  if (retrievedTrajectories.length === 0) {
    lines.push("- No matching active preference trajectories recorded yet.");
  } else {
    for (const item of retrievedTrajectories) {
      const t = item.trajectory;
      lines.push(`- [${t.id}] Owner note: "${t.ownerWords}"`);
      lines.push(`  Before (rejected): ${t.beforeSummary}`);
      lines.push(`  After (kept): ${t.afterSummary}`);
    }
  }
  lines.push("");

  if (synthesizedAxioms.length > 0) {
    lines.push("## Synthesized Owner Taste Axioms (Inferred)");
    for (const ax of synthesizedAxioms) {
      lines.push(
        `- ${ax.title}: ${ax.statement} [epistemic: ${ax.epistemic}, support: ${ax.supportCount}, provenance: ${ax.sourceTrajectoryIds.join(", ")}]`
      );
    }
    lines.push("");
  }

  if (posteriorProfile.length > 0 && workspace.tastePosterior) {
    lines.push(
      `## Learned Taste Signature (${workspace.tastePosterior.totalComparisons} calibration comparisons, ${workspace.posteriorOrigin ?? "local"})`
    );
    const ranked = [...posteriorProfile]
      .filter((a) => a.certainty > 0.05)
      .sort((a, b) => b.certainty - a.certainty);
    const toShow = ranked.length > 0 ? ranked : posteriorProfile;
    for (const axis of toShow) {
      lines.push(
        `- [inferred] ${axis.label}: ${axis.leaning} (mean ${axis.mean.toFixed(2)}, certainty ${Math.round(axis.certainty * 100)}%)`
      );
    }
    lines.push("");
  }

  lines.push("## Active Acceptance-Gated Checks");
  if (activeChecks.length === 0) {
    lines.push("- Baseline physical invariants active: APCA Lc >= 60 UI / 75 body, hit targets >= 24px, zero em dashes, zero middle dots.");
  } else {
    for (const chk of activeChecks) {
      const paramStr = Object.keys(chk.params).length > 0 ? ` (${JSON.stringify(chk.params)})` : "";
      lines.push(`- ${chk.kind}${paramStr} [${chk.gateState}, from ${chk.trajectoryId}]`);
    }
  }

  if (overriddenSkillClaims.length > 0 || axiomContradictions.length > 0) {
    lines.push("");
    lines.push("## Skill Claims Overridden By Live Code & Owner Axioms");
    for (const ac of axiomContradictions) {
      lines.push(
        `- Overrode ${ac.skillName} claim "${ac.claimStatement}" via owner axiom "${ac.axiomTitle}" (${ac.sourceTrajectoryIds.join(", ")})`
      );
    }
    for (const ov of overriddenSkillClaims) {
      lines.push(
        `- Ignored stale claim "${ov.statement}" (contradicted by ${ov.contradictingSources.join(", ")})`
      );
    }
  }

  const markdown = lines.join("\n").replace(/\u2014/g, ", ");

  return {
    task: request.task,
    nearestReference: reference,
    referenceRationale: rationale,
    retrievedTrajectories,
    synthesizedAxioms,
    axiomContradictions,
    activeChecks,
    overriddenSkillClaims,
    posteriorProfile,
    coupledTokens,
    markdown
  };
}
