import {
  TASTE_AXIS_IDS,
  getObservationMedium,
  type AcceptanceGatedCheck,
  type DesignIR,
  type PreferenceTrajectory,
  type TasteAxisId,
  type TastePosteriorState
} from "@palate/ir";
import type { OwnerTasteAxiom } from "@palate/graph";
import {
  TASTE_AXIS_DESCRIPTORS,
  computeApcaLc,
  computeAxisCertainty,
  computePerceptualField,
  computePerceptualVector,
  cosineSimilarity,
  formatCssVariablesTheme,
  formatTailwindV4Theme,
  scorePairWithPosterior,
  selectNextCalibrationPair,
  synthesizeThemeFromPosterior,
  type ActiveCalibrationPair,
  type PosteriorPairScore,
  type SynthesizedThemeResult
} from "@palate/solver";
import {
  generateParametricSpecimenPair,
  type ParametricSpecimenPair
} from "../data/parametricSpecimens.js";

export interface PerceptualReadout {
  whitespacePct: number;
  railsLabel: string;
  focalRatioLabel: string;
  settleMsLabel: string;
  isMeasured: boolean;
}

export interface RegimeFilterOption {
  key: string;
  label: string;
  count: number;
}

export interface PartitionedAxioms {
  globalInvariants: OwnerTasteAxiom[];
  regimeScoped: OwnerTasteAxiom[];
  regimeOptions: RegimeFilterOption[];
}

export interface AxisCertaintyRow {
  id: TasteAxisId;
  shortLabel: string;
  label: string;
  lowPoleShort: string;
  highPoleShort: string;
  leaningLabel: string;
  mean: number;
  certaintyPct: number;
  observations: number;
}

export interface ActiveCalibrationViewState {
  posterior: TastePosteriorState;
  pair: ParametricSpecimenPair;
  axes: AxisCertaintyRow[];
  totalObservations: number;
  meanCertaintyPct: number;
}

const AXIS_SHORT_LABELS: Record<TasteAxisId, string> = {
  surfaceSeparation: "Surface",
  spatialDensity: "Density",
  chromaticRestraint: "Chroma",
  typographicContrast: "Type",
  cornerGeometry: "Corners",
  hierarchySharpness: "Hierarchy",
  motionPhysics: "Motion",
  voiceTerseness: "Voice"
};

const AXIS_SHORT_POLES: Record<TasteAxisId, { low: string; high: string }> = {
  surfaceSeparation: { low: "Hairline", high: "Stepped" },
  spatialDensity: { low: "Compact", high: "Airy" },
  chromaticRestraint: { low: "Monochrome", high: "Tinted" },
  typographicContrast: { low: "Technical", high: "Serif lead" },
  cornerGeometry: { low: "Crisp 2px", high: "Capsule" },
  hierarchySharpness: { low: "Indexed", high: "Focal lead" },
  motionPhysics: { low: "Snappy", high: "Fluid" },
  voiceTerseness: { low: "Telegraphic", high: "Explanatory" }
};

/**
 * Safely extracts an http(s) URL from `?dissect=<url>` query string.
 */
