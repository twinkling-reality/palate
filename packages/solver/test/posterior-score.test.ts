import { describe, expect, it } from "vitest";
import { parseRenderedObservation, type RenderedBox, type RenderedObservation } from "@palate/ir";
import {
  createInitialTastePosterior,
  projectObservationToTasteAxes,
  scorePairWithPosterior,
  updateTastePosterior
} from "../src/index.js";

function makeBox(
  id: number,
  key: string,
  tag: string,
  text: string,
  rect: { x: number; y: number; w: number; h: number },
  opts: {
    bgHex?: string | null;
    colorHex?: string;
    radiusPx?: number;
    sizePx?: number;
    weight?: number;
    headingLevel?: number | null;
    interactive?: boolean;
    role?: string | null;
  } = {}
): RenderedBox {
  const sizePx = opts.sizePx ?? 14;
  return {
    id,
    key,
    parentId: null,
    tag,
    role: opts.role ?? (opts.interactive ? "button" : null),
    headingLevel: opts.headingLevel ?? null,
    name: text,
    text,
    textLines: 1,
    rect,
    textExtent: rect,
    opacity: 1,
    visibleShare: 1,
    position: "static",
    zIndex: null,
    bgHex: opts.bgHex ?? null,
    colorHex: opts.colorHex ?? "#050505",
    filled: opts.bgHex !== undefined && opts.bgHex !== null,
    bordered: true,
    isMedia: false,
    font: {
      family: "Geist",
      sizePx,
      weight: opts.weight ?? 400,
      lineHeightPx: Math.round(sizePx * 1.45)
    },
    radiusPx: opts.radiusPx ?? 4,
    paddingPx: [4, 10, 4, 10],
    focusable: Boolean(opts.interactive),
    expanded: null,
    selected: null,
    controlsId: null,
    domId: null,
    href: null
  };
}

function makeAiryArchitecturalObs(id: string): RenderedObservation {
  return parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id,
    capturedAt: "2026-12-19T00:00:00.000Z",
    context: {
      productType: "editorial_studio",
      platform: "web",
      surface: "canvas",
      formFactor: "laptop",
      occasion: "inspect"
    },
    viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
    scroll: { x: 0, y: 0, docHeightPx: 900 },
    pageBackgroundHex: "#eaeaea",
    motionTelemetry: {
      activeAnimationCount: 2,
      maxTransitionDurationMs: 120,
      settleMs: 120,
      easingCurves: ["cubic-bezier(0.2, 0, 0, 1)"],
      transitionLayoutShiftPx: 0
    },
    boxes: [
      makeBox(1, "h1:title", "h1", "Palate", { x: 120, y: 120, w: 320, h: 48 }, {
        bgHex: "#ffffff",
        sizePx: 40,
        weight: 400,
        headingLevel: 1,
        radiusPx: 2
      }),
      makeBox(2, "btn:save", "button", "Save", { x: 120, y: 200, w: 80, h: 34 }, {
        bgHex: "#ffffff",
        sizePx: 13,
        interactive: true,
        radiusPx: 2
      }),
      makeBox(3, "btn:copy", "button", "Copy", { x: 212, y: 200, w: 80, h: 34 }, {
        bgHex: "#ffffff",
        sizePx: 13,
        interactive: true,
        radiusPx: 2
      })
    ]
  });
}

