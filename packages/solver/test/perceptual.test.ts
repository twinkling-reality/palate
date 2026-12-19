import { describe, expect, it } from "vitest";
import { parseRenderedObservation, type RenderedBox, type RenderedObservation } from "@palate/ir";
import {
  DEFAULT_MEDIUM_REGISTRY,
  computePerceptualField,
  computePerceptualVector,
  cosineSimilarity,
  evaluateRenderCheck
} from "../src/index.js";

function makeBox(overrides: Partial<RenderedBox> & { id: number; key: string }): RenderedBox {
  return {
    parentId: null,
    tag: "div",
    role: null,
    headingLevel: null,
    name: null,
    text: null,
    textLines: null,
    rect: { x: 64, y: 64, w: 320, h: 40 },
    textExtent: null,
    opacity: 1,
    visibleShare: 1,
    position: "static",
    zIndex: 1,
    bgHex: null,
    colorHex: "#050505",
    filled: false,
    bordered: false,
    isMedia: false,
    font: { family: "Geist", sizePx: 15, weight: 400, lineHeightPx: 22.5 },
    radiusPx: 0,
    paddingPx: [0, 0, 0, 0],
    focusable: false,
    expanded: null,
    selected: null,
    controlsId: null,
    domId: null,
    href: null,
    ...overrides
  };
}

function makeObs(id: string, boxes: RenderedBox[], extra?: Partial<RenderedObservation>): RenderedObservation {
  return parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id,
    capturedAt: "2026-12-18T12:00:00.000Z",
    context: {
      productType: "editorial_gallery",
      platform: "web",
      surface: "article",
      formFactor: "laptop",
      occasion: "reading",
      medium: "web_dom"
    },
    viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
    scroll: { x: 0, y: 0, docHeightPx: 900 },
    pageBackgroundHex: "#eaeaea",
    boxes,
    copyLines: [],
    ...extra
  });
}

