import { z } from "zod";
import {
  MotionTelemetrySchema,
  PerceptualFieldMetricsSchema,
  PerceptualVectorSchema,
  SafeDescriptorSchema
} from "./trajectory.js";

const LOCAL_PATH_PATTERN = /(^\/Users\/|^\/home\/|^\/var\/|^[A-Za-z]:\\)/;

export const OntologyLayerIdSchema = z.enum([
  "dimensions",
  "combinations",
  "quality",
  "practice",
  "facet"
]);
export type OntologyLayerId = z.infer<typeof OntologyLayerIdSchema>;

export const EpistemicSchema = z.enum(["measured", "inferred"]);
export type Epistemic = z.infer<typeof EpistemicSchema>;

export const EvidenceStatusSchema = z.enum(["measured", "inferred", "open"]);
export type EvidenceStatus = z.infer<typeof EvidenceStatusSchema>;

export const StandingSchema = z.enum(["taste", "record_only", "superseded"]);
export type Standing = z.infer<typeof StandingSchema>;

export const DimensionNameSchema = z.enum([
  "visual",
  "typography",
  "layout",
  "components",
  "motion",
  "voice"
]);
export type DimensionName = z.infer<typeof DimensionNameSchema>;

/**
 * Canonical descriptor suggestions for open extensible paradigm fields.
 * Schemas accept any non-empty safe descriptor so novel WebGPU, spatial,
 * or future UI paradigms never fail validation.
 */
export const CANONICAL_FORM_FACTORS = [
  "phone",
  "tablet",
  "laptop",
  "monitor",
  "tv",
  "watch",
  "car",
  "headset"
] as const;

export const CANONICAL_TOPOLOGIES = [
  "scroll_stage_hud",
  "tufte_three_track",
  "sidebar_docs",
  "split_workspace",
  "canvas_hud"
] as const;

export const CANONICAL_ELEVATION_MODELS = [
  "flat_hairline",
  "shadow_ring",
  "glass",
  "isometric_shaded"
] as const;

export const CANONICAL_VOICE_REGISTERS = [
  "telemetry_technical",
  "editorial_workshop",
  "systems_frontier",
  "casual_human"
] as const;

export const FormFactorSchema = SafeDescriptorSchema;
export type FormFactor = z.infer<typeof FormFactorSchema>;

export const RuleKindSchema = SafeDescriptorSchema;
export type RuleKind = z.infer<typeof RuleKindSchema>;

export const CodeCheckIdSchema = z.enum([
  "no_gradients",
  "no_shadows",
  "no_middle_dots",
  "no_all_caps",
  "no_widened_tracking",
  "no_backdrop_blur",
  "no_em_dash",
  "no_side_stripes",
  "no_springs",
  "no_emoji",
  "honor_reduced_motion",
  "pills_for_controls",
  "hairline_dividers",
  "dark_mode",
  "allow_zoom",
  "tabular_nums"
]);
export type CodeCheckId = z.infer<typeof CodeCheckIdSchema>;

export const LicenseSchema = z.object({
  spdx: z.string().min(1),
  redistribution: z.enum(["permissive", "restricted", "unlicensed", "owner"])
});
export type License = z.infer<typeof LicenseSchema>;

const SafeUrlSchema = z
  .string()
  .url()
  .refine((v) => !LOCAL_PATH_PATTERN.test(v), "Local filesystem paths are forbidden in source URLs");

const SafeHandleSchema = z
  .string()
  .min(1)
  .refine((v) => !LOCAL_PATH_PATTERN.test(v), "Local filesystem paths are forbidden in source handles");

export const SourceRecordSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["live_site", "case_study", "repo", "skill", "session", "composite"]),
  name: z.string().min(1),
  url: SafeUrlSchema.optional(),
  handle: SafeHandleSchema.optional(),
  capturedAt: z.string().min(1),
  license: LicenseSchema,
  standing: StandingSchema,
  supersededBy: z.string().optional(),
  notes: z.string().optional()
});
export type SourceRecord = z.infer<typeof SourceRecordSchema>;

export const OklchTupleSchema = z.tuple([
  z.number().min(0).max(1),
  z.number().min(0).max(0.5),
  z.number().min(0).lt(360)
]);
export type OklchTuple = z.infer<typeof OklchTupleSchema>;

export const HexColorSchema = z
  .string()
  .regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "Expected 6 or 8 digit hex");

export const ColorTokenSchema = z.object({
  hex: HexColorSchema,
  oklch: OklchTupleSchema,
  alpha: z.number().min(0).max(1),
  epistemic: EpistemicSchema
});
export type ColorToken = z.infer<typeof ColorTokenSchema>;

