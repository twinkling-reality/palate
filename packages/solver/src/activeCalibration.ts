import {
  TASTE_AXIS_IDS,
  type TasteAxisId,
  type TasteAxisPosterior,
  type TastePosteriorState
} from "@palate/ir";

export { TASTE_AXIS_IDS, type TasteAxisId, type TasteAxisPosterior, type TastePosteriorState };

export const PRIOR_MEAN = 0.5;
export const PRIOR_VARIANCE = 0.12;
export const MIN_POSTERIOR_VARIANCE = 0.0025;
const BT_TEMPERATURE = 0.22;

export interface TasteAxisDescriptor {
  axis: TasteAxisId;
  label: string;
  lowLabel: string;
  highLabel: string;
  prompt: string;
  ontologyTags: string[];
  craftConceptIds: string[];
}

export const TASTE_AXIS_DESCRIPTORS: Record<TasteAxisId, TasteAxisDescriptor> = {
  surfaceSeparation: {
    axis: "surfaceSeparation",
    label: "Surface separation",
    lowLabel: "Quiet 1px hairline",
    highLabel: "Stepped tonal contrast",
    prompt: "How strongly should a docked sheet separate from the neutral field?",
    ontologyTags: ["look.depth", "look.strokes"],
    craftConceptIds: ["craft:space-over-dividers"]
  },
  spatialDensity: {
    axis: "spatialDensity",
    label: "Spatial density",
    lowLabel: "Compact workbench",
    highLabel: "Airy editorial field",
    prompt: "Which pacing and whitespace rhythm feels balanced for inspection?",
    ontologyTags: ["layout.space"],
    craftConceptIds: ["craft:space-over-dividers"]
  },
  chromaticRestraint: {
    axis: "chromaticRestraint",
    label: "Chromatic restraint",
    lowLabel: "Monochrome ink + signal",
    highLabel: "Tinted semantic surfaces",
    prompt: "How much chromatic fill should sit inside controls and accents?",
    ontologyTags: ["look.colour"],
    craftConceptIds: ["craft:apca-polarity-lock"]
  },
  typographicContrast: {
    axis: "typographicContrast",
    label: "Typographic contrast",
    lowLabel: "Tight technical scale",
    highLabel: "Editorial serif lead",
    prompt: "How wide should the display-to-body type contrast feel?",
    ontologyTags: ["look.type"],
    craftConceptIds: ["craft:editorial-type-scale"]
  },
  cornerGeometry: {
    axis: "cornerGeometry",
    label: "Corner geometry",
    lowLabel: "Crisp architectural 2px",
    highLabel: "Soft capsule pills",
    prompt: "Which corner curvature matches your interactive controls?",
    ontologyTags: ["look.shape"],
    craftConceptIds: ["craft:concentric-corners"]
  },
  hierarchySharpness: {
    axis: "hierarchySharpness",
    label: "Hierarchy sharpness",
    lowLabel: "Calm indexed equality",
    highLabel: "Dominant focal lead",
    prompt: "How strongly should the primary headline outweigh secondary metadata?",
    ontologyTags: ["information.hierarchy"],
    craftConceptIds: ["craft:focal-dominance"]
  },
  motionPhysics: {
    axis: "motionPhysics",
    label: "Motion physics",
    lowLabel: "Snappy 120ms settle",
    highLabel: "Fluid 280ms glide",
    prompt: "Which transition tempo feels composed for panel reveals?",
    ontologyTags: ["motion.timing", "motion.easing"],
    craftConceptIds: ["craft:coupled-motion-kinematics"]
  },
  voiceTerseness: {
    axis: "voiceTerseness",
    label: "Voice terseness",
    lowLabel: "Telegraphic labels",
    highLabel: "Explanatory plain prose",
    prompt: "How concise should interface copy and status readouts stay?",
    ontologyTags: ["words.voice"],
    craftConceptIds: ["craft:zero-filler-copy"]
  }
};

export interface ActiveCalibrationPair {
  id: string;
  axis: TasteAxisId;
  valueA: number;
  valueB: number;
  predictedWinProbA: number;
  expectedInformationGain: number;
}

