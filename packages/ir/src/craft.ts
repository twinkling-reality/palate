import { z } from "zod";

export const CraftStageSchema = z.enum(["unseen", "met", "guided", "unaided", "explained"]);
export type CraftStage = z.infer<typeof CraftStageSchema>;

const STAGE_ORDER: Record<CraftStage, number> = {
  unseen: 0,
  met: 1,
  guided: 2,
  unaided: 3,
  explained: 4
};

export interface CraftConceptSpec {
  id: string;
  name: string;
  aliases: readonly string[];
  ontologyNodeId: string;
  oneLineJob: string;
  measurableSignal: string;
  beforeAntiPattern: string;
  afterPattern: string;
}

export const CraftProgressRecordSchema = z.object({
  conceptId: z.string().min(1),
  stage: CraftStageSchema,
  metAt: z.string().optional(),
  guidedAt: z.string().optional(),
  unaidedAt: z.string().optional(),
  explainedAt: z.string().optional(),
  evidenceTrajectoryIds: z.array(z.string()).default([])
});
export type CraftProgressRecord = z.infer<typeof CraftProgressRecordSchema>;

export function advanceCraftStage(current: CraftStage, observed: CraftStage): CraftStage {
  return STAGE_ORDER[observed] > STAGE_ORDER[current] ? observed : current;
}

/**
 * Quiet one-line craft note surfaced only when the user already intervenes to correct
 * an agent or explores a concept on demand. Zero quizzes, zero fake scores, zero em dashes.
 */
export function formatQuietCraftNote(concept: CraftConceptSpec): string {
  const aliasPart = concept.aliases.length > 0 ? ` (also: ${concept.aliases.join(", ")})` : "";
  return `Craft principle: ${concept.name}${aliasPart}. ${concept.oneLineJob}`;
}

