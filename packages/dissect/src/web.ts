import {
  parseDesignIR,
  type BehaviourDimension,
  type CodeTraits,
  type ColorToken,
  type CombinationsLayer,
  type ComponentsDimension,
  type DesignIR,
  type ExemplarNode,
  type Facets,
  type FontFamilySpec,
  type GridUnit,
  type HapticsDimension,
  type InformationDimension,
  type LayoutDimension,
  type License,
  type MotionDimension,
  type MotionTelemetry,
  type PerceptualFieldMetrics,
  type PerceptualVector,
  type PracticeLayer,
  type QualityLayer,
  type RuleNode,
  type SoundDimension,
  type Standing,
  type TypographyDimension,
  type VisualDimension,
  type VoiceDimension,
  type ZLayer
} from "@palate/ir";
import {
  analyzeMotionCurve,
  deriveTintedBorder,
  hexToOklch,
  oklchToHex,
  type CopySlotSample
} from "@palate/solver";
import { computeVoiceStats } from "./voiceStats.js";

export interface WebDissectionInput {
  id: string;
  sourceId: string;
  name: string;
  url?: string;
  handle?: string;
  kind?: "live_site" | "case_study" | "repo";
  standing?: Standing;
  license?: License;
  notes?: string;
  colors: {
    ground: string;
    ink: string;
    accent: string;
    surface?: string;
    elevated?: string;
    inkSecondary?: string;
    inkMuted?: string;
    hairline?: string;
    accentMuted?: string;
    danger?: string;
    warning?: string;
    success?: string;
  };
  radiiByRole?: Record<string, number>;
  cornerStrategy?: string;
  elevationModel?: string;
  hairlineWidthPx?: number;
  families?: {
    display?: FontFamilySpec;
    sans: FontFamilySpec;
    serif?: FontFamilySpec;
    mono: FontFamilySpec;
  };
  hierarchyMode?: string;
  typeSizes?: Partial<Record<"display" | "h1" | "h2" | "h3" | "lead" | "body" | "ui" | "mono", number>>;
  typeWeights?: Partial<Record<"display" | "h1" | "h2" | "h3" | "lead" | "body" | "ui" | "mono", number>>;
  topology?: string;
  grid?: {
    columns: number;
    columnGapPx: number;
    maxContentWidthPx: number;
    railWidthPx?: number;
    marginWidthPx?: number;
    containerPaddingPx: number;
    baseUnitPx: GridUnit;
  };
  spacingScalePx?: number[];
  zLayers?: ZLayer[];
  invariants?: LayoutDimension["invariants"];
  components?: ComponentsDimension;
  curves?: Record<string, [number, number, number, number]>;
  durationsMs?: MotionDimension["durationsMs"];
  spatialChoreography?: MotionDimension["spatialChoreography"];
  voiceRegister?: string;
  casingBySlot?: VoiceDimension["casingBySlot"];
  punctuation?: VoiceDimension["punctuation"];
  lexicalBounds?: VoiceDimension["lexicalBounds"];
  uiStrings?: CopySlotSample[];
  exemplars?: ExemplarNode[];
  rules?: RuleNode[];
  information?: InformationDimension;
  behaviour?: BehaviourDimension;
  sound?: SoundDimension;
  haptics?: HapticsDimension;
  combinations?: CombinationsLayer;
  quality?: QualityLayer;
  practice?: PracticeLayer;
  facets?: Facets;
  codeTraits?: CodeTraits;
  perceptualField?: PerceptualFieldMetrics;
  perceptualVector?: PerceptualVector;
  motionTelemetry?: MotionTelemetry;
}

function makeColor(hex: string, epistemic: "measured" | "inferred"): ColorToken {
  const clean = hex.trim().toLowerCase();
  const normHex =
    clean.length === 4
      ? `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`
      : clean.slice(0, 7);
  return {
    hex: normHex,
    oklch: hexToOklch(normHex),
    alpha: 1,
    epistemic
  };
}