export const PaletteRoleSchema = z.enum([
  "ground",
  "surface",
  "elevated",
  "ink",
  "inkSecondary",
  "inkMuted",
  "hairline",
  "accent",
  "accentMuted",
  "danger",
  "warning",
  "success"
]);
export type PaletteRole = z.infer<typeof PaletteRoleSchema>;

export const PaletteSchema = z.object({
  ground: ColorTokenSchema,
  surface: ColorTokenSchema,
  elevated: ColorTokenSchema,
  ink: ColorTokenSchema,
  inkSecondary: ColorTokenSchema,
  inkMuted: ColorTokenSchema,
  hairline: ColorTokenSchema,
  accent: ColorTokenSchema,
  accentMuted: ColorTokenSchema,
  danger: ColorTokenSchema,
  warning: ColorTokenSchema,
  success: ColorTokenSchema
});
export type Palette = z.infer<typeof PaletteSchema>;

export const ContrastPairSchema = z.object({
  id: z.string().min(1),
  fgRole: PaletteRoleSchema,
  bgRole: PaletteRoleSchema,
  usage: SafeDescriptorSchema,
  minApcaLc: z.number().min(15).max(105)
});
export type ContrastPair = z.infer<typeof ContrastPairSchema>;

export const GridUnitSchema = z.union([z.literal(2), z.literal(4)]);
export type GridUnit = z.infer<typeof GridUnitSchema>;

export const StrokeStyleSchema = z.object({
  widthPx: z.number().min(0).max(8),
  borderTintMatchesFillHue: z.boolean().default(true),
  dividerPolicy: SafeDescriptorSchema.default("hairline")
});
export type StrokeStyle = z.infer<typeof StrokeStyleSchema>;

export const DepthTreatmentSchema = z.object({
  shadowBlurPx: z.number().min(0).max(160).default(0),
  shadowOpacity: z.number().min(0).max(1).default(0),
  backdropBlurPx: z.number().min(0).max(120).default(0),
  glassSurfaceCount: z.number().int().min(0).default(0),
  opacityLevels: z.array(z.number().min(0).max(1)).optional()
});
export type DepthTreatment = z.infer<typeof DepthTreatmentSchema>;

export const VisualDimensionSchema = z.object({
  polarity: z.enum(["light", "dark", "adaptive"]),
  palette: PaletteSchema,
  pairs: z.array(ContrastPairSchema).min(1),
  surfaceTreatment: z.object({
    elevationModel: SafeDescriptorSchema,
    hairlineWidthPx: z.number().min(0).max(4),
    cornerStrategy: SafeDescriptorSchema,
    radiiByRole: z.record(z.string(), z.number().min(0)),
    gridUnitPx: GridUnitSchema,
    radiusSetPx: z.array(z.number().min(0)).optional(),
    strokeStyle: StrokeStyleSchema.optional(),
    depth: DepthTreatmentSchema.optional(),
    controlSizePx: z.number().positive().optional(),
    roundnessRatio: z.number().min(0).max(1).optional()
  })
});
export type VisualDimension = z.infer<typeof VisualDimensionSchema>;

export const FontFamilySpecSchema = z.object({
  name: z.string().min(1),
  fallbacks: z.array(z.string().min(1)).min(1),
  classification: SafeDescriptorSchema
});
export type FontFamilySpec = z.infer<typeof FontFamilySpecSchema>;

export const TypeRoleSpecSchema = z.object({
  familyRole: z.enum(["display", "sans", "serif", "mono"]),
  sizePx: z.number().positive(),
  lineHeightPx: z.number().positive(),
  weight: z.number().int().min(100).max(900),
  letterSpacingEm: z.number().min(-0.2).max(0.4),
  textTransform: z.enum(["none", "uppercase", "lowercase", "capitalize"]).optional(),
  maxMeasureCh: z.number().min(20).max(140).optional(),
  epistemic: EpistemicSchema
});
export type TypeRoleSpec = z.infer<typeof TypeRoleSpecSchema>;

export const TypographyDimensionSchema = z.object({
  families: z.object({
    display: FontFamilySpecSchema.optional(),
    sans: FontFamilySpecSchema,
    serif: FontFamilySpecSchema.optional(),
    mono: FontFamilySpecSchema
  }),
  hierarchyMode: SafeDescriptorSchema,
  roles: z.object({
    display: TypeRoleSpecSchema,
    h1: TypeRoleSpecSchema,
    h2: TypeRoleSpecSchema,
    h3: TypeRoleSpecSchema,
    lead: TypeRoleSpecSchema,
    body: TypeRoleSpecSchema,
    ui: TypeRoleSpecSchema,
    mono: TypeRoleSpecSchema,
    caption: TypeRoleSpecSchema
  })
});
export type TypographyDimension = z.infer<typeof TypographyDimensionSchema>;

