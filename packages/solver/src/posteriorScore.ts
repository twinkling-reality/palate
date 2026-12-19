import {
  TASTE_AXIS_IDS,
  getObservationPayload,
  type DesignIR,
  type RenderedObservation,
  type TasteAxisId,
  type TastePosteriorState
} from "@palate/ir";
import {
  TASTE_AXIS_DESCRIPTORS,
  computeAxisCertainty,
  predictBradleyTerryWinProb
} from "./activeCalibration.js";
import { hexToOklch } from "./color.js";
import { computePerceptualField } from "./perceptual.js";

export interface AxisAlignmentScore {
  axis: TasteAxisId;
  label: string;
  beforeValue: number;
  afterValue: number;
  delta: number;
  posteriorMean: number;
  certainty: number;
  winProbAfter: number;
}

export interface PosteriorPairScore {
  calibrated: boolean;
  totalComparisons: number;
  winProbAfter: number;
  verdict: "aligned" | "neutral" | "regressed" | "uncalibrated";
  perAxis: AxisAlignmentScore[];
  summary: string;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0.5;
  return Math.max(0, Math.min(1, v));
}

function r4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

function logit(p: number): number {
  const c = Math.max(1e-4, Math.min(1 - 1e-4, p));
  return Math.log(c / (1 - c));
}

function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

function isInteractiveElement(b: {
  focusable?: boolean;
  tag: string;
  role: string | null;
}): boolean {
  return (
    Boolean(b.focusable) ||
    b.tag === "button" ||
    b.tag === "a" ||
    b.tag === "input" ||
    b.role === "button" ||
    b.role === "link" ||
    b.role === "tab"
  );
}

/**
 * Projects measurable DOM geometry, PerceptualField metrics, OKLCH lightness/chroma,
 * runtime motion telemetry, and interface copy length onto the 8 continuous `[0, 1]`
 * Palate taste axes for zero-cost posterior alignment scoring.
 */
export function projectObservationToTasteAxes(
  obs: RenderedObservation
): Record<TasteAxisId, number> {
  const payload = getObservationPayload(obs);
  if (payload.medium === "prose_doc") {
    const avgWords =
      payload.sentenceLengths.length > 0
        ? payload.sentenceLengths.reduce((s, n) => s + n, 0) / payload.sentenceLengths.length
        : 10;
    const voiceTerseness = r4(clamp01((avgWords - 4) / 20));
    return {
      surfaceSeparation: 0.5,
      spatialDensity: 0.5,
      chromaticRestraint: 0.5,
      typographicContrast: 0.5,
      cornerGeometry: 0.5,
      hierarchySharpness: 0.5,
      motionPhysics: 0.5,
      voiceTerseness
    };
  }

  const field = obs.perceptualField ?? computePerceptualField(obs);
  const pageBg = payload.medium === "web_dom" ? payload.pageBackgroundHex : obs.pageBackgroundHex;
  const boxes = (payload.medium === "web_dom" ? payload.boxes : obs.boxes).filter(
    (b) => b.opacity > 0.05 && b.visibleShare > 0.5 && b.rect.w > 1 && b.rect.h > 1
  );
  const motion =
    payload.medium === "web_dom"
      ? (payload.motionTelemetry ?? obs.motionTelemetry)
      : obs.motionTelemetry;

  // 1. surfaceSeparation: mean OKLCH lightness step between filled surfaces and page ground
  const groundL = hexToOklch(pageBg)[0];
  const surfaceSteps: number[] = [];
  for (const b of boxes) {
    if (b.filled && b.bgHex) {
      surfaceSteps.push(Math.abs(hexToOklch(b.bgHex)[0] - groundL));
    }
  }
  const meanStep =
    surfaceSteps.length > 0
      ? surfaceSteps.reduce((s, v) => s + v, 0) / surfaceSteps.length
      : 0.05;
  const surfaceSeparation = r4(clamp01(meanStep / 0.35));

  // 2. spatialDensity: whitespace ratio directly maps compact (0) -> airy (1)
  const spatialDensity = r4(clamp01(field.whitespaceRatio));

  // 3. chromaticRestraint: chromatic foreground area share (0 = monochrome, 1 = saturated fills)
  const chromaticRestraint = r4(clamp01(field.chromaticAreaRatio / 0.65));

  // 4. typographicContrast: display-to-body size ratio (1.0 -> 0.0, 3.2+ -> 1.0)
  const typographicContrast = r4(clamp01((field.typeScaleSpread - 1) / 2.2));

  // 5. cornerGeometry: mean normalized corner radius of visible controls/panels
  const radiusSamples = boxes
    .filter((b) => isInteractiveElement(b) || b.filled || b.bordered)
    .map((b) => (b.radiusPx >= 999 ? 1 : clamp01(b.radiusPx / 20)));
  const cornerGeometry =
    radiusSamples.length > 0
      ? r4(radiusSamples.reduce((s, v) => s + v, 0) / radiusSamples.length)
      : 0.25;

  // 6. hierarchySharpness: focal dominance salience ratio (1.0 -> 0.0, 4.0+ -> 1.0)
  const hierarchySharpness = r4(clamp01((field.focalDominanceRatio - 1) / 3));

  // 7. motionPhysics: measured settle duration (100ms -> 0.0, 320ms -> 1.0)
  const settleMs = motion?.settleMs ?? obs.computedTokens?.durationsMs?.[0] ?? 180;
  const motionPhysics = r4(clamp01((settleMs - 100) / 220));

  // 8. voiceTerseness: average word count of controls and headings (1 -> 0.0, 7+ -> 1.0)
  const labelBoxes = boxes.filter(
    (b) => (isInteractiveElement(b) || b.headingLevel !== null) && b.text && b.text.trim().length > 0
  );
  const wordCounts = labelBoxes.map((b) => b.text!.trim().split(/\s+/).filter(Boolean).length);
  const avgWords =
    wordCounts.length > 0
      ? wordCounts.reduce((s, n) => s + n, 0) / wordCounts.length
      : 3;
  const voiceTerseness = r4(clamp01((avgWords - 1) / 6));

  return {
    surfaceSeparation,
    spatialDensity,
    chromaticRestraint,
    typographicContrast,
    cornerGeometry,
    hierarchySharpness,
    motionPhysics,
    voiceTerseness
  };
}

