import { z } from "zod";
import { OntologyLayerIdSchema, type OntologyLayerId } from "./schema.js";

export const OntologyDimensionSchema = z.enum([
  "look",
  "motion",
  "words",
  "layout",
  "information",
  "behaviour",
  "sound",
  "haptics"
]);
export type OntologyDimension = z.infer<typeof OntologyDimensionSchema>;

export const ONTOLOGY_DIMENSIONS: readonly OntologyDimension[] = [
  "look",
  "motion",
  "words",
  "layout",
  "information",
  "behaviour",
  "sound",
  "haptics"
] as const;

export const OntologyFacetIdSchema = z.enum([
  "time",
  "provenance",
  "combinations.occasion",
  "combinations.form_factor"
]);
export type OntologyFacetId = z.infer<typeof OntologyFacetIdSchema>;

export const OntologyLinkTypeSchema = z.enum([
  "touches",
  "judges",
  "varies_with",
  "shapes",
  "pairs_with",
  "supports",
  "contradicts",
  "replaces"
]);
export type OntologyLinkType = z.infer<typeof OntologyLinkTypeSchema>;

export const ONTOLOGY_LINK_TYPES: readonly OntologyLinkType[] = [
  "touches",
  "judges",
  "varies_with",
  "shapes",
  "pairs_with",
  "supports",
  "contradicts",
  "replaces"
] as const;

export interface OntologyLayerSpec {
  id: Exclude<OntologyLayerId, "facet">;
  name: string;
  what: string;
}

export const ONTOLOGY_LAYERS: readonly OntologyLayerSpec[] = [
  {
    id: "dimensions",
    name: "Dimensions",
    what: "What a thing is: each dimension a person perceives or uses in it."
  },
  {
    id: "combinations",
    name: "Combinations",
    what: "How a thing's dimensions fit together: pairs, proportions, and the character they make."
  },
  {
    id: "quality",
    name: "Quality",
    what: "How good a thing is, judged against criteria."
  },
  {
    id: "practice",
    name: "Practice",
    what: "How a thing was made: the files, tools, references, process, and review behind it."
  }
] as const;

export interface OntologyFacetSpec {
  id: OntologyFacetId;
  name: string;
  what: string;
}

export const ONTOLOGY_FACETS: readonly OntologyFacetSpec[] = [
  {
    id: "time",
    name: "Time",
    what: "When a value or rule held, when it was recorded, and what superseded it."
  },
  {
    id: "provenance",
    name: "Provenance",
    what: "Where an item was found, whose it is, how it was measured, and its license standing."
  },
  {
    id: "combinations.occasion",
    name: "Occasion",
    what: "The product type, platform, audience, moment, surface, and context a design serves."
  },
  {
    id: "combinations.form_factor",
    name: "Form Factor",
    what: "The physical display class a design runs on: phone, tablet, laptop, monitor, TV, watch, car, or headset."
  }
] as const;

export const ONTOLOGY_ALIASES: Readonly<Record<string, string>> = {
  "sound.properties": "sound",
  "sound.tactile": "haptics",
  visual: "look",
  typography: "look.type",
  voice: "words",
  components: "behaviour"
};

export function resolveOntologyAlias(nodeId: string): string {
  return ONTOLOGY_ALIASES[nodeId] ?? nodeId;
}

export type LegacyFlatDimension =
  | "visual"
  | "typography"
  | "layout"
  | "components"
  | "motion"
  | "voice";

export function mapLegacyDimensionToOntology(dim: LegacyFlatDimension): string {
  switch (dim) {
    case "visual":
      return "look";
    case "typography":
      return "look.type";
    case "layout":
      return "layout";
    case "components":
      return "behaviour";
    case "motion":
      return "motion";
    case "voice":
      return "words";
  }
}

export const OntologyNodeSpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  layer: OntologyLayerIdSchema,
  parent: z.string().nullable(),
  depth: z.number().int().min(0).max(4),
  facet: OntologyFacetIdSchema.nullable().default(null),
  what: z.string().min(1),
  measure: z.string().optional(),
  grounding: z.array(z.string()).default([]),
  highPriorityGap: z.boolean().default(false)
});
export type OntologyNodeSpec = z.infer<typeof OntologyNodeSpecSchema>;

export const OntologyLinkSpecSchema = z.object({
  source: z.string().min(1),
  target: z.string().min(1),
  type: OntologyLinkTypeSchema,
  rationale: z.string().min(1)
});
export type OntologyLinkSpec = z.infer<typeof OntologyLinkSpecSchema>;

export const APPROVED_JOINED_NAMES: ReadonlySet<string> = new Set([
  "Logos and Marks",
  "Enter and Exit",
  "Focus and Dim",
  "Edges and Axes",
  "Pointer and Touch",
  "Size and Form",
  "Look and Words",
  "Render and Look",
  "Eyes and Hands",
  "Orchestrator and Workers",
  "Evaluator and Optimizer",
  "Do and Don't",
  "Network and Flow",
  "Breadth and Depth",
  "Keyboard and Mouse",
  "Drag and Drop",
  "Widows and Orphans",
  "Superiors and Inferiors",
  "Duration and Bounce",
  "Squash and Stretch",
  "Seizures and Physical Reactions",
  "Headings and Labels",
  "Audio-Only and Video-Only",
  "Description or Alternative",
  "Info and Relationships",
  "Labels or Instructions",
  "Visibility and Transparency",
  "A/B Testing",
  "Race and Ethnicity",
  "Language and Culture"
]);

const JOINED_WORD_RE = /\b(and|or)\b|\//;

export interface NamingValidationResult {
  valid: boolean;
  duplicateNames: string[];
  unjustifiedJoinedNames: string[];
}

