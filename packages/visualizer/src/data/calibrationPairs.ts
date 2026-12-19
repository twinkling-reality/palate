import type { MediumKind, RenderedObservation } from "@palate/ir";

export type CalibrationSpecimenId =
  | "surface_hairline"
  | "surface_heavy_frame"
  | "row_uniform"
  | "row_mismatched"
  | "axis_unified"
  | "axis_scattered"
  | "contrast_crisp"
  | "contrast_washed"
  | "heading_direct"
  | "heading_eyebrow"
  | "copy_plain"
  | "copy_filler"
  | "prose_short"
  | "prose_long"
  | "timeline_tight"
  | "timeline_stalled";

export interface CalibrationOptionSpec {
  label: string;
  caption: string;
  specimen: CalibrationSpecimenId;
  summary: string;
  observation: RenderedObservation;
}

export interface CalibrationPairSpec {
  id: string;
  title: string;
  prompt: string;
  medium: MediumKind;
  platform: string;
  surface: string;
  productType: string;
  ontologyTags: string[];
  craftConceptIds: string[];
  candidateCheckKinds: string[];
  ownerWordsForA: string;
  ownerWordsForB: string;
  optionA: CalibrationOptionSpec;
  optionB: CalibrationOptionSpec;
}

function webObs(
  id: string,
  surface: string,
  boxes: RenderedObservation["boxes"],
  copyLines: RenderedObservation["copyLines"] = []
): RenderedObservation {
  return {
    schemaVersion: "palate.observation/v1",
    id,
    capturedAt: "2026-12-18T12:00:00.000Z",
    context: {
      productType: "design_inspector",
      platform: "web",
      surface,
      formFactor: "laptop",
      occasion: "calibration",
      medium: "web_dom"
    },
    medium: "web_dom",
    viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
    scroll: { x: 0, y: 0, docHeightPx: 900 },
    pageBackgroundHex: "#eaeaea",
    boxes,
    copyLines
  };
}

function makeBox(
  id: number,
  key: string,
  parentId: number | null,
  tag: string,
  role: string | null,
  text: string | null,
  rect: { x: number; y: number; w: number; h: number },
  bgHex: string,
  colorHex: string,
  opts?: { bordered?: boolean; radiusPx?: number; sizePx?: number; letterSpacingEm?: number; headingLevel?: number | null }
): RenderedObservation["boxes"][number] {
  return {
    id,
    key,
    parentId,
    tag,
    role,
    headingLevel: opts?.headingLevel ?? null,
    name: text,
    text,
    textLines: text ? 1 : 0,
    rect,
    textExtent: text ? rect : null,
    opacity: 1,
    visibleShare: 1,
    position: "static",
    zIndex: null,
    bgHex,
    colorHex,
    filled: true,
    bordered: opts?.bordered ?? false,
    isMedia: false,
    font: {
      family: "Geist",
      sizePx: opts?.sizePx ?? 14,
      weight: 400,
      ...(opts?.letterSpacingEm !== undefined ? { letterSpacingEm: opts.letterSpacingEm } : {})
    },
    radiusPx: opts?.radiusPx ?? 6,
    paddingPx: [0, 12, 0, 12],
    focusable: role === "button",
    expanded: null,
    selected: null,
    controlsId: null,
    domId: null,
    href: null
  };
}

