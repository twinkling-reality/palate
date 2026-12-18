import type { CodeCheckId, DesignIR, SkillArtifact } from "@palate/ir";
import type {
  ClaimVerdict,
  ConnectionAnalysis,
  CorrectionEvidenceInput,
  IndependenceAnalysis,
  IndependenceCluster,
  SkillConflictPair
} from "./types.js";

export type CodeCheckOutcome = "supports" | "contradicts" | "unknown";

/**
 * Evaluates a canonical deterministic code-presence check against a DesignIR's
 * measured codeTraits and structural IR fields.
 */
export function evaluateCodeCheckOnIR(checkId: CodeCheckId, ir: DesignIR): CodeCheckOutcome {
  const traits = ir.codeTraits;
  const radii = Object.values(ir.visual.surfaceTreatment.radiiByRole);
  const hasPillControl =
    (ir.visual.surfaceTreatment.radiiByRole.button ?? 0) >= 999 ||
    ir.visual.surfaceTreatment.cornerStrategy === "soft_organic";
  const hasShadow =
    ir.visual.surfaceTreatment.elevationModel === "shadow_ring" ||
    (ir.visual.surfaceTreatment.depth?.shadowBlurPx ?? 0) > 0;
  const hasBlur =
    ir.visual.surfaceTreatment.elevationModel === "glass" ||
    (ir.visual.surfaceTreatment.depth?.backdropBlurPx ?? 0) > 0;
  const hasSprings = Object.values(ir.motion.curves).some((c) => c.kind === "spring");
  const hasMiddleDot = ir.voice.punctuation.separatorGlyph === "·";
  const hasEmDash =
    ir.voice.punctuation.allowEmDash || (ir.voice.measuredStats?.emDashCount ?? 0) > 0;
  const hasAllCaps =
    ir.voice.casingBySlot.heading === "uppercase" ||
    ir.voice.casingBySlot.telemetry === "uppercase" ||
    (ir.voice.measuredStats?.uppercaseRatio ?? 0) > 0.25;
  const hasWidenedTracking = Object.values(ir.typography.roles).some((r) => r.letterSpacingEm >= 0.04);

  switch (checkId) {
    case "no_shadows": {
      const used = traits ? traits.usesShadows : hasShadow;
      return used ? "contradicts" : "supports";
    }
    case "no_gradients": {
      if (!traits) return "unknown";
      return traits.usesGradients ? "contradicts" : "supports";
    }
    case "no_middle_dots": {
      const used = traits ? traits.usesMiddleDots : hasMiddleDot;
      return used ? "contradicts" : "supports";
    }
    case "no_all_caps": {
      const used = traits ? traits.usesAllCaps : hasAllCaps;
      return used ? "contradicts" : "supports";
    }
    case "no_widened_tracking": {
      const used = traits ? traits.usesWidenedTracking : hasWidenedTracking;
      return used ? "contradicts" : "supports";
    }
    case "no_backdrop_blur": {
      const used = traits ? traits.usesBackdropBlur : hasBlur;
      return used ? "contradicts" : "supports";
    }
    case "no_em_dash": {
      const used = traits ? traits.usesEmDashInUi : hasEmDash;
      return used ? "contradicts" : "supports";
    }
    case "no_side_stripes": {
      if (!traits) return "unknown";
      return traits.usesColoredSideStripes ? "contradicts" : "supports";
    }
    case "no_springs": {
      const used = traits ? traits.usesSprings : hasSprings;
      return used ? "contradicts" : "supports";
    }
    case "no_emoji": {
      if (!traits) return "unknown";
      return traits.usesEmojiInUi ? "contradicts" : "supports";
    }
    case "honor_reduced_motion": {
      const honored =
        traits !== undefined
          ? traits.honorsReducedMotion
          : ir.quality?.accessibility.reducedMotionRequired ??
            Boolean(ir.motion.spatialChoreography?.reducedMotionFallback);
      return honored ? "supports" : "contradicts";
    }
    case "pills_for_controls": {
      const used = traits ? traits.usesPillControls : hasPillControl || radii.some((r) => r >= 999);
      return used ? "supports" : "contradicts";
    }
    case "hairline_dividers": {
      const used =
        traits !== undefined
          ? traits.usesHairlineDividers
          : ir.visual.surfaceTreatment.hairlineWidthPx > 0;
      return used ? "supports" : "contradicts";
    }
    case "dark_mode": {
      const used =
        traits !== undefined
          ? traits.supportsDarkMode
          : ir.visual.polarity === "dark" || ir.visual.polarity === "adaptive";
      return used ? "supports" : "contradicts";
    }
    case "allow_zoom": {
      const blocked =
        traits !== undefined ? traits.blocksZoom : ir.quality?.accessibility.allowZoom === false;
      return blocked ? "contradicts" : "supports";
    }
    case "tabular_nums": {
      const used =
        traits !== undefined
          ? traits.usesTabularNums
          : Boolean(ir.information?.dataDisplay.tabularNumbers);
      return used ? "supports" : "contradicts";
    }
  }
}