export function validateOntologyNaming(nodes: readonly OntologyNodeSpec[]): NamingValidationResult {
  const counts = new Map<string, number>();
  const unjustifiedJoinedNames: string[] = [];

  for (const node of nodes) {
    counts.set(node.name, (counts.get(node.name) ?? 0) + 1);
    if (JOINED_WORD_RE.test(node.name) && !APPROVED_JOINED_NAMES.has(node.name)) {
      unjustifiedJoinedNames.push(node.name);
    }
  }

  const duplicateNames = [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([name]) => name)
    .sort();

  return {
    valid: duplicateNames.length === 0 && unjustifiedJoinedNames.length === 0,
    duplicateNames,
    unjustifiedJoinedNames: unjustifiedJoinedNames.sort()
  };
}

function makeNode(
  id: string,
  name: string,
  layer: OntologyLayerId,
  parent: string | null,
  depth: number,
  what: string,
  opts?: {
    facet?: OntologyFacetId | null;
    measure?: string;
    grounding?: string[];
    highPriorityGap?: boolean;
  }
): OntologyNodeSpec {
  return {
    id,
    name,
    layer,
    parent,
    depth,
    facet: opts?.facet ?? null,
    what,
    measure: opts?.measure,
    grounding: opts?.grounding ?? [],
    highPriorityGap: opts?.highPriorityGap ?? false
  };
}

/**
 * Canonical 4-layer + Facets navigation and teaching lens.
 * Serves as the human-legible map over bottom-layer preference trajectories
 * and open-descriptor Design IR records, never a closed storage cage.
 */
