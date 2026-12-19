import {
  getObservationMedium,
  resolveTrajectoryMedium,
  type MediumKind,
  type PreferenceTrajectory,
  type RenderedObservation
} from "./trajectory.js";

/**
 * Inspectable, open-descriptor Taste Regime keyed on
 * `(medium, productType, polarity, occasion, densityBand)`.
 */
export interface TasteRegime {
  key: string;
  medium: MediumKind;
  productType: string;
  polarity: string;
  occasion: string;
  densityBand: string;
  label: string;
}

export interface TasteRegimeInput {
  medium?: MediumKind;
  productType?: string;
  polarity?: string;
  occasion?: string;
  densityBand?: string;
}

export interface RegimeCompatibility {
  compatible: boolean;
  polarityConflict: boolean;
  productConflict: boolean;
  densityConflict: boolean;
  similarity: number;
  reason: string;
}

export const UNIVERSAL_INVARIANT_CHECK_KINDS = new Set<string>([
  "no_em_dash",
  "no_middle_dots",
  "no_eyebrow_count",
  "apca_contrast",
  "min_hit_target",
  "actions_on_one_axis",
  "row_same_size",
  "no_overlapping_text",
  "no_banned_filler",
  "reduced_motion_declared",
  "motion_zero_layout_shift",
  "typographic_measure_bounds",
  "true_peak_ceiling_db",
  "integrated_loudness_lufs",
  "speech_music_ducking_db"
]);

const DARK_POLARITY_RE =
  /(^|[_\s-])(dark|stark_dark|obsidian|midnight|night|noir|dark_translucent)($|[_\s-])|\bdark mode\b|\bdark theme\b|\bdark background\b/i;
const LIGHT_POLARITY_RE =
  /(^|[_\s-])(light|warm_light|paper|cream|daylight|matte_white)($|[_\s-])|\blight mode\b|\blight theme\b|\bwarm light\b|\bmatte white\b/i;

const DENSE_BAND_RE =
  /(^|[_\s-])(dense|compact|tight|ultra_dense)($|[_\s-])|\bdense\b|\bcompact\b|\bhigh[- ]density\b/i;
const AIRY_BAND_RE =
  /(^|[_\s-])(airy|spacious|open|calm|generous|editorial)($|[_\s-])|\bairy\b|\bspacious\b|\bgenerous whitespace\b|\bbreathing room\b/i;

const PRO_WORKBENCH_RE =
  /(pro_workbench|developer_workbench|workbench|ide|terminal|trading|code_editor|devtools|analytics_dense|data_grid)/i;
const CONSUMER_WARM_RE =
  /(consumer_warm|consumer|wellness|lifestyle|marketing|editorial_gallery|publishing|journal|story|onboarding)/i;

const STYLISTIC_REGIME_CUE_RE =
  /\b(dark mode|dark theme|stark dark|obsidian|warm paper|warm light|consumer|workbench|dense|compact|airy|spacious|sharp corners|pill corners|rounded|serif|monospace rows)\b/i;

function normalizeDescriptor(raw: string | undefined, fallback: string): string {
  const cleaned = (raw ?? "").trim().toLowerCase().replace(/\s+/g, "_");
  return cleaned.length > 0 ? cleaned : fallback;
}

