import {
  resolveTrajectoryMedium,
  type CodeCheckId,
  type MediumKind,
  type PreferenceTrajectory,
  type SkillArtifact
} from "@palate/ir";

export interface OwnerTasteAxiom {
  id: string;
  title: string;
  statement: string;
  epistemic: "inferred";
  medium: MediumKind;
  clusterKey: string;
  clusterKind: "check_kind" | "facet_theme" | "delta_direction";
  ontologyNodeId: string;
  codeCheckId?: CodeCheckId;
  polarity: "do" | "dont";
  supportCount: number;
  confidence: number;
  sourceTrajectoryIds: string[];
  latestRecordedAt: string;
}

export interface AxiomSkillContradiction {
  axiomId: string;
  axiomTitle: string;
  axiomStatement: string;
  sourceTrajectoryIds: string[];
  skillId: string;
  skillName: string;
  claimId: string;
  claimStatement: string;
  ontologyNodeId: string;
  codeCheckId?: CodeCheckId;
  precedenceWinner: "owner_axiom";
  rationale: string;
}

export interface AxiomSynthesisOptions {
  minSupport?: number;
}

interface AxiomClusterSpec {
  key: string;
  clusterKind: OwnerTasteAxiom["clusterKind"];
  title: string;
  statement: string;
  ontologyNodeId: string;
  codeCheckId?: CodeCheckId;
  polarity: "do" | "dont";
  conflictRegex?: RegExp;
}

const CHECK_KIND_SPECS: Record<string, Omit<AxiomClusterSpec, "key" | "clusterKind">> = {
  no_em_dash: {
    title: "Zero em dashes",
    statement: "Never use em dashes (U+2014) in UI copy or technical prose.",
    ontologyNodeId: "words.voice",
    codeCheckId: "no_em_dash",
    polarity: "dont",
    conflictRegex: /\b(use|prefer|allow)\b.*\bem[- ]?dash/i
  },
  no_middle_dots: {
    title: "Zero middle dots",
    statement: "Avoid middle dot separators in navigation and inline labels.",
    ontologyNodeId: "words.voice",
    codeCheckId: "no_middle_dots",
    polarity: "dont",
    conflictRegex: /\b(use|prefer|allow)\b.*\b(middle dot|middot)/i
  },
  row_same_size: {
    title: "Uniform control row height",
    statement: "Lock sibling buttons and toolbar controls on one row to an identical height.",
    ontologyNodeId: "layout.size",
    polarity: "do"
  },
  actions_on_one_axis: {
    title: "Actions on one axis",
    statement: "Align sheet and dialog controls along a single shared action axis.",
    ontologyNodeId: "layout.grouping",
    polarity: "do"
  },
  no_eyebrow_count: {
    title: "Zero count eyebrows",
    statement: "Omit uppercase count-as-label eyebrows above headings.",
    ontologyNodeId: "words.voice",
    codeCheckId: "no_all_caps",
    polarity: "dont",
    conflictRegex: /\b(use|prefer)\b.*\b(all[- ]caps|uppercase)\b.*\beyebrow/i
  },
  apca_contrast: {
    title: "Calibrated APCA contrast",
    statement: "Maintain crisp perceptual contrast (APCA Lc >= 60 UI, >= 75 body).",
    ontologyNodeId: "look.colour",
    polarity: "do"
  },
  one_surface: {
    title: "One primary surface",
    statement: "Keep primary inspection on one calm continuous surface without nested modal detours.",
    ontologyNodeId: "information.organisation",
    polarity: "do"
  },
  opens_beside: {
    title: "Inspect beside canvas",
    statement: "Open secondary inspector panels beside the main canvas without shifting reading lines.",
    ontologyNodeId: "information.disclosure",
    polarity: "do"
  },
  max_held_frame_ms: {
    title: "Trim dead held frames",
    statement: "Cut static held frames under 900ms and lead cuts into motion.",
    ontologyNodeId: "motion.timing",
    polarity: "dont"
  },
  cut_pacing_variance: {
    title: "Steady cut pacing rhythm",
    statement: "Keep timeline cut pacing variance balanced without erratic flash cuts.",
    ontologyNodeId: "motion.timing",
    polarity: "do"
  },
  integrated_loudness_lufs: {
    title: "Target -16 LUFS loudness",
    statement: "Master spoken narration mixes near -16 LUFS integrated loudness.",
    ontologyNodeId: "sound",
    polarity: "do"
  },
  true_peak_ceiling_db: {
    title: "Maintain -1 dBTP peak headroom",
    statement: "Keep true peak levels at or below -1.0 dBTP to avoid inter-sample clipping.",
    ontologyNodeId: "sound",
    polarity: "do"
  },
  speech_music_ducking_db: {
    title: "Duck music 12+ dB under speech",
    statement: "Maintain at least 12 dB separation between narration and background music.",
    ontologyNodeId: "sound",
    polarity: "do"
  },
  max_avg_sentence_words: {
    title: "Short direct sentences",
    statement: "Keep technical prose concise with short, outcome-first sentences.",
    ontologyNodeId: "words.voice",
    polarity: "do"
  },
  no_banned_filler: {
    title: "Zero marketing filler",
    statement: "Strip hype filler words (delighted, seamless, leverage, unlock) from prose and UI copy.",
    ontologyNodeId: "words.voice",
    polarity: "dont"
  }
};