export const CANONICAL_ONTOLOGY_NODES: readonly OntologyNodeSpec[] = [
  makeNode("dimensions", "Dimensions", "dimensions", null, 0, "What a thing is: each dimension a person perceives or uses in it."),
  makeNode("combinations", "Combinations", "combinations", null, 0, "How a thing's dimensions fit together: pairs, proportions, and the character they make."),
  makeNode("quality", "Quality", "quality", null, 0, "How good a thing is, judged against criteria."),
  makeNode("practice", "Practice", "practice", null, 0, "How a thing was made: the files, tools, references, process, and review behind it."),
  makeNode("facets", "Facets", "facet", null, 0, "Axes a part can vary along: when it holds, where it came from, the occasion it serves, and the display it runs on."),

  // Dimensions (8 branches)
  makeNode("look", "Look", "dimensions", "dimensions", 1, "How a thing appears at rest: colour, type, shape, strokes, depth, imagery, icons, typesetting, colour space, and brand identity.", {
    measure: "OKLCH colour tokens, hand-tuned type ladders, radius set, stroke width, shadow blur, opacity.",
    grounding: ["W3C Design Tokens 2025.10", "CSS Color 4", "Material 3", "Apple HIG"]
  }),
  makeNode("motion", "Motion", "dimensions", "dimensions", 1, "How a thing changes over time: timing, easing, transitions, choreography, ambient motion, and scroll or spatial kinematics.", {
    measure: "Log-scaled durations in ms, cubic-bezier tuples, spring damping ratio, velocity and overshoot kinematics.",
    grounding: ["Material 3 Motion", "Apple HIG Motion", "WCAG 2.2 2.3.3", "CSS View Transitions"]
  }),
  makeNode("words", "Words", "dimensions", "dimensions", 1, "What a thing says and how: voice, tone, content, naming, language, speech, and inclusive language.", {
    measure: "Per-slot casing, word ceilings, punctuation policies, lexical bounds, and computable text statistics.",
    grounding: ["NN/g Tone Dimensions", "Apple HIG Writing", "W3C SSML 1.1"]
  }),
  makeNode("layout", "Layout", "dimensions", "dimensions", 1, "Where parts sit in space: size, space, alignment, grid, grouping, adaptation, and spatial placement.", {
    measure: "Base grid unit (2px or 4px), spacing scale, box alignment, grouping invariants, z-layer stack.",
    grounding: ["Gestalt Grouping (Wagemans 2012)", "Material 3 Layout", "Apple HIG Layout"]
  }),
  makeNode("information", "Information", "dimensions", "dimensions", 1, "How what a thing shows is ordered and found: organisation, hierarchy, navigation, disclosure, data display, and visual encoding.", {
    measure: "Accessibility tree heading order, surface consolidation, navigation paths, disclosure defaults, data display rules.",
    grounding: ["NN/g IA vs Navigation", "Munzner Visualization Analysis", "WAI-ARIA 1.2"],
    highPriorityGap: true
  }),
  makeNode("behaviour", "Behaviour", "dimensions", "dimensions", 1, "How a thing answers people: states, input, feedback, flow, model output, conversation, agency, generative UI, and overlays.", {
    measure: "Interactive state matrices, hit targets, feedback channels, model telemetry by occasion, agency guardrails.",
    grounding: ["Amershi et al. CHI 2019", "Material 3 States", "Apple HIG Feedback", "MCP Apps"],
    highPriorityGap: true
  }),
  makeNode("sound", "Sound", "dimensions", "dimensions", 1, "Non-speech sound a thing makes: pitch, register, timbre, rhythm, tempo, loudness, duration, and variation.", {
    measure: "Loudness LUFS, duration log ms, pitch register, earcon timbre.",
    grounding: ["Blattner et al. 1989", "Apple HIG Playing Audio"]
  }),
  makeNode("haptics", "Haptics", "dimensions", "dimensions", 1, "Vibration a thing makes against the hand: event type, intensity, sharpness, pulse duration, frequency, character, and texture.", {
    measure: "Intensity 0 to 1, sharpness 0 to 1, pulse duration ms.",
    grounding: ["Apple HIG Playing Haptics", "Android Haptics Principles"]
  }),

  // Depth 2: Look (10)
  makeNode("look.colour", "Colour", "dimensions", "look", 2, "Fill, ink, accent, neutrals, status colours, palettes, themes, and gradients.", { measure: "OKLCH L, C, H coordinates and alpha." }),
  makeNode("look.type", "Type", "dimensions", "look", 2, "Font families, hand-tuned role sizes, weights, line height, tracking, and figures.", { measure: "Role ladder sizes, line-height, weight, tracking em." }),
  makeNode("look.shape", "Shape", "dimensions", "look", 2, "Corner radii, roundness ratio over height, and geometric form.", { measure: "Distinct structural radius set plus pill and circle." }),
  makeNode("look.strokes", "Strokes", "dimensions", "look", 2, "Borders, dividers, underlines, side bars, and outlines.", { measure: "Stroke width px, border hue tint match, divider policy.", highPriorityGap: true }),
  makeNode("look.depth", "Depth", "dimensions", "look", 2, "Shadow, blur, glass, opacity, layering, texture, and lighting.", { measure: "Shadow blur px, backdrop blur px, glass surface share, opacity steps.", highPriorityGap: true }),
  makeNode("look.imagery", "Imagery", "dimensions", "look", 2, "Photography, illustration, characters, logos and marks, and fallbacks."),
  makeNode("look.icons", "Icons", "dimensions", "look", 2, "Icon style, optical size, stroke weight, and icon set."),
  makeNode("look.typesetting", "Typesetting", "dimensions", "look", 2, "Tabular numerals, balanced line wrapping, hyphenation, and OpenType features.", { measure: "font-variant-numeric, text-wrap balance." }),
  makeNode("look.colour_space", "Colour Space", "dimensions", "look", 2, "Perceptual colour spaces (OKLCH, Display P3, sRGB) and gamut clamping.", { measure: "CSS Color 4 space and gamut mapping." }),
  makeNode("look.brand_identity", "Brand Identity", "dimensions", "look", 2, "Clear space, minimum mark size, lockups, and colour variants."),

  // Depth 2: Motion (9)
  makeNode("motion.timing", "Timing", "dimensions", "motion", 2, "Micro, control, panel, and stage durations plus stagger delays.", { measure: "Durations in ms across interaction tiers." }),
  makeNode("motion.easing", "Easing", "dimensions", "motion", 2, "Cubic-bezier control points and spring physics (stiffness, damping, mass).", { measure: "Peak velocity, acceleration, damping ratio zeta, overshoot." }),
  makeNode("motion.transitions", "Transitions", "dimensions", "motion", 2, "State change, enter and exit, size change, and route transitions."),
  makeNode("motion.choreography", "Choreography", "dimensions", "motion", 2, "Sequence, focus and dim, continuity, and explanatory motion."),
  makeNode("motion.ambient", "Ambient", "dimensions", "motion", 2, "Loaders, idle motion, and ambient atmosphere."),
  makeNode("motion.principles", "Principles", "dimensions", "motion", 2, "Physical intent, follow-through, anticipation, and restraint."),
  makeNode("motion.scroll_driven", "Scroll-Driven", "dimensions", "motion", 2, "Scroll-scrubbed timelines, autonomous chapter handoffs, and breather sections."),
  makeNode("motion.spatial_motion", "Spatial Motion", "dimensions", "motion", 2, "Camera tracks, 3D gimbal response, and clip-path inset frames."),
  makeNode("motion.microinteractions", "Microinteractions", "dimensions", "motion", 2, "Tactile control confirmation, press feedback, and hover state motion."),

  // Depth 2: Words (7)
  makeNode("words.voice", "Voice", "dimensions", "words", 2, "Case, length, punctuation, person, contractions, emphasis, emoji, and readability.", { measure: "Slot casing rules, max words, zero em-dash and exclamation checks." }),
  makeNode("words.tone", "Tone", "dimensions", "words", 2, "Formality, humour, respect, and enthusiasm calibrated to the moment."),
  makeNode("words.content", "Content", "dimensions", "words", 2, "Real data over placeholder filler, economy, meaning, and text kinds.", { highPriorityGap: true }),
  makeNode("words.naming", "Naming", "dimensions", "words", 2, "Action labels, domain terminology, and consistent plain-English terms."),
  makeNode("words.language", "Language", "dimensions", "words", 2, "Locale formatting, writing direction, and translatability."),
  makeNode("words.speech", "Speech", "dimensions", "words", 2, "Spoken prosody, pronunciation, and speaking voice."),
  makeNode("words.inclusive", "Inclusive Language", "dimensions", "words", 2, "Plain, respectful phrasing free of jargon or exclusionary bias."),

  // Depth 2: Layout (7)
  makeNode("layout.size", "Size", "dimensions", "layout", 2, "Control height, container widths, and optical heights.", { measure: "Control height px and aspect ratios." }),
  makeNode("layout.space", "Space", "dimensions", "layout", 2, "Base unit, padding, gap, margin, and rhythmic density.", { measure: "2px or 4px base unit alignment and spacing ladder." }),
  makeNode("layout.alignment", "Alignment", "dimensions", "layout", 2, "Gutters, edges and axes, centring, and baseline rows."),
  makeNode("layout.grid", "Grid", "dimensions", "layout", 2, "Columns, reading measure (45 to 80 ch), and max content width."),
  makeNode("layout.grouping", "Grouping", "dimensions", "layout", 2, "Proximity, container restraint, indentation, and visual connection.", { highPriorityGap: true }),
  makeNode("layout.adaptation", "Adaptation", "dimensions", "layout", 2, "Breakpoints, device fit, safe areas, viewing distance, and print.", { highPriorityGap: true }),
  makeNode("layout.spatial", "Spatial", "dimensions", "layout", 2, "Placement, distance, angular size, comfort, and diegesis in 3D or XR."),

  // Depth 2: Information (6)
  makeNode("information.organisation", "Organisation", "dimensions", "information", 2, "One primary surface per job, clear sections, deduplication, and hidden internal machinery.", { highPriorityGap: true }),
  makeNode("information.hierarchy", "Hierarchy", "dimensions", "information", 2, "Primary content first, monotonic heading levels, promotion, order, and glanceability.", { highPriorityGap: true }),
  makeNode("information.navigation", "Navigation", "dimensions", "information", 2, "Global navigation model, way back, search-first lookup, and route clarity.", { highPriorityGap: true }),
  makeNode("information.disclosure", "Disclosure", "dimensions", "information", 2, "On-demand inspection, side panels or floating sheets, collapsed defaults, and quiet rest state.", { highPriorityGap: true }),
  makeNode("information.data_display", "Data Display", "dimensions", "information", 2, "Tables, containerless charts, tabular numbers, previews, and markers.", { highPriorityGap: true }),
  makeNode("information.visual_encoding", "Visual Encoding", "dimensions", "information", 2, "Marks, retinal channels, perceptual colour scales, and data truthfulness."),

  // Depth 2: Behaviour (9)
  makeNode("behaviour.states", "States", "dimensions", "behaviour", 2, "Rest, hover, focus, pressed, selected, disabled, loading, empty, error, and modes.", { highPriorityGap: true }),
  makeNode("behaviour.input", "Input", "dimensions", "behaviour", 2, "Pointer and touch, keyboard, gestures, direct manipulation, data entry, eyes and hands, and hardware controls.", { highPriorityGap: true }),
  makeNode("behaviour.feedback", "Feedback", "dimensions", "behaviour", 2, "Confirmation, progress, undo, alerts, sound feedback, and haptic feedback."),
  makeNode("behaviour.flow", "Flow", "dimensions", "behaviour", 2, "Steps, entry points, sensible defaults, reading position preservation, and handoffs.", { highPriorityGap: true }),
  makeNode("behaviour.model_output", "Model Output", "dimensions", "behaviour", 2, "Streaming, confidence, citations, telemetry split by occasion, context, fallbacks, steering, and explanation.", { highPriorityGap: true }),
  makeNode("behaviour.conversation", "Conversation", "dimensions", "behaviour", 2, "Turn-taking, repair, memory, and multimodal dialogue."),
  makeNode("behaviour.agency", "Agency", "dimensions", "behaviour", 2, "Autonomy level, plans, action guards, reversibility, delegation scope, and tool use visibility.", { highPriorityGap: true }),
  makeNode("behaviour.generative_ui", "Generative UI", "dimensions", "behaviour", 2, "Component vocabulary, generation constraints, style control, display mode, and generation states."),
  makeNode("behaviour.overlays", "Overlays", "dimensions", "behaviour", 2, "Floating sheets, popovers, side panels, and non-blocking overlay discipline."),

  // Depth 2: Sound (8)
  makeNode("sound.pitch", "Pitch", "dimensions", "sound", 2, "Fundamental frequency height of a non-speech UI tone."),
  makeNode("sound.register", "Register", "dimensions", "sound", 2, "Frequency band placement (low, mid, high) for tonal clarity."),
  makeNode("sound.timbre", "Timbre", "dimensions", "sound", 2, "Harmonic character and material quality of a UI sound."),
  makeNode("sound.rhythm", "Rhythm", "dimensions", "sound", 2, "Temporal pattern of acoustic impulses."),
  makeNode("sound.tempo", "Tempo", "dimensions", "sound", 2, "Pace of repeated acoustic cues."),
  makeNode("sound.loudness", "Loudness", "dimensions", "sound", 2, "Perceived acoustic volume calibrated in LUFS."),
  makeNode("sound.duration", "Sound Duration", "dimensions", "sound", 2, "Envelope length of a non-speech audio cue in ms."),
  makeNode("sound.variation", "Variation", "dimensions", "sound", 2, "Controlled acoustic variance preventing repetitive fatigue."),

  // Depth 2: Haptics (7)
  makeNode("haptics.event_type", "Haptic Event Type", "dimensions", "haptics", 2, "Transient impact, selection tick, notification, or continuous pattern."),
  makeNode("haptics.intensity", "Haptic Intensity", "dimensions", "haptics", 2, "Normalized tactile strength from 0 to 1."),
  makeNode("haptics.sharpness", "Haptic Sharpness", "dimensions", "haptics", 2, "Normalized crispness from dull (0) to crisp (1)."),
  makeNode("haptics.pulse_duration", "Pulse Duration", "dimensions", "haptics", 2, "Temporal duration of a vibration pulse in ms."),
  makeNode("haptics.vibration_frequency", "Vibration Frequency", "dimensions", "haptics", 2, "Oscillation frequency of tactile actuation in Hz."),
  makeNode("haptics.character", "Haptic Character", "dimensions", "haptics", 2, "Perceived mechanical feel of a tactile cue."),
  makeNode("haptics.texture", "Haptic Texture", "dimensions", "haptics", 2, "Micro-modulated tactile sensation during continuous scrubbing."),

  // Layer 2: Combinations (3 branches + depth 2)
  makeNode("combinations.pairing", "Pairing", "combinations", "combinations", 1, "Directed compatibility rules across colour, type, size and form, look and words, and cross-modal timing.", {
    measure: "Co-occurrence lift above usage-preserving null and held-out validation.",
    grounding: ["Albers 1963", "Schloss and Palmer 2011", "Ahn et al. 2011"],
    highPriorityGap: true
  }),
  makeNode("combinations.proportion", "Proportion", "combinations", "combinations", 1, "How much of each quality appears together: one primary, accent share, glass share, content share, and distinct value budgets.", {
    measure: "Primary action count per group, accent area share, glass share, content-to-chrome ratio.",
    highPriorityGap: true
  }),
  makeNode("combinations.personality", "Personality", "combinations", "combinations", 1, "The shared brand character joining look, words, and motion across a product.", {
    grounding: ["Fessenden NN/g 2017"]
  }),

  makeNode("combinations.pairing.colour_pairs", "Colour Pairs", "combinations", "combinations.pairing", 2, "Foreground ink on fill, border hue matched to tinted fill, and dark neutral polarity.", { highPriorityGap: true }),
  makeNode("combinations.pairing.type_pairs", "Type Pairs", "combinations", "combinations.pairing", 2, "Numeric values in mono, large display lighter weight, small UI avoids ultra-light weight.", { highPriorityGap: true }),
  makeNode("combinations.pairing.size_and_form", "Size and Form", "combinations", "combinations.pairing", 2, "Compact badges under 24px take pill radius; standard 24 to 56px controls avoid default pills.", { highPriorityGap: true }),
  makeNode("combinations.pairing.look_and_words", "Look and Words", "combinations", "combinations.pairing", 2, "Restraint congruence between visual architecture, motion energy, and copy register."),
  makeNode("combinations.proportion.one_primary", "One Primary", "combinations", "combinations.proportion", 2, "At most one visually dominant primary action per control group.", { highPriorityGap: true }),
  makeNode("combinations.proportion.accent_share", "Accent Share", "combinations", "combinations.proportion", 2, "Chromatic accent constrained to a deliberate minority of screen area.", { highPriorityGap: true }),
  makeNode("combinations.proportion.glass_share", "Glass Share", "combinations", "combinations.proportion", 2, "Translucent frosted glass reserved for focused floating controls rather than whole pages.", { highPriorityGap: true }),
  makeNode("combinations.proportion.content_share", "Content Share", "combinations", "combinations.proportion", 2, "Real design content dominates over navigation chrome and metadata.", { highPriorityGap: true }),
  makeNode("combinations.personality.signatures", "Signatures", "combinations", "combinations.personality", 2, "Recognizable structural motifs unique to a system."),
  makeNode("combinations.personality.energy", "Energy", "combinations", "combinations.personality", 2, "Cross-modal kinetic intensity checked for clashes between motion and voice."),

  // Layer 3: Quality (8 branches + depth 2)
  makeNode("quality.accessibility", "Accessibility", "quality", "quality", 1, "Contrast, target size, visible focus, reduced motion, zoom, text alternatives, and cognitive load.", {
    measure: "APCA Lc, WCAG 2.2 2.5.8 target size >= 24px, 2.4.7/2.4.11 focus, 2.3.3 reduced motion, 1.4.4 zoom.",
    grounding: ["W3C WCAG 2.2", "W3C COGA 2021"],
    highPriorityGap: true
  }),
  makeNode("quality.coherence", "Coherence", "quality", "quality", 1, "Token adherence, component reuse, bounded distinct values, cross-platform consistency, and convention.", {
    measure: "Token adherence ratio, distinct structural radii <= 4, font family cap <= 3."
  }),
  makeNode("quality.craft", "Craft", "quality", "quality", 1, "Sub-pixel hairline precision, zero clipping, zero unintended overlap, and clean seams."),
  makeNode("quality.performance", "Performance", "quality", "quality", 1, "Load speed, interaction responsiveness, layout stability, and RAIL budgets.", {
    grounding: ["Google Web Vitals"]
  }),
  makeNode("quality.trust", "Trust", "quality", "quality", 1, "Honest interfaces free of deceptive patterns, respecting privacy and consent.", {
    grounding: ["Mathur et al. 2019", "Cavoukian Privacy by Design"]
  }),
  makeNode("quality.preferences", "System Preferences", "quality", "quality", 1, "Honouring reduced motion, colour scheme, contrast, forced colours, and feedback opt-out."),
  makeNode("quality.wellbeing", "Wellbeing", "quality", "quality", 1, "Attention respect, fairness, and humane interaction pacing."),
  makeNode("quality.sustainability", "Sustainability", "quality", "quality", 1, "Efficient page weight, display energy, and proportionate animation.", {
    grounding: ["W3C Web Sustainability Guidelines"]
  }),

  makeNode("quality.accessibility.contrast", "Contrast", "quality", "quality.accessibility", 2, "Polarity-aware APCA Lc and WCAG contrast verified on foreground/background pairs."),
  makeNode("quality.accessibility.target_size", "Target Size", "quality", "quality.accessibility", 2, "Interactive hit targets meet at least 24x24 CSS px (28px+ preferred).", { highPriorityGap: true }),
  makeNode("quality.accessibility.focus_visible", "Focus Visible", "quality", "quality.accessibility", 2, "Unobscured keyboard focus indicator on every interactive element."),
  makeNode("quality.accessibility.reduced_motion", "Reduced Motion", "quality", "quality.accessibility", 2, "Deterministic reduced-motion fallback for transitions and spatial choreography."),
  makeNode("quality.accessibility.zoom", "Zoom", "quality", "quality.accessibility", 2, "Pinch zoom and text scaling remain unblocked (never user-scalable=no)."),
  makeNode("quality.accessibility.seizures", "Seizures and Physical Reactions", "quality", "quality.accessibility", 2, "No hazardous flashing or unguarded vestibular motion triggers."),
  makeNode("quality.coherence.token_use", "Token Use", "quality", "quality.coherence", 2, "Share of visual and layout values bound to named IR tokens rather than ad-hoc literals."),
  makeNode("quality.coherence.distinct_values", "Distinct Values", "quality", "quality.coherence", 2, "Bounded cardinality of structural radii, spacings, font sizes, and easing curves."),

  // Layer 4: Practice (8 branches + depth 2)
  makeNode("practice.agent_files", "Agent Files", "practice", "practice", 1, "Design skills, instruction files, design docs, and spec files read by coding agents.", {
    grounding: ["Agent Skills Specification", "AGENTS.md"]
  }),
  makeNode("practice.connectors", "Connectors", "practice", "practice", 1, "MCP servers, design tools, token files, and typed tool schemas.", {
    grounding: ["Model Context Protocol"]
  }),
  makeNode("practice.references", "References", "practice", "practice", 1, "Named real products, installed systems, captures, and inform-not-copy provenance rules."),
  makeNode("practice.process", "Process", "practice", "practice", 1, "How design is made: concept first, reference inspection, explicit geometry, real-size testing, family fit, traceable annotation, and honest trade-offs.", {
    measure: "Session gate checks verified against the 7-step design process standard.",
    grounding: ["TellOnce (arXiv:2606.13174)", "Design Process Standard"],
    highPriorityGap: true
  }),
  makeNode("practice.review", "Review", "practice", "practice", 1, "Corrections, forks, verdicts, restores, and apply-everywhere propagation."),
  makeNode("practice.evaluation", "Evaluation", "practice", "practice", 1, "Reference fidelity, human preference checks, judge loops, and deterministic spec linting."),
  makeNode("practice.design_system", "Design System", "practice", "practice", 1, "Token tiers, contribution models, versioning, theming, and system documentation."),
  makeNode("practice.research", "Research", "practice", "practice", 1, "Empirical evidence collection, measurement methods, and validity separation."),

  makeNode("practice.agent_files.skills", "Skills", "practice", "practice.agent_files", 2, "Installed third-party and local skill rules evaluated for agreements and contradictions against code and corrections.", { highPriorityGap: true }),
  makeNode("practice.references.inform_not_copy", "Inform Not Copy", "practice", "practice.references", 2, "Extract typed tokens, geometry, and principles with license provenance; never store third-party media."),
  makeNode("practice.process.concept", "Concept", "practice", "practice.process", 2, "Meaning first: derive the idea from what the thing is and write the rationale before drawing.", { highPriorityGap: true }),
  makeNode("practice.process.render_and_look", "Render and Look", "practice", "practice.process", 2, "Inspect rendered UI at real shipped sizes (16/32px, light/dark, live context) and name failures.", { highPriorityGap: true }),
  makeNode("practice.process.check", "Check", "practice", "practice.process", 2, "Run deterministic verification gates where unknown never counts as pass.", { highPriorityGap: true }),
  makeNode("practice.process.compare", "Compare", "practice", "practice.process", 2, "Check family fit against existing work and compare 2 to 3 options with honest trade-offs.", { highPriorityGap: true }),
  makeNode("practice.process.scope_of_change", "Scope of Change", "practice", "practice.process", 2, "Change only what was asked; keep existing working structure intact.", { highPriorityGap: true }),
  makeNode("practice.process.reuse_first", "Reuse First", "practice", "practice.process", 2, "Reach for existing tokens and system components before inventing one-offs.", { highPriorityGap: true }),
  makeNode("practice.review.corrections", "Corrections", "practice", "practice.review", 2, "Explicit before-to-after substitutions that outrank third-party skills and raw code defaults."),
  makeNode("practice.review.forks", "Forks", "practice", "practice.review", 2, "Decision forks between concrete options with recorded rationale."),

  // Fifth Root: Facets (4 branches + depth 2)
  makeNode("time", "Time", "facet", "facets", 1, "When a design fact occurred, was recorded, remained valid, or was superseded.", { facet: "time" }),
  makeNode("provenance", "Provenance", "facet", "facets", 1, "Origin source, ownership, measurement method, license, and independence group.", { facet: "provenance" }),
  makeNode("combinations.occasion", "Occasion", "facet", "facets", 1, "Product type, platform, audience, moment, surface, context of use, culture, and service layer.", { facet: "combinations.occasion", highPriorityGap: true }),
  makeNode("combinations.form_factor", "Form Factor", "facet", "facets", 1, "Physical display class: phone, tablet, laptop, monitor, TV, watch, car, and headset.", { facet: "combinations.form_factor", highPriorityGap: true }),

  makeNode("time.occurred", "Occurred", "facet", "time", 2, "Timestamp when the design decision or correction happened.", { facet: "time" }),
  makeNode("time.superseded", "Superseded", "facet", "time", 2, "Timestamp when newer taste invalidated an earlier choice without deleting history.", { facet: "time" }),
  makeNode("provenance.ownership", "Ownership", "facet", "provenance", 2, "Distinguishes owner taste, third-party references, standards, and synthetic fixtures.", { facet: "provenance" }),
  makeNode("provenance.licence", "Licence", "facet", "provenance", 2, "SPDX identifier and redistribution standing.", { facet: "provenance" }),
  makeNode("provenance.independence_group", "Independence Group", "facet", "provenance", 2, "Lineage cluster derived from measured claim overlap so duplicate lineages are not double-counted.", { facet: "provenance" }),

  makeNode("combinations.occasion.product", "Product Type", "facet", "combinations.occasion", 2, "Consumer app vs developer tool vs editorial monograph.", { facet: "combinations.occasion" }),
  makeNode("combinations.occasion.platform", "Platform", "facet", "combinations.occasion", 2, "Web, iOS, macOS, or XR target platform.", { facet: "combinations.occasion" }),
  makeNode("combinations.occasion.moment", "Moment", "facet", "combinations.occasion", 2, "Rest, first run, loading, error, inspect, or compose state.", { facet: "combinations.occasion" }),
  makeNode("combinations.occasion.surface", "Surface", "facet", "combinations.occasion", 2, "Specific surface or view where a rule applies.", { facet: "combinations.occasion" }),

  makeNode("combinations.form_factor.phone", "Phone", "facet", "combinations.form_factor", 2, "Compact width (<600dp), coarse touch pointer, no hover.", { facet: "combinations.form_factor" }),
  makeNode("combinations.form_factor.tablet", "Tablet", "facet", "combinations.form_factor", 2, "Medium to expanded width (600 to 1200dp), touch, pencil, and keyboard.", { facet: "combinations.form_factor" }),
  makeNode("combinations.form_factor.laptop", "Laptop", "facet", "combinations.form_factor", 2, "Expanded width (840 to 1600dp), fine pointer with hover and keyboard.", { facet: "combinations.form_factor" }),
  makeNode("combinations.form_factor.monitor", "Monitor", "facet", "combinations.form_factor", 2, "Extra-large width (1600dp+), desktop distance, multi-display workflows.", { facet: "combinations.form_factor" }),
  makeNode("combinations.form_factor.tv", "TV", "facet", "combinations.form_factor", 2, "10-foot viewing distance, focus-driven remote input.", { facet: "combinations.form_factor" }),
  makeNode("combinations.form_factor.watch", "Watch", "facet", "combinations.form_factor", 2, "Smallest glanceable display, crown and tap input.", { facet: "combinations.form_factor" }),
  makeNode("combinations.form_factor.car", "Car", "facet", "combinations.form_factor", 2, "Template-constrained glanceable interface (<=2s glances).", { facet: "combinations.form_factor" }),
  makeNode("combinations.form_factor.headset", "Headset", "facet", "combinations.form_factor", 2, "Unbounded 3D spatial space with eyes and hands input.", { facet: "combinations.form_factor" })
];