export function extractDissectUrlFromSearch(search: string): string | null {
  if (!search) return null;
  try {
    const params = new URLSearchParams(search);
    const raw = params.get("dissect")?.trim();
    if (!raw) return null;
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Computes a quiet Perceptual Field readout for InspectStage, cleanly separating
 * measured live DOM perceptualField metrics from inferred DesignIR token estimates.
 */
export function derivePerceptualReadout(ir: DesignIR): PerceptualReadout {
  const pf = ir.perceptualField;
  const settleMs = Math.round(ir.motion.durationsMs.control ?? 200);

  if (pf) {
    return {
      whitespacePct: Math.round(Math.max(0, Math.min(1, pf.whitespaceRatio)) * 100),
      railsLabel: `${pf.xRailCount}x / ${pf.yRailCount}y`,
      focalRatioLabel: `${pf.focalDominanceRatio.toFixed(1)}x`,
      settleMsLabel: `${settleMs} ms`,
      isMeasured: true
    };
  }

  // Honest token-level estimate when live perceptualField was not captured
  const maxW = ir.layout.grid.maxContentWidthPx;
  const estWhitespace = Math.round(
    Math.max(24, Math.min(78, 100 - (Math.min(1280, maxW) / 1440) * 58))
  );
  const xRails = Math.max(2, Math.min(12, Math.round(ir.layout.grid.columns / 3) + 1));
  const yRails = Math.max(3, Math.min(12, ir.layout.spacingScalePx.length));
  const displayPx = ir.typography.roles.display.sizePx;
  const bodyPx = Math.max(12, ir.typography.roles.body.sizePx);
  const focalRatio = Math.max(1, displayPx / bodyPx);

  return {
    whitespacePct: estWhitespace,
    railsLabel: `${xRails}x / ${yRails}y`,
    focalRatioLabel: `${focalRatio.toFixed(1)}x`,
    settleMsLabel: `${settleMs} ms`,
    isMeasured: false
  };
}

function titleWords(raw: string): string {
  return raw
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");
}

export function formatRegimeDisplayLabel(regimeKey: string): string {
  if (!regimeKey || regimeKey === "global") return "Global";
  const parts = regimeKey.split("|");
  if (parts.length < 5) return titleWords(regimeKey.replace(/\|/g, " "));
  const [medium, productType, polarity, , densityBand] = parts;
  const segs: string[] = [];
  if (productType && productType !== "general") segs.push(titleWords(productType));
  if (polarity && polarity !== "unspecified") segs.push(titleWords(polarity));
  if (densityBand && densityBand !== "balanced") segs.push(titleWords(densityBand));
  if (medium && medium !== "web_dom") {
    const prodLower = (productType ?? "").toLowerCase();
    const redundant =
      (medium === "audio_mix" && (prodLower.includes("audio") || prodLower.includes("mix"))) ||
      (medium === "prose_doc" && (prodLower.includes("doc") || prodLower.includes("prose"))) ||
      (medium === "timeline_cut" && (prodLower.includes("cut") || prodLower.includes("timeline")));
    if (!redundant) {
      segs.push(titleWords(medium));
    }
  }
  return segs.length > 0 ? segs.join(" / ") : "General Web";
}

export function partitionAxiomsByScope(
  axioms: readonly OwnerTasteAxiom[],
  regimeFilter: string
): PartitionedAxioms {
  const globalInvariants: OwnerTasteAxiom[] = [];
  const allRegimeScoped: OwnerTasteAxiom[] = [];
  const regimeCountMap = new Map<string, number>();

  for (const ax of axioms) {
    if (ax.scopeTier === "global_invariant") {
      globalInvariants.push(ax);
    } else if (ax.scopeTier === "regime_scoped") {
      allRegimeScoped.push(ax);
      const rk = ax.regimeKey ?? "general";
      regimeCountMap.set(rk, (regimeCountMap.get(rk) ?? 0) + 1);
    }
  }

  const regimeOptions: RegimeFilterOption[] = [...regimeCountMap.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key, count]) => ({
      key,
      label: formatRegimeDisplayLabel(key),
      count
    }));

  const regimeScoped =
    regimeFilter === "all"
      ? allRegimeScoped
      : allRegimeScoped.filter((ax) => (ax.regimeKey ?? "general") === regimeFilter);

  return {
    globalInvariants,
    regimeScoped,
    regimeOptions
  };
}

export function buildActiveCalibrationViewState(
  posterior: TastePosteriorState,
  overridePair?: ActiveCalibrationPair | null
): ActiveCalibrationViewState {
  const nextRaw = overridePair ?? selectNextCalibrationPair(posterior);
  const pair = generateParametricSpecimenPair(nextRaw);

  const axes: AxisCertaintyRow[] = TASTE_AXIS_IDS.map((id) => {
    const state = posterior.axes[id];
    const certaintyPct = Math.round(computeAxisCertainty(state) * 100);
    const poles = AXIS_SHORT_POLES[id];
    let leaningLabel = "Unprobed";
    if (state.comparisons > 0) {
      if (state.mean < 0.44) leaningLabel = poles.low;
      else if (state.mean > 0.56) leaningLabel = poles.high;
      else leaningLabel = "Balanced";
    }
    return {
      id,
      shortLabel: AXIS_SHORT_LABELS[id],
      label: TASTE_AXIS_DESCRIPTORS[id].label,
      lowPoleShort: poles.low,
      highPoleShort: poles.high,
      leaningLabel,
      mean: state.mean,
      certaintyPct,
      observations: state.comparisons
    };
  });

  const meanCertaintyPct = Math.round(
    axes.reduce((sum, a) => sum + a.certaintyPct, 0) / Math.max(1, axes.length)
  );

  const totalObservations = posterior.totalComparisons;

  return {
    posterior,
    pair,
    axes,
    totalObservations,
    meanCertaintyPct
  };
}

/**
 * Generates clean, copy-pasteable regime-scoped taste rules directly in the browser
 * separating inferred owner axioms from measured deterministic checks without em dashes.
 */