function deriveMixedColor(baseHex: string, targetL: number, targetC?: number): ColorToken {
  const [, c, h] = hexToOklch(baseHex);
  const clampedL = Math.max(0.04, Math.min(0.98, targetL));
  const oklch: [number, number, number] = [clampedL, targetC ?? c, h];
  return {
    hex: oklchToHex(oklch),
    oklch,
    alpha: 1,
    epistemic: "inferred"
  };
}

export function dissectWebSnapshot(input: WebDissectionInput): DesignIR {
  const ground = makeColor(input.colors.ground, "measured");
  const ink = makeColor(input.colors.ink, "measured");
  const accent = makeColor(input.colors.accent, "measured");
  const isDark = ground.oklch[0] < 0.5;

  const surface = input.colors.surface
    ? makeColor(input.colors.surface, "measured")
    : deriveMixedColor(ground.hex, isDark ? ground.oklch[0] + 0.045 : ground.oklch[0] - 0.025);
  const elevated = input.colors.elevated
    ? makeColor(input.colors.elevated, "measured")
    : deriveMixedColor(ground.hex, isDark ? ground.oklch[0] + 0.085 : 1.0, 0.002);
  const inkSecondary = input.colors.inkSecondary
    ? makeColor(input.colors.inkSecondary, "measured")
    : deriveMixedColor(ink.hex, isDark ? 0.78 : 0.38, 0.004);
  const inkMuted = input.colors.inkMuted
    ? makeColor(input.colors.inkMuted, "measured")
    : deriveMixedColor(ink.hex, isDark ? 0.6 : 0.54, 0.004);
  const hairline = input.colors.hairline
    ? makeColor(input.colors.hairline, "measured")
    : { ...deriveTintedBorder(surface.hex), alpha: 1, epistemic: "inferred" as const };
  const accentMuted = input.colors.accentMuted
    ? makeColor(input.colors.accentMuted, "measured")
    : deriveMixedColor(accent.hex, isDark ? 0.3 : 0.82, Math.min(0.06, accent.oklch[1] * 0.45));

  const danger = makeColor(input.colors.danger ?? (isDark ? "#ff6b6b" : "#b53a2a"), input.colors.danger ? "measured" : "inferred");
  const warning = makeColor(input.colors.warning ?? (isDark ? "#f0b429" : "#9c6b1c"), input.colors.warning ? "measured" : "inferred");
  const success = makeColor(input.colors.success ?? (isDark ? "#4ade80" : "#386a34"), input.colors.success ? "measured" : "inferred");

  const primaryCurve = input.curves?.primary ?? [0.22, 1, 0.36, 1];
  const curves: MotionDimension["curves"] = {
    primary: { kind: "cubic_bezier", value: primaryCurve, epistemic: input.curves?.primary ? "measured" : "inferred" }
  };
  if (input.curves) {
    for (const [name, tuple] of Object.entries(input.curves)) {
      curves[name] = { kind: "cubic_bezier", value: tuple, epistemic: "measured" };
    }
  }
  const kin = analyzeMotionCurve(curves.primary!);

  const bodySize = input.typeSizes?.body ?? 15;
  const h1Size = input.typeSizes?.h1 ?? 32;
  const displaySize = input.typeSizes?.display ?? Math.max(h1Size + 12, 44);
  const h2Size = input.typeSizes?.h2 ?? 22;
  const h3Size = input.typeSizes?.h3 ?? 17;
  const uiSize = input.typeSizes?.ui ?? 13;
  const monoSize = input.typeSizes?.mono ?? 12;

  const families = input.families ?? {
    sans: { name: "Geist", fallbacks: ["Inter", "-apple-system", "sans-serif"], classification: "neo_grotesque" },
    mono: { name: "Geist Mono", fallbacks: ["ui-monospace", "monospace"], classification: "technical_mono" }
  };

  const visual: VisualDimension = {
    polarity: isDark ? "dark" : "light",
    palette: {
      ground,
      surface,
      elevated,
      ink,
      inkSecondary,
      inkMuted,
      hairline,
      accent,
      accentMuted,
      danger,
      warning,
      success
    },
    pairs: [
      { id: "pair:ink-ground", fgRole: "ink", bgRole: "ground", usage: "body", minApcaLc: 75 },
      { id: "pair:secondary-ground", fgRole: "inkSecondary", bgRole: "ground", usage: "ui", minApcaLc: 55 },
      { id: "pair:accent-surface", fgRole: "accent", bgRole: "surface", usage: "accent_on_surface", minApcaLc: 45 }
    ],
    surfaceTreatment: {
      elevationModel: input.elevationModel ?? "flat_hairline",
      hairlineWidthPx: input.hairlineWidthPx ?? 1,
      cornerStrategy: input.cornerStrategy ?? "role_laddered",
      radiiByRole: input.radiiByRole ?? { button: 8, panel: 12, badge: 999 },
      gridUnitPx: input.grid?.baseUnitPx ?? 4
    }
  };

  const typography: TypographyDimension = {
    families,
    hierarchyMode: input.hierarchyMode ?? "editorial_flat",
    roles: {
      display: { familyRole: families.display ? "display" : "sans", sizePx: displaySize, lineHeightPx: Math.round(displaySize * 1.12), weight: input.typeWeights?.display ?? 400, letterSpacingEm: -0.025, epistemic: input.typeSizes?.display ? "measured" : "inferred" },
      h1: { familyRole: families.serif ? "serif" : "sans", sizePx: h1Size, lineHeightPx: Math.round(h1Size * 1.2), weight: input.typeWeights?.h1 ?? 500, letterSpacingEm: -0.02, epistemic: input.typeSizes?.h1 ? "measured" : "inferred" },
      h2: { familyRole: "sans", sizePx: h2Size, lineHeightPx: Math.round(h2Size * 1.25), weight: input.typeWeights?.h2 ?? 500, letterSpacingEm: -0.01, epistemic: input.typeSizes?.h2 ? "measured" : "inferred" },
      h3: { familyRole: "sans", sizePx: h3Size, lineHeightPx: Math.round(h3Size * 1.3), weight: input.typeWeights?.h3 ?? 500, letterSpacingEm: 0, epistemic: input.typeSizes?.h3 ? "measured" : "inferred" },
      lead: { familyRole: "sans", sizePx: input.typeSizes?.lead ?? bodySize + 2, lineHeightPx: Math.round((input.typeSizes?.lead ?? bodySize + 2) * 1.45), weight: 400, letterSpacingEm: 0, epistemic: "inferred" },
      body: { familyRole: "sans", sizePx: bodySize, lineHeightPx: Math.round(bodySize * 1.5), weight: input.typeWeights?.body ?? 400, letterSpacingEm: 0, maxMeasureCh: 68, epistemic: input.typeSizes?.body ? "measured" : "inferred" },
      ui: { familyRole: "sans", sizePx: uiSize, lineHeightPx: Math.round(uiSize * 1.35), weight: input.typeWeights?.ui ?? 500, letterSpacingEm: 0, epistemic: input.typeSizes?.ui ? "measured" : "inferred" },
      mono: { familyRole: "mono", sizePx: monoSize, lineHeightPx: Math.round(monoSize * 1.4), weight: input.typeWeights?.mono ?? 400, letterSpacingEm: 0, epistemic: input.typeSizes?.mono ? "measured" : "inferred" },
      caption: { familyRole: "sans", sizePx: Math.max(11, uiSize - 1), lineHeightPx: Math.round(Math.max(11, uiSize - 1) * 1.35), weight: 400, letterSpacingEm: 0, epistemic: "inferred" }
    }
  };

  const layout: LayoutDimension = {
    topology: input.topology ?? "canvas_hud",
    grid: input.grid ?? {
      columns: 12,
      columnGapPx: 24,
      maxContentWidthPx: 1280,
      containerPaddingPx: 24,
      baseUnitPx: 4
    },
    spacingScalePx: input.spacingScalePx ?? [0, 4, 8, 12, 16, 24, 32, 48, 64],
    zLayers: input.zLayers ?? [
      { name: "base", zIndex: 1, positioning: "static", pointerEvents: "auto" },
      { name: "overlay", zIndex: 20, positioning: "fixed", pointerEvents: "auto" }
    ],
    invariants: input.invariants ?? {
      singlePrimarySurface: true,
      containerlessFigures: true,
      noNestedCards: true
    }
  };

  const voice: VoiceDimension = {
    register: input.voiceRegister ?? "systems_frontier",
    casingBySlot: input.casingBySlot ?? {
      control: "title_case",
      heading: "title_case",
      telemetry: "title_case",
      body: "sentence_case"
    },
    punctuation: input.punctuation ?? {
      allowExclamation: false,
      allowEmDash: false,
      separatorGlyph: "none",
      bracketFraming: false
    },
    lexicalBounds: input.lexicalBounds ?? {
      maxControlWords: 3,
      maxHeadingWords: 7,
      bannedFillerPatterns: ["please", "sorry", "maybe"],
      requiredStructureNotes: ["Plain concise English"]
    },
    measuredStats: input.uiStrings ? computeVoiceStats(input.uiStrings) : undefined
  };

  const now = new Date().toISOString();

  return parseDesignIR({
    schemaVersion: "palate.ir/v3",
    id: input.id,
    name: input.name,
    source: {
      id: input.sourceId,
      kind: input.kind ?? "live_site",
      name: input.name,
      url: input.url,
      handle: input.handle,
      capturedAt: now,
      license: input.license ?? { spdx: "Proprietary-Reference-Only", redistribution: "restricted" },
      standing: input.standing ?? "taste",
      notes: input.notes
    },
    visual,
    typography,
    layout,
    components: input.components ?? {
      button: {
        role: "button",
        anatomyParts: ["container", "label"],
        heightPx: 32,
        paddingX: 12,
        paddingY: 8,
        radiusRole: "button",
        borderStyle: "hairline",
        states: {
          rest: "surface fill",
          hover: "subtle wash",
          active: "scale 0.99",
          focus: "2px visible ring",
          disabled: "opacity 0.4"
        },
        variants: ["primary", "quiet"],
        antiPatterns: ["drop_shadow"]
      }
    },
    motion: {
      curves,
      durationsMs: input.durationsMs ?? { micro: 120, control: 180, panel: 220, stage: 320 },
      energy: {
        peakVelocity: kin.peakVelocity,
        peakAcceleration: kin.peakAcceleration,
        hasOvershoot: kin.hasOvershoot,
        staggerMs: 0,
        energyBand: kin.energyBand
      },
      spatialChoreography: input.spatialChoreography
    },
    voice,
    information: input.information,
    behaviour: input.behaviour,
    sound: input.sound ?? { enabled: false, evidenceStatus: "open", epistemic: "inferred" },
    haptics: input.haptics ?? { enabled: false, evidenceStatus: "open", epistemic: "inferred" },
    combinations: input.combinations,
    quality: input.quality,
    practice: input.practice,
    facets: input.facets ?? {
      time: { recordedAt: now },
      provenance: {
        sourceId: input.sourceId,
        kind: input.kind ?? "live_site",
        ownership: input.kind === "repo" ? "owner" : "third_party",
        measurement: input.kind === "repo" ? "code_static" : "rendered_dom",
        license: input.license ?? { spdx: "Proprietary-Reference-Only", redistribution: "restricted" },
        independenceGroup: `grp:${input.sourceId}`
      },
      occasion: {
        productType: "general",
        platform: "web",
        theme: isDark ? "dark" : "light",
        moment: "rest",
        surface: "primary"
      },
      formFactor: {
        primary: "laptop",
        supported: ["laptop", "monitor"]
      }
    },
    codeTraits: input.codeTraits,
    perceptualField: input.perceptualField,
    perceptualVector: input.perceptualVector,
    motionTelemetry: input.motionTelemetry,
    exemplars: input.exemplars ?? [],
    rules: input.rules ?? []
  });
}