export const ZLayerSchema = z.object({
  name: z.string().min(1),
  zIndex: z.number().int(),
  positioning: z.enum(["static", "sticky", "fixed", "absolute"]),
  pointerEvents: z.enum(["auto", "none"])
});
export type ZLayer = z.infer<typeof ZLayerSchema>;

export const LayoutDimensionSchema = z.object({
  topology: SafeDescriptorSchema,
  grid: z.object({
    columns: z.number().int().min(1).max(24),
    columnGapPx: z.number().min(0),
    maxContentWidthPx: z.number().positive(),
    railWidthPx: z.number().positive().optional(),
    marginWidthPx: z.number().positive().optional(),
    containerPaddingPx: z.number().min(0),
    baseUnitPx: GridUnitSchema
  }),
  spacingScalePx: z.array(z.number().nonnegative()).min(1),
  zLayers: z.array(ZLayerSchema),
  invariants: z.object({
    singlePrimarySurface: z.boolean(),
    containerlessFigures: z.boolean(),
    noNestedCards: z.boolean(),
    maxScrollToViewportRatio: z.number().positive().optional()
  })
});
export type LayoutDimension = z.infer<typeof LayoutDimensionSchema>;

export const ComponentRecipeSchema = z.object({
  role: z.string().min(1),
  anatomyParts: z.array(z.string().min(1)).min(1),
  heightPx: z.number().positive(),
  paddingX: z.number().nonnegative(),
  paddingY: z.number().nonnegative(),
  radiusRole: z.string().min(1),
  borderStyle: SafeDescriptorSchema,
  states: z.object({
    rest: z.string().min(1),
    hover: z.string().min(1),
    active: z.string().min(1),
    focus: z.string().min(1),
    disabled: z.string().min(1)
  }),
  variants: z.array(z.string().min(1)).min(1),
  antiPatterns: z.array(z.string().min(1))
});
export type ComponentRecipe = z.infer<typeof ComponentRecipeSchema>;

export const ComponentsDimensionSchema = z.record(z.string(), ComponentRecipeSchema);
export type ComponentsDimension = z.infer<typeof ComponentsDimensionSchema>;

export const MotionCurveSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("cubic_bezier"),
    value: z.tuple([z.number().min(0).max(1), z.number(), z.number().min(0).max(1), z.number()]),
    epistemic: EpistemicSchema
  }),
  z.object({
    kind: z.literal("spring"),
    stiffness: z.number().positive(),
    damping: z.number().positive(),
    mass: z.number().positive(),
    epistemic: EpistemicSchema
  })
]);
export type MotionCurve = z.infer<typeof MotionCurveSchema>;

export const ScrollChapterSchema = z.object({
  id: z.string().min(1),
  progressRange: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]),
  playbackMode: SafeDescriptorSchema,
  camera: z
    .object({
      position: z.tuple([z.number(), z.number(), z.number()]),
      target: z.tuple([z.number(), z.number(), z.number()]),
      fov: z.number().positive().max(120)
    })
    .optional(),
  clipPathMode: SafeDescriptorSchema.optional(),
  interactiveSignals: z.array(z.string())
});
export type ScrollChapter = z.infer<typeof ScrollChapterSchema>;

export const MotionDimensionSchema = z.object({
  curves: z.record(z.string(), MotionCurveSchema),
  durationsMs: z.object({
    micro: z.number().nonnegative(),
    control: z.number().nonnegative(),
    panel: z.number().nonnegative(),
    stage: z.number().nonnegative()
  }),
  energy: z.object({
    peakVelocity: z.number().nonnegative(),
    peakAcceleration: z.number().nonnegative(),
    hasOvershoot: z.boolean(),
    staggerMs: z.number().nonnegative(),
    energyBand: z.enum(["still", "restrained", "kinetic", "expressive"])
  }),
  spatialChoreography: z
    .object({
      engine: SafeDescriptorSchema,
      timelineModel: SafeDescriptorSchema,
      scrollViewportRatio: z.number().positive().optional(),
      sharedMathModel: z.boolean(),
      reducedMotionFallback: SafeDescriptorSchema,
      chapters: z.array(ScrollChapterSchema)
    })
    .optional()
});
export type MotionDimension = z.infer<typeof MotionDimensionSchema>;