interface ThemePattern extends AxiomClusterSpec {
  match: (traj: PreferenceTrajectory, textLower: string) => boolean;
}

const THEME_PATTERNS: readonly ThemePattern[] = [
  {
    key: "theme:no_shadows",
    clusterKind: "facet_theme",
    title: "Zero drop shadows",
    statement: "Reject drop shadows and box-shadow elevation; separate flat matte surfaces with 1px hairlines.",
    ontologyNodeId: "look.depth",
    codeCheckId: "no_shadows",
    polarity: "dont",
    conflictRegex: /\b(use|add|apply|prefer)\b.*\b(drop shadow|box[- ]shadow|shadow elevation)/i,
    match: (traj, text) =>
      /(no|never|remove|drop|zero|without|avoid).{0,24}(drop )?shadow|boxshadow/i.test(text) ||
      traj.diff?.mediumDeltas?.shadowRemoved === true
  },
  {
    key: "theme:no_backdrop_blur",
    clusterKind: "facet_theme",
    title: "Zero frosted glass blur",
    statement: "Avoid backdrop-filter frosted glass over content surfaces.",
    ontologyNodeId: "look.depth",
    codeCheckId: "no_backdrop_blur",
    polarity: "dont",
    conflictRegex: /\b(use|add|apply|prefer)\b.*\b(backdrop[- ]?blur|frosted glass|glassmorphism)/i,
    match: (_traj, text) =>
      /(no|never|remove|avoid|without).{0,24}(backdrop[- ]?blur|frosted glass|glassmorphism)/i.test(text)
  },
  {
    key: "theme:no_side_stripes",
    clusterKind: "facet_theme",
    title: "Zero colored side stripes",
    statement: "Never add thick colored left/right accent stripes on cards or callouts.",
    ontologyNodeId: "look.strokes",
    codeCheckId: "no_side_stripes",
    polarity: "dont",
    conflictRegex: /\b(use|add|prefer)\b.*\b(side stripe|colored.*left border)/i,
    match: (_traj, text) =>
      /(no|never|remove|avoid).{0,24}(side stripe|colored.*bar|left stripe)/i.test(text)
  },
  {
    key: "theme:hairline_dividers",
    clusterKind: "facet_theme",
    title: "1px hairline separation",
    statement: "Separate matte surfaces with quiet 1px hairlines instead of elevation shadows or nested cards.",
    ontologyNodeId: "look.strokes",
    codeCheckId: "hairline_dividers",
    polarity: "do",
    match: (traj, text) =>
      /\b1px hairline\b|\bhairline border\b|\bflat matte\b/i.test(text) ||
      traj.diff?.mediumDeltas?.hairlineAdded === true
  },
  {
    key: "theme:no_em_dash",
    clusterKind: "facet_theme",
    title: "Zero em dashes",
    statement: "Never use em dashes (U+2014) in UI copy or technical prose.",
    ontologyNodeId: "words.voice",
    codeCheckId: "no_em_dash",
    polarity: "dont",
    conflictRegex: /\b(use|prefer|allow)\b.*\bem[- ]?dash/i,
    match: (traj, text) =>
      /(no|never|remove|strip|zero|drop|avoid).{0,24}em[- ]?dash/i.test(text) ||
      (typeof traj.diff?.mediumDeltas?.emDashDelta === "number" && traj.diff.mediumDeltas.emDashDelta < 0)
  }
];