export const CALIBRATION_PAIRS: readonly CalibrationPairSpec[] = [
  {
    id: "cal:surface-separation",
    title: "Surface separation",
    prompt: "How should a docked sheet separate from the neutral field?",
    medium: "web_dom",
    platform: "web",
    surface: "docked_sheet",
    productType: "design_inspector",
    ontologyTags: ["look.depth", "look.strokes"],
    craftConceptIds: ["craft:space-over-dividers"],
    candidateCheckKinds: ["apca_contrast"],
    ownerWordsForA: "Keep docked sheets flat matte white bounded by a 1px hairline with zero drop shadow.",
    ownerWordsForB: "Frame docked sheets with a thick dark outer bezel.",
    optionA: {
      label: "Matte 1px hairline",
      caption: "Flat white paper separated by a quiet 1px rule",
      specimen: "surface_hairline",
      summary: "Flat matte white docked sheet with a 1px hairline border and zero drop shadow.",
      observation: webObs("obs:cal:surf:a", "docked_sheet", [
        makeBox(1, "sheet", null, "aside", "complementary", "Inspector", { x: 1080, y: 16, w: 344, h: 868 }, "#ffffff", "#050505", { bordered: true, radiusPx: 12 })
      ])
    },
    optionB: {
      label: "Heavy outer frame",
      caption: "Thick high-contrast bezel border around floating panel",
      specimen: "surface_heavy_frame",
      summary: "Floating panel wrapped in a heavy multi-pixel dark bezel frame.",
      observation: webObs("obs:cal:surf:b", "docked_sheet", [
        makeBox(1, "sheet", null, "aside", "complementary", "Inspector", { x: 1080, y: 16, w: 344, h: 868 }, "#f7f7f7", "#050505", { bordered: true, radiusPx: 16 })
      ])
    }
  },
  {
    id: "cal:row-rhythm",
    title: "Control row rhythm",
    prompt: "Should adjacent buttons on one bar share an exact height?",
    medium: "web_dom",
    platform: "web",
    surface: "header_toolbar",
    productType: "workspace_shell",
    ontologyTags: ["layout.size", "combinations.pairing.size_and_form"],
    craftConceptIds: ["craft:row-height-rhythm"],
    candidateCheckKinds: ["row_same_size", "min_hit_target"],
    ownerWordsForA: "Lock every sibling button in a toolbar row to an identical 34px height.",
    ownerWordsForB: "Allow primary buttons to sit taller than adjacent secondary pills.",
    optionA: {
      label: "Uniform 34px row",
      caption: "All controls share one 34px height and baseline",
      specimen: "row_uniform",
      summary: "All toolbar buttons share an identical 34px height with 0px spread.",
      observation: webObs("obs:cal:row:a", "header_toolbar", [
        makeBox(1, "bar", null, "header", "banner", null, { x: 0, y: 0, w: 680, h: 44 }, "#ffffff", "#050505"),
        makeBox(2, "btn-cloud", 1, "button", "button", "Cloud", { x: 8, y: 5, w: 68, h: 34 }, "#050505", "#ffffff", { radiusPx: 9999 }),
        makeBox(3, "btn-mosaic", 1, "button", "button", "Mosaic", { x: 82, y: 5, w: 72, h: 34 }, "#ffffff", "#050505", { bordered: true, radiusPx: 9999 })
      ])
    },
    optionB: {
      label: "Stepped heights",
      caption: "Primary action stands 14px taller than neighbor",
      specimen: "row_mismatched",
      summary: "Toolbar mixed 22px secondary pills beside 38px primary actions.",
      observation: webObs("obs:cal:row:b", "header_toolbar", [
        makeBox(1, "bar", null, "header", "banner", null, { x: 0, y: 0, w: 680, h: 44 }, "#ffffff", "#050505"),
        makeBox(2, "btn-cloud", 1, "button", "button", "Cloud", { x: 8, y: 11, w: 68, h: 22 }, "#050505", "#ffffff", { radiusPx: 9999 }),
        makeBox(3, "btn-mosaic", 1, "button", "button", "Mosaic", { x: 82, y: 3, w: 72, h: 38 }, "#ffffff", "#050505", { bordered: true, radiusPx: 9999 })
      ])
    }
  },
  {
    id: "cal:action-axis",
    title: "Sheet action axis",
    prompt: "Where should sheet actions sit relative to each other?",
    medium: "web_dom",
    platform: "web",
    surface: "docked_sheet",
    productType: "design_inspector",
    ontologyTags: ["layout.grouping", "information.hierarchy"],
    craftConceptIds: ["craft:actions-on-one-axis"],
    candidateCheckKinds: ["actions_on_one_axis"],
    ownerWordsForA: "Place Clear and Done together on one shared bottom action axis.",
    ownerWordsForB: "Keep Close in the top-right corner separate from bottom buttons.",
    optionA: {
      label: "One shared axis",
      caption: "Clear and Done aligned on a single bottom row",
      specimen: "axis_unified",
      summary: "All sheet actions aligned cleanly along one shared bottom baseline.",
      observation: webObs("obs:cal:axis:a", "docked_sheet", [
        makeBox(1, "sheet", null, "aside", "complementary", null, { x: 1080, y: 0, w: 360, h: 900 }, "#ffffff", "#050505"),
        makeBox(2, "btn-clear", 1, "button", "button", "Clear", { x: 1104, y: 844, w: 72, h: 32 }, "#ffffff", "#050505", { bordered: true }),
        makeBox(3, "btn-done", 1, "button", "button", "Done", { x: 1344, y: 844, w: 72, h: 32 }, "#050505", "#ffffff")
      ])
    },
    optionB: {
      label: "Split corners",
      caption: "Close stranded top-right while Done sits at bottom",
      specimen: "axis_scattered",
      summary: "Close sat stranded in top-right header while Done sat at bottom.",
      observation: webObs("obs:cal:axis:b", "docked_sheet", [
        makeBox(1, "sheet", null, "aside", "complementary", null, { x: 1080, y: 0, w: 360, h: 900 }, "#ffffff", "#050505"),
        makeBox(2, "btn-close", 1, "button", "button", "Close", { x: 1380, y: 16, w: 48, h: 28 }, "#f3f3f3", "#050505"),
        makeBox(3, "btn-done", 1, "button", "button", "Done", { x: 1344, y: 844, w: 72, h: 32 }, "#050505", "#ffffff")
      ])
    }
  },
  {
    id: "cal:contrast-polarity",
    title: "Ink contrast floor",
    prompt: "Which body text contrast feels right on matte white paper?",
    medium: "web_dom",
    platform: "web",
    surface: "inspector_table",
    productType: "design_inspector",
    ontologyTags: ["look.colour", "combinations.pairing.colour_pairs"],
    craftConceptIds: ["craft:apca-polarity-lock"],
    candidateCheckKinds: ["apca_contrast"],
    ownerWordsForA: "Keep body ink crisp at #050505 on #FFFFFF with APCA Lc above 75.",
    ownerWordsForB: "Use ultra-soft light gray body copy for minimal emphasis.",
    optionA: {
      label: "Crisp #050505 ink",
      caption: "APCA Lc 106 body contrast on #FFFFFF",
      specimen: "contrast_crisp",
      summary: "High-contrast #050505 body text on matte white paper (APCA Lc 106).",
      observation: webObs("obs:cal:con:a", "inspector_table", [
        makeBox(1, "body-text", null, "p", "paragraph", "Measured surface tokens stay legible.", { x: 40, y: 40, w: 280, h: 22 }, "#ffffff", "#050505")
      ])
    },
    optionB: {
      label: "Washed #9B9B9B ink",
      caption: "Low-contrast pale gray body copy (APCA Lc 50)",
      specimen: "contrast_washed",
      summary: "Washed-out #9B9B9B gray body text on white falling below APCA floor.",
      observation: webObs("obs:cal:con:b", "inspector_table", [
        makeBox(1, "body-text", null, "p", "paragraph", "Measured surface tokens stay legible.", { x: 40, y: 40, w: 280, h: 22 }, "#ffffff", "#9b9b9b")
      ])
    }
  },
  {
    id: "cal:heading-hierarchy",
    title: "Heading entry",
    prompt: "Should a panel open directly with its title or add an uppercase count label?",
    medium: "web_dom",
    platform: "web",
    surface: "docked_sheet",
    productType: "design_inspector",
    ontologyTags: ["words.voice", "look.type"],
    craftConceptIds: ["craft:zero-filler-copy"],
    candidateCheckKinds: ["no_eyebrow_count"],
    ownerWordsForA: "Lead directly with a clean Newsreader title and omit uppercase count eyebrows.",
    ownerWordsForB: "Prefix section headings with tracked uppercase item count labels.",
    optionA: {
      label: "Direct title",
      caption: "Clean Newsreader title with zero count eyebrow",
      specimen: "heading_direct",
      summary: "Panel opened directly with a clean Newsreader title and zero eyebrow badge.",
      observation: webObs(
        "obs:cal:head:a",
        "docked_sheet",
        [makeBox(1, "title", null, "h2", "heading", "Systems", { x: 24, y: 20, w: 120, h: 28 }, "#ffffff", "#050505", { sizePx: 24, headingLevel: 2 })],
        [{ slot: "heading", text: "Systems", boxKey: "title" }]
      )
    },
    optionB: {
      label: "Count eyebrow",
      caption: "Tracked uppercase item counter stacked above title",
      specimen: "heading_eyebrow",
      summary: "Panel stacked an uppercase count-as-label eyebrow above the heading.",
      observation: webObs(
        "obs:cal:head:b",
        "docked_sheet",
        [makeBox(1, "eyebrow", null, "span", null, "14 SYSTEMS", { x: 24, y: 12, w: 96, h: 14 }, "#ffffff", "#666666", { sizePx: 10, letterSpacingEm: 0.08 })],
        [{ slot: "eyebrow", text: "14 SYSTEMS", boxKey: "eyebrow" }]
      )
    }
  },
  {
    id: "cal:copy-voice",
    title: "Microcopy voice",
    prompt: "Which tone fits system status and documentation notes?",
    medium: "prose_doc",
    platform: "docs_prose",
    surface: "status_copy",
    productType: "technical_docs",
    ontologyTags: ["words.voice"],
    craftConceptIds: ["craft:zero-filler-copy"],
    candidateCheckKinds: ["no_banned_filler"],
    ownerWordsForA: "Write plain outcome-first technical copy with zero marketing filler words.",
    ownerWordsForB: "Use enthusiastic launch phrasing to celebrate new capabilities.",
    optionA: {
      label: "Plain outcome",
      caption: "Direct, factual wording with zero filler",
      specimen: "copy_plain",
      summary: "Plain outcome-first technical copy with zero marketing filler.",
      observation: {
        schemaVersion: "palate.observation/v1",
        id: "obs:cal:copy:a",
        capturedAt: "2026-12-18T12:00:00.000Z",
        context: { productType: "technical_docs", platform: "docs_prose", surface: "status_copy", formFactor: "laptop", occasion: "calibration", medium: "prose_doc" },
        medium: "prose_doc",
        viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
        scroll: { x: 0, y: 0, docHeightPx: 900 },
        pageBackgroundHex: "#ffffff",
        boxes: [],
        copyLines: [],
        payload: {
          medium: "prose_doc",
          blocks: [{ id: "blk:1", kind: "paragraph", text: "Checks run offline before review. Local state stays on disk." }],
          sentenceLengths: [5, 5],
          punctuationCounts: { emDash: 0, exclamation: 0, middleDot: 0, semicolon: 0 },
          registerCues: ["plain_english"]
        }
      }
    },
    optionB: {
      label: "Hype filler",
      caption: "Promotional adjectives wrapping the feature",
      specimen: "copy_filler",
      summary: "Promotional copy filled with delighted, seamlessly, and unlock filler.",
      observation: {
        schemaVersion: "palate.observation/v1",
        id: "obs:cal:copy:b",
        capturedAt: "2026-12-18T12:00:00.000Z",
        context: { productType: "technical_docs", platform: "docs_prose", surface: "status_copy", formFactor: "laptop", occasion: "calibration", medium: "prose_doc" },
        medium: "prose_doc",
        viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
        scroll: { x: 0, y: 0, docHeightPx: 900 },
        pageBackgroundHex: "#ffffff",
        boxes: [],
        copyLines: [],
        payload: {
          medium: "prose_doc",
          blocks: [{ id: "blk:1", kind: "paragraph", text: "We are delighted to seamlessly unlock local verification and leverage smarter workflows." }],
          sentenceLengths: [12],
          punctuationCounts: { emDash: 0, exclamation: 0, middleDot: 0, semicolon: 0 },
          registerCues: ["marketing_hype"]
        }
      }
    }
  },
  {
    id: "cal:sentence-cadence",
    title: "Prose sentence cadence",
    prompt: "Which sentence rhythm reads faster in technical summaries?",
    medium: "prose_doc",
    platform: "docs_prose",
    surface: "release_notes",
    productType: "technical_docs",
    ontologyTags: ["words.voice"],
    craftConceptIds: ["craft:zero-filler-copy"],
    candidateCheckKinds: ["max_avg_sentence_words"],
    ownerWordsForA: "Keep technical prose sentences short and direct under 14 words.",
    ownerWordsForB: "Combine all context into one comprehensive multi-clause sentence.",
    optionA: {
      label: "Short direct clauses",
      caption: "Averaging 6 words per sentence",
      specimen: "prose_short",
      summary: "Short technical prose averaging 6 words per sentence.",
      observation: {
        schemaVersion: "palate.observation/v1",
        id: "obs:cal:prose:a",
        capturedAt: "2026-12-18T12:00:00.000Z",
        context: { productType: "technical_docs", platform: "docs_prose", surface: "release_notes", formFactor: "laptop", occasion: "calibration", medium: "prose_doc" },
        medium: "prose_doc",
        viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
        scroll: { x: 0, y: 0, docHeightPx: 900 },
        pageBackgroundHex: "#ffffff",
        boxes: [],
        copyLines: [],
        payload: {
          medium: "prose_doc",
          blocks: [{ id: "blk:1", kind: "paragraph", text: "Ledger writes stay local. Every event hashes the prior entry cleanly." }],
          sentenceLengths: [4, 7],
          punctuationCounts: { emDash: 0, exclamation: 0, middleDot: 0, semicolon: 0 },
          registerCues: ["plain_english", "concise_cadence"]
        }
      }
    },
    optionB: {
      label: "Long compound clause",
      caption: "Single 26-word multi-clause explanation",
      specimen: "prose_long",
      summary: "Sprawling 26-word single-sentence prose explanation.",
      observation: {
        schemaVersion: "palate.observation/v1",
        id: "obs:cal:prose:b",
        capturedAt: "2026-12-18T12:00:00.000Z",
        context: { productType: "technical_docs", platform: "docs_prose", surface: "release_notes", formFactor: "laptop", occasion: "calibration", medium: "prose_doc" },
        medium: "prose_doc",
        viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
        scroll: { x: 0, y: 0, docHeightPx: 900 },
        pageBackgroundHex: "#ffffff",
        boxes: [],
        copyLines: [],
        payload: {
          medium: "prose_doc",
          blocks: [
            {
              id: "blk:1",
              kind: "paragraph",
              text: "Every single ledger mutation that occurs during your workspace session is synchronously written to the local database while also chaining cryptographic digests across all historical entries."
            }
          ],
          sentenceLengths: [26],
          punctuationCounts: { emDash: 0, exclamation: 0, middleDot: 0, semicolon: 0 },
          registerCues: ["verbose_cadence"]
        }
      }
    }
  },
  {
    id: "cal:timeline-pacing",
    title: "Cut pacing & holds",
    prompt: "Which demo video edit rhythm keeps attention without feeling hurried?",
    medium: "timeline_cut",
    platform: "video_timeline",
    surface: "rough_cut",
    productType: "product_demo_film",
    ontologyTags: ["motion.timing"],
    craftConceptIds: ["craft:coupled-motion-kinematics"],
    candidateCheckKinds: ["max_held_frame_ms", "cut_pacing_variance"],
    ownerWordsForA: "Cut static held frames below 900ms and keep cut rhythm balanced with J-cuts.",
    ownerWordsForB: "Hold opening title frames over 2 seconds before rapid flash cuts.",
    optionA: {
      label: "Tight balanced cuts",
      caption: "2.4s / 1.9s / 2.2s shots, <350ms holds, J-cut lead",
      specimen: "timeline_tight",
      summary: "Balanced 2s shots with holds under 350ms and 0.14 pacing variance.",
      observation: {
        schemaVersion: "palate.observation/v1",
        id: "obs:cal:tl:a",
        capturedAt: "2026-12-18T12:00:00.000Z",
        context: { productType: "product_demo_film", platform: "video_timeline", surface: "rough_cut", formFactor: "monitor", occasion: "calibration", medium: "timeline_cut" },
        medium: "timeline_cut",
        viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
        scroll: { x: 0, y: 0, docHeightPx: 900 },
        pageBackgroundHex: "#eaeaea",
        boxes: [],
        copyLines: [],
        payload: {
          medium: "timeline_cut",
          shots: [
            { id: "shot:1", label: "Action open", durationMs: 2400, heldFrameMs: 300, transitionKind: "j_cut", jCutOffsetMs: -160 },
            { id: "shot:2", label: "Interaction", durationMs: 1900, heldFrameMs: 240, transitionKind: "hard_cut", jCutOffsetMs: -100 },
            { id: "shot:3", label: "Lockup", durationMs: 2200, heldFrameMs: 320, transitionKind: "hard_cut", jCutOffsetMs: 0 }
          ],
          pacingVariance: 0.14,
          fps: 24,
          aspectRatio: "16:9"
        }
      }
    },
    optionB: {
      label: "Dead hold + flash",
      caption: "6.8s hold (2.1s static) followed by 0.25s flash",
      specimen: "timeline_stalled",
      summary: "Opening lingered on a 2.1s static hold before a 250ms flash cut.",
      observation: {
        schemaVersion: "palate.observation/v1",
        id: "obs:cal:tl:b",
        capturedAt: "2026-12-18T12:00:00.000Z",
        context: { productType: "product_demo_film", platform: "video_timeline", surface: "rough_cut", formFactor: "monitor", occasion: "calibration", medium: "timeline_cut" },
        medium: "timeline_cut",
        viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
        scroll: { x: 0, y: 0, docHeightPx: 900 },
        pageBackgroundHex: "#eaeaea",
        boxes: [],
        copyLines: [],
        payload: {
          medium: "timeline_cut",
          shots: [
            { id: "shot:1", label: "Static open", durationMs: 6800, heldFrameMs: 2100, transitionKind: "fade", jCutOffsetMs: 0 },
            { id: "shot:2", label: "Flash cut", durationMs: 250, heldFrameMs: 1500, transitionKind: "hard_cut", jCutOffsetMs: 0 }
          ],
          pacingVariance: 0.78,
          fps: 24,
          aspectRatio: "16:9"
        }
      }
    }
  }
];