export const CasingRuleSchema = z.enum([
  "title_case",
  "sentence_case",
  "uppercase",
  "lowercase",
  "bracketed_lower"
]);
export type CasingRule = z.infer<typeof CasingRuleSchema>;

export const VoiceDimensionSchema = z.object({
  register: SafeDescriptorSchema,
  casingBySlot: z.object({
    control: CasingRuleSchema,
    heading: CasingRuleSchema,
    telemetry: CasingRuleSchema,
    body: CasingRuleSchema
  }),
  punctuation: z.object({
    allowExclamation: z.boolean(),
    allowEmDash: z.boolean(),
    separatorGlyph: z.enum(["·", "/", "|", "none"]),
    bracketFraming: z.boolean()
  }),
  lexicalBounds: z.object({
    maxControlWords: z.number().int().positive(),
    maxHeadingWords: z.number().int().positive(),
    bannedFillerPatterns: z.array(z.string()),
    requiredStructureNotes: z.array(z.string())
  }),
  measuredStats: z
    .object({
      sampleCount: z.number().int().nonnegative(),
      wordCount: z.number().int().nonnegative(),
      avgLabelWords: z.number().nonnegative(),
      uppercaseRatio: z.number().min(0).max(1),
      titleCaseRatio: z.number().min(0).max(1),
      sentenceCaseRatio: z.number().min(0).max(1),
      lowercaseRatio: z.number().min(0).max(1),
      exclamationCount: z.number().int().nonnegative(),
      emDashCount: z.number().int().nonnegative()
    })
    .optional()
});
export type VoiceDimension = z.infer<typeof VoiceDimensionSchema>;

export const InformationDimensionSchema = z.object({
  organisation: z.object({
    singlePrimarySurface: z.boolean(),
    maxTopLevelSections: z.number().int().min(1).max(16),
    hideInternalMachinery: z.boolean(),
    redundancyPolicy: SafeDescriptorSchema
  }),
  hierarchy: z.object({
    headingLevels: z.array(z.number().int().min(1).max(6)).min(1),
    monotonicHeadings: z.boolean(),
    primaryContentFirst: z.boolean(),
    glanceableReadouts: z.boolean(),
    indentationDriven: z.boolean()
  }),
  navigation: z.object({
    globalNavStyle: SafeDescriptorSchema,
    wayBackPresent: z.boolean(),
    searchFirst: z.boolean(),
    maxNavItems: z.number().int().min(0).max(20)
  }),
  disclosure: z.object({
    progressiveOnDemand: z.boolean(),
    inspectSurface: SafeDescriptorSchema,
    defaultCollapsed: z.boolean(),
    annotationsAtRest: z.boolean()
  }),
  dataDisplay: z.object({
    tabularNumbers: z.boolean(),
    containerlessCharts: z.boolean(),
    maxMetricsPerGroup: z.number().int().min(1).max(24),
    epistemic: EpistemicSchema
  })
});
export type InformationDimension = z.infer<typeof InformationDimensionSchema>;

export const InteractiveStateNameSchema = z.enum([
  "rest",
  "hover",
  "focus",
  "pressed",
  "selected",
  "disabled",
  "loading",
  "empty",
  "error"
]);
export type InteractiveStateName = z.infer<typeof InteractiveStateNameSchema>;

export const BehaviourDimensionSchema = z.object({
  states: z.object({
    requiredInteractiveStates: z.array(InteractiveStateNameSchema).min(1),
    sharedStateGrammar: z.boolean(),
    focusVisibleStyle: z.string().min(1),
    loadingPattern: SafeDescriptorSchema
  }),
  input: z.object({
    primaryModalities: z.array(SafeDescriptorSchema).min(1),
    keyboardShortcuts: z.boolean(),
    directManipulation: z.boolean(),
    minHitTargetPx: z.number().positive()
  }),
  feedback: z.object({
    confirmationStyle: SafeDescriptorSchema,
    undoSupported: z.boolean(),
    soundFeedback: z.boolean(),
    hapticFeedback: z.boolean()
  }),
  flow: z.object({
    linearStepsMax: z.number().int().positive().optional(),
    preserveReadingPosition: z.boolean(),
    entryDefaultAction: z.string().min(1)
  }),
  modelOutput: z.object({
    streaming: z.boolean(),
    showTelemetryInConsumer: z.boolean(),
    showTelemetryInDevTool: z.boolean(),
    showCitations: z.boolean(),
    showConfidence: z.boolean(),
    fallbackBehavior: z.string().min(1)
  }),
  agency: z.object({
    autonomyLevel: SafeDescriptorSchema,
    requiresApprovalForDestructive: z.boolean(),
    toolUseVisibility: SafeDescriptorSchema,
    reversibleActions: z.boolean()
  })
});
export type BehaviourDimension = z.infer<typeof BehaviourDimensionSchema>;

