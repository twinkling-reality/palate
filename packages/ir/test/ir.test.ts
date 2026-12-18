import { describe, expect, it } from "vitest";
import { exportToDTCG, parseDesignIR, type DesignIR } from "../src/index.js";

function sampleIR(overrides: Record<string, unknown> = {}): DesignIR {
  const base = {
    schemaVersion: "palate.ir/v3",
    id: "ir:test-studio",
    name: "Studio Test",
    source: {
      id: "src:test-studio",
      kind: "live_site",
      name: "Studio Test",
      url: "https://example.org",
      capturedAt: "2026-12-18T12:00:00.000Z",
      license: { spdx: "MIT", redistribution: "permissive" },
      standing: "taste"
    },
    visual: {
      polarity: "light",
      palette: {
        ground: { hex: "#eaeaea", oklch: [0.9355, 0, 0], alpha: 1, epistemic: "measured" },
        surface: { hex: "#f5f5f3", oklch: [0.968, 0.002, 106], alpha: 1, epistemic: "measured" },
        elevated: { hex: "#ffffff", oklch: [1, 0, 0], alpha: 1, epistemic: "measured" },
        ink: { hex: "#050505", oklch: [0.115, 0, 0], alpha: 1, epistemic: "measured" },
        inkSecondary: { hex: "#4a4a4a", oklch: [0.409, 0, 0], alpha: 1, epistemic: "measured" },
        inkMuted: { hex: "#767676", oklch: [0.567, 0, 0], alpha: 1, epistemic: "measured" },
        hairline: { hex: "#d6d6d6", oklch: [0.875, 0, 0], alpha: 1, epistemic: "measured" },
        accent: { hex: "#386a34", oklch: [0.483, 0.105, 141.2], alpha: 1, epistemic: "measured" },
        accentMuted: { hex: "#b4c3b3", oklch: [0.799, 0.029, 141.2], alpha: 1, epistemic: "measured" },
        danger: { hex: "#b53a2a", oklch: [0.511, 0.167, 29.4], alpha: 1, epistemic: "inferred" },
        warning: { hex: "#9c6b1c", oklch: [0.578, 0.115, 76.1], alpha: 1, epistemic: "inferred" },
        success: { hex: "#386a34", oklch: [0.483, 0.105, 141.2], alpha: 1, epistemic: "measured" }
      },
      pairs: [
        { id: "pair:ink-ground", fgRole: "ink", bgRole: "ground", usage: "body", minApcaLc: 75 }
      ],
      surfaceTreatment: {
        elevationModel: "volumetric_spatial_layering",
        hairlineWidthPx: 1,
        cornerStrategy: "role_laddered",
        radiiByRole: { button: 999, panel: 14, tag: 6 },
        gridUnitPx: 4
      }
    },
    typography: {
      families: {
        sans: { name: "Geist", fallbacks: ["Inter", "sans-serif"], classification: "neo_grotesque" },
        serif: { name: "Newsreader", fallbacks: ["Georgia", "serif"], classification: "editorial_serif" },
        mono: { name: "Geist Mono", fallbacks: ["monospace"], classification: "technical_mono" }
      },
      hierarchyMode: "editorial_flat",
      roles: {
        display: { familyRole: "serif", sizePx: 32, lineHeightPx: 36, weight: 400, letterSpacingEm: -0.02, epistemic: "measured" },
        h1: { familyRole: "serif", sizePx: 26, lineHeightPx: 32, weight: 400, letterSpacingEm: -0.015, epistemic: "measured" },
        h2: { familyRole: "sans", sizePx: 18, lineHeightPx: 24, weight: 500, letterSpacingEm: -0.01, epistemic: "measured" },
        h3: { familyRole: "sans", sizePx: 15, lineHeightPx: 20, weight: 500, letterSpacingEm: 0, epistemic: "measured" },
        lead: { familyRole: "sans", sizePx: 16, lineHeightPx: 24, weight: 400, letterSpacingEm: 0, epistemic: "measured" },
        body: { familyRole: "sans", sizePx: 14, lineHeightPx: 22, weight: 400, letterSpacingEm: 0, maxMeasureCh: 65, epistemic: "measured" },
        ui: { familyRole: "sans", sizePx: 13, lineHeightPx: 18, weight: 500, letterSpacingEm: 0, epistemic: "measured" },
        mono: { familyRole: "mono", sizePx: 12, lineHeightPx: 16, weight: 400, letterSpacingEm: 0, epistemic: "measured" },
        caption: { familyRole: "sans", sizePx: 12, lineHeightPx: 16, weight: 400, letterSpacingEm: 0, epistemic: "measured" }
      }
    },
    layout: {
      topology: "webgpu_continuum_focus_stage",
      grid: {
        columns: 12,
        columnGapPx: 24,
        maxContentWidthPx: 1280,
        containerPaddingPx: 24,
        baseUnitPx: 4
      },
      spacingScalePx: [0, 4, 8, 12, 16, 24, 32, 48],
      zLayers: [
        { name: "canvas", zIndex: 1, positioning: "fixed", pointerEvents: "none" },
        { name: "stage", zIndex: 20, positioning: "fixed", pointerEvents: "auto" }
      ],
      invariants: {
        singlePrimarySurface: true,
        containerlessFigures: true,
        noNestedCards: true
      }
    },
    components: {
      button: {
        role: "button",
        anatomyParts: ["container", "label"],
        heightPx: 32,
        paddingX: 14,
        paddingY: 6,
        radiusRole: "button",
        borderStyle: "hairline",
        states: {
          rest: "flat transparent wash",
          hover: "faint ink 5% wash",
          active: "scale 0.99",
          focus: "2px green outline",
          disabled: "opacity 0.4"
        },
        variants: ["primary", "quiet"],
        antiPatterns: ["drop_shadow", "colored_side_bar"]
      }
    },
    motion: {
      curves: {
        primary: { kind: "cubic_bezier", value: [0.22, 1, 0.36, 1], epistemic: "measured" }
      },
      durationsMs: { micro: 120, control: 180, panel: 220, stage: 320 },
      energy: { peakVelocity: 2.8, peakAcceleration: 14, hasOvershoot: false, staggerMs: 0, energyBand: "restrained" }
    },
    voice: {
      register: "systems_frontier_custom",
      casingBySlot: { control: "title_case", heading: "title_case", telemetry: "title_case", body: "sentence_case" },
      punctuation: { allowExclamation: false, allowEmDash: false, separatorGlyph: "none", bracketFraming: false },
      lexicalBounds: {
        maxControlWords: 3,
        maxHeadingWords: 6,
        bannedFillerPatterns: ["delve", "revolutionary"],
        requiredStructureNotes: ["Plain English"]
      }
    },
    exemplars: [],
    rules: [],
    ...overrides
  };
  return parseDesignIR(base);
}