export const CRAFT_VOCABULARY: readonly CraftConceptSpec[] = [
  {
    id: "craft:one-primary-surface",
    name: "Single Primary Surface",
    aliases: ["Document-First Workspace", "Inline Domain Attachment"],
    ontologyNodeId: "information.organisation",
    oneLineJob: "Keep related domain details attached to one working surface instead of splitting them into parallel tabs.",
    measurableSignal: "view_switchers === 0 on primary workspace.",
    beforeAntiPattern: "Parallel top-level tabs splitting connected entities into separate screens.",
    afterPattern: "One primary document or canvas with details attached directly to entries."
  },
  {
    id: "craft:opens-beside",
    name: "On-Demand Side Inspection",
    aliases: ["Docked Sheet", "Non-Modal Inspector"],
    ontologyNodeId: "information.disclosure",
    oneLineJob: "Open item details beside the main content with zero layout shift and zero modal overlap.",
    measurableSignal: "maxMainShiftPx <= 2 && coveredContentLines === 0.",
    beforeAntiPattern: "Inline expansion pushing reading lines down or modal veils covering the work.",
    afterPattern: "Flat docked side sheet reserving layout clearance beside the primary view."
  },
  {
    id: "craft:opens-on-controls",
    name: "Zero-Filler Panel Opening",
    aliases: ["Direct Control Entry", "No Restating Header"],
    ontologyNodeId: "information.hierarchy",
    oneLineJob: "Open drawers and panels directly onto collapsible controls without restating visible context.",
    measurableSignal: "firstPanelElementIsControl && restatingHeaderBlocks === 0.",
    beforeAntiPattern: "Summary card or multi-line caption repeating the selected item above controls.",
    afterPattern: "Immediate control sections collapsed cleanly by default."
  },
  {
    id: "craft:actions-on-one-axis",
    name: "Single-Axis Action Row",
    aliases: ["Footer Action Alignment", "Co-Located Decisions"],
    ontologyNodeId: "layout.grouping",
    oneLineJob: "Group a panel's primary and secondary actions on one shared axis rather than stranding buttons in opposite corners.",
    measurableSignal: "actionRowVerticalSpreadPx <= 4 || actionColumnSpreadPx <= 2.",
    beforeAntiPattern: "Close icon stranded top-right while destructive action sits alone bottom-left.",
    afterPattern: "Clear and Done aligned on one bottom axis."
  },
  {
    id: "craft:weight-ladder",
    name: "Action Weight Hierarchy",
    aliases: ["One Primary Per Group", "Visual Priority Ladder"],
    ontologyNodeId: "combinations.proportion.one_primary",
    oneLineJob: "Rank controls by intended frequency so at most one dominant primary stands beside quiet secondary actions.",
    measurableSignal: "primaryActionsPerGroup <= 1 && stackedSiblingWeightsDistinct.",
    beforeAntiPattern: "Two equal-weight stacked buttons competing for attention.",
    afterPattern: "One dominant primary, quiet outlined secondary, and low-weight tertiary link."
  },
  {
    id: "craft:row-same-size",
    name: "Uniform Control Rhythm",
    aliases: ["Shared Row Height", "Matched Control Geometry"],
    ontologyNodeId: "layout.size",
    oneLineJob: "Keep sibling controls sharing a toolbar or header row at one consistent height and stroke weight.",
    measurableSignal: "rowControlHeightSpreadPx <= 1.",
    beforeAntiPattern: "Mixed 40px avatar discs beside 26px icon buttons in the same header row.",
    afterPattern: "Every control in the row shares one 26px or 32px outline footprint."
  },
  {
    id: "craft:space-over-dividers",
    name: "Proximity Over Hairlines",
    aliases: ["Whitespace Grouping", "Container Restraint"],
    ontologyNodeId: "look.strokes",
    oneLineJob: "Separate related groups using spacing and indentation before reaching for horizontal rule lines or nested cards.",
    measurableSignal: "nestedCardDepth <= 1 && redundantDividerLines === 0.",
    beforeAntiPattern: "Card-in-card nesting and ruled dividers between every field.",
    afterPattern: "Calibrated 2px/4px spacing rhythm and subtle tonal shifts."
  },
  {
    id: "craft:concentric-corners",
    name: "Concentric Corner Nesting",
    aliases: ["Optical Radius Coupling", "Outer-Minus-Padding Rule"],
    ontologyNodeId: "look.shape",
    oneLineJob: "Compute inner corner radius from outer radius minus padding so nested arcs share one center.",
    measurableSignal: "innerRadiusPx <= Math.max(0, outerRadiusPx - paddingPx).",
    beforeAntiPattern: "Identical 12px radius on both container and padded inner tile.",
    afterPattern: "Outer 14px shell with 3px inset around an 11px inner sheet."
  },
  {
    id: "craft:albers-polarity",
    name: "Perceptual Contrast Polarity",
    aliases: ["APCA Legibility", "Simultaneous Contrast"],
    ontologyNodeId: "combinations.pairing.colour_pairs",
    oneLineJob: "Verify foreground ink against its true surface lightness using polarity-aware APCA Lc rather than raw hex guesses.",
    measurableSignal: "|apcaLc(fg, bg)| >= minApcaLc (75 body, 60 UI).",
    beforeAntiPattern: "Muted grey or saturated chromatic text placed over dark neutral fills.",
    afterPattern: "Calibrated OKLCH lightness preserving hue while guaranteeing APCA contrast."
  },
  {
    id: "craft:tinted-border-hue",
    name: "Hue-Matched Border Tint",
    aliases: ["Harmonic Surface Stroke", "Tinted Rim"],
    ontologyNodeId: "look.strokes",
    oneLineJob: "Derive borders on tinted fills from the fill's own OKLCH hue stepped darker in lightness.",
    measurableSignal: "hueArcDeg(borderHue, fillHue) <= 30 on chromatic fills.",
    beforeAntiPattern: "Generic cold grey #d0d0d0 borders around warm or colored surfaces.",
    afterPattern: "Border within 30 degrees of fill hue at -0.15 lightness step."
  },
  {
    id: "craft:faint-wash-hover",
    name: "Quiet Hover Feedback",
    aliases: ["Minimal Wash Hover", "Zero-Jitter Affordance"],
    ontologyNodeId: "behaviour.states",
    oneLineJob: "Signal hover with a subtle tonal wash instead of popping borders, blur panels, or layout-shifting boxes.",
    measurableSignal: "hoverAddsBorder === false && hoverLayoutShiftPx === 0.",
    beforeAntiPattern: "Text link turning into a frosted bordered glass card on hover.",
    afterPattern: "Faint 5% ink wash transitioning cleanly in 150ms ease-out."
  },
  {
    id: "craft:hand-tuned-type-ladder",
    name: "Role-Based Type Ladder",
    aliases: ["Bounded Type Set", "Weight Over Size"],
    ontologyNodeId: "look.type",
    oneLineJob: "Use a compact project list of 4 to 6 recurring role sizes paired with weight and contrast rather than rigid geometric ratios.",
    measurableSignal: "distinctFamilies <= 3 && smallTypeWeight >= 400.",
    beforeAntiPattern: "Ultra-light 300 weight body copy at 13px or 18 ad-hoc font sizes.",
    afterPattern: "Crisp 400/500 UI type, lighter weight reserved for >= 24px display."
  },
  {
    id: "craft:tabular-numeric-mono",
    name: "Tabular Numeric Alignment",
    aliases: ["Fixed-Width Telemetry", "Aligned Figures"],
    ontologyNodeId: "look.typesetting",
    oneLineJob: "Set live metrics, coordinates, and table columns in tabular or monospace figures so digits never jitter.",
    measurableSignal: "numericElementsUseTabularNums === true.",
    beforeAntiPattern: "Proportional sans digits shifting horizontally as readouts update.",
    afterPattern: "font-variant-numeric: tabular-nums or Geist Mono for numeric readouts."
  },
  {
    id: "craft:coupled-motion-kinematics",
    name: "Coupled Motion Kinematics",
    aliases: ["Easing-Duration Pairing", "Non-Linear State Curve"],
    ontologyNodeId: "motion.easing",
    oneLineJob: "Pair easing curve classes with their matching duration band and honor reduced-motion fallbacks.",
    measurableSignal: "isLinearStateTransition === false && honorsReducedMotion === true.",
    beforeAntiPattern: "Linear 500ms UI transitions or bouncy springs on quiet utility menus.",
    afterPattern: "150-240ms ease-out cubic-bezier curves on web; springs reserved for direct spatial physics."
  },
  {
    id: "craft:zero-filler-copy",
    name: "Outcome-Named Microcopy",
    aliases: ["Plain-English Controls", "Zero Eyebrow Clutter"],
    ontologyNodeId: "words.voice",
    oneLineJob: "Label actions by their concrete outcome with zero filler subtitles, zero exclamation marks, zero eyebrows, and zero em dashes.",
    measurableSignal: "emDashCount === 0 && exclamationCount === 0 && eyebrowCountLabels === 0.",
    beforeAntiPattern: "Eyebrow count '3 Items' over generic 'Submit' with explanatory filler paragraph.",
    afterPattern: "Direct 1 to 3 word action labels and honest single-line empty states."
  },
  {
    id: "craft:no-unboxed-chrome-drift",
    name: "Unboxed Subject Framing",
    aliases: ["Figure-Ground Clarity", "Object as Explanation"],
    ontologyNodeId: "combinations.proportion.content_share",
    oneLineJob: "Let the real artifact carry contrast directly on the field without wrapping every figure or indicator in a white card.",
    measurableSignal: "containerlessFigures === true && decorativeCardWrappers === 0.",
    beforeAntiPattern: "White boxes, drop shadows, and colored left stripes framing every piece of content.",
    afterPattern: "Bare specimens directly on a calibrated stone field."
  },
  {
    id: "craft:minimum-hit-target",
    name: "Accessible Actuation Target",
    aliases: ["WCAG 2.2 Target Size", "Reliable Hit Box"],
    ontologyNodeId: "quality.accessibility.target_size",
    oneLineJob: "Guarantee every interactive control meets at least 24x24 CSS px (28px+ preferred) without overlapping neighbors.",
    measurableSignal: "minInteractiveBoxWidthPx >= 24 && minInteractiveBoxHeightPx >= 24.",
    beforeAntiPattern: "Tiny 14px raw close icons with no padded hit area.",
    afterPattern: "28px to 32px accessible hit footprint with visible keyboard focus."
  },
  {
    id: "craft:whole-module-composition",
    name: "Coupled Module Synthesis",
    aliases: ["Anti-Frankenstein Composition", "Seam Reconciliation"],
    ontologyNodeId: "combinations.pairing",
    oneLineJob: "Pull coherent visual, typographic, and motion modules whole from real references and reconcile seams deterministically instead of averaging loose values.",
    measurableSignal: "moduleProvenanceIntact && seamApcaAndGridPass === true.",
    beforeAntiPattern: "Averaging hex values and corner radii across three unrelated design systems.",
    afterPattern: "Whole-module selection reconciled by APCA contrast and 2px/4px grid snapping."
  }
];

export const CRAFT_VOCABULARY_MAP: ReadonlyMap<string, CraftConceptSpec> = new Map(
  CRAFT_VOCABULARY.map((c) => [c.id, c])
);