export const SoundDimensionSchema = z.object({
  enabled: z.boolean(),
  evidenceStatus: EvidenceStatusSchema.default("open"),
  loudnessLufs: z.number().min(-60).max(0).optional(),
  durationRangeMs: z.tuple([z.number().nonnegative(), z.number().nonnegative()]).optional(),
  pitchRegister: SafeDescriptorSchema.optional(),
  timbre: z.string().optional(),
  epistemic: EpistemicSchema
});
export type SoundDimension = z.infer<typeof SoundDimensionSchema>;

export const HapticsDimensionSchema = z.object({
  enabled: z.boolean(),
  evidenceStatus: EvidenceStatusSchema.default("open"),
  intensity: z.number().min(0).max(1).optional(),
  sharpness: z.number().min(0).max(1).optional(),
  pulseDurationMs: z.number().nonnegative().optional(),
  eventTypes: z.array(SafeDescriptorSchema).optional(),
  epistemic: EpistemicSchema
});
export type HapticsDimension = z.infer<typeof HapticsDimensionSchema>;

export const CustomPairRuleSchema = z.object({
  id: z.string().min(1),
  anchor: z.string().min(1),
  dependent: z.string().min(1),
  relation: z.enum(["goes_with", "avoid"]),
  lift: z.number().positive().optional(),
  epistemic: EpistemicSchema
});
export type CustomPairRule = z.infer<typeof CustomPairRuleSchema>;

export const CombinationsLayerSchema = z.object({
  pairing: z.object({
    borderTintMatchesFillHue: z.boolean(),
    numericUsesMono: z.boolean(),
    largeTypeLightWeight: z.boolean(),
    smallTypeAvoidLightWeight: z.boolean(),
    smallElementsPillThresholdPx: z.number().positive(),
    noChromaticTextOnDarkNeutral: z.boolean(),
    largeTypeFullContrast: z.boolean(),
    borderLightnessOffset: z.number().min(-1).max(1).optional(),
    customPairs: z.array(CustomPairRuleSchema).optional()
  }),
  proportion: z.object({
    maxPrimariesPerGroup: z.number().int().min(1).max(5),
    maxAccentSharePct: z.number().min(0).max(100),
    maxGlassSharePct: z.number().min(0).max(100),
    minContentSharePct: z.number().min(0).max(100),
    maxDistinctRadii: z.number().int().min(1).max(12)
  }),
  personality: z.object({
    brandCharacter: z.string().min(1),
    energyBand: z.enum(["still", "restrained", "kinetic", "expressive"]),
    signatures: z.array(z.string().min(1)),
    delightMode: SafeDescriptorSchema
  })
});
export type CombinationsLayer = z.infer<typeof CombinationsLayerSchema>;

export const QualityLayerSchema = z.object({
  accessibility: z.object({
    minBodyApcaLc: z.number().min(15).max(105),
    minUiApcaLc: z.number().min(15).max(105),
    minTargetSizePx: z.number().positive(),
    focusVisibleRequired: z.boolean(),
    reducedMotionRequired: z.boolean(),
    allowZoom: z.boolean()
  }),
  coherence: z.object({
    minTokenAdherencePct: z.number().min(0).max(100),
    maxDistinctRadii: z.number().int().min(1).max(12),
    maxFontFamilies: z.number().int().min(1).max(8),
    reuseFirst: z.boolean()
  }),
  craft: z.object({
    forbidClipping: z.boolean(),
    forbidOverlap: z.boolean(),
    hairlinePrecisionPx: z.number().min(0).max(4)
  }),
  systemPreferences: z.object({
    supportsReducedMotion: z.boolean(),
    supportsDarkScheme: z.boolean(),
    supportsHighContrast: z.boolean()
  })
});
export type QualityLayer = z.infer<typeof QualityLayerSchema>;

export const ProcessGateRecordSchema = z.object({
  step: z.number().int().min(1).max(7),
  id: z.string().min(1),
  ontologyNodeId: z.string().min(1),
  status: z.enum(["pass", "fail", "unknown"]),
  evidence: z.string().optional()
});
export type ProcessGateRecord = z.infer<typeof ProcessGateRecordSchema>;

