import { z } from "zod";

const LOCAL_PATH_RE = /(^|[\s"'`(])(\/Users\/|\/home\/|\/var\/folders\/|[A-Za-z]:\\Users\\)/;

export const SafeDescriptorSchema = z
  .string()
  .min(1)
  .max(128)
  .refine((v) => !LOCAL_PATH_RE.test(v), "Local filesystem paths are forbidden in descriptors");

export const SafeTextSchema = z
  .string()
  .refine((v) => !LOCAL_PATH_RE.test(v), "Local filesystem paths are forbidden in stored text");

export const SafeNonEmptyTextSchema = z
  .string()
  .min(1)
  .refine((v) => !LOCAL_PATH_RE.test(v), "Local filesystem paths are forbidden in stored text");

export const HexColorOrNullSchema = z
  .string()
  .regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "Expected 6 or 8 digit hex color")
  .nullable();

export const RectSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().min(0).finite(),
  h: z.number().min(0).finite()
});
export type Rect = z.infer<typeof RectSchema>;

export const TrajectoryContextSchema = z.object({
  productType: SafeDescriptorSchema,
  platform: SafeDescriptorSchema,
  surface: SafeDescriptorSchema,
  formFactor: SafeDescriptorSchema,
  occasion: SafeDescriptorSchema,
  route: SafeDescriptorSchema.optional()
});
export type TrajectoryContext = z.infer<typeof TrajectoryContextSchema>;

export const RenderedBoxSchema = z.object({
  id: z.number().int().nonnegative(),
  key: SafeDescriptorSchema,
  parentId: z.number().int().nonnegative().nullable(),
  tag: z.string().min(1),
  role: z.string().nullable(),
  headingLevel: z.number().int().min(1).max(6).nullable(),
  name: SafeTextSchema.nullable(),
  text: SafeTextSchema.nullable(),
  textLines: z.number().int().nonnegative().nullable(),
  rect: RectSchema,
  textExtent: RectSchema.nullable(),
  opacity: z.number().min(0).max(1),
  visibleShare: z.number().min(0).max(1),
  position: z.string().min(1),
  zIndex: z.number().int().nullable(),
  bgHex: HexColorOrNullSchema,
  colorHex: HexColorOrNullSchema,
  filled: z.boolean(),
  bordered: z.boolean(),
  isMedia: z.boolean(),
  font: z.object({
    family: z.string().min(1),
    sizePx: z.number().positive(),
    weight: z.number().int().min(100).max(900),
    letterSpacingEm: z.number().finite().optional()
  }),
  radiusPx: z.number().min(0),
  paddingPx: z.tuple([z.number().min(0), z.number().min(0), z.number().min(0), z.number().min(0)]),
  focusable: z.boolean(),
  expanded: z.string().nullable(),
  selected: z.string().nullable(),
  controlsId: z.string().nullable(),
  domId: z.string().nullable(),
  href: SafeTextSchema.nullable()
});
export type RenderedBox = z.infer<typeof RenderedBoxSchema>;

export const CopyLineRecordSchema = z.object({
  slot: SafeDescriptorSchema,
  text: SafeTextSchema,
  boxKey: SafeDescriptorSchema.optional()
});
export type CopyLineRecord = z.infer<typeof CopyLineRecordSchema>;

export const CodeDiffSummarySchema = z.object({
  filesTouchedCount: z.number().int().nonnegative(),
  changedSelectors: z.array(SafeTextSchema),
  changedTokens: z.array(SafeTextSchema),
  patchSummary: SafeTextSchema
});
export type CodeDiffSummary = z.infer<typeof CodeDiffSummarySchema>;

export const ComputedTokenSummarySchema = z.object({
  groundHex: HexColorOrNullSchema.optional(),
  surfaceHex: HexColorOrNullSchema.optional(),
  inkHex: HexColorOrNullSchema.optional(),
  accentHex: HexColorOrNullSchema.optional(),
  baseSpacingPx: z.number().positive().optional(),
  radiiPx: z.array(z.number().min(0)).default([]),
  fontFamilies: z.array(z.string().min(1)).default([]),
  durationsMs: z.array(z.number().min(0)).default([])
});
export type ComputedTokenSummary = z.infer<typeof ComputedTokenSummarySchema>;

