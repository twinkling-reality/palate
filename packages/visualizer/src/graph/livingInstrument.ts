import {
  TASTE_AXIS_IDS,
  type DesignIR,
  type TasteAxisId,
  type TastePosteriorState
} from "@palate/ir";
import type { OwnerTasteAxiom } from "@palate/graph";
import {
  TASTE_AXIS_DESCRIPTORS,
  computeAxisCertainty,
  selectNextCalibrationPair,
  type ActiveCalibrationPair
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
    return {
      id,
      shortLabel: AXIS_SHORT_LABELS[id],
      label: TASTE_AXIS_DESCRIPTORS[id].label,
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
