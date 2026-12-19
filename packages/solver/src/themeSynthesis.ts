import {
  TASTE_AXIS_IDS,
  exportToDTCG,
  parseDesignIR,
  type ColorToken,
  type DTCGDocument,
  type DesignIR,
  type GridUnit,
  type MotionCurve,
  type OklchTuple,
  type Palette,
  type TasteAxisId,
  type TastePosteriorState
} from "@palate/ir";
import { TASTE_AXIS_DESCRIPTORS, computeAxisCertainty } from "./activeCalibration.js";
import { clampOklchToSrgbGamut, hexToOklch, oklchToHex } from "./color.js";
import { analyzeMotionCurve } from "./motion.js";
import { solveIR, type SolveReport } from "./solver.js";

export interface SynthesizeThemeOptions {
  polarity?: "light" | "dark";
  baseIR?: DesignIR | null;
  accentHex?: string;
  name?: string;
  id?: string;
  capturedAt?: string;
}

export interface SynthesizedAxisSummary {
  axis: TasteAxisId;
  label: string;
  mean: number;
  certainty: number;
  leaning: string;
}

export interface SynthesizedThemeResult {
  ir: DesignIR;
  dtcg: DTCGDocument;
  solveReport: SolveReport;
  axisSummary: SynthesizedAxisSummary[];
  posteriorComparisons: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp01(t);
}

function snap(value: number, unit: GridUnit): number {
  if (value <= 0) return 0;
  return Math.max(unit, Math.round(value / unit) * unit);
}

function makeColorToken(oklch: OklchTuple, epistemic: "measured" | "inferred" = "inferred"): ColorToken {
  const safe = clampOklchToSrgbGamut(oklch);
  return {
    hex: oklchToHex(safe),
    oklch: safe,
    alpha: 1,
    epistemic
  };
}

function resolveAccentOklch(options: SynthesizeThemeOptions): OklchTuple {
  if (options.accentHex && /^#[0-9a-fA-F]{6}$/.test(options.accentHex.trim())) {
    return hexToOklch(options.accentHex.trim());
  }
  if (options.baseIR) {
    return [...options.baseIR.visual.palette.accent.oklch];
  }
  // Default restrained botanical green (#386a34)
  return hexToOklch("#386a34");
}

function summarizeAxisLeaning(axis: TasteAxisId, mean: number): string {
  const desc = TASTE_AXIS_DESCRIPTORS[axis];
  if (mean <= 0.42) return desc.lowLabel;
  if (mean >= 0.58) return desc.highLabel;
  return "Balanced";
}

function slugifyId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "synthesized-theme";
}

/**
 * Deterministically maps a continuous 8-axis Bayesian TastePosteriorState (plus optional
 * polarity, accent hex, or whole-module base reference IR) into a schema-valid DesignIR
 * reconciled via `solveIR(..., { mode: "reconcile" })` to guarantee APCA contrast, grid
 * snapping, concentric corner radii, and coupled motion kinematics.
 */