/**
 * Scores an observed (before -> after) render pair deterministically at $0 against the
 * owner's calibrated 8-axis Bayesian TastePosteriorState using Bradley-Terry probit-logistic
 * win probabilities weighted by per-axis certainty.
 */
export function scorePairWithPosterior(
  beforeObs: RenderedObservation,
  afterObs: RenderedObservation,
  posterior: TastePosteriorState
): PosteriorPairScore {
  const beforeProj = projectObservationToTasteAxes(beforeObs);
  const afterProj = projectObservationToTasteAxes(afterObs);
  const calibrated = posterior.totalComparisons > 0;

  let weightedLogOdds = 0;
  let totalWeight = 0;
  const perAxis: AxisAlignmentScore[] = [];

  for (const axis of TASTE_AXIS_IDS) {
    const state = posterior.axes[axis];
    const bVal = beforeProj[axis];
    const aVal = afterProj[axis];
    const certainty = computeAxisCertainty(state);
    const winProbAfter = predictBradleyTerryWinProb(state, aVal, bVal);

    // Certainty-weighted aggregation: calibrated axes dominate, uncompared axes contribute minimally
    const axisWeight = state.comparisons > 0 ? 0.2 + certainty : 0.02;
    weightedLogOdds += axisWeight * logit(winProbAfter);
    totalWeight += axisWeight;

    perAxis.push({
      axis,
      label: TASTE_AXIS_DESCRIPTORS[axis].label,
      beforeValue: bVal,
      afterValue: aVal,
      delta: r4(aVal - bVal),
      posteriorMean: state.mean,
      certainty,
      winProbAfter
    });
  }

  // Sort axes by largest deviation from 0.50 so callers immediately see the primary drivers
  perAxis.sort((a, b) => Math.abs(b.winProbAfter - 0.5) - Math.abs(a.winProbAfter - 0.5));

  const combinedProb = calibrated
    ? r4(sigmoid(totalWeight > 0 ? weightedLogOdds / Math.max(0.5, totalWeight * 0.45) : 0))
    : 0.5;

  const verdict: PosteriorPairScore["verdict"] = !calibrated
    ? "uncalibrated"
    : combinedProb >= 0.56
      ? "aligned"
      : combinedProb <= 0.44
        ? "regressed"
        : "neutral";

  const topDriver = perAxis[0];
  const summary = !calibrated
    ? "Taste posterior is uncalibrated (0 comparisons); run Active Calibration to enable $0 alignment scoring."
    : `Posterior alignment [inferred]: P(after > before) = ${(combinedProb * 100).toFixed(1)}% (${verdict})${topDriver ? `, primary shift on ${topDriver.label}` : ""}.`;

  return {
    calibrated,
    totalComparisons: posterior.totalComparisons,
    winProbAfter: combinedProb,
    verdict,
    perAxis,
    summary
  };
}