export const PracticeLayerSchema = z.object({
  processStandard: z.object({
    requireMeaningFirst: z.boolean(),
    requireNamedReferences: z.boolean(),
    requireExplicitGeometry: z.boolean(),
    requireRealSizeContextTest: z.boolean(),
    requireFamilyFitCheck: z.boolean(),
    requireTraceableProvenance: z.boolean(),
    requireOptionsWithTradeoffs: z.boolean(),
    scopeOfChangeStrict: z.boolean(),
    reuseFirst: z.boolean()
  }),
  sessionGates: z.array(ProcessGateRecordSchema).default([])
});
export type PracticeLayer = z.infer<typeof PracticeLayerSchema>;

export const FacetsSchema = z.object({
  time: z.object({
    occurredAt: z.string().optional(),
    recordedAt: z.string().min(1),
    validFrom: z.string().optional(),
    validUntil: z.string().optional(),
    supersededAt: z.string().optional()
  }),
  provenance: z.object({
    sourceId: z.string().min(1),
    kind: SourceRecordSchema.shape.kind,
    ownership: z.enum(["owner", "third_party", "standard", "synthetic"]),
    measurement: SafeDescriptorSchema,
    license: LicenseSchema,
    independenceGroup: z.string().min(1),
    contentHash: z.string().optional()
  }),
  occasion: z.object({
    productType: SafeDescriptorSchema,
    platform: SafeDescriptorSchema,
    theme: z.enum(["light", "dark", "adaptive"]),
    moment: SafeDescriptorSchema,
    surface: z.string().min(1),
    audience: z.string().optional()
  }),
  formFactor: z.object({
    primary: FormFactorSchema,
    supported: z.array(FormFactorSchema).min(1),
    forbidden: z.array(FormFactorSchema).optional()
  })
});
export type Facets = z.infer<typeof FacetsSchema>;

export const CodeTraitsSchema = z.object({
  usesGradients: z.boolean().default(false),
  usesShadows: z.boolean().default(false),
  usesMiddleDots: z.boolean().default(false),
  usesAllCaps: z.boolean().default(false),
  usesWidenedTracking: z.boolean().default(false),
  usesBackdropBlur: z.boolean().default(false),
  usesEmDashInUi: z.boolean().default(false),
  usesColoredSideStripes: z.boolean().default(false),
  usesSprings: z.boolean().default(false),
  usesEmojiInUi: z.boolean().default(false),
  honorsReducedMotion: z.boolean().default(true),
  usesPillControls: z.boolean().default(false),
  usesHairlineDividers: z.boolean().default(false),
  supportsDarkMode: z.boolean().default(false),
  blocksZoom: z.boolean().default(false),
  usesTabularNums: z.boolean().default(false),
  usesTextWrapBalance: z.boolean().default(false),
  usesOklchInCode: z.boolean().default(false),
  detectedHeadingLevels: z.array(z.number().int().min(1).max(6)).optional(),
  detectedStates: z.array(InteractiveStateNameSchema).optional()
});
export type CodeTraits = z.infer<typeof CodeTraitsSchema>;

export const ClaimNodeSchema = z.object({
  id: z.string().min(1),
  sourceId: z.string().min(1),
  ontologyNodeId: z.string().min(1),
  layer: OntologyLayerIdSchema,
  polarity: z.enum(["do", "dont", "prefer"]),
  ruleKind: RuleKindSchema,
  statement: z.string().min(1),
  codeCheckId: CodeCheckIdSchema.optional(),
  scope: z
    .object({
      platform: SafeDescriptorSchema.default("all"),
      surface: z.string().optional(),
      formFactor: FormFactorSchema.optional()
    })
    .optional(),
  independenceGroup: z.string().min(1),
  standing: StandingSchema.default("taste")
});
export type ClaimNode = z.infer<typeof ClaimNodeSchema>;

export const SkillArtifactSchema = z.object({
  sourceId: z.string().min(1),
  name: z.string().min(1),
  license: LicenseSchema,
  independenceGroup: z.string().min(1),
  contentHash: z.string().min(1),
  standing: StandingSchema.default("taste"),
  claims: z.array(ClaimNodeSchema)
});
export type SkillArtifact = z.infer<typeof SkillArtifactSchema>;

