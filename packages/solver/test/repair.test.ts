import { describe, expect, it } from "vitest";
import { parseRenderedObservation, type RenderedBox } from "@palate/ir";
import { computeApcaLc, hexToOklch, synthesizeDeterministicPatches } from "../src/index.js";

function makeBox(overrides: Partial<RenderedBox> & { id: number; key: string }): RenderedBox {
  return {
    parentId: null,
    tag: "div",
    role: null,
    headingLevel: null,
    name: null,
    text: null,
    textLines: null,
    rect: { x: 40, y: 40, w: 200, h: 32 },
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
    font: { family: "Geist", sizePx: 15, weight: 400 },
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

describe("Track 3: Deterministic Tier 0 patch synthesizer", () => {
  it("synthesizes hue-preserving OKLCH APCA contrast, hit target, row height, measure, reduced motion, and copy patches with unified diffs", () => {
    const cssSource = [
      "body { background: #ffffff; color: #050505; }",
      ".muted { color: #8ec58c; }",
      ".btn-a { height: 18px; width: 18px; }",
      ".btn-b { height: 38px; width: 84px; }",
      "p.article { width: 1200px; line-height: 1.05; }"
    ].join("\n");

    const mdSource = [
      "# Release Notes",
      "",
      "We are delighted to seamlessly unlock faster checks \u2014 built for craft \u00b7 offline.",
      "Please leverage this release."
    ].join("\n");

    const obs = parseRenderedObservation({
      schemaVersion: "palate.observation/v1",
      id: "obs:defective",
      capturedAt: "2026-12-18T12:00:00.000Z",
      context: {
        productType: "web_app",
        platform: "web",
        surface: "toolbar",
        formFactor: "laptop",
        occasion: "editing",
        medium: "web_dom"
      },
      viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
      scroll: { x: 0, y: 0, docHeightPx: 900 },
      pageBackgroundHex: "#ffffff",
      boxes: [
        makeBox({
          id: 1,
          key: "p:muted",
          tag: "p",
          role: "paragraph",
          text: "Muted green copy",
          colorHex: "#8ec58c",
          rect: { x: 40, y: 40, w: 1200, h: 36 }
        }),
        makeBox({
          id: 2,
          key: "btn:a",
          tag: "button",
          role: "button",
          text: "A",
          rect: { x: 40, y: 120, w: 18, h: 18 },
          focusable: true
        }),
        makeBox({
          id: 3,
          key: "btn:b",
          tag: "button",
          role: "button",
          text: "B",
          rect: { x: 80, y: 110, w: 84, h: 38 },
          focusable: true
        })
      ],
      copyLines: [],
      reducedMotionDeclared: false
    });

    const failingChecks = [
      { kind: "apca_contrast", pass: false, measured: { minRequiredLc: 60 }, failingBoxKeys: ["p:muted"], message: "Low contrast" },
      { kind: "min_hit_target", pass: false, measured: { minDimensionPx: 18 }, failingBoxKeys: ["btn:a"], message: "Hit target < 24px" },
      { kind: "row_same_size", pass: false, measured: { worstHeightSpreadPx: 20 }, failingBoxKeys: ["btn:a", "btn:b"], message: "Mismatched row heights" },
      { kind: "typographic_measure_bounds", pass: false, measured: { bodyMeasureCh: 150 }, failingBoxKeys: ["perceptual:measure"], message: "Too wide" },
      { kind: "reduced_motion_declared", pass: false, measured: { reducedMotionDeclared: false }, failingBoxKeys: ["document:motion"], message: "Missing reduced motion" },
      { kind: "no_em_dash", pass: false, measured: { boxHits: 1 }, failingBoxKeys: [], message: "Em dash" },
      { kind: "no_middle_dots", pass: false, measured: { boxHits: 1 }, failingBoxKeys: [], message: "Middle dot" },
      { kind: "no_banned_filler", pass: false, measured: { hits: 4 }, failingBoxKeys: [], message: "Banned filler" }
    ];

    const plan = synthesizeDeterministicPatches({
      files: [
        { path: "styles.css", content: cssSource },
        { path: "notes.md", content: mdSource }
      ],
      failingChecks,
      observation: obs
    });

    expect(plan.patches).toHaveLength(2);
    const cssPatch = plan.patches.find((p) => p.path === "styles.css")!;
    const mdPatch = plan.patches.find((p) => p.path === "notes.md")!;

    // APCA contrast repaired while preserving hue (~140deg green)
    const colorMatch = cssPatch.patchedContent.match(/\.muted\s*\{\s*color:\s*(#[0-9a-fA-F]{6})/);
    expect(colorMatch).not.toBeNull();
    const repairedHex = colorMatch![1]!;
    expect(Math.abs(computeApcaLc(repairedHex, "#ffffff"))).toBeGreaterThanOrEqual(60);
    const origHue = hexToOklch("#8ec58c")[2];
    const newHue = hexToOklch(repairedHex)[2];
    expect(Math.abs(newHue - origHue)).toBeLessThan(8);

    // Hit target, row height equalization, measure, and reduced motion applied
    expect(cssPatch.patchedContent).not.toContain("height: 18px");
    expect(cssPatch.patchedContent).toContain("max-width: 68ch");
    expect(cssPatch.patchedContent).toContain("@media (prefers-reduced-motion: reduce)");
    expect(cssPatch.unifiedDiff).toContain("--- a/styles.css");
    expect(cssPatch.unifiedDiff).toContain("+++ b/styles.css");

    // Copy repairs remove em dash, middle dot, and filler
    expect(mdPatch.patchedContent.includes("\u2014")).toBe(false);
    expect(mdPatch.patchedContent.includes("\u00b7")).toBe(false);
    expect(mdPatch.patchedContent.toLowerCase()).not.toContain("delighted");
    expect(mdPatch.patchedContent.toLowerCase()).not.toContain("seamlessly");
    expect(mdPatch.patchedContent.toLowerCase()).not.toContain("leverage");
    expect(mdPatch.unifiedDiff).toContain("--- a/notes.md");
  });
});