/**
 * Projects a whole DesignIR's measured/reconciled physical tokens onto the 8 continuous
 * `[0, 1]` Palate taste axes so candidate reference systems can be ranked against the
 * owner's calibrated Bayesian taste posterior without averaging parts across systems.
 */
export function projectDesignIRToTasteAxes(ir: DesignIR): Record<TasteAxisId, number> {
  const groundL = ir.visual.palette.ground.oklch[0];
  const surfaceL = ir.visual.palette.surface.oklch[0];
  const surfaceSeparation = r4(clamp01(Math.abs(surfaceL - groundL) / 0.14));

  const padNorm = clamp01((ir.layout.grid.containerPaddingPx - 14) / 28);
  const gapNorm = clamp01((ir.layout.grid.columnGapPx - 10) / 24);
  const spatialDensity = r4(clamp01(0.55 * padNorm + 0.45 * gapNorm));

  const groundC = ir.visual.palette.ground.oklch[1];
  const accentC = ir.visual.palette.accent.oklch[1];
  const chromaticRestraint = r4(clamp01((groundC / 0.012) * 0.5 + ((accentC - 0.055) / 0.12) * 0.5));

  const bodySize = Math.max(1, ir.typography.roles.body.sizePx);
  const displayRatio = ir.typography.roles.display.sizePx / bodySize;
  const typographicContrast = r4(clamp01((displayRatio - 1.5) / 2.0));

  const radii = Object.values(ir.visual.surfaceTreatment.radiiByRole);
  const ctrlR =
    ir.visual.surfaceTreatment.radiiByRole.control ??
    ir.visual.surfaceTreatment.radiiByRole.button ??
    radii[0] ??
    6;
  const panelR = ir.visual.surfaceTreatment.radiiByRole.panel ?? ctrlR;
  const ctrlNorm = ctrlR >= 999 ? 1 : clamp01(ctrlR / 18);
  const panelNorm = panelR >= 999 ? 1 : clamp01(panelR / 18);
  const cornerGeometry = r4(clamp01(0.65 * ctrlNorm + 0.35 * panelNorm));

  const h1Ratio = ir.typography.roles.h1.sizePx / bodySize;
  const hierarchySharpness = r4(clamp01((h1Ratio - 1.25) / 1.4));

  const controlMs = ir.motion.durationsMs.control;
  const motionPhysics = r4(clamp01((controlMs - 100) / 160));

  const maxControlWords = ir.voice.lexicalBounds.maxControlWords;
  const voiceTerseness = r4(clamp01((maxControlWords - 2) / 3));

  return {
    surfaceSeparation,
    spatialDensity,
    chromaticRestraint,
    typographicContrast,
    cornerGeometry,
    hierarchySharpness,
    motionPhysics,
    voiceTerseness
  };
}

/**
 * Computes certainty-weighted ideal-point alignment in `[0, 1]` between a whole DesignIR
 * and a calibrated TastePosteriorState (`1.0` = exact match on every calibrated axis).
 */
export function scoreDesignIRAgainstPosterior(
  ir: DesignIR,
  posterior: TastePosteriorState
): number {
  if (posterior.totalComparisons === 0) return 0.5;
  const proj = projectDesignIRToTasteAxes(ir);
  let weightedSim = 0;
  let totalWeight = 0;

  for (const axis of TASTE_AXIS_IDS) {
    const state = posterior.axes[axis];
    if (!state) continue;
    const certainty = computeAxisCertainty(state);
    const weight = state.comparisons > 0 ? 0.2 + certainty : 0.02;
    const dist = Math.abs(proj[axis] - state.mean);
    const sim = Math.exp(-3.2 * dist * dist);
    weightedSim += weight * sim;
    totalWeight += weight;
  }

  return totalWeight > 0 ? r4(clamp01(weightedSim / totalWeight)) : 0.5;
}