function claimSignature(claim: SkillArtifact["claims"][number]): string {
  if (claim.codeCheckId) {
    return `${claim.polarity}:${claim.codeCheckId}`;
  }
  return `${claim.polarity}:${claim.ontologyNodeId}:${claim.ruleKind}`;
}

/**
 * Clusters overlapping skills via Jaccard similarity over claim signatures so
 * sibling skills sharing one lineage are not double-counted as independent priors.
 */
export function computeIndependenceGroups(
  skills: readonly SkillArtifact[],
  jaccardThreshold = 0.1
): IndependenceAnalysis {
  const sigSets = new Map<string, Set<string>>();
  for (const s of skills) {
    sigSets.set(s.sourceId, new Set(s.claims.map(claimSignature)));
  }

  const parent = new Map<string, string>();
  for (const s of skills) parent.set(s.sourceId, s.sourceId);

  const find = (x: string): string => {
    let cur = x;
    while (parent.get(cur) !== cur) {
      cur = parent.get(cur)!;
    }
    return cur;
  };
  const unite = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  const pairwiseJaccard: Array<{ sourceA: string; sourceB: string; jaccard: number }> = [];
  const maxJaccardByRoot = new Map<string, number>();

  for (let i = 0; i < skills.length; i++) {
    for (let j = i + 1; j < skills.length; j++) {
      const a = skills[i]!;
      const b = skills[j]!;
      const setA = sigSets.get(a.sourceId)!;
      const setB = sigSets.get(b.sourceId)!;
      let intersection = 0;
      for (const item of setA) {
        if (setB.has(item)) intersection++;
      }
      const union = setA.size + setB.size - intersection;
      const jaccard = union === 0 ? 0 : Number((intersection / union).toFixed(4));
      pairwiseJaccard.push({ sourceA: a.sourceId, sourceB: b.sourceId, jaccard });
      if (jaccard >= jaccardThreshold || a.independenceGroup === b.independenceGroup) {
        unite(a.sourceId, b.sourceId);
      }
    }
  }

  const membersByRoot = new Map<string, string[]>();
  for (const s of skills) {
    const r = find(s.sourceId);
    const list = membersByRoot.get(r) ?? [];
    list.push(s.sourceId);
    membersByRoot.set(r, list);
  }

  for (const pair of pairwiseJaccard) {
    const ra = find(pair.sourceA);
    if (ra === find(pair.sourceB)) {
      maxJaccardByRoot.set(ra, Math.max(maxJaccardByRoot.get(ra) ?? 0, pair.jaccard));
    }
  }

  const mergedClusters: IndependenceCluster[] = [];
  let idx = 1;
  for (const [root, members] of membersByRoot.entries()) {
    mergedClusters.push({
      clusterId: `indep:${idx++}`,
      members: members.sort(),
      maxPairwiseJaccard: maxJaccardByRoot.get(root) ?? 1
    });
  }

  return {
    mergedClusters,
    independentCount: mergedClusters.length,
    pairwiseJaccard
  };
}

/**
 * Evaluates ingested skill claims against measured project IRs and timestamped owner
 * corrections. Owner judgement outranks skills and code defaults; latest correction wins
 * on taste flips; untouched third-party claims stay folded out of active noise.
 */
