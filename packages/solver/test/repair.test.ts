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

  it("repairs CSS custom property contrast, Tailwind utilities, and hover/focus layout shifts deterministically", () => {
    const cssSource = [
      ":root {",
      "  --bg: #ffffff;",
      "  --muted: #a6b4a8;",
      "  --fg-note: #b5b5b5;",
      "}",
      "body { background: var(--bg); color: #050505; }",
      "p.note { color: var(--muted); }",
      ".caption { color: var(--fg-note); }",
      ".action-btn { border: 1px solid #d4d4d4; background: #ffffff; padding: 6px 12px; height: 34px; }",
      ".action-btn:hover { border-width: 3px; padding: 8px 14px; box-shadow: 0 4px 12px rgba(0,0,0,0.12); }",
      ".action-btn:focus-visible { border-width: 2px; margin: 2px; }"
    ].join("\n");

    const tsxSource = [
      "export function Toolbar() {",
      "  return (",
      "    <div className=\"flex items-center gap-2\">",
      "      <p className=\"text-sm text-gray-300 text-slate-400 text-neutral-300 text-zinc-400\">Status ready</p>",
      "      <button type=\"button\" className=\"inline-flex h-4 w-4 hover:border-2 hover:p-3\">Go</button>",
      "      <button type=\"button\" className=\"inline-flex size-4\">Pin</button>",
      "      <button type=\"button\" className=\"inline-flex h-9 px-3\">Save</button>",
      "    </div>",
      "  );",
      "}"
    ].join("\n");

    const obs = parseRenderedObservation({
      schemaVersion: "palate.observation/v1",
      id: "obs:modern-defective",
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
          key: "p:note",
          tag: "p",
          role: "paragraph",
          text: "Muted custom property note",
          colorHex: "#a6b4a8"
        }),
        makeBox({
          id: 2,
          key: "span:cap",
          tag: "span",
          role: null,
          text: "Caption text",
          colorHex: "#b5b5b5"
        }),
        makeBox({
          id: 3,
          key: "btn:go",
          tag: "button",
          role: "button",
          text: "Go",
          rect: { x: 40, y: 120, w: 16, h: 16 },
          focusable: true
        }),
        makeBox({
          id: 4,
          key: "btn:save",
          tag: "button",
          role: "button",
          text: "Save",
          rect: { x: 80, y: 110, w: 72, h: 36 },
          focusable: true
        })
      ],
      copyLines: [],
      reducedMotionDeclared: true
    });

    const failingChecks = [
      { kind: "apca_contrast", pass: false, measured: { minRequiredLc: 60 }, failingBoxKeys: ["p:note", "span:cap"], message: "Low contrast" },
      { kind: "min_hit_target", pass: false, measured: { minDimensionPx: 16 }, failingBoxKeys: ["btn:go"], message: "Tiny hit target" },
      { kind: "row_same_size", pass: false, measured: { worstHeightSpreadPx: 20 }, failingBoxKeys: ["btn:go", "btn:save"], message: "Unequal button heights" },
      { kind: "motion_zero_layout_shift", pass: false, measured: { transitionLayoutShiftPx: 4 }, failingBoxKeys: ["btn:go"], message: "Hover layout shift" },
      { kind: "hover_wash_only", pass: false, measured: { failingControls: 1 }, failingBoxKeys: ["btn:go"], message: "Hover border pop" }
    ];

    const plan = synthesizeDeterministicPatches({
      files: [
        { path: "theme.css", content: cssSource },
        { path: "Toolbar.tsx", content: tsxSource }
      ],
      failingChecks,
      observation: obs
    });

    expect(plan.unhandledChecks).toEqual([]);
    const cssPatch = plan.patches.find((p) => p.path === "theme.css")!;
    const tsxPatch = plan.patches.find((p) => p.path === "Toolbar.tsx")!;
    expect(cssPatch).toBeDefined();
    expect(tsxPatch).toBeDefined();

    // CSS custom properties repaired to >= 60 Lc
    const mutedHex = cssPatch.patchedContent.match(/--muted\s*:\s*(#[0-9a-fA-F]{6})/)?.[1];
    const fgNoteHex = cssPatch.patchedContent.match(/--fg-note\s*:\s*(#[0-9a-fA-F]{6})/)?.[1];
    expect(mutedHex).toBeDefined();
    expect(fgNoteHex).toBeDefined();
    expect(Math.abs(computeApcaLc(mutedHex!, "#ffffff"))).toBeGreaterThanOrEqual(60);
    expect(Math.abs(computeApcaLc(fgNoteHex!, "#ffffff"))).toBeGreaterThanOrEqual(60);

    // Hover & focus layout shifts removed and replaced with wash/outline
    expect(cssPatch.patchedContent).not.toMatch(/:hover\s*\{[^}]*border-width/i);
    expect(cssPatch.patchedContent).not.toMatch(/:hover\s*\{[^}]*padding\s*:/i);
    expect(cssPatch.patchedContent).not.toMatch(/:hover\s*\{[^}]*box-shadow\s*:\s*0\s+4px/i);
    expect(cssPatch.patchedContent).toMatch(/:hover\s*\{[^}]*background-color\s*:/i);
    expect(cssPatch.patchedContent).toMatch(/:focus-visible\s*\{[^}]*outline\s*:/i);
    expect(cssPatch.patchedContent).not.toMatch(/:focus-visible\s*\{[^}]*margin\s*:/i);

    // Tailwind contrast, hit target, row height, and hover shift utilities repaired
    expect(tsxPatch.patchedContent).not.toContain("text-gray-300");
    expect(tsxPatch.patchedContent).not.toContain("text-slate-400");
    expect(tsxPatch.patchedContent).not.toContain("text-neutral-300");
    expect(tsxPatch.patchedContent).not.toContain("text-zinc-400");
    expect(tsxPatch.patchedContent).toMatch(/text-gray-(500|600|700)/);
    expect(tsxPatch.patchedContent).toMatch(/text-slate-(500|600|700)/);
    expect(tsxPatch.patchedContent).not.toMatch(/\b(h-4|w-4|size-4)\b/);
    expect(tsxPatch.patchedContent).not.toContain("hover:border-2");
    expect(tsxPatch.patchedContent).not.toContain("hover:p-3");
    expect(tsxPatch.patchedContent).toContain("hover:bg-black/5");
  });
});