export const CANONICAL_ONTOLOGY_LINKS: readonly OntologyLinkSpec[] = [
  { source: "look.colour", target: "look.strokes", type: "pairs_with", rationale: "Borders on tinted fills inherit the fill hue in 82% of measured pairs." },
  { source: "look.type", target: "look.colour", type: "pairs_with", rationale: "Type size trades against ink contrast: large display carries full contrast while small caption sits quieter." },
  { source: "look.shape", target: "layout.size", type: "pairs_with", rationale: "Corner roundness pairs with control height: compact badges under 24px take pills while taller controls step down." },
  { source: "motion.timing", target: "motion.easing", type: "pairs_with", rationale: "Easing classes pair with duration windows: defaults at 120-180ms, overshoot curves at 240-320ms, springs at 320-480ms." },
  { source: "behaviour.states", target: "motion.transitions", type: "pairs_with", rationale: "Each interactive state pairs a look shift with a deterministic non-linear motion transition." },
  { source: "look.depth", target: "look.strokes", type: "pairs_with", rationale: "Elevation models trade hairlines, fills, and shadows as a coupled surface grammar." },
  { source: "combinations.pairing.colour_pairs", target: "look.colour", type: "pairs_with", rationale: "Foreground ink only has meaning when evaluated as a directed pair against its background fill." },
  { source: "combinations.pairing.type_pairs", target: "look.type", type: "pairs_with", rationale: "Numeric telemetry pairs with monospace while display headings step lighter in weight." },
  { source: "combinations.pairing.size_and_form", target: "look.shape", type: "pairs_with", rationale: "Element height bounds roundness strategy across buttons, inputs, and badges." },
  { source: "combinations.pairing.look_and_words", target: "words.voice", type: "pairs_with", rationale: "Visual restraint and voice register align through shared brand character." },

  { source: "information.hierarchy", target: "look.type", type: "touches", rationale: "Information hierarchy is rendered through typographic scale, weight, and spacing contrast." },
  { source: "information.hierarchy", target: "layout.grouping", type: "touches", rationale: "Hierarchy relies on proximity and indentation rather than nested container boxes." },
  { source: "information.organisation", target: "layout.grid", type: "touches", rationale: "Single-surface organisation governs grid tracks and primary content framing." },
  { source: "information.disclosure", target: "behaviour.overlays", type: "touches", rationale: "Progressive disclosure opens details in non-blocking sheets or side panels." },
  { source: "information.data_display", target: "look.typesetting", type: "touches", rationale: "Numeric metrics require tabular figures and aligned decimal baselines." },
  { source: "information.navigation", target: "behaviour.flow", type: "touches", rationale: "Navigation structure shapes entry points, way-back paths, and task continuity." },
  { source: "behaviour.feedback", target: "sound", type: "touches", rationale: "Feedback events trigger non-speech sound cues when enabled." },
  { source: "behaviour.feedback", target: "haptics", type: "touches", rationale: "Feedback events trigger tactile haptic patterns on supported hardware." },
  { source: "behaviour.model_output", target: "words.voice", type: "touches", rationale: "Model responses, citations, and telemetry must obey the active voice grammar." },
  { source: "behaviour.model_output", target: "information.disclosure", type: "touches", rationale: "Model telemetry hides on consumer documents and reveals on developer tools." },
  { source: "behaviour.agency", target: "information.organisation", type: "touches", rationale: "Agent plans, tool-use summaries, and approval guards live cleanly within the workspace surface." },
  { source: "motion.choreography", target: "layout.spatial", type: "touches", rationale: "Scroll-driven and 3D choreography couples camera trajectories to spatial layout layers." },
  { source: "combinations.proportion.glass_share", target: "look.depth", type: "touches", rationale: "Glass share limits translucent backdrop blur to focused floating chrome." },
  { source: "combinations.proportion.accent_share", target: "look.colour", type: "touches", rationale: "Accent share bounds chromatic coverage so neutral surfaces carry structure." },
  { source: "combinations.proportion.one_primary", target: "behaviour.states", type: "touches", rationale: "One-primary proportion separates the dominant action from secondary controls." },
  { source: "combinations.personality.energy", target: "motion.easing", type: "touches", rationale: "Energy checks motion overshoot and peak velocity against restrained voice registers." },
  { source: "words.voice", target: "information.hierarchy", type: "touches", rationale: "Concise 1 to 3 word Title Case headings keep visual hierarchy scannable." },
  { source: "layout.space", target: "look.shape", type: "touches", rationale: "Concentric corner nesting relates inner radius to outer radius minus container padding." },

  { source: "quality.accessibility.contrast", target: "look.colour", type: "judges", rationale: "APCA 0.0.98G-4g contrast judges every foreground/background colour pair." },
  { source: "quality.accessibility.contrast", target: "combinations.pairing.colour_pairs", type: "judges", rationale: "Contrast thresholds validate colour pairing legibility." },
  { source: "quality.accessibility.target_size", target: "layout.size", type: "judges", rationale: "WCAG 2.2 2.5.8 requires interactive hit targets of at least 24x24 CSS px." },
  { source: "quality.accessibility.target_size", target: "behaviour.input", type: "judges", rationale: "Minimum touch and pointer target size governs reliable input actuation." },
  { source: "quality.accessibility.focus_visible", target: "behaviour.states", type: "judges", rationale: "WCAG 2.4.7 and 2.4.11 judge visible, unobscured keyboard focus states." },
  { source: "quality.accessibility.reduced_motion", target: "motion.transitions", type: "judges", rationale: "WCAG 2.3.3 requires reduced-motion fallbacks on transitions and choreography." },
  { source: "quality.accessibility.zoom", target: "layout.adaptation", type: "judges", rationale: "WCAG 1.4.4 forbids blocking viewport zoom with user-scalable=no." },
  { source: "quality.coherence.token_use", target: "look.colour", type: "judges", rationale: "Token adherence measures how many emitted colours trace back to declared IR tokens." },
  { source: "quality.coherence.distinct_values", target: "look.shape", type: "judges", rationale: "Coherence caps structural corner radii to 4 distinct values plus pill and circle." },
  { source: "quality.coherence", target: "combinations.proportion", type: "judges", rationale: "Coherence evaluates whether composed proportions remain internally unified." },
  { source: "quality.craft", target: "layout.alignment", type: "judges", rationale: "Craft checks clipping, unintended overlap, and hairline precision." },
  { source: "quality.preferences", target: "motion", type: "judges", rationale: "System preferences govern reduced motion and animation pacing." },
  { source: "quality.trust", target: "behaviour.agency", type: "judges", rationale: "Trust evaluates transparency, reversibility, and approval guards in agentic UI." },

  { source: "practice.process.concept", target: "combinations.personality", type: "shapes", rationale: "Step 1 of the design standard derives meaning and rationale before choosing visual form." },
  { source: "practice.references.inform_not_copy", target: "look", type: "shapes", rationale: "Step 2 inspects real references with license provenance before drawing elements." },
  { source: "practice.process.render_and_look", target: "quality.craft", type: "shapes", rationale: "Step 4 tests rendered interfaces at shipped sizes and light/dark contexts." },
  { source: "practice.process.check", target: "quality.accessibility", type: "shapes", rationale: "Deterministic checks verify accessibility and never pass unknown status." },
  { source: "practice.process.compare", target: "quality.coherence", type: "shapes", rationale: "Step 5 verifies family fit against existing work and evaluates 2 to 3 options." },
  { source: "practice.process.scope_of_change", target: "information.organisation", type: "shapes", rationale: "Strict scope discipline prevents unwanted sections or chrome creep." },
  { source: "practice.process.reuse_first", target: "quality.coherence.token_use", type: "shapes", rationale: "Reusing existing tokens and components prevents ad-hoc value drift." },
  { source: "practice.agent_files.skills", target: "look.depth", type: "shapes", rationale: "Installed design skills emit bans and guidance on shadows, glass, and surfaces." },
  { source: "practice.agent_files.skills", target: "words.voice", type: "shapes", rationale: "Design skills specify microcopy rules on casing, em dashes, and filler patterns." },
  { source: "practice.review.corrections", target: "information", type: "shapes", rationale: "Owner corrections carry highest precedence in reshaping information structure." },
  { source: "practice.review.forks", target: "combinations", type: "shapes", rationale: "Recorded design forks capture trade-off choices across whole compositions." },

  { source: "look", target: "combinations.occasion.platform", type: "varies_with", rationale: "Platform per-role medians differ measurably across web, iOS, macOS, and XR." },
  { source: "look.colour", target: "combinations.occasion.moment", type: "varies_with", rationale: "Status and theme colours depend on the active scheme and interaction moment." },
  { source: "motion.easing", target: "combinations.occasion.platform", type: "varies_with", rationale: "Native apps favour springs while web surfaces favour cubic-bezier curves." },
  { source: "words.tone", target: "combinations.occasion.moment", type: "varies_with", rationale: "Copy tone varies by moment: quiet loading states, direct errors, focused actions." },
  { source: "layout.adaptation", target: "combinations.form_factor.phone", type: "varies_with", rationale: "Compact phones require native/compact layouts rather than squeezed desktop grids." },
  { source: "layout.grid", target: "combinations.form_factor.laptop", type: "varies_with", rationale: "Laptop widths govern breakpoints, content width, hover, and density." },
  { source: "layout.grid", target: "combinations.form_factor.monitor", type: "varies_with", rationale: "Monitor widths expand multi-column spatial canvases and side-by-side inspection." },
  { source: "layout.spatial", target: "combinations.form_factor.headset", type: "varies_with", rationale: "Spatial placement, comfort distance, and eyes-and-hands input apply on headsets." },
  { source: "behaviour.input", target: "combinations.form_factor.phone", type: "varies_with", rationale: "Touch form factors lack hover and require coarse pointer target sizing." },
  { source: "behaviour.model_output", target: "combinations.occasion.product", type: "varies_with", rationale: "Consumer documents hide AI processing telemetry while developer tools surface it." },
  { source: "information.hierarchy", target: "combinations.form_factor.watch", type: "varies_with", rationale: "Glanceable form factors compress hierarchy to a single immediate readout." },
  { source: "information.hierarchy", target: "combinations.form_factor.car", type: "varies_with", rationale: "Automotive displays restrict glances to under 2 seconds with system templates." },
  { source: "practice.review.corrections", target: "time.occurred", type: "varies_with", rationale: "Latest correction by occurred timestamp wins when taste evolves over time." },
  { source: "practice.references", target: "provenance.licence", type: "varies_with", rationale: "Reference handling and redistribution rights vary with SPDX license standing." },
  { source: "practice.agent_files.skills", target: "provenance.independence_group", type: "varies_with", rationale: "Skill priors deduplicate overlapping lineages via measured claim overlap." }
];

export const ONTOLOGY_NODE_MAP: ReadonlyMap<string, OntologyNodeSpec> = new Map(
  CANONICAL_ONTOLOGY_NODES.map((n) => [n.id, n])
);
