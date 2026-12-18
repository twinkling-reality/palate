import { describe, expect, it } from "vitest";
import { parseDesignIR, type DesignIR } from "@palate/ir";
import { composeIR, evaluateProcessStandard, solveIR } from "../src/index.js";

function makeBaseIR(id: string, overrides: Partial<DesignIR> = {}): DesignIR {
  return parseDesignIR({
    schemaVersion: "palate.ir/v3",
    id: `ir:${id}`,
    name: id,
    source: {
      id: `src:${id}`,
      kind: "live_site",
      name: id,
      url: "https://example.org",
      capturedAt: "2026-12-18T12:00:00.000Z",
      license: { spdx: "MIT", redistribution: "permissive" },
      standing: "taste"
    },
    visual: {
      polarity: "light",
      palette: {
        ground: { hex: "#eaeaea", oklch: [0.9355, 0, 0], alpha: 1, epistemic: "measured" },
        surface: { hex: "#f5f5f5", oklch: [0.968, 0, 0], alpha: 1, epistemic: "measured" },
        elevated: { hex: "#ffffff", oklch: [1, 0, 0], alpha: 1, epistemic: "measured" },
        ink: { hex: "#050505", oklch: [0.115, 0, 0], alpha: 1, epistemic: "measured" },
        inkSecondary: { hex: "#555555", oklch: [0.449, 0, 0], alpha: 1, epistemic: "measured" },
        inkMuted: { hex: "#767676", oklch: [0.567, 0, 0], alpha: 1, epistemic: "measured" },
        hairline: { hex: "#d6d6d6", oklch: [0.875, 0, 0], alpha: 1, epistemic: "measured" },
        accent: { hex: "#386a34", oklch: [0.483, 0.105, 141.2], alpha: 1, epistemic: "measured" },
        accentMuted: { hex: "#b4c3b3", oklch: [0.799, 0.029, 141.2], alpha: 1, epistemic: "measured" },
        danger: { hex: "#b53a2a", oklch: [0.511, 0.167, 29.4], alpha: 1, epistemic: "inferred" },
        warning: { hex: "#9c6b1c", oklch: [0.578, 0.115, 76.1], alpha: 1, epistemic: "inferred" },
        success: { hex: "#386a34", oklch: [0.483, 0.105, 141.2], alpha: 1, epistemic: "measured" }
      },
      pairs: [
        { id: "pair:body", fgRole: "ink", bgRole: "ground", usage: "body", minApcaLc: 75 },
        { id: "pair:accent", fgRole: "accent", bgRole: "ground", usage: "ui", minApcaLc: 60 }
      ],
      surfaceTreatment: {
        elevationModel: "flat_hairline",
        hairlineWidthPx: 1,
        cornerStrategy: "role_laddered",
        radiiByRole: { button: 8, panel: 14, inner: 10 },
        gridUnitPx: 4
      }
    },
    typography: {
      families: {
        sans: { name: "Geist", fallbacks: ["sans-serif"], classification: "neo_grotesque" },
        mono: { name: "Geist Mono", fallbacks: ["monospace"], classification: "technical_mono" }
      },
      hierarchyMode: "editorial_flat",
      roles: {
        display: { familyRole: "sans", sizePx: 36, lineHeightPx: 42, weight: 400, letterSpacingEm: -0.02, epistemic: "measured" },
        h1: { familyRole: "sans", sizePx: 26, lineHeightPx: 32, weight: 500, letterSpacingEm: -0.01, epistemic: "measured" },
        h2: { familyRole: "sans", sizePx: 18, lineHeightPx: 24, weight: 500, letterSpacingEm: 0, epistemic: "measured" },
        h3: { familyRole: "sans", sizePx: 15, lineHeightPx: 20, weight: 500, letterSpacingEm: 0, epistemic: "measured" },
        lead: { familyRole: "sans", sizePx: 16, lineHeightPx: 24, weight: 400, letterSpacingEm: 0, epistemic: "measured" },
        body: { familyRole: "sans", sizePx: 14, lineHeightPx: 22, weight: 400, letterSpacingEm: 0, maxMeasureCh: 65, epistemic: "measured" },
        ui: { familyRole: "sans", sizePx: 13, lineHeightPx: 18, weight: 500, letterSpacingEm: 0, epistemic: "measured" },
        mono: { familyRole: "mono", sizePx: 12, lineHeightPx: 16, weight: 400, letterSpacingEm: 0, epistemic: "measured" },
        caption: { familyRole: "sans", sizePx: 12, lineHeightPx: 16, weight: 400, letterSpacingEm: 0, epistemic: "measured" }
      }
    },
    layout: {
      topology: "canvas_hud",
      grid: { columns: 12, columnGapPx: 16, maxContentWidthPx: 1200, containerPaddingPx: 24, baseUnitPx: 4 },
      spacingScalePx: [0, 4, 8, 12, 16, 24, 32],
      zLayers: [
        { name: "canvas", zIndex: 1, positioning: "fixed", pointerEvents: "none" },
        { name: "sheet", zIndex: 20, positioning: "fixed", pointerEvents: "auto" }
      ],
      invariants: { singlePrimarySurface: true, containerlessFigures: true, noNestedCards: true }
    },
    components: {
      button: {
        role: "button",
        anatomyParts: ["container", "label"],
        heightPx: 32,
        paddingX: 12,
        paddingY: 8,
        radiusRole: "button",
        borderStyle: "hairline",
        states: { rest: "flat", hover: "wash", active: "scale", focus: "ring", disabled: "muted" },
        variants: ["primary", "quiet"],
        antiPatterns: ["drop_shadow"]
      }
    },
    motion: {
      curves: { primary: { kind: "cubic_bezier", value: [0.22, 1, 0.36, 1], epistemic: "measured" } },
      durationsMs: { micro: 120, control: 180, panel: 220, stage: 300 },
      energy: { peakVelocity: 2.8, peakAcceleration: 14, hasOvershoot: false, staggerMs: 0, energyBand: "restrained" }
    },
    voice: {
      register: "systems_frontier",
      casingBySlot: { control: "title_case", heading: "title_case", telemetry: "title_case", body: "sentence_case" },
      punctuation: { allowExclamation: false, allowEmDash: false, separatorGlyph: "none", bracketFraming: false },
      lexicalBounds: { maxControlWords: 3, maxHeadingWords: 6, bannedFillerPatterns: [], requiredStructureNotes: [] }
    },
    exemplars: [],
    rules: [],
    ...overrides
  });
}

