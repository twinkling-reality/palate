import {
  parseRenderedObservation,
  type MediumKind,
  type RenderedBox,
  type RenderedObservation,
  type TasteAxisId
} from "@palate/ir";
import {
  TASTE_AXIS_DESCRIPTORS,
  computePerceptualField,
  computePerceptualVector,
  type ActiveCalibrationPair
} from "@palate/solver";

export interface ParametricSpecimenOption {
  value: number;
  label: string;
  caption: string;
  summary: string;
  html: string;
  cssVars: Record<string, string>;
  observation: RenderedObservation;
}

export interface ParametricSpecimenPair {
  id: string;
  axis: TasteAxisId;
  title: string;
  prompt: string;
  valueA: number;
  valueB: number;
  predictedWinProbA: number;
  expectedInformationGain: number;
  medium: MediumKind;
  platform: string;
  surface: string;
  productType: string;
  ontologyTags: string[];
  craftConceptIds: string[];
  candidateCheckKinds: string[];
  optionA: ParametricSpecimenOption;
  optionB: ParametricSpecimenOption;
}

export interface ActiveCalibrationRequestPayload {
  pairId: string;
  axis: TasteAxisId;
  valueA: number;
  valueB: number;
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

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function makeBox(
  id: number,
  key: string,
  parentId: number | null,
  tag: string,
  role: string | null,
  text: string | null,
  rect: { x: number; y: number; w: number; h: number },
  bgHex: string | null,
  colorHex: string,
  opts?: {
    bordered?: boolean;
    filled?: boolean;
    radiusPx?: number;
    sizePx?: number;
    weight?: number;
    lineHeightPx?: number;
    headingLevel?: number | null;
    family?: string;
  }
): RenderedBox {
  const sizePx = opts?.sizePx ?? 14;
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
    filled: opts?.filled ?? bgHex !== null,
    bordered: opts?.bordered ?? false,
    isMedia: false,
    font: {
      family: opts?.family ?? "Geist",
      sizePx,
      weight: opts?.weight ?? 400,
      lineHeightPx: opts?.lineHeightPx ?? Math.round(sizePx * 1.45)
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

function buildObservationWithVector(
  id: string,
  surface: string,
  pageBackgroundHex: string,
  boxes: RenderedBox[],
  settleMs = 180,
  copyLines: RenderedObservation["copyLines"] = []
): RenderedObservation {
  const base = parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id,
    capturedAt: "2026-12-18T12:00:00.000Z",
    context: {
      productType: "design_inspector",
      platform: "web",
      surface,
      formFactor: "laptop",
      occasion: "active_calibration",
      medium: "web_dom",
      polarity: "light"
    },
    medium: "web_dom",
    viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
    scroll: { x: 0, y: 0, docHeightPx: 900 },
    pageBackgroundHex,
    boxes,
    copyLines,
    motionTelemetry: {
      activeAnimationCount: 1,
      maxTransitionDurationMs: settleMs,
      settleMs,
      easingCurves: ["cubic-bezier(0.22, 1, 0.36, 1)"],
      transitionLayoutShiftPx: 0
    }
  });
  const perceptualField = computePerceptualField(base);
  const perceptualVector = computePerceptualVector(base, perceptualField);
  return parseRenderedObservation({
    ...base,
    perceptualField,
    perceptualVector
  });
}

function buildOption(axis: TasteAxisId, value: number, side: "A" | "B", pairId: string): ParametricSpecimenOption {
  const pct = Math.round(value * 100);
  const obsId = `obs:${pairId}:${side.toLowerCase()}`;

  switch (axis) {
    case "surfaceSeparation": {
      const borderAlpha = Number(lerp(0.08, 0.28, value).toFixed(2));
      const borderWidth = value > 0.65 ? 2 : 1;
      const bg = value > 0.6 ? "#f7f7f6" : "#ffffff";
      const label = value < 0.5 ? `Quiet 1px hairline (${pct}%)` : `Stepped tonal rule (${pct}%)`;
      const caption =
        value < 0.5
          ? `Flat #FFFFFF sheet with 1px rgba(5,5,5,${borderAlpha}) edge`
          : `Stepped ${bg} panel with ${borderWidth}px contrast border`;
      const html = `<div style="background:#eaeaea;padding:12px;border-radius:4px"><div style="background:${bg};border:${borderWidth}px solid rgba(5,5,5,${borderAlpha});border-radius:6px;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#050505"><span>Inspector</span><span style="font-family:monospace;font-size:11px;opacity:0.65">${borderWidth}px rule</span></div></div>`;
      const obs = buildObservationWithVector(obsId, "docked_sheet", "#eaeaea", [
        makeBox(1, "sheet", null, "aside", "complementary", "Inspector", { x: 1080, y: 16, w: 344, h: 868 }, bg, "#050505", { bordered: true, radiusPx: 6 }),
        makeBox(2, "heading", 1, "h2", "heading", "Inspector", { x: 1104, y: 36, w: 180, h: 28 }, bg, "#050505", { sizePx: 22, headingLevel: 2, family: "Newsreader" })
      ]);
      return {
        value,
        label,
        caption,
        summary: `Surface separation coordinate ${value.toFixed(2)}: ${caption}.`,
        html,
        cssVars: { "--spec-border-alpha": String(borderAlpha), "--spec-surface": bg },
        observation: obs
      };
    }

    case "spatialDensity": {
      const pad = Math.round(lerp(8, 22, value));
      const gap = Math.round(lerp(4, 14, value));
      const boxH = Math.round(lerp(24, 40, value));
      const label = value < 0.5 ? `Compact rhythm (${pad}px pad)` : `Airy breathing room (${pad}px pad)`;
      const caption = `${pad}px container padding and ${gap}px vertical rhythm`;
      const html = `<div style="background:#ffffff;border:1px solid rgba(5,5,5,0.1);border-radius:4px;padding:${pad}px;display:flex;flex-direction:column;gap:${gap}px"><div style="font-size:13px;font-weight:500;color:#050505">Material ledger</div><div style="font-size:11.5px;color:rgba(5,5,5,0.62)">Measured contrast and spacing geometry stay local.</div></div>`;
      const obs = buildObservationWithVector(obsId, "primary", "#eaeaea", [
        makeBox(1, "h1", null, "h1", "heading", "Material ledger", { x: 120, y: 64 + pad * 2, w: 420, h: boxH + 12 }, null, "#050505", { sizePx: 32, headingLevel: 1, filled: false }),
        makeBox(2, "p1", null, "p", "paragraph", "Measured contrast and spacing geometry stay local across builds.", { x: 120, y: 120 + pad * 4, w: 480, h: boxH }, null, "#050505", { sizePx: 15, filled: false }),
        makeBox(3, "p2", null, "p", "paragraph", "Every token aligns to shared horizontal and vertical rails.", { x: 120, y: 170 + pad * 6, w: 480, h: boxH }, null, "#050505", { sizePx: 15, filled: false })
      ]);
      return {
        value,
        label,
        caption,
        summary: `Spatial density coordinate ${value.toFixed(2)}: ${caption}.`,
        html,
        cssVars: { "--spec-pad": `${pad}px`, "--spec-gap": `${gap}px` },
        observation: obs
      };
    }

    case "chromaticRestraint": {
      const useChromaticFill = value >= 0.55;
      const accentBg = useChromaticFill ? "#386a34" : "#050505";
      const badgeBg = useChromaticFill ? "#e6efe5" : "#f2f2f2";
      const badgeInk = useChromaticFill ? "#234a20" : "#050505";
      const label = value < 0.5 ? `Monochrome ink (${pct}%)` : `Semantic tint (${pct}%)`;
      const caption = useChromaticFill
        ? "Taste green accent fill paired with subtle tinted badge"
        : "Pure neutral #050505 action with monochrome status tag";
      const html = `<div style="display:flex;align-items:center;justify-content:space-between;padding:10px 12px;background:#ffffff;border:1px solid rgba(5,5,5,0.1);border-radius:4px"><span style="font-size:11.5px;padding:3px 8px;border-radius:999px;background:${badgeBg};color:${badgeInk}">Verified</span><span style="font-size:12px;padding:6px 12px;border-radius:999px;background:${accentBg};color:#ffffff">Apply tokens</span></div>`;
      const obs = buildObservationWithVector(obsId, "toolbar", "#eaeaea", [
        makeBox(1, "tag", null, "span", null, "Verified", { x: 100, y: 100, w: 84, h: 28 }, badgeBg, badgeInk, { radiusPx: 999 }),
        makeBox(2, "btn", null, "button", "button", "Apply tokens", { x: 200, y: 97, w: 124, h: 34 }, accentBg, "#ffffff", { radiusPx: 999 })
      ]);
      return {
        value,
        label,
        caption,
        summary: `Chromatic restraint coordinate ${value.toFixed(2)}: ${caption}.`,
        html,
        cssVars: { "--spec-accent": accentBg },
        observation: obs
      };
    }

    case "typographicContrast": {
      const hSize = Math.round(lerp(18, 30, value));
      const useSerif = value >= 0.5;
      const family = useSerif ? "Newsreader, Georgia, serif" : "Geist, system-ui, sans-serif";
      const label = useSerif ? `Editorial serif ${hSize}px` : `Technical sans ${hSize}px`;
      const caption = `${hSize}px ${useSerif ? "Newsreader" : "Geist"} display over 13px body (${(hSize / 13).toFixed(1)}x scale)`;
      const html = `<div style="padding:10px 12px;background:#ffffff;border:1px solid rgba(5,5,5,0.1);border-radius:4px"><div style="font-family:${family};font-size:${hSize}px;line-height:1.1;color:#050505;margin-bottom:4px">Material craft</div><div style="font-size:12.5px;color:rgba(5,5,5,0.62)">Measured ratios across headings and body text.</div></div>`;
      const obs = buildObservationWithVector(obsId, "editorial", "#eaeaea", [
        makeBox(1, "h1", null, "h1", "heading", "Material craft", { x: 120, y: 96, w: 460, h: hSize + 14 }, null, "#050505", { sizePx: hSize * 1.4, headingLevel: 1, family: useSerif ? "Newsreader" : "Geist", filled: false }),
        makeBox(2, "p1", null, "p", "paragraph", "Measured ratios across headings and body text keep hierarchy legible.", { x: 120, y: 170, w: 480, h: 42 }, null, "#050505", { sizePx: 14, filled: false })
      ]);
      return {
        value,
        label,
        caption,
        summary: `Typographic contrast coordinate ${value.toFixed(2)}: ${caption}.`,
        html,
        cssVars: { "--spec-h-size": `${hSize}px` },
        observation: obs
      };
    }

    case "cornerGeometry": {
      const radiusPx = value >= 0.8 ? 999 : Math.round(lerp(0, 14, value));
      const radiusLabel = radiusPx >= 999 ? "pill" : `${radiusPx}px`;
      const label = radiusPx <= 4 ? `Crisp ${radiusLabel} corners` : `Soft ${radiusLabel} controls`;
      const caption = `Buttons and toolbar pills set to ${radiusLabel} radius`;
      const html = `<div style="display:flex;gap:8px;align-items:center;padding:10px 12px;background:#ffffff;border:1px solid rgba(5,5,5,0.1);border-radius:${Math.min(12, radiusPx)}px"><span style="height:30px;line-height:30px;padding:0 12px;border-radius:${radiusPx}px;background:#050505;color:#ffffff;font-size:12px">Cloud</span><span style="height:30px;line-height:28px;padding:0 12px;border-radius:${radiusPx}px;border:1px solid rgba(5,5,5,0.16);color:#050505;font-size:12px">Mosaic</span></div>`;
      const obs = buildObservationWithVector(obsId, "toolbar", "#eaeaea", [
        makeBox(1, "b1", null, "button", "button", "Cloud", { x: 100, y: 80, w: 80, h: 34 }, "#050505", "#ffffff", { radiusPx }),
        makeBox(2, "b2", null, "button", "button", "Mosaic", { x: 192, y: 80, w: 84, h: 34 }, "#ffffff", "#050505", { bordered: true, radiusPx })
      ]);
      return {
        value,
        label,
        caption,
        summary: `Corner geometry coordinate ${value.toFixed(2)}: ${caption}.`,
        html,
        cssVars: { "--spec-radius": `${radiusPx}px` },
        observation: obs
      };
    }

    case "hierarchySharpness": {
      const titlePx = Math.round(lerp(16, 28, value));
      const metaOpacity = Number(lerp(0.85, 0.48, value).toFixed(2));
      const label = value < 0.5 ? `Balanced index (${titlePx}px)` : `Dominant focal lead (${titlePx}px)`;
      const caption = `Primary heading ${titlePx}px with secondary meta at ${Math.round(metaOpacity * 100)}% ink`;
      const html = `<div style="padding:10px 12px;background:#ffffff;border:1px solid rgba(5,5,5,0.1);border-radius:4px"><div style="font-family:Newsreader,Georgia,serif;font-size:${titlePx}px;line-height:1.1;color:#050505">Linear</div><div style="font-size:11.5px;color:rgba(5,5,5,${metaOpacity});margin-top:4px">Dark ground, 102 Lc contrast, 180ms settle</div></div>`;
      const obs = buildObservationWithVector(obsId, "focus_stage", "#eaeaea", [
        makeBox(1, "lead", null, "h1", "heading", "Linear", { x: 120, y: 96, w: 420, h: titlePx * 1.6 }, null, "#050505", { sizePx: titlePx * 1.4, weight: 500, headingLevel: 1, filled: false }),
        makeBox(2, "meta", null, "p", "paragraph", "Dark ground, 102 Lc contrast, 180ms settle cadence.", { x: 120, y: 180, w: 420, h: 24 }, null, "#555555", { sizePx: 13, filled: false })
      ]);
      return {
        value,
        label,
        caption,
        summary: `Hierarchy sharpness coordinate ${value.toFixed(2)}: ${caption}.`,
        html,
        cssVars: { "--spec-title-px": `${titlePx}px` },
        observation: obs
      };
    }

    case "motionPhysics": {
      const durationMs = Math.round(lerp(100, 320, value));
      const curve = value < 0.5 ? "cubic-bezier(0.2, 0.9, 0.3, 1)" : "cubic-bezier(0.22, 1, 0.36, 1)";
      const label = durationMs <= 180 ? `Snappy ${durationMs}ms settle` : `Fluid ${durationMs}ms glide`;
      const caption = `${durationMs}ms control transition on ${curve}`;
      const html = `<div style="padding:10px 12px;background:#ffffff;border:1px solid rgba(5,5,5,0.1);border-radius:4px;display:flex;align-items:center;justify-content:space-between"><span style="font-size:12px;color:#050505">${durationMs} ms</span><span style="font-family:monospace;font-size:10.5px;color:rgba(5,5,5,0.58)">ease-out</span></div>`;
      const obs = buildObservationWithVector(
        obsId,
        "panel",
        "#eaeaea",
        [makeBox(1, "btn", null, "button", "button", "Inspect", { x: 120, y: 100, w: 96, h: 34 }, "#ffffff", "#050505", { bordered: true })],
        durationMs
      );
      return {
        value,
        label,
        caption,
        summary: `Motion physics coordinate ${value.toFixed(2)}: ${caption}.`,
        html,
        cssVars: { "--spec-duration": `${durationMs}ms` },
        observation: obs
      };
    }

    case "voiceTerseness": {
      const terse = value < 0.5;
      const sample = terse
        ? "Checks passed. Local store synced."
        : "All deterministic checks passed offline and your local store is synced.";
      const label = terse ? "Telegraphic readout" : "Explanatory sentence";
      const caption = terse ? "5 words across two short clauses" : "11-word complete explanatory sentence";
      const html = `<div style="padding:10px 12px;background:#ffffff;border:1px solid rgba(5,5,5,0.1);border-radius:4px;font-size:12.5px;line-height:1.45;color:#050505">${sample}</div>`;
      const obs = buildObservationWithVector(
        obsId,
        "status_copy",
        "#ffffff",
        [makeBox(1, "copy", null, "p", "paragraph", sample, { x: 40, y: 40, w: 460, h: 24 }, "#ffffff", "#050505")],
        180,
        [{ slot: "body", text: sample, boxKey: "copy" }]
      );
      return {
        value,
        label,
        caption,
        summary: `Voice terseness coordinate ${value.toFixed(2)}: "${sample}".`,
        html,
        cssVars: {},
        observation: obs
      };
    }
  }
}

/**
 * Generates clean inline HTML/CSS parametric specimens and 16-float PerceptualVector
 * observations directly from Bradley-Terry active calibration coordinates.
 */
export function generateParametricSpecimenPair(pair: ActiveCalibrationPair): ParametricSpecimenPair {
  const desc = TASTE_AXIS_DESCRIPTORS[pair.axis];
  const optionA = buildOption(pair.axis, pair.valueA, "A", pair.id);
  const optionB = buildOption(pair.axis, pair.valueB, "B", pair.id);

  return {
    id: pair.id,
    axis: pair.axis,
    title: desc.label,
    prompt: desc.prompt,
    valueA: pair.valueA,
    valueB: pair.valueB,
    predictedWinProbA: pair.predictedWinProbA,
    expectedInformationGain: pair.expectedInformationGain,
    medium: "web_dom",
    platform: "web",
    surface: "active_calibration",
    productType: "design_inspector",
    ontologyTags: [...desc.ontologyTags],
    craftConceptIds: [...desc.craftConceptIds],
    candidateCheckKinds: ["apca_contrast", "min_hit_target", "row_same_size", "no_em_dash"],
    optionA,
    optionB
  };
}

export function buildActiveCalibrationTrajectoryPayload(
  pair: ParametricSpecimenPair,
  keptOption: "A" | "B"
): ActiveCalibrationRequestPayload {
  const kept = keptOption === "A" ? pair.optionA : pair.optionB;
  const rejected = keptOption === "A" ? pair.optionB : pair.optionA;
  return {
    pairId: pair.id,
    axis: pair.axis,
    valueA: pair.valueA,
    valueB: pair.valueB,
    keptOption,
    medium: pair.medium,
    platform: pair.platform,
    surface: pair.surface,
    productType: pair.productType,
    ownerWords: `Prefer ${kept.label} over ${rejected.label} for ${pair.title.toLowerCase()}.`,
    beforeSummary: rejected.summary,
    afterSummary: kept.summary,
    beforeObservation: rejected.observation,
    afterObservation: kept.observation,
    ontologyTags: [...pair.ontologyTags],
    craftConceptIds: [...pair.craftConceptIds],
    candidateCheckKinds: [...pair.candidateCheckKinds]
  };
}