export function synthesizeThemeFromPosterior(
  posterior: TastePosteriorState,
  options: SynthesizeThemeOptions = {}
): SynthesizedThemeResult {
  const resolvedPolarity: "light" | "dark" =
    options.polarity ?? (options.baseIR?.visual.polarity === "dark" ? "dark" : "light");

  const sSep = clamp01(posterior.axes.surfaceSeparation?.mean ?? 0.5);
  const sDen = clamp01(posterior.axes.spatialDensity?.mean ?? 0.5);
  const sChr = clamp01(posterior.axes.chromaticRestraint?.mean ?? 0.5);
  const sTyp = clamp01(posterior.axes.typographicContrast?.mean ?? 0.5);
  const sCor = clamp01(posterior.axes.cornerGeometry?.mean ?? 0.5);
  const sHie = clamp01(posterior.axes.hierarchySharpness?.mean ?? 0.5);
  const sMot = clamp01(posterior.axes.motionPhysics?.mean ?? 0.5);
  const sVoi = clamp01(posterior.axes.voiceTerseness?.mean ?? 0.5);

  const accentSeed = resolveAccentOklch(options);
  const accentHue = accentSeed[2];
  const neutralChroma = Number(lerp(0.0, 0.011, sChr).toFixed(4));
  const accentChroma = Number(
    Math.max(0.055, Math.min(0.18, lerp(Math.min(accentSeed[1], 0.095), Math.max(accentSeed[1], 0.145), sChr))).toFixed(4)
  );

  // 1. Visual palette anchored in OKLCH; exact contrast enforced by solveIR("reconcile")
  let palette: Palette;
  if (resolvedPolarity === "light") {
    const groundL = lerp(0.942, 0.895, sSep);
    const surfaceL = lerp(0.996, 1.0, sSep);
    const elevatedL = lerp(0.985, 0.998, sSep);
    const inkL = lerp(0.16, 0.11, sHie);
    const inkSecondaryL = lerp(0.36, 0.44, sHie);
    const inkMutedL = lerp(0.45, 0.5, sHie);
    const hairlineL = lerp(0.85, 0.72, sSep);
    const accentL = Math.min(0.5, Math.max(0.34, accentSeed[0]));
    const accentMutedL = lerp(0.93, 0.88, sChr);

    palette = {
      ground: makeColorToken([groundL, neutralChroma, accentHue]),
      surface: makeColorToken([surfaceL, neutralChroma * 0.4, accentHue]),
      elevated: makeColorToken([elevatedL, neutralChroma * 0.5, accentHue]),
      ink: makeColorToken([inkL, neutralChroma * 0.5, accentHue]),
      inkSecondary: makeColorToken([inkSecondaryL, neutralChroma * 0.6, accentHue]),
      inkMuted: makeColorToken([inkMutedL, neutralChroma * 0.6, accentHue]),
      hairline: makeColorToken([hairlineL, neutralChroma * 0.8, accentHue]),
      accent: makeColorToken([accentL, accentChroma, accentHue]),
      accentMuted: makeColorToken([accentMutedL, Math.min(0.04, accentChroma * 0.35), accentHue]),
      danger: makeColorToken([0.48, 0.145, 28]),
      warning: makeColorToken([0.52, 0.125, 68]),
      success: makeColorToken([0.46, 0.11, 145])
    };
  } else {
    const groundL = lerp(0.155, 0.12, sSep);
    const surfaceL = lerp(0.185, 0.235, sSep);
    const elevatedL = lerp(0.225, 0.285, sSep);
    const inkL = lerp(0.92, 0.96, sHie);
    const inkSecondaryL = lerp(0.79, 0.72, sHie);
    const inkMutedL = lerp(0.7, 0.65, sHie);
    const hairlineL = lerp(0.3, 0.42, sSep);
    const accentL = Math.max(0.68, Math.min(0.82, accentSeed[0] < 0.65 ? 0.74 : accentSeed[0]));
    const accentMutedL = lerp(0.24, 0.3, sChr);

    palette = {
      ground: makeColorToken([groundL, neutralChroma * 0.8, accentHue]),
      surface: makeColorToken([surfaceL, neutralChroma, accentHue]),
      elevated: makeColorToken([elevatedL, neutralChroma * 1.1, accentHue]),
      ink: makeColorToken([inkL, neutralChroma * 0.4, accentHue]),
      inkSecondary: makeColorToken([inkSecondaryL, neutralChroma * 0.5, accentHue]),
      inkMuted: makeColorToken([inkMutedL, neutralChroma * 0.5, accentHue]),
      hairline: makeColorToken([hairlineL, neutralChroma * 0.9, accentHue]),
      accent: makeColorToken([accentL, accentChroma, accentHue]),
      accentMuted: makeColorToken([accentMutedL, Math.min(0.05, accentChroma * 0.4), accentHue]),
      danger: makeColorToken([0.72, 0.15, 25]),
      warning: makeColorToken([0.78, 0.135, 76]),
      success: makeColorToken([0.74, 0.12, 145])
    };
  }

  // 2. Grid, density, and concentric corner radii
  const baseUnit: GridUnit = sDen < 0.25 ? 2 : 4;
  const spacingScalePx =
    sDen < 0.35
      ? [0, 4, 8, 12, 16, 24, 32, 48]
      : sDen > 0.68
        ? [0, 8, 16, 24, 32, 48, 64, 96]
        : [0, 4, 8, 16, 24, 32, 48, 64];

  const containerPaddingPx = snap(lerp(16, 40, sDen), baseUnit);
  const columnGapPx = snap(lerp(12, 32, sDen), baseUnit);
  const controlHeightPx = Math.max(28, snap(lerp(32, 40, sDen), baseUnit));
  const maxContentWidthPx = Math.round(lerp(1320, 1040, sDen));

  const panelRadius =
    sCor < 0.28 ? 2 : sCor > 0.75 ? 16 : snap(lerp(4, 14, sCor), baseUnit);
  const innerRadius = Math.max(0, panelRadius - Math.min(4, baseUnit));
  const controlRadius =
    sCor < 0.28 ? 2 : sCor >= 0.72 ? 999 : snap(lerp(4, 12, sCor), baseUnit);
  const badgeRadius = sCor < 0.35 ? 2 : 999;
  const cornerStrategy =
    sCor < 0.3 ? "sharp_architectural" : sCor >= 0.72 ? "capsule_pill" : "concentric_soft";

  // 3. Typography scale coupled to typographicContrast & hierarchySharpness
  const bodySizePx = Math.round(lerp(14, 16, sTyp));
  const displayScale = lerp(1.65, 3.1, sTyp) + lerp(0, 0.35, sHie);
  const displaySizePx = Math.round(bodySizePx * displayScale);
  const h1SizePx = Math.round(bodySizePx * lerp(1.4, 2.25, sTyp));
  const h2SizePx = Math.round(bodySizePx * lerp(1.2, 1.6, sTyp));
  const h3SizePx = Math.round(bodySizePx * lerp(1.07, 1.28, sTyp));
  const leadSizePx = Math.round(bodySizePx * lerp(1.05, 1.18, sTyp));
  const uiSizePx = Math.max(12, bodySizePx - 1);
  const monoSizePx = Math.max(12, bodySizePx - 2);
  const captionSizePx = Math.max(11, bodySizePx - 3);

  const sansFamily = options.baseIR?.typography.families.sans ?? {
    name: "Geist",
    fallbacks: ["Inter", "-apple-system", "BlinkMacSystemFont", "sans-serif"],
    classification: "neo_grotesque"
  };
  const monoFamily = options.baseIR?.typography.families.mono ?? {
    name: "Geist Mono",
    fallbacks: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
    classification: "technical_mono"
  };
  const displayFamily =
    sTyp >= 0.5
      ? (options.baseIR?.typography.families.display ?? {
          name: "Newsreader",
          fallbacks: ["Georgia", "Times New Roman", "serif"],
          classification: "editorial_serif"
        })
      : {
          name: sansFamily.name,
          fallbacks: [...sansFamily.fallbacks],
          classification: "geometric_sans"
        };

  // 4. Motion kinematics coupled to motionPhysics
  const microMs = Math.round(lerp(80, 140, sMot) / 10) * 10;
  const controlMs = Math.round(lerp(110, 200, sMot) / 10) * 10;
  const panelMs = Math.round(lerp(150, 300, sMot) / 10) * 10;
  const stageMs = Math.round(lerp(240, 440, sMot) / 10) * 10;
  const primaryCurve: MotionCurve = {
    kind: "cubic_bezier",
    value: [
      Number(lerp(0.18, 0.22, sMot).toFixed(2)),
      Number(lerp(0.92, 1.0, sMot).toFixed(2)),
      Number(lerp(0.28, 0.36, sMot).toFixed(2)),
      1
    ],
    epistemic: "inferred"
  };
  const curveKinematics = analyzeMotionCurve(primaryCurve);

  // 5. Voice & register coupled to voiceTerseness
  const maxControlWords = Math.max(2, Math.min(4, Math.round(lerp(2, 4, sVoi))));
  const maxHeadingWords = Math.max(4, Math.min(9, Math.round(lerp(4, 9, sVoi))));
  const voiceRegister =
    sVoi < 0.4
      ? "telemetry_technical"
      : sVoi > 0.65
        ? "editorial_workshop"
        : "systems_frontier";

  const themeName = options.name?.trim() || `Palate Posterior Theme (${resolvedPolarity})`;
  const slug = slugifyId(themeName);
  const capturedAt = options.capturedAt ?? posterior.updatedAt ?? new Date().toISOString();

  const candidateIR: DesignIR = parseDesignIR({
    schemaVersion: "palate.ir/v3",
    id: options.id ?? `ir:posterior:${slug}`,
    name: themeName,
    source: {
      id: `src:posterior:${slug}`,
      kind: options.baseIR ? "composite" : "session",
      name: themeName,
      capturedAt,
      license: { spdx: "MIT", redistribution: "owner" },
      standing: "taste",
      notes: `Deterministically synthesized from ${posterior.totalComparisons} calibration comparison(s) in ${resolvedPolarity} polarity.`
    },
    visual: {
      polarity: resolvedPolarity,
      palette,
      pairs: [
        { id: "pair:ink-ground", fgRole: "ink", bgRole: "ground", usage: "body", minApcaLc: 75 },
        { id: "pair:ink-surface", fgRole: "ink", bgRole: "surface", usage: "body", minApcaLc: 75 },
        { id: "pair:secondary-surface", fgRole: "inkSecondary", bgRole: "surface", usage: "ui", minApcaLc: 60 },
        { id: "pair:muted-surface", fgRole: "inkMuted", bgRole: "surface", usage: "ui", minApcaLc: 60 },
        { id: "pair:accent-surface", fgRole: "accent", bgRole: "surface", usage: "ui", minApcaLc: 60 },
        { id: "pair:danger-surface", fgRole: "danger", bgRole: "surface", usage: "ui", minApcaLc: 60 }
      ],
      surfaceTreatment: {
        elevationModel: sSep < 0.65 ? "flat_hairline" : "tonal_step",
        hairlineWidthPx: 1,
        cornerStrategy,
        radiiByRole: {
          panel: panelRadius,
          inner: innerRadius,
          control: controlRadius,
          badge: badgeRadius
        },
        gridUnitPx: baseUnit,
        radiusSetPx: Array.from(new Set([panelRadius, innerRadius, controlRadius].filter((r) => r < 999))),
        strokeStyle: {
          widthPx: 1,
          borderTintMatchesFillHue: true,
          dividerPolicy: "hairline"
        },
        depth: {
          shadowBlurPx: 0,
          shadowOpacity: 0,
          backdropBlurPx: 0,
          glassSurfaceCount: 0
        },
        controlSizePx: controlHeightPx
      }
    },
    typography: {
      families: {
        display: displayFamily,
        sans: sansFamily,
        mono: monoFamily
      },
      hierarchyMode: sTyp >= 0.5 ? "editorial_serif_contrast" : "technical_tight_scale",
      roles: {
        display: {
          familyRole: "display",
          sizePx: displaySizePx,
          lineHeightPx: Math.round(displaySizePx * 1.08),
          weight: sTyp >= 0.5 ? 400 : 600,
          letterSpacingEm: Number(lerp(-0.02, -0.03, sTyp).toFixed(3)),
          epistemic: "inferred"
        },
        h1: {
          familyRole: "display",
          sizePx: h1SizePx,
          lineHeightPx: Math.round(h1SizePx * 1.15),
          weight: sHie >= 0.6 ? 600 : 500,
          letterSpacingEm: -0.02,
          epistemic: "inferred"
        },
        h2: {
          familyRole: "sans",
          sizePx: h2SizePx,
          lineHeightPx: Math.round(h2SizePx * 1.25),
          weight: 500,
          letterSpacingEm: -0.01,
          epistemic: "inferred"
        },
        h3: {
          familyRole: "sans",
          sizePx: h3SizePx,
          lineHeightPx: Math.round(h3SizePx * 1.3),
          weight: 500,
          letterSpacingEm: 0,
          epistemic: "inferred"
        },
        lead: {
          familyRole: "sans",
          sizePx: leadSizePx,
          lineHeightPx: Math.round(leadSizePx * 1.5),
          weight: 400,
          letterSpacingEm: 0,
          epistemic: "inferred"
        },
        body: {
          familyRole: "sans",
          sizePx: bodySizePx,
          lineHeightPx: Math.round(bodySizePx * 1.52),
          weight: 400,
          letterSpacingEm: 0,
          maxMeasureCh: Math.round(lerp(72, 62, sTyp)),
          epistemic: "inferred"
        },
        ui: {
          familyRole: "sans",
          sizePx: uiSizePx,
          lineHeightPx: Math.round(uiSizePx * 1.35),
          weight: 500,
          letterSpacingEm: 0,
          epistemic: "inferred"
        },
        mono: {
          familyRole: "mono",
          sizePx: monoSizePx,
          lineHeightPx: Math.round(monoSizePx * 1.4),
          weight: 400,
          letterSpacingEm: 0,
          epistemic: "inferred"
        },
        caption: {
          familyRole: "sans",
          sizePx: captionSizePx,
          lineHeightPx: Math.round(captionSizePx * 1.35),
          weight: 400,
          letterSpacingEm: 0,
          epistemic: "inferred"
        }
      }
    },
    layout: {
      topology: sDen < 0.4 ? "split_workspace" : "tufte_three_track",
      grid: {
        columns: 12,
        columnGapPx,
        maxContentWidthPx,
        containerPaddingPx,
        baseUnitPx: baseUnit
      },
      spacingScalePx,
      zLayers: [
        { name: "field", zIndex: 0, positioning: "static", pointerEvents: "auto" },
        { name: "sheet", zIndex: 20, positioning: "sticky", pointerEvents: "auto" },
        { name: "dock", zIndex: 40, positioning: "fixed", pointerEvents: "auto" }
      ],
      invariants: {
        singlePrimarySurface: true,
        containerlessFigures: true,
        noNestedCards: true
      }
    },
    components: {
      button: {
        role: "button",
        anatomyParts: ["surface", "label"],
        heightPx: controlHeightPx,
        paddingX: snap(lerp(12, 16, sDen), baseUnit),
        paddingY: 0,
        radiusRole: "control",
        borderStyle: "1px_hairline",
        states: {
          rest: "transparent surface with 1px hairline border",
          hover: "neutral wash fill, zero layout shift",
          active: "ink-tinted active wash",
          focus: "1.5px solid ink outline, 2px offset",
          disabled: "reduced opacity 0.45"
        },
        variants: ["primary", "secondary", "quiet"],
        antiPatterns: ["drop_shadow", "hover_border_width_shift"]
      },
      panel: {
        role: "panel",
        anatomyParts: ["header", "body"],
        heightPx: snap(240, baseUnit),
        paddingX: containerPaddingPx,
        paddingY: snap(lerp(16, 28, sDen), baseUnit),
        radiusRole: "panel",
        borderStyle: "1px_hairline",
        states: {
          rest: "flat matte surface with 1px hairline border",
          hover: "unchanged surface plane",
          active: "unchanged surface plane",
          focus: "1.5px solid ink outline on focusable controls",
          disabled: "muted ink text"
        },
        variants: ["docked_sheet", "inline_plate"],
        antiPatterns: ["nested_cards", "colored_side_stripe", "drop_shadow"]
      }
    },
    motion: {
      curves: { primary: primaryCurve },
      durationsMs: {
        micro: microMs,
        control: controlMs,
        panel: panelMs,
        stage: stageMs
      },
      energy: {
        peakVelocity: curveKinematics.peakVelocity,
        peakAcceleration: curveKinematics.peakAcceleration,
        hasOvershoot: false,
        staggerMs: Math.round(lerp(16, 40, sMot)),
        energyBand: curveKinematics.energyBand
      }
    },
    voice: {
      register: voiceRegister,
      casingBySlot: {
        control: "sentence_case",
        heading: "sentence_case",
        telemetry: "sentence_case",
        body: "sentence_case"
      },
      punctuation: {
        allowExclamation: false,
        allowEmDash: false,
        separatorGlyph: "none",
        bracketFraming: false
      },
      lexicalBounds: {
        maxControlWords,
        maxHeadingWords,
        bannedFillerPatterns: ["Welcome to", "Get started", "Empower"],
        requiredStructureNotes: ["Lead with outcome", "No em dashes", "No middle dots"]
      }
    },
    quality: {
      accessibility: {
        minBodyApcaLc: 75,
        minUiApcaLc: 60,
        minTargetSizePx: 24,
        focusVisibleRequired: true,
        reducedMotionRequired: true,
        allowZoom: true
      },
      coherence: {
        minTokenAdherencePct: 95,
        maxDistinctRadii: 4,
        maxFontFamilies: 3,
        reuseFirst: true
      },
      craft: {
        forbidClipping: true,
        forbidOverlap: true,
        hairlinePrecisionPx: 1
      },
      systemPreferences: {
        supportsReducedMotion: true,
        supportsDarkScheme: resolvedPolarity === "dark",
        supportsHighContrast: true
      }
    },
    exemplars: [],
    rules: []
  });

  const solveReport = solveIR(candidateIR, { mode: "reconcile" });
  const resolvedIR = parseDesignIR(solveReport.resolvedIR);
  const dtcg = exportToDTCG(resolvedIR);

  const axisSummary: SynthesizedAxisSummary[] = TASTE_AXIS_IDS.map((axis) => {
    const entry = posterior.axes[axis];
    const mean = entry?.mean ?? 0.5;
    const certainty = entry ? computeAxisCertainty(entry) : 0;
    return {
      axis,
      label: TASTE_AXIS_DESCRIPTORS[axis].label,
      mean: Number(mean.toFixed(3)),
      certainty: Number(certainty.toFixed(3)),
      leaning: summarizeAxisLeaning(axis, mean)
    };
  });

  return {
    ir: resolvedIR,
    dtcg,
    solveReport,
    axisSummary,
    posteriorComparisons: posterior.totalComparisons
  };
}