export const ProcessSessionLogSchema = z.object({
  id: z.string().min(1),
  unitName: z.string().min(1),
  conceptRationale: z.string().optional(),
  namedReferences: z
    .array(
      z.object({
        name: z.string().min(1),
        borrowed: z.string().min(1),
        rejected: z.string().optional(),
        license: z.string().min(1)
      })
    )
    .default([]),
  explicitGeometryStated: z.boolean().default(false),
  testedContexts: z
    .array(
      z.object({
        sizePx: z.number().positive(),
        theme: z.enum(["light", "dark"]),
        context: z.string().min(1),
        failuresNamed: z.array(z.string()).default([]),
        status: z.enum(["pass", "fail", "unknown"])
      })
    )
    .default([]),
  familyFitChecked: z.boolean().default(false),
  provenanceAnnotated: z.boolean().default(false),
  annotationsHiddenAtRest: z.boolean().default(true),
  optionsPresented: z.number().int().min(0).default(0),
  uncheckedMarkedUnknown: z.boolean().default(true),
  scopeExceeded: z.boolean().default(false),
  reusedExistingPrimitives: z.boolean().default(true)
});
export type ProcessSessionLog = z.infer<typeof ProcessSessionLogSchema>;

export const ExemplarNodeSchema = z.object({
  id: z.string().min(1),
  sourceId: z.string().min(1),
  dimension: DimensionNameSchema,
  ontologyNodeId: z.string().min(1).optional(),
  layer: OntologyLayerIdSchema.optional(),
  name: z.string().min(1),
  archetype: z.string().min(1),
  structuralSignature: z.array(z.string().min(1)).min(1),
  parameterAnchors: z.record(z.string(), z.union([z.number(), z.string()])),
  qualitativeFeel: z.string().min(1),
  antiExemplars: z.array(z.string().min(1)),
  epistemic: EpistemicSchema,
  referenceUrl: SafeUrlSchema.optional()
});
export type ExemplarNode = z.infer<typeof ExemplarNodeSchema>;

export const TypedCheckSpecSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("apca_contrast"), fgRole: PaletteRoleSchema, bgRole: PaletteRoleSchema, minLc: z.number() }),
  z.object({ kind: z.literal("grid_alignment"), baseUnitPx: GridUnitSchema }),
  z.object({ kind: z.literal("radius_budget"), maxDistinctStructural: z.number().int().positive() }),
  z.object({ kind: z.literal("nesting_radius_invariant"), innerRole: z.string(), outerRole: z.string(), paddingPx: z.number().nonnegative() }),
  z.object({ kind: z.literal("no_em_dash") }),
  z.object({ kind: z.literal("no_exclamation") }),
  z.object({ kind: z.literal("max_words"), slot: z.enum(["control", "heading", "telemetry", "body"]), max: z.number().int().positive() }),
  z.object({ kind: z.literal("casing_match"), slot: z.enum(["control", "heading", "telemetry", "body"]), rule: CasingRuleSchema }),
  z.object({ kind: z.literal("forbidden_pattern"), patterns: z.array(z.string().min(1)).min(1) }),
  z.object({ kind: z.literal("z_index_monotonic") }),
  z.object({ kind: z.literal("motion_no_linear_state") }),
  z.object({ kind: z.literal("activity_congruence") }),
  z.object({ kind: z.literal("containerless_figures") }),
  z.object({ kind: z.literal("no_nested_cards") }),
  z.object({ kind: z.literal("one_primary_surface") }),
  z.object({ kind: z.literal("heading_hierarchy_monotonic") }),
  z.object({ kind: z.literal("no_internal_machinery_at_rest") }),
  z.object({ kind: z.literal("progressive_disclosure") }),
  z.object({ kind: z.literal("min_hit_target"), minPx: z.number().positive() }),
  z.object({ kind: z.literal("required_states"), states: z.array(InteractiveStateNameSchema).min(1) }),
  z.object({ kind: z.literal("reduced_motion_honored") }),
  z.object({ kind: z.literal("model_telemetry_by_occasion") }),
  z.object({ kind: z.literal("agency_approval_guard") }),
  z.object({ kind: z.literal("pairing_numeric_mono") }),
  z.object({ kind: z.literal("pairing_size_weight"), minSizePx: z.number().positive(), maxWeight: z.number().int() }),
  z.object({ kind: z.literal("pairing_small_pill_threshold"), maxPillHeightPx: z.number().positive() }),
  z.object({ kind: z.literal("pairing_border_tint_hue") }),
  z.object({ kind: z.literal("pairing_no_chromatic_on_dark_neutral") }),
  z.object({ kind: z.literal("proportion_one_primary") }),
  z.object({ kind: z.literal("proportion_accent_share"), maxPct: z.number().min(0).max(100) }),
  z.object({ kind: z.literal("proportion_glass_share"), maxPct: z.number().min(0).max(100) }),
  z.object({ kind: z.literal("proportion_content_share"), minPct: z.number().min(0).max(100) }),
  z.object({ kind: z.literal("wcag_allow_zoom") }),
  z.object({ kind: z.literal("focus_visible_required") }),
  z.object({ kind: z.literal("token_adherence"), minPct: z.number().min(0).max(100) }),
  z.object({ kind: z.literal("process_meaning_first") }),
  z.object({ kind: z.literal("process_named_references") }),
  z.object({ kind: z.literal("process_real_context_test") }),
  z.object({ kind: z.literal("process_unknown_never_passes") }),
  z.object({ kind: z.literal("process_scope_of_change") }),
  z.object({ kind: z.literal("code_pattern_ban"), checkId: CodeCheckIdSchema }),
  z.object({ kind: z.literal("code_pattern_require"), checkId: CodeCheckIdSchema })
]);
export type TypedCheckSpec = z.infer<typeof TypedCheckSpecSchema>;