function canonicalClusterId(spec: AxiomClusterSpec): string {
  return spec.codeCheckId ? `code:${spec.codeCheckId}` : spec.key;
}

/**
 * Clusters recurring active trajectories sharing check kinds, recurring facet themes,
 * or structured delta directions into synthesized Owner Taste Axioms (`epistemic: "inferred"`),
 * carrying complete provenance links back to source trajectory IDs.
 */
export function synthesizeOwnerTasteAxioms(
  trajectories: readonly PreferenceTrajectory[],
  options: AxiomSynthesisOptions = {}
): OwnerTasteAxiom[] {
  const minSupport = Math.max(2, options.minSupport ?? 2);
  const active = trajectories.filter((t) => t.standing === "active");
  if (active.length < minSupport) return [];

  const buckets = new Map<
    string,
    {
      spec: AxiomClusterSpec;
      trajs: Map<string, PreferenceTrajectory>;
      mediumCounts: Map<MediumKind, number>;
    }
  >();

  const addEvidence = (spec: AxiomClusterSpec, traj: PreferenceTrajectory) => {
    const bucketKey = canonicalClusterId(spec);
    let bucket = buckets.get(bucketKey);
    if (!bucket) {
      bucket = {
        spec,
        trajs: new Map(),
        mediumCounts: new Map()
      };
      buckets.set(bucketKey, bucket);
    }
    if (!bucket.trajs.has(traj.id)) {
      bucket.trajs.set(traj.id, traj);
      const medium = resolveTrajectoryMedium(traj);
      bucket.mediumCounts.set(medium, (bucket.mediumCounts.get(medium) ?? 0) + 1);
    }
  };

  for (const traj of active) {
    // 1. Cluster by active/narrowed synthesized check kinds
    for (const chk of traj.synthesizedChecks) {
      if (chk.gateState !== "active" && chk.gateState !== "narrowed") continue;
      const base = CHECK_KIND_SPECS[chk.kind];
      const spec: AxiomClusterSpec = base
        ? { key: `check:${chk.kind}`, clusterKind: "check_kind", ...base }
        : {
            key: `check:${chk.kind}`,
            clusterKind: "check_kind",
            title: chk.kind.replace(/_/g, " "),
            statement: `Enforce recurring check '${chk.kind}' across matching work.`,
            ontologyNodeId: traj.ontologyTags[0] ?? "layout.grouping",
            polarity: chk.kind.startsWith("no_") ? "dont" : "do"
          };
      addEvidence(spec, traj);
    }

    // 2. Cluster by recurring facet themes & delta directions
    const combinedText = `${traj.ownerWords} ${traj.beforeSummary} ${traj.afterSummary} ${traj.diff?.summary ?? ""}`;
    for (const pat of THEME_PATTERNS) {
      if (pat.match(traj, combinedText)) {
        addEvidence(pat, traj);
      }
    }

    // 3. Explicit delta-direction cluster for button row alignment when check wasn't attached
    if (
      typeof traj.diff?.mediumDeltas?.buttonRowSpreadDeltaPx === "number" &&
      traj.diff.mediumDeltas.buttonRowSpreadDeltaPx < 0
    ) {
      addEvidence(
        {
          key: "delta:button_row_spread",
          clusterKind: "delta_direction",
          ...CHECK_KIND_SPECS.row_same_size!
        },
        traj
      );
    }
  }

  const axioms: OwnerTasteAxiom[] = [];
  for (const [bucketKey, bucket] of buckets.entries()) {
    if (bucket.trajs.size < minSupport) continue;

    const list = [...bucket.trajs.values()].sort((a, b) =>
      a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id)
    );
    const latestRecordedAt = list[list.length - 1]!.recordedAt;
    const avgConf = list.reduce((s, t) => s + t.source.confidence, 0) / list.length;
    const dominantMedium =
      [...bucket.mediumCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "web_dom";

    const slug = bucketKey.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
    axioms.push({
      id: `axiom:${slug}`,
      title: bucket.spec.title,
      statement: bucket.spec.statement,
      epistemic: "inferred",
      medium: dominantMedium,
      clusterKey: bucketKey,
      clusterKind: bucket.spec.clusterKind,
      ontologyNodeId: bucket.spec.ontologyNodeId,
      codeCheckId: bucket.spec.codeCheckId,
      polarity: bucket.spec.polarity,
      supportCount: list.length,
      confidence: Number(Math.min(0.99, avgConf * (0.85 + Math.min(0.14, list.length * 0.03))).toFixed(3)),
      sourceTrajectoryIds: list.map((t) => t.id),
      latestRecordedAt
    });
  }

  axioms.sort((a, b) => {
    if (b.supportCount !== a.supportCount) return b.supportCount - a.supportCount;
    return b.latestRecordedAt.localeCompare(a.latestRecordedAt);
  });

  return axioms;
}