function formatFontStack(name: string, fallbacks: readonly string[]): string {
  const quote = (f: string) => (/\s/.test(f) ? `"${f}"` : f);
  return [quote(name), ...fallbacks.map(quote)].join(", ");
}

function formatCurveCss(curve: MotionCurve | undefined): string {
  if (!curve || curve.kind !== "cubic_bezier") return "cubic-bezier(0.22, 1, 0.36, 1)";
  return `cubic-bezier(${curve.value.join(", ")})`;
}

/**
 * Formats a synthesized DesignIR into production-ready CSS custom properties with
 * focus-visible outlines and prefers-reduced-motion support.
 */
export function formatCssVariablesTheme(result: SynthesizedThemeResult): string {
  const { ir } = result;
  const p = ir.visual.palette;
  const r = ir.visual.surfaceTreatment.radiiByRole;
  const f = ir.typography.families;
  const t = ir.typography.roles;
  const m = ir.motion;
  const curve = formatCurveCss(m.curves.primary);
  const displayStack = f.display
    ? formatFontStack(f.display.name, f.display.fallbacks)
    : formatFontStack(f.sans.name, f.sans.fallbacks);

  const lines: string[] = [
    `/* Palate synthesized tokens (${ir.visual.polarity}, ${result.posteriorComparisons} calibration comparison(s)) */`,
    `:root {`,
    `  --palate-ground: ${p.ground.hex};`,
    `  --palate-surface: ${p.surface.hex};`,
    `  --palate-elevated: ${p.elevated.hex};`,
    `  --palate-ink: ${p.ink.hex};`,
    `  --palate-ink-secondary: ${p.inkSecondary.hex};`,
    `  --palate-ink-muted: ${p.inkMuted.hex};`,
    `  --palate-hairline: ${p.hairline.hex};`,
    `  --palate-accent: ${p.accent.hex};`,
    `  --palate-accent-muted: ${p.accentMuted.hex};`,
    `  --palate-danger: ${p.danger.hex};`,
    `  --palate-warning: ${p.warning.hex};`,
    `  --palate-success: ${p.success.hex};`,
    ``,
    `  --palate-font-display: ${displayStack};`,
    `  --palate-font-sans: ${formatFontStack(f.sans.name, f.sans.fallbacks)};`,
    `  --palate-font-mono: ${formatFontStack(f.mono.name, f.mono.fallbacks)};`,
    `  --palate-text-display: ${t.display.sizePx}px;`,
    `  --palate-text-h1: ${t.h1.sizePx}px;`,
    `  --palate-text-h2: ${t.h2.sizePx}px;`,
    `  --palate-text-body: ${t.body.sizePx}px;`,
    `  --palate-text-ui: ${t.ui.sizePx}px;`,
    `  --palate-text-mono: ${t.mono.sizePx}px;`,
    `  --palate-measure-body: ${t.body.maxMeasureCh ?? 68}ch;`,
    ``,
    `  --palate-grid-unit: ${ir.layout.grid.baseUnitPx}px;`,
    `  --palate-space-pad: ${ir.layout.grid.containerPaddingPx}px;`,
    `  --palate-space-gap: ${ir.layout.grid.columnGapPx}px;`,
    `  --palate-control-height: ${ir.visual.surfaceTreatment.controlSizePx ?? 34}px;`,
    `  --palate-radius-panel: ${r.panel ?? 8}px;`,
    `  --palate-radius-inner: ${r.inner ?? 4}px;`,
    `  --palate-radius-control: ${r.control ?? 6}px;`,
    `  --palate-radius-badge: ${r.badge ?? 999}px;`,
    ``,
    `  --palate-duration-micro: ${m.durationsMs.micro}ms;`,
    `  --palate-duration-control: ${m.durationsMs.control}ms;`,
    `  --palate-duration-panel: ${m.durationsMs.panel}ms;`,
    `  --palate-duration-stage: ${m.durationsMs.stage}ms;`,
    `  --palate-ease-standard: ${curve};`,
    `}`,
    ``,
    `:where(button, a, input, select, textarea, [tabindex]):focus-visible {`,
    `  outline: 1.5px solid var(--palate-ink);`,
    `  outline-offset: 2px;`,
    `}`,
    ``,
    `@media (prefers-reduced-motion: reduce) {`,
    `  :root {`,
    `    --palate-duration-micro: 0ms;`,
    `    --palate-duration-control: 0ms;`,
    `    --palate-duration-panel: 0ms;`,
    `    --palate-duration-stage: 0ms;`,
    `  }`,
    `}`
  ];

  return `${lines.join("\n").replace(/\u2014/g, ", ")}\n`;
}