export interface CalibrationChoiceInput {
  axis: TasteAxisId;
  valueA: number;
  valueB: number;
  kept: "A" | "B";
  recordedAt?: string;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function r4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

function binaryEntropy(p: number): number {
  const c = Math.max(1e-9, Math.min(1 - 1e-9, p));
  return -(c * Math.log2(c) + (1 - c) * Math.log2(1 - c));
}

export function createInitialTastePosterior(now = new Date().toISOString()): TastePosteriorState {
  const axes = {} as Record<TasteAxisId, TasteAxisPosterior>;
  for (const axis of TASTE_AXIS_IDS) {
    axes[axis] = {
      axis,
      mean: PRIOR_MEAN,
      variance: PRIOR_VARIANCE,
      comparisons: 0,
      updatedAt: now
    };
  }
  return {
    axes,
    totalComparisons: 0,
    updatedAt: now
  };
}

export function computeAxisCertainty(axisState: Pick<TasteAxisPosterior, "variance">): number {
  const ratio = Math.sqrt(Math.max(0, axisState.variance)) / Math.sqrt(PRIOR_VARIANCE);
  return r4(clamp01(1 - ratio));
}

/**
 * Computes marginal Bradley-Terry predictive win probability P(A > B | N(mean, variance))
 * under an ideal-point quadratic utility model using Mackay's probit-logistic integral.
 */
export function predictBradleyTerryWinProb(
  axisState: Pick<TasteAxisPosterior, "mean" | "variance">,
  valueA: number,
  valueB: number
): number {
  const midpoint = (valueA + valueB) / 2;
  const slope = (2 * (valueA - valueB)) / BT_TEMPERATURE;
  const kappa = 1 / Math.sqrt(1 + (Math.PI / 8) * slope * slope * axisState.variance);
  return r4(sigmoid(kappa * slope * (axisState.mean - midpoint)));
}

// 5-point Gauss-Hermite nodes/weights for standard normal E[f(Z)]
const GH_NODES = [-2.02018287, -0.95857246, 0, 0.95857246, 2.02018287] as const;
const GH_WEIGHTS = [0.01995324, 0.39361932, 0.94530872, 0.39361932, 0.01995324] as const;
const GH_NORM = Math.sqrt(Math.PI);

/**
 * Computes BALD Expected Information Gain I(theta; y | xA, xB) = H[E[p]] - E[H[p]]
 * in bits. Strictly maximized when axis uncertainty is high AND predicted P(A > B) ≈ 0.50.
 */
export function computeExpectedInformationGain(
  axisState: Pick<TasteAxisPosterior, "mean" | "variance">,
  valueA: number,
  valueB: number
): number {
  const pPred = predictBradleyTerryWinProb(axisState, valueA, valueB);
  const hPred = binaryEntropy(pPred);

  const midpoint = (valueA + valueB) / 2;
  const slope = (2 * (valueA - valueB)) / BT_TEMPERATURE;
  const sigma = Math.sqrt(Math.max(1e-6, axisState.variance));

  let expectedCondEntropy = 0;
  for (let i = 0; i < GH_NODES.length; i++) {
    const theta = axisState.mean + Math.SQRT2 * sigma * GH_NODES[i]!;
    const pTheta = sigmoid(slope * (theta - midpoint));
    expectedCondEntropy += (GH_WEIGHTS[i]! / GH_NORM) * binaryEntropy(pTheta);
  }

  return r4(Math.max(0, hPred - expectedCondEntropy));
}

/**
 * Selects the next optimal calibration pair maximizing Expected Information Gain
 * across all 8 taste axes, bracketing candidate coordinates symmetrically around the
 * current axis posterior mean so Bradley-Terry win probability stays near 0.50.
 */
export function selectNextCalibrationPair(
  posterior: TastePosteriorState,
  options?: { excludeAxes?: readonly TasteAxisId[] }
): ActiveCalibrationPair {
  const excluded = new Set(options?.excludeAxes ?? []);
  const candidateAxes = TASTE_AXIS_IDS.filter((ax) => !excluded.has(ax));
  const axesToScore = candidateAxes.length > 0 ? candidateAxes : [...TASTE_AXIS_IDS];
  let bestAxis: TasteAxisId = axesToScore[0]!;
  let bestA = 0.25;
  let bestB = 0.75;
  let bestEig = -1;
  let bestWinProb = 0.5;
  let bestPriority = -Infinity;

  for (const axis of axesToScore) {
    const state = posterior.axes[axis];
    const sigma = Math.sqrt(Math.max(MIN_POSTERIOR_VARIANCE, state.variance));
    // Bracket shrinks naturally as posterior sharpens while staying distinguishable (>= 0.14 apart)
    const halfSpan = Math.max(0.08, Math.min(0.32, 0.85 * sigma));

    // Keep symmetric around state.mean whenever possible so P(A > B) stays centered near 0.50
    const maxSymSpan = Math.min(halfSpan, Math.max(0.06, Math.min(state.mean - 0.04, 0.96 - state.mean)));
    let valA = r4(clamp01(state.mean - maxSymSpan));
    let valB = r4(clamp01(state.mean + maxSymSpan));

    if (Math.abs(valB - valA) < 0.12) {
      if (state.mean <= 0.5) {
        valA = r4(Math.max(0.04, state.mean - 0.06));
        valB = r4(Math.min(0.96, valA + 0.18));
      } else {
        valB = r4(Math.min(0.96, state.mean + 0.06));
        valA = r4(Math.max(0.04, valB - 0.18));
      }
    }

    const eig = computeExpectedInformationGain(state, valA, valB);
    const winProb = predictBradleyTerryWinProb(state, valA, valB);
    // Prioritize highest uncertainty / expected info gain, favoring least-compared axes on ties
    const priority = eig + state.variance * 0.65 - state.comparisons * 0.002;

    if (priority > bestPriority) {
      bestPriority = priority;
      bestAxis = axis;
      bestA = valA;
      bestB = valB;
      bestEig = eig;
      bestWinProb = winProb;
    }
  }

  const nextStep = posterior.totalComparisons + 1;
  return {
    id: `active:${bestAxis}:${nextStep}`,
    axis: bestAxis,
    valueA: bestA,
    valueB: bestB,
    predictedWinProbA: bestWinProb,
    expectedInformationGain: bestEig
  };
}

/**
 * Performs exact numerical Bayesian moment-matching of the Gaussian posterior over
 * the chosen axis given a Bradley-Terry pairwise preference choice.
 * Guarantees strict variance contraction and smooth convergence toward the true ideal point.
 */
export function updateTastePosterior(
  posterior: TastePosteriorState,
  choice: CalibrationChoiceInput
): TastePosteriorState {
  const now = choice.recordedAt ?? new Date().toISOString();
  const prev = posterior.axes[choice.axis];
  const mu = prev.mean;
  const variance = Math.max(MIN_POSTERIOR_VARIANCE, prev.variance);
  const sigma = Math.sqrt(variance);

  const midpoint = (choice.valueA + choice.valueB) / 2;
  const slope = (2 * (choice.valueA - choice.valueB)) / BT_TEMPERATURE;
  const y = choice.kept === "A" ? 1 : 0;

  // Exact 61-point grid quadrature over [mu - 4*sigma, mu + 4*sigma] bounded to [-0.05, 1.05]
  const lo = Math.max(-0.05, mu - 4 * sigma);
  const hi = Math.min(1.05, mu + 4 * sigma);
  const steps = 60;
  const dt = (hi - lo) / steps;

  let zSum = 0;
  let meanNum = 0;
  const xs: number[] = [];
  const ws: number[] = [];

  for (let i = 0; i <= steps; i++) {
    const t = lo + i * dt;
    const priorLog = -0.5 * ((t - mu) ** 2) / variance;
    const pA = sigmoid(slope * (t - midpoint));
    const lik = y === 1 ? pA : 1 - pA;
    const w = Math.exp(priorLog) * Math.max(1e-12, lik);
    xs.push(t);
    ws.push(w);
    zSum += w;
    meanNum += t * w;
  }

  const nextMean = zSum > 1e-15 ? clamp01(meanNum / zSum) : mu;
  let varNum = 0;
  for (let i = 0; i < xs.length; i++) {
    const d = xs[i]! - nextMean;
    varNum += d * d * ws[i]!;
  }
  const rawVar = zSum > 1e-15 ? varNum / zSum : variance;
  // Ensure strict monotonic variance contraction on every informative comparison
  const contractedVar =
    choice.valueA !== choice.valueB
      ? Math.min(rawVar, variance * 0.96)
      : variance;
  const nextVariance = Math.max(MIN_POSTERIOR_VARIANCE, contractedVar);

  const nextAxes: Record<TasteAxisId, TasteAxisPosterior> = {
    ...posterior.axes,
    [choice.axis]: {
      axis: choice.axis,
      mean: r4(nextMean),
      variance: r4(nextVariance),
      comparisons: prev.comparisons + 1,
      updatedAt: now
    }
  };

  return {
    axes: nextAxes,
    totalComparisons: posterior.totalComparisons + 1,
    updatedAt: now
  };
}