export const RuleNodeSchema = z.object({
  id: z.string().min(1),
  sourceId: z.string().min(1),
  standing: StandingSchema,
  supersededBy: z.string().optional(),
  occurredAt: z.string().optional(),
  scope: z.object({
    project: z.string().optional(),
    platform: SafeDescriptorSchema,
    component: z.string().optional(),
    surface: z.string().optional(),
    formFactor: FormFactorSchema.optional(),
    theme: z.enum(["light", "dark", "adaptive"]).optional()
  }),
  dimension: DimensionNameSchema,
  ontologyNodeId: z.string().min(1).optional(),
  layer: OntologyLayerIdSchema.optional(),
  ruleKind: RuleKindSchema.optional(),
  polarity: z.enum(["require", "forbid", "prefer"]),
  statement: z.string().min(1),
  check: TypedCheckSpecSchema,
  evidenceType: z.enum([
    "owner_revision",
    "owner_correction",
    "owner_fork",
    "owner_standard",
    "dissected_reference",
    "installed_skill"
  ]),
  strength: z.number().min(0).max(1)
});
export type RuleNode = z.infer<typeof RuleNodeSchema>;

export const CompositionProvenanceSchema = z.object({
  dimensionSources: z.record(DimensionNameSchema, z.string()),
  layerSources: z.record(z.string(), z.string()).optional(),
  appliedOverrides: z.array(z.string()).default([])
});
export type CompositionProvenance = z.infer<typeof CompositionProvenanceSchema>;

export const DesignIRSchema = z.object({
  schemaVersion: z.enum(["palate.ir/v1", "palate.ir/v2", "palate.ir/v3"]),
  id: z.string().min(1),
  name: z.string().min(1),
  source: SourceRecordSchema,
  composition: CompositionProvenanceSchema.optional(),
  visual: VisualDimensionSchema,
  typography: TypographyDimensionSchema,
  layout: LayoutDimensionSchema,
  components: ComponentsDimensionSchema,
  motion: MotionDimensionSchema,
  voice: VoiceDimensionSchema,
  information: InformationDimensionSchema.optional(),
  behaviour: BehaviourDimensionSchema.optional(),
  sound: SoundDimensionSchema.optional(),
  haptics: HapticsDimensionSchema.optional(),
  combinations: CombinationsLayerSchema.optional(),
  quality: QualityLayerSchema.optional(),
  practice: PracticeLayerSchema.optional(),
  facets: FacetsSchema.optional(),
  codeTraits: CodeTraitsSchema.optional(),
  perceptualField: PerceptualFieldMetricsSchema.optional(),
  perceptualVector: PerceptualVectorSchema.optional(),
  motionTelemetry: MotionTelemetrySchema.optional(),
  exemplars: z.array(ExemplarNodeSchema),
  rules: z.array(RuleNodeSchema)
});
export type DesignIR = z.infer<typeof DesignIRSchema>;

export interface DimensionModule<D extends DimensionName = DimensionName> {
  id: string;
  dimension: D;
  sourceId: string;
  sourceName: string;
  standing: Standing;
  payload: DesignIR[D];
}

export function parseDesignIR(input: unknown): DesignIR {
  return DesignIRSchema.parse(input);
}

export function extractDimensionModule<D extends DimensionName>(
  ir: DesignIR,
  dimension: D
): DimensionModule<D> {
  return {
    id: `mod:${ir.source.id}:${dimension}`,
    dimension,
    sourceId: ir.source.id,
    sourceName: ir.source.name,
    standing: ir.source.standing,
    payload: ir[dimension]
  };
}