describe("Track 2: Deterministic Perceptual Field math, PerceptualVector, and perceptual checks", () => {
  it("registers all 5 perceptual and motion checks in MediumAdapterRegistry for web_dom", () => {
    const kinds = DEFAULT_MEDIUM_REGISTRY.listCheckKinds("web_dom");
    expect(kinds).toContain("visual_hierarchy_separation");
    expect(kinds).toContain("alignment_rail_discipline");
    expect(kinds).toContain("whitespace_breathing_room");
    expect(kinds).toContain("typographic_measure_bounds");
    expect(kinds).toContain("motion_zero_layout_shift");
  });

  it("mathematically separates clean editorial craft from flat-hierarchy cluttered wide-measure layouts", () => {
    const cleanEditorial = makeObs(
      "obs:clean-editorial",
      [
        makeBox({
          id: 1,
          key: "h1:hero",
          tag: "h1",
          role: "heading",
          headingLevel: 1,
          text: "Measured Material Systems",
          textLines: 1,
          rect: { x: 120, y: 96, w: 620, h: 56 },
          textExtent: { x: 120, y: 96, w: 540, h: 52 },
          font: { family: "Newsreader", sizePx: 44, weight: 500, lineHeightPx: 50 }
        }),
        makeBox({
          id: 2,
          key: "p:lead",
          tag: "p",
          role: "paragraph",
          text: "Measured geometry, perceptual contrast, and alignment rails separate calm editorial pages from noisy cluttered grids.",
          textLines: 2,
          rect: { x: 120, y: 176, w: 500, h: 48 },
          textExtent: { x: 120, y: 176, w: 492, h: 46 },
          font: { family: "Geist", sizePx: 15, weight: 400, lineHeightPx: 24 }
        }),
        makeBox({
          id: 3,
          key: "p:body",
          tag: "p",
          role: "paragraph",
          text: "Every spacing decision sits on shared horizontal and vertical rails so the reader scans effortlessly across sections.",
          textLines: 2,
          rect: { x: 120, y: 244, w: 500, h: 48 },
          textExtent: { x: 120, y: 244, w: 488, h: 46 },
          font: { family: "Geist", sizePx: 15, weight: 400, lineHeightPx: 24 }
        }),
        makeBox({
          id: 4,
          key: "btn:primary",
          tag: "button",
          role: "button",
          text: "Inspect",
          textLines: 1,
          rect: { x: 120, y: 324, w: 108, h: 34 },
          textExtent: { x: 136, y: 332, w: 72, h: 18 },
          bgHex: "#386a34",
          colorHex: "#ffffff",
          filled: true,
          font: { family: "Geist", sizePx: 14, weight: 500, lineHeightPx: 20 },
          radiusPx: 999
        }),
        makeBox({
          id: 5,
          key: "btn:secondary",
          tag: "button",
          role: "button",
          text: "Reset",
          textLines: 1,
          rect: { x: 240, y: 324, w: 96, h: 34 },
          textExtent: { x: 256, y: 332, w: 56, h: 18 },
          bgHex: "#ffffff",
          colorHex: "#050505",
          filled: true,
          bordered: true,
          font: { family: "Geist", sizePx: 14, weight: 500, lineHeightPx: 20 },
          radiusPx: 999
        })
      ],
      {
        motionTelemetry: {
          activeAnimationCount: 1,
          maxTransitionDurationMs: 180,
          settleMs: 180,
          easingCurves: ["cubic-bezier(0.22, 1, 0.36, 1)"],
          transitionLayoutShiftPx: 0
        }
      }
    );

    // Cluttered, flat-hierarchy, unaligned, wide-measure, layout-shifting fixture
    const clutteredBoxes: RenderedBox[] = [];
    const positions = [
      [17, 13],
      [369, 27],
      [731, 41],
      [1087, 19],
      [43, 241],
      [399, 259],
      [761, 223],
      [1109, 267],
      [29, 491],
      [383, 513],
      [747, 477],
      [1093, 529],
      [61, 703],
      [413, 721],
      [777, 689],
      [1123, 737]
    ] as const;
    positions.forEach(([x, y], i) => {
      clutteredBoxes.push(
        makeBox({
          id: i + 1,
          key: `card:${i}`,
          tag: "div",
          role: "region",
          text: `Loud competing badge ${i} shouting at equal size and chroma.`,
          textLines: 2,
          rect: { x, y, w: 325, h: 195 },
          textExtent: { x: x + 8, y: y + 8, w: 300, h: 40 },
          bgHex: "#e11d48",
          colorHex: "#ffffff",
          filled: true,
          bordered: true,
          font: { family: "Geist", sizePx: 16, weight: 700, lineHeightPx: 18 }
        })
      );
    });
    clutteredBoxes.push(
      makeBox({
        id: 99,
        key: "p:wide",
        tag: "p",
        role: "paragraph",
        text: "This single unbroken paragraph stretches across almost the entire desktop viewport with way too many characters per line making scanning exhausting for human eyes.",
        textLines: 2,
        rect: { x: 11, y: 840, w: 1360, h: 36 },
        textExtent: { x: 11, y: 840, w: 1350, h: 34 },
        bgHex: "#ffffff",
        colorHex: "#050505",
        filled: true,
        font: { family: "Geist", sizePx: 16, weight: 700, lineHeightPx: 17 }
      })
    );
    const clutteredObs = makeObs("obs:cluttered-flat", clutteredBoxes, {
      motionTelemetry: {
        activeAnimationCount: 2,
        maxTransitionDurationMs: 280,
        settleMs: 280,
        easingCurves: ["ease"],
        transitionLayoutShiftPx: 14
      }
    });

    const cleanField = computePerceptualField(cleanEditorial);
    const clutteredField = computePerceptualField(clutteredObs);

    expect(cleanField.whitespaceRatio).toBeGreaterThan(0.5);
    expect(clutteredField.whitespaceRatio).toBeLessThan(0.25);
    expect(cleanField.railSnapRatio).toBeGreaterThanOrEqual(0.8);
    expect(clutteredField.railSnapRatio).toBeLessThan(0.3);
    expect(cleanField.focalDominanceRatio).toBeGreaterThan(clutteredField.focalDominanceRatio);
    expect(cleanField.typeScaleSpread).toBeGreaterThan(2.0);
    expect(clutteredField.typeScaleSpread).toBeCloseTo(1.0, 2);
    expect(cleanField.chromaticAreaRatio).toBeLessThan(0.25);
    expect(clutteredField.chromaticAreaRatio).toBeGreaterThan(0.5);
    expect(cleanField.bodyMeasureCh).toBeGreaterThanOrEqual(45);
    expect(cleanField.bodyMeasureCh).toBeLessThanOrEqual(80);
    expect(clutteredField.bodyMeasureCh).toBeGreaterThan(100);

    // 16-float PerceptualVector fingerprint
    const cleanVec = computePerceptualVector(cleanEditorial);
    const clutteredVec = computePerceptualVector(clutteredObs);
    expect(cleanVec).toHaveLength(16);
    expect(clutteredVec).toHaveLength(16);
    expect(cosineSimilarity(cleanVec, cleanVec)).toBeCloseTo(1, 3);
    expect(cosineSimilarity(cleanVec, clutteredVec)).toBeLessThan(0.92);

    // Every new check passes on clean editorial and fails on cluttered flat layout
    for (const kind of [
      "visual_hierarchy_separation",
      "alignment_rail_discipline",
      "whitespace_breathing_room",
      "typographic_measure_bounds",
      "motion_zero_layout_shift"
    ]) {
      expect(evaluateRenderCheck({ kind, params: {} }, cleanEditorial).pass).toBe(true);
      expect(evaluateRenderCheck({ kind, params: {} }, clutteredObs).pass).toBe(false);
    }
  });
});