describe("@palate/solver coupled constraint solver, whole-module composition, and 7-step process gate", () => {
  it("diagnoses and deterministically reconciles APCA contrast, off-grid spacing, and linear state curves", () => {
    const broken = makeBaseIR("broken");
    broken.visual.palette.ink = { hex: "#cfcfcf", oklch: [0.85, 0, 0], alpha: 1, epistemic: "measured" };
    broken.layout.spacingScalePx = [0, 5, 11, 16];
    broken.motion.curves.primary = { kind: "cubic_bezier", value: [0, 0, 1, 1], epistemic: "measured" };

    const diag = solveIR(broken, { mode: "diagnose" });
    expect(diag.summary.failed).toBeGreaterThanOrEqual(3);

    const fixed = solveIR(broken, { mode: "reconcile" });
    expect(fixed.summary.failed).toBe(0);
    expect(fixed.repairs.length).toBeGreaterThanOrEqual(3);
    expect(fixed.resolvedIR.layout.spacingScalePx.every((v) => v % 4 === 0)).toBe(true);
  });

  it("composes coherent modules whole without averaging loose parts and refuses record_only sources by default", () => {
    const dark = makeBaseIR("dark");
    dark.visual.polarity = "dark";
    dark.visual.palette.ground = { hex: "#0b0c0e", oklch: [0.15, 0.004, 250], alpha: 1, epistemic: "measured" };
    dark.visual.palette.ink = { hex: "#f5f5f5", oklch: [0.97, 0, 0], alpha: 1, epistemic: "measured" };

    const light = makeBaseIR("light");
    const legacy = makeBaseIR("legacy");
    legacy.source.standing = "record_only";

    const sources = new Map<string, DesignIR>([
      [dark.source.id, dark],
      [light.source.id, light],
      [legacy.source.id, legacy]
    ]);

    expect(() =>
      composeIR(
        {
          id: "ir:blocked",
          name: "Blocked",
          picks: {
            visual: legacy.source.id,
            typography: light.source.id,
            layout: light.source.id,
            components: light.source.id,
            motion: light.source.id,
            voice: light.source.id
          }
        },
        sources
      )
    ).toThrow(/record_only/);

    const composed = composeIR(
      {
        id: "ir:composed",
        name: "Composed",
        picks: {
          visual: dark.source.id,
          typography: light.source.id,
          layout: light.source.id,
          components: light.source.id,
          motion: light.source.id,
          voice: light.source.id
        }
      },
      sources,
      { mode: "reconcile" }
    );

    // Visual module moved whole (ground stays #0b0c0e, never averaged with #eaeaea)
    expect(composed.resolvedIR.visual.palette.ground.hex).toBe("#0b0c0e");
    expect(composed.summary.failed).toBe(0);
  });

  it("enforces the 7-step design process standard where unknown never counts as pass", () => {
    const report = evaluateProcessStandard({
      id: "sess:1",
      unitName: "Inspector Drawer",
      conceptRationale: "Docked sheet preserves spatial context beside the 3D manifold.",
      namedReferences: [{ name: "Glaze Sheet", borrowed: "Non-modal flat paper sheet", license: "Proprietary-Reference-Only" }],
      explicitGeometryStated: true,
      testedContexts: [{ sizePx: 1440, theme: "light", context: "desktop", failuresNamed: [], status: "unknown" }],
      familyFitChecked: true,
      provenanceAnnotated: true,
      annotationsHiddenAtRest: true,
      optionsPresented: 2,
      uncheckedMarkedUnknown: true,
      scopeExceeded: false,
      reusedExistingPrimitives: true
    });
    expect(report.passed).toBe(false);
    expect(report.unknownCount).toBe(1);
  });
});