function makeDensePillObs(id: string): RenderedObservation {
  const boxes: RenderedBox[] = [];
  let idx = 1;
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 4; col++) {
      boxes.push(
        makeBox(
          idx,
          `btn:cell-${idx}`,
          "button",
          "Explore all workspace configuration options now",
          { x: 16 + col * 340, y: 16 + row * 165, w: 320, h: 150 },
          {
            bgHex: "#2e5bff",
            colorHex: "#ffffff",
            sizePx: 15,
            interactive: true,
            radiusPx: 999
          }
        )
      );
      idx++;
    }
  }
  return parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id,
    capturedAt: "2026-12-19T00:00:00.000Z",
    context: {
      productType: "editorial_studio",
      platform: "web",
      surface: "canvas",
      formFactor: "laptop",
      occasion: "inspect"
    },
    viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
    scroll: { x: 0, y: 0, docHeightPx: 900 },
    pageBackgroundHex: "#f4f4f4",
    motionTelemetry: {
      activeAnimationCount: 4,
      maxTransitionDurationMs: 320,
      settleMs: 320,
      easingCurves: ["cubic-bezier(0.22, 1, 0.36, 1)"],
      transitionLayoutShiftPx: 0
    },
    boxes
  });
}

describe("Zero-cost posterior observation projection and pairwise alignment scoring", () => {
  it("projects measurable DOM, perceptual, motion, and voice signals onto all 8 taste axes cleanly", () => {
    const airy = projectObservationToTasteAxes(makeAiryArchitecturalObs("obs:airy"));
    const dense = projectObservationToTasteAxes(makeDensePillObs("obs:dense"));

    // Airy architectural observation has higher spatialDensity, lower chromatic fill, sharper corners, snappier motion, terser labels
    expect(airy.spatialDensity).toBeGreaterThan(dense.spatialDensity);
    expect(airy.chromaticRestraint).toBeLessThan(dense.chromaticRestraint);
    expect(airy.cornerGeometry).toBeLessThan(dense.cornerGeometry);
    expect(airy.motionPhysics).toBeLessThan(dense.motionPhysics);
    expect(airy.voiceTerseness).toBeLessThan(dense.voiceTerseness);
    expect(airy.typographicContrast).toBeGreaterThan(dense.typographicContrast);
  });

  it("scores alignment deterministically at $0 using calibrated Bradley-Terry posterior and separates uncalibrated priors", () => {
    const airyObs = makeAiryArchitecturalObs("obs:airy-2");
    const denseObs = makeDensePillObs("obs:dense-2");

    // Uncalibrated prior reports uncalibrated verdict cleanly
    const prior = createInitialTastePosterior();
    const uncal = scorePairWithPosterior(denseObs, airyObs, prior);
    expect(uncal.calibrated).toBe(false);
    expect(uncal.verdict).toBe("uncalibrated");
    expect(uncal.perAxis).toHaveLength(8);

    // Calibrate posterior toward airy, monochrome, sharp corners, snappy motion, terse copy
    let posterior = createInitialTastePosterior();
    for (let i = 0; i < 4; i++) {
      posterior = updateTastePosterior(posterior, { axis: "spatialDensity", valueA: 0.15, valueB: 0.85, kept: "B" });
      posterior = updateTastePosterior(posterior, { axis: "chromaticRestraint", valueA: 0.1, valueB: 0.9, kept: "A" });
      posterior = updateTastePosterior(posterior, { axis: "cornerGeometry", valueA: 0.1, valueB: 0.9, kept: "A" });
      posterior = updateTastePosterior(posterior, { axis: "motionPhysics", valueA: 0.15, valueB: 0.85, kept: "A" });
      posterior = updateTastePosterior(posterior, { axis: "voiceTerseness", valueA: 0.15, valueB: 0.85, kept: "A" });
    }

    const improved = scorePairWithPosterior(denseObs, airyObs, posterior);
    expect(improved.calibrated).toBe(true);
    expect(improved.winProbAfter).toBeGreaterThan(0.65);
    expect(improved.verdict).toBe("aligned");

    // Reversing before/after must symmetrically flip to regressed
    const regressed = scorePairWithPosterior(airyObs, denseObs, posterior);
    expect(regressed.calibrated).toBe(true);
    expect(regressed.winProbAfter).toBeLessThan(0.35);
    expect(regressed.verdict).toBe("regressed");
    expect(Math.abs(improved.winProbAfter + regressed.winProbAfter - 1)).toBeLessThan(0.02);
  });
});
