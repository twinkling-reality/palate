import { describe, expect, it } from "vitest";
import { parseDesignIR, type DesignIR, type PreferenceTrajectory } from "@palate/ir";
import { DesignGraph, computePerceptualSourceDistance } from "../src/index.js";

function makeIR(id: string, groundL: number, accentHue: number, bodySizePx = 14): DesignIR {
  const isDark = groundL < 0.5;
  const groundHex = isDark ? "#0d0e11" : "#eaeaea";
  const inkHex = isDark ? "#f5f5f5" : "#050505";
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
      polarity: isDark ? "dark" : "light",
      palette: {
        ground: { hex: groundHex, oklch: [groundL, 0.004, 240], alpha: 1, epistemic: "measured" },
        surface: { hex: groundHex, oklch: [groundL, 0.004, 240], alpha: 1, epistemic: "measured" },
        elevated: { hex: groundHex, oklch: [Math.min(1, groundL + 0.05), 0.004, 240], alpha: 1, epistemic: "measured" },
        ink: { hex: inkHex, oklch: [isDark ? 0.96 : 0.12, 0, 0], alpha: 1, epistemic: "measured" },
        inkSecondary: { hex: inkHex, oklch: [isDark ? 0.8 : 0.4, 0, 0], alpha: 1, epistemic: "measured" },
        inkMuted: { hex: inkHex, oklch: [0.55, 0, 0], alpha: 1, epistemic: "measured" },
        hairline: { hex: "#888888", oklch: [0.6, 0, 0], alpha: 1, epistemic: "measured" },
        accent: { hex: "#d94336", oklch: [0.58, 0.17, accentHue], alpha: 1, epistemic: "measured" },
        accentMuted: { hex: "#aa5550", oklch: [0.55, 0.08, accentHue], alpha: 1, epistemic: "measured" },
        danger: { hex: "#b53a2a", oklch: [0.51, 0.16, 29], alpha: 1, epistemic: "inferred" },
        warning: { hex: "#9c6b1c", oklch: [0.57, 0.11, 76], alpha: 1, epistemic: "inferred" },
        success: { hex: "#386a34", oklch: [0.48, 0.1, 141], alpha: 1, epistemic: "inferred" }
      },
      pairs: [{ id: "p1", fgRole: "ink", bgRole: "ground", usage: "body", minApcaLc: 75 }],
      surfaceTreatment: {
        elevationModel: "flat_hairline",
        hairlineWidthPx: 1,
        cornerStrategy: "role_laddered",
        radiiByRole: { button: 8, panel: 12 },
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
        body: { familyRole: "sans", sizePx: bodySizePx, lineHeightPx: bodySizePx + 8, weight: 400, letterSpacingEm: 0, epistemic: "measured" },
        ui: { familyRole: "sans", sizePx: 13, lineHeightPx: 18, weight: 500, letterSpacingEm: 0, epistemic: "measured" },
        mono: { familyRole: "mono", sizePx: 12, lineHeightPx: 16, weight: 400, letterSpacingEm: 0, epistemic: "measured" },
        caption: { familyRole: "sans", sizePx: 12, lineHeightPx: 16, weight: 400, letterSpacingEm: 0, epistemic: "measured" }
      }
    },
    layout: {
      topology: "canvas_hud",
      grid: { columns: 12, columnGapPx: 16, maxContentWidthPx: 1200, containerPaddingPx: 24, baseUnitPx: 4 },
      spacingScalePx: [4, 8, 12, 16, 24],
      zLayers: [],
      invariants: { singlePrimarySurface: true, containerlessFigures: true, noNestedCards: true }
    },
    components: {},
    motion: {
      curves: { primary: { kind: "cubic_bezier", value: [0.22, 1, 0.36, 1], epistemic: "measured" } },
      durationsMs: { micro: 120, control: 180, panel: 220, stage: 300 },
      energy: { peakVelocity: 2.5, peakAcceleration: 12, hasOvershoot: false, staggerMs: 0, energyBand: "restrained" }
    },
    voice: {
      register: "systems_frontier",
      casingBySlot: { control: "title_case", heading: "title_case", telemetry: "title_case", body: "sentence_case" },
      punctuation: { allowExclamation: false, allowEmDash: false, separatorGlyph: "none", bracketFraming: false },
      lexicalBounds: { maxControlWords: 3, maxHeadingWords: 6, bannedFillerPatterns: [], requiredStructureNotes: [] }
    },
    exemplars: [],
    rules: []
  });
}

describe("@palate/graph coupled taste graph and perceptual distance", () => {
  it("computes circular-hue-safe OKLCH perceptual distance and nearest references", () => {
    const red355 = makeIR("red-355", 0.92, 355);
    const red005 = makeIR("red-005", 0.92, 5);
    const blue240 = makeIR("blue-240", 0.92, 240);

    const dClose = computePerceptualSourceDistance(red355, red005);
    const dFar = computePerceptualSourceDistance(red355, blue240);
    expect(dClose).toBeLessThan(0.15);
    expect(dFar).toBeGreaterThan(dClose * 3);

    const graph = new DesignGraph();
    graph.ingestIR(red355);
    graph.ingestIR(red005);
    graph.ingestIR(blue240);

    const nearest = graph.findNearestReferences("src:red-355", 2);
    expect(nearest[0]?.sourceId).toBe("src:red-005");
    expect(nearest[1]?.sourceId).toBe("src:blue-240");
  });

  it("ingests preference trajectories, tracks craft vocabulary, and marks unmeasured ontology branches open", () => {
    const graph = new DesignGraph();
    graph.ingestIR(makeIR("studio-a", 0.92, 140));

    const traj: PreferenceTrajectory = {
      schemaVersion: "palate.trajectory/v1",
      id: "traj:side-panel",
      recordedAt: "2026-12-18T12:15:00.000Z",
      source: { kind: "owner_correction", confidence: 0.95 },
      context: {
        productType: "dev_tool",
        platform: "web",
        surface: "inspector",
        formFactor: "laptop",
        occasion: "inspect"
      },
      beforeRejected: null,
      afterKept: null,
      beforeSummary: "Inline details pushed document down.",
      afterSummary: "Docked side panel opened with zero shift.",
      diff: null,
      ownerWords: "Open details to the side without moving the document.",
      scope: { level: "platform", platform: "web" },
      ontologyTags: ["information.disclosure"],
      craftConceptIds: ["craft:opens-beside"],
      standing: "active",
      supersededBy: null,
      synthesizedChecks: []
    };

    const note = graph.ingestTrajectory(traj);
    expect(note).toContain("On-Demand Side Inspection");

    const evidence = graph.computeOntologyEvidence();
    expect(evidence.get("information.disclosure")?.trajectoriesCount).toBe(1);
    expect(evidence.get("information.disclosure")?.status).toBe("measured");
    expect(evidence.get("sound")?.status).toBe("open");
    expect(evidence.get("haptics")?.status).toBe("open");

    const craft = graph.getCraftSummary();
    const opensBeside = craft.find((c) => c.concept.id === "craft:opens-beside");
    expect(opensBeside?.stage).toBe("met");
    expect(opensBeside?.trajectoryIds).toEqual(["traj:side-panel"]);
  });
});