describe("@palate/ir open-descriptor DesignIR v3 and DTCG export", () => {
  it("validates novel extensible paradigm descriptors while enforcing strict perceptual math", () => {
    const ir = sampleIR();
    expect(ir.layout.topology).toBe("webgpu_continuum_focus_stage");
    expect(ir.visual.surfaceTreatment.elevationModel).toBe("volumetric_spatial_layering");
    expect(ir.voice.register).toBe("systems_frontier_custom");

    expect(() =>
      sampleIR({
        visual: {
          ...sampleIR().visual,
          palette: {
            ...sampleIR().visual.palette,
            ground: { hex: "not-a-hex", oklch: [0.5, 0, 0], alpha: 1, epistemic: "measured" }
          }
        }
      })
    ).toThrow();
  });

  it("exports valid W3C DTCG 2025.10 OKLCH color, dimension, duration, and cubicBezier tokens", () => {
    const ir = sampleIR();
    const dtcg = exportToDTCG(ir);
    expect(dtcg.$extensions["com.palate"].schemaVersion).toBe("palate.ir/v3");
    expect(dtcg.color.accent.$type).toBe("color");
    expect(dtcg.color.accent.$value.colorSpace).toBe("oklch");
    expect(dtcg.color.accent.$value.hex).toBe("#386a34");
    expect(dtcg.motion.curve.primary.$type).toBe("cubicBezier");
    expect(dtcg.motion.duration.control.$value).toEqual({ value: 180, unit: "ms" });
  });
});
