import {
  resolveTrajectoryMedium,
  type CodeCheckId,
  type MediumKind,
  type PreferenceTrajectory,
  type SkillArtifact
} from "@palate/ir";
import {
  classifyTrajectoryRegime,
  extractDirectionalSignals,
  type AxiomScopeTier,
  type DirectionalPreferenceSignal
} from "./regimes.js";

export interface OwnerTasteAxiom {
  id: string;
  title: string;
  statement: string;
  epistemic: "inferred";
  medium: MediumKind;
  clusterKey: string;
  clusterKind: "check_kind" | "facet_theme" | "delta_direction" | "regime_axis";
  ontologyNodeId: string;
  codeCheckId?: CodeCheckId;
  polarity: "do" | "dont";
  scopeTier: AxiomScopeTier;
  regimeKey: string;
  corroboratingRegimes: string[];
  surfaceScope?: string;
  contradictingRegimes?: string[];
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
  includeQuarantined?: boolean;
}

interface AxiomClusterSpec {
  key: string;
  clusterKind: OwnerTasteAxiom["clusterKind"];
  title: string;
  statement: string;
  ontologyNodeId: string;
  codeCheckId?: CodeCheckId;
  polarity: "do" | "dont";
  directionalAxis?: DirectionalPreferenceSignal["axis"];
  directionalPole?: string;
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
  },
  visual_hierarchy_separation: {
    title: "Distinct focal hierarchy",
    statement: "Maintain strong focal dominance and typographic contrast so primary subjects separate clearly.",
    ontologyNodeId: "information.hierarchy",
    polarity: "do"
  },
  alignment_rail_discipline: {
    title: "Disciplined alignment rails",
    statement: "Snap sibling edges onto shared x/y alignment rails rather than scattering blocks.",
    ontologyNodeId: "layout.grid",
    polarity: "do"
  },
  whitespace_breathing_room: {
    title: "Calibrated whitespace breathing room",
    statement: "Preserve balanced negative space around primary reading and control zones.",
    ontologyNodeId: "layout.space",
    polarity: "do"
  },
  typographic_measure_bounds: {
    title: "Readable body measure",
    statement: "Keep body paragraph line length inside the 45ch to 80ch reading band.",
    ontologyNodeId: "look.type",
    polarity: "do"
  },
  motion_zero_layout_shift: {
    title: "Zero transition layout shift",
    statement: "Prevent hover and focus transitions from shifting neighboring element geometry.",
    ontologyNodeId: "motion.physics",
    polarity: "do"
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
    directionalAxis: "elevation",
    directionalPole: "flat_hairline",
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

function slugify(raw: string): string {
  return raw.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
}

/**
 * Clusters active trajectories into inferred Owner Taste Axioms with Bayesian anti-bleed
 * scope promotion:
 * - 1 edit -> `quarantined` (surface-scoped only; prevents one-off noise from poisoning global taste)
 * - >= 2 corroborating edits in the same regime with 0 within-regime contradictions -> `regime_scoped`
 * - >= 2 distinct corroborating regimes with 0 cross-regime contradictions -> `global_invariant`
 * - Conflicting directional preference across regimes forks cleanly into separate `regime_scoped` axioms.
 */
export function synthesizeOwnerTasteAxioms(
  trajectories: readonly PreferenceTrajectory[],
  options: AxiomSynthesisOptions = {}
): OwnerTasteAxiom[] {
  const includeQuarantined = Boolean(options.includeQuarantined) || options.minSupport === 1;
  const minSupport = includeQuarantined ? 1 : Math.max(2, options.minSupport ?? 2);
  const active = trajectories.filter((t) => t.standing === "active");
  if (active.length === 0) return [];

  // Pre-compute regime and directional axis poles per trajectory for cross-regime conflict detection
  const trajRegimeMap = new Map<string, string>();
  const axisPoleRegimes = new Map<string, Map<string, Set<string>>>();

  for (const traj of active) {
    const regimeKey = classifyTrajectoryRegime(traj).key;
    trajRegimeMap.set(traj.id, regimeKey);
    for (const sig of extractDirectionalSignals(traj)) {
      let poleMap = axisPoleRegimes.get(sig.axis);
      if (!poleMap) {
        poleMap = new Map();
        axisPoleRegimes.set(sig.axis, poleMap);
      }
      let rSet = poleMap.get(sig.pole);
      if (!rSet) {
        rSet = new Set();
        poleMap.set(sig.pole, rSet);
      }
      rSet.add(regimeKey);
    }
  }

  const buckets = new Map<
    string,
    {
      spec: AxiomClusterSpec;
      trajs: Map<string, PreferenceTrajectory>;
      byRegime: Map<string, PreferenceTrajectory[]>;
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
        byRegime: new Map(),
        mediumCounts: new Map()
      };
      buckets.set(bucketKey, bucket);
    }
    if (!bucket.trajs.has(traj.id)) {
      bucket.trajs.set(traj.id, traj);
      const regimeKey = trajRegimeMap.get(traj.id) ?? classifyTrajectoryRegime(traj).key;
      const list = bucket.byRegime.get(regimeKey) ?? [];
      list.push(traj);
      bucket.byRegime.set(regimeKey, list);
      const medium = resolveTrajectoryMedium(traj);
      bucket.mediumCounts.set(medium, (bucket.mediumCounts.get(medium) ?? 0) + 1);
    }
  };

  for (const traj of active) {
    // 1. Cluster by active/narrowed synthesized check kinds
    for (const chk of traj.synthesizedChecks) {
      if (chk.gateState !== "active" && chk.gateState !== "narrowed") continue;
      const base = CHECK_KIND_SPECS[chk.kind];
      const formattedTitle = (() => {
        const words = chk.kind.replace(/[_-]+/g, " ").trim();
        return words ? `${words[0]!.toUpperCase()}${words.slice(1)}` : chk.kind;
      })();
      const paramSummary = Object.entries(chk.params ?? {})
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(", ");
      const spec: AxiomClusterSpec = base
        ? { key: `check:${chk.kind}`, clusterKind: "check_kind", ...base }
        : {
            key: `check:${chk.kind}`,
            clusterKind: "check_kind",
            title: formattedTitle,
            statement: paramSummary
              ? `Enforce ${formattedTitle.toLowerCase()} (${paramSummary}) across matching work.`
              : `Enforce recurring check '${chk.kind}' across matching work.`,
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

    // 3. Cluster by directional stylistic regime axes
    for (const sig of extractDirectionalSignals(traj)) {
      if (sig.clusterKey === "code:no_shadows") continue; // already tracked by theme:no_shadows
      addEvidence(
        {
          key: sig.clusterKey,
          clusterKind: "regime_axis",
          title: sig.title,
          statement: sig.statement,
          ontologyNodeId: sig.ontologyNodeId,
          polarity: sig.polarity,
          directionalAxis: sig.axis,
          directionalPole: sig.pole
        },
        traj
      );
    }

    // 4. Explicit delta-direction cluster for button row alignment when check wasn't attached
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

  const buildAxiom = (
    bucketKey: string,
    spec: AxiomClusterSpec,
    list: PreferenceTrajectory[],
    scopeTier: AxiomScopeTier,
    regimeKey: string,
    corroboratingRegimes: string[],
    contradictingRegimes?: string[]
  ): OwnerTasteAxiom => {
    const sorted = [...list].sort(
      (a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id)
    );
    const latestRecordedAt = sorted[sorted.length - 1]!.recordedAt;
    const avgConf = sorted.reduce((s, t) => s + t.source.confidence, 0) / sorted.length;

    const mediumCounts = new Map<MediumKind, number>();
    for (const t of sorted) {
      const m = resolveTrajectoryMedium(t);
      mediumCounts.set(m, (mediumCounts.get(m) ?? 0) + 1);
    }
    const dominantMedium =
      [...mediumCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "web_dom";

    const idSuffix =
      scopeTier === "global_invariant" ? slugify(bucketKey) : `${slugify(bucketKey)}:${slugify(regimeKey)}`;
    const baseId =
      scopeTier === "global_invariant" || corroboratingRegimes.length === 1
        ? `axiom:${slugify(bucketKey)}`
        : `axiom:${idSuffix}`;

    return {
      id: contradictingRegimes && contradictingRegimes.length > 0 ? `axiom:${idSuffix}` : baseId,
      title: spec.title,
      statement: spec.statement,
      epistemic: "inferred",
      medium: dominantMedium,
      clusterKey: bucketKey,
      clusterKind: spec.clusterKind,
      ontologyNodeId: spec.ontologyNodeId,
      codeCheckId: spec.codeCheckId,
      polarity: spec.polarity,
      scopeTier,
      regimeKey,
      corroboratingRegimes,
      ...(scopeTier === "quarantined" ? { surfaceScope: sorted[0]!.context.surface } : {}),
      ...(contradictingRegimes && contradictingRegimes.length > 0 ? { contradictingRegimes } : {}),
      supportCount: sorted.length,
      confidence: Number(
        Math.min(0.99, avgConf * (0.8 + Math.min(0.19, sorted.length * 0.04))).toFixed(3)
      ),
      sourceTrajectoryIds: sorted.map((t) => t.id),
      latestRecordedAt
    };
  };

  const axioms: OwnerTasteAxiom[] = [];

  for (const [bucketKey, bucket] of buckets.entries()) {
    const opposingRegimes = new Set<string>();
    if (bucket.spec.directionalAxis && bucket.spec.directionalPole) {
      const poleMap = axisPoleRegimes.get(bucket.spec.directionalAxis);
      if (poleMap) {
        for (const [otherPole, rSet] of poleMap.entries()) {
          if (otherPole !== bucket.spec.directionalPole) {
            for (const r of rSet) opposingRegimes.add(r);
          }
        }
      }
    }

    const hasCrossRegimeConflict = opposingRegimes.size > 0;
    const allTrajs = [...bucket.trajs.values()];
    const distinctRegimes = [...bucket.byRegime.keys()].sort();

    if (hasCrossRegimeConflict) {
      // Fork cleanly per regime so conflicting regimes never poison global invariants
      for (const [regimeKey, regTrajs] of bucket.byRegime.entries()) {
        const withinRegimeConflict = opposingRegimes.has(regimeKey);
        if (withinRegimeConflict) {
          if (includeQuarantined) {
            axioms.push(
              buildAxiom(
                bucketKey,
                bucket.spec,
                regTrajs,
                "quarantined",
                regimeKey,
                [regimeKey],
                [...opposingRegimes].sort()
              )
            );
          }
          continue;
        }
        if (regTrajs.length >= 2) {
          axioms.push(
            buildAxiom(
              bucketKey,
              bucket.spec,
              regTrajs,
              "regime_scoped",
              regimeKey,
              [regimeKey],
              [...opposingRegimes].sort()
            )
          );
        } else if (includeQuarantined && regTrajs.length === 1) {
          axioms.push(
            buildAxiom(
              bucketKey,
              bucket.spec,
              regTrajs,
              "quarantined",
              regimeKey,
              [regimeKey],
              [...opposingRegimes].sort()
            )
          );
        }
      }
      continue;
    }

    // No cross-regime contradiction on this cluster
    if (allTrajs.length < minSupport) continue;

    if (allTrajs.length === 1) {
      axioms.push(
        buildAxiom(
          bucketKey,
          bucket.spec,
          allTrajs,
          "quarantined",
          distinctRegimes[0]!,
          distinctRegimes
        )
      );
    } else if (distinctRegimes.length >= 2) {
      axioms.push(
        buildAxiom(bucketKey, bucket.spec, allTrajs, "global_invariant", "global", distinctRegimes)
      );
    } else {
      axioms.push(
        buildAxiom(
          bucketKey,
          bucket.spec,
          allTrajs,
          "regime_scoped",
          distinctRegimes[0]!,
          distinctRegimes
        )
      );
    }
  }

  const tierWeight: Record<AxiomScopeTier, number> = {
    global_invariant: 3,
    regime_scoped: 2,
    quarantined: 1
  };

  axioms.sort((a, b) => {
    if (tierWeight[b.scopeTier] !== tierWeight[a.scopeTier]) {
      return tierWeight[b.scopeTier] - tierWeight[a.scopeTier];
    }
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
    if (axiom.scopeTier === "quarantined") continue;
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
            rationale: `Owner taste axiom "${axiom.title}" (${axiom.scopeTier}, supported by ${axiom.supportCount} trajectories: ${axiom.sourceTrajectoryIds.join(", ")}) overrides ${skill.name} claim "${claim.statement}".`
          });
        }
      }
    }
  }

  return contradictions;
}