export function analyzeClaimConnections(
  skills: readonly SkillArtifact[],
  irs: readonly DesignIR[],
  corrections: readonly CorrectionEvidenceInput[]
): ConnectionAnalysis {
  const activeIRs = irs.filter((ir) => ir.source.standing !== "superseded");
  const sortedCorrections = [...corrections].sort((a, b) => {
    const cmp = a.occurredAt.localeCompare(b.occurredAt);
    return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
  });

  const claimVerdicts: ClaimVerdict[] = [];

  for (const skill of skills) {
    for (const claim of skill.claims) {
      const supportingSources: string[] = [];
      const contradictingSources: string[] = [];
      const supportingCorrections: string[] = [];
      const contradictingCorrections: string[] = [];

      if (claim.codeCheckId) {
        for (const ir of activeIRs) {
          const outcome = evaluateCodeCheckOnIR(claim.codeCheckId, ir);
          if (outcome === "supports") {
            supportingSources.push(ir.source.id);
          } else if (outcome === "contradicts") {
            contradictingSources.push(ir.source.id);
          }
        }
      }

      const matchingCorrections = sortedCorrections.filter((c) => {
        if (claim.codeCheckId && c.codeCheckId) {
          return c.codeCheckId === claim.codeCheckId;
        }
        return c.ontologyNodeId === claim.ontologyNodeId && c.supportsCheck !== undefined;
      });

      for (const corr of matchingCorrections) {
        if (corr.supportsCheck === true) {
          supportingCorrections.push(corr.id);
        } else if (corr.supportsCheck === false) {
          contradictingCorrections.push(corr.id);
        }
      }

      let status: ClaimVerdict["status"] = "untouched";
      let precedenceWinner: ClaimVerdict["precedenceWinner"] = "none";
      let flippedByLatest = false;
      let rationale = "No owner corrections or measured code checks touch this claim yet.";

      if (matchingCorrections.length > 0) {
        const latest = matchingCorrections[matchingCorrections.length - 1]!;
        const latestSupports = latest.supportsCheck === true;
        status = latestSupports ? "supports" : "contradicts";
        precedenceWinner = "owner_correction";

        const hadBoth = supportingCorrections.length > 0 && contradictingCorrections.length > 0;
        const majoritySupports = supportingCorrections.length > contradictingCorrections.length;
        const majorityContradicts = contradictingCorrections.length > supportingCorrections.length;
        flippedByLatest =
          hadBoth &&
          ((latestSupports && majorityContradicts) ||
            (!latestSupports && majoritySupports) ||
            supportingCorrections.length === contradictingCorrections.length);

        rationale = latestSupports
          ? `Supported by latest owner correction (${latest.id} at ${latest.occurredAt}).`
          : `Contradicted by latest owner correction (${latest.id} at ${latest.occurredAt}): "${latest.after}".`;
      } else if (supportingSources.length > 0 || contradictingSources.length > 0) {
        precedenceWinner = "measured_code";
        if (contradictingSources.length > 0 && contradictingSources.length >= supportingSources.length) {
          status = "contradicts";
          rationale = `Contradicted in ${contradictingSources.length} of ${supportingSources.length + contradictingSources.length} measured projects.`;
        } else {
          status = "supports";
          rationale = `Followed in ${supportingSources.length} of ${supportingSources.length + contradictingSources.length} measured projects.`;
        }
      }

      claimVerdicts.push({
        claimId: claim.id,
        skillId: skill.sourceId,
        skillName: skill.name,
        ontologyNodeId: claim.ontologyNodeId,
        layer: claim.layer,
        polarity: claim.polarity,
        ruleKind: claim.ruleKind,
        statement: claim.statement,
        codeCheckId: claim.codeCheckId,
        status,
        precedenceWinner,
        flippedByLatest,
        supportingSources,
        contradictingSources,
        supportingCorrections,
        contradictingCorrections,
        rationale
      });
    }
  }

  const interSkillConflicts: SkillConflictPair[] = [];
  const allClaims = skills.flatMap((s) => s.claims.map((c) => ({ skill: s, claim: c })));
  for (let i = 0; i < allClaims.length; i++) {
    for (let j = i + 1; j < allClaims.length; j++) {
      const a = allClaims[i]!;
      const b = allClaims[j]!;
      if (!a.claim.codeCheckId || a.claim.codeCheckId !== b.claim.codeCheckId) continue;
      if (a.claim.polarity === b.claim.polarity) continue;
      if (
        (a.claim.polarity === "do" && b.claim.polarity === "dont") ||
        (a.claim.polarity === "dont" && b.claim.polarity === "do")
      ) {
        interSkillConflicts.push({
          claimAId: a.claim.id,
          skillAId: a.skill.sourceId,
          claimBId: b.claim.id,
          skillBId: b.skill.sourceId,
          ontologyNodeId: a.claim.ontologyNodeId,
          codeCheckId: a.claim.codeCheckId,
          summary: `${a.skill.name} (${a.claim.polarity}) conflicts with ${b.skill.name} (${b.claim.polarity}) on ${a.claim.codeCheckId}.`
        });
      }
    }
  }

  const touchedClaims = claimVerdicts.filter((v) => v.status !== "untouched");
  const untouchedCount = claimVerdicts.length - touchedClaims.length;
  const agreementsCount = touchedClaims.filter((v) => v.status === "supports").length;
  const contradictionsCount = touchedClaims.filter((v) => v.status === "contradicts").length;
  const independence = computeIndependenceGroups(skills);

  return {
    claimVerdicts,
    touchedClaims,
    untouchedCount,
    agreementsCount,
    contradictionsCount,
    interSkillConflicts,
    independence
  };
}
