import { describe, expect, it } from "vitest";
import { parseRenderedObservation } from "@palate/ir";
import {
  computeApcaLc,
  extractJsxClassLiterals,
  parseCssAst,
  reconcileTailwindTextUtility,
  synthesizeDeterministicPatches
} from "../src/index.js";

describe("AST-based CSS/TSX self-repair and algorithmic full-palette Tailwind APCA solver", () => {
  it("parses nested CSS (@media, @layer, &:hover) and preserves comments while tracing custom property chains", () => {
    const css = [
      "/* Do not touch hover:border-width: 4px inside comments! */",
      ":root {",
      "  --palette-muted-raw: #b8b8b8;",
      "  --custom-caption-fg: var(--palette-muted-raw);",
      "}",
      "@layer components {",
      "  .toolbar {",
      "    & button {",
      "      height: 18px;",
      "      color: var(--custom-caption-fg);",
      "      &:hover {",
      "        border-width: 4px;",
      "        padding-left: 14px;",
      "      }",
      "    }",
      "  }",
      "}",
      "@media (min-width: 768px) {",
      "  .card:focus-visible {",
      "    border: 3px solid #050505;",
      "  }",
      "}"
    ].join("\n");

    const ast = parseCssAst(css);
    expect(ast.nodes.length).toBeGreaterThanOrEqual(3);

    const obs = parseRenderedObservation({
      schemaVersion: "palate.observation/v1",
      id: "obs:ast-css",
      capturedAt: "2026-12-19T10:00:00.000Z",
      context: {
        productType: "design_workspace",
        platform: "web",
        surface: "toolbar",
        formFactor: "laptop",
        occasion: "edit"
      },
      viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
      scroll: { x: 0, y: 0, docHeightPx: 900 },
      pageBackgroundHex: "#ffffff",
      boxes: [
        {
          id: 1,
          key: "btn:toolbar-1",
          parentId: null,
          tag: "button",
          role: "button",
          headingLevel: null,
          name: "Save",
          text: "Save",
          textLines: 1,
          rect: { x: 20, y: 20, w: 48, h: 18 },
          textExtent: { x: 24, y: 22, w: 36, h: 14 },
          opacity: 1,
          visibleShare: 1,
          position: "static",
          zIndex: null,
          bgHex: "#ffffff",
          colorHex: "#b8b8b8",
          filled: true,
          bordered: true,
          isMedia: false,
          font: { family: "Geist", sizePx: 13, weight: 400, lineHeightPx: 18 },
          radiusPx: 4,
          paddingPx: [2, 8, 2, 8],
          focusable: true,
          expanded: null,
          selected: null,
          controlsId: null,
          domId: null,
          href: null
        }
      ]
    });

    const plan = synthesizeDeterministicPatches({
      files: [{ path: "toolbar.css", content: css }],
      observation: obs,
      failingChecks: [
        {
          kind: "apca_contrast",
          pass: false,
          measured: { minRequiredLc: 60 },
          failingBoxKeys: ["btn:toolbar-1"],
          message: "Low contrast"
        },
        {
          kind: "min_hit_target",
          pass: false,
          measured: { minHeightPx: 18 },
          failingBoxKeys: ["btn:toolbar-1"],
          message: "Tiny hit target"
        },
        {
          kind: "motion_zero_layout_shift",
          pass: false,
          measured: { transitionLayoutShiftPx: 4 },
          failingBoxKeys: ["btn:toolbar-1"],
          message: "Hover and focus border layout shift"
        }
      ]
    });

    expect(plan.patches).toHaveLength(1);
    const patched = plan.patches[0]!.patchedContent;

    // Comment must remain byte-for-byte intact
    expect(patched).toContain("/* Do not touch hover:border-width: 4px inside comments! */");

    // Chained custom property (--custom-caption-fg -> --palette-muted-raw) must be traced and fixed!
    expect(patched).not.toContain("--palette-muted-raw: #b8b8b8");
    const fixedHex = patched.match(/--palette-muted-raw:\s*(#[0-9a-f]{6})/i)?.[1];
    expect(fixedHex).toBeDefined();
    expect(Math.abs(computeApcaLc(fixedHex!, "#ffffff"))).toBeGreaterThanOrEqual(60);

    // Nested `& button` hit target raised >= 24px
    expect(patched).toContain("height: 24px");

    // Nested `&:hover` inside `@layer components` rewritten cleanly without mutating border/padding
    expect(patched).not.toMatch(/&:hover\s*\{[^}]*border-width/i);
    expect(patched).not.toContain("padding-left: 14px");
    expect(patched).toContain("background-color:");

    // `@media` nested `.card:focus-visible` rewritten to 0px-shift outline
    expect(patched).not.toContain("border: 3px solid #050505");
    expect(patched).toContain("outline: 1.5px solid currentColor");
  });

  it("extracts and repairs Tailwind utilities inside cn(), clsx(), cva(), template literals, ternaries, and object maps while skipping comments and prose", () => {
    const tsx = [
      "import { cn } from './utils';",
      "import { cva } from 'class-variance-authority';",
      "// Comment mentioning text-sky-300 and hover:border-2 should never be touched",
      "const buttonVariants = cva('inline-flex h-4 text-emerald-300', {",
      "  variants: {",
      "    intent: {",
      "      subtle: 'hover:border-2 text-[#b8b8b8]'",
      "    }",
      "  }",
      "});",
      "export function ActionBar({ active, label }: { active: boolean; label: string }) {",
      "  const docNote = 'Example class text-sky-300 inside plain string variable';",
      "  return (",
      "    <div className={`flex gap-2 ${active ? 'text-sky-300' : 'text-rose-200'}`}>",
      "      <button",
      "        className={cn(",
      "          'px-3 h-[18px] text-amber-300',",
      "          active && 'hover:p-4',",
      "          { 'hover:border-4': active }",
      "        )}",
      "      >",
      "        {label || docNote}",
      "      </button>",
      "      <IconButton className={clsx('size-4', active ? 'hover:translate-y-1' : '')} />",
      "    </div>",
      "  );",
      "}"
    ].join("\n");

    const spans = extractJsxClassLiterals(tsx);
    expect(spans.length).toBeGreaterThanOrEqual(7);
    // Must NOT include the plain docNote variable string or comment
    expect(spans.some((s) => s.raw.includes("Example class"))).toBe(false);
    expect(spans.some((s) => s.raw.includes("Comment mentioning"))).toBe(false);

    // Verify algorithmic full-palette Tailwind APCA contrast repair across chromatic families & arbitrary hex
    const skyFix = reconcileTailwindTextUtility("text-sky-300", "#ffffff", 60);
    expect(skyFix).not.toBeNull();
    expect(skyFix!.repairedClass).toMatch(/^text-sky-(600|700|800|900|950)$/);
    expect(skyFix!.achievedLc).toBeGreaterThanOrEqual(60);

    const darkFix = reconcileTailwindTextUtility("text-blue-700", "#0b0d10", 60);
    expect(darkFix).not.toBeNull();
    expect(darkFix!.repairedClass).toMatch(/^text-blue-(100|200|300|400|500)$/);
    expect(darkFix!.achievedLc).toBeGreaterThanOrEqual(60);

    const arbFix = reconcileTailwindTextUtility("text-[#b8b8b8]", "#ffffff", 60);
    expect(arbFix).not.toBeNull();
    expect(arbFix!.repairedClass).toMatch(/^text-\[#[0-9a-f]{6}\]$/i);
    expect(arbFix!.achievedLc).toBeGreaterThanOrEqual(60);

    const plan = synthesizeDeterministicPatches({
      files: [{ path: "ActionBar.tsx", content: tsx }],
      failingChecks: [
        {
          kind: "apca_contrast",
          pass: false,
          measured: { minRequiredLc: 60 },
          failingBoxKeys: [],
          message: "Low Tailwind text contrast"
        },
        {
          kind: "min_hit_target",
          pass: false,
          measured: { minHeightPx: 16 },
          failingBoxKeys: [],
          message: "Small button hit targets"
        },
        {
          kind: "motion_zero_layout_shift",
          pass: false,
          measured: { transitionLayoutShiftPx: 3 },
          failingBoxKeys: [],
          message: "Hover layout shift"
        }
      ]
    });

    expect(plan.patches).toHaveLength(1);
    const patched = plan.patches[0]!.patchedContent;

    // Comments and non-class JS strings must remain untouched!
    expect(patched).toContain(
      "// Comment mentioning text-sky-300 and hover:border-2 should never be touched"
    );
    expect(patched).toContain(
      "const docNote = 'Example class text-sky-300 inside plain string variable';"
    );

    // Chromatic Tailwind classes inside cva(), template literal ternaries, and cn() must be fixed preserving hue!
    expect(patched).not.toContain("'text-sky-300'");
    expect(patched).toMatch(/'text-sky-[5-9]00'/);
    expect(patched).not.toContain("'text-rose-200'");
    expect(patched).toMatch(/'text-rose-[5-9]00'/);
    expect(patched).not.toContain("text-emerald-300");
    expect(patched).toMatch(/text-emerald-[5-9]00/);
    expect(patched).not.toContain("text-amber-300");
    expect(patched).toMatch(/text-amber-[7-9]00/);
    expect(patched).not.toContain("text-[#b8b8b8]");

    // Tiny interactive targets inside cn(), cva(), and IconButton clsx() raised to >= 24px!
    expect(patched).not.toContain("h-[18px]");
    expect(patched).toContain("h-6");
    expect(patched).not.toContain("size-4");
    expect(patched).toContain("size-6");

    // Hover layout shifts inside cva(), cn() logical &&, object keys, and clsx() rewritten!
    expect(patched).not.toContain("'hover:p-4'");
    expect(patched).not.toContain("'hover:border-4'");
    expect(patched).not.toContain("'hover:translate-y-1'");
    expect(patched).toContain("hover:bg-black/5");
  });
});