/**
 * Formats a synthesized DesignIR into a Tailwind v4 `@theme` CSS block.
 */
export function formatTailwindV4Theme(result: SynthesizedThemeResult): string {
  const { ir } = result;
  const p = ir.visual.palette;
  const r = ir.visual.surfaceTreatment.radiiByRole;
  const f = ir.typography.families;
  const m = ir.motion;
  const curve = formatCurveCss(m.curves.primary);
  const displayStack = f.display
    ? formatFontStack(f.display.name, f.display.fallbacks)
    : formatFontStack(f.sans.name, f.sans.fallbacks);

  const lines: string[] = [
    `/* Palate Tailwind v4 theme (${ir.visual.polarity}, ${result.posteriorComparisons} calibration comparison(s)) */`,
    `@theme {`,
    `  --color-ground: ${p.ground.hex};`,
    `  --color-surface: ${p.surface.hex};`,
    `  --color-elevated: ${p.elevated.hex};`,
    `  --color-ink: ${p.ink.hex};`,
    `  --color-ink-secondary: ${p.inkSecondary.hex};`,
    `  --color-ink-muted: ${p.inkMuted.hex};`,
    `  --color-hairline: ${p.hairline.hex};`,
    `  --color-accent: ${p.accent.hex};`,
    `  --color-accent-muted: ${p.accentMuted.hex};`,
    `  --color-danger: ${p.danger.hex};`,
    `  --color-warning: ${p.warning.hex};`,
    `  --color-success: ${p.success.hex};`,
    ``,
    `  --font-display: ${displayStack};`,
    `  --font-sans: ${formatFontStack(f.sans.name, f.sans.fallbacks)};`,
    `  --font-mono: ${formatFontStack(f.mono.name, f.mono.fallbacks)};`,
    ``,
    `  --radius-panel: ${r.panel ?? 8}px;`,
    `  --radius-inner: ${r.inner ?? 4}px;`,
    `  --radius-control: ${r.control ?? 6}px;`,
    `  --radius-badge: ${r.badge ?? 999}px;`,
    ``,
    `  --spacing-grid: ${ir.layout.grid.baseUnitPx}px;`,
    `  --spacing-pad: ${ir.layout.grid.containerPaddingPx}px;`,
    `  --spacing-gap: ${ir.layout.grid.columnGapPx}px;`,
    ``,
    `  --ease-standard: ${curve};`,
    `}`
  ];

  return `${lines.join("\n").replace(/\u2014/g, ", ")}\n`;
}