export const RenderedObservationSchema = z.object({
  schemaVersion: z.literal("palate.observation/v1").default("palate.observation/v1"),
  id: SafeDescriptorSchema,
  capturedAt: z.string().min(1),
  context: TrajectoryContextSchema,
  viewport: z.object({
    widthPx: z.number().positive(),
    heightPx: z.number().positive(),
    dpr: z.number().positive().default(1)
  }),
  scroll: z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    docHeightPx: z.number().nonnegative()
  }),
  pageBackgroundHex: z.string().regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/),
  boxes: z.array(RenderedBoxSchema),
  computedTokens: ComputedTokenSummarySchema.optional(),
  copyLines: z.array(CopyLineRecordSchema).default([]),
  codeDiff: CodeDiffSummarySchema.optional(),
  localFrameHash: z.string().min(8).max(128).optional()
});
export type RenderedObservation = z.infer<typeof RenderedObservationSchema>;

export const BoxMoveDiffSchema = z.object({
  key: z.string(),
  dx: z.number(),
  dy: z.number(),
  dw: z.number(),
  dh: z.number()
});

export const StyleChangeDiffSchema = z.object({
  key: z.string(),
  property: z.string(),
  before: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  after: z.union([z.string(), z.number(), z.boolean(), z.null()])
});

export const RenderedDiffSchema = z.object({
  addedBoxKeys: z.array(z.string()),
  removedBoxKeys: z.array(z.string()),
  movedBoxes: z.array(BoxMoveDiffSchema),
  styleChanges: z.array(StyleChangeDiffSchema),
  copyChanges: z.object({
    added: z.array(z.string()),
    removed: z.array(z.string())
  }),
  topologySignals: z.object({
    boxCountDelta: z.number().int(),
    maxMainShiftPx: z.number().nonnegative(),
    buttonRowSpreadBeforePx: z.number().nonnegative(),
    buttonRowSpreadAfterPx: z.number().nonnegative(),
    navLandmarkDelta: z.number().int(),
    switcherGroupDelta: z.number().int()
  })
});
export type RenderedDiff = z.infer<typeof RenderedDiffSchema>;

export const AcceptanceGateStateSchema = z.enum(["pending", "active", "narrowed", "detached"]);
export type AcceptanceGateState = z.infer<typeof AcceptanceGateStateSchema>;