function hexRelativeLuminance(hex: string | null | undefined): number | null {
  if (!hex || !/^#[0-9a-fA-F]{6}/.test(hex)) return null;
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function resolvePolarityFamily(raw: string | undefined): "dark" | "light" | "adaptive" | "unspecified" {
  if (!raw) return "unspecified";
  const lower = raw.trim().toLowerCase();
  if (!lower || lower === "unspecified" || lower === "any") return "unspecified";
  if (lower === "adaptive") return "adaptive";
  if (DARK_POLARITY_RE.test(lower)) return "dark";
  if (LIGHT_POLARITY_RE.test(lower)) return "light";
  return "unspecified";
}

export function resolveDensityFamily(raw: string | undefined): "dense" | "airy" | "balanced" | "unspecified" {
  if (!raw) return "unspecified";
  const lower = raw.trim().toLowerCase();
  if (!lower || lower === "unspecified") return "unspecified";
  if (lower === "balanced") return "balanced";
  if (DENSE_BAND_RE.test(lower)) return "dense";
  if (AIRY_BAND_RE.test(lower)) return "airy";
  return "unspecified";
}

export function resolveProductArchetype(raw: string | undefined): "pro_workbench" | "consumer_warm" | "other" {
  if (!raw) return "other";
  if (PRO_WORKBENCH_RE.test(raw)) return "pro_workbench";
  if (CONSUMER_WARM_RE.test(raw)) return "consumer_warm";
  return "other";
}

export function buildRegimeKey(parts: {
  medium: MediumKind;
  productType: string;
  polarity: string;
  occasion: string;
  densityBand: string;
}): string {
  return [
    parts.medium,
    normalizeDescriptor(parts.productType, "general"),
    normalizeDescriptor(parts.polarity, "unspecified"),
    normalizeDescriptor(parts.occasion, "general"),
    normalizeDescriptor(parts.densityBand, "balanced")
  ].join("|");
}

function inferPolarity(
  explicitPolarity: string | undefined,
  obs: RenderedObservation | null | undefined,
  textHint: string
): string {
  if (explicitPolarity && explicitPolarity.trim().length > 0) {
    return normalizeDescriptor(explicitPolarity, "unspecified");
  }
  const bgHex = obs?.computedTokens?.groundHex ?? obs?.pageBackgroundHex;
  const lum = hexRelativeLuminance(bgHex);
  if (lum !== null && obs && (obs.boxes.length > 0 || obs.computedTokens?.groundHex)) {
    return lum < 0.35 ? "dark" : "light";
  }
  if (DARK_POLARITY_RE.test(textHint) && !LIGHT_POLARITY_RE.test(textHint)) return "dark";
  if (LIGHT_POLARITY_RE.test(textHint) && !DARK_POLARITY_RE.test(textHint)) return "light";
  return "unspecified";
}

function inferDensityBand(explicitDensity: string | undefined, productType: string, textHint: string): string {
  if (explicitDensity && explicitDensity.trim().length > 0) {
    return normalizeDescriptor(explicitDensity, "balanced");
  }
  if (DENSE_BAND_RE.test(textHint) && !AIRY_BAND_RE.test(textHint)) return "dense";
  if (AIRY_BAND_RE.test(textHint) && !DENSE_BAND_RE.test(textHint)) return "airy";
  if (PRO_WORKBENCH_RE.test(productType)) return "dense";
  if (CONSUMER_WARM_RE.test(productType)) return "airy";
  return "balanced";
}

export function formatRegimeLabel(parts: {
  medium: MediumKind;
  productType: string;
  polarity: string;
  densityBand: string;
}): string {
  const clean = (s: string) =>
    s
      .split("_")
      .filter(Boolean)
      .map((w) => w[0]!.toUpperCase() + w.slice(1))
      .join(" ");
  const pieces = [clean(parts.productType)];
  if (parts.polarity !== "unspecified") pieces.push(clean(parts.polarity));
  if (parts.densityBand !== "balanced") pieces.push(clean(parts.densityBand));
  if (parts.medium !== "web_dom") pieces.push(clean(parts.medium));
  return pieces.join(" / ");
}

const VALID_MEDIUM_KINDS = new Set<MediumKind>([
  "web_dom",
  "timeline_cut",
  "audio_mix",
  "prose_doc",
  "custom"
]);

/**
 * Parses a canonical pipe-delimited TasteRegime key
 * (`medium|productType|polarity|occasion|densityBand`) into a normalized TasteRegime.
 */
export function parseTasteRegimeKey(raw: string): TasteRegime {
  const parts = raw.split("|").map((segment) => segment.trim());
  const rawMedium = (parts[0] ?? "").toLowerCase() as MediumKind;
  const medium: MediumKind = VALID_MEDIUM_KINDS.has(rawMedium) ? rawMedium : "web_dom";
  const productType = normalizeDescriptor(parts[1], "general");
  const polarity = normalizeDescriptor(parts[2], "unspecified");
  const occasion = normalizeDescriptor(parts[3], "general");
  const densityBand = normalizeDescriptor(parts[4], "balanced");
  const key = buildRegimeKey({ medium, productType, polarity, occasion, densityBand });
  return {
    key,
    medium,
    productType,
    polarity,
    occasion,
    densityBand,
    label: formatRegimeLabel({ medium, productType, polarity, densityBand })
  };
}

export function classifyObservationRegime(obs: RenderedObservation): TasteRegime {
  const medium = getObservationMedium(obs);
  const productType = normalizeDescriptor(obs.context.productType, "general");
  const occasion = normalizeDescriptor(obs.context.occasion, "general");
  const textHint = `${obs.context.productType} ${obs.context.surface} ${obs.context.occasion}`;
  const polarity = inferPolarity(obs.context.polarity, obs, textHint);
  const densityBand = inferDensityBand(obs.context.densityBand, productType, textHint);
  const key = buildRegimeKey({ medium, productType, polarity, occasion, densityBand });
  return {
    key,
    medium,
    productType,
    polarity,
    occasion,
    densityBand,
    label: formatRegimeLabel({ medium, productType, polarity, densityBand })
  };
}

export function classifyTrajectoryRegime(traj: PreferenceTrajectory): TasteRegime {
  const medium = resolveTrajectoryMedium(traj);
  const productType = normalizeDescriptor(traj.context.productType, "general");
  const occasion = normalizeDescriptor(traj.context.occasion, "general");
  const textHint = `${traj.ownerWords} ${traj.afterSummary}`;
  const obs = traj.afterKept ?? traj.beforeRejected;
  const polarity = inferPolarity(traj.context.polarity, obs, textHint);
  const densityBand = inferDensityBand(traj.context.densityBand, productType, textHint);
  const key = buildRegimeKey({ medium, productType, polarity, occasion, densityBand });
  return {
    key,
    medium,
    productType,
    polarity,
    occasion,
    densityBand,
    label: formatRegimeLabel({ medium, productType, polarity, densityBand })
  };
}

/**
 * Determines whether a trajectory encodes a universal owner invariant (such as zero em dashes,
 * APCA contrast, minimum hit targets, or single-axis action alignment) that transfers safely
 * across taste regimes without causing stylistic cross-regime bleed.
 */
export function isTrajectoryUniversalInvariant(traj: PreferenceTrajectory): boolean {
  const activeChecks = traj.synthesizedChecks.filter(
    (c) => c.gateState === "active" || c.gateState === "narrowed"
  );
  const text = `${traj.ownerWords} ${traj.afterSummary}`;
  const hasStylisticRegimeCue = STYLISTIC_REGIME_CUE_RE.test(text);

  if (
    activeChecks.length > 0 &&
    activeChecks.every((c) => UNIVERSAL_INVARIANT_CHECK_KINDS.has(c.kind)) &&
    !hasStylisticRegimeCue
  ) {
    return true;
  }

  if (traj.scope.level === "global" && !hasStylisticRegimeCue) {
    return true;
  }

  // Explicit universal textual invariants without stylistic polarity/density constraints
  if (
    !hasStylisticRegimeCue &&
    /\b(em[- ]?dash|middle dot|apca|contrast|hit target|single axis|one axis|same height|uniform height|reduced motion)\b/i.test(
      traj.ownerWords
    )
  ) {
    return true;
  }

  return false;
}

export function inferTargetRegimeFromQuery(input: TasteRegimeInput & { queryText?: string }): Partial<TasteRegime> {
  const text = input.queryText ?? "";
  const productType = input.productType
    ? normalizeDescriptor(input.productType, "general")
    : PRO_WORKBENCH_RE.test(text)
      ? "pro_workbench"
      : CONSUMER_WARM_RE.test(text)
        ? "consumer_warm"
        : undefined;

  let polarity: string | undefined;
  if (input.polarity) {
    polarity = normalizeDescriptor(input.polarity, "unspecified");
  } else if (DARK_POLARITY_RE.test(text) && !LIGHT_POLARITY_RE.test(text)) {
    polarity = "dark";
  } else if (LIGHT_POLARITY_RE.test(text) && !DARK_POLARITY_RE.test(text)) {
    polarity = "light";
  }

  let densityBand: string | undefined;
  if (input.densityBand) {
    densityBand = normalizeDescriptor(input.densityBand, "balanced");
  } else if (DENSE_BAND_RE.test(text) && !AIRY_BAND_RE.test(text)) {
    densityBand = "dense";
  } else if (AIRY_BAND_RE.test(text) && !DENSE_BAND_RE.test(text)) {
    densityBand = "airy";
  }

  const occasion = input.occasion ? normalizeDescriptor(input.occasion, "general") : undefined;

  return {
    medium: input.medium,
    productType,
    polarity,
    occasion,
    densityBand
  };
}

export function compareTasteRegimes(
  target: Partial<TasteRegime>,
  candidate: TasteRegime,
  options?: { isUniversal?: boolean }
): RegimeCompatibility {
  if (options?.isUniversal) {
    return {
      compatible: true,
      polarityConflict: false,
      productConflict: false,
      densityConflict: false,
      similarity: 1,
      reason: "universal_invariant"
    };
  }

  const targetPol = resolvePolarityFamily(target.polarity);
  const candPol = resolvePolarityFamily(candidate.polarity);
  const polarityConflict =
    (targetPol === "light" && candPol === "dark") || (targetPol === "dark" && candPol === "light");

  const targetArch = resolveProductArchetype(target.productType);
  const candArch = resolveProductArchetype(candidate.productType);
  const productConflict =
    targetArch !== "other" && candArch !== "other" && targetArch !== candArch;

  const targetDen = resolveDensityFamily(target.densityBand);
  const candDen = resolveDensityFamily(candidate.densityBand);
  const densityConflict =
    (targetDen === "dense" && candDen === "airy") || (targetDen === "airy" && candDen === "dense");

  let matches = 0;
  let compared = 0;
  if (target.medium) {
    compared++;
    if (target.medium === candidate.medium) matches++;
  }
  if (target.productType) {
    compared++;
    if (
      target.productType === candidate.productType ||
      (targetArch !== "other" && targetArch === candArch)
    ) {
      matches++;
    }
  }
  if (targetPol !== "unspecified") {
    compared++;
    if (targetPol === candPol || candPol === "adaptive") matches++;
  }
  if (targetDen !== "unspecified") {
    compared++;
    if (targetDen === candDen) matches++;
  }
  if (target.occasion) {
    compared++;
    if (target.occasion === candidate.occasion) matches++;
  }

  const similarity = compared > 0 ? Number((matches / compared).toFixed(3)) : 0.5;
  const compatible = !polarityConflict && !productConflict && !densityConflict;

  const conflicts: string[] = [];
  if (polarityConflict) conflicts.push(`polarity:${target.polarity}_vs_${candidate.polarity}`);
  if (productConflict) conflicts.push(`product:${target.productType}_vs_${candidate.productType}`);
  if (densityConflict) conflicts.push(`density:${target.densityBand}_vs_${candidate.densityBand}`);

  return {
    compatible,
    polarityConflict,
    productConflict,
    densityConflict,
    similarity,
    reason: conflicts.length > 0 ? conflicts.join(",") : "compatible"
  };
}