export function formatBrowserRegimeRules(
  axioms: readonly OwnerTasteAxiom[],
  checks: readonly AcceptanceGatedCheck[],
  regimeFilter: string
): string {
  const partitioned = partitionAxiomsByScope(axioms, regimeFilter);
  const scopeLabel =
    regimeFilter === "all" ? "All active regimes" : formatRegimeDisplayLabel(regimeFilter);

  const lines: string[] = [];
  lines.push("# Palate Taste Rules");
  lines.push("");
  lines.push(`Scope: ${scopeLabel}`);
  lines.push("");

  lines.push("## Global Invariants ([inferred])");
  if (partitioned.globalInvariants.length === 0) {
    lines.push("- [inferred] No promoted global invariants yet.");
  } else {
    for (const ax of partitioned.globalInvariants) {
      lines.push(
        `- [inferred] ${ax.title}: ${ax.statement.replace(/\u2014/g, ", ").replace(/\u00b7/g, " ")} (${ax.supportCount} edits)`
      );
    }
  }
  lines.push("");

  lines.push("## Regime-Scoped Axioms ([inferred])");
  if (partitioned.regimeScoped.length === 0) {
    lines.push("- [inferred] No regime-scoped overrides for this selection.");
  } else {
    for (const ax of partitioned.regimeScoped) {
      const regLabel = formatRegimeDisplayLabel(ax.regimeKey ?? "");
      lines.push(
        `- [inferred] ${ax.title} (${regLabel}): ${ax.statement.replace(/\u2014/g, ", ").replace(/\u00b7/g, " ")} (${ax.supportCount} edits)`
      );
    }
  }
  lines.push("");

  lines.push("## Active Deterministic Checks ([measured])");
  const activeChecks = checks.filter(
    (c) => c.gateState === "active" || c.gateState === "narrowed"
  );
  const seenKinds = new Set<string>();
  const dedupedChecks: AcceptanceGatedCheck[] = [];
  for (const c of activeChecks) {
    if (seenKinds.has(c.kind)) continue;
    seenKinds.add(c.kind);
    dedupedChecks.push(c);
  }
  if (dedupedChecks.length === 0) {
    lines.push("- [measured] Baseline physical checks active (apca_contrast, min_hit_target, row_same_size, motion_zero_layout_shift, no_em_dash).");
  } else {
    for (const c of dedupedChecks) {
      lines.push(`- [measured] ${c.kind} (${c.gateState})`);
    }
  }

  return lines.join("\n").replace(/\u2014/g, ", ").replace(/\u00b7/g, " ");
}

export interface AccentSwatchOption {
  hex: string;
  label: string;
  sourceId: string;
}

export interface ThemeStudioPreview {
  ir: DesignIR;
  synthesized: SynthesizedThemeResult;
  bodyLc: number;
  secondaryLc: number;
  accentLc: number;
  accentButtonInkHex: string;
  swatches: Array<{ role: string; hex: string }>;
  cssText: string;
  tailwindText: string;
  dtcgJson: string;
}

export interface TrajectoryPerceptualDiffView {
  cosineSimilarity: number | null;
  whitespaceBeforePct: number | null;
  whitespaceAfterPct: number | null;
  entropyDelta: number | null;
  focalDelta: number | null;
  hoverShiftBeforePx: number;
  hoverShiftAfterPx: number;
  posteriorScore: PosteriorPairScore;
}

/**
 * Dynamically extracts up to 5 distinct chromatic accent swatches from the workspace's
 * real active reference IRs (zero hardcoded hex list), deduplicated by OKLCH hue bucket.
 */