/**
 * Checks synthesized Owner Taste Axioms against ingested external skills (`AGENTS.md`, `SKILL.md`)
 * so owner-taste contradictions are surfaced automatically with owner taste outranking external skills.
 */
export function detectAxiomSkillContradictions(
  axioms: readonly OwnerTasteAxiom[],
  skills: readonly SkillArtifact[]
): AxiomSkillContradiction[] {
  const contradictions: AxiomSkillContradiction[] = [];
  const seen = new Set<string>();

  for (const axiom of axioms) {
    const themeSpec = THEME_PATTERNS.find((p) => p.codeCheckId && p.codeCheckId === axiom.codeCheckId);
    const checkSpec = Object.values(CHECK_KIND_SPECS).find(
      (s) => s.codeCheckId && s.codeCheckId === axiom.codeCheckId
    );
    const conflictRe = themeSpec?.conflictRegex ?? checkSpec?.conflictRegex;

    for (const skill of skills) {
      if (skill.standing === "superseded") continue;
      for (const claim of skill.claims) {
        if (claim.standing === "superseded") continue;

        const sameCodeCheck = Boolean(
          axiom.codeCheckId && claim.codeCheckId && axiom.codeCheckId === claim.codeCheckId
        );
        const oppositePolarity =
          (axiom.polarity === "dont" && claim.polarity === "do") ||
          (axiom.polarity === "do" && claim.polarity === "dont");
        const lexicalConflict = Boolean(conflictRe && conflictRe.test(claim.statement));

        if ((sameCodeCheck && oppositePolarity) || (lexicalConflict && claim.polarity === "do")) {
          const dedupe = `${axiom.id}|${claim.id}`;
          if (seen.has(dedupe)) continue;
          seen.add(dedupe);

          contradictions.push({
            axiomId: axiom.id,
            axiomTitle: axiom.title,
            axiomStatement: axiom.statement,
            sourceTrajectoryIds: [...axiom.sourceTrajectoryIds],
            skillId: skill.sourceId,
            skillName: skill.name,
            claimId: claim.id,
            claimStatement: claim.statement,
            ontologyNodeId: claim.ontologyNodeId,
            codeCheckId: axiom.codeCheckId,
            precedenceWinner: "owner_axiom",
            rationale: `Owner taste axiom "${axiom.title}" (supported by ${axiom.supportCount} trajectories: ${axiom.sourceTrajectoryIds.join(", ")}) overrides ${skill.name} claim "${claim.statement}".`
          });
        }
      }
    }
  }

  return contradictions;
}