export const AcceptanceGatedCheckSchema = z
  .object({
    id: SafeDescriptorSchema,
    trajectoryId: SafeDescriptorSchema,
    kind: SafeDescriptorSchema,
    params: z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.array(z.string())])).default({}),
    gateState: AcceptanceGateStateSchema,
    verifiedOnTeachingPair: z.object({
      failedBefore: z.boolean(),
      passedAfter: z.boolean()
    }),
    laterKeptEvaluations: z
      .object({
        total: z.number().int().nonnegative(),
        falseAlarms: z.number().int().nonnegative(),
        lastEvaluatedAt: z.string().optional()
      })
      .default({ total: 0, falseAlarms: 0 })
  })
  .superRefine((check, ctx) => {
    if (
      (check.gateState === "active" || check.gateState === "narrowed") &&
      (!check.verifiedOnTeachingPair.failedBefore || !check.verifiedOnTeachingPair.passedAfter)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Acceptance-gated check '${check.id}' cannot be '${check.gateState}' unless verifiedOnTeachingPair.failedBefore and passedAfter are both true.`
      });
    }
  });
export type AcceptanceGatedCheck = z.infer<typeof AcceptanceGatedCheckSchema>;

export const TrajectoryScopeSchema = z.object({
  level: z.enum(["surface", "platform", "product", "global"]),
  platform: SafeDescriptorSchema,
  surface: SafeDescriptorSchema.optional(),
  productType: SafeDescriptorSchema.optional()
});
export type TrajectoryScope = z.infer<typeof TrajectoryScopeSchema>;

export const PreferenceTrajectorySchema = z.object({
  schemaVersion: z.literal("palate.trajectory/v1").default("palate.trajectory/v1"),
  id: SafeDescriptorSchema,
  recordedAt: z.string().min(1),
  source: z.object({
    kind: z.enum(["owner_correction", "fork_choice", "live_render_diff", "session_capture"]),
    sessionRef: SafeDescriptorSchema.optional(),
    confidence: z.number().min(0).max(1)
  }),
  context: TrajectoryContextSchema,
  beforeRejected: RenderedObservationSchema.nullable(),
  afterKept: RenderedObservationSchema.nullable(),
  beforeSummary: SafeNonEmptyTextSchema,
  afterSummary: SafeNonEmptyTextSchema,
  diff: RenderedDiffSchema.nullable(),
  ownerWords: SafeNonEmptyTextSchema,
  scope: TrajectoryScopeSchema,
  ontologyTags: z.array(SafeDescriptorSchema).default([]),
  craftConceptIds: z.array(SafeDescriptorSchema).default([]),
  standing: z.enum(["active", "superseded", "record_only"]).default("active"),
  supersededBy: SafeDescriptorSchema.nullable().default(null),
  synthesizedChecks: z.array(AcceptanceGatedCheckSchema).default([])
});
export type PreferenceTrajectory = z.infer<typeof PreferenceTrajectorySchema>;

export function parseRenderedObservation(input: unknown): RenderedObservation {
  return RenderedObservationSchema.parse(input);
}

export function parsePreferenceTrajectory(input: unknown): PreferenceTrajectory {
  return PreferenceTrajectorySchema.parse(input);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function buttonVerticalSpread(obs: RenderedObservation): number {
  const buttons = obs.boxes.filter(
    (b) => b.role === "button" && b.opacity > 0.05 && b.visibleShare > 0.5 && b.rect.h > 0
  );
  if (buttons.length < 2) return 0;
  const centers = buttons.map((b) => b.rect.y + b.rect.h / 2);
  return round1(Math.max(...centers) - Math.min(...centers));
}

function countSwitcherGroups(obs: RenderedObservation): number {
  const groups = new Map<number | null, RenderedBox[]>();
  for (const box of obs.boxes) {
    if (box.opacity <= 0.05 || box.visibleShare <= 0.5) continue;
    if (box.role !== "button" && box.role !== "link" && box.role !== "tab") continue;
    const list = groups.get(box.parentId) ?? [];
    list.push(box);
    groups.set(box.parentId, list);
  }
  let switchers = 0;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    if (list.some((b) => b.selected !== null && b.selected !== "false")) {
      switchers++;
    }
  }
  return switchers;
}

export function computeRenderedDiff(
  before: RenderedObservation,
  after: RenderedObservation
): RenderedDiff {
  const beforeMap = new Map(before.boxes.map((b) => [b.key, b]));
  const afterMap = new Map(after.boxes.map((b) => [b.key, b]));

  const addedBoxKeys: string[] = [];
  const removedBoxKeys: string[] = [];
  const movedBoxes: RenderedDiff["movedBoxes"] = [];
  const styleChanges: RenderedDiff["styleChanges"] = [];

  for (const key of afterMap.keys()) {
    if (!beforeMap.has(key)) addedBoxKeys.push(key);
  }
  for (const key of beforeMap.keys()) {
    if (!afterMap.has(key)) removedBoxKeys.push(key);
  }

  let maxMainShiftPx = 0;

  for (const [key, b] of beforeMap.entries()) {
    const a = afterMap.get(key);
    if (!a) continue;

    const dx = round1(a.rect.x - b.rect.x);
    const dy = round1(a.rect.y - b.rect.y);
    const dw = round1(a.rect.w - b.rect.w);
    const dh = round1(a.rect.h - b.rect.h);
    if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1 || Math.abs(dw) >= 1 || Math.abs(dh) >= 1) {
      movedBoxes.push({ key, dx, dy, dw, dh });
    }

    if (b.role === "main" || b.role === "paragraph" || b.role === "heading" || b.role === "listitem") {
      const shift = Math.max(Math.abs(dx), Math.abs(dy));
      if (shift > maxMainShiftPx) maxMainShiftPx = shift;
    }

    const checks: Array<[string, string | number | boolean | null, string | number | boolean | null]> = [
      ["bgHex", b.bgHex, a.bgHex],
      ["colorHex", b.colorHex, a.colorHex],
      ["radiusPx", b.radiusPx, a.radiusPx],
      ["fontSizePx", b.font.sizePx, a.font.sizePx],
      ["fontWeight", b.font.weight, a.font.weight],
      ["bordered", b.bordered, a.bordered],
      ["filled", b.filled, a.filled]
    ];
    for (const [property, prev, next] of checks) {
      if (prev !== next) {
        styleChanges.push({ key, property, before: prev, after: next });
      }
    }
  }

  const beforeCopy = new Set(before.copyLines.map((c) => c.text));
  const afterCopy = new Set(after.copyLines.map((c) => c.text));
  const added = [...afterCopy].filter((t) => !beforeCopy.has(t));
  const removed = [...beforeCopy].filter((t) => !afterCopy.has(t));

  const navBefore = before.boxes.filter((b) => b.role === "navigation" && b.opacity > 0.05).length;
  const navAfter = after.boxes.filter((b) => b.role === "navigation" && b.opacity > 0.05).length;

  return {
    addedBoxKeys,
    removedBoxKeys,
    movedBoxes,
    styleChanges,
    copyChanges: { added, removed },
    topologySignals: {
      boxCountDelta: after.boxes.length - before.boxes.length,
      maxMainShiftPx,
      buttonRowSpreadBeforePx: buttonVerticalSpread(before),
      buttonRowSpreadAfterPx: buttonVerticalSpread(after),
      navLandmarkDelta: navAfter - navBefore,
      switcherGroupDelta: countSwitcherGroups(after) - countSwitcherGroups(before)
    }
  };
}