export interface CalibrationRequestPayload {
  pairId: string;
  keptOption: "A" | "B";
  medium: MediumKind;
  platform: string;
  surface: string;
  productType: string;
  ownerWords: string;
  beforeSummary: string;
  afterSummary: string;
  beforeObservation: RenderedObservation;
  afterObservation: RenderedObservation;
  ontologyTags: string[];
  craftConceptIds: string[];
  candidateCheckKinds: string[];
}

export function buildCalibrationTrajectoryPayload(
  pair: CalibrationPairSpec,
  keptOption: "A" | "B"
): CalibrationRequestPayload {
  const kept = keptOption === "A" ? pair.optionA : pair.optionB;
  const rejected = keptOption === "A" ? pair.optionB : pair.optionA;
  return {
    pairId: pair.id,
    keptOption,
    medium: pair.medium,
    platform: pair.platform,
    surface: pair.surface,
    productType: pair.productType,
    ownerWords: keptOption === "A" ? pair.ownerWordsForA : pair.ownerWordsForB,
    beforeSummary: rejected.summary,
    afterSummary: kept.summary,
    beforeObservation: rejected.observation,
    afterObservation: kept.observation,
    ontologyTags: [...pair.ontologyTags],
    craftConceptIds: [...pair.craftConceptIds],
    candidateCheckKinds: [...pair.candidateCheckKinds]
  };
}