export function deriveAccentSwatchesFromSources(
  irs: readonly DesignIR[],
  maxCount = 5
): AccentSwatchOption[] {
  const candidates = irs
    .filter((ir) => ir.source.standing === "taste")
    .map((ir) => ({
      hex: ir.visual.palette.accent.hex.toLowerCase(),
      chroma: ir.visual.palette.accent.oklch[1],
      hueBucket: Math.round(ir.visual.palette.accent.oklch[2] / 36),
      label: ir.name.replace(/\s+[\u2014\u2013|:-]\s+.*$/, "").trim() || ir.name,
      sourceId: ir.source.id
    }))
    .filter((c) => /^#[0-9a-f]{6}$/.test(c.hex));

  // Prioritize genuine chromatic signals first, then fall back to neutral accents if all refs are monochrome
  candidates.sort((a, b) => b.chroma - a.chroma || a.sourceId.localeCompare(b.sourceId));

  const picked: AccentSwatchOption[] = [];
  const seenHex = new Set<string>();
  const seenBucket = new Set<number>();

  for (const c of candidates) {
    if (picked.length >= maxCount) break;
    if (seenHex.has(c.hex)) continue;
    if (c.chroma >= 0.04 && seenBucket.has(c.hueBucket)) continue;
    seenHex.add(c.hex);
    if (c.chroma >= 0.04) seenBucket.add(c.hueBucket);
    picked.push({ hex: c.hex, label: c.label, sourceId: c.sourceId });
  }

  return picked;
}

/**
 * Builds a complete live Theme Studio preview from the current TastePosteriorState,
 * polarity, and workspace-derived accent hex with measured APCA contrast readouts.
 */
export function buildThemeStudioPreview(
  posterior: TastePosteriorState,
  options: { polarity: "light" | "dark"; accentHex?: string; baseIR?: DesignIR | null }
): ThemeStudioPreview {
  const synthesized = synthesizeThemeFromPosterior(posterior, {
    polarity: options.polarity,
    accentHex: options.accentHex,
    baseIR: options.baseIR
  });
  const ir = synthesized.ir;
  const p = ir.visual.palette;

  const bodyLc = Math.round(Math.abs(computeApcaLc(p.ink.hex, p.surface.hex)));
  const secondaryLc = Math.round(Math.abs(computeApcaLc(p.inkSecondary.hex, p.surface.hex)));
  const accentLc = Math.round(Math.abs(computeApcaLc(p.accent.hex, p.surface.hex)));
  const accentButtonInkHex =
    Math.abs(computeApcaLc("#ffffff", p.accent.hex)) >=
    Math.abs(computeApcaLc("#050505", p.accent.hex))
      ? "#ffffff"
      : "#050505";

  return {
    ir,
    synthesized,
    bodyLc,
    secondaryLc,
    accentLc,
    accentButtonInkHex,
    swatches: [
      { role: "Ground", hex: p.ground.hex },
      { role: "Surface", hex: p.surface.hex },
      { role: "Ink", hex: p.ink.hex },
      { role: "Secondary", hex: p.inkSecondary.hex },
      { role: "Accent", hex: p.accent.hex },
      { role: "Hairline", hex: p.hairline.hex }
    ],
    cssText: formatCssVariablesTheme(synthesized),
    tailwindText: formatTailwindV4Theme(synthesized),
    dtcgJson: `${JSON.stringify(synthesized.dtcg, null, 2)}\n`
  };
}

/**
 * Computes a live browser-side before -> after Perceptual Diff & $0 Bradley-Terry
 * posterior alignment readout for any trajectory carrying both observations.
 */
export function computeTrajectoryPerceptualDiff(
  traj: PreferenceTrajectory,
  posterior: TastePosteriorState
): TrajectoryPerceptualDiffView | null {
  if (!traj.beforeRejected || !traj.afterKept) return null;
  const beforeObs = traj.beforeRejected;
  const afterObs = traj.afterKept;
  const bothWeb =
    getObservationMedium(beforeObs) === "web_dom" && getObservationMedium(afterObs) === "web_dom";

  let cosine: number | null = null;
  let whitespaceBeforePct: number | null = null;
  let whitespaceAfterPct: number | null = null;
  let entropyDelta: number | null = null;
  let focalDelta: number | null = null;

  if (bothWeb) {
    const bf = beforeObs.perceptualField ?? computePerceptualField(beforeObs);
    const af = afterObs.perceptualField ?? computePerceptualField(afterObs);
    const bv = beforeObs.perceptualVector ?? computePerceptualVector(beforeObs, bf);
    const av = afterObs.perceptualVector ?? computePerceptualVector(afterObs, af);
    cosine = cosineSimilarity(bv, av);
    whitespaceBeforePct = Math.round(bf.whitespaceRatio * 100);
    whitespaceAfterPct = Math.round(af.whitespaceRatio * 100);
    entropyDelta = Number((af.quadtreeDensityEntropy - bf.quadtreeDensityEntropy).toFixed(2));
    focalDelta = Number((af.focalDominanceRatio - bf.focalDominanceRatio).toFixed(2));
  }

  return {
    cosineSimilarity: cosine,
    whitespaceBeforePct,
    whitespaceAfterPct,
    entropyDelta,
    focalDelta,
    hoverShiftBeforePx: beforeObs.motionTelemetry?.transitionLayoutShiftPx ?? 0,
    hoverShiftAfterPx: afterObs.motionTelemetry?.transitionLayoutShiftPx ?? 0,
    posteriorScore: scorePairWithPosterior(beforeObs, afterObs, posterior)
  };
}
