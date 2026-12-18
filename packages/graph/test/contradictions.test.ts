import { describe, expect, it } from "vitest";
import { parseDesignIR, type DesignIR, type SkillArtifact } from "@palate/ir";
import { analyzeClaimConnections, computeIndependenceGroups } from "../src/index.js";

function makeMinimalIR(id: string, usesShadows: boolean, usesEmDash = false): DesignIR {
  return parseDesignIR({
    schemaVersion: "palate.ir/v3",
    id: `ir:${id}`,
    name: id,
    source: {
      id: `src:${id}`,
      kind: "repo",
      name: id,
      handle: `repo:${id}`,
      capturedAt: "2026-12-18T12:00:00.000Z",
      license: { spdx: "Owner-Private", redistribution: "owner" },
      standing: "taste"
    },
    visual: {
      polarity: "light",
      palette: {
        ground: { hex: "#eaeaea", oklch: [0.9355, 0, 0], alpha: 1, epistemic: "measured" },
        surface: { hex: "#f5f5f5", oklch: [0.968, 0, 0], alpha: 1, epistemic: "measured" },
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
      pairs: [{ id: "p1", fgRole: "ink", bgRole: "ground", usage: "body", minApcaLc: 75 }],
      surfaceTreatment: {
        elevationModel: usesShadows ? "shadow_ring" : "flat_hairline",
        hairlineWidthPx: 1,
        cornerStrategy: "role_laddered",
        radiiByRole: { button: 8 },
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
        display: { familyRole: "sans", sizePx: 32, lineHeightPx: 38, weight: 400, letterSpacingEm: -0.02, epistemic: "measured" },
        h1: { familyRole: "sans", sizePx: 24, lineHeightPx: 30, weight: 500, letterSpacingEm: -0.01, epistemic: "measured" },
        h2: { familyRole: "sans", sizePx: 18, lineHeightPx: 24, weight: 500, letterSpacingEm: 0, epistemic: "measured" },
        h3: { familyRole: "sans", sizePx: 15, lineHeightPx: 20, weight: 500, letterSpacingEm: 0, epistemic: "measured" },
        lead: { familyRole: "sans", sizePx: 16, lineHeightPx: 24, weight: 400, letterSpacingEm: 0, epistemic: "measured" },
        body: { familyRole: "sans", sizePx: 14, lineHeightPx: 22, weight: 400, letterSpacingEm: 0, epistemic: "measured" },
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
      punctuation: { allowExclamation: false, allowEmDash: usesEmDash, separatorGlyph: "none", bracketFraming: false },
      lexicalBounds: { maxControlWords: 3, maxHeadingWords: 6, bannedFillerPatterns: [], requiredStructureNotes: [] }
    },
    codeTraits: {
      usesGradients: false,
      usesShadows,
      usesMiddleDots: false,
      usesAllCaps: false,
      usesWidenedTracking: false,
      usesBackdropBlur: false,
      usesEmDashInUi: usesEmDash,
      usesColoredSideStripes: false,
      usesSprings: false,
      usesEmojiInUi: false,
      honorsReducedMotion: true,
      usesPillControls: false,
      usesHairlineDividers: true,
      supportsDarkMode: false,
      blocksZoom: false,
      usesTabularNums: true,
      usesTextWrapBalance: true,
      usesOklchInCode: true
    },
    exemplars: [],
    rules: []
  });
}

describe("@palate/graph contradictions, Jaccard clustering, and latest-wins precedence", () => {
  it("clusters overlapping skill lineages via Jaccard similarity", () => {
    const skillA: SkillArtifact = {
      sourceId: "skill:a",
      name: "Skill A",
      license: { spdx: "MIT", redistribution: "permissive" },
      independenceGroup: "grp:a",
      contentHash: "aaa",
      standing: "taste",
      claims: [
        {
          id: "c1",
          sourceId: "skill:a",
          ontologyNodeId: "look.depth",
          layer: "dimensions",
          polarity: "dont",
          ruleKind: "pattern",
          statement: "No drop shadows.",
          codeCheckId: "no_shadows",
          independenceGroup: "grp:a",
          standing: "taste"
        }
      ]
    };
    const skillB: SkillArtifact = {
      ...skillA,
      sourceId: "skill:b",
      name: "Skill B",
      independenceGroup: "grp:b",
      claims: [{ ...skillA.claims[0]!, id: "c2", sourceId: "skill:b", independenceGroup: "grp:b" }]
    };

    const indep = computeIndependenceGroups([skillA, skillB], 0.1);
    expect(indep.independentCount).toBe(1);
    expect(indep.mergedClusters[0]?.members).toEqual(["skill:a", "skill:b"]);
  });

  it("lets latest owner correction outrank both third-party skills and raw code traits", () => {
    const skill: SkillArtifact = {
      sourceId: "skill:restraint",
      name: "Surface Restraint",
      license: { spdx: "Apache-2.0", redistribution: "permissive" },
      independenceGroup: "grp:restraint",
      contentHash: "hash1",
      standing: "taste",
      claims: [
        {
          id: "cl:no-shadows",
          sourceId: "skill:restraint",
          ontologyNodeId: "look.depth",
          layer: "dimensions",
          polarity: "dont",
          ruleKind: "pattern",
          statement: "Avoid drop shadows.",
          codeCheckId: "no_shadows",
          independenceGroup: "grp:restraint",
          standing: "taste"
        }
      ]
    };

    // Measured code uses shadows, so measured_code alone contradicts the skill
    const irWithShadows = makeMinimalIR("proj-shadow", true);
    const codeOnly = analyzeClaimConnections([skill], [irWithShadows], []);
    expect(codeOnly.claimVerdicts[0]?.status).toBe("contradicts");
    expect(codeOnly.claimVerdicts[0]?.precedenceWinner).toBe("measured_code");

    // Earlier owner correction agreed with no_shadows, later correction reversed it, latest wins
    const withOwner = analyzeClaimConnections(
      [skill],
      [irWithShadows],
      [
        {
          id: "corr:1",
          sourceId: "src:session",
          occurredAt: "2026-12-18T08:00:00.000Z",
          ontologyNodeId: "look.depth",
          dimension: "visual",
          before: "Shadow on menu",
          after: "Flat menu with ring",
          scope: "web",
          codeCheckId: "no_shadows",
          supportsCheck: true
        },
        {
          id: "corr:2",
          sourceId: "src:session",
          occurredAt: "2026-12-18T10:00:00.000Z",
          ontologyNodeId: "look.depth",
          dimension: "visual",
          before: "Flat menu",
          after: "Short elevation shadow on floating account menu",
          scope: "web",
          codeCheckId: "no_shadows",
          supportsCheck: false
        }
      ]
    );

    const verdict = withOwner.claimVerdicts[0]!;
    expect(verdict.precedenceWinner).toBe("owner_correction");
    expect(verdict.status).toBe("contradicts");
    expect(verdict.flippedByLatest).toBe(true);
  });
});
